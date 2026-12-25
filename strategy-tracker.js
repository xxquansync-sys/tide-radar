(function(){
'use strict';
var state={data:null,loading:false,error:'',seen:false,knownAlerts:new Set(),timer:null,prices:{},permission:false};
var symbols=['BTC','ETH','WLD'];
function el(id){return document.getElementById(id);}
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function n(v,d){var x=Number(v);return Number.isFinite(x)?x.toLocaleString('en-US',{minimumFractionDigits:d||0,maximumFractionDigits:d||2}):'—';}
function money(v){var x=Number(v);return Number.isFinite(x)?(x>=0?'+':'')+x.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}):'—';}
function pct(v){var x=Number(v);return Number.isFinite(x)?(x>=0?'+':'')+x.toFixed(2)+'%':'—';}
function date(v){if(!v)return '—';var d=new Date(v);return Number.isNaN(d.getTime())?'—':d.toLocaleString();}
function side(s){return s==='long'?'做多':'做空';}
function rowPrice(t){return state.prices[t.symbol]||Number(t.mark_price)||Number(t.entry_price);}
function livePnl(t){var p=rowPrice(t),entry=Number(t.entry_price),qty=Number(t.remaining_quantity==null?t.quantity:t.remaining_quantity),gross=(t.direction==='long'?p-entry:entry-p)*qty,realized=Number(t.realized_pnl_usd)||0,funding=Number(t.funding_usd)||0,net=gross+realized+funding,margin=Number(t.margin_usd)||100;return {price:p,pnl:net,roi:net/margin*100};}
function card(label,value,sub){return '<div class="panel st-kpi"><div class="klabel">'+label+'</div><div class="kvalue">'+value+'</div><div class="muted">'+sub+'</div></div>';}
var styleId='st-position-chart-style';if(!document.getElementById(styleId)){var style=document.createElement('style');style.id=styleId;style.textContent='.st-position-row{cursor:pointer}.st-position-row:hover td{background:#edf7f5!important}.st-chart-hint{display:block;margin-top:3px;font-size:10px;color:#16877e;font-weight:500}.st-position-row:focus{outline:2px solid #16877e;outline-offset:-2px}';document.head.appendChild(style);}
function render(){
 var root=el('strategy-tracker-root');if(!root)return;
 var d=state.data||{},open=d.open||[],closed=d.closed||[],alerts=d.alerts||[],signals=d.signals||[],events=d.events||[],engine=d.engine||null;
 var realized=closed.reduce(function(s,t){return s+(Number(t.net_pnl_usd)||0);},0),floating=open.reduce(function(s,t){return s+livePnl(t).pnl;},0),wins=closed.filter(function(t){return Number(t.net_pnl_usd)>0;}).length,winRate=closed.length?wins/closed.length*100:0;
 var unreadAlerts=alerts.filter(function(a){return !a.acknowledged_at;}).length;
 var notifyText=!('Notification'in window)?'浏览器不支持通知':Notification.permission==='granted'?'浏览器提醒已开启':Notification.permission==='denied'?'通知权限已拒绝':'开启浏览器提醒';
 var mode=engine&&engine.enabled?(engine.mode==='paper'?(engine.last_success_at?'实验性模拟策略运行中':'引擎已启用 · 等待首次扫描'):'影子观察中'):'策略引擎尚未启动';
 var last=engine&&engine.last_success_at?date(engine.last_success_at):'尚无扫描记录';
 var html='<div class="st-status"><div><span class="st-dot"></span><b>'+esc(mode)+'</b><small>最后扫描：'+esc(last)+' · 未确认提醒：'+unreadAlerts+'</small></div><div class="st-actions"><span class="tag">100x 固定杠杆</span><button class="btn" id="st-notify">'+esc(notifyText)+'</button><button class="btn primary" id="st-refresh">刷新记录 ↻</button></div></div>';
 html+='<div class="grid kpis st-kpis">'+card('当前模拟持仓',String(open.length),'BTC · ETH · WLD')+card('浮动模拟盈亏','<span class="'+(floating>=0?'pos':'neg')+'">'+money(floating)+'</span>','按当前行情估算')+card('累计已实现盈亏','<span class="'+(realized>=0?'pos':'neg')+'">'+money(realized)+'</span>','已平仓记录')+card('历史平仓胜率',pct(winRate),closed.length+' 笔平仓')+card('信号记录',String(signals.length),'含候选及确认信号')+'</div>';
 html+='<div class="st-coin-grid">';
 symbols.forEach(function(symbol){
  var coinOpen=open.filter(function(t){return t.symbol===symbol;});
  var coinClosed=closed.filter(function(t){return t.symbol===symbol;});
  var coinEvents=events.filter(function(e){return e.symbol===symbol;});
  var coinAlerts=alerts.filter(function(a){return a.symbol===symbol;});
  html+='<div class="panel st-coin-panel"><div class="head"><h2>'+symbol+' 模拟策略记录</h2><span class="tag">'+coinOpen.length+' 笔持仓 · '+coinClosed.length+' 笔已平仓 · '+coinAlerts.length+' 条提醒</span></div>';
  html+='<h3>当前开仓</h3>';
  if(!coinOpen.length)html+='<div class="st-empty">暂无 '+symbol+' 模拟持仓。</div>';
  else html+='<div class="scroll"><table><thead><tr><th>方向</th><th>开仓时间</th><th>开仓价</th><th>现价</th><th>保证金</th><th>模拟浮盈</th><th>保证金收益率</th></tr></thead><tbody>'+coinOpen.map(function(t){var p=livePnl(t);return '<tr class="st-position-row" role="button" tabindex="0" title="点击查看 '+symbol+' K线行情" onclick="openKlineChart(\''+symbol+'\',{direction:\''+t.direction+'\',entryPrice:'+Number(t.entry_price)+'})" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();openKlineChart(\''+symbol+'\',{direction:\''+t.direction+'\',entryPrice:'+Number(t.entry_price)+'})}"><td class="'+(t.direction==='long'?'pos':'neg')+'"><b>'+side(t.direction)+'</b><small class="st-chart-hint">点击查看 K 线 ↗</small></td><td>'+date(t.opened_at)+'</td><td>'+n(t.entry_price,6)+'</td><td>'+n(p.price,6)+'</td><td>'+money(t.margin_usd)+'</td><td class="'+(p.pnl>=0?'pos':'neg')+'">'+money(p.pnl)+'</td><td class="'+(p.roi>=0?'pos':'neg')+'">'+pct(p.roi)+'</td></tr>';}).join('')+'</tbody></table></div>';
  html+='<details class="st-secondary"><summary>订单事件流水 <span>'+coinEvents.length+' 条</span></summary>';
  if(!coinEvents.length)html+='<div class="st-empty">暂无 '+symbol+' 订单事件。</div>';
  else html+='<div class="scroll"><table><thead><tr><th>时间</th><th>事件</th><th>方向</th><th>成交价</th><th>数量</th><th>本次净盈亏</th><th>剩余数量</th></tr></thead><tbody>'+coinEvents.slice(0,80).map(function(e){var label=({open:'开仓',add:'加仓',partial_close:'部分平仓',close:'完全平仓',reverse_open:'反手开仓',take_profit:'止盈减仓',stop_loss:'保护止损',time_exit:'时间退出'})[e.event_type]||e.event_type;return '<tr><td>'+date(e.occurred_at)+'</td><td>'+esc(label)+'</td><td>'+side(e.direction)+'</td><td>'+n(e.price,6)+'</td><td>'+n(e.quantity,8)+'</td><td class="'+(Number(e.net_pnl_usd)>=0?'pos':'neg')+'">'+(e.event_type==='open'||e.event_type==='reverse_open'?'—':money(e.net_pnl_usd))+'</td><td>'+n(e.remaining_quantity,8)+'</td></tr>';}).join('')+'</tbody></table></div>';
  html+='</details><h3>历史平仓记录</h3>';
  if(!coinClosed.length)html+='<div class="st-empty">暂无 '+symbol+' 历史平仓记录。</div>';
  else html+='<div class="scroll st-history"><table><thead><tr><th>方向</th><th>开仓时间</th><th>平仓时间</th><th>开仓价</th><th>平仓价</th><th>净利润</th><th>保证金收益</th><th>平仓原因</th></tr></thead><tbody>'+coinClosed.map(function(t){return '<tr><td>'+side(t.direction)+'</td><td>'+date(t.opened_at)+'</td><td>'+date(t.closed_at)+'</td><td>'+n(t.entry_price,6)+'</td><td>'+n(t.exit_price,6)+'</td><td class="'+(Number(t.net_pnl_usd)>=0?'pos':'neg')+'">'+money(t.net_pnl_usd)+'</td><td class="'+(Number(t.roi_on_margin_pct)>=0?'pos':'neg')+'">'+pct(t.roi_on_margin_pct)+'</td><td>'+esc(t.exit_reason||'—')+'</td></tr>';}).join('')+'</tbody></table></div>';
  html+='<details class="st-secondary"><summary>'+symbol+' 独立提醒 <span>'+coinAlerts.filter(function(a){return !a.acknowledged_at;}).length+' 未确认 / '+coinAlerts.length+' 条</span></summary>';
  if(!coinAlerts.length)html+='<div class="st-empty">暂无 '+symbol+' 开仓、止盈、止损或平仓提醒。</div>';
  else html+='<div class="st-alert-list">'+coinAlerts.slice(0,60).map(function(a){var acked=Boolean(a.acknowledged_at);return '<div class="st-alert"><span class="st-alert-type '+esc(a.alert_type)+'">'+esc(({open:'开仓',take_profit:'止盈',stop_loss:'止损',close:'平仓',system:'系统'})[a.alert_type]||a.alert_type)+'</span><div class="st-alert-copy"><b>'+esc(a.title)+'</b><small>'+esc(a.detail)+'</small><small>'+date(a.occurred_at)+' · '+(a.direction?side(a.direction):'')+' · '+n(a.price,6)+' · '+(acked?'已确认':'待确认')+'</small></div>'+(acked?'<span class="st-ack-done">已确认</span>':'<button type="button" class="st-ack" data-alert-key="'+esc(a.alert_key)+'">确认</button>')+'</div>';}).join('')+'</div>';
  html+='</details></div>';
 });
 html+='</div>'; html+='<div class="panel st-foot"><b>模拟计算口径：</b>每笔默认虚拟保证金 100 USDT，100x 对应 10,000 USDT 名义仓位。标的价格涨跌幅、保证金收益率和 USDT 盈亏分开显示。手续费和资金费率未取得可靠数据时会明确标记估算，不冒充实际成交。</div>';
 if(state.error)html+='<div class="notice">'+esc(state.error)+'</div>';
 root.innerHTML=html;
 var refresh=el('st-refresh');if(refresh)refresh.onclick=load;
 var notify=el('st-notify');if(notify)notify.onclick=enableNotifications;
  root.querySelectorAll('.st-ack').forEach(function(button){button.onclick=function(){acknowledgeAlert(button.getAttribute('data-alert-key'),button);};});
}
async function fetchPrices(){
 var api=window.API||'https://okx-proxy.xxquansync.workers.dev';
 await Promise.all(symbols.map(async function(s){try{var r=await fetch(api+'/api/v5/market/ticker?instId='+s+'-USDT-SWAP',{cache:'no-store'});var j=await r.json();if(j.code==='0'&&j.data&&j.data[0])state.prices[s]=Number(j.data[0].last);}catch(_){}}));
}
function notifyNew(alerts){
 if(!state.seen){alerts.forEach(function(a){state.knownAlerts.add(a.alert_key);});state.seen=true;return;}
 alerts.slice().reverse().forEach(function(a){if(state.knownAlerts.has(a.alert_key))return;state.knownAlerts.add(a.alert_key);if('Notification'in window&&Notification.permission==='granted'){try{new Notification('['+a.symbol+'] '+a.title,{body:a.detail+' · '+(a.direction?side(a.direction):'')+' · '+n(a.price,6),tag:a.alert_key});}catch(_){}}});
}
async function enableNotifications(){if(!('Notification'in window)){alert('当前浏览器不支持通知');return;}var p=await Notification.requestPermission();state.permission=p==='granted';render();if(!state.permission)alert('浏览器通知未获授权，请在网站权限设置中允许通知。');}
async function acknowledgeAlert(alertKey,button){if(!alertKey||!button||button.disabled)return;button.disabled=true;button.textContent='处理中…';try{var r=await fetch('/api/strategy-tracker',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'acknowledge',alertKey:alertKey})});var j=await r.json();if(!r.ok||!j.acknowledged)throw new Error(j.error||'提醒确认失败');await load();}catch(e){button.disabled=false;button.textContent='重试确认';alert(String(e.message||e));}}
async function load(){
 if(state.loading)return;state.loading=true;try{var r=await fetch('/api/strategy-tracker',{cache:'no-store'});var j=await r.json();if(!r.ok||!j.enabled)throw new Error(j.error||'策略记录 API 尚未配置');state.data=j;state.error='';notifyNew(j.alerts||[]);await fetchPrices();}catch(e){state.error='数据连接状态：'+String(e.message||e);state.data=state.data||{open:[],closed:[],alerts:[],signals:[],engine:null};}finally{state.loading=false;render();}
}
function init(){if(!el('strategy-tracker-root'))return;load();if(state.timer)clearInterval(state.timer);state.timer=setInterval(load,5000);}
window.initStrategyTracker=init;
})();
