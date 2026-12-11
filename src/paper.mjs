import {api} from './network.mjs';
import {candidateDecision,prioritizeLaunches} from './journal.mjs';

export function paperTrader({getFeed,record,update}){
  let running=false,busy=false,session,settings,position,release;
  let nextQuote=0,lastScan='',waiting='';
  const attempted=new Set();
  const status=message=>{waiting=message;update();};

  async function start(config){
    if(running||busy)return;
    if(!navigator.locks)throw Error('Use a browser supporting session locks.');
    busy=true;
    const acquired=await new Promise((resolve,reject)=>{
      navigator.locks.request('poolscope:paper',{ifAvailable:true},lock=>{
        if(!lock){resolve(false);return;}
        return new Promise(done=>{release=done;resolve(true);});
      }).catch(reject);
    }).finally(()=>{busy=false;});
    if(!acquired)throw Error('Paper trading is active in another tab.');
    settings=config;
    session=crypto.randomUUID();
    attempted.clear();
    lastScan='';
    running=true;
    status('Waiting for a screened PumpSwap pool.');
    void step();
  }

  function stop(){
    running=false;
    release?.();release=null;
    position=null;
    status('Paper run paused. Open simulations without a recorded exit remain unresolved.');
  }

  async function step(){
    if(!running||busy||Date.now()<nextQuote)return;
    const id=session;
    busy=true;
    nextQuote=Date.now()+5000;
    const live=()=>running&&id===session;
    const save=(kind,extra)=>record({kind,mode:'paper',session:id,...extra});
    try{
      if(!position){
        const now=Date.now(),feed=prioritizeLaunches(getFeed(),now);
        const scan=feed.map(pool=>({pool,reasons:candidateDecision(pool,{automatic:true,prior:attempted.has(pool.mint),now})}));
        const next=scan.find(row=>!row.reasons.length)?.pool;
        const stamp=scan.map(({pool,reasons})=>[pool.id,pool.observedAt,...reasons].join(':')).join('|');
        if(stamp!==lastScan){
          lastScan=stamp;
          await save('candidate scan',{selected:next?.id??null,candidates:scan});
        }
        if(!live())return;
        if(!next){status('Waiting for a screened PumpSwap pool.');return;}
        position={pool:next,trade:crypto.randomUUID(),readyAt:Date.now()+2000};
        attempted.add(next.mint);
        status('Evaluating '+next.name+' at the next quote.');
        return;
      }

      const current=position;
      const {pool,trade}=current;
      const entry=!current.entryAt;
      if(entry&&Date.now()<current.readyAt)return;
      if(entry){
        const latest=getFeed().find(row=>row.id===pool.id)??pool;
        const reasons=candidateDecision(latest,{automatic:true,now:Date.now()});
        if(reasons.length){await save('paper entry skipped',{pool,trade,reason:reasons.join(' · ')});if(live())position=null;return;}
      }
      if(!entry&&Date.now()-current.entryAt>Math.max(120,settings.hold+30)*1000){
        await save('paper observation ended',{pool,trade});
        if(live())position=null;
        return;
      }
      const kind=entry?'paper buy quote':'paper exit quote';
      try{
        const depth=await api('liquidity',{poolId:pool.id,mint:pool.mint,solUsd:pool.solUsd,
          side:entry?'buy':'sell',units:entry?settings.units:current.units,paper:true});
        if(!live())return;
        const at=Date.now();
        if(at-depth.observedAt>6000||(entry&&depth.observedAt<current.readyAt))throw Error('Quote arrived too late to model a fill.');
        await save(kind,{pool,trade,depth,at});
        if(!live())return;
        if(entry){
          if(!depth.allowed){position=null;status(depth.reason);return;}
          const cost=String(BigInt(settings.units)+BigInt(depth.fee));
          await save('paper entry',{pool,trade,at,cost,hold:settings.hold,units:depth.tokenUnits});
          if(!live())return;
          current.entryAt=at;
          current.units=depth.tokenUnits;
        }
        status('Recording '+pool.name+' quotes for replay.');
      }catch(e){
        if(!live())return;
        await save(kind,{pool,trade,reason:String(e.message).slice(0,200)});
        if(!live())return;
        if(entry)position=null;
        status('Quote unavailable for '+pool.name+'.');
      }
    }catch(e){
      if(live()){stop();status('Paper run paused. '+e.message);}
    }finally{busy=false;update();}
  }
  setInterval(step,1500);
  return {start,stop,get running(){return running;},get busy(){return busy;},get status(){return waiting;}};
}
