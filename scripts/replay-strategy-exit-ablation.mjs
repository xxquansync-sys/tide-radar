import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const BASELINE_COMMIT = 'a71ebe177b9207541655d7e2ce70bf0ab60cad7a';
const DAYS = Number(process.env.TIDE_REPLAY_DAYS || 60);
// Includes the position-aware 15m structural state machine from run-strategy-engine.mjs.
const SYMBOLS = ['BTC','ETH','WLD'];
const FEE = 0.0005, LEVERAGE = 100, PLAN_MARGIN = 10000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

process.env.TIDE_STRATEGY_TEST = '1';
const current = await import(pathToFileURL(resolve('scripts/run-strategy-engine.mjs')).href + '?replay=current');
const oldSource = execFileSync('git',['show',BASELINE_COMMIT+':scripts/run-strategy-engine.mjs'],{encoding:'utf8'});
const oldPath = resolve('.strategy-engine-baseline-replay.mjs');
writeFileSync(oldPath, oldSource + '\nexport { evaluateStrategy, parseCandles, sma, nextTakeProfitStep, leftProbeBreakevenExit, FEE_RATE, MARGIN, LEVERAGE, LEFT_MARGIN, LEFT_NOTIONAL, CONFIRM_ADD_NOTIONAL };\n');
const legacy = await import(pathToFileURL(oldPath).href + '?replay=legacy');
unlinkSync(oldPath);
delete process.env.TIDE_STRATEGY_TEST;

