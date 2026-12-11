import {launchEvents} from '../lib/launch.mjs';

const addr = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const sig = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const confirmed={commitment:'confirmed'};
function request(b) {
  switch(b.op) {
    case 'blockhash': return ['getLatestBlockhash',[confirmed]];
    case 'fee': if(typeof b.message==='string' && b.message.length<=1644 && /^[a-zA-Z0-9+/]+=*$/.test(b.message))return ['getFeeForMessage',[b.message,confirmed]]; break;
    case 'accounts': if(Array.isArray(b.keys)&&b.keys.length>=1&&b.keys.length<=2&&b.keys.every(k=>addr.test(k)))return ['getMultipleAccounts',[b.keys,{...confirmed,encoding:'base64'}]]; break;
    case 'simulate': if(typeof b.bytes==='string'&&b.bytes.length<=1644&&Array.isArray(b.keys)&&b.keys.length===2&&b.keys.every(k=>addr.test(k))&&Number.isSafeInteger(b.slot))return ['simulateTransaction',[b.bytes,{...confirmed,encoding:'base64',sigVerify:false,minContextSlot:b.slot,accounts:{encoding:'base64',addresses:b.keys}}]]; break;
    case 'balance': if(addr.test(b.address)) return ['getBalance',[b.address,confirmed]]; break;
    case 'tx': if(sig.test(b.signature)) return ['getTransaction',[b.signature,{...confirmed,encoding:'jsonParsed',maxSupportedTransactionVersion:0}]]; break;
    case 'launch': if(typeof b.signature==='string'&&sig.test(b.signature)) return ['getTransaction',[b.signature,{...confirmed,encoding:'jsonParsed',maxSupportedTransactionVersion:0}]]; break;
    case 'status': if(sig.test(b.signature)) return ['getSignatureStatuses',[[b.signature],{searchTransactionHistory:true}]]; break;
    case 'valid': if(addr.test(b.hash))return ['isBlockhashValid',[b.hash,{commitment:'finalized'}]]; break;
    case 'submit': if(typeof b.bytes==='string'&& b.bytes.length<=1644 && /^[a-zA-Z0-9+/]+=*$/.test(b.bytes))return ['sendTransaction',[b.bytes,{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:3}]]; break;
  }
}
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).end();
  const args=request(req.body||{});
  if(!args)return res.status(400).json({error:'Invalid wallet request.'});
  let error='Solana RPC unavailable.', unseen;
  for(const url of [process.env.SOLANA_RPC_URL,'https://solana-rpc.publicnode.com','https://api.mainnet-beta.solana.com'].filter(Boolean)){
    try{
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:args[0],params:args[1]}),signal:AbortSignal.timeout(5000)});
      if(!response.ok)continue;
      const body=await response.json();
      if('result' in body){
        if((args[0]==='getTransaction'&&body.result===null)||
           (args[0]==='getSignatureStatuses'&&body.result?.value?.[0]===null)){
          unseen=body.result;continue;
        }
        return res.json({result:req.body?.op==='launch'?launchEvents(body.result):body.result});
      }
      error=String(body.error?.message||error).slice(0,280);
    }catch{}
  }
  if(unseen!==undefined)return res.json({result:unseen});
  return res.status(503).json({error});
}
