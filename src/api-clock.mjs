// Compare server and chain times on the browser clock without changing the
// age of a cached snapshot. A CDN can send a new Date for an old response.
export function alignApiTimes(path,data,headers,receivedAt){
  const date=Date.parse(headers.get('Date'));
  const parsedAge=Number(headers.get('Age'));
  const cacheAge=Number.isFinite(parsedAge)?Math.max(0,parsedAge)*1000:0;
  const served=Number.isFinite(data.servedAt)?data.servedAt+cacheAge:NaN;
  const reference=Number.isFinite(date)?Math.max(date,Number.isFinite(served)?served:date):served;
  const shift=Number.isFinite(reference)?receivedAt-reference:0;
  const localTime=at=>Number.isFinite(at)?at+shift:at;
  const depth=value=>({...value,observedAt:localTime(value.observedAt)});
  const event=value=>({...value,at:localTime(value.at)});
  if(path==='pools'||path.startsWith('pools?'))return {...data,at:localTime(data.at),
    pools:data.pools?.map(p=>({...p,created:localTime(p.created),observedAt:localTime(p.observedAt??data.at)}))};
  if(path==='launches')return {...data,at:localTime(data.at),events:data.events?.map(event)};
  if(path==='wallet/launch'&&Array.isArray(data.result))
    return {...data,result:data.result.map(event)};
  if(path==='liquidity'&&Number.isFinite(data.observedAt))return depth(data);
  if(path==='order'&&data.depth)return {...data,depth:depth(data.depth)};
  return data;
}
