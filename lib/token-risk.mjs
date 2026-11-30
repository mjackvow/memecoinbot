// Secondary indexed signals can be unavailable for brand-new mints.
export function profileRisk(info){
  const distribution=info?.holders?.distribution_percentage;
  const dev=info?.developer_holding_percentage;
  if(info?.is_honeypot===true)return {block:'Provider flags this token as a possible honeypot.',coverage:'flagged'};
  if(dev!=null && Number(dev)>=15)return {block:'Reported developer holding is at least 15%.',coverage:'flagged'};
  if(distribution?.top_10!=null && Number(distribution.top_10)>=80)
    return {block:'Reported top ten holders own at least 80%.',coverage:'flagged'};
  return {coverage:distribution?.top_10!=null?'reported':'unknown'};
}
export async function tokenRisk(mint){
  try{
    const r=await fetch('https://api.geckoterminal.com/api/v2/networks/solana/tokens/'+mint+'/info',{signal:AbortSignal.timeout(2500)});
    if(r.ok)return profileRisk((await r.json()).data?.attributes);
  }catch{}
  return {coverage:'unknown'};
}
