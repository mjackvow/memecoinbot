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
export function receipt(tx,record){
  if(tx.transaction.signatures[0]!==record.sig || tx.transaction.message.accountKeys[0].pubkey!==record.owner)throw Error('Unexpected transaction receipt.');
  if(!tx.meta)throw Error('Transaction details pending.');
  if(tx.meta.err)return {state:'failed'};
  const forOwner=b=>b.owner===record.owner&&b.mint===record.mint;
  const pre=tx.meta.preTokenBalances.filter(forOwner),post=tx.meta.postTokenBalances.filter(forOwner);
  const sum=rows=>rows.reduce((n,b)=>n+BigInt(b.uiTokenAmount.amount),0n);
  const delta=sum(post)-sum(pre);
  if((record.side==='buy'&&delta<=0n)||(record.side==='sell'&&delta>=0n))throw Error('Token movement requires review on Solscan.');
  return {state:'confirmed',units:(delta<0n?-delta:delta).toString(),decimals:(post[0]||pre[0]).uiTokenAmount.decimals,solDelta:(BigInt(tx.meta.postBalances[0])-BigInt(tx.meta.preBalances[0])).toString(),confirmedAt:Date.now()};
}
export function positions(history){
  const open=new Map();
  for(const r of history.filter(t=>t.state==='confirmed')){
    const held=open.get(r.mint);
    if(r.side==='buy')open.set(r.mint,{...r,units:(BigInt(held?.units||0)+BigInt(r.units)).toString()});
    else if(held){const left=BigInt(held.units)-BigInt(r.units);if(left<=0n)open.delete(r.mint);else held.units=left.toString();}
  }
  return [...open.values()];
}
export const eligible=p=>p.solPair && /^(pump-fun|pumpfun|pumpswap|pump-swap|pump-fun-amm)$/.test(p.dex)&&p.liquidity>=10000&&Date.now()>=p.created&&Date.now()-p.created<=900000;
