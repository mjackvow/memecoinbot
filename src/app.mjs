import {walletControls} from './wallet-controls.mjs';
import {solTransfer} from './trading-wallet.mjs';
import {api,rpc,prepare,sign} from './network.mjs';
import {buyUnits,receipt,positions,decimal,eligible,closedResults,priceExit,isWithdrawal,livePerformance} from './ledger.mjs';
import {radar} from './radar.mjs';
import {launchEvidence,watchLaunches} from './discovery.mjs';
import {appendEvents,candidateDecision,prioritizeLaunches,readEvents,replay} from './journal.mjs';
import {paperTrader} from './paper.mjs';
import {freshMarket,isPumpSwap,launchWindow,activePoolWindow} from '../lib/market.mjs';
const $=id=>document.getElementById(id);
const clock=t=>new Date(t).toLocaleTimeString();
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const holdKey='poolscope:holding-time-seconds:v2';
const validHoldingTime=seconds=>Number.isInteger(seconds)&&seconds>=1&&seconds<=300;
function rememberHoldingTime(seconds){
  try{localStorage.setItem(holdKey,String(seconds));}catch{/* Preference storage can be disabled. */}
}
try{
  const saved=localStorage.getItem(holdKey);
  const previous=Number(localStorage.getItem('poolscope:holding-time-seconds'));
  const seconds=saved===null&&previous!==20?previous:Number(saved);
  if(validHoldingTime(seconds))$('delay').value=String(seconds);
  if(saved===null)rememberHoldingTime(Number($('delay').value));
}catch{/* Use the HTML default. */}
$('delay').addEventListener('change',()=>{
  const seconds=Number($('delay').value);
  if(validHoldingTime(seconds))rememberHoldingTime(seconds);
});
const key=a=>'poolscope:mainnet:v1:'+a;
const load=a=>a?JSON.parse(localStorage.getItem(key(a))||'[]'):[];
let owner='',wallet=null,generation=0,running=false,busy=false,history=[],balance=null;
let feed=[],feedAt=0,view='feed',market=null,tape=[],tapeLabel='',marketJob=0;
let indexedPools=[],streamStatus='Connecting',relayStatus='',relayBusy=false,journalRows=[],journalError='',replayLabel='',lastScan='';
const events=new Map(),launchPools=new Map(),fills=new Map(),marks=new Map();
let marking=false;
let protection,nextMark=0;
let entryAmount,exitDelay,feedBusy=false,nextFeedPoll=0,feedError='',feedPartial=false;
const activeFeedInterval=12000;
const retryFeedInterval=4000;
const skipped=new Map();
let retryAt=0,retryMs=2000;
function defer(message){
  retryAt=Date.now()+retryMs;
  say(message+' Retrying in '+Math.ceil(retryMs/1000)+'s.');
  retryMs=Math.min(30000,retryMs*2);
}
const say=t=>{$('message').textContent=t;};
const hint=e=>String(e?.message||e).slice(0,280);
async function record(events){
  await appendEvents(events.map(event=>({at:Date.now(),...event})));
  journalError='';
  if(view==='journal')await refreshJournal();
}
function log(event){
  void record(Array.isArray(event)?event:[event]).catch(e=>{
    journalError='Journal could not save: '+hint(e);
    if(view==='journal')render();
  });
}
async function refreshJournal(){
  try{journalRows=await readEvents(100);}catch(e){journalError=hint(e);}
  if(view==='journal')render();
}
const paper=paperTrader({getFeed:()=>feed,record:event=>record([event]),update:()=>render()});
const poolQuote=(p,side,units)=>api('liquidity',{poolId:p.id,mint:p.mint,solUsd:p.solUsd,side,units});
let parentAddress='',releaseRun=null,runId='',maxBuys=0,starting=false,withdrawing=false;
const controls=walletControls({
  parent:()=>parentAddress,
  canSwitch:()=>!running&&!busy&&!starting,
  activate:signer=>{
    account(signer?signer.publicKey.toBase58():parentAddress);
    say(signer?'Trading wallet unlocked. Fund its address, set the buy limit, then start automatic trading.':'Phantom approval mode.');
  }
});
function stop(){running=false;generation++;releaseRun?.();releaseRun=null;render();}
function setParent(addr){controls.reset();parentAddress=addr;account(addr);}
function autoVenue(p){return isPumpSwap(p.dex);}
function hasFreshMarket(automatic,now=Date.now()){
  return feed.some(p=>(!automatic||autoVenue(p))&&freshMarket(p,now));
}

