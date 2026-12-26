import fs from 'node:fs/promises';
const ROOT='https://www.okx.com';
const source=JSON.parse(await fs.readFile('data/hscan-alert-replay-2026-12.json','utf8'));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const start=Date.UTC(2026,11,15,0,0), end=Date.UTC(2026,11,28,0,0);
async function getJson(path){
 for(let a=0;a<6;a++){
  const res=await fetch(ROOT+path,{headers:{accept:'application/json','user-agent':'TIDELINE-HScan-Replay/1.0'}});
  if(res.ok){const j=await res.json();if(j.code==='0'&&Array.isArray(j.data))return j.data;throw new Error('OKX response '+JSON.stringify(j).slice(0,300));}
  if(res.status!==429&&res.status<500)throw new Error('OKX HTTP '+res.status+' '+path);
  await sleep(400*(a+1));
 }
 throw new Error('OKX retries exhausted '+path);
}
async function history(inst,bar){
 const out=new Map();let cursor=end+1,pages=0;
 while(cursor>start&&pages<260){
  const rows=await getJson('/api/v5/market/history-candles?instId='+inst+'&bar='+bar+'&after='+cursor+'&limit=100');pages++;
  if(!rows.length)break;let oldest=Infinity;
  for(const r of rows){const ts=Number(r[0]);oldest=Math.min(oldest,ts);if(ts>=start-15*3600000&&ts<=end+15*3600000)out.set(ts,{ts:ts,o:+r[1],h:+r[2],l:+r[3],c:+r[4],vol:+r[5]});}
  if(!Number.isFinite(oldest)||oldest>=cursor)break;cursor=oldest;await sleep(bar==='1m'?120:70);
 }
 return [...out.values()].sort((a,b)=>a.ts-b.ts);
}
const markets={};
for(const asset of ['BTC','ETH']){
 markets[asset]={};const inst=asset+'-USDT-SWAP';
 for(const bar of ['1m','5m','15m','1H']){markets[asset][bar]=await history(inst,bar);console.log('loaded',asset,bar,markets[asset][bar].length);}
}
function candleAt(bars,ts,width){let lo=0,hi=bars.length-1,best=null;while(lo<=hi){const mid=(lo+hi)>>1,b=bars[mid];if(b.ts<=ts){best=b;lo=mid+1;}else hi=mid-1;}return best&&ts<best.ts+width?best:null;}
function closestCandle(bars,ts,width){const direct=candleAt(bars,ts,width);if(direct)return direct;let best=null,dist=Infinity;for(const b of bars){const d=Math.abs(b.ts-ts);if(d<dist){best=b;dist=d;}if(b.ts>ts+width)break;}return dist<=width*2?best:null;}
function rangeError(price,b){const d=price<b.l?b.l-price:price>b.h?price-b.h:0;return d/price*100;}
const candidates=[];
for(let offset=-12;offset<=14;offset++){
 const rows=[];
 for(const t of source.records){const local=Date.UTC(2026,t.entryMonth-1,t.entryDay,t.entryHour,t.entryMinute),ts=local-offset*3600000,b=closestCandle(markets[t.asset]['5m'],ts,300000);if(b)rows.push({id:t.id,closeErrorPct:Math.abs(b.c-t.entryPrice)/t.entryPrice*100,rangeErrorPct:rangeError(t.entryPrice,b)});}
 const sorted=rows.map(x=>x.closeErrorPct).sort((a,b)=>a-b);
 candidates.push({offset,matched:rows.length,medianCloseErrorPct:sorted.length?sorted[Math.floor(sorted.length/2)]:null,avgCloseErrorPct:rows.length?rows.reduce((a,b)=>a+b.closeErrorPct,0)/rows.length:null,inRange:rows.filter(x=>x.rangeErrorPct===0).length});
}
candidates.sort((a,b)=>(a.medianCloseErrorPct??99)-(b.medianCloseErrorPct??99));
const bestOffset=candidates[0].offset;
const entryTimes=source.records.map(t=>Date.UTC(2026,t.entryMonth-1,t.entryDay,t.entryHour,t.entryMinute)-bestOffset*3600000);
const dataStart=Math.min(...entryTimes)-36*3600000,dataEnd=Math.max(...entryTimes)+36*3600000;
async function optionalJson(path){
 try{return {data:await getJson(path),error:null};}
 catch(e){return {data:[],error:String(e)};}
}
async function rubikSeries(endpoint,params,timeKey='ts',arrayRows=false,useLimit=false){
 const out=new Map();let cursor=dataEnd+1,pages=0,error=null;
 while(cursor>dataStart&&pages<30){
  const q=new URLSearchParams({...params,begin:String(dataStart),end:String(cursor),...(useLimit?{limit:'100'}:{})});
  const res=await optionalJson(endpoint+'?'+q.toString());pages++;
  if(res.error){error=res.error;break;}
  if(!res.data.length)break;
  let oldest=Infinity;
  for(const row of res.data){
   const ts=Number(arrayRows?row[0]:(row[timeKey]??row.ts));
   if(!Number.isFinite(ts))continue;
   oldest=Math.min(oldest,ts);out.set(ts,arrayRows?(row.length>=3?{ts,buyVol:Number(row[1]),sellVol:Number(row[2])}:{ts,value:Number(row[1])}):{...row,ts});
  }
  if(!Number.isFinite(oldest)||oldest>=cursor)break;
  cursor=oldest-1;await sleep(140);
 }
 return {rows:[...out.values()].sort((a,b)=>a.ts-b.ts),error,pages};
}
async function openInterestSeries(instId){
 const out=new Map();let cursor=null,pages=0,error=null;
 while(pages<20){
  const params=new URLSearchParams({instId,period:'1H',limit:'100'});
  if(cursor)params.set('end',String(cursor));
  const res=await optionalJson('/api/v5/rubik/stat/contracts/open-interest-history?'+params.toString());pages++;
  if(res.error){error=res.error;break;}
  if(!res.data.length)break;
  let oldest=Infinity;
  for(const row of res.data){
   const ts=Number(Array.isArray(row)?row[0]:row.ts);
   if(!Number.isFinite(ts))continue;
   oldest=Math.min(oldest,ts);
   if(ts>=dataStart&&ts<=dataEnd){
    out.set(ts,Array.isArray(row)?{ts,oiContracts:Number(row[1]),oiCcy:Number(row[2]),oiUsd:Number(row[3])}:{...row,ts});
   }
  }
  if(!Number.isFinite(oldest)||oldest===cursor)break;
  cursor=oldest;await sleep(140);
  if(oldest<dataStart)break;
 }
 return {rows:[...out.values()].sort((a,b)=>a.ts-b.ts),error,pages};
}
async function fundingSeries(instId){
 const q=new URLSearchParams({instId,after:String(dataEnd+1),limit:'400'});
 const r=await optionalJson('/api/v5/public/funding-rate-history?'+q.toString());
 return {rows:r.data.map(x=>({...x,ts:Number(x.fundingTime)})).filter(x=>Number.isFinite(x.ts)).sort((a,b)=>a.ts-b.ts),error:r.error};
}
const derivatives={};
for(const asset of ['BTC','ETH']){
 const instId=asset+'-USDT-SWAP';
 derivatives[asset]={};
 derivatives[asset].oi=await openInterestSeries(instId);
 derivatives[asset].longShort=await rubikSeries('/api/v5/rubik/stat/contracts/long-short-account-ratio',{ccy:asset,period:'1H'},'ts',true);
 derivatives[asset].spotTaker=await rubikSeries('/api/v5/rubik/stat/taker-volume',{ccy:asset,instType:'SPOT',period:'1H'},'ts',true);
 derivatives[asset].swapTaker=await rubikSeries('/api/v5/rubik/stat/taker-volume',{ccy:asset,instType:'CONTRACTS',period:'1H'},'ts',true);
 derivatives[asset].funding=await fundingSeries(instId);
 for(const [metric,result] of Object.entries(derivatives[asset]))console.log('loaded metric',asset,metric,result.rows.length,result.error||'');
}
function metricAt(rows,ts,maxAgeMs=3*3600000){
 let lo=0,hi=rows.length-1,best=null;
 while(lo<=hi){const mid=(lo+hi)>>1;if(rows[mid].ts<=ts){best=rows[mid];lo=mid+1;}else hi=mid-1;}
 return best&&ts-best.ts<=maxAgeMs?best:null;
}
function metricValue(row,keys){
 if(!row)return null;
 for(const key of keys){const v=Number(row[key]??row.value);if(Number.isFinite(v))return v;}
 return null;
}
function ret(bars,i,n){return i>=n&&bars[i]&&bars[i-n]?(bars[i].c/bars[i-n].c-1)*100:null;}
function volRatio(bars,i,n=20){if(i<n||!bars[i])return null;const base=bars.slice(i-n,i).reduce((a,b)=>a+b.vol,0)/n;return base>0?bars[i].vol/base:null;}
function rsi(bars,i,n=14){if(i<n)return null;let up=0,down=0;for(let j=i-n+1;j<=i;j++){const d=bars[j].c-bars[j-1].c;if(d>0)up+=d;else down-=d;}return down===0?100:100-100/(1+up/down);}
const rows=[];
for(const t of source.records){
 const local=Date.UTC(2026,t.entryMonth-1,t.entryDay,t.entryHour,t.entryMinute),ts=local-bestOffset*3600000,m=markets[t.asset],dir=t.direction==='long'?1:-1;
 const defs=[['5m',300000],['15m',900000],['1H',3600000]],picked={};
 for(const [frame,width] of defs)picked[frame]=candleAt(m[frame],Math.floor(ts/width)*width-width,width);
 const index=(frame)=>picked[frame]?m[frame].findIndex(x=>x.ts===picked[frame].ts):-1;
 const i5=index('5m'),i15=index('15m'),ih=index('1H');
 const b5=picked['5m'],aligned=x=>x===null?null:x*dir;
 const d=derivatives[t.asset],oi=metricAt(d.oi.rows,ts),oiPrev=metricAt(d.oi.rows,ts-3600000),
  ls=metricAt(d.longShort.rows,ts),spot=metricAt(d.spotTaker.rows,ts),swap=metricAt(d.swapTaker.rows,ts),
  funding=metricAt(d.funding.rows,ts,36*3600000);
 const imbalance=row=>{const buy=metricValue(row,['buyVol']),sell=metricValue(row,['sellVol']);return buy!==null&&sell!==null&&buy+sell>0?(buy-sell)/(buy+sell)*100:null;};
 const oiNow=metricValue(oi,['oiUsd','oiCcy','oi']),oiBefore=metricValue(oiPrev,['oiUsd','oiCcy','oi']);
 const features={
  aligned_5m_15m:aligned(ret(m['5m'],i5,3)),aligned_5m_1h:aligned(ret(m['5m'],i5,12)),aligned_5m_4h:aligned(ret(m['5m'],i5,48)),
  aligned_15m_1h:aligned(ret(m['15m'],i15,4)),aligned_15m_4h:aligned(ret(m['15m'],i15,16)),
  aligned_1h_4h:aligned(ret(m['1H'],ih,4)),aligned_1h_24h:aligned(ret(m['1H'],ih,24)),
  volume_ratio_5m:volRatio(m['5m'],i5),volume_ratio_15m:volRatio(m['15m'],i15),volume_ratio_1h:volRatio(m['1H'],ih),
  rsi_15m:rsi(m['15m'],i15),rsi_1h:rsi(m['1H'],ih),
  entry_to_5m_close_pct:b5?(b5.c/t.entryPrice-1)*100:null,
  entry_range_error_pct:b5?rangeError(t.entryPrice,b5):null,
  oi_change_1h_pct:oiNow!==null&&oiBefore!==null&&oiBefore!==0?(oiNow/oiBefore-1)*100:null,
  long_short_account_ratio:metricValue(ls,['value','longShortAccountRatio','ratio']),
  funding_rate:metricValue(funding,['fundingRate']),
  realized_funding_rate:metricValue(funding,['realizedRate']),
  spot_taker_imbalance_pct:imbalance(spot),
  swap_taker_imbalance_pct:imbalance(swap),
  direction_aligned_spot_taker_imbalance_pct:imbalance(spot)===null?null:imbalance(spot)*dir,
  direction_aligned_swap_taker_imbalance_pct:imbalance(swap)===null?null:imbalance(swap)*dir
 };
 rows.push({...t,utcEntry:new Date(ts).toISOString(),features});
}
const outcomeChecks=[];
for(const t of rows){
 const bars=markets[t.asset]['1m'];
 const entryTs=Date.parse(t.utcEntry);
 const mfeTs=t.finalMonth?Date.UTC(2026,t.finalMonth-1,t.finalDay,t.finalHour,t.finalMinute)-bestOffset*3600000:entryTs;
 const path=bars.filter(b=>b.ts>=entryTs&&b.ts<=mfeTs);
 const dir=t.direction==='long'?1:-1;
 let favorable=null,adverse=null;
 for(const b of path){
  const fav=dir===1?b.h:b.l,adv=dir===1?b.l:b.h;
  if(favorable===null||(dir===1?fav>favorable:fav<favorable))favorable=fav;
  if(adverse===null||(dir===1?adv<adverse:adv>adverse))adverse=adv;
 }
 const roi=p=>p===null?null:dir*(p/t.entryPrice-1)*100*100;
 const targetPrice=t.entryPrice*(1+dir*0.005);
 const thresholdBar=path.find(b=>dir===1?b.h>=targetPrice:b.l<=targetPrice);
 const milestones=t.takeProfits.map(tp=>{
  const tpTs=Date.UTC(2026,tp.month-1,tp.day,tp.hour,tp.minute)-bestOffset*3600000;
  const through=bars.filter(b=>b.ts>=entryTs&&b.ts<=tpTs+60000);
  const hit=through.find(b=>dir===1?b.h>=tp.price:b.l<=tp.price);
  return {...tp,utcTime:new Date(tpTs).toISOString(),priceMoveRoiPct:dir*(tp.price/t.entryPrice-1)*100*100,
   candleConfirmed:!!hit,firstTouchUtc:hit?new Date(hit.ts).toISOString():null,
   firstTouchDeltaMinutes:hit?(hit.ts-tpTs)/60000:null};
 });
 outcomeChecks.push({
  id:t.id,result:t.result,entryUtc:t.utcEntry,mfeRecordedUtc:t.finalMonth?new Date(mfeTs).toISOString():null,
  sourceMaxRoiPct:t.maxRoiPct,mfeFrom1mCandlesPct:roi(favorable),
  mfeDifferencePct:t.maxRoiPct!==null&&roi(favorable)!==null?roi(favorable)-t.maxRoiPct:null,
  maxAdverseRoiPct:roi(adverse),oneMinuteBars:path.length,
  crossed50Roi:!!thresholdBar,first50RoiUtc:thresholdBar?new Date(thresholdBar.ts).toISOString():null,
  reachedSecondTarget:milestones.some(x=>x.stage>=2),milestones
 });
}
const tpStageStats={};
for(const item of outcomeChecks)for(const tp of item.milestones)(tpStageStats[tp.stage]??=[]).push(tp.priceMoveRoiPct);
const tpStageSummary=Object.fromEntries(Object.entries(tpStageStats).map(([stage,vals])=>{
 const v=vals.slice().sort((a,b)=>a-b);return [stage,{n:v.length,median:v[Math.floor(v.length/2)],min:v[0],max:v[v.length-1]}];
}));
const outcomeValidation={
 hit50:{win:outcomeChecks.filter(x=>x.result==='win'&&x.crossed50Roi).length,
  lose:outcomeChecks.filter(x=>x.result==='lose'&&x.crossed50Roi).length,
  winMiss:outcomeChecks.filter(x=>x.result==='win'&&!x.crossed50Roi).length,
  loseMiss:outcomeChecks.filter(x=>x.result==='lose'&&!x.crossed50Roi).length},
 secondTarget:{win:outcomeChecks.filter(x=>x.result==='win'&&x.reachedSecondTarget).length,
  lose:outcomeChecks.filter(x=>x.result==='lose'&&x.reachedSecondTarget).length},
 meanMfeDifferencePct:outcomeChecks.filter(x=>Number.isFinite(x.mfeDifferencePct)).reduce((a,x)=>a+x.mfeDifferencePct,0)/Math.max(1,outcomeChecks.filter(x=>Number.isFinite(x.mfeDifferencePct)).length),
 tpStageSummary,outcomes:outcomeChecks
};
const names=Object.keys(rows[0].features);
const summaries=names.map(name=>{
 const w=rows.filter(x=>x.result==='win').map(x=>x.features[name]).filter(Number.isFinite).sort((a,b)=>a-b);
 const l=rows.filter(x=>x.result==='lose').map(x=>x.features[name]).filter(Number.isFinite).sort((a,b)=>a-b);
 const median=a=>a.length?a[Math.floor(a.length/2)]:null,mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
 return {feature:name,wN:w.length,wMedian:median(w),wMean:mean(w),lN:l.length,lMedian:median(l),lMean:mean(l)};
}).sort((a,b)=>Math.abs((b.wMedian??0)-(b.lMedian??0))-Math.abs((a.wMedian??0)-(a.lMedian??0)));
const metricCoverage=Object.fromEntries(Object.entries(derivatives).map(([asset,sets])=>[asset,Object.fromEntries(Object.entries(sets).map(([name,r])=>[name,{count:r.rows.length,error:r.error||null}]))]));
const report={generatedAt:new Date().toISOString(),sourceCount:source.records.length,labelCounts:{win:rows.filter(x=>x.result==='win').length,lose:rows.filter(x=>x.result==='lose').length},metricCoverage,timezoneCalibration:{bestOffsetHours:bestOffset,topCandidates:candidates.slice(0,8),note:'Empirical price-fit estimate, not definitive proof of source timezone.'},candleCoverage:Object.fromEntries(Object.entries(markets).map(([a,frames])=>[a,Object.fromEntries(Object.entries(frames).map(([k,v])=>[k,{count:v.length,first:v[0]?new Date(v[0].ts).toISOString():null,last:v.length?new Date(v[v.length-1].ts).toISOString():null}]))])),featureComparison:summaries,outcomeValidation,trades:rows};
await fs.mkdir('artifacts',{recursive:true});await fs.writeFile('artifacts/hscan-replay-report.json',JSON.stringify(report,null,2));
const fmt=x=>x===null||x===undefined?'—':Number(x).toFixed(4);
const md=['# HScan historical replay','','Generated UTC: '+report.generatedAt,'Source records: '+report.sourceCount+' ('+report.labelCounts.win+' Win / '+report.labelCounts.lose+' Lose)','Best-fit displayed-time offset: UTC'+(bestOffset>=0?'+':'')+bestOffset+'; empirical only.','','## Timezone fit candidates','','| Offset | Matched | Median 5m close error | In candle range |','|---:|---:|---:|---:|',...report.timezoneCalibration.topCandidates.map(x=>'| UTC'+(x.offset>=0?'+':'')+x.offset+' | '+x.matched+' | '+fmt(x.medianCloseErrorPct)+'% | '+x.inRange+' |'),'','## Win/Lose feature comparison','','| Feature | Win n | Win median | Lose n | Lose median |','|---|---:|---:|---:|---:|',...summaries.map(x=>'| '+x.feature+' | '+x.wN+' | '+fmt(x.wMedian)+' | '+x.lN+' | '+fmt(x.lMedian)+' |'),'','## Historical metric coverage','', '| Asset | Metric | Rows | Error |','|---|---|---:|---|',...Object.entries(metricCoverage).flatMap(([asset,sets])=>Object.entries(sets).map(([name,v])=>'| '+asset+' | '+name+' | '+v.count+' | '+(v.error||'—')+' |')),'','## Limits','- These are 40 alert labels, not the full HScan signal universe.','- Four loss labels are too few to validate a production classifier.','- Historical metric coverage and timestamp freshness are included per trade in the JSON.','- The final price/time in the export is the recorded maximum favorable excursion, not a verified close fill.','- Actual partial-close sizes and final exit rules are absent from the export.'].join('\n');
await fs.writeFile('artifacts/hscan-replay-report.md',md);console.log(md);
