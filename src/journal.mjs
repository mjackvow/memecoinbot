import {freshMarket,inEntryWindow,isPumpSwap,launchWindow} from '../lib/market.mjs';

let database;
function open(){
  database??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('poolscope-journal',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('events',{autoIncrement:true});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  return database;
}

export async function appendEvents(events){
  if(!events.length)return;
  const db=await open();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction('events','readwrite');
    for(const event of events)tx.objectStore('events').add(event);
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
  });
}

export async function readEvents(limit=Infinity){
  const db=await open();
  return new Promise((resolve,reject)=>{
    const rows=[];
    const cursor=db.transaction('events').objectStore('events').openCursor(null,'prev');
    cursor.onsuccess=()=>{
      const item=cursor.result;
      if(!item||rows.length>=limit){resolve(rows.reverse());return;}
      rows.push(item.value);
      item.continue();
    };
    cursor.onerror=()=>reject(cursor.error);
  });
}

export function candidateDecision(pool,{automatic,prior,cooldown,now}){
  const reasons=Array.isArray(pool.flags)?[...pool.flags]:['Market screening unavailable'];
  if(automatic&&!isPumpSwap(pool.dex))reasons.push('Automatic route unavailable');
  if(!inEntryWindow(pool,now)){
    if(!reasons.includes('Outside entry window'))reasons.push('Outside entry window');
  }
  if(!freshMarket(pool,now))reasons.push('Stale market data');
  if(cooldown)reasons.push(cooldown);
  if(prior)reasons.push('Already attempted in this wallet journal');
  return reasons;
}

export function prioritizeLaunches(pools,now){
  const recent=at=>Number.isFinite(at)&&now-at>=-2000&&now-at<=launchWindow;
  const tier=p=>recent(p.tokenLaunchedAt)?3:recent(p.migratedAt)?2:recent(p.poolCreatedAt??p.created)?1:0;
  return [...pools].sort((a,b)=>tier(b)-tier(a)||
    (b.migratedAt??b.poolCreatedAt??b.created)-(a.migratedAt??a.poolCreatedAt??a.created));
}

// Replay the same simulated entries using later recorded sell quotes. Missing
// liquidity remains an open position, with a lower bound of zero recovery.
export function replay(events,overrideSeconds){
  const runs=new Map();
  for(const event of events){
    const {kind,trade}=event;
    if(kind==='paper entry')runs.set(trade,{entry:event,quotes:[]});
    if(kind==='paper exit quote'&&runs.has(trade))runs.get(trade).quotes.push(event);
  }
  let closed=0,wins=0,open=0,net=0n,openCost=0n,peak=0n,drawdown=0n;
  const closes=[];
  for(const {entry,quotes} of runs.values()){
    const target=entry.at+(overrideSeconds??entry.hold)*1000;
    const cost=BigInt(entry.cost);
    const fill=quotes.find(q=>q.depth&&q.depth.observedAt>=target&&q.at<=q.depth.observedAt+6000&&BigInt(q.depth.sellNet)>0n);
    if(!fill){open++;openCost+=cost;continue;}
    closes.push({at:fill.at,net:BigInt(fill.depth.sellNet)-cost});
  }
  closes.sort((a,b)=>a.at-b.at);
  for(const fill of closes){
    closed++;
    if(fill.net>0n)wins++;
    net+=fill.net;
    if(net>peak)peak=net;
    if(peak-net>drawdown)drawdown=peak-net;
  }
  return {closed,wins,open,net,openCost,drawdown};
}
