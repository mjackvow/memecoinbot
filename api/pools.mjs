import {screenPools} from '../lib/screen.mjs';
const ROOT = 'https://api.geckoterminal.com/api/v2/networks/solana/';
const SOL = 'solana_So11111111111111111111111111111111111111112';
const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const discoveryPaths=['dexes/pumpswap/pools?page=1','dexes/pumpswap/pools?page=2','new_pools?page=1'];
const refreshInterval=30000;
const retryInterval=12000;
const retainFor=120000;

function parse(row) {
  const a=row?.attributes, r=row?.relationships;
  if(!a||typeof r?.base_token?.data?.id!=='string'||typeof r?.quote_token?.data?.id!=='string'||!r.dex?.data?.id)return null;
  const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
  const baseSol=r.base_token.data.id===SOL,quoteSol=r.quote_token.data.id===SOL;
  return {
    id:a.address, name:String(a.name), mint:(baseSol?r.quote_token.data.id:r.base_token.data.id).replace(/^solana_/, ''),
    dex:r.dex.data.id, solPair:baseSol!==quoteSol, created:Date.parse(a.pool_created_at),
    price:num(baseSol?a.quote_token_price_base_token:a.base_token_price_quote_token),
    liquidity:num(a.reserve_in_usd),solUsd:num(baseSol?a.base_token_price_usd:a.quote_token_price_usd),
    volume5m:num(a.volume_usd?.m5),marketCap:a.market_cap_usd==null?null:num(a.market_cap_usd),
    buyers:num(baseSol?a.transactions?.m5?.sellers:a.transactions?.m5?.buyers),sellers:num(baseSol?a.transactions?.m5?.buyers:a.transactions?.m5?.sellers),
    change:baseSol||a.price_change_percentage?.m5==null?null:num(a.price_change_percentage.m5)
  };
}
let recent,refreshing,nextRefresh=0;
const sourceSnapshots=new Map();
const sourceRefreshAt=new Map();
const failedSources=new Set();

function newest(pools){
  const matches=new Map();
  for(const pool of pools){
    if((matches.get(pool.id)?.observedAt??0)<=pool.observedAt)matches.set(pool.id,pool);
  }
  return [...matches.values()];
}

async function readPage(path){
  const upstream=await fetch(ROOT+path,{
    headers:{Accept:'application/json;version=20230203'},signal:AbortSignal.timeout(3200)
  });
  if(!upstream.ok)throw Error('Market feed unavailable');
  const receivedAt=Date.now(), age=Number(upstream.headers.get('age'));
  const upstreamDate=Date.parse(upstream.headers.get('date'));
  const observedAt=Math.min(receivedAt-(Number.isFinite(age)&&age>0?age*1000:0),
    Number.isFinite(upstreamDate)?upstreamDate:receivedAt);
  const {data}=await upstream.json();
  const rows=Array.isArray(data)?data:data?[data]:[];
  const pools=rows.map(parse).filter(p=>p&&address.test(p.id)&&address.test(p.mint)&&Number.isFinite(p.created));
  return {observedAt,pools:pools.map(p=>({...p,observedAt}))};
}

async function readPools(paths){
  const pages=await Promise.all(paths.map(readPage));
  const pools=newest(pages.flatMap(page=>page.pools));
  await screenPools(pools);
  return {pools,at:Math.max(...pages.map(page=>page.observedAt))};
}

async function refreshDiscovery(){
  const startedAt=Date.now();
  const due=discoveryPaths.filter(path=>(sourceRefreshAt.get(path)??0)<=startedAt);
  const results=await Promise.allSettled(due.map(readPage));
  const completedAt=Date.now();
  let successful=0;
  results.forEach((result,i)=>{
    const path=due[i];
    if(result.status!=='fulfilled'){
      sourceRefreshAt.set(path,completedAt+retryInterval);
      failedSources.add(path);
      return;
    }
    successful++;
    const previous=sourceSnapshots.get(path);
    failedSources.delete(path);
    sourceRefreshAt.set(path,completedAt+refreshInterval);
    if(!previous||previous.observedAt<=result.value.observedAt)sourceSnapshots.set(path,result.value);
  });
  const pages=[...sourceSnapshots.values()].filter(page=>completedAt-page.observedAt<retainFor);
  nextRefresh=Math.min(...sourceRefreshAt.values());
  if(!pages.length)throw Error('Market feed unavailable');
  if(!successful&&recent&&completedAt-recent.at<retainFor){
    recent={...recent,partial:true};
    return;
  }
  const pools=newest(pages.flatMap(page=>page.pools)).map(pool=>({...pool}));
  await screenPools(pools);
  recent={pools,at:Math.max(...pages.map(page=>page.observedAt)),partial:failedSources.size>0||pages.length<discoveryPaths.length};
}

function sendSnapshot(res,data,expiresAt){
  const servedAt=Date.now();
  const ttl=Math.max(0,Math.min(15,Math.floor((expiresAt-servedAt)/1000)));
  res.setHeader('Cache-Control','public,max-age=0,s-maxage='+ttl);
  return res.json({...data,servedAt});
}
export default async function handler(req,res) {
  if (req.method!=='GET') return res.status(405).end();
  const raw=req.query?.ids, requested=typeof raw==='string'?raw.split(','):[];
  if (raw!==undefined && (!requested.length || requested.length>3 || requested.some(id=>!address.test(id)))) return res.status(400).json({error:'Invalid pool addresses'});
  try {
    if(requested.length){
      const ids=[...new Set(requested)], now=Date.now();
      const cached=recent?.pools.filter(pool=>ids.includes(pool.id)&&now-pool.observedAt<20000)??[];
      const missing=ids.filter(id=>!cached.some(pool=>pool.id===id));
      let indexed;
      try{
        if(missing.length)indexed=await readPools([missing.length===1?'pools/'+missing[0]:'pools/multi/'+missing.join(',')]);
      }catch(e){if(!cached.length)throw e;}
      const pools=newest([...cached,...(indexed?.pools??[])]);
      const at=Math.max(...pools.map(pool=>pool.observedAt),indexed?.at??0);
      return sendSnapshot(res,{pools,at,partial:pools.length<ids.length},Date.now()+8000);
    }
    if(Date.now()>=nextRefresh){
      refreshing??=refreshDiscovery().finally(()=>{refreshing=null;});
    }
    if(refreshing)await refreshing;
    if(!recent||Date.now()-recent.at>=retainFor)throw Error('Market feed unavailable');
    return sendSnapshot(res,recent,Math.min(nextRefresh,recent.at+retainFor));
  } catch {
    res.setHeader('Retry-After',String(Math.ceil(retryInterval/1000)));
    return res.status(503).json({error:'Market feed temporarily unavailable.'});
  }
}
