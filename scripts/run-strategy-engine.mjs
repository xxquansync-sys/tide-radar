import { randomUUID } from 'node:crypto';
const OKX='https://www.okx.com';
const BASE=(process.env.SUPABASE_URL||'').replace(/\/$/,'');
const KEY=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
const VERSION='hscan-mtf-4h-15m-3m-binary-4h-direction-v12-dynamic-trend-lock';
const PREVIOUS_VERSIONS=['hscan-mtf-4h-15m-3m-binary-4h-direction-v11-entry-quality','hscan-mtf-4h-15m-3m-binary-4h-direction-v10','hscan-mtf-4h-15m-3m-momentum-divergence-v9','hscan-mtf-4h-15m-3m-confluence-v8','hscan-15m-ma30-core-v7-whipsaw-filter','hscan-mtf-ma7-ma30-v3-left20-right80','hscan-mtf-ma7-ma30-v4-global-single-position','hscan-mtf-ma7-ma30-v5-independent-symbol-pools'];
const SYMBOLS=['BTC','ETH','WLD'];
const MARGIN=10000, LEVERAGE=100, NOTIONAL=MARGIN*LEVERAGE;
const LEFT_MARGIN=MARGIN*0.20, CONFIRM_ADD_MARGIN=MARGIN*0.80;
const LEFT_NOTIONAL=LEFT_MARGIN*LEVERAGE, CONFIRM_ADD_NOTIONAL=CONFIRM_ADD_MARGIN*LEVERAGE;
const MAX_OPEN_POSITIONS_PER_SYMBOL=1;
const INITIAL_CAPITAL_PER_SYMBOL=10000;
const FEE_RATE=.0005;
const PROFIT_PROTECTION_BUFFER_PCT=.001;
const BOX_LOOKBACK=20;
const MA30_ATR_BUFFER=0.15;
const MA30_SLOPE_LOOKBACK=6;
const MA30_MIN_SLOPE_ATR=0.10;
const TREND_REENTRY_COOLDOWN_MS=90*60*1000;
const COOLDOWN_EXIT_REASONS=['15m_trend_invalid','4h_direction_lost','structure_stop','left_no_trend_breakeven'];

const iso=()=>new Date().toISOString();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function okx(path){const r=await fetch(OKX+path,{headers:{Accept:'application/json','User-Agent':'TIDELINE-PaperStrategy/0.1'}});const j=await r.json();if(!r.ok||j.code!=='0'||!Array.isArray(j.data))throw new Error('OKX '+r.status+' '+(j.msg||j.code||'bad response'));return j.data;}
async function db(table,query='',opts={}){const r=await fetch(BASE+'/rest/v1/'+table+(query?'?'+query:''),{method:opts.method||'GET',headers:{apikey:KEY,Authorization:'Bearer '+KEY,Accept:'application/json','Content-Type':'application/json',Prefer:opts.prefer||'return=representation'},...(opts.body?{body:JSON.stringify(opts.body)}:{})});const t=await r.text();if(!r.ok)throw new Error('Supabase '+table+' '+r.status+' '+t.slice(0,350));return t?JSON.parse(t):[];}
async function rpc(name,body){const r=await fetch(BASE+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:KEY,Authorization:'Bearer '+KEY,Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(body)});const t=await r.text();if(!r.ok)throw new Error('Supabase RPC '+name+' '+r.status+' '+t.slice(0,350));return t?JSON.parse(t):null;}
function sma(values,period,end=values.length){
 if(end<period)return null;
 let sum=0;for(let i=end-period;i<end;i++)sum+=values[i];
 return sum/period;
}
function atr(bars,period=14){
 if(bars.length<period+1)return null;
 const trs=[];for(let i=1;i<bars.length;i++){const b=bars[i],p=bars[i-1];trs.push(Math.max(b.h-b.l,Math.abs(b.h-p.c),Math.abs(b.l-p.c)));}
 return trs.slice(-period).reduce((a,b)=>a+b,0)/period;
}

function ema(values,period){
 if(values.length<period)return null;
 const seed=values.slice(0,period).reduce((a,b)=>a+b,0)/period;
 const k=2/(period+1);let value=seed;
 for(let i=period;i<values.length;i++)value=values[i]*k+value*(1-k);
 return value;
}
function emaSeries(values,period){
 const out=Array(values.length).fill(null);if(values.length<period)return out;
 let value=values.slice(0,period).reduce((a,b)=>a+b,0)/period;out[period-1]=value;
 const k=2/(period+1);for(let i=period;i<values.length;i++){value=values[i]*k+value*(1-k);out[i]=value;}
 return out;
}
function rsi(values,period=14){
 if(values.length<=period)return null;
 let gain=0,loss=0;for(let i=1;i<=period;i++){const d=values[i]-values[i-1];if(d>0)gain+=d;else loss-=d;}
 let avgGain=gain/period,avgLoss=loss/period;
 for(let i=period+1;i<values.length;i++){const d=values[i]-values[i-1];avgGain=(avgGain*(period-1)+Math.max(0,d))/period;avgLoss=(avgLoss*(period-1)+Math.max(0,-d))/period;}
 if(avgLoss===0)return 100;
 return 100-100/(1+avgGain/avgLoss);
}
function macdSeries(values,fast=13,slow=34,signal=9){
 const fastEma=emaSeries(values,fast),slowEma=emaSeries(values,slow);
 const dif=values.map((_,i)=>fastEma[i]===null||slowEma[i]===null?null:fastEma[i]-slowEma[i]);
 const first=dif.findIndex(x=>x!==null);if(first<0)return {dif:[],dea:[],hist:[]};
 const compact=dif.slice(first),deaCompact=emaSeries(compact,signal);
 const dea=Array(first).fill(null).concat(deaCompact);
 const hist=dif.map((v,i)=>v===null||dea[i]===null?null:2*(v-dea[i]));
 return {dif,dea,hist};
}
function pivotIndices(values,type,left=2,right=2){
 const out=[];
 for(let i=left;i<values.length-right;i++){
  const v=values[i];if(!Number.isFinite(v))continue;let ok=true;
  for(let j=i-left;j<=i+right;j++){if(j===i)continue;if(type==='high'?values[j]>=v:values[j]<=v){ok=false;break;}}
  if(ok)out.push(i);
 }
 return out;
}
function continuousMacdDivergence(bars,hist,type,atrValue){
 const isTop=type==='bearish',pivots=pivotIndices(hist,isTop?'high':'low',2,2)
  .filter(i=>isTop?hist[i]>0:hist[i]<0);
 const pairs=[];
 for(let k=1;k<pivots.length;k++){
  const a=pivots[k-1],b=pivots[k],between=hist.slice(a+1,b);
  const oppositeBars=between.filter(v=>isTop?v<=0:v>=0).length;
  if(oppositeBars>6)continue;
  const priceA=isTop?bars[a].h:bars[a].l,priceB=isTop?bars[b].h:bars[b].l;
  const hA=hist[a],hB=hist[b],priceStep=Math.max((atrValue||0)*0.05,Math.abs(priceA)*0.00005);
  const histStep=Math.max(Math.abs(hA)*0.02,1e-10);
  const divergent=isTop?(priceB>priceA+priceStep&&hB<hA-histStep):(priceB<priceA-priceStep&&hB>hA+histStep);
  pairs.push({from:a,to:b,priceFrom:priceA,priceTo:priceB,histFrom:hA,histTo:hB,oppositeBars,divergent});
 }
 let consecutive=0;
 for(let i=pairs.length-1;i>=0&&pairs[i].divergent;i--)consecutive++;
 const latest=pairs.at(-1);
 return {active:consecutive>=2,consecutivePairs:consecutive,latestPair:latest||null,pivotCount:pivots.length,zeroSideBars:latest?.oppositeBars??null};
}
function analyzeMomentum(bars){
 const closes=bars.map(x=>x.c),volumes=bars.map(x=>x.vol).filter(x=>Number.isFinite(x)&&x>=0);
 if(bars.length<50)return {ready:false,reason:'insufficient_history'};
 const macd=macdSeries(closes,13,34,9),hist=macd.hist,atrNow=atr(bars);
 const bearish=continuousMacdDivergence(bars,hist,'bearish',atrNow);
 const bullish=continuousMacdDivergence(bars,hist,'bullish',atrNow);
 const ma10Values=closes.map((_,i)=>sma(closes,10,i+1)).filter(x=>x!==null);
 const ma10=ma10Values.at(-1)??null;
 const ma10Slow=ma10Values.length>=10?ema(ma10Values,10):null;
 const fastDirection=ma10===null||ma10Slow===null?null:ma10>ma10Slow?'long':ma10<ma10Slow?'short':null;
 const volumeSma=sma(volumes,20),rvol=volumeSma>0?volumes.at(-1)/volumeSma:null;
 const currentHist=hist.at(-1);
 return {ready:true,macd:{fast:13,slow:34,signal:9,dif:macd.dif.at(-1),dea:macd.dea.at(-1),hist:currentHist},histogram:hist.slice(-5),
  divergence:{bearish,bullish},rsi14:rsi(closes,14),ma10,ma10Slow,fastDirection,
  relativeVolume:rvol,atr:atrNow};
}

