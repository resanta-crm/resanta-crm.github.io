/* RESANTA CRM v23.6.45 · SMART EXCESS ROOT
 * Server truth: positive sales only, 1/3/6 calendar months, recent receipt, next-6-month seasonal analogue, trend.
 * Guaranteed Excel-compatible .xls export without SheetJS dependency.
 * Root fix v23.6.45: navigation click interceptor no longer captures the "Excel перелимит" button.
 * No polling / no MutationObserver / no automatic stock decisions.
 */
(function(){
'use strict';
if(window.RESANTA_WAREHOUSE_SMART_EXCESS_V23645)return;
const V='v23.6.45', $=id=>document.getElementById(id), n=v=>Number(v)||0;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const qty=v=>n(v).toLocaleString('ru-RU',{maximumFractionDigits:2});
const money=v=>n(v).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const dmy=v=>{if(!v)return'—';const a=String(v).slice(0,10).split('-');return a.length===3?`${a[2]}.${a[1]}.${a[0]}`:String(v)};
let search='',offset=0,limit=100,lastData=null,busy=false;
function dbx(){try{return typeof db!=='undefined'?db:window.db}catch(_){return window.db}}
async function rpc(args){const d=dbx();if(!d)throw new Error('База ещё не готова');const call=()=>d.rpc('warehouse_control_get_excess_smart_v23642',args);const out=typeof window.crmAuthRetryV236166==='function'?await window.crmAuthRetryV236166(call):await call();const {data,error}=out||{};if(error)throw error;return data}
function cls(c){return ({dead:'dead',recent:'recent',seasonal:'seasonal',accelerating:'good',healthy:'good',overstock:'over'})[c]||'over'}
function css(){if($('wc-smart-excess-css-v23643'))return;const s=document.createElement('style');s.id='wc-smart-excess-css-v23643';s.textContent=`#wc-body .wse-wrap{overflow:auto}#wc-body .wse{width:100%;border-collapse:collapse;min-width:460px;font-size:11px}#wc-body .wse th,#wc-body .wse td{padding:9px 8px;border-bottom:1px solid var(--border);vertical-align:top;text-align:left}#wc-body .wse th{position:sticky;top:0;background:#F8FAFC;z-index:3}#wc-body .wse-sku{min-width:155px}#wc-body .wse-badge{display:inline-flex;padding:4px 7px;border-radius:999px;font-weight:800;font-size:10px}#wc-body .wse-badge.dead{background:#FEE2E2;color:#991B1B}#wc-body .wse-badge.recent{background:#DBEAFE;color:#1D4ED8}#wc-body .wse-badge.seasonal{background:#FEF3C7;color:#92400E}#wc-body .wse-badge.good{background:#DCFCE7;color:#166534}#wc-body .wse-badge.over{background:#FFEDD5;color:#9A3412}#wc-body .wse-mini{font-size:9px;color:var(--sub);margin-top:3px;line-height:1.35}#wc-body .wse-action{font-weight:700;line-height:1.35;margin-top:5px}#wc-body .wse-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px}#wc-body .wse-tools input{flex:1;min-width:155px}#wc-body .wse-why{margin-top:5px;padding:5px 7px;border-radius:7px;background:#F8FAFC;font-size:10px;color:#334155}`;document.head.appendChild(s)}
async function load(){
 if(busy)return;
 const root=$('wc-body');if(!root)return;
 const live=()=>root===$('wc-body')&&document.querySelector('#wc-v23620 .wc-tab.active')?.dataset.mode==='excess';
 busy=true;css();
 root.innerHTML='<div class="card">Загружаю перелимит…</div>';
 try{
  const data=await rpc({p_search:search,p_limit:limit,p_offset:offset});
  if(live()){lastData=data;render(data)}
 }catch(e){if(live())root.innerHTML='<div class="wc-alert red"><b>Не удалось загрузить перелимит.</b><br>'+esc(e?.message||e)+'</div>'}
 finally{busy=false}
}
function rowDetail(row,stockDate){
 const help=window.crmWorkspaceHelp;
 const sales=`<p>Продажи за 1 / 3 / 6 месяцев · ${qty(row.sales_1m)} / ${qty(row.sales_3m)} / ${qty(row.sales_6m)} шт. Возвраты исключены. Последняя продажа · ${dmy(row.last_sale_month)}.</p>`;
 const stock=`<p>Остаток на ${dmy(stockDate)} · ${qty(row.stock)} шт. Средний спрос · ${qty(row.monthly_demand)} шт./мес. Запас · ${row.days_cover==null?'—':qty(row.days_cover)+' дн.'}. Нормальный остаток · ${qty(row.norm_target_qty)} шт.</p>`;
 const context=`<p>Стоимость излишка · ${money(row.excess_cost_byn)} BYN. Последний приход · ${dmy(row.recent_receipt_month)}. Спрос в аналогичном периоде · ${qty(row.upcoming6_analog_qty)} шт.</p>`;
 return help('Анализ спроса и решение по '+row.sku,sales+stock+context+
  '<p><b>'+esc(row.smart_action||'')+'</b></p><p>'+esc(row.decision_reason||'')+'</p>',{floating:true});
}
function render(data){
 const root=$('wc-body');if(!root)return;
 const rows=Array.isArray(data?.rows)?data.rows:[],total=Number(data?.total)||0;
 const body=rows.map(r=>`<tr><td class="wse-sku"><b>${esc(r.sku)}</b><div>${esc(r.product||'')}</div></td>
  <td><b>${qty(r.stock)}</b></td><td><b>${qty(r.excess_qty)}</b></td>
  <td><div class="crm-workspace-heading"><span class="wse-badge ${cls(r.smart_class)}">${esc(r.smart_label)}</span>${rowDetail(r,data.stock_date)}</div></td></tr>`).join('')
  ||'<tr><td colspan="4" style="text-align:center;padding:20px;color:var(--sub)">Перелимита по выбранному фильтру нет.</td></tr>';
 root.innerHTML=`<div class="wse-tools"><b style="font-size:14px">Перелимит</b>${window.crmWorkspaceHelp('Расчёт перелимита','<p>Снимок Витебска от '+esc(dmy(data.stock_date))+'. Учитываются продажи за 1, 3 и 6 месяцев, сезон и последние поступления.</p><p>«На слив» — позиции без длительных продаж, свежего поступления и подтверждённого сезонного спроса.</p>')}<input id="wse-search" placeholder="Артикул или товар" value="${esc(search)}"><button id="wse-find">Найти</button><button class="primary" id="wse-xls" type="button">⬇ Excel перелимит</button></div><div class="wse-wrap"><table class="wse"><thead><tr><th>Артикул / товар</th><th>Остаток, шт.</th><th>Лишних, шт.</th><th>Решение</th></tr></thead><tbody>${body}</tbody></table></div><div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px"><span style="font-size:10px;color:var(--sub)">Показано ${rows.length} из ${total}</span><div><button id="wse-prev" ${offset<=0?'disabled':''}>← Назад</button> <button id="wse-next" ${offset+limit>=total?'disabled':''}>Вперёд →</button></div></div>`;const inp=$('wse-search');$('wse-find').onclick=()=>{search=inp.value.trim();offset=0;load()};inp.onkeydown=e=>{if(e.key==='Enter')$('wse-find').click()};$('wse-prev').onclick=()=>{offset=Math.max(0,offset-limit);load()};$('wse-next').onclick=()=>{offset+=limit;load()};$('wse-xls').onclick=async e=>{e.preventDefault();e.stopPropagation();await exportExcel()}}
async function allRows(){let out=[],off=0;for(let i=0;i<30;i++){const d=await rpc({p_search:search,p_limit:500,p_offset:off});const a=Array.isArray(d?.rows)?d.rows:[];out.push(...a);off+=a.length;if(a.length<500||off>=Number(d?.total||0))break}return out}
function xmlCell(v,type='String'){const x=String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');return `<Cell><Data ss:Type="${type}">${x}</Data></Cell>`}
async function exportExcel(){const btn=$('wse-xls');if(btn){btn.disabled=true;btn.textContent='⏳ Готовлю Excel…'}try{const rows=await allRows();if(!rows.length)throw new Error('Нет строк для выгрузки');const headers=['Артикул','Товар','Остаток','Продажи 1 мес','Продажи 3 мес','Продажи 6 мес','Спрос/мес','Дней запаса','Нормальный остаток','Лишних шт','Лишних BYN','Последняя продажа','Последний приход','Аналог спроса ближайших 6 мес','Класс','Почему','Решение'];const data=[headers,...rows.map(r=>[r.sku,r.product,n(r.stock),n(r.sales_1m),n(r.sales_3m),n(r.sales_6m),n(r.monthly_demand),r.days_cover==null?'':n(r.days_cover),n(r.norm_target_qty),n(r.excess_qty),n(r.excess_cost_byn),r.last_sale_month||'',r.recent_receipt_month||'',n(r.upcoming6_analog_qty),r.smart_label,r.decision_reason,r.smart_action])];const table=data.map((row,ri)=>'<Row>'+row.map((v,ci)=>xmlCell(v,ri>0&&[2,3,4,5,6,7,8,9,10,13].includes(ci)&&v!==''?'Number':'String')).join('')+'</Row>').join('');const xml=`<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Умный перелимит"><Table>${table}</Table></Worksheet></Workbook>`;const blob=new Blob(['\uFEFF'+xml],{type:'application/vnd.ms-excel;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='Перелимит_умный_'+new Date().toISOString().slice(0,10)+'.xls';a.style.display='none';document.body.appendChild(a);a.click();setTimeout(()=>{try{a.remove();URL.revokeObjectURL(url)}catch(_){}},3000)}catch(e){alert('Не удалось выгрузить Excel перелимита: '+(e?.message||e))}finally{if(btn&&document.body.contains(btn)){btn.disabled=false;btn.textContent='⬇ Excel перелимит'}}}
document.addEventListener('click',event=>{
 const tab=event.target?.closest?.('#wc-v23620 .wc-tab[data-mode="excess"]');if(!tab)return;
 event.preventDefault();event.stopImmediatePropagation();
 window.crmWarehouseControlV1?.activateTab?.('excess');
 offset=0;search='';load();
},true);
window.crmWarehouseSmartExcessV23645=Object.freeze({version:V,open:load,exportExcel,noPolling:true,noMutationObserver:true,serverTruth:true,excelNoDependency:true,excelClickRootFixed:true});
window.RESANTA_WAREHOUSE_SMART_EXCESS_V23645=true;
console.info('RESANTA smart excess '+V+' installed');
})();
