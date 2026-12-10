import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair} from '@solana/web3.js';
import {createWallet,unlockWallet,solTransfer} from '../src/trading-wallet.mjs';
import {validateAutoSwap} from '../src/auto-policy.mjs';
import {positions,closedResults,receipt} from '../src/ledger.mjs';

test('encrypted backup restores the same signer and locking stops signatures',async()=>{
  const parent=Keypair.generate().publicKey,password='test-only wallet password';
  const backup=await createWallet(parent.toBase58(),password);
  await assert.rejects(unlockWallet(parent.toBase58(),backup,'incorrect'));
  await assert.rejects(unlockWallet(Keypair.generate().publicKey.toBase58(),backup,password));
  const wallet=await unlockWallet(parent.toBase58(),JSON.parse(JSON.stringify(backup)),password);
  const rpc=async op=>({blockhash:{value:{blockhash:Keypair.generate().publicKey.toBase58()}},balance:{value:10000000},fee:{value:5000}})[op];
  const {tx,amount}=await solTransfer(rpc,backup.address,parent.toBase58());
  assert.equal(amount,9995000n);
  await wallet.signTransaction(tx);
  const key=await crypto.subtle.importKey('raw',wallet.publicKey.toBytes(),'Ed25519',false,['verify']);
  assert.ok(await crypto.subtle.verify('Ed25519',key,tx.signatures[0],tx.message.serialize()));
  assert.throws(()=>validateAutoSwap(tx,{owner:backup.address,id:parent.toBase58(),mint:parent.toBase58(),route:'PumpSwap pool',inputUnits:'10000000',side:'buy'},'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'));
  wallet.lock();await assert.rejects(wallet.signTransaction(tx));
});
test('withdrawals are excluded from positions and swap statistics',()=>{
  const record={side:'withdraw',sig:'S',owner:'A'};
  const tx={transaction:{signatures:['S'],message:{accountKeys:[{pubkey:'A'}]}},meta:{preBalances:[90000],postBalances:[40000]}};
  const fill=receipt(tx,record);
  assert.equal(fill.solDelta,'-50000');
  const history=[{...record,...fill},{side:'return',state:'confirmed',solDelta:'-50000'}];
  assert.deepEqual(positions(history),[]);assert.equal(closedResults(history).closed,0);
});