function evaluateTrendMomentum(bars,direction){
 if(!['long','short'].includes(direction)||bars.length<55)return {ready:false,fadeScore:0,exhaustionScore:0,fade:false,exhausted:false,signals:{}};
 const closes=bars.map(x=>x.c),macd=macdSeries(closes,13,34,9),hist=macd.hist,dif=macd.dif,dea=macd.dea,n=bars.length;
 const aligned=(v)=>direction==='long'?v>0:v<0;
 const h=hist.slice(-4),histFading=h.length===4&&h.every(aligned)&&Math.abs(h[3])<Math.abs(h[2])&&Math.abs(h[2])<Math.abs(h[1])&&Math.abs(h[1])<Math.abs(h[0]);
 const spread=hist.map((_,i)=>dif[i]===null||dea[i]===null?null:Math.abs(dif[i]-dea[i])).filter(Number.isFinite);
 const difDeaNarrowing=spread.length>=8&&spread.at(-1)<spread.at(-4)*0.72;
 const gapAt=end=>Math.abs(sma(closes,7,end)-sma(closes,30,end));
 const gapNow=gapAt(n),gapPrior=gapAt(n-4),maGapContracting=Number.isFinite(gapPrior)&&gapPrior>0&&gapNow<gapPrior*0.78;
 const body=bars.map(x=>Math.abs(x.c-x.o)),lastBody=body.slice(-3).reduce((a,b)=>a+b,0)/3,priorBody=body.slice(-9,-3).reduce((a,b)=>a+b,0)/6;
 const oppositeWick=bars.slice(-3).reduce((sum,b)=>sum+(direction==='long'?Math.max(0,Math.min(b.o,b.c)-b.l):Math.max(0,b.h-Math.max(b.o,b.c))),0);
 const totalRange=bars.slice(-3).reduce((sum,b)=>sum+Math.max(1e-12,b.h-b.l),0);
 const candleWeakening=priorBody>0&&lastBody<priorBody*0.72&&oppositeWick/totalRange>0.32;
 const atrNow=atr(bars.slice(-15)),atrPrior=atr(bars.slice(-30,-15)),atrContracting=atrNow>0&&atrPrior>0&&atrNow<atrPrior*0.78;
 const volumes=bars.map(x=>Number(x.vol)||0),volumeNow=volumes.slice(-3).reduce((a,b)=>a+b,0)/3,volumePrior=volumes.slice(-9,-3).reduce((a,b)=>a+b,0)/6;
 const volumeFading=volumePrior>0&&volumeNow<volumePrior*0.70;
 const efficiency=end=>{const slice=closes.slice(end-6,end);if(slice.length<6)return 0;let path=0;for(let i=1;i<slice.length;i++)path+=Math.abs(slice[i]-slice[i-1]);return path>0?Math.abs(slice.at(-1)-slice[0])/path:0;};
 const efficiencyNow=efficiency(n),efficiencyPrior=efficiency(n-6),progressEfficiencyFalling=efficiencyPrior>0&&efficiencyNow<efficiencyPrior*0.65;
 const signals={histFading,difDeaNarrowing,maGapContracting,candleWeakening,atrContracting,progressEfficiencyFalling,volumeFading};
 const fadeScore=Object.values(signals).filter(Boolean).length;
 const opposingDivergence=continuousMacdDivergence(bars,hist,direction==='long'?'bearish':'bullish',atrNow).active;
 const ma7=sma(closes,7),ma30=sma(closes,30),last=bars.at(-1);
 const trendIntact=direction==='long'?last.c>ma30&&ma7>ma30:last.c<ma30&&ma7<ma30;
 const trendBroken=direction==='long'?last.c<ma30-atrNow*0.15&&ma7<ma30:last.c>ma30+atrNow*0.15&&ma7>ma30;
 const exhaustionConfirmed=(fadeScore>=3&&(trendBroken||opposingDivergence))||fadeScore>=4;
 return {ready:true,fadeScore,exhaustionScore:fadeScore,fade:fadeScore>=2,exhausted:exhaustionConfirmed,
  trendIntact,trendBroken,healthyPullback:trendIntact&&!opposingDivergence,signals,
  opposingDivergence,atr:atrNow,efficiencyNow,efficiencyPrior,macdHistogram:h.slice(-4),dif:dif.at(-1),dea:dea.at(-1),
  state:exhaustionConfirmed?'exhaustion':fadeScore>=2?'fading':'healthy'};
}

function momentumAllowsEntry(direction,m4,m15,m3){
 const against=(m,d)=>d==='long'?m?.divergence?.bearish?.active:m?.divergence?.bullish?.active;
 const threeMinuteDivergence=against(m3,direction);
 const multiTimeframeDivergence=against(m4,direction)&&against(m15,direction);
 const rsi3=m3?.rsi14,overextended=rsi3!==null&&rsi3!==undefined&&(direction==='long'?rsi3>=78:rsi3<=22);
 const rvol=m3?.relativeVolume,thinVolume=rvol!==null&&rvol!==undefined&&rvol<0.65;
 return {allowed:!threeMinuteDivergence&&!multiTimeframeDivergence&&!overextended&&!thinVolume,
  threeMinuteDivergence,multiTimeframeDivergence,overextended,thinVolume,
  reason:threeMinuteDivergence?'3m_opposing_continuous_macd_divergence':
   multiTimeframeDivergence?'4h_and_15m_opposing_continuous_macd_divergence':
   overextended?'3m_rsi_extreme_no_chase':thinVolume?'3m_relative_volume_too_low':'momentum_confluence_pass'};
}

