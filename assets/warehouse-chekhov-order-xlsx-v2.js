(function(w){
'use strict';
const numeric = new Intl.Collator('ru',{numeric:true,sensitivity:'base'});
const headers=['Номенклатура',null,null,null,'Артикул','Количество в коробке','Остаток','Остаток рядом','Сумма',
 'Витебск · свободно','Продажи за 7 дней','Потребность 21 век','Потребность ТП',
 'Потребность всего','Рекомендовано CRM','Автозаказ','К заказу','ABC'];
const widths=[10.5,4.25,28.75,36,14,14.25,12.25,13,13,16,16,17,17,17,17,13,15,15];
const metrics=new Map([[6,'source_stock'],[7,'source_nearby'],[8,'source_total'],[9,'vitebsk'],
 [10,'sales_week'],[11,'triovist'],[12,'field'],[13,'demand_total'],[14,'recommended'],[15,'autoorder'],[16,'order_qty']]);
const orderQty=row=>row.order_qty??row.autoorder??0;
const blankRow=()=>Array(headers.length).fill(null);

function compare(left,right){
 return numeric.compare(left.category||'Без группы',right.category||'Без группы')
  ||numeric.compare(left.subgroup||'',right.subgroup||'')
  ||numeric.compare(left.sku,right.sku);
}
function grouped(rows, key) {
 const groups=new Map();
 for(const row of rows){
  const name=key(row);
  if(!groups.has(name))groups.set(name,[]);
  groups.get(name).push(row);
 }
 return groups;
}
function sum(rows,key){
 const present=rows.filter(row=>Number.isFinite(row[key]));
 return present.length ? present.reduce((total,row)=>total+row[key],0) : null;
}
function sheet(xlsx, result, input, trackOrderTotals){
 const rows=[['Автозаказ на Чехов'],['Параметры:',null,
  'Остатки '+(result.chekhov_date||'—')+' · продажи '+(result.week_from||'—')+' — '+(result.week_to||'—')],
  [], headers];
 const styles=[2,2,0,1];
 const calculations=[];
 const merged=[{s:{r:0,c:0},e:{r:0,c:3}},{s:{r:1,c:2},e:{r:1,c:8}}];
 const mergeName = (index) => merged.push({s:{r:index,c:0},e:{r:index,c:3}});
 mergeName(3);
 function section(label,stockRows,style){
  const index=rows.length;
  const row=blankRow();
  row[0]=label;
  for(const [index,key] of metrics)row[index]=sum(stockRows,key);
  row[16]=stockRows.reduce((total,item)=>total+orderQty(item),0);
  mergeName(rows.length);
  styles.push(style);
  rows.push(row);
  return index;
 }
 const sorted=[...input].sort(compare);
 for(const [category,stockRows] of grouped(sorted,row=>row.category||'Без группы в прайс-листе')){
  const groupRow=section(category,stockRows,2);
  for(const [subgroup,stock] of grouped(stockRows,row=>row.subgroup||'')){
   const subRow=subgroup ? section(subgroup,stock,5) : null;
   for(const item of stock){
    const row=blankRow();
    row[0]=item.product||item.sku;
    row[4]=item.sku;
    row[5]=item.box??null;
    row[17]=item.abc||'Без продаж';
    for(const [index,key] of metrics)row[index]=item[key]??null;
    row[16]=orderQty(item);
    mergeName(rows.length);
    styles.push(3);
    rows.push(row);
   }
   if(trackOrderTotals && subRow!=null)calculations.push([subRow,rows.length]);
  }
  if(trackOrderTotals)calculations.push([groupRow,rows.length]);
 }
 const worksheet=xlsx.utils.aoa_to_sheet(rows);
 for(const [start,end] of calculations){
  worksheet['Q'+(start+1)].f='SUMIF(E'+(start+2)+':E'+end+',"*/*",Q'+(start+2)+':Q'+end+')';
 }
 worksheet['!merges']=merged;
 if(trackOrderTotals)worksheet['!autofilter']={ref:'E4:R'+rows.length};
 worksheet['!cols']=widths.map(wch=>({wch}));
 worksheet['!rows']=[{hpt:22},{hpt:20},{hpt:9},{hpt:28}];
 return {worksheet,styles};
}
const styleXml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
 '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'+
 '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'+
 '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+
 '<fill><patternFill patternType="solid"><fgColor rgb="FFF4ECC5"/><bgColor indexed="64"/></patternFill></fill>'+
 '<fill><patternFill patternType="solid"><fgColor rgb="FFF8F2D8"/><bgColor indexed="64"/></patternFill></fill></fills>'+
 '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>'+
 ['left','right','top','bottom'].map(side=>'<'+side+' style="thin"><color rgb="FFCCC085"/></'+side+'>').join('')+
 '<diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
 '<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'+
 [[0,1,2],[3,1,3],[3,0,0],[0,0,0],[3,1,3]].map(([num,font,fill],i)=>
  '<xf numFmtId="'+num+'" fontId="'+font+'" fillId="'+fill+'" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" applyNumberFormat="1">'+
  '<alignment vertical="center"'+(i===0?' wrapText="1"':'')+(i===4?' indent="1"':'')+'/></xf>').join('')+
 '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function addColors(xlsx,bytes,sheetStyles){
 const zip=xlsx.CFB.read(new Uint8Array(bytes),{type:'array'});
 const decoder=new TextDecoder(),encoder=new TextEncoder();
 function xmlPart(name,fn){
  const entry=zip.FileIndex[zip.FullPaths.indexOf(zip.FullPaths[0]+name)];
  if(!entry)throw Error('Не удалось оформить лист Excel.');
  entry.content=encoder.encode(fn(decoder.decode(entry.content)));
  entry.size=entry.content.length;
 }
 xmlPart('xl/styles.xml',()=>styleXml);
 for(const [index,styles] of sheetStyles.entries()){
  xmlPart('xl/worksheets/sheet'+(index+1)+'.xml',xml=>xml.replace(
   /<c r="([A-Z]+)(\d+)"([^>]*)>/g,(tag,col,row,attrs)=>{
    const style=styles[Number(row)-1];
    if(!style)return tag;
    const c=xlsx.utils.decode_col(col);
    const id=style===3&&(c<5||c===17)?4:style;
    return '<c r="'+col+row+'" s="'+id+'"'+attrs.replace(/ s="\d+"/g,'')+'>';
   }));
 }
 return xlsx.CFB.write(zip,{type:'array',fileType:'zip',compression:true});
}

function build(xlsx,data){
 const book=xlsx.utils.book_new();
 const assortment=data.rows.filter(row=>row.in_supplier??row.chekhov!=null);
 const sheets=[['К заказу',assortment,true],['Расчёт по Чехову',data.rows]];
 if(data.missing_chekhov?.length)sheets.push(['Нет в отчёте Чехова',data.missing_chekhov]);
 if(data.excluded_demand?.length)sheets.push(['Исключено из заказа',data.excluded_demand]);
 const sheetStyles=[];
 for(const [label,rows,trackOrderTotals] of sheets){
  const {worksheet,styles}=sheet(xlsx,data,rows,trackOrderTotals);
  xlsx.utils.book_append_sheet(book,worksheet,label);
  sheetStyles.push(styles);
 }
 const totals=data.totals||{};
 const end=xlsx.utils.decode_range(book.Sheets['К заказу']['!ref']).e.r+1;
 const summary=xlsx.utils.aoa_to_sheet([
  ['Показатель','Значение'],['Потребность двух каналов, шт.',totals.demand_total],
  ['Продажи за неделю, шт.',totals.sales_week],['Автозаказ, шт.',totals.autoorder],
  ['К заказу, шт.',assortment.reduce((sum,row)=>sum+orderQty(row),0)],
  ['Артикулов к заказу',assortment.filter(row=>orderQty(row)>0).length]
 ]);
 if(end>=5){
  summary.B5.f='SUMIF(\'К заказу\'!E5:E'+end+',"*/*",\'К заказу\'!Q5:Q'+end+')';
  summary.B6.f='COUNTIFS(\'К заказу\'!E5:E'+end+',"*/*",\'К заказу\'!Q5:Q'+end+',">0")';
 }
 xlsx.utils.book_append_sheet(book,summary,'Итого');
 return addColors(xlsx,xlsx.write(book,{type:'array',bookType:'xlsx'}),sheetStyles);
}
w.crmWarehouseChekhovOrderXlsx=Object.freeze({build});
})(window);
