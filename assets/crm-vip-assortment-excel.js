(function (w) {
  'use strict';
  const clean = value => String(value ?? '').normalize('NFKC').trim();
  const key = value => clean(value).toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]/gu,'');
  const entityKey = value => key(clean(value).split('(')[0]
    .replace(/(^|[^\p{L}\d])(?:чтпуп|чтуп|чптуп|учп|одо|ооо|зао)(?=$|[^\p{L}\d])/giu,'$1'));
  function number(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const text=clean(value).replace(/\s/gu,'').replace(',','.');
    if (!/^-?\d+(?:\.\d+)?%?$/u.test(text)) return null;
    return text.endsWith('%') ? Number(text.slice(0,-1))/100 : Number(text);
  }
  const count = value => {const result=number(value);return Number.isSafeInteger(result)&&result>=0?result:null;};
  const rate = value => {const result=number(value);return result!==null&&result>=0&&result<=1?result:null;};
  const ratio = (a,b) => a===null||b===null||b<=0||a>b ? null : a/b;
  function date(value) {
    if (Object.prototype.toString.call(value)==='[object Date]') {
      return Number.isFinite(value.getTime()) ? value.toISOString().slice(0,10) : null;
    }
    if (typeof value==='number' && value>30000&&value<100000) {
      return new Date(Date.UTC(1899,11,30)+Math.floor(value)*86400000).toISOString().slice(0,10);
    }
    const text=clean(value);
    const iso=text.match(/^(\d{4}-\d{2}-\d{2})(?:\b|T)/u)?.[1];
    const local=text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\b/u);
    const candidate=iso||(local&&[local[3],local[2].padStart(2,'0'),local[1].padStart(2,'0')].join('-'));
    if (!candidate) return null;
    const parsed=new Date(candidate+'T00:00:00Z');
    return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===candidate ? candidate : null;
  }
  function metadata(grid,header,label) {
    return grid.slice(0,header).find(row=>key(row[0])===key(label))?.[3];
  }
  function parse(grid) {
    const header=grid.findIndex((row,i)=>key(row[0])==='группатовара'&&key(row[5]).startsWith('всегоскюнаполке')&&
      ['доляитого','скюнаполке'].includes(key(grid[i+1]?.[7]))&&key(grid[i+1]?.[9])==='скюнаполке');
    if (header<0) throw Error('В Excel не найдена таблица долей и пересчёта по группам.');
    const client=clean(metadata(grid,header,'Наименование клиента'));
    const countedOn=date(metadata(grid,header,'Дата составления'));
    const originalPeriod=clean(metadata(grid,header,'За какой период взята информация'));
    const dates=Array.from(originalPeriod.matchAll(/\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4}/gu),entry=>date(entry[0]));
    const [from,to]=dates.length===2?dates:dates.length===1?[dates[0],dates[0]]:[countedOn,countedOn];
    if (!countedOn||!from||!to||from>to||!client) throw Error('Проверьте клиента, дату составления и период в Excel.');
    const body=grid.slice(header+2);
    const last=body.findIndex(row=>(!clean(row[0])||/^итого$/iu.test(clean(row[0])))&&
      (count(row[5])!==null||count(row[9])!==null));
    const footer=last===-1?[]:body[last];
    const lines=(last===-1?body:body.slice(0,last)).filter(row=>clean(row[0]));
    if (!lines.length||lines.length>300) throw Error('В отчёте должно быть от 1 до 300 строк товарных групп.');
    const names=new Set();
    const rows=lines.map(row=>{
      const name=clean(row[0]);
      if (names.has(key(name))) throw Error('В Excel повторяется группа «'+name+'».');
      names.add(key(name));
      const breakdown=[12,17,22,27].map((i,index)=>({
        label:index===3?'Остальные':'Конкурент '+(index+1),brand:clean(row[i+1]),share:rate(row[i]),
        shelf_sku:count(row[i+2]),turnover:number(row[i+3]),markup:number(row[i+4]),
      })).filter(v=>v.brand||v.share!==null||v.shelf_sku!==null||v.turnover!==null||v.markup!==null);
      return {
        name,unit:clean(row[1]),turnover:number(row[2]),segment_turnover:number(row[3]),
        group_sales_share:rate(row[4]),shelf_total:count(row[5]),catalog_sku:count(row[6]),
        sales_share:rate(row[7]),segment_sales_share:rate(row[8]),shelf_ours:count(row[9]),
        our_turnover:number(row[10]),our_markup:number(row[11]),breakdown,
      };
    });
    const total=count(footer[5]),ours=count(footer[9]);
    const totalSum=rows.reduce((n,row)=>n+(row.shelf_total??0),0);
    const oursSum=rows.reduce((n,row)=>n+(row.shelf_ours??0),0);
    for (const row of rows) {
      if (row.shelf_ours===null&&ours!==null&&oursSum===ours) {row.shelf_ours=0;row.ours_from_total=true;}
      if (row.shelf_total===null&&total!==null&&totalSum===total) {row.shelf_total=0;row.total_from_total=true;}
      row.shelf_share=ratio(row.shelf_ours,row.shelf_total);
    }
    const rollup=(label,column)=>({
      label,shelf_total:count(grid[4]?.[column]),shelf_ours:count(grid[5]?.[column]),
      shelf_share:rate(grid[3]?.[column]),sales_share:rate(grid[2]?.[column]),potential:number(grid[1]?.[column]),
    });
    const coverage = rows.filter(row=>row.shelf_share!==null||row.sales_share!==null||row.segment_sales_share!==null).length;
    const unresolved=rows.filter(row=>row.shelf_share===null&&row.sales_share===null&&row.segment_sales_share===null&&row.shelf_total!==0).length;
    return {
      reported_client:client,counted_on:countedOn,period_start:from,period_end:to,
      summary:{
        region:clean(metadata(grid,header,'Филиал')),
        observed_shops:count(metadata(grid,header,'По скольким магазинам взята информация')),
        source_period:originalPeriod, shelf_total:total,shelf_ours:ours,shelf_share:ratio(ours,total),row_count:rows.length,
        valid_shares:coverage,unresolved_shares:unresolved,total_reconciled:total===totalSum&&ours===oursSum,
        totals:[rollup('С ручным инструментом',20),rollup('Без ручного инструмента',23)],
      },
      rows,
    };
  }
  async function read(file) {
    if (!/\.xlsx$/iu.test(file.name)||!file.size||file.size>12*1024*1024)
      throw Error('Выберите отчёт .xlsx до 12 МБ.');
    const library=await w.crmShelfExcel.warehouseLibrary(file.name);
    const bytes=await file.arrayBuffer();
    const book=library.read(bytes,{type:'array',cellDates:true,cellFormula:false,cellHTML:false,bookVBA:false,sheetRows:340});
    const grids=book.SheetNames.map(name=>library.utils.sheet_to_json(book.Sheets[name],{header:1,defval:null,raw:true,blankrows:true,range:'A1:AE340'}));
    const supported=grids.filter(grid=>grid.some(row=>key(row[0])==='группатовара'));
    if (supported.length!==1) throw Error('Выберите Excel с одним отчётом по клиенту, как в отчёте о долях.');
    const data=parse(supported[0]);
    const hash=await w.crypto.subtle.digest('SHA-256',bytes);
    const raw=new Uint8Array(bytes);
    const chunks=[];
    for(let i=0;i<raw.length;i+=32766)chunks.push(w.btoa(String.fromCharCode(...raw.subarray(i,i+32766))));
    const workbook=chunks.join('');
    if (!workbook.startsWith('UEsD')) throw Error('Файл должен быть сохранён в формате Excel .xlsx.');
    return {...data,source_filename:file.name,source_workbook:workbook,
      source_checksum:Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')};
  }
  w.crmVipAssortmentExcel=Object.freeze({read,parse,number,key,entityKey});
})(typeof window==='undefined'?globalThis:window);
