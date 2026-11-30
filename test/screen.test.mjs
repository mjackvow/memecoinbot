import test from 'node:test';
import assert from 'node:assert/strict';
import {marketFlags,mintFlags} from '../lib/screen.mjs';
import {closedResults,eligible} from '../src/ledger.mjs';
const now=Date.now(),market={created:now,solPair:true,dex:'pumpswap',liquidity:10001,buyers:4,sellers:2,change:2};
test('entry flags distinguish two-sided flow, extreme change, authorities and missing data',()=>{
  assert.deepEqual(marketFlags(market,now),[]);
  assert.deepEqual(marketFlags({...market,sellers:0,change:-32},now),['Limited two-way activity','Sharp 5m decline']);
  assert.equal(eligible({...market,flags:['Freeze authority active']}),false);
  assert.equal(eligible(market),false);
  const info={isInitialized:true,mintAuthority:null,freezeAuthority:null};
  const mint={owner:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',data:{parsed:{type:'mint',info}}};
  assert.deepEqual(mintFlags(mint),[]);
  info.freezeAuthority='owner';assert.deepEqual(mintFlags(mint),['Freeze authority active']);
  assert.deepEqual(mintFlags(null),['Mint data unavailable']);
});
test('closed-trade results exclude pending and partial exits',()=>{
  const buy={mint:'x',side:'buy',state:'confirmed',units:'100',solDelta:'-104'};
  const sell={...buy,side:'sell',units:'50',solDelta:'60'};
  assert.equal(closedResults([buy,sell,{...sell,state:'pending'}]).closed,0);
  assert.deepEqual(closedResults([buy,sell,sell]),{closed:1,wins:1,net:16n});
});

import {priceExit} from '../src/ledger.mjs';
import {profileRisk} from '../lib/token-risk.mjs';
test('price exits and indexed holder flags',()=>{
  assert.equal(priceExit({profit:5000},100n,150n,160n),'Take profit');
  assert.equal(priceExit({loss:1000},100n,90n,110n),'Stop loss');
  assert.equal(priceExit({trail:1000},100n,125n,140n),'Trailing stop');
  assert.equal(priceExit({},100n,70n,140n),null);
  assert.ok(profileRisk({is_honeypot:true}).block);
  assert.ok(profileRisk({developer_holding_percentage:'16'}).block);
  assert.ok(profileRisk({holders:{distribution_percentage:{top_10:'88'}}}).block);
  assert.equal(profileRisk({}).coverage,'unknown');
});
