/* RESANTA CRM v23.6.41 · WAREHOUSE STOCK TRUTH BANNER
 * Shows exact Vitebsk stock snapshot time and how many cost SKUs are absent from it.
 * Missing SKU never means zero: such rows are excluded server-side from auto-order/deficit/excess.
 * No polling, no MutationObserver.
 */
(function(){
'use strict';
if(window.RESANTA_WAREHOUSE_STOCK_TRUTH_V23641)return;
const V='v23.6.41',$=id=>document.getElementById(id);
function dbx(){try{return typeof db!=='undefined'?db:window.db}catch(_){return window.db}}
function fmtTs(v){if(!v)return'—';try{return new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Minsk',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})}catch(_){return String(v)}}
const esc=v=>String(v??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
async function load(){
 const host=$('wc-workspace-order');if(!host||$('wc-stock-truth-v23641'))return;
 const box=document.createElement('div');box.id='wc-stock-truth-v23641';host.append(box);
 const help=window.crmWorkspaceHelp;
 box.innerHTML=help('Физический остаток Витебска','Проверяю последний снимок 1С.');
 try{
  const d=dbx();
  const run=fn=>{const call=()=>d.rpc(fn,{});return typeof window.crmAuthRetryV236166==='function'?window.crmAuthRetryV236166(call):call()};
  const [fresh,meta]=await Promise.all([run('warehouse_control_get_freshness_v1'),run('warehouse_control_stock_truth_v23641')]);
  if(fresh.error)throw fresh.error;if(meta.error)throw meta.error;
  const f=fresh.data||{},miss=Number(meta.data?.missing_sku)||0;
  box.innerHTML=help('Физический остаток Витебска',
   `<p>Снимок от ${esc(f.vitebsk_stock_date||'—')} · загрузка ${esc(fmtTs(f.vitebsk_stock_loaded_at))}.</p>`+
   (miss?`<p>${miss} SKU отсутствуют в снимке. Для них остаток неизвестен, поэтому они исключены из автозаказа, дефицита и перелимита.</p>`:
    '<p>Все SKU расчёта найдены в файле остатков.</p>'));
 }catch(_){box.innerHTML=help('Физический остаток Витебска','Не удалось проверить источник остатка.')}
}
document.addEventListener('crm-warehouse-shell-ready',load);
load();
window.RESANTA_WAREHOUSE_STOCK_TRUTH_V23641=Object.freeze({version:V,noPolling:true,missingIsUnknown:true,autoOrderGuard:true});
})();
