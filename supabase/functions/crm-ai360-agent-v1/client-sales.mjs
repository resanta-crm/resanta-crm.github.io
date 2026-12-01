import {norm,staffPermission,targetManagers} from './permissions.mjs';

const MONTHS=['январ','феврал','март','апрел','ма[йея]','июн','июл','август','сентябр','октябр','ноябр','декабр'];
const MONTH_LABEL=new Intl.DateTimeFormat('ru-RU',{month:'long',timeZone:'UTC'});
const DAY_LABEL=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'numeric',year:'numeric',timeZone:'UTC'});
const MONEY=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const LEGAL_FORM=/(?:^|\s)(?:ип|ооо|одо|чтуп|чтсуп|чуп|руп|оао|зао|уп)(?=\s|$)/giu;
const SALES=/(продаж|прода[еёиул]|выруч|оборот|отгруз|купил|закуп|покупк)/iu;
const RANK=/(топ|лучш[а-я]*|больш[а-я]*\s+(?:всего|всех)|сам[а-я]+\s+крупн[а-я]+|лидер|на первом месте|наибольш[а-я]+)/iu;
const CLIENT=/(клиент|контрагент|покупател|покупщик)/iu;
const FIELD_SCOPE=['network_director','branch_director','field_manager'];
const RPC='crm_sales_client_periods_v1';

