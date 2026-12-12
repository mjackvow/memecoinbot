import test from 'node:test';
import assert from 'node:assert/strict';
import {alignApiTimes} from '../src/api-clock.mjs';
import {candidateDecision,prioritizeLaunches} from '../src/journal.mjs';
import {marketFlags} from '../lib/screen.mjs';

const now=Date.parse('2026-12-12T10:30:00Z');
const local=now+9*60*60_000;
const market={dex:'pumpswap',solPair:true,liquidity:12000,buyers:9,sellers:5,change:6};

test('market freshness preserves both source and CDN age despite clock skew',()=>{
  const response={servedAt:now-30_000,at:now-35_000,pools:[
    {...market,created:now-4*60*60_000,observedAt:now-35_000,flags:[]},
    {...market,created:now-120_000,observedAt:now-95_000,flags:[]}
  ]};
  const result=alignApiTimes('pools',response,new Headers({date:new Date(now-30_000).toUTCString(),age:'30'}),local);
  assert.equal(local-result.at,35000);
  assert.deepEqual(candidateDecision(result.pools[0],{automatic:true,now:local}),[]);
  assert.deepEqual(candidateDecision(result.pools[1],{automatic:true,now:local}),['Stale market data']);
});

test('older active PumpSwap pools retain market and token flags and rank behind fresh launches',()=>{
  const active={...market,created:now-4*60*60_000,observedAt:now-1000,flags:[]};
  const launch={...active,created:now-120_000,tokenLaunchedAt:now-120_000};
  assert.deepEqual(marketFlags(active,now),[]);
  assert.deepEqual(marketFlags({...active,dex:'pump-fun'},now),['Outside entry window']);
  assert.deepEqual(marketFlags({...active,created:now-86401000},now),['Outside entry window']);
  assert.deepEqual(candidateDecision({...active,flags:['Freeze authority active']},{automatic:true,now}),
    ['Freeze authority active']);
  assert.equal(prioritizeLaunches([active,launch],now)[0],launch);
});

test('live depth and paper quote timestamps are aligned to the same clock ahead of signing',()=>{
  const headers=new Headers({date:new Date(now).toUTCString()});
  const depth={observedAt:now-1500,sellNet:'9000000'};
  assert.deepEqual(alignApiTimes('order',{depth},headers,local).depth,{...depth,observedAt:local-1500});
  assert.deepEqual(alignApiTimes('liquidity',depth,headers,local),{...depth,observedAt:local-1500});
});
