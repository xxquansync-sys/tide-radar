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
  if(!Number.isFinite(oldest)||oldest>=cursor)break;cursor=oldest;await sleep(70);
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
 for(const t of source.records){const local=Date.UTC(2026,t.entryMonth-1,t.entryDay,t.entryHour,t.entryMinute),ts=local-offset*3600000,b=closestCandle(markets[t.asset]['1m'],ts,60000);if(b)rows.push({id:t.id,closeErrorPct:Math.abs(b.c-t.entryPrice)/t.entryPrice*100,rangeErrorPct:rangeError(t.entryPrice,b)});}
 const sorted=rows.map(x=>x.closeErrorPct).sort((a,b)=>a-b);
 candidates.push({offset,matched:rows.length,medianCloseErrorPct:sorted.length?sorted[Math.floor(sorted.length/2)]:null,avgCloseErrorPct:rows.length?rows.reduce((a,b)=>a+b.closeErrorPct,0)/rows.length:null,inRange:rows.filter(x=>x.rangeErrorPct===0).length});
}
candidates.sort((a,b)=>(a.medianCloseErrorPct??99)-(b.medianCloseErrorPct??99));
const bestOffset=candidates[0].offset;
function ret(bars,i,n){return i>=n&&bars[i]&&bars[i-n]?(bars[i].c/bars[i-n].c-1)*100:null;}
function volRatio(bars,i,n=20){if(i<n||!bars[i])return null;const base=bars.slice(i-n,i).reduce((a,b)=>a+b.vol,0)/n;return base>0?bars[i].vol/base:null;}
function rsi(bars,i,n=14){if(i<n)return null;let up=0,down=0;for(let j=i-n+1;j<=i;j++){const d=bars[j].c-bars[j-1].c;if(d>0)up+=d;else down-=d;}return down===0?100:100-100/(1+up/down);}
const rows=[];
for(const t of source.records){
 const local=Date.UTC(2026,t.entryMonth-1,t.entryDay,t.entryHour,t.entryMinute),ts=local-bestOffset*3600000,m=markets[t.asset],dir=t.direction==='long'?1:-1;
 const defs=[['1m',60000],['5m',300000],['15m',900000],['1H',3600000]],picked={};
 for(const [frame,width] of defs)picked[frame]=candleAt(m[frame],Math.floor(ts/width)*width-width,width);
 const index=(frame)=>picked[frame]?m[frame].findIndex(x=>x.ts===picked[frame].ts):-1;
 const i1=index('1m'),i5=index('5m'),i15=index('15m'),ih=index('1H');
 const b1=picked['1m'],aligned=x=>x===null?null:x*dir;
 const features={
  aligned_1m_5m:aligned(ret(m['1m'],i1,5)),aligned_1m_15m:aligned(ret(m['1m'],i1,15)),aligned_1m_30m:aligned(ret(m['1m'],i1,30)),
  aligned_5m_15m:aligned(ret(m['5m'],i5,3)),aligned_5m_1h:aligned(ret(m['5m'],i5,12)),aligned_5m_4h:aligned(ret(m['5m'],i5,48)),
  aligned_15m_1h:aligned(ret(m['15m'],i15,4)),aligned_15m_4h:aligned(ret(m['15m'],i15,16)),
  aligned_1h_4h:aligned(ret(m['1H'],ih,4)),aligned_1h_24h:aligned(ret(m['1H'],ih,24)),
  volume_ratio_5m:volRatio(m['5m'],i5),volume_ratio_15m:volRatio(m['15m'],i15),volume_ratio_1h:volRatio(m['1H'],ih),
  rsi_15m:rsi(m['15m'],i15),rsi_1h:rsi(m['1H'],ih),
  entry_to_1m_close_pct:b1?(b1.c/t.entryPrice-1)*100:null,
  entry_range_error_pct:b1?rangeError(t.entryPrice,b1):null
 };
 rows.push({...t,utcEntry:new Date(ts).toISOString(),features});
}
const names=Object.keys(rows[0].features);
const summaries=names.map(name=>{
 const w=rows.filter(x=>x.result==='win').map(x=>x.features[name]).filter(Number.isFinite).sort((a,b)=>a-b);
 const l=rows.filter(x=>x.result==='lose').map(x=>x.features[name]).filter(Number.isFinite).sort((a,b)=>a-b);
 const median=a=>a.length?a[Math.floor(a.length/2)]:null,mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
 return {feature:name,wN:w.length,wMedian:median(w),wMean:mean(w),lN:l.length,lMedian:median(l),lMean:mean(l)};
}).sort((a,b)=>Math.abs((b.wMedian??0)-(b.lMedian??0))-Math.abs((a.wMedian??0)-(a.lMedian??0)));
const report={generatedAt:new Date().toISOString(),sourceCount:source.records.length,labelCounts:{win:rows.filter(x=>x.result==='win').length,lose:rows.filter(x=>x.result==='lose').length},timezoneCalibration:{bestOffsetHours:bestOffset,topCandidates:candidates.slice(0,8),note:'Empirical price-fit estimate, not definitive proof of source timezone.'},candleCoverage:Object.fromEntries(Object.entries(markets).map(([a,frames])=>[a,Object.fromEntries(Object.entries(frames).map(([k,v])=>[k,{count:v.length,first:v[0]?new Date(v[0].ts).toISOString():null,last:v.length?new Date(v[v.length-1].ts).toISOString():null}]))])),featureComparison:summaries,trades:rows};
await fs.mkdir('artifacts',{recursive:true});await fs.writeFile('artifacts/hscan-replay-report.json',JSON.stringify(report,null,2));
const fmt=x=>x===null||x===undefined?'—':Number(x).toFixed(4);
const md=['# HScan historical replay','','Generated UTC: '+report.generatedAt,'Source records: '+report.sourceCount+' ('+report.labelCounts.win+' Win / '+report.labelCounts.lose+' Lose)','Best-fit displayed-time offset: UTC'+(bestOffset>=0?'+':'')+bestOffset+'; empirical only.','','## Timezone fit candidates','','| Offset | Matched | Median 1m close error | In candle range |','|---:|---:|---:|---:|',...report.timezoneCalibration.topCandidates.map(x=>'| UTC'+(x.offset>=0?'+':'')+x.offset+' | '+x.matched+' | '+fmt(x.medianCloseErrorPct)+'% | '+x.inRange+' |'),'','## Win/Lose feature comparison','','| Feature | Win n | Win median | Lose n | Lose median |','|---|---:|---:|---:|---:|',...summaries.map(x=>'| '+x.feature+' | '+x.wN+' | '+fmt(x.wMedian)+' | '+x.lN+' | '+fmt(x.lMedian)+' |'),'','## Limits','- These are 40 alert labels, not the full HScan signal universe.','- Four loss labels are too few for a reliable production classifier.','- OHLCV reconstructs price, momentum, volatility and volume, not OI/funding/ratio/flow.','- Actual partial-close sizes and final exit rules are absent from the export.'].join('\n');
await fs.writeFile('artifacts/hscan-replay-report.md',md);console.log(md);
