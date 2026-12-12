import {inEntryWindow,isPumpSwap} from './market.mjs';

export const tokenPrograms = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
]);
export function venue(dex){
  if(['pump-fun','pumpfun'].includes(dex))return 'pump';
  if(isPumpSwap(dex))return 'pump-amm';
  return null;
}
export function marketFlags(p, now){
  const flags=[];
  if(!p.solPair || !venue(p.dex))flags.push('Unsupported market');
  if(!inEntryWindow(p,now))flags.push('Outside entry window');
  if(!(p.liquidity>=10000))flags.push('Low liquidity');
  if(!(p.buyers>=3 && p.sellers>=2))flags.push('Limited two-way activity');
  if(p.change==null)flags.push('Missing price change');
  else if(p.change<=-25)flags.push('Sharp 5m decline');
  else if(p.change>=100)flags.push('Extreme 5m rise');
  return flags;
}
export function mintFlags(account){
  const mint=account?.data?.parsed?.info;
  if(!tokenPrograms.has(account?.owner)||account?.data?.parsed?.type!=='mint'||mint?.isInitialized!==true||
     !Object.hasOwn(mint,'mintAuthority')||!Object.hasOwn(mint,'freezeAuthority'))return ['Mint data unavailable'];
  const flags=[];
  if(mint.freezeAuthority)flags.push('Freeze authority active');
  if(mint.mintAuthority)flags.push('Mint authority active');
  const metadataOnly=['metadataPointer','tokenMetadata'];
  for(const e of mint.extensions||[])if(!metadataOnly.includes(e.extension))flags.push('Token extension: '+e.extension);
  return flags;
}
export async function screenPools(pools){
  const now=Date.now();
  for(const p of pools)p.flags=marketFlags(p,now);
  const inspect=pools.filter(p=>!p.flags.length);
  const keys=[...new Set(inspect.map(p=>p.mint))];
  if(keys.length){
    let accounts=[];
    const urls=new Set([process.env.SOLANA_RPC_URL,'https://solana-rpc.publicnode.com','https://api.mainnet-beta.solana.com'].filter(Boolean));
    const stop=new AbortController();
    const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'getMultipleAccounts',params:[keys,{encoding:'jsonParsed',commitment:'confirmed'}]});
    let partial=[];
    try{
      accounts=await Promise.any([...urls].map(async url=>{
        const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body,
          signal:AbortSignal.any([stop.signal,AbortSignal.timeout(3500)])});
        if(!r.ok)throw Error('Mint provider unavailable');
        const {result}=await r.json();
        const values=result?.value;
        if(!Array.isArray(values)||values.length!==keys.length)throw Error('Invalid mint data');
        if(values.every(Boolean))return values;
        if(values.filter(Boolean).length>partial.filter(Boolean).length)partial=values;
        throw Error('Mint provider returned incomplete data');
      }));
    }catch{accounts=partial;}
    finally{stop.abort();}
    for(const p of inspect)p.flags.push(...mintFlags(accounts[keys.indexOf(p.mint)]));
  }
  return pools.sort((a,b)=>Number(!b.flags.length)-Number(!a.flags.length) ||
    Math.min(b.buyers,b.sellers)-Math.min(a.buyers,a.sellers)||b.liquidity-a.liquidity);
}
