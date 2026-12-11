import {screenPools} from '../lib/screen.mjs';
const ROOT = 'https://api.geckoterminal.com/api/v2/networks/solana/';
const SOL = 'solana_So11111111111111111111111111111111111111112';
const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
function parse(row) {
  const a=row.attributes, r=row.relationships;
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
let recent,refreshing;
async function readPools(paths){
  const results=await Promise.allSettled(paths.map(async path=>{
    const upstream=await fetch(ROOT+path,{
      headers:{Accept:'application/json;version=20230203'},signal:AbortSignal.timeout(7000)
    });
    if(!upstream.ok)throw Error('Market feed unavailable');
    const {data}=await upstream.json();
    const rows=Array.isArray(data)?data:data?[data]:[];
    return rows.map(parse).filter(p=>address.test(p.id)&&address.test(p.mint)&&Number.isFinite(p.created));
  }));
  const pages=results.filter(r=>r.status==='fulfilled');
  if(!pages.length)throw Error('Market feed unavailable');
  const pools=[...new Map(pages.flatMap(r=>r.value).map(p=>[p.id,p])).values()];
  await screenPools(pools);
  return {pools,at:Date.now()};
}
export default async function handler(req,res) {
  if (req.method!=='GET') return res.status(405).end();
  const raw=req.query.ids;
  const ids=typeof raw==='string'?raw.split(','):[];
  if (raw!==undefined && (!ids.length || ids.length>3 || ids.some(id=>!address.test(id)))) return res.status(400).json({error:'Invalid pool addresses'});
  try {
    if(ids.length){
      const cached=recent&&Date.now()-recent.at<15000?
        ids.map(id=>recent.pools.find(pool=>pool.id===id)).filter(Boolean):[];
      const missing=ids.filter(id=>!cached.some(pool=>pool.id===id));
      let indexed={pools:[],at:recent?.at};
      try{
        if(missing.length)indexed=await readPools([missing.length===1?'pools/'+missing[0]:'pools/multi/'+missing.join(',')]);
      }catch(e){if(!cached.length)throw e;}
      const pools=[...cached.map(pool=>({...pool,observedAt:recent.at})),
        ...indexed.pools.map(pool=>({...pool,observedAt:indexed.at}))];
      res.setHeader('Cache-Control','public,max-age=0,s-maxage=8');
      return res.json({pools,at:indexed.at});
    }
    // Share discovery requests between concurrent browser sessions on this instance.
    if(!recent||Date.now()-recent.at>45000){
      refreshing??=readPools(['new_pools?page=1','new_pools?page=2','new_pools?page=3',
        'dexes/pumpswap/pools?page=1','dexes/pumpswap/pools?page=2'])
        .then(snapshot=>{recent=snapshot;}).finally(()=>{refreshing=null;});
      try{await refreshing;}catch(e){if(!recent||Date.now()-recent.at>=60000)throw e;}
    }
    const ttl=Math.max(0,45-Math.ceil((Date.now()-recent.at)/1000));
    res.setHeader('Cache-Control','public,max-age=0,s-maxage='+ttl);
    return res.json(recent);
  } catch {return res.status(503).json({error:'Market feed temporarily unavailable.'});}
}
