import {inEntryWindow} from '../lib/market.mjs';

export function decimal(units,places){
  const s=BigInt(units).toString().padStart(places+1,'0');
  return places ? (s.slice(0,-places)+'.'+s.slice(-places)).replace(/0+$/,'').replace(/\.$/,'') : s;
}
export function buyUnits(amount){
  if(!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,9})?$/.test(amount))throw Error('Enter a SOL amount with up to nine decimal places.');
  const [whole,frac='']=amount.split('.');
  const units=BigInt(whole+frac.padEnd(9,'0'));
  if(units<1n)throw Error('Enter an amount above zero.');
  return units;
}
export const isWithdrawal=record=>record.side==='return'||record.side==='withdraw';
export function receipt(tx,record){
  if(tx.transaction.signatures[0]!==record.sig || tx.transaction.message.accountKeys[0].pubkey!==record.owner)throw Error('Unexpected transaction receipt.');
  if(!tx.meta)throw Error('Transaction details pending.');
  const fee=Number.isSafeInteger(tx.meta.fee)?String(tx.meta.fee):null;
  if(tx.meta.err)return {state:'failed',fee};
  if(isWithdrawal(record))return {state:'confirmed',solDelta:String(BigInt(tx.meta.postBalances[0])-BigInt(tx.meta.preBalances[0])),confirmedAt:Date.now()};
  const forOwner=b=>b.owner===record.owner&&b.mint===record.mint;
  const pre=tx.meta.preTokenBalances.filter(forOwner),post=tx.meta.postTokenBalances.filter(forOwner);
  const sum=rows=>rows.reduce((n,b)=>n+BigInt(b.uiTokenAmount.amount),0n);
  const delta=sum(post)-sum(pre);
  if((record.side==='buy'&&delta<=0n)||(record.side==='sell'&&delta>=0n))throw Error('Token movement requires review on Solscan.');
  return {state:'confirmed',units:(delta<0n?-delta:delta).toString(),decimals:(post[0]||pre[0]).uiTokenAmount.decimals,solDelta:(BigInt(tx.meta.postBalances[0])-BigInt(tx.meta.preBalances[0])).toString(),fee,confirmedAt:Date.now()};
}

export function livePerformance(history,held,marks,now){
  let cash=0n,failedFees=0n,unknownFees=0;
  for(const row of history){
    if(isWithdrawal(row))continue;
    if(row.state==='confirmed'&&row.solDelta!=null)cash+=BigInt(row.solDelta);
    if(row.state==='failed'){
      if(row.fee!=null)failedFees+=BigInt(row.fee);
      else unknownFees++;
    }
  }
  cash-=failedFees;
  let exitValue=0n,unpriced=0;
  for(const p of held){
    const mark=marks.get(p.mint);
    if(mark?.depth&&now-mark.depth.observedAt<=45000)exitValue+=BigInt(mark.depth.sellNet);
    else unpriced++;
  }
  return {cash,failedFees,unknownFees,exitValue,unpriced};
}
export function positions(history){
  const open=new Map();
  for(const r of history.filter(t=>t.state==='confirmed'&&!isWithdrawal(t))){
    const held=open.get(r.mint);
    if(r.side==='buy')open.set(r.mint,{...r,units:(BigInt(held?.units||0)+BigInt(r.units)).toString()});
    else if(held){const left=BigInt(held.units)-BigInt(r.units);if(left<=0n)open.delete(r.mint);else held.units=left.toString();}
  }
  return [...open.values()];
}
export const eligible=p=>Array.isArray(p.flags)&&!p.flags.length&&inEntryWindow(p,Date.now());

export function closedResults(history){
  const cycles=new Map();
  let wins=0,closed=0,net=0n;
  for(const t of history){
    if(isWithdrawal(t)||t.state!=='confirmed'||t.solDelta==null)continue;
    if(t.side==='sell'&&!cycles.has(t.mint))continue;
    const c=cycles.get(t.mint)||{units:0n,sol:0n};
    c.units+=(t.side==='buy'?1n:-1n)*BigInt(t.units);
    c.sol+=BigInt(t.solDelta);
    if(c.units===0n){closed++;if(c.sol>0n)wins++;net+=c.sol;cycles.delete(t.mint);}
    else cycles.set(t.mint,c);
  }
  return {wins,closed,net};
}

export function priceExit(settings,cost,net,peak){
  if(cost<=0n || net<=0n)return null;
  const {profit,loss,trail}=settings||{};
  if(profit && net*10000n>=cost*(10000n+BigInt(profit)))return 'Take profit';
  if(loss && net*10000n<=cost*(10000n-BigInt(loss)))return 'Stop loss';
  if(trail && net*10000n<=peak*(10000n-BigInt(trail)))return 'Trailing stop';
  return null;
}
