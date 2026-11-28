import test from 'node:test';
import assert from 'node:assert/strict';
import {simulate,initial} from '../public/engine.mjs';
const now=Date.now();
const pool={id:'one',mint:'one',name:'ONE / SOL',solPair:true,created:now,liquidity:10000,price:1};
test('filters launches, sizes entries and enforces the position cap',()=>{
  const candidates=[{...pool,liquidity:9999},{...pool,created:now-901000},{...pool,solPair:false}];
  assert.deepEqual(simulate(initial(),candidates,[],now),initial());
  const state=simulate(initial(),[0,1,2,3].map(i=>({...pool,id:String(i),mint:String(i)})),[],now);
  assert.equal(state.positions.length,3);
  assert.ok(Math.abs(state.cash-.94)<1e-12);
});
test('missing marks keep positions; exits include costs and prevent re-entry',()=>{
  const state=simulate(initial(),[pool],[],now);
  assert.deepEqual(simulate(state,[pool],[],now),state);
  for(const [price,reason] of [[2,'Take profit'],[.5,'Stop loss']]){
    const next=simulate(state,[pool],[{...pool,price}],now+60000);
    assert.equal(next.positions.length,0);
    assert.equal(next.fills[1].reason,reason);
    assert.ok(Math.abs(next.cash-1-next.fills[1].pnl)<1e-12);
  }
});
