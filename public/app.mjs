import {initial, eligible, simulate} from './engine.mjs';
const $ = id => document.getElementById(id);
const dialog = $('dialog');
let owner='', provider=null, ledger=initial(), running=false, version=0, view='feed';
let feed=[], updated=0, job=0, timer, startOnConnect=false;
const key = ()=>'poolscope:v1:'+owner;
const sol = n=>n.toFixed(4);
const clock = n=>new Date(n).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const short = s=>s.slice(0,4)+'…'+s.slice(-4);
const money = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
const msg = s=>{$('message').textContent=s};
function stop(){
  version++; running=false;
  $('run').textContent='▶  Run bot'; $('botState').textContent='Idle';
}
function account(address){
  stop(); owner=address; ledger=initial(); msg('');
  if(owner){
    try { ledger=JSON.parse(localStorage.getItem(key())||'null')||initial();
      if(!Array.isArray(ledger.positions)||!Array.isArray(ledger.fills)||!Number.isFinite(ledger.cash)) throw Error();
    } catch { owner=''; ledger=initial(); msg('Unable to read the saved session. Check browser storage.'); }
  }
  $('wallet').textContent=owner?short(owner)+' · Disconnect':'Connect wallet'; render();
}
const changed = pk=>account(pk?.toString()||'');
const disconnected = ()=>detach();
function detach(){
  provider?.removeListener?.('accountChanged',changed);
  provider?.removeListener?.('disconnect',disconnected);
  provider=null; account('');
}
function chooser(start){
  startOnConnect=start;
  $('walletInfo').textContent=''; $('providers').replaceChildren();
  for(const [name,p,url] of [['Phantom',window.phantom?.solana|| (window.solana?.isPhantom?window.solana:null),'https://phantom.com/download'],['Solflare',window.solflare,'https://solflare.com/download']]){
    const el=document.createElement(p?'button':'a');
    el.textContent=p?name:'Get '+name;
    if(!p){el.href=url;el.target='_blank';el.rel='noopener noreferrer';el.className='install';}
    else el.onclick=async()=>{
      el.disabled=true;
      try{
        const resp=await p.connect();
        const address=(resp?.publicKey||p.publicKey)?.toString();
        if(!address) throw Error('No public address returned.');
        if(!dialog.open) return;
        detach(); provider=p;
        provider.on?.('accountChanged',changed); provider.on?.('disconnect',disconnected);
        account(address); dialog.close();
        if(startOnConnect&&owner) startBot();
      }catch{ $('walletInfo').textContent='Connection was declined or unavailable. Unlock the wallet and try again.'; }
      finally{el.disabled=false;}
    };
    $('providers').append(el);
  }
  if(!$('providers').querySelector('button')) $('walletInfo').textContent='Open this page in your wallet browser or enable a desktop extension, then connect.';
  dialog.showModal();
}
$('wallet').onclick=async()=>{if(!owner)return chooser(false);const p=provider;detach();try{await p?.disconnect()}catch{}};
$('close').onclick=()=>dialog.close();
function startBot(){
  running=true;version++;msg('');$('run').textContent='Ⅱ  Pause bot';$('botState').textContent='Running';poll();
}
$('run').onclick=()=>{if(running) stop();else if(owner) startBot();else chooser(true);};
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{view=b.dataset.view;render()});
window.addEventListener('storage',e=>{if(owner&&e.key===key())account(owner);});
async function getPools(ids=[]){
  const response=await fetch('/api/pools'+(ids.length?'?ids='+ids.join(','):''),{signal:AbortSignal.timeout(18000)});
  if(!response.ok)throw Error('Market feed unavailable ('+response.status+').');
  const data=await response.json();
  if(!Array.isArray(data.pools)||!Number.isFinite(data.at)||Date.now()-data.at>120000) throw Error('Feed snapshot is stale or incomplete.');
  return data;
}
async function poll(){
  clearTimeout(timer);
  const id=++job, session=version;
  $('refresh').disabled=true;
  try{
    const snapshot=await getPools();
    if(id!==job)return;
    feed=snapshot.pools;updated=snapshot.at;
    if(running&&session===version){
      if(!navigator.locks)throw Error('Browser lacks session locking. Use a recent browser.');
      await navigator.locks.request(key(),async()=>{
        if(!running||session!==version||id!==job)return;
        const stored=JSON.parse(localStorage.getItem(key())||'null')||initial();
        const ids=stored.positions.map(p=>p.id);
        const marks=ids.length?(await getPools(ids)).pools:[];
        if(!running||session!==version||id!==job)return;
        const next=simulate(stored,feed,marks,Date.now());
        try{localStorage.setItem(key(),JSON.stringify(next));}
        catch{stop();throw Error('Storage is full or disabled. Bot paused.');}
        ledger=next;
        msg(ids.some(i=>!marks.some(p=>p.id===i&&p.price>0&&p.liquidity>0))?'A position has no usable mark. Its last observed price is retained.':'');
      });
    }
    if(id===job)$('feedStatus').textContent='Updated '+clock(updated)+' · '+feed.length+' pools';
  }catch(e){if(id===job)$('feedStatus').textContent=(e.message||'Scan failed.')+' Retrying in 60s.';}
  finally{if(id===job){render();$('refresh').disabled=false;timer=setTimeout(poll,60000);}}
}
$('refresh').onclick=poll;

