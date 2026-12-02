(function(w){
 'use strict';
 const sessions=new WeakMap();
 const size=25;
 const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3});
 const money=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
 const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
 const units=v=>v==null?'—':number.format(v)+' шт.';
 const amounts=v=>v==null?'—':money.format(v)+' BYN';
 const date=value=>value.split('-').reverse().join('.');
 const button=(label,action,attr='',primary=false)=>'<button type="button" class="s360-btn'+(primary?' primary':'')+
  '" data-sku-action="'+action+'" '+attr+'>'+esc(label)+'</button>';
 const option=(value,selected)=>'<option value="'+esc(value)+'"'+(value===selected?' selected':'')+'>'+esc(value)+'</option>';
 const periodKey=rows=>JSON.stringify(rows?.map(x=>[x.from_date,x.to_date])||null);

 function mount(host,{actor,db,manager,periods}){
  const prior=sessions.get(host);
  if(prior?.actor===actor){
   const managerChanged=prior.manager!==manager;
   const changed=managerChanged||periodKey(prior.periods)!==periodKey(periods);
   prior.manager=manager;prior.periods=periods;
   if(changed)prior.reloadReport(true);
   if(managerChanged||Date.now()-prior.signalsAt>180000)void prior.reloadSignals();
   return;
  }
  const state={actor,manager,periods,groups:[],catalog:[],catalogCount:0,catalogOffset:0,catalogRequest:0,category:'',subgroup:'',
   search:'',sku:null,view:'items',offset:0,report:null,request:0,signalRequest:0,signalsAt:0};
  sessions.set(host,state);
  host.innerHTML='<section class="s360-nom-panel"><h3>Продажи по номенклатуре</h3>'+
   '<form class="s360-nom-filters"><label>Группа прайса<select data-nom-category></select></label>'+
   '<label>Подгруппа<select data-nom-subgroup></select></label>'+
   '<label>Артикул или наименование<input type="search" maxlength="120" data-nom-search placeholder="Например, 67/4/1 или конвектор"></label>'+
   '<button class="s360-btn primary" type="submit">Найти</button></form>'+
   '<div data-nom-selected></div>'+
   '<details class="s360-nom-stock"><summary data-nom-stock-title>Снова в наличии на складе Витебска</summary>'+
    '<div data-nom-stock role="status"></div></details>'+
   '<details class="s360-nom-catalog"><summary>Выбрать артикул из прайса</summary><div data-nom-catalog></div></details>'+
   '<div class="s360-tabs s360-nom-tabs" aria-label="Разрез номенклатуры">'+
    button('Товары','items','aria-pressed="true"',true)+button('Клиенты','clients','aria-pressed="false"')+'</div>'+
   '<div data-nom-report aria-live="polite"></div></section>';
  const $=selector=>host.querySelector(selector);
  const selects=[$('[data-nom-category]'),$('[data-nom-subgroup]')];
  const catalog=$('[data-nom-catalog]'),report=$('[data-nom-report]');
  const signals=$('[data-nom-stock]'),stockTitle=$('[data-nom-stock-title]');
  const matches=()=>sessions.get(host)===state;
  const canReport=()=>state.category||state.subgroup||state.sku||state.search;
  const scope=()=>({p_category:state.category||null,p_subgroup:state.subgroup||null,p_search:state.search});
  async function reloadSignals(){
   const serial=++state.signalRequest;
   state.signalsAt=Date.now();
   stockTitle.textContent='Снова в наличии на складе Витебска';
   signals.textContent='Проверяю складские выгрузки…';
   try{
    const {data,error}=await db.rpc('crm_sales_stock_return_signals_v1',{p_manager:state.manager});
    if(error)throw error;
    if(!matches()||serial!==state.signalRequest)return;
    if(data?.version!=='stock.return.signals.1'||!Array.isArray(data.items))throw Error('Неполный ответ склада');
    const items=data.items;
    if(items.length)stockTitle.textContent+=' · '+items.length;
    signals.innerHTML=items.length?items.map(item=>
     '<article class="s360-stock-signal"><b>'+esc(item.sku)+' · '+esc(item.product)+'</b><p class="s360-muted">'+
     'Вернулся '+esc(date(item.returned_on))+' · Свободно '+esc(units(item.qty_avail))+' · Не было по данным выгрузок с '+esc(date(item.returned_after))+'</p>'+
     (item.clients.length?'<details><summary>Кто покупал</summary><ul>'+item.clients.map(client=>
      '<li>'+button(client.name,'stock-client','data-stock-client="'+esc(client.id)+'"')+' <span>'+
      esc(units(client.units))+' · '+esc(date(client.first_month).slice(3))+' — '+esc(date(client.last_month).slice(3))+'</span></li>').join('')+'</ul></details>':
      '<p class="s360-muted">У доступных вам клиентов отгрузок этого артикула за 12 месяцев не найдено.</p>')+'</article>').join(''):
     data.source_date&&data.source_date===data.observed_on?
      '<p class="s360-muted">По выгрузкам пока нет подтверждённых возвратов после отсутствия более трёх месяцев.</p>':
      '<p class="s360-muted">Нет свежей сверенной выгрузки склада.</p>';
   }catch(_){
    if(matches()&&serial===state.signalRequest)signals.innerHTML='<p>Не удалось проверить наличие. '+button('Повторить','stock-retry')+'</p>';
   }
  }
  function updateFilters(){
   selects[0].innerHTML='<option value="">Все группы</option>'+state.groups.map(x=>option(x.category,state.category)).join('');
   const groups=state.category?state.groups.filter(x=>x.category===state.category):state.groups;
   const subgroups=[...new Set(groups.flatMap(x=>x.subgroups))].sort((a,b)=>a.localeCompare(b,'ru'));
   selects[1].innerHTML='<option value="">Все подгруппы</option>'+subgroups.map(x=>option(x,state.subgroup)).join('');
  }
  function updateSelected(){
   $('[data-nom-selected]').innerHTML=state.sku?
    '<div class="s360-nom-active"><div><b>'+esc(state.sku.sku)+'</b> · '+esc(state.sku.product||state.sku.label)+'</div>'+
    button('Сбросить артикул','clear')+'</div>':'';
   for(const value of ['clients','items']){
    const tab=$('[data-sku-action="'+value+'"]'),active=state.view===value;
    tab.classList.toggle('primary',active);tab.setAttribute('aria-pressed',String(active));
   }
  }
  function pagination(total,offset,prefix){
   return total>size?'<div class="s360-nom-pager"><span class="s360-muted">Показано '+(offset+1)+'–'+
    Math.min(total,offset+size)+' из '+total+'</span>'+
    button('Назад',prefix+'-prev',offset===0?'disabled':'')+
    button('Далее',prefix+'-next',offset+size>=total?'disabled':'')+'</div>':'';
  }
  async function loadCatalog(){
   const serial=++state.catalogRequest;
   catalog.innerHTML='<p role="status">Загружаю прайс…</p>';
   try{
    const {data,error}=await db.rpc('crm_sales_price_catalog_v1',{...scope(),p_limit:size,p_offset:state.catalogOffset});
    if(error)throw error;
    if(!matches()||serial!==state.catalogRequest)return;
    state.groups=data.groups||[];state.catalog=data.items||[];state.catalogCount=data.total||0;
    updateFilters();
    catalog.innerHTML=state.catalog.length?'<ul class="s360-nom-catalog-list">'+state.catalog.map((row,i)=>
     '<li>'+button(row.sku+' · '+row.product,'catalog-sku','data-nom-index="'+i+'"')+'</li>').join('')+'</ul>'+
     pagination(state.catalogCount,state.catalogOffset,'catalog'):'<p>В прайсе нет позиций по этому запросу.</p>';
   }catch{
    if(matches()&&serial===state.catalogRequest)catalog.innerHTML='<p role="alert">Не удалось загрузить прайс. '+
     button('Повторить','catalog-retry')+'</p>';
   }
  }
  function renderReport(){
   const data=state.report;
   const first=data.periods[0],second=data.periods[1],items=data.items,summary=data.summary;
   const validity=data.periods.filter(x=>!x.complete).map(x=>'Период '+x.pos+' · нет полного среза 1С'+
    (x.missing?.length?' за '+x.missing.slice(0,4).join(', '):'')+'.').join(' ');
   const cols=state.view==='items'?'Товар':'Клиент';
   const source='Данные 1С · '+(data.include_triovist?'полевые продажи и Триовист':'полевые продажи')+
    ' · штуки с учётом возвратов'+(validity?'<p>'+esc(validity)+'</p>':'');
   const groupCaption=row=>[row.category===state.category?'':row.category,row.subgroup===state.subgroup?'':row.subgroup].filter(Boolean).join(' · ');
   report.innerHTML=(w.crmWorkspaceHelp?.('Как посчитаны продажи',source)||'<p class="s360-muted">'+source+'</p>')+
    '<div class="s360-compare-grid s360-nom-totals">'+
     [[first,summary.qty,summary.revenue],[second,summary.previous_qty,summary.previous_revenue]].map(([p,qty,by])=>
      '<div class="s360-compare-card"><span>Период '+esc(p.pos)+' · '+esc(date(p.from_date)+' — '+date(p.to_date))+
       '</span><strong>'+esc(units(qty))+'</strong><span>'+esc(amounts(by))+'</span></div>').join('')+'</div>'+
    (items.length?'<div class="s360-table-wrap" role="region" tabindex="0" aria-label="Отгрузки из 1С"><table class="s360-table">'+
     '<thead><tr><th scope="col">'+cols+'</th><th scope="col">Период 1 · шт.</th><th scope="col">Период 1 · BYN</th>'+
      '<th scope="col">Период 2 · шт.</th><th scope="col">Период 2 · BYN</th></tr></thead><tbody>'+
      items.map((row,i)=>'<tr><td>'+(row.sku?button(row.sku+' · '+row.label,'report-sku','data-nom-index="'+i+'"')+
       (groupCaption(row)?'<small class="s360-muted">'+esc(groupCaption(row))+'</small>':''):'<b>'+esc(row.label)+'</b>')+'</td>'+
       '<td>'+esc(units(row.qty))+'</td><td>'+esc(amounts(row.revenue))+'</td><td>'+esc(units(row.previous_qty))+
       '</td><td>'+esc(amounts(row.previous_revenue))+'</td></tr>').join('')+'</tbody></table></div>':
     '<p class="s360-muted">'+(validity?'Отгрузки по выбору пока недоступны.':'По этому выбору отгрузок за оба периода нет.')+'</p>')+
    pagination(data.total,state.offset,'report');
  }
  async function loadReport(clear=false){
   if(clear)state.offset=0;
   const serial=++state.request;
   updateSelected();
   if(!state.periods){report.textContent='Загружаю выбранные периоды…';return;}
   if(!canReport()){report.textContent='Выберите группу, подгруппу или артикул из прайса.';return;}
   report.innerHTML='<p role="status">Загружаю отгрузки из 1С…</p>';
   try{
    const [first,second]=state.periods;
    const {data,error}=await db.rpc('crm_sales_nomenclature_v1',{
     p_from:first.from_date,p_to:first.to_date,p_previous_from:second.from_date,p_previous_to:second.to_date,
     p_manager:state.manager,...scope(),p_sku:state.sku?.sku||null,p_view:state.view,p_limit:size,p_offset:state.offset
    });
    if(error)throw error;
    if(!matches()||serial!==state.request)return;
    if(!Array.isArray(data?.items)||data.periods?.length!==2||!data.summary)throw Error('Invalid nomenclature report');
    state.report=data;
    renderReport();
   }catch{
    if(matches()&&serial===state.request)report.innerHTML='<p role="alert">Не удалось загрузить отгрузки. '+
     button('Повторить','report-retry')+'</p>';
   }
  }
  state.reloadReport=loadReport;
  state.reloadSignals=reloadSignals;
  $('form').addEventListener('submit',event=>{
   event.preventDefault();
   state.search=$('[data-nom-search]').value.trim();
   Object.assign(state,{sku:null,catalogOffset:0});
   if(state.search)$('.s360-nom-catalog').open=true;
   void loadCatalog();void loadReport(true);
  });
  selects.forEach((select,i)=>select.addEventListener('change',()=>{
   if(i)state.subgroup=select.value;
   else{state.category=select.value;state.subgroup='';}
   Object.assign(state,{sku:null,catalogOffset:0});updateFilters();
   void loadCatalog();void loadReport(true);
  }));
  host.onclick=event=>{
   const el=event.target.closest('[data-sku-action]');
   if(!el)return;
   const action=el.dataset.skuAction;
   if(action==='stock-retry'){void reloadSignals();}
   else if(action==='stock-client'){w.openClient?.(el.dataset.stockClient);}
   else if(action==='items'||action==='clients'){state.view=action;void loadReport(true);}
   else if(action==='clear'){state.sku=null;state.view='items';void loadReport(true);}
   else if(action==='catalog-sku'||action==='report-sku'){
    state.sku=(action==='catalog-sku'?state.catalog:state.report?.items)?.[Number(el.dataset.nomIndex)];
    if(state.sku){state.view='clients';$('.s360-nom-catalog').open=false;void loadReport(true);}
   }else if(action.startsWith('catalog-')){
    if(action!=='catalog-retry')state.catalogOffset=Math.max(0,state.catalogOffset+(action==='catalog-next'?size:-size));
    void loadCatalog();
   }else if(action.startsWith('report-')){
    if(action!=='report-retry')state.offset=Math.max(0,state.offset+(action==='report-next'?size:-size));
    void loadReport();
   }
  };
  updateFilters();
  void loadCatalog();void loadReport();void reloadSignals();
 }
 w.RESANTA_SALES_NOMENCLATURE_V1={mount};
})(window);