async function history(instId, bar, durationMs, since) {
  const byTs = new Map();
  let after = null, pages = 0, lastOldest = Infinity;
  while (pages < 900) {
    const q = new URLSearchParams({instId,bar,limit:'100'});
    if (after !== null) q.set('after',String(after));
    const response = await fetch('https://www.okx.com/api/v5/market/history-candles?'+q.toString(), {headers:{'User-Agent':'TIDE-Strategy-Replay/1.0'},signal:AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error('OKX HTTP '+response.status+' '+instId+' '+bar);
    const json = await response.json();
    if (json.code !== '0') throw new Error('OKX '+json.code+' '+json.msg+' '+instId+' '+bar);
    const rows = json.data || [];
    if (!rows.length) break;
    let oldest = Infinity;
    for (const row of rows) {
      const ts=Number(row[0]); oldest=Math.min(oldest,ts);
      if (ts>=since && String(row[8]??'1')==='1') byTs.set(ts,row);
    }
    pages++;
    if (oldest<=since || oldest>=lastOldest) break;
    lastOldest=oldest; after=oldest;
    await sleep(115);
  }
  const rows=[...byTs.values()].sort((a,b)=>Number(a[0])-Number(b[0]));
  if (rows.length<40) throw new Error('Insufficient history '+instId+' '+bar+': '+rows.length+' bars / '+pages+' pages');
  return {rows,pages,durationMs};
}
function maxDrawdown(trades) {
  let equity=0,peak=0,dd=0;
  for(const t of trades){equity+=t.net;peak=Math.max(peak,equity);dd=Math.max(dd,peak-equity);}
  return dd;
}
function stats(label, state) {
  const trades=state.trades, wins=trades.filter(t=>t.net>0), losses=trades.filter(t=>t.net<=0);
  const grossWin=wins.reduce((a,t)=>a+t.net,0),grossLoss=Math.abs(losses.reduce((a,t)=>a+t.net,0));
  const by=(fn)=>Object.fromEntries(['BTC','ETH','WLD'].map(s=>[s,statsTiny(trades.filter(t=>t.symbol===s))]));
  const byDir=Object.fromEntries(['long','short'].map(d=>[d,statsTiny(trades.filter(t=>t.direction===d))]));
  const exits={};for(const t of trades)exits[t.exitReason]=(exits[t.exitReason]||0)+1;
  return {version:label,days:DAYS,closedTrades:trades.length,openAtEnd:state.open?1:0,
    wins:wins.length,losses:losses.length,winRate:trades.length?wins.length/trades.length:0,
    netPnl:trades.reduce((a,t)=>a+t.net,0),grossPnl:trades.reduce((a,t)=>a+t.gross,0),
    fees:trades.reduce((a,t)=>a+t.fees,0),profitFactor:grossLoss?grossWin/grossLoss:(grossWin?null:0),
    averageWin:wins.length?grossWin/wins.length:0,averageLoss:losses.length?grossLoss/losses.length:0,
    maxDrawdown:maxDrawdown(trades),bySymbol:by(t=>t.symbol),byDirection:byDir,exitReasons:exits,
    avgHoldingHours:trades.length?trades.reduce((a,t)=>a+t.holdingHours,0)/trades.length:0,
    tpStageCounts:trades.reduce((o,t)=>{o[t.tpStage]=(o[t.tpStage]||0)+1;return o;},{})};
}
function statsTiny(trades) {
  return {trades:trades.length,wins:trades.filter(t=>t.net>0).length,
    net:trades.reduce((a,t)=>a+t.net,0),fees:trades.reduce((a,t)=>a+t.fees,0)};
}
function crossed(dir,bar,price) { return dir==='long'?bar.l<=price:bar.h>=price; }
function favorableExtreme(dir,bar) { return dir==='long'?bar.h:bar.l; }
function adverseExtreme(dir,bar) { return dir==='long'?bar.l:bar.h; }
function moveRoi(dir,entry,price) { return (dir==='long'?1:-1)*(price-entry)/entry*LEVERAGE*100; }
function closeQty(t,price,qty,reason,at) {
  const dir=t.direction==='long'?1:-1;
  const gross=(price-t.entry)*dir*qty, fee=price*qty*FEE;
  t.gross+=gross;t.fees+=fee;t.realized+=gross-fee;t.remaining=Math.max(0,t.remaining-qty);
  if(t.remaining<=Math.max(1e-10,t.quantity*1e-10)){
    t.remaining=0;t.exitReason=reason;t.exitPrice=price;t.closedAt=at;
    t.net=t.realized;t.holdingHours=(at-t.openedAt)/3600000;
    return true;
  }
  return false;
}
function protectionPrice(t) {
  if(t.remaining<=0)return null;
  const d=t.direction==='long'?1:-1;
  const numerator=d===1?t.entry*t.remaining-t.realized:t.entry*t.remaining+t.realized;
  const denominator=t.remaining*(d===1?1-FEE:1+FEE);
  const p=numerator/denominator;
  return Number.isFinite(p)&&p>0?p:null;
}
function simulateManage(t, signal, bar, mode, at) {
  const dir=t.direction==='long'?1:-1;
  const stop=Number(t.stop);
  const stopHit=Number.isFinite(stop)&&stop>0&&crossed(t.direction,bar,stop);
  // Conservative OHLC ordering: stop wins if stop and TP are both touched in one candle.
  if(stopHit){const fill=t.direction==='long'?(bar.o<stop?bar.o:stop):(bar.o>stop?bar.o:stop);closeQty(t,fill,t.remaining,'structure_stop',at);return 'closed';}
  if(signal.bias4h!==undefined&&signal.bias4h!==t.direction){closeQty(t,bar.c,t.remaining,'4h_bias_reversed',at);return 'closed';}

  if(mode.fifteen==='legacy'){
    if(signal.bias15m!==undefined&&(signal.bias15m!==null?signal.bias15m!==t.direction:t.stage!=='left')){closeQty(t,bar.c,t.remaining,'15m_trend_invalid',at);return 'closed';}
  }else if(mode.fifteen==='confirmed'&&signal.trendInvalid15m===true&&t.stage!=='left'){
    closeQty(t,bar.c,t.remaining,'15m_trend_invalid',at);return 'closed';
  }else if(mode.fifteen==='structure'&&t.stage!=='left'&&((t.direction==='long'&&signal.trendState15mLong?.state==='invalidated')||(t.direction==='short'&&signal.trendState15mShort?.state==='invalidated'))){
    closeQty(t,bar.c,t.remaining,'15m_trend_invalid',at);return 'closed';
  }

  if(mode.protection&&t.tpStage>=1){
    const p=protectionPrice(t);
    if(p&&crossed(t.direction,bar,p)){const fill=t.direction==='long'?(bar.o<p?bar.o:p):(bar.o>p?bar.o:p);closeQty(t,fill,t.remaining,'post_tp_profit_protection',at);return 'closed';}
  }

  if(t.stage==='left'&&signal.bias15m===null){
    const be=t.direction==='long'?t.entry*(1+2*FEE):t.entry*(1-2*FEE);
    if(t.direction==='long'?bar.c>=be:bar.c<=be){closeQty(t,bar.c,t.remaining,'left_no_trend_breakeven',at);return 'closed';}
  }

  if(mode.three==='legacy'&&signal.bias3m&&signal.bias3m!==t.direction){closeQty(t,bar.c,t.remaining,'3m_ma_reverse',at);return 'closed';}
  if(mode.three==='confirmed'&&((t.direction==='long'&&signal.trendInvalid3mLong===true)||(t.direction==='short'&&signal.trendInvalid3mShort===true))){closeQty(t,bar.c,t.remaining,'3m_ma_reverse',at);return 'closed';}

  const favorable=favorableExtreme(t.direction,bar);
  let stage=0;
  while(t.tpStage<3&&t.remaining>0){
    const thresholds=[50,100,200],fractions=[.2,.3,null],target=t.entry*(1+dir*(thresholds[t.tpStage]/100/LEVERAGE));
    const hit=t.direction==='long'?favorable>=target:favorable<=target;
    if(!hit)break;
    const fill=t.direction==='long'?(bar.o>target?bar.o:target):(bar.o<target?bar.o:target);
    const qty=t.tpStage===2?t.remaining:Math.min(t.remaining,t.quantity*fractions[t.tpStage]);
    const final=t.tpStage===2||qty>=t.remaining-1e-10;
    const done=closeQty(t,fill,qty,'take_profit_stage_'+(t.tpStage+1),at);
    t.tpStage++;stage++;
    if(done||final)return 'closed';
  }
  return stage?'partial_tp':null;
}
function simulateEntry(state, signal, symbol, at) {
  if(state.open||!signal.direction||!signal.entryStage)return;
  const stage=signal.entryStage,notional=stage==='left'?200000:1000000,margin=stage==='left'?2000:10000;
  const entry=Number(signal.price);if(!(entry>0))return;
  const qty=notional/entry,fee=entry*qty*FEE;
  state.open={symbol,direction:signal.direction,stage:stage==='left'?'left':'confirmed',
    entry,quantity:qty,remaining:qty,margin,notional,stop:signal.stopPrice,
    openedAt:at,tpStage:0,gross:0,fees:fee,realized:-fee};
}
function simulateAdd(t,signal,at) {
  if(t.stage!=='left'||signal.entryStage!=='confirmed'||signal.direction!==t.direction)return;
  const price=Number(signal.price),addQty=800000/price,fee=price*addQty*FEE;
  const avg=(t.entry*t.remaining+price*addQty)/(t.remaining+addQty);
  t.entry=avg;t.quantity+=addQty;t.remaining+=addQty;t.margin=10000;t.notional=1000000;
  t.fees+=fee;t.realized-=fee;t.stage='confirmed';t.addedAt=at;
}
function runEngine(engine, datasets, mode) {
  const state={trades:[],open:null};
  const timeline=[];
  for(const symbol of SYMBOLS)for(const b of datasets[symbol].m3.rows)timeline.push({symbol,ts:Number(b[0]),bar:b});
  timeline.sort((a,b)=>a.ts-b.ts||SYMBOLS.indexOf(a.symbol)-SYMBOLS.indexOf(b.symbol));
  const pointers={BTC:{h4:0,m15:0,m3:0},ETH:{h4:0,m15:0,m3:0},WLD:{h4:0,m15:0,m3:0}};
  const durations={h4:14400000,m15:900000,m3:180000};
  for(const item of timeline){
    const symbol=item.symbol,ds=datasets[symbol],at=item.ts+durations.m3;
    const ptr=pointers[symbol];
    for(const frame of ['h4','m15','m3'])while(ptr[frame]<ds[frame].rows.length&&Number(ds[frame].rows[ptr[frame]][0])+durations[frame]<=at)ptr[frame]++;
    const raw4=ds.h4.rows.slice(Math.max(0,ptr.h4-100),ptr.h4).reverse();
    const raw15=ds.m15.rows.slice(Math.max(0,ptr.m15-100),ptr.m15).reverse();
    const raw3=ds.m3.rows.slice(Math.max(0,ptr.m3-100),ptr.m3).reverse();
    if(raw4.length<30||raw15.length<30||raw3.length<30)continue;
    const signal=engine.evaluateStrategy(symbol,raw4,raw15,raw3);
    const bar={o:+item.bar[1],h:+item.bar[2],l:+item.bar[3],c:+item.bar[4]};
    if(state.open&&state.open.symbol===symbol){
      const outcome=simulateManage(state.open,signal,bar,mode,at);
      if(outcome==='closed'){
        state.trades.push(state.open);state.open=null;
      }else if(!outcome&&state.open&&state.open.stage==='left'){
        simulateAdd(state.open,signal,at);
      }
    }
    if(!state.open)simulateEntry(state,signal,symbol,at);
  }
  if(state.open){
    const t=state.open,ds=datasets[t.symbol],last=ds.m3.rows.at(-1),price=+last[4];
    const d=t.direction==='long'?1:-1;
    t.unrealized=(price-t.entry)*d*t.remaining-price*t.remaining*FEE;
  }
  return state;
}
const since=Date.now()-DAYS*86400000;
const datasets={};
for(const symbol of SYMBOLS){
  const inst=symbol+'-USDT-SWAP';
  datasets[symbol]={};
  for(const [key,bar,duration] of [['m3','3m',180000],['m15','15m',900000],['h4','4H',14400000]]){
    const data=await history(inst,bar,duration,since-6*14400000);
    datasets[symbol][key]=data;
    console.log('HISTORY',symbol,bar,data.rows.length,'candles',data.pages,'pages');
  }
}
const runs = {
  baseline_legacy: runEngine(legacy,datasets,{fifteen:'legacy',three:'legacy',protection:false}),
  baseline_current_same_exits: runEngine(current,datasets,{fifteen:'legacy',three:'legacy',protection:false}),
  only_15m_confirmed_exit: runEngine(current,datasets,{fifteen:'confirmed',three:'legacy',protection:false}),
  only_15m_structure_state_machine: runEngine(current,datasets,{fifteen:'structure',three:'none',protection:false}),
  only_tp_profit_protection: runEngine(current,datasets,{fifteen:'legacy',three:'legacy',protection:true}),
  only_3m_confirmed_exit: runEngine(current,datasets,{fifteen:'legacy',three:'confirmed',protection:false}),
  combined_candidate: runEngine(current,datasets,{fifteen:'structure',three:'none',protection:true})
};

const report={
  generatedAt:new Date().toISOString(),
  baselineCommit:BASELINE_COMMIT,
  candidateCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  dataWindowDays:DAYS,
  assumptions:{
    signalsEvaluatedOnlyOnConfirmed3mCloses:true,onlyConfirmedHigherTimeframeCandles:true,entryAtSignalCandleClose:true,
    stopFirstWhenStopAndTargetBothTouchSame3mCandle:true,tpFillAtFirstThresholdCrossing:true,
    feeRatePerSide:FEE,leverage:LEVERAGE,notionalPlanUsd:1000000,
    entriesHeldToEachEngineEvaluator: 'baseline_legacy uses baseline evaluator; all other ablations use candidate evaluator with identical entry logic',
    variants:{
      baseline_legacy:'original 15m exit + original 3m exit; no post-TP protection',
      baseline_current_same_exits:'candidate evaluator; original 15m and 3m exit semantics; no post-TP protection',
      only_15m_confirmed_exit:'only replace 15m exit with two-confirmed-close MA7/MA30 invalidation',
      only_tp_profit_protection:'only add post-TP net break-even protection',
      only_3m_confirmed_exit:'only replace 3m exit with two-confirmed-close MA7/MA30 invalidation',
      only_15m_structure_state_machine:'15m confirmed/weakening/invalidated; invalidation requires two closes beyond MA30 plus prior 10-candle structure break; no 3m full exits',combined_candidate:'15m structural state machine + no 3m full exits + post-TP protection'
    },
    limitation:'3-minute OHLC replay approximates live 10-second mark checks; intrabar event order is unknowable. Stop-first tie handling is conservative. This replay does not model maintenance margin, liquidation, funding, or slippage.'
  },
  results:Object.fromEntries(Object.entries(runs).map(([name,state])=>[name,stats(name,state)]))
};
console.log('REPLAY_RESULT '+JSON.stringify(report));
if(Object.values(runs).some(state=>state.trades.length<10))throw new Error('Replay sample too small for decision');
