/* RESANTA CRM v23.6.22 · warehouse weekly-order presentation, event-driven only.
 * IMPORTANT: no MutationObserver and no polling. Heavy warehouse RPC runs only
 * when the warehouse page is explicitly opened/refreshed or cycle is changed.
 */
(function(){
'use strict';
if(window.RESANTA_WAREHOUSE_WEEKLY_V23622)return;
const $=id=>document.getElementById(id), n=v=>Number(v)||0;
function dbx(){try{return typeof db!=='undefined'?db:window.db}catch(_){return window.db}}
async function rpc(name,args={}){const d=dbx();if(!d)throw new Error('База ещё не готова');const call=()=>d.rpc(name,args);const out=typeof window.crmAuthRetryV236166==='function'?await window.crmAuthRetryV236166(call):await call();const {data,error}=out||{};if(error)throw error;return data}
function monthArg(){return window.crmWarehouseControlV1?.getMonthDate?.()||null}
function money(v){return n(v).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' BYN'}
let busy=false,lastRun=0;
async function enhance(force=false){
 const page=$('page-warehouse-control'),root=$('wc-v23620'),target=$('wc-workspace-order');
 if(!page?.classList.contains('active')||!target||busy||root?.querySelector('.wc-tab.active')?.dataset.mode!=='stockout')return;
 const now=Date.now(); if(!force&&now-lastRun<1500)return; lastRun=now; busy=true;
 try{
   const d=await rpc('warehouse_control_get_dashboard_v2',{p_month:monthArg()}); if(!d?.has_data||root.querySelector('.wc-tab.active')?.dataset.mode!=='stockout')return;
   const cycle=n(d.order_cycle_days)||7, skip=d.truck_decision==='SKIP';
   let box=$('wc-weekly-v23621');
   if(!box){box=document.createElement('div');box.id='wc-weekly-v23621';$('wc-workspace-order')?.append(box)}
   const summary=skip
     ?`<p>Следующую машину можно пропустить. На горизонте ${cycle} дней позиций для заказа нет.</p>`
     :`<p>Пополнение рассчитано до следующей машины, на ${cycle} дней. ${n(d.orderable_sku)} SKU · ${n(d.recommended_order_units).toLocaleString('ru-RU')} шт. · ${money(d.recommended_order_byn)}.</p>`;
   const options=[7,10,14,21].map(days=>`<option value="${days}" ${cycle===days?'selected':''}>${days}</option>`).join('');
   box.innerHTML=window.crmWorkspaceHelp('Горизонт автозаказа',summary+
     `<p>Перелимит рассчитывается по месячной норме.</p><div class="wc-cycle-fields"><label for="wc-cycle-select-v23621">Дней до следующей машины</label><select id="wc-cycle-select-v23621">${options}</select><button id="wc-cycle-save-v23621" class="btn-secondary">Сохранить</button></div>`);
   $('wc-cycle-save-v23621').onclick=async()=>{const days=parseInt($('wc-cycle-select-v23621').value,10)||7;try{await rpc('warehouse_control_set_order_cycle_v1',{p_days:days});await window.crmWarehouseControlV1?.open?.(true);setTimeout(()=>enhance(true),120)}catch(e){alert('Не удалось сохранить горизонт: '+(e?.message||e))}};
   const active=root.querySelector('.wc-tab.active')?.dataset?.mode;
   if(active==='stockout'){const th=[...root.querySelectorAll('#wc-body th')];if(th[2])th[2].textContent=`Прогноз мес. / цель ${cycle} дн.`;const ex=$('wc-export');if(ex)ex.textContent=`⬇ Скачать автозаказ на ${cycle} дней`}
 }catch(e){console.warn('Warehouse v23.6.22 presentation:',e)}finally{busy=false}
}
function hook(){
 const api=window.crmWarehouseControlV1;if(!api||api.__weekly23622)return false;
 const orig=api.open?.bind(api);if(typeof orig!=='function')return false;
 api.open=async function(...args){const r=await orig(...args);setTimeout(()=>enhance(true),120);return r};
 api.__weekly23622=true;return true;
}
function install(){hook();const page=$('page-warehouse-control');if(page?.classList.contains('active'))setTimeout(()=>enhance(false),150)}
[300,800,1500,3000].forEach(ms=>setTimeout(install,ms));
window.addEventListener('focus',()=>{if($('page-warehouse-control')?.classList.contains('active'))enhance(false)});
window.RESANTA_WAREHOUSE_WEEKLY_V23622=Object.freeze({version:'v23.6.320',monthAware:true,eventDriven:true,noPolling:true,noMutationObserver:true,physicalStockOnly:true,defaultOrderCycleDays:7});
})();
