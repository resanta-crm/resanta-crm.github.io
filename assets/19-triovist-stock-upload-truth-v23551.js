/* RESANTA CRM · TRIOVIST 21VEK UPLOAD + RAW EXPORT TRUTH v23.5.5.2
 * Permanent manual-upload guard layered after stock truth v23.5.5.
 * Fixes the empty diagnostic export columns by preserving the exact raw 21vek
 * stock split used by the parser (free now / in transit / free in transit / reserve).
 */
(function(){
'use strict';
const VERSION='v23.6.249-warehouse-chekhov4';
if(window.RESANTA_TRIOVIST_STOCK_UPLOAD_TRUTH_V23551?.version===VERSION)return;
const TRUTH_VERSION='v23.5.5';
const SOURCE_MARK='[truth-v23.5.5]';
const CACHE_KEY='resanta_triovist_partner_raw_v23552';
const LEADERS=new Set(['payushin_ar@resanta.ru','sidarovich_kn@resanta.ru']);
const MANAGERS=new Set(['aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru']);
const SKU_RE=/\d+(?:\/\d+){1,6}/g;
const compact=v=>String(v||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,'');
const qty=v=>(Number(v)||0).toLocaleString('ru-RU',{maximumFractionDigits:3});
const skuKey=v=>String(v||'').trim().replace(/^'/,'').toLowerCase();

function profile(){try{return (typeof currentProfile!=='undefined'&&currentProfile)||window.currentProfile||window.currentUser||{};}catch(_){return{};}}
function canUpload(){const p=profile(),e=String(p?.email||'').trim().toLowerCase();return(p?.role==='boss'&&LEADERS.has(e))||(String(p?.access_scope||'').toLowerCase()==='triovist'&&MANAGERS.has(e));}
function cellNum(v){if(v==null||v==='')return 0;if(typeof v==='number')return Number.isFinite(v)?v:0;const n=Number(String(v).replace(/\s/g,'').replace(',','.'));return Number.isFinite(n)?n:0;}
function skuCell(v){const s=String(v||'').trim().replace(/^'/,'');return /^\d+(?:\/\d+){1,6}$/.test(s)?s:'';}
function skuProduct(v){const a=String(v||'').match(SKU_RE);return a?.length?a[a.length-1]:'';}
function findHeader(aoa,partner){for(let i=0;i<Math.min(partner?35:25,aoa.length);i++){const h=(aoa[i]||[]).map(compact);if(partner){const p=h.some(v=>v==='номенклатура'||v.startsWith('номенклатура')||v.startsWith('наименование')),stock=h.some(v=>v==='всего'||v.startsWith('всего')||v==='свободно'||v==='доступно'||v.startsWith('остатоквсего')),sales=h.some(v=>v.startsWith('продажи'));if(p&&stock&&sales)return i;}else if(h.includes('номенклатура')&&h.includes('артикул'))return i;}return-1;}
function cols(raw){const h=raw.map(compact);return{h,find:(...names)=>{for(const n of names){const k=compact(n),i=h.findIndex(v=>v===k||v.startsWith(k));if(i>=0)return i;}throw new Error('Нет колонки «'+names.join(' / ')+'»');},opt:(...names)=>{for(const n of names){const k=compact(n),i=h.findIndex(v=>v===k||v.startsWith(k));if(i>=0)return i;}return-1;}};}
function aggregateRaw(map,sku,note){const k=skuKey(sku);if(!k)return;let x=map[k];if(!x){x=map[k]={truth_version:TRUTH_VERSION,sales_3m:0,stat_sales_2:0,stat_sales_1:0,total:0,free_now:0,reserve:0,in_transit:0,free_in_transit_raw:0,free_in_transit:0,partner_forecast:null,source_rows:0};}
  x.sales_3m+=cellNum(note.sales_3m);x.total+=cellNum(note.total);x.free_now+=cellNum(note.free_now);x.reserve+=cellNum(note.reserve);x.in_transit+=cellNum(note.in_transit);x.free_in_transit_raw+=cellNum(note.free_in_transit_raw);x.free_in_transit+=cellNum(note.free_in_transit);x.source_rows++;
  if(note.stat_sales_2!=null)x.stat_sales_2+=cellNum(note.stat_sales_2);if(note.stat_sales_1!=null)x.stat_sales_1+=cellNum(note.stat_sales_1);if(note.partner_forecast!=null)x.partner_forecast=(x.partner_forecast==null?0:x.partner_forecast)+cellNum(note.partner_forecast);
}

function parsePartner(aoa){
  const hr=findHeader(aoa,true);if(hr<0)throw new Error('Не найдена шапка 21vek');const raw=aoa[hr]||[],c=cols(raw),h=c.h;
  const product=c.find('Номенклатура','Наименование'),partnerSku=c.opt('Артикул','Артикул 21vek','Код товара','ID товара','SKU'),kind=c.opt('Вид','Категория'),brand=c.opt('Производитель','Бренд');
  const sales3=c.opt('Продажи за 3 мес.','Продажи за 3 месяца','Продажи 3 мес.'),legacy=h.map((v,i)=>(v.startsWith('продажи')&&!v.startsWith('продажиза3мес')&&!v.startsWith('продажи3мес'))?i:-1).filter(i=>i>=0).slice(-3);
  if(sales3<0&&legacy.length<3)throw new Error('Не найдена колонка «Продажи за 3 мес.» и нет трёх старых колонок продаж. «Статистика продаж» в продажи не складывается.');
  const stat2=c.opt('Статистика продаж2'),stat1=c.opt('Статистика продаж1'),total=c.opt('Всего','Остаток всего'),reserve=c.opt('Резерв'),transit=c.opt('В пути'),orders=c.opt('Заказ','Заказы','В заказах'),forecast=c.opt('Прогноз');
  const freeExact=[];h.forEach((v,i)=>{if(v==='свободно')freeExact.push(i);});let freeNow=-1,freeTransit=-1;const named=c.opt('Свободно в пути','Свободно в пути и резерве');if(named>=0)freeTransit=named;
  if(transit>=0){const before=freeExact.filter(i=>i<transit),after=freeExact.filter(i=>i>transit);freeNow=before.length?before[before.length-1]:-1;if(freeTransit<0&&after.length)freeTransit=after[0];}else if(freeExact.length)freeNow=freeExact[0];if(freeNow<0)freeNow=c.opt('Доступно');
  const own=[];['Наш артикул','Артикул поставщика','Артикул производителя','SKU поставщика','SKU производителя','Код поставщика','Код производителя','Наш SKU'].forEach(n=>{const i=c.opt(n);if(i>=0&&!own.includes(i))own.push(i);});
  const simplePartnerFormat=total<0&&freeNow>=0&&reserve<0;const rows=[],rawBySku={},diag={salesColumn:sales3>=0?String(raw[sales3]||'Продажи за 3 мес.'):'сумма '+legacy.map(i=>String(raw[i]||'Продажи')).join(' + '),freeNowColumn:freeNow>=0?String(raw[freeNow]||'Свободно'):'Всего−Резерв',transitColumn:transit>=0?String(raw[transit]||'В пути'):'нет',freeTransitColumn:freeTransit>=0?String(raw[freeTransit]||'Свободно'):(simplePartnerFormat&&transit>=0?'В пути (упрощённый файл)':'нет'),forecastColumn:forecast>=0?String(raw[forecast]||'Прогноз'):null,simplePartnerFormat,samples:[]};
  for(let i=hr+1;i<aoa.length;i++){
    const r=aoa[i]||[],p=String(r[product]||'').trim();if(!p)continue;const k=kind>=0?String(r[kind]||''):'',packed=compact(k+' '+p),excluded=p.includes('+')||packed.includes('комплект')||compact(p).includes('невыводить');let sku='';for(const x of own){sku=skuCell(r[x]);if(sku)break;}if(!sku&&partnerSku>=0)sku=skuCell(r[partnerSku]);if(!sku)sku=skuProduct(p);if(!sku)continue;if(/^900(?:\/|$)/i.test(sku)||/(^|[^0-9])900\s*(группа|гр\.?)([^0-9]|$)/i.test(k+' '+p))continue;
    const rawReserve=Math.max(0,reserve>=0?cellNum(r[reserve]):0),rawTotalCell=Math.max(0,total>=0?cellNum(r[total]):0),freeCurrent=Math.max(0,freeNow>=0?cellNum(r[freeNow]):Math.max(0,rawTotalCell-rawReserve)),rawTotal=Math.max(0,total>=0?rawTotalCell:(freeCurrent+rawReserve));
    const transitTotal=Math.max(0,transit>=0?cellNum(r[transit]):0),transitFreeRaw=Math.max(0,freeTransit>=0?cellNum(r[freeTransit]):(simplePartnerFormat?transitTotal:0)),transitFree=transit>=0?Math.min(transitFreeRaw,transitTotal):transitFreeRaw,available=freeCurrent+transitFree;
    const sales90=Math.max(0,sales3>=0?cellNum(r[sales3]):legacy.reduce((a,x)=>a+cellNum(r[x]),0)),ord=Math.max(0,orders>=0?cellNum(r[orders]):0),pf=forecast>=0?cellNum(r[forecast]):null,ps=partnerSku>=0?String(r[partnerSku]||'').trim():sku;
    const note={truth_version:TRUTH_VERSION,sales_3m:sales90,stat_sales_2:stat2>=0?cellNum(r[stat2]):null,stat_sales_1:stat1>=0?cellNum(r[stat1]):null,total:rawTotal,free_now:freeCurrent,reserve:rawReserve,in_transit:transitTotal,free_in_transit_raw:transitFreeRaw,free_in_transit:transitFree,partner_forecast:pf};
    rows.push({row_key:(ps||sku)+'|'+sku+'|'+p,partner_sku:ps||sku,sku,kind:k,brand:brand>=0?String(r[brand]||''):'',product:p,sales_m1:'0',sales_m2:'0',sales_m3:String(sales90),sales_m1_label:'CRM truth: не используется',sales_m2_label:'CRM truth: не используется',sales_m3_label:sales3>=0?String(raw[sales3]||'Продажи за 3 мес.'):'CRM truth: сумма 3 старых месяцев',qty_total:String(available),qty_free:String(freeCurrent),qty_transit_reserve:String(transitFree+rawReserve),qty_orders:String(ord),excluded,match_note:JSON.stringify(note)});
    if(!excluded)aggregateRaw(rawBySku,sku,note);
    if(diag.samples.length<5||['70/1/65','72/17/1','72/11/6','65/60'].includes(sku)){diag.samples.push({sku,sales90,freeCurrent,transitTotal,transitFreeRaw,transitFree,available,forecast:pf});if(diag.samples.length>9)diag.samples=diag.samples.slice(-9);}
  }
  if(rows.length<100)throw new Error('Файл 21vek распознан, но корректных SKU слишком мало: '+rows.length);Object.defineProperty(rows,'_truthDiag',{value:diag,enumerable:false});Object.defineProperty(rows,'_rawBySku',{value:rawBySku,enumerable:false});return rows;
}
function parseChekhov(aoa){const hr=findHeader(aoa,false);if(hr<0)throw new Error('Не найдена шапка Чехова');const raw=aoa[hr]||[],c=cols(raw),p=c.find('Номенклатура'),skuCol=c.find('Артикул'),box=c.find('Количество в коробке'),stock=c.h.indexOf('остаток'),near=c.find('Остаток рядом'),total=c.find('Сумма'),rows=[],seen=new Set();if(stock<0)throw new Error('В отчёте Чехова нужна колонка «Остаток».');for(let i=hr+1;i<aoa.length;i++){const r=aoa[i]||[],sku=String(r[skuCol]||'').trim().replace(/^'/,'');if(!/^\d+(?:\/\d+){1,6}$/.test(sku))continue;if(seen.has(sku))throw new Error('Дубль Чехова: '+sku);seen.add(sku);rows.push({sku,product:String(r[p]||''),box_qty:String(cellNum(r[box])),qty_stock:String(cellNum(r[stock])),qty_nearby:String(cellNum(r[near])),qty_total:String(cellNum(r[total]))});}if(rows.length<100)throw new Error('Слишком мало строк Чехова: '+rows.length);return rows;}
async function ensureXlsx(){if(window.XLSX)return window.XLSX;await new Promise((res,rej)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';s.onload=res;s.onerror=()=>rej(new Error('Не удалось загрузить модуль Excel'));document.head.appendChild(s);});if(!window.XLSX)throw new Error('Модуль Excel не загрузился');return window.XLSX;}
function status(s){const e=document.getElementById('tri-stock-upload-status');if(e){e.style.display='block';e.style.whiteSpace='pre-wrap';e.textContent=s;}}
function busy(v,source,done=0,total=0){document.querySelectorAll('.tri-stock-upload').forEach(b=>{b.disabled=v;if(!b.dataset.truthGuardText)b.dataset.truthGuardText=b.textContent;if(!v)b.textContent=b.dataset.truthGuardText;else if(b.dataset.source===source)b.textContent=total?'Загрузка '+done+' из '+total+'…':'Проверка файла…';});}
function timeout(p,ms,label){let t;const q=new Promise((_,rej)=>t=setTimeout(()=>rej(new Error(label+' не завершено вовремя')),ms));return Promise.race([p,q]).finally(()=>clearTimeout(t));}
async function rpc(name,args,ms,label){const r=await timeout(db.rpc(name,args),ms,label);if(r?.error)throw r.error;return r?.data||{};}
function iid(source){try{return source+'-'+crypto.randomUUID();}catch(_){return source+'-'+Date.now()+'-'+Math.random().toString(36).slice(2);}}
function diagText(d){if(!d)return'';let s='Продажи 90 дней: только «'+d.salesColumn+'».\nДля задач ИИ остаток 21vek = колонка 10 «'+d.freeNowColumn+'». «'+d.transitColumn+'» хранится отдельно и не увеличивает доступный остаток для задачи.';const x=d.samples.filter(a=>['70/1/65','72/17/1','72/11/6','65/60'].includes(a.sku)).slice(0,4);if(x.length)s+='\nКонтроль: '+x.map(a=>a.sku+' продажи='+qty(a.sales90)+'; В пути='+qty(a.transitTotal)+'; свободно в пути сырьё='+qty(a.transitFreeRaw)+'; зачтено='+qty(a.transitFree)+'; доступно='+qty(a.available)).join(' | ');return s;}
function saveRawCache(file,sourceFile,rows){try{const by=rows?._rawBySku||{};const payload={version:VERSION,truth_version:TRUTH_VERSION,source_file:sourceFile,file_name:file?.name||'',snapshot_date:new Date().toISOString().slice(0,10),saved_at:new Date().toISOString(),rows:by,row_count:Object.keys(by).length};localStorage.setItem(CACHE_KEY,JSON.stringify(payload));window.RESANTA_TRIOVIST_PARTNER_RAW_CACHE_V23552=payload;return payload;}catch(e){console.warn('Triovist raw cache save failed',e);return null;}}
function readRawCache(){try{const live=window.RESANTA_TRIOVIST_PARTNER_RAW_CACHE_V23552;if(live?.version===VERSION)return live;const x=JSON.parse(localStorage.getItem(CACHE_KEY)||'null');return x?.version===VERSION?x:null;}catch(_){return null;}}
function snapshot(){try{return window.TRIOVIST_RUNTIME_STATE_V227324?.snapshot?.()||{};}catch(_){return{};}}
function parseTruthNote(v){if(v&&typeof v==='object'&&v.truth_version===TRUTH_VERSION)return v;const s=String(v||'').trim();if(!s.startsWith('{'))return null;try{const x=JSON.parse(s);return x?.truth_version===TRUTH_VERSION?x:null;}catch(_){return null;}}
function sourceMatches(cache,state){const sf=String(state?.stockMeta?.partner?.source_file||'');if(!cache||!sf||!sf.includes(SOURCE_MARK))return false;return sf===String(cache.source_file||'')||(!cache.source_file&&sf.endsWith(String(cache.file_name||'')));}
function ensureRawOnStockItems(){const state=snapshot(),items=Array.isArray(state.stockItems)?state.stockItems:[],need=items.filter(x=>!parseTruthNote(x?.match_note));if(!need.length)return{ok:true,injected:0,total:items.length};const cache=readRawCache();if(!sourceMatches(cache,state))return{ok:false,reason:'cache_missing',missing:need.length,total:items.length};let injected=0,mismatch=[];for(const item of need){const raw=cache.rows?.[skuKey(item?.sku)];if(!raw)continue;const available=cellNum(raw.free_now)+cellNum(raw.free_in_transit),dashboard=cellNum(item?.partner_total);if(Math.abs(available-dashboard)>0.011){mismatch.push({sku:item?.sku,available,dashboard});continue;}item.match_note=JSON.stringify(raw);injected++;}const remain=items.filter(x=>!parseTruthNote(x?.match_note));if(remain.length)return{ok:false,reason:mismatch.length?'mismatch':'missing_sku',missing:remain.length,injected,mismatch,total:items.length};return{ok:true,injected,total:items.length};}

window.triovistUploadStock=async function(source,event,options={}){
  const tell=(text,error=false)=>{
    if(options.onStatus)options.onStatus(text,error);
    else status(text);
  };
  if(!canUpload()){
    const message='Загрузка остатков недоступна для этой учётной записи.';
    if(options.onStatus)tell(message,true);else alert(message);
    return false;
  }
  const file=event?.target?.files?.[0];
  if(event?.target)event.target.value='';
  if(!file)return false;
  const label=source==='partner'?'21vek':'Чехов';
  let id='';
  try{
    busy(true,source);
    tell('Проверяю файл остатков '+label+'…');
    if(options.onStatus && (file.size>25*1024*1024||! /\.(xlsx|xls|xlsm|xlsb)$/iu.test(file.name)))
      throw new Error('Выберите файл Excel размером до 25 МБ.');
    const X=await (options.onStatus&&window.crmShelfExcel?.warehouseLibrary?window.crmShelfExcel.warehouseLibrary(file.name):ensureXlsx());
    const workbook=X.read(await file.arrayBuffer(),{type:'array',cellFormula:false,cellHTML:false});
    if(!workbook.SheetNames?.length)throw new Error('В Excel нет листов');
    const data=X.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]],{header:1,defval:null,raw:true});
    const rows=source==='partner'?parsePartner(data):parseChekhov(data);
    const diagnostics=rows._truthDiag||null;
    const text=(diagnostics?diagText(diagnostics):'Принято '+rows.length+' строк.')+
      '\n\nСтарый снимок заменится только после полной серверной проверки.';
    tell('Файл проверен.\n'+text);
    if(!confirm('Загрузить '+rows.length+' строк из «'+file.name+'»?\n\n'+text)){
      tell('Загрузка отменена.');
      return false;
    }

    id=iid(source);
    await rpc('triovist_stock_stage_begin',{p_source:source,p_import_id:id},30000,'Начало загрузки');
    for(let offset=0;offset<rows.length;offset+=250){
      const batch=rows.slice(offset,offset+250);
      const done=Math.min(offset+batch.length,rows.length);
      busy(true,source,done,rows.length);
      tell(label+': '+done+' / '+rows.length+' строк…');
      const stage=source==='chekhov'?'warehouse_chekhov_stock_stage_batch_v1':'triovist_stock_stage_batch';
      await rpc(stage,{p_source:source,p_import_id:id,p_rows:batch},45000,'Пакет загрузки');
    }
    const technomir=source==='chekhov'&&data.slice(0,8).some(row=>row.some(cell=>
      /организация\s*[:：]\s*техномир(?:\s|$)/iu.test(String(cell??''))));
    const sourceFile=(source==='partner'?SOURCE_MARK+' ':technomir?'[Организация ТЕХНОМИР] ':'')+file.name;
    const commit=source==='chekhov'?'warehouse_chekhov_stock_commit_v1':'triovist_stock_stage_commit';
    const result=await rpc(commit,{
      p_source:source,p_import_id:id,p_expected_rows:rows.length,p_source_file:sourceFile,
      p_snapshot_date:options.snapshotDate||new Date().toISOString().slice(0,10)
    },90000,'Финальная проверка');
    id='';
    if(source==='partner')saveRawCache(file,sourceFile,rows);
    tell('✅ '+label+': '+Number(result.rows||rows.length)+' строк.\n'+(diagnostics?diagText(diagnostics):'')+
      (source==='partner'?'\nРасшифровка исходных колонок сохранена для Excel-экспорта.':''));
    window.TRIOVIST_DATA_HUB_V227315?.invalidate?.('stock');
    if(!options.onStatus){
      alert('✅ '+label+' загружен корректно ('+VERSION+').');
      if(typeof window.triovistStockReload==='function')await window.triovistStockReload(true);
      else window.renderTriovistStock?.();
    }
    return true;
  }catch(error){
    if(id){try{await db.rpc('triovist_stock_stage_abort',{p_source:source,p_import_id:id});}catch(_){}}
    const message=error?.message||error;
    tell('❌ '+label+': '+message,true);
    if(!options.onStatus)alert(label+' не загружен.\n\n'+message);
    return false;
  }finally{busy(false,source)}
};

let exportBase=null;
function installExportBridge(){const fn=window.triovistExportStock;if(typeof fn!=='function'||fn.__rawColumnsV23552)return false;exportBase=fn;const wrapped=function(){const r=ensureRawOnStockItems();if(!r.ok){if(r.reason==='cache_missing'){alert('В Excel нельзя честно заполнить «Свободно сейчас / В пути / Свободно в пути / Резерв» для текущего снимка.\n\nОдин раз загрузите актуальный файл 21vek заново через «Загрузить остатки 21vek». После этого эти колонки будут сохраняться и выгружаться автоматически.');return;}const sample=(r.mismatch||[]).slice(0,5).map(x=>x.sku+': исходник '+qty(x.available)+' ≠ dashboard '+qty(x.dashboard)).join('\n');alert('Экспорт остановлен: расшифровка 21vek не совпала с текущим снимком по '+r.missing+' SKU.'+(sample?'\n\n'+sample:'')+'\n\nЗагрузите актуальный файл 21vek заново.');return;}return exportBase.apply(this,arguments);};wrapped.__rawColumnsV23552=true;window.triovistExportStock=wrapped;return true;}
installExportBridge();let tries=0;const timer=setInterval(()=>{tries++;if(installExportBridge()||tries>20)clearInterval(timer);},250);

window.RESANTA_TRIOVIST_STOCK_UPLOAD_TRUTH_V23551=Object.freeze({version:VERSION,sourceMark:SOURCE_MARK,aiStockSource:'Excel column 10 Свободно',inTransitCountsForAi:false,freeTransitInvariant:'counted <= total in transit',sales90Source:'Продажи за 3 мес. или последние 3 месячные колонки Продажи',simplePartnerFormat:'Номенклатура + 3 месячных Продажи + Свободно + В пути',manualUploadOverride:true,rawExportColumns:true,rawCacheKey:CACHE_KEY,exportIntegrityCheck:'free_now + free_in_transit = partner_total'});
})();
