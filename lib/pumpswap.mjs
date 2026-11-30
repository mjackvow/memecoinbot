import {createRequire} from 'node:module';
import {Connection,PublicKey,TransactionMessage,VersionedTransaction,ComputeBudgetProgram} from '@solana/web3.js';
import BN from 'bn.js';
const {OnlinePumpAmmSdk,PUMP_AMM_SDK,PUMP_AMM_PROGRAM_ID,buyQuoteInput,supportsTradeV2}=createRequire(import.meta.url)('@pump-fun/pump-swap-sdk');
const WSOL='So11111111111111111111111111111111111111112';

export async function poolTransaction({poolId,owner,mint,side,amount,solUsd}){
  const payer=new PublicKey(owner), pool=new PublicKey(poolId);
  const rpc=new Connection(process.env.SOLANA_RPC_URL||'https://solana-rpc.publicnode.com',{
    commitment:'confirmed',disableRetryOnRateLimit:true,
    fetch:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(5000)})
  });
  const state=await new OnlinePumpAmmSdk(rpc).swapSolanaState(pool,payer);
  const solBase=state.baseMint.toBase58()===WSOL;
  if(!state.poolAccountInfo.owner.equals(PUMP_AMM_PROGRAM_ID)||
     (solBase?state.pool.quoteMint.toBase58()!==mint:state.baseMint.toBase58()!==mint||state.pool.quoteMint.toBase58()!==WSOL))
    throw Object.assign(Error('Pool assets do not match the order.'),{skip:true});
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
  return Buffer.from(bytes).toString('base64');
}
