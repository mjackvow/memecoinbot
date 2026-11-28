export const initial = () => ({cash:1, positions:[], fills:[]});
export const config = {stake:0.02, limit:3, fee:0.003, slip:0.01, gain:0.25, loss:0.15};
export const eligible = (p, now) => p.solPair && p.price > 0 && p.liquidity >= 10000 && now >= p.created && now-p.created <= 900000;

export function simulate(previous, pools, marks, now) {
  const state = structuredClone(previous);
  const {stake, limit, fee, slip, gain, loss} = config;
  for (const pos of [...state.positions]) {
    const mark = marks.find(p => p.id === pos.id && p.mint === pos.mint && p.solPair && p.price > 0 && p.liquidity > 0);
    if (!mark) continue;
    pos.mark = mark.price;
    pos.markTime = now;
    const fill = pos.mark*(1-slip);
    const gross = pos.qty*fill;
    const net = gross*(1-fee);
    const pnl = net-pos.cost;
    if (pnl < pos.cost*gain && pnl > -pos.cost*loss) continue;
    state.cash += net;
    state.positions = state.positions.filter(p=>p.id!==pos.id);
    state.fills.push({...pos,time:now,side:'Sell',signal:pos.mark,fill,fee:gross*fee,pnl,reason:pnl>0?'Take profit':'Stop loss'});
  }
  const seen = new Set(state.fills.map(f=>f.mint));
  for (const p of [...pools].sort((a,b)=>b.created-a.created)) {
    if (state.positions.length>=limit || state.cash+1e-12<stake) break;
    if (!eligible(p,now) || seen.has(p.mint)) continue;
    const fill = p.price*(1+slip);
    const qty = stake*(1-fee)/fill;
    const pos = {id:p.id,mint:p.mint,name:p.name,qty,cost:stake,mark:p.price,markTime:now};
    state.cash -= stake;
    state.positions.push(pos);
    state.fills.push({...pos,time:now,side:'Buy',signal:p.price,fill,fee:stake*fee,pnl:null,reason:'New pair'});
    seen.add(p.mint);
  }
  return state;
}
