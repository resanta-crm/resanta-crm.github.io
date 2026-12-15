(function(w){
'use strict';
const pages = new WeakMap();
const restrictedRoles = new Set(['auditor','office_manager','service_manager','executive_viewer']);
const pageSize = 50;
const skuPattern = /^\d{1,6}(?:\/\d{1,8}){1,5}$/;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const heading = value => String(value ?? '').trim().toLowerCase().replace(/ё/g,'е');
const time = new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Minsk'});

const clean=value=>String(value??'').trim().replace(/,+$/,'').trim();
const amountFormat=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});

function priceColumns(header,metadata){
 const labels=header.map(clean);
 return labels.map((label,column)=>{
  const details=metadata.map(row=>clean(row[column])).filter(Boolean);
  if(!details.some(text=>/^цена$/.test(heading(text)))&&!/цена/.test(heading(label)))return null;
  const currency=[label,...details].map(text=>text.match(/\b(BYN|RUB|USD|EUR|KZT|AMD)\b/i)?.[1]?.toUpperCase()).find(Boolean);
  const taxes=details.find(text=>/ндс/i.test(text));
  return {column,label:label||'Цена',currency:currency||null,taxes:taxes||null};
 }).filter(Boolean);
}

function priceValues(row,columns){
 return columns.flatMap(({column,...terms})=>{
  const raw=String(row[column]??'').trim();
  if(!raw)return [];
  const amount=Number(raw.replace(/[\s\u00a0\u202f]/g,'').replace(',','.'));
  return Number.isFinite(amount)&&amount>=0?[{...terms,amount}]:[];
 });
}

function readPriceSheet(grid){
 const headerIndex=grid.findIndex(row=>{
  const cells=row.map(heading);
  return cells.some(x=>x.startsWith('артикул')||x==='sku')&&cells.some(x=>/^(номенклатур|наименован|товар$)/.test(x));
 });
 if(headerIndex<0)return [];
 const header=grid[headerIndex].map(heading);
 const skuColumn=header.findIndex(x=>x.startsWith('артикул')||x==='sku');
 const title=header.findIndex(x=>/^(номенклатур|наименован|товар$)/.test(x));
 const categoryColumn=header.findIndex(x=>x==='группа'||x==='категория'||x==='группа товаров');
 const subgroupColumn=header.findIndex(x=>x==='подгруппа'||x==='подгруппа товаров');
 const remaining=grid.slice(headerIndex+1);
 const first=remaining.findIndex(row=>clean(row[skuColumn])&&clean(row[title]));
 if(first<0)return [];
 const columns=priceColumns(grid[headerIndex],remaining.slice(0,first));
 const source=remaining.slice(first);
 const valid=line=>skuPattern.test(clean(line[skuColumn]));
 const invalid=source.find(line=>clean(line[skuColumn]).includes('/')&&!valid(line));
 if(invalid)throw new Error('Проверьте артикул «'+clean(invalid[skuColumn])+'» в исходном файле.');
 const lineBySku=new Map();
 const hasChildren=new Set();
 const pairs=[];
 for(const line of source){
  const sku=clean(line[skuColumn]),name=clean(line[title]);
  if(!name)continue;
  if(valid(line)){
   if(!lineBySku.has(sku))lineBySku.set(sku,line);
   const parts=sku.split('/');
   for(let i=2;i<parts.length;i++)hasChildren.add(parts.slice(0,i).join('/'));
  }
  pairs.push([valid(line)?sku:'',name]);
 }
 const catalog=_parsePriceRows(pairs);
 const rows=new Map(catalog.map(row=>[row.sku,row]));
 let numericCategory=null,subgroup=null;
 for(const line of source){
  const sku=clean(line[skuColumn]),name=clean(line[title]);
  if(!name)continue;
  if(/^\d+$/.test(sku)){numericCategory=name;subgroup=null;continue;}
  const entry=rows.get(sku);
  if(!entry||lineBySku.get(sku)!==line)continue;
  if(numericCategory){
   const parts=sku.split('/');
   if(hasChildren.has(sku))subgroup={sku,name};
   entry.category=numericCategory;
   entry.subgroup=subgroup&&(sku===subgroup.sku||sku.startsWith(subgroup.sku+'/'))?subgroup.name:null;
  }
  if(categoryColumn>=0)entry.category=clean(line[categoryColumn])||entry.category;
  if(subgroupColumn>=0)entry.subgroup=clean(line[subgroupColumn])||entry.subgroup;
  entry.price_terms=hasChildren.has(sku)?[]:priceValues(line,columns);
 }
 return catalog;
}

async function parseFile(file){
 const xlsx=await _loadSheetJS();
 const buffer=await file.arrayBuffer();
 const excel=/\.xlsx?$/i.test(file.name);
 let source=buffer;
 if(!excel){
  try{source=new TextDecoder('utf-8',{fatal:true}).decode(buffer);}
  catch{source=new TextDecoder('windows-1251').decode(buffer);}
 }
 const workbook=xlsx.read(source,{type:excel?'array':'string',raw:true});
 for(const name of workbook.SheetNames){
  const grid=xlsx.utils.sheet_to_json(workbook.Sheets[name],{header:1,blankrows:false,defval:''});
  const rows=readPriceSheet(grid);
  if(rows.length)return rows;
 }
 throw new Error('В файле нужны колонки «Артикул» и «Номенклатура» и хотя бы одна товарная позиция.');
}

function renderPrices(priceTerms){
 if(!priceTerms?.length)return '—';
 return priceTerms.map(term=>{
  const price=amountFormat.format(term.amount)+(term.currency?' '+term.currency:'');
  const conditions=[term.label,term.taxes].filter(Boolean).join(' · ');
  return '<b>'+escapeHtml(price)+'</b><small>'+escapeHtml(conditions)+'</small>';
 }).join('<br>');
}

