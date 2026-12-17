/* РЕСАНТА CRM · Стенды 360° Uni AI/Uni X · директорский экран v2.
 * Owned asset decisions, exact SKU checks, photo without GPS. No original records overwritten.
 */
(function(){
'use strict';
if(window.RESANTA_STANDS_360_V1)return;
const state={data:null,loading:false,error:'',filter:'all',manager:'all',brand:'all',
 search:'',photos:new Map(),detailId:null,skuRows:[],matchRow:null,selectedSkus:new Set(),clientCandidate:null,photoPaths:[]};
function dbclient(){try{return typeof db!=='undefined'?db:window.db}catch(_){return window.db}}
const el=id=>document.getElementById(id);
const str=x=>String(x??'');
const esc=x=>str(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rows=x=>Array.isArray(x)?x:[];
const money=x=>window.crmSalesDisplay.amount(x);
const date=x=>x?str(x).slice(0,10).split('-').reverse().join('.'):'—';
const low=x=>str(x).toLocaleLowerCase('ru-RU');
const photo=p=>p.evidence_photo_path||p.last_control_photo_path||p.installation_photo_path||'';
const photoDate=p=>p.evidence_photo_date||p.last_control_at||p.installed_at;
const brands=['Ресанта','Вихрь','Huter','Eurolux'];
const brandName=brand=>({Huter:'Хютер',Eurolux:'Евролюкс'}[brand]||brand);
const dataOk=p=>p.sales_confidence==='verified_monthly_client_shipments';
const standRows=()=>rows(state.data?.stands);
const photoNeedsUpdate=p=>!photo(p)||(p.photo_days==null||Number(p.photo_days)>30);
const help=(label,content)=>window.crmWorkspaceHelp?.(label,content,{floating:true})||
 '<details><summary>✦ '+esc(label)+'</summary>'+content+'</details>';
function shipmentAction(p){
 if(Number(p.client_history_rows)===0)return 'Сверить контрагента 1С';
 if(Number(p.unresolved_groups??p.unresolved_skus)>0||Number(p.unique_skus)===0)return 'Уточнить артикулы стенда';
 if(Number(p.months_loaded)<6||p.sales_confidence==='period_incomplete')return 'Проверить загрузку 1С за период';
 return '';
}
function shipmentAmount(value,units){
 return money(value)+' BYN'+(units==null?'':' · '+Number(units).toLocaleString('ru-RU')+' шт.');
}
function shipmentsForRow(row,s){
 if(!row.chosen)return 'Нужен артикул';
 if(!Number(s.client_history_rows))return 'Требуется контрагент';
 if(!Number(s.months_loaded))return 'Нет загруженных месяцев';
 if(!Number(row.ship_rows_6m))return Number(s.months_loaded)===6?'Нет отгрузок':'Нет отгрузок в загруженных месяцах';
 return shipmentAmount(row.ship_6m,row.ship_units_6m);
}
const messages={
 asset_check:['Учёт имущества','warn','Инвентарный номер не привязан. Ответственный руководитель может сверить оборудование с реестром ОС.'], 
 photo_missing:['Получить фото','warn','Попросить актуальное фото у продавца или сделать при визите — GPS не нужен.'],
 client_id_check:['Сверить ID клиента','warn','По ID торговой точки не найдены данные 1С. Сверить связь с юридическим лицом.'],
 sku_check:['Уточнить SKU','warn','Есть неподтверждённые артикулы. Сверить их с каталогом, затем пересчитать отгрузки.'],
 photo_stale:['Обновить фото','warn','Обновить фотоподтверждение использования нашего оборудования.'],
 vision_pending:['Проверить Vision','warn','Запустить оценку по актуальному фото стенда.'],
 use_check:['Проверить использование','warn','Сверить замечания Vision с фактическим состоянием стенда.'],
 shipments_check:['Провести работу','warn','Разобраться со снижением отгрузок по подтверждённым SKU; проверить потребность клиента.'],
 maintain:['Оставить под контролем','good','Нет подтверждённых причин рекомендовать возврат. Продолжать контроль.']
};
const stateOf=p=>messages[p.priority_code]||messages.maintain;
function attachCSS(){
 if(el('s268-css-link')?.href.includes('20261216-stand-workspace'))return;
 el('s268-css-link')?.remove();
 el('s269-css-link')?.remove();
 const l=document.createElement('link');l.id='s268-css-link';l.rel='stylesheet';
 l.href='./assets/268-stands360-uniai-unix-v2.css?v=20261216-stand-workspace';
 document.head.appendChild(l);
 const extra=document.createElement('link');extra.id='s269-css-link';extra.rel='stylesheet';extra.href='./assets/269-stands360-feedback-v3.css?v=20261216-stand-workspace';document.head.appendChild(extra);
}
async function rpc(fn,args){
 const d=dbclient();if(!d)throw new Error('Нет подключения к CRM');
 const {data,error}=await d.rpc(fn,args||{});if(error)throw error;return data;
}
function hero(){
 const p=standRows();
 const metrics=[['Действующие стенды',state.data?.total],['Без инвентарного номера',state.data?.asset_issues],
  ['Обновить фото',p.filter(photoNeedsUpdate).length]];
 return '<section class="s268-kpis">'+metrics.map(([label,value])=>
  '<div class="s268-kpi"><small>'+label+'</small><b>'+esc(value??'—')+'</b></div>').join('')+'</section>';
}
function priority(p){
 let n=0;
 if(!p.asset_id)n+=5;
 if(p.client_history_rows===0)n+=35;
 if(p.unresolved_skus>0)n+=30;
 if(!photo(p))n+=25;else if(photoNeedsUpdate(p))n+=12;
 if(p.vision_status==='review')n+=10;
 if(p.priority_code==='shipments_check')n+=8;
 return n;
}
async function loadThumbs(){
 const list=[...document.querySelectorAll('img[data-s268-path]')];
 await Promise.all(list.map(async img=>{
  const path=img.dataset.s268Path;if(!path)return;
  try{
   if(!state.photos.has(path)){
    const storage=dbclient().storage.from('stand-files');
    const v=await storage.createSignedUrl(path,600,{transform:{width:360,height:240,resize:'contain',quality:75}});
    if(v.error||!v.data?.signedUrl){const plain=await storage.createSignedUrl(path,600);if(plain.error)throw plain.error;state.photos.set(path,plain.data.signedUrl)}
    else state.photos.set(path,v.data.signedUrl);
   }
   if(img.isConnected)img.src=state.photos.get(path);
  }catch(_){img.alt='Фото временно недоступно'}
 }));
}
function filteredRows(){
 const search=low(state.search.trim());
 return standRows().filter(p=>{
  if(state.filter==='issues'&&p.priority_code==='maintain'&&!p.remind_on_visit)return false;
  if(state.filter==='data'&&dataOk(p))return false;
  if(state.filter==='photo'&&!photoNeedsUpdate(p))return false;
  if(state.manager!=='all'&&p.manager_name!==state.manager)return false;
  if(state.brand!=='all'&&p.stand_brand!==state.brand)return false;
  if(search&&![p.client_name,p.client_code,p.client_id,p.asset_code,p.manager_name,p.stand_brand,p.address].some(s=>low(s).includes(search)))return false;
  return true;
 }).sort((x,y)=>priority(y)-priority(x)||str(x.client_name).localeCompare(str(y.client_name),'ru'));
}
function table(){
 const all=standRows(),selected=filteredRows();
 const managers=[...new Set(all.map(x=>x.manager_name).filter(Boolean))].sort();
 const visibleBrands=[...new Set([...brands,...all.map(x=>x.stand_brand).filter(Boolean)])];
 const select=(key,opts)=>'<select aria-label="'+key+'" data-s268-select="'+key+'">'+opts.map(o=>
  '<option value="'+esc(o[0])+'" '+(state[key]===o[0]?'selected':'')+'>'+esc(o[1])+'</option>').join('')+'</select>';
 return '<section class="s268-panel"><div class="s268-panelhead"><h3>Управление стендами</h3>'+
 '<div class="s268-tools">'+
 select('filter',[['all','Все статусы'],['issues','Требуют действий'],['data','Неполные данные'],['photo','Без актуального фото']])+
 select('manager',[['all','Все менеджеры'],...managers.map(x=>[x,x])])+
 select('brand',[['all','Все бренды'],...visibleBrands.map(x=>[x,brandName(x)])])+
 '<input id="s268-search" aria-label="Поиск" placeholder="Клиент, ID или ОС" value="'+esc(state.search)+'">'+
 '<button class="s268-secondary" data-s268-search>Найти</button></div></div>'+
 '<div class="s268-tablewrap"><table class="s268-table"><thead><tr><th>Торговая точка</th><th>Инвентарный номер</th>'+
 '<th>Фото стенда</th><th>Следующий визит</th><th>Что сделать</th></tr></thead><tbody>'+
 selected.map(p=>{
  const action=!p.asset_code?'Подтвердить инвентарный номер':(p.remind_on_visit||photoNeedsUpdate(p))?(photo(p)?'Обновить фото':'Добавить фото'):
   (!dataOk(p)&&shipmentAction(p))||stateOf(p)[0];
  return '<tr data-s268-detail="'+esc(p.id)+'" tabindex="0">'+
   '<td><b>'+esc(p.client_name)+'</b><small>'+esc([brandName(p.stand_brand),p.manager_name,p.address].filter(Boolean).join(' · '))+'</small></td>'+
   '<td data-label="Инвентарный номер">'+esc(p.asset_code||'Не привязан')+'</td>'+
   '<td data-label="Фото стенда">'+esc(photo(p)?date(photoDate(p)):'Нет фото')+'</td>'+
   '<td data-label="Следующий визит">'+esc(p.next_visit_date?date(p.next_visit_date):p.point_ambiguous?'Уточнить ТТ':'—')+'</td>'+
   '<td data-label="Что сделать"><b class="s268-action">'+esc(action)+'</b></td></tr>';
 }).join('')+'</tbody></table>'+(selected.length?'':'<p class="s268-muted">По выбранным условиям стендов нет.</p>')+'</div></section>';
}
function paint(){
 const root=el('st360-root');if(!root)return;attachCSS();
 if(state.loading){root.innerHTML='<div class="s268-panel">Загружаю стенды филиала…</div>';return}
 if(state.error){root.innerHTML='<div class="s268-panel">Новый обзор временно недоступен: '+esc(state.error)+
 '<button class="s268-secondary" data-s268-refresh>Повторить</button></div>';return}
 root.innerHTML='<div class="s268">'+hero()+table()+'</div>';
}
function refresh(){
 if(state.refreshPromise)return state.refreshPromise;
 state.loading=true;paint();
 state.refreshPromise=(async()=>{
  try{state.data=await rpc('crm_stands_360_v3',{p_limit:150});state.error=''}
  catch(e){state.error=str(e?.message||e);state.data=null}
  finally{state.loading=false;state.refreshPromise=null;paint()}
 })();
 return state.refreshPromise;
}

function modal(title,subtitle,body,footer){
 el('s268-overlay')?.remove();const node=document.createElement('div');
 node.id='s268-overlay';node.className='s268-backdrop';
 node.innerHTML='<section class="s268 s268-modal" role="dialog" aria-modal="true" aria-labelledby="s268-modal-title">'+
 '<div class="s268-modalhead"><div><h2 id="s268-modal-title">'+esc(title)+'</h2><p>'+esc(subtitle)+'</p></div>'+
 '<button class="s268-close" data-s268-close aria-label="Закрыть">×</button></div>'+
 '<div id="s268-modalbody">'+body+'</div><div class="s268-buttongroup">'+(footer||'')+'</div></section>';
 document.body.appendChild(node);return node;
}
function explain(p){
 const actions=[];
 if(!p.asset_code)actions.push('Руководителю — сверить инвентарный номер этого стенда в реестре ОС.');
 if(p.point_ambiguous)actions.push('Указать точную торговую точку для проверки визитов.');
 if(p.photo_requested)actions.push('Запрос фото зарегистрирован. Загрузить снимок, когда продавец его пришлёт.');
 if(p.remind_on_visit)actions.push('Обновить фото '+date(p.next_visit_date)+'. Напоминание появится в маршруте и форме визита менеджера.');
 else if(p.status!=='return_requested'&&photoNeedsUpdate(p)){
  actions.push(p.vision_status==='bad_photo'?'Сделать новый снимок стенда.':
   'Обновить фото или запросить у продавца. Напоминание появится после утверждения визита.');
 }
 const shipmentNext=shipmentAction(p);
 if(!dataOk(p)&&shipmentNext)actions.push(shipmentNext+'.');
 if(!actions.length)actions.push(stateOf(p)[2]);
 return '<section class="s268-panel s268-next"><h3>Что сделать по стенду</h3><ul>'+
  actions.map(action=>'<li>'+esc(action)+'</li>').join('')+'</ul></section>';
}
function photoHTML(p,source){
 const pic=[];
 if(photo(p))pic.push({storage_path:photo(p),captured_at:photoDate(p)});
 const older=rows(source).find(x=>x.storage_path&&x.storage_path!==photo(p));
 if(older)pic.push(older);
 state.photoPaths=pic.map(x=>x.storage_path);
 return '<div class="s268-photos">'+pic.map((x,i)=>'<figure class="s268-photo"><button type="button" class="s268-photo-thumb" data-s268-full="'+esc(x.storage_path)+'" aria-label="'+
  (i?'Открыть предыдущее фото стенда':'Открыть последнее фото стенда')+'">'+
  '<img alt="Фото стенда" data-s268-path="'+esc(x.storage_path)+'"><span>Открыть оригинал</span></button>'+
  '<figcaption><b>'+(i?'Предыдущее фото':'Последнее фото')+'</b> · '+date(x.captured_at)+'</figcaption></figure>').join('')+
  (pic.length===0?'<p class="s268-muted">У этого стенда пока нет фотографии.</p>':'')+'</div>';
}
function brandEvidence(s){
 const totals=s?.brand_skus;
 if(!totals)return '';
 const known=Object.values(totals).reduce((sum,skus)=>sum+rows(skus).length,0);
 return '<section class="s268-detailsection"><h3>Подтверждённые SKU по брендам</h3>'+
  (known?'<div class="s268-detailkpis s268-brand-summary">'+brands.map(brand=>
   '<div><small>'+esc(brandName(brand))+'</small><b>'+rows(totals[brand]).length+'</b></div>').join('')+'</div>'+
   '<details class="s268-technical"><summary>Какие артикулы учтены</summary>'+
   brands.filter(brand=>rows(totals[brand]).length).map(brand=>
    '<p><b>'+esc(brandName(brand))+'</b> · '+esc(rows(totals[brand]).join(', '))+'</p>').join('')+'</details>':
   '<p class="s268-muted">Бренды по подтверждённым артикулам пока не определены.</p>')+'</section>';
}
async function detail(id,photoFeedback='',focusSection=false){
 const p=standRows().find(x=>x.id===id);if(!p)return;
 state.detailId=id;
 modal(p.client_name,[brandName(p.stand_brand),p.asset_code,p.manager_name,p.address].filter(Boolean).join(' · '),'<div class="s268-panel">Сверяю фотографии, SKU и историю 1С…</div>',
 '<button class="s268-primary" data-s268-photo="'+esc(id)+'">📷 Новое фото</button>'+
 '<button class="s268-secondary" data-s268-request="'+esc(id)+'">'+(p.photo_requested?'Скопировать запрос фото':'Запросить фото у продавца')+'</button>'+
 '<button class="s268-secondary" data-s268-client="'+esc(id)+'">Юрлицо / торговая точка</button>'+ 
 (['dfs','df'].includes(state.data?.actor_role)?'<button class="s268-secondary" data-s268-asset="'+esc(id)+'">Учёт ОС</button>':'')+
 '<button class="s268-secondary" data-s268-close>Закрыть</button>');
 try{
  const [skuData,ph,vr]=await Promise.all([
   rpc('crm_stands_360_skus_v3',{p_placement_id:id}),
   dbclient().from('stand_photos_v236346').select('storage_path,captured_at')
    .eq('placement_id',id).in('stage',['control','install','installation']).order('captured_at',{ascending:false}).limit(2),
   dbclient().from('stand_vision_checks_v236347').select('stand_present,fill_pct,own_brand_share_pct,photo_quality_score,summary,created_at,storage_path').eq('placement_id',id).eq('storage_path',photo(p)).eq('status','completed').order('created_at',{ascending:false}).limit(1).maybeSingle()
  ]);

  const host=el('s268-modalbody');if(!host||state.detailId!==id)return;
  const s=skuData||{};
  state.skuRows=rows(s.rows);
  state.boundPoint=s.physical_point_id;
  const metric=[
   ['Инвентарный номер в реестре ОС',p.asset_code||'Не привязан'],
   ['Фото стенда',photo(p)?date(photoDate(p)):'Нет фото'],
   ['Подтверждённые SKU',s.unique_skus??p.unique_skus??'—'],
   ['Последний визит',p.last_visit_date?date(p.last_visit_date):'Нет подтверждённой записи'],
   ['Следующий визит',p.next_visit_date?date(p.next_visit_date):p.point_ambiguous?'Уточнить торговую точку':'Дата ещё не назначена']];
  const rowsHTML=state.skuRows.map((x,i)=>{
   const isValid=!['unresolved','partial'].includes(x.sku_state);
   const multi=Number(x.expected)>1;
   const shipment=shipmentsForRow(x,s);
   return '<tr><td><b>'+esc(x.raw_sku)+'</b>'+(x.product_name?'<small class="s268-sku-name">'+esc(x.product_name)+'</small>':'')+(multi?'<small class="s268-muted">'+esc(x.chosen)+' из '+esc(x.expected)+' подтверждено</small>':'')+
    (rows(x.multi_skus).length?'<div class="s268-muted">'+esc(x.multi_skus.join(', '))+'</div>':'')+'</td>'+
    '<td><span class="s268-pill '+(isValid?'good':'warn')+'">'+
    esc(isValid?(x.from_photo?'Подтверждён по фото':'Подтверждён'):x.sku_state==='partial'?'Сверка не завершена':multi?'Несколько SKU':'SKU не определён')+'</span></td>'+
    '<td>'+esc(shipment)+'</td>'+
    '<td>'+(x.from_photo?'В карточке фото':isValid&&x.exact_sku&&!x.legacy_sku&&!rows(x.multi_skus).length?'✓':
    '<button class="s268-secondary" data-s268-match="'+i+'">'+
    (multi?'Выбрать несколько':x.sku_state==='verified_multi'?'Изменить состав':'Уточнить SKU')+'</button>')+'</td></tr>';
  }).join('');
  const hasAccount=Number(s.client_history_rows)>0;
  const months=Number(s.months_loaded)||0;
  const period=s.sales_from&&s.sales_to?date(s.sales_from)+'–'+date(s.sales_to):'';
  const heading=hasAccount&&months?
   'Отгрузки подтверждённых SKU · '+shipmentAmount(s.ship_6m):hasAccount?'Нет загруженных месяцев 1С':'Требуется контрагент 1С';
  const salesNote=hasAccount&&months?'Отгрузки всего контрагента · '+shipmentAmount(s.client_ship_6m):
   hasAccount?'После загрузки 1С здесь появятся суммы.':'По карточке нет отгрузок в 1С. Укажите контрагента по накладной.';
  host.innerHTML=(photoFeedback?'<p class="s268-pill good" role="status">'+esc(photoFeedback)+'</p>':'')+
   '<div class="s268-detailkpis">'+metric.map(([label,value])=>'<div><small>'+esc(label)+'</small><b>'+esc(value)+'</b></div>').join('')+'</div>'+
   scoreCard(p,s,vr?.data||{stand_present:p.vision_stand_present,fill_pct:p.vision_fill_pct,storage_path:p.vision_photo_evidence_path})+
   brandEvidence(s)+explain({...p,...s})+
   (['dfs','df'].includes(state.data?.actor_role)?'<section class="s268-detailsection" data-s268-director-workflow></section>':'')+
   '<section class="s268-detailsection"><h3>Фото стенда</h3>'+photoHTML(p,ph?.data)+
   (photo(p)?'<section class="s268-archive-recognition" data-s268-archive><p class="s268-muted">Загружаю распознавание фото…</p></section>':'')+
   help('Источник фото и результат проверки','<p>Источник · '+esc(p.photo_origin==='seller'?'продавец':p.photo_origin==='manager'?'менеджер':'нет записи')+
    '</p><p>'+esc(p.vision_summary||'Проверка фото пока не записана.')+'</p>')+'</section>'+
   '<details class="s268-detailsection s268-technical" data-s268-sales><summary>Артикулы и отгрузки 1С</summary>'+
   '<div class="crm-workspace-heading"><div><b>'+esc(heading)+'</b>'+
   '<p class="s268-muted">'+esc([period,months+' из 6 месяцев'].filter(Boolean).join(' · '))+'</p>'+
   '<p class="s268-muted">'+esc(salesNote)+'</p>'+
   (Number(s.unresolved_groups)?'<p class="s268-muted">Показаны данные по сверенным позициям. Осталось сверить групп · '+esc(s.unresolved_groups)+'</p>':'')+'</div>'+
   '<button class="s268-secondary" data-s268-client="'+esc(id)+'">'+(hasAccount?'Проверить привязку 1С':'Указать контрагента по накладной')+'</button></div>'+
   '<div class="s268-skus s268-commerce-rows"><table><thead><tr><th>Артикул</th><th>Подтверждение</th><th>Отгрузки за период</th><th>Действие</th></tr></thead><tbody>'+
   rowsHTML+'</tbody></table></div></details>';
  const recognition=host.querySelector('[data-s268-archive]');
  const directorHost=host.querySelector('[data-s268-director-workflow]');
  const directorPanel=directorHost&&window.crmStandDirectorWorkflow?.mountStand(directorHost,id,dbclient(),
   typeof currentProfile!=='undefined'?currentProfile?.id:null);
  if(recognition)import('./stands-archive-recognition-v1.js?v=20261217-director-workflow').then(module=>{
   if(recognition.isConnected)module.mount(recognition,id,photo(p),dbclient(),{
    canDelegate:state.data?.actor_role==='dfs'&&!!directorPanel,
    onDirectorAdvice:(item,photoPath)=>directorPanel?.openDraft({...item,photoPath}),
    onSkuSaved:message=>void detail(id,message,true),
    openPhoto:(opener,point)=>openOriginalPhoto(photo(p),opener,point),
   });
   if(focusSection&&recognition.isConnected)recognition.scrollIntoView({block:'start'});
  }).catch(()=>{recognition.textContent='Не удалось загрузить распознавание фото.'});
  loadThumbs();
 }catch(e){const host=el('s268-modalbody');if(host&&state.detailId===id)host.innerHTML='<div class="s268-ai">Ошибка открытия: '+esc(e?.message||e)+'</div>'}
}

function scoreCard(p,s,v){
 const fill=v?.storage_path===photo(p)&&v.fill_pct!=null&&Number.isFinite(Number(v.fill_pct))?
  Math.round(Math.max(0,Math.min(100,Number(v.fill_pct)))):null;
 const current=Number(s.ship_6m);
 const previous=Number(s.ship_prev_6m);
 const hasSales=Number(s.client_history_rows)>0&&Number(s.months_loaded)>0&&Number(s.unique_skus)>0;
 const comparable=hasSales&&Number(s.months_loaded)===6&&Number(s.previous_months_loaded)===6;
 const commercial=comparable?(previous>0?60*Math.max(0,Math.min(1,current/previous)):current>0?60:0):null;
 const points=fill==null||commercial==null?null:Math.round(commercial+.4*fill);
 const delta=comparable?(previous>0?((current-previous)/previous*100).toLocaleString('ru-RU',{maximumFractionDigits:0,signDisplay:'exceptZero'})+'%':
  current>0?'Появились отгрузки':'Движения нет'):'';
 const missing=[fill==null?'заполненность по текущему фото':'',!comparable?'два полных периода 1С по подтверждённым SKU':''].filter(Boolean);
 return '<section class="s268-score"><div class="s268-scoremain"><b>Эффективность стенда</b><strong>'+
  (points==null?'Оценка пока неполная':points+'/100'+(Number(s.unresolved_groups)?' · предварительно':''))+'</strong></div>'+
  '<div class="s268-scoregrid"><div class="s268-scorefactor"><span>Отгрузки 1С по SKU стенда · до 60 баллов</span><b>'+
   esc(hasSales?shipmentAmount(s.ship_6m):'Требуются данные')+'</b>'+
   (comparable?'<small>Предыдущие 6 мес. · '+esc(shipmentAmount(s.ship_prev_6m))+' · '+esc(delta)+'</small>':'')+'</div>'+
  '<div class="s268-scorefactor"><span>Заполненность актуального фото · до 40 баллов</span><b>'+
   (fill==null?'Требуется оценка фото':fill+'%')+'</b></div></div>'+
  (missing.length?'<p class="s268-muted">Для общей оценки нужны '+esc(missing.join(' и '))+'.</p>':'')+
  '<details class="s268-technical"><summary>Как считается эффективность</summary><p>До 60 баллов за сохранение объёма отгрузок за два последовательных периода по шесть закрытых месяцев. Если отгрузки появились после нулевого периода, начисляется 60 баллов.</p>'+
  '<p>До 40 баллов по доле заполненного пространства стенда на текущем фото. Суммы 1С показывают отгрузки контрагенту. Розничные продажи торговой точки в CRM для этой оценки недоступны.</p></details></section>';
}
function openOriginalPhoto(path,opener,point){
 if(!path)return;
 const paths=[...new Set([path,...state.photoPaths.filter(Boolean)])];
 el('s268-photo-overlay')?.closePhoto();
 const node=document.createElement('div');
 node.id='s268-photo-overlay';
 node.className='s268-photo-overlay';
 node.setAttribute('role','dialog');
 node.setAttribute('aria-modal','true');
 node.setAttribute('aria-label','Просмотр фото стенда');
 node.innerHTML='<header class="s268-photo-toolbar"><small data-photo-status role="status">Загружаю оригинал…</small>'+
  '<div class="s268-photo-controls">'+(paths.length>1?'<button data-photo-step="-1" aria-label="Предыдущий снимок">←</button><button data-photo-step="1" aria-label="Следующий снимок">→</button>':'')+
  '<button data-photo-zoom="out" aria-label="Уменьшить" disabled>−</button><button data-photo-zoom="in" aria-label="Приблизить" disabled>+</button>'+
  '<button data-photo-zoom="fit" disabled>Вписать</button><button data-photo-zoom="native" aria-label="Исходный размер 1 к 1" disabled>1:1</button>'+
  '<button data-s268-photo-close>Закрыть</button></div></header>'+
  '<div class="s268-photo-stage"><img alt="Оригинал фотографии стенда" id="s268-original" draggable="false" hidden>'+
  '<button class="s268-photo-retry" type="button" hidden>Повторить загрузку</button></div>'+
  '<p class="s268-photo-help">Приближайте фото кнопками, колесом или жестом. Перетащите снимок, чтобы рассмотреть маркировку.</p>';
 document.body.appendChild(node);
 const stage=node.querySelector('.s268-photo-stage'),img=stage.querySelector('img');
 const count=node.querySelector('[data-photo-status]'),close=node.querySelector('[data-s268-photo-close]');
 const retry=stage.querySelector('.s268-photo-retry'),zoomButtons=[...node.querySelectorAll('[data-photo-zoom]')];
 const pointers=new Map();
 const previousOverflow=document.body.style.overflow;
 document.body.style.overflow='hidden';
 let index=paths.indexOf(path),scale=1,fit=1,x=0,y=0,request=0,loaded=false;
 const layout=()=>{
  if(!loaded||!stage.clientWidth||!stage.clientHeight)return;
  fit=Math.min(1,stage.clientWidth/img.naturalWidth,stage.clientHeight/img.naturalHeight);
  const width=img.naturalWidth*fit*scale,height=img.naturalHeight*fit*scale;
  const maxX=Math.max(0,(width-stage.clientWidth)/2),maxY=Math.max(0,(height-stage.clientHeight)/2);
  x=Math.max(-maxX,Math.min(maxX,x));y=Math.max(-maxY,Math.min(maxY,y));
  img.style.width=width+'px';
  img.style.height=height+'px';
  img.style.transform='translate(calc(-50% + '+x+'px),calc(-50% + '+y+'px))';
  count.textContent='Фото '+(index+1)+' из '+paths.length+' · '+img.naturalWidth+' × '+img.naturalHeight+' · '+Math.round(fit*scale*100)+'%';
 };
 function zoom(next,px,py){
  if(!loaded)return;
  next=Math.max(1,Math.min(Math.max(8,2/fit),next));
  if(px!=null&&py!=null){
   const b=stage.getBoundingClientRect();
   const left=px-b.left-b.width/2,top=py-b.top-b.height/2;
   x=left+(x-left)*next/scale;y=top+(y-top)*next/scale;
  }else{
   x*=next/scale;y*=next/scale;
  }
  scale=next;
  layout();
 }
 const zoomAction={out:()=>zoom(scale/1.35),in:()=>zoom(scale*1.35),
  fit:()=>{x=0;y=0;zoom(1);},native:()=>zoom(1/fit)};
 const observer=new ResizeObserver(layout);
 observer.observe(stage);
 node.closePhoto=()=>{
  observer.disconnect();request++;node.remove();document.body.style.overflow=previousOverflow;
  if(opener?.isConnected)opener.focus({preventScroll:true});
 };
 const show=async()=>{
  const current=paths[index],seq=++request;
  loaded=false;scale=1;x=0;y=0;pointers.clear();stage.classList.remove('dragging');
  img.hidden=true;img.removeAttribute('src');retry.hidden=true;
  zoomButtons.forEach(button=>{button.disabled=true;});
  count.textContent='Загружаю оригинал…';
  const fail=()=>{
   if(!node.isConnected||seq!==request)return;
   count.textContent='Не удалось открыть оригинал.';
   retry.hidden=false;
  };
  try{
   const {data,error}=await dbclient().storage.from('stand-files').createSignedUrl(current,600);
   if(!node.isConnected||seq!==request)return;
   if(error||!data?.signedUrl){fail();return;}
   img.onload=()=>{
    if(seq!==request)return;
    loaded=true;img.hidden=false;
    layout();
    zoomButtons.forEach(button=>{button.disabled=false;});
    if(point&&current===path){
     scale=Math.max(1/fit,2);
     x=(.5-point[0])*img.naturalWidth*fit*scale;
     y=(.5-point[1])*img.naturalHeight*fit*scale;
     point=null;
     layout();
    }
   };
   img.onerror=fail;
   img.src=data.signedUrl;
  }catch(_){fail();}
 };
 retry.onclick=show;
 close.onclick=node.closePhoto;close.focus();
 for(const button of node.querySelectorAll('[data-photo-step]')){
  button.onclick=()=>{index=(index+Number(button.dataset.photoStep)+paths.length)%paths.length;void show();};
 }
 zoomButtons.forEach(button=>{button.onclick=zoomAction[button.dataset.photoZoom];});
 node.addEventListener('keydown',event=>{
  const action={'+':'in','=':'in','-':'out','0':'fit','1':'native'}[event.key];
  if(action&&loaded){event.preventDefault();zoomAction[action]();}
  if(event.key!=='Tab')return;
  const buttons=[...node.querySelectorAll('button:not(:disabled):not([hidden])')];
  const first=buttons[0],last=buttons.at(-1);
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
  if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
 });
 stage.addEventListener('wheel',event=>{
  if(!loaded||!event.deltaY)return;
  event.preventDefault();
  zoom(scale*(event.deltaY<0?1.2:1/1.2),event.clientX,event.clientY);
 },{passive:false});
 stage.addEventListener('pointerdown',event=>{
  if(!loaded||event.button!==0||event.target.closest('button'))return;
  stage.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId,[event.clientX,event.clientY]);
  stage.classList.add('dragging');
 });
 stage.addEventListener('pointermove',event=>{
  const before=pointers.get(event.pointerId);
  if(!before)return;
  const [px,py]=[event.clientX,event.clientY],dx=px-before[0],dy=py-before[1];
  pointers.set(event.pointerId,[px,py]);
  const other=[...pointers.entries()].find(([id])=>id!==event.pointerId)?.[1];
  if(other){
   const previous=Math.hypot(before[0]-other[0],before[1]-other[1]);
   if(previous>0){
    x+=dx/2;y+=dy/2;
    zoom(scale*Math.hypot(px-other[0],py-other[1])/previous,(px+other[0])/2,(py+other[1])/2);
   }
  }else if(scale>1){x+=dx;y+=dy;layout();}
 });
 for(const type of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(type,event=>{
  pointers.delete(event.pointerId);
  if(!pointers.size)stage.classList.remove('dragging');
 });
 void show();
}
async function assetForm(id){
 const p=standRows().find(x=>x.id===id);if(!p||!['dfs','df'].includes(state.data?.actor_role))return;
 modal('Сверка имущества · '+p.client_name,[brandName(p.stand_brand),p.address].filter(Boolean).join(' · '),
 '<p class="s268-muted">Подтвердите инвентарный номер по записи этого клиента в реестре ОС.</p>'+
 '<div id="s268-asset-results">Ищу подходящие ОС…</div>',
 '<button class="s268-secondary" data-s268-detail="'+esc(id)+'">Назад к стенду</button>');
 try{
  const candidates=rows(await rpc('crm_stands_assets_find_v3',{p_placement_id:id}));
  const host=el('s268-asset-results');if(!host)return;
  host.innerHTML=candidates.length?candidates.map(x=>'<div class="s268-catalogrow"><b>'+esc(x.asset_code)+'</b>'+
   '<button class="s268-secondary" data-s268-asset-confirm="'+esc(x.id)+'">Привязать ОС</button></div>').join(''):
   '<p class="s268-verify-row">По реестру нет свободной подходящей записи, уже числящейся установленной у этого клиента. Требуется ручная инвентаризация руководителем — автоматически подменять имущество нельзя.</p>';
 }catch(e){el('s268-asset-results').textContent=e.message||String(e)}
}
async function assetConfirm(assetId){
 const id=state.detailId,p=standRows().find(x=>x.id===id);
 if(!p||!confirm('Подтвердить связь ОС с этим стендом?'))return;
 try{
  const saved=await rpc('crm_stands_asset_confirm_v3',{p_placement_id:id,p_asset_id:assetId});
  await refresh();await detail(id);alert('ОС '+saved.asset_code+' подтверждена. Запись внесена в аудит.');
 }catch(e){alert('Не удалось сверить ОС: '+str(e.message||e))}
}
function clientForm(id){
 const p=standRows().find(x=>x.id===id);if(!p)return;
 state.clientCandidate=null;
 modal('Контрагент 1С · '+p.client_name,'Укажите, на кого оформлены накладные',
 '<p class="s268-muted">Сейчас привязано: '+esc(p.legal_client_name||'не подтверждено')+'</p>'+
 '<div class="s268-field"><label>Найти юрлицо по названию или коду</label>'+
 '<input class="s268-input" id="s268-client-query" placeholder="Название или код" value="'+esc(str(p.client_name).split('(')[0].trim())+'"></div>'+
 '<div class="s268-buttongroup"><button class="s268-secondary" data-s268-client-find>Найти в клиентах</button></div>'+
 '<div id="s268-client-results" class="s268-cataloglist"></div>'+
 '<div id="s268-client-selected"></div>',
 '<button class="s268-primary" data-s268-client-save>Подтвердить связь</button>'+
 '<button class="s268-secondary" data-s268-detail="'+esc(id)+'">Назад</button>');
 el('s268-client-query')?.focus();
}
async function findClients(){
 const p=standRows().find(x=>x.id===state.detailId),host=el('s268-client-results');
 if(!p||!host)return;
 const q=str(el('s268-client-query')?.value).trim();
 if(q.length<3){host.textContent='Введите минимум три символа.';return}
 host.textContent='Проверяю базу клиентов…';
 try{
  const clients=rows(await rpc('crm_stands_client_find_v3',{p_placement_id:p.id,p_query:q}));
  host.innerHTML=clients.length?clients.map(x=>'<div class="s268-catalogrow"><div><b>'+esc(x.name)+'</b><small>'+
   esc(x.code||x.id)+' · '+esc(x.manager_name||'')+' · история 1С: '+esc(x.history_rows)+' строк</small></div>'+
   '<button class="s268-secondary" data-s268-client-pick="'+esc(x.id)+'">Выбрать</button></div>').join(''):'<p class="s268-muted">Совпадений для вашей роли не найдено.</p>';
  state.clientOptions=clients;
 }catch(e){host.textContent='Поиск клиента: '+str(e.message||e)}
}
async function chooseClient(id){
 const p=standRows().find(x=>x.id===state.detailId);
 const c=rows(state.clientOptions).find(x=>x.id===id);
 if(!p||!c)return;
 state.clientCandidate=c;
 const host=el('s268-client-selected');host.innerHTML='<p class="s268-verify-row"><b>Выбрано юрлицо:</b> '+esc(c.name)+'</p>'+
 '<label>Торговая точка (если есть подтверждённая связь)</label><select class="s268-input" id="s268-point-select"><option value="">ТТ не подтверждена — оставить пустой</option></select>';
 const sel=el('s268-point-select');
 const save=host.closest('.s268-modal')?.querySelector('[data-s268-client-save]');
 if(save)save.disabled=true;
 try{
  const points=rows(await rpc('crm_stands_points_find_v3',{p_placement_id:p.id,p_legal_client_id:c.id}));
  if(!sel?.isConnected)return;
  for(const point of points)sel.add(new Option([point.city,point.address].filter(Boolean).join(', '),point.id));
  if(points.some(point=>point.id===state.boundPoint))sel.value=state.boundPoint;
 }catch(e){
  if(sel?.isConnected){
   if(state.boundPoint)sel.add(new Option('Сохранить текущую торговую точку',state.boundPoint,true,true));
   host.insertAdjacentHTML('beforeend','<p class="s268-muted">Точки недоступны: '+esc(e.message||e)+'</p>');
  }
 }
 finally{if(save&&sel?.isConnected)save.disabled=false;}
}
async function saveClient(){
 const p=standRows().find(x=>x.id===state.detailId),c=state.clientCandidate;
 if(!p||!c)return alert('Сначала выберите юридическое лицо из базы клиентов.');
 if(!confirm('Подтвердить связь стенда с юридическим лицом «'+c.name+'» для анализа 1С?'))return;
 try{
  await rpc('crm_stands_client_bind_v3',{p_placement_id:p.id,p_legal_client_id:c.id,p_point_id:el('s268-point-select')?.value||null});
  await refresh();await detail(p.id);alert('Связь подтверждена. Исходный клиент и история стенда сохранены.');
 }catch(e){alert('Ошибка привязки: '+str(e.message||e))}
}

function photoForm(id){
 const p=standRows().find(x=>x.id===id);if(!p)return;
 modal('Актуальное фото нашего стенда',p.client_name+' · '+(p.asset_code||'ОС не сверено'),
 '<p class="s268-muted">Маршрут и GPS не обязательны. Продавец может прислать фотографию, а менеджер загрузит её с указанием источника. SKU не изменяются.</p>'+
 '<div style="margin:12px 0"><label for="s268-file">Фотография целого стенда</label>'+
 '<input class="s268-input" id="s268-file" type="file" accept="image/jpeg,image/png,image/webp"></div>'+
 '<div style="margin:12px 0"><label>Источник</label><select class="s268-input" id="s268-origin"><option value="manager">МПП сделал фото</option><option value="seller">Прислал продавец</option></select></div>'+
 '<div style="margin:12px 0"><label>От кого фото / комментарий</label><textarea class="s268-input" id="s268-note" rows="3" placeholder="Для продавца укажите от кого и дату получения"></textarea></div>',
 '<button class="s268-primary" data-s268-upload="'+esc(id)+'">Сохранить фото</button>'+
 '<button class="s268-secondary" data-s268-close>Отмена</button>');
}
async function upload(id,btn){
 const file=el('s268-file')?.files?.[0],origin=el('s268-origin')?.value,note=str(el('s268-note')?.value).trim();
 if(!file)return alert('Выберите новое фото');
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5500000)return alert('JPEG, PNG или WEBP, до 5,5 МБ');
 if(origin==='seller'&&note.length<5)return alert('Укажите, кто прислал фото и когда');
 btn.disabled=true;btn.textContent='Сохраняю…';
 try{
  const ext=file.type==='image/png'?'png':file.type==='image/webp'?'webp':'jpg';
  const path='control/'+id+'/'+Date.now()+'_'+Math.random().toString(36).slice(2)+'.'+ext;
  const response=await dbclient().storage.from('stand-files').upload(path,file,{upsert:false,contentType:file.type});
  if(response.error)throw response.error;
  const saved=await rpc('crm_stands_photo_control_v1',{p_placement_id:id,p_photo_path:path,p_origin:origin,p_source_note:note||null});
  el('s268-overlay')?.remove();window.crmStandPhotoReminders?.invalidate();
  if(saved.tasks_closed)window.dispatchEvent(new CustomEvent('crm-stand-task-photo-saved'));
  await refresh();
  await detail(id,saved.tasks_closed?'Фото сохранено. Закрыто задач по стенду: '+saved.tasks_closed+'.':'Фото стенда сохранено.');
 }catch(e){alert('Ошибка сохранения фото: '+str(e?.message||e))}
 finally{btn.disabled=false;btn.textContent='Сохранить фото'}
}
async function request(id){
 const p=standRows().find(x=>x.id===id);if(!p)return;
 const message='Здравствуйте! Просим прислать актуальную фотографию нашего стенда '+(p.stand_brand||'РЕСАНТА')+
 ' в вашей торговой точке. В кадре нужен стенд целиком, с видимыми товарами и фирменным оформлением. Спасибо!';
 try{
  await rpc('crm_stands_photo_request_v1',{p_placement_id:id,p_request_to:'seller',p_note:'Актуальное фото стенда от продавца'});
  await refresh();await detail(id);
  window.crmStandPhotoReminders?.invalidate();
  try{await navigator.clipboard.writeText(message);alert('Запрос зарегистрирован. Текст скопирован — отправьте продавцу в мессенджере.')}
  catch(_){prompt('Запрос зарегистрирован. Скопируйте текст:',message)}
 }catch(e){alert('Ошибка запроса: '+str(e?.message||e))}
}
function skuForm(index){
 const p=standRows().find(x=>x.id===state.detailId),item=state.skuRows[index];
 if(!p||!item)return;
 state.matchRow=item;
 state.selectedSkus=new Map(rows(item.effective_skus).filter(Boolean).map(s=>[str(s),str(s)]));
 const expected=Number(item.expected)||1;
 modal('Артикулы стенда · '+p.client_name,'Исходная запись: '+item.raw_sku,
 '<p class="s268-verify-row">Добавляйте несколько точных SKU прямо здесь — без перехода в старый раздел. Исходная запись сохраняется, все изменения фиксируются в истории.</p>'+
 '<div id="s268-selected-summary"></div>'+
 '<label>Найти артикул или модель в каталоге</label>'+
 '<input id="s268-catalog-query" class="s268-input" placeholder="Например: УШМ, ВИХРЬ, 73/12…">'+
 '<div class="s268-buttongroup"><button class="s268-secondary" data-s268-find>Найти в каталоге</button></div>'+
 '<div id="s268-catalog-list" class="s268-cataloglist">Введите название, модель или артикул. Можно искать повторно — выбранные позиции останутся в списке.</div>',
 '<button class="s268-primary" data-s268-save-group>Сохранить выбранные SKU</button>'+
 '<button class="s268-secondary" data-s268-detail="'+esc(p.id)+'">Назад</button>');
 renderSelectedSku();
 el('s268-catalog-query')?.focus();
}
function renderSelectedSku(){
 const host=el('s268-selected-summary');if(!host)return;
 const expected=Math.max(1,Number(state.matchRow?.expected)||1),got=state.selectedSkus.size;
 host.innerHTML='<div class="s268-verify-row"><b>Выбрано '+got+' из '+expected+
 ' заявленных SKU.</b> '+(got<expected?'Можно сохранить частично, но оценка продаж останется предварительной до полной сверки.':'Группа готова к подтверждению.')+'</div>'+
 '<div class="s268-sku-selected">'+[...state.selectedSkus.keys()].map(s=>
 '<span class="s268-sku-tag">'+esc(s)+' <button data-s268-drop="'+esc(s)+'" aria-label="Удалить SKU">×</button></span>').join('')+'</div>';
}
async function findCatalog(){
 const p=standRows().find(x=>x.id===state.detailId),host=el('s268-catalog-list');
 if(!p||!host)return;
 const q=str(el('s268-catalog-query')?.value).trim();
 if(q.length<3){host.textContent='Введите минимум три символа.';return}
 host.textContent='Ищу точные позиции в каталоге…';
 try{
  const result=await rpc('crm_stands_catalog_v236350',{p_placement_id:p.id,p_category:null,
   p_subgroup:null,p_search:q,p_brand_only:false,p_mo2_only:false,p_limit:80});
  const options=rows(result?.rows).filter(x=>x.sku);
  state.catalogOptions=options;
  host.innerHTML=options.length?options.map(x=>'<div class="s268-catalogrow"><div><b>'+
   esc(x.product_name||x.sku)+'</b><small>Артикул: '+esc(x.sku)+' · '+esc(x.category||'')+'</small></div>'+
   '<button class="s268-secondary" data-s268-add="'+esc(x.sku)+'">'+
   (state.selectedSkus.has(x.sku)?'Добавлено ✓':'Добавить +')+'</button></div>').join(''):
   '<p class="s268-muted">Ничего не найдено. Уточните модель по фото или у продавца.</p>';
 }catch(e){host.textContent='Каталог: '+str(e.message||e)}
}
function selectCatalogSku(sku){
 const row=rows(state.catalogOptions).find(x=>str(x.sku)===sku);
 if(!row)return;
 if(state.selectedSkus.size>=100&&!state.selectedSkus.has(sku))return alert('За один раз можно сверить не более 100 SKU.');
 state.selectedSkus.set(sku,row.product_name||sku);
 renderSelectedSku();
 const button=[...document.querySelectorAll('[data-s268-add]')].find(x=>x.dataset.s268Add===sku);
 if(button)button.textContent='Добавлено ✓';
}
async function saveSkuGroup(btn){
 const p=standRows().find(x=>x.id===state.detailId),item=state.matchRow;
 if(!p||!item)return;
 const values=[...state.selectedSkus.keys()];
 if(!values.length)return alert('Выберите хотя бы один артикул из каталога.');
 const target=Number(item.expected)||1;
 if(values.length<target&&!confirm('Сверено '+values.length+' из '+target+' позиций. Сохранить как частичную сверку?'))return;
 btn.disabled=true;btn.textContent='Проверяю артикулы…';
 try{
  const out=await rpc('crm_stands_multi_sku_save_v3',{p_placement_id:p.id,p_raw_sku:item.raw_sku,p_catalog_skus:values});
  await refresh();await detail(p.id);
  alert('Сохранено '+out.selected+' SKU. Исходная запись осталась в истории. '+
   (out.complete?'Сверка группы завершена.':'Остальные SKU ещё нужно уточнить.'));
 }catch(e){alert('Не удалось сохранить SKU: '+str(e.message||e));btn.disabled=false;btn.textContent='Сохранить выбранные SKU'}
}

document.addEventListener('click',e=>{
 const close=e.target.closest?.('[data-s268-close]');if(close){el('s268-overlay')?.remove();return}
 const refreshBtn=e.target.closest?.('[data-s268-refresh]');if(refreshBtn){refresh();return}
 const link=e.target.closest?.('[data-s268-detail]');if(link){detail(link.dataset.s268Detail);return}
 const photoBtn=e.target.closest?.('[data-s268-photo]');if(photoBtn){photoForm(photoBtn.dataset.s268Photo);return}
 const requestBtn=e.target.closest?.('[data-s268-request]');if(requestBtn){request(requestBtn.dataset.s268Request);return}
 const uploadBtn=e.target.closest?.('[data-s268-upload]');if(uploadBtn){upload(uploadBtn.dataset.s268Upload,uploadBtn);return}
 const match=e.target.closest?.('[data-s268-match]');if(match){skuForm(Number(match.dataset.s268Match));return}
 const find=e.target.closest?.('[data-s268-find]');if(find){findCatalog();return}
 const full=e.target.closest?.('[data-s268-full]');if(full){openOriginalPhoto(full.dataset.s268Full,full);return}
 const legal=e.target.closest?.('[data-s268-client]');if(legal){clientForm(legal.dataset.s268Client);return}
 const cf=e.target.closest?.('[data-s268-client-find]');if(cf){findClients();return}
 const choice=e.target.closest?.('[data-s268-client-pick]');if(choice){chooseClient(choice.dataset.s268ClientPick);return}
 if(e.target.closest?.('[data-s268-client-save]')){saveClient();return}
 const ar=e.target.closest?.('[data-s268-asset]');if(ar){assetForm(ar.dataset.s268Asset);return}
 const ac=e.target.closest?.('[data-s268-asset-confirm]');if(ac){assetConfirm(ac.dataset.s268AssetConfirm);return}
 const add=e.target.closest?.('[data-s268-add]');if(add){selectCatalogSku(add.dataset.s268Add);return}
 const drop=e.target.closest?.('[data-s268-drop]');if(drop){state.selectedSkus.delete(drop.dataset.s268Drop);renderSelectedSku();return}
 const saveGroup=e.target.closest?.('[data-s268-save-group]');if(saveGroup){saveSkuGroup(saveGroup);return}
 if(e.target.closest?.('[data-s268-search]')){state.search=str(el('s268-search')?.value);paint();return}
},true);
document.addEventListener('change',e=>{
 const input=e.target.closest?.('[data-s268-select]');
 if(input){state[input.dataset.s268Select]=input.value;paint()}
},true);
document.addEventListener('keydown',e=>{
 if(e.key==='Enter'&&e.target?.id==='s268-search'){e.preventDefault();state.search=e.target.value;paint()}
 if(e.key==='Enter'&&e.target?.id==='s268-catalog-query'){e.preventDefault();findCatalog()}
 if((e.key==='Enter'||e.key===' ')&&e.target?.matches?.('[data-s268-detail]')){e.preventDefault();detail(e.target.dataset.s268Detail)}
 if(e.key==='Enter'&&e.target?.id==='s268-client-query'){e.preventDefault();findClients()}
 if(e.key==='Escape'){if(el('s268-photo-overlay')){el('s268-photo-overlay').closePhoto();e.stopImmediatePropagation();return}el('s268-overlay')?.remove();}
},true);
function render(){
 attachCSS();if(!el('st360-root'))return;
 if(!state.data&&!state.loading&&!state.error)refresh();else paint();
}
async function openVisitPhoto(id){
 attachCSS();
 if(!standRows().some(stand=>stand.id===id))await refresh();
 if(!standRows().some(stand=>stand.id===id))throw Error('Карточка стенда недоступна');
 photoForm(id);
}
async function openDetail(id){
 attachCSS();
 if(!standRows().some(stand=>stand.id===id))await refresh();
 if(!standRows().some(stand=>stand.id===id))throw Error('Карточка стенда недоступна');
 await detail(id);
}
window.RESANTA_STANDS_360_V1=Object.freeze({render,refresh,openVisitPhoto,openDetail,version:'stands360-closed-months',
 gpsRequired:false, skuVerified:true, originalDataUntouched:true});
if(el('st360-root'))render();
})();
