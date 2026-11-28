const address=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).end();
  const {owner,mint,side,amount}=req.body||{};
  if(!address.test(owner)||!address.test(mint)||!['buy','sell'].includes(side)||typeof amount!=='string'||!/^\d{1,20}(\.\d{1,18})?$/.test(amount)||Number(amount)<=0)
    return res.status(400).json({error:'Invalid order.'});
  try{
    const response=await fetch('https://pumpportal.fun/api/trade-local',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({publicKey:owner,action:side,mint,amount,denominatedInSol:side==='buy'?'true':'false',slippage:1,priorityFee:0.00001,pool:'auto'}),signal:AbortSignal.timeout(10000)});
    if(!response.ok)return res.status(422).json({error:'No executable route for this size or token.'});
    const bytes=Buffer.from(await response.arrayBuffer());
    if(bytes.length<65||bytes.length>1232)throw Error();
    return res.json({bytes:bytes.toString('base64')});
  }catch{return res.status(503).json({error:'Swap builder unavailable.'});}
}
