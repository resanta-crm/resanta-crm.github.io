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
const money=x=>Number(x||0).toLocaleString('ru-RU',{maximumFractionDigits:2})+' BYN';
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
function shipmentState(p){
 if(dataOk(p)&&p.ship_6m!=null){
  if(Number(p.ship_rows_6m)===0)return 'Нет отгрузок по артикулам стенда';
  return money(p.ship_6m)+(p.ship_units_6m!=null?' · '+Number(p.ship_units_6m).toLocaleString('ru-RU')+' шт.':'');
 }
 if(p.sales_confidence==='period_incomplete')return 'В 1С загружены не все месяцы';
 if(p.client_history_rows===0)return 'Сверить контрагента 1С';
 if(p.unresolved_skus>0||p.registered_skus===0)return 'Уточнить артикулы';
 return 'Отгрузки 1С не подтверждены';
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
 if(el('s268-css-link'))return;
 const l=document.createElement('link');l.id='s268-css-link';l.rel='stylesheet';
 l.href='./assets/268-stands360-uniai-unix-v2.css?v=20261201-stands-archive';
 document.head.appendChild(l);
 const extra=document.createElement('link');extra.rel='stylesheet';extra.href='./assets/269-stands360-feedback-v3.css?v=20261201-stands-visits';document.head.appendChild(extra);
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
   !dataOk(p)?shipmentState(p):stateOf(p)[0];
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
async function refresh(){
 if(state.loading)return;state.loading=true;paint();
 try{state.data=await rpc('crm_stands_360_v3',{p_limit:150});state.error=''}
 catch(e){state.error=str(e?.message||e);state.data=null}
 finally{state.loading=false;paint()}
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
 if(!dataOk(p))actions.push(shipmentState(p)+'.');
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
 return '<div class="s268-photos">'+pic.map((x,i)=>'<div class="s268-photo"><b>'+
 (i?'Предыдущее фото':photoNeedsUpdate(p)?'Последнее фото':'Актуальное фото')+'</b>'+
 '<img alt="Фото стенда" data-s268-path="'+esc(x.storage_path)+'" data-s268-full="'+esc(x.storage_path)+'" title="Нажмите для увеличения">'+
 '<button class="s268-secondary" data-s268-full="'+esc(x.storage_path)+'">Увеличить</button><small>'+date(x.captured_at)+'</small></div>').join('')+
 (pic.length===0?'<p class="s268-muted">У этого стенда пока нет фотографии.</p>':'')+'</div>';
}
async function detail(id){
 const p=standRows().find(x=>x.id===id);if(!p)return;
 state.detailId=id;
 modal(p.client_name,[brandName(p.stand_brand),p.asset_code,p.manager_name,p.address].filter(Boolean).join(' · '),'<div class="s268-panel">Сверяю фотографии, SKU и историю 1С…</div>',
 '<button class="s268-primary" data-s268-photo="'+esc(id)+'">📷 Новое фото</button>'+
 '<button class="s268-secondary" data-s268-request="'+esc(id)+'">'+(p.photo_requested?'Скопировать запрос фото':'Запросить фото у продавца')+'</button>'+
 '<button class="s268-secondary" data-s268-client="'+esc(id)+'">Юрлицо / торговая точка</button>'+ 
 (['dfs','df'].includes(state.data?.actor_role)?'<button class="s268-secondary" data-s268-asset="'+esc(id)+'">Учёт ОС</button>':'')+
 '<button class="s268-secondary" data-s268-close>Закрыть</button>');
 try{
  const [s,ph,vr]=await Promise.all([
   rpc('crm_stands_360_skus_v3',{p_placement_id:id}),
   dbclient().from('stand_photos_v236346').select('storage_path,captured_at')
    .eq('placement_id',id).in('stage',['control','install','installation']).order('captured_at',{ascending:false}).limit(2),
   dbclient().from('stand_vision_checks_v236347').select('stand_present,fill_pct,own_brand_share_pct,photo_quality_score,summary,created_at,storage_path').eq('placement_id',id).order('created_at',{ascending:false}).limit(1).maybeSingle()
  ]);

  const host=el('s268-modalbody');if(!host||state.detailId!==id)return;
  state.skuRows=rows(s?.rows);
  const metric=[
   ['Инвентарный номер в реестре ОС',p.asset_code||'Не привязан'],
   ['Фото стенда',photo(p)?date(photoDate(p)):'Нет фото'],
   ['Подтверждённые SKU',p.sku_selected+' / '+p.sku_expected],
   ['Последний визит',p.last_visit_date?date(p.last_visit_date):'Нет подтверждённой записи'],
   ['Следующий визит',p.next_visit_date?date(p.next_visit_date):p.point_ambiguous?'Уточнить торговую точку':'Маршрут пока не утверждён']];
  const rowsHTML=state.skuRows.map((x,i)=>{
   const isValid=!['unresolved','partial'].includes(x.sku_state);
   const multi=Number(x.expected)>1;
   let shipment='—';
   if(isValid&&x.chosen&&Number(s?.client_history_rows)>0&&Number(s?.months_loaded)===6){
    shipment=Number(x.ship_rows_6m)===0?'Нет отгрузок':money(x.ship_6m)+' · '+Number(x.ship_units_6m||0).toLocaleString('ru-RU')+' шт.';
   }
   return '<tr><td><b>'+esc(x.raw_sku)+'</b>'+(x.product_name?'<small class="s268-muted">'+esc(x.product_name)+'</small>':'')+(multi?'<small class="s268-muted">'+esc(x.chosen)+' из '+esc(x.expected)+' подтверждено</small>':'')+
    (rows(x.multi_skus).length?'<div class="s268-muted">'+esc(x.multi_skus.join(', '))+'</div>':'')+'</td>'+
    '<td><span class="s268-pill '+(isValid?'good':'warn')+'">'+
    esc(isValid?'Артикулы подтверждены':x.sku_state==='partial'?'Сверка не завершена':multi?'Несколько SKU':'SKU не определён')+'</span></td>'+
    '<td>'+esc(shipment)+'</td>'+
    '<td>'+(isValid&&x.exact_sku&&!x.legacy_sku&&!rows(x.multi_skus).length?'✓':
    '<button class="s268-secondary" data-s268-match="'+i+'">'+
    (multi?'Выбрать несколько':x.sku_state==='verified_multi'?'Изменить состав':'Уточнить SKU')+'</button>')+'</td></tr>';
  }).join('');
  const dataNote=p.client_history_rows===0
   ?'По текущей привязке нет отчётов 1С. Сверьте контрагента, на которого оформляли накладные.'
   :'Шесть закрытых месяцев. Суммы и количество из 1С по подтверждённому контрагенту и артикулам стенда.';
  const source='<p>'+esc(dataNote)+'</p><p>Торговая точка · '+esc(p.client_code||p.client_id)+
   '</p><p>Контрагент 1С · '+esc(p.legal_client_name||'Требуется сверка')+'</p>'+
   '<p>Загружено месяцев в 1С · '+esc(p.months_loaded??'—')+' из 6.</p>';
  const period=p.sales_from&&p.sales_to?date(p.sales_from)+'–'+date(p.sales_to):'';
  host.innerHTML='<div class="s268-detailkpis">'+metric.map(([label,value])=>'<div><small>'+esc(label)+'</small><b>'+esc(value)+'</b></div>').join('')+'</div>'+
   explain(p)+
   '<section class="s268-detailsection"><h3>Фото стенда</h3>'+photoHTML(p,ph?.data)+
   (photo(p)?'<section class="s268-archive-recognition" data-s268-archive><p class="s268-muted">Загружаю распознавание фото…</p></section>':'')+
   '<div class="s268-reviewtools"><button class="s268-secondary" data-s268-vision="'+esc(p.id)+'">Проверить фото с ИИ</button></div>'+
   help('Источник фото и результат проверки','<p>Источник · '+esc(p.photo_origin==='seller'?'продавец':p.photo_origin==='manager'?'менеджер':'нет записи')+
    '</p><p>'+esc(p.vision_summary||'Проверка фото пока не записана.')+'</p>')+'</section>'+
   '<details class="s268-detailsection s268-technical"><summary>Артикулы и отгрузки 1С</summary>'+
   '<div class="crm-workspace-heading"><div><b>'+esc(shipmentState(p))+'</b>'+
   (period?'<div class="s268-muted">'+esc(period)+'</div>':'')+'</div>'+help('Источник отгрузок 1С',source)+'</div>'+
   '<div class="s268-skus"><table><thead><tr><th>Артикул</th><th>Подтверждение</th><th>Отгрузки за 6 мес.</th><th>Действие</th></tr></thead><tbody>'+
   rowsHTML+'</tbody></table></div></details>'+
   scoreCard(p,vr?.data||{stand_present:p.vision_stand_present,fill_pct:p.vision_fill_pct,own_brand_share_pct:p.vision_own_brand_pct,photo_quality_score:p.vision_photo_quality_score,storage_path:p.vision_photo_evidence_path});
  const recognition=host.querySelector('[data-s268-archive]');
  if(recognition)import('./stands-archive-recognition-v1.js?v=20261201').then(module=>{
   if(recognition.isConnected)module.mount(recognition,id,photo(p),dbclient());
  }).catch(()=>{recognition.textContent='Не удалось загрузить распознавание фото.'});
  loadThumbs();
 }catch(e){const host=el('s268-modalbody');if(host&&state.detailId===id)host.innerHTML='<div class="s268-ai">Ошибка открытия: '+esc(e?.message||e)+'</div>'}
}

function scoreCard(p,v){
 const usable=!!v&&v.storage_path===photo(p)&&Boolean(p.vision_checked_at);
 const metrics=[];
 let total=0,available=0;
 const add=(name,weight,earned,why)=>{
  if(earned==null||!Number.isFinite(Number(earned)))metrics.push({name,weight,earned:null,why});
  else{const e=Math.max(0,Math.min(weight,Number(earned)));available+=weight;total+=e;metrics.push({name,weight,earned:Math.round(e),why})}
 };
 add('Наличие нашего стенда',25,usable&&typeof v.stand_present==='boolean'?(v.stand_present?25:0):null,'По последнему подтверждённому Vision');
 const fill=Number(v?.fill_pct),own=Number(v?.own_brand_share_pct),quality=Number(v?.photo_quality_score);
 const photoCondition=usable&&v.fill_pct!=null&&v.own_brand_share_pct!=null&&v.photo_quality_score!=null?
  25*(.35*fill+.45*own+.20*quality)/100:null;
 add('Состояние и бренд',25,photoCondition,photoCondition==null?'Нужна проверка текущего фото':
  'Заполненность '+fill+'%, доля бренда '+own+'%, качество фото '+quality+'/100');
 const current=Number(p.ship_6m),previous=Number(p.ship_prev_6m);
 let sales=null;
 if(dataOk(p)&&p.ship_6m!=null&&p.ship_prev_6m!=null&&Number(p.sku_expected)>0&&Number(p.client_history_rows)>0&&Number(p.previous_months_loaded)===6){
  sales=previous>0?35*Math.min(1.2,current/previous)/1.2:current>0?31:0;
 }
 add('Отгрузки SKU · 1С',35,sales,sales==null?'Нужна сверка клиента, артикулов и обоих периодов 1С':
  'Косвенный коммерческий сигнал. За последние шесть закрытых месяцев '+money(current)+
  ', за предыдущие шесть '+money(previous)+'.');
 const days=Number(p.photo_days);
 add('Актуальность контроля',15,photo(p)&&p.photo_days!=null?(days<=30?15:days<=60?9:3):null,photo(p)&&p.photo_days!=null?'Фото от '+date(photoDate(p))+' · '+days+' дн. назад':'Нужна дата снимка');
 const hasScore=available===100;
 const scoreLabel=hasScore?Math.round(total)+'/100':sales==null?'Ожидается сверка 1С':'Нужны данные по стенду';
 const points=metrics.map(x=>'<p><b>'+esc(x.name)+' · '+(x.earned==null?'Нужны данные':x.earned+' / '+x.weight+' баллов')+
  '</b><br>'+esc(x.why)+'</p>').join('');
 return '<section class="s268-score"><div class="s268-scoremain"><b>Эффективность стенда</b>'+
  '<strong>'+esc(scoreLabel)+'</strong>'+help('Из чего складывается оценка',points+
   '<p>Давность фото: до 30 дней — 15 баллов, от 31 до 60 — 9, старше — 3.</p>'+
   '<p>Учёт ОС · '+(p.asset_code?esc(p.asset_code):'требуется подтверждение номера руководителем')+'.</p>')+'</div></section>';
}
async function rerunVision(id,btn){
 const p=standRows().find(x=>x.id===id);if(!p)return;
 if(!photo(p))return alert('Нет фото. Сначала загрузите или получите фотографию от продавца.');
 if(btn){btn.disabled=true;btn.textContent='Vision анализирует фото…'}
 try{
  const {data,error}=await dbclient().functions.invoke('crm-stands-vision-v236347',{body:{placement_id:id,force:true}});
  if(error||data?.ok!==true)throw error||new Error(data?.message||data?.error||'Vision не завершился');
  await refresh();await detail(id);
  alert('Vision завершён. Заключение Леры и оценка обновлены с учётом актуальных доказательств.');
 }catch(e){alert('Vision: '+str(e?.message||e))}
 finally{if(btn?.isConnected){btn.disabled=false;btn.textContent='✦ Проверить фото с ИИ'}}
}
async function openOriginalPhoto(path){
 if(!path)return;
 let paths=state.photoPaths.filter(Boolean);if(!paths.includes(path))paths=[path,...paths];
 el('s268-photo-overlay')?.remove();
 const node=document.createElement('div');node.id='s268-photo-overlay';node.className='s268-photo-overlay';
 node.innerHTML='<div class="s268-photo-toolbar"><small id="s268-photo-count">Фотография стенда · оригинал</small>'+
 '<div class="s268-buttongroup"><button data-s268-photo-prev>← До</button><button data-s268-photo-next>После →</button>'+
 '<button data-s268-zoom-out>−</button><button data-s268-zoom-reset>100%</button>'+
 '<button data-s268-zoom-in>+</button><button data-s268-photo-close>Закрыть ×</button></div></div>'+
 '<div class="s268-photo-stage" id="s268-photo-stage"><img alt="Оригинал фотографии стенда" id="s268-original" draggable="false"></div>'+
 '<div class="s268-photo-help">Колесо мыши / кнопки + − / движение пальцами для увеличения. Фотографии доступны только с учётной записью CRM.</div>';
 document.body.appendChild(node);
 const img=el('s268-original'),stage=el('s268-photo-stage'),pointers=new Map();
 let index=paths.indexOf(path),scale=1,offsetX=0,offsetY=0,lastDist=0,lastPoint=null;
 const update=()=>img.style.transform='translate('+offsetX+'px,'+offsetY+'px) scale('+scale+')';
 const resize=delta=>{const next=Math.min(8,Math.max(1,scale*delta));scale=next;if(scale===1){offsetX=0;offsetY=0}update()};
 const show=async()=>{
  const current=paths[index];scale=1;offsetX=0;offsetY=0;update();img.removeAttribute('src');
  el('s268-photo-count').textContent='Фото '+(index+1)+' из '+paths.length+' · оригинал';
  const signed=await dbclient().storage.from('stand-files').createSignedUrl(current,600);
  if(signed.error||!signed.data?.signedUrl){el('s268-photo-count').textContent='Ошибка доступа к оригиналу';return}
  if(node.isConnected)img.src=signed.data.signedUrl;
 };
 node.querySelector('[data-s268-photo-close]').onclick=()=>node.remove();
 node.querySelector('[data-s268-photo-prev]').onclick=()=>{index=(index+paths.length-1)%paths.length;show()};
 node.querySelector('[data-s268-photo-next]').onclick=()=>{index=(index+1)%paths.length;show()};
 node.querySelector('[data-s268-zoom-in]').onclick=()=>resize(1.35);
 node.querySelector('[data-s268-zoom-out]').onclick=()=>resize(1/1.35);
 node.querySelector('[data-s268-zoom-reset]').onclick=()=>{scale=1;offsetX=0;offsetY=0;update()};
 stage.addEventListener('wheel',e=>{e.preventDefault();resize(e.deltaY<0?1.2:1/1.2)},{passive:false});
 stage.addEventListener('pointerdown',e=>{stage.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});lastDist=0;lastPoint=null;stage.classList.add('dragging')});
 stage.addEventListener('pointermove',e=>{
  if(!pointers.has(e.pointerId))return;
  const before=pointers.get(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.size>=2){
   const v=[...pointers.values()],dist=Math.hypot(v[0].x-v[1].x,v[0].y-v[1].y);
   if(lastDist>0)resize(dist/lastDist);
   lastDist=dist;lastPoint=null;
  }else if(scale>1&&before){offsetX+=e.clientX-before.x;offsetY+=e.clientY-before.y;update()}
 });
 for(const ev of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(ev,e=>{
  pointers.delete(e.pointerId);lastDist=0;lastPoint=null;if(!pointers.size)stage.classList.remove('dragging');
 });
 show();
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
 try{
  const points=rows(await rpc('crm_stands_points_find_v3',{p_placement_id:p.id,p_legal_client_id:c.id}));
  const sel=el('s268-point-select');if(sel)sel.innerHTML+=[...points].map(x=>
   '<option value="'+esc(x.id)+'">'+esc([x.city,x.address].filter(Boolean).join(', '))+'</option>').join('');
 }catch(e){host.innerHTML+='<p class="s268-muted">Точки недоступны: '+esc(e.message||e)+'</p>'}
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
 '<div style="margin:12px 0"><label>Фотография целого стенда</label>'+
 '<input class="s268-input" id="s268-file" type="file" accept="image/jpeg,image/png,image/webp"></div>'+
 '<div style="margin:12px 0"><label>Источник</label><select class="s268-input" id="s268-origin"><option value="manager">МПП сделал фото</option><option value="seller">Прислал продавец</option></select></div>'+
 '<div style="margin:12px 0"><label>От кого фото / комментарий</label><textarea class="s268-input" id="s268-note" rows="3" placeholder="Для продавца укажите от кого и дату получения"></textarea></div>',
 '<button class="s268-primary" data-s268-upload="'+esc(id)+'">Сохранить и запустить Vision</button>'+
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
  await rpc('crm_stands_photo_control_v1',{p_placement_id:id,p_photo_path:path,p_origin:origin,p_source_note:note||null});
  btn.textContent='Vision анализирует…';
  const vision=await dbclient().functions.invoke('crm-stands-vision-v236347',{body:{placement_id:id,force:true}});
  el('s268-overlay')?.remove();window.crmStandPhotoReminders?.invalidate();await refresh();
  alert(vision.error||!vision.data?.ok?'Фото сохранено. Vision пока не завершён, его можно повторить. SKU не изменены.':
   'Фото сохранено и проверено Vision. Исходные SKU остались без изменений.');
 }catch(e){alert('Ошибка сохранения фото: '+str(e?.message||e))}
 finally{btn.disabled=false;btn.textContent='Сохранить и запустить Vision'}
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
 const full=e.target.closest?.('[data-s268-full]');if(full){openOriginalPhoto(full.dataset.s268Full);return}
 const v=e.target.closest?.('[data-s268-vision]');if(v){rerunVision(v.dataset.s268Vision,v);return}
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
 if(e.key==='Escape'){if(el('s268-photo-overlay')){el('s268-photo-overlay').remove();e.stopImmediatePropagation();return}el('s268-overlay')?.remove();}
},true);
function render(){
 attachCSS();if(!el('st360-root'))return;
 if(!state.data&&!state.loading&&!state.error)refresh();else paint();
}
window.RESANTA_STANDS_360_V1=Object.freeze({render,refresh,version:'stands360-closed-months',
 gpsRequired:false, skuVerified:true, originalDataUntouched:true});
if(el('st360-root'))render();
})();
