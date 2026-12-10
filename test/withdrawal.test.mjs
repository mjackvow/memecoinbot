import test from 'node:test';
import assert from 'node:assert/strict';
import {Keypair, SystemInstruction, TransactionMessage, VersionedMessage} from '@solana/web3.js';
import {solTransfer} from '../src/trading-wallet.mjs';
import {buyUnits} from '../src/ledger.mjs';

const source=Keypair.generate().publicKey.toBase58();
const phantom=Keypair.generate().publicKey.toBase58();
const blockhash=Keypair.generate().publicKey.toBase58();

function transfer(message){
  const {instructions}=TransactionMessage.decompile(message);
  assert.equal(instructions.length,1);
  assert.equal(message.recentBlockhash,blockhash);
  assert.equal(message.staticAccountKeys[0].toBase58(),source);
  assert.equal(message.header.numRequiredSignatures,1);
  const instruction=SystemInstruction.decodeTransfer(instructions[0]);
  assert.equal(instruction.fromPubkey.toBase58(),source);
  assert.equal(instruction.toPubkey.toBase58(),phantom);
  return instruction.lamports;
}

function mockRpc({balance=2000000000,fee=5000}={}){
  return async (op,params)=>{
    switch(op){
      case 'blockhash':return {value:{blockhash}};
      case 'balance':assert.deepEqual(params,{address:source});return {value:balance};
      case 'fee':transfer(VersionedMessage.deserialize(Buffer.from(params.message,'base64')));return {value:fee};
      default:assert.fail(`Unexpected RPC ${op}`);
    }
  };
}

test('withdraws the exact decimal amount without rounding or signing',async()=>{
  const {tx,amount,fee}=await solTransfer(mockRpc(),source,phantom,buyUnits('1.000000001'));
  assert.equal(amount,1000000001n);
  assert.equal(fee,5000);
  assert.equal(transfer(tx.message),amount);
  assert.ok(tx.signatures[0].every(byte=>byte===0));
});

test('max leaves the network fee and a custom amount can equal max',async()=>{
  const rpc=mockRpc({balance:5001});
  for(const value of [null,1n]){
    const {tx,amount,fee}=await solTransfer(rpc,source,phantom,value);
    assert.equal(amount,1n);
    assert.equal(fee,5000);
    assert.equal(transfer(tx.message),amount);
  }
});

test('rejects invalid amounts and self-withdrawals before reading RPC',async()=>{
  const rpc=()=>assert.fail('Invalid request must not call RPC');
  for(const value of ['','-1','0.000000000','0.0000000001','1e-3','1,000']){
    assert.throws(()=>buyUnits(value),/SOL amount|above zero/);
  }
  for(const value of [1,0n,-1n,9007199254740992n]){
    await assert.rejects(solTransfer(rpc,source,phantom,value),/valid SOL withdrawal amount/);
  }
  await assert.rejects(solTransfer(rpc,source,source),/different destination/);
  await assert.rejects(solTransfer(rpc,source,'not a public key'),/valid Solana wallet/);
});

test('rejects insufficient balances or unusable fee and balance replies',async()=>{
  await assert.rejects(solTransfer(mockRpc({balance:5000}),source,phantom),/Insufficient SOL/);
  await assert.rejects(solTransfer(mockRpc({balance:5001}),source,phantom,2n),/Insufficient SOL/);
  for(const fee of [null,0,-1,1.5,Number.MAX_SAFE_INTEGER+1]){
    await assert.rejects(solTransfer(mockRpc({fee}),source,phantom),/Could not estimate/);
  }
  for(const balance of [null,-1,5001.5,Number.MAX_SAFE_INTEGER+1]){
    await assert.rejects(solTransfer(mockRpc({balance}),source,phantom),/Could not verify/);
  }
});
