(function(){
'use strict';
var state={data:null,loading:false,error:'',seen:false,knownAlerts:new Set(),timer:null,prices:{},priceUpdatedAt:{},priceErrors:{},permission:false,lastHealthAlert:''};
var symbols=['BTC','ETH','WLD'];
var words={
zh:{
long:'做多',short:'做空',open:'开仓',add:'加仓',partial_close:'部分平仓',close:'完全平仓',reverse_open:'反手开仓',take_profit:'止盈减仓',stop_loss:'保护止损',time_exit:'时间退出',
running:'实验性策略运行中',waiting:'引擎已启用 · 等待首次扫描',shadow:'影子观察中',stopped:'策略引擎尚未启动',noScan:'尚无扫描记录',
lastScan:'最后扫描：',unread:'未确认提醒：',leverage:'100x 固定杠杆',refresh:'刷新记录 ↻',positions:'当前持仓',floating:'浮动盈亏',estimated:'按当前行情估算',realized:'累计已实现盈亏',closedRecords:'已平仓记录',winRate:'历史平仓胜率',closedCount:'笔平仓',signals:'信号记录',signalSub:'含候选及确认信号',
positionCount:'笔持仓',closedCount2:'笔已平仓',alertsCount:'条提醒',currentOpen:'当前开仓',noPosition:'暂无 {symbol} 持仓。',openedAt:'开仓时间',entry:'开仓价',price:'现价',margin:'保证金',notional:'剩余名义金额',unrealized:'浮动盈亏',roi:'保证金收益率',
chart:'点击查看 K 线 ↗',chartTitle:'点击查看 {symbol} K 线行情',events:'订单事件流水',time:'时间',event:'事件',direction:'方向',fillPrice:'成交价',quantity:'数量',netPnl:'本次净盈亏',remaining:'剩余数量',noEvents:'暂无 {symbol} 订单事件。',
history:'历史平仓记录',exitPrice:'平仓价',netProfit:'净利润',marginReturn:'保证金收益',exitReason:'平仓原因',noHistory:'暂无 {symbol} 历史平仓记录。',
independentAlerts:'{symbol} 独立提醒',unconfirmed:'未确认',noAlerts:'暂无 {symbol} 开仓、止盈、止损或平仓提醒。',confirmed:'已确认',pending:'待确认',confirm:'确认',ackDone:'已确认',ackProcessing:'处理中…',ackRetry:'重试确认',
calc:'计算口径：',calcText:'每笔默认保证金 100 USDT，100x 对应 10,000 USDT 名义仓位。标的价格涨跌幅、保证金收益率和 USDT 盈亏分开显示。手续费和资金费率未取得可靠数据时会明确标记估算，不冒充实际成交。',
browserUnsupported:'浏览器不支持通知',notifyOn:'浏览器提醒已开启',notifyDenied:'通知权限已拒绝',notifyEnable:'开启浏览器提醒',notifyDeniedMsg:'浏览器通知未获授权，请在网站权限设置中允许通知。',notifyUnavailable:'当前浏览器不支持通知',
apiError:'策略记录 API 尚未配置',dataError:'数据连接状态：',ackError:'提醒确认失败',
openAlert:'开仓',tpAlert:'止盈',slAlert:'止损',closeAlert:'平仓',systemAlert:'系统'
},
en:{
long:'Long',short:'Short',open:'Opened',add:'Added',partial_close:'Partial close',close:'Closed',reverse_open:'Reversed',take_profit:'Take-profit reduction',stop_loss:'Protective stop',time_exit:'Time exit',
running:'Experimental strategy running',waiting:'Engine enabled · waiting for first scan',shadow:'Shadow monitoring',stopped:'Strategy engine is not running',noScan:'No scan recorded yet',
lastScan:'Last scan: ',unread:'Unacknowledged alerts: ',leverage:'100x Fixed Leverage',refresh:'Refresh ↻',positions:'Open Positions',floating:'Unrealized P&L',estimated:'Estimated at current market prices',realized:'Cumulative Realized P&L',closedRecords:'Closed trades',winRate:'Historical Win Rate',closedCount:' closed trades',signals:'Signal Records',signalSub:'Candidates and confirmed signals',
positionCount:' open',closedCount2:' closed',alertsCount:' alerts',currentOpen:'Open Positions',noPosition:'No open {symbol} positions.',openedAt:'Opened At',entry:'Entry Price',price:'Mark Price',margin:'Margin',notional:'Remaining Notional',unrealized:'Unrealized P&L',roi:'Margin ROI',
chart:'View K-line ↗',chartTitle:'View {symbol} K-line chart',events:'Order Event Log',time:'Time',event:'Event',direction:'Side',fillPrice:'Fill Price',quantity:'Quantity',netPnl:'Net P&L',remaining:'Remaining Qty',noEvents:'No {symbol} order events.',
history:'Closed Trade History',exitPrice:'Exit Price',netProfit:'Net P&L',marginReturn:'Margin Return',exitReason:'Exit Reason',noHistory:'No closed {symbol} trades.',
independentAlerts:'{symbol} Alerts',unconfirmed:'unacknowledged',noAlerts:'No {symbol} open, take-profit, stop-loss, or close alerts.',confirmed:'Acknowledged',pending:'Pending',confirm:'Acknowledge',ackDone:'Acknowledged',ackProcessing:'Working…',ackRetry:'Retry',
calc:'Calculation Notes: ',calcText:'Default margin is 100 USDT per position; at 100x leverage, notional exposure is 10,000 USDT. Underlying price change, margin ROI, and USDT P&L are shown separately. Fees and funding are labeled as estimates whenever reliable data is unavailable.',
browserUnsupported:'Browser notifications are not supported',notifyOn:'Browser alerts enabled',notifyDenied:'Notification permission denied',notifyEnable:'Enable Browser Alerts',notifyDeniedMsg:'Notifications are not authorized. Allow them in this site’s browser permissions.',notifyUnavailable:'Notifications are not supported by this browser',
apiError:'Strategy records API is not configured',dataError:'Data connection: ',ackError:'Could not acknowledge alert',
openAlert:'Open',tpAlert:'Take Profit',slAlert:'Stop Loss',closeAlert:'Close',systemAlert:'System'
}
};
function lang(){return document.documentElement.lang==='en'?'en':'zh';}
function tr(k){return words[lang()][k]||k;}
function msg(k,vars){return String(tr(k)).replace(/\{(\w+)\}/g,function(_,x){return vars&&vars[x]!=null?vars[x]:'';});}
function el(id){return document.getElementById(id);}
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function n(v,d){var x=Number(v);return Number.isFinite(x)?x.toLocaleString(lang()==='en'?'en-US':'zh-CN',{minimumFractionDigits:d||0,maximumFractionDigits:d||2}):'—';}
function money(v){var x=Number(v);return Number.isFinite(x)?(x>=0?'+':'')+x.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}):'—';}
function amount(v){var x=Number(v);return Number.isFinite(x)?x.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}):'—';}
function pct(v){var x=Number(v);return Number.isFinite(x)?(x>=0?'+':'')+x.toFixed(2)+'%':'—';}
function date(v){if(!v)return '—';var d=new Date(v);return Number.isNaN(d.getTime())?'—':d.toLocaleString(lang()==='en'?'en-US':'zh-CN',{hour12:false});}
function marketStatus(){var stale=symbols.filter(function(s){return !state.priceUpdatedAt[s]||Date.now()-state.priceUpdatedAt[s]>15000;});if(stale.length){var bad=stale.filter(function(s){return state.priceErrors[s];});return lang()==='en'?'Price feed delayed: '+(bad.length?bad.join(', '):stale.join(', ')):'行情延迟：'+(bad.length?bad.join('、'):stale.join('、'));}var latest=Math.min.apply(null,symbols.map(function(s){return state.priceUpdatedAt[s];}));return (lang()==='en'?'Prices updated: ':'行情更新：')+date(latest);}
function side(s){return tr(s==='long'?'long':'short');}
function alertTitle(a){
 var raw=String(a.title||'').replace(/模拟/g,'').trim();
 if(lang()==='zh')return raw;
 var type={开仓:'Open',止盈:'Take Profit',止损:'Stop Loss',平仓:'Close'};
 var m=String(a.title||'').match(/(?:模拟)?(开仓|止盈|止损|平仓)\s*(BTC|ETH|WLD)?\s*(做多|做空)?/);
 if(m)return [type[m[1]]||m[1],m[2],m[3]==='做多'?'Long':m[3]==='做空'?'Short':''].filter(Boolean).join(' · ');
 return raw.replace(/保证金/g,'Margin').replace(/名义仓位/g,'Notional').replace(/评分/g,'Score');
}
function alertDetail(value){
 var raw=String(value||'').replace(/模拟/g,'');
 if(lang()==='zh')return raw;
 return raw.replace('原始仓位 部分减仓','Original position partially reduced')
   .replace('本次实现','Realized this fill')
   .replace('剩余','Remaining')
   .replace('保证金','Margin')
   .replace('名义仓位','Notional')
   .replace('评分','Score')
   .replace(/；/g,'; ');
}
function rowPrice(t){return state.prices[t.symbol]||Number(t.mark_price)||Number(t.entry_price);}
function livePnl(t){var p=rowPrice(t),entry=Number(t.entry_price),qty=Number(t.remaining_quantity==null?t.quantity:t.remaining_quantity),gross=(t.direction==='long'?p-entry:entry-p)*qty,realized=Number(t.realized_pnl_usd)||0,funding=Number(t.funding_usd)||0,net=gross+realized+funding,margin=Number(t.margin_usd)||100;return {price:p,pnl:gross,totalPnl:net,roi:net/margin*100};}
function card(label,value,sub){return '<div class="panel st-kpi"><div class="klabel">'+label+'</div><div class="kvalue">'+value+'</div><div class="muted">'+sub+'</div></div>';}
var styleId='st-position-chart-style';if(!document.getElementById(styleId)){var style=document.createElement('style');style.id=styleId;style.textContent='.st-position-row{cursor:pointer}.st-position-row:hover td{background:#edf7f5!important}.st-chart-hint{display:block;margin-top:3px;font-size:10px;color:#16877e;font-weight:500}.st-position-row:focus{outline:2px solid #16877e;outline-offset:-2px}';document.head.appendChild(style);}
function render(){
 var root=el('strategy-tracker-root');if(!root)return;
 var d=state.data||{},open=d.open||[],closed=d.closed||[],alerts=d.alerts||[],signals=d.signals||[],events=d.events||[],engine=d.engine||null;
 var realized=closed.reduce(function(s,t){return s+(Number(t.net_pnl_usd)||0);},0)+open.reduce(function(s,t){return s+(Number(t.realized_pnl_usd)||0);},0),floating=open.reduce(function(s,t){return s+livePnl(t).pnl;},0),wins=closed.filter(function(t){return Number(t.net_pnl_usd)>0;}).length,winRate=closed.length?wins/closed.length*100:0;
 var unreadAlerts=alerts.filter(function(a){return !a.acknowledged_at;}).length;
 var notifyText=!('Notification'in window)?tr('browserUnsupported'):Notification.permission==='granted'?tr('notifyOn'):Notification.permission==='denied'?tr('notifyDenied'):tr('notifyEnable');
 var mode=engine&&engine.enabled?(engine.mode==='paper'?(engine.last_success_at?tr('running'):tr('waiting')):tr('shadow')):tr('stopped');
 var last=engine&&engine.last_success_at?date(engine.last_success_at):tr('noScan');
 var html='<div class="st-status"><div><span class="st-dot"></span><b>'+esc(mode)+'</b><small>'+esc(tr('lastScan'))+esc(last)+' · '+esc(tr('unread'))+unreadAlerts+' · '+esc(marketStatus())+'</small></div><div class="st-actions"><span class="tag">'+esc(tr('leverage'))+'</span><button class="btn" id="st-notify">'+esc(notifyText)+'</button><button class="btn primary" id="st-refresh">'+esc(tr('refresh'))+'</button></div></div>';
 var scans=d.scans||[],cutoff=Date.now()-30*60*1000,recentScans=scans.filter(function(x){return Date.parse(x.started_at)>=cutoff;}),recentSignals=signals.filter(function(x){return Date.parse(x.signal_at)>=cutoff;}),recentEvents=events.filter(function(x){return Date.parse(x.occurred_at)>=cutoff;});
 var latestScan=scans[0]||null,scanAge=latestScan?Date.now()-Date.parse(latestScan.completed_at||latestScan.started_at):Infinity;
 var scanErrors=recentScans.filter(function(x){return x.errors&&Object.keys(x.errors).length>0;}).length;
 var leftCandidates=recentSignals.filter(function(x){return x.signal_class==='ma_mtf_left_probe';}).length;
 var confirmedCandidates=recentSignals.filter(function(x){return x.signal_class==='ma_mtf_confirmed_entry';}).length;
 var opens=recentEvents.filter(function(x){return x.event_type==='open'||x.event_type==='reverse_open';}).length;
 var adds=recentEvents.filter(function(x){return x.event_type==='add';}).length;
 var closes=recentEvents.filter(function(x){return ['close','stop_loss','time_exit','take_profit','partial_close'].indexOf(x.event_type)>=0;}).length;
 var monitorState=!engine||!engine.enabled?'STOPPED':scanAge>120000?'SCAN DELAYED':engine.last_error?'ERROR':'HEALTHY';
 var monitorColor=monitorState==='HEALTHY'?'#39ca91':monitorState==='STOPPED'?'#ff6c80':'#eabd69';
 html+='<div class="panel" style="margin:0 0 13px;border-color:'+monitorColor+'55"><div class="head"><h2>'+(lang()==='en'?'Strategy Engine Monitor':'策略引擎运行监控')+'</h2><span class="tag" style="color:'+monitorColor+';border-color:'+monitorColor+'">'+monitorState+'</span></div><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:10px"><div><small class="muted">'+(lang()==='en'?'Scans · last 30m':'近30分钟扫描')+'</small><div class="kvalue">'+recentScans.length+'</div></div><div><small class="muted">'+(lang()==='en'?'Scan errors':'扫描异常轮次')+'</small><div class="kvalue '+(scanErrors?'neg':'pos')+'">'+scanErrors+'</div></div><div><small class="muted">'+(lang()==='en'?'Left-side candidates':'左侧试仓候选')+'</small><div class="kvalue">'+leftCandidates+'</div></div><div><small class="muted">'+(lang()==='en'?'Confirmed candidates':'趋势确认候选')+'</small><div class="kvalue">'+confirmedCandidates+'</div></div><div><small class="muted">'+(lang()==='en'?'Opens / Adds / Closes':'开仓 / 加仓 / 平仓')+'</small><div class="kvalue">'+opens+' / '+adds+' / '+closes+'</div></div></div><div class="muted" style="margin-top:10px">'+(lang()==='en'?'Last completed scan: ':'最近扫描完成：')+esc(latestScan?date(latestScan.completed_at||latestScan.started_at):tr('noScan'))+' · '+(lang()==='en'?'Scan age: ':'距今：')+esc(Number.isFinite(scanAge)?Math.max(0,Math.round(scanAge/1000))+'s':'—')+' · '+(lang()==='en'?'Engine error: ':'引擎错误：')+esc(engine&&engine.last_error?String(engine.last_error):'None')+'</div></div>';
 html+='<div class="grid kpis st-kpis">'+card(tr('positions'),String(open.length),'BTC · ETH · WLD')+card(tr('floating'),'<span class="'+(floating>=0?'pos':'neg')+'">'+money(floating)+'</span>',tr('estimated'))+card(tr('realized'),'<span class="'+(realized>=0?'pos':'neg')+'">'+money(realized)+'</span>',tr('closedRecords'))+card(tr('winRate'),pct(winRate),closed.length+tr('closedCount'))+card(tr('signals'),String(signals.length),tr('signalSub'))+'</div>';
 html+='<div class="st-coin-grid">';
 symbols.forEach(function(symbol){
  var coinOpen=open.filter(function(t){return t.symbol===symbol;}),coinClosed=closed.filter(function(t){return t.symbol===symbol;}),coinEvents=events.filter(function(e){return e.symbol===symbol;}),coinAlerts=alerts.filter(function(a){return a.symbol===symbol;});
  html+='<div class="panel st-coin-panel"><div class="head"><h2>'+symbol+' '+(lang()==='en'?'Strategy Records':'策略记录')+'</h2><span class="tag">'+coinOpen.length+tr('positionCount')+' · '+coinClosed.length+tr('closedCount2')+' · '+coinAlerts.length+tr('alertsCount')+'</span></div>';
  html+='<h3>'+tr('currentOpen')+'</h3>';
  if(!coinOpen.length)html+='<div class="st-empty">'+esc(msg('noPosition',{symbol:symbol}))+'</div>';
  else html+='<div class="scroll"><table><thead><tr><th>'+tr('direction')+'</th><th>'+tr('openedAt')+'</th><th>'+tr('entry')+'</th><th>'+tr('price')+'</th><th>'+tr('margin')+'</th><th>'+tr('notional')+'</th><th>'+tr('unrealized')+'</th><th>'+tr('roi')+'</th></tr></thead><tbody>'+coinOpen.map(function(t){var p=livePnl(t);return '<tr class="st-position-row" role="button" tabindex="0" title="'+esc(msg('chartTitle',{symbol:symbol}))+'" onclick="openKlineChart(\''+symbol+'\',{direction:\''+t.direction+'\',entryPrice:'+Number(t.entry_price)+'})" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();openKlineChart(\''+symbol+'\',{direction:\''+t.direction+'\',entryPrice:'+Number(t.entry_price)+'})}"><td class="'+(t.direction==='long'?'pos':'neg')+'"><b>'+side(t.direction)+'</b><small class="st-chart-hint">'+tr('chart')+'</small></td><td>'+date(t.opened_at)+'</td><td>'+n(t.entry_price,6)+'</td><td>'+n(p.price,6)+'</td><td>'+money(t.margin_usd)+'</td><td>'+amount(p.price*Number(t.remaining_quantity==null?t.quantity:t.remaining_quantity))+'</td><td class="'+(p.pnl>=0?'pos':'neg')+'">'+money(p.pnl)+'</td><td class="'+(p.roi>=0?'pos':'neg')+'">'+pct(p.roi)+'</td></tr>';}).join('')+'</tbody></table></div>';
  html+='<details class="st-secondary"><summary>'+tr('events')+' <span>'+coinEvents.length+(lang()==='en'?'':' 条')+'</span></summary>';
  if(!coinEvents.length)html+='<div class="st-empty">'+esc(msg('noEvents',{symbol:symbol}))+'</div>';
  else html+='<div class="scroll"><table><thead><tr><th>'+tr('time')+'</th><th>'+tr('event')+'</th><th>'+tr('direction')+'</th><th>'+tr('fillPrice')+'</th><th>'+tr('quantity')+'</th><th>'+tr('netPnl')+'</th><th>'+tr('remaining')+'</th></tr></thead><tbody>'+coinEvents.slice(0,80).map(function(e){var label=tr(e.event_type)||e.event_type;return '<tr><td>'+date(e.occurred_at)+'</td><td>'+esc(label)+'</td><td>'+side(e.direction)+'</td><td>'+n(e.price,6)+'</td><td>'+n(e.quantity,8)+'</td><td class="'+(Number(e.net_pnl_usd)>=0?'pos':'neg')+'">'+(e.event_type==='open'||e.event_type==='reverse_open'?'—':money(e.net_pnl_usd))+'</td><td>'+n(e.remaining_quantity,8)+'</td></tr>';}).join('')+'</tbody></table></div>';
  html+='</details><h3>'+tr('history')+'</h3>';
  if(!coinClosed.length)html+='<div class="st-empty">'+esc(msg('noHistory',{symbol:symbol}))+'</div>';
  else html+='<div class="scroll st-history"><table><thead><tr><th>'+tr('direction')+'</th><th>'+tr('openedAt')+'</th><th>'+(lang()==='en'?'Closed At':'平仓时间')+'</th><th>'+tr('entry')+'</th><th>'+tr('exitPrice')+'</th><th>'+tr('netProfit')+'</th><th>'+tr('marginReturn')+'</th><th>'+tr('exitReason')+'</th></tr></thead><tbody>'+coinClosed.map(function(t){return '<tr><td>'+side(t.direction)+'</td><td>'+date(t.opened_at)+'</td><td>'+date(t.closed_at)+'</td><td>'+n(t.entry_price,6)+'</td><td>'+n(t.exit_price,6)+'</td><td class="'+(Number(t.net_pnl_usd)>=0?'pos':'neg')+'">'+money(t.net_pnl_usd)+'</td><td class="'+(Number(t.roi_on_margin_pct)>=0?'pos':'neg')+'">'+pct(t.roi_on_margin_pct)+'</td><td>'+esc(t.exit_reason||'—')+'</td></tr>';}).join('')+'</tbody></table></div>';
  html+='<details class="st-secondary"><summary>'+esc(msg('independentAlerts',{symbol:symbol}))+' <span>'+coinAlerts.filter(function(a){return !a.acknowledged_at;}).length+' '+tr('unconfirmed')+' / '+coinAlerts.length+(lang()==='en'?'':' 条')+'</span></summary>';
  if(!coinAlerts.length)html+='<div class="st-empty">'+esc(msg('noAlerts',{symbol:symbol}))+'</div>';
  else html+='<div class="st-alert-list">'+coinAlerts.slice(0,60).map(function(a){var acked=Boolean(a.acknowledged_at),alertLabel=({open:tr('openAlert'),take_profit:tr('tpAlert'),stop_loss:tr('slAlert'),close:tr('closeAlert'),system:tr('systemAlert')})[a.alert_type]||a.alert_type;return '<div class="st-alert"><span class="st-alert-type '+esc(a.alert_type)+'">'+esc(alertLabel)+'</span><div class="st-alert-copy"><b>'+esc(a.title)+'</b><small>'+esc(a.detail)+'</small><small>'+date(a.occurred_at)+' · '+(a.direction?side(a.direction):'')+' · '+n(a.price,6)+' · '+(acked?tr('confirmed'):tr('pending'))+'</small></div>'+(acked?'<span class="st-ack-done">'+tr('ackDone')+'</span>':'<button type="button" class="st-ack" data-alert-key="'+esc(a.alert_key)+'">'+tr('confirm')+'</button>')+'</div>';}).join('')+'</div>';
  html+='</details></div>';
 });
 html+='</div><div class="panel st-foot"><b>'+tr('calc')+'</b>'+tr('calcText')+'</div>';
 if(state.error)html+='<div class="notice">'+esc(state.error)+'</div>';
 root.innerHTML=html;
 var refresh=el('st-refresh');if(refresh)refresh.onclick=load;
 var notify=el('st-notify');if(notify)notify.onclick=enableNotifications;
 root.querySelectorAll('.st-ack').forEach(function(button){button.onclick=function(){acknowledgeAlert(button.getAttribute('data-alert-key'),button);};});
}
async function fetchPrices(){var api=window.API||'https://okx-proxy.xxquansync.workers.dev';await Promise.all(symbols.map(async function(s){try{var r=await fetch(api+'/api/v5/public/mark-price?instType=SWAP&instId='+s+'-USDT-SWAP',{cache:'no-store'});if(!r.ok)throw new Error('HTTP '+r.status);var j=await r.json(),price=Number(j.data&&j.data[0]&&j.data[0].markPx);if(j.code!=='0'||!(price>0))throw new Error(j.msg||'Invalid mark price');state.prices[s]=price;state.priceUpdatedAt[s]=Date.now();delete state.priceErrors[s];}catch(e){state.priceErrors[s]=String(e.message||e);}}));}
function notifyNew(alerts){if(!state.seen){alerts.forEach(function(a){state.knownAlerts.add(a.alert_key);});state.seen=true;return;}alerts.slice().reverse().forEach(function(a){if(state.knownAlerts.has(a.alert_key))return;state.knownAlerts.add(a.alert_key);if('Notification'in window&&Notification.permission==='granted'){try{new Notification('['+a.symbol+'] '+alertTitle(a),{body:alertDetail(a.detail)+' · '+(a.direction?side(a.direction):'')+' · '+n(a.price,6),tag:a.alert_key});}catch(_){}}});}
function notifyEngineHealth(data){
 var engine=data&&data.engine,scans=data&&data.scans||[],latest=scans[0],age=latest?Date.now()-Date.parse(latest.completed_at||latest.started_at):Infinity;
 var errors=latest&&latest.errors&&Object.keys(latest.errors).length?JSON.stringify(latest.errors):'';
 var issue=!engine||!engine.enabled?'Strategy engine is disabled':age>120000?'No completed strategy scan for over 2 minutes':engine.last_error?'Strategy scan error: '+engine.last_error:errors?'Latest scan reported errors: '+errors:'';
 if(!issue){state.lastHealthAlert='';return;}
 var signature=issue.slice(0,300);
 if(signature===state.lastHealthAlert)return;
 state.lastHealthAlert=signature;
 if('Notification'in window&&Notification.permission==='granted'){try{new Notification('Tide Radar · Strategy Monitor',{body:issue,tag:'tide-strategy-health'});}catch(_){}}
}
async function enableNotifications(){if(!('Notification'in window)){alert(tr('notifyUnavailable'));return;}var p=await Notification.requestPermission();state.permission=p==='granted';render();if(!state.permission)alert(tr('notifyDeniedMsg'));}
async function acknowledgeAlert(alertKey,button){if(!alertKey||!button||button.disabled)return;button.disabled=true;button.textContent=tr('ackProcessing');try{var r=await fetch('/api/strategy-tracker',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'acknowledge',alertKey:alertKey})});var j=await r.json();if(!r.ok||!j.acknowledged)throw new Error(j.error||tr('ackError'));await load();}catch(e){button.disabled=false;button.textContent=tr('ackRetry');alert(String(e.message||e));}}
async function load(){if(state.loading)return;state.loading=true;try{var r=await fetch('/api/strategy-tracker',{cache:'no-store'});var j=await r.json();if(!r.ok||!j.enabled)throw new Error(j.error||tr('apiError'));state.data=j;state.error='';notifyNew(j.alerts||[]);notifyEngineHealth(j);}catch(e){state.error=tr('dataError')+String(e.message||e);state.data=state.data||{open:[],closed:[],alerts:[],signals:[],scans:[],engine:null};}finally{await fetchPrices();state.loading=false;render();}}
function init(){if(!el('strategy-tracker-root'))return;load();if(state.timer)clearInterval(state.timer);state.timer=setInterval(load,5000);}
window.initStrategyTracker=init;
window.renderStrategyTracker=render;
})();