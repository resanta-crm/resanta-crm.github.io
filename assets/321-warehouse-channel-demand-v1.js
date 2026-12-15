(function(w,document){
'use strict';
if(w.crmWarehouseDemandV1)return;

const labels={
  chekhov:'Остатки Чехова',triovist:'Потребность 21 век',
  field:'Потребность торговые представители',order:'Автозаказ'
};
const fieldManagers=new Set(['shkyran_tg@resanta.ru','achinovich_e@resanta.ru','rudnev_a@resanta.ru']);
const stockUploaders=new Set(['payushin_ar@resanta.ru','sidarovich_kn@resanta.ru']);
const dateFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Minsk',dateStyle:'short',timeStyle:'short'});
const quantityFormat=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3});
const e=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const clean=value=>String(value??'').trim();
const skuKey=value=>clean(value).replace(/^'/,'').replace(/\s*\/\s*/gu,'/').toLowerCase();
const date=value=>value?String(value).slice(0,10).split('-').reverse().join('.'):'—';
const qty=value=>value==null?'—':quantityFormat.format(value);
function profile(){try{return typeof currentProfile!=='undefined'?currentProfile:w.currentProfile}catch(_){return null}}
function allowed(mode,p=profile()){
  if(!p?.id||p.role==='auditor_pending')return false;
  if(mode==='chekhov')return true;
  if(!['order','triovist','field'].includes(mode))return false;
  if(p.role==='boss')return true;
  if(p.role!=='manager')return false;
  if(mode==='triovist')return p.access_scope==='triovist';
  return mode==='field'&&fieldManagers.has(clean(p.email).toLowerCase());
}
function tabs(p=profile()){
  return ['chekhov','triovist','field'].filter(mode=>allowed(mode,p)).map(mode=>[mode,labels[mode]]);
}
function today(){
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk'}).format(new Date());
}
async function rpc(name,args={}){
  const client=typeof db!=='undefined'?db:w.db;
  if(!client?.rpc)throw Error('Соединение с CRM ещё не готово.');
  const call=()=>client.rpc(name,args);
  const {data,error}=await (typeof w.crmAuthRetryV236166==='function'?w.crmAuthRetryV236166(call):call());
  if(error)throw error;
  return data;
}

const skuHeaders=new Set(['артикул','наш артикул','sku','наш sku']);
const qtyHeaders=new Set(['количество','количество шт','количество, шт.','шт.','qty']);
function heading(value){return clean(value).toLowerCase().replace(/\s+/gu,' ')}
function columnIndexes(row){
  const values=row.map(heading);
  const sku=values.findIndex(value=>skuHeaders.has(value));
  const quantity=values.findIndex(value=>qtyHeaders.has(value));
  return sku>=0&&quantity>=0?[sku,quantity]:null;
}
function parseRows(rows){
  const result=[];
  for(const [index,row] of rows.entries()){
    if(!row.some(value=>clean(value)))continue;
    if(columnIndexes(row))continue;
    const sku=skuKey(row[0]);
    const raw=clean(row[1]).replace(/[ \u00a0\u202f]/gu,'');
    if(!/^[\p{L}\p{N}][\p{L}\p{N}./_-]{0,47}$/u.test(sku)
      || !/^\d{1,6}(?:[.,]0+)?$/u.test(raw)
      || Number(raw.replace(',','.'))<1 || Number(raw.replace(',','.'))>100000){
      throw Error('Строка '+(index+1)+': проверьте артикул и целое количество от 1 до 100 000.');
    }
    result.push({sku,qty:Number(raw.replace(',','.'))});
  }
  if(!result.length)throw Error('Добавьте хотя бы один артикул с количеством.');
  if(result.length>3000)throw Error('Добавьте не более 3 000 строк за один раз.');
  return result;
}
function parseText(text){
  return parseRows(String(text).split(/\r?\n/u).map(line=>{
    if(!line.trim())return [];
    if(line.includes('\t'))return line.split('\t');
    if(line.includes(';'))return line.split(';');
    if(line.includes(',')){
      const pieces=line.split(',');
      if(pieces.length===2)return pieces;
    }
    const match=line.trim().match(/^(.*?)\s+(\d+(?:[.,]0+)?)$/u);
    return match?[match[1],match[2]]:[line];
  }));
}
function rowsFromWorkbook(workbook,xlsx){
  for(const name of workbook.SheetNames){
    const sheet=workbook.Sheets[name];
    const grid=xlsx.utils.sheet_to_json(sheet,{header:1,raw:false,defval:'',blankrows:false});
    const header=grid.slice(0,30).findIndex(row=>columnIndexes(row));
    if(header<0)continue;
    if(sheet['!fullref']&&xlsx.utils.decode_range(sheet['!fullref']).e.r>=3040)
      throw Error('Разделите Excel на файлы по 3 000 строк.');
    const [sku,quantity]=columnIndexes(grid[header]);
    return parseRows(grid.slice(header+1).map(row=>[row[sku],row[quantity]]));
  }
  throw Error('В Excel нужны две колонки: «Артикул» и «Количество».');
}
async function xlsxLibrary(fileName){
  if(!w.crmShelfExcel?.warehouseLibrary)throw Error('Модуль Excel ещё загружается. Попробуйте снова.');
  return await w.crmShelfExcel.warehouseLibrary(fileName);
}
async function readFile(file){
  if(!file?.size||file.size>12*1024*1024||! /\.(xlsx|xls|xlsm|xlsb)$/iu.test(file.name))
    throw Error('Выберите файл Excel размером до 12 МБ.');
  const xlsx=await xlsxLibrary(file.name);
  const workbook=xlsx.read(await file.arrayBuffer(),{type:'array',sheetRows:3040,cellFormula:false,cellHTML:false});
  return rowsFromWorkbook(workbook,xlsx);
}
async function workbook(sheets){
  const xlsx=await xlsxLibrary();
  const book=xlsx.utils.book_new();
  for(const [label,rows] of sheets){
    const sheet=xlsx.utils.aoa_to_sheet(rows);
    xlsx.utils.book_append_sheet(book,sheet,label);
  }
  return {xlsx,book};
}
async function saveExcel(name,sheets){
  const {xlsx,book}=await workbook(sheets);
  xlsx.writeFile(book,name+'.xlsx');
}

const collator=new Intl.Collator('ru',{numeric:true,sensitivity:'base'});
const groupName=row=>row.category||'Без группы в прайс-листе';
const compareRows=(a,b)=>Number(!a.category)-Number(!b.category)||collator.compare(groupName(a),groupName(b))||
  Number(!a.subgroup)-Number(!b.subgroup)||collator.compare(a.subgroup||'',b.subgroup||'')||collator.compare(a.sku,b.sku);
const help=(title,body)=>w.crmWorkspaceHelp?.(title,body,{floating:true})||'';
const taxonomyHeaders=['Группа','Подгруппа'];
const taxonomy=row=>[row.category??'',row.subgroup??''];
const totalDemand=row=>Number(row.demand_total??(Number(row.triovist||0)+Number(row.field||0)));
function table(headers,rows,mapper,grouped=false,editable=false){
  if(!rows.length)return '<p class="wc-muted">По выбранному фильтру строк нет.</p>';
  const header='<div class="wc-table-wrap" tabindex="0"><table><thead><tr>'+
    headers.map(title=>'<th scope="col">'+e(title)+'</th>').join('')+'</tr></thead>';
  let content='',lastGroup,lastSubgroup;
  for(const row of rows){
    if(grouped&&groupName(row)!==lastGroup){
      if(content)content+='</tbody>';
      lastGroup=groupName(row);
      lastSubgroup=null;
      content+='<tbody><tr class="wd-group"><th scope="rowgroup" colspan="'+headers.length+'">'+e(lastGroup)+'</th></tr>';
    }
    const subgroup=row.subgroup||(row.category?'Без подгруппы':'');
    if(grouped&&subgroup&&subgroup!==lastSubgroup){
      lastSubgroup=subgroup;
      content+='<tr class="wd-subgroup"><td colspan="'+headers.length+'">'+e(lastSubgroup)+'</td></tr>';
    }
    if(!grouped&&!content)content='<tbody>';
    content+='<tr>'+mapper(row).map((value,index)=>{
      if(editable && headers[index]==='К заказу'){
        const max=Math.floor(Math.max(0,Number(row.chekhov)||0));
        return '<td class="wd-number"><input type="number" inputmode="numeric" min="0" max="'+max+
          '" step="1" value="'+e(value)+'" data-wd-quantity="'+e(row.sku)+'" aria-label="К заказу '+e(row.sku)+
          '" '+(max===0?'disabled':'')+'></td>';
      }
      const number=typeof value==='number';
      const cls=number?' class="wd-number"':index===0?' class="wd-sku"':'';
      return '<td'+cls+'>'+e(number?qty(value):value??'—')+'</td>';
    }).join('')+'</tr>';
  }
  return header+content+'</tbody></table></div>';
}
const stockHeaders=['Артикул','Товар','Чехов · остаток','Кратность'];
const demandHeaders=['Артикул','Товар','Количество'];
const demandTemplate=['Артикул','Количество'];
const orderHeaders=['Артикул','Номенклатура','Остаток','Остаток рядом','Сумма','Витебск · свободно',
  'Продажи за 7 дней','Потребность 21 век','Потребность ТП','Потребность всего','Рекомендовано CRM','Автозаказ','ABC','Кратность','К заказу'];
const pendingHeaders=['Артикул','Товар','Потребность 21 век','Потребность ТП','Потребность всего'];
const stockRow=row=>[row.sku,row.product,row.qty,row.box_qty||null];
const demandRow=row=>[row.sku,row.product,row.qty];
const pendingRow=row=>[row.sku,row.product,row.triovist,row.field,totalDemand(row)];
const groupsFilter='<select data-wd-group aria-label="Группа товара"><option value="">Все группы</option></select>';
const reportFilter='<input type="search" data-wd-search aria-label="Найти артикул или товар" placeholder="Артикул или товар">'+groupsFilter;
const orderQty=row=>row.order_qty??row.autoorder??0;
const supplierRow=row=>row.in_supplier??row.chekhov!=null;
const orderRow=row=>[row.sku,row.product,row.source_stock,row.source_nearby,row.source_total,row.vitebsk,row.sales_week,
  row.triovist,row.field,totalDemand(row),row.recommended,row.autoorder,row.abc||'Без продаж',row.box||null,orderQty(row)];
const archivedOutcomes={ordered:'Включено в заказ',covered:'Покрыто остатком',excluded:'Исключённая группа',
  excess:'Перелимит',shortfall:'Осталось без покрытия',historic:'По сохранённому расчёту'};
function downloadBytes(bytes,name){
  const blob=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;
  link.download=name+'.xlsx';
  document.body.append(link);
  try{link.click()}finally{
    link.remove();
    w.setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
}

function panel(host,mode){
  host.innerHTML='<section class="wc-card wc-demand"><h3>'+e(labels[mode])+'</h3>'+
    '<div data-wd-main></div><p data-wd-status role="status" aria-live="polite"></p></section>';
  const main=host.querySelector('[data-wd-main]');
  const status=host.querySelector('[data-wd-status]');
  const tell=(text,error=false)=>{
    status.textContent=text;
    status.className=error?'wc-bad':'';
  };
  const action=(button,fn)=>button.addEventListener('click',async()=>{
    button.disabled=true;
    try{await fn()}catch(error){tell(error?.message||String(error),true)}
    finally{button.disabled=false}
  });
  return {main,tell,action};
}

function listing(root,headers,rows,mapper,editable=false){
  const search=root.querySelector('[data-wd-search]');
  const group=root.querySelector('[data-wd-group]');
  const onlyOrder=root.querySelector('[data-wd-only-order]');
  const region=root.querySelector('[data-wd-table]');
  const ordered=[...rows].sort(compareRows);
  const groups=[...new Set(ordered.map(groupName))];
  const selected=group.value;
  group.innerHTML='<option value="">Все группы</option>'+
    groups.map(name=>'<option value="'+e(name)+'">'+e(name)+'</option>').join('');
  if(groups.includes(selected))group.value=selected;
  let page=0;
  function update(){
    const filter=clean(search.value).toLowerCase();
    const matches=ordered.filter(row=>(!group.value||groupName(row)===group.value)&&
      (!onlyOrder?.checked||orderQty(row)>0)&&
      [row.sku,row.product,row.category,row.subgroup].some(value=>clean(value).toLowerCase().includes(filter)));
    const pages=Math.max(1,Math.ceil(matches.length/75));
    page=Math.min(page,pages-1);
    region.innerHTML=table(headers,matches.slice(page*75,(page+1)*75),mapper,true,editable)+
      (pages>1?'<div class="wc-page"><span class="wc-muted">Показано '+Math.min((page+1)*75,matches.length)+' из '+matches.length+'</span>'+
      '<span><button type="button" data-prev '+(page===0?'disabled':'')+'>Назад</button> '+
      '<button type="button" data-next '+(page+1>=pages?'disabled':'')+'>Дальше</button></span></div>':'');
    if(pages>1){
      region.querySelector('[data-prev]').onclick=()=>{page--;update()};
      region.querySelector('[data-next]').onclick=()=>{page++;update()};
    }
  }
  const filterChanged=()=>{page=0;update()};
  search.oninput=filterChanged;
  group.onchange=filterChanged;
  if(onlyOrder)onlyOrder.onchange=filterChanged;
  update();
  return update;
}
function sheetRows(headers,rows,mapper){
  return [[...taxonomyHeaders,...headers],...[...rows].sort(compareRows).map(row=>[...taxonomy(row),...mapper(row)])];
}

async function stock(ui){
  const {main,tell,action}=ui;
  const showUpload=profile()?.role==='boss'&&stockUploaders.has(clean(profile()?.email).toLowerCase());
  main.innerHTML='<div class="wc-tools"><span data-wd-stock-date></span>'+
    '<button type="button" data-wd-stock-refresh>Обновить</button>'+
    '<button type="button" data-wd-stock-export>Выгрузить Excel</button></div>'+
    (showUpload?'<div class="wc-tools"><label>Дата отчёта <input type="date" data-wd-date></label>'+
      '<label>Файл остатков Чехова <input type="file" accept=".xlsx,.xls,.xlsm,.xlsb" data-wd-file></label>'+
      '<button type="button" class="primary" data-wd-upload>Загрузить остатки Чехова</button></div>':'')+
    '<div class="wc-tools">'+reportFilter+'</div><div data-wd-table></div>';
  let snapshot;
  async function refresh(){
    tell('Загружаю остатки Чехова…');
    snapshot=await rpc('warehouse_demand_stock_v1');
    main.querySelector('[data-wd-stock-date]').textContent='Снимок '+date(snapshot.date)+' · '+snapshot.rows.length+' артикулов';
    listing(main,stockHeaders,snapshot.rows,stockRow);
    tell(snapshot.date?'':'Отчёт Чехова ещё не загружен.');
  }
  action(main.querySelector('[data-wd-stock-refresh]'),refresh);
  action(main.querySelector('[data-wd-stock-export]'),async()=>{
    if(!snapshot?.rows.length)throw Error('Отчёт Чехова ещё не загружен.');
    await saveExcel('Остатки Чехова '+snapshot.date,[['Остатки',sheetRows(stockHeaders,snapshot.rows,stockRow)]]);
  });
  if(showUpload){
    const day=main.querySelector('[data-wd-date]');
    day.value=today();
    day.max=today();
    action(main.querySelector('[data-wd-upload]'),async()=>{
      const input=main.querySelector('[data-wd-file]');
      const file=input.files[0];
      if(!file)throw Error('Выберите файл остатков Чехова.');
      if(!day.value||day.value>today())throw Error('Укажите дату отчёта.');
      if(snapshot?.date&&day.value<snapshot.date)throw Error('Отчёт старше загруженного снимка Чехова.');
      if(!await w.crmLoadWarehouseStockUploadV1?.())throw Error('Модуль загрузки Чехова временно недоступен.');
      const imported=await w.triovistUploadStock('chekhov',{target:input},{snapshotDate:day.value,onStatus:tell});
      if(imported){await refresh();tell('Новые остатки Чехова загружены и доступны всем пользователям CRM.')}
    });
  }
  await refresh();
}

function archive(ui,channel){
  const {main,tell,action}=ui;
  const panel=main.querySelector('[data-wd-archive]');
  const result=panel.querySelector('[data-wd-archive-results]');
  const filter=panel.querySelector('form');
  const more=panel.querySelector('[data-wd-archive-more]');
  const exportButton=panel.querySelector('[data-wd-archive-export]');
  const headers=['Артикул','Товар','Заявлено, шт.','В заказе, шт.','Менеджер'];
  if(channel==='field')headers.push('Клиент');
  headers.push('В архиве с','Основание','Заказ или расчёт');
  const archiveRow=row=>[
    row.sku,row.product,row.qty,row.outcome==='historic'?null:row.ordered_qty,row.actor_name,
    ...(channel==='field'?[row.client_label||'Клиент не указан']:[]),
    dateFormat.format(new Date(row.exported_at)),archivedOutcomes[row.outcome]||row.outcome,
    row.file_label||row.order_id.slice(0,8),
  ];
  let shown=[],loading=false,loaded=false,activeFilter;
  const field=name=>clean(filter.elements.namedItem(name)?.value);
  const read=(query,offset)=>rpc('warehouse_demand_archive_v2',{...query,p_offset:offset});
  async function load(append){
    if(loading)return;
    loading=true;
    const buttons=filter.querySelectorAll('input,select,button');
    for(const button of buttons)button.disabled=true;
    more.disabled=true;
    try{
      const query=append?activeFilter:{
        p_channel:channel,p_manager:field('manager'),p_client:field('client'),p_query:field('query'),
        p_from:field('from')||null,p_to:field('to')||null,p_outcome:field('outcome')
      };
      if(query.p_from&&query.p_to&&query.p_from>query.p_to)throw Error('Дата «С» позже даты «По».');
      const rows=await read(query,append?shown.length:0);
      activeFilter=query;
      shown=(append?shown:[]).concat(rows.slice(0,50));
      loaded=true;
      more.hidden=rows.length<=50;
      exportButton.disabled=!shown.length;
      result.innerHTML=table(headers,shown,archiveRow);
    }catch(error){tell(error?.message||String(error),true)}
    finally{
      loading=false;
      more.disabled=false;
      for(const button of buttons)button.disabled=false;
    }
  }
  panel.addEventListener('toggle',()=>{if(panel.open&&!loaded)void load(false)});
  main.querySelector('[data-wd-show-archive]').addEventListener('click',()=>{
    panel.open=true;
    panel.scrollIntoView({block:'start'});
  });
  filter.addEventListener('submit',event=>{event.preventDefault();void load(false)});
  action(more,()=>load(true));
  action(exportButton,async()=>{
    const query=activeFilter;
    if(!query)return;
    const rows=[];
    for(let offset=0;;offset+=50){
      const page=await read(query,offset);
      rows.push(...page.slice(0,50));
      if(page.length<=50)break;
    }
    await saveExcel('Архив потребности '+today(),[['Архив',[headers,...rows.map(archiveRow)]]]);
  });
}

async function demand(ui,channel){
  const {main,tell,action}=ui;
  main.classList.add('wd-demand-list');
  main.innerHTML='<form data-wd-form novalidate><div class="wc-tools wd-manual">'+
    '<label>Артикул <input type="text" data-wd-sku maxlength="80" autocomplete="off" placeholder="70/8/17"></label>'+
    '<label>Количество, шт. <input type="number" data-wd-qty inputmode="numeric" min="1" max="100000" step="1" placeholder="10"></label></div>'+
    (channel==='field'?'<div class="wc-tools wd-client"><label>Найти клиента <input type="search" data-wd-client-search autocomplete="off" placeholder="Название, город или адрес"></label>'+
      '<label>Клиент <select data-wd-client required><option value="">Загружаю клиентов…</option></select></label></div>':'')+
    '<details data-wd-import><summary>Excel или список артикулов</summary>'+
    '<div class="wc-tools"><label>Загрузить Excel <input type="file" accept=".xlsx,.xls,.xlsm,.xlsb" data-wd-file></label>'+
    '<button type="button" data-wd-template>Скачать шаблон</button></div>'+
    '<label class="wd-entry">По одному артикулу и количеству в строке <textarea data-wd-entry rows="4" placeholder="74/2/1 10"></textarea></label></details>'+
    '<div class="wc-tools"><button type="submit" class="primary" data-wd-add>Добавить потребность</button></div></form>'+
    '<div class="wd-section-title"><h3>Сводная потребность</h3>'+
    help('Как считается потребность','<p>Новые заявки на один артикул складываются. Например, 10 штук сегодня и 10 на следующей неделе дают 20 штук в сводке.</p>')+
    '</div><div class="wc-tools">'+reportFilter+
    '<button type="button" data-wd-export>Выгрузить Excel</button>'+
    '<button type="button" data-wd-show-archive>Архив заявок</button></div><div data-wd-table></div>'+
    '<details><summary>Последние записи</summary><div data-wd-history></div></details>'+
    '<details data-wd-archive><summary>Архив заявок</summary><form class="wc-tools">'+
    (profile()?.role==='boss'?'<input type="search" name="manager" aria-label="Менеджер" placeholder="Менеджер" maxlength="150">':'')+
    (channel==='field'?'<input type="search" name="client" aria-label="Клиент" placeholder="Клиент" maxlength="150">':'')+
    '<input type="search" name="query" aria-label="Артикул, товар или заказ" placeholder="Артикул, товар или заказ" maxlength="100">'+
    '<label>С <input type="date" name="from"></label><label>По <input type="date" name="to"></label>'+
    '<select name="outcome" aria-label="Основание архивации"><option value="">Все основания</option>'+
    Object.entries(archivedOutcomes).map(([key,title])=>'<option value="'+key+'">'+e(title)+'</option>').join('')+'</select>'+
    '<button type="submit">Найти</button></form><div data-wd-archive-results></div>'+
    '<div class="wc-tools"><button type="button" data-wd-archive-more hidden>Показать ещё</button>'+
    '<button type="button" data-wd-archive-export disabled>Выгрузить по фильтру</button></div></details>';
  const entry=main.querySelector('[data-wd-entry]');
  const file=main.querySelector('[data-wd-file]');
  const skuInput=main.querySelector('[data-wd-sku]');
  const qtyInput=main.querySelector('[data-wd-qty]');
  const add=main.querySelector('[data-wd-add]');
  const form=main.querySelector('[data-wd-form]');
  form.append(main.parentElement.querySelector('[data-wd-status]'));
  const customer=main.querySelector('[data-wd-client]');
  const customerSearch=main.querySelector('[data-wd-client-search]');
  const inputs=[entry,file,skuInput,qtyInput,...(customer?[customer,customerSearch]:[])];
  let request=null;
  let data;
  archive(ui,channel);
  if(customer){
    add.disabled=true;
    const clients=await rpc('warehouse_demand_clients_v1');
    const showClients=()=>{
      const search=clean(customerSearch.value).toLowerCase();
      const selected=customer.value;
      const matches=clients.filter(client=>client.id===selected||client.label.toLowerCase().includes(search));
      customer.innerHTML='<option value="">'+(matches.length?'Выберите клиента':'Клиенты не найдены')+'</option>'+
        matches.map(client=>'<option value="'+e(client.id)+'">'+e(client.label)+'</option>').join('');
      customer.value=selected;
    };
    customerSearch.addEventListener('input',showClients);
    showClients();
    add.disabled=false;
  }
  action(main.querySelector('[data-wd-template]'),()=>saveExcel('Шаблон потребности',[['Потребность',[demandTemplate]]]));
  file.addEventListener('change',async()=>{
    if(!file.files[0])return;
    for(const input of [add,...inputs])input.disabled=true;
    try{
      const rows=await readFile(file.files[0]);
      const text=rows.map(row=>row.sku+'\t'+row.qty).join('\n');
      entry.value=[entry.value.trim(),text].filter(Boolean).join('\n');
      tell('Из Excel добавлено '+rows.length+' строк. Проверьте и нажмите «Добавить потребность».');
    }catch(error){tell(error?.message||String(error),true)}
    finally{file.value='';for(const input of [add,...inputs])input.disabled=false}
  });
  async function refresh(){
    data=await rpc('warehouse_demand_read_v1',{p_channel:channel});
    listing(main,demandHeaders,data.rows,demandRow);
    const history=main.querySelector('[data-wd-history]');
    history.innerHTML=data.batches.filter(batch=>batch.remaining_qty>0||batch.cancelled_at).map(batch=>
      '<p>'+e(dateFormat.format(new Date(batch.created_at)))+' · '+e(batch.actor_name)+
      (channel==='field'?' · '+e(batch.client_label||'Клиент не указан'):'')+
      ' · '+qty(batch.sku_count)+' артикулов, '+qty(batch.qty)+' шт.'+
      (batch.archived_qty>0?' · В архиве '+qty(batch.archived_qty)+' шт.':'')+
      (batch.cancelled_at?' · Остаток отменён':batch.remaining_qty>0?
      ' <button type="button" data-wd-cancel="'+e(batch.id)+'">'+(batch.archived_qty>0?'Отменить остаток':'Отменить запись')+'</button>':'')+
      '</p>'+
      (channel==='field'&&batch.remaining_items?.length?'<details><summary>Артикулы к заказу</summary>'+
        table(['Артикул','Осталось, шт.'],batch.remaining_items,row=>[row.sku,row.qty])+'</details>':'')
    ).join('')||'<p>Записей пока нет.</p>';
    history.querySelectorAll('[data-wd-cancel]').forEach(button=>action(button,async()=>{
      if(!w.confirm('Убрать эту запись из сводной потребности?'))return;
      await rpc('warehouse_demand_cancel_v1',{p_channel:channel,p_batch_id:button.dataset.wdCancel});
      await refresh();
      tell('Запись отменена. Сводная потребность обновлена.');
    }));
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(add.disabled)return;
    const sku=clean(skuInput.value),quantity=clean(qtyInput.value),list=entry.value.trim();
    try{
      const clientId=customer?.value||null;
      if(customer&&!clientId){customer.focus();throw Error('Выберите клиента для этой потребности.');}
      if(sku||quantity||!list){
        if(!sku){skuInput.focus();throw Error('Введите артикул.');}
        if(!quantity){qtyInput.focus();throw Error('Укажите количество для артикула '+sku+'.');}
      }
      const manual=sku?parseRows([[sku,quantity]]):[];
      const rows=manual.concat(list?parseText(list):[]);
      if(rows.length>3000)throw Error('Добавьте не более 3 000 строк за один раз.');
      const source=JSON.stringify({rows,clientId});
      if(request?.source!==source)request={source,id:crypto.randomUUID()};
      for(const input of [add,...inputs])input.disabled=true;
      await rpc('warehouse_demand_add_v2',{p_channel:channel,p_request_id:request.id,p_rows:rows,p_client_id:clientId});
      entry.value=skuInput.value=qtyInput.value='';
      request=null;
      try{
        await refresh();
        tell('Потребность добавлена.');
      }catch{
        tell('Потребность добавлена. Откройте вкладку заново, чтобы обновить сводку.');
      }
    }catch(error){tell(error?.message||String(error),true)}
    finally{for(const input of [add,...inputs])input.disabled=false}
  });
  action(main.querySelector('[data-wd-export]'),async()=>{
    await saveExcel(labels[channel],[['Сводная потребность',sheetRows(demandHeaders,data?.rows||[],demandRow)]]);
  });
  await refresh();
}

async function order(ui){
  const {main,tell,action}=ui;
  main.classList.add('wd-order');
  main.innerHTML='<div class="wc-tools"><button type="button" class="primary" data-wd-generate>Сформировать автозаказ</button>'+
    '<button type="button" data-wd-order-export disabled>Скачать автозаказ</button>'+
    '<button type="button" data-wd-approve disabled>Сохранить заказ</button>'+
    '<button type="button" data-wd-approved-export disabled>Выгрузить сохранённый заказ</button>'+
    '<button type="button" data-wd-archive-order disabled>Перенести заказ в архив</button>'+
    '<button type="button" data-wd-delete-order disabled>Удалить заказ</button></div>'+
    '<p class="wc-muted" data-wd-saved></p>'+
    '<details data-wd-orders><summary>История заказов</summary><div data-wd-orders-list></div>'+
    '<button type="button" data-wd-orders-more hidden>Показать ещё</button></details>'+
    '<div data-wd-overview hidden><div class="wd-section-title"><h3>Итого по заказу</h3>'+
    help('Как считается автозаказ','<p>CRM берёт большее из двух чисел — сумму заявок 21 века и ТП или продажи за семь завершённых дней — и вычитает свободный остаток Витебска. Подбор упаковок ограничен остатком Чехова.</p>'+
      '<p>Группы 71, 73, 76, 900 и 901 и позиции из перелимита получают ноль в колонке «Автозаказ». Руководитель может указать свою цифру в колонке «К заказу» по всему ассортименту из файла Чехова.</p>')+
    '</div><div class="wd-totals" data-wd-totals></div><div data-wd-dates></div>'+
    '<div class="wc-tools">'+reportFilter+
    '<label class="wd-only-order"><input type="checkbox" data-wd-only-order>Только к заказу</label>'+
    '<label>Загрузить количества из Excel <input type="file" accept=".xlsx" data-wd-import-quantities></label></div>'+
    '<div data-wd-table></div><div data-wd-missing></div></div>';
  const approve=main.querySelector('[data-wd-approve]');
  const download=main.querySelector('[data-wd-order-export]');
  const approvedExport=main.querySelector('[data-wd-approved-export]');
  const archiveOrder=main.querySelector('[data-wd-archive-order]');
  const deleteOrder=main.querySelector('[data-wd-delete-order]');
  const tableRegion=main.querySelector('[data-wd-table]');
  const file=main.querySelector('[data-wd-import-quantities]');
  const getSaved=()=>rpc('warehouse_demand_last_order_v1');
  let result,saved,refreshTable,supplier=new Map(),history=[],historyMore=false,busy=false;
  const orderButtons=[approve,download,approvedExport,archiveOrder,deleteOrder,main.querySelector('[data-wd-generate]')];
  const bindOrder=(button,run)=>button.addEventListener('click',async()=>{
    try{await changeOrder(run);}
    catch(error){tell(error?.message||String(error),true);}
  });
  async function changeOrder(run){
    if(busy)return;
    busy=true;
    for(const button of orderButtons)button.disabled=true;
    for(const input of main.querySelectorAll('input[data-wd-quantity],input[data-wd-import-quantities]'))input.disabled=true;
    try{await run();}
    finally{
      busy=false;
      showSaved(saved);
      download.disabled=!result?.sources_fresh||!supplier.size;
      if(result)showTotals();else approve.disabled=true;
      main.querySelector('[data-wd-generate]').disabled=false;
      for(const input of main.querySelectorAll('input[data-wd-quantity],input[data-wd-import-quantities]'))input.disabled=false;
    }
  }
  async function orderBytes(data){
    if(!w.crmWarehouseChekhovOrderXlsx)throw Error('Модуль оформления Excel недоступен. Обновите CRM.');
    return w.crmWarehouseChekhovOrderXlsx.build(await xlsxLibrary(),data);
  }
  function showSaved(approval){
    saved=approval;
    approvedExport.disabled=!approval;
    archiveOrder.disabled=!Array.isArray(approval?.snapshot?.request_lines);
    deleteOrder.disabled=!approval;
    main.querySelector('[data-wd-saved]').textContent=approval
      ? 'Сохранён заказ '+approval.id.slice(0,8)+' от '+dateFormat.format(new Date(approval.approved_at))+
        '. После скачивания потребности перейдут в архив.'
      : '';
  }
  async function loadHistory(more=false){
    const rows=await rpc('warehouse_demand_orders_v2',{p_offset:more?history.length:0});
    historyMore=rows.length>25;
    history=more?[...history,...rows.slice(0,25)]:rows.slice(0,25);
    main.querySelector('[data-wd-orders-list]').innerHTML=history.length?history.map(order=>
      '<div class="wc-tools"><span>'+e(order.file_label||('Заказ '+order.id.slice(0,8)))+' · '+
      e(dateFormat.format(new Date(order.approved_at)))+' · '+(order.exported_at?'В архиве':'Сохранён')+'</span>'+
      (order.kind==='autoorder'?'<button type="button" data-wd-history-download="'+e(order.id)+'">Скачать Excel</button>':'')+
      '<button type="button" data-wd-history-delete="'+e(order.id)+'">Удалить заказ</button>'+'</div>').join(''):
      '<p class="wc-muted">Заказов пока нет.</p>';
    main.querySelector('[data-wd-orders-more]').hidden=!historyMore;
  }
  function clearCalculation(){
    result=null;supplier.clear();
    main.querySelector('[data-wd-overview]').hidden=true;
    download.disabled=approve.disabled=true;
  }
  async function archiveSaved(approval){
    const receipt=await rpc('warehouse_demand_archive_order_v3',{p_order_id:approval.id});
    if(saved?.id===approval.id)showSaved(null);
    clearCalculation();
    await loadHistory();
    tell('Заказ в архиве. Перенесено '+qty(receipt.archived_qty)+' шт. из потребностей.');
  }
  async function exportSaved(approval){
    // Prepare the complete workbook before any request is consumed.
    const bytes=await orderBytes(approval.snapshot);
    downloadBytes(bytes,'Автозаказ на Чехов '+String(approval.approved_at).slice(0,10)+' '+approval.id.slice(0,8));
    try{await archiveSaved(approval);}
    catch(error){
      showSaved(approval);
      throw Error('Файл передан на скачивание, но перенос в архив не завершён. Нажмите «Перенести заказ в архив». '+(error?.message||''));
    }
  }
  async function saveCalculation(){
    if(!result)throw Error('Сначала сформируйте автозаказ.');
    const previous=saved?.id||null;
    if(previous&&!w.confirm('Заменить сохранённый заказ '+previous.slice(0,8)+' новым расчётом?'))return null;
    const overrides=[...supplier.values()].filter(row=>orderQty(row)!==(row.autoorder??0))
      .map(row=>({sku:row.sku,qty:orderQty(row)}));
    const approval=await rpc('warehouse_demand_approve_v2',{
      p_fingerprint:result.fingerprint,p_quantities:overrides,p_replace_order_id:previous,
    });
    showSaved(approval);
    return approval;
  }
  async function removeOrder(id){
    if(!w.confirm('Удалить заказ из списка? Потребности, уже перенесённые в архив, останутся в архиве.'))return;
    await rpc('warehouse_demand_delete_order_v1',{p_order_id:id});
    if(saved?.id===id)showSaved(null);
    clearCalculation();
    await loadHistory();
    tell('Заказ удалён. Можно сформировать новый.');
  }
  action(main.querySelector('[data-wd-orders-more]'),()=>loadHistory(true));
  main.querySelector('[data-wd-orders-list]').addEventListener('click',async event=>{
    const button=event.target.closest('button');
    if(!button||busy)return;
    button.disabled=true;
    try{await changeOrder(async()=>{
      if(button.dataset.wdHistoryDelete)await removeOrder(button.dataset.wdHistoryDelete);
      else if(button.dataset.wdHistoryDownload){
        const approval=await rpc('warehouse_demand_saved_order_v1',{p_order_id:button.dataset.wdHistoryDownload});
        if(!approval)throw Error('Заказ не найден. Обновите список.');
        if(approval.exported_at)downloadBytes(await orderBytes(approval.snapshot),'Автозаказ на Чехов '+approval.id.slice(0,8));
        else await exportSaved(approval);
      }
    });}catch(error){tell(error?.message||String(error),true);}
    finally{button.disabled=false;}
  });
  function pending(title,rows){
    return rows?.length?'<details><summary>'+e(title)+' · '+rows.length+'</summary>'+
      table(pendingHeaders,[...rows].sort(compareRows),pendingRow,true)+'</details>':'';
  }
  function showTotals(){
    const rows=[...supplier.values()];
    const orderUnits=rows.reduce((sum,row)=>sum+orderQty(row),0);
    const orderSkus=rows.filter(row=>orderQty(row)>0).length;
    const totals=result.totals;
    main.querySelector('[data-wd-totals]').innerHTML=
      '<div><span>Потребность двух каналов</span><strong>'+qty(totals.demand_total)+' шт.</strong></div>'+
      '<div><span>Продажи за неделю</span><strong>'+qty(totals.sales_week)+' шт.</strong></div>'+
      '<div><span>Автозаказ</span><strong>'+qty(totals.autoorder)+' шт.</strong></div>'+
      '<div><span>К заказу</span><strong>'+qty(orderUnits)+' шт. · '+qty(orderSkus)+' арт.</strong></div>';
    approve.disabled=!result.sources_fresh||orderSkus===0;
  }
  function validateQty(row,value){
    const quantity=Number(value??0);
    if(!row||!Number.isSafeInteger(quantity)||quantity<0||quantity>Math.floor(Math.max(0,Number(row.chekhov)||0))){
      throw Error('Проверьте количество для '+(row?.sku||'артикула')+' по остатку Чехова.');
    }
    return quantity;
  }
  tableRegion.addEventListener('change',event=>{
    const input=event.target.closest('[data-wd-quantity]');
    if(!input||!result)return;
    const row=supplier.get(input.dataset.wdQuantity);
    try{
      row.order_qty=validateQty(row,input.value);
      input.value=orderQty(row);
      showTotals();
      if(main.querySelector('[data-wd-only-order]').checked && orderQty(row)===0)refreshTable();
    }catch(error){input.value=orderQty(row);tell(error.message,true);}
  });
  file.addEventListener('change',async()=>{
    const input=file.files?.[0];
    if(!input||!result)return;
    file.disabled=true;
    const preview=result;
    try{
      if(input.size>12*1024*1024||! /\.xlsx$/iu.test(input.name))throw Error('Выберите файл .xlsx размером до 12 МБ.');
      const xlsx=await xlsxLibrary(input.name);
      const book=xlsx.read(await input.arrayBuffer(),{type:'array',sheetRows:12000,cellFormula:false,cellHTML:false});
      const sheet=book.Sheets['К заказу'];
      if(!sheet)throw Error('В файле нужен лист «К заказу».');
      const grid=xlsx.utils.sheet_to_json(sheet,{header:1,defval:null,raw:true});
      const head=grid.findIndex(row=>row.includes('Артикул')&&row.includes('К заказу'));
      if(head<0)throw Error('На листе нужны колонки «Артикул» и «К заказу».');
      const [skuCol,qtyCol]=['Артикул','К заказу'].map(title=>grid[head].indexOf(title));
      const edits=new Map();
      for(const row of grid.slice(head+1)){
        const sku=skuKey(row[skuCol]);
        if(!sku)continue;
        if(!supplier.has(sku)||edits.has(sku))throw Error('Проверьте артикул '+sku+' в текущем ассортименте.');
        edits.set(sku,validateQty(supplier.get(sku),row[qtyCol]));
      }
      if(!edits.size)throw Error('В файле нет артикулов для обновления.');
      if(result!==preview)throw Error('Расчёт обновился. Загрузите файл ещё раз.');
      for(const [sku,quantity] of edits)supplier.get(sku).order_qty=quantity;
      refreshTable();
      showTotals();
      tell('Количество загружено из Excel. Сохраните заказ.');
    }catch(error){tell(error?.message||String(error),true);}
    finally{file.value='';file.disabled=false;}
  });
  action(main.querySelector('[data-wd-generate]'),async()=>{
    tell('Сверяю остатки, продажи за неделю, перелимит и ABC…');
    approve.disabled=true;
    download.disabled=true;
    const fresh=await rpc('warehouse_demand_order_v1');
    result=fresh;
    supplier=new Map(fresh.rows.filter(supplierRow).map(row=>[row.sku,row]));
    main.querySelector('[data-wd-overview]').hidden=false;
    main.querySelector('[data-wd-dates]').textContent='Чехов · '+date(fresh.chekhov_date)+
      ' · Ассортимент · '+qty(supplier.size)+' арт. · Витебск · '+date(fresh.vitebsk_date)+
      ' · Продажи '+date(fresh.week_from)+' — '+date(fresh.week_to)+' ('+qty(fresh.week_days)+' из 7 дней)'+
      ' · ABC за '+fresh.abc_start+' — '+fresh.abc_month;
    refreshTable=listing(main,orderHeaders,[...supplier.values()],orderRow,true);
    main.querySelector('[data-wd-missing]').innerHTML=
      pending('Потребность по артикулам вне отчёта Чехова',fresh.missing_chekhov)+
      pending('Позиции, исключённые из автозаказа',fresh.excluded_demand);
    download.disabled=!fresh.sources_fresh||!supplier.size;
    showTotals();
    const incomplete=[];
    if(fresh.week_days!==7)incomplete.push('продажи за 7 полных дней');
    if(!fresh.excess_ready)incomplete.push('перелимит по текущему остатку');
    tell(fresh.sources_fresh?'Расчёт готов. Количество можно уточнить в колонке «К заказу».':incomplete.length
      ? 'Для сохранения заказа нужны '+incomplete.join(' и ')+'.'
      : 'Для сохранения заказа обновите остатки Чехова и Витебска.',!fresh.sources_fresh);
  });
  bindOrder(download,async()=>{
    const approval=await saveCalculation();
    if(approval)await exportSaved(approval);
  });
  bindOrder(approve,async()=>{
    if(await saveCalculation()){await loadHistory();tell('Заказ сохранён. Его можно скачать в Excel.');}
  });
  bindOrder(approvedExport,async()=>{
    const id=saved?.id;
    if(!id)throw Error('Сохранённый заказ не найден.');
    const approval=await rpc('warehouse_demand_saved_order_v1',{p_order_id:id});
    if(!approval){showSaved(null);throw Error('Заказ удалён или заменён. Обновите список.');}
    await exportSaved(approval);
  });
  bindOrder(deleteOrder,()=>removeOrder(saved.id));
  archiveOrder.addEventListener('click',async()=>{
    const approval=saved;
    if(!approval||!w.confirm('Заказ '+approval.id.slice(0,8)+' уже оформлен? Перенести его заявки в архив?'))return;
    try{await changeOrder(()=>archiveSaved(approval));}
    catch(error){tell(error?.message||String(error),true);}
  });
  showSaved(await getSaved());
  await loadHistory();
}

async function open(mode,host){
  if(!allowed(mode)||!host)return;
  const ui=panel(host,mode);
  try{
    if(mode==='chekhov')await stock(ui);
    else if(mode==='order')await order(ui);
    else await demand(ui,mode);
  }catch(error){ui.tell(error?.message||String(error),true)}
}
w.crmWarehouseDemandV1=Object.freeze({allowed,tabs,open,parseText,rowsFromWorkbook});
})(window,document);
