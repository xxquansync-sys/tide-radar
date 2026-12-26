import { setTimeout as sleep } from 'node:timers/promises';

const OKX = 'https://www.okx.com';
const SUPABASE = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const VERSION = 'hscan-btc-eth-wld-shadow-v1.1';
const TARGET_ASSETS = new Set(['BTC','ETH','WLD']);
const TARGET_CONTRACTS = new Set([...TARGET_ASSETS].map(asset => asset + '-USDT-SWAP'));
const MIN_TURNOVER_USD = Number(process.env.HSCAN_MIN_TURNOVER_USD || 0);
const MAX_SCAN = 3;
const ENRICH_LIMIT = 3;
const CONCURRENCY = 1;
const ACTIVE_STATES = ['candidate','confirmed','heating','mature','cooling','reactivated'];
const nowIso = () => new Date().toISOString();

function okxUrl(path) { return /^https?:\/\//i.test(path) ? path : OKX + path; }
async function getJson(url) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt++) {
    let response;
    try {
      response = await fetch(okxUrl(url), { headers: { Accept: 'application/json', 'User-Agent': 'TIDELINE-HScan-3Asset/1.1' }, signal: AbortSignal.timeout(15000) });
    } catch (error) {
      lastError = error;
      if (attempt === 4) throw error;
      await sleep(500 * (attempt + 1));
      continue;
    }
    if (response.status === 429 || response.status >= 500) {
      const retryAfter = Number(response.headers.get('retry-after')) * 1000;
      lastError = new Error('OKX ' + response.status + ' rate/server limit');
      if (attempt === 4) throw lastError;
      await sleep(Math.max(Number.isFinite(retryAfter) ? retryAfter : 0, 700 * (2 ** attempt)));
      continue;
    }
    const body = await response.json();
    if (!response.ok || body.code !== '0' || !Array.isArray(body.data)) throw new Error('OKX ' + response.status + ' ' + (body.msg || body.code || 'invalid response'));
    return body.data;
  }
  throw lastError || new Error('OKX request failed');
}
async function db(table, query = '', options = {}) {
  const response = await fetch(SUPABASE + '/rest/v1/' + table + (query ? '?' + query : ''), {
    method: options.method || 'GET',
    headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, Accept: 'application/json', 'Content-Type': 'application/json', Prefer: options.prefer || 'return=representation' },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(20000)
  });
  const text = await response.text();
  if (!response.ok) throw new Error('Supabase ' + table + ' HTTP ' + response.status + ': ' + text.slice(0, 400));
  return text ? JSON.parse(text) : [];
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length); let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) { const i = cursor++; if (i >= items.length) return; try { out[i] = await fn(items[i], i); } catch (error) { out[i] = { error: String(error.message || error) }; } await sleep(150); }
  }));
  return out;
}
const pct = (a,b) => Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? (a / b - 1) * 100 : null;
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
function analyzeCandles(rows) {
  const bars = rows.slice().reverse().filter(x => String(x[8] ?? '1') === '1').map(x => ({ ts:Number(x[0]), close:num(x[4]), volume:num(x[5]) })).filter(x => x.close > 0 && x.volume >= 0);
  if (bars.length < 20) return null;
  const last = bars.at(-1), p1 = bars.at(-2), p4 = bars.at(-5), p16 = bars.at(-17);
  const base = bars.slice(-21,-1).map(x=>x.volume).sort((a,b)=>a-b);
  const median = base.length ? base[Math.floor(base.length/2)] : 0;
  return { candleAt:new Date(last.ts).toISOString(), return15mPct:pct(last.close,p1.close), return1hPct:pct(last.close,p4.close), return4hPct:pct(last.close,p16.close), volumeRatio:median>0?last.volume/median:null };
}
function directionalScores(x) {
  const r1=x.return1hPct||0, r4=x.return4hPct||0, oi=x.oiChangePct||0, perp=x.perpFlowUsd||0, spot=x.spotFlowUsd||0;
  const score=dir=>{
    const trend=(Math.sign(r1)===dir?18:0)+(Math.sign(r4)===dir?17:0);
    const participation=oi>0.15&&Math.sign(r1)===dir?20:oi< -0.15?4:8;
    const flow=(Math.sign(perp)===dir?12:0)+(Math.sign(spot)===dir?12:0);
    const crowdPenalty=dir===1?((x.fundingRate>0.001?8:0)+(x.longShortRatio>2?5:0)):((x.fundingRate< -0.001?8:0)+(x.longShortRatio>0&&x.longShortRatio<0.5?5:0));
    return Math.max(0,Math.min(100,trend+participation+flow-crowdPenalty));
  };
  return {longScore:score(1),shortScore:score(-1)};
}
function transition(previous,heat,hits) {
  if(!previous) return hits>=2?'confirmed':'candidate';
  if(hits<2) return 'candidate';
  if(heat>=80&&heat>=Number(previous.current_heat||0)-3) return 'mature';
  if(heat>Number(previous.current_heat||0)+4) return 'heating';
  if(heat<Number(previous.peak_heat||0)-12) return 'cooling';
  return 'confirmed';
}
function makeEvent(wave,type,state,price,heat,at,details={}) {
  return {event_key:wave.wave_key+':'+type+':'+Math.floor(Date.parse(at)/1000),wave_id:wave.id||null,inst_id:wave.inst_id,asset:wave.asset,direction:wave.direction,wave_no:wave.wave_no,event_type:type,state,occurred_at:at,price,heat_score:heat,details};
}
async function run() {
  if(!SUPABASE||!KEY) throw new Error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY');
  const started=Date.now(), at=new Date(started).toISOString(), scanId=String(started);
  const [instruments,tickers,priorInstruments,priorWaves]=await Promise.all([
    getJson('/api/v5/public/instruments?instType=SWAP'),
    getJson('/api/v5/market/tickers?instType=SWAP'),
    db('hscan_radar_instruments','select=inst_id,oi_usd,oi_change_pct,funding_rate,long_short_ratio,spot_flow_usd,perp_flow_usd,last_seen_at&limit=5000'),
    db('hscan_radar_waves','select=*&order=wave_no.desc&limit=5000')
  ]);
  const tickerMap=new Map(tickers.map(t=>[t.instId,t]));
  const liveUniverse=instruments.filter(i=>i.state==='live'&&i.settleCcy==='USDT'&&TARGET_CONTRACTS.has(i.instId));
  const eligible=liveUniverse.map(i=>{
    const t=tickerMap.get(i.instId); if(!t)return null;
    const last=num(t.last),baseVol=num(t.volCcy24h),turnover=last&&baseVol?last*baseVol:0;
    return {instId:i.instId,asset:i.baseCcy||i.ctValCcy||i.instId.split('-')[0],lastPrice:last,quoteTurnoverUsd:turnover,high24h:num(t.high24h),low24h:num(t.low24h),ctVal:num(i.ctVal),ctValCcy:i.ctValCcy,ctMult:num(i.ctMult)||1};
  }).filter(x=>x&&x.lastPrice>0&&x.quoteTurnoverUsd>=MIN_TURNOVER_USD);
  if(eligible.length!==3) throw new Error('Target contract guard failed: expected BTC/ETH/WLD USDT swaps, got '+eligible.map(x=>x.instId).join(','));
  const priorMap=new Map(priorInstruments.map(x=>[x.inst_id,x]));
  const enriched=await mapLimit(eligible,CONCURRENCY,async item=>{
    const [candles,oiRows,fundingRows]=await Promise.all([
      getJson('/api/v5/market/candles?instId='+encodeURIComponent(item.instId)+'&bar=15m&limit=80'),
      getJson('/api/v5/public/open-interest?instType=SWAP&instId='+encodeURIComponent(item.instId)),
      getJson('/api/v5/public/funding-rate?instId='+encodeURIComponent(item.instId))
    ]);
    const candle=analyzeCandles(candles); if(!candle)throw new Error('insufficient confirmed candles');
    const oi=oiRows[0],funding=fundingRows[0],prior=priorMap.get(item.instId),oiUsd=num(oi?.oiUsd);
    return {...item,...candle,oiUsd,oiChangePct:prior?.oi_usd>0&&oiUsd>0?pct(oiUsd,Number(prior.oi_usd)):null,fundingRate:num(funding?.fundingRate),longShortRatio:null,spotFlowUsd:null,perpFlowUsd:null,dataQuality:oiUsd!==null&&num(funding?.fundingRate)!==null?'partial':'estimated'};
  });
  const valid=enriched.filter(x=>!x.error);
  const flowResults=await mapLimit(valid,1,async item=>{
    const ccy=item.asset;
    const [ratioRows,spotRows,flowRows]=await Promise.all([
      getJson('/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy='+encodeURIComponent(ccy)+'&period=5m'),
      getJson('/api/v5/rubik/stat/taker-volume?ccy='+encodeURIComponent(ccy)+'&instType=SPOT&period=5m'),
      getJson('/api/v5/rubik/stat/taker-volume-contract?instId='+encodeURIComponent(item.instId)+'&unit=0&period=5m')
    ]);
    const ratio=ratioRows[0],sf=spotRows[0],pf=flowRows[0];
    const buy=row=>num(Array.isArray(row)?row[2]:(row?.buyVol??row?.buy));
    const sell=row=>num(Array.isArray(row)?row[1]:(row?.sellVol??row?.sell));
    return {instId:item.instId,longShortRatio:num(Array.isArray(ratio)?ratio[1]:(ratio?.ratio??ratio?.longShortRatio)),spotFlowUsd:buy(sf)!==null&&sell(sf)!==null?(buy(sf)-sell(sf))*item.lastPrice:null,perpFlowUsd:buy(pf)!==null&&sell(pf)!==null?(buy(pf)-sell(pf))*item.lastPrice:null};
  });
  const flowMap=new Map(flowResults.filter(x=>!x.error).map(x=>[x.instId,x]));
  for(const x of valid){const f=flowMap.get(x.instId);if(f){Object.assign(x,f);x.dataQuality=x.oiUsd!==null&&x.fundingRate!==null&&f.longShortRatio!==null&&f.spotFlowUsd!==null&&f.perpFlowUsd!==null?'complete':'partial';}}
  const scored=valid.map(x=>{const s=directionalScores(x);const direction=s.longScore>=60&&s.longScore>s.shortScore?'long':s.shortScore>=60&&s.shortScore>s.longScore?'short':null;const directionScore=direction==='long'?s.longScore:direction==='short'?s.shortScore:Math.max(s.longScore,s.shortScore);const activityScore=Math.min(100,Math.abs(x.return1hPct||0)*20+Math.abs(x.return4hPct||0)*8+(x.volumeRatio||0)*4);return {...x,...s,direction,activityScore:Number(activityScore.toFixed(2)),heatScore:Number((activityScore*.55+directionScore*.45).toFixed(2))};});
  const snapshots=scored.map(x=>({snapshot_key:x.instId+':'+scanId,inst_id:x.instId,asset:x.asset,observed_at:at,last_price:x.lastPrice,quote_turnover_usd:x.quoteTurnoverUsd,return_15m_pct:x.return15mPct,return_1h_pct:x.return1hPct,return_4h_pct:x.return4hPct,volume_ratio:x.volumeRatio,oi_usd:x.oiUsd,oi_change_pct:x.oiChangePct,funding_rate:x.fundingRate,long_short_ratio:x.longShortRatio,spot_flow_usd:x.spotFlowUsd,perp_flow_usd:x.perpFlowUsd,long_score:x.longScore,short_score:x.shortScore,activity_score:x.activityScore,heat_score:x.heatScore,data_quality:x.dataQuality,features:{version:VERSION,candle_at:x.candleAt,allowed_assets:['BTC','ETH','WLD']}}));
  const instrumentRows=scored.map(x=>({inst_id:x.instId,asset:x.asset,state:'live',quote_turnover_usd:x.quoteTurnoverUsd,last_price:x.lastPrice,oi_usd:x.oiUsd,oi_change_pct:x.oiChangePct,funding_rate:x.fundingRate,long_short_ratio:x.longShortRatio,spot_flow_usd:x.spotFlowUsd,perp_flow_usd:x.perpFlowUsd,last_seen_at:at,last_scanned_at:at,metadata:{version:VERSION,data_quality:x.dataQuality,scope:'BTC ETH WLD only'}}));
  await db('hscan_radar_snapshots','on_conflict=snapshot_key',{method:'POST',body:snapshots,prefer:'resolution=merge-duplicates,return=minimal'});
  await db('hscan_radar_instruments','on_conflict=inst_id',{method:'POST',body:instrumentRows,prefer:'resolution=merge-duplicates,return=minimal'});
  const waveMap=new Map(priorWaves.map(w=>[w.inst_id+'|'+w.direction,w]));
  const currentPairs=new Set(),waveWrites=[],events=[];
  const candidates=scored.filter(x=>x.direction&&x.activityScore>=55&&x.heatScore>=60);
  for(const x of candidates){
    const pair=x.instId+'|'+x.direction;currentPairs.add(pair);
    const prior=waveMap.get(pair),stale=prior&&['out_of_radar','dormant'].includes(prior.state);
    const staleHours=prior?.out_of_radar_at?(Date.now()-Date.parse(prior.out_of_radar_at))/3600000:0;
    const fresh=!prior||(stale&&staleHours>=4),waveNo=fresh?(prior?Number(prior.wave_no)+1:1):Number(prior.wave_no);
    const wave={wave_key:x.instId+':'+x.direction+':W'+waveNo,inst_id:x.instId,asset:x.asset,direction:x.direction,wave_no:waveNo,state:stale?'reactivated':transition(fresh?null:prior,x.heatScore,fresh?1:Number(prior?.consecutive_hits||0)+1),first_seen_at:fresh?at:prior.first_seen_at,last_seen_at:at,out_of_radar_at:null,start_price:fresh?x.lastPrice:prior.start_price,current_price:x.lastPrice,peak_heat:Math.max(fresh?0:Number(prior?.peak_heat||0),x.heatScore),current_heat:x.heatScore,consecutive_hits:fresh?1:Number(prior?.consecutive_hits||0)+1,consecutive_misses:0,last_event_at:at,metrics:{version:VERSION,activity_score:x.activityScore,direction_score:x.direction==='long'?x.longScore:x.shortScore,return_1h_pct:x.return1hPct,return_4h_pct:x.return4hPct,oi_change_pct:x.oiChangePct,funding_rate:x.fundingRate,long_short_ratio:x.longShortRatio,turnover_usd:x.quoteTurnoverUsd,data_quality:x.dataQuality}};
    const old=prior&& !fresh?prior:null;
    if(old)wave.id=old.id;
    waveWrites.push(wave);
    if(fresh)events.push(makeEvent(wave,'wave_started',wave.state,x.lastPrice,x.heatScore,at,{wave_no:waveNo}));
    else if(wave.state!==old.state)events.push(makeEvent({...wave,id:old.id},'state_changed',wave.state,x.lastPrice,x.heatScore,at,{from:old.state,to:wave.state}));
  }
  for(const prior of priorWaves.filter(w=>TARGET_CONTRACTS.has(w.inst_id)&&ACTIVE_STATES.includes(w.state))){
    if(currentPairs.has(prior.inst_id+'|'+prior.direction))continue;
    const misses=Number(prior.consecutive_misses||0)+1,state=misses>=3?'out_of_radar':prior.state;
    const patch={...prior,state,consecutive_hits:0,consecutive_misses:misses,out_of_radar_at:state==='out_of_radar'?(prior.out_of_radar_at||at):null,last_event_at:state!==prior.state?at:prior.last_event_at,updated_at:at};
    waveWrites.push(patch);
    if(state!==prior.state)events.push(makeEvent(prior,'wave_out_of_radar',state,Number(prior.current_price),Number(prior.current_heat),at,{misses}));
  }
  const normalize=w=>({wave_key:w.wave_key,inst_id:w.inst_id,asset:w.asset,direction:w.direction,wave_no:w.wave_no,state:w.state,first_seen_at:w.first_seen_at,last_seen_at:w.last_seen_at,out_of_radar_at:w.out_of_radar_at??null,start_price:w.start_price,current_price:w.current_price,peak_heat:w.peak_heat,current_heat:w.current_heat,consecutive_hits:w.consecutive_hits,consecutive_misses:w.consecutive_misses,last_event_at:w.last_event_at??null,metrics:w.metrics||{},updated_at:at});
  const updates=waveWrites.filter(w=>w.id).map(w=>({...normalize(w),id:w.id})),inserts=waveWrites.filter(w=>!w.id).map(normalize);
  if(updates.length)await db('hscan_radar_waves','on_conflict=wave_key',{method:'POST',body:updates,prefer:'resolution=merge-duplicates,return=minimal'});
  if(inserts.length)await db('hscan_radar_waves','on_conflict=wave_key',{method:'POST',body:inserts,prefer:'resolution=merge-duplicates,return=minimal'});
  if(events.length){const persisted=await db('hscan_radar_waves','select=id,wave_key&order=updated_at.desc&limit=5000');const ids=new Map(persisted.map(w=>[w.wave_key,w.id]));const rows=events.map(e=>({...e,wave_id:e.wave_id||ids.get(e.inst_id+':'+e.direction+':W'+e.wave_no)})).filter(e=>e.wave_id);if(rows.length)await db('hscan_radar_wave_events','on_conflict=event_key',{method:'POST',body:rows,prefer:'resolution=ignore-duplicates,return=minimal'});}
  const run={run_key:'hscan-radar:'+scanId,started_at:new Date(started).toISOString(),completed_at:nowIso(),universe_count:3,liquid_count:eligible.length,scanned_count:valid.length,candidate_count:candidates.length,confirmed_count:waveWrites.filter(w=>currentPairs.has(w.inst_id+'|'+w.direction)&&Number(w.consecutive_hits)>=2).length,errors:{failed_instruments:enriched.filter(x=>x.error).length},metadata:{version:VERSION,allowed_assets:['BTC','ETH','WLD'],max_scan:3,enrich_limit:3,flow_enriched:flowMap.size,real_orders:false,discovery:'fixed BTC/ETH/WLD USDT perpetual contracts only'}};
  await db('hscan_radar_scan_runs','on_conflict=run_key',{method:'POST',body:run,prefer:'resolution=merge-duplicates,return=minimal'});
  console.log(JSON.stringify({version:VERSION,allowed_assets:[...TARGET_ASSETS],scanned:valid.map(x=>x.instId),candidates:candidates.length,flowEnriched:flowMap.size,durationMs:Date.now()-started,errors:enriched.filter(x=>x.error)}));
}
function test(){
  if([...TARGET_CONTRACTS].join(',')!=='BTC-USDT-SWAP,ETH-USDT-SWAP,WLD-USDT-SWAP')throw new Error('asset allowlist failed');
  if(!TARGET_CONTRACTS.has('BTC-USDT-SWAP')||TARGET_CONTRACTS.has('SOL-USDT-SWAP'))throw new Error('universe isolation failed');
  const c=analyzeCandles(Array.from({length:30},(_,i)=>[String(1000+i*900000),'1','1','1',''+(100+i),'10','10','10','1']));
  if(!c||c.return1hPct===null)throw new Error('candle replay failed');
  const long=directionalScores({return1hPct:2,return4hPct:4,oiChangePct:1,perpFlowUsd:100,spotFlowUsd:100,fundingRate:0,longShortRatio:1});
  const short=directionalScores({return1hPct:-2,return4hPct:-4,oiChangePct:1,perpFlowUsd:-100,spotFlowUsd:-100,fundingRate:0,longShortRatio:1});
  if(long.longScore<=long.shortScore||short.shortScore<=short.longScore)throw new Error('direction score failed');
  if(transition(null,70,1)!=='candidate'||transition(null,70,2)!=='confirmed')throw new Error('confirmation failed');
  console.log('HScan BTC/ETH/WLD scope tests passed.');
}
if(process.env.HSCAN_RADAR_TEST==='1')test();else run().catch(error=>{console.error(error);process.exitCode=1;});
