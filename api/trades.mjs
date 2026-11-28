export default async function handler(req,res){
  if(req.method!=='GET')return res.status(405).end();
  const {pool}=req.query;
  if(typeof pool!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool))return res.status(400).json({error:'Invalid pool.'});
  try{
    const r=await fetch('https://api.geckoterminal.com/api/v2/networks/solana/pools/'+pool+'/trades',{signal:AbortSignal.timeout(9000)});
    if(!r.ok)throw Error();
    const {data}=await r.json();
    res.setHeader('Cache-Control','public,max-age=0,s-maxage=15');
    res.json({trades:data.slice(0,30).map(({attributes:a})=>({side:a.kind,usd:a.volume_in_usd,time:a.block_timestamp,sig:a.tx_hash}))});
  }catch{res.status(503).json({error:'Pool trades unavailable.'});}
}
