/* RESANTA CRM v23.6.399 · TRIOVIST / 21VEK ANALOG STATES + OWN SKU VIEW
 * Automatic market map from the first two 21vek ranking pages.
 * Separate read-only analytical contour; production own-card parser is untouched.
 */
(function(){
'use strict';
const V='v23.6.417-market-assortment-technical-commercial',TTL=30000;
if(window.RESANTA_TRIOVIST_COMPETITORS_V236218?.version===V)return;
if(window.RESANTA_TRIOVIST_COMPETITORS_V236218){try{delete window.RESANTA_TRIOVIST_COMPETITORS_V236218}catch(_){try{window.RESANTA_TRIOVIST_COMPETITORS_V236218=null}catch(__){}}}
let flight=null,last=null,lastAt=0,
    scopeFlights=new Map(),scopeCache=new Map(),
    listingFlights=new Map(),listingCache=new Map(),
    historyFlights=new Map(),historyCache=new Map(),
    detailFlights=new Map(),detailCache=new Map(),
    positionFlights=new Map(),positionCache=new Map(),
    positionHistoryFlights=new Map(),positionHistoryCache=new Map(),
    stateCountsFlight=null,stateCountsCache=null,
    exportFlight=null,xlsxFlight=null;
const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const N=v=>(typeof v==='number'||(typeof v==='string'&&v.trim()!==''))&&Number.isFinite(Number(v))?Number(v):null;
const money=v=>N(v)==null||N(v)<=0?'нет данных':N(v).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' BYN';
const pct=v=>N(v)==null?'—':(N(v)>0?'+':'')+N(v).toFixed(1).replace('.',',')+'%';
const dt=v=>{if(!v)return'—';try{return new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Minsk',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}catch(_){return String(v)}};
function dbx(){try{return typeof db!=='undefined'?db:window.db}catch(_){return window.db}}
async function rpc(name,args={}){
 const d=dbx();if(!d?.rpc)throw Error('Соединение с базой ещё не готово');
 const call=()=>d.rpc(name,args);
 const r=typeof window.crmAuthRetryV236166==='function'?await window.crmAuthRetryV236166(call):await call();
 if(r?.error)throw r.error;return r?.data||{};
}
async function load(force=false){
 if(last&&!force&&Date.now()-lastAt<TTL)return last;
 if(flight)return flight;
 const run=()=>rpc('triovist_market_dashboard_meta_v236357',{});
 flight=run().catch(async err=>{
   if(!/57014|statement timeout|canceling statement/i.test(String(err?.message||err)))throw err;
   await new Promise(r=>setTimeout(r,450));
   return run();
 }).then(d=>{last={...(d||{}),rows:[]};lastAt=Date.now();return last}).finally(()=>flight=null);
 return flight;
}
async function loadStateCounts(force=false){
 if(stateCountsCache&&!force)return stateCountsCache;
 if(stateCountsFlight)return stateCountsFlight;
 stateCountsFlight=rpc('triovist_market_state_counts_v236369',{p_scope:null})
  .then(x=>{stateCountsCache=x||{};return stateCountsCache})
  .finally(()=>stateCountsFlight=null);
 return stateCountsFlight;
}
function mergeStateCounts(d,x){
 if(!d||!x)return d;
 d.summary={...(d.summary||{}),...(x.summary||{})};
 const m=new Map((x.scopes||[]).map(s=>[String(s.scope_key||''),s]));
 d.scopes=(d.scopes||[]).map(s=>({...s,...(m.get(String(s.scope_key||''))||{})}));
 return d;
}
async function loadScopeRows(scope,force=false){
 const sk=String(scope||'').trim();if(!sk)return{rows:[]};
 const cached=scopeCache.get(sk);
 if(cached&&!force&&Date.now()-cached.at<TTL)return cached.data;
 if(scopeFlights.has(sk))return scopeFlights.get(sk);
 const p=rpc('triovist_market_dashboard_scope_v236357',{p_scope_key:sk})
  .then(data=>{const d=data||{rows:[]};scopeCache.set(sk,{data:d,at:Date.now()});return d})
  .finally(()=>scopeFlights.delete(sk));
 scopeFlights.set(sk,p);return p;
}
function emptyListing(scope='',days=7){return{version:V,scope_key:String(scope||''),period_days:Number(days)||7,rows:[],summary:[]}}
async function loadListing(scope,days=7,force=false){
 const sk=String(scope||'').trim(),d=[1,3,7,14,30].includes(Number(days))?Number(days):7;
 if(!sk)return emptyListing('',d);
 const key=sk+'|'+d,cached=listingCache.get(key);
 if(cached&&!force&&Date.now()-cached.at<TTL)return cached.data;
 if(listingFlights.has(key))return listingFlights.get(key);
 const p=rpc('triovist_market_own_listing_scope_v236357',{p_scope_key:sk,p_days:d})
  .then(data=>{listingCache.set(key,{data,at:Date.now()});return data})
  .finally(()=>listingFlights.delete(key));
 listingFlights.set(key,p);return p;
}
async function loadCompetitorHistory(scope,days=7,force=false){
 const sk=String(scope||'').trim(),d=[3,7,10,14,20,30].includes(Number(days))?Number(days):7;
 if(!sk)return{rows:[],days:d};
 const key=sk+'|'+d,cached=historyCache.get(key);
 if(cached&&!force&&Date.now()-cached.at<TTL)return cached.data;
 if(historyFlights.has(key))return historyFlights.get(key);
 const p=rpc('triovist_market_competitor_history_scope_v236357',{p_scope_key:sk,p_days:d})
  .then(data=>{historyCache.set(key,{data,at:Date.now()});return data})
  .finally(()=>historyFlights.delete(key));
 historyFlights.set(key,p);return p;
}
async function loadCompetitorPositions(force=false,scope=''){
 const sk=String(scope||'').trim();if(!sk)return{rows:[]};
 const cached=positionCache.get(sk);
 if(cached&&!force&&Date.now()-cached.at<TTL)return cached.data;
 if(positionFlights.has(sk))return positionFlights.get(sk);
 const p=rpc('triovist_market_competitor_positions_v236352',{p_scope_key:sk})
  .then(data=>{positionCache.set(sk,{data:data||{},at:Date.now()});return data||{}})
  .finally(()=>positionFlights.delete(sk));
 positionFlights.set(sk,p);return p;
}
function posKey(scope,product){return String(scope||'')+'|'+String(product||'')}
function mergeCompetitorPositions(d,p){
 const rows=[...(d?.rows||[]),...(d?.__ownAlternatives||[])],live=Array.isArray(p?.rows)?p.rows:[];
 const map=new Map(live.map(x=>[posKey(x.scope_key,x.product_key),x]));
 for(const r of rows){
  const x=map.get(posKey(r.scope_key,r.product_key));if(!x)continue;
  r.__positionWatch=x;
  if(x.listing_state==='top120'&&N(x.position)!=null){
    r.position=N(x.position);r.page_no=N(x.page_no);
    if(N(x.current_price)!=null&&N(x.current_price)>0)r.competitor_price=N(x.current_price);
  }
 }
 d.__positionWatchMeta=p||{};
 return d;
}
async function loadCompetitorPositionHistory(scope,product,force=false){
 const key=posKey(scope,product);
 if(!force&&positionHistoryCache.has(key))return positionHistoryCache.get(key);
 if(positionHistoryFlights.has(key))return positionHistoryFlights.get(key);
 const p=rpc('triovist_market_competitor_position_history_v236352',{p_scope_key:String(scope||''),p_product_key:String(product||''),p_days:30})
  .then(data=>{positionHistoryCache.set(key,data||{});return data||{}})
  .finally(()=>positionHistoryFlights.delete(key));
 positionHistoryFlights.set(key,p);return p;
}
function livePosition(r){
 const w=r?.__positionWatch;
 if(w?.listing_state==='outside_top120')return null;
 const p=N(w?.position??r?.position);return p>0?p:null;
}
function positionValue(state,value){
 if(state==='outside_top120')return '>120';
 if(state==='no_card')return 'Нет карточки';
 const rank=N(value);
 return state==='top120'&&rank>0?rank:null;
}
function rankComparison(before,after,missing='Нет прошлого замера'){
 const label=value=>typeof value==='number'?'№'+value:value??'Нет данных';
 const both=before!=null&&after!=null;
 const rank=both?label(before)+' → '+label(after):label(after);
 if(!both)return {rank,note:after==null?'':missing};
 if(before==='>120'&&after==='>120')return {rank,note:'Вне TOP-120 в обоих замерах'};
 if(typeof before==='number'&&typeof after==='number'){
  const delta=before-after;
  if(!delta)return {rank,note:'Без изменений'};
  return {rank,change:(delta>0?'↑ ':'↓ ')+Math.abs(delta),tone:delta>0?'good':'bad'};
 }
 if(before==='>120'&&typeof after==='number')return {rank,change:'↑',tone:'good',note:'Вошёл в TOP-120'};
 if(typeof before==='number'&&after==='>120')return {rank,change:'↓',tone:'bad',note:'Вышел из TOP-120'};
 return {rank};
}
function competitorRank(r){
 const w=r?.__positionWatch;
 const before=positionValue(w?.previous_state,w?.previous_position);
 const after=w?.listing_state==='outside_top120'?'>120':livePosition(r);
 return rankComparison(before,after);
}
function ownRank(l){
 const before=l?.past_date?positionValue(l.past_state,l.past_position):null;
 return rankComparison(before,positionValue(l?.listing_state,l?.position),'Нет замера за период');
}
function rankHtml(comparison){
 const {rank,change,tone,note}=comparison;
 return '<div class="tm224-rank"><b>'+E(rank)+'</b>'+
  (change?'<span class="tm224-rank-change '+tone+'"> · '+E(change)+'</span>':'')+
  (note?'<span class="tm224-rank-note">'+E(note)+'</span>':'')+'</div>';
}
function currentRankOrder(rows){
 const rank=r=>livePosition(r)??(r?.__positionWatch?.listing_state==='outside_top120'?Number.MAX_SAFE_INTEGER:Infinity);
 return [...rows].sort((a,b)=>rank(a)-rank(b));
}
function positionMovementText(r){
 const w=r?.__positionWatch;if(!w)return positionHistoryTextLegacy(r);
 const d=N(w.position_delta),m=String(w.movement||'');
 const previous=w.previous_state==='outside_top120'?'Вне TOP-120':w.previous_position!=null?'№'+w.previous_position:'';
 const current=w.listing_state==='outside_top120'?'Вне TOP-120':w.position!=null?'№'+w.position:'';
 const transition=previous&&current?previous+' → '+current:'';
 if(m==='up'||m==='down'){
  const delta=(m==='up'?'↑ ':'↓ ')+Math.abs(d||0);
  return transition?transition+' · '+delta:delta+' к прошлой проверке';
 }
 if(m==='entered')return transition||'↑ вернулся в TOP-120';
 if(m==='exited')return transition||'↓ вышел из TOP-120';
 if(m==='same')return '→ без изменений';
 if(m==='outside')return '→ остаётся вне TOP-120';
 if(m==='new')return 'новая точка контроля';
 return 'позиция проверена';
}
function freshnessInfo(r){
 const w=r?.__positionWatch;if(!w)return{cls:'stale',text:'нет свежего контроля'};
 const mins=N(w.freshness_minutes);
 const cls=w.freshness==='fresh'?'fresh':w.freshness==='aging'?'aging':'stale';
 let text='проверено '+dt(w.observed_at);
 if(mins!=null)text+=' · '+(mins<60?Math.round(mins)+' мин назад':(mins/60).toFixed(mins<600?1:0).replace('.',',')+' ч назад');
 if(w.last_attempt_status==='error'&&w.last_attempt_at&&new Date(w.last_attempt_at)>new Date(w.observed_at)){
   return{cls:'stale',text:'⚠ свежая проверка не удалась · последняя успешная '+dt(w.observed_at)};
 }
 return{cls,text};
}
function competitorPositionHistoryBlock(r){
 const h=r?.__positionWatchHistory;if(!h)return '';
 const s=h.summary||{},rows=Array.isArray(h.rows)?h.rows:[],cur=h.current||{};
 const chips=rows.filter(x=>x.attempt_status==='success').slice(-12).reverse().map(x=>'<span><b>'+E(dt(x.observed_at))+'</b> '+E(x.position_label||'—')+(N(x.current_price)!=null?' · '+E(money(x.current_price)):'')+'</span>').join('');
 return '<div class="tm224-comp-pos-history"><b>История позиции конкурента 21vek</b>'+
   '<div class="tm224-comp-pos-summary">сейчас <b>'+E(cur.listing_state==='outside_top120'?'>120':('#'+(cur.position??'—')))+'</b> · 1д '+E(s.position_1d||'—')+' · 3д '+E(s.position_3d||'—')+' · 7д '+E(s.position_7d||'—')+' · 14д '+E(s.position_14d||'—')+' · 30д '+E(s.position_30d||'—')+' · лучшая '+E(s.best??'—')+' · худшая '+E(s.worst||'—')+'</div>'+
   (chips?'<div class="tm224-comp-pos-points">'+chips+'</div>':'<small>История ещё накапливается.</small>')+
   '<small>Каждая точка — отдельный реальный запрос к 21vek. Ошибка запроса не обновляет время успешной позиции.</small></div>';
}
async function manualPositionRefresh(scope,btn){
 const d=dbx();if(!d?.functions?.invoke)throw Error('Серверная проверка сейчас недоступна');
 const old=btn?.textContent;if(btn){btn.disabled=true;btn.textContent='⏳ Проверяю 21vek…'}
 try{
  const {data,error}=await d.functions.invoke('triovist-competitor-position-refresh-v236352',{body:{scope_key:scope}});
  if(error)throw error;if(!data?.ok)throw Error(data?.message||data?.error||'Проверка не выполнена');
  positionCache.clear();positionFlights.clear();positionHistoryCache.clear();
  return data;
 }finally{if(btn){btn.disabled=false;btn.textContent=old||'↻ Проверить позиции сейчас'}}
}
function mergeCompetitorHistory(d,h){
 const days=N(h?.days)||7,rows=[...(d?.rows||[]),...(d?.__ownAlternatives||[])],hist=Array.isArray(h?.rows)?h.rows:[];
 const map=new Map(hist.map(x=>[String(x.scope_key||'')+'|'+String(x.product_key||''),x]));
 for(const r of rows){
  const x=map.get(String(r.scope_key||'')+'|'+String(r.product_key||''));
  if(!x)continue;
  r['price_'+days+'d']=x.past_price??null;
  r.position_7d=x.position_7d??null;
  r.position_30d=x.position_30d??null;
 }
 return d;
}
function statusLabel(s){
 if(s==='ours_stronger')return['🟢 Мы сильнее','good'];
 if(s==='competitor_stronger')return['🔴 Конкурент сильнее','bad'];
 if(s==='parity')return['🟡 Паритет','warn'];
 if(s==='data_incomplete')return['🟡 Недостаточно данных','warn'];
 if(s==='conditional_alternative')return['Альтернатива с отличиями','warn'];
 return['—',''];
}
function analysisState(r){
 if(r?.is_gap||r?.analysis_state==='confirmed_gap')return'confirmed_gap';
 if(r?.analysis_state==='no_technical_analog')return'no_technical_analog';
 if(!r?.our_sku||r?.data_incomplete||r?.analog_grade==='no_direct')return'insufficient_data';
 if(r?.analog_grade==='conditional'||r?.analysis_state==='conditional_alternative')return'conditional_alternative';
 return r.analysis_state||'analog_found';
}
function analysisStateLabel(r){
 const s=analysisState(r);
 if(s==='confirmed_gap')return['🔴 Подтверждённый пробел','bad'];
 if(s==='no_technical_analog')return['Технический аналог отсутствует','warn'];
 if(s==='insufficient_data')return['🟡 Недостаточно данных','warn'];
 if(s==='conditional_alternative')return['Альтернатива с отличиями','warn'];
 return['🟢 Аналог найден','good'];
}
function rowStatus(r){
 if(r?.is_main_competitor===false)return['⚪ Ориентир рынка',''];
 if(analysisState(r)!=='analog_found')return analysisStateLabel(r);
 return statusLabel(r?.status);
}
function refreshSkuOptions(panel,d,listing){
 const sel=panel.querySelector('[data-f-sku]');if(!sel)return;
 const scope=panel.querySelector('[data-f-scope]')?.value||'',prev=sel.value||'';
 const rows=(Array.isArray(d.rows)?d.rows:[]).filter(r=>!scope||r.scope_key===scope);
 const skus=new Set(rows.map(r=>String(r.our_sku||'').trim()).filter(Boolean));
 for(const x of (listing?.rows||[]))if(!scope||String(x.scope_key||'')===scope)skus.add(String(x.sku||'').trim());
 const list=[...skus].filter(Boolean).sort((a,b)=>a.localeCompare(b,'ru',{numeric:true}));
 sel.innerHTML='<option value="">Все наши SKU</option>'+list.map(x=>'<option value="'+E(x)+'">'+E(x)+'</option>').join('')
  +'<option value="__incomplete__">Недостаточно данных</option><option value="__gap__">Нет нашего аналога / пробел</option>';
 sel.value=[...list,'__incomplete__','__gap__'].includes(prev)?prev:'';
}
function competitorBadge(r){
 if(r?.is_main_competitor===true && r?.profile_key==='chainsaw_gas')return '<span class="tm224-main-badge">⭐ Основной конкурент</span>';
 if(r?.is_main_competitor===false)return '<span class="tm224-market-badge">Рынок / ориентир</span>';
 return '';
}
function gradeLabel(g){
 return ({direct:'Прямой аналог',close:'Близкий аналог',conditional:'Альтернатива с отличиями',no_direct:'Не аналог'})[g]||'—';
}
function specLine(k,v){
 if(v==null)return'';
 const names={
  device_type:'Тип устройства',power_w:'Мощность обогрева',area_m2:'Площадь обогрева',heater_type:'Нагревательный элемент',thermostat_type:'Термостат',technologies:'Технологии',power_supply:'Питание',
  control_type:'Управление',display_present:'Дисплей',power_adjustment:'Регулировка мощности',temperature_adjustment:'Регулировка температуры',wheels_present:'Колеса для перемещения',remote_control:'Пульт ДУ',fan_present:'Встроенный вентилятор',fan_only_mode:'Обдув без нагрева',indicator_light:'Световой индикатор',power_modes:'Количество режимов мощности',overheat_protection:'Защита от перегрева',
  ip_rating:'Влагозащита',installation_type:'Установка',weight_kg:'Вес',sections_count:'Секции',
  fuel_type:'Тип',heating_mode:'Нагрев',airflow_m3h:'Производительность',fuel_consumption_kgh:'Расход топлива',
  tank_l:'Бак',width_mm:'Ширина',humidistat:'Гигростат',noise_db:'Шум',output_mlh:'Макс. расход воды',
  base_type:'Цоколь',color_temp_k:'Цветовая температура',luminous_flux_lm:'Световой поток',bulb_shape:'Форма',
  engine_cc:'Объём двигателя',bar_length_cm:'Шина',chain_pitch_in:'Шаг цепи',drive_links:'Звенья',
  fuel_tank_l:'Топливный бак',chain_speed_ms:'Скорость цепи',motor_position:'Двигатель',purpose:'Назначение',
  tool_free_tension:'Быстрое натяжение цепи',chain_brake:'Тормоз цепи',auto_chain_lubrication:'Автоматическая смазка цепи',voltage_v:'Напряжение',equipment:'Комплектация',
  snow_blower_type:'Тип снегоуборщика',power_source:'Источник питания',battery_capacity_ah:'Емкость аккумулятора',battery_voltage_v:'Напряжение аккумулятора',
  clearing_width_cm:'Ширина обработки',intake_height_cm:'Высота обработки',throw_distance_m:'Макс. дальность выброса',drive_type:'Движитель',
  operator_panel_control:'Управление с панели оператора',motor_power_w:'Мощность двигателя',gears:'Количество передач',headlight:'Фара',
  engine_start_type:'Пуск двигателя',starter_power_source:'Питание электростартера',starter_voltage_v:'Напряжение электростартера',
  heated_handles:'Подогрев ручек',clutch_type:'Сцепление',skid_height_adjustment:'Регулировка высоты полозьев',
  construction:'Конструкция',air_speed_ms:'Скорость воздушного потока',engine_type:'Тип двигателя',battery_type:'Тип аккумулятора',
  rpm:'Обороты двигателя',functions:'Функции',fuel_power_w:'Мощность топливного двигателя',
  max_auger_diameter_mm:'Макс. диаметр бура',shaft_diameter_mm:'Диаметр посадочного отверстия',
  processed_material:'Перерабатываемый материал',body_material:'Материал корпуса',cutting_mechanism:'Режущий механизм',
  input_power_w:'Входная мощность',cutting_speed_rpm:'Скорость резания',max_branch_diameter_mm:'Макс. диаметр веток',
  collector_capacity_l:'Емкость бункера/травосборника',feed_openings_count:'Кол-во загрузочных отверстий',
  collector_present:'Бункер/травосборник',collector_type:'Тип бункера/травосборника',
  tool_type:'Тип инструмента',knife_type:'Тип ножа',blade_type:'Тип лезвия',max_cut_diameter_mm:'Максимальная толщина среза',
  application_area:'Область применения',carry_type:'Вид переноски',flow_rate_lmin:'Производительность',
  max_head_m:'Максимальный напор',max_suction_depth_m:'Глубина откачки',max_pumping_depth_m:'Глубина откачки',max_immersion_depth_m:'Глубина погружения',well_diameter_mm:'Диаметр скважины',operating_principle:'Принцип действия',water_type:'Тип воды',pump_body_material:'Материал корпуса',filter_particle_mm:'Размер фильтрующих частиц',max_water_temp_c:'Максимальная температура воды',
  tank_capacity_l:'Объем емкости',fuel_engine_type:'Тип бензинового двигателя',spray_radius_m:'Радиус опрыскивания',
  wrench_type:'Тип гайковерта',motor_type:'Тип электродвигателя',reverse_present:'Реверс',water_tank_present:'Бак для воды',compaction_depth_cm:'Глубина уплотнения',
  agri_machine_type:'Тип машины',agri_power_source:'Источник питания',pto_present:'ВОМ',gears_forward:'Передачи вперёд',gears_reverse:'Передачи назад',cultivation_width_cm:'Ширина культивации',low_gear_present:'Пониженная передача',wheel_diameter_cm:'Диаметр колёс',
  operating_modes:'Режимы',
  chuck_type:'Тип патрона',drive_size_in:'Посадочный квадрат/шестигранник',rotation_adjustment:'Регулировка вращения',
  max_rpm:'Макс. скорость вращения',max_torque_nm:'Макс. крутящий момент',charging_time_min:'Время зарядки',
  cut_speed_adjustment:'Регулировка скорости распила',cut_depth_90_mm:'Глубина реза 90°',cut_depth_45_mm:'Глубина реза 45°',
  blade_diameter_mm:'Диаметр пильного диска',sliding_present:'Наличие протяжки',grinding_wheel_diameter_mm:'Диаметр круга',grinder_disc_diameter_mm:'Диаметр диска',soft_start_present:'Плавный пуск',speed_adjustment_present:'Регулировка оборотов',arbor_diameter_mm:'Диаметр посадочного гнезда',tilt_angle_deg:'Угол наклона диска',
  speed_count:'Количество скоростей',impact_present:'Наличие удара',battery_count:'Количество АКБ в комплекте',case_present:'Наличие кейса',
  tank_position:'Расположение бачка',pressure_bar:'Давление',
  cut_depth_wood_mm:'Максимальная глубина пропила',strokes_per_min:'Количество ходов в минуту',
  planing_depth_mm:'Глубина строгания',planing_width_mm:'Ширина строгания',cut_depth_metal_mm:'Глубина пропила по металлу',vacuum_cleaning_type:'Тип уборки',vacuum_body_material:'Материал корпуса',airflow_lmin:'Производительность',heating_time_sec:'Время нагрева',
  width_mm:'Ширина',height_mm:'Высота',depth_mm:'Глубина'
 };
 const units={power_w:' Вт',area_m2:' м²',power_modes:' шт.',weight_kg:' кг',sections_count:' шт.',
  airflow_m3h:' м³/ч',fuel_consumption_kgh:' кг/ч',tank_l:' л',width_mm:' мм',noise_db:' дБ',
  output_mlh:' мл/ч',color_temp_k:' K',luminous_flux_lm:' лм',engine_cc:' см³',bar_length_cm:' см',
  chain_pitch_in:'"',drive_links:' шт.',fuel_tank_l:' л',chain_speed_ms:' м/с',voltage_v:' В',
  battery_capacity_ah:' А·ч',battery_voltage_v:' В',starter_voltage_v:' В',clearing_width_cm:' см',intake_height_cm:' см',throw_distance_m:' м',motor_power_w:' Вт',
  air_speed_ms:' м/с',rpm:' об/мин',fuel_power_w:' Вт',max_auger_diameter_mm:' мм',shaft_diameter_mm:' мм',
  input_power_w:' Вт',cutting_speed_rpm:' об/мин',max_branch_diameter_mm:' мм',collector_capacity_l:' л',feed_openings_count:' шт.',
  max_cut_diameter_mm:' мм',flow_rate_lmin:' л/мин',max_head_m:' м',max_suction_depth_m:' м',max_pumping_depth_m:' м',max_immersion_depth_m:' м',well_diameter_mm:' мм',filter_particle_mm:' мм',max_water_temp_c:' °C',tank_capacity_l:' л',spray_radius_m:' м',
  drive_size_in:'"',max_rpm:' об/мин',max_torque_nm:' Н·м',charging_time_min:' мин',
  cut_depth_90_mm:' мм',cut_depth_45_mm:' мм',blade_diameter_mm:' мм',arbor_diameter_mm:' мм',tilt_angle_deg:'°',
  speed_count:' шт.',battery_count:' шт.',pressure_bar:' бар',cut_depth_wood_mm:' мм',cut_depth_metal_mm:' мм',strokes_per_min:' ход/мин',planing_depth_mm:' мм',planing_width_mm:' мм',grinding_wheel_diameter_mm:' мм',grinder_disc_diameter_mm:' мм',airflow_lmin:' л/мин',heating_time_sec:' с',
  width_mm:' мм',height_mm:' мм',depth_mm:' мм'};
 const x=typeof v==='boolean'?(v?'да':'нет'):v;
 return '<span><b>'+E(names[k]||k)+':</b> '+E(x)+E(units[k]||'')+'</span>';
}
function convectorResult(k,a,b){
 if(a==null||b==null)return 'нет данных';
 if(k==='power_w'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  if(d<=.05)return 'полное совпадение';
  if(d<=.10)return 'близкое совпадение';
  if(d<=.20)return 'частичное совпадение';
  return 'существенное отличие';
 }
 if(typeof a==='boolean'||typeof b==='boolean')return Boolean(a)===Boolean(b)?'совпадает':'отличается';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function convectorValue(k,v){
 if(v==null)return 'нет данных';
 if(typeof v==='boolean')return v?'есть':'нет';
 if(k==='power_w')return E(v)+' Вт';
 return E(v);
}
function oilRadiatorValue(k,v){
 if(v==null)return 'нет данных';
 if(typeof v==='boolean')return v?'есть':'нет';
 if(k==='power_w')return E(v)+' Вт';
 if(k==='sections_count')return E(v)+' шт.';
 return E(v);
}
function oilRadiatorResult(k,a,b){
 if(a==null||b==null)return 'нет данных';
 if(k==='power_w'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  if(d<=.05)return 'полное совпадение';
  if(d<=.10)return 'близкое совпадение';
  if(d<=.20)return 'частичное совпадение';
  return 'существенное отличие';
 }
 if(k==='sections_count'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const d=Math.abs(av-bv);
  if(d<.5)return 'полное совпадение';
  if(d<=1)return 'близкое совпадение · разница 1 секция';
  if(d<=2)return 'частичное совпадение · разница '+Math.round(d)+' секции';
  return 'существенное отличие · разница '+Math.round(d)+' секций';
 }
 if(typeof a==='boolean'||typeof b==='boolean')return Boolean(a)===Boolean(b)?'совпадает':'отличается';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function fanHeaterValue(k,v){
 if(v==null)return 'нет данных';
 if(typeof v==='boolean')return v?'есть':'нет';
 if(k==='power_w')return E(v)+' Вт';
 return E(v);
}
function fanHeaterResult(k,a,b){
 if(a==null||b==null)return 'нет данных';
 if(k==='power_w'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  if(d<=.05)return 'полное совпадение';
  if(d<=.10)return 'близкое совпадение';
  if(d<=.20)return 'частичное совпадение';
  return 'существенное отличие';
 }
 if(k==='thermostat_type'){
  const present=x=>!/нет|отсутств|не предусмотр/i.test(String(x));
  return present(a)===present(b)?'наличие совпадает':'отличается';
 }
 if(typeof a==='boolean'||typeof b==='boolean')return Boolean(a)===Boolean(b)?'совпадает':'отличается';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function heatGunType(v){
 if(v==null)return 'нет данных';
 return ({electric:'электрическая',gas:'газовая',diesel:'дизельная'})[String(v)]||E(v);
}
function heatGunHeating(v){
 if(v==null)return 'нет данных';
 return ({direct:'прямой',indirect:'непрямой'})[String(v)]||E(v);
}
function heatGunValue(k,v){
 if(v==null)return 'нет данных';
 if(k==='fuel_type')return heatGunType(v);
 if(k==='heating_mode')return heatGunHeating(v);
 if(typeof v==='boolean')return v?'есть':'нет';
 if(k==='power_w')return E(v)+' Вт';
 if(k==='airflow_m3h')return E(v)+' м³/ч';
 if(k==='voltage_v')return E(v)+' В';
 if(k==='fuel_consumption_kgh')return E(v)+' кг/ч';
 if(k==='tank_l')return E(v)+' л';
 return E(v);
}
function heatGunResult(k,a,b){
 if(a==null||b==null)return 'нет данных';
 if(k==='fuel_type')return String(a)===String(b)?'один тип':'разный тип — не аналог';
 if(k==='heating_mode')return String(a)===String(b)?'совпадает':'прямой/непрямой — не аналог';
 if(k==='voltage_v'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const cls=x=>x>=200&&x<=250?'1 фаза · 220/230 В':(x>=360&&x<=420?'3 фазы · 380/400 В':String(x)+' В');
  return cls(av)===cls(bv)?cls(av):'разный класс питания — не аналог';
 }
 if(k==='power_w'||k==='airflow_m3h'||k==='fuel_consumption_kgh'||k==='tank_l'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  const t=k==='power_w'?[.05,.10,.20]:[.10,.20,.30];
  if(d<=t[0])return 'полное совпадение';
  if(d<=t[1])return 'близкое совпадение';
  if(d<=t[2])return 'частичное совпадение';
  return 'существенное отличие';
 }
 if(k==='thermostat_type'){
  const present=x=>!/нет|отсутств|не предусмотр/i.test(String(x));
  return present(a)===present(b)?'наличие совпадает':'отличается';
 }
 if(typeof a==='boolean'||typeof b==='boolean')return Boolean(a)===Boolean(b)?'совпадает':'отличается';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function humidifierTech(v){
 if(v==null)return 'нет данных';
 return ({ultrasonic:'ультразвуковая',traditional:'традиционная',steam:'паровая'})[String(v)]||E(v);
}
function humidifierSupply(v){
 if(v==null)return 'нет данных';
 return ({
  mains:'от сети',usb:'USB',battery:'аккумулятор/батарея',
  'mains+usb':'сеть + USB','mains+battery':'сеть + аккумулятор',
  'usb+battery':'USB + аккумулятор','mains+usb+battery':'сеть + USB + аккумулятор'
 })[String(v)]||E(v);
}
function humidifierValue(k,v){
 if(v==null)return 'нет данных';
 if(k==='technologies')return humidifierTech(v);
 if(k==='power_supply')return humidifierSupply(v);
 if(typeof v==='boolean')return v?'есть':'нет';
 if(k==='power_w')return E(v)+' Вт';
 if(k==='area_m2')return E(v)+' м²';
 if(k==='tank_l')return E(v)+' л';
 if(k==='output_mlh')return E(v)+' мл/ч';
 return E(v);
}
function humidifierResult(k,a,b){
 if(a==null||b==null)return 'нет данных';
 if(k==='device_type'){
  const fam=x=>{
   const s=String(x).toLowerCase();
   if(/мойк.*воздух/.test(s))return 'air_washer';
   if(/диффуз/.test(s)&&!/увлажн/.test(s))return 'diffuser';
   if(/ультразв/.test(s)&&/увлажн/.test(s))return 'humidifier_ultrasonic';
   if(/традиц|холодн.*испар|естествен.*испар/.test(s)&&/увлажн/.test(s))return 'humidifier_traditional';
   if(/паров|горяч.*пар/.test(s)&&/увлажн/.test(s))return 'humidifier_steam';
   return /увлажн/.test(s)?'humidifier':s;
  };
  const aa=fam(a),bb=fam(b);
  const specific=x=>/^humidifier_/.test(x);
  return (specific(aa)&&specific(bb)&&aa!==bb)?'разный тип увлажнения — не аналог':(aa===bb||aa==='humidifier'||bb==='humidifier'?'совпадает':'разный тип — не аналог');
 }
 if(k==='technologies')return String(a)===String(b)?'совпадает':'набор технологий отличается';
 if(k==='output_mlh'||k==='area_m2'||k==='tank_l'||k==='power_w'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  const t=k==='power_w'?[.15,.30,.50]:[.10,.20,.30];
  if(d<=t[0])return 'полное совпадение';
  if(d<=t[1])return 'близкое совпадение';
  if(d<=t[2])return 'частичное совпадение';
  return 'существенное отличие';
 }
 if(typeof a==='boolean'||typeof b==='boolean')return Boolean(a)===Boolean(b)?'совпадает':'отличается';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}





function concreteMixerMaterial(v){
 if(v==null||v==='')return 'нет данных';
 const x=String(v).toLowerCase();
 if(x==='cast_iron'||x.includes('чугун'))return 'чугун';
 if(x==='steel'||x.includes('сталь'))return 'сталь';
 if(x==='polymer'||x.includes('полиамид')||x.includes('полиуретан')||x.includes('пласт')||x.includes('полимер'))return 'полимер / пластик';
 if(x==='metal_unspecified'||x==='metal'||x.includes('металличес'))return 'металл (без уточнения)';
 return String(v);
}
function concreteMixerValue(k,v){
 if(v==null||v==='')return '<span class="muted">нет данных</span>';
 if(k==='drum_capacity_l')return E(v)+' л';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='crown_material')return E(concreteMixerMaterial(v));
 return E(v);
}
function concreteMixerResult(k,a,b){
 if(a==null||b==null)return 'нет данных — не считаем проигрышем';
 if(k==='drum_capacity_l'){
  const x=N(a),y=N(b);if(x==null||y==null)return 'нет данных';
  const d=Math.abs(x-y)/Math.max(Math.abs(x),Math.abs(y),1);
  return d<=0.10?'паритет (±10%)':'разный класс объёма';
 }
 if(k==='input_power_w'){
  const x=N(a),y=N(b);if(x==null||y==null)return 'нет данных';
  const d=Math.abs(x-y)/Math.max(Math.abs(x),Math.abs(y),1);
  if(d<=0.15)return 'паритет (±15%)';
  return x>y?'мы мощнее':'конкурент мощнее';
 }
 if(k==='crown_material'){
  const aa=concreteMixerMaterial(a),bb=concreteMixerMaterial(b);
  if(aa===bb)return 'паритет';
  if(aa==='чугун'&&bb==='полиамид / пластик')return 'наш венец сильнее';
  if(bb==='чугун'&&aa==='полиамид / пластик')return 'венец конкурента сильнее';
  return 'другой материал — оценивается отдельно';
 }
 return '—';
}

function planerValue(k,v){
 if(v==null)return'нет данных';
 if(k==='motor_type')return jigsawMotor(v);
 if(k==='max_rpm')return E(v)+' об/мин';
 if(k==='planing_depth_mm'||k==='planing_width_mm')return E(v)+' мм';
 return E(v);
}
function planerResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='motor_type'){
  const aa=jigsawMotor(a),bb=jigsawMotor(b);
  if(aa===bb)return'совпадает';
  if(aa==='бесщеточный'&&bb==='щеточный')return'наш бесщеточный — преимущество';
  if(aa==='щеточный'&&bb==='бесщеточный')return'у конкурента бесщеточный';
  return'тип двигателя отличается';
 }
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv);
 if(k==='max_rpm'){
  if(d<=1500)return'полное совпадение · допуск ±1500 об/мин';
  if(d<=3000)return'близкое совпадение';
  return'обороты существенно отличаются';
 }
 if(k==='planing_depth_mm'){
  if(d<=.5)return'полное совпадение · допуск ±0,5 мм';
  return av>bv?'у нас глубина строгания больше':'у конкурента глубина строгания больше';
 }
 if(k==='planing_width_mm'){
  if(d<=2)return'один класс · допуск ±2 мм';
  return'разная ширина строгания — не прямой аналог';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function rotaryHammerChuck(v){
 if(v==null)return'нет данных';
 const s=String(v).toLowerCase();
 if(/sds[\s-]*max/.test(s)||s==='sds_max')return'SDS-Max';
 if(/sds\s*\+/.test(s)||/sds[\s-]*plus/.test(s)||s==='sds_plus')return'SDS-Plus';
 if(/sds[\s-]*top/.test(s)||s==='sds_top')return'SDS-Top';
 if(/hex|шестигран/.test(s))return'шестигранный';
 if(/keyless|быстрозажим/.test(s))return'быстрозажимной';
 if(/keyed|ключевой|зубчато/.test(s))return'ключевой';
 return E(v);
}
function rotaryHammerValue(k,v){
 if(v==null)return'нет данных';
 if(k==='chuck_type')return rotaryHammerChuck(v);
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='impact_energy_j')return E(v)+' Дж';
 if(k==='max_rpm')return E(v)+' об/мин';
 return E(v);
}
function rotaryHammerResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='chuck_type'){
  const aa=rotaryHammerChuck(a),bb=rotaryHammerChuck(b);
  return aa===bb?'совпадает · строгий тип патрона':'разный патрон — не аналог';
 }
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv);
 if(k==='input_power_w'){
  if(d<=150)return'полное совпадение · допуск ±150 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 if(k==='impact_energy_j'){
  if(d<=.5)return'полное совпадение · допуск ±0,5 Дж';
  return av>bv?'наша энергия удара выше на '+d.toFixed(1).replace('.',',')+' Дж':'энергия удара конкурента выше на '+d.toFixed(1).replace('.',',')+' Дж';
 }
 if(k==='max_rpm'){
  if(d<=150)return'полное совпадение · допуск ±150 об/мин';
  return'скорость вращения отличается на '+Math.round(d)+' об/мин';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}








function drainagePumpMaterial(v){
 if(v==null)return'нет данных';
 const raw=String(v).trim(),s=raw.toLowerCase();
 const one=x=>{
  const t=String(x||'').trim().toLowerCase();
  if(t==='stainless'||/нержав|stainless|inox/.test(t))return'нержавеющая сталь';
  if(t==='cast_iron'||/чугун|cast iron/.test(t))return'чугун';
  if(t==='aluminum'||/алюмин|aluminium|aluminum/.test(t))return'алюминий';
  if(t==='steel'||/(^|\s)сталь(\s|$)|(^|\s)steel(\s|$)/.test(t))return'сталь';
  if(t==='technopolymer'||/технополимер|technopolymer/.test(t))return'технополимер';
  if(t==='polymer'||/(^|\s)полимер(\s|$)|(^|\s)polymer(\s|$)/.test(t))return'полимер';
  if(t==='plastic'||/пластик|пластмасс|plastic/.test(t))return'пластик';
  if(t==='metal'||/(^|\s)металл(\s|$)|(^|\s)metal(\s|$)/.test(t))return'металл';
  return E(x);
 };
 if(s==='metal_plastic')return'металл + пластик';
 if(raw.includes('+'))return raw.split('+').map(one).filter(Boolean).join(' + ');
 return one(raw);
}
function drainagePumpValue(k,v){
 if(v==null)return'нет данных';
 if(k==='flow_rate_lmin')return E(v)+' л/мин';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='max_head_m')return E(v)+' м';
 if(k==='pump_body_material')return drainagePumpMaterial(v);
 if(k==='filter_particle_mm')return E(v)+' мм';
 return E(v);
}
function drainagePumpResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='pump_body_material'){
  const aa=drainagePumpMaterial(a),bb=drainagePumpMaterial(b);
  if(aa===bb)return'совпадает';
  return'материал корпуса отличается · наш: '+aa+' · конкурент: '+bb;
 }
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv),rel=d/Math.max(Math.abs(av),Math.abs(bv),1e-9);
 if(k==='flow_rate_lmin'){
  if(rel<=.10)return'паритет · допуск ±10%';
  return av>bv?'наша производительность выше':'производительность конкурента выше';
 }
 if(k==='input_power_w'){
  if(rel<=.10)return'паритет · допуск ±10%';
  return av>bv?'наша мощность выше':'мощность конкурента выше';
 }
 if(k==='max_head_m'){
  if(d<=1||rel<=.10)return'паритет · допуск ±1 м или ±10%';
  return av>bv?'наш максимальный напор выше':'максимальный напор конкурента выше';
 }
 if(k==='filter_particle_mm'){
  if(d<=1||rel<=.10)return'паритет · близкий размер частиц';
  return av>bv?'мы пропускаем более крупные частицы — преимущество':'конкурент пропускает более крупные частицы';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function boreholePumpPrinciple(v){
 if(v==null)return'нет данных';
 const s=String(v).toLowerCase();
 if(s==='centrifugal'||/центробеж|centrifugal/.test(s))return'центробежный';
 if(s==='screw'||/винтов|шнек|screw|auger/.test(s))return'винтовой / шнековый';
 if(s==='vortex'||/вихрев|vortex/.test(s))return'вихревой';
 if(s==='vibration'||/вибрац|vibrat/.test(s))return'вибрационный';
 return E(v);
}
function boreholePumpValue(k,v){
 if(v==null)return'нет данных';
 if(k==='water_type')return surfacePumpWater(v);
 if(k==='operating_principle')return boreholePumpPrinciple(v);
 if(k==='flow_rate_lmin')return E(v)+' л/мин';
 if(k==='max_head_m'||k==='max_pumping_depth_m'||k==='max_immersion_depth_m')return E(v)+' м';
 if(k==='well_diameter_mm')return E(v)+' мм';
 return E(v);
}
function boreholePumpResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='water_type'){
  const aa=surfacePumpWater(a),bb=surfacePumpWater(b);
  return aa===bb?'совпадает':'тип воды отличается · наш: '+aa+' · конкурент: '+bb;
 }
 if(k==='operating_principle'){
  const aa=boreholePumpPrinciple(a),bb=boreholePumpPrinciple(b);
  return aa===bb?'совпадает':'принцип действия отличается · наш: '+aa+' · конкурент: '+bb;
 }
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv),rel=d/Math.max(Math.abs(av),Math.abs(bv),1e-9);
 if(k==='flow_rate_lmin'){
  if(rel<=.10)return'паритет · допуск ±10%';
  return av>bv?'наша пропускная способность выше':'пропускная способность конкурента выше';
 }
 if(k==='max_head_m'){
  if(d<=1||rel<=.10)return'паритет · допуск ±1 м или ±10%';
  return av>bv?'наш максимальный напор выше':'максимальный напор конкурента выше';
 }
 if(k==='max_pumping_depth_m'){
  if(d<=1||rel<=.10)return'паритет · допуск ±1 м или ±10%';
  return av>bv?'у нас больше глубина откачки':'у конкурента больше глубина откачки';
 }
 if(k==='max_immersion_depth_m'){
  if(d<=1||rel<=.10)return'паритет · допуск ±1 м или ±10%';
  return av>bv?'у нас больше глубина погружения':'у конкурента больше глубина погружения';
 }
 if(k==='well_diameter_mm'){
  if(d<=5)return'совместимый класс · разница до ±5 мм';
  return'диаметр скважины отличается · проверка совместимости';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function surfacePumpWater(v){
 if(v==null)return'нет данных';
 const raw=String(v).trim(),parts=raw.split('+').filter(Boolean);
 const one=x=>{
  const s=String(x||'').toLowerCase();
  if(s==='clean'||/чист|clean/.test(s))return'чистая';
  if(s==='slightly_dirty'||/слабозагряз|малозагряз|slightly dirty/.test(s))return'слабозагрязнённая';
  if(s==='dirty'||/гряз|загряз|dirty/.test(s))return'загрязнённая';
  if(s==='sewage'||/сточ|канализац|sewage/.test(s))return'сточная';
  if(s==='salt'||/солен|солён|морск|salt/.test(s))return'солёная / морская';
  if(s==='fresh'||/пресн|fresh/.test(s))return'пресная';
  return E(x);
 };
 return parts.length?parts.map(one).join(' + '):one(raw);
}
function surfacePumpValue(k,v){
 if(v==null)return'нет данных';
 if(k==='flow_rate_lmin')return E(v)+' л/мин';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='max_head_m'||k==='max_suction_depth_m')return E(v)+' м';
 if(k==='water_type')return surfacePumpWater(v);
 return E(v);
}
function surfacePumpResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='water_type'){
  const aa=surfacePumpWater(a),bb=surfacePumpWater(b);
  return aa===bb?'совпадает':'тип воды отличается · наш: '+aa+' · конкурент: '+bb;
 }
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv),rel=d/Math.max(Math.abs(av),Math.abs(bv),1e-9);
 if(k==='flow_rate_lmin'){
  if(rel<=.10)return'паритет · допуск ±10%';
  return av>bv?'наша пропускная способность выше':'пропускная способность конкурента выше';
 }
 if(k==='input_power_w'){
  if(rel<=.10)return'паритет · допуск ±10%';
  return av>bv?'наша мощность выше':'мощность конкурента выше';
 }
 if(k==='max_head_m'){
  if(d<=1||rel<=.10)return'паритет · допуск ±1 м или ±10%';
  return av>bv?'наш максимальный напор выше':'максимальный напор конкурента выше';
 }
 if(k==='max_suction_depth_m'){
  if(d<=1||rel<=.10)return'паритет · допуск ±1 м или ±10%';
  return av>bv?'у нас больше глубина откачки':'у конкурента больше глубина откачки';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function sewageStationValue(k,v){
 if(v==null)return'нет данных';
 if(k==='flow_rate_lmin')return E(v)+' л/мин';
 if(k==='max_head_m')return E(v)+' м';
 if(k==='filter_particle_mm')return E(v)+' мм';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='max_water_temp_c')return E(v)+' °C';
 return E(v);
}
function sewageStationResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv),rel=d/Math.max(Math.abs(av),Math.abs(bv),1e-9);
 if(k==='flow_rate_lmin'){
  if(rel<=.10)return'паритет · допуск ±10%';
  return av>bv?'наша пропускная способность выше':'пропускная способность конкурента выше';
 }
 if(k==='max_head_m'){
  if(d<=1||rel<=.10)return'паритет · допуск ±1 м или ±10%';
  return av>bv?'наш максимальный напор выше':'максимальный напор конкурента выше';
 }
 if(k==='filter_particle_mm'){
  if(d<=1||rel<=.10)return'паритет · близкий размер частиц';
  return av>bv?'мы пропускаем более крупные частицы — преимущество':'конкурент пропускает более крупные частицы';
 }
 if(k==='input_power_w'){
  if(rel<=.10)return'паритет · допуск ±10%';
  return av>bv?'наша мощность выше':'мощность конкурента выше';
 }
 if(k==='max_water_temp_c'){
  if(d<=5)return'паритет · допуск ±5 °C';
  return av>bv?'у нас выше допустимая температура воды':'у конкурента выше допустимая температура воды';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function angleGrinderSource(v){
 if(v==null)return'нет данных';
 const s=String(v).toLowerCase();
 if(/battery|аккумуля|батар|li[ -]?ion/.test(s))return'аккумуляторная';
 if(/mains|corded|сетев|сеть|220|230|электр/.test(s))return'сетевая';
 return E(v);
}
function angleGrinderMotor(v){
 if(v==null)return'нет данных';
 const s=String(v).toLowerCase();
 if(s==='brushless'||/бесщет|бесщёточ|brushless/.test(s))return'бесщеточный';
 if(s==='brushed'||/щеточ|щёточ|коллектор|brushed/.test(s))return'щеточный';
 return E(v);
}
function angleGrinderBool(v){
 if(v==null)return'нет данных';
 if(v===true||String(v).toLowerCase()==='true'||String(v).toLowerCase()==='да'||String(v)==='1')return'есть';
 if(v===false||String(v).toLowerCase()==='false'||String(v).toLowerCase()==='нет'||String(v)==='0')return'нет';
 return E(v);
}
function angleGrinderValue(k,v){
 if(v==null)return'нет данных';
 if(k==='power_source')return angleGrinderSource(v);
 if(k==='motor_type')return angleGrinderMotor(v);
 if(k==='battery_capacity_ah')return E(v)+' А·ч';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='soft_start_present'||k==='speed_adjustment_present')return angleGrinderBool(v);
 if(k==='grinder_disc_diameter_mm')return E(v)+' мм';
 return E(v);
}
function angleGrinderResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='power_source'){
  const aa=angleGrinderSource(a),bb=angleGrinderSource(b);
  return aa===bb?'совпадает · строгий тип питания':'сетевые и аккумуляторные не смешиваются';
 }
 if(k==='motor_type'){
  const aa=angleGrinderMotor(a),bb=angleGrinderMotor(b);
  if(aa===bb)return'совпадает';
  if(aa==='бесщеточный'&&bb==='щеточный')return'наш бесщеточный — преимущество';
  if(aa==='щеточный'&&bb==='бесщеточный')return'у конкурента бесщеточный';
  return'тип двигателя отличается';
 }
 if(k==='soft_start_present'||k==='speed_adjustment_present'){
  const aa=angleGrinderBool(a),bb=angleGrinderBool(b);
  if(aa===bb)return'совпадает';
  return aa==='есть'?'у нас функция есть — преимущество':'у конкурента функция есть';
 }
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv);
 if(k==='battery_capacity_ah'){
  if(d<=.5)return'полное совпадение · допуск ±0,5 А·ч';
  return av>bv?'у нас емкость АКБ больше':'у конкурента емкость АКБ больше';
 }
 if(k==='input_power_w'){
  if(d<=150)return'полное совпадение · допуск ±150 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 if(k==='grinder_disc_diameter_mm'){
  if(d<=2)return'один класс · допуск ±2 мм';
  return'разный диаметр диска — не прямой аналог';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function benchGrinderMotor(v){
 if(v==null)return'нет данных';
 const s=String(v).toLowerCase();
 if(s==='induction'||/асинхрон|индукцион|induction|asynchronous/.test(s))return'асинхронный / индукционный';
 if(s==='brushless'||/бесщет|бесщёточ|brushless/.test(s))return'бесщеточный';
 if(s==='brushed'||/щеточ|щёточ|коллектор|brushed|universal/.test(s))return'щеточный / коллекторный';
 return E(v);
}
function benchGrinderValue(k,v){
 if(v==null)return'нет данных';
 if(k==='motor_type')return benchGrinderMotor(v);
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='max_rpm')return E(v)+' об/мин';
 if(k==='grinding_wheel_diameter_mm')return E(v)+' мм';
 return E(v);
}
function benchGrinderResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='motor_type'){
  const aa=benchGrinderMotor(a),bb=benchGrinderMotor(b);
  return aa===bb?'совпадает':'тип двигателя отличается';
 }
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv);
 if(k==='input_power_w'){
  if(d<=50)return'полное совпадение · допуск ±50 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 if(k==='max_rpm'){
  if(d<=300)return'полное совпадение · допуск ±300 об/мин';
  if(d<=600)return'близкие обороты';
  return'скорость вращения существенно отличается';
 }
 if(k==='grinding_wheel_diameter_mm'){
  if(d<=5)return'один класс · допуск ±5 мм';
  return'разный класс круга — не прямой аналог';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function miterSawBool(v){
 if(v==null)return'нет данных';
 if(v===true||String(v).toLowerCase()==='true'||String(v).toLowerCase()==='да'||String(v)==='1')return'есть';
 if(v===false||String(v).toLowerCase()==='false'||String(v).toLowerCase()==='нет'||String(v)==='0')return'нет';
 return E(v);
}
function miterSawValue(k,v){
 if(v==null)return'нет данных';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='blade_diameter_mm'||k==='cut_depth_90_mm'||k==='cut_depth_45_mm')return E(v)+' мм';
 if(k==='sliding_present')return miterSawBool(v);
 if(k==='max_rpm')return E(v)+' об/мин';
 return E(v);
}
function miterSawResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='sliding_present'){
  const aa=miterSawBool(a),bb=miterSawBool(b);
  return aa===bb?'совпадает · строгий признак':'разная протяжка — не прямой аналог';
 }
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv);
 if(k==='input_power_w'){
  if(d<=200)return'полное совпадение · допуск ±200 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 if(k==='blade_diameter_mm'){
  if(d<=10)return'один класс · допуск ±10 мм';
  return'разный класс диска — не прямой аналог';
 }
 if(k==='cut_depth_90_mm'||k==='cut_depth_45_mm'){
  if(d<=5)return'полное совпадение · допуск ±5 мм';
  return av>bv?'у нас глубина реза больше на '+Math.round(d)+' мм':'у конкурента глубина реза больше на '+Math.round(d)+' мм';
 }
 if(k==='max_rpm'){
  if(d<=500)return'полное совпадение · допуск ±500 об/мин';
  if(d<=1000)return'близкие обороты';
  return'скорость вращения существенно отличается';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function constructionHeatGunValue(k,v){
 if(v==null)return'нет данных';
 if(k==='airflow_lmin')return E(v)+' л/мин';
 if(k==='heating_time_sec'){
  const n=N(v);if(n==null)return E(v);
  return n>=60?(Math.round(n/6)/10)+' мин':E(n)+' с';
 }
 if(k==='input_power_w')return E(v)+' Вт';
 return E(v);
}
function constructionHeatGunResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv);
 if(k==='airflow_lmin'){
  if(d<=50)return'полное совпадение · допуск ±50 л/мин';
  return av>bv?'наш воздушный поток выше на '+Math.round(d)+' л/мин':'поток конкурента выше на '+Math.round(d)+' л/мин';
 }
 if(k==='heating_time_sec'){
  if(d<=10)return'полное совпадение · допуск ±10 с';
  return av<bv?'наш нагрев быстрее на '+Math.round(d)+' с':'конкурент нагревается быстрее на '+Math.round(d)+' с';
 }
 if(k==='input_power_w'){
  if(d<=150)return'полное совпадение · допуск ±150 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function constructionVacuumCleaning(v){
 if(v==null)return'нет данных';
 const s=String(v).toLowerCase();
 if(s==='dry_wet'||(/сух|dry/.test(s)&&/влаж|wet|жидк/.test(s)))return'сухая + влажная';
 if(s==='wet'||/влаж|wet|жидк/.test(s))return'влажная';
 if(s==='dry'||/сух|dry/.test(s))return'сухая';
 return E(v);
}
function constructionVacuumBody(v){
 if(v==null)return'нет данных';
 const s=String(v).toLowerCase();
 if(s==='stainless'||/нержав|stainless|inox/.test(s))return'нержавеющая сталь';
 if(s==='metal_plastic')return'металл + пластик';
 if(s==='metal'||/металл|сталь|алюмин|metal|steel/.test(s))return'металл';
 if(s==='plastic'||/пласт|полимер|plastic/.test(s))return'пластик';
 return E(v);
}
function constructionVacuumValue(k,v){
 if(v==null)return'нет данных';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='tank_capacity_l')return E(v)+' л';
 if(k==='vacuum_cleaning_type')return constructionVacuumCleaning(v);
 if(k==='vacuum_body_material')return constructionVacuumBody(v);
 return E(v);
}
function constructionVacuumResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='vacuum_cleaning_type'){
  const aa=constructionVacuumCleaning(a),bb=constructionVacuumCleaning(b);
  if(aa===bb)return'совпадает';
  if(aa==='сухая + влажная')return'у нас больше режимов уборки';
  if(bb==='сухая + влажная')return'у конкурента больше режимов уборки';
  return'тип уборки отличается';
 }
 if(k==='vacuum_body_material'){
  const aa=constructionVacuumBody(a),bb=constructionVacuumBody(b);
  if(aa===bb)return'совпадает';
  const strong=x=>x==='металл'||x==='нержавеющая сталь'||x==='металл + пластик';
  if(strong(aa)&&bb==='пластик')return'наш корпус прочнее по материалу';
  if(strong(bb)&&aa==='пластик')return'у конкурента более прочный материал';
  return'материал корпуса отличается';
 }
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv);
 if(k==='input_power_w'){
  if(d<=150)return'полное совпадение · допуск ±150 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 if(k==='tank_capacity_l'){
  if(d<=5)return'полное совпадение · допуск ±5 л';
  return av>bv?'у нас бак больше на '+d.toFixed(1).replace('.',',')+' л':'у конкурента бак больше на '+d.toFixed(1).replace('.',',')+' л';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function reciprocatingSawValue(k,v){
 if(v==null)return'нет данных';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='motor_type')return jigsawMotor(v);
 if(k==='cut_depth_wood_mm'||k==='cut_depth_metal_mm')return E(v)+' мм';
 if(k==='strokes_per_min')return E(v)+' ход/мин';
 return E(v);
}
function reciprocatingSawResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='motor_type'){
  const aa=jigsawMotor(a),bb=jigsawMotor(b);
  if(aa===bb)return'совпадает';
  if(aa==='бесщеточный'&&bb==='щеточный')return'наш бесщеточный — преимущество';
  if(aa==='щеточный'&&bb==='бесщеточный')return'у конкурента бесщеточный';
  return'тип двигателя отличается';
 }
 const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
 const d=Math.abs(av-bv);
 if(k==='input_power_w'){
  if(d<=150)return'полное совпадение · допуск ±150 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 if(k==='cut_depth_wood_mm'){
  if(d<=20)return'полное совпадение · допуск ±20 мм';
  return av>bv?'у нас глубина по дереву больше':'у конкурента глубина по дереву больше';
 }
 if(k==='cut_depth_metal_mm'){
  if(d<=2)return'полное совпадение · допуск ±2 мм';
  return av>bv?'у нас глубина по металлу больше':'у конкурента глубина по металлу больше';
 }
 if(k==='strokes_per_min'){
  if(d<=300)return'полное совпадение · допуск ±300 ход/мин';
  if(d<=600)return'близкое совпадение';
  return'число ходов отличается';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}

