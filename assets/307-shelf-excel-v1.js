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
 const heading=x=>clean(x).toLowerCase().replaceAll('ё','е').replace(/[._-]+/gu,' ').replace(/\s+/gu,' ');
 const skuHead=h=>/^(артикул\b|артикул\s|артикул$|sku\b|код товара$|код номенклатуры$|номенклатурный номер$)/u.test(h);
 const reserveHead=h=>/резерв|запас|склад тт/u.test(h);
 function qtyRank(h){
  if(reserveHead(h)||/цена|сумма/u.test(h))return 0;
  if(/на полке|фактическ.*остаток|остаток на конец/u.test(h))return 4;
  if(/остаток|наличие|свободно|доступно|on hand|stock/u.test(h))return 3;
  return /^(кол(?:ичество| во)?|количество шт|шт|qty|quantity)(?:\s|$)/u.test(h)?2:0;
 }
 function sku(value,explicit){
  const s=clean(value).replace(/\s*\/\s*/gu,'/');
  const match=s.match(/(?<![\w/])\d+(?:\/\d+){1,7}(?![\w/])/gu);
  if(match?.length===1)return match[0];
  if(explicit&&/^[0-9a-zа-я._/-]{2,48}$/iu.test(s)&&/\d/u.test(s))return s;
  return '';
 }
 function qty(value){
  const s=clean(value).replace(/[\s\u00a0\u202f]/gu,'').replace(/(?:,|\.)0+$/u,'');
  if(!/^\d{1,6}$/u.test(s))return null;
  const n=Number(s);
  return n<=100000?n:null;
 }
 function inspectSheets(grids){
  const rows=[];
  for(const grid of grids){
   let header;
   for(const line of grid){
    const headings=Array.from(line,heading);
    const codes=headings.flatMap((h,i)=>skuHead(h)?[i]:[]);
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
    const numbers=header
     ?header.qty.map(i=>qty(line[i])).filter(n=>n!==null)
     :line.slice(col+1).map(qty).filter(n=>n!==null);
    const distinct=new Set(numbers);
    const reserve=header?.reserve.length===1?qty(line[header.reserve[0]]):null;
    rows.push({sku:code,qty:distinct.size===1?numbers[0]:null,reserve});
   }
  }
  return rows;
 }
 async function read(file){
  if(!/\.(xlsx|xls|xlsm|xlsb)$/iu.test(file.name) || !file.size || file.size>12*1024*1024)
   throw Error('Выберите файл Excel (.xlsx, .xls, .xlsm или .xlsb) до 12 МБ.');
  const x=await library();
  const workbook=x.read(await file.arrayBuffer(),{type:'array',sheetRows:25001,cellFormula:false,cellHTML:false,bookVBA:false});
  const grids=workbook.SheetNames.map(name=>{
   const sheet=workbook.Sheets[name];
   if(!sheet?.['!ref'])return [];
   const bounds=x.utils.decode_range(sheet['!ref']);
   if(bounds.e.r>=25000 || bounds.e.c-bounds.s.c>=200)throw Error('На одном листе поддерживается до 25 000 строк и 200 колонок.');
   return x.utils.sheet_to_json(sheet,{header:1,raw:false,defval:'',blankrows:false});
  });
  return inspectSheets(grids);
 }
 w.crmShelfExcel={warehouseLibrary,read,inspectSheets};
})(window,document);
