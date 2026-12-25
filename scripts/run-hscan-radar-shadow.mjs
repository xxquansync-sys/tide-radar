import { setTimeout as sleep } from 'node:timers/promises';

const OKX = 'https://www.okx.com';
const SUPABASE = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const VERSION = 'hscan-radar-shadow-v1.0';
const MIN_TURNOVER_USD = Number(process.env.HSCAN_MIN_TURNOVER_USD || 5_000_000);
const MAX_SCAN = Number(process.env.HSCAN_MAX_SCAN || 100);
const ENRICH_LIMIT = Number(process.env.HSCAN_ENRICH_LIMIT || 35);
const CONCURRENCY = Math.max(1, Math.min(2, Number(process.env.HSCAN_CONCURRENCY || 1)));
const ACTIVE_STATES = ['candidate','confirmed','heating','mature','cooling','reactivated'];
const nowIso = () => new Date().toISOString();

function okxUrl(path) { return /^https?:\/\//i.test(path) ? path : OKX + path; }
async function getJson(url) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt++) {
    let response;
    try {
      response = await fetch(okxUrl(url), { headers: { Accept: 'application/json', 'User-Agent': 'TIDELINE-HScan-Radar/1.0' }, signal: AbortSignal.timeout(15000) });
    } catch (error) {
      lastError = error;
      if (attempt === 4) throw error;
      await sleep(500 * (attempt + 1));
      continue;
    }
    if (response.status === 429 || response.status >= 500) {
      const retryAfter = Number(response.headers.get('retry-after')) * 1000;
      const backoff = Math.max(Number.isFinite(retryAfter) ? retryAfter : 0, 700 * (2 ** attempt));
      lastError = new Error('OKX ' + response.status + ' rate/server limit');
      if (attempt === 4) throw lastError;
      await sleep(backoff);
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
function percentileRanks(values) {
  const sorted = values.filter(Number.isFinite).slice().sort((a,b)=>a-b);
  return values.map(v => { if (!Number.isFinite(v) || !sorted.length) return 0; let i=0; while(i<sorted.length && sorted[i]<=v)i++; return sorted.length<=1?50:(i-1)/(sorted.length-1)*100; });
}
function flowParts(row) {
  if (Array.isArray(row)) return { sell: num(row[1]), buy: num(row[2]) };
  return { sell: num(row?.sellVol ?? row?.sell), buy: num(row?.buyVol ?? row?.buy) };
}
function analyzeCandles(rows) {
  const bars = rows.slice().reverse().filter(x => String(x[8] ?? '1') === '1').map(x => ({ ts:Number(x[0]), close:num(x[4]), volume:num(x[5]) })).filter(x => x.close > 0 && x.volume >= 0);
  if (bars.length < 20) return null;
  const last = bars.at(-1), p1 = bars.at(-2), p4 = bars.at(-5), p16 = bars.at(-17);
  const base = bars.slice(-21,-1).map(x=>x.volume).sort((a,b)=>a-b);
  const median = base.length ? base[Math.floor(base.length/2)] : 0;
  return { candleAt:new Date(last.ts).toISOString(), return15mPct:pct(last.close,p1.close), return1hPct:pct(last.close,p4.close), return4hPct:pct(last.close,p16.close), volumeRatio:median>0?last.volume/median:null, lastVolume:last.volume };
}
function directionalScores(x) {
  const r1 = x.return1hPct || 0, r4 = x.return4hPct || 0, oi = x.oiChangePct || 0;
  const perp = x.perpFlowUsd || 0, spot = x.spotFlowUsd || 0;
  const signScore = (dir) => {
    const trend = (Math.sign(r1)===dir?18:0) + (Math.sign(r4)===dir?17:0);
    const participation = oi > 0.15 && Math.sign(r1)===dir ? 20 : oi < -0.15 ? 4 : 8;
    const flow = (Math.sign(perp)===dir?12:0) + (Math.sign(spot)===dir?12:0);
    const crowdPenalty = dir===1 ? (x.fundingRate>0.001?8:0) + (x.longShortRatio>2?5:0) : (x.fundingRate < -0.001?8:0) + (x.longShortRatio>0 && x.longShortRatio<0.5?5:0);
    return Math.max(0, Math.min(100, trend+participation+flow-crowdPenalty));
  };
  return { longScore:signScore(1), shortScore:signScore(-1) };
}
function scoreUniverse(rows) {
  const turnoverRank = percentileRanks(rows.map(x=>Math.log10(Math.max(1,x.quoteTurnoverUsd))));
  const momentumRank = percentileRanks(rows.map(x=>Math.abs(x.return1hPct||0)));
  const oiRank = percentileRanks(rows.map(x=>Math.abs(x.oiChangePct||0)));
  const volumeRank = percentileRanks(rows.map(x=>Math.min(10,x.volumeRatio||0)));
  return rows.map((x,i)=>{
    const activityScore = 0.35*turnoverRank[i] + 0.25*momentumRank[i] + 0.20*oiRank[i] + 0.20*volumeRank[i];
    const scores = directionalScores(x);
    const direction = scores.longScore >= 60 && scores.longScore > scores.shortScore ? 'long' : scores.shortScore >= 60 && scores.shortScore > scores.longScore ? 'short' : null;
    const directionScore = direction==='long'?scores.longScore:direction==='short'?scores.shortScore:Math.max(scores.longScore,scores.shortScore);
    const heatScore = 0.55*activityScore + 0.45*directionScore;
    return { ...x, ...scores, direction, activityScore:Number(activityScore.toFixed(2)), heatScore:Number(heatScore.toFixed(2)) };
  });
}
function transition(previous, heat, hits, now) {
  if (!previous) return hits >= 2 ? 'confirmed' : 'candidate';
  if (hits < 2) return 'candidate';
  if (heat >= 80 && heat >= Number(previous.current_heat||0)-3) return 'mature';
  if (heat > Number(previous.current_heat||0)+4) return 'heating';
  if (heat < Number(previous.peak_heat||0)-12) return 'cooling';
  return 'confirmed';
}
function isConfirmedWave(wave) { return Number(wave?.consecutive_hits || 0) >= 2; }
function makeWaveEvent(wave, type, state, price, heat, at, details={}) {
  return { event_key: wave.wave_key + ':' + type + ':' + Math.floor(Date.parse(at)/1000), wave_id:wave.id, inst_id:wave.inst_id, asset:wave.asset, direction:wave.direction, wave_no:wave.wave_no, event_type:type, state, occurred_at:at, price, heat_score:heat, details };
}
async function run() {
  if (!SUPABASE || !KEY) throw new Error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY');
  const started = Date.now(), at = new Date(started).toISOString(), scanId = String(started);
  const [instruments, tickers, priorInstruments, priorWaves] = await Promise.all([
    getJson('/api/v5/public/instruments?instType=SWAP'),
    getJson('/api/v5/market/tickers?instType=SWAP'),
    db('hscan_radar_instruments','select=inst_id,oi_usd,oi_change_pct,funding_rate,long_short_ratio,spot_flow_usd,perp_flow_usd,last_seen_at&limit=5000'),
    db('hscan_radar_waves','select=*&order=wave_no.desc&limit=5000')
  ]);
  const tickerMap = new Map(tickers.map(t=>[t.instId,t]));
  const liveUniverse = instruments.filter(i=>i.state==='live' && i.settleCcy==='USDT' && i.instId.endsWith('-USDT-SWAP'));
  const eligible = liveUniverse.map(i=>{
    const t=tickerMap.get(i.instId); if(!t) return null;
    const last=num(t.last), baseVol=num(t.volCcy24h), quoteTurnover=last&&baseVol?last*baseVol:0;
    return { instId:i.instId, asset:i.ctValCcy||i.baseCcy||i.instId.split('-')[0], state:i.state, lastPrice:last, change24hPct:pct(last,num(t.open24h)), quoteTurnoverUsd:quoteTurnover, high24h:num(t.high24h), low24h:num(t.low24h), ctVal:num(i.ctVal), ctValCcy:i.ctValCcy, ctMult:num(i.ctMult)||1 };
  }).filter(x=>x && x.lastPrice>0 && x.quoteTurnoverUsd>=MIN_TURNOVER_USD).sort((a,b)=>b.quoteTurnoverUsd-a.quoteTurnoverUsd);
  const selected = eligible.slice(0,MAX_SCAN);
  const priorMap = new Map(priorInstruments.map(x=>[x.inst_id,x]));
  const enriched = await mapLimit(selected, CONCURRENCY, async item=>{
    const [candles, oiRows, fundingRows] = await Promise.all([
      getJson('/api/v5/market/candles?instId='+encodeURIComponent(item.instId)+'&bar=15m&limit=80'),
      getJson('/api/v5/public/open-interest?instType=SWAP&instId='+encodeURIComponent(item.instId)),
      getJson('/api/v5/public/funding-rate?instId='+encodeURIComponent(item.instId))
    ]);
    const candle = analyzeCandles(candles); if(!candle) throw new Error('insufficient confirmed candles');
    const oi = oiRows[0], funding = fundingRows[0], prior=priorMap.get(item.instId);
    const oiUsd=num(oi?.oiUsd), oiChangePct=prior?.oi_usd>0 && oiUsd>0 ? pct(oiUsd,Number(prior.oi_usd)) : null;
    return { ...item, ...candle, oiUsd, oiChangePct, fundingRate:num(funding?.fundingRate), longShortRatio:null, spotFlowUsd:null, perpFlowUsd:null, dataQuality:oiUsd!==null&&num(funding?.fundingRate)!==null?'partial':'estimated' };
  });
  const valid = enriched.filter(x=>!x.error);
  const flowTargets = valid.slice(0,Math.min(ENRICH_LIMIT,valid.length));
  const flowResults = await mapLimit(flowTargets, CONCURRENCY, async item=>{
    const ccy=item.asset;
    const [ratioRows, spotRows, flowRows] = await Promise.all([
      getJson('/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy='+encodeURIComponent(ccy)+'&period=5m'),
      getJson('/api/v5/rubik/stat/taker-volume?ccy='+encodeURIComponent(ccy)+'&instType=SPOT&period=5m'),
      getJson('/api/v5/rubik/stat/taker-volume-contract?instId='+encodeURIComponent(item.instId)+'&unit=0&period=5m')
    ]);
    const ratioRow=ratioRows[0], spotFlow=flowParts(spotRows[0]), perpFlow=flowParts(flowRows[0]);
    const px=item.lastPrice;
    return { instId:item.instId, longShortRatio:num(Array.isArray(ratioRow)?ratioRow[1]:(ratioRow?.ratio??ratioRow?.longShortRatio)), spotFlowUsd:spotFlow.buy!==null&&spotFlow.sell!==null?(spotFlow.buy-spotFlow.sell)*px:null, perpFlowUsd:perpFlow.buy!==null&&perpFlow.sell!==null?(perpFlow.buy-perpFlow.sell)*px:null };
  });
  const flowMap=new Map(flowResults.filter(x=>!x.error).map(x=>[x.instId,x]));
  for(const item of valid){const f=flowMap.get(item.instId);if(f){item.longShortRatio=f.longShortRatio;item.spotFlowUsd=f.spotFlowUsd;item.perpFlowUsd=f.perpFlowUsd;item.dataQuality=item.oiUsd!==null&&item.fundingRate!==null&&f.longShortRatio!==null&&f.spotFlowUsd!==null&&f.perpFlowUsd!==null?'complete':'partial';}}
  const scored=scoreUniverse(valid);
  const snapshotRows=scored.map(x=>({snapshot_key:x.instId+':'+scanId,inst_id:x.instId,asset:x.asset,observed_at:at,last_price:x.lastPrice,change_24h_pct:x.change24hPct,quote_turnover_usd:x.quoteTurnoverUsd,return_15m_pct:x.return15mPct,return_1h_pct:x.return1hPct,return_4h_pct:x.return4hPct,volume_ratio:x.volumeRatio,oi_usd:x.oiUsd,oi_change_pct:x.oiChangePct,funding_rate:x.fundingRate,long_short_ratio:x.longShortRatio,spot_flow_usd:x.spotFlowUsd,perp_flow_usd:x.perpFlowUsd,long_score:x.longScore,short_score:x.shortScore,activity_score:x.activityScore,heat_score:x.heatScore,data_quality:x.dataQuality,features:{version:VERSION,direction:x.direction,candle_at:x.candleAt,turnover_method:'OKX volCcy24h * last (estimated USD notional)',high24h:x.high24h,low24h:x.low24h}}));
  const instrumentRows=scored.map(x=>({inst_id:x.instId,asset:x.asset,state:'live',quote_turnover_usd:x.quoteTurnoverUsd,last_price:x.lastPrice,change_24h_pct:x.change24hPct,oi_usd:x.oiUsd,oi_change_pct:x.oiChangePct,funding_rate:x.fundingRate,long_short_ratio:x.longShortRatio,spot_flow_usd:x.spotFlowUsd,perp_flow_usd:x.perpFlowUsd,last_seen_at:at,last_scanned_at:at,metadata:{version:VERSION,data_quality:x.dataQuality,turnover_method:'volCcy24h*last'}}));
  if(snapshotRows.length) await db('hscan_radar_snapshots','on_conflict=snapshot_key',{method:'POST',body:snapshotRows,prefer:'resolution=merge-duplicates,return=minimal'});
  if(instrumentRows.length) await db('hscan_radar_instruments','on_conflict=inst_id',{method:'POST',body:instrumentRows,prefer:'resolution=merge-duplicates,return=minimal'});
  const waveMap=new Map(priorWaves.map(w=>[w.inst_id+'|'+w.direction,w]));
  const currentPairs=new Set(), waveWrites=[], events=[];
  const candidates=scored.filter(x=>x.direction && x.activityScore>=55 && x.heatScore>=60);
  for(const x of candidates){
    const pair=x.instId+'|'+x.direction; currentPairs.add(pair);
    const prior=waveMap.get(pair);
    const stale=prior && ['out_of_radar','dormant'].includes(prior.state);
    const staleHours=prior?.out_of_radar_at ? (Date.now()-Date.parse(prior.out_of_radar_at))/3600000 : 0;
    const newWave=!prior || (stale && staleHours>=4);
    const waveNo=newWave?(prior?Number(prior.wave_no)+1:1):Number(prior.wave_no);
    const waveKey=x.instId+':'+x.direction+':W'+waveNo;
    const hits=newWave?1:(stale?Number(prior.consecutive_hits||0)+1:Number(prior.consecutive_hits||0)+1);
    const previous=newWave?null:prior;
    const state=stale&&!newWave?'reactivated':transition(previous,x.heatScore,hits,at);
    const wave={id:newWave?undefined:prior?.id,wave_key:waveKey,inst_id:x.instId,asset:x.asset,direction:x.direction,wave_no:waveNo,state,first_seen_at:newWave?at:prior.first_seen_at,last_seen_at:at,out_of_radar_at:null,start_price:newWave?x.lastPrice:prior.start_price,current_price:x.lastPrice,peak_heat:Math.max(newWave?0:Number(prior?.peak_heat||0),x.heatScore),current_heat:x.heatScore,consecutive_hits:hits,consecutive_misses:0,last_event_at:at,metrics:{version:VERSION,activity_score:x.activityScore,direction_score:x.direction==='long'?x.longScore:x.shortScore,return_1h_pct:x.return1hPct,return_4h_pct:x.return4hPct,oi_change_pct:x.oiChangePct,funding_rate:x.fundingRate,long_short_ratio:x.longShortRatio,turnover_usd:x.quoteTurnoverUsd,data_quality:x.dataQuality}};
    waveWrites.push(wave);
    if(newWave) events.push(makeWaveEvent({...wave,id:newWave?null:prior?.id},'wave_started',state,x.lastPrice,x.heatScore,at,{wave_no:waveNo}));
    else if(state!==prior.state) events.push(makeWaveEvent({...wave,id:prior.id},state==='reactivated'?'wave_reactivated':'state_changed',state,x.lastPrice,x.heatScore,at,{from:prior.state,to:state}));
  }
  const waveByKey=new Map(priorWaves.map(w=>[w.wave_key,w]));
  for(const prior of priorWaves.filter(w=>ACTIVE_STATES.includes(w.state))){
    const pair=prior.inst_id+'|'+prior.direction;
    if(currentPairs.has(pair)) continue;
    const misses=Number(prior.consecutive_misses||0)+1;
    const state=misses>=3?'out_of_radar':prior.state;
    const patch={...prior,state,consecutive_hits:0,consecutive_misses:misses,out_of_radar_at:state==='out_of_radar'?(prior.out_of_radar_at||at):null,last_event_at:state!==prior.state?at:prior.last_event_at,updated_at:at};
    waveWrites.push(patch);
    if(state!==prior.state) events.push(makeWaveEvent(prior,'wave_out_of_radar',state,Number(prior.current_price),Number(prior.current_heat),at,{misses}));
  }
  const normalizeWave = w => ({
    wave_key:w.wave_key, inst_id:w.inst_id, asset:w.asset, direction:w.direction, wave_no:w.wave_no,
    state:w.state, first_seen_at:w.first_seen_at, last_seen_at:w.last_seen_at,
    out_of_radar_at:w.out_of_radar_at ?? null, start_price:w.start_price, current_price:w.current_price,
    peak_heat:w.peak_heat, current_heat:w.current_heat, consecutive_hits:w.consecutive_hits,
    consecutive_misses:w.consecutive_misses, last_event_at:w.last_event_at ?? null,
    metrics:w.metrics || {}, updated_at:at
  });
  const waveUpdates=waveWrites.filter(w=>w.id).map(w=>({...normalizeWave(w),id:w.id}));
  const waveInserts=waveWrites.filter(w=>!w.id).map(normalizeWave);
  if(waveUpdates.length) await db('hscan_radar_waves','on_conflict=wave_key',{method:'POST',body:waveUpdates,prefer:'resolution=merge-duplicates,return=minimal'});
  if(waveInserts.length) await db('hscan_radar_waves','on_conflict=wave_key',{method:'POST',body:waveInserts,prefer:'resolution=merge-duplicates,return=minimal'});
  if(events.length){const persisted=await db('hscan_radar_waves','select=id,wave_key&order=updated_at.desc&limit=5000');const ids=new Map(persisted.map(w=>[w.wave_key,w.id]));const eventRows=events.map(e=>({...e,wave_id:e.wave_id||ids.get(e.inst_id+':'+e.direction+':W'+e.wave_no)})).filter(e=>e.wave_id);if(eventRows.length)await db('hscan_radar_wave_events','on_conflict=event_key',{method:'POST',body:eventRows,prefer:'resolution=ignore-duplicates,return=minimal'});}
  const run={run_key:'hscan-radar:'+scanId,started_at:new Date(started).toISOString(),completed_at:nowIso(),universe_count:liveUniverse.length,liquid_count:eligible.length,scanned_count:valid.length,candidate_count:candidates.length,confirmed_count:waveWrites.filter(w=>currentPairs.has(w.inst_id+'|'+w.direction)&&isConfirmedWave(w)).length,errors:{failed_instruments:enriched.filter(x=>x.error).length},metadata:{version:VERSION,min_turnover_usd:MIN_TURNOVER_USD,max_scan:MAX_SCAN,enrich_limit:ENRICH_LIMIT,flow_enriched:flowMap.size,real_orders:false,discovery:'all live USDT perpetual tickers; ranked liquid subset analyzed'}};
  await db('hscan_radar_scan_runs','on_conflict=run_key',{method:'POST',body:run,prefer:'resolution=merge-duplicates,return=minimal'});
  console.log(JSON.stringify({version:VERSION,universe:eligible.length,scanned:valid.length,candidates:candidates.length,flowEnriched:flowMap.size,wavesWritten:waveWrites.length,events:events.length,durationMs:Date.now()-started,errors:enriched.filter(x=>x.error).slice(0,10)}));
}
function test(){
  if(okxUrl('/api/v5/public/instruments?instType=SWAP')!==OKX+'/api/v5/public/instruments?instType=SWAP') throw new Error('OKX absolute URL construction failed');
  const values=percentileRanks([1,2,3,4]); if(values[0]!==0||values[3]!==100) throw new Error('percentile ranks failed');
  const flow=flowParts(['1760000000000','2','5']); if(flow.sell!==2||flow.buy!==5) throw new Error('taker flow parsing failed');
  const waveFixture={wave_key:'TEST:long:W1',id:'test-id',inst_id:'TEST-USDT-SWAP',asset:'TEST',direction:'long',wave_no:1};
  const e1=makeWaveEvent(waveFixture,'state_changed','heating',1,70,'2026-12-25T20:00:00.000Z');
  const e2=makeWaveEvent(waveFixture,'state_changed','cooling',1,60,'2026-12-25T20:01:00.000Z');
  if(e1.event_key===e2.event_key) throw new Error('scan event history key collision');
  if(isConfirmedWave({consecutive_hits:1})||!isConfirmedWave({consecutive_hits:2})) throw new Error('consecutive confirmation count failed');
  const a=directionalScores({return1hPct:2,return4hPct:4,oiChangePct:1,perpFlowUsd:100,spotFlowUsd:100,fundingRate:0,longShortRatio:1});
  if(a.longScore<=a.shortScore) throw new Error('direction score failed');
  const b=directionalScores({return1hPct:-2,return4hPct:-4,oiChangePct:1,perpFlowUsd:-100,spotFlowUsd:-100,fundingRate:0,longShortRatio:1});
  if(b.shortScore<=b.longScore) throw new Error('short score failed');
  if(transition(null,70,1,nowIso())!=='candidate'||transition(null,70,2,nowIso())!=='confirmed') throw new Error('confirmation hysteresis failed');
  if(transition({current_heat:70,peak_heat:85},60,3,nowIso())!=='cooling') throw new Error('cooling transition failed');
  console.log('HScan radar tests passed: cross-sectional ranks, directional flow/OI scoring, 2-scan confirmation and cooling.');
}
if(process.env.HSCAN_RADAR_TEST==='1') test(); else run().catch(error=>{console.error(error);process.exitCode=1;});
