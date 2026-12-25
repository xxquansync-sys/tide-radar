module.exports = async function handler(req,res){
  res.setHeader('Cache-Control','no-store, max-age=0');
  res.setHeader('Content-Type','application/json; charset=utf-8');
  if(req.method!=='GET'){res.statusCode=405;return res.end(JSON.stringify({error:'Method not allowed'}));}
  const base=(process.env.SUPABASE_URL||'').replace(/\/$/,'');
  const key=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!base||!key){res.statusCode=503;return res.end(JSON.stringify({enabled:false,error:'Radar archive is not configured'}));}
  const root=base+'/rest/v1/';
  const headers={apikey:key,Authorization:'Bearer '+key,Accept:'application/json'};
  async function read(table,query){
    const r=await fetch(root+table+'?'+query,{headers,signal:AbortSignal.timeout(12000)});
    const body=await r.text();if(!r.ok)throw new Error(table+' HTTP '+r.status+': '+body.slice(0,250));return JSON.parse(body);
  }
  try{
    const [waves,events,snapshots,runs,universe]=await Promise.all([
      read('hscan_radar_waves','select=*&state=in.(candidate,confirmed,heating,mature,cooling,reactivated)&order=current_heat.desc&limit=120'),
      read('hscan_radar_wave_events','select=*&order=occurred_at.desc&limit=80'),
      read('hscan_radar_snapshots','select=*&order=observed_at.desc,heat_score.desc&limit=120'),
      read('hscan_radar_scan_runs','select=*&order=started_at.desc&limit=1'),
      read('hscan_radar_instruments','select=inst_id,asset,quote_turnover_usd,last_price,change_24h_pct,oi_change_pct,funding_rate,long_short_ratio,last_scanned_at&order=quote_turnover_usd.desc&limit=100')
    ]);
    return res.end(JSON.stringify({enabled:true,version:'hscan-radar-shadow-v1.0',waves,events,snapshots,runs,universe,fetchedAt:new Date().toISOString(),execution:'shadow-only; no orders'}));
  }catch(error){res.statusCode=502;return res.end(JSON.stringify({enabled:false,error:String(error?.message||error).slice(0,500)}));}
};
