import {Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction} from '@solana/web3.js';
import {Buffer} from 'buffer';

const prefix='poolscope:encrypted-wallet:v1:';
const b64=bytes=>Buffer.from(bytes).toString('base64');
const un64=text=>new Uint8Array(Buffer.from(text,'base64'));
const additionalData=(parent,address)=>new TextEncoder().encode('poolscope:v1:'+parent+':'+address);

async function wrappingKey(password,salt){
  const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},material,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export function storedWallet(parent){return JSON.parse(localStorage.getItem(prefix+parent)||'null');}
export function saveWallet(parent,file){
  const existing=storedWallet(parent);
  if(existing && existing.address!==file.address)throw Error('A different trading wallet already exists for this Phantom account here.');
  localStorage.setItem(prefix+parent,JSON.stringify(file));
}
export async function createWallet(parent,password){
  if(password.length<12)throw Error('Use a wallet password of at least 12 characters.');
  const pair=Keypair.generate(), address=pair.publicKey.toBase58();
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await wrappingKey(password,salt);
  const secret=pair.secretKey;
  try{
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:additionalData(parent,address)},key,secret);
    return {format:'poolscope-wallet-v1',parent,address,salt:b64(salt),iv:b64(iv),ciphertext:b64(encrypted)};
  }finally{secret.fill(0);}
}
export async function unlockWallet(parent,file,password){
  if(file?.format!=='poolscope-wallet-v1'||file.parent!==parent||typeof file.ciphertext!=='string'||file.ciphertext.length>256)
    throw Error('Select a Poolscope backup for this Phantom account.');
  let bytes;
  try{
    const key=await wrappingKey(password,un64(file.salt));
    bytes=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(file.iv),additionalData:additionalData(parent,file.address)},key,un64(file.ciphertext)));
    const pair=Keypair.fromSecretKey(bytes);
    if(pair.publicKey.toBase58()!==file.address)throw Error();
    const publicKey=pair.publicKey;
    const pkcs8=Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),bytes.subarray(0,32)]);
    let signingKey;
    try{signingKey=await crypto.subtle.importKey('pkcs8',pkcs8,'Ed25519',false,['sign']);}
    finally{pkcs8.fill(0);}
    return {
      publicKey,
      async signTransaction(tx){
        if(!signingKey||tx.message.header.numRequiredSignatures!==1||!tx.message.staticAccountKeys[0].equals(publicKey))
          throw Error('Trading wallet is locked or the fee payer changed.');
        const signature=await crypto.subtle.sign('Ed25519',signingKey,tx.message.serialize());
        tx.addSignature(publicKey,new Uint8Array(signature));return tx;
      },
      lock(){signingKey=null;}
    };
  }catch{throw Error('Incorrect password or damaged wallet backup.');}
  finally{bytes?.fill(0);}
}
export function downloadBackup(file){
  const url=URL.createObjectURL(new Blob([JSON.stringify(file)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='poolscope-'+file.address.slice(0,8)+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function withdrawalLamports(value){
  const match=typeof value==='string'&&/^(\d{1,10})(?:\.(\d{1,9}))?$/.exec(value.trim());
  if(!match)throw Error('Enter a positive SOL amount with up to 9 decimal places.');
  const lamports=BigInt(match[1])*1000000000n+BigInt((match[2]||'').padEnd(9,'0'));
  if(lamports===0n)throw Error('Enter a positive SOL withdrawal amount.');
  if(lamports>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Withdrawal amount is too large.');
  return lamports;
}
export async function sweepTransaction(rpc,from,to,amountSol){
  const payer=new PublicKey(from),recipient=new PublicKey(to);
  if(payer.equals(recipient))throw Error('The Phantom and trading wallet addresses must be different.');
  const requested=amountSol===undefined?null:withdrawalLamports(amountSol);
  const {value:{blockhash}}=await rpc('blockhash',{});
  const message=amount=>new TransactionMessage({payerKey:payer,recentBlockhash:blockhash,
    instructions:[SystemProgram.transfer({fromPubkey:payer,toPubkey:recipient,lamports:amount})]}).compileToV0Message();
  const {value:feeQuote}=await rpc('fee',{message:b64(message(requested??1n).serialize())});
  if(!Number.isSafeInteger(feeQuote)||feeQuote<=0)throw Error('Could not estimate the network fee. Try again.');
  const {value:balance}=await rpc('balance',{address:payer.toBase58()});
  if(!Number.isSafeInteger(balance)||balance<0)throw Error('Could not verify the trading wallet balance. Try again.');
  const fee=BigInt(feeQuote),available=BigInt(balance)-fee;
  if(available<=0n)throw Error('Insufficient SOL to withdraw after the network fee.');
  if(requested!==null&&requested>available)throw Error('That amount plus the network fee exceeds the trading wallet balance.');
  const amount=requested??available;
  return {tx:new VersionedTransaction(message(amount)),amount,fee};
}
