import test from 'node:test';
import assert from 'node:assert/strict';

const sol='solana_So11111111111111111111111111111111111111112';
const ids=['7MB1EMn5JCRT3qbxmtAL79TSWT2TocsC2g2sDBdNtpai','2jEg8XYxnfMK3HBkRtpJ7VBYQYtZM74Fcr4UC3LDCUpD'];
const mint='HSfdFwyYeDuuubXUaxuTJURybQ4rX9ZRJp3w9ro66T9k';

function pool(id,now){
  return {attributes:{address:id,name:'Token / SOL',pool_created_at:new Date(now-1000).toISOString(),reserve_in_usd:'100'},
    relationships:{base_token:{data:{id:'solana_'+mint}},quote_token:{data:{id:sol}},dex:{data:{id:'pumpswap'}}}};
}

function call(handler,query={}){
  const result={status:200,headers:{}};
  return handler({method:'GET',query},{setHeader(name,value){result.headers[name]=value;},
    status(code){result.status=code;return this;},json(body){return {...result,body};}});
}

test('pool refresh keeps the original age of cached sources and retries only the failed source',async t=>{
  const start=Date.parse('2026-01-01T12:00:00Z');
  let now=start, partial=false, calls=[];
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    assert.match(url,/api\.geckoterminal\.com/);
    const primary=url.endsWith('dexes/pumpswap/pools?page=1');
    if(primary&&partial)return new Response(null,{status:429});
    const data=primary?[null,pool(ids[0],now)]:url.endsWith('dexes/pumpswap/pools?page=2')?[pool(ids[1],now)]:[];
    return Response.json({data},{headers:{age:primary?'10':'2'}});
  });
  const {default:handler}=await import('../api/pools.mjs');
  const initial=await call(handler);
  assert.equal(initial.status,200);
  assert.equal(initial.body.servedAt,start);
  assert.equal(initial.body.at,start-2000);
  assert.equal(initial.body.pools.find(p=>p.id===ids[0]).observedAt,start-10000);
  assert.equal(calls.length,3);

  now=start+5000;
  const targeted=await call(handler,{ids:ids[0]});
  assert.equal(targeted.body.servedAt,now);
  assert.equal(targeted.body.pools[0].observedAt,start-10000);
  assert.equal(calls.length,3);

  partial=true;now=start+30000;
  const degraded=await call(handler);
  assert.equal(degraded.body.partial,true);
  assert.equal(degraded.body.pools.find(p=>p.id===ids[0]).observedAt,start-10000);
  assert.equal(degraded.body.pools.find(p=>p.id===ids[1]).observedAt,now-2000);
  assert.equal(calls.length,6);

  now=start+42000;calls=[];
  await call(handler);
  assert.equal(calls.length,1);
  assert.match(calls[0],/dexes\/pumpswap\/pools\?page=1$/);
});
