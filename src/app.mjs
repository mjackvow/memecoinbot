import {walletControls} from './wallet-controls.mjs';
import {sweepTransaction} from './trading-wallet.mjs';
import {api,rpc,prepare,sign} from './network.mjs';
import {buyUnits,receipt,positions,decimal,eligible,closedResults,priceExit} from './ledger.mjs';
import {radar} from './radar.mjs';
const $=id=>document.getElementById(id);
const clock=t=>new Date(t).toLocaleTimeString();
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const holdKey='poolscope:holding-time-seconds';
const validHoldingTime=seconds=>Number.isInteger(seconds)&&seconds>=1&&seconds<=300;
function rememberHoldingTime(seconds){
  try{localStorage.setItem(holdKey,String(seconds));}catch{/* Preference storage can be disabled. */}
}
try{
  const saved=Number(localStorage.getItem(holdKey));
  if(validHoldingTime(saved))$('delay').value=String(saved);
}catch{/* Use the HTML default. */}
$('delay').addEventListener('change',()=>{
  const seconds=Number($('delay').value);
  if(validHoldingTime(seconds))rememberHoldingTime(seconds);
});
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
function setParent(addr){if($('withdrawDialog').open)$('withdrawDialog').close();controls.reset();parentAddress=addr;account(addr);}
function autoVenue(p){return ['pumpswap','pump-swap','pump-fun-amm'].includes(p.dex);}

