/* Warehouse data sources and background preparation status. */
(function(){
'use strict';
if(window.RESANTA_WAREHOUSE_FRESHNESS_V23633)return;

const VERSION='v23.6.84';
const $=id=>document.getElementById(id);
let lastFreshness=null,lastRequest=null,lastMeta=null,busy=false,pollTimer=null,readyReloadedId=null,statusFlight=null;

function dbx(){try{return typeof db!=='undefined'?db:window.db}catch(_){return window.db}}
async function rpc(name,args={}){
  const d=dbx();if(!d)throw new Error('База ещё не готова');
  const call=()=>d.rpc(name,args);
  const out=typeof window.crmAuthRetryV236166==='function'?await window.crmAuthRetryV236166(call):await call();
  const {data,error}=out||{};if(error)throw error;return data
}
function active(){return !!$('page-warehouse-control')?.classList.contains('active')}
function dmy(v){if(!v)return'—';const s=String(v).slice(0,10).split('-');return s.length===3?`${s[2]}.${s[1]}.${s[0]}`:String(v)}
function hm(v){if(!v)return'—';try{return new Date(v).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}catch(_){return'—'}}
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function pill(label,date,ok,manual=false,loadedAt=null){
  const bg=manual?'#EFF6FF':ok?'#ECFDF5':'#FEF2F2',bd=manual?'#BFDBFE':ok?'#A7F3D0':'#FECACA',fg=manual?'#1E40AF':ok?'#166534':'#991B1B',icon=manual?'📦':ok?'✅':'⚠️';
  return `<div style="padding:8px 10px;border:1px solid ${bd};background:${bg};border-radius:9px;color:${fg};font-size:11px;line-height:1.35"><b>${icon} ${label}</b><br>${dmy(date)}${loadedAt?' · '+hm(loadedAt):''}${manual?' · ручная загрузка':''}</div>`
}
function ensureBox(){
  const root=$('wc-workspace-status');if(!root)return null;
  let box=$('wc-freshness-v23633');
  if(!box){
    box=document.createElement('div');box.id='wc-freshness-v23633';
    root.append(box)
  }
  return box
}
const activeRequest=status=>['pending','running','waiting'].includes(status);
function requestStatusHtml(){
  const r=lastRequest,f=lastFreshness||{},st=String(r?.status||'');
  const prepare='<button id="wc-prepare-order-v23680" class="primary">Запросить свежие данные</button>';
  const dates=`Себестоимость ${dmy(f.cost_date)} · остаток Витебска ${dmy(f.vitebsk_stock_date)} · продажи ${dmy(f.sales_date)}`;
  const sources=f.auto_sources_fresh?'':`<div class="wc-refresh-dates">${dates}</div>`;
  if(st==='pending'){
    const queued=Date.now()-Date.parse(r.requested_at)>60000;
    const delayed=Date.now()-Date.parse(r.requested_at)>300000;
    return sources+'<div class="wc-refresh-detail" role="status">'+
      (delayed?'Загрузчик 1С пока не принял запрос от '+hm(r.requested_at)+'. Расчёт доступен по последним загруженным данным.':
       queued?'Запрос в очереди. Обработка ещё не началась.':'Запрос принят. Ожидаю обработку.')+'</div>';
  }
  if(st==='waiting'||st==='running'){
    const missing=[!f.cost_fresh&&'себестоимость 1С',!f.vitebsk_stock_fresh&&'остаток Витебска',!f.sales_fresh&&'продажи'].filter(Boolean).join(', ');
    return sources+'<div class="wc-refresh-detail" role="status">'+
      (st==='running'?'Проверяю отчёты 1С.':missing?'Ожидаю свежие отчёты · '+esc(missing)+'.':'Данные пришли. Завершаю подготовку.')+'</div>';
  }
  if(st==='error'&&!f.auto_sources_fresh){
    return sources+'<div class="wc-refresh-detail" role="status">'+esc(r.message||'Не удалось получить свежие данные.')+'</div>'+prepare;
  }
  if(st==='ready'&&f.auto_sources_fresh&&lastMeta?.new_data_after_ready){
    return '<div class="wc-refresh-detail" role="status">Пришли новые отчёты. Нажмите «Обновить расчёт».</div>';
  }
  return sources+(f.auto_sources_fresh?'':prepare);
}
function bindPrepare(){
  const b=$('wc-prepare-order-v23680');if(b&&!b.dataset.boundV23680){b.dataset.boundV23680='1';b.onclick=prepareOrder}
}
function decorate(f){
  if(!f)return;lastFreshness=f;
  const box=ensureBox();if(!box)return;
  const ok=!!f.auto_sources_fresh;
  box.style.cssText=`margin:0 0 12px;padding:12px;border:1px solid ${ok?'#A7F3D0':'#FECACA'};background:${ok?'#F0FDF4':'#FFF7F7'};border-radius:11px`;
  const sources=`<div class="wc-freshness-sources">${pill('Себестоимость 1С',f.cost_date,!!f.cost_fresh,false,f.cost_loaded_at)}${pill('Остаток Витебск',f.vitebsk_stock_date,!!f.vitebsk_stock_fresh,false,f.vitebsk_stock_loaded_at)}${pill('Продажи',f.sales_date,!!f.sales_fresh,false,f.sales_loaded_at)}${pill('Чехов',f.chekhov_date,true,true,f.chekhov_loaded_at)}</div>`;
  box.innerHTML=`<div class="crm-workspace-heading"><b>${ok?'Данные для расчёта обновлены':'Для заказа нужны свежие данные'}</b>${window.crmWorkspaceHelp('Даты источников автозаказа',sources)}</div>${requestStatusHtml()}`;
  bindPrepare();applyOrderGuard()
}
function applyOrderGuard(){
  const ex=$('wc-export');if(!ex)return;
  const ok=!!lastFreshness?.auto_sources_fresh;
  ex.disabled=false;ex.style.opacity='';
  if(ok){
    ex.textContent='⬇ Excel автозаказ';
    ex.title='Выгрузить автозаказ по свежим данным';
    ex.dataset.staleAllowed='0';
    return
  }
  ex.textContent='⬇ Excel по последним данным';
  ex.title='Свежие отчёты ещё не пришли. Можно выгрузить только после подтверждения дат источников.';
  ex.dataset.staleAllowed='1'
}
function clearPoll(){if(pollTimer){clearTimeout(pollTimer);pollTimer=null}}
function schedulePoll(ms){
  clearPoll();
  if(!active())return;
  pollTimer=setTimeout(()=>{pollTimer=null;checkRequestStatus()},ms);
}
function getMode(){return document.querySelector('#wc-v23620 .wc-tab.active')?.dataset.mode;}
async function refreshCalculation(){
  await window.crmWarehouseControlV1?.open(true);
  if(getMode()==='overview')await window.crmWarehouseVitebsk360V1?.refresh();
}
async function recalcReady(rid){
  if(!rid||readyReloadedId===rid||!['overview','order'].includes(getMode()))return;
  readyReloadedId=rid;
  try{await refreshCalculation()}catch(e){readyReloadedId=null;throw e}
}
function checkRequestStatus(){
  if(!active())return;
  if(statusFlight)return statusFlight;
  statusFlight=(async()=>{
    try{
      const data=await rpc('warehouse_order_refresh_status_v23680');
      lastRequest=data?.request||null;lastMeta=data||null;
      decorate(data?.freshness);
      const st=lastRequest?.status;
      if(st==='ready'&&data?.freshness?.auto_sources_fresh)await recalcReady(lastRequest.id);
      schedulePoll(activeRequest(st)?15000:60000);
      return data;
    }catch(error){
      console.warn(VERSION+' request status',error);
      schedulePoll(60000);
    }
  })().finally(()=>{statusFlight=null;});
  return statusFlight;
}
async function prepareOrder(){
  if(busy)return;busy=true;
  const btn=$('wc-prepare-order-v23680');
  if(btn){btn.disabled=true;btn.textContent='Запрашиваю…'}
  try{
    await statusFlight;
    if(activeRequest(lastRequest?.status))return;
    const data=await rpc('warehouse_order_refresh_request_v23680');
    lastRequest=data?.request||null;lastMeta=data||null;decorate(data?.freshness||lastFreshness);
    if(lastRequest?.status==='ready')await recalcReady(lastRequest.id);
    schedulePoll(3000);
  }catch(e){alert('Не удалось запустить обновление данных: '+(e?.message||e))}
  finally{
    busy=false;
    if(btn?.isConnected){btn.disabled=false;btn.textContent='Запросить свежие данные'}
  }
}
async function manualRefresh(){
  const button=$('wc-refresh');if(!button||button.disabled)return;
  button.disabled=true;button.textContent='Обновляю расчёт…';
  try{
    const reloadedBefore=readyReloadedId;
    const data=await checkRequestStatus();
    if(data&&!data.freshness?.auto_sources_fresh){
      if(!activeRequest(data.request?.status))await prepareOrder();
    }else if(readyReloadedId===reloadedBefore){
      await refreshCalculation();
    }
  }catch(e){
    alert('Не удалось обновить расчёт: '+(e?.message||e));
  }finally{
    if(button.isConnected){button.disabled=false;button.textContent='↻ Обновить расчёт'}
  }
}
function bindRefresh(){
  const b=$('wc-refresh');
  if(b&&!b.dataset.freshnessV23680){b.dataset.freshnessV23680='1';b.onclick=manualRefresh}
}
function hook(){
  const api=window.crmWarehouseControlV1;if(!api)return false;
  if(!api.__freshnessV23680){
    const origOpen=typeof api.open==='function'?api.open.bind(api):null,origSwitch=typeof api.switchMode==='function'?api.switchMode.bind(api):null;
    if(origOpen){
      api.__freshnessOriginalOpen=origOpen;
      const w=async function(...args){
        const r=await origOpen(...args);
        bindRefresh();return r
      };
      w.__freshnessWrapped=true;api.open=w
    }
    if(origSwitch){
      api.switchMode=async function(...args){
        const r=await origSwitch(...args);
        setTimeout(()=>{bindRefresh();applyOrderGuard();bindPrepare()},20);return r
      }
    }
    api.__freshnessV23680=true
  }
  bindRefresh();
  if(active())checkRequestStatus();
  return true
}
function restoreAfterBaseRender(){
  try{
    if(lastFreshness)decorate(lastFreshness);
    bindRefresh();
    if(active())checkRequestStatus();
  }catch(e){console.warn(VERSION+' restore after warehouse render',e)}
}
window.crmWarehouseAfterRenderV23682=restoreAfterBaseRender;
window.crmWarehouseAfterRenderV23681=restoreAfterBaseRender;
function install(){hook()}
install();[250,700,1400,2600,5000].forEach(ms=>setTimeout(install,ms));
window.addEventListener('focus',()=>{if(active()){restoreAfterBaseRender()}},{passive:true});
window.crmWarehousePrepareOrderV23682=prepareOrder;
window.crmWarehousePrepareOrderV23680=prepareOrder;
window.RESANTA_WAREHOUSE_FRESHNESS_V23633=Object.freeze({
  version:VERSION,
  orderPrepareQueue:true,
  workerPollSeconds:15,
  retryNewMailSeconds:60,
  activeRequestPollSeconds:15,
  blocksStaleOrder:false,
  staleExportRequiresConfirmation:true,
  autoSources:['warehouse_cost','vitebsk_stock','sales'],
  chekhovManual:true,
  persistentAcrossWarehouseRenders:true,
  focusSafe:true,
  noMutationObserver:true
});
console.info('RESANTA warehouse freshness '+VERSION+' installed')
})();

