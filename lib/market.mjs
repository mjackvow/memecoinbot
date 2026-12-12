export const launchWindow=15*60_000;
export const activePoolWindow=24*60*60_000;
export const marketMaxAge=60_000;

export function isPumpSwap(dex){
  return ['pumpswap','pump-swap','pump-fun-amm'].includes(dex);
}

export function inEntryWindow(pool,now){
  const age=now-pool.created;
  return age>=-2000&&age<=(isPumpSwap(pool.dex)?activePoolWindow:launchWindow);
}

export function freshMarket(pool,now){
  const age=now-pool.observedAt;
  return age>=-2000&&age<=marketMaxAge;
}
