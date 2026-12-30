// Read the HS export locally. Only the original file and verified integer kopecks go to the branch RPC.
(function(w){
'use strict';
const months='января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
const clean=x=>String(x??'').replace(/\s+/g,' ').trim();
const check=ok=>{if(!ok)throw Error('ACT_IMPORT_INVALID')};
function one(rows){check(rows.length===1);return rows[0]}
function date([d,m,y]){
  const i=months.indexOf(m);
  const x=new Date(Date.UTC(+y,i,+d));
  check(i>=0&&x.getUTCMonth()===i&&x.getUTCDate()===+d);
  return x.toISOString().slice(0,10);
}
function cash(n){
  if(typeof n==='number'){
    const v=Math.round(n*100);
    check(Number.isSafeInteger(v)&&v>=0&&Math.abs(v-n*100)<0.0001);
    return v;
  }
  const v=clean(n).replaceAll(' ','').replace(',','.');
  if(!v||/^[—–-]$/.test(v))return 0;
  check(/^\d{1,13}(\.\d{1,2})?$/.test(v));
  return Math.round(Number(v)*100);
}
async function original(file){
  check(file.size>511&&file.size<=4194304);
  const bytes=new Uint8Array(await file.arrayBuffer());
  check([208,80].includes(bytes[0]));
  const book=w.XLSX.read(bytes,{type:'array',cellFormula:true,cellHTML:false,cellStyles:false,bookVBA:false,sheetRows:35001});
  const sheet=book.Sheets[one(book.SheetNames)];
  const range=w.XLSX.utils.decode_range(sheet['!fullref']||sheet['!ref']);
  check(range.e.r<35000&&range.e.c<80);
  const rows=w.XLSX.utils.sheet_to_json(sheet,{header:1,range:0,defval:null,raw:true});
  check(clean(rows[0][0]).toLowerCase().includes('акт сверки'));
  const line=one(rows.map(r=>clean(r[0])).filter(t=>t.startsWith('между ')));
  const dates=one(rows.slice(0,10).map(r=>clean(r[0]).toLowerCase().match(/в период с (\d{1,2}) ([а-я]+) (\d{4}) г?\.? по (\d{1,2}) ([а-я]+) (\d{4})/)).filter(Boolean));
  const start=date(dates.slice(1,4)),end=date(dates.slice(4,7));
  const footer=one(rows.filter(r=>[0,11].every(i=>clean(r[i]).includes('УНП'))));
  const [[,org,orgTax],[,name,tax]]=[0,11].map(i=>clean(footer[i]).match(/^(.+?),\s*УНП\s*(\d{9})\b/)||[]);
  check(orgTax&&tax&&orgTax!==tax&&start<=end&&line==='между '+org+' и '+name);
  check(rows.some(r=>clean(r[7])===org&&clean(r[13])===name));
  const currencies=new Set(rows.map(r=>clean(r[0]).match(/в валюте ([A-Z]{3})/)?.[1]).filter(Boolean));
  check(currencies.size===1&&currencies.has('BYN'));
  const totals=label=>{
    const row=one(rows.filter(r=>clean(r[1]).toLowerCase()===label));
    const [a,b,c,d]=[10,12,14,15].map(i=>cash(row[i]));
    check(a===d&&b===c);
    return [a,b];
  };
  const [a,b]=totals('сальдо начальное'), [debit,credit]=totals('обороты за период'),[d,c]=totals('сальдо конечное');
  check(a-b+debit-credit===d-c);
  return {start,end,orgTax,name,tax,debit,credit,balance:d-c,currency:'BYN'};
}
w.vtOriginal=original;
})(window);