function account(a){
  stop();owner=a;balance=null;skipped.clear();nextMark=0;retryAt=0;retryMs=2000;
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
    running=true;generation++;retryAt=0;retryMs=2000;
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
  function finish(result){
    Object.assign(r,result);delete r.signedBytes;save(a,rows);
    if(a!==owner)return;
    refreshBalance();
    if(r.state==='failed'){
      if(!r.automatic || r.side==='return'){stop();say('Transaction failed on-chain. Review My trades.');}
      else if(r.side==='buy')say('Buy failed on-chain. Continuing the scan.');
      else{
        const failures=rows.filter(t=>t.mint===r.mint&&t.side==='sell'&&t.runId===r.runId&&t.state==='failed').length;
        if(failures>=3){stop();say('Three sells failed on-chain. Position remains open. Inspect the signatures before restarting.');}
        else defer('Sell failed on-chain. Position remains open.');
      }
    }else say(r.side==='buy'?'Buy confirmed. Exit timer started.':r.side==='return'?'Withdrawal to Phantom confirmed.':'Sell confirmed.');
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
  if(a===owner){if(!r.automatic)stop();say('Transaction expired without confirmation. '+(running?'Bot is checking the next action.':'Review My trades.'));}

}
async function trade(a,rows,p,side,manual,checkPrice=false){
  const g=generation,provider=controls.signer||wallet;
  const active=()=>g===generation&&a===owner&&provider===(controls.signer||wallet)&&provider.publicKey?.toString()===a&&(running||manual);
  const amount=side==='buy'?entryAmount:decimal(p.units,p.decimals);
  const inputUnits=side==='buy'?buyUnits(amount):BigInt(p.units);
  const record={automatic:Boolean(controls.signer),runId,protection:side==='buy'?protection:p.protection,id:p.id,name:p.name,mint:p.mint,dex:p.dex,solUsd:p.solUsd,owner:a,side,amount,inputUnits:String(inputUnits),delay:side==='buy'?exitDelay:p.delay};
  if(side==='buy'){const {value}=await rpc('balance',{address:a});
    const reserve=record.automatic?8000000n:3000000n;
    if(inputUnits+reserve>BigInt(value))throw Error('Insufficient SOL for this entry plus a '+decimal(reserve,9)+' SOL fee and account reserve.');}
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
  say((controls.signer?'Trading wallet signing '+side:'Approve '+side+' in Phantom')+' · '+amount+(side==='buy'?' SOL':' tokens')+' · '+p.name+(side==='buy'&&record.holderCoverage==='unknown'?' · Holder concentration unknown':''));
  const signed=await sign(provider,tx);if(!active())return;
  Object.assign(record,{sig:signed.sig,hash:signed.hash,signedBytes:signed.bytes,time:Date.now(),state:'pending'});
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
    if(manualMint||!running||held.length)return;
    if(controls.signer&&rows.filter(r=>r.side==='buy'&&r.runId===runId).length>=maxBuys){
      stop();say('Run complete. Buy limit reached and positions closed.');return;
    }
    if(Date.now()-feedAt>60000)return;
    const next=feed.find(p=>eligible(p)&&(!controls.signer||autoVenue(p))&&!(skipped.get(p.mint)?.until>Date.now())&&!rows.some(r=>r.mint===p.mint));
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
  $('executionTitle').textContent=controls.signer?'Automatic · dedicated trading wallet':'Phantom approvals';
  $('balanceLabel').textContent=controls.signer?'Trading wallet balance':'Phantom balance';
  $('setupAuto').disabled=!parentAddress||running||busy||starting;
  $('entryLimit').disabled=running||starting;
  $('returnFunds').disabled=!controls.signer||running||starting||busy||history.some(t=>t.state==='pending');
  $('run').disabled=starting||withdrawing;
  $('wallet').textContent=parentAddress?parentAddress.slice(0,4)+'…'+parentAddress.slice(-4)+' · Disconnect':'Connect wallet';
  $('cash').firstChild.textContent=balance===null?'— ':decimal(balance,9)+' ';
  const held=positions(history);
  $('count').textContent=held.length;$('pl').textContent=history.filter(t=>t.state==='confirmed'&&t.side!=='return').length;
  $('run').textContent=running?'Pause bot':controls.signer?'Start automatic trading':'Start live bot';$('botState').textContent=running?(busy?'Working':'Running'):'Idle';
  $('amount').disabled=running;$('delay').disabled=running||starting;for(const id of ['profit','loss','trail'])$(id).disabled=running;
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
    const marketRank=eligible(p)&&(!controls.signer||autoVenue(p))?++rank:null;
    const reason=skip?.until>Date.now()?skip.reason:p.flags?.join(' · ')||(controls.signer&&!autoVenue(p)?'Phantom route only':'')||(marketRank?'Rank '+marketRank+' · '+p.buyers+' buyers / '+p.sellers+' sellers':'Outside launch window');
    row(poolName(p),money.format(p.liquidity),p.change===null?'—':p.change.toFixed(1)+'%',money.format(p.volume5m||0),p.marketCap==null?'Unverified':money.format(p.marketCap),reason,button('Trades',()=>{view='market';marketTrades(p);}));
  }
  if(view==='market')for(const t of tape)row(t.side,money.format(t.usd),clock(t.time),sigLink(t.sig));
  if(view==='positions')for(const p of held){const b=button('Sell now',()=>tick(p.mint));b.disabled=busy||history.some(t=>t.state==='pending');
    row(poolName(p),decimal(p.units,p.decimals),running?Math.max(0,Math.ceil((p.confirmedAt+p.delay*1000-Date.now())/1000))+'s':'Paused',b);}
  if(view==='ledger')for(const t of [...history].reverse())row(t.side==='return'?'SOL to Phantom':poolName(t),t.side,t.state,t.solDelta==null?'—':(BigInt(t.solDelta)<0n?'−':'+')+decimal(BigInt(t.solDelta)<0n?-BigInt(t.solDelta):t.solDelta,9),t.exitReason||(t.side==='return'?'Withdrawal':'Entry'),clock(t.time),sigLink(t.sig));
  if(!body.children.length){const td=el('td',view==='market'?tapeLabel||'Select a pool to see recent trades.':view==='feed'?'Waiting for market data.':!owner?'Connect Phantom to see your trading session.':view==='ledger'?'No swaps submitted from this browser.':'No open bot positions.','empty');td.colSpan=cols.length;const tr=el('tr','');tr.append(td);body.append(tr);}
  radar(feed);
}
$('returnFunds').onclick=()=>{
  if(!controls.signer||!parentAddress||running||busy||starting||withdrawing)return;
  $('withdrawForm').reset();
  $('withdrawDestination').textContent=parentAddress;
  $('withdrawDialog').showModal();
};
$('closeWithdraw').onclick=()=>$('withdrawDialog').close();
$('withdrawForm').onsubmit=async e=>{
  e.preventDefault();
  const amountSol=e.submitter?.value==='max'?undefined:$('withdrawAmount').value.trim();
  $('withdrawDialog').close();
  const a=owner,signer=controls.signer,parent=parentAddress,g=generation;
  const active=()=>g===generation&&owner===a&&controls.signer===signer&&
    signer?.publicKey.toString()===a&&parentAddress===parent&&wallet?.publicKey?.toString()===parent&&!running&&!starting;
  if(!parent||!active()||busy||withdrawing)return;
  if(!navigator.locks){say('Use a browser supporting wallet-session locks.');return;}
  busy=true;withdrawing=true;render();
  say('Checking the withdrawal amount and network fee…');
  try{
    await navigator.locks.request(key(a)+':run',{ifAvailable:true},async lease=>{
      if(!lease)throw Error('Pause the trading wallet in its active tab first.');
      await navigator.locks.request(key(a),async()=>{
        if(!active())return;
        const rows=load(a);
        if(rows.some(t=>t.state==='pending'))throw Error('Wait for the pending transaction before withdrawing SOL.');
        const {tx,amount,fee}=await sweepTransaction(rpc,a,parent,amountSol);
        if(!active())return;
        const amountText=decimal(amount,9);
        const warning=positions(rows).length?'\n\nTokens stay in the trading wallet. Keep enough SOL there to cover fees for future sells.':'';
        if(!window.confirm('Withdraw '+amountText+' SOL to your Phantom address?\n'+parent+
          '\nNetwork fee: '+decimal(fee,9)+' SOL'+warning)){
          say('Withdrawal canceled. Nothing sent.');return;
        }
        if(!active())return;
        const signed=await sign(signer,tx);if(!active())return;
        rows.push({side:'return',owner:a,amount:amountText,sig:signed.sig,hash:signed.hash,time:Date.now(),state:'pending'});
        save(a,rows);
        try{
          const sig=await rpc('submit',{bytes:signed.bytes});
          if(sig!==signed.sig)throw Error('Submission signature did not match.');
          if(owner===a)say('Withdrawal submitted. Waiting for confirmation.');
        }catch{
          if(owner===a)say('Withdrawal submission is unconfirmed. Tracking the signature in My trades.');
        }
      });
    });
  }catch(e){if(owner===a)say(hint(e));}
  finally{busy=false;withdrawing=false;render();}
};
new ResizeObserver(()=>radar(feed)).observe($('radar'));
render();poll();setInterval(poll,30000);setInterval(refreshBalance,15000);
setInterval(()=>{if(owner&&(running||history.some(r=>r.state==='pending')))tick();},1500);
