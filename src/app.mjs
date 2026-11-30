import {api,rpc,prepare,sign} from './network.mjs';
import {buyUnits,receipt,positions,decimal,eligible,closedResults,priceExit} from './ledger.mjs';
import {radar} from './radar.mjs';
const $=id=>document.getElementById(id);
const clock=t=>new Date(t).toLocaleTimeString();
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const key=a=>'poolscope:mainnet:v1:'+a;
const load=a=>a?JSON.parse(localStorage.getItem(key(a))||'[]'):[];
let owner='',wallet=null,generation=0,running=false,busy=false,history=[],balance=null;
let feed=[],feedAt=0,view='feed',market=null,tape=[],tapeLabel='',marketJob=0;
let protection,nextMark=0;
let entryAmount,exitDelay,feedBusy=false;
const skipped=new Map();
let retryAt=0,retryMs=2000;
function defer(message){
  retryAt=Date.now()+retryMs;
  say(message+' Retrying in '+Math.ceil(retryMs/1000)+'s.');
  retryMs=Math.min(30000,retryMs*2);
}
const say=t=>{$('message').textContent=t;};
const hint=e=>String(e?.message||e).slice(0,280);
function stop(){running=false;generation++;render();}
function account(a){
  stop();owner=a;balance=null;skipped.clear();nextMark=0;retryAt=0;retryMs=2000;
  try{history=load(a);}catch{owner='';history=[];say('Cannot read this wallet session. Check browser storage.');}
  render();if(owner){refreshBalance();tick();}
}
const changed=pk=>{account(pk?.toString()||'');say('Wallet account changed. Bot paused.');};
function detach(){
  wallet?.removeListener?.('disconnect',detach);wallet?.removeListener?.('accountChanged',changed);
  wallet=null;account('');say('');
}
function chooser(){
  const p=window.phantom?.solana||(window.solana?.isPhantom?window.solana:null);
  $('providers').replaceChildren();$('walletInfo').textContent='';
  if(p){
    const b=button('Connect Phantom',async()=>{
      b.disabled=true;
      try{const r=await p.connect();if(!$('dialog').open)return;detach();wallet=p;
        wallet.on('disconnect',detach);wallet.on('accountChanged',changed);
        account((r.publicKey||p.publicKey).toString());$('dialog').close();say('Connected. Review the amount and exit delay, then start the bot.');
      }catch(e){$('walletInfo').textContent=hint(e);}finally{b.disabled=false;}
    });$('providers').append(b);
  }else{$('providers').append(link('Get Phantom','https://phantom.com/download'));$('walletInfo').textContent='Enable the Phantom extension or open this site in the Phantom mobile browser.';}
  $('dialog').showModal();
}
$('close').onclick=()=>$('dialog').close();
$('wallet').onclick=async()=>{if(!owner)return chooser();const p=wallet;detach();try{await p?.disconnect();}catch{}};
$('run').onclick=()=>{
  if(running){stop();say('Paused. Pending transactions continue to be tracked.');return;}
  if(!owner)return chooser();
  try{entryAmount=$('amount').value.trim();buyUnits(entryAmount);exitDelay=Number($('delay').value);
    if(!Number.isInteger(exitDelay)||exitDelay<1||exitDelay>300)throw Error('Choose an exit delay from 1 to 300 seconds.');
    protection={};
    for(const id of ['profit','loss','trail']){
      if(!$(id).value && !$(id).validity.badInput)continue;
      const bps=Math.round(Number($(id).value)*100);
      if(!$(id).validity.valid || !Number.isSafeInteger(bps)||bps<=0)throw Error('Check the price-based exit percentages.');
      protection[id]=bps;
    }
    if(!navigator.locks)throw Error('Use a browser supporting wallet-session locks.');
    running=true;generation++;retryAt=0;retryMs=2000;say('Scanning for an eligible pair. Phantom will request approval for each swap.');render();tick();
  }catch(e){say(hint(e));}
};
function save(a,rows){localStorage.setItem(key(a),JSON.stringify(rows));if(owner===a){history=rows;render();}}
window.addEventListener('storage',e=>{if(owner&&e.key===key(owner)){history=load(owner);render();}});
async function refreshBalance(){
  const a=owner;if(!a)return;
  try{const {value}=await rpc('balance',{address:a});if(a===owner)balance=value;}
  catch{if(a===owner)balance=null;}render();
}
async function poll(){
  if(feedBusy)return;feedBusy=true;
  try{const data=await api('pools');feed=data.pools;feedAt=data.at;
    for(const [mint,reason] of skipped)if(reason.until<=Date.now())skipped.delete(mint);
    $('feedStatus').textContent='Pool feed · '+clock(feedAt)+' · '+feed.length+' pairs · '+feed.filter(eligible).length+' pass screening';
  }catch(e){feedAt=0;$('feedStatus').textContent='Feed unavailable · '+hint(e);}
  finally{feedBusy=false;render();}
  if(view==='market')await marketTrades(market||feed[0]);
}
async function marketTrades(p){
  if(!p)return;const job=++marketJob;market=p;tape=[];tapeLabel='Loading trades for '+p.name+'…';render();
  try{const data=await api('trades?pool='+encodeURIComponent(p.id));if(job!==marketJob)return;tape=data.trades;tapeLabel='No recent trades for '+p.name+'.';}
  catch(e){if(job!==marketJob)return;tapeLabel=hint(e);}render();
}
$('refresh').onclick=()=>{poll();refreshBalance();};
async function reconcile(a,rows,r){
  const tx=await rpc('tx',{signature:r.sig});
  if(tx){Object.assign(r,receipt(tx,r));save(a,rows);if(a===owner){refreshBalance();if(r.state==='failed'){stop();say('Swap failed on-chain. Review My trades.');}else say(r.side==='buy'?'Buy confirmed. Exit timer started.':'Sell confirmed.');}return;}
  if(Date.now()-r.time<180000)return;
  const valid=await rpc('valid',{hash:r.hash});if(valid.value)return;
  const status=await rpc('status',{signature:r.sig});
  if(status.value[0]&&!status.value[0].err)return;
  r.state=status.value[0]?.err?'failed':'expired';save(a,rows);if(a===owner){stop();say('Swap '+r.state+'. Review My trades before restarting.');}
}
async function trade(a,rows,p,side,manual,checkPrice=false){
  const g=generation,provider=wallet;
  const active=()=>g===generation&&a===owner&&provider===wallet&&provider.publicKey?.toString()===a&&(running||manual);
  const amount=side==='buy'?entryAmount:decimal(p.units,p.decimals);
  const inputUnits=side==='buy'?buyUnits(amount):BigInt(p.units);
  const record={protection:side==='buy'?protection:p.protection,id:p.id,name:p.name,mint:p.mint,dex:p.dex,solUsd:p.solUsd,owner:a,side,amount,inputUnits:String(inputUnits),delay:side==='buy'?exitDelay:p.delay};
  if(side==='buy'){const {value}=await rpc('balance',{address:a});
    if(inputUnits+3000000n>BigInt(value))throw Error('Insufficient SOL for this entry plus a 0.003 SOL fee and account reserve.');}
  if(!active())return;
  say('Checking '+side+' of '+p.name+'…');
  let tx;
  try{tx=await prepare(record);}
  catch(e){
    if(!active())return;
    if(['NO_ROUTE','PREFLIGHT','RISK_FLAG'].includes(e.code)){
      if(side==='buy'){
        skipped.set(p.mint,{until:e.code==='RISK_FLAG'?p.created+900000:Date.now()+120000,reason:hint(e)});
        say('Skipped '+p.name+' · '+hint(e)+' Scanning other pairs.');
      }else if(running)defer('Exit pending for '+p.name+' · '+hint(e));
      else say('Exit unavailable for '+p.name+' · '+hint(e)+' Position remains open.');
      return;
    }
    throw e;
  }
  if(!active())return;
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
  say('Approve '+side+' in Phantom · '+amount+(side==='buy'?' SOL':' tokens')+' · '+p.name+(side==='buy'&&record.holderCoverage==='unknown'?' · Holder concentration unknown':''));
  const signed=await sign(provider,tx);if(!active())return;
  Object.assign(record,{sig:signed.sig,hash:signed.hash,time:Date.now(),state:'pending'});
  // Persist the signature before submitting so an interrupted response cannot trigger a duplicate.
  rows.push(record);save(a,rows);
  const sig=await rpc('submit',{bytes:signed.bytes});
  if(sig!==record.sig)throw Error('Checking submission signature against chain status.');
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
    if(manualMint||!running||held.length||Date.now()-feedAt>60000)return;
    const next=feed.find(p=>eligible(p)&&!(skipped.get(p.mint)?.until>Date.now())&&!rows.some(r=>r.mint===p.mint));
    if(next)await trade(a,rows,next,'buy',false);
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
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{view=b.dataset.view;render();if(view==='market')marketTrades(market||feed[0]);});
function render(){
  $('wallet').textContent=owner?owner.slice(0,4)+'…'+owner.slice(-4)+' · Disconnect':'Connect wallet';
  $('cash').firstChild.textContent=balance===null?'— ':decimal(balance,9)+' ';
  const held=positions(history);
  $('count').textContent=held.length;$('pl').textContent=history.filter(t=>t.state==='confirmed').length;
  $('run').textContent=running?'Pause bot':'Start live bot';$('botState').textContent=running?(busy?'Working':'Running'):'Idle';
  $('amount').disabled=running;$('delay').disabled=running;for(const id of ['profit','loss','trail'])$(id).disabled=running;
  document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(view===b.dataset.view)));
  const cols={feed:['Pool','Liquidity','5m change','5m volume','Market cap','Candidate screen','Activity'],market:[market?.name||'Pool','Size (USD)','Time','Transaction'],positions:['Token','Purchased balance','Exit','Action'],ledger:['Token','Side','Status','Wallet SOL change','Reason','Time','Transaction']}[view];
  const head=el('tr','');head.append(...cols.map(c=>el('th',c)));$('cols').replaceChildren(head);
  const body=$('rows');body.replaceChildren();
  $('results').hidden=view!=='ledger';
  if(view==='ledger'){
    const {wins,closed,net}=closedResults(history);
    $('results').textContent=closed?wins+' of '+closed+' closed trades gained SOL · Net wallet change '+(net<0n?'−':'+')+decimal(net<0n?-net:net,9)+' SOL (includes account rent and confirmed swap fees).':'Closed-trade results appear after a confirmed buy and full sell.';
  }
  function row(...values){const tr=el('tr','');for(const v of values){const td=el('td','');td.append(v);tr.append(td);}body.append(tr);}
  function poolName(p){return link(p.name,'https://www.geckoterminal.com/solana/pools/'+encodeURIComponent(p.id));}
  let rank=0;
  if(view==='feed')for(const p of feed){
    const skip=skipped.get(p.mint);
    const marketRank=eligible(p)?++rank:null;
    const reason=skip?.until>Date.now()?skip.reason:p.flags?.join(' · ')||(marketRank?'Rank '+marketRank+' · '+p.buyers+' buyers / '+p.sellers+' sellers':'Outside launch window');
    row(poolName(p),money.format(p.liquidity),p.change===null?'—':p.change.toFixed(1)+'%',money.format(p.volume5m||0),p.marketCap==null?'Unverified':money.format(p.marketCap),reason,button('Trades',()=>{view='market';marketTrades(p);}));
  }
  if(view==='market')for(const t of tape)row(t.side,money.format(t.usd),clock(t.time),sigLink(t.sig));
  if(view==='positions')for(const p of held){const b=button('Sell now',()=>tick(p.mint));b.disabled=busy||history.some(t=>t.state==='pending');
    row(poolName(p),decimal(p.units,p.decimals),running?Math.max(0,Math.ceil((p.confirmedAt+p.delay*1000-Date.now())/1000))+'s':'Paused',b);}
  if(view==='ledger')for(const t of [...history].reverse())row(poolName(t),t.side,t.state,t.solDelta==null?'—':(BigInt(t.solDelta)<0n?'−':'+')+decimal(BigInt(t.solDelta)<0n?-BigInt(t.solDelta):t.solDelta,9),t.exitReason||'Entry',clock(t.time),sigLink(t.sig));
  if(!body.children.length){const td=el('td',view==='market'?tapeLabel||'Select a pool to see recent trades.':view==='feed'?'Waiting for market data.':!owner?'Connect Phantom to see your trading session.':view==='ledger'?'No swaps submitted from this browser.':'No open bot positions.','empty');td.colSpan=cols.length;const tr=el('tr','');tr.append(td);body.append(tr);}
  radar(feed);
}
new ResizeObserver(()=>radar(feed)).observe($('radar'));
render();poll();setInterval(poll,30000);setInterval(refreshBalance,15000);
setInterval(()=>{if(owner&&(running||history.some(r=>r.state==='pending')))tick();},1500);
