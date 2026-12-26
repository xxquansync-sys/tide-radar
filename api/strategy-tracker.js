module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) { res.statusCode=503; return res.end(JSON.stringify({enabled:false,error:'Strategy archive is not configured'})); }
  const root=(base.endsWith('/')?base.slice(0,-1):base)+'/rest/v1/';
  const headers={apikey:key,Authorization:'Bearer '+key,Accept:'application/json','Content-Type':'application/json'};
  async function read(table,query) {
    const r=await fetch(root+table+'?'+query,{headers});
    const body=await r.text();
    if(!r.ok)throw new Error(table+' HTTP '+r.status+': '+body.slice(0,250));
    return JSON.parse(body);
  }
  try {
    if(req.method==='GET') {
      const symbol=String(req.query?.symbol||'').toUpperCase();
      if(symbol&&!['BTC','ETH','WLD'].includes(symbol)){res.statusCode=400;return res.end(JSON.stringify({enabled:false,error:'Unsupported symbol'}));}
      const filter=symbol?'&symbol=eq.'+symbol:'';
      const [open,closed,alerts,signals,events,engine,scans]=await Promise.all([
        read('strategy_trades','select=*&status=eq.open'+filter+'&order=opened_at.desc&limit=100'),
        read('strategy_trades','select=*&status=eq.closed'+filter+'&order=closed_at.desc&limit=300'),
        read('strategy_alerts','select=*&'+(symbol?'symbol=eq.'+symbol+'&':'')+'order=occurred_at.desc&limit=200'),
        read('strategy_signals','select=*&'+(symbol?'symbol=eq.'+symbol+'&':'')+'order=signal_at.desc&limit=200'),
        read('strategy_trade_events','select=*&'+(symbol?'symbol=eq.'+symbol+'&':'')+'order=occurred_at.desc&limit=300'),
        read('strategy_engine_state','select=*&engine_key=eq.hscan-paper&limit=1'),
        read('strategy_scan_runs','select=run_key,started_at,completed_at,symbols,results,errors,rule_version&order=started_at.desc&limit=100')
      ]);
      return res.end(JSON.stringify({enabled:true,leverage:100,contracts:['BTC/USDT','ETH/USDT','WLD/USDT'],open,closed,alerts,signals,events,scans,engine:engine[0]||null,fetchedAt:new Date().toISOString()}));
    }
    if(req.method==='POST') {
      const origin=req.headers&&req.headers.origin,host=req.headers&&req.headers.host;
      if(!origin||!host||new URL(origin).host!==host){res.statusCode=403;return res.end(JSON.stringify({enabled:false,error:'Same-origin requests only'}));}
      let payload=req.body;
      if(typeof payload==='string'){try{payload=JSON.parse(payload);}catch(_){payload=null;}}
      if(payload?.action==='acknowledge'&&typeof payload.alertKey==='string'&&payload.alertKey.length<=180) {
        const r=await fetch(root+'strategy_alerts?alert_key=eq.'+encodeURIComponent(payload.alertKey),{method:'PATCH',headers:{...headers,Prefer:'return=minimal'},body:JSON.stringify({acknowledged_at:new Date().toISOString(),delivery_state:'acknowledged'})});
        const body=await r.text();if(!r.ok)throw new Error('Supabase HTTP '+r.status+': '+body.slice(0,250));
        return res.end(JSON.stringify({enabled:true,acknowledged:true}));
      }
      res.statusCode=400;return res.end(JSON.stringify({enabled:false,error:'Unsupported action'}));
    }
    res.statusCode=405;return res.end(JSON.stringify({enabled:false,error:'Method not allowed'}));
  } catch(error) {
    res.statusCode=502;return res.end(JSON.stringify({enabled:false,error:String(error?.message||error).slice(0,500)}));
  }
};
