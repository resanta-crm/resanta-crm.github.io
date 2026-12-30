// Reconciliation · Vitebsk. Every request is checked again by the branch RPC.
(function (w,d) {
'use strict';
const h = value => String(value ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const day = value => value ? value.slice(0,10).split('-').reverse().join('.') : '—';
const localDate = () => new Date(Date.now()+10800000).toISOString().slice(0,10);
let today = localDate();
const shift = (date,n) => new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7)-1+n,1)).toISOString().slice(0,10);
const money = v => (Number(v)/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const roles = {df:'ДФ',om:'ОМ',mpp:'МПП',dfs:'ДФС'};
const button = (cmd,label,id='',cls='') => '<button type="button" class="'+cls+'" data-do="'+cmd+'" data-id="'+h(id)+'">'+h(label)+'</button>';
const options = (pairs,sel) => pairs.map(([key,label])=>'<option value="'+h(key)+'" '+(key===sel?'selected':'')+'>'+h(label)+'</option>').join('');
const period = x => day(x.start)+' – '+day(x.end);
const wrap=d.getElementById('vt-recon');
const app=d.getElementById('app');
const onPage=()=>app?.dataset.activePage==='acts' && wrap.isConnected;
const asset=w.vtPanelAssets;
const actor = () => {try{return currentUser?.id && currentUser.id===currentProfile?.id ? currentUser.id : ''}catch{return ''}};
let owner='', seq=0, data, selected, tab, month, page, filters, busy=false;
let cards=[], docs=[], byGroup, staff, admin, office, reminders;
function allowed(){return owner && actor()===owner}
async function rpc(action,payload={}){
  const before=actor();
  if(!before)throw Error('Сначала войдите в CRM');
  const {error,data:response}=await db.rpc('crm_vt_acts_v1',{action,payload});
  if(before!==actor())throw Error('Сеанс изменился');
  if(error)throw Error(error.message);
  return response;
}
function reset(){
  ++seq;
  owner='';
  wrap.replaceChildren();
  data=null;cards=[];docs=[];byGroup=null;staff=null;selected=null;
  managerName='';reminders=null;
}
let managerName='',single=false,chosenRange=false;
const names=id=>staff.get(id)?.name||'—';
function isDue(x){
  const q=(+month.slice(5,7)-1)%3;
  return q===2 && [shift(month,-2),shift(month,-1)].includes(x.start) &&
    x.end===new Date(Date.parse(shift(x.start,1))-86400000).toISOString().slice(0,10);
}
function periods(){
  const keys=new Map();
  const year=+today.slice(0,4);
  for(let y=year;y>=year-2;y--){
    const start=y+'-01-01';
    keys.set(start+'|'+y+'-12-31','Весь '+y+' год');
    for(let i=3;i>=0;i--){
      const end=new Date(Date.parse(shift(start,3*i+3))-86400000).toISOString().slice(0,10);
      keys.set(shift(start,3*i)+'|'+end,(i+1)+' квартал '+y);
    }
    for(let i=11;i>=0;i--){
      const end=new Date(Date.parse(shift(start,i+1))-86400000).toISOString().slice(0,10);
      keys.set(shift(start,i)+'|'+end,monthName(shift(start,i)));
    }
  }
  for(const key of availableRanges())if(!keys.has(key))keys.set(key,key.split('|').map(day).join(' – '));
  return [...keys];
}
function availableRanges(){
  return Array.from(new Set(data.docs.filter(x=>!x.test&&x.version===1&&x.end<shift(month,1))
    .map(x=>x.start+'|'+x.end))).sort((a,b)=>b.slice(-10).localeCompare(a.slice(-10))||a.localeCompare(b));
}
function expected(){
  if(chosenRange)return [chosenRange.split('|')];
  const m=+month.slice(5,7);
  const closed=new Date(Date.parse(month)-86400000).toISOString().slice(0,10);
  if(m===1)return [[shift(month,-12),closed]];
  if(m%3===1)return [[shift(month,-3),closed]];
  if(m%3===0)return [[shift(month,-2),new Date(Date.parse(shift(month,-1))-86400000).toISOString().slice(0,10)],[shift(month,-1),closed]];
  return [[shift(month,-1),closed]];
}
const states=['Нет акта','Ждём подпись','Расхождение','Закрыто','Нужна сумма из 1С'];
function stage(due,absent){
  if(due.some(x=>x.proof && x.difference!==0))return states[2];
  if(due.some(x=>x.pending))return states[4];
  if(absent.length)return states[0];
  return due.some(x=>!x.proof)?states[1]:states[3];
}
const monthName=dt=>new Date(dt).toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});
const ranges=()=>expected().map(([a,b])=>day(a)+' – '+day(b)).join(', ');
function task(c){
  if(c.progress===states[2])return 'Сверить суммы с клиентом';
  if(c.progress===states[4])return 'Добавить оригинал 1С';
  if(c.absent.length)return 'Прикрепить фото или оригинал';
  if(c.progress===states[3])return 'Сверка завершена';
  return c.due.some(x=>!x.proof&&!x.contact)?'Скачать и передать клиенту':'Загрузить подписанный акт';
}
function priority(c){
  if(c.overdue>0)return 'Просроченная задолженность · '+money(c.overdue*100)+' BYN';
  if(c.debt>0)return 'Долг по последнему акту · '+money(c.debt*100)+' BYN';
  return 'Без просроченной задолженности';
}
function guidance(c){
  if(c.progress===states[2])return 'Откройте подписанный акт, проверьте сальдо и запросите исправленный экземпляр.';
  if(c.progress===states[4])return 'Фото сохранено. Загрузите оригинал 1С за тот же период для сравнения.';
  if(c.absent.length)return 'Можно сразу прикрепить подписанный акт. CRM прочитает сумму и дождётся оригинала 1С.';
  if(c.progress===states[3])return 'Подписанный акт сохранён. История и файлы доступны ниже.';
  return 'Скачайте акт и передайте его клиенту. Отметьте контакт, затем загрузите подписанный скан или фото и проверьте сальдо.';
}
const titles={'Контроль':'Клиенты','Сводка':'Сводка','План':'План / факт','Документы':'История актов','ЦО':'Реестр для центрального офиса'};
function help(){
  const q=wrap.querySelector('#va-help');
  q.hidden=!q.hidden;
  if(q.hidden)return;
  q.innerHTML='<p><b>Кто входит в список.</b> В список входит каждое юрлицо с продажей хотя бы раз. В первую очередь — просроченный долг, затем крупный долг и клиенты с наличными расчётами. Способ оплаты влияет только на очерёдность.</p>'+
    '<p><b>Как провести сверку.</b> Нажмите «Прикрепить акт» напротив клиента. Загрузите фото подписанного акта и выгрузку XLS или XLSX из 1С за тот же период в любом порядке. CRM распознает конечное сальдо и сравнит его с оригиналом. Проверьте клиента, даты и подпись. При расхождении запросите исправленный экземпляр.</p>'+
    '<p><b>Период.</b> Выбран месяц работы. В январе сверяем предыдущий год, в апреле — первый квартал. В конце квартала сверяем первые два месяца. Календарь в плане показывает сроки по сотрудникам. Реестр для центрального офиса собирается по дате получения подписанных актов.</p>';
}
function prepare(){
  staff=new Map(data.staff.map(a=>[a.id,a]));
  admin=['df','dfs'].includes(data.role);
  office=admin||data.role==='om';
  byGroup=new Map();
  docs=data.docs;
  for(const x of docs){
    if(!byGroup.has(x.group))byGroup.set(x.group,[]);
    byGroup.get(x.group).push(x);
  }
  const wanted=expected();
  cards=data.cards.map(c=>{
    const all=byGroup.get(c.group)||[];
    const real=all.filter(x=>!x.test && x.version===1);
    const latest=real[0];
    const missing=real.some(x=>isDue(x)&&(!x.proof||x.difference!==0));
    const late=!c.covered && c.deadline && c.deadline<today;
    const state=real.some(x=>x.proof&&x.difference!==0)?'Расхождение':c.covered?'Подписано':late?'Просрочено':!latest?'Нет акта':latest.proof?'Есть подписанный':latest.contact?'На подписи':'Получен';

    const absent=wanted.filter(([start,end])=>!real.some(x=>x.start===start && x.end===end));
    const due=real.filter(x=>wanted.some(([a,b])=>x.start===a&&x.end===b));
    const progress=stage(due,absent);
    return {...c,all,real,latest,missing,late,state,absent,progress,due};
  });
}
function fail(err){
  const messages={ACT_OFFICE:'УНП ещё не подтверждён. Передайте оригинал офис-менеджеру или директору.',ACT_PERIOD:'Проверьте даты акта.',ACT_FORMAT:'Выберите оригинальный акт сверки 1С в BYN с УНП и итогами обеих сторон.',ACT_SCOPE:'Нет доступа к клиенту.',ACT_WRONG_PERIOD:'Период в файле отличается от выбранного.',ACT_IMPORT_INVALID:'Проверьте организацию, валюту и формат акта.',ACT_REGISTRY_INVALID:'Проверьте дубли, реквизиты и суммы. Заново откройте реестр.',ACT_READING:'Загрузите чёткое фото и подтвердите реквизиты. Суммы считываются автоматически.',ACT_AMOUNT:'Сумму нужно распознать с фото. Загрузите чёткий скан и повторите проверку.',ACT_FILE_SIZE:'Выберите файл до 4 МБ.',ACT_FILE_TYPE:'Используйте PDF, PNG или JPEG.',ACT_CONTACT:'Проверьте дату и способ связи.',ACT_CONFIRM:'Проверьте подтверждение, порядок дат и месяц получения.',
    ACT_ALREADY_CLOSED:'Документ уже закрыт или обновлён. Обновите список.',ACT_PLAN_FIXED:'План уже сформирован. Измените норму со следующего месяца.',
    ACT_PDF_PHOTO:'Нужен PDF, JPG или PNG.',ACT_DUPLICATE_SIGNED:'Файл уже использован для другого акта.',
    ACT_LIMIT:'Укажите будущий месяц и нормы от 0 до 1000.',ACT_CONFLICT:'УНП уже связан с другой карточкой.'};
  const key=Object.keys(messages).find(k=>String(err.message).includes(k));
  const el=wrap.querySelector('[role=alert]');
  if(el)el.textContent=messages[key]||'Действие не выполнено. Проверьте доступ, даты и формат документа.';
}
async function load(id){
  const run=++seq;
  if(!onPage())return;
  wrap.innerHTML='<header><strong>Акты сверки</strong>'+'</header><p role="alert"></p><main>Загрузка…</main>';
  try{
    today=localDate();
    const result=await rpc(id?'card':'list',{month,client:id||null});
    if(id&&result.docs.some(x=>x.proof&&!x.pending))await asset('315-act-reading.js');
    if(run!==seq||!onPage()||!allowed())return;
    if(result.me!==owner)throw Error('Сеанс изменился');
    data=result; month=data.month;single=!!id;
    if(chosenRange && !periods().some(([k])=>k===chosenRange)&&!id)chosenRange='';
    if(!id&&!reminders&&chosenRange===null&&!data.docs.some(x=>!x.test&&x.version===1&&expected().some(([a,b])=>x.start===a&&x.end===b))){
      chosenRange=availableRanges().find(r=>r.slice(-10).startsWith(month.slice(0,7)))||'';
    }
    prepare();selected=id?cards.find(c=>c.cards.includes(id)):null;
    if(id&&!selected)throw Error('Клиент недоступен');
    render();
  }catch(e){if(run===seq&&onPage()){
    const main=wrap.querySelector('main');
    if(main)main.innerHTML=button('refresh','Повторить');
    fail(e);
  }}
}
function start(id,ids,rep=''){
  owner=actor();
  if(!allowed())return;
  today=localDate();
  managerName=rep;
  chosenRange=null;
  month=today.slice(0,7)+'-01'; page=0;
  reminders=ids;
  filters={text:'',status:ids?'Квартал':'',employee:'',day:''};
  tab='Контроль';
  return load(id);
}
w.vtPanel={reset,open:start};
new MutationObserver(()=>{
  if(!onPage())++seq;
}).observe(app,{attributes:true,attributeFilter:['data-active-page']});
function render(){
  const tabs=['Контроль','Сводка','План','Документы'];
  if(office)tabs.push('ЦО');

  wrap.innerHTML='<header><div><strong>Акты сверки</strong></div>'+
    '<label>Месяц работы <input aria-label="Месяц работы" type="month" value="'+month.slice(0,7)+'"></label>'+
    '<label>Период сверки <select id="va-range">'+options([['','По графику'],...periods()],chosenRange)+'</select></label>'+
    (!selected?button('upload','Загрузить акт','','primary'):'')+button('refresh','Обновить')+button('help','Справка')+'</header><div id="va-help" class="va-box" hidden></div><p role="alert"></p><main></main>';
  const main=wrap.querySelector('main');
  if(selected){main.innerHTML=detail(selected);return}
  main.innerHTML='<nav>'+tabs.map(t=>button('tab',titles[t],t,t===tab?'primary':'')).join('')+'</nav><section id="vt-work"></section>';
  work();
}
function work(){
  const target=wrap.querySelector('#vt-work');
  if(tab==='План'){
    target.innerHTML=plan()+'<h3>Сроки по дням</h3><div class="va-line"><label>Ответственный <select id="va-person">'+options([['','Все сотрудники'],...data.staff.map(p=>[p.id,p.name])],filters.employee)+'</select></label></div><div id="va-list"></div>';
    list();return;
  }
  if(tab==='ЦО'){
    asset('316-act-register.js').then(()=>{
      if(target.isConnected&&allowed()&&tab==='ЦО')return w.ActRegistry.preview(target,month,rpc,button);
    }).catch(fail);return;
  }

  const scoped=cards.filter(c=>inManager(c)&&(!reminders||c.cards.some(id=>reminders.includes(id))));
  const recent=scoped.filter(c=>c.covered).length;
  const total=scoped.length;
  const filtersHtml='<div class="va-line va-filters"><input id="va-search" type="search" aria-label="Поиск контрагента" placeholder="Клиент, код или УНП" value="'+h(filters.text)+'">'+
  '<select id="va-manager" aria-label="Менеджер">'+options([['','Все менеджеры'],['unassigned','Не разобрано'],...Array.from(new Set(cards.map(c=>c.manager).filter(m=>m&&m!=='Не разобрано').concat(managerName&&managerName!=='unassigned'?[managerName]:[]))).sort().map(m=>[m,m])],managerName)+'</select>'+
  '<select id="va-person" aria-label="Кто проводит сверку">'+options([['','Все ответственные'],...data.staff.map(p=>[p.id,p.name])],filters.employee)+'</select>'+
  '<select id="va-status" aria-label="Статус">'+options([['','Все статусы'],...states.map(s=>[s,s]),['Не закрыто','Не закрыто'],['План','Назначен по плану'],['Просрочено','Просрочен срок сверки'],['ПДЗ','Есть просроченный долг'],['Давно без сверки','Давно без сверки']],filters.status)+'</select>'+
    button('reset','Сбросить')+'</div>';
  if(tab==='Сводка'){target.innerHTML=rollup(scoped);return}
  if(tab==='Контроль'){
    const stats=states.map(key=>[key,scoped.filter(c=>c.progress===key).length,key]);

    target.innerHTML='<div class="va-line va-period"><b>Период сверки · '+ranges()+'</b>'+
      '</div>'+
      '<section class="va-stats">'+stats.map(([label,num,key])=>'<button type="button" aria-pressed="'+(filters.status===key)+'" data-do="filter" data-id="'+key+'">'+label+'<strong>'+num+'</strong></button>').join('')+'</section>'+
      '<div class="va-coverage"><span><b>'+total+'</b> контрагентов с продажами за всё время</span>'+
      '<span>Сверено за квартал · '+recent+' из '+total+'</span><progress aria-label="Охват за квартал" max="'+(total||1)+'" value="'+recent+'"></progress></div>'+

      filtersHtml+'<div id="va-list"></div>';
  }else{
    target.innerHTML='<div class="va-line"><b>Акты за выбранный период и подписанные за месяц</b></div>'+filtersHtml+'<div id="va-list"></div>';
  }
  list();
}
function inManager(c){
  if(managerName==='unassigned')return !c.manager||c.manager==='Не разобрано';
  return !managerName||c.manager===managerName;
}
function applies(c){
  if(tab!=='План' && !inManager(c))return false;
  if(reminders&&!c.cards.some(id=>reminders.includes(id)))return false;
  const q=filters.text.toLowerCase().trim();
  if(q && ![c.name,c.tax,c.code,c.client,c.manager,...c.all.map(x=>x.name)].join(' ').toLowerCase().includes(q))return false;
  const u=filters.employee;
  if(u&&!((c.employee?c.employee===u:c.manager===names(u))||c.all.some(x=>x.employee===u)))return false;
  if(filters.day && c.deadline!==filters.day)return false;
  if(tab==='План'&&(!c.employee||(filters.employee&&c.employee!==filters.employee)))return false;
  if(states.includes(filters.status))return c.progress===filters.status;
  const test={'Не закрыто':c.progress!==states[3],'План':!!c.employee,'Просрочено':c.late,'ПДЗ':c.overdue>0,
    'Давно без сверки':!c.last||c.last<shift(month,-3),'Квартал':c.missing};
  return !filters.status || !!test[filters.status];
}
function comparison(c,x){
  const doc=x||c.due.find(t=>t.pending)||c.due.find(t=>t.proof&&t.difference!==0)||c.due[0];
  if(!doc)return '<span class="va-balances">—</span>';
  const v=n=>n==null?'—':money(n);
  return '<span class="va-balances"><span>1С <b>'+v(doc.balance)+'</b></span><span>Клиент <b>'+v(doc.amount)+'</b></span>'+
    (doc.difference!=null?'<small class="'+(doc.difference===0?'va-match':'va-dispute')+'">Разница '+v(doc.difference)+'</small>':'')+
    (c.due.length>1&&!x?'<small>'+period(doc)+'</small>':'')+'</span>';
}
function list(){
  const visible=cards.filter(applies);
  const el=wrap.querySelector('#va-list');
  let extra='';
  if(tab==='План')extra=calendar();
  const lines=tab==='Документы'?visible.flatMap(c=>c.all.filter(x=>
    expected().some(([a,b])=>x.start===a&&x.end===b) ||
    x.end>=month && x.end<shift(month,1) || x.received?.startsWith(month.slice(0,7))
  ).map(x=>[c,x])):visible.map(c=>[c,null]);
  page=Math.max(0,Math.min(page,Math.ceil(lines.length/35)-1));
  el.innerHTML=extra+'<div class="va-line"><b>Найдено · '+lines.length+'</b>'+
    (lines.length>35?button('prev','←')+(page+1)+' / '+Math.ceil(lines.length/35)+button('next','→'):'')+'</div>'+
    (!lines.length?'<p class="va-box">По выбранным условиям записей нет.</p>':'')+
    (lines.length?'<div class="va-columns'+(tab==='План'?'':' va-wide')+'"><b>Контрагент и менеджер</b><b>'+(tab==='Документы'?'Период акта':'Следующее действие')+'</b><b>Ответственный и срок</b>'+(tab==='План'?'':'<b>Сальдо, BYN</b>')+'<b>Статус</b></div>':'')+
    lines.slice(page*35,page*35+35).map(([c,x])=>'<div class="va-direct"><button type="button" class="va-item'+(tab==='План'?'':' va-wide')+'" data-do="card" data-id="'+c.id+'"><span><b>'+h(x?.name||c.name)+'</b><small>'+h(c.manager||'Менеджер не назначен')+' · '+h(c.tax||c.code||'')+(c.cards.length>1?' · Точек '+c.cards.length:'')+'</small></span><span>'+
      (x?period(x):h(task(c)))+'<small>'+(x?h(x.who||x.performer||''):c.overdue>0?'Просроченный долг · '+money(c.overdue*100)+' BYN':'')+'</small></span><span>'+
      h(c.employee?names(c.employee):c.manager||'Не назначен')+'<small>'+(x?day(x.received):c.deadline?(c.late?'Просрочено · ':'До ')+day(c.deadline):'Срок не назначен')+'</small></span>'+
      (tab==='План'?'':comparison(c,x))+
      '<span class="'+(x?'':'va-stage-'+states.indexOf(c.progress))+'">'+(x?status(x):c.progress)+'</span></button>'+
      (x?.proof&&x.difference===0?'':button('attach',(x?.pending||(!x&&c.progress===states[4]))?'Добавить 1С':'Прикрепить акт',c.id,'va-attach'))+'</div>').join('');
}
function rollup(scope){
  const done=scope.filter(x=>x.progress===states[3]).length;
  const differences=scope.filter(x=>x.progress===states[2]).length;
  const waiting=scope.filter(x=>x.progress===states[1]).length;
  const totalLine=[['Клиентов',scope.length,''],...states.map(key=>[key,scope.filter(c=>c.progress===key).length,key])];
  const tiles='<div class="va-stats va-overview">'+totalLine.map(([label,count,key])=>'<button type="button" data-do="drill" data-rep="'+h(managerName)+'" data-id="'+h(key)+'">'+label+'<strong>'+count+'</strong></button>').join('')+'</div>';

  const groups=new Map();
  for(const c of scope){
    const rep=c.manager||'Не разобрано';
    if(!groups.has(rep))groups.set(rep,[]);
    groups.get(rep).push(c);
  }
  const drill=(rep,key,value)=>'<button type="button" class="va-number" data-do="drill" data-rep="'+h(rep)+'" data-id="'+h(key)+'">'+h(value)+'</button>';
  function row(rep,rows,totals=false){
    const count=k=>rows.filter(c=>c.progress===k).length;
    const done=count(states[3]);
    const deltas=rows.flatMap(c=>c.due.filter(x=>x.proof&&Number.isSafeInteger(x.difference)&&x.difference!==0));
    const sum=deltas.reduce((n,x)=>n+BigInt(Math.abs(x.difference)),0n);
    const amount=(sum/100n).toLocaleString('ru-RU')+','+String(sum%100n).padStart(2,'0');
    return '<tr><th scope="row">'+(totals?'Итого':drill(rep,'',rep==='unassigned'?'Не разобрано':rep))+'</th><td>'+drill(rep,'',rows.length)+'</td>'+
      [0,4,1,2,3].map(i=>'<td class="va-k'+i+'">'+drill(rep,states[i],count(states[i]))+'</td>').join('')+
      '<td>'+drill(rep,'Не закрыто',rows.length-done)+'</td><td>'+drill(rep,'Просрочено',rows.filter(c=>c.late).length)+'</td>'+
      '<td>'+amount+'</td><td>'+ (rows.length?Math.round(done/rows.length*100)+' %':'—')+'</td></tr>';
  }
  return tiles+'<section class="va-box"><div class="va-line"><h3>Сводка по менеджерам</h3>'+
    (managerName?button('scope','Все менеджеры'):'')+button('summary-export','Скачать CSV')+'</div>'+
    '<p>'+h(data.branch)+' · '+ranges()+'</p>'+
    '<div class="va-grid"><table class="va-summary"><thead><tr><th>Менеджер</th><th>Клиентов</th><th>Нет акта</th><th>Нужна сумма из 1С</th><th>Ждём подпись</th><th>Расхождения</th><th>Закрыто</th><th>Осталось</th><th>Просрочено</th><th>Расхождения, BYN</th><th>Охват</th></tr></thead><tbody>'+
    [...groups].sort(([a],[b])=>a.localeCompare(b,'ru')).map(([name,ch])=>row(name==='Не разобрано'?'unassigned':name,ch)).join('')+
    '</tbody><tfoot>'+row(managerName,scope,true)+'</tfoot></table></div>'+
    '<small>Нажмите на число, чтобы открыть клиентов. По каждому клиенту учитывается последняя версия за нужный период. Сумма расхождений — по модулю, без взаимозачёта. Просрочка по плану может пересекаться с другими статусами.</small></section>'+

    (managerName?'<p>Личный план за месяц показан для всего филиала на вкладке «План / факт».</p>':'<div class="va-box"><h3>План и факт по сотрудникам</h3>'+plan().split('<form')[0]+'</div>');
}
function exportSummary(){
  const table=wrap.querySelector('.va-summary');
  if(!table||!allowed())return;
  const quote=v=>'"'+(/^[=+@\-\s]/.test(v)?"'":"")+v.replaceAll('"','""')+'"';
  const lines=Array.from(table.rows,r=>[data.branch,ranges(),...Array.from(r.cells,x=>x.textContent)]);
  lines[0][0]='Филиал';lines[0][1]='Период';
  const csv=lines.map(r=>r.map(quote).join(';')).join('\r\n');
  save(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}),'Сводка_сверок_'+month.slice(0,7)+'.csv');
}

