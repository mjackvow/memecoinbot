import {PublicKey} from '@solana/web3.js';
import {Buffer} from 'buffer';
const AMM='pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const WSOL='So11111111111111111111111111111111111111112';
const SPL='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const SYS='11111111111111111111111111111111';
const SELL=new Set(['5df6823ce7e940b2','33e685a4017f83ad']);
const EXACT_BUY='c2ab1c46684d5b2f',BUY='66063d1201daebea';
const requirePolicy=condition=>{if(!condition)throw Object.assign(Error('Route does not match the automatic wallet signing rules.'),{code:'NO_ROUTE'});};
function ata(owner,mint,program){
  return PublicKey.findProgramAddressSync([owner,program,mint].map(s=>new PublicKey(s).toBuffer()),new PublicKey(ATA))[0].toBase58();
}
export function validateAutoSwap(tx,r,tokenProgram){
  const msg=tx.message;
  requirePolicy(r.route==='PumpSwap pool' && msg.header.numRequiredSignatures===1 && !msg.addressTableLookups?.length);
  const keys=msg.staticAccountKeys.map(k=>k.toBase58());
  requirePolicy(keys[0]===r.owner);
  const wrapped=ata(r.owner,WSOL,SPL),token=ata(r.owner,r.mint,tokenProgram);
  const input=BigInt(r.inputUnits),maxSpend=r.side==='buy'?input*101n/100n:input;
  let swaps=0,wrappedInput=0n;
  for(const ix of msg.compiledInstructions){
    const program=keys[ix.programIdIndex],a=Array.from(ix.accountKeyIndexes,i=>keys[i]),data=Buffer.from(ix.data);
    if(program==='ComputeBudget111111111111111111111111111111'){
      requirePolicy((data[0]===2&&data.length===5&&data.readUInt32LE(1)<=400000)||
        (data[0]===3&&data.length===9&&data.readBigUInt64LE(1)<=25000n));
    }else if(program===SYS){
      requirePolicy(r.side==='buy'&&a[0]===r.owner&&a[1]===wrapped&&data.length===12&&data.readUInt32LE(0)===2);
      wrappedInput+=data.readBigUInt64LE(4);
      requirePolicy(wrappedInput<=maxSpend);
    }else if(program===ATA){
      requirePolicy((data.length===0||data.length===1&&data[0]===1)&&a[0]===r.owner&&a[2]===r.owner&&
        ((a[1]===wrapped&&a[3]===WSOL&&a[5]===SPL)||(a[1]===token&&a[3]===r.mint&&a[5]===tokenProgram)));
    }else if(program===SPL){
      requirePolicy(data.length===1&&a[0]===wrapped&&(data[0]===17||data[0]===9&&a[1]===r.owner&&a[2]===r.owner));
    }else{
      requirePolicy(program===AMM&&a[0]===r.id&&a[1]===r.owner);
      const type=data.subarray(0,8).toString('hex');
      if(type==='ea66c2cb96483ee5'&&data.length===8)continue;
      requirePolicy(data.length>=24&&(SELL.has(type)||type===EXACT_BUY||type===BUY));
      const baseSOL=a[3]===WSOL;
      requirePolicy(a[3]===(baseSOL?WSOL:r.mint)&&a[4]===(baseSOL?r.mint:WSOL)&&a[5]===(baseSOL?wrapped:token)&&a[6]===(baseSOL?token:wrapped));
      requirePolicy(SELL.has(type)===((r.side==='buy')===baseSOL));
      const first=data.readBigUInt64LE(8),second=data.readBigUInt64LE(16);
      requirePolicy(first>0n&&second>0n&&(type===BUY? r.side==='buy'&&second<=maxSpend:first===input));
      swaps++;
    }
  }
  requirePolicy(swaps===1);
}
