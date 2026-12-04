(function(w,document){
 'use strict';
 const url='https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
 let loading;
 function library() {
  if(w.XLSX?.version==='0.20.3') return Promise.resolve(w.XLSX);
  if(!loading) loading=new Promise((resolve,reject)=>{
   const script=document.createElement('script');
   const fail=()=>{clearTimeout(timer);script.remove();loading=null;reject(Error('Модуль Excel недоступен. Попробуйте ещё раз при подключении к интернету.'));};
   const timer=setTimeout(fail,12000);
   script.crossOrigin='anonymous';
   script.integrity='sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT';
   script.src=url;
   script.onerror=fail;
   script.onload=()=>{if(w.XLSX?.version!=='0.20.3'){fail();return;}clearTimeout(timer);resolve(w.XLSX);};
   document.head.append(script);
  });
  return loading;
 }
 // Use the isolated OOXML build for warehouse files with Cyrillic headers.
 // The full global build is still needed for the older XLS and XLSB formats.
 let warehouseModule;
 function warehouseLibrary(fileName=''){
  if(/\.(xls|xlsb)$/iu.test(fileName))return library();
  if(!warehouseModule){
   warehouseModule=import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs').catch(()=>{
    warehouseModule=null;
    throw Error('Модуль Excel недоступен. Попробуйте ещё раз при подключении к интернету.');
   });
  }
  return warehouseModule;
 }
 const clean=x=>String(x??'').trim();
 const heading=x=>clean(x).normalize('NFKC').toLowerCase().replaceAll('ё','е').replace(/[\p{Pd}.,_/:()]+/gu,' ').replace(/\s+/gu,' ').trim();
 const skuHead=h=>/^(?:(?:наш |внутренний |поставщика )?артикул(?:\s|$)|sku(?:\s|$)|код товара$|код номенклатуры$|номенклатурный номер$)/u.test(h);
 const reserveHead=h=>/резерв|запас|склад тт/u.test(h);
 function qtyRank(h){
  if(reserveHead(h)||/цена|сумма|стоимость|начальный|на начало|поступление|расход|продано|заказано/u.test(h))return 0;
  if(/на полке|на витрине|фактическ.*(?:остаток|количество|кол во)|конечный остаток|остаток на конец/u.test(h))return 4;
  if(/остаток|остатки|остатков|наличие|свободно|доступно|on hand|stock|^(?:ост|баланс)(?:\s|$)/u.test(h))return 3;
  return /^(?:количество|кол во|кол|шт|qty|quantity|факт)(?:\s|$)/u.test(h)?2:0;
 }
 function sku(value,explicit){
  const s=clean(value).normalize('NFKC').replace(/^'/u,'').replace(/\s*\/\s*/gu,'/');
  const match=s.match(/(?<![\w/])\d+(?:\/\d+){1,7}(?![\w/])/gu);
  if(match?.length===1)return match[0];
  if(explicit&&/^[0-9a-zа-я._/-]{2,48}$/iu.test(s)&&/\d/u.test(s))return s;
  return '';
 }
 function qty(value){
  const s=clean(value).normalize('NFKC').replace(/\s*(?:шт\.?|штук|pcs\.?)$/iu,'')
   .replace(/\s/gu,'').replace(/(?:,|\.)0+$/u,'');
  if(!/^\d{1,6}$/u.test(s))return null;
  const n=Number(s);
  return n<=100000?n:null;
 }
 function inspectSheets(grids,{quantityColumn}={}){
  const rows=[];
  for(const grid of grids){
   let header;
   for(const line of grid){
    const headings=Array.from(line,heading);
    const codes=headings.flatMap((h,i)=>skuHead(h)&&!sku(line[i],false)?[i]:[]);
    if(codes.length){
     const priority=Math.max(0,...headings.map(qtyRank));
     header={codes,qty:priority?headings.flatMap((h,i)=>qtyRank(h)===priority?[i]:[]):[],
      reserve:headings.flatMap((h,i)=>reserveHead(h)?[i]:[])};
     continue;
    }
    const indexes=header?.codes||Array.from(line,(_,i)=>i);
    const found=indexes.map(i=>[i,sku(line[i],!!header)]).filter(([,s])=>s);
    const ids=new Set(found.map(([,s])=>s));
    if(ids.size!==1)continue;
    const [col,code]=found[0];
    const numbers=Number.isInteger(quantityColumn)?[qty(line[quantityColumn])].filter(n=>n!==null)
     :header?header.qty.map(i=>qty(line[i])).filter(n=>n!==null)
      :line.slice(col+1).map(qty).filter(n=>n!==null);
    const distinct=new Set(numbers);
    const reserve=header?.reserve.length===1&&header.reserve[0]!==quantityColumn?qty(line[header.reserve[0]]):null;
    rows.push({sku:code,qty:distinct.size===1?numbers[0]:null,reserve});
   }
  }
  return rows;
 }
 function quantityColumns(grid){
  const index=grid.findIndex(row=>row.some(value=>skuHead(heading(value))&&!sku(value,false)));
  const header=grid[index]||[];
  const data=grid.slice(index+1);
  const width=data.reduce((max,row)=>Math.max(max,row.length),header.length);
  return Array.from({length:width},(_,column)=>{
   let letter='', n=column+1;
   while(n>0){n--;letter=String.fromCharCode(65+n%26)+letter;n=Math.floor(n/26);}
   const first=data.find(row=>qty(row[column])!==null);
   const title=clean(header[column]);
   return {column,label:letter+(title?' · '+title:'')+(first?' · напр. '+clean(first[column]):''),usable:!skuHead(heading(title))&&Boolean(first)};
  }).filter(item=>item.usable);
 }
 async function open(file){
  if(!/\.(xlsx|xls|xlsm|xlsb)$/iu.test(file.name) || !file.size || file.size>12*1024*1024)
   throw Error('Выберите файл Excel (.xlsx, .xls, .xlsm или .xlsb) до 12 МБ.');
  const x=await library();
  const workbook=x.read(await file.arrayBuffer(),{type:'array',sheetRows:25001,cellFormula:false,cellHTML:false,bookVBA:false});
  return workbook.SheetNames.map(name=>{
   const sheet=workbook.Sheets[name];
   if(!sheet?.['!ref'])return {name,grid:[]};
   const bounds=x.utils.decode_range(sheet['!fullref']||sheet['!ref']);
   if(bounds.e.r>=25000 || bounds.e.c-bounds.s.c>=200)throw Error('На одном листе поддерживается до 25 000 строк и 200 колонок.');
   return {name,grid:x.utils.sheet_to_json(sheet,{header:1,raw:false,defval:'',blankrows:false})};
  }).filter(sheet=>sheet.grid.length);
 }
 async function read(file){return inspectSheets((await open(file)).map(sheet=>sheet.grid));}
 w.crmShelfExcel={warehouseLibrary,read,inspectSheets,open,quantityColumns};
})(window,document);
