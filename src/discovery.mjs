import {ammProgram,pumpProgram} from '../lib/launch.mjs';

const endpoints=['wss://api.mainnet-beta.solana.com','wss://solana-rpc.publicnode.com'];
const priorityInstruction=/^Program log: Instruction: (CreatePool|Migrate|MigrateV2)$/;
const launchInstruction=/^Program log: Instruction: (Create|CreateV2)$/;
const launchNotification=/"Program log: Instruction: (CreatePool|Create|CreateV2|Migrate|MigrateV2)"/;

export function watchLaunches(resolve,onEvents,onStatus){
  let retry=1000,verifying=null,provider=0;
  const pending=new Map();
  const seen=new Map();

  async function drain(){
    if(verifying||!pending.size)return;
    const signature=[...pending].find(([,priority])=>priority)?.[0]||pending.keys().next().value;
    pending.delete(signature);
    verifying=signature;
    try{
      const events=await resolve(signature);
      if(Array.isArray(events)){
        seen.set(signature,Date.now());
        if(seen.size>300)seen.delete(seen.keys().next().value);
        if(events.length)onEvents(events);
      }
    }catch{/* Indexed discovery remains available when RPC verification fails. */}
    finally{verifying=null;}
  }

  function connect(){
    onStatus('Connecting');
    const socket=new WebSocket(endpoints[provider]);
    let lastMessage=Date.now();
    const watchdog=setInterval(()=>{if(Date.now()-lastMessage>25000)socket.close();},5000);
    const ids=new Set([1,2]);
    let flowing=false;
    socket.onopen=()=>{
      [pumpProgram,ammProgram].forEach((program,i)=>{
        socket.send(JSON.stringify({jsonrpc:'2.0',id:i+1,method:'logsSubscribe',
          params:[{mentions:[program]},{commitment:'confirmed'}]}));
      });
    };
    socket.onmessage=({data})=>{
      lastMessage=Date.now();
      if(typeof data==='string'&&data.includes('"logsNotification"')){
        if(!flowing&&!ids.size){flowing=true;retry=1000;onStatus('Connected');}
        if(!launchNotification.test(data))return;
      }
      let msg;
      try{msg=JSON.parse(data);}catch{return;}
      if(ids.has(msg.id)){
        if(msg.error){socket.close();return;}
        ids.delete(msg.id);
      }
      const value=msg.params?.result?.value;
      if(!value||value.err||!value.signature||verifying===value.signature||seen.has(value.signature))return;
      let priority;
      for(const line of value.logs||[]){
        if(priorityInstruction.test(line))priority=true;
        else if(launchInstruction.test(line))priority??=false;
      }
      if(priority===undefined)return;
      if(pending.size>=32){
        if(!priority)return;
        const oldest=[...pending].find(([,isPriority])=>!isPriority)?.[0]||pending.keys().next().value;
        pending.delete(oldest);
      }
      pending.set(value.signature,priority);
      if(priority)void drain();
    };
    socket.onerror=()=>socket.close();
    socket.onclose=()=>{
      clearInterval(watchdog);
      onStatus('Reconnecting');
      provider=(provider+1)%endpoints.length;
      setTimeout(connect,retry);
      retry=Math.min(retry*2,30000);
    };
  }
  setInterval(drain,1250);
  connect();
}

export function launchEvidence(pool,events){
  const forMint=events.filter(event=>event.mint===pool.mint);
  const token=forMint.find(event=>event.type==='token');
  const migration=forMint.find(event=>event.type==='migration'&&event.pool===pool.id);
  const listing=forMint.find(event=>event.type==='pool'&&event.pool===pool.id);
  return {tokenLaunchedAt:token?.at??null,poolCreatedAt:listing?.at??migration?.at??pool.created,
    migratedAt:migration?.at??null,chainSlot:listing?.slot??migration?.slot??null};
}
