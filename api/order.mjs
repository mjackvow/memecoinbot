import {tokenRisk} from '../lib/token-risk.mjs';
import {venue} from '../lib/screen.mjs';
const address=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).end();
  const {owner,mint,side,amount,poolId,dex,solUsd}=req.body||{};
  if(!address.test(owner)||!address.test(mint)||!['buy','sell'].includes(side)||typeof amount!=='string'||!/^\d{1,20}(\.\d{1,18})?$/.test(amount)||Number(amount)<=0)
    return res.status(400).json({error:'Invalid order.'});
  let holderCoverage;
  if(side==='buy'){
    const risk=await tokenRisk(mint);
    if(risk.block)return res.status(422).json({code:'RISK_FLAG',error:risk.block});
    holderCoverage=risk.coverage;
  }
  const selectedVenue=venue(dex);
  if((selectedVenue==='pump-amm'||(!dex&&side==='sell')) && address.test(poolId)){
    try{
      const {poolTransaction}=await import('../lib/pumpswap.cjs');
      const {bytes,depth}=await poolTransaction({poolId,owner,mint,side,amount,solUsd,automatic:req.body.automatic===true});
      return res.json({bytes,route:'PumpSwap pool',holderCoverage,depth});
    }catch(e){
      if(e.skip)return res.status(422).json({code:'NO_ROUTE',error:e.message,depth:e.depth});
      console.warn('PumpSwap build:',String(e.message).slice(0,160));
    }
  }
  if(req.body.automatic===true)return res.status(422).json({code:'NO_ROUTE',error:'Direct PumpSwap route unavailable for automatic signing.'});
  try{
    for(const pool of new Set([selectedVenue||'auto','auto'])){
    const response=await fetch('https://pumpportal.fun/api/trade-local',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({publicKey:owner,action:side,mint,amount,denominatedInSol:side==='buy'?'true':'false',slippage:1,priorityFee:0.00001,pool}),signal:AbortSignal.timeout(5500)});
    if([400,404,422].includes(response.status))continue;
    if(!response.ok)throw Error('Swap service unavailable');
    const bytes=Buffer.from(await response.arrayBuffer());
    if(bytes.length<65||bytes.length>1232)throw Error();
    return res.json({bytes:bytes.toString('base64'),route:'PumpPortal '+pool,holderCoverage});
    }
    return res.status(422).json({code:'NO_ROUTE',error:'No route for this token and amount.'});
  }catch{return res.status(503).json({code:'TEMPORARY',error:'Swap service temporarily unavailable.'});}
}