function plan(){
  const personal=data.staff.filter(a=>a.kind!=='dfs')
  const target=personal.reduce((s,p)=>s+(p.target||0),0)
  const fact=personal.reduce((s,p)=>s+p.fact,0)
  const assigned=cards.filter(c=>c.employee)
  const covered=cards.filter(c=>c.covered).length
  const team=personal.filter(a=>a.kind==='mpp')
  const annual=month.slice(5,7)==='01'
  const quota=data.norms.df+data.norms.om*data.staff.filter(a=>a.kind==='om').length
  const people=employee=>'<button class="va-matchlink" type="button" data-do="person" data-id="'+employee.id+'">'+h(employee.name)+'</button>'
  const row=a=>{
    const pct=a.target?Math.round(a.fact/a.target*100):0
    const late=assigned.filter(c=>c.employee===a.id&&c.late).length
    return '<tr><td>'+people(a)+'</td><td>'+roles[a.kind]+'</td><td>'+(a.target??'—')+'</td><td>'+a.fact+'</td><td>'+
      (a.target?'<div class="va-dose"><progress aria-label="Выполнение плана" max="'+a.target+'" value="'+a.fact+'"></progress><b>'+pct+' %</b></div>':'—')+'</td><td class="'+(late?'va-hot':'')+'">'+late+'</td></tr>'
  }
  return '<div class="va-stats">'+[['Назначено',assigned.length],['Подписано лично',fact],['Осталось по плану',Math.max(0,target-fact)],['Просрочено',assigned.filter(c=>c.late).length]].map(([label,num])=>'<div class="va-box">'+label+'<strong>'+num+'</strong></div>').join('')+'</div>'+
    '<h3>Выполнение за месяц</h3><div class="va-grid"><table><thead><tr><th>Сотрудник</th><th>Роль</th><th>План</th><th>Факт</th><th>Выполнение</th><th>Просрочено</th></tr></thead><tbody>'+
    personal.sort((a,b)=>['df','om','mpp'].indexOf(a.kind)-['df','om','mpp'].indexOf(b.kind)||a.name.localeCompare(b.name)).map(row).join('')+'</tbody></table></div>'+
    (office?'<p>Охват квартала · '+covered+' из '+cards.length+' · Осталось '+(cards.length-covered)+'<progress aria-label="Сверено" max="'+(cards.length||1)+'" value="'+covered+'"></progress></p>':'')+
    (admin?'<form id="va-norms"><div class="va-line"><b>Нормативы на месяц</b>'+['df','om'].map(k=>'<label>'+roles[k]+' <input required name="'+k+'" type="number" min="0" max="1000" value="'+data.norms[k]+'"></label>').join('')+
    '<button>Сохранить</button></div><small>Зафиксированный план доступен для просмотра. Измените нормы, выбрав будущий месяц.</small></form>':'')
}
function calendar(){
  const days=new Date(Date.parse(shift(month,1))-86400000).getUTCDate()
  const offset=(new Date(month).getUTCDay()+6)%7
  const dates=Array.from({length:days},(_,i)=>month.slice(0,8)+String(i+1).padStart(2,'0'))
  const range=cards.filter(c=>c.employee&&(!filters.employee||c.employee===filters.employee))
  const overdue=range.filter(c=>c.late).length
  const ready=range.filter(c=>c.covered).length
  const summary='<div class="va-line va-meters"><b>По сроку · '+range.length+'</b><span class="va-pass">Завершено '+ready+'</span><span class="va-hot">Просрочено '+overdue+'</span><span>В работе '+(range.length-overdue-ready)+'</span></div>'
  return summary+'<div class="va-month">'+['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(x=>'<small>'+x+'</small>').join('')+
    '<i></i>'.repeat(offset)+dates.map(dt=>{
      const a=range.filter(c=>c.deadline===dt)
      const late=a.filter(c=>c.late).length
      const ok=a.filter(c=>c.covered).length
      return '<button type="button" class="'+(filters.day===dt?'primary':late?'va-past':a.length&&a.length===ok?'va-done':'')+'" data-do="day" data-id="'+dt+'">'+
       '<b>'+dt.slice(8)+'</b><span>'+(a.length?ok+' из '+a.length:'')+'</span></button>'
    }).join('')+'</div>'
}

function resultLine(x){
  if(!x.proof)return '';
  const label=x.difference===0?'Совпадает':x.difference==null?'Проверить':'Расхождение';
  const info=x.recognition==='ocr'?'Распознано и проверено':x.recognition==='corrected'?'Исправлено вручную':'Проверено вручную';
  const rows=(x.previous||[]).map(old=>button('previous','Предыдущий скан · '+day(old.received)+' · '+money(old.difference),old.sha)).join('');
  return '<p class="'+(x.difference===0?'va-match':'va-dispute')+'"><b>'+label+'</b> · По данным клиента '+w.crmActScan.money(x.amount)+' · Разница '+w.crmActScan.money(x.difference)+'</p>'+
    '<small>'+info+(x.page?' · стр. '+x.page:'')+(x.read!=null?' · На скане прочитано '+w.crmActScan.money(x.read):'')+'</small>'+rows;
}
function status(x){if(x.pending)return states[4];return (x.test?'Тест · ':'')+(x.version>1?'Архив':x.proof&&x.difference!==0?'Расхождение':x.proof?'Подписано':x.contact?'На подписи':'Получен')}
async function attach(id){
  const card=cards.find(c=>c.id===id);
  if(!card)return;
  await Promise.all([asset('315-act-reading.js'),asset('318-act-original.js')]);
  if(!allowed()||!onPage()||!cards.includes(card))return;
  wrap.querySelector('#va-direct')?.remove();
  const panel=d.createElement('section');
  panel.className='va-box';panel.id='va-direct';
  const base=card.due.find(x=>x.pending)||card.due.find(x=>!x.proof||x.difference!==0);
  const [a,b]=base?[base.start,base.end]:card.absent[0]||expected()[0];
  panel.innerHTML='<div class="va-line"><h3>'+h(card.name)+'</h3>'+button('cancel-file','Закрыть')+'</div>'+
    '<div class="va-line"><label>Документ <select id="va-kind">'+options([['photo','Подписанный акт · фото или PDF'],['original','Оригинал 1С · XLS / XLSX']],base?.pending?'original':'photo')+'</select></label>'+
    '<label>Период с <input type="date" id="va-a" value="'+a+'" max="'+today+'"></label><label>по <input type="date" id="va-b" value="'+b+'" max="'+today+'"></label></div><div id="va-attach-form"></div>';
  const anchor=[...wrap.querySelectorAll('.va-direct')].find(row=>row.querySelector('button').dataset.id===id);
  if(anchor)anchor.after(panel);else wrap.querySelector('main').prepend(panel);
  const by=key=>panel.querySelector('#va-'+key);
  const refresh=()=>{
    const first=by('a').value,last=by('b').value, slot=by('attach-form');
    const doc=card.real.find(x=>x.start===first&&x.end===last);
    if(!first||!last||last<first||last>today){slot.textContent='Выберите завершённый период сверки.';return}
    const kind=by('kind').value;
    if(doc?.proof&&doc.difference===0){slot.textContent='За этот период акт уже закрыт.';return}
    if(kind==='original'&&doc&&!doc.pending){slot.textContent='Оригинал уже есть. Выберите подписанный акт.';return}
    slot.innerHTML='<form data-intake="'+kind+'" class="va-box"><input type="hidden" name="client" value="'+h(id)+'"><input type="hidden" name="start" value="'+first+'"><input type="hidden" name="end" value="'+last+'"></form>';
    const form=slot.firstChild;
    if(kind==='original'&&!office&&!card.tax){slot.textContent='УНП ещё не подтверждён. Прикрепите фото. Первый оригинал добавит офис-менеджер или директор.';return}
    if(kind==='original'){
      form.insertAdjacentHTML('beforeend','<label>Выгрузка акта из 1С <input name="xls" type="file" accept=".xls,.xlsx" required></label><p role="status">CRM сверит период, УНП и итоговые строки.</p><label><input type="checkbox" required name="confirmed" value="yes"> Проверил организацию, УНП, клиента и период в оригинале 1С</label><p><button class="primary" disabled>Сохранить оригинал и сверить</button></p>');
      const input=form.elements.xls, hint=form.querySelector('p'), saveBtn=form.querySelector('button');
      input.onchange=async()=>{
        saveBtn.disabled=true;form.elements.confirmed.checked=false;
        const file=input.files[0];if(!file)return;
        hint.textContent='Читаем оригинал…';
        try{
          await asset('recon-local/xlsx.full.min.js');
          const parsed=await w.vtOriginal(file);
          if(!form.isConnected||file!==input.files[0])return;
          if(parsed.start!==first||parsed.end!==last)throw Error('Период в файле '+period(parsed)+'. Исправьте даты сверху и выберите файл снова.');
          if(card.tax&&card.tax!==parsed.tax)throw Error('УНП отличается от карточки клиента.');
          if(!card.tax&&![card.name,card.client].some(x=>x?.trim().toLowerCase()===parsed.name.trim().toLowerCase()))throw Error('УНП ещё не связан, а название отличается. Проверьте клиента.');
          hint.textContent=parsed.name+' · УНП '+parsed.tax+' · '+period(parsed)+' · Сальдо 1С '+money(parsed.balance)+' BYN'+(doc?.pending?' · По фото '+money(doc.amount)+' · Разница '+money(doc.amount-parsed.balance)+' BYN':'');
          saveBtn.disabled=false;
        }catch(e){if(file===input.files[0])hint.textContent=e.message.includes('Период в файле')||e.message.startsWith('УНП')?e.message:'Нужен оригинал «Акт сверки» 1С в BYN. Проверьте стороны, УНП и итоговые строки.'}
      };
      return;
    }
    const waiting=!doc||doc.pending;
    if(doc?.pending&&!office&&doc.employee!==owner){slot.textContent='Фото уже прикреплено. Добавьте оригинал 1С.';return}
    form.insertAdjacentHTML('beforeend','<label><b>Фото или PDF с подписью</b> <input type="file" required name="scan" accept="image/jpeg,image/png,application/pdf"></label>'+
      (waiting?'<p>Сохраним фото и сумму. После загрузки оригинала за тот же период CRM автоматически сравнит сальдо.</p>':'')+
      '<div class="va-line"><label>Подписан <input type="date" name="signed" required min="'+last+'" max="'+today+'" value="'+today+'"></label><label>Получен <input type="date" name="received" required min="'+today.slice(0,8)+'01" max="'+today+'" value="'+today+'"></label>'+
      '<label>Способ <select name="channel">'+options(['Лично','E-mail','Мессенджер','ЭДО','Почта'].map(v=>[v,v]),'Лично')+'</select></label></div>'+
      w.crmActScan.fields(waiting?{balance:null}:doc)+'<label><input type="checkbox" name="personal" value="yes" required> Я лично провёл сверку. Даты и подпись проверены.</label><p><button class="primary" value="sign" disabled>Сохранить акт</button></p>');
    w.crmActScan.mount(form,waiting?{balance:null}:doc);
  };
  panel.querySelectorAll('#va-kind,#va-a,#va-b').forEach(el=>el.onchange=refresh);
  refresh();panel.scrollIntoView({block:'nearest'});
}
async function storeIntake(form){
  const {client,start,end,scan,xls,...fields}=Object.fromEntries(new FormData(form));
  const card=cards.find(c=>c.id===client);
  const doc=card?.real.find(x=>x.start===start&&x.end===end);
  if(!card||!form.isConnected)return;
  let result;
  const args={client,start,end};
  if(xls){
    const original=await w.vtOriginal(xls);
    if(original.start!==start||original.end!==end)throw Error('ACT_WRONG_PERIOD');
    const bytes=await reading(xls);
    if(!allowed()||!form.isConnected||form.elements.xls.files[0]!==xls)return;
    result=await rpc('original',{...args,...original,xls:bytes,confirmed:fields.confirmed});
  }else{
    const check=w.crmActScan.payload(form);
    const bytes=await reading(scan);
    if(!allowed()||!form.isConnected||form.elements.scan.files[0]!==scan)return;
    const payload={...args,...fields,...check,data:bytes};
    if(doc&&!doc.pending){
      await rpc('sign',{...payload,id:doc.id,contact:fields.signed,replaces:doc.proof});
      result={difference:check.reading-doc.balance};
    }else result=await rpc('photo',{...payload,replaces:doc?.photo});
  }
  if(!allowed()||!onPage())return;
  chosenRange=start+'|'+end;
  filters.status='';page=0;
  if(tab==='Документы'||tab==='План')tab='Контроль';
  await load(selected?.id);
  if(!allowed()||!onPage())return;
  const msg=result?.status==='waiting'?'Фото сохранено. Нужна сумма из 1С.':result?.difference==null?'Оригинал сохранён. Ждём подписанный акт.':result.difference===0?'Суммы совпали. Акт закрыт.':'Расхождение · '+money(result.difference)+' BYN. Акт остаётся открытым.';
  const alert=wrap.querySelector('[role=alert]');
  if(alert){alert.textContent=card.name+' · '+msg;alert.scrollIntoView({block:'nearest'})}
}
function uploadCandidates(){
  const target=wrap.querySelector('#vt-work');
  target.innerHTML='<section class="va-box">'+button('tab','Назад к списку','Контроль')+'<h3>Выберите клиента</h3><input type="search" aria-label="Найти клиента" placeholder="Название, код или УНП"><div></div></section>';
  const input=target.querySelector('input');
  input.oninput=()=>{
    const q=input.value.trim().toLowerCase();
    input.nextElementSibling.innerHTML=cards.filter(c=>inManager(c)&&[c.name,c.tax,c.code].join(' ').toLowerCase().includes(q)).slice(0,30)
      .map(c=>button('attach',c.name+' · '+(c.tax||c.code||'')+' · '+c.progress,c.id,'va-pick')).join('');
  };
  input.oninput();input.focus();
}
function detail(c){
  return button('back','← К списку актов')+'<h2>'+h(c.name)+'</h2><p>'+h(c.manager)+' · УНП '+h(c.tax||'—')+' · Последняя сверка '+day(c.last)+'</p>'+
    '<section class="va-box va-next"><small>'+ranges()+'</small><h3>'+h(task(c))+'</h3><p>'+guidance(c)+'</p>'+
    '<div class="va-line">'+(c.employee?'Ответственный · '+h(names(c.employee))+' до '+day(c.deadline):'Менеджер · '+h(c.manager||'Не назначен'))+'</div>'+
    button('attach','Прикрепить акт',c.id,'primary')+(c.absent.length&&office?button('waiting','Показать всех без акта'):'')+'</section>'+
    (data.role!=='om'?button('native','Клиент в CRM',c.id):'')+
    (c.all.length?'<h3>Акты и история подписания</h3>':'')+
    [...c.due,...c.all.filter(x=>!c.due.includes(x))].map(x=>x.pending?'<section class="va-box"><b>'+period(x)+' · Нужна сумма из 1С</b><p>С фото · '+money(x.amount)+' BYN · '+h(x.who)+' · '+day(x.received)+'</p>'+button('photo-file','Скачать фото / PDF',x.photo)+button('attach','Добавить оригинал 1С',c.id)+'</section>':'<section class="va-box"><div class="va-line"><b>'+period(x)+'</b><b class="'+(x.proof&&x.difference===0?'ok':x.proof?'va-dispute':'')+'">'+status(x)+'</b>Версия '+(1+x.versions-x.version)+' из '+x.versions+'</div>'+
    '<small>'+h(x.name)+' · УНП '+h(x.tax)+' · Загружен '+day(x.loaded)+'</small><p>Дебет '+money(x.debit)+' · Кредит '+money(x.credit)+' · Сальдо '+money(x.balance)+' BYN</p>'+
    '<div class="va-line">'+button('file','Скачать акт 1С · '+String(x.original).toUpperCase(),x.id)+(navigator.share&&navigator.canShare?button('prepare-share','Поделиться',x.id):'')+button('history','Контакты',x.id)+
    (x.proof?button('signed','Скачать подписанный',x.id,'primary')+(x.difference!==0&&x.version===1?button('record','Приложить исправленный',x.id):''):x.version===1?button('record','Загрузить фото или скан',x.id,'primary'):'')+'</div>'+
    (x.contact?'<p>Связался '+h(x.performer)+' · '+day(x.contact)+' · '+h(x.channel)+'</p>':'')+
    resultLine(x)+(x.proof?'<p>Провёл лично · '+h(x.who)+' · Подписан '+day(x.signed)+' · Получен '+day(x.received)+'</p>':'')+
    '<div id="log-'+x.id+'"></div></section>').join('');
}
function contactForm(id){
  const x=docs.find(a=>a.id===id);
  wrap.querySelector('#log-'+id).innerHTML='<form class="va-box" data-proof="'+id+'"><div class="va-line"><label>Контакт <input required type="date" min="'+x.start+'" max="'+today+'" name="contact" value="'+(x.contact||today)+'"></label>'+
    '<label>Способ <select name="channel">'+options(['E-mail','Лично','Мессенджер','ЭДО','Телефон','Почта'].map(s=>[s,s]),x.channel)+'</select></label>'+
    '<button name="mode" value="contact" formnovalidate>Записать контакт</button></div><h3>Подписанный акт</h3>'+
    '<div class="va-line"><label>Подписан <input required name="signed" type="date" max="'+today+'" min="'+(x.test?x.start:x.end)+'"></label>'+
    '<label>Получен <input required name="received" type="date" max="'+today+'" min="'+today.slice(0,8)+'01"></label>'+
    '<input required name="scan" aria-label="Фото или скан до 4 МБ" type="file" accept=".pdf,.png,.jpg,.jpeg"></div>'+
    w.crmActScan.fields(x)+
    '<p><label><input required type="checkbox" name="personal" value="yes"> Я лично провёл сверку и проверил подпись · '+h(data.name)+'</label></p>'+
    '<button name="mode" value="sign" class="primary">Сохранить подписанный акт</button></form>';
  const form=wrap.querySelector('[data-proof="'+id+'"]');
  w.crmActScan.mount(form,x);
  form.scrollIntoView({block:'start',behavior:'instant'});
}
const bytes64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
function save(content,filename){
  const url=URL.createObjectURL(content);
  const a=d.createElement('a');a.href=url;a.download=filename;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),45000);
}
async function file(id,signed=false,queueFile=false,previous=false){
  const f=await (previous?rpc('get',{id:docs.find(x=>x.previous?.some(y=>y.sha===id)).id,type:'previous',sha:id}):queueFile?rpc('queue-file',{sha:id}):rpc('get',{id,type:signed?'signed':'original'}));
  const bytes=bytes64(f.content);
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(hash!==f.sha)throw Error('Файл повреждён');
  return {bytes,ext:f.ext,sha:f.sha};
}
// ZIP STORE. Each input is verified separately before creating the central directory.
function archive(entries){
  let offset=0, size=0;
  const local=[],central=[];
  const data=n=>new DataView(new ArrayBuffer(n));
  const lut=Array.from({length:256},(_,c)=>{
    for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);
    return c;
  });
  for(const [name,bytes] of entries){
    const path=new TextEncoder().encode(name);
    let crc=-1;
    for(const n of bytes)crc=(crc>>>8)^lut[(crc^n)&255];
    const l=data(30),c=data(46);
    l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(6,2048,true);
    l.setUint16(12,33,true);l.setUint32(14,~crc,true);
    l.setUint32(18,bytes.length,true);l.setUint32(22,bytes.length,true);l.setUint16(26,path.length,true);
    c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);
    new Uint8Array(c.buffer).set(new Uint8Array(l.buffer,4),6);
    c.setUint32(42,offset,true);
    local.push(l.buffer,path,bytes);central.push(c.buffer,path);
    offset+=30+path.length+bytes.length;size+=46+path.length;
    if(offset>0xffffffff||entries.length>=65535)throw Error('ZIP');
  }
  const end=data(22);end.setUint32(0,0x06054b50,true);
  end.setUint16(8,entries.length,true);end.setUint16(10,entries.length,true);
  end.setUint32(12,size,true);end.setUint32(16,offset,true);
  return new Blob([...local,...central,end.buffer],{type:'application/zip'});
}
async function registry(excelOnly=false){
  const target=wrap.querySelector('#vt-pack');
  await asset('316-act-register.js');
  const r=w.ActRegistry.normalize(await rpc('registry',{month}),month);
  target.textContent=(r.closed?'Закрытый месяц':'Предварительный реестр')+' · Подписано: '+r.rows.length;
  if(!r.rows.length)return;
  const headers=['Филиал','Контрагент','УНП','С','По','МПП','Провёл лично','Канал','Контакт','Подписан','Получен','Подтверждён','Файл','SHA-256'];
  const sheet=w.ActRegistry.workbook(r,month,archive);
  if(!allowed()||!target.isConnected||!onPage())return;
  if(excelOnly){save(sheet,'Реестр_'+month.slice(0,7)+'.xlsx');return}
  const csv=[headers], entries=[];
  const notice=d.createElement('p');target.append(notice);
  for(const x of r.rows){
    if(!target.isConnected||!onPage()||!allowed())return;
    notice.textContent='Подготовка '+(entries.length+1)+' из '+r.rows.length;
    const f=await file(x.id,true);
    const path=x.path;
    if(f.ext!==x.type||f.sha!==x.sha)throw Error('ACT_REGISTRY_INVALID');
    entries.push([path,f.bytes]);
    csv.push([x.branch,x.name,x.tax,x.start,x.end,x.manager,x.employee,x.channel,x.contact,x.signed,x.received,x.confirmed,path,x.sha]);
  }
  const csvField=v=>'"'+String(v??'').replace(/^\s*[=+@-]/,m=>"'"+m).replace(/"/g,'""')+'"';
  entries.push(['registry.xlsx',new Uint8Array(await sheet.arrayBuffer())]);
  entries.push(['registry.csv',new TextEncoder().encode('\ufeff'+csv.map(r=>r.map(csvField).join(';')).join('\r\n'))]);
  if(allowed()&&target.isConnected&&onPage()){
    save(archive(entries),'Сверки_'+month.slice(0,7)+'.zip');notice.textContent='Комплект сформирован';
  }
}
function reading(file){
  if(!file?.size||file.size>4194304)throw Error('ACT_FILE_SIZE');
  return new Promise((ok,no)=>{
    const reader=new FileReader();
    reader.onload=()=>ok(reader.result.split(',')[1]);reader.onerror=no;
    reader.readAsDataURL(file);
  });
}
async function submit(form,mode){
  const values=Object.fromEntries(new FormData(form));
  if(form.dataset.intake)return storeIntake(form);
  if(form.id==='va-norms')await rpc('limits',{month,...values});
  else if(form.dataset.proof){
    const id=form.dataset.proof;
    if(mode==='contact')await rpc('contact',{id,contact:values.contact,channel:values.channel});
    else if(mode==='sign'){
      const {scan,sheet,total,direction,...other}=values;
      const check=w.crmActScan.payload(form);
      const replaces=docs.find(x=>x.id===id).proof;
      await rpc('sign',{id,...other,...check,replaces,data:await reading(scan)});
    }else return;
  }
  await load(selected?.id);
}
async function run(fn){
  if(busy||!allowed())return;
  busy=true;wrap.setAttribute('aria-busy','true');
  wrap.querySelector('[role=alert]').textContent='';
  try{await fn()}catch(e){fail(e)}finally{busy=false;wrap.removeAttribute('aria-busy')}
}
wrap.addEventListener('submit',e=>{e.preventDefault();run(()=>submit(e.target,e.submitter?.value))});
wrap.addEventListener('input',e=>{
  const field=e.target;
  if(field.id==='va-search'){filters.text=field.value;page=0;list()}
  if(field.dataset.find){
    const q=field.value.toLowerCase().trim();
    field.form.elements.client.innerHTML=options([['','Выберите карточку'],...cards.filter(c=>q&&[c.name,c.client,c.tax,c.code].join(' ').toLowerCase().includes(q)).slice(0,60).map(c=>[c.id,c.name+' · '+(c.tax||c.code||'')])],'');
  }
});
wrap.addEventListener('change',e=>{
  if(e.target.closest('#va-direct'))return;
  if(e.target.id==='va-range'){
    chosenRange=e.target.value;page=0;prepare();render();
  }else if(e.target.type==='month'&&e.target.value){
    chosenRange=false;month=e.target.value+'-01';filters.day='';page=0;load(selected?.id);
  }else if(e.target.id==='va-manager'){
    managerName=e.target.value;page=0;work();
  }else if(e.target.id==='va-person'||e.target.id==='va-status'){
    filters[e.target.id==='va-person'?'employee':'status']=e.target.value;
    page=0;list();
  }
});
wrap.addEventListener('click',e=>{
  const b=e.target.closest('button[data-do]');
  if(!b)return;
  const id=b.dataset.id,cmd=b.dataset.do;
  run(async()=>{
    switch(cmd){

      case 'refresh':return load(selected?.id);
      case 'summary-export':return exportSummary();
      case 'cancel-file':wrap.querySelector('#va-direct')?.remove();break;
      case 'attach':return attach(id);
      case 'photo-file':{
        const x=docs.find(v=>v.photo===id);
        const f=await rpc('photo-file',{client:x.client,start:x.start,end:x.end});
        if(allowed())save(new Blob([Uint8Array.from(atob(f.content),v=>v.charCodeAt(0))]),'Акт_'+x.end+'.'+f.ext);
        return;
      }
      case 'upload':
        if(single){await load();if(!allowed()||!onPage()||single)return}
        selected=null;tab='Контроль';render();uploadCandidates();return;
      case 'scope':
        managerName=id;reminders=null;page=0;filters={text:'',employee:'',day:'',status:''};work();break;
      case 'drill':
        managerName=b.dataset.rep;reminders=null;page=0;
        filters={text:'',employee:'',day:'',status:id};tab='Контроль';render();break;
      case 'help':help();break;
      case 'waiting':
        tab='Контроль';selected=null;managerName='';reminders=null;page=0;
        filters={text:'',status:states[0],employee:'',day:''};if(single)return load();render();break;
      case 'tab':
        tab=id;page=0;reminders=null;filters={text:'',status:'',employee:'',day:''};render();break;
      case 'filter':filters.status=filters.status===id?'':id;tab='Контроль';page=0;work();break;
      case 'person':managerName='';reminders=null;filters={text:'',employee:id,status:'',day:''};tab='Контроль';page=0;render();break;
      case 'reset':managerName='';reminders=null;filters={text:'',status:'',employee:'',day:''};page=0;work();break;
      case 'prev':page--;list();break;
      case 'next':page++;list();break;
      case 'day':filters.day=filters.day===id?'':id;page=0;list();break;
      case 'card':return load(id);
      case 'native':return w.openClient(id);
      case 'back':selected=null;if(single)return load();render();break;
      case 'excel':return registry(true);
      case 'registry':return registry();
      case 'prepare-share':{
        const x=docs.find(x=>x.id===id);
        const f=await file(id);
        const item=new File([f.bytes],'Акт_'+x.tax+'_'+x.end+'.'+f.ext,{type:f.ext==='xls'?'application/vnd.ms-excel':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
        if(!allowed())return;
        if(!navigator.canShare({files:[item]})){save(item,item.name);return}
        const b=wrap.querySelector('[data-do="prepare-share"][data-id="'+id+'"]');if(!b)return;
        b.removeAttribute('data-do');b.textContent='Выбрать приложение';
        b.onclick=()=>{if(allowed())navigator.share({files:[item],title:'Акт сверки',text:'Просьба подписать акт за '+period(x)+' и прислать скан или фотографию.'}).catch(e=>{if(e.name!=='AbortError')save(item,item.name)})};
        break;
      }
      case 'previous':case 'file':case 'signed':case 'inspect':{
        const f=await file(id,cmd==='signed',cmd==='inspect',cmd==='previous');
        if(allowed())save(new Blob([f.bytes]),'Акт_'+id+'.'+f.ext);
        break;
      }
      case 'record':await asset('315-act-reading.js');if(onPage()&&allowed()&&docs.some(x=>x.id===id))contactForm(id);break;
      case 'history':{
        const {contacts}=await rpc('history',{id});
        wrap.querySelector('#log-'+id).innerHTML=contacts.map(c=>'<p>'+day(c.when)+' · '+h(c.method)+' · '+h(c.name)+'</p>').join('')||'<p>Связь пока не зафиксирована.</p>';
        break;
      }
    }
  });
});
})(window,document);