function parseCandles(raw){
 return raw.slice().reverse().map(x=>({ts:Number(x[0]),o:+x[1],h:+x[2],l:+x[3],c:+x[4],vol:+x[5],confirmed:String(x[8]??'1')==='1'})).filter(x=>x.c>0&&x.confirmed);
}
function maTrend(bars,requirePrice=true){
 const c=bars.map(x=>x.c),i=c.length;
 if(i<30)throw new Error('insufficient confirmed candles for MA7/MA30');
 const m7=sma(c,7),m30=sma(c,30),old7=sma(c,7,i-3),old30=sma(c,30,i-3),last=bars[i-1];
 const bias=m7>m30?'long':m7<m30?'short':null;
 const long=bias==='long'&&m7>old7&&m30>=old30&&(!requirePrice||last.c>m7);
 const short=bias==='short'&&m7<old7&&m30<=old30&&(!requirePrice||last.c<m7);
 return {direction:long?'long':short?'short':null,bias,ma7:m7,ma30:m30,oldMa7:old7,oldMa30:old30,price:last.c};
}
function binary4hDirection(bars){
 const closes=bars.map(x=>x.c),n=closes.length;
 if(n<30)throw new Error('insufficient confirmed 4H candles for binary MA direction');
 const ma7=sma(closes,7,n),ma30=sma(closes,30,n);
 const previousMa7=sma(closes,7,n-1),previousMa30=sma(closes,30,n-1);
 // Direction is always binary: current MA7/MA30 relationship wins; an exact tie
 // carries forward the prior completed 4H relationship, with long as deterministic fallback.
 const direction=ma7>ma30?'long':ma7<ma30?'short':
  previousMa7>previousMa30?'long':previousMa7<previousMa30?'short':'long';
 return {direction,bias:direction,ma7,ma30,oldMa7:previousMa7,oldMa30:previousMa30,price:bars[n-1].c,
  basis:'4h_ma7_vs_ma30_binary',tieFallback:ma7===ma30};
}
function ma30SlopeState(bars){
 const closes=bars.map(x=>x.c),n=bars.length,atrNow=atr(bars);
 if(n<30+MA30_SLOPE_LOOKBACK+14||!(atrNow>0))return {slopeAtr:0,direction:null,flat:true,atr:atrNow};
 const current=sma(closes,30,n),past=sma(closes,30,n-MA30_SLOPE_LOOKBACK);
 const slopeAtr=(current-past)/atrNow;
 const direction=slopeAtr>=MA30_MIN_SLOPE_ATR?'long':slopeAtr<=-MA30_MIN_SLOPE_ATR?'short':null;
 return {slopeAtr,direction,flat:direction===null,atr:atrNow,current,past};
}
function evaluate15mTrendState(bars,direction,{confirmations=2,bufferAtr=MA30_ATR_BUFFER}={}){
 if(!['long','short'].includes(direction)||bars.length<30+confirmations+14)
  return {state:'weakening',reason:'insufficient_confirmed_history',invalidated:false};
 const closes=bars.map(x=>x.c);
 let inDirection=true,againstDirection=true;
 for(let offset=0;offset<confirmations;offset++){
  const end=bars.length-offset,slice=bars.slice(0,end),bar=slice.at(-1),ma30=sma(closes.slice(0,end),30),atrNow=atr(slice);
  if(!(atrNow>0)){inDirection=false;againstDirection=false;continue;}
  const upper=ma30+atrNow*bufferAtr,lower=ma30-atrNow*bufferAtr;
  const above=bar.c>upper,below=bar.c<lower;
  if(direction==='long'){if(!above)inDirection=false;if(!below)againstDirection=false;}
  else {if(!below)inDirection=false;if(!above)againstDirection=false;}
 }
 const invalidated=againstDirection;
 return {state:invalidated?'invalidated':inDirection?'confirmed':'weakening',
  reason:invalidated?'two_15m_closes_beyond_ma30_atr_buffer_against_position':
   inDirection?'two_15m_closes_beyond_ma30_atr_buffer_with_position':'price_testing_ma30_atr_buffer',
  invalidated,ma30:sma(closes,30),price:bars.at(-1).c};
}
function ma30EntrySignal(bars){
 if(bars.length<30+MA30_SLOPE_LOOKBACK+14)return {direction:null,entryStage:null,ma30:null,crossUp:false,crossDown:false,confirmedLong:false,confirmedShort:false,slopeAtr:0,flat:true};
 const closes=bars.map(x=>x.c),n=bars.length,last=bars[n-1],prev=bars[n-2];
 const maNow=sma(closes,30,n),maPrev=sma(closes,30,n-1),a=atr(bars),slope=ma30SlopeState(bars);
 if(!(a>0))return {direction:null,entryStage:null,ma30:maNow,crossUp:false,crossDown:false,confirmedLong:false,confirmedShort:false,slopeAtr:slope.slopeAtr,flat:true};
 const upperNow=maNow+a*MA30_ATR_BUFFER,lowerNow=maNow-a*MA30_ATR_BUFFER;
 const upperPrev=maPrev+a*MA30_ATR_BUFFER,lowerPrev=maPrev-a*MA30_ATR_BUFFER;
 const aboveNow=last.c>upperNow,belowNow=last.c<lowerNow;
 const abovePrev=prev.c>upperPrev,belowPrev=prev.c<lowerPrev;
 const crossUp=aboveNow&&prev.c<=upperPrev,crossDown=belowNow&&prev.c>=lowerPrev;
 const confirmedLong=aboveNow&&abovePrev,confirmedShort=belowNow&&belowPrev;
 const direction=aboveNow&&slope.direction==='long'?'long':belowNow&&slope.direction==='short'?'short':null;
 const entryStage=direction?(direction==='long'?(confirmedLong?'confirmed':crossUp?'left':null):(confirmedShort?'confirmed':crossDown?'left':null)):null;
 return {direction:entryStage?direction:null,entryStage,ma30:maNow,previousMa30:maPrev,upperBuffer:upperNow,lowerBuffer:lowerNow,
  crossUp,crossDown,confirmedLong,confirmedShort,bias:last.c>=maNow?'long':'short',price:last.c,slopeAtr:slope.slopeAtr,flat:slope.flat};
}
function profitProtectionTriggered(direction,price,threshold,bufferPct=PROFIT_PROTECTION_BUFFER_PCT){
 if(!(price>0&&threshold>0&&bufferPct>=0))return false;
 return direction==='long'?price<=threshold*(1+bufferPct):price>=threshold*(1-bufferPct);
}
function profitProtectionPrice(direction,entry,remaining,realized){
 if(!(entry>0&&remaining>0)||!['long','short'].includes(direction))return null;
 const numerator=direction==='long'?entry*remaining-realized:entry*remaining+realized;
 const denominator=remaining*(direction==='long'?1-FEE_RATE:1+FEE_RATE);
 const price=numerator/denominator;
 return Number.isFinite(price)&&price>0?price:null;
}
function excursionPatch(trade,price){
 const entry=Number(trade.entry_price),dir=trade.direction==='long'?1:-1;
 if(!(entry>0&&price>0))return {};
 const move=dir*(price-entry)/entry*100;
 return {
  max_favorable_pct:Math.max(Number(trade.max_favorable_pct)||0,Math.max(0,move)),
  max_adverse_pct:Math.max(Number(trade.max_adverse_pct)||0,Math.max(0,-move))
 };
}
function isCompatibleRuleVersion(version){return version===VERSION||PREVIOUS_VERSIONS.includes(version);}
function canOpenSymbolPosition(paperEnabled,signal,symbolOpenCount){return paperEnabled&&Boolean(signal.direction)&&signal.entryQuality?.allowed===true&&symbolOpenCount<MAX_OPEN_POSITIONS_PER_SYMBOL;}
function evaluateEntryQuality(bars15,bars3,direction,momentum15,momentum3,stopPrice){
 if(!['long','short'].includes(direction)||bars15.length<35||bars3.length<35)return {allowed:false,reason:'insufficient_entry_quality_history'};
 const c15=bars15.map(x=>x.c),last=bars15.at(-1),a15=atr(bars15),a3=atr(bars3);
 const ma30=sma(c15,30),ma7=sma(c15,7),oldGap=Math.abs(sma(c15,7,Math.max(1,c15.length-5))-sma(c15,30,Math.max(1,c15.length-5)));
 const gap=Math.abs(ma7-ma30),gapContracting=oldGap>0&&gap<oldGap*0.78;
 const extensionAtr=a15>0?Math.abs(last.c-ma30)/a15:Infinity;
 const overextended=extensionAtr>2.25;
 const prior=bars15.slice(-21,-1);
 const swingHigh=Math.max(...prior.map(x=>x.h)),swingLow=Math.min(...prior.map(x=>x.l));
 // Only count a real, still-unreached structure target. Never fabricate 2 ATR of room
 // after price has already broken beyond the entire lookback range.
 const rawRoom=direction==='long'?swingHigh-last.c:last.c-swingLow;
 const hasStructureTarget=rawRoom>0;
 const room=hasStructureTarget?rawRoom:0;
 const risk=direction==='long'?last.c-Number(stopPrice):Number(stopPrice)-last.c;
 const roomAtr=a15>0?room/a15:0;
 const riskReward=risk>0&&hasStructureTarget?room/risk:0;
 const nearStructureTarget=!hasStructureTarget||roomAtr<0.65;
 const hist=(momentum15?.histogram||[]).slice(-3);
 const momentumFading=hist.length===3&&(direction==='long'
  ?hist[0]>0&&hist[1]>0&&hist[2]>0&&hist[2]<hist[1]&&hist[1]<hist[0]
  :hist[0]<0&&hist[1]<0&&hist[2]<0&&hist[2]>hist[1]&&hist[1]>hist[0]);
 const fastGap=Number.isFinite(momentum3?.ma10)&&Number.isFinite(momentum3?.ma10Slow)?Math.abs(momentum3.ma10-momentum3.ma10Slow):0;
 const tightFastGap=a3>0&&fastGap/a3<0.06;
 const exhaustionScore=[gapContracting,momentumFading,overextended,tightFastGap].filter(Boolean).length;
 const opposing15m=direction==='long'?momentum15?.divergence?.bearish?.active:momentum15?.divergence?.bullish?.active;
 const opposing3m=direction==='long'?momentum3?.divergence?.bearish?.active:momentum3?.divergence?.bullish?.active;
 const rrOk=riskReward>=1.5;
 const allowed=!nearStructureTarget&&rrOk&&exhaustionScore<2&&!opposing15m&&!opposing3m;
 const reasons=[];
 if(nearStructureTarget)reasons.push('price_too_close_to_15m_structure_target');
 if(!rrOk)reasons.push('insufficient_remaining_reward_to_stop_risk');
 if(exhaustionScore>=2)reasons.push('multi_factor_trend_exhaustion');
 if(opposing15m)reasons.push('15m_opposing_continuous_macd_divergence');
 if(opposing3m)reasons.push('3m_opposing_continuous_macd_divergence');
 return {allowed,reason:allowed?'entry_quality_pass':reasons.join('|'),riskReward,roomAtr,extensionAtr,gapContracting,momentumFading,overextended,tightFastGap,exhaustionScore,nearStructureTarget,hasStructureTarget,opposing15m,opposing3m};
}
function accountPoolConfig(symbol){return {symbol,initialCapitalUsd:INITIAL_CAPITAL_PER_SYMBOL,leverage:LEVERAGE,plannedMarginUsd:MARGIN,plannedNotionalUsd:NOTIONAL};}
function twoCandle4hBiasConfirmed(currentBias,previousMa7,previousMa30){
 return currentBias==='long'?previousMa7>=previousMa30:previousMa7<previousMa30;
}
function position15mInvalidated(direction,signal){
 return direction==='long'?signal.trendState15mLong?.state==='invalidated':signal.trendState15mShort?.state==='invalidated';
}
function ratchetStructureStop(direction,previous,candidate){
 if(!(Number.isFinite(candidate)&&candidate>0))return Number.isFinite(previous)&&previous>0?previous:null;
 if(!(Number.isFinite(previous)&&previous>0))return candidate;
 return direction==='long'?Math.max(previous,candidate):Math.min(previous,candidate);
}
function evaluate3mEntrySignal(bars,direction){
 if(!['long','short'].includes(direction)||bars.length<30+MA30_SLOPE_LOOKBACK+14)
  return {triggered:false,reason:'insufficient_3m_history',direction:null};
 const closes=bars.map(x=>x.c),n=bars.length,last=bars[n-1],prev=bars[n-2];
 const ma7Now=sma(closes,7),ma30Now=sma(closes,30),ma7Prev=sma(closes,7,n-1),ma30Prev=sma(closes,30,n-1),a=atr(bars);
 if(!(a>0))return {triggered:false,reason:'invalid_3m_atr',direction:null,ma7:ma7Now,ma30:ma30Now};
 const trend=ma7Now>ma30Now?'long':ma7Now<ma30Now?'short':null;
 const touchBuffer=a*0.15;
 const pullbackLong=prev.l<=ma7Prev+touchBuffer||prev.l<=ma30Prev+touchBuffer;
 const pullbackShort=prev.h>=ma7Prev-touchBuffer||prev.h>=ma30Prev-touchBuffer;
 const triggerLong=direction==='long'&&trend==='long'&&last.c>last.o&&last.c>prev.h&&last.c>ma7Now&&pullbackLong;
 const triggerShort=direction==='short'&&trend==='short'&&last.c<last.o&&last.c<prev.l&&last.c<ma7Now&&pullbackShort;
 return {triggered:triggerLong||triggerShort,direction:triggerLong?'long':triggerShort?'short':null,trend,pullback:direction==='long'?pullbackLong:pullbackShort,breakout:direction==='long'?last.c>prev.h:last.c<prev.l,ma7:ma7Now,ma30:ma30Now,previousMa7:ma7Prev,previousMa30:ma30Prev,atr:a,price:last.c,previousHigh:prev.h,previousLow:prev.l,reason:triggerLong?'3m_pullback_reclaim_and_previous_high_break':triggerShort?'3m_pullback_rejection_and_previous_low_break':'waiting_for_3m_pullback_and_structure_break'};
}
function evaluateStrategy(symbol,raw4h,raw15m,raw3m){
 const h4=parseCandles(raw4h),m15=parseCandles(raw15m),m3=parseCandles(raw3m);
 if(h4.length<45)throw new Error('insufficient confirmed 4H candles for directional confluence');
 if(m15.length<32)throw new Error('insufficient confirmed 15M candles for MA30 crossover');
 if(m3.length<45)throw new Error('insufficient confirmed 3M candles for precise entry');
 const h4c=h4.map(x=>x.c);
 const h4ma7=sma(h4c,7),h4ma30=sma(h4c,30),h4PrevMa7=sma(h4c,7,h4c.length-1),h4PrevMa30=sma(h4c,30,h4c.length-1);
 const t4=binary4hDirection(h4);
 const bias4hReversalConfirmed=t4.direction!==null&&twoCandle4hBiasConfirmed(t4.direction,h4PrevMa7,h4PrevMa30);
 const momentum4h=analyzeMomentum(h4),momentum15m=analyzeMomentum(m15),momentum3m=analyzeMomentum(m3);

 const t15=maTrend(m15),t3=maTrend(m3);
 const last15=m15.at(-1),last3=m3.at(-1);
 const a15=atr(m15),a3=atr(m3);
 const prior=m15.slice(-(BOX_LOOKBACK+1),-1);
 const boxHigh=Math.max(...prior.map(x=>x.h)),boxLow=Math.min(...prior.map(x=>x.l));
 const boxWidth=boxHigh-boxLow,maGapPct=Math.abs(t15.ma7-t15.ma30)/last15.c*100;
 const atrPct=a15/last15.c*100;
 const ma30Signal=ma30EntrySignal(m15),ma30Slope=ma30SlopeState(m15);
 const trendDirection=ma30Signal.direction;
 const trendMomentum15mLong=evaluateTrendMomentum(m15,'long');
 const trendMomentum15mShort=evaluateTrendMomentum(m15,'short');
 const trendMomentum15m=trendDirection==='long'?trendMomentum15mLong:trendDirection==='short'?trendMomentum15mShort:{ready:false,fadeScore:0,exhaustionScore:0,fade:false,exhausted:false,signals:{}};
 const entryStage=ma30Signal.entryStage;
 const directionAligned=Boolean(trendDirection&&t4.direction===trendDirection);
 const threeMEntry=directionAligned?evaluate3mEntrySignal(m3,trendDirection):{triggered:false,direction:null,reason:trendDirection?'4h_15m_direction_mismatch':'waiting_for_15m_ma30_signal'};
 const breakout=last15.c>boxHigh+a15*MA30_ATR_BUFFER;
 const breakdown=last15.c<boxLow-a15*MA30_ATR_BUFFER;
 const isBox=(boxWidth<=a15*6&&maGapPct<0.30&&atrPct<0.50)||ma30Slope.flat;
 const boxAllows=!isBox||(trendDirection==='long'&&breakout)||(trendDirection==='short'&&breakdown);
 const momentumGate=trendDirection?momentumAllowsEntry(trendDirection,momentum4h,momentum15m,momentum3m):{allowed:false,reason:'no_15m_direction'};
 const qualityStop=trendDirection==='long'?Math.min(...m15.slice(-10).map(x=>x.l))-a15*0.25:trendDirection==='short'?Math.max(...m15.slice(-10).map(x=>x.h))+a15*0.25:null;
 const entryQuality=trendDirection?evaluateEntryQuality(m15,m3,trendDirection,momentum15m,momentum3m,qualityStop):{allowed:false,reason:'no_15m_direction'};
 const eligible=directionAligned&&threeMEntry.triggered&&boxAllows&&momentumGate.allowed&&entryQuality.allowed;
 const eligibleDirection=eligible?trendDirection:null;
 const eligibleStage=eligible?entryStage:null;
 const swing=m15.slice(-10);
 const structureStopLong=Math.min(...swing.map(x=>x.l))-a15*0.25;
 const structureStopShort=Math.max(...swing.map(x=>x.h))+a15*0.25;
 const stopPrice=eligibleDirection==='long'?structureStopLong:eligibleDirection==='short'?structureStopShort:null;
 const trendState15mLong=evaluate15mTrendState(m15,'long');
 const trendState15mShort=evaluate15mTrendState(m15,'short');
 const bias15m=ma30Signal.bias;
 const trendInvalid15m=bias15m==='long'?trendState15mLong.invalidated:trendState15mShort.invalidated;
 const score=(directionAligned?1:0)+(threeMEntry.triggered?1:0)+(isBox?(breakout||breakdown?1:0):1);
 const filterReason=eligible?(eligibleStage==='left'?'4h_15m_confluence_3m_entry_left_probe':'4h_15m_confluence_3m_entry_after_15m_confirmation'):
  !trendDirection?'waiting_for_15m_ma30_close_and_slope':
  !directionAligned?'4h_15m_direction_not_aligned':
  !threeMEntry.triggered?threeMEntry.reason:
  !momentumGate.allowed?momentumGate.reason:
  !entryQuality.allowed?entryQuality.reason:
  '15m_box_filter_waiting_for_range_break';
 return {symbol,direction:eligibleDirection,trendDirection,trendMomentum15m,trendMomentum15mLong,trendMomentum15mShort,entryStage,bias4h:t4.direction,bias4hReversalConfirmed,bias15m,bias3m:t3.direction,momentum4h,momentum15m,momentum3m,momentumGate,entryQuality,
  trendState15mLong,trendState15mShort,trendInvalid15m,structureStopLong,structureStopShort,price:last3.c,price3m:last3.c,price15m:last15.c,ma7_4h:h4ma7,ma30_4h:h4ma30,ma7_15m:t15.ma7,ma30_15m:t15.ma30,ma7_3m:t3.ma7,ma30_3m:t3.ma30,isBox,boxHigh,boxLow,breakout,breakdown,atr15m:a15,atr3m:a3,maGapPct,stopPrice,exitReason:trendInvalid15m?'15m_trend_invalid':null,score,candleAt:new Date(last3.ts).toISOString(),candleAt15m:new Date(last15.ts).toISOString(),candleAt4h:new Date(h4.at(-1).ts).toISOString(),entryReady:eligible,threeMEntrySignal:threeMEntry,directionAligned,filterReason,
  ma30EntrySignal:ma30Signal,ma30SlopeAtr:ma30Slope.slopeAtr,ma30SlopeDirection:ma30Slope.direction,ma30BufferAtr:MA30_ATR_BUFFER,entryModel:'4H_MA7_MA30_direction_confluence_plus_MACD_divergence_risk; 15M_MA30_confirmation_plus_MACD_RSI_MA10_volume; 3M_pullback_structure_plus_momentum_quality'};
}
function key(prefix,symbol,stamp){return prefix+':'+symbol+':'+stamp;}
function leftProbeBreakevenExit(stage,bias15m,direction,price,entry){
 if(stage!=='left'||bias15m!==null||!(price>0)||!(entry>0))return false;
 const dir=direction==='long'?1:-1,breakeven=dir===1?entry*(1+2*FEE_RATE):entry*(1-2*FEE_RATE);
 return dir===1?price>=breakeven:price<=breakeven;
}
function allocationForStage(stage){
 return stage==='confirmed'?{margin:MARGIN,notional:NOTIONAL,positionStage:'confirmed'}:{margin:LEFT_MARGIN,notional:LEFT_NOTIONAL,positionStage:'left'};
}
function signalStateForStage(stage){
 return stage==='confirmed'?'confirmed':'candidate';
}
function isSignalConsumed(signalRow,priorTradeCount=0){
 return signalRow?.signal_state==='opened'||priorTradeCount>0;
}
function weightedAverageEntry(currentEntry,remainingQty,addPrice,addQty){
 if(!(currentEntry>0&&remainingQty>0&&addPrice>0&&addQty>0))return null;
 return (currentEntry*remainingQty+addPrice*addQty)/(remainingQty+addQty);
}

