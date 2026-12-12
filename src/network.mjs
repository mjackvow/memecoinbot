import {PublicKey,VersionedTransaction} from '@solana/web3.js';
import {validateAutoSwap} from './auto-policy.mjs';
import bs58 from 'bs58';
import {Buffer} from 'buffer';
import {alignApiTimes} from './api-clock.mjs';
export async function api(path,body){
  const timeout=path==='pools'||path.startsWith('pools?')?12000:26000;
  const res=await fetch('/api/'+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(timeout),cache:'no-store'});
  const clockPath=path==='wallet'&&body?.op==='launch'?'wallet/launch':path;
  const data=alignApiTimes(clockPath,await res.json().catch(()=>({error:'Service returned an unreadable response.'})),res.headers,Date.now());
  if(res.ok&&data.error)throw Object.assign(Error(data.error),{code:'TEMPORARY'});
  if(!res.ok)throw Object.assign(Error(data.error||'Service unavailable.'),{code:data.code||(res.status>=500?'TEMPORARY':'REQUEST'),depth:data.depth});
  return data;
}
export const rpc=async(op,params)=>(await api('wallet',{op,...params})).result;
export async function prepare(record){
  const [{bytes,route,holderCoverage,depth},mintAccounts]=await Promise.all([
    api('order',{owner:record.owner,mint:record.mint,amount:record.amount,side:record.side,poolId:record.id,
      dex:record.dex,solUsd:record.solUsd,automatic:record.automatic===true}),
    rpc('accounts',{keys:[record.mint]})
  ]);
  record.route=route;record.holderCoverage=holderCoverage;record.depth=depth;
  const tx=VersionedTransaction.deserialize(Buffer.from(bytes,'base64'));
  if(tx.message.header.numRequiredSignatures!==1||tx.message.staticAccountKeys[0].toBase58()!==record.owner)throw Error('Unexpected transaction signer.');
  const mint=new PublicKey(record.mint);
  const info=mintAccounts.value[0];
  if(!info||!['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA','TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'].includes(info.owner))throw Error('Token mint unavailable.');
  if(record.automatic)validateAutoSwap(tx,record,info.owner);
  const ata=PublicKey.findProgramAddressSync([new PublicKey(record.owner).toBuffer(),new PublicKey(info.owner).toBuffer(),mint.toBuffer()],new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0].toBase58();
  const keys=[record.owner,ata];
  const before=await rpc('accounts',{keys});
  const simulated=await rpc('simulate',{bytes,keys,slot:before.context.slot});
  if(simulated.value.err)throw Object.assign(Error('Swap failed on-chain simulation.'),{code:'PREFLIGHT'});
  const [payer,token]=simulated.value.accounts||[];
  const [previous,oldToken]=before.value;
  if(!payer||!previous||payer.owner!==previous.owner)throw Error('Unexpected SOL account change.');
  function tokenAmount(account){
    if(!account)return 0n;
    const data=Buffer.from(account.data[0],'base64');
    if(account.owner!==info.owner||data.length<165||!mint.equals(new PublicKey(data.subarray(0,32)))||new PublicKey(data.subarray(32,64)).toBase58()!==record.owner)throw Error('Unexpected token account.');
    return data.readBigUInt64LE(64);
  }
  const delta=tokenAmount(token)-tokenAmount(oldToken);
  const debit=BigInt(previous.lamports)-BigInt(payer.lamports);
  record.simulation={tokenDelta:String(delta),solDelta:String(-debit),slot:simulated.context?.slot??null};
  if(record.side==='buy'){
    // Includes 1% slippage, venue fees and capped fees and new account rent (including first-use direct pool accounts).
    if(delta<=0n||debit>BigInt(record.inputUnits)*102n/100n+(record.automatic?6000000n:3000000n))throw Error('Simulated swap exceeds the entry budget or delivers no tokens.');
  }else if(delta!==-BigInt(record.inputUnits)||debit>=0n)throw Error('Sell simulation disagrees with position size or returns no net SOL.');
  if(record.side==='sell')record.expectedNet=(-debit).toString();
  return tx;
}
export async function sign(provider,tx){
  const before=Buffer.from(tx.message.serialize());
  const signed=await provider.signTransaction(tx);
  if(!before.equals(Buffer.from(signed.message.serialize()))||!signed.signatures[0]?.some(b=>b))throw Error('Wallet returned an unexpected transaction.');
  return {sig:bs58.encode(signed.signatures[0]),hash:tx.message.recentBlockhash,bytes:Buffer.from(signed.serialize()).toString('base64')};
}