function jigsawMotor(v){
 if(v==null)return'нет данных';
 const s=String(v).toLowerCase();
 if(/brushless|бесщет|бесщёточ/.test(s))return'бесщеточный';
 if(/brushed|щеточ|щёточ|коллектор/.test(s))return'щеточный';
 return E(v);
}
function jigsawValue(k,v){
 if(v==null)return'нет данных';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='cut_depth_wood_mm')return E(v)+' мм';
 if(k==='strokes_per_min')return E(v)+' ход/мин';
 if(k==='motor_type')return jigsawMotor(v);
 return E(v);
}
function jigsawResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='input_power_w'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv);
  if(d<=100)return'полное совпадение · допуск ±100 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 if(k==='cut_depth_wood_mm'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.10)return'полное совпадение · допуск ±10%';
  return av>bv?'у нас глубина пропила больше':'у конкурента глубина пропила больше';
 }
 if(k==='strokes_per_min'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.10)return'полное совпадение · допуск ±10%';
  if(d<=.20)return'близкое совпадение';
  return'частота ходов отличается';
 }
 if(k==='motor_type'){
  const aa=jigsawMotor(a),bb=jigsawMotor(b);
  if(aa===bb)return'совпадает';
  if(aa==='бесщеточный'&&bb==='щеточный')return'наш бесщеточный — преимущество';
  if(aa==='щеточный'&&bb==='бесщеточный')return'у конкурента бесщеточный';
  return'тип двигателя отличается';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}