async function loadMarketContext(symbol){
const metrics=['open_interest_usd','funding_rate','long_short_account_ratio','spot_taker_net_volume','swap_taker_net_volume'];
const rows=await db('capital_market_observations','select=metric,metric_value,observed_at,metadata&asset=eq.'+symbol+'&metric=in.('+metrics.join(',')+')&order=observed_at.desc&limit=120');
const grouped={};for(const row of rows){(grouped[row.metric]||(grouped[row.metric]=[])).push(row);}
const now=Date.now(),fresh=(row,maxAge)=>row&&Number.isFinite(Date.parse(row.observed_at))&&now-Date.parse(row.observed_at)>=-60000&&now-Date.parse(row.observed_at)<=maxAge;
const latest=(name,maxAge)=>{const row=(grouped[name]||[])[0];return fresh(row,maxAge)?row:null;};
const oiRows=(grouped.open_interest_usd||[]).filter(x=>fresh(x,30*60*1000));
let oiChangePct=null,oiUsd=null;
if(oiRows[0])oiUsd=Number(oiRows[0].metric_value);
if(oiRows.length>1){const newer=oiRows[0],older=oiRows.find(x=>Date.parse(newer.observed_at)-Date.parse(x.observed_at)>=60*1000);if(older&&Number(older.metric_value)>0)oiChangePct=(Number(newer.metric_value)/Number(older.metric_value)-1)*100;}
const funding=latest('funding_rate',15*60*1000),ratio=latest('long_short_account_ratio',15*60*1000);
function flowUsd(name){const row=latest(name,15*60*1000);if(!row)return null;const raw=Number(row.metric_value),px=Number(row.metadata&&row.metadata.price_usdt);return Number.isFinite(raw)&&px>0?raw*px:null;}
const context={openInterestUsd:oiUsd,oiChangePct,fundingRate:funding?Number(funding.metric_value):null,longShortRatio:ratio?Number(ratio.metric_value):null,spotFlowUsd:flowUsd('spot_taker_net_volume'),perpFlowUsd:flowUsd('swap_taker_net_volume'),observedAt:{openInterest:oiRows[0]?.observed_at||null,funding:funding?.observed_at||null,longShortRatio:ratio?.observed_at||null,spotFlow:latest('spot_taker_net_volume',15*60*1000)?.observed_at||null,perpFlow:latest('swap_taker_net_volume',15*60*1000)?.observed_at||null}};
context.coverage=[context.oiChangePct,context.fundingRate,context.longShortRatio,context.spotFlowUsd,context.perpFlowUsd].filter(x=>x!==null&&Number.isFinite(x)).length;
return context;
}
function scoreMarketContext(signal,context){
let long=0,short=0,used=0;
if(context.oiChangePct!==null&&Math.abs(context.oiChangePct)>=0.3&&Math.abs(signal.momentum15mPct)>=0.12){used++;if(context.oiChangePct>0&&signal.momentum15mPct>0)long++;else if(context.oiChangePct>0&&signal.momentum15mPct<0)short++;}
if(context.fundingRate!==null){if(context.fundingRate>=0.0001){short++;used++;}else if(context.fundingRate<=-0.0001){long++;used++;}}
if(context.longShortRatio!==null){if(context.longShortRatio>=1.2){short++;used++;}else if(context.longShortRatio<=0.8){long++;used++;}}
if(context.spotFlowUsd!==null&&context.spotFlowUsd!==0){if(context.spotFlowUsd>0)long++;else short++;used++;}
if(context.perpFlowUsd!==null&&context.perpFlowUsd!==0){if(context.perpFlowUsd>0)long++;else short++;used++;}
return {longScore:long,shortScore:short,availableFactors:used,coverage:context.coverage,direction:long>short?'long':short>long?'short':null};
}
function classifySourceQuality(signal,context){
const coreComplete=signal.takerImbalance!==null&&Number.isFinite(signal.takerImbalance);
const contextComplete=context.coverage===5;
return {sourceQuality:coreComplete&&contextComplete?'complete':'partial',contextSourceQuality:(coreComplete?'core_complete':'core_partial')+'_context_'+context.coverage+'_of_5'};
}
async function insertAlert(alert){await db('strategy_alerts','on_conflict=alert_key',{method:'POST',body:alert,prefer:'resolution=ignore-duplicates,return=minimal'});}
async function logEvent(trade,type,price,qty,gross,fee,remaining,meta={},eventIdentity){const stableEventKey=key('evt',trade.trade_key,eventIdentity||type);await db('strategy_trade_events','on_conflict=event_key',{method:'POST',body:{event_key:stableEventKey,trade_id:trade.id,symbol:trade.symbol,event_type:type,direction:trade.direction,occurred_at:iso(),price,quantity:qty,gross_pnl_usd:gross,fee_usd:fee,net_pnl_usd:gross-fee,remaining_quantity:remaining,metadata:meta},prefer:'resolution=ignore-duplicates,return=minimal'});}
function nextTakeProfitStep(stage,remainingQty,totalQty,roiPct){
 const tiers=[50,100,200],fractions=[0.20,0.30,null];
 if(stage>=3||roiPct<tiers[stage]||!(remainingQty>0)||!(totalQty>0))return null;
 const nextStage=stage+1;
 const qty=nextStage===3?remainingQty:Math.min(remainingQty,totalQty*fractions[stage]);
 if(!(qty>0))return null;
 const newRemaining=Math.max(0,remainingQty-qty);
 const final=nextStage===3||newRemaining<=Math.max(1e-12,totalQty*1e-10);
 return {nextStage,triggerRoiPct:tiers[stage],qty,remaining:final?0:newRemaining,final};
}
async function processTakeProfit(trade,price){
 const entry=Number(trade.entry_price);
 let remainingQty=Number(trade.remaining_quantity??trade.quantity);
 const totalQty=Number(trade.quantity),margin=Number(trade.margin_usd),leverage=Number(trade.leverage||LEVERAGE);
 const dir=trade.direction==='long'?1:-1;
 if(!(entry>0&&price>0&&remainingQty>0&&totalQty>0&&margin>0&&leverage>0))return null;
 // ROI is directional underlying-price return multiplied by leverage, before fees.
 const roiPct=((price-entry)/entry)*dir*leverage*100;
 let stage=Number(trade.tp_stage||0),changed=false;
 while(stage<3){
  const step=nextTakeProfitStep(stage,remainingQty,totalQty,roiPct);
  if(!step)break;
  const {nextStage,triggerRoiPct,qty,remaining:newRemaining,final}=step;
  const gross=(price-entry)*dir*qty,fee=price*qty*FEE_RATE;
  const newRealized=Number(trade.realized_pnl_usd||0)+gross-fee;
  const newFees=Number(trade.fees_usd||0)+fee;
  const at=iso();
  await logEvent(trade,'take_profit',price,qty,gross,fee,final?0:newRemaining,{
   reason:'staged_margin_roi_take_profit',stage:nextStage,trigger_roi_pct:triggerRoiPct,
   observed_roi_pct:roiPct,roi_basis:'leveraged_price_return_before_fees',
   close_fraction_of_initial_position:nextStage===3?'remaining':(nextStage===1?0.20:0.30),margin_usd:margin,leverage,
   realized_gross_pnl_usd:gross,exit_fee_usd:fee
  },'take-profit-stage-'+nextStage);
  const protectionPrice=final?null:profitProtectionPrice(trade.direction,entry,newRemaining,newRealized);
  const entrySnapshot={...(trade.entry_snapshot||{}),profitProtectionPrice:protectionPrice,profitProtectionAfterTpStage:nextStage};
  const patch={
   remaining_quantity:final?0:newRemaining,tp_stage:nextStage,entry_snapshot:entrySnapshot,
   realized_pnl_usd:newRealized,fees_usd:newFees,
   net_pnl_usd:newRealized,gross_pnl_usd:newRealized+newFees,
   roi_on_margin_pct:newRealized/margin*100,last_event_at:at,updated_at:at,
   ...(final?{status:'closed',closed_at:at,exit_price:price,exit_reason:'staged_take_profit_complete'}:{})
  };
  await db('strategy_trades','trade_key=eq.'+encodeURIComponent(trade.trade_key),{method:'PATCH',body:patch,prefer:'return=minimal'});
  await insertAlert({
   alert_key:key('alert',trade.trade_key,'take-profit-stage-'+nextStage),
   trade_id:trade.id,symbol:trade.symbol,direction:trade.direction,alert_type:'take_profit',
   title:'分阶段止盈 '+trade.symbol+' · 第'+nextStage+'档',
   detail:'保证金收益率触发 '+triggerRoiPct+'%（当前约 '+roiPct.toFixed(2)+'%）；本档减仓 '+qty.toFixed(8)+'；剩余 '+(final?0:newRemaining).toFixed(8),
   price,occurred_at:at,metadata:{trade_key:trade.trade_key,tp_stage:nextStage,trigger_roi_pct:triggerRoiPct,observed_roi_pct:roiPct,quantity_closed:qty,remaining_quantity:final?0:newRemaining}
  });
  stage=nextStage;changed=true;
  remainingQty=final?0:newRemaining;
  if(final)return {type:'take_profit',reason:'staged_take_profit_complete',fullyClosed:true,remaining:0,stage};
  // Keep the in-memory snapshot synchronized with the persisted position after every tier.
  trade={...trade,tp_stage:stage,remaining_quantity:remainingQty,realized_pnl_usd:newRealized,fees_usd:newFees,entry_snapshot:entrySnapshot};
 }
 return changed?{type:'take_profit',reason:'staged_take_profit',fullyClosed:false,remaining:remainingQty,stage}:null;
}


