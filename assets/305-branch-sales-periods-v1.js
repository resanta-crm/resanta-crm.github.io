(function (w) {
 'use strict';
 const sessions = new WeakMap();
 const refreshInterval = 15 * 60 * 1000;
 const display = w.crmSalesDisplay;
 const isoDate = value => new Date(value).toISOString().slice(0, 10);
 const dateLabel = value => value.split('-').reverse().join('.');
 const rangeLabel = (from, to) => dateLabel(from) + ' — ' + dateLabel(to);
 const amount = value => display.amount(value);
 const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
 const change = (a,b,first,second) => display.growth(display.difference(a,b,first,second)?.rate);
 function renderResult(data) {
  const missing = data.periods.flatMap(period => period.missing || []);
  const scope = data.include_triovist ? 'Витебский филиал · все торговые точки' :
   'Полевые продажи' + (data.manager ? ' · ' + data.manager : '');
  const cut = new Intl.DateTimeFormat('ru-RU', {
   dateStyle:'short', timeStyle:'short', timeZone:'Europe/Minsk'
  });
  const reportName=data.include_triovist?'Отчёт 1С по Витебскому филиалу':'Полевые продажи 1С';
  const reportDate=data.include_triovist?data.branch_source_message_at:data.source_message_at;
  const stamp=reportDate?'<p>'+reportName+' · '+esc(cut.format(new Date(reportDate)))+(data.include_triovist?' по Минску':'')+'</p>':'';
  const ranges=data.include_triovist?'<div class="s360-source-periods">'+data.periods.map(p=>
   '<p><b>Период '+esc(p.pos)+'</b><br>'+esc(rangeLabel(p.from_date,p.to_date))+'</p>').join('')+'</div>':'';
  const imvbrb=data.periods.filter(p=>p.imvbrb!=null).map(p=>'Период '+p.pos+' · '+amount(p.imvbrb));
  const source='<p>'+esc(scope)+'</p>'+stamp+ranges+
   (data.include_triovist?'<p>Первая строка берётся из «Итого» отчёта 1С по подразделению Витебск. Триовист, полевые продажи и ИМВБРБ входят в общий оборот. Срезы детализации по клиентам обновляются отдельной загрузкой.</p>'+
    (imvbrb.length?'<p>В том числе ИМВБРБ · '+esc(imvbrb.join(' / '))+'</p>':''):'');
  const gapsNote=missing.filter(slice=>!slice.field||!slice.triovist||slice.branch===false).slice(0,3).map(slice=>
   '<p>'+esc(rangeLabel(slice.from,slice.to))+' · '+(slice.branch===false?'нет отчёта по всем ТТ':'нет полного среза 1С по каналам')+'.</p>').join('');
  const help=w.crmWorkspaceHelp?.('Источники продаж',source+gapsNote)||
   '<details><summary>Источники продаж</summary>'+source+gapsNote+'</details>';
  if(!data.include_triovist)return help;
  const [first,second]=data.periods;
  const comparable=first.full_months&&second.full_months&&first.months===second.months;
  const channels=[['Витебский филиал','total'],['Триовист','triovist'],['Полевые продажи','field']];
  const rows=channels.map(([label,key])=>{
   const current=first[key],previous=second[key];
   const growth=comparable?change(current,previous,first,second):'—';
   return '<tr'+(key==='total'?' data-branch-total':'')+'><th scope="row">'+label+'</th><td>'+esc(amount(current))+'</td><td>'+esc(amount(previous))+'</td><td>'+growth+'</td></tr>';
  }).join('');
  return '<div class="s360-branch-channels"><div class="s360-head-actions"><h3>Продажи по каналам</h3>'+help+'</div>'+
   '<table aria-label="Сравнение продаж филиала по каналам"><thead><tr><th scope="col">Показатель</th>'+
   data.periods.map(p=>'<th scope="col">Период '+esc(p.pos)+'</th>').join('')+
   '<th scope="col" title="Более поздний период к более раннему">Изменение</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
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
  const headers=periods.map(p=>'<th scope="col">Период '+esc(p.pos)+'<small>'+esc(periodLabel([monthOf(p.from_date),monthOf(p.to_date)]))+'</small></th>').join('');
  const length=Math.max(...periods.map(p=>p.field_months?.length||0));
  const columns=Array.from({length},(_,i)=>{
   const [first,second]=periods.map(p=>p.field_months?.[i]);
   const cells=[first,second].map(month=>'<td>'+(month?'<b>'+esc(monthLabel(month.month))+'</b><strong title="'+
    esc(amount(month.field))+'">'+(month.field==null?'—':esc(amount(month.field)))+'</strong>':'—')+'</td>').join('');
   const growth=first?.complete&&second?.complete?change(first.field,second.field,first,second):'—';
   return '<tr>'+cells+'<td>'+growth+'</td></tr>';
  }).join('');
  return '<div class="s360-table-wrap"><table class="s360-table s360-branch-month-table" aria-label="Сравнение полевых продаж по месяцам"><caption>Оборот</caption><thead><tr>'+headers+
   '<th scope="col" title="Более поздний период к более раннему">Изменение</th></tr></thead><tbody>'+columns+'</tbody></table></div>';
 }

 function monthCalendar(dialog,maxMonth,onApply){
  let cursor,trigger,title;
  function paint(focus){
   const {from,to,year,anchor}=cursor,end=maxMonth();
   const thisYear=Number(end.slice(0,4));
   const grid=y=>'<section><h4>'+y+'</h4><div class="s360-month-grid">'+months.map((name,i)=>{
    const value=y+'-'+String(i+1).padStart(2,'0'),inside=value>=from&&value<=to;
    return button(name,'data-calendar-month="'+value+'" aria-pressed="'+inside+'" aria-label="'+esc(monthLabel(value))+'"'+
     (value>end||y<2023?' disabled':''),value===from||value===to);
   }).join('')+'</div></section>';
   dialog.innerHTML='<h3 id="s360-month-dialog-title">'+esc(title)+'</h3>'+
    '<p class="s360-month-preview" aria-live="polite">'+esc(periodLabel([from,to]))+'</p>'+
    '<p class="s360-muted">'+(anchor?'Выберите последний месяц или подтвердите один месяц.':'Нажмите на первый и последний месяцы диапазона.')+'</p>'+
    '<div class="s360-calendar-nav">'+button('‹','data-calendar-year="-1" aria-label="Предыдущий год"'+(year<=2023?' disabled':''))+
    button('›','data-calendar-year="1" aria-label="Следующий год"'+(year>=thisYear-1?' disabled':''))+'</div>'+
    '<div class="s360-calendar-years">'+grid(year)+grid(year+1)+'</div>'+
    '<div class="s360-calendar-footer">'+button('Отмена','data-calendar-cancel')+button('Выбрать','data-calendar-apply',true)+'</div>';
   if(focus)dialog.querySelector(focus)?.focus();
  }
  const show=(range,button,titleText)=>{
   const [from,to]=range,lastYear=Number(maxMonth().slice(0,4));
   trigger=button;title=titleText;
   cursor={from,to,year:Math.max(2023,Math.min(Number(from.slice(0,4)),lastYear-1)),anchor:''};
   paint();dialog.showModal();dialog.querySelector('[data-calendar-month="'+from+'"]')?.focus();
  };
  const handle=el=>{
   if(!cursor)return;
   if(el.dataset.calendarMonth){
    const value=el.dataset.calendarMonth;
    [cursor.from,cursor.to]=cursor.anchor?[cursor.anchor,value].sort():[value,value];
    cursor.anchor=cursor.anchor?'':value;paint('[data-calendar-month="'+value+'"]');
   }else if(el.dataset.calendarYear){
    cursor.year+=Number(el.dataset.calendarYear);paint('[data-calendar-year="'+el.dataset.calendarYear+'"]');
   }else if(el.hasAttribute('data-calendar-cancel'))dialog.close();
   else if(el.hasAttribute('data-calendar-apply')){
    const range=[cursor.from,cursor.to];
    dialog.close();onApply(range);
   }
  };
  dialog.addEventListener('close',()=>{trigger?.focus?.();cursor=null;});
  return {show,handle};
 }

 function mount(host,{actor,manager,db,onPeriods,onView}) {
  let session=sessions.get(host);
  if(session?.actor===actor){
   session.onPeriods=onPeriods;session.onView=onView;
   if(session.manager!==manager){session.manager=manager;void session.reload();}
   else session.refreshVisible?.();
   return;
  }
  session={actor,manager,request:0,periods:null,selected:null,today:null,salesDay:null,view:'overview',lastAttempt:0,loading:false,args:null,onPeriods,onView};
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
   button('По номенклатуре','data-branch-view="products" aria-pressed="false"')+
   '<span data-price-nav></span></div>'+
   '<div role="status" data-branch-status class="s360-muted"></div>'+
   '<div data-branch-overview><div data-branch-results></div>'+
    '<details class="s360-field-months" data-branch-year hidden><summary>Продажи с начала года</summary><div data-branch-year-chart></div></details>'+
    '<details class="s360-field-months" hidden><summary>Детализация полевых продаж по месяцам</summary><div data-field-months></div></details></div>'+
   '<div data-branch-products hidden></div><div data-branch-price hidden></div>';
  const $=selector=>host.querySelector(selector);
  const overview=$('[data-branch-overview]'),result=$('[data-branch-results]'),status=$('[data-branch-status]');
  const annual=$('[data-branch-year]'),annualRoot=$('[data-branch-year-chart]');
  const products=$('[data-branch-products]'),price=$('[data-branch-price]'),dialog=$('dialog');
  const periodControls=$('.s360-month-controls');
  const ranges=[...host.querySelectorAll('[data-branch-range]')],closed=$('[data-closed-month]');
  let calendarIndex=0;
  const calendar=monthCalendar(dialog,()=>monthOf(session.today),range=>{
   void load(readDates(session.selected.map((old,index)=>index===calendarIndex?range:old)));
  });
  function showYear(){
   const year=session.periods?Math.max(...session.periods.map(p=>Number(p.to_date.slice(0,4)))):0;
   const label=annual.querySelector('summary');
   annual.hidden=!year;
   if(!year)return;
   label.textContent='Продажи с начала года · '+year+' / '+(year-1);
   if(annual.open&&session.view==='overview')w.RESANTA_YEAR_SALES_V1?.mount(annualRoot,year);
  }
  annual.addEventListener('toggle',showYear);
  function showView(view){
   session.view=view;
   for(const el of host.querySelectorAll('[data-branch-view]')){
    const active=el.dataset.branchView===view;
    el.classList.toggle('primary',active);
    el.setAttribute('aria-pressed',String(active));
   }
   overview.hidden=view!=='overview';
   products.hidden=view!=='products';
   price.hidden=view!=='price';
   periodControls.hidden=view==='price';
   status.hidden=view==='price';
   session.onView?.(view);
   if(view==='overview')showYear();
   if(view==='price')w.RESANTA_CRM_SALES_PRICE?.mount(price,db,actor);
   if(view==='products')w.RESANTA_SALES_NOMENCLATURE_V1?.mount(products,{actor,db,manager:session.manager,periods:session.periods});
  }
  if(w.RESANTA_CRM_SALES_PRICE){
   Promise.resolve(db.rpc('crm_sales_price_permissions_v1',{})).then(({data,error})=>{
    if(!error&&data?.can_read&&sessions.get(host)===session){
     $('[data-price-nav]').innerHTML=button('Прайс','data-branch-view="price" aria-pressed="false"');
    }
   }).catch(()=>{});
  }
  function readDates(selected){
   const max=monthOf(session.today);
   const end=m=>m===max?(session.salesDay&&monthOf(session.salesDay)===m?session.salesDay:session.today):monthEnd(m);
   return dateArgs(selected.map(([from,to])=>({from_date:from+'-01',to_date:end(to)})));
  }
  async function load(args){
   const request=++session.request;
   session.args=args;
   session.loading=true;
   session.lastAttempt=Date.now();
   status.textContent='Загружаю продажи из 1С…';
   const active=()=>sessions.get(host)===session&&request===session.request;
   try{
    const {data,error}=await db.rpc('crm_branch_sales_periods_v1',{p_manager:session.manager,...args});
    if(error)throw error;
    if(!Array.isArray(data?.periods)||data.periods.length!==2)throw Error('Invalid branch sales result');
    if(!active())return;
    session.today=data.today;
    if(data.current_cutoff_date)session.salesDay=data.current_cutoff_date;
    else if(data.source_message_at)session.salesDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',
     year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(data.source_message_at));
    session.periods=data.periods;
    session.selected=datesOf(data.periods);
    for(const [i,input] of ranges.entries()){
     input.textContent=periodLabel(session.selected[i]);input.disabled=false;
    }
    closed.disabled=false;
    result.innerHTML=renderResult(data);
    $('[data-field-months]').innerHTML=renderMonthly(data.periods);
    $('[data-field-months]').parentElement.hidden=!$('[data-field-months]').firstElementChild;
    showYear();
    status.textContent='';
    session.onPeriods?.(data.periods);
    if(session.view==='products')showView('products');
   }catch(error){
    if(!active())return;
    status.textContent=error?.code==='22023'?'Выберите диапазон короче трёх лет.':'Не удалось загрузить продажи.';
    status.insertAdjacentHTML('beforeend',' '+button('Повторить','data-branch-retry'));
    $('[data-branch-retry]').onclick=()=>void load(args);
   }finally{
    if(active())session.loading=false;
   }
  }
  session.reload=()=>{
   // Keep the period when switching managers, but wipe results from the previous scope immediately.
   result.replaceChildren();
   $('[data-field-months]').replaceChildren();
   $('[data-field-months]').parentElement.hidden=true;
   const args=session.periods?dateArgs(session.periods):null;
   if(session.view==='products')w.RESANTA_SALES_NOMENCLATURE_V1?.mount(products,{actor,db,manager:session.manager,periods:null});
   return load(args);
  };
  session.refreshVisible=()=>{
   if(session.loading||session.view!=='overview'||w.document?.hidden||dialog.open||
      !host.isConnected||!host.getClientRects().length||Date.now()-session.lastAttempt<refreshInterval)return;
   void load(session.args);
  };
  const refreshTimer=w.setInterval?.(()=>{
   if(!host.isConnected||sessions.get(host)!==session){w.clearInterval(refreshTimer);return;}
   session.refreshVisible();
  },refreshInterval);
  host.onclick=event=>{
   const el=event.target.closest('button');
   if(!el||!host.contains(el))return;
   if(el.dataset.branchView){showView(el.dataset.branchView);return;}
   if(el.dataset.branchRange!==undefined&&session.selected){
    calendarIndex=Number(el.dataset.branchRange);
    calendar.show(session.selected[calendarIndex],el,calendarIndex?'Выберите период сравнения':'Выберите период');
   }else if(el.hasAttribute('data-closed-month')&&session.today){
    const [year,month]=session.today.split('-').map(Number);
    const recent=monthOf(isoDate(Date.UTC(year,month-2,1)));
    const previous=String(Number(recent.slice(0,4))-1)+recent.slice(4);
    void load(readDates([[recent,recent],[previous,previous]]));
   }else calendar.handle(el);
  };
  void load();
 }

 w.RESANTA_BRANCH_SALES_PERIODS_V1={mount,monthCalendar,periodLabel};
})(window);
