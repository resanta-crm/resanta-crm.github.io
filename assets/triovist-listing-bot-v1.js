(() => {
 'use strict';
 const owner='payushin_ar@resanta.ru';
 function canOpen(){
  const user=typeof currentUser==='undefined'?window.currentUser:currentUser;
  const profile=typeof currentProfile==='undefined'?window.currentProfile:currentProfile;
  return Boolean(user?.id&&profile?.id===user.id&&profile.role==='boss'&&String(user.email||'').trim().toLowerCase()===owner);
 }
 const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
 const amount=value=>Number.isFinite(value)?value.toLocaleString('ru-BY'):'—';
 const signed=value=>Number.isFinite(value)?(value>0?'+':'')+amount(value):'—';
 const stamp=value=>value?new Intl.DateTimeFormat('ru-BY',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Minsk'}).format(new Date(value)):'—';
 const median=values=>{
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(values.length/2);
  return values.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
 };
 const rounded=value=>value===null?null:Math.round(value*10)/10;
 const goodRank=row=>row?.state==='top120'&&Number.isInteger(row.position)&&row.position>=1&&row.position<=120;
 const observed=row=>goodRank(row)||row?.state==='outside_top120';
 const reached=(row,target)=>goodRank(row)?Number(row.position<=target):row?.state==='outside_top120'?0:null;
 const difference=(before,after)=>goodRank(before)&&goodRank(after)?before.position-after.position:null;
 const knownPrice=(a,b)=>Number.isFinite(a.price)&&a.price>0&&a.price===b.price;
 const labelRank=row=>goodRank(row)?'№'+row.position:row?.state==='outside_top120'?'Вне топ‑120':'Без замера';
 const stockLabel=row=>row?.in_stock===true?'В наличии':row?.in_stock===false?'Нет в наличии':'—';
 const phases={availability:'Появление в наличии',delivery:'Сокращение доставки',content:'Правка карточки',movement:'Резкий сдвиг',open:'Своя гипотеза'};
 const runsBySku=observations=>{
  const result=new Map();
  for(const row of observations){
   if(!result.has(row.sku))result.set(row.sku,new Map());
   result.get(row.sku).set(row.day,row);
  }
  return result;
 };
 const ordered=series=>[...(series?.values()||[])].sort((a,b)=>a.day.localeCompare(b.day));
 const consecutive=(before,after)=>Date.parse(after.day)-Date.parse(before.day)===86400000;
 const unchangedCard=(a,b)=>a.in_stock!==null&&a.in_stock===b.in_stock&&Number.isFinite(a.delivery)&&a.delivery===b.delivery;
 const isFaster=(before,after)=>before.in_stock===true&&after.in_stock===true&&Number.isFinite(before.delivery)&&Number.isFinite(after.delivery)&&after.delivery<before.delivery;
 const backInStock=(before,after)=>before.in_stock===false&&after.in_stock===true;
 function signals(bySku,kind,target){
  const events=[];
  for(const [sku,series] of bySku){
   const rows=ordered(series);
   for(let i=1;i<rows.length;i++){
    const before=rows[i-1],after=rows[i];
    if(!consecutive(before,after)||!observed(before)||!observed(after)||!knownPrice(before,after))continue;
    if(!(kind==='availability'?backInStock(before,after):isFaster(before,after)))continue;
    const gain=difference(before,after),entered=reached(after,target)-reached(before,target),controls=[];
    for(const [peer,values] of bySku){
     if(peer===sku)continue;
     const a=values.get(before.day),b=values.get(after.day);
     if(!observed(a)||!observed(b)||!knownPrice(a,b))continue;
     const stable=a.in_stock===false&&b.in_stock===false
      ?a.delivery===b.delivery:unchangedCard(a,b);
     if(!stable)continue;
     if(a.in_stock!==before.in_stock||goodRank(a)!==goodRank(before))continue;
     if(goodRank(a)&&Math.abs(a.position-before.position)>25)continue;
     if(Math.abs(a.price/before.price-1)>0.3)continue;
     controls.push({sku:peer,gain:difference(a,b),entered:reached(b,target)-reached(a,target)});
    }
    const exact=controls.map(x=>x.gain).filter(Number.isFinite);
    events.push({sku,before,after,gain,entered,controls:controls.length,controlSkus:controls.map(x=>x.sku),
      lift:gain!==null&&exact.length>=2?rounded(gain-median(exact)):null,
      targetLift:controls.length>=2?rounded(entered-median(controls.map(x=>x.entered))):null});
   }
  }
  return events.sort((a,b)=>b.after.day.localeCompare(a.after.day)||a.sku.localeCompare(b.sku));
 }
 function editResult(event,bySku,target){
  const detail=event.detail,history=ordered(bySku.get(detail.sku)),controls=bySku.get(detail.control_sku);
  const moment=Date.parse(detail.observed_at),before=[],after=[];
  for(const row of history){
   const peer=controls?.get(row.day);
   if(!observed(row)||!observed(peer))continue;
   const times=[Date.parse(row.observed_at),Date.parse(peer.observed_at)];
   if(times.every(x=>x<moment&&x>=moment-7*86400000))before.push({row,peer});
   if(times.every(x=>x>moment&&x<=moment+14*86400000))after.push({row,peer});
  }
  const exact=rows=>rows.filter(x=>goodRank(x.row)&&goodRank(x.peer));
  const b=exact(before),a=exact(after);
  const samples=[...before,...after],initial=before[0];
  const clean=initial&&samples.every(x=>knownPrice(initial.row,x.row)&&knownPrice(initial.peer,x.peer)&&
   unchangedCard(initial.row,x.row)&&unchangedCard(initial.peer,x.peer));
  const share=(rows,key)=>rows.filter(x=>reached(x[key],target)===1).length/rows.length;
  const enough=before.length>=3&&after.length>=3;
  const beforeGap=median(b.map(x=>x.peer.position-x.row.position)),afterGap=median(a.map(x=>x.peer.position-x.row.position));
  return {before:before.length,after:after.length,exactBefore:b.length,exactAfter:a.length,clean:Boolean(clean),enough,
   lift:b.length>=3&&a.length>=3?rounded(afterGap-beforeGap):null,
   targetLift:enough?rounded(100*(share(after,'row')-share(before,'row')-share(after,'peer')+share(before,'peer'))):null};
 }
 function movements(series){
  const rows=ordered(series),events=[];
  for(let i=1;i<rows.length;i++){
   const before=rows[i-1],after=rows[i],gain=difference(before,after);
   if(!consecutive(before,after))continue;
   const crossed=observed(before)&&observed(after)&&(reached(before,50)!==reached(after,50)||reached(before,10)!==reached(after,10));
   if((gain===null||Math.abs(gain)<10)&&!crossed)continue;
   const known=Number.isFinite(before.price)&&Number.isFinite(after.price)&&before.in_stock!=null&&after.in_stock!=null&&
    Number.isFinite(before.delivery)&&Number.isFinite(after.delivery);
   const detail=[before.price!==after.price&&'цена',before.in_stock!==after.in_stock&&'наличие',before.delivery!==after.delivery&&'доставка'].filter(Boolean).join(', ');
   events.push({before,after,gain,reason:known?(detail?'Изменились '+detail:'Цена, наличие и доставка прежние. Причина сдвига неизвестна.'):'Не хватает сопоставимых полей карточки.'});
  }
  return events.reverse();
 }
 function regionPairs(journal,sku){
  const rows=journal.filter(e=>e.kind==='region'&&(!sku||e.detail.sku===sku));
  const pairs=[];
  for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
   const a=rows[i].detail,b=rows[j].detail;
   if(a.sku===b.sku&&a.city.toLowerCase()!==b.city.toLowerCase()&&
      Math.abs(Date.parse(a.observed_at)-Date.parse(b.observed_at))<=60*60000)pairs.push([a,b]);
  }
  return pairs;
 }
 function guess(question){
  if(/корзин|заказ|клик|показ|конверси/iu.test(question))return 'open';
  if(/налич|остат|законч|снова появ/iu.test(question))return 'availability';
  if(/достав|самовывоз|быстр/iu.test(question))return 'delivery';
  if(/названи|заголов|карточк.*прав|описани|фото/iu.test(question))return 'content';
  if(/перестав|вручную|скач|поднял|упал|почему/iu.test(question))return 'movement';
  return 'open';
 }
 const link=(url,title)=>{
  try{
   const parsed=new URL(url);
   if(parsed.protocol==='https:'&&['21vek.by','www.21vek.by'].includes(parsed.hostname))
    return '<a href="'+escape(parsed.href)+'" target="_blank" rel="noopener noreferrer">'+escape(title)+'</a>';
  }catch{}
  return escape(title);
 };
 const table=(headers,rows)=>rows.length?'<div class="tlb-scroll"><table><thead><tr>'+
  headers.map(x=>'<th scope="col">'+escape(x)+'</th>').join('')+'</tr></thead><tbody>'+
  rows.map(row=>'<tr>'+row.map(value=>'<td>'+value+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':
  '<p class="tlb-muted">Пока нет подходящих замеров.</p>';
 function observationLines(state){
  const {data,bySku,sku,target}=state;
  const chosen=data.watch.find(x=>x.sku===sku),series=bySku.get(sku),records=ordered(series).reverse();
  const recent=records.slice(0,14),last=records[0],stockCount=records.filter(x=>x.in_stock!==null).length;
  const changed=movements(series).slice(0,8);
  const peers=data.competitors.slice(0,120),leader=peers.slice(0,10);
  const nearest=peers.filter(p=>Math.abs(p.position-(chosen?.position||target))<=8).slice(0,12);
  return '<section class="tlb-box"><div class="tlb-headline"><h4>'+link(chosen?.product_url,chosen?.product_name||sku)+'</h4>'+
   '<span class="tlb-pill">Цель топ‑'+target+'</span></div><p>SKU '+escape(sku)+' · '+escape(labelRank(last))+
   ' · '+escape(stamp(last?.observed_at))+'</p><p class="tlb-muted">История · '+amount(records.length)+' замеров, из них с наличием '+amount(stockCount)+
   '. Доставка относится к Минску. Для сравнения цены и наличия используется снимок карточки за 24 часа до замера.</p>'+
   '<h5>Что изменилось</h5>'+
   table(['Дата','Место было → стало','Наблюдение'],changed.map(x=>[escape(x.after.day),escape(labelRank(x.before)+' → '+labelRank(x.after)),escape(x.reason)]))+
   '<h5>Последние замеры</h5>'+table(['Дата','Место','Цена, BYN','Наличие','Доставка, дней','Снимок карточки'],
    recent.map(x=>[escape(x.day),escape(labelRank(x)),amount(x.price),stockLabel(x),amount(x.delivery),escape(stamp(x.card_at))]))+
   '<details><summary>Конкуренты из топ‑10 и рядом по позиции</summary><p class="tlb-muted">Запрос «'+escape(data.query)+'», снимок конкурентов '+escape(stamp(peers[0]?.observed_at))+'.</p>'+
   table(['Место','Товар','Цена, BYN'],[...new Set([...leader,...nearest])].map(x=>[amount(x.position),link(x.product_url,x.model||x.brand),amount(x.current_price)]))+
   '</details></section>';
 }
 function hypothesisPanel(state,kind){
  const all=signals(state.bySku,kind,state.target);
  const focus=all.filter(event=>event.sku===state.sku);
  const matched=(focus.length?focus:all).filter(x=>x.controls>=2),lifts=matched.map(x=>x.lift).filter(Number.isFinite);
  const replicated=new Set(matched.map(x=>x.sku)).size;
  const status=replicated>=3?'Есть наблюдения с контрольными SKU':'Данных для устойчивого вывода пока мало';
  const medianLift=rounded(median(lifts)),goalChanges=matched.filter(x=>x.targetLift>0).length;
  return '<section class="tlb-box"><h4>'+phases[kind]+'</h4><p><strong>'+status+'</strong></p>'+
   '<p>'+all.length+' событий по подгруппе · '+focus.length+' у выбранного SKU · '+matched.length+' сопоставлений с контролем'+
   (medianLift===null?'':' · медианное изменение относительно контроля '+signed(medianLift)+' мест')+
   (matched.length?' · улучшений входа в топ‑'+state.target+' относительно контроля '+goalChanges:'')+'</p>'+
   '<p class="tlb-muted">Событие считается между двумя соседними днями при прежней цене. Контрольные товары из того же запроса, близкие по исходной позиции и цене, со стабильными наличием и доставкой.</p>'+
   table(['Дата','SKU','Было → стало','Доставка','Контроль','Изменение сверх контроля'],
    (focus.length?focus:all).slice(0,12).map(x=>[escape(x.after.day),escape(x.sku),escape(labelRank(x.before)+' → '+labelRank(x.after)),
      escape(kind==='availability'?stockLabel(x.before)+' → '+stockLabel(x.after):amount(x.before.delivery)+' → '+amount(x.after.delivery)+' дн.'),x.controls?'<details><summary>'+amount(x.controls)+'</summary>'+escape(x.controlSkus.join(', '))+'</details>':'—',signed(x.lift)]))+
   '</section>';
 }
 function contentPanel(state,options){
  const editRows=state.data.journal.filter(x=>x.kind==='edit'&&x.detail.sku===state.sku);
  const results=editRows.map(x=>{
   const e=editResult(x,state.bySku,state.target);
   const status=!e.enough?'Собираются замеры':!e.clean?'Изменились условия или есть пропуски':'Контрольное сравнение рассчитано';
   return [escape(stamp(x.detail.observed_at)),escape(x.detail.note),escape(x.detail.control_sku),e.before+' / '+e.after,
    e.clean&&e.enough?escape((e.lift===null?'Места —':signed(e.lift)+' мест')+' · '+signed(e.targetLift)+' п. п. топ‑'+state.target):'—',status];
  });
  return '<section class="tlb-box"><h4>Правка карточки</h4><p class="tlb-muted">Запишите одну уже опубликованную правку и выберите похожий товар без правки. Сравнение использует 7 дней до события и до 14 дней после. Для вывода нужно минимум по 3 общих замера и сопоставимые цена, наличие и доставка.</p>'+
   '<form data-tlb-event="edit" class="tlb-form"><label>Контрольный SKU<select name="control_sku" required><option value="">Выберите товар</option>'+options+'</select></label>'+
   '<label>Когда правка стала видна, Минск<input type="datetime-local" name="observed_at" required value="'+localDate()+'"></label>'+
   '<label class="tlb-wide">Что изменили<input name="note" required minlength="8" maxlength="500" placeholder="Изменили название на странице 21vek"></label>'+
   '<button type="submit" class="btn-primary">Зафиксировать правку</button></form>'+
   table(['Правка видна','Изменение','Контрольный SKU','Замеры до / после','Относительный эффект','Статус'],results)+'</section>';
 }
 function regionalPanel(state){
  const pairs=regionPairs(state.data.journal,state.sku);
  const rows=pairs.map(([a,b])=>[escape(stamp(a.observed_at)+' / '+stamp(b.observed_at)),escape(a.city+' / '+b.city),
   escape(labelRank(a)+' / '+labelRank(b)),escape((a.stock==='available'?'В наличии':a.stock==='unavailable'?'Нет':'—')+' / '+(b.stock==='available'?'В наличии':b.stock==='unavailable'?'Нет':'—')),
   escape(amount(a.delivery_days)+' / '+amount(b.delivery_days)),escape(a.note+' / '+b.note)]);
  return '<details class="tlb-box"><summary>Проверка по городам</summary><p class="tlb-muted">Внесите два замера одного SKU по запросу «'+escape(state.data.query)+'» с одинаковой сортировкой и разницей до часа. Укажите источник замера.</p>'+
   '<form data-tlb-event="region" class="tlb-form">'+
   '<label>Город<input name="city" required minlength="2" maxlength="70"></label>'+
   '<label>Время замера, Минск<input name="observed_at" type="datetime-local" required value="'+localDate()+'"></label>'+
   '<label>Выдача<select name="state"><option value="top120">В топ‑120</option><option value="outside_top120">Вне топ‑120</option></select></label>'+
   '<label>Позиция<input name="position" type="number" min="1" max="120" required></label>'+
   '<label>Наличие<select name="stock"><option value="unknown">Неизвестно</option><option value="available">В наличии</option><option value="unavailable">Нет</option></select></label>'+
   '<label>Доставка, дней<input name="delivery_days" type="number" min="0" max="365"></label>'+
   '<label class="tlb-wide">Источник или примечание<input name="note" required minlength="5" maxlength="500"></label>'+
   '<button type="submit" class="btn-primary">Сохранить замер</button></form>'+
   table(['Время','Города','Место','Наличие','Дни','Источник'],rows)+'</details>';
 }
 function journalPanel(state){
  const {data,sku,target}=state;
  const rows=data.journal.filter(x=>!x.detail.sku||x.detail.sku===sku);
  const latest=rows.find(x=>x.kind==='hypothesis');
  const lookup=latest?({
   availability:'Откройте расчёт по появлению в наличии.',
   delivery:'Откройте расчёт по сокращению доставки.',
   content:'Для этой гипотезы зафиксируйте видимую правку и контрольный SKU.',
   movement:'Сравните резкие сдвиги и снимки конкурентов во вкладке «Наблюдение». Ручная перестановка требует подтверждения 21vek.',
   open:'Для этого вопроса автоматического вывода пока нет. Для корзин и заказов нужна выгрузка реальных событий 21vek.'
  })[latest.detail.topic]:'';
  return '<section class="tlb-box"><h4>Моя гипотеза</h4><form data-tlb-event="hypothesis" class="tlb-form">'+
   '<label class="tlb-wide">Вопрос<textarea name="question" required minlength="5" maxlength="500" rows="2" placeholder="Влияет ли доставка на следующий день на место конвектора?"></textarea></label>'+
   '<label>Тип проверки<select name="topic"><option value="auto">Определить по вопросу</option>'+
   Object.entries(phases).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>'+
   '<button type="submit" class="btn-primary">Сохранить и проверить</button></form>'+
   (latest?'<p><strong>'+escape(latest.detail.question)+'</strong></p><p>'+escape(lookup)+
    (['availability','delivery','content'].includes(latest.detail.topic)?' <button class="btn-secondary" type="button" data-tlb-section="checks">К проверке</button>':
     latest.detail.topic==='movement'? ' <button class="btn-secondary" type="button" data-tlb-section="watch">К наблюдению</button>':'')+'</p>':'')+
   '</section><section class="tlb-box"><h4>Журнал доказательств</h4><p class="tlb-muted">Позиции и сравнения пересчитываются по снимкам CRM. В этом журнале сохранены ваши вопросы, правки и замеры по городам.</p>'+
   table(['Когда записано','Действие','SKU','Детали'],rows.map(x=>[escape(stamp(x.created_at)),
    escape(x.kind==='hypothesis'?phases[x.detail.topic]:x.kind==='edit'?'Правка карточки':'Замер · '+x.detail.city),escape(x.detail.sku||'Все'),
    escape(x.detail.question||x.detail.note)]))+
   '<p>Цель для проверки · топ‑'+target+'</p></section>';
 }
 const apiError={
  listing_bot_owner_only:'Вкладка доступна только Александру Паюшину.',
  listing_bot_scope_missing:'Нет снимков для пилотной подгруппы «Конвекторы».',
  listing_bot_invalid_edit:'Проверьте контрольный SKU, дату видимой правки и описание.',
  listing_bot_invalid_hypothesis:'Укажите вопрос от 5 до 500 символов.',
  listing_bot_invalid_region:'Проверьте город, время, позицию и источник замера.',
  listing_bot_event_conflict:'Эта отправка уже связана с другим событием.',
  listing_bot_unknown_sku:'Выберите SKU из пилотной подгруппы.'
 };
 const localDate=()=>new Date(Date.now()+3*3600000).toISOString().slice(0,16);
 async function rpc(action,payload={}){
  if(!canOpen())throw Error('listing_bot_owner_only');
  const client=typeof db==='undefined'?window.db:db;
  if(!client?.rpc)throw Error('Соединение с CRM ещё не готово.');
  const result=await client.rpc('triovist_listing_bot_v1',{p_action:action,p_payload:payload});
  if(result.error)throw result.error;
  return result.data;
 }
 async function open(host){
  if(!canOpen())return false;
  const state={data:null,bySku:null,sku:'',section:'watch',target:50,busy:false};
  const active=()=>host.isConnected&&canOpen();
  const sections=[['watch','Наблюдение'],['checks','Проверки'],['journal','Мои гипотезы и журнал']];
  const choices=(omit='')=>state.data.watch.filter(x=>x.sku!==omit).map(x=>'<option value="'+escape(x.sku)+'"'+
   (x.sku===state.sku?' selected':'')+'>'+escape(x.sku+' · '+x.product_name)+'</option>').join('');
  function render(){
   if(!active())return;
   const data=state.data;
   host.innerHTML='<div class="tlb"><header class="tlb-headline"><h3>Листинг-бот</h3><span class="tlb-pill">Платные вызовы · 0</span></header>'+
    '<p class="tlb-muted">Пилот · Конвекторы · запрос «'+escape(data.query)+'» · '+data.watch.length+' SKU. Данные обновляет действующий монитор 21vek.</p>'+
    '<div class="tlb-bar"><label>Артикул<select data-tlb-sku>'+choices()+'</select></label><label>Цель<select data-tlb-target>'+
    '<option value="50"'+(state.target===50?' selected':'')+'>Топ‑50</option><option value="10"'+(state.target===10?' selected':'')+'>Топ‑10</option></select></label></div>'+
    '<nav aria-label="Листинг-бот" class="tlb-tabs">'+sections.map(([key,title])=>'<button type="button" data-tlb-section="'+key+'" aria-pressed="'+(state.section===key)+'">'+title+'</button>').join('')+'</nav>'+
    '<p role="status" data-tlb-status></p>'+
    (state.section==='watch'?observationLines(state):state.section==='checks'?
      hypothesisPanel(state,'availability')+hypothesisPanel(state,'delivery')+contentPanel(state,choices(state.sku))+regionalPanel(state):journalPanel(state))+'</div>';
  }
  function accept(data){
   state.data=data;
   state.bySku=runsBySku(data.observations);
   if(!data.watch.some(x=>x.sku===state.sku))state.sku=data.watch[0]?.sku||'';
   render();
  }
  host.onclick=event=>{
   const selected=event.target.closest('[data-tlb-section]');
   if(!selected||!active()||state.busy)return;
   state.section=selected.dataset.tlbSection;
   render();
   host.querySelector('[data-tlb-section="'+state.section+'"]')?.focus();
  };
  host.onchange=event=>{
   if(state.busy||!active())return;
   const input=event.target;
   if(input.matches('[data-tlb-sku]'))state.sku=input.value;
   else if(input.matches('[data-tlb-target]'))state.target=Number(input.value);
   else if(input.name==='state'){
    const position=input.form.elements.position;
    position.disabled=input.value==='outside_top120';
    position.required=!position.disabled;
    return;
   }else return;
   render();
   host.querySelector(input.matches('[data-tlb-sku]')?'[data-tlb-sku]':'[data-tlb-target]')?.focus();
  };
  host.onsubmit=async event=>{
   const form=event.target.closest('[data-tlb-event]');
   if(!form)return;
   event.preventDefault();
   if(state.busy||!active()||!form.reportValidity())return;
   const action=form.dataset.tlbEvent,payload=Object.fromEntries(new FormData(form));
   const signature=JSON.stringify(payload);
   if(form.dataset.req!==signature){
    form.dataset.req=signature;
    form.dataset.id=crypto.randomUUID();
   }
   payload.id=form.dataset.id;
   payload.sku=state.sku;
   if(payload.topic==='auto')payload.topic=guess(payload.question);
   if(payload.observed_at)payload.observed_at=new Date(payload.observed_at+':00+03:00').toISOString();
   if(payload.delivery_days==='')payload.delivery_days=null;
   const button=form.querySelector('button[type="submit"]');
   state.busy=true;
   button.disabled=true;
   host.querySelector('[data-tlb-status]').textContent='Сохраняю…';
   try{
    const data=await rpc(action,payload);
    if(active()){
     accept(data);
     host.querySelector('[data-tlb-status]').textContent='Запись сохранена.';
    }
   }catch(error){
    if(active())host.querySelector('[data-tlb-status]').textContent=apiError[error.message]||'Запись пока не сохранена. Проверьте поля и повторите.';
   }finally{
    state.busy=false;
    button.disabled=false;
   }
  };
  host.innerHTML='<p class="tr14-info" role="status">Загружаю снимки 21vek…</p>';
  try{
   const data=await rpc('read');
   if(active())accept(data);
   return true;
  }catch(error){
   if(active())host.innerHTML='<p class="tr14-warn" role="alert">'+escape(apiError[error.message]||'Снимки сейчас недоступны. Нажмите «Обновить» в Триовисте.')+'</p>';
   return false;
  }
 }
 window.RESANTA_TRIOVIST_LISTING_BOT=Object.freeze({canOpen,open,runsBySku,signals,editResult,movements,guess,regionPairs});
})();