function dynamicLockQuantities(remaining){
 if(!(Number.isFinite(remaining)&&remaining>0))return {close:0,keep:0};
 const close=remaining*0.80;return {close,keep:remaining-close};
}
async function closeDynamicLock(trade,price,monitor){
 const remaining=Number(trade.remaining_quantity??trade.quantity),entry=Number(trade.entry_price);
 if(!(remaining>0&&entry>0&&price>0))return null;
 const {close:qty,keep:newRemaining}=dynamicLockQuantities(remaining),dir=trade.direction==='long'?1:-1;
 const gross=(price-entry)*dir*qty,fee=price*qty*FEE_RATE;
 const newRealized=Number(trade.realized_pnl_usd||0)+gross-fee,newFees=Number(trade.fees_usd||0)+fee,at=iso();
 const snapshot={...(trade.entry_snapshot||{}),trendManagement:{
  ...(trade.entry_snapshot?.trendManagement||{}),tailMode:true,lockedAt:at,lockPrice:price,
  lockFractionOfRemaining:0.80,tailFractionOfPreLockRemaining:0.20,
  lockReason:'multi_factor_trend_exhaustion',monitor,peakPrice:price,
  trailingStopPrice:monitor?.atr>0?(dir===1?price-monitor.atr*1.2:price+monitor.atr*1.2):Number(trade.entry_snapshot?.trendManagement?.trailingStopPrice)||null
 }};
 const trail=snapshot.trendManagement.trailingStopPrice;
 const old=Number(snapshot.stopPrice),newStop=Number.isFinite(trail)&&trail>0?ratchetStructureStop(trade.direction,old,trail):old;
 if(newStop>0)snapshot.stopPrice=newStop;
 snapshot.profitProtectionPrice=profitProtectionPrice(trade.direction,entry,newRemaining,newRealized);
 await logEvent(trade,'take_profit',price,qty,gross,fee,newRemaining,{
  reason:'dynamic_trend_exhaustion_lock_profit',lock_fraction_of_remaining:0.80,tail_fraction_of_pre_lock_remaining:0.20,
  exhaustion_score:monitor?.fadeScore,signals:monitor?.signals,tail_mode:true,remaining_quantity:newRemaining
 },'dynamic-trend-lock');
 await db('strategy_trades','trade_key=eq.'+encodeURIComponent(trade.trade_key),{method:'PATCH',body:{
  remaining_quantity:newRemaining,entry_snapshot:snapshot,realized_pnl_usd:newRealized,fees_usd:newFees,
  net_pnl_usd:newRealized,gross_pnl_usd:newRealized+newFees,
  roi_on_margin_pct:newRealized/Number(trade.margin_usd)*100,last_event_at:at,updated_at:at
 },prefer:'return=minimal'});
 await insertAlert({alert_key:key('alert',trade.trade_key,'dynamic-trend-lock'),trade_id:trade.id,symbol:trade.symbol,
  direction:trade.direction,alert_type:'take_profit',title:'动能衰竭锁定80%利润 '+trade.symbol,
  detail:'多项15M动能衰减信号共振，平掉触发时剩余仓位的80%，保留20%尾仓跟踪趋势。',
  price,occurred_at:at,metadata:{trade_key:trade.trade_key,quantity_closed:qty,remaining_quantity:newRemaining,
   exhaustion_score:monitor?.fadeScore,signals:monitor?.signals,tail_mode:true}});
 return {type:'take_profit',reason:'dynamic_trend_exhaustion_lock_profit',fullyClosed:false,remaining:newRemaining,tailMode:true};
}

