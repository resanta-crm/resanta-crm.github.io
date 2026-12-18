// The two detail parsers follow import_sales.py and triovist_import_core.py.
// Neither dataset may be replaced unless its 1C totals independently reconcile.
const fieldManagers = ['Руднев','Ачинович','Шкуран'];
const skip = new Set(['Контрагент','Номенклатура','Параметры:','Отбор:','Итого','Артикул']);
const months = 'январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь'.split(' ');
const triNames = new Set(['ооотриовист','триовистооо','триовист']);
const article = /^\d+(?:\/\d+){1,4}$/;
const triArticle = /^\d+(?:\/\d+){1,6}$/;
const text = v => String(v ?? '').trim();
const sku = v => { const s = text(v).replace(/^[\u0027’` ]+/,'').replace(/^артикул\s*:?\s*/i,'').trim(); return article.test(s) ? s : null; };
const isoDate = (d,m,y) => {
  const key = `${y}-${m}-${d}`;
  if (!Number.isFinite(Date.parse(key)) || new Date(key).toISOString().slice(0,10) !== key) throw Error('detail_period_invalid');
  return key;
};
const scaled = (v, factor) => Math.sign(v) * Math.round((Math.abs(v)+Number.EPSILON)*factor);
const amount = v => {
  if (v == null || v === '') return 0;
  const n = Number(String(v).trim().replace(/[\s\u00a0]/g,'').replace(',','.'));
  if (!Number.isFinite(n)) throw Error('detail_amount_invalid');
  return n;
};
const fieldAmount = v => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const sum = (rows,key) => rows.reduce((a,r)=>a+Number(r[key]||0),0);
const key = (client,manager) => JSON.stringify([client,manager]);
const sameTotal = (actual,expected,min,relative) => Math.abs(actual-expected)<=Math.max(min,Math.abs(expected)*relative);
const triovist = v => triNames.has(text(v).toLowerCase().replaceAll('ё','е').replace(/[^0-9a-zа-я]+/g,''));

// read-excel-file keeps worksheet row indices (including blank rows). Extract
// column A's explicit indentation from the unchanged OOXML cell style indexes.
function attr(tag,name) { return tag.match(new RegExp('(?:^|\\s)'+name+'="([^"]*)"'))?.[1]; }
export function worksheetIndent(styles, sheet) {
  const xfBlock=styles.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1];
  if (!xfBlock) throw Error('detail_styles_missing');
  const styleIndents=[...xfBlock.matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map(match=> {
    const alignment=match[0].match(/<alignment\b[^>]*>/)?.[0]||'';
    return Number(attr(alignment,'indent')||0);
  });
  const result=new Map();
  for(const match of sheet.matchAll(/<c\b[^>]*>/g)){
    const row=attr(match[0],'r')?.match(/^A(\d+)$/);
    if(!row)continue;
    const index=Number(attr(match[0],'s')||0);
    if(!Number.isInteger(index)||!Number.isFinite(styleIndents[index]))throw Error('detail_cell_style_invalid');
    result.set(Number(row[1])-1,styleIndents[index]);
  }
  return result;
}
function reportPeriod(rows){
  const pattern=/Период:\s*(\d{2})\.(\d{2})\.(\d{4})\s*[-–—]\s*(\d{2})\.(\d{2})\.(\d{4})/i;
  const match=rows.slice(0,12).flatMap(r=>r.slice(0,8)).map(v=>text(v).match(pattern)).find(Boolean);
  if(!match)throw Error('detail_period_missing');
  const [,d1,m1,y1,d2,m2,y2]=match;
  const month=isoDate(d1,m1,y1),end=isoDate(d2,m2,y2);
  if(d1!=='01'||month.slice(0,7)!==end.slice(0,7))throw Error('detail_period_invalid');
  return {month,end};
}
function managerColumns(rows){
  const managers=new Map();let header;
  rows.slice(0,14).forEach((row,i)=>row.forEach((v,j)=>{
    const manager=fieldManagers.find(m=>text(v).toLowerCase().includes(m.toLowerCase()));
    if(manager){managers.set(manager,{col:j});header=i;}
  }));
  if(managers.size!==fieldManagers.length)throw Error('detail_manager_missing');
  for(const info of managers.values()){
    for(const j of [info.col,info.col+1]){
      const label=text(rows[header+1]?.[j]).toLowerCase();
      if(label.startsWith('кол'))info.qty=j;
      if(label.startsWith('выруч'))info.revenue=j;
    }
    if(info.qty==null||info.revenue==null)throw Error('detail_manager_columns_missing');
  }
  return managers;
}
function triColumns(rows,month){
  const found=[];
  rows.slice(0,15).forEach((row,i)=>row.forEach((v,j)=>{
    const match=text(v).toLowerCase().replaceAll('ё','е').match(/^(\S+)\s+(\d{4})/);
    if(!match||months.indexOf(match[1])+1!==Number(month.slice(5,7))||match[2]!==month.slice(0,4))return;
    if(text(rows[i+1]?.[j]).toLowerCase().startsWith('кол')&&text(rows[i+1]?.[j+1]).toLowerCase().startsWith('выруч'))found.push({qty:j,revenue:j+1});
  }));
  const distinct=[...new Map(found.map(x=>[x.qty,x])).values()];
  if(distinct.length!==1)throw Error('detail_triovist_columns_missing');
  return distinct[0];
}
const productAt=(body,i,extract)=>i+1<body.length&&!extract(body[i].name)&&!!extract(body[i+1].name);
function headings(stack,level){
  const names=[...stack.entries()].filter(([indent])=>indent>level).sort(([a],[b])=>a-b).map(([,name])=>name);
  return {category:names[0]||'Без категории',subgroup:names.at(-1)||'Прочее'};
}
function pushHeading(stack,item){
  for(const k of stack.keys())if(k>=item.indent)stack.delete(k);
  stack.set(item.indent,item.name);
}
function parseField(rows,body,month,managers){
  const turnover=item=>[...managers.values()].some(c=>Math.abs(fieldAmount(rows[item.row][c.revenue])||0)>1e-9||Math.abs(fieldAmount(rows[item.row][c.qty])||0)>1e-9);
  const candidates=body.filter((item,i)=>!productAt(body,i,sku)&&!sku(item.name)&&turnover(item));
  if(!candidates.length)throw Error('detail_client_totals_missing');
  const level=Math.min(...candidates.map(i=>i.indent));
  let client=null;const stack=new Map(), headers=[], field=[];
  for(let i=0;i<body.length;i++){
    const item=body[i];if(sku(item.name))continue;
    if(productAt(body,i,sku)){
      if(!client)continue;
      for(const [manager_name,cols] of managers){
        const revenue=fieldAmount(rows[item.row][cols.revenue]);
        if(!revenue)continue;
        field.push({client_name:client,...headings(stack,level),product:item.name,sku:sku(body[i+1].name),month,qty:Math.trunc(fieldAmount(rows[item.row][cols.qty])||0),revenue,manager_name,client_id:null});
      }
    }else if(item.indent===level){client=item.name;stack.clear();if(turnover(item))headers.push(item);}
    else if(item.indent>level)pushHeading(stack,item);
  }
  if(!field.length||!headers.length)throw Error('detail_field_empty');
  const expected=new Map(),actual=new Map();
  for(const item of headers)for(const [mgr,c] of managers){const k=key(item.name,mgr);expected.set(k,(expected.get(k)||0)+(fieldAmount(rows[item.row][c.revenue])||0));}
  for(const row of field){const k=key(row.client_name,row.manager_name);actual.set(k,(actual.get(k)||0)+row.revenue);}
  for(const [k,v] of expected)if(!sameTotal(actual.get(k)||0,v,0.05,0.0005))throw Error('detail_client_total_mismatch');
  for(const [k,v] of actual)if(!sameTotal(v,expected.get(k)||0,0.05,0.0005))throw Error('detail_client_total_mismatch');
  const total=rows.filter(r=>text(r[0]).toLowerCase()==='итого');
  if(total.length!==1)throw Error('detail_report_total_missing');
  for(const [mgr,c] of managers){
    const exp=fieldAmount(total[0][c.revenue]);if(exp==null)throw Error('detail_report_total_missing');
    if(!sameTotal(sum(field.filter(r=>r.manager_name===mgr),'revenue'),exp,1,0.001))throw Error('detail_manager_total_mismatch');
  }
  return field;
}
function parseTriovist(rows,body,cols){
  const extract=v=>triArticle.test(v)?v:null;
  const level=Math.min(...body.map(i=>i.indent));
  let client=null,total=null;const stack=new Map(),tri=[];
  for(let i=0;i<body.length;i++){
    const item=body[i];if(extract(item.name))continue;
    if(productAt(body,i,extract)){
      if(!triovist(client))continue;
      const qty=scaled(amount(rows[item.row][cols.qty]),1000), revenue=scaled(amount(rows[item.row][cols.revenue]),100);
      if(!qty&&!revenue)continue;
      tri.push({...headings(stack,level),product:item.name,sku:body[i+1].name,qty:(qty/1000).toFixed(3),revenue:(revenue/100).toFixed(2)});
    }else if(item.indent<=level){client=item.name;stack.clear();if(triovist(client))total=item;}
    else pushHeading(stack,item);
  }
  if(!total||!tri.length)throw Error('detail_triovist_empty');
  const expectedQty=scaled(amount(rows[total.row][cols.qty]),1000),expectedRevenue=scaled(amount(rows[total.row][cols.revenue]),100);
  if(scaled(sum(tri,'qty'),1000)!==expectedQty||scaled(sum(tri,'revenue'),100)!==expectedRevenue)throw Error('detail_triovist_total_mismatch');
  return tri;
}
export function parseUnifiedRows(rows,indents){
  const {month,end}=reportPeriod(rows);
  const body=rows.flatMap((row,i)=>{const name=text(row[0]);return name&&!skip.has(name)?[{row:i,name,indent:indents.get(i)||0}]:[];});
  if(!body.length)throw Error('detail_body_empty');
  const field=parseField(rows,body,month,managerColumns(rows));
  const tri=parseTriovist(rows,body,triColumns(rows,month));
  return {month,end,field,tri,fieldQty:scaled(sum(field,'qty'),1000)/1000,fieldRevenue:scaled(sum(field,'revenue'),100)/100,triQty:scaled(sum(tri,'qty'),1000)/1000,triRevenue:scaled(sum(tri,'revenue'),100)/100};
}