function paintSprayerTank(v){
 if(v==null)return'нет данных';
 const s=String(v).toLowerCase();
 if(/upper|верхн|сверху/.test(s))return'верхнее';
 if(/lower|нижн|снизу/.test(s))return'нижнее';
 if(/remote|separate|выносн|отдельн|раздельн/.test(s))return'выносное/отдельное';
 return E(v);
}
function paintSprayerValue(k,v){
 if(v==null)return'нет данных';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='tank_position')return paintSprayerTank(v);
 if(k==='pressure_bar')return E(v)+' бар';
 return E(v);
}
function paintSprayerResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='input_power_w'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv);
  if(d<=100)return'полное совпадение · допуск ±100 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 if(k==='tank_position'){
  const aa=paintSprayerTank(a),bb=paintSprayerTank(b);
  return aa===bb?'совпадает':'расположение бачка отличается';
 }
 if(k==='pressure_bar'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.10)return'полное совпадение · допуск ±10%';
  return av>bv?'наше давление выше':'давление конкурента выше';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}
function screwdriverMotor(v){
 if(v==null)return'нет данных';
 const s=String(v).toLowerCase();
 if(/brushless|бесщет|бесщёточ/.test(s))return'бесщеточный';
 if(/brushed|щеточ|щёточ|коллектор/.test(s))return'щеточный';
 return E(v);
}
function screwdriverValue(k,v){
 if(v==null)return'нет данных';
 if(k==='battery_capacity_ah')return E(v)+' А·ч';
 if(k==='motor_type')return screwdriverMotor(v);
 if(k==='max_torque_nm')return E(v)+' Н·м';
 if(k==='impact_present'||k==='case_present')return Boolean(v)?'есть':'нет';
 if(k==='battery_count')return E(v)+' шт.';
 return E(v);
}
function screwdriverResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='battery_capacity_ah'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.15)return'полное совпадение · допуск ±15%';
  return av>bv?'у нас больше емкость АКБ':'у конкурента больше емкость АКБ';
 }
 if(k==='motor_type'){
  const aa=screwdriverMotor(a),bb=screwdriverMotor(b);
  if(aa===bb)return'совпадает';
  if(aa==='бесщеточный'&&bb==='щеточный')return'наш бесщеточный — преимущество';
  if(aa==='щеточный'&&bb==='бесщеточный')return'у конкурента бесщеточный';
  return'тип двигателя отличается';
 }
 if(k==='max_torque_nm'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.10)return'полное совпадение · допуск ±10%';
  return av>bv?'наш крутящий момент выше':'крутящий момент конкурента выше';
 }
 if(k==='impact_present'){
  if(Boolean(a)===Boolean(b))return Boolean(a)?'удар есть у обоих':'удара нет у обоих';
  return Boolean(a)?'удар есть у нас — преимущество':'удар есть у конкурента';
 }
 if(k==='battery_count'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  if(av===bv)return'совпадает';
  return av>bv?'у нас больше АКБ в комплекте':'у конкурента больше АКБ в комплекте';
 }
 if(k==='case_present'){
  if(Boolean(a)===Boolean(b))return Boolean(a)?'кейс есть у обоих':'кейса нет у обоих';
  return Boolean(a)?'кейс есть у нас — преимущество':'кейс есть у конкурента';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}
