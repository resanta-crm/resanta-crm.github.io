(function (w, document) {
 'use strict';
 const outcomes = {
  in_stock:'Есть на ТТ',
  previous_special_order:'Брали под заказ',
  slow_moving:'Неликвид',
  shipped_reported:'Отгрузили',
  not_in_warehouse:'Нет на складе',
  not_in_stock:'Нет в ТТ'
 };
 const legacyOutcomes={ordered_for_delivery:'Заказали для отгрузки клиенту'};
 const emptyTranscript = 'Подтверждаю: наших товаров на полке нет';
 const sessions = new Map();
 const esc = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]));
 const norm = value => String(value ?? '').toLowerCase().replaceAll('ё','е').trim();
 const labelDate = value => new Intl.DateTimeFormat('ru-RU', {timeZone:'Europe/Minsk', dateStyle:'short'}).format(new Date(value));
 const labelMonth = value => new Intl.DateTimeFormat('ru-RU', {timeZone:'UTC',month:'short',year:'numeric'}).format(new Date(value));
 const hostElements = new WeakMap();
 let activeRecording;
 const getDb = () => typeof db !== 'undefined' ? db : w.db;
 const profile = () => typeof currentProfile !== 'undefined' ? currentProfile : null;
 function rpc(name, args) {
  return getDb().rpc(name, args).then(({data,error}) => { if (error) throw error; return data; });
 }
 function eligible(client, route) {
  if (!client?.id || !route?.id || route.is_network_point || route.network_point_id || route.removed || route.is_office_day) return false;
  return true;
 }
 function read(key,point) {
  try {
   const stored=JSON.parse(w.localStorage?.getItem(key)||sessionStorage.getItem(key));
   return stored&&(!stored.point||stored.point===point)?stored.draft:null;
  } catch { return null; }
 }
 function persist(state) {
  const record=JSON.stringify({point:state.point,draft:state.draft});
  try {
   sessionStorage.setItem(state.key,record);
  } catch {}
  try {
   w.localStorage?.setItem(state.key,record);
  } catch {}
 }
 function draftChanged(state) {
  state.draft.request = null;
  persist(state);
 }
 const statusOf = row => row.status || (row.shelf_qty > 0 ? 'in_stock' : 'not_in_stock');
 const statusLabel = row => outcomes[statusOf(row)] || legacyOutcomes[statusOf(row)] || '—';
 function reviewMessage(error) {
  return ({
   SHELF_SCOPE:'Откройте своего клиента из утверждённого маршрута.',
   SHELF_EXCLUDED:'Клиент исключён из пересчёта полки.',
   SHELF_MONTH_DONE:'Есть свежая сверка этой точки. Откройте её, чтобы продолжить.',
   SHELF_REVIEW_STALE:'Сверка уже изменилась. Откройте её снова, чтобы сохранить свой черновик.',
   SHELF_INVALID:'Проверьте список артикулов, количества и длину заметки.',
   SHELF_UNKNOWN_SKU:'Один из артикулов отсутствует в прайсе и истории клиента.',
   SHELF_QUANTITY:'Проверьте фактическое количество по отмеченным товарам.',
   SHELF_PHOTO_SCOPE:'Не удалось подтвердить фотографии. Прикрепите их заново.',
   shelf_unknown_sku:'Артикул не найден однозначно. Выберите товар из истории или уточните диктовку.',
   shelf_items_missing:'Укажите артикул и количество либо найдите товар по названию.',
   shelf_quantity_unclear:'В диктовке неясно количество. Укажите его вручную.'
  })[error?.message] || (w.navigator.onLine===false
   ? 'Нет связи. Черновик остаётся на устройстве. Повторите после подключения.'
   : 'Не удалось выполнить действие. Повторите или внесите данные вручную.');
 }
 function namesInSpeech(transcript, candidates) {
  const phrases = norm(transcript).replace(/^(?:лера[,. ]+)+/u,'').split(/[,;\n]|\s+и\s+/u);
  const words = value => (value.match(/[а-яa-z][а-яa-z-]{3,}/gu) || [])
   .filter(word => !['штук','полке','запас','нашли','пересчёт','количество','артикул','лера','есть'].includes(word));
  return candidates.filter(item => phrases.some(phrase => {
   const terms = words(phrase);
   const title = norm(item.product);
   return terms.length>0 && terms.every(term => title.includes(term.slice(0,Math.min(term.length,6))));
  }));
 }
 function parseKnown(transcript, candidates) {
  const source = norm(transcript).replace(/\s*(?:\/|дробь)\s*/gu,'/');
  const matches = [...source.matchAll(/(?<![\d/])\d{1,6}(?:\/\d{1,6})+(?![\d/])/gu)];
  const found = new Set(), decoded = new Map();
  matches.forEach((match, i) => {
   const sku = match[0], item = candidates.find(row => row.sku === sku);
   if (!item) return;
   const suffix = source.slice(match.index+sku.length,matches[i+1]?.index ?? source.length);
   const count = suffix.match(/^\s*[,:–—-]?\s*(?:на полке\s+)?(\d{1,6})(?!\d|[.,]\d|\/)/u);
   const reserve = suffix.match(/(?:запас(?:е)?|резерв(?:е)?)\s*[:–—-]?\s*(\d{1,6})(?!\d|[.,]\d|\/)/u);
   if (found.has(sku)) throw Error('Повторяется артикул ' + sku + '. Уточните количество.');
   found.add(sku);
   if (count && Number(count[1])<=100000 && (!reserve || Number(reserve[1])<=100000)) {
    decoded.set(sku,{sku,product:item.product,shelf_qty:Number(count[1]),reserve_qty:reserve?Number(reserve[1]):null});
   }
  });
  for (const item of namesInSpeech(transcript,candidates)) found.add(item.sku);
  return {found,decoded,needsLookup:matches.some(match => !found.has(match[0]))};
 }
 async function invoke(name, options) {
  const r = await getDb().functions.invoke(name, options);
  if (r.error || r.data?.error) {
   let message = r.data?.error;
   try { message ||= (await r.error?.context?.json())?.error; } catch {}
   throw Error(message || r.error?.message || 'request_failed');
  }
  return r.data;
 }
 function stopRecording(host) {
  const current = activeRecording;
  if (!current || (host?.nodeType && !host.contains(current.panel))) return;
  if (current.recorder?.state==='recording') current.recorder.stop();
  else {
   activeRecording=null;
   current.stream?.getTracks().forEach(track=>track.stop());
  }
 }
 function mount(host, context) {
  const actor = profile();
  if (!actor?.id || !eligible(context.client, context.route)) {
   hostElements.delete(host);
   host.replaceChildren();
   host.hidden=true;
   return;
  }
  const {client,route,onSaved} = context;
  const key = ['crm-shelf-v6',actor.id,route.id,client.id].join(':');
  const point=JSON.stringify([route.physical_point_id||'',norm(route.city),norm(route.address||client.address)]);
  let state=sessions.get(key);
  if (!state || state.point!==point) {
   state={key,point,revision:0,draft:read(key,point)||{items:{},note:'',transcript:'',photos:[]}};
   sessions.set(key,state);
  }
  const mounted=hostElements.get(host);
  const inWorkspace=Boolean(context.inWorkspace);
  if (mounted?.key===key && mounted.revision===state.revision && mounted.inWorkspace===inWorkspace) {
   if(context.inVisit)void mounted.load();
   return;
  }
  const args = {p_client:client.id,p_route:route.id};
  const panel = document.createElement('details');
  panel.className='visit-sku-panel crm-shelf-count';
  const hasDraft=Object.keys(state.draft.items).length>0||state.draft.note||state.draft.transcript||state.draft.photos.length;
  panel.open=Boolean(hasDraft||inWorkspace||(!context.inVisit&&!state.context?.saved?.at));
  panel.innerHTML='<summary><strong>'+(context.inVisit?'Пересчёт полки':'Сверка полки · SKU')+'</strong><span data-shelf-badge></span></summary><div data-shelf-month hidden></div>'+
   '<p data-shelf-save role="status"></p><button type="button" class="btn-secondary" data-shelf-action="review" hidden></button>'+
   '<details data-shelf-rotation hidden><summary>Товары для ротации</summary><div data-shelf-rotation-items></div></details>'+
   '<div data-shelf-body><p data-shelf-source>История отгрузок из 1С.</p>'+
   '<p data-shelf-address></p><p data-shelf-load role="status"></p>'+
   '<div class="shelf-catalog-filters"><label class="shelf-field">Группа прайса<select data-shelf-category></select></label>'+
   '<label class="shelf-field">Подгруппа<select data-shelf-subgroup></select></label>'+
   '<label class="shelf-field">Артикул или наименование<input type="search" data-shelf-search autocomplete="off" placeholder="Например, 67/4/10 или конвектор"></label></div>'+
   '<p data-shelf-count role="status"></p><button type="button" class="btn-secondary" data-shelf-action="add-sku" hidden>Добавить артикул из прайса</button>'+
   (w.crmShelfExcel?'<details data-shelf-excel-box hidden><summary>Загрузить остатки из Excel</summary>'+
   '<label class="shelf-field">Файл Excel<input type="file" data-shelf-excel accept=".xlsx,.xls,.xlsm,.xlsb"></label>'+
   '<p data-shelf-excel-info role="status"></p>'+
   '<div class="shelf-catalog-filters" data-shelf-excel-columns hidden><label class="shelf-field" data-shelf-excel-sheet-field>Лист Excel<select data-shelf-excel-sheet></select></label>'+
   '<label class="shelf-field">Столбец с остатком<select data-shelf-excel-quantity></select></label></div>'+
   '<div data-shelf-excel-preview></div>'+
   '<div class="shelf-buttons"><button type="button" class="btn-secondary" data-shelf-action="apply-excel" hidden>Внести распознанные остатки в сверку</button>'+
   '<button type="button" class="btn-secondary" data-shelf-action="clear-excel" hidden>Сбросить импорт</button></div></details>':'')+
   '<details class="shelf-dictation"><summary>Диктовка артикулов</summary><div class="shelf-buttons">'+
   '<button type="button" class="btn-secondary" data-shelf-action="record">Продиктовать полку</button></div>'+
   '<label class="shelf-field">Распознанный текст<textarea data-shelf-text rows="3" maxlength="10000" placeholder="Например, 67/2/21 — 2 штуки, запас 1"></textarea></label>'+
   '<button type="button" class="btn-secondary" data-shelf-action="parse">Разобрать артикулы</button><p data-shelf-parse role="status"></p></details>'+
   '<div data-shelf-rows></div><button type="button" class="btn-secondary" data-shelf-action="more">Показать ещё</button>'+
   '<details><summary>Заметка и фото</summary><label class="shelf-field">Замечания по выкладке<textarea rows="2" maxlength="2000" data-shelf-note></textarea></label>'+
   '<button type="button" class="btn-secondary" data-shelf-action="record-note">Продиктовать замечания</button><p data-shelf-note-voice role="status"></p>'+
   '<label class="shelf-field">Фото по желанию<input type="file" accept="image/jpeg,image/png,image/webp" data-shelf-photos multiple></label><p data-shelf-photo-status></p></details>'+
   '<details data-shelf-previous hidden><summary>Предыдущая сверка этой точки</summary><div data-shelf-history></div></details>'+
   '<p>«Отгрузили» сохраняется как отметка менеджера. Факт продажи подтверждает 1С.</p>'+
   '<div class="shelf-buttons"><button type="button" class="btn-primary" data-shelf-action="save">Подтвердить и сохранить сверку</button>'+
   '<button type="button" class="btn-secondary" data-shelf-action="empty">Наших товаров на полке нет</button></div></div>';
  host.replaceChildren(panel);
  host.hidden=false;
  hostElements.set(host,{key,revision:state.revision,inWorkspace,load,panel});
  const get = attr => panel.querySelector('[data-shelf-'+attr+']');
  const button = action => panel.querySelector('[data-shelf-action="'+action+'"]');
  const current = () => profile()?.id===actor.id && hostElements.get(host)?.panel===panel;
  const search = get('search'), category = get('category'), subgroup = get('subgroup'), rows = get('rows'), message = get('save'), parsed = get('parse'), text = get('text');
  const pageSize=context.inVisit?6:12;
  let limit=pageSize, matches=null, busy=false, parsing=false, segment=null, statusKnown=false, loading=false;
  let excelBook=[],excelName='';
  text.value=state.draft.transcript;
  get('note').value=state.draft.note;

  function candidates() {
   const bySku = new Map((state.context?.items||[]).map(item=>[item.sku,item]));
   for (const item of [...(state.context?.saved?.items||[]),...Object.values(state.draft.items)]) {
    if (!bySku.has(item.sku)) bySku.set(item.sku,item);
   }
   return [...bySku.values()];
  }
  const groupOf=item=>item.category||'Не сопоставлено';
  const subgroupOf=item=>item.subgroup||'Без подгруппы';
  const sortRu=(a,b)=>a.localeCompare(b,'ru');
  function fillOptions(select,values,empty,selected=select.value) {
   const labels=[...new Set(values)].sort(sortRu);
   select.innerHTML='<option value="">'+empty+'</option>'+labels.map(label=>'<option value="'+esc(label)+'"'+(label===selected?' selected':'')+'>'+esc(label)+'</option>').join('');
   select.disabled=!labels.length;
  }
  function showRows(resetSubgroup=false) {
   const items=candidates(),query=norm(search.value);
   fillOptions(category,items.map(groupOf),'Все группы');
   const group=category.value;
   const available=group?items.filter(item=>groupOf(item)===group):items;
   fillOptions(subgroup,available.map(subgroupOf),'Все подгруппы',resetSubgroup?'':subgroup.value);
   const sub=subgroup.value;
   const source=available.filter(item=>(!sub||subgroupOf(item)===sub)&&
    (!query||norm(item.sku+' '+item.product).includes(query))&&(!matches||matches.has(item.sku)));
   button('add-sku').hidden=!statusKnown||!query||!/^\d+(?:\s*\/\s*\d+)+$/u.test(query)||items.some(item=>norm(item.sku)===query);
   get('count').textContent=state.context&&items.length?'Найдено · '+source.length+' из '+items.length+' SKU':'';
   const opened=new Set([...rows.querySelectorAll('details[data-shelf-group][open]')].map(node=>node.dataset.shelfGroup));
   const groups=new Map();
   for(const item of source){
    const name=groupOf(item),key=JSON.stringify([name,subgroupOf(item)]);
    if(!groups.has(key))groups.set(key,{name,sub:subgroupOf(item),items:[]});
    groups.get(key).items.push(item);
   }
   const card=item=>{
    const value=state.draft.items[item.sku];
    const previous=state.context?.previous?.items?.find(row=>row.sku===item.sku);
    const saved=state.context?.saved?.items?.find(row=>row.sku===item.sku);
    return '<div class="visit-sku-row" data-sku="'+esc(item.sku)+'" data-product="'+esc(item.product)+'"><strong>'+esc(item.sku)+' · '+esc(item.product||'')+'</strong>'+
     (item.last_month?'<p>Последняя отгрузка · '+esc(labelMonth(item.last_month))+'</p>':'')+
     (previous?.shelf_qty==null?'':'<p>На полке при прошлой сверке · '+esc(previous.shelf_qty)+' шт.</p>')+
     (saved?'<p>Сохранено · '+esc(statusLabel(saved))+(saved.shelf_qty==null?'':' · '+esc(saved.shelf_qty)+' шт.')+'</p>':'')+
     '<label>Итог по артикулу '+esc(item.sku)+'<select data-shelf-line="status"><option value="">Выберите итог</option>'+
     Object.entries(outcomes).map(([code,label])=>'<option value="'+code+'"'+(value?.status===code?' selected':'')+'>'+label+'</option>').join('')+
     '</select></label><div class="shelf-counts"'+(value?.status?'':' hidden')+'><label>На полке<input type="number" inputmode="numeric" min="0" max="100000" step="1" data-shelf-line="shelf_qty" value="'+esc(value?.shelf_qty)+'" placeholder="Шт., по желанию"'+(value?.status==='not_in_stock'?' disabled':'')+'></label>'+
     '<label>В запасе<input type="number" inputmode="numeric" min="0" max="100000" step="1" data-shelf-line="reserve_qty" value="'+esc(value?.reserve_qty)+'" placeholder="шт."></label></div></div>';
   };
   rows.innerHTML=[...groups.entries()].sort(([,a],[,b])=>sortRu(a.name,b.name)||sortRu(a.sub,b.sub)).map(([key,data])=>
    '<details data-shelf-group="'+esc(key)+'"'+(groups.size===1||query||matches||sub||opened.has(key)?' open':'')+
    '><summary>'+esc(group?data.sub:data.name+(data.sub==='Без подгруппы'?'':' · '+data.sub))+' · '+data.items.length+
    '</summary><div class="shelf-group-items">'+data.items.slice(0,limit).map(card).join('')+'</div></details>'
   ).join('') || (state.context ? '<p>'+(items.length?'По выбранным фильтрам товары не найдены.':'В истории отгрузок нет подходящих товаров.')+'</p>' : '');
   const more=button('more');
   const remaining=[...groups.values()].reduce((count,data)=>count+Math.max(0,data.items.length-limit),0);
   more.hidden=!remaining;
   more.textContent='Показать ещё · '+remaining;
  }
  async function catalogue(items) {
   const codes=[...new Set(items.map(item=>item.sku))],result=[];
   for(let i=0;i<codes.length;i+=200){
    const page=await rpc('crm_shelf_price_catalog_v2',{...args,p_skus:codes.slice(i,i+200)});
    if(!Array.isArray(page))throw Error('Не удалось сверить артикулы с прайсом. Повторите загрузку.');
    result.push(...page);
   }
   return result;
  }
  async function addSku(){
   if(busy||state.saving)return;
   const sku=search.value.trim().replace(/\s*\/\s*/gu,'/');
   busy=true;
   try {
    const [item]=await catalogue([{sku}]);
    if(!current())return;
    if(!item)throw Error('Артикул '+sku+' не найден в прайсе.');
    state.draft.items[sku]||=item;draftChanged(state);
    search.value=sku;category.selectedIndex=0;subgroup.selectedIndex=0;matches=null;showRows();
    message.textContent='Выберите итог по артикулу '+sku+'.';
   } catch(error) {if(current())message.textContent=error.message||reviewMessage(error);}
   finally {busy=false;}
  }
  const excelSheet=get('excel-sheet'),excelQuantity=get('excel-quantity');
  const selectedSheet=()=>!excelSheet.value?(excelBook.length===1?excelBook[0]:null):excelBook[Number(excelSheet.value)];
  function clearExcel(message=''){
   excelBook=[];excelName='';
   state.draft.excel=null;draftChanged(state);
   get('excel-columns').hidden=true;
   get('excel-preview').replaceChildren();
   button('apply-excel').hidden=true;
   button('clear-excel').hidden=true;
   get('excel-info').textContent=message;
  }
  function showExcelPreview(batch){
   if(!batch)return;
   const {name,items,unknown,unresolved,error}=batch;
   get('excel-info').textContent=name+' · Готово: '+items.length+' · вне нашего прайса: '+unknown.length+
    ' · остаток требует уточнения: '+unresolved.length+'. '+(error||(
     unresolved.length?(excelBook.length?'Выберите лист и столбец с остатком.':'Выберите файл заново, чтобы уточнить столбец с остатком.'):
     items.length?'Эти позиции сохранятся вместе с ручным вводом.':'Выберите другой лист, столбец или файл.'));
   get('excel-preview').innerHTML=items.slice(0,12).map(row=>'<p>'+esc(row.sku)+' · '+esc(row.product)+' · '+row.shelf_qty+' шт.</p>').join('')+
    (unresolved.length?'<p>Уточнить остаток: '+esc(unresolved.slice(0,8).join(', '))+'</p>':'')+
    (unknown.length?'<p>Вне прайса: '+esc(unknown.slice(0,8).join(', '))+'</p>':'');
   button('apply-excel').hidden=!items.length||Boolean(unresolved.length||error);
   button('clear-excel').hidden=false;
  }
  function showExcelColumns(){
   const sheet=selectedSheet();
   excelQuantity.innerHTML='<option value="">Определить автоматически</option>'+
    (sheet?w.crmShelfExcel.quantityColumns(sheet.grid).map(({column,label})=>'<option value="'+column+'">'+esc(label)+'</option>').join(''):'');
  }
  async function reviewExcel(file) {
   if(busy||state.saving||state.excelLoading)return;
   const info=get('excel-info'),preview=get('excel-preview'),apply=button('apply-excel');
   busy=true;state.excelLoading=true;apply.hidden=true;preview.replaceChildren();
   const inputs=[get('excel'),excelSheet,excelQuantity];
   inputs.forEach(input=>{input.disabled=true;});
   info.textContent='Распознаю артикулы и остатки…';
   try {
    if(file){
     excelBook=[];
     excelName=file.name;
     state.draft.excel={name:excelName,items:[],unknown:[],unresolved:[],error:'Выберите файл заново, чтобы закончить загрузку.'};
     draftChanged(state);
     const workbook=await w.crmShelfExcel.open(file);
     if(!current())return;
     excelBook=workbook;
     button('clear-excel').hidden=false;
     excelSheet.innerHTML='<option value="">Все листы</option>'+
      excelBook.map((sheet,index)=>'<option value="'+index+'">'+esc(sheet.name)+'</option>').join('');
     get('excel-sheet-field').hidden=excelBook.length<2;
     showExcelColumns();
    }
    const sheet=selectedSheet();
    const quantityColumn=sheet&&excelQuantity.value?Number(excelQuantity.value):undefined;
    const rows=w.crmShelfExcel.inspectSheets((sheet?[sheet]:excelBook).map(item=>item.grid),{quantityColumn});
    get('excel-columns').hidden=false;
    if(!rows.length)throw Error('В выбранном листе не найдены артикулы. Проверьте столбец «Артикул».');
    if(new Set(rows.map(row=>row.sku)).size>3000)throw Error('Разделите файл на части до 3000 артикулов.');
    const matched=new Map(candidates().map(item=>[item.sku,item]));
    for(const item of await catalogue(rows))matched.set(item.sku,item);
    if(!current())return;
    const accepted=new Map(),invalid=new Set();
    for(const row of rows){
     if(!matched.has(row.sku))continue;
     const prior=accepted.get(row.sku);
     if(row.qty==null||prior&&(prior.qty!==row.qty||prior.reserve!==row.reserve)){invalid.add(row.sku);continue;}
     accepted.set(row.sku,row);
    }
    const items=[...accepted.values()].filter(row=>!invalid.has(row.sku)).map(row=>({
     ...matched.get(row.sku),status:row.qty>0?'in_stock':'not_in_stock',shelf_qty:row.qty,reserve_qty:row.reserve
    }));
    const unknown=[...new Set(rows.filter(row=>!matched.has(row.sku)).map(row=>row.sku))];
    state.draft.excel={name:excelName,items,unknown,unresolved:[...invalid]};
    draftChanged(state);
    showExcelPreview(state.draft.excel);
   } catch(error) {
    if(current()){
     state.draft.excel={name:excelName,items:[],unknown:[],unresolved:[],error:error.message||reviewMessage(error)};
     draftChanged(state);
     showExcelPreview(state.draft.excel);
    }
   }
   finally {
    busy=false;state.excelLoading=false;
    inputs.forEach(input=>{input.disabled=false;});
    excelQuantity.disabled=!selectedSheet();
   }
  }
  function showContext() {
   if (!current()) return;
   if (state.context?.eligible===false) {host.hidden=true;return;}
   host.hidden=false;
   const data=state.context;
   const due=data?.shelf_due??data?.month_due;
   const completed=due===false;
   get('body').hidden=completed&&!state.draft.revises;
   const review=button('review');
   review.hidden=!statusKnown||!completed||!data?.review_scan_id||state.draft.revises===data.review_scan_id;
   review.textContent=data?.saved?.id===data?.review_scan_id?'Дополнить сверку этого визита':'Сверить полку за этот визит';
   const rotation=Array.isArray(data?.rotation)?data.rotation:[];
   get('rotation').hidden=!rotation.length;
   get('rotation-items').innerHTML=rotation.map(item=>'<p><strong>'+esc(item.sku)+' · '+esc(item.product||'')+'</strong><br>'+
    (item.rotation_reason==='marked_slow'?'Отмечен «Неликвид»':'Одинаковый остаток на сверках с интервалом от 60 дней')+
    '. Проверьте движение и обсудите замену с клиентом.</p>').join('');
   const lastScan=data?.last_scan_at||data?.monthly_at||data?.saved?.at;
   const savedHere=data?.saved?.at&&Array.isArray(data.saved.items)?data.saved:null;
   const monthlyItems=Array.isArray(data?.monthly_items)?data.monthly_items:[];
   const receipt=savedHere||(lastScan&&monthlyItems.length?{at:lastScan,items:monthlyItems}:null);
   const showResult=completed||Boolean(inWorkspace&&lastScan);
   get('month').hidden=!showResult;
   get('month').innerHTML=showResult
    ?(lastScan?'<p>Последний пересчёт · '+esc(labelDate(lastScan))+'</p>':'')+
      (data.next_due_on?'<p>Следующий пересчёт · '+esc(labelDate(data.next_due_on))+'</p>':'')+
      (receipt?'<details><summary>'+(savedHere?'Результат сверки за этот визит':'Результат последней сверки этой ТТ')+
       (receipt.items.length?' · '+receipt.items.length+' SKU':'')+'</summary><p>'+esc(labelDate(receipt.at))+'</p>'+
       (receipt.items.map(item=>'<p>'+esc(item.sku)+' · '+esc(item.product||'')+' · '+esc(statusLabel(item))+
        (item.shelf_qty==null?'':' · на полке '+esc(item.shelf_qty)+' шт.')+
        (item.reserve_qty==null?'':' · в запасе '+esc(item.reserve_qty)+' шт.')+'</p>').join('')||
        '<p>Сверка сохранена без позиций.</p>')+
       (receipt.note?'<p>'+esc(receipt.note)+'</p>':'')+'</details>':'')
    :'';
   const badge=get('badge');
   const showReminder=statusKnown&&due===true;
   badge.textContent=showReminder?' · Пора пересчитать':'';
   badge.toggleAttribute('data-shelf-due',showReminder);
   badge.title=showReminder&&data.next_due_on?'Срок с '+labelDate(data.next_due_on):'';
   if(get('excel-box'))get('excel-box').hidden=!(data?.excel_enabled??(Number(client.sku_count)>=100));
   get('source').textContent=data?.history_shared&&!data?.items?.length
    ?'Остатки указываются для выбранной точки. Добавьте артикул из прайса или загрузите Excel.'
    :data?.legal_history
    ?'Отгрузки 1С по юрлицу. Остатки для этой ТТ указывает менеджер.'
    :'Ранее отгруженные товары из 1С. Остатки для этой ТТ указывает менеджер.';
   const address=data?.address||route.address||client.address||'';
   get('address').textContent=address;
   get('address').hidden=!address||(inWorkspace&&address===route.address);
   get('previous').hidden=!data?.previous?.items?.length;
   if (data?.previous?.items?.length) {
    get('history').innerHTML='<p>'+esc(labelDate(data.previous.at))+'</p>'+data.previous.items.map(item=>
     '<p>'+esc(item.sku)+' · '+esc(statusLabel(item))+(item.shelf_qty==null?'':' · '+esc(item.shelf_qty)+' шт.')+'</p>').join('');
   }
   get('photo-status').textContent=state.draft.photos.length?'Фото прикреплено · '+state.draft.photos.length:'';
   showRows();
  }
  async function load() {
   if(loading)return;
   loading=true;
   get('load').textContent='Загружаю артикулы из истории 1С…';
   if (state.context) showContext();
   try {
    const data=await rpc('crm_shelf_visit_context_v6',args);
    if (!current()) return;
    const saved=state.context?.saved;
    const latest=data.last_scan_at||data.monthly_at||data.saved?.at;
    state.context=saved?.at&&data.eligible&&latest&&Date.parse(latest)<Date.parse(saved.at)
     ?{...data,saved,shelf_due:false,month_due:false,last_scan_at:saved.at,monthly_items:saved.items,next_due_on:saved.next_due_on}
     :data;
    statusKnown=true;
    get('load').textContent='';
    showContext();
    persist(state);
   } catch(error) {
    if (!current()) return;
    get('load').innerHTML=esc(state.context?'Показана сохранённая история.':reviewMessage(error))+
     ' <button type="button" class="btn-secondary" data-shelf-action="retry">Повторить загрузку</button>';
   } finally {loading=false;}
  }
  function setRow(element) {
   const row=element.closest('[data-sku]');
   const {sku,product}=row.dataset;
   const item = {...state.draft.items[sku],sku,product};
   delete item.fromDictation;
   const field=element.dataset.shelfLine;
   item[field]=element.value;
   if (field==='status') {
    row.querySelector('.shelf-counts').hidden=!item.status;
    const shelf=row.querySelector('[data-shelf-line="shelf_qty"]');
    const missingInPoint=item.status==='not_in_stock';
    if (missingInPoint) item.shelf_qty='0';
    else if (state.draft.items[sku]?.status==='not_in_stock') item.shelf_qty='';
    shelf.value=item.shelf_qty??'';
    shelf.disabled=missingInPoint;
   }
   if (field==='status' && !item.status) {
    delete state.draft.items[sku];
    row.querySelectorAll('input').forEach(input=>{input.value='';});
    draftChanged(state);
    return;
   }
   state.draft.items[sku]=item;
   draftChanged(state);
  }
  async function parse() {
   if (activeRecording || segment) { parsed.textContent='Дождитесь окончания записи и распознавания.'; return; }
   if (parsing || busy) return;
   const transcript=text.value.trim();
   if (!transcript) { parsed.textContent='Продиктуйте полку или введите текст для разбора.'; return; }
   parsing=true;
   button('parse').disabled=true;
   parsed.textContent='Разбираю артикулы…';
   try {
    const {found,decoded,needsLookup}=parseKnown(transcript,candidates());
    if (needsLookup || !found.size) {
     const data=await invoke('crm-tasks-assistant-v4',{body:{action:'parse_shelf',client_id:client.id,route_id:route.id,transcript}});
     for (const row of data.items || []) { found.add(row.sku); decoded.set(row.sku,row); }
    }
    if (!current() || text.value.trim()!==transcript) return;
    if (decoded.size) {
     for (const [sku,item] of Object.entries(state.draft.items)) {
      if (item.fromDictation) delete state.draft.items[sku];
     }
     state.draft.parsedTranscript=transcript;
    }
    for (const [sku,item] of decoded) {
     if (state.draft.items[sku]) continue;
     state.draft.items[sku]={...item,status:item.shelf_qty>0?'in_stock':'',fromDictation:true};
    }
    draftChanged(state);
    search.value='';
    matches=found.size?found:null;
    limit=Math.max(pageSize,found.size);
    showRows();
    parsed.textContent=decoded.size
     ? 'Остатки добавлены. Сверьте товары и количество.'
     : 'Найденные товары показаны ниже. Выберите точную модель и укажите фактический остаток.';
    if (found.size) rows.scrollIntoView?.({block:'nearest',behavior:'smooth'});
   } catch(error) {
    if (current()) parsed.textContent=error.message?.startsWith('Повторяется артикул')?error.message:reviewMessage(error);
   } finally {
    parsing=false;
    button('parse').disabled=false;
   }
  }
  async function record(isNote=false) {
   if (activeRecording?.panel===panel) {stopRecording(); return;}
   if (activeRecording || segment || busy || parsing) return;
   const output=isNote?get('note'):text;
   const voiceStatus=isNote?get('note-voice'):parsed;
   const trigger=button(isNote?'record-note':'record');
   const originalText=trigger.textContent;
   if (!w.navigator.mediaDevices?.getUserMedia || !w.MediaRecorder) {
    voiceStatus.textContent='Запись недоступна. Проверьте разрешение микрофона или введите текст.';
    return;
   }
   const session={panel};
   activeRecording=session;
   trigger.disabled=true;
   try {
    w.RESANTA_TASKS_ROUTE_V4?.stopRecording?.();
    w.crmResantaVoiceSuspendV2?.();
    session.stream=await w.navigator.mediaDevices.getUserMedia({audio:true});
    if (!current() || !panel.isConnected || activeRecording!==session) {
     session.stream.getTracks().forEach(track=>track.stop()); return;
    }
    const options=['audio/webm;codecs=opus','audio/mp4'].find(type=>w.MediaRecorder.isTypeSupported(type));
    const recorder=new w.MediaRecorder(session.stream,options?{mimeType:options}:undefined);
    session.recorder=recorder;
    const chunks=[];
    const started=performance.now();
    recorder.ondataavailable=e=>{ if(e.data.size) chunks.push(e.data); };
    recorder.onstop=async ()=>{
     clearTimeout(session.timer);
     session.stream.getTracks().forEach(track=>track.stop());
     if (activeRecording===session) activeRecording=null;
     trigger.textContent=originalText;
     if (!current()) {trigger.disabled=false;return;}
     segment=new Blob(chunks,{type:recorder.mimeType});
     const duration=Math.min(16.4,(performance.now()-started)/1000);
     voiceStatus.textContent='Распознаю запись…';
     try {
      if (!segment.size || duration<.5) { voiceStatus.textContent='Запись слишком короткая. Повторите диктовку.';return; }
      const form=new FormData();
      form.append('audio',segment,recorder.mimeType.includes('mp4')?'shelf.mp4':'shelf.webm');
      form.append('duration',String(duration));
      const data=await invoke('crm-voice-transcribe-v1',{body:form});
      if (!current()) return;
      const fragment=String(data?.text||'').trim();
      if (!fragment) {voiceStatus.textContent='Речь не распознана. Повторите запись или введите текст.';return;}
      output.value=(output.value.trim()+' '+fragment).trim().slice(0,isNote?2000:10000);
      state.draft[isNote?'note':'transcript']=output.value;
      draftChanged(state);
      voiceStatus.textContent=isNote?'Замечание добавлено.':'Текст добавлен. Нажмите «Разобрать артикулы».';
     } catch (error) { voiceStatus.textContent=reviewMessage(error); }
     finally { segment=null;trigger.disabled=false; }
    };
    recorder.start();
    session.timer=setTimeout(()=>{ if(activeRecording===session)stopRecording(); },14500);
    trigger.textContent='Остановить запись';
    trigger.disabled=false;
    voiceStatus.textContent='Идёт запись. Один фрагмент до 15 секунд.';
   } catch {
    session.stream?.getTracks().forEach(track=>track.stop());
    trigger.disabled=false;
    voiceStatus.textContent='Не удалось получить доступ к микрофону. Можно заполнить вручную.';
   } finally {
    if (!session.recorder) {
     if (activeRecording===session) activeRecording=null;
     trigger.disabled=false;
    }
   }
  }
  function saveItems() {
   const selected=new Map((state.draft.excel?.items||[]).map(item=>[item.sku,item]));
   for (const item of Object.values(state.draft.items)) {
    if (item.fromDictation && state.draft.parsedTranscript!==text.value.trim()) {
     throw Error('Диктовка изменена. Разберите её заново или уточните количество вручную по артикулу '+item.sku+'.');
    }
    const hasCount=value=>value!=null&&String(value).trim()!=='';
    if (!Object.hasOwn(outcomes,item.status)) {
     if (item.status||hasCount(item.shelf_qty)||hasCount(item.reserve_qty)) throw Error('Выберите итог по артикулу '+item.sku+'.');
     continue;
    }
    const number=value=>{
     if (!hasCount(value)) return null;
     const count=Number(value);
     if (!Number.isInteger(count)||count<0||count>100000) throw Error('Проверьте количество по артикулу '+item.sku+'.');
     return count;
    };
    const qty=number(item.shelf_qty);
    if (item.status==='in_stock' && qty===0) throw Error('Укажите положительное количество на полке по артикулу '+item.sku+' или оставьте поле пустым.');
    selected.set(item.sku,{sku:item.sku,status:item.status,shelf_qty:qty,reserve_qty:number(item.reserve_qty)});
   }
   if (!selected.size) throw Error('Отметьте хотя бы один артикул.');
   if (selected.size>3000) throw Error('За одну сверку можно сохранить до 3000 артикулов.');
   return [...selected.values()].map(({sku,status,shelf_qty,reserve_qty})=>({sku,status,shelf_qty,reserve_qty}));
  }
  async function save(empty) {
   if (busy || state.saving || state.excelLoading || parsing || activeRecording || segment) { message.textContent='Дождитесь завершения загрузки или сохранения.'; return; }
   const imported=state.draft.excel;
   if(imported&&(empty||imported.error||!imported.items.length||imported.unresolved.length)){
    get('excel-box').open=true;
    message.textContent='Проверьте остатки в Excel или сбросьте импорт, чтобы сохранить ручные строки.';
    return;
   }
   let items;
   try {
    if (empty && Object.values(state.draft.items).some(row=>row.status)) {
     throw Error('Снимите отмеченные результаты, чтобы сохранить пустую полку.');
    }
    items=empty?[]:saveItems();
   } catch(error) { message.textContent=error.message; return; }
   busy=true;state.saving=true;
   const controls=[...panel.querySelectorAll('button,input,select,textarea')].filter(el=>!el.disabled);
   controls.forEach(el=>{el.disabled=true;});
   message.textContent='Сохраняю сверку…';
   try {
    state.draft.request ||= w.crypto.randomUUID();
    persist(state);
    const revises=state.draft.revises;
    const saved=await rpc(revises?'crm_shelf_visit_save_v9':'crm_shelf_visit_save_v6',{...args,p_request:state.draft.request,p_items:items,
     p_transcript:empty?emptyTranscript:text.value.trim(),p_note:state.draft.note,p_photos:state.draft.photos,
     ...(revises?{p_revises:revises}:{})});
    state.context={...(state.context||{eligible:true,items:[]}),saved,shelf_due:false,month_due:false,last_scan_at:saved.at,monthly_items:saved.items,next_due_on:saved.next_due_on};
    state.context.review_scan_id=saved.review_scan_id||saved.id;
    statusKnown=true;
    state.revision++;
    state.draft={items:{},note:'',transcript:'',photos:[]};
    persist(state);
    if (!current()) return;
    hostElements.get(host).revision=state.revision;
    text.value=''; get('note').value=''; get('photos').value='';
    search.value=''; matches=null; parsed.textContent='';
    persist(state);
    showContext();
    message.textContent='Сверка сохранена · '+saved.items.length+' SKU.';
    panel.open=false;
    panel.querySelector('summary').focus?.();
    onSaved?.(saved);
    if(client.client_status==='Рабочий')void load();
   } catch(error) {
    message.textContent=reviewMessage(error);
    if(error?.message==='SHELF_REVIEW_STALE'){state.draft.revises=null;draftChanged(state);}
    if(['SHELF_MONTH_DONE','SHELF_REVIEW_STALE'].includes(error?.message))void load();
   }
   finally {busy=false;state.saving=false;controls.forEach(el=>{el.disabled=false;});}
  }

  panel.addEventListener('input',e=>{
   const el=e.target;
   if (el===search) {matches=null;limit=pageSize;showRows();}
   if (el===text) {state.draft.transcript=el.value;draftChanged(state);}
   if (el===get('note')) {state.draft.note=el.value;draftChanged(state);}
   if (el.matches('input[data-shelf-line]')) setRow(el);
  });
  panel.addEventListener('change',async e=>{
   const el=e.target;
   if (el===category||el===subgroup) {
    matches=null;limit=pageSize;showRows(el===category);return;
   }
   if (el.matches('select[data-shelf-line]')) setRow(el);
   if (el===get('excel')) {if(el.files?.[0])await reviewExcel(el.files[0]);el.value='';return;}
   if (el===excelSheet) {showExcelColumns();await reviewExcel();return;}
   if (el===excelQuantity) {await reviewExcel();return;}
   if (el!==get('photos')) return;
   if(busy){get('photo-status').textContent='Дождитесь загрузки текущего файла.';el.value='';return;}
   try {
    const files=[...(el.files||[])];
    if (files.length+state.draft.photos.length>6) throw Error('Допустимо до 6 фото.');
    if (files.some(file=>file.size>5242880||!['image/jpeg','image/png','image/webp'].includes(file.type))) throw Error('Подойдут JPEG, PNG или WebP до 5 МБ.');
    busy=true;get('photo-status').textContent='Загружаю фото…';
    for (const file of files) {
     const path=actor.id+'/'+client.id+'/'+w.crypto.randomUUID()+'.'+file.type.split('/')[1];
     const {error}=await getDb().storage.from('crm-shelf-v4').upload(path,file,{contentType:file.type,upsert:false});
     if (error) throw Error('Не удалось загрузить фото. Повторите при доступе к сети.');
     if (!current()) return;
     state.draft.photos.push(path);draftChanged(state);
    }
    get('photo-status').textContent='Фото прикреплено · '+state.draft.photos.length;
   } catch(error) { get('photo-status').textContent=error.message; }
   finally { busy=false;el.value=''; }
  });
  panel.addEventListener('click',e=>{
   const action=e.target.closest('[data-shelf-action]')?.dataset.shelfAction;
   if (action==='more') {limit+=24;showRows();}
   if (action==='apply-excel'&&!busy){
    const imported=state.draft.excel;
    if(!imported?.items.length||imported.unresolved.length||imported.error)return;
    for(const item of imported.items)if(!state.draft.items[item.sku]?.status)state.draft.items[item.sku]=item;
    search.value='';category.selectedIndex=0;subgroup.selectedIndex=0;matches=new Set(imported.items.map(item=>item.sku));showRows();
    clearExcel('Остатки в черновике. Проверьте список и подтвердите сверку.');
    message.textContent='';
   }
   if (action==='clear-excel'&&!busy){clearExcel();message.textContent='';}
   if (action==='add-sku')void addSku();
   if (action==='review'&&!busy&&state.context?.review_scan_id){
    state.draft.revises=state.context.review_scan_id;draftChanged(state);showContext();
   }
   if (action==='retry') void load();
   if (action==='parse') void parse();
   if (action==='record') void record();
   if (action==='record-note') void record(true);
   if (action==='save') void save(false);
   if (action==='empty') void save(true);
  });
  panel.addEventListener('toggle',()=>{if (!panel.open && activeRecording?.panel===panel)stopRecording();});
  if(w.crmShelfExcel&&state.draft.excel){get('excel-box').open=true;showExcelPreview(state.draft.excel);}
  void load();
 }

 function openVisit(clientId, date, routeId) {
  const modal=document.getElementById('modal-quick-visit');
  const anchor=document.getElementById('qv-open-tasks')||document.getElementById('qv-sku-block');
  if (!modal?.classList.contains('open') || !anchor || document.getElementById('qv-client-id')?.value!==clientId) return;
  const actor=profile();
  const enabled=actor?.role==='manager' && actor?.region==='Витебск';
  const client=enabled&&((allClients||[]).find(item=>item.id===clientId)||(routeClients||[]).find(item=>item.id===clientId));
  const routes=enabled&&Array.isArray(allRoutePlans)?allRoutePlans:[];
  const explicitRouteId=routeId||(typeof qvRoutePlanId!=='undefined'?qvRoutePlanId:null);
  const visitDate=date||(typeof qvVisitDate!=='undefined'?qvVisitDate:null);
  const matching=routes.filter(item=>eligible(client,item)&&(item.approved||item.review_status==='approved')&&
   item.manager_name===actor.name&&[item.client_id,...(item.linked_client_ids||[])].includes(clientId)&&
   (explicitRouteId?item.id===explicitRouteId:item.visit_date===visitDate));
  const route=matching.length&&matching.every(item=>item.id===matching[0].id)?matching[0]:null;
  let host=document.getElementById('qv-shelf-count');
  if (!host) {host=document.createElement('div');host.id='qv-shelf-count';anchor.before(host);}
  if (activeRecording?.panel?.parentElement===host) stopRecording();
  mount(host,{client,route,inVisit:true,onSaved:()=>w.dispatchEvent(new w.Event('crm-shelf-saved'))});
 }
 const original=w.openQuickVisit;
 if (typeof original==='function') w.openQuickVisit=function (clientId,date,routeId) {
  const result=original.apply(this,arguments);
  openVisit(clientId,date,routeId);
  return result;
 };
 const originalClose=w.closeModal;
 if (typeof originalClose==='function') w.closeModal=function (id) {
  if (id==='modal-quick-visit' && activeRecording?.panel?.closest('#qv-shelf-count')) stopRecording();
  return originalClose.apply(this,arguments);
 };
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stopRecording();});
 w.addEventListener('pagehide',stopRecording);
 w.crmShelfCount=Object.freeze({eligible,mount,stopRecording});
})(window, document);