async function processOpenTrade(trade,signal){
 const price=Number(signal.price),entry=Number(trade.entry_price),remaining=Number(trade.remaining_quantity??trade.quantity),dir=trade.direction==='long'?1:-1;
 if(!(remaining>0)||!(price>0))return null;
 const stage=trade.entry_snapshot?.positionStage||'confirmed';
 const protection=Number(trade.entry_snapshot?.profitProtectionPrice);
 const monitor=trade.direction==='long'?signal.trendMomentum15mLong:signal.trendMomentum15mShort;
 const oldStop=Number(trade.entry_snapshot?.stopPrice);
 const management={...(trade.entry_snapshot?.trendManagement||{})};
 const storedTrail=Number(management.trailingStopPrice);
 const candidateStop=Number(trade.direction==='long'?signal.structureStopLong:signal.structureStopShort);
 const combinedCandidate=Number.isFinite(storedTrail)&&storedTrail>0?ratchetStructureStop(trade.direction,candidateStop,storedTrail):candidateStop;
 let stop=ratchetStructureStop(trade.direction,oldStop,combinedCandidate);
 const improves=stop!==null&&stop!==oldStop;
 if(improves){
  const entrySnapshot={...(trade.entry_snapshot||{}),stopPrice:stop,stopUpdatedAt:iso(),stopSource:'rolling_10_confirmed_15m_structure'};
  await db('strategy_trades','trade_key=eq.'+encodeURIComponent(trade.trade_key),{method:'PATCH',body:{entry_snapshot:entrySnapshot,updated_at:iso()},prefer:'return=minimal'});
  trade={...trade,entry_snapshot:entrySnapshot};
 }
 let reason=null,type='close';
 if(stop!==null&&((dir===1&&price<=stop)||(dir===-1&&price>=stop))){reason='structure_stop';type='stop_loss';}
 else if(Object.prototype.hasOwnProperty.call(signal,'bias4h')&&signal.bias4h!==trade.direction){reason='4h_direction_lost';type='close';}
 else if(position15mInvalidated(trade.direction,signal)){reason='15m_trend_invalid';type='close';}
 else if(trade.entry_snapshot?.trendManagement?.tailMode&&['long','short'].includes(signal.bias3m)&&signal.bias3m!==trade.direction){reason=monitor?.opposingDivergence?'tail_opposing_momentum_and_3m_structure':'tail_3m_structure_break';type='close';}
 else if(Number(trade.tp_stage||0)>=1&&profitProtectionTriggered(trade.direction,price,protection)){reason='post_tp_profit_protection';type='close';}
 else if(leftProbeBreakevenExit(stage,signal.bias15m,trade.direction,price,entry)){reason='left_no_trend_breakeven';type='time_exit';}
 if(!reason){
  if(monitor?.ready){
   const priorManagement={...(trade.entry_snapshot?.trendManagement||{})};
   const peak=Number(priorManagement.peakPrice)||entry;
   const nextPeak=dir===1?Math.max(peak,price):Math.min(peak,price);
   const atrNow=Number(monitor.atr);
   const trailGap=atrNow>0?atrNow*(priorManagement.tailMode?0.80:monitor.fade?0.95:1.35):null;
   const trailCandidate=trailGap>0?(dir===1?nextPeak-trailGap:nextPeak+trailGap):null;
   const ratchetedTrail=Number.isFinite(trailCandidate)&&trailCandidate>0?
    ratchetStructureStop(trade.direction,Number(priorManagement.trailingStopPrice)||oldStop,trailCandidate):
    (Number(priorManagement.trailingStopPrice)||null);
   const nextManagement={...priorManagement,peakPrice:nextPeak,lastMonitorAt:iso(),lastMonitor:monitor,
    fadeScore:monitor.fadeScore,state:monitor.state,
    ...(ratchetedTrail?{trailingStopPrice:ratchetedTrail}:{})};
   const nextSnapshot={...(trade.entry_snapshot||{}),trendManagement:nextManagement,
    ...(ratchetedTrail?{stopPrice:ratchetStructureStop(trade.direction,Number(trade.entry_snapshot?.stopPrice),ratchetedTrail)}:{})};
   await db('strategy_trades','trade_key=eq.'+encodeURIComponent(trade.trade_key),{method:'PATCH',body:{entry_snapshot:nextSnapshot,updated_at:iso()},prefer:'return=minimal'});
   trade={...trade,entry_snapshot:nextSnapshot};
   // Two or more weakening signals stop the 80% confirmation add; three or more
   // signals plus a meaningful open profit trigger the 80%-of-remaining lock.
   const openRoiPct=((price-entry)/entry)*dir*Number(trade.leverage||LEVERAGE)*100;
   if(!nextManagement.tailMode&&monitor.exhausted&&openRoiPct>=30){
    const locked=await closeDynamicLock(trade,price,monitor);if(locked)return locked;
   }
  }
  if(trade.entry_snapshot?.trendManagement?.tailMode)return null;
  const tp=await processTakeProfit(trade,price);if(tp)return tp;return null;
 }
 const qty=remaining,gross=(price-entry)*dir*qty,fee=price*qty*FEE_RATE,net=gross-fee,newRealized=Number(trade.realized_pnl_usd||0)+net;
 await logEvent(trade,type,price,qty,gross,fee,0,{reason,stop_price:stop},reason);
 const patch={remaining_quantity:0,realized_pnl_usd:newRealized,fees_usd:Number(trade.fees_usd||0)+fee,net_pnl_usd:newRealized,gross_pnl_usd:newRealized+Number(trade.fees_usd||0)+fee,status:'closed',closed_at:iso(),exit_price:price,exit_reason:reason,roi_on_margin_pct:newRealized/Number(trade.margin_usd)*100,last_event_at:iso(),updated_at:iso(),...excursionPatch(trade,price)};
 await db('strategy_trades','trade_key=eq.'+encodeURIComponent(trade.trade_key),{method:'PATCH',body:patch,prefer:'return=minimal'});
 await insertAlert({alert_key:key('alert',trade.trade_key,reason),trade_id:trade.id,symbol:trade.symbol,direction:trade.direction,alert_type:type==='stop_loss'?'stop_loss':'close',title:(reason==='left_no_trend_breakeven'?'左侧保本退出 ':type==='stop_loss'?'结构止损 ':'趋势平仓 ')+trade.symbol,detail:'原因 '+reason+'；本次模拟净盈亏 '+(net>=0?'+':'')+net.toFixed(2)+' USDT',price,occurred_at:iso(),metadata:{trade_key:trade.trade_key,stop_price:stop}});
 return {type,reason,fullyClosed:true,remaining:0};
}
async function openTrade(signal,signalId){
 const lockToken=randomUUID();
 const acquired=await rpc('acquire_strategy_symbol_position_guard',{p_symbol:signal.symbol,p_owner_token:lockToken,p_ttl_seconds:60});
 if(acquired!==true)return null;
 try{
  // Each symbol has its own mutex and its own single-position limit.
  const existingOpen=await db('strategy_trades','select=id&symbol=eq.'+encodeURIComponent(signal.symbol)+'&status=eq.open&limit=1');
  if(existingOpen.length)return null;
  const opened=iso(),price=signal.price,allocation=allocationForStage('left'),qty=allocation.notional/price,tradeKey=key('paper',signal.symbol,randomUUID()),fee=price*qty*FEE_RATE;
  const snapshot={...signal,capitalPoolSymbol:signal.symbol,initialCapitalPoolUsd:INITIAL_CAPITAL_PER_SYMBOL,positionStage:allocation.positionStage,stopPrice:signal.stopPrice,entryReason:'4H/15M direction confluence + 3M pullback trigger; 20% initial probe'};
  const rows=await db('strategy_trades','on_conflict=trade_key',{method:'POST',body:{trade_key:tradeKey,signal_id:signalId,symbol:signal.symbol,contract:signal.symbol+'-USDT-SWAP',direction:signal.direction,status:'open',leverage:LEVERAGE,margin_usd:allocation.margin,notional_usd:allocation.notional,quantity:qty,remaining_quantity:qty,entry_price:price,mark_price:price,fees_usd:fee,realized_pnl_usd:-fee,opened_at:opened,strategy_version:VERSION,entry_snapshot:snapshot},prefer:'resolution=ignore-duplicates,return=representation'});
  const trade=rows[0];if(!trade)return null;
  await logEvent(trade,'open',price,qty,0,fee,qty,{signal,position_stage:allocation.positionStage,capital_pool_symbol:signal.symbol,initial_capital_pool_usd:INITIAL_CAPITAL_PER_SYMBOL,margin_usd:allocation.margin,notional_usd:allocation.notional,fee_estimate:true},'open');
  const isLeft=allocation.positionStage==='left';
  await insertAlert({alert_key:key('alert',tradeKey,'open'),trade_id:trade.id,signal_id:signalId,symbol:trade.symbol,direction:trade.direction,alert_type:'open',title:(isLeft?'左侧试仓 ':'趋势确认入场 ')+trade.symbol+' '+(trade.direction==='long'?'做多':'做空'),detail:isLeft?'左侧20%试仓 · '+signal.symbol+'独立资金池 · 保证金 $2,000 · 名义仓位 $200,000':'趋势已确认 · '+signal.symbol+'独立资金池 · 保证金 $10,000 · 名义仓位 $1,000,000',price,occurred_at:opened,metadata:{trade_key:tradeKey,rule_version:VERSION,capital_pool_symbol:signal.symbol,initial_capital_pool_usd:INITIAL_CAPITAL_PER_SYMBOL,position_stage:allocation.positionStage,stop_price:signal.stopPrice}});
  if(signalId)await db('strategy_signals','id=eq.'+encodeURIComponent(signalId),{method:'PATCH',body:{signal_state:'opened'},prefer:'return=minimal'});
  return trade;
 }finally{
  await rpc('release_strategy_symbol_position_guard',{p_symbol:signal.symbol,p_owner_token:lockToken});
 }
}
async function addConfirmedPosition(trade,signal,signalId){
 if((trade.entry_snapshot?.positionStage||'confirmed')!=='left'||trade.entry_snapshot?.trendManagement?.tailMode||signal.trendMomentum15m?.fade===true||signal.trendMomentum15m?.exhausted===true||signal.entryStage!=='confirmed'||signal.trendDirection!==trade.direction||signal.bias4h!==trade.direction||signal.bias15m!==trade.direction)return false;
 const m15=signal.momentum15m||{};const opposed=trade.direction==='long'?m15.divergence?.bearish?.active:m15.divergence?.bullish?.active;
 const rsi15=m15.rsi14,fastOk=m15.fastDirection===trade.direction,rsiOk=rsi15===null||rsi15===undefined||(trade.direction==='long'?rsi15>=50&&rsi15<78:rsi15>22&&rsi15<=50);
 if(opposed||!fastOk||!rsiOk||signal.momentumGate?.allowed!==true||signal.entryQuality?.allowed!==true)return false;
 const entry15mAt=Date.parse(trade.entry_snapshot?.candleAt15m||'');const current15mAt=Date.parse(signal.candleAt15m||'');if(!(current15mAt>entry15mAt))return false;
 const price=Number(signal.price),oldQty=Number(trade.quantity),oldRemaining=Number(trade.remaining_quantity??trade.quantity);
 if(!(price>0)||!(oldQty>0)||!(oldRemaining>0))return false;
 const addQty=CONFIRM_ADD_NOTIONAL/price,totalQty=oldQty+addQty,newRemaining=oldRemaining+addQty,fee=price*addQty*FEE_RATE;
 // Cost basis must use the live remaining quantity, not units already realized by a prior partial close.
 const avgEntry=weightedAverageEntry(Number(trade.entry_price),oldRemaining,price,addQty);
 if(!(avgEntry>0))return false;
 const newRealized=Number(trade.realized_pnl_usd||0)-fee;
 const protectionPrice=Number(trade.tp_stage||0)>=1?profitProtectionPrice(trade.direction,avgEntry,newRemaining,newRealized):null;
 const snapshot={...trade.entry_snapshot,positionStage:'confirmed',confirmedAt:iso(),confirmationSnapshot:signal,addPrice:price,addQuantity:addQty,profitProtectionPrice:protectionPrice};
 await db('strategy_trades','trade_key=eq.'+encodeURIComponent(trade.trade_key),{method:'PATCH',body:{entry_price:avgEntry,quantity:totalQty,remaining_quantity:newRemaining,margin_usd:MARGIN,notional_usd:NOTIONAL,fees_usd:Number(trade.fees_usd||0)+fee,realized_pnl_usd:newRealized,mark_price:price,entry_snapshot:snapshot,last_event_at:iso(),updated_at:iso()},prefer:'return=minimal'});
 await logEvent(trade,'add',price,addQty,0,fee,oldRemaining+addQty,{position_stage:'confirmed',margin_added_usd:CONFIRM_ADD_MARGIN,notional_added_usd:CONFIRM_ADD_NOTIONAL,signal,weighted_average_entry:avgEntry},'confirmed_add');
 await insertAlert({alert_key:key('alert',trade.trade_key,'confirmed_add'),trade_id:trade.id,signal_id:signalId,symbol:trade.symbol,direction:trade.direction,alert_type:'open',title:'趋势确认加仓 '+trade.symbol,detail:'15M趋势确认 · 增加80%仓位 · 新增保证金 $8,000 · 新增名义仓位 $800,000 · 总计划仓位100%',price,occurred_at:iso(),metadata:{trade_key:trade.trade_key,position_stage:'confirmed',margin_usd:MARGIN,notional_usd:NOTIONAL,weighted_average_entry:avgEntry}});
 return true;
}

async function ensureOpenArtifacts(trade){const reversed=Boolean(trade.entry_snapshot&&trade.entry_snapshot.reversalOfTradeId),entryFee=Number(trade.entry_price)*Number(trade.quantity)*FEE_RATE,signal=trade.entry_snapshot||{};await logEvent(trade,reversed?'reverse_open':'open',Number(trade.entry_price),Number(trade.quantity),0,entryFee,Number(trade.quantity),{signal,fee_estimate:true,reversal_of_trade_id:signal.reversalOfTradeId||null},'open');await insertAlert({alert_key:key('alert',trade.trade_key,'open'),trade_id:trade.id,signal_id:trade.signal_id,symbol:trade.symbol,direction:trade.direction,alert_type:'open',title:(reversed?'反向信号开仓 ':'模拟开仓 ')+trade.symbol+' '+(trade.direction==='long'?'做多':'做空'),detail:'100x · 4H/15M方向共振 · 3M精确入场触发',price:Number(trade.entry_price),occurred_at:trade.opened_at,metadata:{trade_key:trade.trade_key,rule_version:trade.strategy_version,reversal_of_trade_id:signal.reversalOfTradeId||null}});}
async function scanSymbol(symbol,paperEnabled){
 const inst=symbol+'-USDT-SWAP';
 const [c4,c15,c3]=await Promise.all([
  okx('/api/v5/market/candles?instId='+inst+'&bar=4H&limit=100'),
  okx('/api/v5/market/candles?instId='+inst+'&bar=15m&limit=100'),
  okx('/api/v5/market/candles?instId='+inst+'&bar=3m&limit=100')
 ]);
 const signal=evaluateStrategy(symbol,c4,c15,c3);
 const signalKey=key(VERSION+':'+(signal.entryStage||'watch')+':'+(signal.direction||'none'),symbol,signal.candleAt);
 const inserted=await db('strategy_signals','on_conflict=signal_key',{method:'POST',body:{signal_key:signalKey,symbol,direction:signal.direction||signal.bias4h||signal.bias15m||signal.bias3m||'long',signal_class:!signal.direction?'ma_mtf_watch':signal.entryStage==='left'?'ma_mtf_left_probe':'ma_mtf_confirmed_entry',signal_state:signalStateForStage(signal.direction?signal.entryStage:null),signal_at:iso(),reference_price:signal.price,score:signal.score,features:signal,rule_version:VERSION,source_quality:'complete'},prefer:'resolution=ignore-duplicates,return=representation'});
 const signalRow=inserted[0]||(await db('strategy_signals','signal_key=eq.'+encodeURIComponent(signalKey)))[0];
 const openForSymbol=await db('strategy_trades','select=*&symbol=eq.'+symbol+'&status=eq.open&order=opened_at.asc');
 for(const trade of openForSymbol){
  await ensureOpenArtifacts(trade);
  const exit=await processOpenTrade(trade,signal);
  if(!exit&&trade.status==='open'&&signal.entryStage==='confirmed')await addConfirmedPosition(trade,signal,signalRow?.id);
  await db('strategy_trades','trade_key=eq.'+encodeURIComponent(trade.trade_key),{method:'PATCH',body:{mark_price:signal.price,updated_at:iso(),...excursionPatch(trade,signal.price)},prefer:'return=minimal'});
 }
 const symbolOpenCount=openForSymbol.filter(t=>t.status==='open').length;
 const latestClosed=(await db('strategy_trades','select=closed_at,exit_reason,direction&symbol=eq.'+symbol+'&direction=eq.'+encodeURIComponent(signal.direction)+'&status=eq.closed&order=closed_at.desc&limit=1'))[0];
 const lastExitAt=Date.parse(latestClosed?.closed_at||'');
 const cooldownActive=latestClosed?.direction===signal.direction&&Number.isFinite(lastExitAt)&&Date.now()-lastExitAt<TREND_REENTRY_COOLDOWN_MS;
 let priorTradeCount=0;
 if(signalRow?.id&&signalRow.signal_state!=='opened'){
  const priorTrade=await db('strategy_trades','select=id&signal_id=eq.'+encodeURIComponent(signalRow.id)+'&limit=1');
  priorTradeCount=priorTrade.length;
 }
 if(!cooldownActive&&!isSignalConsumed(signalRow,priorTradeCount)&&canOpenSymbolPosition(paperEnabled,signal,symbolOpenCount))await openTrade(signal,signalRow?.id);
 return signal;
}