async function rpc(db,name,args){
 const {data,error}=await db.rpc(name,args);
 if(error)throw error;
 return data;
}

function mount(host,db,actor){
 if(pages.get(host)?.actor===actor)return;
 const state={actor,search:'',offset:0,version:0};
 pages.set(host,state);
 host.innerHTML='<section class="s360-nom-panel"><h3>Прайс</h3>'+
  '<div class="s360-head-actions"><p data-price-meta class="s360-muted" role="status"></p>'+
  '<label hidden data-price-upload class="s360-btn primary">Загрузить прайс <input type="file" accept=".xlsx,.xls,.csv,.tsv" aria-label="Загрузить прайс" style="max-width:210px"></label></div>'+
  '<p data-price-feedback role="status" hidden></p>'+
  '<form class="s360-nom-filters"><label>Поиск в прайсе<input type="search" maxlength="120" placeholder="Артикул, название, группа или подгруппа"></label>'+
  '<button class="s360-btn" type="submit">Найти</button></form>'+
  '<div data-price-rows aria-live="polite"></div>'+
  '<div class="s360-head-actions"><span data-price-page class="s360-muted"></span><div class="s360-tabs">'+
  '<button class="s360-btn" type="button" aria-label="Предыдущая страница" data-price-prev disabled>←</button>'+
  '<button class="s360-btn" type="button" aria-label="Следующая страница" data-price-next disabled>→</button></div></div></section>';
 const $=selector=>host.querySelector(selector);
 const upload=$('[data-price-upload]'),fileInput=$('input[type="file"]'),results=$('[data-price-rows]');
 const meta=$('[data-price-meta]'),feedback=$('[data-price-feedback]'),search=$('input[type="search"]');
 const previous=$('[data-price-prev]'),next=$('[data-price-next]');
 function message(value){
  feedback.textContent=value;
  feedback.hidden=!value;
 }
 async function load(){
  const version=++state.version;
  results.textContent='Загружаю прайс…';
  try{
   const data=await rpc(db,'crm_sales_price_page_v1',{p_search:state.search,p_offset:state.offset});
   if(pages.get(host)!==state||version!==state.version)return;
   state.catalog=data;
   upload.hidden=!data.can_upload;
   meta.textContent=data.total+' позиций'+(data.uploaded_at?' · обновлён '+time.format(new Date(data.uploaded_at)):'');
   results.innerHTML=data.rows.length?'<div style="overflow:auto"><table class="s360-table"><thead>'+
    '<tr><th>SKU</th><th>Номенклатура</th><th>Цена</th><th>Группа</th><th>Подгруппа</th></tr></thead><tbody>'+
    data.rows.map(row=>'<tr><td>'+escapeHtml(row.sku)+'</td><td>'+escapeHtml(row.product)+(row.is_promo?' · акция':'')+'</td>'+
    '<td>'+renderPrices(row.price_terms)+'</td><td>'+escapeHtml(row.category||'—')+'</td><td>'+escapeHtml(row.subgroup||'—')+'</td></tr>').join('')+'</tbody></table></div>':
    (state.search?'По запросу ничего не найдено.':'Прайс пока пуст.');
   previous.disabled=state.offset===0;
   next.disabled=state.offset+pageSize>=data.filtered_count;
   $('[data-price-page]').textContent=data.filtered_count?
    (state.offset+1)+'–'+Math.min(state.offset+pageSize,data.filtered_count)+' из '+data.filtered_count:'';
  }catch(error){
   if(pages.get(host)!==state||version!==state.version)return;
   results.textContent=error.message||'Не удалось загрузить прайс.';
   previous.disabled=next.disabled=true;
  }
 }
 $('form').onsubmit=event=>{
  event.preventDefault();
  state.search=search.value.trim();
  state.offset=0;
  void load();
 };
 previous.onclick=()=>{state.offset=Math.max(0,state.offset-pageSize);void load();};
 next.onclick=()=>{state.offset+=pageSize;void load();};
 fileInput.onchange=async()=>{
  const file=fileInput.files?.[0],current=state.catalog;
  if(!file||!current?.can_upload)return;
  fileInput.disabled=true;
  try{
   message('Читаю '+file.name+'…');
   const rows=await parseFile(file);
   const detail=current.total+' → '+rows.length+' позиций';
   if(!w.confirm('Заменить действующий прайс файлом «'+file.name+'»?\n'+detail)){
    message('');
    return;
   }
   message('Обновляю прайс…');
   const result=await rpc(db,'crm_sales_price_replace_v1',{p_rows:rows,p_expected_uploaded_at:current.uploaded_at});
   w._priceCount=result.total;
   if(typeof allPrice!=='undefined')allPrice=rows.map(row=>({...row,uploaded_at:result.uploaded_at}));
   state.offset=0;state.search='';search.value='';
   await load();
   message('Прайс обновлён. Загружено '+result.total+' позиций.');
  }catch(error){
   message(error.message||'Не удалось обновить прайс.');
   if(error.code==='40001')await load();
  }finally{
   fileInput.value='';
   fileInput.disabled=false;
  }
 };
 void load();
}
function priceOnly(profile){
 return !!profile?.id&&profile.email?.toLowerCase()!=='nesterov_py@resanta.ru'&&
   (restrictedRoles.has(profile.role)||profile.access_scope==='payments_only');
}
function openRestricted(){
 if(priceOnly(currentProfile)){
  const host=document.getElementById('sales-price-only');
  if(host)mount(host,db,currentProfile.id);
 }
}
w.RESANTA_CRM_SALES_PRICE=Object.freeze({mount,parseFile,priceOnly,openRestricted});
})(window);
