const {Connection,PublicKey,TransactionMessage,VersionedTransaction,ComputeBudgetProgram}=require('@solana/web3.js');
const BN=require('bn.js');
const {OnlinePumpAmmSdk,PUMP_AMM_SDK,PUMP_AMM_PROGRAM_ID,buyQuoteInput,sellBaseInput,supportsTradeV2}=require('@pump-fun/pump-swap-sdk');
const WSOL='So11111111111111111111111111111111111111112';
const estimateFee=15000n; // One signature and the transaction builder's configured priority fee.

async function readPool(poolId,mint,owner=WSOL){
  const observedAt=Date.now();
  const payer=new PublicKey(owner), pool=new PublicKey(poolId);
  const rpc=new Connection(process.env.SOLANA_RPC_URL||'https://solana-rpc.publicnode.com',{
    commitment:'confirmed',disableRetryOnRateLimit:true,
    fetch:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(5000)})
  });
  const state=await new OnlinePumpAmmSdk(rpc).swapSolanaState(pool,payer);
  const solBase=state.baseMint.toBase58()===WSOL;
  if(!state.poolAccountInfo?.owner.equals(PUMP_AMM_PROGRAM_ID)||
     (solBase?state.pool.quoteMint.toBase58()!==mint:state.baseMint.toBase58()!==mint||state.pool.quoteMint.toBase58()!==WSOL))
    throw Object.assign(Error('Pool assets do not match the order.'),{skip:true});
  return {rpc,payer,state,solBase,observedAt};
}

function quoteDepth(state,solBase,side,units,solUsd,observedAt){
  const tradeV2=supportsTradeV2(state.pool);
  const baseReserve=state.poolBaseAmount,quoteReserve=state.poolQuoteAmount;
  const feeBucketsTotal=(state.pool.protocolFees||new BN(0)).add(state.pool.creatorFees||new BN(0));
  const solReserve=solBase?baseReserve:quoteReserve.sub(feeBucketsTotal);
  const tokenReserve=solBase?quoteReserve.sub(feeBucketsTotal):baseReserve;
  if(solReserve.lten(0)||tokenReserve.lten(0)||(solBase&&!tradeV2))throw Error('The pool cannot support an exact input SOL exit.');
  const settings={...state,...state.pool,baseReserve,quoteReserve,feeBucketsTotal,slippage:0,tradeV2};
  const sold=(tokenUnits,args)=>solBase?buyQuoteInput({...args,quote:tokenUnits}).base:
    sellBaseInput({...args,base:tokenUnits}).uiQuote;
  const tokenUnits=side==='sell'?units:solBase?sellBaseInput({...settings,base:units}).uiQuote:
    buyQuoteInput({...settings,quote:units}).base;
  if(tokenUnits.lten(0))throw Error('Order output is too small.');
  const output=sold(tokenUnits,settings);
  // Scenario: 20% of available reserves withdrawn, then a competing sale of 1% of the remaining token reserve.
  const shallowToken=tokenReserve.muln(80).divn(100),shallowSol=solReserve.muln(80).divn(100);
  const tradedToken=shallowToken.add(shallowToken.divn(100));
  const tradedSol=tradedToken.isZero()?shallowSol:shallowSol.mul(shallowToken).div(tradedToken);
  let stressed=new BN(0);
  try{
    stressed=sold(tokenUnits,{...settings,baseReserve:solBase?tradedSol:tradedToken,
      quoteReserve:(solBase?tradedToken:tradedSol).add(feeBucketsTotal)});
  }catch{/* A sell that fails under stress has zero modeled exit value. */}
  const net=value=>{const amount=BigInt(value.toString())-estimateFee;return String(amount>0n?amount:0n);};
  let reason=null;
  if(side==='buy'){
    if(solReserve.lt(units.muln(100)))reason='On-chain SOL depth is too low for the entry size.';
    else if(solUsd>0&&Number(solReserve.toString())/1e9*solUsd<5000)reason='On-chain SOL reserves fell below the liquidity floor.';
    else if(BigInt(net(stressed))*100n<(BigInt(units.toString())+estimateFee)*85n)
      reason='The stressed exit would recover less than 85% of the entry and network fee.';
  }
  return {observedAt,solReserve:solReserve.toString(),tokenReserve:tokenReserve.toString(),
    tokenUnits:tokenUnits.toString(),sellNet:net(output),stressNet:net(stressed),
    fee:estimateFee.toString(),allowed:!reason,reason};
}

