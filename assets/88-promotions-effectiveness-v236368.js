/* RESANTA CRM v23.6.368 · PROMOTIONS SERVER EFFECTIVENESS · MISSING MO2 PRICE
 * One lightweight server RPC instead of loading full purchase_history into browser.
 * New promotions: exact promotion_items SKU scope.
 * Legacy promotions: historical tolerant scope on server.
 * No polling. Refreshes only on Promotions render/open with a short cache.
 */
(function(){
'use strict';
if(window.RESANTA_PROMOTIONS_EFFECTIVENESS_V236132)return;
const V='v23.6.368',TTL=60000,S={rows:new Map(),early:new Map(),earlyFlights:new Map(),loaded:false,flight:null,at:0};
const safe=v=>String(v??'');
const num=v=>{const n=Number(v);return Number.isFinite(n)?n:0};
const money=v=>num(v).toLocaleString('ru-RU',{minimumFractionDigits:0,maximumFractionDigits:2})+' BYN';
function monthTitle(v){
  const m=safe(v).slice(5,7),n={'01':'Январь','02':'Февраль','03':'Март','04':'Апрель','05':'Май','06':'Июнь','07':'Июль','08':'Август','09':'Сентябрь','10':'Октябрь','11':'Ноябрь','12':'Декабрь'};
  return n[m]||safe(v);
}
function shortDate(v){const s=safe(v);return /^\d{4}-\d{2}-\d{2}$/.test(s)?s.slice(8,10)+'.'+s.slice(5,7):s}
function calendarBreakdown(e){
  const now=(typeof TODAY==='string'?TODAY:new Date().toISOString()).slice(0,7);
  return (Array.isArray(e?.calendar_month_breakdown)?e.calendar_month_breakdown:[]).filter(month=>safe(month.month).slice(0,7)<=now);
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
    stats[0].querySelector('.promo54-prelaunch-v236362')?.remove();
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
  box.innerHTML='<span class="promo-eff-chip-v236132">'+(e.scope_mode==='exact_sku'?'Точные SKU · '+num(e.item_count):'Исторический охват')+'</span>'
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
  const live=window.RESANTA_PROMOTIONS360_V1?.getPromotion(p.id)??S.early.get(p.id);
  if(live?.completion_source==='closing_report')return {sales:num(live.completion_sales),label:'По итогу закрытия',quality:'good',source:'closing_report'};
  if(live?.verification==='closing_conflict')return {sales:null,label:'Сверить итог закрытия',quality:'warn'};
  if(['draft_manager','pending_df','pending_dfs','waiting_manager','approved','rejected'].includes(p.status))return {sales:null,label:'Акция не запущена',quality:'muted'};
  if(live?.verification==='rejected'||live?.verification==='not_started')return {sales:null,label:'Акция не запущена',quality:'muted'};
  if(live?.confirmed_1c===true)return {sales:num(live.verified_sales),label:live.sales_through?'1С по '+shortDate(live.sales_through):'1С подтверждено',quality:'good'};
  if(live?.time_status==='active'&&e?.sales_source!=='confirmed_manual')return {sales:null,label:'Нужна сверка за даты акции',quality:'warn'};
  if(e?.sales_exact===true&&e.client_match_mode==='client_id'&&!e.manual_conflict&&e.data_quality!=='future')return {sales:num(e.current_sales_1c),label:'1С подтверждено',quality:'good'};
  if(p.status==='completed'&&p.closed_at&&p.closed_by&&p.confirmed_sales!=null&&!e?.manual_conflict)return {sales:num(p.confirmed_sales),label:'По итогу закрытия',quality:'good',source:'closing_report'};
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
}
function detailHtml(p,e){
  const ui=window.RESANTA_PROMOTIONS360_V1,live=ui?.getPromotion(p.id)??S.early.get(p.id);
  if(!ui?.effectiveness)return '';
  const fact=detailFact(p,e);
  const early=live?.early_shipments;
  const terms=live?.items?.length?ui.promotionItems(live.items):'';
  const content=ui.effectiveness({...p,...live,confirmed_1c:fact.sales!=null&&!fact.source,verified_sales:fact.sales,
    completion_sales:fact.sales,completion_source:live?.completion_source??fact.source,early_shipments:early});
  return '<div class="promo-eff-detail-v236132" id="promo-eff-detail-v236132">'+content+
   '<section class="p360-panel p360-terms"><h3>Условия по артикулам</h3><div data-promo-terms'+
    (terms?'':' data-promo-terms-loading')+'>'+(terms||'Загружаю условия…')+'</div></section></div>';
}
async function loadTerms(id,box){
  const slot=box.querySelector('[data-promo-terms-loading]');
  const read=window.RESANTA_PROMOTIONS_MO2_SELECTOR_V236123?.readSaved;
  if(!slot)return;
  try{
    let items;
    if(read)items=await read(id);
    else{
      const d=typeof db!=='undefined'?db:window.db;
      const {data,error}=await d.from('promotion_items').select('sku,product_name,discount_pct,promo_price_vat')
        .eq('promotion_id',id).order('sku');
      if(error)throw error;
      items=data;
    }
    if(slot.isConnected)slot.innerHTML=window.RESANTA_PROMOTIONS360_V1.promotionItems(items)||'Скидка по артикулам не указана.';
  }catch(_){if(slot.isConnected)slot.textContent='Не удалось загрузить сохранённые условия.';}
}
async function loadEarly(p){
  if(!['waiting_manager','approved','in_work','completed'].includes(p.status))return;
  if(window.RESANTA_PROMOTIONS360_V1?.getPromotion(p.id)||S.early.has(p.id))return;
  const now=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Minsk'});
  const mode=p.status==='completed'||p.end_date<now?'completed':
    p.start_date>now?'planned':p.status==='waiting_manager'?'pending':'active';
  if(S.earlyFlights.has(mode))return S.earlyFlights.get(mode);
  const d=typeof db!=='undefined'?db:window.db;
  if(!d)return;
  const work=(async()=>{
    const {data,error}=await d.rpc('crm_promotions360_overview_v1',{p_mode:mode});
    if(error)throw error;
    for(const row of (Array.isArray(data?.rows)?data.rows:[]))S.early.set(row.id,row);
    if(!S.early.has(p.id))S.early.set(p.id,null);
    if(typeof promotionDetailId!=='undefined'&&S.early.has(promotionDetailId)){
      window.RESANTA_PROMOTIONS_CONTROL_V236125?.repaint();patchDetail(promotionDetailId);
    }
  })().catch(e=>console.warn(V+' early shipments RPC',e)).finally(()=>S.earlyFlights.delete(mode));
  S.earlyFlights.set(mode,work);
  return work;
}
function patchDetail(id){
  const p=promotion(id),e=row(p),root=document.getElementById('promotion-detail-body');if(!p||!root)return;
  moveMonthNote(root);
  if(!window.RESANTA_PROMOTIONS360_V1?.effectiveness)return;
  root.classList.add('promo-compact-tracking');
  if(e)reconcileDetail(root,p,e);
  root.querySelector('#promo-eff-detail-v236132')?.remove();
  const tmp=document.createElement('div');tmp.innerHTML=detailHtml(p,e);const node=tmp.firstElementChild;if(!node)return;
  const ctrl=root.querySelector('.promo-control-v236125');if(ctrl)ctrl.insertAdjacentElement('afterend',node);else root.prepend(node);
  void loadTerms(id,node);
  loadEarly(p);
}
function patchAll(){if(!active())return;style();patchBridges();patchCards();try{if(typeof promotionDetailId!=='undefined'&&promotionDetailId)patchDetail(promotionDetailId)}catch(_){}}
async function load(force=false){
  if(!active())return null;
  if(force)S.early.clear();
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
window.RESANTA_PROMOTIONS_EFFECTIVENESS_V236132=Object.freeze({version:V,server:true,exactNewSku:true,legacySafe:true,noPolling:true,ensure:()=>load(false),getRows:()=>S.rows,getRow:id=>S.rows.get(safe(id))||null,getMonitoring:id=>S.early.get(id),refresh:()=>load(true),repaint:patchAll});
})();
