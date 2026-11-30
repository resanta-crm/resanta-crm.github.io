(function (w) {
 'use strict';
 const sessions = new WeakMap();
 const money = new Intl.NumberFormat('ru-RU', {minimumFractionDigits:2, maximumFractionDigits:2});
 const integerDate = value => Date.parse(value + 'T00:00:00Z');
 const isoDate = value => new Date(value).toISOString().slice(0, 10);
 const dateLabel = value => value.split('-').reverse().join('.');
 const rangeLabel = (from, to) => dateLabel(from) + ' — ' + dateLabel(to);
 const amount = value => value == null ? '—' : money.format(value) + ' BYN';
 const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));

 function comparePeriods(one, two) {
  if (!one.complete || !two.complete) return null;
  if (one.full_months && two.full_months && one.months === two.months) {
   return one.total - two.total;
  }
  const oneDuration = integerDate(one.to_date) - integerDate(one.from_date);
  const twoDuration = integerDate(two.to_date) - integerDate(two.from_date);
  return oneDuration === twoDuration ? one.total - two.total : null;
 }

 function renderResult(data) {
  const [one, two] = data.periods;
  const delta = comparePeriods(one, two);
  const signed = value => (value > 0 ? '+' : '') + amount(value);
  const pct = delta !== null && two.total > 0
   ? new Intl.NumberFormat('ru-RU', {style:'percent', maximumFractionDigits:1, signDisplay:'exceptZero'}).format(delta / two.total)
   : '';
  const cards = data.periods.map(period => {
   const missing = period.missing || [];
   const gaps = missing.slice(0, 3).map(slice => esc(rangeLabel(slice.from, slice.to))).join(', ');
   const hint = period.complete ? '' : '<p class="s360-muted">Нет полного среза 1С' +
    (gaps ? ' за ' + gaps : '') + (missing.length > 3 ? ' и ещё ' + (missing.length - 3) : '') + '.</p>';
   return '<div class="s360-compare-card"><div>Период ' + esc(period.pos) + ' · ' +
    esc(rangeLabel(period.from_date, period.to_date)) + '</div><strong>' +
    esc(period.complete ? amount(period.total) : '—') + '</strong>' + hint +
    (data.include_triovist ? '<p class="s360-muted">Полевые продажи · ' + esc(amount(period.field)) +
     '<br>Триовист · ' + esc(amount(period.triovist)) + '</p>' : '') + '</div>';
  });
  const status = delta === null
   ? (one.complete && two.complete ? 'Выберите периоды одинаковой длительности или одинаковое число полных месяцев.' :
      'Для сравнения нужны данные 1С за оба периода.')
   : 'Разница · период 1 к периоду 2';
  const scope = data.include_triovist ? 'Весь филиал · полевые продажи и Триовист' :
   'Полевые продажи' + (data.manager ? ' · ' + data.manager : '');
  const timestamp = data.source_message_at ? new Intl.DateTimeFormat('ru-RU', {
   dateStyle:'short', timeStyle:'short', timeZone:'Europe/Minsk'
  }).format(new Date(data.source_message_at)) : '';
  return '<p class="s360-muted">' + esc(scope) + (timestamp ? ' · последний срез полевых продаж 1С · ' + esc(timestamp) : '') +
   '</p><div class="s360-compare-grid">' + cards.join('') +
   '<div class="s360-compare-card"><div>Сравнение продаж</div><strong>' +
   esc(delta === null ? '—' : signed(delta)) + (pct ? ' · ' + esc(pct) : '') +
   '</strong><p class="s360-muted">' + esc(status) + '</p></div></div>';
 }

 const months = ['Янв','Фев','Мар','Апр','Май','Июн','Июл','Авг','Сен','Окт','Ноя','Дек'];
 const monthOf = value => value.slice(0,7);
 const monthLabel = value => months[Number(value.slice(5,7))-1]+' '+value.slice(0,4);
 const periodLabel = range => range[0]===range[1]?monthLabel(range[0]):range.map(monthLabel).join(' — ');
 const datesOf = p => [[monthOf(p[0].from_date),monthOf(p[0].to_date)],[monthOf(p[1].from_date),monthOf(p[1].to_date)]];
 const monthEnd = value => {
  const [year,month]=value.split('-').map(Number);
  return isoDate(Date.UTC(year,month,0));
 };
 const dateArgs = p => ({p_from:p[0].from_date,p_to:p[0].to_date,
  p_previous_from:p[1].from_date,p_previous_to:p[1].to_date});
 const button = (label,attrs,primary=false) =>
  '<button type="button" class="s360-btn'+(primary?' primary':'')+'" '+attrs+'>'+esc(label)+'</button>';
 function renderMonthly(periods) {
  if(!periods.some(p=>p.field_months?.length))return '';
  const headers=periods.map(p=>'<th>Период '+esc(p.pos)+' · '+esc(periodLabel([monthOf(p.from_date),monthOf(p.to_date)]))+'</th>').join('');
  const length=Math.max(...periods.map(p=>p.field_months?.length||0));
  const columns=Array.from({length},(_,i)=>'<tr>'+periods.map(p=>{
   const month=p.field_months?.[i];
   return '<td>'+(month?'<b>'+esc(monthLabel(month.month))+'</b><br>'+esc(amount(month.field)):'—')+'</td>';
  }).join('')+'</tr>').join('');
  return '<div class="s360-table-wrap"><table class="s360-table"><thead><tr>'+headers+
   '</tr></thead><tbody>'+columns+'</tbody></table></div>';
 }

 function mount(host,{actor,manager,db,onPeriods,onView}) {
  let session=sessions.get(host);
  if(session?.actor===actor){
   session.onPeriods=onPeriods;session.onView=onView;
   if(session.manager!==manager){session.manager=manager;void session.reload();}
   return;
  }
  session={actor,manager,request:0,periods:null,selected:null,today:null,salesDay:null,view:'overview',onPeriods,onView};
  sessions.set(host,session);
  host.innerHTML='<div class="s360-month-controls" aria-label="Периоды продаж">'+
   '<div><span id="s360-main-period-label">Основной период</span>'+button('Выбрать период',
    'data-branch-range="0" aria-haspopup="dialog" aria-describedby="s360-main-period-label" disabled')+'</div>'+
   '<div><span id="s360-compare-period-label">Период сравнения</span>'+button('Выбрать период сравнения',
    'data-branch-range="1" aria-haspopup="dialog" aria-describedby="s360-compare-period-label" disabled')+'</div>'+
   button('Последний закрытый месяц','data-closed-month disabled')+'</div>'+
   '<dialog class="s360-month-dialog" aria-labelledby="s360-month-dialog-title"></dialog>'+
   '<div class="s360-tabs s360-sales-views" aria-label="Разделы продаж">'+
   button('Обзор продаж','data-branch-view="overview" aria-pressed="true"',true)+
   button('По номенклатуре','data-branch-view="products" aria-pressed="false"')+'</div>'+
   '<div role="status" data-branch-status class="s360-muted"></div>'+
   '<div data-branch-overview><div data-branch-results></div>'+
    '<details class="s360-field-months" hidden><summary>Детализация полевых продаж по месяцам</summary><div data-field-months></div></details></div>'+
   '<div data-branch-products hidden></div>';
  const $=selector=>host.querySelector(selector);
  const overview=$('[data-branch-overview]'),result=$('[data-branch-results]'),status=$('[data-branch-status]');
  const products=$('[data-branch-products]'),dialog=$('dialog');
  const ranges=[...host.querySelectorAll('[data-branch-range]')],closed=$('[data-closed-month]');
  let cursor=null;
  function showView(view){
   session.view=view;
   for(const el of host.querySelectorAll('[data-branch-view]')){
    const active=el.dataset.branchView===view;
    el.classList.toggle('primary',active);
    el.setAttribute('aria-pressed',String(active));
   }
   overview.hidden=view!=='overview';
   products.hidden=view!=='products';
   session.onView?.(view);
   if(view==='products')w.RESANTA_SALES_NOMENCLATURE_V1?.mount(products,{actor,db,manager:session.manager,periods:session.periods});
  }
  function readDates(selected){
   const max=monthOf(session.today);
   const end=m=>m===max?(session.salesDay&&monthOf(session.salesDay)===m?session.salesDay:session.today):monthEnd(m);
   return dateArgs(selected.map(([from,to])=>({from_date:from+'-01',to_date:end(to)})));
  }
  async function load(args){
   const request=++session.request;
   status.textContent='Загружаю продажи из 1С…';
   const active=()=>sessions.get(host)===session&&request===session.request;
   try{
    const {data,error}=await db.rpc('crm_branch_sales_periods_v1',{p_manager:session.manager,...args});
    if(error)throw error;
    if(!Array.isArray(data?.periods)||data.periods.length!==2)throw Error('Invalid branch sales result');
    if(!active())return;
    session.today=data.today;
    if(data.source_message_at)session.salesDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',
     year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(data.source_message_at));
    session.periods=data.periods;
    session.selected=datesOf(data.periods);
    for(const [i,input] of ranges.entries()){
     input.textContent=periodLabel(session.selected[i]);input.disabled=false;
    }
    closed.disabled=false;
    result.innerHTML=renderResult(data);
    $('[data-field-months]').innerHTML=renderMonthly(data.periods);
    $('.s360-field-months').hidden=!$('[data-field-months]').firstElementChild;
    status.textContent='';
    session.onPeriods?.(data.periods);
    if(session.view==='products')showView('products');
   }catch(error){
    if(!active())return;
    status.textContent=error?.code==='22023'?'Выберите диапазон короче трёх лет.':'Не удалось загрузить продажи.';
    status.insertAdjacentHTML('beforeend',' '+button('Повторить','data-branch-retry'));
    $('[data-branch-retry]').onclick=()=>void load(args);
   }
  }
  session.reload=()=>{
   // Keep the period when switching managers, but wipe results from the previous scope immediately.
   result.replaceChildren();
   $('[data-field-months]').replaceChildren();
   $('.s360-field-months').hidden=true;
   const args=session.periods?dateArgs(session.periods):null;
   if(session.view==='products')w.RESANTA_SALES_NOMENCLATURE_V1?.mount(products,{actor,db,manager:session.manager,periods:null});
   return load(args);
  };
  function calendar(focus){
   const {from,to,year,index,anchor}=cursor,end=monthOf(session.today);
   const thisYear=Number(end.slice(0,4));
   const grid=y=>'<section><h4>'+y+'</h4><div class="s360-month-grid">'+months.map((name,i)=>{
    const value=y+'-'+String(i+1).padStart(2,'0'),inside=value>=from&&value<=to;
    return button(name,'data-calendar-month="'+value+'" aria-pressed="'+inside+'" aria-label="'+esc(monthLabel(value))+'"'+
     (value>end||y<2023?' disabled':''),value===from||value===to);
   }).join('')+'</div></section>';
   dialog.innerHTML='<h3 id="s360-month-dialog-title">'+(index?'Выберите период сравнения':'Выберите период')+'</h3>'+
    '<p class="s360-month-preview" aria-live="polite">'+esc(periodLabel([from,to]))+'</p>'+
    '<p class="s360-muted">'+(anchor?'Выберите последний месяц или подтвердите один месяц.':'Нажмите на первый и последний месяцы диапазона.')+'</p>'+
    '<div class="s360-calendar-nav">'+button('‹','data-calendar-year="-1" aria-label="Предыдущий год"'+(year<=2023?' disabled':''))+
    button('›','data-calendar-year="1" aria-label="Следующий год"'+(year>=thisYear-1?' disabled':''))+'</div>'+
    '<div class="s360-calendar-years">'+grid(year)+grid(year+1)+'</div>'+
    '<div class="s360-calendar-footer">'+button('Отмена','data-calendar-cancel')+button('Выбрать','data-calendar-apply',true)+'</div>';
   if(focus)dialog.querySelector(focus)?.focus();
  }
  host.onclick=event=>{
   const el=event.target.closest('button');
   if(!el||!host.contains(el))return;
   if(el.dataset.branchView){showView(el.dataset.branchView);return;}
   if(el.dataset.branchRange!==undefined&&session.selected){
    const index=Number(el.dataset.branchRange),[from,to]=session.selected[index];
    cursor={index,from,to,year:Math.max(2023,Math.min(Number(from.slice(0,4)),Number(session.today.slice(0,4))-1)),anchor:''};
    calendar();dialog.showModal();dialog.querySelector('[data-calendar-month="'+from+'"]')?.focus();
   }else if(el.hasAttribute('data-closed-month')&&session.today){
    const [year,month]=session.today.split('-').map(Number);
    const recent=monthOf(isoDate(Date.UTC(year,month-2,1)));
    const previous=String(Number(recent.slice(0,4))-1)+recent.slice(4);
    void load(readDates([[recent,recent],[previous,previous]]));
   }else if(el.dataset.calendarMonth&&cursor){
    const value=el.dataset.calendarMonth;
    [cursor.from,cursor.to]=cursor.anchor?[cursor.anchor,value].sort():[value,value];
    cursor.anchor=cursor.anchor?'':value;
    calendar('[data-calendar-month="'+value+'"]');
   }else if(el.dataset.calendarYear&&cursor){
    cursor.year+=Number(el.dataset.calendarYear);
    calendar('[data-calendar-year="'+el.dataset.calendarYear+'"]');
   }else if(el.hasAttribute('data-calendar-cancel')){
    dialog.close();
   }else if(el.hasAttribute('data-calendar-apply')&&cursor){
    const range=session.selected.map((old,i)=>i===cursor.index?[cursor.from,cursor.to]:old);
    dialog.close();void load(readDates(range));
   }
  };
  dialog.addEventListener('close',()=>{if(cursor)ranges[cursor.index].focus();cursor=null;});
  session.onView?.('overview');
  void load();
 }

 w.RESANTA_BRANCH_SALES_PERIODS_V1={mount};
})(window);