function node(tag,text,cls){
  const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;
}
function poolCell(p){
  const a=node('a','');a.href='https://www.geckoterminal.com/solana/pools/'+encodeURIComponent(p.id);
  a.target='_blank';a.rel='noopener noreferrer';
  const symbol=p.name.split(' / ')[0];
  const badge=node('span',symbol.slice(0,2).toUpperCase(),'symbol');
  badge.style.setProperty('--tint','hsl('+p.id.charCodeAt(0)*8+' 22% 28%)');
  a.append(badge,document.createTextNode(p.name));return a;
}
function render(){
  $('cash').firstChild.textContent=sol(ledger.cash)+' ';
  $('count').firstChild.textContent=ledger.positions.length+' ';
  const pnl=ledger.fills.reduce((s,t)=>s+(t.pnl||0),0);
  $('pl').firstChild.textContent=(pnl>0?'+':'')+sol(pnl)+' ';
  $('pl').className=pnl>0?'positive':pnl<0?'negative':'';
  document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(view===b.dataset.view)));
  const header=document.createElement('tr');
  const cols=view==='feed'?['Pool','Liquidity','5m change','Age','Entry filter']:view==='positions'?['Pool','Cost (SOL)','Last mark (SOL)','Mark time']:['Pool','Side','Signal (SOL)','Fill (SOL)','Fee (SOL)','Reason','Time'];
  header.append(...cols.map(t=>node('th',t)));$('cols').replaceChildren(header);
  const body=$('rows');body.replaceChildren();
  function row(cells){const tr=document.createElement('tr');for(const c of cells){const td=document.createElement('td');td.append(c);tr.append(td);}body.append(tr);}
  if(view==='feed')for(const p of feed){
    const ok=eligible(p,Date.now());
    row([poolCell(p),money.format(p.liquidity),node('span',p.change===null?'—':(p.change>0?'+':'')+p.change.toFixed(1)+'%',p.change>0?'positive':p.change<0?'negative':''),Math.max(0,Math.floor((Date.now()-p.created)/60000))+'m',node('span',ok?'Eligible':'Filtered',ok?'tag ok':'tag')]);
  }
  if(view==='positions')for(const p of ledger.positions)row([poolCell(p),sol(p.cost),p.mark.toPrecision(5),clock(p.markTime)]);
  if(view==='ledger')for(const f of [...ledger.fills].reverse())row([poolCell(f),f.side,f.signal.toPrecision(5),f.fill.toPrecision(5),f.fee.toFixed(7),f.reason,clock(f.time)]);
  if(!body.children.length){
    const td=node('td',view==='feed'?'Waiting for pool data.':!owner?'Connect your wallet to view your paper session.':view==='ledger'?'Paper fills will appear here.':'No open paper positions.','empty');
    td.colSpan=cols.length;const tr=document.createElement('tr');tr.append(td);body.append(tr);
  }
  radar();
}
function radar(){
  const c=$('radar'),w=c.clientWidth,h=c.clientHeight;
  const d=window.devicePixelRatio||1;c.width=w*d;c.height=h*d;
  const g=c.getContext('2d');if(!g)return;g.scale(d,d);
  const x=w*.84,y=h*.52,R=Math.min(w*.52,h*.95);
  g.translate(x,y);
  g.strokeStyle='#485b3f';g.lineWidth=.65;
  for(let i=1;i<=5;i++){g.beginPath();g.arc(0,0,R*i/5,0,Math.PI*2);g.stroke();}
  for(let i=0;i<12;i++){const a=Math.PI*i/6;g.beginPath();g.moveTo(0,0);g.lineTo(R*Math.cos(a),R*Math.sin(a));g.stroke();}
  const sector=g.createConicGradient(-1.15,0,0);sector.addColorStop(0,'#c4f87a00');sector.addColorStop(.17,'#b1ed6940');sector.addColorStop(.171,'#c4f87a00');sector.addColorStop(1,'#c4f87a00');g.fillStyle=sector;g.beginPath();g.arc(0,0,R,0,2*Math.PI);g.fill();
  for(const p of feed.slice(0,16)){const a=p.id.charCodeAt(1)*.23,r=R*(.18+(p.id.charCodeAt(2)%72)/100);g.fillStyle='#c1ea8c';g.beginPath();g.arc(Math.cos(a)*r,Math.sin(a)*r,2.6,0,Math.PI*2);g.fill();}
  g.setTransform(d,0,0,d,0,0);const fade=g.createLinearGradient(0,0,w*.76,0);fade.addColorStop(0,'#202c21');fade.addColorStop(.55,'#202c21f0');fade.addColorStop(1,'#202c2100');g.fillStyle=fade;g.fillRect(0,0,w,h);
}
new ResizeObserver(radar).observe($('radar'));
render();poll();