async function quotePool({poolId,mint,side,units,solUsd,inspectLp}){
  const {rpc,state,solBase,observedAt}=await readPool(poolId,mint);
  const depth=quoteDepth(state,solBase,side,new BN(units,10),solUsd,observedAt);
  if(!inspectLp)return depth;
  const lpMint=state.pool.lpMint;
  try{
    const account=await rpc.getAccountInfo(lpMint);
    if(!account||account.data.length<82)throw Error('LP mint unavailable.');
    // The mint supply is part of the fixed SPL mint layout, also used by Token-2022.
    const supply=account.data.readBigUInt64LE(36).toString();
    depth.lp={mint:lpMint.toBase58(),supply,owners:supply==='0'?[]:null};
    if(supply==='0')return depth;
    const largest=await rpc.getTokenLargestAccounts(lpMint);
    const leaders=largest.value.slice(0,5);
    const {value:accounts}=await rpc.getMultipleParsedAccounts(leaders.map(a=>a.address));
    depth.lp.owners=leaders.map((a,i)=>({
      account:a.address.toBase58(),units:a.amount,owner:accounts[i]?.data?.parsed?.info?.owner??null
    }));
  }catch{depth.lp??=null;}
  return depth;
}

async function poolTransaction({poolId,owner,mint,side,amount,solUsd,automatic}){
  const {rpc,payer,state,solBase,observedAt}=await readPool(poolId,mint,owner);
  if(solBase?state.userBaseAccountInfo:state.userQuoteAccountInfo)throw Error('Existing wrapped SOL account; using wallet route.');
  let decimals=9;
  if(side==='sell'){
    if(solBase){
      const mintInfo=await rpc.getAccountInfo(state.pool.quoteMint);
      if(!mintInfo?.owner.equals(state.quoteTokenProgram)||mintInfo.data.length<82)throw Error('Token mint unavailable.');
      decimals=mintInfo.data.readUInt8(44);
    }else decimals=state.baseMintAccount.decimals;
  }
  const [whole,fraction='']=amount.split('.');
  if(fraction.length>decimals)throw Error('Amount exceeds token precision.');
  const units=new BN(whole+fraction.padEnd(decimals,'0'),10);
  if(units.isZero()||units.bitLength()>64)throw Error('Amount outside token range.');
  let depth;
  if(automatic&&side==='buy'){
    try{depth=quoteDepth(state,solBase,side,units,solUsd,observedAt);}
    catch(e){throw Object.assign(Error('Exit liquidity could not be verified: '+e.message),{skip:true});}
    if(!depth.allowed)throw Object.assign(Error(depth.reason),{skip:true,depth});
  }
  const reserve=solBase?state.poolBaseAmount:state.poolQuoteAmount.sub(state.pool.protocolFees||new BN(0)).sub(state.pool.creatorFees||new BN(0));
  if(side==='buy' && Number.isFinite(solUsd)&&solUsd>0&&Number(reserve.toString())/1e9*solUsd<5000)
    throw Object.assign(Error('Liquidity warning: confirmed SOL reserves fell below the entry floor.'),{skip:true});
  if(side==='buy' && reserve.lt(units.muln(100)))throw Object.assign(Error('On-chain SOL liquidity too low for this entry.'),{skip:true});
  const v2=supportsTradeV2(state.pool);
  if(v2){
    // v2 requires an existing quote ATA for the selected protocol fee recipient.
    const recipients=state.globalConfig.buybackFeeRecipients;
    const associated=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
    const atas=recipients.map(r=>PublicKey.findProgramAddressSync([r.toBuffer(),state.quoteTokenProgram.toBuffer(),state.pool.quoteMint.toBuffer()],associated)[0]);
    const accounts=await rpc.getMultipleAccountsInfo(atas);
    const active=recipients.filter((_,i)=>accounts[i]?.owner.equals(state.quoteTokenProgram));
    if(!active.length)throw Error('Protocol fee account unavailable.');
    state.globalConfig={...state.globalConfig,buybackFeeRecipients:active};
  }
  const inputIsBase=(side==='buy')===solBase;
  let swap;
  if(inputIsBase)swap=await PUMP_AMM_SDK.sellBaseInput(state,units,1,{v2});
  else if(v2){
    const {base}=buyQuoteInput({...state,...state.pool,quote:units,baseReserve:state.poolBaseAmount,
      quoteReserve:state.poolQuoteAmount,slippage:0,tradeV2:true});
    const minimum=base.muln(99).divn(100);
    if(minimum.isZero())throw Error('Order output is too small.');
    swap=await PUMP_AMM_SDK.buyExactQuoteInV2Instructions(state,units,minimum);
  }else if(side==='buy')swap=await PUMP_AMM_SDK.buyQuoteInput(state,units,1);
  else throw Error('Exact token input unavailable on this pool.');
  const {blockhash}=await rpc.getLatestBlockhash();
  const instructions=[ComputeBudgetProgram.setComputeUnitLimit({units:400000}),
    ComputeBudgetProgram.setComputeUnitPrice({microLamports:25000}),...swap];
  const message=new TransactionMessage({payerKey:payer,recentBlockhash:blockhash,instructions}).compileToV0Message();
  const bytes=new VersionedTransaction(message).serialize();
  if(bytes.length>1232)throw Error('Pool transaction exceeds packet size.');
  return {bytes:Buffer.from(bytes).toString('base64'),depth};
}

module.exports={poolTransaction,quotePool,quoteDepth};