(function(){try{if(window.RESANTA_WAREHOUSE_COMPACT_V23637||document.getElementById('warehouse-compact-loader-v23637'))return;const s=document.createElement('script');s.id='warehouse-compact-loader-v23637';s.src='./assets/51-warehouse-compact-days-v23637.js?_='+Date.now();s.async=true;document.head.appendChild(s)}catch(e){console.warn('warehouse compact loader',e)}})();
(function(){try{if(window.RESANTA_WAREHOUSE_STOCK_TRUTH_V23641||document.getElementById('warehouse-stock-truth-loader-v23641'))return;const s=document.createElement('script');s.id='warehouse-stock-truth-loader-v23641';s.src='./assets/54-warehouse-stock-truth-v23641.js?_='+Date.now();s.async=true;document.head.appendChild(s)}catch(e){console.warn('warehouse stock truth loader',e)}})();
(function(){try{if(window.RESANTA_WAREHOUSE_SMART_EXCESS_V23643||document.getElementById('warehouse-smart-excess-loader-v23643'))return;const s=document.createElement('script');s.id='warehouse-smart-excess-loader-v23643';s.src='./assets/55-warehouse-smart-excess-v23642.js?_='+Date.now();s.async=true;document.head.appendChild(s)}catch(e){console.warn('warehouse smart excess v23.6.43 loader',e)}})();