function account(a){
  $('withdrawDialog').close();
  stop();owner=a;balance=null;skipped.clear();marks.clear();lastScan='';nextMark=0;retryAt=0;retryMs=2000;
  try{history=load(a);}catch{owner='';history=[];say('Cannot read this wallet session. Check browser storage.');}
  render();if(owner){refreshBalance();tick();}
}
const changed=pk=>{setParent(pk?.toString()||'');say('Wallet account changed. Bot paused.');};
function detach(){
  wallet?.removeListener?.('disconnect',detach);wallet?.removeListener?.('accountChanged',changed);
  wallet=null;setParent('');say('');
}
function chooser(){
  const p=window.phantom?.solana||(window.solana?.isPhantom?window.solana:null);
  $('providers').replaceChildren();$('walletInfo').textContent='';
  if(p){
    const b=button('Connect Phantom',async()=>{
      b.disabled=true;
      try{const r=await p.connect();if(!$('dialog').open)return;detach();wallet=p;
        wallet.on('disconnect',detach);wallet.on('accountChanged',changed);
        setParent((r.publicKey||p.publicKey).toString());$('dialog').close();say('Connected. Review the amount and exit delay, then start the bot.');
      }catch(e){$('walletInfo').textContent=hint(e);}finally{b.disabled=false;}
    });$('providers').append(b);
  }else{$('providers').append(link('Get Phantom','https://phantom.com/download'));$('walletInfo').textContent='Enable the Phantom extension or open this site in the Phantom mobile browser.';}
  $('dialog').showModal();
}
$('close').onclick=()=>$('dialog').close();
$('wallet').onclick=async()=>{if(!owner)return chooser();const p=wallet;detach();try{await p?.disconnect();}catch{}};
$('run').onclick=async()=>{
  if(starting||withdrawing)return;
  if(running){stop();say('Paused. Pending transactions continue to be tracked.');return;}
  if(!owner)return chooser();
  try{entryAmount=$('amount').value.trim();buyUnits(entryAmount);exitDelay=Number($('delay').value);
    if(!validHoldingTime(exitDelay))throw Error('Choose a holding time from 1 to 300 seconds.');
    rememberHoldingTime(exitDelay);
    protection={};
    for(const id of ['profit','loss','trail']){
      if(!$(id).value && !$(id).validity.badInput)continue;
      const bps=Math.round(Number($(id).value)*100);
      if(!$(id).validity.valid || !Number.isSafeInteger(bps)||bps<=0)throw Error('Check the price-based exit percentages.');
      protection[id]=bps;
    }
    if(!navigator.locks)throw Error('Use a browser supporting wallet-session locks.');
    const a=owner,g=generation;
    void poll();
    if(!hasFreshMarket(Boolean(controls.signer)))void relayLaunches();
    if(controls.signer){
      maxBuys=Number($('entryLimit').value);
      if(!Number.isInteger(maxBuys)||maxBuys<1||maxBuys>100)throw Error('Choose 1–100 buy attempts for this run.');
      starting=true;render();
      try{
        const value=(await rpc('balance',{address:a})).value;
        if(!positions(load(a)).length&&!load(a).some(t=>t.state==='pending')&&BigInt(value)<buyUnits(entryAmount)+8000000n)
          throw Error('Fund the trading wallet with the entry amount plus at least 0.008 SOL for fees and rent.');
        if(g!==generation||owner!==a)return;
        let acquired;
        const ready=new Promise(resolve=>{acquired=resolve;});
        navigator.locks.request(key(a)+':run',{ifAvailable:true},lock=>{
          if(!lock||generation!==g||owner!==a){acquired(false);return;}
          return new Promise(resolve=>{releaseRun=resolve;acquired(true);});
        }).catch(()=>acquired(false));
        if(!await ready)throw Error('This trading wallet is active in another tab.');
        if(g!==generation||owner!==a){releaseRun?.();releaseRun=null;return;}
        runId=crypto.randomUUID();
      }finally{starting=false;render();}
    }
    running=true;generation++;lastScan='';retryAt=0;retryMs=2000;
    say(controls.signer?'Automatic trading active. Scanning for a screened PumpSwap pair.':'Scanning for an eligible pair. Phantom will request approval for each swap.');render();tick();
  }catch(e){say(hint(e));}
};
function save(a,rows){localStorage.setItem(key(a),JSON.stringify(rows));if(owner===a){history=rows;render();}}
window.addEventListener('storage',e=>{if(owner&&e.key===key(owner)){history=load(owner);render();}});
async function refreshBalance(){
  const a=owner;if(!a)return;
  try{const {value}=await rpc('balance',{address:a});if(a===owner)balance=value;}
  catch{if(a===owner)balance=null;}render();
}
async function markPositions(){
  if(marking||!owner)return;
  const a=owner,g=generation,held=positions(history).filter(p=>!p.dex||autoVenue(p));
  if(!held.length)return;
  marking=true;
  try{
    for(const p of held){
      let depth,reason;
      try{depth=await poolQuote(p,'sell',p.units);}
      catch(e){reason=hint(e);}
      if(a!==owner||g!==generation)return;
      const previous=marks.get(p.mint)?.depth;
      const entryReserve=p.depth?.solReserve??previous?.solReserve;
      const dropped=depth&&entryReserve&&BigInt(depth.solReserve)*100n<BigInt(entryReserve)*80n;
      marks.set(p.mint,{depth,reason,dropped});
      log({kind:'position mark',mode:'live',wallet:a,pool:{id:p.id,mint:p.mint,name:p.name},depth,reason,reserveDrop:Boolean(dropped)});
    }
    if(view==='positions'||view==='ledger')render();
  }finally{marking=false;}
}
function updateFeed(){
  const now=Date.now();
  const pools=new Map(indexedPools.map(pool=>[pool.id,pool]));
  for(const [id,pool] of launchPools){
    if(now-pool.observedAt>60000){launchPools.delete(id);continue;}
    if((pools.get(id)?.observedAt??0)<pool.observedAt)pools.set(id,pool);
  }
  const traces=[...events.values()];
  feed=[...pools.values()].map(pool=>({...pool,...launchEvidence(pool,traces)}));
  feedAt=feed.reduce((latest,pool)=>Math.max(latest,pool.observedAt),0);
  $('feedStatus').textContent='Pool feed · '+(feedAt?clock(feedAt):'Waiting')+' · '+feed.length+' pairs · '+
    feed.filter(p=>freshMarket(p,now)&&eligible(p)&&(!controls.signer||autoVenue(p))).length+' pass screening · On-chain stream '+
    (streamStatus==='Connected'?'connected':relayStatus||streamStatus.toLowerCase())+
    (feedError?' · Index refresh failed: '+feedError:feedPartial?' · Partial index results':'');
}
async function onLaunches(incoming){
  for(const e of incoming){
    events.set(e.type+':'+(e.pool??e.mint),e);
    if(e.pool&&!fills.has(e.pool)&&!launchPools.has(e.pool))fills.set(e.pool,{until:Date.now()+120000,next:0});
  }
  for(const [id,e] of events)if(e.at<Date.now()-1800000)events.delete(id);
  updateFeed();
  await refreshLaunchPools();
}
let launchRefresh=false;
async function refreshLaunchPools(){
  if(launchRefresh)return;
  const now=Date.now();
  for(const [id,job] of fills)if(now>job.until)fills.delete(id);
  const ids=[...fills].filter(([,job])=>now>=job.next).slice(0,3).map(([id])=>id);
  if(!ids.length)return;
  launchRefresh=true;
  for(const id of ids)fills.get(id).next=now+15000;
  try{
    const data=await api('pools?ids='+ids.join(','));
    for(const p of data.pools){
      if(!ids.includes(p.id))continue;
      launchPools.set(p.id,{...p,observedAt:p.observedAt??data.at});
      if(freshMarket(launchPools.get(p.id),Date.now())&&!p.flags.length)fills.delete(p.id);
    }
    updateFeed();
    render();
    if(running)void tick();
  }catch{/* The index can take time to publish an on-chain listing. */}
  finally{launchRefresh=false;}
}
async function relayLaunches(){
  if(relayBusy||streamStatus==='Connected'||(document.hidden&&!running&&!starting&&!paper.running))return;
  relayBusy=true;
  try{
    const data=await api('launches');
    relayStatus=data.streamed?'sampling via server':'waiting for events';
    await onLaunches(data.events);
  }catch{
    relayStatus='unavailable · using pool index';
    updateFeed();
  }finally{relayBusy=false;}
}
async function poll(){
  if(feedBusy)return;feedBusy=true;
  try{
    const data=await api('pools');
    indexedPools=data.pools;
    feedError='';
    feedPartial=data.partial===true;
    for(const [mint,reason] of skipped)if(reason.until<=Date.now())skipped.delete(mint);
  }catch(e){feedError=hint(e);}
  finally{
    feedBusy=false;
    updateFeed();
    const active=starting||running||paper.running;
    const automatic=paper.running||Boolean(controls.signer);
    nextFeedPoll=Date.now()+(active?(feedError||!hasFreshMarket(automatic)?retryFeedInterval:activeFeedInterval):30000);
    render();
  }
  if(running)void tick();
  if(view==='market')await marketTrades(market||feed[0]);
}
function refreshWhenDue(){
  if(Date.now()>=nextFeedPoll)void poll();
}
window.addEventListener('online',()=>{void poll();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshWhenDue();});
async function marketTrades(p){
  if(!p)return;const job=++marketJob;market=p;tape=[];tapeLabel='Loading trades for '+p.name+'…';render();
  try{const data=await api('trades?pool='+encodeURIComponent(p.id));if(job!==marketJob)return;tape=data.trades;tapeLabel='No recent trades for '+p.name+'.';}
  catch(e){if(job!==marketJob)return;tapeLabel=hint(e);}render();
}
$('refresh').onclick=()=>{poll();refreshBalance();};
async function reconcile(a,rows,r){
  function finish(result){
    Object.assign(r,result);delete r.signedBytes;save(a,rows);
    log({kind:'transaction '+r.state,mode:'live',wallet:a,side:r.side,pool:{id:r.id,mint:r.mint,name:r.name},signature:r.sig,solDelta:r.solDelta,fee:r.fee});
    if(a!==owner)return;
    refreshBalance();
    if(r.side==='buy'&&r.state==='confirmed')void markPositions();
    if(r.state==='failed'){
      if(!r.automatic || isWithdrawal(r)){stop();say('Transaction failed on-chain. Review My trades.');}
      else if(r.side==='buy')say('Buy failed on-chain. Continuing the scan.');
      else{
        const failures=rows.filter(t=>t.mint===r.mint&&t.side==='sell'&&t.runId===r.runId&&t.state==='failed').length;
        if(failures>=3){stop();say('Three sells failed on-chain. Position remains open. Inspect the signatures before restarting.');}
        else defer('Sell failed on-chain. Position remains open.');
      }
    }else say(r.side==='buy'?'Buy confirmed. Exit timer started.':isWithdrawal(r)?'SOL withdrawal confirmed.':'Sell confirmed.');
  }
  const tx=await rpc('tx',{signature:r.sig});
  if(tx){finish(receipt(tx,r));return;}
  const status=(await rpc('status',{signature:r.sig})).value[0];
  if(status){
    if(status.err&&['confirmed','finalized'].includes(status.confirmationStatus))finish({state:'failed'});
    else if(owner===a)say('Transaction seen on-chain. Waiting for the confirmed receipt.');
    return;
  }
  const age=Date.now()-r.time;
  if(r.signedBytes && running && age<90000 && Date.now()-(r.lastSent||r.time)>10000){
    r.lastSent=Date.now();save(a,rows);
    await rpc('submit',{bytes:r.signedBytes});return;
  }
  if(age<180000)return;
  const valid=await rpc('valid',{hash:r.hash});if(valid.value)return;
  if((await rpc('status',{signature:r.sig})).value[0])return;
  r.state='expired';delete r.signedBytes;save(a,rows);
  log({kind:'transaction expired',mode:'live',wallet:a,side:r.side,pool:{id:r.id,mint:r.mint,name:r.name},signature:r.sig});
  if(a===owner){if(!r.automatic)stop();say('Transaction expired without confirmation. '+(running?'Bot is checking the next action.':'Review My trades.'));}

}
async function trade(a,rows,p,side,manual,checkPrice=false){
  const g=generation,provider=controls.signer||wallet;
  const active=()=>g===generation&&a===owner&&provider===(controls.signer||wallet)&&provider.publicKey?.toString()===a&&(running||manual);
  const amount=side==='buy'?entryAmount:decimal(p.units,p.decimals);
  const inputUnits=side==='buy'?buyUnits(amount):BigInt(p.units);
  const record={automatic:Boolean(controls.signer),runId,protection:side==='buy'?protection:p.protection,id:p.id,name:p.name,mint:p.mint,dex:p.dex,solUsd:p.solUsd,owner:a,side,amount,inputUnits:String(inputUnits),delay:side==='buy'?exitDelay:p.delay};
  const details={mode:'live',wallet:a,runId,side,pool:{id:p.id,mint:p.mint,name:p.name},amount};
  let tx;
  try{
    if(!active())return;
    say('Checking '+side+' of '+p.name+'…');
    if(side==='buy'){
      const reserve=record.automatic?8000000n:3000000n;
      const checkBalance=async()=>{
        const {value}=await rpc('balance',{address:a});
        if(inputUnits+reserve>BigInt(value))throw Error('Insufficient SOL for this entry plus a '+decimal(reserve,9)+' SOL fee and account reserve.');
      };
      [tx]=await Promise.all([prepare(record),checkBalance()]);
    }else tx=await prepare(record);
  }
  catch(e){
    log({...details,kind:'swap preparation failed',reason:hint(e),depth:e.depth??record.depth,route:record.route,simulation:record.simulation});
    if(!active())return;
    if(['NO_ROUTE','PREFLIGHT','RISK_FLAG'].includes(e.code)){
      if(side==='buy'){
        const blockUntil=e.code==='RISK_FLAG'?p.created+(autoVenue(p)?activePoolWindow:launchWindow):Date.now()+120000;
        skipped.set(p.mint,{until:blockUntil,reason:hint(e)});
        say('Skipped '+p.name+' · '+hint(e)+' Scanning other pairs.');
      }else if(running)defer('Exit pending for '+p.name+' · '+hint(e));
      else say('Exit unavailable for '+p.name+' · '+hint(e)+' Position remains open.');
      return;
    }
    throw e;
  }
  log({...details,kind:'swap simulated',route:record.route,depth:record.depth,simulation:record.simulation,holderCoverage:record.holderCoverage});
  if(!active())return;
  if(side==='buy'&&record.depth&&Date.now()-record.depth.observedAt>20000){
    log({...details,kind:'entry skipped',reason:'Exit liquidity snapshot was too old by signing time.'});
    skipped.set(p.mint,{until:Date.now()+15000,reason:'Exit liquidity snapshot expired'});
    return;
  }
  if(side==='sell'){
    record.exitReason=manual?'Manual sell':'Time exit';
    if(checkPrice){
      const net=BigInt(record.expectedNet),cost=-BigInt(p.solDelta);
      const previous=BigInt(p.peakNet||0),peak=net>previous?net:previous;
      if(peak>previous){rows.find(r=>r.sig===p.sig).peakNet=peak.toString();save(a,rows);}
      const trigger=priceExit(p.protection,cost,net,peak);
      if(trigger)record.exitReason=trigger;
      else if(Date.now()<p.confirmedAt+p.delay*1000){say('Monitoring '+p.name+' · estimated sell proceeds '+decimal(net,9)+' SOL');return;}
    }
  }
  say((controls.signer?'Trading wallet signing '+side:'Approve '+side+' in Phantom')+' · '+amount+(side==='buy'?' SOL':' tokens')+' · '+p.name+(side==='buy'&&record.holderCoverage==='unknown'?' · Holder concentration unknown':''));
  let signed;
  try{signed=await sign(provider,tx);}
  catch(e){log({...details,kind:'signature unavailable',reason:hint(e)});throw e;}
  if(!active())return;
  Object.assign(record,{sig:signed.sig,hash:signed.hash,signedBytes:signed.bytes,time:Date.now(),state:'pending'});
  // Persist the signature before submitting so an interrupted response cannot trigger a duplicate.
  rows.push(record);save(a,rows);
  log({...details,kind:'transaction signed',signature:signed.sig});
  try{
    const sig=await rpc('submit',{bytes:signed.bytes});
    if(sig!==record.sig)throw Error('Checking submission signature against chain status.');
  }catch(e){log({...details,kind:'submission uncertain',signature:signed.sig,reason:hint(e)});throw e;}
  if(a===owner){retryMs=2000;say('Submitted '+side+'. Waiting for chain confirmation.');}
}
async function tick(manualMint=null){
  const a=owner;if(!a||busy||!navigator.locks||(!manualMint&&Date.now()<retryAt))return;
  const g=generation;busy=true;
  try{await navigator.locks.request(key(a),{ifAvailable:true},async lock=>{
    if(!lock||owner!==a||generation!==g)return;
    const rows=load(a);history=rows;const pending=rows.find(t=>t.state==='pending');
    if(pending){await reconcile(a,rows,pending);return;}
    const held=positions(rows);
    const sell=manualMint?held.find(p=>p.mint===manualMint):held.find(p=>running&&Date.now()>=p.confirmedAt+p.delay*1000);
    if(sell){await trade(a,rows,sell,'sell',Boolean(manualMint));return;}
    if(running&&!manualMint&&held.length && Object.keys(held[0].protection||{}).length && Date.now()>=nextMark){
      nextMark=Date.now()+8000;
      await trade(a,rows,held[0],'sell',false,true);return;
    }
    if(manualMint||!running||held.length)return;
    if(controls.signer&&rows.filter(r=>r.side==='buy'&&r.runId===runId).length>=maxBuys){
      stop();say('Run complete. Buy limit reached and positions closed.');return;
    }
    const now=Date.now(),automatic=Boolean(controls.signer);
    if(!hasFreshMarket(automatic,now)){
      refreshWhenDue();
      say(feedError?'Market feed unavailable. Retrying shortly · '+feedError:
        feedBusy?'Refreshing market data…':'No fresh '+(automatic?'PumpSwap ':'')+'pools yet. Retrying shortly.');
      return;
    }
    const recordedMints=new Set(rows.map(r=>r.mint));
    const candidates=prioritizeLaunches(feed,now).map(pool=>({pool,reasons:candidateDecision(pool,{automatic,
      now,prior:recordedMints.has(pool.mint),cooldown:skipped.get(pool.mint)?.until>now?'Route retry cooldown':null})}));
    const next=candidates.find(({reasons})=>!reasons.length)?.pool;
    const stamp=candidates.map(({pool,reasons})=>[pool.id,pool.observedAt,...reasons].join(':')).join('|');
    if(lastScan!==stamp){
      lastScan=stamp;
      log({kind:'candidate scan',mode:'live',wallet:a,runId,selected:next?.id??null,candidates});
    }
    if(next)await trade(a,rows,next,'buy',false);
    else{
      const supported=candidates.filter(({pool})=>!automatic||autoVenue(pool));
      const reasons=new Map();
      for(const candidate of supported)for(const reason of candidate.reasons)reasons.set(reason,(reasons.get(reason)||0)+1);
      const summary=[...reasons].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([reason,count])=>reason+' ('+count+')').join(' · ');
      say('No eligible entry · '+supported.length+' supported pools'+(summary?' · '+summary:'')+'. Scanning again as market data updates.');
    }
  });}
  catch(e){if(a===owner&&generation===g){
    if(e.code==='TEMPORARY'||e.name==='TimeoutError'||e.name==='TypeError'&&/fetch/i.test(e.message))
      defer(history.some(t=>t.state==='pending')?'Waiting for confirmation of the recorded signature.':hint(e));
    else{stop();say(hint(e)+' Bot paused.'+(history.some(t=>t.state==='pending')?' Tracking the submitted signature.':''));}
  }}
  finally{busy=false;render();}
}
function el(tag,t,cls){const n=document.createElement(tag);n.textContent=t;if(cls)n.className=cls;return n;}
function link(text,url){const a=el('a',text);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;}
function button(t,fn){const b=el('button',t);b.onclick=fn;return b;}
function sigLink(sig){return link(sig.slice(0,7)+'…','https://solscan.io/tx/'+encodeURIComponent(sig));}
function sol(value){
  const amount=BigInt(value);
  return (amount<0n?'−':'')+decimal(amount<0n?-amount:amount,9)+' SOL';
}
function age(at){
  if(!Number.isFinite(at))return '—';
  const seconds=Math.max(0,Math.floor((Date.now()-at)/1000));
  return seconds<60?seconds+'s':Math.floor(seconds/60)+'m';
}
let depthJob=0;
$('closeDepth').onclick=()=>$('depthDialog').close();
async function inspectDepth(pool){
  const job=++depthJob;
  $('depthStatus').textContent='Reading on-chain reserves…';
  $('lpOwners').replaceChildren();
  $('depthDialog').showModal();
  try{
    const depth=await api('liquidity',{poolId:pool.id,mint:pool.mint,side:'buy',
      units:buyUnits($('amount').value.trim()).toString(),solUsd:pool.solUsd,inspectLp:true});
    if(job!==depthJob)return;
    $('depthStatus').textContent=pool.name+' · '+sol(depth.solReserve)+' available SOL reserve · Estimated exit '+
      sol(depth.sellNet)+' · Stressed exit '+sol(depth.stressNet)+(depth.reason?' · '+depth.reason:'')+
      (depth.lp?.supply==='0'?' · No outstanding tokens for this LP mint.':
        depth.lp?.owners?.length?' · Largest LP token accounts and reported owners below. Lock status unknown.':
          ' · LP holder data unavailable.');
    for(const holder of depth.lp?.owners||[]){
      const share=BigInt(depth.lp.supply)>0n?Number(BigInt(holder.units)*10000n/BigInt(depth.lp.supply))/100:0;
      const item=el('li','');
      const address=holder.owner??holder.account;
      item.append(link(share+'% · '+address,'https://solscan.io/account/'+address));
      $('lpOwners').append(item);
    }
  }catch(e){if(job===depthJob)$('depthStatus').textContent=hint(e);}
}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{
  view=b.dataset.view;render();
  if(view==='market')marketTrades(market||feed[0]);
  if(view==='journal')void refreshJournal();
});
$('paperRun').onclick=async()=>{
  if(paper.running){paper.stop();return;}
  try{
    const units=buyUnits($('amount').value.trim()).toString();
    const hold=Number($('delay').value);
    if(!validHoldingTime(hold))throw Error('Choose a holding time from 1 to 300 seconds.');
    void poll();
    await paper.start({units,hold});
  }catch(e){$('paperStatus').textContent=hint(e);}
};
$('replay').onclick=async()=>{
  try{
    const hold=Number($('replayHold').value);
    if(!validHoldingTime(hold))throw Error('Choose a holding time from 1 to 300 seconds.');
    const events=await readEvents();
    const baseline=replay(events),comparison=replay(events,hold);
    const result=r=>r.wins+'/'+r.closed+' wins, '+sol(r.net)+' closed P&L, '+sol(r.drawdown)+' closed drawdown, '+
      r.open+' unresolved with '+sol(r.openCost)+' entry cost';
    replayLabel='Original holds · '+result(baseline)+' | '+hold+'s replay · '+result(comparison);
  }catch(e){replayLabel=hint(e);}
  render();
};
$('exportJournal').onclick=async()=>{
  try{
    const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,exportedAt:Date.now(),events:await readEvents()},null,2)],{type:'application/json'}));
    const file=document.createElement('a');
    file.href=url;file.download='poolscope-journal.json';file.click();
    setTimeout(()=>URL.revokeObjectURL(url),3000);
  }catch(e){journalError=hint(e);render();}
};
function render(){
  $('paperRun').textContent=paper.running?'Pause paper trading':'Start paper trading';
  $('paperRun').disabled=paper.busy&&!paper.running;
  $('paperStatus').textContent=paper.status;
  $('journalTools').hidden=view!=='journal';
  $('replayStatus').textContent=journalError||replayLabel;
  $('executionTitle').textContent=controls.signer?'Automatic · dedicated trading wallet':'Phantom approvals';
  $('balanceLabel').textContent=controls.signer?'Trading wallet balance':'Phantom balance';
  $('setupAuto').disabled=!parentAddress||running||busy||starting;
  $('entryLimit').disabled=running||starting;
  $('withdrawFunds').disabled=!owner||running||starting||busy||history.some(t=>t.state==='pending');
  $('returnFunds').disabled=!controls.signer||$('withdrawFunds').disabled;
  $('run').disabled=starting||withdrawing;
  $('wallet').textContent=parentAddress?parentAddress.slice(0,4)+'…'+parentAddress.slice(-4)+' · Disconnect':'Connect wallet';
  $('cash').firstChild.textContent=balance===null?'— ':decimal(balance,9)+' ';
  const held=positions(history);
  $('count').textContent=held.length;$('pl').textContent=history.filter(t=>t.state==='confirmed'&&!isWithdrawal(t)).length;
  $('run').textContent=running?'Pause bot':controls.signer?'Start automatic trading':'Start live bot';$('botState').textContent=running?(busy?'Working':'Running'):'Idle';
  $('amount').disabled=running;$('delay').disabled=running||starting;for(const id of ['profit','loss','trail'])$(id).disabled=running;
  document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(view===b.dataset.view)));
  const cols={feed:['Pool','Liquidity','5m change','5m volume','Market cap','Candidate screen','Activity'],market:[market?.name||'Pool','Size (USD)','Time','Transaction'],positions:['Token','Purchased balance','Exit','Estimated exit','Action'],ledger:['Token','Side','Status','Wallet SOL change','Reason','Time','Transaction'],journal:['Time','Mode','Decision or outcome','Details']}[view];
  const head=el('tr','');head.append(...cols.map(c=>el('th',c)));$('cols').replaceChildren(head);
  const body=$('rows');body.replaceChildren();
  $('results').hidden=view!=='ledger';
  if(view==='ledger'){
    const {wins,closed,net}=closedResults(history);
    const performance=livePerformance(history,held,marks,Date.now());
    $('results').textContent=wins+' of '+closed+' closed trades gained SOL · '+sol(net)+' closed trade P&L · '+
      sol(performance.cash)+' total trading cash flow including rent and known failed fees · '+
      sol(performance.exitValue)+' estimated open exit value'+(performance.unpriced?' · '+performance.unpriced+' positions unpriced':'')+
      (performance.unknownFees?' · '+performance.unknownFees+' failed fees unknown':'');
  }
  function row(...values){const tr=el('tr','');for(const v of values){const td=el('td','');td.append(v);tr.append(td);}body.append(tr);}
  function poolName(p){return link(p.name,'https://www.geckoterminal.com/solana/pools/'+encodeURIComponent(p.id));}
  let rank=0;
  if(view==='feed')for(const p of feed){
    const skip=skipped.get(p.mint);
    const fresh=freshMarket(p,Date.now());
    const marketRank=fresh&&eligible(p)&&(!controls.signer||autoVenue(p))?++rank:null;
    const reason=!fresh?'Stale market data':skip?.until>Date.now()?skip.reason:p.flags?.join(' · ')||
      (controls.signer&&!autoVenue(p)?'Phantom route only':'')||(marketRank?'Rank '+marketRank+' · '+p.buyers+' buyers / '+p.sellers+' sellers':'Outside entry window');
    const name=el('div','');
    name.append(poolName(p),el('small','Token '+age(p.tokenLaunchedAt)+' · Pool '+age(p.poolCreatedAt)+' · Migration '+age(p.migratedAt),'launch-ages'));
    const actions=el('div','');
    actions.append(button('Trades',()=>{view='market';marketTrades(p);}));
    if(autoVenue(p)&&p.solPair)actions.append(' ',button('Liquidity',()=>inspectDepth(p)));
    row(name,money.format(p.liquidity),p.change===null?'—':p.change.toFixed(1)+'%',money.format(p.volume5m||0),p.marketCap==null?'Unverified':money.format(p.marketCap),reason,actions);
  }
  if(view==='market')for(const t of tape)row(t.side,money.format(t.usd),clock(t.time),sigLink(t.sig));
  if(view==='positions')for(const p of held){const b=button('Sell now',()=>tick(p.mint));b.disabled=busy||history.some(t=>t.state==='pending');
    const mark=marks.get(p.mint),fresh=mark?.depth&&Date.now()-mark.depth.observedAt<=45000;
    const depth=fresh?sol(mark.depth.sellNet)+' · stress '+sol(mark.depth.stressNet)+(mark.dropped?' · SOL reserve down >20%':''):'Unavailable';
    row(poolName(p),decimal(p.units,p.decimals),running?Math.max(0,Math.ceil((p.confirmedAt+p.delay*1000-Date.now())/1000))+'s':'Paused',depth,b);}
  if(view==='ledger')for(const t of [...history].reverse())row(t.side==='return'?'SOL to Phantom':t.side==='withdraw'?'SOL to '+t.destination.slice(0,4)+'…'+t.destination.slice(-4):poolName(t),t.side,t.state,t.solDelta==null?'—':(BigInt(t.solDelta)<0n?'−':'+')+decimal(BigInt(t.solDelta)<0n?-BigInt(t.solDelta):t.solDelta,9),t.exitReason||(isWithdrawal(t)?'Withdrawal':'Entry'),clock(t.time),sigLink(t.sig));
  if(view==='journal')for(const e of [...journalRows].reverse()){
    const label=e.candidates?e.candidates.length+' evaluated'+(e.selected?' · Selected '+e.candidates.find(c=>c.pool.id===e.selected)?.pool.name:''):
      [e.pool?.name,e.reason,e.depth?.sellNet&&'Exit estimate '+sol(e.depth.sellNet),e.solDelta!=null&&sol(e.solDelta)].filter(Boolean).join(' · ');
    const detail=el('details','');
    const summary=el('summary',label||'View recorded data');
    const entries=e.candidates?e.candidates.map(({pool,reasons})=>pool.name+' · '+(reasons.join(' · ')||'Eligible')).join('\n'):
      JSON.stringify(e,null,2);
    detail.append(summary,el('pre',entries));
    row(clock(e.at),e.mode,e.kind,detail);
  }
  if(!body.children.length){const td=el('td',view==='journal'?'No observations recorded in this browser.':view==='market'?tapeLabel||'Select a pool to see recent trades.':view==='feed'?'Waiting for market data.':!owner?'Connect Phantom to see your trading session.':view==='ledger'?'No transactions submitted from this browser.':'No open bot positions.','empty');td.colSpan=cols.length;const tr=el('tr','');tr.append(td);body.append(tr);}
  radar(feed);
}
async function withdraw(destination,requestedAmount){
  const a=owner,provider=controls.signer||wallet,g=generation;
  const active=()=>g===generation&&owner===a&&provider===(controls.signer||wallet)&&provider?.publicKey?.toString()===a;
  const canSend=()=>active()&&(requestedAmount===null||$('withdrawDialog').open);
  if(!a||!active()||running||busy||starting)throw Error('Pause the bot and wait for the current operation to finish.');
  if(!navigator.locks)throw Error('Use a browser supporting wallet-session locks.');
  busy=true;withdrawing=true;render();
  try{
    await navigator.locks.request(key(a)+':run',{ifAvailable:true},async lease=>{
      if(!lease)throw Error('Pause the trading wallet in its active tab first.');
      await navigator.locks.request(key(a),async()=>{
        const rows=load(a);
        if(!canSend())return;
        if(rows.some(t=>t.state==='pending'))throw Error('Wait for the pending transaction before withdrawing SOL.');
        const {tx,amount,fee}=await solTransfer(rpc,a,destination,requestedAmount);
        if(!canSend())return;
        const openPosition=positions(rows).length?' Keep enough SOL for fees to sell your open position.':'';
        if(!window.confirm('Send '+decimal(amount,9)+' SOL to '+destination+'? Network fee: '+decimal(fee,9)+' SOL.'+openPosition))return;
        if(!canSend())return;
        const signed=await sign(provider,tx);if(!canSend())return;
        rows.push({side:requestedAmount===null?'return':'withdraw',destination,owner:a,amount:decimal(amount,9),sig:signed.sig,hash:signed.hash,time:Date.now(),state:'pending'});
        save(a,rows);
        $('withdrawDialog').close();
        say('Withdrawal recorded. Waiting for confirmation.');
        try{
          const sig=await rpc('submit',{bytes:signed.bytes});
          if(sig!==signed.sig)throw Error('Unexpected submission signature.');
        }catch{
          if(active())say('Withdrawal submission is uncertain. Checking the recorded signature.');
        }
      });
    });
  }finally{busy=false;withdrawing=false;render();}
}
$('returnFunds').onclick=async()=>{
  try{await withdraw(parentAddress,null);}catch(e){say(hint(e));}
};
$('withdrawFunds').onclick=()=>{
  $('withdrawForm').reset();
  $('withdrawStatus').textContent='';
  $('withdrawSource').textContent=controls.signer?'your trading wallet':'your Phantom wallet';
  $('withdrawDialog').showModal();
};
$('closeWithdrawal').onclick=()=>$('withdrawDialog').close();
$('withdrawForm').onsubmit=async event=>{
  event.preventDefault();
  const submit=$('submitWithdrawal');
  if(submit.disabled)return;
  submit.disabled=true;
  $('withdrawStatus').textContent='';
  try{await withdraw($('destination').value.trim(),buyUnits($('withdrawAmount').value.trim()));}
  catch(e){$('withdrawStatus').textContent=hint(e);}
  finally{submit.disabled=false;}
};
new ResizeObserver(()=>radar(feed)).observe($('radar'));
render();poll();setInterval(refreshWhenDue,1500);setInterval(refreshBalance,15000);
watchLaunches(signature=>rpc('launch',{signature}),onLaunches,status=>{streamStatus=status;updateFeed();});
setInterval(refreshLaunchPools,5000);
setInterval(relayLaunches,9000);
setInterval(markPositions,15000);
setInterval(()=>{if(owner&&(running||history.some(r=>r.state==='pending')))tick();},1500);
