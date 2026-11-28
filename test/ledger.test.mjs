import test from 'node:test';
import assert from 'node:assert/strict';
import {decimal,buyUnits,receipt,positions} from '../src/ledger.mjs';
test('decimal SOL and token units round trip without floating point',()=>{
 assert.equal(buyUnits('0.000000001'),1n);
 assert.equal(decimal('1234567890123456789',9),'1234567890.123456789');
 assert.throws(()=>buyUnits('1e-4'));
});
test('confirmed token deltas exclude existing holdings and third-party balances',()=>{
 const record={owner:'A',mint:'M',sig:'S',side:'buy'};
 const token=(amount,owner='A')=>({mint:'M',owner,uiTokenAmount:{amount,decimals:6}});
 const tx={transaction:{signatures:['S'],message:{accountKeys:[{pubkey:'A'}]}},meta:{preBalances:[100],postBalances:[90],preTokenBalances:[token('250')],postTokenBalances:[token('280'),token('500','B')]}};
 const fill={...record,...receipt(tx,record)};
 assert.equal(fill.units,'30');assert.equal(fill.solDelta,'-10');
 assert.equal(positions([fill])[0].units,'30');
 assert.equal(positions([fill,{...fill,side:'sell',state:'pending'}]).length,1);
 assert.equal(positions([fill,{...fill,side:'sell',units:'10'}])[0].units,'20');
 assert.deepEqual(positions([fill,{...fill,side:'sell'}]),[]);
 tx.meta.err={};assert.equal(receipt(tx,record).state,'failed');
});
