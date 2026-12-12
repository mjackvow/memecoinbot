import {ammProgram,launchEvents,pumpProgram} from '../lib/launch.mjs';

const endpoints=['wss://api.mainnet-beta.solana.com','wss://api.mainnet.solana.com'];
const priority=/"Program log: Instruction: (CreatePool|Migrate|MigrateV2)"/;
const launch=/"Program log: Instruction: (Create|CreateV2)"/;
let snapshot,refreshing;

function sample(endpoint){
  return new Promise(resolve=>{
    const signatures=new Map();
    let streamed=false,closed=false;
    const socket=new WebSocket(endpoint);
    const timer=setTimeout(finish,4200);
    function finish(){
      if(closed)return;
      closed=true;
      clearTimeout(timer);
      socket.close();
      resolve({streamed,signatures});
    }
    socket.onopen=()=>{
      [pumpProgram,ammProgram].forEach((program,i)=>socket.send(JSON.stringify({jsonrpc:'2.0',id:i+1,
        method:'logsSubscribe',params:[{mentions:[program]},{commitment:'confirmed'}]})));
    };
    socket.onmessage=({data})=>{
      if(typeof data!=='string'||!data.includes('"logsNotification"'))return;
      streamed=true;
      const important=priority.test(data);
      if(!important&&!launch.test(data))return;
      const value=JSON.parse(data).params?.result?.value;
      if(!value?.signature||value.err)return;
      if(signatures.size<16||important)signatures.set(value.signature,important||signatures.get(value.signature)===true);
      if(signatures.size>=24)finish();
    };
    socket.onerror=finish;
    socket.onclose=finish;
  });
}

async function verify(signature){
  for(const url of [process.env.SOLANA_RPC_URL,'https://api.mainnet-beta.solana.com','https://solana-rpc.publicnode.com'].filter(Boolean)){
    try{
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getTransaction',params:[signature,
          {commitment:'confirmed',encoding:'jsonParsed',maxSupportedTransactionVersion:0}]}),
        signal:AbortSignal.timeout(2300)});
      if(!response.ok)continue;
      const {result}=await response.json();
      if(result)return launchEvents(result);
    }catch{/* Try the next available RPC. */}
  }
  return [];
}

async function collect(){
  let result;
  for(const endpoint of endpoints){
    result=await sample(endpoint);
    if(result.streamed)break;
  }
  const signatures=[...result.signatures].sort((a,b)=>Number(b[1])-Number(a[1])).slice(0,5);
  const events=(await Promise.all(signatures.map(([signature])=>verify(signature)))).flat();
  return {at:Date.now(),streamed:result.streamed,events};
}

export default async function handler(req,res){
  if(req.method!=='GET')return res.status(405).end();
  try{
    if(!snapshot||Date.now()-snapshot.at>4500){
      refreshing??=collect().then(result=>{snapshot=result;}).finally(()=>{refreshing=null;});
      await refreshing;
    }
    res.setHeader('Cache-Control','public, max-age=0, s-maxage=4');
    return res.json({...snapshot,servedAt:Date.now()});
  }catch{return res.status(503).json({error:'On-chain launch relay unavailable.'});}
}