function impactDrillDevice(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/перфоратор|rotary hammer/.test(s))return'перфоратор';
 if(/шуруповерт|шуруповёрт|drill driver/.test(s))return'дрель-шуруповерт';
 if(/миксер/.test(s))return'дрель-миксер';
 if(/безудар|non[- ]?impact/.test(s))return'безударная дрель';
 if(/удар|impact/.test(s)&&/дрел/.test(s))return'ударная дрель';
 if(/дрел/.test(s))return'дрель';
 return E(v);
}
function impactDrillValue(k,v){
 if(v==null)return'нет данных';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='speed_count')return E(v)+' шт.';
 if(k==='max_rpm')return E(v)+' об/мин';
 if(k==='impact_present')return Boolean(v)?'есть':'нет';
 if(k==='device_type')return impactDrillDevice(v);
 return E(v);
}
function impactDrillResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='input_power_w'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv);
  if(d<=100)return'полное совпадение · допуск ±100 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 if(k==='speed_count'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  if(av===bv)return'совпадает';
  return av>bv?'у нас больше скоростей':'у конкурента больше скоростей';
 }
 if(k==='max_rpm'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.10)return'полное совпадение';
  if(d<=.20)return'близкое совпадение';
  return'обороты отличаются';
 }
 if(k==='impact_present'){
  if(Boolean(a)===Boolean(b))return Boolean(a)?'удар есть у обоих':'удара нет у обоих';
  return Boolean(a)?'у нас есть удар — конкурент не аналог':'у конкурента есть удар — наш не аналог';
 }
 return String(a)===String(b)?'совпадает':'отличается';
}
function circularSawDevice(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/станок/.test(s)&&/циркуляр|распилов|настоль/.test(s))return'циркулярный станок';
 if(/торцов|miter|mitre/.test(s))return'торцовочная пила';
 if(/погруж|plunge/.test(s))return'погружная дисковая пила';
 if(/мини.*дисков|минипил|mini circular|compact circular/.test(s))return'мини-дисковая пила';
 if((/дисков/.test(s)&&/пил/.test(s))||/циркуляр/.test(s))return'дисковая пила';
 return E(v);
}
function circularSawSource(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/battery|аккумуля|батар|li[- ]?ion/.test(s))return'аккумуляторный';
 if(/mains|corded|electric|сетев|сеть|220|230|электр/.test(s))return'сетевой';
 return E(v);
}
function circularSawMotor(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/brushless|бесщет|бесщёточ/.test(s))return'бесщеточный';
 if(/brushed|щеточ|щёточ|коллектор/.test(s))return'щеточный';
 return E(v);
}
function circularSawBladeClass(v){
 const n=N(v);if(n==null)return'';
 if(n>=75&&n<=95)return'85/90';
 if(n>=100&&n<=125)return'115';
 if(n>=126&&n<=150)return'140';
 if(n>=151&&n<=172)return'160/165';
 if(n>=173&&n<=195)return'185/190';
 if(n>=196&&n<=220)return'200/210';
 if(n>=221&&n<=245)return'235';
 return String(n);
}
function circularSawArborClass(v){
 const n=N(v);if(n==null)return'';
 const z=[10,12.7,15.875,16,20,22.23,25.4,30,32];
 let best=z[0];for(const x of z)if(Math.abs(n-x)<Math.abs(n-best))best=x;
 return Math.abs(n-best)<=.6?String(best):String(Number(n.toFixed(2)));
}
function circularSawVoltage(v){
 const n=N(v);if(n==null)return'нет данных';
 if(n>=9&&n<=13)return'10,8/12 В';
 if(n>=16&&n<=22)return'18/20 В';
 if(n>=23&&n<=28)return'24 В';
 if(n>=34&&n<=42)return'36/40 В';
 if(n>=46&&n<=52)return'48 В';
 if(n>=54&&n<=62)return'60 В';
 if(n>=72&&n<=84)return'80 В';
 return E(v)+' В';
}
function circularSawValue(k,v){
 if(v==null)return'нет данных';
 if(k==='device_type')return circularSawDevice(v);
 if(k==='power_source')return circularSawSource(v);
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='cut_speed_adjustment')return Boolean(v)?'есть':'нет';
 if(k==='max_rpm')return E(v)+' об/мин';
 if(k==='cut_depth_90_mm'||k==='cut_depth_45_mm'||k==='blade_diameter_mm'||k==='arbor_diameter_mm')return E(v)+' мм';
 if(k==='tilt_angle_deg')return E(v)+'°';
 if(k==='motor_type')return circularSawMotor(v);
 if(k==='battery_type')return sprayerBattery(v);
 if(k==='battery_voltage_v')return circularSawVoltage(v);
 if(k==='battery_capacity_ah')return E(v)+' А·ч';
 return E(v);
}
function circularSawResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='device_type')return circularSawDevice(a)===circularSawDevice(b)?'один тип':'другой тип пилы — не аналог';
 if(k==='power_source')return circularSawSource(a)===circularSawSource(b)?'совпадает':'разный тип питания — не аналог';
 if(k==='blade_diameter_mm'){
  const aa=circularSawBladeClass(a),bb=circularSawBladeClass(b);
  if(aa!==bb)return'другой класс диска — не аналог';
  const av=N(a),bv=N(b),d=Math.abs(av-bv)/Math.max(av,bv,1);
  return d<=.03?'совпадает · класс '+aa+' мм':'соседний размер · один класс '+aa+' мм';
 }
 if(k==='arbor_diameter_mm')return circularSawArborClass(a)===circularSawArborClass(b)?'строго совпадает':'другая посадка — не аналог';
 if(k==='battery_voltage_v')return circularSawVoltage(a)===circularSawVoltage(b)?'один класс · '+circularSawVoltage(a):'разный класс АКБ — не аналог';
 if(k==='cut_speed_adjustment'){
  if(Boolean(a)===Boolean(b))return'совпадает';
  return Boolean(a)?'есть у нас — преимущество':'есть у конкурента';
 }
 if(k==='motor_type'){
  const aa=circularSawMotor(a),bb=circularSawMotor(b);
  if(aa===bb)return'совпадает';
  if(aa==='бесщеточный'&&bb==='щеточный')return'наш бесщеточный — преимущество';
  if(aa==='щеточный'&&bb==='бесщеточный')return'у конкурента бесщеточный';
  return'тип двигателя отличается';
 }
 if(k==='input_power_w'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv);
  if(d<=150)return'полное совпадение · допуск ±150 Вт';
  return av>bv?'наша мощность выше на '+Math.round(d)+' Вт':'мощность конкурента выше на '+Math.round(d)+' Вт';
 }
 if(['max_rpm','cut_depth_90_mm','cut_depth_45_mm'].includes(k)){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.10)return'полное совпадение';
  if(k==='max_rpm')return d<=.20?'близкое совпадение':'обороты отличаются';
  if(d<=.20)return av>bv?'наш показатель выше':'показатель конкурента выше';
  return av>bv?'наш показатель заметно выше':'показатель конкурента заметно выше';
 }
 if(k==='tilt_angle_deg'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv);
  if(d<=5)return'сопоставимо · разница до 5°';
  return av>bv?'у нас больший угол наклона':'у конкурента больший угол наклона';
 }
 if(k==='battery_capacity_ah'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.15)return'полное совпадение';
  return av>bv?'у нас больше емкость АКБ':'у конкурента больше емкость АКБ';
 }
 if(k==='battery_type')return sprayerBattery(a)===sprayerBattery(b)?'совпадает':'тип аккумулятора отличается';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function impactWrenchDevice(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/гайковерт|гайковёрт|impact wrench/.test(s))return'гайковерт';
 if(/винтоверт|винтовёрт|impact driver/.test(s))return'винтоверт';
 if(/шуруповерт|шуруповёрт/.test(s))return'шуруповерт';
 if(/дрель/.test(s))return'дрель';
 return E(v);
}
function impactWrenchKind(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/non_impact|безудар|без удара/.test(s))return'безударный';
 if(/impact|ударн/.test(s))return'ударный';
 return E(v);
}
function impactWrenchSource(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/pneumatic|пневм|compressed air|воздуш/.test(s))return'пневматический';
 if(/battery|аккумуля|батар|li[- ]?ion/.test(s))return'аккумуляторный';
 if(/mains|electric|сетев|сеть|220|230|corded/.test(s))return'сетевой';
 return E(v);
}
function impactWrenchMotor(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/brushless|бесщет|бесщёточ/.test(s))return'бесщеточный';
 if(/brushed|щеточ|щёточ|коллектор/.test(s))return'щеточный';
 return E(v);
}
function impactWrenchChuck(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/square|квадрат|четырехгран|четырёхгран/.test(s))return'квадрат';
 if(/hex|шестигран/.test(s))return'шестигранник';
 return E(v);
}
function impactWrenchDrive(v){
 const n=N(v);if(n==null)return'нет данных';
 const z=[[.25,'1/4"'],[.375,'3/8"'],[.5,'1/2"'],[.75,'3/4"'],[1,'1"']];
 for(const [x,t] of z)if(Math.abs(n-x)<=.025)return t;
 return E(v)+'"';
}
function impactWrenchVoltage(v){
 const n=N(v);if(n==null)return'нет данных';
 if(n>=9&&n<=13)return'10,8/12 В';
 if(n>=16&&n<=22)return'18/20 В';
 if(n>=23&&n<=28)return'24 В';
 if(n>=34&&n<=42)return'36/40 В';
 if(n>=46&&n<=52)return'48 В';
 if(n>=54&&n<=62)return'60 В';
 if(n>=72&&n<=84)return'80 В';
 return E(v)+' В';
}
function impactWrenchModes(v){
 if(v==null)return'нет данных';
 const s=String(v),m=s.match(/count:(\d+)/);
 if(m)return m[1]+' режима';
 return E(s.replace(/\+/g,', '));
}
function impactWrenchValue(k,v){
 if(v==null)return'нет данных';
 if(k==='device_type')return impactWrenchDevice(v);
 if(k==='wrench_type')return impactWrenchKind(v);
 if(k==='power_source')return impactWrenchSource(v);
 if(k==='motor_type')return impactWrenchMotor(v);
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='reverse_present'||k==='rotation_adjustment')return Boolean(v)?'есть':'нет';
 if(k==='operating_modes')return impactWrenchModes(v);
 if(k==='chuck_type')return impactWrenchChuck(v);
 if(k==='drive_size_in')return impactWrenchDrive(v);
 if(k==='max_rpm')return E(v)+' об/мин';
 if(k==='max_torque_nm')return E(v)+' Н·м';
 if(k==='battery_type')return sprayerBattery(v);
 if(k==='battery_voltage_v')return impactWrenchVoltage(v);
 if(k==='battery_capacity_ah')return E(v)+' А·ч';
 if(k==='charging_time_min')return E(v)+' мин';
 return E(v);
}
function impactWrenchResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='device_type')return impactWrenchDevice(a)===impactWrenchDevice(b)?'один тип':'другой инструмент — не аналог';
 if(k==='wrench_type')return impactWrenchKind(a)===impactWrenchKind(b)?'совпадает':'ударный/безударный — не аналог';
 if(k==='power_source')return impactWrenchSource(a)===impactWrenchSource(b)?'совпадает':'разный тип питания — не аналог';
 if(k==='motor_type'){
  const aa=impactWrenchMotor(a),bb=impactWrenchMotor(b);
  if(aa===bb)return'совпадает';
  if(aa==='бесщеточный'&&bb==='щеточный')return'наш бесщеточный — преимущество';
  if(aa==='щеточный'&&bb==='бесщеточный')return'у конкурента бесщеточный';
  return'тип двигателя отличается';
 }
 if(k==='chuck_type')return impactWrenchChuck(a)===impactWrenchChuck(b)?'совпадает':'тип патрона отличается — не прямой аналог';
 if(k==='drive_size_in')return impactWrenchDrive(a)===impactWrenchDrive(b)?'строго совпадает':'другая посадка — не аналог';
 if(k==='battery_voltage_v')return impactWrenchVoltage(a)===impactWrenchVoltage(b)?'один класс · '+impactWrenchVoltage(a):'разный класс АКБ — не аналог';
 if(k==='reverse_present'||k==='rotation_adjustment'){
  if(Boolean(a)===Boolean(b))return'совпадает';
  return Boolean(a)?'есть у нас — преимущество':'есть у конкурента';
 }
 if(k==='operating_modes'){
  const ca=(String(a).match(/count:(\d+)/)||[])[1],cb=(String(b).match(/count:(\d+)/)||[])[1];
  if(ca&&cb&&ca!==cb)return Number(ca)>Number(cb)?'у нас больше режимов':'у конкурента больше режимов';
  return String(a)===String(b)?'совпадает':'режимы отличаются';
 }
 if(['input_power_w','max_rpm','max_torque_nm'].includes(k)){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.10)return'полное совпадение';
  if(k==='max_torque_nm')return av>bv?'наш крутящий момент выше':'крутящий момент конкурента выше';
  if(d<=.20)return'близкое совпадение';
  if(d<=.30)return'частичное совпадение';
  return'существенное отличие';
 }
 if(k==='battery_capacity_ah'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.15)return'полное совпадение';
  return av>bv?'у нас больше емкость АКБ':'у конкурента больше емкость АКБ';
 }
 if(k==='charging_time_min'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.15)return'сопоставимо';
  return av<bv?'наш заряжается быстрее':'конкурент заряжается быстрее';
 }
 if(k==='battery_type')return sprayerBattery(a)===sprayerBattery(b)?'совпадает':'тип аккумулятора отличается';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function sprayerDevice(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 return /опрыскив|sprayer/.test(s)?'опрыскиватель':E(v);
}
function sprayerSource(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(s==='battery'||/аккумуля|батар|battery|li[- ]?ion/.test(s))return'аккумуляторный';
 if(s==='fuel'||/бензин|топлив|двс|petrol|gasoline/.test(s))return'бензиновый';
 if(s==='mains'||/сетев|сеть|220|230/.test(s))return'сетевой';
 if(s==='manual'||/ручн|механическ|помпов|рычаж/.test(s))return'ручной';
 return E(v);
}
function sprayerCarry(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/backpack|ранцев|рюкзач|на спин/.test(s))return'ранцевый';
 if(/shoulder|плеч/.test(s))return'плечевой';
 if(/wheeled|колес|тележ/.test(s))return'колёсный';
 if(/handheld|ручн|переносн|в руке/.test(s))return'ручной';
 return E(v);
}
function sprayerEngine(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/2stroke|двухтакт|2\s*[- ]?такт|two\s*stroke/.test(s))return'2-тактный';
 if(/4stroke|четырехтакт|4\s*[- ]?такт|four\s*stroke/.test(s))return'4-тактный';
 return E(v);
}
function sprayerBattery(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/lifepo4|li[ -]?fe[ -]?po4|литий.*железо/.test(s))return'LiFePO4';
 if(/li[ -]?ion|литий.*ион/.test(s))return'Li-Ion';
 if(/li[ -]?pol|lipo|литий.*полимер/.test(s))return'Li-Pol';
 if(/sla|свинцово.*кислот/.test(s))return'SLA';
 if(/gel|гелев/.test(s))return'GEL';
 if(/ni[ -]?mh|никель.*металл/.test(s))return'Ni-MH';
 if(/ni[ -]?cd|никель.*кадм/.test(s))return'Ni-Cd';
 return E(v);
}
function sprayerVoltage(v){
 const n=N(v);if(n==null)return'нет данных';
 if(n>=3&&n<=4.5)return'3,7 В';
 if(n>=10&&n<16)return'12 В';
 if(n>=16&&n<=22)return'18/20 В';
 if(n>=23&&n<=28)return'24 В';
 if(n>=34&&n<=42)return'36/40 В';
 if(n>=46&&n<=52)return'48 В';
 if(n>=54&&n<=62)return'60 В';
 if(n>=72&&n<=84)return'80 В';
 return E(v)+' В';
}
function sprayerApplication(v){
 if(v==null)return'';
 const s=String(v).toLowerCase(),z=[];
 if(/garden|сад|огород|растен|дерев|кустар/.test(s))z.push('сад/огород');
 if(/agriculture|сельск|агро|поле|ферм/.test(s))z.push('сельское хозяйство');
 if(/disinfection|дезинф|санитар|обработк.*помещ/.test(s))z.push('дезинфекция');
 if(/fertilizer|удобрен|подкорм/.test(s))z.push('удобрения');
 if(/plant_protection|вредител|инсекти|гербиц|пестиц/.test(s))z.push('защита растений');
 return z.length?[...new Set(z)].join(' + '):E(v);
}
function sprayerValue(k,v){
 if(v==null)return'нет данных';
 if(k==='device_type')return sprayerDevice(v);
 if(k==='application_area')return sprayerApplication(v);
 if(k==='carry_type')return sprayerCarry(v);
 if(k==='voltage_v')return sprayerVoltage(v);
 if(k==='flow_rate_lmin')return E(v)+' л/мин';
 if(k==='power_source')return sprayerSource(v);
 if(k==='battery_type')return sprayerBattery(v);
 if(k==='battery_capacity_ah')return E(v)+' А·ч';
 if(k==='tank_capacity_l')return E(v)+' л';
 if(k==='fuel_engine_type')return sprayerEngine(v);
 if(k==='fuel_power_w'){
  const n=N(v);return n==null?E(v):(n>=1000?(n/1000).toFixed(2).replace('.',',')+' кВт':n+' Вт');
 }
 if(k==='engine_cc')return E(v)+' см³';
 if(k==='fuel_tank_l')return E(v)+' л';
 if(k==='spray_radius_m')return E(v)+' м';
 return E(v);
}
function sprayerResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='device_type')return sprayerDevice(a)===sprayerDevice(b)?'один тип':'разный тип — не аналог';
 if(k==='power_source')return sprayerSource(a)===sprayerSource(b)?'совпадает':'разный тип питания — не аналог';
 if(k==='carry_type')return sprayerCarry(a)===sprayerCarry(b)?'совпадает':'вид переноски отличается — не прямой аналог';
 if(k==='voltage_v')return sprayerVoltage(a)===sprayerVoltage(b)?'один класс · '+sprayerVoltage(a):'разный класс АКБ — не аналог';
 if(k==='fuel_engine_type')return sprayerEngine(a)===sprayerEngine(b)?'совпадает':'2Т/4Т отличаются — не прямой аналог';
 if(k==='battery_type')return sprayerBattery(a)===sprayerBattery(b)?'совпадает':'тип аккумулятора отличается';
 if(k==='application_area')return sprayerApplication(a)===sprayerApplication(b)?'совпадает':'область применения отличается';
 if(['flow_rate_lmin','battery_capacity_ah','tank_capacity_l','fuel_tank_l','spray_radius_m'].includes(k)){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.15)return'полное совпадение';
  if(d<=.30)return'близкое совпадение';
  if(d<=.45)return'частичное совпадение';
  return'существенное отличие';
 }
 if(['fuel_power_w','engine_cc'].includes(k)){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1e-9);
  if(d<=.10)return'полное совпадение';
  if(d<=.20)return'близкое совпадение';
  if(d<=.30)return'частичное совпадение';
  return'существенное отличие';
 }
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function batteryPrunerDevice(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/секатор/.test(s))return'секатор';
 if(/сучкорез/.test(s))return'сучкорез';
 if(/ножниц/.test(s))return'садовые ножницы';
 return s.trim();
}
function batteryPrunerTool(v){
 return batteryPrunerDevice(v);
}
function batteryPrunerSource(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(s==='battery'||/аккумуля|батар|battery|li[- ]?ion/.test(s))return'аккумуляторный';
 if(/сетев|сеть|220|230|electric|электр/.test(s))return'сетевой';
 if(/ручн|механическ|manual/.test(s))return'ручной';
 return s.trim();
}
function batteryPrunerBattery(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/lifepo4|li[ -]?fe[ -]?po4|литий.*железо/.test(s))return'LiFePO4';
 if(/li[ -]?ion|литий.*ион/.test(s))return'Li-Ion';
 if(/ni[ -]?mh|никель.*металл/.test(s))return'Ni-MH';
 if(/ni[ -]?cd|никель.*кадм/.test(s))return'Ni-Cd';
 return E(v);
}
function batteryPrunerKnife(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/обводн|bypass/.test(s))return'обводной';
 if(/наковальн|anvil/.test(s))return'с наковальней';
 if(/двойн|двухлезв|double/.test(s))return'двойной';
 if(/подвиж/.test(s))return'подвижный';
 if(/неподвиж/.test(s))return'неподвижный';
 return E(v);
}
function batteryPrunerBlade(v){
 if(v==null)return'';
 const s=String(v).toLowerCase();
 if(/обводн|bypass/.test(s))return'обводное';
 if(/наковальн|anvil/.test(s))return'с наковальней';
 if(/двусторон|двухсторон|double edge/.test(s))return'двустороннее';
 if(/односторон|single edge/.test(s))return'одностороннее';
 if(/изогнут|curved/.test(s))return'изогнутое';
 if(/прям|straight/.test(s))return'прямое';
 return E(v);
}
function batteryPrunerVoltage(v){
 const n=N(v);if(n==null)return'нет данных';
 if(n>=10&&n<16)return'12 В';
 if(n>=16&&n<=22)return'18/20 В';
 if(n>=23&&n<=28)return'24 В';
 if(n>=34&&n<=42)return'36/40 В';
 if(n>=46&&n<=52)return'48 В';
 if(n>=54&&n<=62)return'60 В';
 if(n>=72&&n<=84)return'80 В';
 return E(v)+' В';
}
function batteryPrunerValue(k,v){
 if(v==null)return'нет данных';
 if(k==='device_type')return E(batteryPrunerDevice(v)||v);
 if(k==='tool_type')return E(batteryPrunerTool(v)||v);
 if(k==='power_source')return E(batteryPrunerSource(v)||v);
 if(k==='voltage_v')return batteryPrunerVoltage(v);
 if(k==='battery_type')return batteryPrunerBattery(v);
 if(k==='battery_capacity_ah')return E(v)+' А·ч';
 if(k==='knife_type')return batteryPrunerKnife(v);
 if(k==='blade_type')return batteryPrunerBlade(v);
 if(k==='max_cut_diameter_mm')return E(v)+' мм';
 return E(v);
}
function batteryPrunerResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='device_type')return batteryPrunerDevice(a)===batteryPrunerDevice(b)?'один тип':'разный тип — не аналог';
 if(k==='tool_type')return batteryPrunerTool(a)===batteryPrunerTool(b)?'совпадает':'разный инструмент — не аналог';
 if(k==='power_source')return batteryPrunerSource(a)===batteryPrunerSource(b)?'аккумуляторный класс':'разный тип питания — не аналог';
 if(k==='voltage_v')return batteryPrunerVoltage(a)===batteryPrunerVoltage(b)?'один класс · '+batteryPrunerVoltage(a):'разный класс АКБ — не аналог';
 if(k==='battery_type')return batteryPrunerBattery(a)===batteryPrunerBattery(b)?'совпадает':'тип аккумулятора отличается';
 if(k==='battery_capacity_ah'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  if(d<=.15)return'полное совпадение';
  if(d<=.25)return'близкое совпадение';
  if(d<=.40)return'частичное совпадение';
  return'существенное отличие';
 }
 if(k==='max_cut_diameter_mm'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  if(d<=.10)return'полное совпадение';
  if(d<=.20)return'близкое совпадение';
  if(d<=.30)return'частичное совпадение';
  return'существенное отличие';
 }
 if(k==='knife_type')return batteryPrunerKnife(a)===batteryPrunerKnife(b)?'совпадает':'тип ножа отличается — не прямое совпадение';
 if(k==='blade_type')return batteryPrunerBlade(a)===batteryPrunerBlade(b)?'совпадает':'тип лезвия отличается — не прямое совпадение';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function gardenShredderFamily(v){
 if(v==null)return '';
 const s=String(v).toLowerCase();
 if((/измельч/.test(s)&&(/сад|вет/.test(s)))||/шредер/.test(s))return'garden_shredder';
 return s.trim();
}
function gardenShredderEngine(v){
 if(v==null)return '';
 const s=String(v).toLowerCase();
 if(/аккумуля|батар|battery|li[- ]?ion/.test(s))return'аккумуляторный';
 if(/бензин|двс|топлив/.test(s))return'бензиновый';
 if(/электр|сетев|сеть|220|230|380|400/.test(s))return'сетевой электрический';
 return s.trim();
}
function gardenShredderCutting(v){
 if(v==null)return '';
 const s=String(v).toLowerCase();
 if(/турбин/.test(s))return'турбинный';
 if(/фрез/.test(s))return'фрезерный';
 if(/валков|валец|ролик/.test(s))return'валковый';
 if(/нож/.test(s))return'ножевой';
 if(/диск/.test(s))return'дисковый';
 return s.trim();
}
function gardenShredderMaterials(v){
 if(v==null)return[];
 const s=String(v).toLowerCase(),z=[];
 if(/branches|ветк|ветв|суч|древес/.test(s))z.push('ветки');
 if(/leaves|лист|листв/.test(s))z.push('листья');
 if(/grass|трав/.test(s))z.push('трава');
 if(/soft_waste|мягк|зел[её]н|растительн/.test(s))z.push('мягкие растительные отходы');
 if(/garden_waste|садов.*отход|органич|компост/.test(s))z.push('садовые отходы');
 return [...new Set(z)];
}
function gardenShredderVoltage(v){
 const n=N(v);if(n==null)return'нет данных';
 if(n>=200&&n<=250)return'220/230 В';
 if(n>=360&&n<=420)return'380/400 В';
 if(n>=16&&n<=22)return'18/20 В';
 if(n>=34&&n<=42)return'36/40 В';
 if(n>=46&&n<=52)return'48 В';
 if(n>=54&&n<=62)return'60 В';
 if(n>=72&&n<=84)return'80 В';
 return E(v)+' В';
}
function gardenShredderValue(k,v){
 if(v==null)return'нет данных';
 if(k==='device_type')return'garden_shredder'===gardenShredderFamily(v)?'садовый измельчитель':E(v);
 if(k==='engine_type')return E(gardenShredderEngine(v)||v);
 if(k==='processed_material'){
  const z=gardenShredderMaterials(v);return z.length?z.join(' + '):E(v);
 }
 if(k==='cutting_mechanism')return E(gardenShredderCutting(v)||v);
 if(k==='collector_present')return Boolean(v)?'есть':'нет';
 if(k==='input_power_w')return E(v)+' Вт';
 if(k==='voltage_v')return gardenShredderVoltage(v);
 if(k==='noise_db')return E(v)+' дБ';
 if(k==='cutting_speed_rpm')return E(v)+' об/мин';
 if(k==='max_branch_diameter_mm')return E(v)+' мм';
 if(k==='collector_capacity_l')return E(v)+' л';
 if(k==='feed_openings_count')return E(v)+' шт.';
 return E(v);
}
function gardenShredderResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='device_type')return gardenShredderFamily(a)===gardenShredderFamily(b)?'один класс':'разный тип — не аналог';
 if(k==='engine_type')return gardenShredderEngine(a)===gardenShredderEngine(b)?'совпадает':'разный тип двигателя/питания — не аналог';
 if(k==='voltage_v')return gardenShredderVoltage(a)===gardenShredderVoltage(b)?'один класс · '+gardenShredderVoltage(a):'разный класс питания — не аналог';
 if(k==='cutting_mechanism')return gardenShredderCutting(a)===gardenShredderCutting(b)?'совпадает':'режущий механизм отличается — не прямой аналог';
 if(k==='processed_material'){
  const aa=new Set(gardenShredderMaterials(a)),bb=new Set(gardenShredderMaterials(b));
  if(!aa.size||!bb.size)return'недостаточно данных';
  const same=aa.size===bb.size&&[...aa].every(x=>bb.has(x));
  if(same)return'совпадает';
  const ourMore=[...aa].every(x=>bb.has(x))&&bb.size>aa.size;
  const compMore=[...bb].every(x=>aa.has(x))&&aa.size>bb.size;
  if(compMore)return'наш перерабатывает больше типов';
  if(ourMore)return'конкурент перерабатывает больше типов';
  return'набор материалов отличается';
 }
 if(k==='noise_db'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv);
  if(d<=3)return'сопоставимо · разница '+d.toFixed(1).replace('.',',')+' дБ';
  if(d<=6)return'близко · разница '+d.toFixed(1).replace('.',',')+' дБ';
  if(d<=10)return'частичное совпадение · разница '+d.toFixed(1).replace('.',',')+' дБ';
  return'существенное отличие';
 }
 if(['input_power_w','cutting_speed_rpm','max_branch_diameter_mm','collector_capacity_l'].includes(k)){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  const t=k==='collector_capacity_l'?[.15,.30,.45]:[.10,.20,.30];
  if(d<=t[0])return'полное совпадение';
  if(d<=t[1])return'близкое совпадение';
  if(d<=t[2])return'частичное совпадение';
  return'существенное отличие';
 }
 if(k==='feed_openings_count'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  return Math.round(av)===Math.round(bv)?'совпадает':'количество отверстий отличается';
 }
 if(k==='collector_present')return Boolean(a)===Boolean(b)?'совпадает':(Boolean(a)?'у нас есть, у конкурента нет':'у конкурента есть, у нас нет');
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function earthAugerFamily(v){
 if(v==null)return '';
 const s=String(v).toLowerCase();
 if(/мотобур|бензобур|землебур|earth auger|auger/.test(s))return'earth_auger';
 return s.trim();
}
function earthAugerEngine(v){
 if(v==null)return '';
 const s=String(v).toLowerCase();
 if(/двухтакт|2\s*[- ]?такт|two\s*stroke/.test(s))return'2-тактный';
 if(/четырехтакт|4\s*[- ]?такт|four\s*stroke/.test(s))return'4-тактный';
 return s.trim();
}
function earthAugerValue(k,v){
 if(v==null)return'нет данных';
 if(k==='fuel_power_w'){
  const n=N(v);return n==null?E(v):(n>=1000?(n/1000).toFixed(2).replace('.',',')+' кВт':n+' Вт');
 }
 if(k==='fuel_tank_l')return E(v)+' л';
 if(k==='rpm')return E(v)+' об/мин';
 if(k==='engine_cc')return E(v)+' см³';
 if(k==='max_auger_diameter_mm'||k==='shaft_diameter_mm')return E(v)+' мм';
 if(k==='engine_type')return E(earthAugerEngine(v)||v);
 return E(v);
}
function earthAugerResult(k,a,b){
 if(a==null||b==null)return'недостаточно данных';
 if(k==='device_type')return earthAugerFamily(a)===earthAugerFamily(b)?'один класс':'разный тип — не аналог';
 if(k==='engine_type')return earthAugerEngine(a)===earthAugerEngine(b)?'совпадает':'разный тип двигателя — не аналог';
 if(k==='shaft_diameter_mm'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  return Math.abs(av-bv)<=0.15?'совпадает':'разная посадка — не аналог';
 }
 if(['fuel_power_w','fuel_tank_l','rpm','engine_cc','max_auger_diameter_mm'].includes(k)){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'недостаточно данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  const t=k==='engine_cc'?[.05,.10,.20]:[.10,.20,.30];
  if(d<=t[0])return'полное совпадение';
  if(d<=t[1])return'близкое совпадение';
  if(d<=t[2])return'частичное совпадение';
  return'существенное отличие';
 }
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb?'совпадает':'отличается';
}
function leafBlowerSource(v){
 if(v==null)return 'нет данных';
 const s=String(v).toLowerCase();
 if(s==='battery'||/аккумуля|батар|battery|li-ion|li ion/.test(s))return 'аккумуляторная';
 if(s==='electric'||/электр|сеть|сетев|220|230|розет/.test(s))return 'сетевая электрическая';
 if(s==='fuel'||/бензин|топлив|двс/.test(s))return 'бензиновая';
 return E(v);
}
function leafBlowerValue(k,v){
 if(v==null)return 'нет данных';
 if(k==='power_source')return leafBlowerSource(v);
 if(k==='air_speed_ms')return E(v)+' м/с';
 if(k==='airflow_m3h')return E(v)+' м³/ч';
 if(k==='battery_capacity_ah')return E(v)+' А·ч';
 if(k==='battery_voltage_v')return E(v)+' В';
 if(k==='rpm')return E(v)+' об/мин';
 if(k==='noise_db')return E(v)+' дБ';
 if(k==='motor_power_w'||k==='fuel_power_w')return E(v)+' Вт';
 if(k==='engine_cc')return E(v)+' см³';
 if(k==='fuel_tank_l')return E(v)+' л';
 if(k==='functions'){
  const s=String(v).toLowerCase(),z=[];
  if(/blow|обдув|выдув|воздуходув/.test(s))z.push('обдув');
  if(/vacuum|всасыв|пылесос/.test(s))z.push('всасывание');
  if(/shred|измельч|мульч/.test(s))z.push('измельчение');
  return z.length?z.join(' + '):E(v);
 }
 return E(v);
}
function leafBlowerResult(k,a,b){
 if(a==null||b==null)return 'нет данных';
 if(k==='power_source')return leafBlowerSource(a)===leafBlowerSource(b)?'один класс':'разный тип питания — не аналог';
 if(k==='construction'){
  const fam=x=>{
   const s=String(x).toLowerCase();
   if(/ранцев|рюкзач/.test(s))return'backpack';
   if(/ручн|переносн/.test(s))return'handheld';
   if(/колес/.test(s))return'wheeled';
   return s;
  };
  return fam(a)===fam(b)?'совпадает':'разная конструкция — максимум близкий аналог';
 }
 if(k==='battery_voltage_v'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'нет данных';
  const cls=x=>x>=16&&x<=22?'18/20 В':(x>=34&&x<=42?'36/40 В':(x>=46&&x<=52?'48 В':(x>=54&&x<=62?'60 В':(x>=72&&x<=84?'80 В':String(x)+' В'))));
  return cls(av)===cls(bv)?'один класс · '+cls(av):'разный класс АКБ';
 }
 if(k==='noise_db'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'нет данных';
  const d=Math.abs(av-bv);
  if(d<=3)return'полное совпадение · разница '+d.toFixed(1).replace('.',',')+' дБ';
  if(d<=6)return'близкое совпадение · разница '+d.toFixed(1).replace('.',',')+' дБ';
  if(d<=10)return'частичное совпадение · разница '+d.toFixed(1).replace('.',',')+' дБ';
  return'существенное отличие';
 }
 if(['air_speed_ms','airflow_m3h','rpm','battery_capacity_ah','fuel_tank_l','motor_power_w','fuel_power_w','engine_cc'].includes(k)){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'нет данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  const t=(k==='motor_power_w'||k==='fuel_power_w'||k==='engine_cc')?[.05,.10,.20]:[.10,.20,.30];
  if(d<=t[0])return'полное совпадение';
  if(d<=t[1])return'близкое совпадение';
  if(d<=t[2])return'частичное совпадение';
  return'существенное отличие';
 }
 if(k==='functions'){
  const tok=x=>{
   const s=String(x).toLowerCase(),z=[];
   if(/blow|обдув|выдув|воздуходув/.test(s))z.push('blow');
   if(/vacuum|всасыв|пылесос/.test(s))z.push('vacuum');
   if(/shred|измельч|мульч/.test(s))z.push('shred');
   return z.sort().join('+');
  };
  return tok(a)===tok(b)?'совпадает':'набор функций отличается';
 }
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function snowBlowerSource(v){
 if(v==null)return 'нет данных';
 const s=String(v).toLowerCase();
 if(s==='battery'||/аккумуля|батар|battery|li-ion|li ion/.test(s))return 'аккумуляторный';
 if(s==='electric'||/электр|сеть|сетев|220|230|розет/.test(s))return 'сетевой электрический';
 if(s==='fuel'||/бензин|топлив|двс/.test(s))return 'бензиновый';
 return E(v);
}
function snowBlowerStartText(s){
 const v=s?.engine_start_type;
 if(v==null)return 'нет данных';
 const n=String(v).toLowerCase();
 const parts=[];
 if(/manual|руч/.test(n))parts.push('ручной');
 if(/electric/.test(n)||/электр/.test(n))parts.push('электростартер');
 let src=s?.starter_power_source;
 if(src==='mains')src='сеть';
 else if(src==='battery')src='АКБ';
 const vv=N(s?.starter_voltage_v);
 let tail='';
 if(src)tail=' · '+src+(vv!=null?' '+E(vv)+' В':'');
 return (parts.length?parts.join(' + '):E(v))+tail;
}
function snowBlowerStartResult(a,b){
 const av=a?.engine_start_type,bv=b?.engine_start_type;
 if(av==null&&bv==null)return 'нет данных';
 if(av!=null&&bv==null)return 'у конкурента нет данных — не считать одинаковыми';
 if(av==null&&bv!=null)return 'у нас нет данных';
 const as=snowBlowerStartText(a),bs=snowBlowerStartText(b);
 return as===bs?'совпадает':'способ запуска отличается';
}
function snowBlowerValue(k,v){
 if(v==null)return 'нет данных';
 if(k==='power_source')return snowBlowerSource(v);
 if(typeof v==='boolean')return v?'есть':'нет';
 if(k==='battery_capacity_ah')return E(v)+' А·ч';
 if(k==='battery_voltage_v')return E(v)+' В';
 if(k==='clearing_width_cm'||k==='intake_height_cm')return E(v)+' см';
 if(k==='throw_distance_m')return E(v)+' м';
 if(k==='motor_power_w')return E(v)+' Вт';
 if(k==='engine_cc')return E(v)+' см³';
 if(k==='tank_l')return E(v)+' л';
 return E(v);
}
function snowBlowerResult(k,a,b){
 if(a==null||b==null)return 'нет данных';
 if(k==='power_source')return snowBlowerSource(a)===snowBlowerSource(b)?'один класс':'разный источник — не аналог';
 if(k==='device_type'){
  const fam=x=>/насадк/i.test(String(x))?'attachment':(/лопат/i.test(String(x))?'shovel':(/снегоубор/i.test(String(x))?'snow':'other'));
  return fam(a)===fam(b)?'совпадает':'разный тип — не аналог';
 }
 if(k==='snow_blower_type'){
  const tok=x=>{
   const s=String(x).toLowerCase(),z=[];
   if(/несамоход/.test(s))z.push('non_self');else if(/самоход/.test(s))z.push('self');
   if(/одноступ|1\s*ступ/.test(s))z.push('one');
   if(/двухступ|2\s*ступ/.test(s))z.push('two');
   if(/трехступ|3\s*ступ/.test(s))z.push('three');
   return z.sort().join('+');
  };
  const aa=tok(a),bb=tok(b);
  if(aa&&bb&&aa!==bb)return 'критическое отличие — не аналог';
  return String(a).toLowerCase()===String(b).toLowerCase()?'совпадает':'тип отличается';
 }
 if(k==='drive_type'){
  const fam=x=>/гусен/.test(String(x).toLowerCase())?'track':(/колес/.test(String(x).toLowerCase())?'wheel':String(x).toLowerCase());
  return fam(a)===fam(b)?'совпадает':({track:true,wheel:true}[fam(a)]&&{track:true,wheel:true}[fam(b)]?'колёса/гусеницы — не прямой аналог':'отличается');
 }
 if(k==='battery_voltage_v'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const cls=x=>x>=16&&x<=22?'18/20 В':(x>=34&&x<=42?'36/40 В':(x>=46&&x<=52?'48 В':(x>=54&&x<=62?'60 В':(x>=72&&x<=84?'80 В':String(x)+' В'))));
  return cls(av)===cls(bv)?'один класс · '+cls(av):'разный класс АКБ';
 }
 if(k==='clearing_width_cm'||k==='intake_height_cm'||k==='throw_distance_m'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const d=Math.abs(av-bv),t=k==='throw_distance_m'?[1,2,4]:[3,5,10],unit=k==='throw_distance_m'?' м':' см';
  if(d<=t[0])return 'полное совпадение · разница '+d.toFixed(1).replace('.',',')+unit;
  if(d<=t[1])return 'близкое совпадение · разница '+d.toFixed(1).replace('.',',')+unit;
  if(d<=t[2])return 'частичное совпадение · разница '+d.toFixed(1).replace('.',',')+unit;
  return 'существенное отличие · разница '+d.toFixed(1).replace('.',',')+unit;
 }
 if(k==='motor_power_w'||k==='engine_cc'||k==='tank_l'||k==='battery_capacity_ah'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  const t=(k==='tank_l'||k==='battery_capacity_ah')?[.10,.20,.30]:[.05,.10,.20];
  if(d<=t[0])return 'полное совпадение';
  if(d<=t[1])return 'близкое совпадение';
  if(d<=t[2])return 'частичное совпадение';
  return 'существенное отличие';
 }
 if(typeof a==='boolean'||typeof b==='boolean')return Boolean(a)===Boolean(b)?'совпадает':'отличается';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function chainsawResult(k,a,b){
 if(a==null||b==null)return 'нет данных';
 const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
 const d=Math.abs(av-bv);
 if(k==='engine_cc'){
  if(d<=3)return 'полное совпадение · разница '+d.toFixed(1).replace('.',',')+' см³';
  if(d<=5)return 'близкое совпадение · разница '+d.toFixed(1).replace('.',',')+' см³';
  if(d<=8)return 'частичное совпадение · разница '+d.toFixed(1).replace('.',',')+' см³';
  return 'существенное отличие · разница '+d.toFixed(1).replace('.',',')+' см³';
 }
 if(k==='power_w'){
  if(d<=200)return 'полное совпадение · разница '+Math.round(d)+' Вт';
  if(d<=350)return 'близкое совпадение · разница '+Math.round(d)+' Вт';
  if(d<=500)return 'частичное совпадение · разница '+Math.round(d)+' Вт';
  return 'существенное отличие · разница '+Math.round(d)+' Вт';
 }
 return '—';
}
function chainsawValue(k,v){
 if(v==null)return 'нет данных';
 if(k==='engine_cc')return E(v)+' см³';
 if(k==='power_w')return E(v)+' Вт';
 return E(v);
}
function electricChainsawSupply(v){
 if(v==null)return 'нет данных';
 const s=String(v).toLowerCase();
 if(s==='battery'||/аккумуля|батар|battery|li-ion|li ion/.test(s))return 'аккумулятор';
 if(s==='mains'||/сеть|сетев|220|230|розет/.test(s))return 'сеть';
 return E(v);
}
function electricChainsawValue(k,v){
 if(v==null)return 'нет данных';
 if(k==='power_supply')return electricChainsawSupply(v);
 if(typeof v==='boolean')return v?'есть':'нет';
 if(k==='bar_length_cm')return E(v)+' см';
 if(k==='power_w')return E(v)+' Вт';
 return E(v);
}
function electricChainsawResult(k,a,b){
 if(a==null||b==null)return 'нет данных';
 if(k==='power_supply'){
  return electricChainsawSupply(a)===electricChainsawSupply(b)?'совпадает':'сеть/аккумулятор — не аналог';
 }
 if(k==='purpose'){
  const fam=x=>{
   const s=String(x).toLowerCase();
   if(/полупроф/.test(s))return'semi_professional';
   if(/проф/.test(s))return'professional';
   if(/бытов/.test(s))return'household';
   return s;
  };
  return fam(a)===fam(b)?'совпадает':'назначение отличается';
 }
 if(k==='device_type'){
  const fam=x=>{
   const s=String(x).toLowerCase();
   if(/сабел/.test(s))return'recip';
   if(/дисков|циркуляр/.test(s))return'circular';
   if(/торцов/.test(s))return'mitre';
   if(/цепн|электропил/.test(s))return'chain';
   return s;
  };
  return fam(a)===fam(b)?'совпадает':'разный тип — не аналог';
 }
 if(k==='bar_length_cm'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'нет данных';
  const d=Math.abs(av-bv);
  if(d<=2)return'полное совпадение · разница '+d.toFixed(1).replace('.',',')+' см';
  if(d<=5)return'близкое совпадение · разница '+d.toFixed(1).replace('.',',')+' см';
  if(d<=10)return'частичное совпадение · разница '+d.toFixed(1).replace('.',',')+' см';
  return'существенное отличие · разница '+d.toFixed(1).replace('.',',')+' см';
 }
 if(k==='power_w'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return'нет данных';
  const d=Math.abs(av-bv)/Math.max(Math.abs(av),Math.abs(bv),1);
  if(d<=.05)return'полное совпадение';
  if(d<=.10)return'близкое совпадение';
  if(d<=.20)return'частичное совпадение';
  return'существенное отличие';
 }
 if(typeof a==='boolean'||typeof b==='boolean')return Boolean(a)===Boolean(b)?'совпадает':'отличается';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function infraredEnergy(v){
 if(v==null)return 'нет данных';
 if(String(v)==='gas')return 'газовый';
 if(String(v)==='electric')return 'электрический';
 return E(v);
}
function infraredValue(k,v){
 if(v==null)return 'нет данных';
 if(k==='energy_type')return infraredEnergy(v);
 if(typeof v==='boolean')return v?'есть':'нет';
 if(k==='power_w')return E(v)+' Вт';
 if(k==='voltage_v')return E(v)+' В';
 return E(v);
}
function infraredResult(k,a,b){
 if(a==null||b==null)return 'нет данных';
 if(k==='energy_type')return String(a)===String(b)?'совпадает':'разный класс — не аналог';
 if(k==='power_w'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const d=Math.abs(av-bv);
  if(d<=100)return 'полное совпадение · разница '+Math.round(d)+' Вт';
  if(d<=250)return 'близкое совпадение · разница '+Math.round(d)+' Вт';
  if(d<=400)return 'частичное совпадение · разница '+Math.round(d)+' Вт';
  return 'существенное отличие · разница '+Math.round(d)+' Вт';
 }
 if(k==='voltage_v'){
  const av=N(a),bv=N(b);if(av==null||bv==null)return 'нет данных';
  const ca=av>=200&&av<=250?'220/230 В':(av>=360&&av<=420?'380/400 В':String(av));
  const cb=bv>=200&&bv<=250?'220/230 В':(bv>=360&&bv<=420?'380/400 В':String(bv));
  return ca===cb?'один класс питания':'разный класс питания';
 }
 if(k==='installation_type'){
  const na=String(a).toLowerCase(),nb=String(b).toLowerCase();
  const tok=x=>new Set([...(x.includes('настен')?['wall']:[]),...(x.includes('наполь')?['floor']:[]),...(x.includes('потол')?['ceiling']:[]),...(x.includes('универс')?['wall','floor','ceiling']:[])]);
  const aa=tok(na),bb=tok(nb);return [...aa].some(x=>bb.has(x))?'совпадает':'отличается';
 }
 if(k==='thermostat_type'){
  const present=x=>!/нет|отсутств|не предусмотр/i.test(String(x));
  return present(a)===present(b)?'наличие совпадает':'отличается';
 }
 if(typeof a==='boolean'||typeof b==='boolean')return Boolean(a)===Boolean(b)?'совпадает':'отличается';
 const na=String(a).trim().toLowerCase(),nb=String(b).trim().toLowerCase();
 return na===nb||na.includes(nb)||nb.includes(na)?'совпадает':'отличается';
}
function listingKey(scope,sku){return String(scope||'')+'|'+String(sku||'')}
function listingRowsMap(listing){
 const m=new Map();for(const x of (listing?.rows||[]))m.set(listingKey(x.scope_key,x.sku),x);return m;
}
function listingSummaryMap(listing){
 const m=new Map();for(const x of (listing?.summary||[]))m.set(String(x.scope_key||''),x);return m;
}
function listingPos(l){
 if(!l)return 'не найдено';
 if(l.listing_state==='no_card')return 'нет карточки';
 if(l.listing_state==='top120'&&N(l.position)!=null)return '#'+N(l.position);
 return '>120';
}
function listingPastPos(l){
 if(!l||!l.past_date)return null;
 if(l.past_state==='top120'&&N(l.past_position)!=null)return '#'+N(l.past_position);
 if(l.past_state==='outside_top120')return '>120';
 if(l.past_state==='no_card')return 'нет карточки';
 return '—';
}
function listingTrendText(l,days){
 if(!l)return 'позиция ещё не загружена';
 if(l.listing_state==='no_card')return 'нет карточки 21vek';
 if(l.trend==='new')return '↑ вошёл в TOP-120';
 if(l.listing_state==='outside_top120'){
  if(l.past_state==='top120')return '↓ вышел из TOP-120';
  return 'вне TOP-120';
 }
 if(l.trend==='no_history')return 'история накапливается';
 const d=N(l.position_delta);
 if(l.trend==='up'&&d!=null)return '↑ +'+d+' за '+days+'д';
 if(l.trend==='down'&&d!=null)return '↓ '+d+' за '+days+'д';
 if(l.trend==='stable')return '→ без изменений за '+days+'д';
 return 'история накапливается';
}
function listingInline(l){
 return '<div class="tm224-own-pos">'+rankHtml(ownRank(l))+'</div>';
}
function listingHistoryBlock(l){
 if(!l)return '';
 const hist=Array.isArray(l.history)?l.history:[];
 const xs=hist.slice(0,12).map(x=>{
  const p=x.state==='top120'&&N(x.position)!=null?'#'+N(x.position):(x.state==='outside_top120'?'>120':'нет карточки');
  return '<span><b>'+E(String(x.date||'').slice(5))+'</b> '+E(p)+'</span>';
 }).join('');
 return '<div class="tm224-listing-history"><b>История нашего листинга 21vek</b>'
  +(xs?'<div>'+xs+'</div>':'<small>История начнёт накапливаться после ежедневных сборов.</small>')+'</div>';
}
function details(r,l){
 const a=r.our_specs||{},b=r.competitor_specs||{};
 const rules=[...new Map((r.__comparisonRules||[]).filter(rule=>rule.spec_key).map(rule=>[rule.spec_key,rule])).values()];
 if(rules.length){
  const cell=(value,unit)=>{
   if(value==null||value==='')return 'Нет данных';
   if(typeof value==='boolean')return value?'Да':'Нет';
   const label=Array.isArray(value)?value.join(', '):value;
   return E(label)+(unit&&typeof value==='number'?' '+E(unit):'');
  };
  const rows=rules.map(rule=>'<tr><th scope="row">'+E(rule.label)+'</th>'+
   '<td>'+cell(a[rule.spec_key],rule.unit)+'</td><td>'+cell(b[rule.spec_key],rule.unit)+'</td></tr>').join('');
  const sources=[
   [r.our_product_url,r.our_specs_fetched_at,'Наша карточка 21vek'],
   [r.product_url,r.specs_fetched_at,'Карточка конкурента 21vek']
  ].filter(([url])=>url).map(([url,date,label])=>productLink(label,url)+(date?' · '+E(dt(date)):'')).join('<br>');
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'+
   '<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Наш товар</th><th>Конкурент</th></tr></thead><tbody>'+
   rows+'</tbody></table></div>'+(sources?'<p class="tm224-note">'+sources+'</p>':'')+
   competitorPositionHistoryBlock(r)+listingHistoryBlock(l)+
   '<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+
   ((r.advantages||[]).length?'<ul>'+r.advantages.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+
   '</div><div><b>Где конкурент сильнее</b>'+
   ((r.disadvantages||[]).length?'<ul>'+r.disadvantages.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+
   '</div></div><div class="tm224-rec"><b>Рекомендация</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='convector'){
  const keys=[
   ['heater_type','Нагревательный элемент'],
   ['power_w','Мощность обогрева'],
   ['power_adjustment','Регулировка мощности'],
   ['temperature_adjustment','Регулировка температуры'],
   ['thermostat_type','Термостат'],
   ['control_type','Управление'],
   ['display_present','Наличие дисплея']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+convectorValue(k,b[k])+'</td><td>'+convectorValue(k,a[k])+'</td><td>'+E(convectorResult(k,a[k],b[k]))+'</td></tr>').join('');
  const area='<div class="tm224-ref"><b>Справочно — площадь обогрева:</b> конкурент '+(b.area_m2==null?'нет данных':E(b.area_m2)+' м²')+' · наш товар '+(a.area_m2==null?'нет данных':E(a.area_m2)+' м²')+'. <b>В сопоставимости не участвует.</b></div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+area
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='humidifier'){
  const keys=[
   ['device_type','Тип'],
   ['power_w','Потребляемая мощность'],
   ['power_supply','Питание'],
   ['area_m2','Макс. обслуживаемая площадь'],
   ['tank_l','Емкость резервуара для воды'],
   ['output_mlh','Макс. расход воды'],
   ['technologies','Технологии'],
   ['remote_control','Дистанционное управление'],
   ['control_type','Управление']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+humidifierValue(k,b[k])+'</td><td>'+humidifierValue(k,a[k])+'</td><td>'+E(humidifierResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Формула сопоставимости:</b> тип 10% · технологии 20% · макс. расход воды 20% · площадь 15% · резервуар 15% · потребляемая мощность 7% · питание 5% · управление 5% · дистанционное управление 3%. Тип увлажнителя — критический фильтр: ультразвуковой, традиционный и паровой между собой не считаются аналогами. Технологии/функции участвуют с весом 20%. <b>Цена в подборе аналога не участвует.</b></div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='heat_gun'){
  const type=String(a.fuel_type||b.fuel_type||'');
  let keys=[],formula='';
  if(type==='electric'){
   keys=[
    ['fuel_type','Тип'],['power_w','Тепловая мощность'],['airflow_m3h','Производительность'],
    ['voltage_v','Напряжение'],['heater_type','Тип нагревательного элемента'],['control_type','Управление'],
    ['thermostat_type','Термостат'],['overheat_protection','Защита от перегрева'],['power_adjustment','Регулировка мощности'],
    ['temperature_adjustment','Регулировка температуры'],['fan_only_mode','Режим вентиляции']
   ];
   formula='Электрические: тип 10% · мощность 25% · производительность 15% · напряжение 15% · нагревательный элемент 10% · управление 5% · термостат 5% · защита 4% · регулировка мощности 5% · регулировка температуры 3% · вентиляция 3%. 220/230 В и 380/400 В между собой не аналоги.';
  }else if(type==='gas'){
   keys=[
    ['fuel_type','Тип'],['power_w','Тепловая мощность'],['airflow_m3h','Производительность'],
    ['fuel_consumption_kgh','Расход топлива'],['control_type','Управление'],['thermostat_type','Термостат'],
    ['overheat_protection','Защита от перегрева'],['power_adjustment','Регулировка мощности'],
    ['temperature_adjustment','Регулировка температуры'],['fan_only_mode','Режим вентиляции']
   ];
   formula='Газовые: тип 15% · мощность 30% · производительность 20% · расход топлива 10% · управление 5% · термостат 5% · защита 5% · регулировка мощности 5% · регулировка температуры 3% · вентиляция 2%.';
  }else{
   keys=[
    ['fuel_type','Тип'],['power_w','Тепловая мощность'],['airflow_m3h','Производительность'],
    ['heating_mode','Нагрев'],['fuel_consumption_kgh','Расход топлива'],['tank_l','Емкость бака'],
    ['voltage_v','Напряжение'],['control_type','Управление'],['thermostat_type','Термостат'],
    ['overheat_protection','Защита от перегрева'],['power_adjustment','Регулировка мощности'],
    ['temperature_adjustment','Регулировка температуры'],['fan_only_mode','Режим вентиляции']
   ];
   formula='Дизельные: тип 10% · мощность 24% · производительность 15% · прямой/непрямой нагрев 15% · расход топлива 10% · бак 8% · напряжение 5% · управление 3% · термостат 3% · защита 3% · регулировка мощности 2% · регулировка температуры 1% · вентиляция 1%. Прямой и непрямой нагрев между собой не аналоги.';
  }
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+heatGunValue(k,b[k])+'</td><td>'+heatGunValue(k,a[k])+'</td><td>'+E(heatGunResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>'+E(formula)+'</b> <b>Цена в подборе технического аналога не участвует.</b></div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='oil_radiator'){
  const keys=[
   ['device_type','Тип устройства'],
   ['sections_count','Количество секций'],
   ['power_w','Мощность обогрева'],
   ['power_adjustment','Регулировка мощности'],
   ['temperature_adjustment','Регулировка температуры'],
   ['control_type','Управление'],
   ['wheels_present','Колеса для перемещения'],
   ['thermostat_type','Термостат']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+oilRadiatorValue(k,b[k])+'</td><td>'+oilRadiatorValue(k,a[k])+'</td><td>'+E(oilRadiatorResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Формула сопоставимости:</b> тип устройства 15% · секции 25% · мощность 25% · регулировка мощности 10% · регулировка температуры 7% · управление 7% · колеса 4% · термостат 7%. <b>Цена в подборе аналога не участвует.</b></div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='fan_heater'){
  const keys=[
   ['device_type','Тип устройства'],
   ['heater_type','Нагревательный элемент'],
   ['power_w','Мощность обогрева'],
   ['power_adjustment','Регулировка мощности'],
   ['thermostat_type','Термостат'],
   ['control_type','Управление'],
   ['remote_control','Пульт ДУ'],
   ['fan_present','Встроенный вентилятор'],
   ['fan_only_mode','Обдув без нагрева'],
   ['indicator_light','Световой индикатор'],
   ['display_present','Дисплей']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+fanHeaterValue(k,b[k])+'</td><td>'+fanHeaterValue(k,a[k])+'</td><td>'+E(fanHeaterResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Формула сопоставимости:</b> тип устройства 12% · нагревательный элемент 18% · мощность 22% · регулировка мощности 10% · термостат 8% · управление 7% · пульт ДУ 5% · встроенный вентилятор 4% · обдув без нагрева 5% · световой индикатор 3% · дисплей 6%. <b>Цена в подборе аналога не участвует.</b></div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
















 if(r.profile_key==='concrete_mixer'){
  const keys=[
   ['drum_capacity_l','Объём барабана'],
   ['crown_material','Материал венца'],
   ['input_power_w','Мощность']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+concreteMixerValue(k,b[k])+'</td><td>'+concreteMixerValue(k,a[k])+'</td><td>'+E(concreteMixerResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Бетономешалки:</b> объём барабана 45% · материал венца 30% · мощность 25%. Объём считается паритетом при ±10%, мощность — при ±15%. Разный известный материал венца не получает прямой аналог. Чугун считается преимуществом относительно полиамида/пластика; сталь оценивается отдельно. Если характеристика на 21vek не указана, это <b>не считается проигрышем</b> — итог остаётся предварительным.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='borehole_pump'){
  const keys=[
   ['water_type','Тип воды'],
   ['operating_principle','Принцип действия'],
   ['max_head_m','Максимальный напор'],
   ['max_pumping_depth_m','Глубина откачки'],
   ['max_immersion_depth_m','Глубина погружения'],
   ['well_diameter_mm','Диаметр скважины'],
   ['flow_rate_lmin','Пропускная способность']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+boreholePumpValue(k,b[k])+'</td><td>'+boreholePumpValue(k,a[k])+'</td><td>'+E(boreholePumpResult(k,a[k],b[k]))+'</td></tr>').join('');
  const compatibilityClaim=x=>/тип воды|принцип действия|диаметр скважины/i.test(String(x||''));
  const adv=(r.advantages||[]).filter(x=>!compatibilityClaim(x));
  const bad=(r.disadvantages||[]).filter(x=>!compatibilityClaim(x));
  const ref='<div class="tm224-ref"><b>Скважинные насосы:</b> основа аналога — максимальный напор, производительность, глубина погружения и диаметр скважины. Глубина откачки не обязательна. Тип воды контролирует класс, принцип действия сильно уточняет аналог, когда известен у обоих. Подозрительный диаметр скважины вне здравого диапазона исключается из балла как аномалия источника.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+(adv.length?'<ul>'+adv.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+(bad.length?'<ul>'+bad.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='surface_pump'){
  const keys=[
   ['flow_rate_lmin','Пропускная способность'],
   ['input_power_w','Мощность'],
   ['max_head_m','Максимальный напор воды'],
   ['max_suction_depth_m','Глубина откачки'],
   ['water_type','Тип воды']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+surfacePumpValue(k,b[k])+'</td><td>'+surfacePumpValue(k,a[k])+'</td><td>'+E(surfacePumpResult(k,a[k],b[k]))+'</td></tr>').join('');
  const waterClaim=x=>/тип воды|чист.*вод|гряз.*вод|загряз.*вод/i.test(String(x||''));
  const adv=(r.advantages||[]).filter(x=>!waterClaim(x));
  const bad=(r.disadvantages||[]).filter(x=>!waterClaim(x));
  const ref='<div class="tm224-ref"><b>Поверхностные насосы:</b> сравниваются только 5 согласованных характеристик. Пропускная способность и мощность — паритет при разнице до ±10%; максимальный напор воды и глубина откачки — до ±1 м или ±10%. Тип воды сравнивается как характеристика совместимости и сам по себе не делает один насос сильнее другого. При неполных данных итог остаётся видимым и помечается как предварительный.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+(adv.length?'<ul>'+adv.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+(bad.length?'<ul>'+bad.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='sewage_station'){
  const keys=[
   ['flow_rate_lmin','Пропускная способность'],
   ['max_head_m','Максимальный напор'],
   ['filter_particle_mm','Размер фильтрующих частиц'],
   ['input_power_w','Мощность'],
   ['max_water_temp_c','Максимальная температура воды']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+sewageStationValue(k,b[k])+'</td><td>'+sewageStationValue(k,a[k])+'</td><td>'+E(sewageStationResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Канализационные станции:</b> станции принудительной канализации отделены от погружных WQ/фекальных насосов. Основные параметры — производительность, вертикальный напор, мощность и максимальная температура воды. Размер частиц — дополнительный параметр и не блокирует аналог. Если 21vek указывает горизонтальную дальность и вертикальный напор вместе, в расчёт берётся вертикальный напор.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='drainage_pump'){
  const keys=[
   ['flow_rate_lmin','Производительность'],
   ['input_power_w','Мощность'],
   ['max_head_m','Максимальный напор'],
   ['pump_body_material','Материал корпуса'],
   ['filter_particle_mm','Размер фильтрующих частиц']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+drainagePumpValue(k,b[k])+'</td><td>'+drainagePumpValue(k,a[k])+'</td><td>'+E(drainagePumpResult(k,a[k],b[k]))+'</td></tr>').join('');
  const materialClaim=x=>/материал корпуса|корпус (?:прочнее|конкурента)|прочн.*корпус/i.test(String(x||''));
  const drainageAdv=(r.advantages||[]).filter(x=>!materialClaim(x));
  const drainageBad=(r.disadvantages||[]).filter(x=>!materialClaim(x));
  const ref='<div class="tm224-ref"><b>Дренажные насосы:</b> производительность и мощность — паритет при разнице до ±10%; максимальный напор — до ±1 м или ±10%. Материал корпуса сравнивается как точная техническая характеристика: пластик, технополимер, нержавеющая сталь, чугун, алюминий и сталь не сводятся в один «металл». Для материала нет выдуманной шкалы «лучше/хуже»: различие влияет на подбор аналога, но само по себе не делает наш товар или конкурента сильнее. Больший допустимый размер фильтрующих частиц считается преимуществом. При отсутствии части характеристик итог «Мы сильнее / Паритет / Конкурент сильнее» сохраняется, а расчёт отмечается как предварительный.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+(drainageAdv.length?'<ul>'+drainageAdv.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+(drainageBad.length?'<ul>'+drainageBad.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='angle_grinder'){
  const source=angleGrinderSource(a.power_source||b.power_source);
  const keys=[
   ['power_source','Источник питания'],['motor_type','Тип двигателя'],
   ...(source==='аккумуляторная'?[['battery_capacity_ah','Емкость АКБ']]:[['input_power_w','Мощность']]),
   ['soft_start_present','Плавный пуск'],['speed_adjustment_present','Регулировка оборотов'],
   ['grinder_disc_diameter_mm','Диаметр диска']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+angleGrinderValue(k,b[k])+'</td><td>'+angleGrinderValue(k,a[k])+'</td><td>'+E(angleGrinderResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>УШМ / болгарки:</b> сетевые и аккумуляторные модели разделяются строго. Для сетевых мощность сравнивается с допуском ±150 Вт; для аккумуляторных емкость АКБ — ±0,5 А·ч. Тип двигателя нормализуется как щеточный/бесщеточный, бесщеточный считается преимуществом. Плавный пуск и регулировка оборотов — функциональные преимущества. Диаметр диска — строгий класс инструмента: допуск только ±2 мм; 115, 125, 150, 180 и 230 мм между собой не смешиваются. При отсутствии характеристики процент считается по доступным данным, а итог отмечается как «Недостаточно данных».</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='bench_grinder'){
  const keys=[
   ['motor_type','Тип двигателя'],['input_power_w','Мощность'],
   ['max_rpm','Скорость вращения'],['grinding_wheel_diameter_mm','Диаметр круга']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+benchGrinderValue(k,b[k])+'</td><td>'+benchGrinderValue(k,a[k])+'</td><td>'+E(benchGrinderResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Точильные станки:</b> асинхронный и индукционный двигатель считаются одним типом; тип двигателя учитывается в сопоставимости, но не является жёстким отсечением. Мощность — допуск ±50 Вт; скорость вращения — ±300 об/мин и сама по себе не считается преимуществом. Диаметр круга — допуск ±5 мм и используется как класс станка: если разница больше, товары не считаются прямыми аналогами. При отсутствии одной из характеристик процент считается по доступным данным, а итог отмечается как «Недостаточно данных».</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='miter_saw'){
  const keys=[
   ['input_power_w','Мощность'],['blade_diameter_mm','Диаметр диска'],['sliding_present','Наличие протяжки'],
   ['cut_depth_90_mm','Глубина реза под 90°'],['cut_depth_45_mm','Глубина реза под 45°'],['max_rpm','Скорость вращения']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+miterSawValue(k,b[k])+'</td><td>'+miterSawValue(k,a[k])+'</td><td>'+E(miterSawResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Торцовочные пилы:</b> мощность ±200 Вт; диаметр диска ±10 мм и используется как класс инструмента; наличие протяжки — строгий признак. Глубина реза под 90° и 45° — допуск ±5 мм, большая глубина за пределами допуска считается преимуществом. Скорость вращения — ±500 об/мин и сама по себе не считается преимуществом. Пилы с протяжкой и без протяжки, а также с дисками разных классов, не считаются прямыми аналогами. Если не подтверждена хотя бы одна согласованная характеристика, процент считается по доступным данным, а итог отмечается как «Недостаточно данных».</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='construction_heat_gun'){
  const keys=[
   ['airflow_lmin','Производительность'],['heating_time_sec','Время нагрева'],['input_power_w','Мощность']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+constructionHeatGunValue(k,b[k])+'</td><td>'+constructionHeatGunValue(k,a[k])+'</td><td>'+E(constructionHeatGunResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Термопистолеты / строительные фены:</b> на 21vek наши ТП-2000 относятся к категории строительных фенов, поэтому производительность считается как максимальный воздушный поток в л/мин. Полное совпадение: поток ±50 л/мин, время нагрева ±10 с, мощность ±150 Вт. Чем меньше время нагрева — тем лучше; больший воздушный поток и мощность учитываются как преимущество за пределами допуска. Если характеристика отсутствует, процент считается по подтвержденным данным, но итог отмечается как «Недостаточно данных».</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='construction_vacuum'){
  const keys=[
   ['input_power_w','Мощность'],['tank_capacity_l','Объем бака'],
   ['vacuum_cleaning_type','Тип уборки'],['vacuum_body_material','Материал корпуса']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+constructionVacuumValue(k,b[k])+'</td><td>'+constructionVacuumValue(k,a[k])+'</td><td>'+E(constructionVacuumResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Строительные пылесосы:</b> мощность сравнивается с допуском ±150 Вт, объем бака — ±5 л. Тип уборки нормализуется как сухая / влажная / сухая + влажная; комбинированная сухая + влажная считается функциональным преимуществом, но не отдельным классом. Материал корпуса нормализуется как пластик / металл / нержавеющая сталь; металл и нержавейка считаются конструктивным преимуществом над пластиком. Если не подтверждена хотя бы одна из четырех характеристик — вывод «сильнее/слабее» блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='reciprocating_saw'){
  const keys=[
   ['input_power_w','Мощность'],['motor_type','Тип двигателя'],
   ['cut_depth_wood_mm','Глубина пропила по дереву'],['cut_depth_metal_mm','Глубина пропила по металлу'],
   ['strokes_per_min','Число ходов в минуту']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+reciprocatingSawValue(k,b[k])+'</td><td>'+reciprocatingSawValue(k,a[k])+'</td><td>'+E(reciprocatingSawResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Сабельные пилы:</b> сетевые и аккумуляторные модели не смешиваются между собой. Мощность — допуск ±150 Вт; тип двигателя нормализуется как щеточный/бесщеточный, бесщеточный считается преимуществом. Глубина пропила по дереву — ±20 мм, по металлу — ±2 мм; за пределами допуска большая глубина считается преимуществом. Число ходов — ±300 ход/мин, но больше ходов само по себе не означает более сильную пилу. Если не подтверждена хотя бы одна согласованная характеристика или тип питания — вывод «сильнее/слабее» блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='planer'){
  const keys=[
   ['motor_type','Тип двигателя'],['max_rpm','Максимальные обороты'],
   ['planing_depth_mm','Глубина строгания'],['planing_width_mm','Ширина строгания']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+planerValue(k,b[k])+'</td><td>'+planerValue(k,a[k])+'</td><td>'+E(planerResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Рубанки:</b> обязательная база аналога — максимальные обороты, глубина и ширина строгания. Тип двигателя остаётся важным уточнением: если известен у обоих, он влияет на итог; если у конкурента не указан, хороший аналог больше не режется до 54%. Ширина строгания по-прежнему задаёт класс инструмента: при расхождении более ±2 мм прямой аналог блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='rotary_hammer'){
  const keys=[
   ['chuck_type','Тип патрона'],['input_power_w','Мощность'],
   ['impact_energy_j','Энергия удара'],['max_rpm','Максимальная скорость вращения']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+rotaryHammerValue(k,b[k])+'</td><td>'+rotaryHammerValue(k,a[k])+'</td><td>'+E(rotaryHammerResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Перфораторы:</b> тип патрона сравнивается строго: SDS-Plus, SDS-Max и другие системы не смешиваются между собой. По мощности полное совпадение — ±150 Вт; по энергии удара — ±0,5 Дж; по максимальной скорости вращения — ±150 об/мин. Более высокая энергия удара учитывается как силовое преимущество, а более высокие обороты сами по себе преимуществом не считаются. Если не подтверждена хотя бы одна из четырех согласованных характеристик — вывод «сильнее/слабее» блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }

 if(r.profile_key==='jigsaw'){
  const keys=[
   ['input_power_w','Мощность'],['cut_depth_wood_mm','Максимальная глубина пропила'],
   ['strokes_per_min','Количество ходов в минуту'],['motor_type','Щеточный/бесщеточный']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+jigsawValue(k,b[k])+'</td><td>'+jigsawValue(k,a[k])+'</td><td>'+E(jigsawResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Лобзики:</b> сетевые и аккумуляторные модели не смешиваются между собой. По мощности для сетевых полное совпадение — ±100 Вт. Максимальная глубина пропила берется именно по дереву и сравнивается с допуском ±10%; большая глубина считается преимуществом. Количество ходов в минуту — допуск ±10%, но больше ходов само по себе не означает лучший лобзик. Бесщеточный двигатель считается преимуществом над щеточным. Если не подтверждены глубина пропила по дереву или количество ходов, а для сетевого лобзика также мощность — вывод «сильнее/слабее» блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='paint_sprayer'){
  const keys=[
   ['input_power_w','Мощность'],['tank_position','Расположение бачка'],['pressure_bar','Давление']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+paintSprayerValue(k,b[k])+'</td><td>'+paintSprayerValue(k,a[k])+'</td><td>'+E(paintSprayerResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Краскопульты:</b> сравниваются электрические и аккумуляторные краскопульты. Пневматические модели, аэрографы и отдельные окрасочные станции исключаются из прямого рынка. По мощности полное совпадение — ±100 Вт. Давление приводится к барам: МПа и PSI автоматически пересчитываются, полное совпадение — ±10%; при большей разнице более высокое давление фиксируется как преимущество. Верхнее, нижнее и выносное расположение бачка считаются разными конструктивными вариантами, но само по себе не делает модель сильнее. Если не подтверждены мощность или давление — вывод «сильнее/слабее» блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='cordless_screwdriver'){
  const keys=[
   ['battery_capacity_ah','Емкость АКБ'],['motor_type','Щеточный/бесщеточный'],
   ['max_torque_nm','Крутящий момент'],['impact_present','Наличие удара'],
   ['battery_count','Количество АКБ в комплекте'],['case_present','Наличие кейса']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+screwdriverValue(k,b[k])+'</td><td>'+screwdriverValue(k,a[k])+'</td><td>'+E(screwdriverResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Шуруповерты:</b> в этом профиле сравниваются аккумуляторные шуруповерты и дрели-шуруповерты. Гайковерты, перфораторы, обычные дрели и отдельные ударные винтоверты исключаются. Емкость АКБ сравнивается с допуском ±15%, крутящий момент — ±10% и является главным силовым параметром. Бесщеточный двигатель считается преимуществом над щеточным. Наличие удара, количество АКБ и кейс учитываются как преимущества комплектации/функциональности. Значение 0 АКБ ставится только когда отсутствие аккумулятора прямо подтверждено. Если не подтверждены емкость АКБ или крутящий момент — вывод «сильнее/слабее» блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='impact_drill'){
  const keys=[
   ['input_power_w','Мощность'],['speed_count','Количество скоростей'],
   ['max_rpm','Максимальное число оборотов'],['impact_present','Наличие удара']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+impactDrillValue(k,b[k])+'</td><td>'+impactDrillValue(k,a[k])+'</td><td>'+E(impactDrillResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Ударные дрели:</b> сравниваются только ударные дрели; перфораторы, дрели-шуруповерты, дрели-миксеры и безударные дрели не считаются прямыми аналогами. По мощности полное совпадение — ±100 Вт. Количество скоростей сравнивается по фактическому числу; больше скоростей — функциональное преимущество, но не другой класс. Максимальные обороты — допуск ±10%, при этом больше оборотов само по себе не означает лучший инструмент. Наличие удара — жесткое условие. Если не подтверждены мощность, максимальные обороты или наличие удара — вывод «сильнее/слабее» блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='circular_saw'){
  const keys=[
   ['device_type','Тип'],['power_source','Тип питания'],['input_power_w','Потребляемая мощность'],
   ['cut_speed_adjustment','Регулировка скорости распила'],['max_rpm','Макс. обороты холостого хода'],
   ['cut_depth_90_mm','Глубина реза 90°'],['cut_depth_45_mm','Глубина реза 45°'],
   ['blade_diameter_mm','Диаметр пильного диска'],['arbor_diameter_mm','Диаметр посадочного гнезда'],
   ['tilt_angle_deg','Угол наклона диска'],['motor_type','Тип электродвигателя'],['battery_type','Тип аккумулятора'],
   ['battery_voltage_v','Напряжение аккумулятора'],['battery_capacity_ah','Емкость аккумулятора']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+circularSawValue(k,b[k])+'</td><td>'+circularSawValue(k,a[k])+'</td><td>'+E(circularSawResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Дисковые пилы:</b> обычные, погружные и мини-дисковые пилы разделяются по типу; сетевые и аккумуляторные не смешиваются. Диаметр диска задает класс: 160/165, 185/190 и 200/210 объединяются как соседние стандартные размеры, а существенно разные классы не сравниваются напрямую. Посадочное отверстие сравнивается строго. По потребляемой мощности допуск ±150 Вт; глубина реза 90° и 45° и обороты — ±10%; угол наклона — до ±5° считается сопоставимым. Для аккумуляторных напряжение сравнивается по классу, емкость АКБ — ±15%. Бесщеточный двигатель считается преимуществом. Если нет типа, питания, диаметра диска, посадки или глубины реза 90°, а для аккумуляторной еще и напряжения АКБ — вывод «сильнее/слабее» блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='impact_wrench'){
  const keys=[
   ['device_type','Тип'],['wrench_type','Тип гайковерта'],['power_source','Тип питания'],
   ['motor_type','Тип электродвигателя'],['input_power_w','Потребляемая мощность'],['reverse_present','Реверс'],
   ['operating_modes','Режимы'],['chuck_type','Тип патрона'],['drive_size_in','Посадочный квадрат/шестигранник'],
   ['rotation_adjustment','Регулировка вращения'],['max_rpm','Макс. скорость вращения'],['max_torque_nm','Макс. крутящий момент'],
   ['battery_type','Тип аккумулятора'],['battery_voltage_v','Напряжение аккумулятора'],
   ['battery_capacity_ah','Емкость аккумулятора'],['charging_time_min','Время зарядки']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+impactWrenchValue(k,b[k])+'</td><td>'+impactWrenchValue(k,a[k])+'</td><td>'+E(impactWrenchResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Гайковерты:</b> тип инструмента, ударный/безударный тип, питание и посадочный квадрат/шестигранник — жесткие границы класса. 1/4″, 3/8″, 1/2″, 3/4″ и 1″ сравниваются строго. Максимальный крутящий момент — ключевой параметр, прямое совпадение ±10%; скорость вращения и потребляемая мощность — ±10%, но больше оборотов само по себе не означает лучший инструмент. Для аккумуляторных 10,8/12 В и 18/20 В нормализуются по классу; емкость АКБ и время зарядки — ±15%. Бесщеточный двигатель считается преимуществом над щеточным. Если нет типа гайковерта, питания, посадки или максимального момента, а для аккумуляторного еще и напряжения АКБ — вывод «сильнее/слабее» блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='sprayer'){
  const keys=[
   ['device_type','Тип'],['application_area','Область применения'],['carry_type','Вид переноски'],
   ['voltage_v','Напряжение'],['flow_rate_lmin','Производительность'],['power_source','Тип питания'],
   ['battery_type','Тип аккумулятора'],['battery_capacity_ah','Емкость аккумулятора'],['tank_capacity_l','Объем емкости'],
   ['fuel_engine_type','Тип бензинового двигателя'],['fuel_power_w','Мощность'],['engine_cc','Объем двигателя'],
   ['fuel_tank_l','Объем топливного бака'],['spray_radius_m','Радиус опрыскивания']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+sprayerValue(k,b[k])+'</td><td>'+sprayerValue(k,a[k])+'</td><td>'+E(sprayerResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Опрыскиватели:</b> тип питания — жёсткий фильтр: ручные, аккумуляторные, сетевые и бензиновые между собой не смешиваются. У аккумуляторных напряжение сравнивается по классу АКБ; производительность, емкость аккумулятора, объем емкости и радиус — допуск ±15%. У бензиновых 2Т/4Т не считаются прямыми аналогами, мощность и объем двигателя — ±10%, топливный бак — ±15%. Разный вид переноски оставляет товар близким, но не прямым аналогом. Критические параметры зависят от типа питания; при их отсутствии вывод «сильнее/слабее» блокируется.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='battery_pruner'){
  const keys=[
   ['device_type','Тип'],['tool_type','Тип инструмента'],['voltage_v','Напряжение'],
   ['power_source','Тип питания'],['battery_type','Тип аккумулятора'],['battery_capacity_ah','Емкость аккумулятора'],
   ['knife_type','Тип ножа'],['blade_type','Тип лезвия'],['max_cut_diameter_mm','Максимальная толщина среза']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+batteryPrunerValue(k,b[k])+'</td><td>'+batteryPrunerValue(k,a[k])+'</td><td>'+E(batteryPrunerResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Аккумуляторные секаторы:</b> тип, тип инструмента и аккумуляторное питание должны совпадать. Напряжение сравнивается по классу АКБ: 18/20 В — один класс, 36/40 В — другой. Емкость аккумулятора — допуск ±15%; максимальная толщина среза — ключевой параметр с допуском ±10%. Тип ножа и тип лезвия сравниваются отдельно: различие не делает инструмент автоматически сильнее, но не дает прямое совпадение. Если нет типа инструмента, питания, напряжения или максимальной толщины среза — вывод «сильнее/слабее» блокируется как недостаточно данных.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='garden_shredder'){
  const keys=[
   ['device_type','Тип'],['processed_material','Перерабатываемый материал измельчителем'],['body_material','Материал корпуса'],
   ['cutting_mechanism','Режущий механизм'],['input_power_w','Входная мощность'],['voltage_v','Напряжение'],
   ['noise_db','Уровень шума'],['cutting_speed_rpm','Скорость резания'],['max_branch_diameter_mm','Максимальный диаметр веток'],
   ['engine_type','Тип двигателя'],['collector_capacity_l','Емкость бункера/травосборника'],
   ['feed_openings_count','Кол-во загрузочных отверстий'],['collector_present','Бункер/травосборник'],
   ['collector_type','Тип бункера/травосборника']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+gardenShredderValue(k,b[k])+'</td><td>'+gardenShredderValue(k,a[k])+'</td><td>'+E(gardenShredderResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Садовые измельчители:</b> тип устройства и тип двигателя/питания — жесткие фильтры; 220/230 В считается одним сетевым классом. Режущий механизм — ключевой параметр: разные механизмы не получают прямой аналог. Входная мощность, скорость резания и максимальный диаметр веток — допуск ±10%; уровень шума — сопоставим при разнице до 3 дБ; емкость бункера — ±15%. Количество загрузочных отверстий сравнивается точно. Основные параметры класса: режущий механизм + тип двигателя + максимальный диаметр веток + мощность. Если нет режущего механизма, типа двигателя, мощности или максимального диаметра веток — вывод «сильнее/слабее» блокируется как недостаточно данных.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='earth_auger'){
  const keys=[
   ['device_type','Тип'],['engine_type','Тип двигателя'],['fuel_power_w','Мощность топливного двигателя'],
   ['fuel_tank_l','Емкость топливного бака'],['rpm','Кол-во оборотов'],['engine_cc','Объем двигателя'],
   ['max_auger_diameter_mm','Макс. диаметр бура'],['shaft_diameter_mm','Диаметр посадочного отверстия']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+earthAugerValue(k,b[k])+'</td><td>'+earthAugerValue(k,a[k])+'</td><td>'+E(earthAugerResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Мотобуры:</b> тип и тип двигателя должны совпадать; посадочный диаметр сравнивается строго после нормализации (например, 1″ = 25,4 мм). Мощность, бак, обороты и максимальный диаметр бура — допуск ±10%; объем двигателя — ±5%. Основные параметры класса: мощность + объем двигателя + максимальный диаметр бура. Если нет типа двигателя, мощности, максимального диаметра бура или посадочного диаметра — вывод «сильнее/слабее» блокируется как недостаточно данных. Больше оборотов само по себе не означает лучший мотобур.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='leaf_blower'){
  const type=String(a.power_source||b.power_source||'');
  let keys=[],formula='';
  if(type==='fuel'){
   keys=[
    ['device_type','Тип'],['construction','Конструкция'],['air_speed_ms','Скорость воздушного потока'],['engine_type','Тип двигателя'],
    ['power_source','Тип питания'],['functions','Функции'],['airflow_m3h','Расход воздуха'],['noise_db','Уровень шума'],
    ['fuel_power_w','Мощность топливного двигателя'],['engine_cc','Рабочий объем двигателя'],['fuel_tank_l','Емкость топливного бака']
   ];
   formula='Бензиновые: тип 8% · конструкция 12% · скорость потока 14% · тип двигателя 7% · тип питания 10% · функции 8% · расход воздуха 15% · шум 4% · мощность ДВС 9% · объем двигателя 7% · бак 6%.';
  }else if(type==='battery'){
   keys=[
    ['device_type','Тип'],['construction','Конструкция'],['air_speed_ms','Скорость воздушного потока'],['engine_type','Тип двигателя'],
    ['power_source','Тип питания'],['battery_type','Тип аккумулятора'],['battery_capacity_ah','Емкость аккумулятора'],
    ['battery_voltage_v','Напряжение аккумулятора'],['rpm','Обороты двигателя'],['functions','Функции'],
    ['airflow_m3h','Расход воздуха'],['noise_db','Уровень шума'],['motor_power_w','Номинальная мощность двигателя']
   ];
   formula='Аккумуляторные: тип 8% · конструкция 10% · скорость потока 15% · тип двигателя 6% · тип питания 10% · тип АКБ 5% · емкость АКБ 7% · напряжение 12% · обороты 5% · функции 8% · расход воздуха 8% · шум 2% · мощность 4%. 18/20 В и 36/40 В считаются одним классом.';
  }else{
   keys=[
    ['device_type','Тип'],['construction','Конструкция'],['air_speed_ms','Скорость воздушного потока'],['engine_type','Тип двигателя'],
    ['power_source','Тип питания'],['rpm','Обороты двигателя'],['functions','Функции'],['airflow_m3h','Расход воздуха'],
    ['noise_db','Уровень шума'],['motor_power_w','Номинальная мощность двигателя']
   ];
   formula='Сетевые: тип 10% · конструкция 12% · скорость потока 18% · тип двигателя 7% · тип питания 12% · обороты 7% · функции 10% · расход воздуха 16% · шум 3% · мощность 5%.';
  }
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+leafBlowerValue(k,b[k])+'</td><td>'+leafBlowerValue(k,a[k])+'</td><td>'+E(leafBlowerResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>'+E(formula)+'</b> <b>Бензиновые, аккумуляторные и сетевые воздуходувки между собой не аналоги. Разная конструкция не может получить прямой аналог. Для потока, расхода, мощности, оборотов, АКБ и бака действуют согласованные допуски. Цена в подборе технического аналога не участвует.</b></div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='snow_blower'){
  const type=String(a.power_source||b.power_source||'');
  let keys=[],formula='';
  if(type==='fuel'){
   keys=[
    ['device_type','Тип'],['snow_blower_type','Тип снегоуборщика'],['clearing_width_cm','Ширина обработки'],
    ['intake_height_cm','Высота обработки'],['throw_distance_m','Максимальная дальность выброса'],['drive_type','Движитель'],
    ['operator_panel_control','Управление с панели оператора'],['gears','Количество передач'],['headlight','Фара'],
    ['motor_power_w','Мощность двигателя на топливе'],['engine_cc','Рабочий объем двигателя'],['tank_l','Емкость бака'],
    ['engine_start_type','Пуск двигателя'],['heated_handles','Подогрев ручек'],['clutch_type','Сцепление'],
    ['skid_height_adjustment','Регулировка высоты полозьев']
   ];
   formula='Бензиновые: тип 10% · тип снегоуборщика 10% · ширина 12% · высота 8% · дальность выброса 8% · движитель 10% · управление с панели 4% · передачи 8% · фара 3% · мощность ДВС 10% · объем двигателя 5% · бак 3% · пуск 3% · подогрев ручек 2% · сцепление 2% · полозья 2%.';
  }else if(type==='electric'){
   keys=[
    ['device_type','Тип'],['snow_blower_type','Тип снегоуборщика'],['power_source','Источник питания'],
    ['clearing_width_cm','Ширина обработки'],['intake_height_cm','Высота обработки'],['throw_distance_m','Максимальная дальность выброса'],
    ['drive_type','Движитель'],['motor_power_w','Мощность электродвигателя'],['operator_panel_control','Управление с панели оператора'],
    ['headlight','Фара'],['skid_height_adjustment','Регулировка высоты полозьев']
   ];
   formula='Электрические: тип 12% · тип снегоуборщика 10% · источник питания 10% · ширина 18% · высота 12% · дальность выброса 10% · движитель 8% · мощность электродвигателя 12% · управление с панели 3% · фара 2% · полозья 3%.';
  }else{
   keys=[
    ['device_type','Тип'],['snow_blower_type','Тип снегоуборщика'],['power_source','Источник питания'],
    ['battery_capacity_ah','Емкость аккумулятора'],['battery_voltage_v','Напряжение аккумулятора'],
    ['clearing_width_cm','Ширина обработки'],['intake_height_cm','Высота обработки'],['throw_distance_m','Максимальная дальность выброса'],
    ['drive_type','Движитель'],['operator_panel_control','Управление с панели оператора'],['headlight','Фара'],
    ['skid_height_adjustment','Регулировка высоты полозьев']
   ];
   formula='Аккумуляторные: тип 10% · тип снегоуборщика 8% · источник питания 8% · ширина 16% · высота 10% · дальность выброса 10% · движитель 7% · емкость АКБ 10% · напряжение АКБ 12% · управление с панели 3% · фара 2% · полозья 4%. 18/20 В и 36/40 В считаются одним классом.';
  }
  const body=keys.map(([k,n])=>{
   if(k==='engine_start_type'){
    return '<tr><td><b>'+E(n)+'</b></td><td>'+snowBlowerStartText(b)+'</td><td>'+snowBlowerStartText(a)+'</td><td>'+E(snowBlowerStartResult(a,b))+'</td></tr>';
   }
   return '<tr><td><b>'+E(n)+'</b></td><td>'+snowBlowerValue(k,b[k])+'</td><td>'+snowBlowerValue(k,a[k])+'</td><td>'+E(snowBlowerResult(k,a[k],b[k]))+'</td></tr>';
  }).join('');
  const missingStart=a?.engine_start_type&&!b?.engine_start_type
   ?'<div class="tm224-market-note"><b>Важно:</b> у нашего товара подтверждён тип запуска, а у конкурента 21vek его не указал. Отсутствие данных не считается отсутствием функции, поэтому вывод «конкурент сильнее» только из-за цены блокируется.</div>'
   :'';
  const ref='<div class="tm224-ref"><b>'+E(formula)+'</b> <b>Бензиновые, сетевые и аккумуляторные между собой не аналоги. Для ширины/высоты/дальности и мощности действуют согласованные допуски. Цена в подборе технического аналога не участвует.</b></div>'+missingStart;
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='chainsaw_electric'){
  const keys=[
   ['device_type','Тип'],
   ['purpose','Назначение'],
   ['power_supply','Тип питания электропилы'],
   ['bar_length_cm','Длина шины'],
   ['power_w','Мощность'],
   ['chain_brake','Тормоз цепи'],
   ['tool_free_tension','Быстрое натяжение цепи'],
   ['auto_chain_lubrication','Автоматическая смазка цепи'],
   ['motor_position','Расположение двигателя']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+electricChainsawValue(k,b[k])+'</td><td>'+electricChainsawValue(k,a[k])+'</td><td>'+E(electricChainsawResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Формула сопоставимости электропил:</b> тип 10% · назначение 10% · тип питания 20% · длина шины 20% · мощность 18% · тормоз цепи 7% · быстрое натяжение 5% · автоматическая смазка 5% · расположение двигателя 5%. <b>Сетевая и аккумуляторная пила между собой не аналоги. Цена в подборе аналога не участвует.</b></div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 if(r.profile_key==='chainsaw_gas'){
  const keys=[['engine_cc','Объём двигателя'],['power_w','Мощность']];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+chainsawValue(k,b[k])+'</td><td>'+chainsawValue(k,a[k])+'</td><td>'+E(chainsawResult(k,a[k],b[k]))+'</td></tr>').join('');
  const marketNote=r.is_main_competitor===false
   ?'<div class="tm224-market-note"><b>Рыночный ориентир.</b> Товар остаётся в полном списке и сравнивается технически, но не участвует в основном выводе «мы сильнее / конкурент сильнее».</div>'
   :'';
  const rec=r.is_main_competitor===false
   ?'Контролировать позицию, цену и характеристики как ориентир рынка. Основные конкурентные действия строить по прямым конкурентам.'
   :(r.recommendation||r.gap_reason||'—');
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'
   +'<div class="tm224-ref"><b>Техническая сопоставимость бензопил:</b> только объём двигателя 50% + мощность 50%. Остальные характеристики на процент не влияют.</div>'
   +marketNote
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(rec)+'</div></details>';
 }
 if(r.profile_key==='infrared_heater'){
  const keys=[
   ['energy_type','Тип устройства / источник энергии'],
   ['heater_type','Нагревательный элемент'],
   ['power_w','Мощность обогрева'],
   ['installation_type','Способ установки / монтаж'],
   ['power_adjustment','Регулировка мощности'],
   ['thermostat_type','Термостат'],
   ['display_present','Дисплей'],
   ['temperature_adjustment','Регулировка температуры'],
   ['control_type','Управление'],
   ['voltage_v','Напряжение']
  ];
  const body=keys.map(([k,n])=>'<tr><td><b>'+E(n)+'</b></td><td>'+infraredValue(k,b[k])+'</td><td>'+infraredValue(k,a[k])+'</td><td>'+E(infraredResult(k,a[k],b[k]))+'</td></tr>').join('');
  const ref='<div class="tm224-ref"><b>Не участвуют в проценте:</b> площадь обогрева и вес. Газовые и электрические инфракрасные обогреватели между собой не сопоставляются.</div>';
  return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
   +'<div class="tm224-conv-table"><table><thead><tr><th>Характеристика</th><th>Конкурент</th><th>Наш товар</th><th>Результат</th></tr></thead><tbody>'+body+'</tbody></table></div>'+ref
   +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
   +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
   +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
   +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
 }
 const keys=[...new Set([...Object.keys(a),...Object.keys(b)])];
 return '<details class="tm224-details"><summary>Характеристики и аргументы</summary>'
  +'<div class="tm224-compare"><div><b>Наш товар</b>'+keys.map(k=>specLine(k,a[k])).filter(Boolean).join('')+'</div>'
  +'<div><b>Конкурент</b>'+keys.map(k=>specLine(k,b[k])).filter(Boolean).join('')+'</div></div>'
  +competitorPositionHistoryBlock(r)+listingHistoryBlock(l)
  +'<div class="tm224-ab"><div><b>Наши подтверждённые преимущества</b>'+((r.advantages||[]).length?'<ul>'+(r.advantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div>'
  +'<div><b>Где конкурент сильнее</b>'+((r.disadvantages||[]).length?'<ul>'+(r.disadvantages||[]).map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':'<span>—</span>')+'</div></div>'
  +'<div class="tm224-rec"><b>Что делать:</b> '+E(r.recommendation||r.gap_reason||'—')+'</div></details>';
}

function detailKey(scope,product){return String(scope||'')+'|'+String(product||'')}
async function loadCompetitorDetail(scope,product,force=false){
 const key=detailKey(scope,product);
 if(!force&&detailCache.has(key))return detailCache.get(key);
 if(detailFlights.has(key))return detailFlights.get(key);
 const p=rpc('triovist_market_competitor_detail_v236306',{p_scope_key:String(scope||''),p_product_key:String(product||'')})
  .then(data=>{detailCache.set(key,data||{});return data||{}})
  .finally(()=>detailFlights.delete(key));
 detailFlights.set(key,p);return p;
}
function lazyDetails(r){
 return '<details class="tm224-details" data-tm224-detail data-scope="'+E(r.scope_key||'')+'" data-product="'+E(r.product_key||'')+'"><summary>Характеристики и аргументы</summary><div data-detail-body class="tm224-note" style="padding:8px 0">Откройте — характеристики загрузятся отдельно.</div></details>';
}
function positionHistoryTextLegacy(r){
 const x7=N(r.position_7d),x30=N(r.position_30d),xs=[];
 if(x7!=null)xs.push('7д: #'+x7);
 if(x30!=null)xs.push('30д: #'+x30);
 return xs.length?'было '+xs.join(' · '):'история позиции накапливается';
}
function positionHistoryText(r){return positionMovementText(r)}
function competitorPriceTrend(r,days){
 const d=[3,7,10,14,20,30].includes(Number(days))?Number(days):7;
 const current=N(r.competitor_price),past=N(r['price_'+d+'d']);
 if(current==null||current<=0||past==null||past<=0)return{kind:'no_history',className:'',delta:null,pct:null,past,text:'нет истории цены за '+d+'д'};
 const delta=current-past;
 if(Math.abs(delta)<0.005)return{kind:'stable',className:'warn',delta:0,pct:0,past,text:'→ без изменений за '+d+'д · было '+money(past)};
 const p=delta/past*100;
 if(delta<0)return{kind:'down',className:'bad',delta,pct:p,past,text:'↓ снизил на '+money(Math.abs(delta))+' ('+pct(p)+') за '+d+'д · было '+money(past)};
 return{kind:'up',className:'good',delta,pct:p,past,text:'↑ поднял на '+money(Math.abs(delta))+' ('+pct(p)+') за '+d+'д · было '+money(past)};
}
function productLink(name,rawUrl){
 let url=null;
 try{
  const parsed=new URL(rawUrl);
  if(parsed.protocol==='https:'&&['21vek.by','www.21vek.by'].includes(parsed.hostname)&&!parsed.username&&!parsed.password)url=parsed.href;
 }catch{}
 return url?'<a class="tm224-product-link" target="_blank" rel="noopener noreferrer" href="'+E(url)+'">'+E(name)+'</a>':E(name);
}
function mrcMovement(r){
 const delta=N(r.mrc_delta_pct);
 if(!(N(r.our_price)>0)||!(N(r.mrc_byn)>0)||delta==null||Math.abs(delta)<0.05)return '';
 return (delta<0?'Ниже МРЦ на ':'Выше МРЦ на ')+pct(Math.abs(delta)).replace('+','');
}
function cardFacts(r,l,days,priceDays,open){
 const w=r.__positionWatch,fresh=freshnessInfo(r),pt=competitorPriceTrend(r,priceDays);
 const page=w?.page_no??r.page_no;
 const past=listingPastPos(l);
 const marketDelta=N(r.price_delta_pct);
 const mrcSource=N(r.mrc_byn)>0
  ?[r.mrc_source_file,r.mrc_effective_date&&'действует с '+r.mrc_effective_date].filter(Boolean).join(' · ')
  :'В действующем файле МРЦ РБ нет цены для этого артикула';
 const fields=[
  ['Проверка конкурента',fresh.text],
  ['Позиция конкурента',[page!=null&&'Страница '+page,positionHistoryText(r)].filter(Boolean).join(' · ')],
  ['Цена конкурента',pt.text],
  ...(r.our_sku?[
   ['Наш листинг',listingTrendText(l,days)+(past?' · было '+past:'')],
   ['Источник МРЦ',mrcSource],
   ['Наша цена',N(r.our_price)>0?'':'Цена отсутствует в снимке нашего товара на 21vek'],
   ['Цена к конкуренту',marketDelta!=null&&N(r.our_price)>0&&N(r.competitor_price)>0?pct(marketDelta):'']
  ]:[])
 ];
 if(r.data_incomplete)fields.push(['Сопоставимость','Часть характеристик не подтверждена']);
 return '<details class="tm224-facts" data-tm224-facts data-card="'+E(detailKey(r.scope_key,r.product_key))+'"'+(open?' open':'')+'>'+
  '<summary aria-label="Подробности проверки, листинга и цен"><span aria-hidden="true">✱</span> Подробности</summary>'+
  '<dl>'+fields.filter(([,value])=>value).map(([label,value])=>'<div><dt>'+E(label)+'</dt><dd>'+E(value)+'</dd></div>').join('')+'</dl>'+(r.__detailLoaded?details(r,l):lazyDetails(r))+'</details>';
}
function rowHtml(r,ownMap,days,priceDays,openFacts=false,snapshotRank=null){
 const state=analysisState(r),gap=state==='confirmed_gap',incomplete=state==='insufficient_data',alternative=state==='conditional_alternative',noOwn=!r?.our_sku;
 const [sl,sc]=rowStatus(r),pt=competitorPriceTrend(r,priceDays);
 const liveRank=competitorRank(r),differs=snapshotRank!==null&&livePosition(r)!==snapshotRank;
 const rank=differs?{rank:'№'+snapshotRank}:liveRank;
 const latest=differs&&r.__positionWatch?'<span>Мониторинг '+E(dt(r.__positionWatch.observed_at))+'</span>'+rankHtml(liveRank):'';
 const lp=(gap||noOwn)?null:ownMap.get(listingKey(r.scope_key,r.our_sku));
 const mrc=mrcMovement(r);
 const verdict=r.is_main_competitor===false?sl:
  state==='analog_found'&&r.status==='ours_stronger'?'↑ Мы сильнее':
  state==='analog_found'&&r.status==='competitor_stronger'?'↓ Конкурент сильнее':sl;
 return '<div class="tm224-row '+(gap?'gap':incomplete?'incomplete':'')+'" data-tm224-product="'+E(r.product_key||'')+'"><div class="tm224-main">'
  +'<div><small>Позиция 21vek</small>'+rankHtml(rank)+latest+'</div>'
  +'<div><small>Конкурент</small><b>'+E(r.brand||'—')+'</b>'+competitorBadge(r)+'<span>'+productLink(r.model||r.brand||'—',r.product_url)+'</span></div>'
  +(gap?'<div class="tm224-gapbox"><small>Наша матрица</small><b>⚠ Подтверждённый пробел ассортимента</b><span>лучшее совпадение '+pct(r.best_similarity).replace('+','')+'</span></div>'
    :noOwn?('<div class="tm224-gapbox"><small>Наша матрица</small><b>'+E(analysisStateLabel(r)[0])+'</b></div>')
    :'<div><small>Наш SKU и листинг</small><b>'+E(r.our_sku)+'</b><span>'+productLink(r.our_product_name||r.our_sku,r.our_product_url||lp?.product_url)+'</span>'+listingInline(lp)+'</div>')
  +'<div><small>Цена конкурента</small><b>'+money(r.competitor_price)+'</b>'+
   (pt.kind==='up'||pt.kind==='down'?'<span class="'+E(pt.className)+'">'+(pt.kind==='up'?'↑ ':'↓ ')+pct(Math.abs(pt.pct)).replace('+','')+'</span>':'')+'</div>'
  +((gap||noOwn)?'':('<div><small>Наша цена / МРЦ</small><b>'+(N(r.our_price)>0?money(r.our_price):'—')+'</b><span>МРЦ '+(N(r.mrc_byn)>0?money(r.mrc_byn):'нет в файле')+'</span>'+
   (mrc?'<span class="'+(N(r.mrc_delta_pct)<0?'bad':'good')+'">'+E(mrc)+'</span>':'')+'</div>'+
   '<div><small>Сопоставимость</small><b>'+pct(r.similarity_score).replace('+','')+'</b><span>'+E(r.data_incomplete?'по доступным данным':gradeLabel(r.analog_grade))+'</span></div>'+
   '<div><small>Итог</small><b class="'+sc+'">'+E(verdict)+'</b></div>'))
  +'</div>'+(alternative&&r.recommendation?'<p class="tm224-match-reason">'+E(r.recommendation)+'</p>':'')+cardFacts(r,lp,days,priceDays,openFacts)+'</div>';
}
const REVIEW_PROFILES={
 humidifier:{value:humidifierValue,fields:[
  ['device_type','Тип увлажнителя'],['area_m2','Площадь'],['output_mlh','Расход воды'],['tank_l','Объём бака']]},
 rotary_hammer:{value:rotaryHammerValue,fields:[
  ['chuck_type','Тип патрона'],['input_power_w','Мощность'],['impact_energy_j','Энергия удара'],['max_rpm','Макс. обороты']]},
 construction_heat_gun:{value:constructionHeatGunValue,fields:[
  ['input_power_w','Мощность'],['airflow_lmin','Воздушный поток'],['heating_time_sec','Время нагрева']]}
};
function reviewPosition(r){
 const n=N(r.snapshotPosition);
 return n>0?n:null;
}
function reviewOrder(rows){
 return [...rows].sort((a,b)=>(reviewPosition(a)??Infinity)-(reviewPosition(b)??Infinity));
}
function reviewDecision(r){
 return analysisState(r)==='confirmed_gap'
  ?'Сверьте характеристики с нашей матрицей. Если подходящего SKU действительно нет, зафиксируйте модель и предложите её к рассмотрению.'
  :'Уточните недостающие параметры по карточке 21vek или паспорту модели и приложите источник. Затем вернитесь к сравнению.';
}
function reviewModel(r){return String(r.model||r.brand||'Товар конкурента')}
function reviewRankAndPrice(r){
 return [reviewPosition(r)?'№'+reviewPosition(r)+' в выдаче на момент снимка':'Позиция в снимке неизвестна',
  N(r.snapshotPrice)>0?money(r.snapshotPrice):'Цена в снимке неизвестна'].join(' · ');
}
function reviewFields(r){
 const profile=REVIEW_PROFILES[r.profile_key];
 if(!profile)return '';
 const ours=r.our_specs||{},market=r.competitor_specs||{};
 const cell=(data,key)=>data[key]==null||data[key]===''?'Уточнить':profile.value(key,data[key]);
 return '<div class="tm224-conv-table"><table><thead><tr><th scope="col">Параметр</th><th scope="col">Конкурент</th>'+
  (r.our_sku?'<th scope="col">Наш кандидат</th>':'')+'</tr></thead><tbody>'+
  profile.fields.map(([key,label])=>'<tr><th scope="row">'+E(label)+'</th><td>'+cell(market,key)+'</td>'+
   (r.our_sku?'<td>'+cell(ours,key)+'</td>':'')+'</tr>').join('')+'</tbody></table></div>';
}
function reviewEvidence(r,l){
 const summary=reviewFields(r);
 const full=details(r,l).replace('<summary>Характеристики и аргументы</summary>','<summary>Полное сравнение и источники</summary>');
 return (summary||'<p class="tm224-note">Параметры для сверки доступны в полном сравнении.</p>')+
  '<p>'+E(reviewDecision(r))+'</p>'+
  '<div class="tm224-actions"><button type="button" class="tr14-refresh" data-tm224-copy>Скопировать для проверки</button>'+
  '<span class="tm224-note" data-tm224-copy-status role="status"></span></div>'+full;
}
function reviewDetails(r,l,open){
 return '<details class="tm224-details" data-tm224-review-detail'+(r.__detailLoaded?'':' data-tm224-detail')+
  ' data-scope="'+E(r.scope_key)+'" data-product="'+E(r.product_key)+'"'+(open?' open':'')+'><summary>Что сверить по товару</summary>'+
  '<div class="tm224-review-evidence" data-detail-body>'+(r.__detailLoaded?reviewEvidence(r,l):'<p role="status">Загружаю характеристики…</p>')+'</div></details>';
}
function priorityReviewRow(r,listing,open){
 const l=r.our_sku?listing.get(listingKey(r.scope_key,r.our_sku)):null;
 return '<article class="tm224-row tm224-review-row" data-tm224-product="'+E(r.product_key||'')+'">'+
  '<div class="tm224-review-product"><div><b>'+E(reviewModel(r))+'</b>'+
  '<div class="tm224-note">Позиция 21vek</div>'+rankHtml(competitorRank(r))+
  '<div class="tm224-note">'+E(reviewRankAndPrice(r))+'</div>'+
  '<div class="tm224-note">'+(r.our_sku?'Наш кандидат · '+E(r.our_sku)+' '+E(r.our_product_name||''):'Наш кандидат в снимке не указан')+'</div>'+
  (r.our_sku?listingInline(l):'')+
  '</div>'+(r.product_url?'<a href="'+E(r.product_url)+'" target="_blank" rel="noopener">Карточка на 21vek</a>':'')+'</div>'+
  reviewDetails(r,l,open)+'</article>';
}
function reviewText(r,subgroup){
 return [
  'Подгруппа · '+subgroup,
  'Товар конкурента · '+reviewModel(r),
  reviewRankAndPrice(r),
  r.our_sku?'Наш кандидат · '+r.our_sku+' '+(r.our_product_name||''):'',
  r.product_url||'',
  reviewDecision(r)
 ].filter(Boolean).join('\n');
}
function css(){
 if(document.getElementById('tm224-css'))return;
 const s=document.createElement('style');s.id='tm224-css';s.textContent=`
 .tm224-workspace{display:grid;gap:14px;color:var(--text);min-width:0}
 .tm224-workspace *{box-sizing:border-box}
 .tm224-head,.tm224-heading,.tm224-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
 .tm224-head{justify-content:space-between;gap:12px}
 .tm224-heading{position:relative}
 .tm224-heading h2{margin:0;font-size:25px;font-weight:700;line-height:1.2;letter-spacing:-.6px}
 .tm224-heading h3,.tm225 h3{margin:0;font-size:16px;font-weight:650}
 .tm224-note{font-size:14px;color:var(--sub);line-height:1.5}
 .tm224-help{display:inline-flex;flex:none}
 .tm224-help button{width:32px;height:32px;border:1px solid var(--border);border-radius:8px;color:var(--a);background:var(--card);font:inherit;font-weight:700;cursor:pointer}
 .tm224-tip{display:none;pointer-events:none;position:absolute;top:calc(100% + 5px);left:0;z-index:8;width:min(440px,calc(100vw - 64px));padding:10px 12px;border:1px solid var(--border);border-radius:9px;background:var(--card);color:var(--text);font-size:14px;line-height:1.5;box-shadow:0 6px 18px #17212f1a}
 .tm224-tip>span{display:block;margin:5px 0}
 .tm224-help:is(:hover,:focus-within) .tm224-tip{display:block}
 .tm224-workspace :is(button,summary,select,input):focus-visible{outline:2px solid var(--a);outline-offset:2px}
 .tm224-kpi{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px}
 .tm224-match-reason{margin:0;padding:0 12px 10px;color:var(--sub);font-size:13px}
 .tm224-kpi>div,.tm224-results,.tm224-disclosure,.tm225{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:13px 14px;min-width:0}
 .tm224-kpi span{font-size:14px;color:var(--sub);display:block}
 .tm224-kpi b{font-size:clamp(20px,2vw,28px);display:block;margin-top:4px;font-variant-numeric:tabular-nums}
 .tm224-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:8px}
 .tm224-disclosure>.tm224-filters{margin-top:10px}
 .tm224-filter-actions{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:start}
 .tm224-filter-actions [data-tm224-extra]{grid-column:1;grid-row:1}
 .tm224-filter-actions [data-f-reset]{grid-column:2;grid-row:1}
 .tm224-filter-chips{display:flex;flex-wrap:wrap;gap:8px}
 .tm224-filter-chips[hidden]{display:none}
 .tm224-filter-chips button{border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--a);font:inherit;font-size:13px;padding:5px 10px;min-height:36px;cursor:pointer}
 .tm224-filter-chips button span{margin-left:4px;font-weight:700}
 .tm224-filters :is(select,input:not([type=checkbox])){min-width:0;min-height:44px;border:1px solid var(--border);border-radius:8px;padding:8px 10px;background:var(--card);color:var(--text);font:inherit;font-size:14px}
 .tm224-toggles{display:flex;align-items:center;gap:12px;flex-wrap:wrap;grid-column:1/-1;font-size:14px}
 .tm224-toggles label{display:flex;gap:5px;align-items:center}
 .tm224-disclosure>summary,.tm224-details summary{color:var(--a);cursor:pointer;font-size:15px;font-weight:650}
 .tm224-results{scroll-margin-top:70px}
 .tm224-results [data-tm224-rows]{min-width:0;margin-top:10px}
 .tm224-review-note{margin:10px 0;background:var(--bg);border-radius:8px;padding:10px 12px;color:var(--text);font-size:14px;line-height:1.45}
 .tm224-review-note p{margin:5px 0}
 .tm224-review-evidence{font-size:14px;line-height:1.45}
 .tm224-review-evidence>textarea{display:block;width:100%;margin:8px 0}
 .tm224-review-evidence .tm224-actions{margin-bottom:8px}
 .tm224-review-evidence tr th[scope=row]{background:var(--card);font-weight:600}
 .tm224-review-note[hidden]{display:none}
 .tm224-workspace .tm224-review-back{margin-left:auto}
 .tm224-review-back[hidden]{display:none!important}
 .tm224-review-product{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px 14px;padding:11px}
 .tm224-review-product a{font-size:14px;color:var(--a)}
 .tm224-review-row{scroll-margin-top:70px}
 .tm225>details>summary{cursor:pointer;color:var(--a);font-size:15px;font-weight:650}
 [data-f-scope-hint]{grid-column:1/-1;font-size:13px;color:var(--sub)}
 [data-f-scope-hint]:empty{display:none}
 [data-tm224-active-filters]{color:var(--sub);font-size:13px}
 .tm224-scope{border:1px solid #dbe4ee;border-radius:12px;padding:10px;margin:10px 0;background:#fbfdff}.tm224-scope-head{display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap}.tm224-scope-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.tm224-scope-actions button{min-height:34px}.tm224-brands{display:flex;gap:6px;flex-wrap:wrap;margin-top:7px}.tm224-brand{font-size:10px;padding:5px 7px;border-radius:99px;background:#fff;border:1px solid #dbe4ee}.tm224-brand b{color:#0c447c}
 .tm224-row{border:1px solid #e5e7eb;border-radius:12px;margin:9px 0;background:#fff;overflow:hidden}.tm224-row.gap{border-color:#fbbf24;background:#fffdf5}.tm224-row.incomplete{border-color:#fdba74;background:#fffaf5}.tm224-sku-group{border:1px solid #dbe4ee;border-radius:12px;margin:10px 0;background:#fff;overflow:hidden}.tm224-sku-group.gap{border-color:#fbbf24;background:#fffdf5}.tm224-sku-group.incomplete{border-color:#fdba74;background:#fffaf5}.tm224-sku-head{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;padding:11px;background:#f8fafc;border-bottom:1px solid #e5e7eb;flex-wrap:wrap}.tm224-sku-head b{font-size:13px}.tm224-sku-head span{display:block;font-size:10px;color:#64748b;margin-top:3px}.tm224-sku-list{padding:4px 11px}.tm224-sku-competitor{display:grid;grid-template-columns:70px minmax(180px,1.6fr) 120px 120px 140px minmax(150px,1fr);gap:8px;padding:9px 0;border-bottom:1px solid #eef2f7;align-items:start}.tm224-sku-competitor:last-child{border-bottom:0}.tm224-sku-competitor small{display:block;color:#64748b;font-size:8px;text-transform:uppercase}.tm224-sku-competitor b,.tm224-sku-competitor span{display:block;font-size:10px}.tm224-sku-competitor a{font-size:9px;color:#185fa5;text-decoration:none}.tm224-main{display:grid;grid-template-columns:85px minmax(220px,1.8fr) 150px minmax(220px,1.6fr) 165px 130px 145px;gap:9px;padding:11px;align-items:start}.tm224-main small{display:block;color:#64748b;font-size:8px;text-transform:uppercase;margin-bottom:3px}.tm224-main b{display:block;font-size:11px}.tm224-main span{display:block;font-size:9px;color:#64748b;margin-top:3px}.tm224-main a{font-size:10px;color:#185fa5;text-decoration:none;display:inline-block;margin-top:4px}.tm224-gapbox{grid-column:4/8}
 .tm224-details{border-top:1px solid #e5e7eb;background:#fbfdff;padding:7px 11px}.tm224-details summary{cursor:pointer;font-size:10px;font-weight:800;color:#0c447c}.tm224-fresh{font-weight:800!important}.tm224-fresh.fresh{color:#166534!important}.tm224-fresh.aging{color:#92400e!important}.tm224-fresh.stale{color:#b91c1c!important}.tm224-comp-pos-history{margin-top:8px;padding:8px;border:1px solid #bfdbfe;background:#eff6ff;border-radius:8px;font-size:10px}.tm224-comp-pos-summary{margin:5px 0;color:#334155}.tm224-comp-pos-points{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}.tm224-comp-pos-points span{padding:4px 6px;border:1px solid #dbe4ee;border-radius:999px;background:#fff}.tm224-compare,.tm224-ab{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:8px}.tm224-compare>div,.tm224-ab>div{border:1px solid #e5e7eb;background:#fff;border-radius:8px;padding:8px}.tm224-compare span{display:block;font-size:10px;margin:2px 0}.tm224-ab{font-size:10px}.tm224-ab ul{margin:5px 0 0 16px}.tm224-conv-table{overflow:auto;margin-top:8px}.tm224-conv-table table{width:100%;border-collapse:collapse;background:#fff;font-size:10px}.tm224-conv-table th,.tm224-conv-table td{padding:7px;border:1px solid #e5e7eb;text-align:left;vertical-align:top}.tm224-conv-table th{background:#f8fafc}.tm224-ref{margin-top:7px;padding:7px 8px;border-radius:8px;background:#fff7ed;border:1px solid #fed7aa;font-size:10px}.tm224-own-pos{margin-top:5px!important;color:#0c447c!important}.tm224-listing-history{margin-top:8px;padding:8px;border:1px solid #dbeafe;background:#f8fbff;border-radius:8px;font-size:10px}.tm224-listing-history>div{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}.tm224-listing-history span{padding:4px 6px;border:1px solid #dbe4ee;border-radius:999px;background:#fff}.tm224-own-summary{font-size:10px;margin-top:6px;color:#334155}.tm224-main-badge,.tm224-market-badge{display:inline-block!important;width:max-content;padding:2px 6px;border-radius:999px;font-size:8px!important;font-weight:800;margin-top:4px!important}.tm224-main-badge{background:#fef3c7;color:#92400e!important;border:1px solid #fcd34d}.tm224-market-badge{background:#f1f5f9;color:#475569!important;border:1px solid #cbd5e1}.tm224-market-note{margin-top:7px;padding:7px 8px;border-radius:8px;background:#f8fafc;border:1px solid #cbd5e1;font-size:10px;color:#475569}.tm224-rec{margin-top:8px;padding:8px;border-radius:8px;background:#eff6ff;border:1px solid #bfdbfe;font-size:10px}.tm224-empty{padding:18px;border:1px dashed #cbd5e1;border-radius:10px;color:#64748b;text-align:center}
 .tm224-workspace .good{color:var(--g)!important}
 .tm224-workspace .warn{color:var(--am)!important}
 .tm224-workspace .bad{color:var(--r)!important}
 .tm224-workspace :is(.tm224-scope,.tm224-sku-head,.tm224-details,.tm224-market-note){background:var(--bg);border-color:var(--border)}
 .tm224-workspace :is(.tm224-main,.tm224-sku-competitor)>div{min-width:0;overflow-wrap:anywhere}
 .tm224-workspace :is(.tm224-main,.tm224-sku-competitor) small{font-size:12px;text-transform:none;color:var(--sub)}
 .tm224-workspace :is(.tm224-main,.tm224-sku-competitor) b,.tm224-workspace .tm224-sku-head b{font-size:15px}
 .tm224-workspace :is(.tm224-main,.tm224-sku-competitor) span,.tm224-workspace .tm224-sku-head span{font-size:13px;color:var(--sub)}
 .tm224-workspace :is(.tm224-main,.tm224-sku-competitor) a{font-size:13px;color:var(--a)}
 .tm224-workspace .tm224-ranked-gap{padding:9px 11px;color:var(--sub);font-size:13px}
 .tm224-workspace :is(.tm224-brand,.tm224-own-summary,.tm224-comp-pos-history,.tm224-compare span,.tm224-ab,.tm224-conv-table table,.tm224-ref,.tm224-rec,.tm224-listing-history,.tm224-market-note){font-size:13px}
 .tm224-workspace .tm224-details summary{font-size:14px;color:var(--a);font-weight:650}
 .tm224-workspace .tm224-main-badge,.tm224-workspace .tm224-market-badge{font-size:11px!important;max-width:100%}
 .tm224-main{grid-template-columns:minmax(110px,.9fr) minmax(150px,1.2fr) minmax(170px,1.3fr) minmax(125px,1fr) repeat(3,minmax(110px,1fr))}
 .tm224-sku-competitor{grid-template-columns:minmax(105px,.8fr) minmax(150px,1.3fr) repeat(4,minmax(120px,1fr))}
 .tm224-workspace .tm224-rank{line-height:1.35;color:var(--text)}
 .tm224-workspace .tm224-rank b,.tm224-workspace .tm224-rank .tm224-rank-change{display:inline;margin:0;font-weight:700}
 .tm224-workspace .tm224-rank .tm224-rank-change{white-space:nowrap;font-size:inherit}
 .tm224-workspace .tm224-rank .tm224-rank-note{display:block;color:var(--sub);margin-top:2px;font-size:12px}
 .tm224-own-pos .tm224-rank{color:inherit}
 .tm224-main .tm224-product-link,.tm224-sku-head .tm224-product-link{color:var(--a);margin:0;text-decoration:underline;text-underline-offset:2px}
 .tm224-gapbox{grid-column:auto}
 .tm224-facts{padding:0 11px;border-top:1px solid var(--border);background:var(--bg)}
 .tm224-facts > summary{display:flex;align-items:center;gap:7px;min-height:36px;width:fit-content;color:var(--a);cursor:pointer;font-size:13px;font-weight:650}
 .tm224-facts > summary span{font-size:16px}
 .tm224-facts dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:10px 16px;margin:0 0 12px;font-size:13px}
 .tm224-facts dt{color:var(--sub)}
 .tm224-facts dd{margin:2px 0 0;overflow-wrap:anywhere}
 .tm224-workspace :is(.tm224-empty,.tm224-brand){border-color:var(--border);color:var(--sub)}
 .tm224-workspace .tm224-empty{border-style:solid;background:var(--bg)}
 .tm224-workspace .tr14-refresh,.tm225-item button{border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--a);padding:8px 12px;min-height:44px;font:inherit;font-size:14px;font-weight:600;cursor:pointer}
 .tm224-workspace button:not(:disabled):hover{background:var(--bg)}
 .tm225[hidden]{display:none}
 .tm225-item{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center;padding:10px 0;border-top:1px solid var(--border);font-size:14px}
 .tm225-item:first-of-type{margin-top:8px}
 .tm225-item b{color:var(--text)}
 .tm225-item p{color:var(--sub);margin:3px 0;line-height:1.45}
 @media(max-width:1200px){.tm224-main,.tm224-sku-competitor{grid-template-columns:repeat(3,minmax(0,1fr))}.tm224-gapbox{grid-column:auto}}
 @media(max-width:760px){.tm224-kpi,.tm224-main,.tm224-sku-competitor{grid-template-columns:repeat(2,minmax(0,1fr))}.tm224-compare,.tm224-ab{grid-template-columns:1fr}}
 @media(max-width:490px){.tm224-filters,.tm225-item{grid-template-columns:1fr}.tm225-item button{justify-self:start}.tm224-filters :is(select,input:not([type=checkbox])){font-size:16px}}
 /* The existing native summary must not cover the market listing. */
 #tr14-panel > .tx7{display:none!important}
 #tr14-panel.tx7-hide-competitors [data-tm224-rows]{display:block!important}
 `;document.head.appendChild(s);
}
function ourSkuCardHtml(scope,key,rows,ownMap,days,priceDays,openFacts){
 const isGap=key==='__gap__',isIncomplete=key==='__incomplete__',first=rows[0]||{};
 const lp=!isGap&&!isIncomplete?ownMap.get(listingKey(scope,key)):null;
 const title=isGap?'Нет нашего аналога / пробел':isIncomplete?'Недостаточно данных':key;
 const name=first.our_product_name||lp?.product_name||'';
 const label=lp?.listing_state==='no_card'?'Карточка 21vek не найдена':
  lp && !(N(lp.current_price)>0)?'Цена 21vek не подтверждена':'';
 const commercial=lp?.commercial_state||(lp?.listing_state==='no_card'?'Карточка 21vek не подтверждена; цена и листинг недоступны':'');
 const items=rows.map(r=>rowHtml(r,ownMap,days,priceDays,openFacts.has(detailKey(r.scope_key,r.product_key)))).join('');
 return '<div class="tm224-sku-group '+(isGap?'gap':isIncomplete?'incomplete':'')+'"><div class="tm224-sku-head"><div><b>'+E(title)+'</b>'+
  (name?'<span>'+productLink(name,first.our_product_url||lp?.product_url)+'</span>':'')+
  (label?'<span>'+E(label)+'</span>':'')+
  (lp?.diagnosis?'<span>'+E(lp.diagnosis)+'</span>':'')+
  (commercial&&commercial!==label&&commercial!==lp?.diagnosis?'<span>'+E(commercial)+'</span>':'')+'</div><div><b>'+E(rows.length)+'</b><span>конкурентов</span></div></div><div class="tm224-sku-list">'+
  (items||'<p class="tm224-note">'+E(lp?.diagnosis_reason||'Для SKU нет результатов с выбранными фильтрами.')+'</p>')+'</div></div>';
}


/* Uni AI / Uni X: read-only facts sourced from the current scope and existing RPC.
   No extra parser requests, no task creation, no automatic cause/discount claims. */
function marketHelp(id,label,lines){
 return '<span class="tm224-help"><button type="button" aria-label="'+E(label)+'" aria-describedby="'+id+'">?</button>'+
  '<span class="tm224-tip" id="'+id+'" role="tooltip">'+lines.filter(Boolean).map(line=>'<span>'+E(line)+'</span>').join('')+'</span></span>';
}
function renderScopeMethod(panel,method){
 const el=panel.querySelector('[data-tm224-method]');
 const rules=Array.isArray(method?.rules)?method.rules.filter(rule=>N(rule.weight)>0||rule.critical):[];
 el.hidden=!rules.length;
 el.replaceChildren();
 if(!rules.length)return;
 const title=document.createElement('summary');
 title.textContent='Методика подгруппы';
 el.append(title);
 const types=[...new Set(rules.flatMap(rule=>rule.applies_to||[]))];
 for(const type of types.length?types:['']){
  if(type){
   const heading=document.createElement('h4');
   heading.textContent=type;
   el.append(heading);
  }
  const list=document.createElement('ul');
  for(const rule of rules){
   if(type&&rule.applies_to&&!rule.applies_to.includes(type))continue;
   const deviation=N(rule.tolerance);
   const tolerance=rule.tolerance_label||(deviation==null?'':deviation===0?'точное совпадение':
     deviation<1?'±'+marketCount(deviation*100)+'%':'±'+marketCount(deviation)+' '+(rule.unit||''));
   const row=document.createElement('li');
   row.textContent=[rule.label,marketCount(N(rule.weight)*100)+'%',rule.unit,
     rule.critical?'критическая характеристика':'',tolerance].filter(Boolean).join(' · ');
   list.append(row);
  }
  el.append(list);
 }
 for(const note of method.notes||[]){
  const p=document.createElement('p');
  p.textContent=note;
  el.append(p);
 }
}
function marketCount(v){return v==null||v===''||N(v)==null?'—':N(v).toLocaleString('ru-RU')}
function marketMetrics(s){
 return [
  ['Товары конкурентов',s.products,''],['Аналог найден',s.analog_found,'good'],
  ['Альтернативы',s.conditional_alternatives,'warn'],
  ['Подтверждённые пробелы',s.confirmed_gaps??s.gaps,'bad'],['Недостаточно данных',s.insufficient_data,'warn']
 ].map(([label,value,tone])=>'<div><span>'+E(label)+'</span><b class="'+tone+'">'+marketCount(value)+'</b></div>').join('');
}
function uniCompetitorBrief(panel,d,scope,rows,listing,priceDays,review){
 const node=panel.querySelector('[data-tm225]');if(!node)return;
 const wasExpanded=node.querySelector?.('details')?.open;
 if(!scope||review){node.hidden=true;node.innerHTML='';return}
 const cards=[];
 const add=(title,fact,action,key,product,tone)=>{if(cards.length<3)cards.push({title,fact,action,key,product,tone})};
 if(!d.__scopeLoading){
  const used=new Set(),ownMap=listingRowsMap(listing);
  const addRow=(r,title,fact,action,tone)=>{
   const id=String(r.product_key||'');if(used.has(id))return;used.add(id);
   add(title,fact,action,scope,id,tone);
  };
  for(const r of rows){
   const l=ownMap.get(listingKey(r.scope_key,r.our_sku));
   if(l&&(l.trend==='down'||(l.listing_state==='outside_top120'&&l.past_state==='top120')))
    addRow(r,'Наш SKU '+r.our_sku+' · снижение в выдаче','Текущая позиция: '+listingPos(l)+'. '+listingTrendText(l,N(listing?.period_days)||7)+'.','Проверить карточку, цену, остаток и сравнить с конкурентом.','bad');
   if(cards.length>=2)break;
  }
  for(const r of rows.filter(x=>x.__positionWatch?.freshness==='fresh'&&['up','entered'].includes(x.__positionWatch.movement)).sort((a,b)=>Math.abs(N(b.__positionWatch?.position_delta)||0)-Math.abs(N(a.__positionWatch?.position_delta)||0))){
   addRow(r,'Конкурент растёт: '+(r.brand||'')+' '+(r.model||''),'Позиция '+positionMovementText(r)+' · '+dt(r.__positionWatch?.observed_at)+'.','Проверить историю позиции и сопоставимый SKU.','warn');
  }
  for(const r of rows.filter(x=>competitorPriceTrend(x,priceDays).kind==='down')){
   addRow(r,r.model||r.brand||'Товар конкурента',money(competitorPriceTrend(r,priceDays).past)+' → '+money(r.competitor_price)+' · '+pct(competitorPriceTrend(r,priceDays).pct)+' за '+priceDays+' дн.','Сверить текущую цену и условия на 21vek.','warn');
  }
  for(const r of rows.filter(x=>analysisState(x)==='confirmed_gap')){
   addRow(r,'Подтверждённый пробел: '+(r.brand||'')+' '+(r.model||''),'Статус из действующего алгоритма сопоставимости.','Проверить ассортимент и характеристики.','bad');
  }
  for(const r of rows.filter(x=>analysisState(x)==='insufficient_data')){
   addRow(r,'Недостаточно данных: '+(r.brand||'')+' '+(r.model||''),'Без подтверждённых характеристик аналог или пробел не определён.','Сверить характеристики и источник.','warn');
  }
 }
 node.hidden=!cards.length;
 node.innerHTML=cards.length?'<details'+(wasExpanded?' open':'')+'><summary>Изменения в подгруппе</summary>'+cards.map(c=>
  '<article class="tm225-item '+E(c.tone||'')+'"><div><b>'+E(c.title)+'</b><p>'+E(c.fact)+'</p><p>'+E(c.action)+'</p></div>'+
  '<button type="button" data-tm225-scope="'+E(c.key)+'" data-tm225-product="'+E(c.product)+'">К товару</button></article>').join('')+'</details>':'';
}

function scopeSearchNorm(v){return String(v||'').toLowerCase().replace(/ё/g,'е').replace(/[^0-9a-zа-я]+/g,' ').trim()}
function scopeSearchAliases(q){
 const n=scopeSearchNorm(q),out=[n];
 if(/бетон(?:омеш|осмес)?/.test(n))out.push('бетономеш','бетоносмес');
 if(/компресс/.test(n))out.push('компресс');
 if(/болгар|ушм/.test(n))out.push('углошлиф');
 if(/шуруп/.test(n))out.push('шуруповерт');
 if(/скваж/.test(n))out.push('скважин');
 return [...new Set(out.filter(Boolean))];
}
function scopeMatchesSearch(s,q){
 const terms=scopeSearchAliases(q);if(!terms.length)return true;
 const hay=scopeSearchNorm([s?.category,s?.subgroup,s?.search_query,s?.profile_key].filter(Boolean).join(' '));
 return terms.some(t=>hay.includes(t));
}
function filterScopeSelect(panel,scopes,q){
 const sel=panel.querySelector('[data-f-scope]');if(!sel)return[];
 const prev=sel.value||'',category=panel.querySelector('[data-f-category]')?.value||'',filtered=(scopes||[]).filter(s=>(!category||String(s.category||'')===category)&&scopeMatchesSearch(s,q));
 sel.innerHTML='<option value="">Выберите подгруппу</option>'+filtered.map(x=>'<option value="'+E(x.scope_key)+'">'+E(x.subgroup)+'</option>').join('');
 if(filtered.some(x=>String(x.scope_key)===prev))sel.value=prev;
 return filtered;
}

function scopeHtml(s,summaryMap){
 const configured=N(s.main_competitors)!=null&&N(s.competitors)!=null&&N(s.main_competitors)<N(s.competitors);
 const brands=(s.brands||[]).map(b=>'<span class="tm224-brand"><b>'+E(b.brand)+'</b>'+(configured&&b.is_main_competitor?' ⭐':'')+' · '+E(b.models)+' мод. · лучшая #'+E(b.best_position??'—')+' · средняя '+E(b.avg_position??'—')+' · '+E(b.share_pct??0)+'%</span>').join('');
 const q=summaryMap.get(String(s.scope_key||''));
 const confirmed=N(s.confirmed_gaps)??N(s.gaps)??0,insufficient=N(s.insufficient_data)??0;
 const ownSummary=q
   ?'<div class="tm224-own-summary" data-own-summary-scope="'+E(s.scope_key)+'"><b>Наш листинг:</b> TOP-10 — '+E(q.top10??0)+' · TOP-30 — '+E(q.top30??0)+' · TOP-60 — '+E(q.top60??0)+' · TOP-120 — '+E(q.top120??0)+' · вне TOP-120 — '+E(q.outside_top120??0)+(N(q.no_card)>0?' · без карточки — '+E(q.no_card):'')+'</div>'
   :'<div class="tm224-own-summary" data-own-summary-scope="'+E(s.scope_key)+'"><b>Наш листинг:</b> загрузится после выбора подгруппы.</div>';
 const marketSummary=configured?'<div class="tm224-own-summary"><b>Основные конкуренты:</b> '+E(s.main_competitors??0)+' товаров из '+E(s.competitors??0)+' в полном рынке.</div>':'';
 return '<div class="tm224-scope" data-scope-card="'+E(s.scope_key)+'"><div class="tm224-scope-head"><div><b>'+E(s.subgroup)+'</b><div class="tm224-note">TOP-2 21vek · запрос «'+E(s.search_query)+'» · наших SKU '+E(s.own_sku_count??0)+' · конкурентов '+E(s.competitors??0)+'</div>'+marketSummary+ownSummary+'</div><div class="tm224-scope-actions"><b class="'+(confirmed>0?'bad':'good')+'">подтверждённых пробелов '+E(confirmed)+'</b><b class="'+(insufficient>0?'warn':'good')+'">недостаточно данных '+E(insufficient)+'</b><button type="button" class="tr14-refresh" data-tm224-check-scope="'+E(s.scope_key)+'">↻ Проверить позиции сейчас</button></div></div><div class="tm224-brands">'+brands+'</div></div>';
}
function updateScopeOwnSummary(panel,scope,listing){
 const el=panel.querySelector('[data-own-summary-scope="'+CSS.escape(String(scope||''))+'"]');if(!el)return;
 const q=listingSummaryMap(listing).get(String(scope||''));
 el.innerHTML=q
  ?'<b>Наш листинг:</b> TOP-10 — '+E(q.top10??0)+' · TOP-30 — '+E(q.top30??0)+' · TOP-60 — '+E(q.top60??0)+' · TOP-120 — '+E(q.top120??0)+' · вне TOP-120 — '+E(q.outside_top120??0)+(N(q.no_card)>0?' · без карточки — '+E(q.no_card):'')
  :'<b>Наш листинг:</b> данных пока нет.';
}
function refreshBrandOptions(panel,d){
 const scope=panel.querySelector('[data-f-scope]')?.value||'',sel=panel.querySelector('[data-f-brand]');
 if(!sel)return;
 const prev=sel.value||'';
 const rows=(Array.isArray(d.rows)?d.rows:[]).filter(r=>!scope||r.scope_key===scope);
 const brands=[...new Set(rows.map(r=>String(r.brand||'')).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
 sel.innerHTML='<option value="">Все бренды</option>'+brands.map(x=>'<option value="'+E(x)+'">'+E(x)+'</option>').join('');
 sel.value=brands.includes(prev)?prev:'';
}
const optionalFilters={
 'analysis-state':'','sku':'','brand':'','status':'','competitor-kind':'all',
 'price-days':'7','price-trend':'','days':'7','trend':'','top10':false,'gaps':false,'mrc':false
};
function updateFilterChips(panel){
 const chips=Object.entries(optionalFilters).flatMap(([key,defaultValue])=>{
   const field=panel.querySelector('[data-f-'+key+']');
   if(!field)return [];
   if(typeof defaultValue==='boolean'){
     return field.checked?[[key,field.closest('label').textContent.trim()]]:[];
   }
   if((field.value||defaultValue)===defaultValue)return [];
   const label=[...field.options].find(option=>option.value===field.value)?.textContent||field.value;
   return [[key,label.trim()]];
 });
 panel.querySelector('[data-tm224-active-filters]').textContent=chips.length?' ('+chips.length+')':'';
 const holder=panel.querySelector('[data-tm224-filter-chips]');
 holder.innerHTML=chips.map(([key,label])=>'<button type="button" data-f-clear="'+E(key)+'" aria-label="'+
  E('Снять фильтр «'+label+'»')+'">'+E(label)+' <span aria-hidden="true">×</span></button>').join('');
 holder.hidden=!chips.length;
}

function rankedProductHtml(hit,listing,observedAt){
 const name=hit.product_name||hit.brand||'Товар 21vek';
 const sameCapture=listing&&Date.parse(listing.observed_at)===Date.parse(observedAt)&&N(listing.position)===hit.position;
 const rank=sameCapture?ownRank(listing):{rank:'№'+hit.position};
 return '<div class="tm224-row"><div class="tm224-main">'+
  '<div><small>Позиция 21vek</small>'+rankHtml(rank)+'</div>'+
  '<div><small>'+(hit.sku?'Наш товар':'Конкурент')+'</small><b>'+productLink(name,hit.product_url)+'</b></div>'+
  (hit.sku?'<div><small>Наш SKU</small><b>'+E(hit.sku)+'</b></div>':'<div></div>')+
  '<div><small>Цена 21vek</small><b>'+money(hit.current_price)+'</b></div>'+
  '</div></div>';
}
function rankedGapHtml(first,last){
 const label=first===last?'№'+first:'№'+first+'–№'+last;
 return '<div class="tm224-ranked-gap">'+label+' · в снимке нет данных о товаре</div>';
}
function rankedListingHtml(snapshot,scope,rows,ownMap,days,priceDays,openFacts){
 const byProduct=new Map(rows.map(r=>[String(r.product_key),r]));
 const parts=[];
 let next=1;
 for(const hit of snapshot.rows){
  const rank=N(hit.position);
  if(!Number.isInteger(rank)||rank<next||rank>120)continue;
  if(rank>next)parts.push(rankedGapHtml(next,rank-1));
  next=rank+1;
  const comparison=byProduct.get(String(hit.product_key));
  if(hit.excluded){
   parts.push('<div class="tm224-ranked-gap">№'+rank+' · исключено из сравнения</div>');
  }else if(comparison){
   parts.push(rowHtml(comparison,ownMap,days,priceDays,openFacts.has(detailKey(scope,hit.product_key)),rank));
  }else if(hit.sku||hit.product_key){
   parts.push(rankedProductHtml({...hit,position:rank},ownMap.get(listingKey(scope,hit.sku)),snapshot.observed_at));
  }else{
   parts.push(rankedGapHtml(rank,rank));
  }
 }
 return parts.join('');
}
function applyFilters(panel,d,listing){
 const scope=panel.querySelector('[data-f-scope]')?.value||'',brand=panel.querySelector('[data-f-brand]')?.value||'',status=panel.querySelector('[data-f-status]')?.value||'',sku=panel.querySelector('[data-f-sku]')?.value||'';
 const competitorKind=panel.querySelector('[data-f-competitor-kind]')?.value||'all',analysis=panel.querySelector('[data-f-analysis-state]')?.value||'',view=panel.querySelector('[data-f-view]')?.value||'market';
 const trend=panel.querySelector('[data-f-trend]')?.value||'',days=N(panel.querySelector('[data-f-days]')?.value)||N(listing?.period_days)||7;
 const priceTrend=panel.querySelector('[data-f-price-trend]')?.value||'',priceDays=N(panel.querySelector('[data-f-price-days]')?.value)||7;
 const top10=!!panel.querySelector('[data-f-top10]')?.checked,gaps=!!panel.querySelector('[data-f-gaps]')?.checked,mrc=!!panel.querySelector('[data-f-mrc]')?.checked;
 const all=[...(d.rows||[]),...(view==='ours'?d.__ownAlternatives||[]:[])],base=all.filter(r=>!scope||r.scope_key===scope),ownMap=listingRowsMap(listing);
 const rows=base.filter(r=>{
  if(brand&&String(r.brand||'')!==brand)return false;
  if(competitorKind==='main'&&r.is_main_competitor!==true)return false;
  if(competitorKind==='market'&&r.is_main_competitor!==false)return false;
  if(status&&(r.is_main_competitor===false||r.status!==status))return false;
  const state=analysisState(r);
  if(analysis&&state!==analysis)return false;
  if(sku==='__gap__'&&state!=='confirmed_gap')return false;
  if(sku==='__incomplete__'&&state!=='insufficient_data')return false;
  if(sku&&sku!=='__gap__'&&sku!=='__incomplete__'&&String(r.our_sku||'')!==sku)return false;
  if(top10&&(livePosition(r)==null||livePosition(r)>10))return false;
  if(gaps&&!r.is_gap)return false;
  if(mrc&&!(N(r.mrc_delta_pct)<0))return false;
  if(priceTrend&&competitorPriceTrend(r,priceDays).kind!==priceTrend)return false;
  if(trend){
   if(r.is_gap||!r.our_sku)return false;
   const l=ownMap.get(listingKey(r.scope_key,r.our_sku));
   if(!l)return false;
   if(trend==='outside'&&l.listing_state!=='outside_top120')return false;
   if(trend!=='outside'&&l.trend!==trend)return false;
  }
  return true;
 });
 const category=panel.querySelector('[data-f-category]')?.value||'',query=panel.querySelector('[data-f-scope-search]')?.value||'';
 const scopes=Array.isArray(d.scopes)?d.scopes:[];
 const visibleScopes=scopes.filter(meta=>scope?String(meta.scope_key)===scope:(!category||meta.category===category)&&(!query||scopeMatchesSearch(meta,query)));
 const visibleKeys=new Set(visibleScopes.map(meta=>String(meta.scope_key)));
 panel.querySelectorAll('[data-scope-card]').forEach(x=>x.hidden=!visibleKeys.has(x.getAttribute('data-scope-card')));
 const review=scope&&view==='market'&&(analysis==='confirmed_gap'||analysis==='insufficient_data');
 const fullListing=view==='market'&&!analysis&&!brand&&!status&&!sku&&!trend&&!priceTrend&&competitorKind==='all'&&!top10&&!gaps&&!mrc;
 const reviewRows=review?reviewOrder(rows):currentRankOrder(rows);
 const results=panel.querySelector('.tm224-results');
 results.hidden=!scope;
 const note=panel.querySelector('[data-tm224-review-note]');
 const activeScope=scopes.find(meta=>String(meta.scope_key)===scope);
 panel.querySelector('[data-tm224-result-name]').textContent=activeScope?.subgroup||'Позиции и сравнение';
 note.hidden=!review;
 panel.querySelector('[data-tm224-priorities]').hidden=!review;
 if(review)note.innerHTML='<strong>'+(analysis==='confirmed_gap'?'Проверка пробелов':'Сверка характеристик')+'</strong><p>'+
  (analysis==='confirmed_gap'
   ?'Сверьте модель конкурента с нашей матрицей. Если подходящий SKU есть, запишите артикул. Если пробел подтвердится, предложите модель к рассмотрению.'
   :'Проверьте недостающие параметры по карточке 21vek или паспорту модели. Запишите значения и ссылку на источник.')+
  '</p><p>Начните с первых пяти по месту в выдаче. Это порядок проверки по снимку 21vek.</p>';
 const holder=panel.querySelector('[data-tm224-rows]');
 const countLine=panel.querySelector('#tm224-results-tip > span');
 const rankedNote=panel.querySelector('[data-tm224-ranked-note]');
 rankedNote.hidden=true;
 updateFilterChips(panel);
 uniCompetitorBrief(panel,d,scope,rows,listing,priceDays,review);
 if(!scope){
   holder.innerHTML='';
   return;
 }
 if(d.__scopeLoading===scope){
   holder.innerHTML='<div class="tr14-info">Загружаю выбранную подгруппу…</div>';
   countLine.textContent='Загрузка…';
   return;
 }
 const step=review?5:120,limit=Number(panel.dataset.tm224Limit)||step,visible=reviewRows.slice(0,limit);
 const openFacts=new Set([...holder.querySelectorAll('[data-tm224-facts][open]')].map(el=>el.dataset.card));
 const openDetails=new Set([...holder.querySelectorAll('[data-tm224-facts] .tm224-details[open]')].map(el=>el.closest('[data-tm224-facts]').dataset.card));
 if(view==='ours'){
   const groups=new Map();
   if(!analysis&&!brand&&!status&&!priceTrend&&competitorKind==='all'&&!top10&&!gaps&&!mrc){
     for(const item of listing.rows||[]){
       if(item.scope_key!==scope||!item.sku||(sku&&sku!==String(item.sku)))continue;
       if(trend&&(trend==='outside'?item.listing_state!=='outside_top120':item.trend!==trend))continue;
       groups.set(String(item.sku),[]);
     }
   }
   for(const r of reviewRows){
     const st=analysisState(r),key=st==='confirmed_gap'?'__gap__':(!r.our_sku?'__incomplete__':String(r.our_sku));
     if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);
   }
   const rank=k=>k==='__gap__'?2:k==='__incomplete__'?1:0;
   const ordered=[...groups.entries()].sort((a,b)=>rank(a[0])-rank(b[0])||String(a[0]).localeCompare(String(b[0]),'ru',{numeric:true}));
   holder.innerHTML=ordered.length?ordered.map(([key,groupRows])=>ourSkuCardHtml(scope,key,groupRows,ownMap,days,priceDays,openFacts)).join(''):'<div class="tm224-empty">По выбранным фильтрам ничего нет.</div>';
   countLine.textContent='Наших групп '+ordered.length+' · конкурентов '+rows.length+' · в подгруппе '+base.length;
 }else if(fullListing&&d.__rankedSnapshot?.rows?.length){
   const snapshot=d.__rankedSnapshot;
   rankedNote.textContent='Выдача 21vek по запросу «'+(snapshot.search_query||activeScope?.search_query||activeScope?.subgroup||'—')+'» · '+dt(snapshot.observed_at)+' · наши товары и конкуренты';
   rankedNote.hidden=false;
   holder.innerHTML=rankedListingHtml(snapshot,scope,rows,ownMap,days,priceDays,openFacts);
   countLine.textContent='Последний общий снимок выдачи. Позиции в мониторинге конкурентов могут обновляться отдельно.';
 }else{
   if(fullListing&&base.length){
     rankedNote.textContent='Общий снимок недоступен. Показаны сохранённые позиции конкурентов.';
     rankedNote.hidden=false;
   }
   const expanded=new Set([...holder.querySelectorAll('[data-tm224-review-detail][open]')].map(el=>detailKey(el.dataset.scope,el.dataset.product)));
   holder.innerHTML=rows.length
    ?visible.map(r=>{
      const key=detailKey(r.scope_key,r.product_key);
      return review?priorityReviewRow(r,ownMap,expanded.has(key)):rowHtml(r,ownMap,days,priceDays,openFacts.has(key));
    }).join('')+(rows.length>visible.length?'<div class="tm224-more"><button type="button" class="tr14-refresh" data-tm224-more="'+step+'">Показать ещё '+Math.min(step,rows.length-visible.length)+' из '+(rows.length-visible.length)+'</button></div>':'')
    :'<div class="tm224-empty">По выбранным фильтрам ничего нет.</div>';
   countLine.textContent='Показано '+visible.length+' из '+rows.length+' · в подгруппе '+base.length;
 }
 for(const el of holder.querySelectorAll('[data-tm224-facts] .tm224-details')){
   el.open=openDetails.has(el.closest('[data-tm224-facts]').dataset.card);
 }
}
function loadXlsx(){
 if(window.XLSX)return Promise.resolve(window.XLSX);
 if(xlsxFlight)return xlsxFlight;
 xlsxFlight=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';s.onload=()=>window.XLSX?resolve(window.XLSX):reject(Error('Excel модуль не загрузился'));s.onerror=()=>reject(Error('Не удалось загрузить Excel модуль'));document.head.appendChild(s)}).finally(()=>xlsxFlight=null);
 return xlsxFlight;
}
async function exportKind(kind){
 const all=[];for(let off=0;;off+=500){const d=await rpc('triovist_market_export_v236343',{p_kind:kind,p_offset:off,p_limit:500});const rows=Array.isArray(d.rows)?d.rows:[];all.push(...rows);if(!d.has_more||!rows.length)break}return all;
}
async function exportExcel(btn){
 if(exportFlight)return exportFlight;
 exportFlight=(async()=>{
  const old=btn?.textContent;if(btn){btn.disabled=true;btn.textContent='⏳ Готовлю Excel…'}
  try{
   const [XLSX,summary,comparison,ownListing,raw,gaps,errors]=await Promise.all([loadXlsx(),exportKind('summary'),exportKind('comparison'),exportKind('own_listing'),exportKind('raw'),exportKind('gaps'),exportKind('errors')]);
   const wb=XLSX.utils.book_new();
   for(const [name,rows] of [['Сводка',summary],['Сравнение',comparison],['Наш листинг',ownListing],['Конкуренты RAW',raw],['Пробелы ассортимента',gaps],['Ошибки данных',errors]]){
    const ws=XLSX.utils.json_to_sheet(rows);ws['!cols']=Object.keys(rows[0]||{}).map(k=>({wch:Math.min(55,Math.max(12,String(k).length+4))}));if(rows.length)ws['!autofilter']={ref:ws['!ref']};XLSX.utils.book_append_sheet(wb,ws,name);
   }
   XLSX.writeFile(wb,'Triovist_21vek_Конкуренты_'+new Date().toISOString().slice(0,10)+'.xlsx',{compression:true});
  }catch(e){alert('Не удалось выгрузить конкурентный анализ: '+(e?.message||e))}
  finally{if(btn){btn.disabled=false;btn.textContent=old||'📥 Выгрузить конкурентный анализ Excel'}}
 })().finally(()=>exportFlight=null);return exportFlight;
}
function render(panel,d,listing){
 css();
 const s=d.summary||{},scopes=Array.isArray(d.scopes)?d.scopes:[],rows=Array.isArray(d.rows)?d.rows:[],run=d.last_run||{},summaryMap=listingSummaryMap(listing);
 const brands=[...new Set(rows.map(r=>String(r.brand||'')).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
 const pd=N(listing?.period_days)||7,categories=[...new Set(scopes.map(x=>String(x.category||'')).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
 const source=marketHelp('tm224-source-tip','Снимок рынка и методика',[
  run.finished_at||run.started_at?'Снимок рынка: '+dt(run.finished_at||run.started_at)+' по Минску. Ошибок сбора: '+marketCount(run.error_count)+'.':'Дата полного сбора пока недоступна.',
  'Подгрупп: '+marketCount(s.scopes)+'. Брендов: '+marketCount(s.brands)+'. Мы сильнее: '+marketCount(s.ours_stronger)+'. Конкурент сильнее: '+marketCount(s.competitor_stronger)+'. Ниже МРЦ: '+marketCount(s.below_mrc)+'.',
  'Сравнение использует первые две страницы выдачи 21vek по популярности. Для бензопил сравнение с нашей матрицей строится по прямым конкурентам. Остальные бренды видны в полном рынке.',
  'Монитор позиций проверяет первые 120 мест отдельно. Зелёный статус — до 4 часов, жёлтый — от 4 до 8 часов, красный — старше 8 часов.',
  'Прямой и близкий аналоги проходят проверку типа, питания, размеров и рабочих параметров. Существенные отличия видны в карточке альтернативы.',
  'Подтверждённый пробел означает, что в нашей матрице не найден сопоставимый товар при достаточных данных. При неполных данных сначала уточните характеристики.',
  'Снижение цены само по себе не подтверждает акцию. Падение позиции не доказывает причину.'
 ]);
 panel.innerHTML='<div class="tm224-workspace"><header class="tm224-head"><div class="tm224-heading"><h2>Конкуренты 21vek</h2>'+source+'</div><div class="tm224-actions"><button type="button" class="tr14-refresh" data-tm224-export>Выгрузить Excel</button><button type="button" class="tr14-refresh" data-tm224-refresh>Обновить данные</button></div></header>'
  +'<div class="tm224-kpi" aria-label="Весь рынок">'+marketMetrics(s)+'</div>'
  +'<div class="tm224-filters"><select data-f-category aria-label="Группа товаров"><option value="">Все группы товаров</option>'+categories.map(x=>'<option value="'+E(x)+'">'+E(x)+'</option>').join('')+'</select><input type="search" data-f-scope-search placeholder="Найти подгруппу" aria-label="Найти подгруппу"><select data-f-scope aria-label="Подгруппа"><option value="">Выберите подгруппу</option>'+scopes.map(x=>'<option value="'+E(x.scope_key)+'">'+E(x.subgroup)+'</option>').join('')+'</select><select data-f-view aria-label="Вид сравнения"><option value="market">По позициям 21vek</option><option value="ours">По нашим SKU</option></select><select data-f-analysis-state aria-label="Статус сопоставления"><option value="">Все статусы данных</option><option value="analog_found">Аналог найден</option><option value="conditional_alternative">Альтернатива с отличиями</option><option value="insufficient_data">Недостаточно данных</option><option value="no_technical_analog">Технический аналог отсутствует</option><option value="confirmed_gap">Подтверждённый пробел</option></select><small data-f-scope-hint aria-live="polite"></small></div>'
  +'<div class="tm224-filter-actions"><button type="button" class="tr14-refresh" data-f-reset>Сбросить фильтры</button><details class="tm224-disclosure" data-tm224-extra><summary>Дополнительные фильтры<span data-tm224-active-filters></span></summary><div class="tm224-filters"><select data-f-sku aria-label="Наш SKU"><option value="">Все наши SKU</option><option value="__incomplete__">Недостаточно данных</option><option value="__gap__">Нет нашего аналога / пробел</option></select><select data-f-brand aria-label="Бренд конкурента"><option value="">Все бренды</option>'+brands.map(x=>'<option>'+E(x)+'</option>').join('')+'</select><select data-f-status aria-label="Итог сравнения"><option value="">Любой итог</option><option value="ours_stronger">Мы сильнее</option><option value="parity">Паритет</option><option value="competitor_stronger">Конкурент сильнее</option></select><select data-f-competitor-kind aria-label="Тип конкурентов"><option value="all">Все конкуренты</option><option value="main">Только основные</option><option value="market">Остальной рынок</option></select><select data-f-price-days aria-label="Период истории цен"><option value="3">Цена: 3 дня</option><option value="7" selected>Цена: 7 дней</option><option value="10">Цена: 10 дней</option><option value="14">Цена: 14 дней</option><option value="20">Цена: 20 дней</option><option value="30">Цена: 30 дней</option></select><select data-f-price-trend aria-label="Изменение цены конкурента"><option value="">Цена конкурента: все</option><option value="down">🔻 Снизил цену</option><option value="up">🔺 Поднял цену</option><option value="stable">→ Без изменений</option><option value="no_history">Нет истории цены</option></select><select data-f-days aria-label="Период нашего листинга"><option value="1">Наш листинг: 1 день</option><option value="3">Наш листинг: 3 дня</option><option value="7">Наш листинг: 7 дней</option><option value="14">Наш листинг: 14 дней</option><option value="30">Наш листинг: 30 дней</option></select><select data-f-trend aria-label="Изменение нашего листинга"><option value="">Наш листинг: все</option><option value="up">Растём</option><option value="down">Падаем</option><option value="stable">Без изменений</option><option value="outside">Вне TOP-120</option><option value="new">Новый в TOP-120</option></select><div class="tm224-toggles"><label><input type="checkbox" data-f-top10> только TOP-10 конкурентов</label><label><input type="checkbox" data-f-gaps> только пробелы</label><label><input type="checkbox" data-f-mrc> только ниже МРЦ</label></div></div></details></div>'
  +'<div class="tm224-filter-chips" data-tm224-filter-chips aria-label="Активные фильтры" hidden></div>'
  +'<section class="tm225" data-tm225 hidden></section>'
  +'<details class="tm224-disclosure" data-tm224-directory'+(scopes.length?'':' hidden')+'><summary>Обзор подгрупп</summary>'+scopes.map(x=>scopeHtml(x,summaryMap)).join('')+'</details>'
  +'<section class="tm224-results" tabindex="-1" hidden><div class="tm224-heading"><h3 data-tm224-result-name>Позиции и сравнение</h3>'+
  marketHelp('tm224-results-tip','Справка по позициям и сравнению',['Карточки выбранной подгруппы.','Слева прежнее место, справа текущее. ↑ означает подъём в выдаче.','Позиция конкурента сравнивается с предыдущим замером, нашего SKU — с выбранным периодом.'])+
  '<button type="button" class="tr14-refresh tm224-review-back" data-tm224-priorities hidden>Все подгруппы</button>'+
  '</div><details class="tm224-disclosure" data-tm224-method hidden></details><p class="tm224-note" data-tm224-ranked-note hidden></p><div class="tm224-review-note" data-tm224-review-note hidden></div><div data-tm224-rows></div></section>'
  +'<details class="tm224-disclosure" data-tm266-container><summary>Разбор изменений с ИИ</summary><section data-tm266 class="tm266" aria-label="Расследования позиций 21vek"></section></details></div>';
 const daySel=panel.querySelector('[data-f-days]');if(daySel)daySel.value=String(pd);
 refreshBrandOptions(panel,{...d,rows});refreshSkuOptions(panel,{...d,rows},listing);
 applyFilters(panel,{...d,rows},listing);
 let scopeEpoch=0,searchTimer=null,reviewJump='';
 const scopeSearch=panel.querySelector('[data-f-scope-search]');
 if(scopeSearch){
   scopeSearch.addEventListener('input',e=>{
     const value=e.currentTarget.value||'',found=filterScopeSelect(panel,scopes,value),hint=panel.querySelector('[data-f-scope-hint]');
     if(!panel.querySelector('[data-f-scope]')?.value)applyFilters(panel,d,listing);
     if(hint)hint.textContent=value?(found.length===1?'Одна подходящая подгруппа':found.length?'Найдено: '+found.length+' · выберите из списка':'Не найдено'):'';
     clearTimeout(searchTimer);
     if(scopeSearchNorm(value).length>=3&&found.length===1){
       searchTimer=setTimeout(()=>{if(!panel.isConnected||scopeSearch.value!==value)return;
         const sel=panel.querySelector('[data-f-scope]');if(!sel||sel.value===String(found[0].scope_key))return;
         sel.value=String(found[0].scope_key);sel.dispatchEvent(new Event('change',{bubbles:true}));
       },280);
     }
   });
   scopeSearch.addEventListener('keydown',e=>{
     if(e.key!=='Enter')return;
     e.preventDefault();clearTimeout(searchTimer);
     const found=filterScopeSelect(panel,scopes,e.currentTarget.value||''),sel=panel.querySelector('[data-f-scope]');
     if(found.length&&sel){sel.value=String(found[0].scope_key||'');sel.dispatchEvent(new Event('change',{bubbles:true}))}
   });
 }
 panel.querySelector('[data-f-category]')?.addEventListener('change',()=>{
   clearTimeout(searchTimer);if(scopeSearch)scopeSearch.value='';
   filterScopeSelect(panel,scopes,'');
   const sel=panel.querySelector('[data-f-scope]');if(sel){sel.value='';sel.dispatchEvent(new Event('change',{bubbles:true}))}
 });
 panel.querySelector('[data-tm224-filter-chips]')?.addEventListener('click',e=>{
   const chip=e.target.closest?.('[data-f-clear]'),key=chip?.dataset.fClear;
   if(!Object.hasOwn(optionalFilters,key))return;
   const field=panel.querySelector('[data-f-'+key+']'),defaultValue=optionalFilters[key];
   if(typeof defaultValue==='boolean')field.checked=defaultValue;
   else field.value=defaultValue;
   field.dispatchEvent(new Event('change',{bubbles:true}));
   panel.querySelector('[data-tm224-extra] > summary')?.focus({preventScroll:true});
 });
 panel.querySelector('[data-f-reset]')?.addEventListener('click',()=>{
   const periods=[];
   for(const [key,defaultValue] of Object.entries(optionalFilters)){
     const field=panel.querySelector('[data-f-'+key+']');
     if(typeof defaultValue==='boolean')field.checked=defaultValue;
     else{
       if((key==='days'||key==='price-days')&&field.value!==defaultValue)periods.push(field);
       field.value=defaultValue;
     }
   }
   delete panel.dataset.tm224Limit;
   applyFilters(panel,d,listing);
   for(const field of periods)field.dispatchEvent(new Event('change',{bubbles:true}));
 });
 panel.querySelector('[data-tm225]')?.addEventListener('click',e=>{
   const btn=e.target.closest?.('[data-tm225-scope]'),sel=panel.querySelector('[data-f-scope]');if(!btn||!sel)return;
   const scope=btn.dataset.tm225Scope||'';
   if(sel.value!==scope){
     if(![...sel.options].some(option=>option.value===scope)){
       const category=panel.querySelector('[data-f-category]');if(category)category.value='';
       if(scopeSearch)scopeSearch.value='';
       filterScopeSelect(panel,scopes,'');
     }
     reviewJump=scope;
     sel.value=scope;sel.dispatchEvent(new Event('change',{bubbles:true}));return
   }
   const product=btn.dataset.tm225Product||'';
   if(product){panel.dataset.tm224Limit='10000';applyFilters(panel,d,listing);const target=[...panel.querySelectorAll('[data-tm224-product]')].find(x=>x.getAttribute('data-tm224-product')===product);target?.scrollIntoView?.({behavior:'smooth',block:'center'});}
   else{
     applyFilters(panel,d,listing);
     panel.querySelector('[data-tm224-rows]')?.scrollIntoView?.({behavior:'smooth',block:'start'});
   }
 });
 panel.querySelector('[data-f-scope]')?.addEventListener('change',async e=>{
   const scope=String(e.currentTarget.value||'').trim(),ticket=++scopeEpoch,root=panel.querySelector('[data-tm225]');
   const jump=reviewJump===scope;reviewJump='';
   const directory=panel.querySelector('[data-tm224-directory]');
   if(directory)directory.open=false;
   const current=()=>panel.isConnected&&ticket===scopeEpoch&&panel.querySelector('[data-tm225]')===root&&panel.querySelector('[data-f-scope]')?.value===scope;
   delete panel.dataset.tm224Limit;d.rows=[];d.__ownAlternatives=[];d.__rankedSnapshot=null;listing=emptyListing(scope,N(panel.querySelector('[data-f-days]')?.value)||7);d.__scopeLoading=scope||null;
   renderScopeMethod(panel,null);
   refreshBrandOptions(panel,d);refreshSkuOptions(panel,d,listing);applyFilters(panel,d,listing);
   if(!scope){d.__scopeLoading=null;return}
   try{
     const sd=await loadScopeRows(scope,false);
     if(!current())return;
     const comparisonRules=sd?.comparison_method?.notes?.length?sd.comparison_method.rules:[];
     d.rows=Array.isArray(sd?.rows)?sd.rows.map(r=>({...r,__comparisonRules:comparisonRules,
       snapshotPosition:r.position,snapshotPrice:r.competitor_price})):[];
     d.__ownAlternatives=(sd?.own_alternatives||[]).map(r=>({...r,__detailLoaded:true,__comparisonRules:comparisonRules,
       snapshotPosition:r.position,snapshotPrice:r.competitor_price}));
     d.__rankedSnapshot=sd?.ranked_snapshot||null;d.__scopeLoading=null;
     renderScopeMethod(panel,sd?.comparison_method);
     refreshBrandOptions(panel,d);refreshSkuOptions(panel,d,listing);applyFilters(panel,d,listing);
     if(jump){
       const results=panel.querySelector('.tm224-results');
       results?.focus({preventScroll:true});
       results?.scrollIntoView?.({behavior:'smooth',block:'start'});
     }
     // Stagger secondary data so one click never floods PostgREST with 4 heavy calls.
     setTimeout(()=>{if(!current())return;
       const period=Number(panel.querySelector('[data-f-days]').value)||7;
       loadListing(scope,period,false)
       .then(x=>{if(!current()||Number(panel.querySelector('[data-f-days]').value)!==period)return;listing=x||emptyListing(scope,period);updateScopeOwnSummary(panel,scope,listing);refreshSkuOptions(panel,d,listing);applyFilters(panel,d,listing)})
       .catch(err=>{if(current())console.warn('Наш листинг догружается отдельно',err)});},120);
     setTimeout(()=>{if(!current())return;loadCompetitorPositions(false,scope)
       .then(x=>{if(!current())return;mergeCompetitorPositions(d,x||{rows:[]});applyFilters(panel,d,listing)})
       .catch(err=>{if(current())console.warn('Живые позиции конкурентов догружаются отдельно',err)});},260);
     setTimeout(()=>{if(!current())return;
       const period=Number(panel.querySelector('[data-f-price-days]').value)||7;
       loadCompetitorHistory(scope,period,false)
       .then(x=>{if(!current()||Number(panel.querySelector('[data-f-price-days]').value)!==period)return;mergeCompetitorHistory(d,x);applyFilters(panel,d,listing)})
       .catch(err=>{if(current())console.warn('История цен конкурентов догружается отдельно',err)});},420);
   }catch(err){
     if(!current())return;
     d.__scopeLoading=null;applyFilters(panel,d,listing);
     const holder=panel.querySelector('[data-tm224-rows]');
     if(holder)holder.innerHTML='<div class="tr14-warn"><b>Не удалось загрузить выбранную подгруппу.</b><br>'+E(err?.message||err)+'</div>';
   }
 });
 panel.querySelectorAll('[data-f-view],[data-f-brand],[data-f-status],[data-f-analysis-state],[data-f-competitor-kind],[data-f-sku],[data-f-trend],[data-f-price-trend],[data-f-top10],[data-f-gaps],[data-f-mrc]').forEach(x=>x.addEventListener('change',()=>{delete panel.dataset.tm224Limit;applyFilters(panel,d,listing)}));
 panel.querySelector('[data-f-price-days]')?.addEventListener('change',async e=>{
   const select=e.currentTarget;
   const scope=panel.querySelector('[data-f-scope]')?.value||'',days=N(select.value)||7,ticket=scopeEpoch;if(!scope)return;
   applyFilters(panel,d,listing);
   try{const h=await loadCompetitorHistory(scope,days,false);if(ticket!==scopeEpoch||panel.querySelector('[data-f-price-days]')?.value!==String(days))return;mergeCompetitorHistory(d,h);applyFilters(panel,d,listing)}
   catch(err){console.warn('Не удалось загрузить историю цен конкурентов',err);applyFilters(panel,d,listing)}
 });
 panel.querySelector('[data-f-days]')?.addEventListener('change',async e=>{
   const select=e.currentTarget;
   const scope=panel.querySelector('[data-f-scope]')?.value||'',days=N(select.value)||7,ticket=scopeEpoch;if(!scope)return;
   applyFilters(panel,d,listing);
   try{const result=await loadListing(scope,days,false);if(ticket!==scopeEpoch||panel.querySelector('[data-f-days]')?.value!==String(days))return;listing=result;updateScopeOwnSummary(panel,scope,listing);refreshSkuOptions(panel,d,listing);applyFilters(panel,d,listing)}
   catch(err){alert('Не удалось загрузить историю нашего листинга: '+(err?.message||err))}
 });
 panel.querySelector('[data-tm224-refresh]')?.addEventListener('click',async()=>{
   last=null;lastAt=0;scopeCache.clear();scopeFlights.clear();listingCache.clear();listingFlights.clear();
   historyCache.clear();historyFlights.clear();detailCache.clear();positionCache.clear();positionFlights.clear();
   positionHistoryCache.clear();stateCountsCache=null;stateCountsFlight=null;delete panel.dataset.tm224Limit;await open(panel,null,true)
 });
 panel.querySelector('[data-tm224-export]')?.addEventListener('click',e=>exportExcel(e.currentTarget));
 panel.querySelector('[data-tm224-priorities]')?.addEventListener('click',()=>{
   const sel=panel.querySelector('[data-f-scope]');
   panel.querySelector('[data-f-analysis-state]').value='';
   sel.value='';sel.dispatchEvent(new Event('change',{bubbles:true}));
   sel.focus({preventScroll:true});
   sel.scrollIntoView({behavior:'smooth',block:'center'});
 });
 panel.querySelectorAll('[data-tm224-check-scope]').forEach(btn=>btn.addEventListener('click',async()=>{
   const scope=btn.dataset.tm224CheckScope||'';
   try{
     const res=await manualPositionRefresh(scope,btn);
     const p=await loadCompetitorPositions(true,scope);mergeCompetitorPositions(d,p);applyFilters(panel,d,listing);
     alert(res?.skipped?(res.message||'Категория уже проверена недавно.'):'Позиции реально перепроверены на 21vek. Успешных наблюдений: '+E(res?.success_count??0)+(N(res?.error_count)>0?' · ошибок: '+E(res.error_count):''));
   }catch(err){alert('Не удалось перепроверить позиции: '+(err?.message||err))}
 }));

 if(panel.__tm224MoreHandler)panel.removeEventListener('click',panel.__tm224MoreHandler);
 panel.__tm224MoreHandler=async e=>{
   const copy=e.target.closest?.('[data-tm224-copy]');
   if(copy){
     const el=copy.closest('[data-tm224-review-detail]');
     const row=d.rows.find(r=>detailKey(r.scope_key,r.product_key)===detailKey(el.dataset.scope,el.dataset.product));
     if(!row)return;
     const label=scopes.find(x=>x.scope_key===row.scope_key)?.subgroup||'Подгруппа';
     const brief=reviewText(row,label);
     const status=el.querySelector('[data-tm224-copy-status]');
     try{
       await navigator.clipboard.writeText(brief);
       status.textContent='Скопировано';
     }catch(_){
       status.textContent='Выделите и скопируйте текст';
       let field=el.querySelector('[data-tm224-copy-text]');
       if(!field){
         field=document.createElement('textarea');field.dataset.tm224CopyText='';field.readOnly=true;field.rows=5;
         field.setAttribute('aria-label','Текст для проверки');
         el.querySelector('[data-detail-body]').appendChild(field);
       }
       field.value=brief;field.focus();field.select();
     }
     return;
   }
   const more=e.target.closest?.('[data-tm224-more]');
   if(!more)return;
   const step=Number(more.dataset.tm224More)||120;
   panel.dataset.tm224Limit=String((Number(panel.dataset.tm224Limit)||step)+step);
   applyFilters(panel,d,listing);
 };
 panel.addEventListener('click',panel.__tm224MoreHandler);
 if(panel.__tm224DetailHandler)panel.removeEventListener('toggle',panel.__tm224DetailHandler,true);
 panel.__tm224DetailHandler=async e=>{
   const el=e.target?.closest?.('[data-tm224-detail]');
   if(!el||!el.open||el.dataset.loading==='1')return;
   const scope=el.dataset.scope||'',product=el.dataset.product||'';
   const row=(Array.isArray(d.rows)?d.rows:[]).find(x=>String(x.scope_key||'')===scope&&String(x.product_key||'')===product);
   if(!row)return;
   el.dataset.loading='1';
   const body=el.querySelector('[data-detail-body]');if(body)body.textContent='Загружаю характеристики…';
   try{
     const detail=await loadCompetitorDetail(scope,product,false);
     let posHistory={};
     try{posHistory=await loadCompetitorPositionHistory(scope,product,false)}catch(err){console.warn('История позиции конкурента недоступна отдельно',err)}
     Object.assign(row,detail||{}, {__detailLoaded:true,__positionWatchHistory:posHistory||{}});
     const lp=listingRowsMap(listing).get(listingKey(row.scope_key,row.our_sku));
     if(!el.isConnected)return;
     if(el.hasAttribute('data-tm224-review-detail')){
       el.removeAttribute('data-tm224-detail');
       if(body)body.innerHTML=reviewEvidence(row,lp);
     }else{
       const box=document.createElement('div');box.innerHTML=details(row,lp);
       const fresh=box.firstElementChild;
       if(fresh){fresh.open=el.open;el.replaceWith(fresh)}
     }
   }catch(err){
     el.dataset.loading='0';
     if(body)body.textContent='Не удалось загрузить характеристики: '+(err?.message||err);
   }
 };
 panel.addEventListener('toggle',panel.__tm224DetailHandler,true);
}
async function open(panel,ctx,force=false){
 if(!panel)return;
 panel.style.setProperty('display','block','important');
 panel=window.crmTriovistListingAudit?.mount(panel) || panel;
 panel.innerHTML='<div class="tr14-info">Загружаю конкурентный анализ 21vek…</div>';
 try{
  // Only the 36 KB metadata cache is critical. Products, listing and history
  // are loaded after a category is selected.
  const dash=await load(force);
  let stateCounts=null;
  try{stateCounts=await loadStateCounts(force)}catch(err){console.warn('Счётчик состояний конкурентов временно недоступен; основной анализ открыт',err)}
  mergeStateCounts(dash,stateCounts);
  render(panel,dash,emptyListing('',7));
 }catch(e){panel.innerHTML='<div class="tr14-warn"><b>Конкурентный анализ пока недоступен.</b><br>'+E(e?.message||e)+'</div>'}
}
window.RESANTA_TRIOVIST_COMPETITORS_V236218=Object.freeze({version:V,open,refresh:()=>{
 last=null;lastAt=0;scopeCache.clear();scopeFlights.clear();listingCache.clear();listingFlights.clear();
 historyCache.clear();historyFlights.clear();detailCache.clear();positionCache.clear();positionFlights.clear();positionHistoryCache.clear();stateCountsCache=null;stateCountsFlight=null;
 return load(true).then(async d=>{let s=null;try{s=await loadStateCounts(true)}catch(err){console.warn('Счётчик состояний конкурентов временно недоступен; основной анализ сохранён',err)}return mergeStateCounts(d,s)});
},automaticMarket:true,lazyMarketByScope:true,positionHistory:true,liveCompetitorPositionWatch:true,livePositionDepth:120,livePositionTargetHours:3,manualScopeRefresh:true,competitorPriceHistory:true,competitorPriceFilters:[3,7,10,14,20,30],sprayerProfile:true,impactWrenchProfile:true,circularSawProfile:true,impactDrillProfile:true,cordlessScrewdriverProfile:true,paintSprayerProfile:true,jigsawProfile:true,rotaryHammerProfile:true,planerProfile:true,reciprocatingSawProfile:true,constructionVacuumProfile:true,constructionHeatGunProfile:true,miterSawProfile:true,benchGrinderProfile:true,angleGrinderProfile:true,circulationPumpProfile:true,drainagePumpProfile:true,fecalPumpProfile:true,surfacePumpProfile:true,boreholePumpProfile:true,preserveResultWithIncompleteFlag:true,ownListingHistory:true,fullMarketAccess:true,mainCompetitorModel:true,excel:true});
})();
