const ROOT = 'https://api.geckoterminal.com/api/v2/networks/solana/';
const SOL = 'solana_So11111111111111111111111111111111111111112';
const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
function parse(row) {
  const a=row.attributes, r=row.relationships;
  const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
  return {
    id:a.address, name:String(a.name), mint:r.base_token.data.id.replace(/^solana_/, ''),
    dex:r.dex.data.id, solPair:r.quote_token.data.id===SOL, created:Date.parse(a.pool_created_at),
    price:num(a.base_token_price_quote_token), liquidity:num(a.reserve_in_usd),
    change:a.price_change_percentage?.m5 == null ? null : num(a.price_change_percentage.m5)
  };
}
export default async function handler(req,res) {
  if (req.method!=='GET') return res.status(405).end();
  const raw=req.query.ids;
  const ids=typeof raw==='string'?raw.split(','):[];
  if (raw!==undefined && (!ids.length || ids.length>3 || ids.some(id=>!address.test(id)))) return res.status(400).json({error:'Invalid pool addresses'});
  try {
    const upstream=await fetch(ROOT+(ids.length?'pools/multi/'+ids.join(','):'new_pools?page=1'),{
      headers:{Accept:'application/json;version=20230203'}, signal:AbortSignal.timeout(12000)
    });
    if (!upstream.ok) return res.status(503).json({error:'Market feed unavailable ('+upstream.status+').'});
    const {data}=await upstream.json();
    const pools=data.map(parse).filter(p=>address.test(p.id)&&address.test(p.mint)&&Number.isFinite(p.created));
    res.setHeader('Cache-Control','public, max-age=0, s-maxage=25');
    return res.status(200).json({pools,at:Date.now()});
  } catch {return res.status(503).json({error:'Market feed temporarily unavailable.'});}
}
