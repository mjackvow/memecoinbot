import bs58 from 'bs58';

export const pumpProgram='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export const ammProgram='pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
export const wrappedSol='So11111111111111111111111111111111111111112';

// Instruction discriminators and account order from the official Pump IDLs.
const create=new Set(['181ec828051c0777','d6904cec5f8b31b4']);
export function launchEvents(tx){
  if(!tx?.meta||tx.meta.err||!Number.isFinite(tx.blockTime)||!Number.isInteger(tx.slot))return [];
  const events=[];
  const indexes=tx.meta.innerInstructions?.flatMap(group=>group.instructions)||[];
  for(const ix of [...tx.transaction.message.instructions,...indexes]){
    if(![pumpProgram,ammProgram].includes(ix.programId)||!ix.data||!ix.accounts)continue;
    let tag;
    try{tag=Buffer.from(bs58.decode(ix.data)).subarray(0,8).toString('hex');}catch{continue;}
    const a=ix.accounts;
    const observed={at:tx.blockTime*1000,slot:tx.slot,signature:tx.transaction.signatures[0]};
    if(ix.programId===pumpProgram){
      if(create.has(tag)&&a[0])events.push({...observed,type:'token',mint:a[0]});
      if(tag==='9beae792ec9ea21e'&&a[14]===wrappedSol&&a[2]&&a[9])
        events.push({...observed,type:'migration',mint:a[2],pool:a[9]});
      if(tag==='bbcb121fceedfe29'&&a[3]===wrappedSol&&a[2]&&a[10])
        events.push({...observed,type:'migration',mint:a[2],pool:a[10]});
    }else if(tag==='e992d18ecf6840bc'&&a[0]&&a[3]&&a[4]&&(a[3]===wrappedSol)!==(a[4]===wrappedSol)){
      events.push({...observed,type:'pool',mint:a[3]===wrappedSol?a[4]:a[3],pool:a[0]});
    }
  }
  return events;
}
