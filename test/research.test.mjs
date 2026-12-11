import test from 'node:test';
import assert from 'node:assert/strict';
import bs58 from 'bs58';
import BN from 'bn.js';
import {PublicKey} from '@solana/web3.js';
import {ammProgram,launchEvents,pumpProgram,wrappedSol} from '../lib/launch.mjs';
import {launchEvidence} from '../src/discovery.mjs';
import {candidateDecision,prioritizeLaunches,replay} from '../src/journal.mjs';
import {livePerformance} from '../src/ledger.mjs';
import {quoteDepth} from '../lib/pumpswap.cjs';

test('launch evidence uses verified instruction programs, mint and pool accounts',()=>{
  const mint='mint',pool='pool';
  const ix=(programId,tag,accounts)=>({programId,data:bs58.encode(Buffer.from(tag,'hex')),accounts});
  const migrate=[];
  migrate[2]=mint;migrate[3]=wrappedSol;migrate[10]=pool;
  const tx={blockTime:55,slot:10,transaction:{signatures:['sig'],message:{instructions:[
    ix(pumpProgram,'d6904cec5f8b31b4',[mint]),ix(pumpProgram,'bbcb121fceedfe29',migrate),
    ix('untrusted','e992d18ecf6840bc',['spoof','','',mint,wrappedSol])
  ]}},meta:{err:null,innerInstructions:[{instructions:[ix(ammProgram,'e992d18ecf6840bc',[pool,'','',mint,wrappedSol])]}]}};
  const events=launchEvents(tx);
  assert.deepEqual(events.map(e=>e.type),['token','migration','pool']);
  assert.deepEqual(launchEvidence({id:pool,mint,created:0},events),
    {tokenLaunchedAt:55000,poolCreatedAt:55000,migratedAt:55000,chainSlot:10});
  assert.equal(launchEvidence({id:'another pool',mint,created:123},events).migratedAt,null);
  tx.meta.err={InstructionError:[0,'Custom']};
  assert.deepEqual(launchEvents(tx),[]);
});

test('launch ranking respects evidence without overriding entry checks',()=>{
  const now=1000000,baseline={created:now-1000,observedAt:now,flags:[],dex:'pumpswap',poolCreatedAt:now-1000};
  const fresh={...baseline,tokenLaunchedAt:now-10000};
  const older={...baseline,tokenLaunchedAt:1};
  assert.equal(prioritizeLaunches([older,fresh],now)[0],fresh);
  assert.deepEqual(candidateDecision({...fresh,observedAt:now-61000,flags:['Freeze authority active']},{automatic:true,now}),
    ['Freeze authority active','Stale market data']);
});

test('stress checks price round trips in SOL and block entries into shallow reserves',()=>{
  const zero=new BN(0),mint=new PublicKey(wrappedSol);
  const state={poolBaseAmount:new BN('1000000000000'),poolQuoteAmount:new BN('100000000000'),
    pool:{creator:PublicKey.default,coinCreator:PublicKey.default,quoteMint:mint,protocolFees:zero,creatorFees:zero},
    baseMint:mint,baseMintAccount:{supply:1000000000000n},
    globalConfig:{lpFeeBasisPoints:new BN(25),protocolFeeBasisPoints:new BN(5),coinCreatorFeeBasisPoints:zero,buybackBasisPoints:zero}};
  const quoted=quoteDepth(state,false,'buy',new BN(10000000),100,1000);
  assert.equal(quoted.allowed,true);
  assert.ok(BigInt(quoted.sellNet)<10000000n);
  assert.ok(BigInt(quoted.stressNet)<BigInt(quoted.sellNet));
  const shallow=quoteDepth({...state,poolQuoteAmount:new BN('1000000000')},false,'buy',new BN(20000000),100,1000);
  assert.equal(shallow.allowed,false);
  assert.match(shallow.reason,/depth/);
  const exit=quoteDepth(state,false,'sell',new BN(quoted.tokenUnits),100,2000);
  assert.equal(exit.allowed,true);
  assert.equal(exit.sellNet,quoted.sellNet);
});

test('replay skips early and stale sell quotes and retains unresolved exposure',()=>{
  const entry=(trade,cost)=>({kind:'paper entry',trade,cost,at:100000,hold:30});
  const quote=(trade,at,observedAt,sellNet)=>({kind:'paper exit quote',trade,at,depth:{observedAt,sellNet}});
  const data=[entry('a','100'),entry('b','200'),
    quote('a',120000,119000,'140'),quote('a',138000,130000,'200'),quote('a',141000,140000,'80'),
    quote('b',142000,141000,'0')];
  assert.deepEqual(replay(data),{closed:1,wins:0,open:1,net:-20n,openCost:200n,drawdown:20n});
  assert.deepEqual(replay(data,15),{closed:1,wins:1,open:1,net:40n,openCost:200n,drawdown:0n});
});

test('live performance includes failed fees and distinguishes fresh, stale and unknown open marks',()=>{
  const history=[{side:'buy',state:'confirmed',solDelta:'-400'},{side:'sell',state:'failed',fee:'20'},
    {side:'sell',state:'failed'},{side:'withdraw',state:'confirmed',solDelta:'-500'}];
  assert.deepEqual(livePerformance(history,[{mint:'a'},{mint:'b'}],new Map([
    ['a',{depth:{observedAt:80000,sellNet:'100'}}],['b',{depth:{observedAt:1000,sellNet:'250'}}]
  ]),100000),{cash:-420n,failedFees:20n,unknownFees:1,exitValue:100n,unpriced:1});
});
