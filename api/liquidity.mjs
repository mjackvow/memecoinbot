import {tokenRisk} from '../lib/token-risk.mjs';

const address=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).end();
  const {poolId,mint,side,units,solUsd,inspectLp,paper}=req.body||{};
  if(typeof poolId!=='string'||typeof mint!=='string'||!address.test(poolId)||!address.test(mint)||
     !['buy','sell'].includes(side)||typeof units!=='string'||!/^[1-9]\d{0,19}$/.test(units)||BigInt(units)>18446744073709551615n)
    return res.status(400).json({error:'Invalid PumpSwap quote request.'});
  try{
    const {quotePool}=await import('../lib/pumpswap.cjs');
    const [depth,risk]=await Promise.all([
      quotePool({poolId,mint,side,units,solUsd,inspectLp:inspectLp===true}),
      paper===true&&side==='buy'?tokenRisk(mint):null
    ]);
    if(risk?.block)return res.json({...depth,allowed:false,reason:risk.block,holderCoverage:risk.coverage});
    return res.json({...depth,holderCoverage:risk?.coverage});
  }catch(e){
    console.warn('PumpSwap quote:',String(e.message).slice(0,140));
    return res.status(e.skip?422:503).json({error:e.skip?'Pool assets do not match.':'On-chain exit quote unavailable.'});
  }
}