async function riskCheckSymbol(symbol){
 const open=await db('strategy_trades','select=*&symbol=eq.'+symbol+'&status=eq.open&order=opened_at.asc');
 if(!open.length)return {symbol,open:0};
 const marks=await okx('/api/v5/public/mark-price?instType=SWAP&instId='+symbol+'-USDT-SWAP');
 const price=Number(marks[0]?.markPx);if(!(price>0))throw new Error('invalid OKX mark price');
 for(const trade of open){
  await ensureOpenArtifacts(trade);
  await processOpenTrade(trade,{price,exitReason:null});
  await db('strategy_trades','trade_key=eq.'+encodeURIComponent(trade.trade_key),{method:'PATCH',body:{mark_price:price,updated_at:iso(),...excursionPatch(trade,price)},prefer:'return=minimal'});
 }
 return {symbol,price,checked:open.length};
}

async function riskOnlyMain(){
if(!BASE||!KEY)throw new Error('Missing Supabase secrets');
const results={},errors={};
for(const symbol of SYMBOLS){try{results[symbol]=await riskCheckSymbol(symbol);}catch(e){errors[symbol]=String(e.message||e);console.error(symbol,errors[symbol]);}await sleep(150);}
console.log(JSON.stringify({mode:'risk-only',results,errors}));
if(Object.keys(errors).length)process.exitCode=1;
}
async function main(){if(!BASE||!KEY)throw new Error('Missing Supabase secrets');const started=Date.now(),results={},errors={};const cfg=(await db('strategy_engine_state','engine_key=eq.hscan-paper&limit=1'))[0]||{};if(cfg.enabled===true&&cfg.mode==='paper'&&!isCompatibleRuleVersion(cfg.metadata?.rule_version))throw new Error('Refusing to run: engine rule_version does not match this script');const paperEnabled=cfg.enabled===true&&cfg.mode==='paper';if(!paperEnabled){console.log(JSON.stringify({version:VERSION,paperEnabled:false,skipped:true,reason:'engine disabled; no legacy signals or scans written'}));return;}for(const symbol of SYMBOLS){try{results[symbol]=await scanSymbol(symbol,paperEnabled);}catch(e){errors[symbol]=String(e.message||e);console.error(symbol,errors[symbol]);}await sleep(250);}const runKey='strategy:'+Math.floor(started/30000);await db('strategy_scan_runs','on_conflict=run_key',{method:'POST',body:{run_key:runKey,started_at:new Date(started).toISOString(),completed_at:iso(),symbols:SYMBOLS,results,errors,rule_version:VERSION},prefer:'resolution=ignore-duplicates,return=minimal'});await db('strategy_engine_state','engine_key=eq.hscan-paper',{method:'PATCH',body:{rule_version:VERSION,last_scan_at:iso(),last_success_at:Object.keys(results).length?iso():null,last_error:Object.keys(errors).length?JSON.stringify(errors):null,updated_at:iso(),metadata:{symbols:SYMBOLS,leverage:100,initial_virtual_capital_usd:INITIAL_CAPITAL_PER_SYMBOL*SYMBOLS.length,initial_virtual_capital_per_symbol_usd:INITIAL_CAPITAL_PER_SYMBOL,virtual_margin_usd_default:10000,virtual_notional_usd_default:1000000,max_open_positions_per_symbol:1,independent_symbol_accounts:true,initial_capital_per_symbol_usd:INITIAL_CAPITAL_PER_SYMBOL,total_initial_virtual_capital_usd:INITIAL_CAPITAL_PER_SYMBOL*SYMBOLS.length,capital_pools:Object.fromEntries(SYMBOLS.map(symbol=>[symbol,accountPoolConfig(symbol)])),mode:'paper',rule_version:VERSION,scan_interval:'30s',real_orders:false,strategy:'V12: binary 4H MA7/MA30 direction + 15M MA30 confirmation + 3M pullback/structure entry; MACD(13,34,9) continuous divergence, RSI14, MA10/EMA, RVOL and volume-expansion/fading checks; entry blocked without a real unbroken 15M structure target and reward/risk >=1.5; 20% probe then 80% add only on a later confirmed 15M candle while 4H/15M remain aligned and momentum is not fading; in-position 15M monitor tracks MACD histogram contraction, DIF/DEA narrowing, MA7/MA30 convergence, shrinking candle bodies/opposing wicks, ATR contraction, directional progress efficiency and volume fading; 2+ fade signals stop adds, 3+ with structure weakness/opposing divergence or 4+ total signals plus >=30% leveraged open ROI locks 80% of then-remaining quantity and retains 20% as a trend-following tail; tail uses ratcheting ATR/15M structure protection and exits on 4H direction loss, 15M invalidation, or opposing momentum plus opposite 3M structure; fixed TP stages remain secondary before tail mode; same-direction re-entry cooldown 90 minutes; paper-only, no real orders'}},prefer:'return=minimal'});console.log(JSON.stringify({version:VERSION,paperEnabled,results,errors}));if(Object.keys(results).length!==SYMBOLS.length)process.exitCode=1;}
function simulateTakeProfitStages(initialQty,roiPct){
 let remaining=initialQty,stage=0;
 const closed=[];
 while(stage<3){
  const step=nextTakeProfitStep(stage,remaining,initialQty,roiPct);
  if(!step)break;
  closed.push(step.qty);remaining=step.remaining;stage=step.nextStage;
  if(step.final)break;
 }
 return {closed,remaining,stage};
}
if(process.env.TIDE_STRATEGY_TEST==='1'){
 const vals=[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35];
 const momentumTestBars=Array.from({length:100},(_,i)=>({ts:i,o:100+i*.2,h:100.5+i*.2,l:99.5+i*.2,c:100+i*.2,vol:1000,confirmed:true}));
 const momentumTest=analyzeMomentum(momentumTestBars);
 if(!momentumTest.ready||momentumTest.macd.fast!==13||momentumTest.macd.slow!==34||momentumTest.macd.signal!==9||!(momentumTest.rsi14>90)||Math.abs(momentumTest.relativeVolume-1)>1e-10)throw new Error('MACD/RSI/RVOL momentum calculation test failed');
 const trendMonitorTest=evaluateTrendMomentum(momentumTestBars,'long');
 const trendMonitorShortTest=evaluateTrendMomentum(momentumTestBars,'short');
 if(!trendMonitorTest.ready||!trendMonitorShortTest.ready||!Number.isFinite(trendMonitorTest.fadeScore)||!trendMonitorTest.signals||typeof trendMonitorTest.healthyPullback!=='boolean'||trendMonitorTest.exhausted)throw new Error('multi-factor dual-direction trend momentum monitor test failed');
 const block3m=momentumAllowsEntry('long',{divergence:{bearish:{active:false},bullish:{active:false}}},{divergence:{bearish:{active:false},bullish:{active:false}}},{divergence:{bearish:{active:true},bullish:{active:false}},rsi14:60,relativeVolume:1});
 if(block3m.allowed||block3m.reason!=='3m_opposing_continuous_macd_divergence')throw new Error('opposing 3m divergence entry block test failed');
 if(sma(vals,7)!==32)throw new Error('SMA7 test failed');
 if(sma(vals,30)!==20.5)throw new Error('SMA30 test failed');
 const tp50=simulateTakeProfitStages(100,50);
 if(tp50.stage!==1||tp50.closed.length!==1||Math.abs(tp50.closed[0]-20)>1e-10||Math.abs(tp50.remaining-80)>1e-10)throw new Error('50% staged take-profit test failed');
 const tp100=simulateTakeProfitStages(100,100);
 if(tp100.stage!==2||tp100.closed.length!==2||Math.abs(tp100.closed[0]-20)>1e-10||Math.abs(tp100.closed[1]-30)>1e-10||Math.abs(tp100.remaining-50)>1e-10)throw new Error('100% multi-tier staged take-profit test failed');
 const tp200=simulateTakeProfitStages(100,200);
 if(tp200.stage!==3||tp200.closed.length!==3||Math.abs(tp200.closed[0]-20)>1e-10||Math.abs(tp200.closed[1]-30)>1e-10||Math.abs(tp200.closed[2]-50)>1e-10||tp200.remaining!==0)throw new Error('200% multi-tier staged take-profit test failed');
 const lockQuantities=dynamicLockQuantities(100),lockAfterPriorTp=dynamicLockQuantities(80);
 if(Math.abs(lockQuantities.close-80)>1e-10||Math.abs(lockQuantities.keep-20)>1e-10||Math.abs(lockAfterPriorTp.keep-16)>1e-10)throw new Error('dynamic 80/20 of remaining-position lock test failed');
 const protectLong=profitProtectionPrice('long',100,80,500);
 const protectShort=profitProtectionPrice('short',100,80,500);
 if(!(protectLong<100&&protectLong>90))throw new Error('long post-TP net break-even protection test failed');
 if(!(protectShort>100&&protectShort<110))throw new Error('short post-TP net break-even protection test failed');
 if(signalStateForStage('left')!=='candidate'||signalStateForStage('confirmed')!=='confirmed')throw new Error('strategy_signals state constraint compatibility test failed');
 if(!isSignalConsumed({signal_state:'opened'},0)||!isSignalConsumed({signal_state:'confirmed'},1)||isSignalConsumed({signal_state:'confirmed'},0))throw new Error('same-signal re-entry guard test failed');
 const excursion=excursionPatch({entry_price:100,direction:'long',max_favorable_pct:0,max_adverse_pct:0},102);
 if(excursion.max_favorable_pct!==2||excursion.max_adverse_pct!==0)throw new Error('long MFE/MAE persistence test failed');
 const addOldRemaining=80,addPrice=120,addQty=80;
 const weighted=weightedAverageEntry(100,addOldRemaining,addPrice,addQty);
 if(weighted!==110)throw new Error('remaining-quantity weighted-average entry test failed');
 const h4Long=sma(vals,7)>=sma(vals,30)?'long':'short';
 if(h4Long!=='long')throw new Error('4H binary long classification failed');
 const down=[...vals].reverse();
 if((sma(down,7)>=sma(down,30)?'long':'short')!=='short')throw new Error('4H binary short classification failed');
 if(LEFT_MARGIN!==2000||CONFIRM_ADD_MARGIN!==8000||LEFT_NOTIONAL!==200000||CONFIRM_ADD_NOTIONAL!==800000)throw new Error('20/80 allocation test failed');
 const leftAllocation=allocationForStage('left'),confirmedAllocation=allocationForStage('confirmed');
 if(leftAllocation.margin!==2000||leftAllocation.notional!==200000||confirmedAllocation.margin!==10000||confirmedAllocation.notional!==1000000)throw new Error('initial stage allocation test failed');
 const makeBars=(arr)=>arr.map((c,i)=>({ts:i*900000,o:c,h:c+0.4,l:c-0.4,c,vol:1,confirmed:true}));
 const upBars=makeBars(Array.from({length:60},(_,i)=>100+i*0.8));
 const pullbackBars=makeBars([...Array.from({length:55},(_,i)=>100+i*0.8),143.2,142.8,142.2,141.9,141.6]);
 const breakdownBars=makeBars([...Array.from({length:58},(_,i)=>100+i*0.8),145,120,80]);
 if(evaluate15mTrendState(upBars,'long').state!=='confirmed')throw new Error('15m uptrend confirmation test failed');
 if(evaluate15mTrendState(pullbackBars,'long').state==='invalidated')throw new Error('normal pullback must not invalidate 15m trend');
 if(evaluate15mTrendState(breakdownBars,'long').state!=='invalidated')throw new Error('15m structural invalidation test failed');
 if(evaluate15mTrendState(upBars,'short').state==='confirmed')throw new Error('opposite direction must not be confirmed');
 const toRawCandles=bars=>bars.slice().reverse().map(b=>[String(b.ts),String(b.o),String(b.h),String(b.l),String(b.c),'1','1','1','1']);
 const flatBars=makeBars(Array(60).fill(100));
 const flat4hBinary=binary4hDirection(flatBars);
 if(!['long','short'].includes(flat4hBinary.direction)||flat4hBinary.direction!=='long')throw new Error('4H equal-MA deterministic binary direction test failed');
 const fallingBounceBars=makeBars([...Array.from({length:59},(_,i)=>130-i*0.8),130-58*0.8+10]);
 if(maTrend(fallingBounceBars).direction!==null||binary4hDirection(fallingBounceBars).direction!=='short')throw new Error('4H binary direction must not be nulled by price/slope confirmation filters');

 if(ma30EntrySignal(flatBars).direction!==null||!ma30SlopeState(flatBars).flat)throw new Error('flat MA30 must block new trend entries');
 const risingBars=makeBars(Array.from({length:60},(_,i)=>80+i*0.8));
 const fallingBars=makeBars(Array.from({length:60},(_,i)=>130-i*0.8));
 if(ma30EntrySignal(risingBars).direction!=='long'||ma30EntrySignal(risingBars).entryStage!=='confirmed')throw new Error('rising MA30 and buffered closes must confirm long');
 if(ma30EntrySignal(fallingBars).direction!=='short'||ma30EntrySignal(fallingBars).entryStage!=='confirmed')throw new Error('falling MA30 and buffered closes must confirm short');
 const oppositeAuxBars=makeBars(Array.from({length:60},(_,i)=>140-i*0.8));
 const runtimeMismatch=evaluateStrategy('BTC',toRawCandles(oppositeAuxBars),toRawCandles(risingBars),toRawCandles(oppositeAuxBars));
 if(runtimeMismatch.direction!==null||runtimeMismatch.filterReason!=='4h_15m_direction_not_aligned')throw new Error('4H and 15M opposite directions must block entry');
 const rising3mEntryBars=makeBars([...Array.from({length:58},(_,i)=>100+i*0.8+(i%3===0?-0.8:i%3===1?0.3:1.3)),143.0,144.8]);
 rising3mEntryBars[58]={...rising3mEntryBars[58],o:144.0,h:144.1,l:142.8};
 rising3mEntryBars[59]={...rising3mEntryBars[59],o:143.2,h:145.0,l:143.1};
 const runtimeAligned=evaluateStrategy('BTC',toRawCandles(risingBars),toRawCandles(risingBars),toRawCandles(rising3mEntryBars));
 if(runtimeAligned.trendDirection!=='long'||runtimeAligned.entryStage!=='confirmed'||!runtimeAligned.threeMEntrySignal.triggered)throw new Error('aligned 4H/15M with 3M pullback reclaim must produce a long trigger');
 if(runtimeAligned.entryQuality.allowed!==(runtimeAligned.direction==='long'))throw new Error('entry-quality gate must be the final authority on whether the aligned trigger opens');
 if(evaluateStrategy('BTC',toRawCandles(oppositeAuxBars),toRawCandles(flatBars),toRawCandles(oppositeAuxBars)).direction!==null)throw new Error('flat 15M MA30 must suppress entry');
 if(!profitProtectionTriggered('long',100.05,100)||profitProtectionTriggered('long',100.2,100))throw new Error('long early profit-protection buffer test failed');
 if(!profitProtectionTriggered('short',99.95,100)||profitProtectionTriggered('short',99.8,100))throw new Error('short early profit-protection buffer test failed');
 if(!isCompatibleRuleVersion(VERSION)||!PREVIOUS_VERSIONS.every(isCompatibleRuleVersion)||isCompatibleRuleVersion('unknown-version'))throw new Error('rule version upgrade compatibility test failed');
 if(!twoCandle4hBiasConfirmed('long',110,100)||twoCandle4hBiasConfirmed('long',90,100))throw new Error('4H two-candle long bias confirmation failed');
 if(!twoCandle4hBiasConfirmed('short',90,100)||twoCandle4hBiasConfirmed('short',110,100))throw new Error('4H two-candle short bias confirmation failed');
 if(!position15mInvalidated('long',{trendState15mLong:{state:'invalidated'}})||!position15mInvalidated('short',{trendState15mShort:{state:'invalidated'}}))throw new Error('15M structural invalidation must close left and confirmed positions');
 if(ratchetStructureStop('long',100,95)!==100||ratchetStructureStop('long',100,105)!==105)throw new Error('long structure stop must only ratchet upward');
 if(ratchetStructureStop('short',100,105)!==100||ratchetStructureStop('short',100,95)!==95)throw new Error('short structure stop must only ratchet downward');
 if(!leftProbeBreakevenExit('left',null,'long',100.1,100))throw new Error('left long breakeven exit test failed');
 if(!leftProbeBreakevenExit('left',null,'short',99.9,100))throw new Error('left short breakeven exit test failed');
 if(leftProbeBreakevenExit('left','long','long',100.1,100))throw new Error('confirmed 15M trend must retain left probe');
 if(leftProbeBreakevenExit('confirmed',null,'long',100.1,100))throw new Error('confirmed position must not use left-probe exit');
 if(!canOpenSymbolPosition(true,{direction:'long',entryQuality:{allowed:true}},0))throw new Error('paper entry gate failed');
 if(canOpenSymbolPosition(true,{direction:'short'},1))throw new Error('same symbol must not have two open positions');
 if(!canOpenSymbolPosition(true,{direction:'long',entryQuality:{allowed:true}},0))throw new Error('BTC should open in its own pool');
 if(!canOpenSymbolPosition(true,{direction:'short',entryQuality:{allowed:true}},0))throw new Error('ETH should open independently while BTC is open');
 if(!canOpenSymbolPosition(true,{direction:'long',entryQuality:{allowed:true}},0))throw new Error('WLD should open independently while BTC and ETH are open');
 if(canOpenSymbolPosition(false,{direction:'long',entryQuality:{allowed:true}},0))throw new Error('paper disabled gate failed');
 const qBars=makeBars(Array.from({length:60},(_,i)=>100+i*0.05));
 const q3=makeBars(Array.from({length:60},(_,i)=>100+i*0.02));
 const qLong=evaluateEntryQuality(qBars,q3,'long',{histogram:[1,1.1,1.2],ma10:100,ma10Slow:99.8},{ma10:100,ma10Slow:99.8},95);
 if(qLong.allowed)throw new Error('late/poor reward-to-risk entry quality must be blocked');
 const healthyBars=makeBars([...Array.from({length:59},(_,i)=>100+i*0.1),105.0]);
 const healthyQuality=evaluateEntryQuality(healthyBars,q3,'long',{histogram:[1.2,1.1,1.0],ma10:100,ma10Slow:99.8},{ma10:100,ma10Slow:99.8},104.4);
 if(!healthyQuality.allowed)throw new Error('healthy trend pullback with adequate reward/risk must remain eligible');
 if(canOpenSymbolPosition(true,{direction:'short',entryQuality:{allowed:false}},0))throw new Error('entry-quality hard gate must block opening');
 console.log('PASS: multi-factor trend momentum monitor, 80%-of-remaining dynamic profit lock with 20% tail, no add during momentum fade/tail mode, real unbroken structure-target entry filter, reward/risk and exhaustion gates, 90m cooldown, multi-timeframe entry, staged TP, independent symbol pools, paper-only gate');
}else if(process.env.TIDE_STRATEGY_LIVE_TEST==='1'){(async()=>{for(const symbol of SYMBOLS){const inst=symbol+'-USDT-SWAP';const [c4,c15,c3]=await Promise.all([okx('/api/v5/market/candles?instId='+inst+'&bar=4H&limit=100'),okx('/api/v5/market/candles?instId='+inst+'&bar=15m&limit=100'),okx('/api/v5/market/candles?instId='+inst+'&bar=3m&limit=100')]);console.log(JSON.stringify(evaluateStrategy(symbol,c4,c15,c3)));}})().catch(e=>{console.error(e);process.exitCode=1;});}else if(process.env.TIDE_RISK_ONLY==='1')riskOnlyMain().catch(e=>{console.error(e);process.exitCode=1;});else main().catch(e=>{console.error(e);process.exitCode=1;});

export { evaluateStrategy, evaluateEntryQuality, parseCandles, sma, ema, rsi, analyzeMomentum, momentumAllowsEntry, ma30EntrySignal, ma30SlopeState, evaluate15mTrendState, nextTakeProfitStep, profitProtectionPrice, profitProtectionTriggered, leftProbeBreakevenExit, FEE_RATE, MARGIN, LEVERAGE, LEFT_MARGIN, LEFT_NOTIONAL, CONFIRM_ADD_NOTIONAL };
