/* RESANTA CRM v23.6.368 · PROMOTIONS SERVER EFFECTIVENESS · MISSING MO2 PRICE
 * One lightweight server RPC instead of loading full purchase_history into browser.
 * New promotions: exact promotion_items SKU scope.
 * Legacy promotions: historical tolerant scope on server.
 * No polling. Refreshes only on Promotions render/open with a short cache.
 */
(function(){
'use strict';
if(window.RESANTA_PROMOTIONS_EFFECTIVENESS_V236132)return;
const V='v23.6.368',TTL=60000,S={rows:new Map(),loaded:false,flight:null,at:0};
const safe=v=>String(v??'');
const num=v=>{const n=Number(v);return Number.isFinite(n)?n:0};
const money=v=>num(v).toLocaleString('ru-RU',{minimumFractionDigits:0,maximumFractionDigits:2})+' BYN';
function monthRu(v){
  const m=safe(v).slice(5,7),n={'01':'январе','02':'феврале','03':'марте','04':'апреле','05':'мае','06':'июне','07':'июле','08':'августе','09':'сентябре','10':'октябре','11':'ноябре','12':'декабре'};
  return n[m]||'предыдущем месяце';
}
function monthTitle(v){
  const m=safe(v).slice(5,7),n={'01':'Январь','02':'Февраль','03':'Март','04':'Апрель','05':'Май','06':'Июнь','07':'Июль','08':'Август','09':'Сентябрь','10':'Октябрь','11':'Ноябрь','12':'Декабрь'};
  return n[m]||safe(v);
}
function shortDate(v){const s=safe(v);return /^\d{4}-\d{2}-\d{2}$/.test(s)?s.slice(8,10)+'.'+s.slice(5,7):s}
function calendarBreakdown(e){return Array.isArray(e?.calendar_month_breakdown)?e.calendar_month_breakdown:[]}
function calendarBreakdownHtml(e){
  const a=calendarBreakdown(e);if(!a.length)return'';
  return a.map(x=>'<b>'+esc(monthTitle(x.month))+'</b>: '+esc(money(x.sales))+' / '+esc(num(x.qty).toLocaleString('ru-RU',{maximumFractionDigits:2}))+' шт.'+(x.boundary_partial?' <span style="color:var(--am)">(граница акции '+esc(shortDate(x.period_from))+'–'+esc(shortDate(x.period_to))+')</span>':'')).join(' · ');
}
function calendarBoundaryNote(e){
  const a=calendarBreakdown(e),partial=a.filter(x=>x?.boundary_partial);
  if(!partial.length)return'';
  return '🗓 1С по календарным месяцам: '+a.map(x=>monthTitle(x.month)+' — '+money(x.sales)+' / '+num(x.qty).toLocaleString('ru-RU',{maximumFractionDigits:2})+' шт.').join('; ')+'. Неполный месяц показан справочно: 1С не позволяет отделить продажи до/после границы акции, поэтому он не засчитывается автоматически в выполнение плана.';
}
const esc=v=>safe(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function active(){return document.getElementById('page-promotions')?.classList.contains('active')}
function row(p){return S.rows.get(safe(p?.id))||null}
function promotion(id){try{return (allPromotions||[]).find(x=>safe(x.id)===safe(id))||null}catch(_){return null}}
function confirmed(p){return p?.confirmed_sales!==null&&p?.confirmed_sales!==undefined&&p?.confirmed_sales!==''}
function actualSales(p,e){
  if(e&&e.effective_sales!==null&&e.effective_sales!==undefined&&e.effective_sales!=='')return num(e.effective_sales);
  return confirmed(p)?num(p.confirmed_sales):num(e?.current_sales_1c);
}
function cardId(card){
  const d=card?.querySelector?.('[data-v2368-id]')?.dataset?.v2368Id;if(d)return safe(d);
  const b=[...(card?.querySelectorAll?.('button')||[])].find(x=>/Открыть/i.test(safe(x.textContent)));
  const m=safe(b?.getAttribute?.('onclick')).match(/[0-9a-f]{8}-[0-9a-f-]{27,}/i);return m?m[0]:'';
}
function deltaInfo(e,p){
  if(!e)return{html:'',tone:'muted',value:null};
  if(!e.baseline_comparable)return{html:'База: несопоставима с точным периодом — доп. оборот не считаем',tone:'muted',value:null};
  const d=e.incremental_sales==null?(actualSales(p,e)-num(e.baseline_sales)):num(e.incremental_sales);
  return{html:'Доп. оборот: '+(d>=0?'+':'')+money(d),tone:d<0?'bad':'good',value:d};
}
function qualityInfo(e){
  const q=safe(e?.data_quality),m=safe(e?.client_match_mode);
  if(e?.manual_conflict)return{html:'🔴 Ручной итог конфликтует с подтверждёнными данными 1С',tone:'bad'};
  if(q==='client_match_ambiguous')return{html:'🔴 Неоднозначное сопоставление клиента 1С',tone:'bad'};
  if(m==='name_unique_fallback'||m==='name_only')return{html:'🟠 Клиент сопоставлен по названию',tone:'warn'};
  if(q==='exact_closed_month')return{html:'✅ Точный закрытый месяц 1С',tone:'good'};
  if(q==='exact_zero_period')return{html:'✅ Точный нулевой факт 1С',tone:'good'};
  if(q==='exact_zero_live')return{html:'🟢 Пока точный нулевой факт 1С',tone:'good'};
  if(q==='exact_snapshots')return{html:'✅ Точный период по снимкам 1С',tone:'good'};
  if(q==='snapshot_live')return{html:'🟢 Текущий период по снимкам 1С',tone:'good'};
  if(q==='live_month')return{html:'🟢 Текущий накопительный месяц 1С',tone:'good'};
  if(q==='future')return{html:'Акция ещё не началась',tone:'muted'};
  return{html:'🟡 Предварительно по календарному месяцу',tone:'warn'};
}
function financeInfo(e){
  if(!e)return{html:'Финансовая окупаемость: нет данных',tone:'muted'};
  if(e.required_margin_pct!=null)return{html:'Для окупаемости нужна маржа ≥ '+num(e.required_margin_pct).toFixed(1)+'%',tone:'warn'};
  if(e.baseline_comparable&&num(e.incremental_sales)<=0&&num(e.evaluation_cost)>0)return{html:'Затраты есть, доп. оборот не подтверждён',tone:'bad'};
  return{html:'ROI: нужна себестоимость / валовая прибыль',tone:'muted'};
}
function style(){if(document.getElementById('promo-eff-style-v236132'))return;const s=document.createElement('style');s.id='promo-eff-style-v236132';s.textContent=`
.promo-eff-v236132{margin-top:7px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:10px;color:var(--sub)}
.promo-eff-chip-v236132{border:1px solid var(--border);background:#fff;border-radius:999px;padding:4px 7px;white-space:nowrap}
.promo-eff-chip-v236132.good{color:var(--g);border-color:#bbf7d0;background:#f0fdf4}.promo-eff-chip-v236132.bad{color:var(--r);border-color:#fecaca;background:#fef2f2}.promo-eff-chip-v236132.warn{color:var(--am);border-color:#fde68a;background:#fffbeb}.promo-eff-chip-v236132.muted{color:var(--sub);background:#f8fafc}
.promo-eff-detail-v236132{margin-top:12px;border:1px solid #dbe7f3;background:#fbfdff;border-radius:11px;padding:11px}.promo-eff-detail-grid-v236132{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-top:8px}.promo-eff-detail-cell-v236132{background:#fff;border:1px solid var(--border);border-radius:8px;padding:8px}.promo-eff-detail-cell-v236132 small{display:block;color:var(--sub);font-size:9px;text-transform:uppercase}.promo-eff-detail-cell-v236132 b{display:block;margin-top:3px;font-size:13px}.promo-eff-table-v236132{width:100%;border-collapse:collapse;margin-top:9px;font-size:10px}.promo-eff-table-v236132 th,.promo-eff-table-v236132 td{padding:6px;border-top:1px solid var(--border);text-align:left;vertical-align:top}.promo-eff-note-v236132{font-size:10px;color:var(--sub);line-height:1.4;margin-top:7px}
@media(max-width:700px){.promo-eff-detail-grid-v236132{grid-template-columns:1fr}.promo-eff-table-v236132{font-size:9px}}
`;document.head.appendChild(s)}
function patchBridges(){
  try{
    const cur=window.promoAutoSales||promoAutoSales;
    if(typeof cur==='function'&&!cur.__serverEffV236132){const base=cur,fn=function(p){const e=row(p);return e?num(e.current_sales_1c):base.apply(this,arguments)};fn.__serverEffV236132=true;fn.__base=base;window.promoAutoSales=fn;try{promoAutoSales=fn}catch(_){}}
  }catch(_){}
  try{
    const cur=window.promoEffectiveSales||promoEffectiveSales;
    if(typeof cur==='function'&&!cur.__serverEffV236132){const base=cur,fn=function(p){const e=row(p);return e?actualSales(p,e):base.apply(this,arguments)};fn.__serverEffV236132=true;fn.__base=base;window.promoEffectiveSales=fn;try{promoEffectiveSales=fn}catch(_){}}
  }catch(_){}
  try{
    const cur=window.promoMetric||promoMetric;
    if(typeof cur==='function'&&!cur.__serverEffV236132){const base=cur,fn=function(p){const m=base.apply(this,arguments)||{},e=row(p);if(!e)return m;const sales=actualSales(p,e),plan=num(p?.sales_plan);return{...m,sales,plan,completion:plan>0?sales/plan*100:0}};fn.__serverEffV236132=true;fn.__base=base;window.promoMetric=fn;try{promoMetric=fn}catch(_){}}
  }catch(_){}
  try{
    const old=window.RESANTA_PROMOTIONS_MANAGEMENT_V23654;
    if(old&&!old.serverEffectivenessV236132){const baseTruth=old.salesTruth;const truth=function(p){const e=row(p);if(!e)return typeof baseTruth==='function'?baseTruth(p):null;const exact=!!e.sales_exact;return{kind:safe(e.sales_source)|| (exact?'server_exact':'server_preliminary'),sales:actualSales(p,e),label:safe(e.sales_label),exact,manualConflict:!!e.manual_conflict,confirmed:e.confirmed_sales,calendarSales:num(e.current_sales_calendar_month),coveredFullMonthSales:num(e.covered_full_month_sales)}};window.RESANTA_PROMOTIONS_MANAGEMENT_V23654=Object.freeze({...old,salesTruth:truth,serverEffectivenessV236132:true});}
  }catch(_){}
}
function patchCard(card,p,e){
  if(!card||!p||!e)return;
  const stats=[...card.querySelectorAll('.promo-grid .promo-stat')];
  if(stats[0]){
    const val=stats[0].querySelector('.promo-stat-value');if(val)val.textContent=money(actualSales(p,e));
    let sub=stats[0].querySelector('.promo54-truth');if(!sub){sub=document.createElement('div');sub.className='promo54-truth';stats[0].appendChild(sub)}
    const q=qualityInfo(e);sub.className='promo54-truth '+((q.tone==='good')?'promo54-exact':'promo54-prelim');sub.textContent=safe(e.sales_label)||q.html;
    let pre=stats[0].querySelector('.promo54-prelaunch-v236362');
    if(num(e.prelaunch_sales)>0||num(e.prelaunch_qty)>0){
      if(!pre){pre=document.createElement('div');pre.className='promo54-prelaunch-v236362';stats[0].appendChild(pre)}
      pre.style.cssText='font-size:10px;color:var(--g);font-weight:700;line-height:1.35;margin-top:4px';
      pre.textContent='📦 Заранее в '+monthRu(e.prelaunch_month)+': '+money(e.prelaunch_sales)+' / '+num(e.prelaunch_qty).toLocaleString('ru-RU',{maximumFractionDigits:2})+' шт. · в план не входит';
    }else if(pre)pre.remove();
    let cal=stats[0].querySelector('.promo54-calendar-v236363');
    const calText=calendarBoundaryNote(e);
    if(calText){
      if(!cal){cal=document.createElement('div');cal.className='promo54-calendar-v236363';stats[0].appendChild(cal)}
      cal.style.cssText='font-size:10px;color:var(--am);font-weight:700;line-height:1.35;margin-top:4px';
      cal.textContent=calText;
    }else if(cal)cal.remove();
  }
  if(stats[1]&&num(p.sales_plan)<=0){
    const lab=stats[1].querySelector('.promo-stat-label'),val=stats[1].querySelector('.promo-stat-value'),prog=stats[1].querySelector('.promo-progress');
    if(lab)lab.textContent='План продаж';if(val)val.textContent='Не задан';if(prog)prog.style.display='none';
  }
  if(stats[2]){
    const lab=stats[2].querySelector('.promo-stat-label'),val=stats[2].querySelector('.promo-stat-value');
    if(lab)lab.textContent=e.baseline_comparable?'База: тот же период прошлого года':'База / прошлый год';
    if(val)val.textContent=money(e.baseline_sales);
    const old=[...stats[2].querySelectorAll('div')].filter(x=>x!==lab&&x!==val);
    old.forEach(x=>{if(x!==lab&&x!==val)x.style.display='none'});
    let note=stats[2].querySelector('.promo-eff-base-note-v236203');
    if(!note){note=document.createElement('div');note.className='promo-eff-base-note-v236203';note.style.cssText='font-size:10px;color:var(--sub);line-height:1.35;margin-top:4px';stats[2].appendChild(note)}
    note.style.display='block';note.textContent=e.baseline_comparable?'Сопоставимый полный календарный период.':'Справочная база: точного сопоставимого периода для этой акции нет.';
  }
  card.querySelector('.promo-eff-v236132')?.remove();
  const d=deltaInfo(e,p),q=qualityInfo(e),fin=financeInfo(e),box=document.createElement('div');box.className='promo-eff-v236132';
  const preChip=(num(e.prelaunch_sales)>0||num(e.prelaunch_qty)>0)
    ?'<span class="promo-eff-chip-v236132 good">📦 Заранее: '+esc(money(e.prelaunch_sales))+' / '+esc(num(e.prelaunch_qty).toLocaleString('ru-RU',{maximumFractionDigits:2}))+' шт.</span>'
    :'';
  box.innerHTML='<span class="promo-eff-chip-v236132">'+(e.scope_mode==='exact_sku'?'Точные SKU · '+num(e.item_count):'Исторический охват')+'</span>'
    +preChip
    +'<span class="promo-eff-chip-v236132 '+esc(q.tone)+'">'+esc(q.html)+'</span>'
    +'<span class="promo-eff-chip-v236132 '+esc(d.tone)+'">'+esc(d.html)+'</span>'
    +'<span class="promo-eff-chip-v236132 '+esc(fin.tone)+'">'+esc(fin.html)+'</span>';
  const ctrl=card.querySelector('.promo-control-v236125');if(ctrl)ctrl.insertAdjacentElement('afterend',box);else card.appendChild(box);
}
function patchCards(){
  const list=document.getElementById('promo-list');if(!list)return;
  list.querySelectorAll('.promo-card').forEach(card=>{const p=promotion(cardId(card)),e=row(p);if(p&&e)patchCard(card,p,e)});
  try{window.RESANTA_PROMOTIONS_CONTROL_V236125?.repaint?.()}catch(_){}
  // Control repaint rebuilds its block, so keep our compact efficiency strip after it.
  list.querySelectorAll('.promo-card').forEach(card=>{const p=promotion(cardId(card)),e=row(p);if(p&&e)patchCard(card,p,e)});
}
function detailFact(p,e){
  const live=window.RESANTA_PROMOTIONS360_V1?.getPromotion(p.id);
  if(live?.confirmed_1c===true)return {sales:num(live.verified_sales),label:live.sales_through?'1С по '+shortDate(live.sales_through):'1С подтверждено',quality:'good'};
  if(live?.time_status==='active'&&e?.sales_source!=='confirmed_manual')return {sales:null,label:'Нужна сверка за даты акции',quality:'warn'};
  if(e?.sales_exact===true&&e.client_match_mode==='client_id'&&!e.manual_conflict&&e.data_quality!=='future')return {sales:num(e.current_sales_1c),label:'1С подтверждено',quality:'good'};
  if(e?.sales_source==='confirmed_manual'&&!e.manual_conflict&&e.confirmed_sales!=null)return {sales:num(e.confirmed_sales),label:'Подтверждено руководителем',quality:'good'};
  return {sales:null,label:'Нужна сверка за даты акции',quality:'warn'};
}
function moveMonthNote(root){
  const note=[...root.querySelectorAll('.promo-warning')].find(el=>el.textContent.includes('Продажи из 1С доступны помесячно'));
  if(!note||!window.RESANTA_PROMOTIONS360_V1?.bindSalesHelp)return;
  const help=document.createElement('div');
  help.className='promo-month-help';
  help.dataset.p360Help='';
  help.innerHTML='<button type="button" class="p360-btn p360-help-button" aria-label="Справка о неполном периоде" aria-expanded="false" aria-controls="promo-month-note">✦</button>'+
   '<div class="p360-help-text" id="promo-month-note" hidden><p>Продажи из 1С доступны помесячно. Для неполного месяца без точного среза руководитель подтверждает сумму при закрытии.</p></div>';
  note.replaceWith(help);
  window.RESANTA_PROMOTIONS360_V1.bindSalesHelp(help);
}
function reconcileDetail(root,p,e){
  const f=detailFact(p,e),plan=num(p.sales_plan);
  const [sales,progress,baseline]=root.querySelectorAll('.promo-grid .promo-stat');
  const label=sales?.querySelector('.promo-stat-label'),value=sales?.querySelector('.promo-stat-value');
  if(label)label.textContent='Факт за даты акции';
  if(value)value.textContent=f.sales==null?'—':money(f.sales);
  const planText=progress?.querySelector('.promo-stat-value');
  const completed=plan>0&&f.sales!=null?f.sales/plan*100:null;
  if(planText)planText.textContent=(plan>0?money(plan):'План не задан')+(completed!=null?' / '+Math.round(completed)+'%':'');
  const [elapsedValue,planValue,paceValue]=root.querySelectorAll('.promo-control-v236125 .promo-control-value-v236125');
  if(planValue&&paceValue){
    const pace=completed==null?null:Math.round(completed-parseFloat(elapsedValue.textContent));
    planValue.textContent=completed==null?'—':Math.round(completed)+'%';
    paceValue.textContent=pace==null?'—':(pace>0?'+':'')+pace+' п.п.';
    paceValue.style.color=pace==null?'var(--sub)':pace<0?'var(--r)':'var(--g)';
  }
  if(baseline&&(f.sales==null||!e.baseline_comparable))baseline.hidden=true;
  const assessment=[...root.querySelectorAll('.card')].find(card=>card.textContent.trim().startsWith('Оценка:'));
  const description=assessment?.children[1];
  if(description&&(f.sales==null||!e.baseline_comparable))description.textContent=f.sales==null?f.label:'Для сравнения нужна сопоставимая база прошлого года.';
}
function detailHtml(p,e){
  const f=detailFact(p,e),plan=num(p.sales_plan);
  const completion=plan>0&&f.sales!=null?f.sales/plan*100:null;
  const d=f.sales!=null?deltaInfo(e,p):{value:null,html:''};
  const q={html:f.label,tone:f.quality},fin=financeInfo(e),exact=e.scope_mode==='exact_sku';
  const recon=e.manual_conflict
    ?'<div class="promo-eff-note-v236132" style="color:var(--r);font-weight:700">Сверка: руководителем подтверждено '+money(e.confirmed_sales)+'; минимум, который точно подтверждён 1С внутри акции, '+money(e.covered_full_month_sales)+'. Продажи по всем затронутым календарным месяцам: '+money(e.current_sales_calendar_month)+'.</div>'
    :(safe(e.sales_source)==='confirmed_manual'?'<div class="promo-eff-note-v236132">Подтверждено руководителем: <b>'+money(e.confirmed_sales)+'</b>. 1С по затронутым календарным месяцам: <b>'+money(e.current_sales_calendar_month)+'</b> — справочно, пока границы неполного периода не восстановлены точными снимками.</div>':'');
  const preNote=(num(e.prelaunch_sales)>0||num(e.prelaunch_qty)>0)
    ?'<div class="promo-eff-note-v236132" style="color:var(--g);font-weight:700">📦 До старта акции, в '+esc(monthRu(e.prelaunch_month))+', клиенту уже было отгружено по тем же SKU: '+esc(money(e.prelaunch_sales))+' / '+esc(num(e.prelaunch_qty).toLocaleString('ru-RU',{maximumFractionDigits:2}))+' шт. Это подготовка менеджера и в процент выполнения плана акции не входит.</div>'
    :'';
  const calendar=calendarBreakdownHtml(e);
  const calendarNote=calendar?'<details class="promo-eff-note-v236132"><summary>Календарный оборот 1С</summary><div>'+calendar+'</div></details>':'';
  let h='<div class="promo-eff-detail-v236132" id="promo-eff-detail-v236132"><b>📈 Эффективность акции</b><div class="promo-eff-detail-grid-v236132">'
   +'<div class="promo-eff-detail-cell-v236132"><small>Факт за даты акции</small><b>'+(f.sales==null?'—':money(f.sales))+'</b></div>'
   +'<div class="promo-eff-detail-cell-v236132"><small>Отгружено заранее</small><b>'+money(e.prelaunch_sales)+' / '+num(e.prelaunch_qty).toLocaleString('ru-RU',{maximumFractionDigits:2})+' шт.</b></div>'
   +'<div class="promo-eff-detail-cell-v236132"><small>Всего с отгрузкой до старта</small><b>'+(f.sales==null?'—':money(f.sales+num(e.prelaunch_sales)))+'</b></div>'
   +'<div class="promo-eff-detail-cell-v236132"><small>База</small><b>'+money(e.baseline_sales)+'</b></div>'
   +'<div class="promo-eff-detail-cell-v236132"><small>Доп. оборот</small><b>'+(d.value==null?'Не считается':((d.value>=0?'+':'')+money(d.value)))+'</b></div>'
   +'<div class="promo-eff-detail-cell-v236132"><small>Расход / резерв</small><b>'+money(e.actual_spend)+' / '+money(e.reserved_budget)+'</b></div>'
   +'<div class="promo-eff-detail-cell-v236132"><small>Выполнение плана</small><b>'+(completion==null?'—':completion.toFixed(1)+'%')+'</b></div>'
   +'<div class="promo-eff-detail-cell-v236132"><small>Охват</small><b>'+(exact?num(e.item_count)+' точных SKU':'Исторический')+'</b></div></div>'
   +'<div class="promo-eff-note-v236132"><b>'+esc(q.html)+'</b></div>'
   +preNote
   +calendarNote
   +recon
   +'<div class="promo-eff-note-v236132"><b>'+esc(d.html)+'</b></div>'
   +'<div class="promo-eff-note-v236132"><b>'+esc(fin.html)+'</b></div>'
   +'<div class="promo-eff-note-v236132">'+esc(e.financial_note||'Для точного ROI нужна себестоимость или валовая прибыль.')+'</div>';
  const items=Array.isArray(e.items)?e.items:[];
  if(exact&&items.length){
    h+='<details style="margin-top:8px"><summary style="cursor:pointer;font-weight:700">SKU акции · '+items.length+'</summary><div style="overflow:auto"><table class="promo-eff-table-v236132"><thead><tr><th>SKU</th><th>Товар</th><th>Цена до</th><th>Скидка</th><th>Цена акции</th><th>Продажи по затронутым месяцам 1С</th></tr></thead><tbody>'
      +items.map(x=>{const hasPrice=x.base_price_vat!==null&&x.base_price_vat!==undefined&&Number(x.base_price_vat)>0;return '<tr><td><b>'+esc(x.sku)+'</b></td><td>'+esc(x.product_name||'—')+'</td><td>'+(hasPrice?money(x.base_price_vat):'<span style="color:var(--am);font-weight:700">Нет цены в текущем МО2</span>')+'</td><td>'+(hasPrice&&x.discount_pct!==null&&x.discount_pct!==undefined?num(x.discount_pct).toLocaleString('ru-RU',{maximumFractionDigits:2})+'%':'—')+'</td><td>'+(hasPrice&&x.promo_price_vat!==null&&x.promo_price_vat!==undefined?money(x.promo_price_vat):'—')+'</td><td><b>'+money(x.current_sales_calendar_month)+'</b></td></tr>'}).join('')
      +'</tbody></table></div></details>';
  }else if(!exact){h+='<div class="promo-eff-note-v236132">Старая акция: товарный охват сохранён по историческим фильтрам. Новые акции считаются строго по выбранным SKU.</div>'}
  return h+'</div>';
}
function patchDetail(id){
  const p=promotion(id),e=row(p),root=document.getElementById('promotion-detail-body');if(!p||!root)return;
  moveMonthNote(root);
  if(!e)return;
  reconcileDetail(root,p,e);
  root.querySelector('#promo-eff-detail-v236132')?.remove();
  const tmp=document.createElement('div');tmp.innerHTML=detailHtml(p,e);const node=tmp.firstElementChild;
  const ctrl=root.querySelector('.promo-control-v236125');if(ctrl)ctrl.insertAdjacentElement('afterend',node);else root.prepend(node);
}
function patchAll(){if(!active())return;style();patchBridges();patchCards();try{if(typeof promotionDetailId!=='undefined'&&promotionDetailId)patchDetail(promotionDetailId)}catch(_){}}
async function load(force=false){
  if(!active())return null;
  if(!force&&S.loaded&&Date.now()-S.at<TTL){patchAll();return S.rows}
  if(S.flight)return S.flight;
  S.flight=(async()=>{const d=typeof db!=='undefined'?db:window.db;if(!d)return null;const {data,error}=await d.rpc('crm_promotions_effectiveness_v236203');if(error)throw error;S.rows.clear();(Array.isArray(data)?data:[]).forEach(x=>S.rows.set(safe(x.promotion_id),x));S.loaded=true;S.at=Date.now();patchAll();try{window.dispatchEvent(new CustomEvent('resanta:promotions-effectiveness',{detail:{version:V}}))}catch(_){}return S.rows})().catch(e=>console.warn(V+' effectiveness RPC',e)).finally(()=>{S.flight=null});
  return S.flight;
}
function installHooks(){
  style();patchBridges();
  const rr=window.renderPromotions;
  if(typeof rr==='function'&&!rr.__promoEffectivenessV236132){const base=rr,fn=function(){const out=base.apply(this,arguments);setTimeout(()=>{patchAll();load(false)},0);return out};fn.__promoEffectivenessV236132=true;fn.__base=base;window.renderPromotions=fn;try{renderPromotions=fn}catch(_){}}
  const od=window.openPromotionDetail;
  if(typeof od==='function'&&!od.__promoEffectivenessV236132){const base=od,fn=function(id){const out=base.apply(this,arguments);setTimeout(()=>{patchDetail(id);load(false)},0);return out};fn.__promoEffectivenessV236132=true;fn.__base=base;window.openPromotionDetail=fn;try{openPromotionDetail=fn}catch(_){}}
}
installHooks();[100,400,1000,2500].forEach(ms=>setTimeout(()=>{installHooks();if(active())load(false)},ms));
window.RESANTA_PROMOTIONS_EFFECTIVENESS_V236132=Object.freeze({version:V,server:true,exactNewSku:true,legacySafe:true,noPolling:true,ensure:()=>load(false),getRows:()=>S.rows,getRow:id=>S.rows.get(safe(id))||null,refresh:()=>load(true),repaint:patchAll});
})();