function legalName(text){
 return norm(text).replace(LEGAL_FORM,' ').replace(/[«»"'.(),]/gu,' ').replace(/\s+/gu,' ').trim();
}

function clientName(q){
 const quoted=q.match(/[«"]([^»"]{2,110})[»"]/u);
 if(quoted)return legalName(quoted[1]);
 const legal=q.match(/(?:^|[\s,:])(?:ип|ооо|одо|чтуп|чтсуп|чуп|руп|оао|зао|уп)\s+([^?!;,]{2,110})/u);
 if(!legal)return '';
 return legalName(legal[1].split(/\s+(?:за|у|по|в|или|с|на|от)\s+/u)[0]);
}

function monthShift(month,delta){
 const [year,index]=month.split('-').map(Number);
 return new Date(Date.UTC(year,index-1+delta,1)).toISOString().slice(0,7);
}

function periodFor(q,today,priorMonth){
 const current=today.slice(0,7),last=monthShift(current,-1);
 const iso=q.match(/(?:^|[^\d])(20\d{2})[-.](0[1-9]|1[0-2])(?=$|[^\d])/u);
 const local=q.match(/(?:^|[^\d])(0[1-9]|1[0-2])\.(20\d{2})(?=$|[^\d])/u);
 const monthIndex=MONTHS.findIndex(stem=>new RegExp('(?:^|[^\\p{L}])'+stem+'[а-яь]*(?=$|[^\\p{L}])','iu').test(q));
 const year=q.match(/(?:^|\D)(20\d{2})(?=$|\D)/u)?.[1];
 if(/(?:вчера|сегодня|недел|квартал|полугоди|за\s+год|с\s+начала\s+года)/iu.test(q)
  ||/[\d]{1,2}[./][\d]{1,2}[./]\d{4}/u.test(q))return null;
 let month=last;
 if(iso)month=iso[1]+'-'+iso[2];
 else if(local)month=local[2]+'-'+local[1];
 else if(monthIndex>=0){
  const suffix='-'+String(monthIndex+1).padStart(2,'0');
  if(year)month=year+suffix;
  else if(/прошл[а-я]+\s+года/u.test(q))month=String(Number(current.slice(0,4))-1)+suffix;
  else month=(current.slice(0,4)+suffix>current?String(Number(current.slice(0,4))-1):current.slice(0,4))+suffix;
 }else if(/(?:эт[а-я]*|текущ[а-я]*)\s+месяц/u.test(q))month=current;
 else if(year)return null;
 else if(!/прошл[а-я]+\s+месяц/u.test(q)&&/^20\d{2}-(0[1-9]|1[0-2])$/u.test(priorMonth||''))month=priorMonth;
 if(month<='2023-01'||month>current)return null;
 return {month,from:month+'-01',to:month===current?today:
  new Date(Date.parse(monthShift(month,1)+'-01')-86400000).toISOString().slice(0,10)};
}

export function clientSalesRequest(question,memory,today){
 const q=norm(question).replace(/^лера[,!.\s]+/u,'');
 if(/^(?:(?:пожалуйста|давай|можешь)\s+){0,3}(?:созда|состав|постав|назнач|добав|заплан|напомн|подготов).{0,80}(?:задач|встреч|визит|отч[её]т)/iu.test(q))return null;
 if(/(?:\bsku\b|артикул|подгрупп|категори|по\s+товар|(?:в|сколько)\s+штук|по\s+количеству)/iu.test(q))return null;
 const client=clientName(q);
 const hasSales=SALES.test(q),ranking=RANK.test(q);
 if(ranking&&/(?:сниз|паден|просел|просад|вырос|рост|сравн)/iu.test(q))return null;
 const rank=ranking&&(CLIENT.test(q)||/кто\s+.{0,30}(?:купил|покупал)/iu.test(q));
 const followup=memory?.domain==='client_sales_rank'&&/^(?:а|и)\s+(?:за\s+|в\s+|у\s+|по\s+|топ|этот\s+месяц|прошлый\s+месяц)/iu.test(q);
 if(!(rank&&(hasSales||/топ|лучши[а-я]+\s+клиент/iu.test(q)))&&!(client&&hasSales)&&!followup)return null;
 const previous=followup&&!client&&memory?.subject==='client'?memory.client:'';
 const date=periodFor(q,today,followup?memory?.month:'');
 return {q,client:client||previous||'',date,
  priorManager:followup?memory?.manager||'':'',
  limit:Number(q.match(/(?:топ\s*[-–]?\s*|первые\s+)([2-5])(?:\D|$)/iu)?.[1]||1)};
}

function namedManagers(q,names){
 return names.filter(name=>{
  const first=norm(name).split(/[\s-]/u)[0];
  if(first.length<4||!/^[\p{L}]+$/u.test(first))return false;
  const stem=first.replace(/(?:ий|ый|ой|ая)$/u,'');
  const ending=stem===first?'(?:а|я|у|ю|ом|ем|ой|е|ым)?':'(?:ий|ый|ой|ая|ого|ому|ым|ую)?';
  return new RegExp('(?:^|[^\\p{L}])'+stem+ending+'(?=$|[^\\p{L}])','iu').test(q);
 });
}

function sameClient(label,client){
 const key=legalName(label);
 if(key===client||key.startsWith(client+' '))return true;
 const words=client.split(' ');
 return words.length===1&&client.length>=6&&client.endsWith('а')&&key.split(' ')[0]===client.slice(0,-1);
}

const answer=(text,memory,verified=false)=>({answer:text,answer_verified:verified,memory,
 ...(verified?{answer_source:'1c_field_sales'}:{})});

export async function readClientSales({caller,svc,principal,profile,request}){
 const {q,client,date,priorManager,limit}=request;
 const memory={domain:'client_sales_rank',manager:priorManager,client,subject:client?'client':'manager',month:date?.month||''};
 if(!FIELD_SCOPE.includes(principal.tier)||!principal.domains.includes('sales')){
  return answer('Для этого профиля доступны продажи по вашим категориям Триовиста. Уточни категорию и период для отчёта.',{});
 }
 if(!date)return answer('Укажи один месяц для отчёта по клиентам. Например, «за ноябрь 2026».',memory);
 const permission=principal.tier==='network_director'?null:staffPermission(principal.user_id,profile);
 let allowed=permission?targetManagers(permission,'sales'):null;
 if(permission===null&&principal.tier!=='network_director')return answer('Не удалось подтвердить права на отчёт продаж.',{});
 if(allowed===null){
  const directory=await svc.from('users').select('name').eq('role','manager').limit(100);
  if(directory.error)return answer('Не удалось проверить список менеджеров.',memory);
  allowed=[...new Set((directory.data||[]).map(row=>row.name).filter(Boolean))];
 }
 const managerText=client?q.replace(client,' '):q;
 const mentioned=namedManagers(managerText,allowed);
 const asksForManager=/(?:^|[\s,])у\s+(?!(?:клиент[а-я]*|меня|нас|них|всех)(?=$|[^\p{L}]))[а-я]+|(?:^|[\s,])(?:менеджер[а-я]*|сотрудник[а-я]*)\s+[а-я]+/iu.test(managerText);
 if(mentioned.length>1)return answer('Уточни одного менеджера для отчёта. Названы '+mentioned.join(' и ')+'.',memory);
 if(!mentioned.length&&asksForManager){
  return answer(principal.tier==='field_manager'
   ?'Для этого аккаунта доступна своя клиентская база. Могу проверить продажи по вашим клиентам.'
   :'Уточни фамилию менеджера с доступом к полевым продажам.',memory);
 }
 const manager=mentioned[0]||allowed.find(name=>norm(name)===norm(priorManager))
  ||(principal.tier==='field_manager'?profile.name:null);
 if(!manager&&principal.tier==='branch_director'){
  return answer('По какому менеджеру показать продажи? '+allowed.join(', ')+'.',memory);
 }
 memory.manager=manager||'';
 const search=client.split(' ')[0]||'';
 // Report and row-level access are the same as in the Sales section.
 const {data,error}=await caller.rpc(RPC,{
  p_from:date.from,p_to:date.to,p_previous_from:date.from,p_previous_to:date.to,
  p_manager:manager,p_client_key:null,p_search:search.length>=6&&search.endsWith('а')?search.slice(0,-1):search,p_offset:0
 });
 if(error||data?.version!=='sales.client.periods.1'||!Array.isArray(data.items)){
  return answer('Не удалось получить подтверждённый отчёт 1С по клиентам.',memory);
 }
 const month=MONTH_LABEL.format(new Date(date.from))+' '+date.month.slice(0,4);
 const period=date.to.slice(0,7)===date.month&&new Date(Date.parse(date.to)+86400000).toISOString().slice(0,7)===date.month
  ?month+' по '+DAY_LABEL.format(new Date(date.to)):month;
 const scoped=data.items.filter(row=>!manager||norm(row.manager_name)===norm(manager));
 const exact=client?scoped.filter(row=>legalName(row.client_name)===client):[];
 const matching=client?(exact.length?exact:scoped.filter(row=>sameClient(row.client_name,client))):scoped;
 if(client&&matching.length>1){
  return answer('Нашла несколько совпадений. Уточни полное название клиента. '+matching.slice(0,3).map(row=>row.client_name).join(', ')+'.',memory);
 }
 const verified=row=>row.current_revenue!==null&&row.current_revenue!==undefined&&Number.isFinite(Number(row.current_revenue));
 const rows=matching.filter(verified);
 if(!rows.length){
  const message=client?'За '+period+' подтверждённой суммы 1С по этому клиенту нет. Проверь название или месяц.':
   'За '+period+' в доступном отчёте 1С нет подтверждённых сумм по клиентам.';
  return answer(message,memory);
 }
 if(client){
  return answer(rows[0].client_name+' · '+period+' · полевые продажи '+MONEY.format(rows[0].current_revenue)+' BYN по данным 1С.',memory,true);
 }
 const leaders=rows.filter(row=>Number(row.current_revenue)>0).slice(0,limit);
 const scope=manager?' по клиентам менеджера «'+manager+'»':' в полевых продажах';
 if(!leaders.length)return answer('За '+period+scope+' нет клиентов с положительным оборотом по данным 1С.',memory,true);
 const list=leaders.map(row=>row.client_name+' · '+MONEY.format(row.current_revenue)+' BYN').join('\n');
 return answer((limit===1?'Первое место по обороту':'Лидеры по обороту')+scope+' за '+period+'.\n'+list+'\nИсточник 1С.',memory,true);
}
