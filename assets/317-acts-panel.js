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
const wrap = d.createElement('dialog');
wrap.id='vt-recon';
wrap.setAttribute('aria-label','Акты сверки');
d.body.append(wrap);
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
  wrap.close();wrap.replaceChildren();
  data=null;cards=[];docs=[];byGroup=null;staff=null;selected=null;
  managerName='';reminders=null;
}
let managerName='',single=false;
const names=id=>staff.get(id)?.name||'—';
function isDue(x){
  const q=(+month.slice(5,7)-1)%3;
  return q===2 && [shift(month,-2),shift(month,-1)].includes(x.start) &&
    x.end===new Date(Date.parse(shift(x.start,1))-86400000).toISOString().slice(0,10);
}
function expected(){
  const m=+month.slice(5,7);
  const closed=new Date(Date.parse(month)-86400000).toISOString().slice(0,10);
  if(m===1)return [[shift(month,-12),closed]];
  if(m%3===1)return [[shift(month,-3),closed]];
  if(m%3===0)return [[shift(month,-2),new Date(Date.parse(shift(month,-1))-86400000).toISOString().slice(0,10)],[shift(month,-1),closed]];
  return [[shift(month,-1),closed]];
}
const states=['Ждём из 1С','Без подписи','Расхождение','Подписано без расхождений'];
function stage(due,absent){
  if(due.some(x=>x.proof && x.difference!==0))return states[2];
  if(absent.length)return states[0];
  return due.some(x=>!x.proof)?states[1]:states[3];
}
function nextCheck(){
  const local=new Date(Date.now()+10800000);
  const slot=[8,13,18].find(hour=>hour*60+17>local.getUTCHours()*60+local.getUTCMinutes());
  return (slot?'сегодня':'завтра')+' в '+String(slot||8).padStart(2,'0')+':17 по Минску';
}
function openingNote(){
  if(!data.opening||month>=data.opening)return '';
  return '<p>Старт плана · '+day(data.opening)+'. '+button('opening','Открыть первый месяц плана')+'</p>';
}
function receipt(){
  return '<small>Проверка Gmail по расписанию · '+nextCheck()+'. Время отправки из 1С уточните в «Событиях рассылки».</small>';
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
    return {...c,all,real,latest,missing,late,state,absent,progress};
  });
}
function fail(err){
  const messages={ACT_REGISTRY_INVALID:'Проверьте дубли, реквизиты и суммы. Заново откройте реестр.',ACT_READING:'Проверьте сумму по скану и направление задолженности.',ACT_AMOUNT:'Проверьте конечное сальдо и подтвердите сумму.',ACT_FILE_SIZE:'Выберите файл до 4 МБ.',ACT_FILE_TYPE:'Используйте PDF, PNG или JPEG.',ACT_CONTACT:'Проверьте дату и способ связи.',ACT_CONFIRM:'Проверьте подтверждение, порядок дат и месяц получения.',
    ACT_ALREADY_CLOSED:'Документ уже закрыт или обновлён. Обновите список.',ACT_PLAN_FIXED:'План уже сформирован. Измените норму со следующего месяца.',
    ACT_PDF_PHOTO:'Нужен PDF, JPG или PNG.',ACT_DUPLICATE_SIGNED:'Файл уже использован для другого акта.',
    ACT_LIMIT:'Укажите будущий месяц и нормы от 0 до 1000.',ACT_CONFLICT:'УНП уже связан с другой карточкой.'};
  const key=Object.keys(messages).find(k=>String(err.message).includes(k));
  const el=wrap.querySelector('[role=alert]');
  if(el)el.textContent=messages[key]||'Действие не выполнено. Проверьте доступ, даты и формат документа.';
}
async function load(id){
  const run=++seq;
  if(!wrap.open)wrap.showModal();
  wrap.innerHTML='<header><strong>Акты сверки</strong>'+button('close','Закрыть')+'</header><p role="alert"></p><main>Загрузка…</main>';
  try{
    today=localDate();
    const result=await rpc(id?'card':'list',{month,client:id||null});
    if(id&&result.docs.some(x=>x.proof))await asset('315-act-reading.js');
    if(run!==seq||!wrap.open||!allowed())return;
    if(result.me!==owner)throw Error('Сеанс изменился');
    data=result; month=data.month;single=!!id;
    prepare();selected=id?cards.find(c=>c.cards.includes(id)):null;
    if(id&&!selected)throw Error('Клиент недоступен');
    render();
  }catch(e){if(run===seq){wrap.querySelector('main').textContent='';fail(e)}}
}
function start(id,ids,rep=''){
  owner=actor();
  if(!allowed())return;
  today=localDate();
  managerName=rep;
  month=today.slice(0,7)+'-01'; page=0;
  reminders=ids;
  filters={text:'',status:ids?'Квартал':'',employee:'',day:''};
  tab='Контроль';
  return load(id);
}
w.vtPanel={reset,open:start};
function render(){
  const tabs=['Клиенты','Контроль','План','Календарь','Документы'];
  if(office)tabs.push('ЦО');
  if(admin&&data.queue.length)tabs.push('Проверить');
  const sync=data.sync;
  const stamp=sync?'Gmail · '+new Date(sync.checked).toLocaleString('ru-RU',{timeZone:'Europe/Minsk'})+(sync.issues?' · Ошибок: '+sync.issues:''):'Gmail · ждём проверку';
  wrap.innerHTML='<header><div><strong>Акты сверки</strong><small>'+h(data.branch)+' · '+h(roles[data.role])+' · '+h(stamp)+'</small></div>'+
    '<input aria-label="Месяц работы" type="month" value="'+month.slice(0,7)+'">'+button('refresh','Обновить')+
    button('help','?')+button('close','Закрыть')+'</header><p role="alert"></p><main></main>';
  const main=wrap.querySelector('main');
  if(selected){main.innerHTML=detail(selected);return}
  main.innerHTML='<nav>'+tabs.map(t=>button('tab',t+(t==='Проверить'?' ('+data.queue.length+')':''),t,t===tab?'primary':'')).join('')+'</nav><section id="vt-work"></section>';
  work();
}
function work(){
  const target=wrap.querySelector('#vt-work');
  if(tab==='План'){target.innerHTML=plan();return}
  if(tab==='ЦО'){
    asset('316-act-register.js').then(()=>{
      if(target.isConnected&&allowed()&&tab==='ЦО')return w.ActRegistry.preview(target,month,rpc,button);
    }).catch(fail);return;
  }
  if(tab==='Проверить'){target.innerHTML=queue();return}
  const scoped=cards.filter(inManager);
  const covered=scoped.filter(c=>c.covered).length, total=scoped.length;
  const stats=tab==='Контроль'?states.map(key=>[key,scoped.filter(c=>c.progress===key).length,key]):[['Охват за квартал',covered+' / '+total,'Подписано'],['В плане',scoped.filter(c=>c.employee).length,'План'],['Просрочено',scoped.filter(c=>c.late).length,'Просрочено'],['Без рабочего акта',scoped.filter(c=>!c.latest).length,'Нет акта']];
  const statuses=[...states,'Нет за период','План','Подписано','Просрочено','Нет акта','На подписи','Получен','Есть подписанный','Продажи','ПДЗ','Наличные','Без наличных','Давно без сверки','Квартал'];
  target.innerHTML=(tab==='Контроль'?'<div class="va-line"><b>Период акта · '+expected().map(([a,b])=>day(a)+' – '+day(b)).join(', ')+'</b><span>Клиентов · '+total+'</span></div>'+receipt()+openingNote():'')+'<section class="va-stats">'+stats.map(([label,val,key])=>'<button aria-pressed="'+(filters.status===key)+'" data-do="filter" data-id="'+key+'">'+label+'<strong>'+val+'</strong></button>').join('')+'</section>'+
  (tab==='Контроль'?'<p>Охват за квартал · '+covered+' из '+total+' с подписанным актом без расхождений</p>':'<progress aria-label="Охват" max="'+(total||1)+'" value="'+covered+'"></progress>')+
  '<div class="va-line"><input id="va-search" type="search" placeholder="Клиент, код или УНП" value="'+h(filters.text)+'">'+
  '<select id="va-manager" aria-label="Менеджер">'+options([['','Все менеджеры'],['unassigned','Не разобрано'],...Array.from(new Set(cards.map(c=>c.manager).filter(m=>m&&m!=='Не разобрано').concat(managerName&&managerName!=='unassigned'?[managerName]:[]))).sort().map(m=>[m,m])],managerName)+'</select>'+
  '<select id="va-person" aria-label="Сотрудник">'+options([['','Все сотрудники'],...data.staff.map(p=>[p.id,p.name])],filters.employee)+'</select>'+
  '<select id="va-status" aria-label="Статус">'+options([['','Все статусы'],...statuses.map(s=>[s,s])],filters.status)+'</select>'+
  button('reset','Сбросить')+'</div><div id="va-list"></div>';
  list();
}
function inManager(c){
  if(managerName==='unassigned')return !c.manager||c.manager==='Не разобрано';
  return !managerName||c.manager===managerName;
}
function applies(c){
  if(!inManager(c))return false;
  if(reminders&&!c.cards.some(id=>reminders.includes(id)))return false;
  const q=filters.text.toLowerCase().trim();
  if(q && ![c.name,c.tax,c.code,c.client,c.manager,...c.all.map(x=>x.name)].join(' ').toLowerCase().includes(q))return false;
  const u=filters.employee;
  if(u&&!((c.employee?c.employee===u:c.manager===names(u))||c.all.some(x=>x.employee===u)))return false;
  if(filters.day && c.deadline!==filters.day)return false;
  if(tab==='Календарь'&&(!c.employee||(filters.employee&&c.employee!==filters.employee)))return false;
  if(tab==='Контроль' && states.includes(filters.status))return c.progress===filters.status;
  const test={'Нет за период':!!c.absent.length,'План':!!c.employee,'Продажи':c.sales,'ПДЗ':c.overdue>0,'Наличные':c.cash,'Без наличных':!c.cash,
    'Давно без сверки':!c.last||c.last<shift(month,-3),'Квартал':c.missing};
  return !filters.status || (test[filters.status]??(filters.status===c.state));
}
function list(){
  const visible=cards.filter(applies);
  const el=wrap.querySelector('#va-list');
  let extra='';
  if(tab==='Календарь')extra=calendar();
  const lines=tab==='Документы'?visible.flatMap(c=>c.all.filter(x=>x.end>=month && x.end<shift(month,1) || x.received?.startsWith(month.slice(0,7))).map(x=>[c,x])):visible.map(c=>[c,null]);
  page=Math.max(0,Math.min(page,Math.ceil(lines.length/35)-1));
  el.innerHTML=extra+'<div class="va-line"><b>Найдено · '+lines.length+'</b>'+
    (lines.length>35?button('prev','←')+(page+1)+' / '+Math.ceil(lines.length/35)+button('next','→'):'')+'</div>'+
    lines.slice(page*35,page*35+35).map(([c,x])=>'<button class="va-item" data-do="card" data-id="'+c.id+'"><span><b>'+h(x?.name||c.name)+'</b><small>'+h(c.manager)+' · '+h(c.tax||c.code||'')+(c.cards.length>1?' · ТТ '+c.cards.length:'')+'</small></span><span>'+
      (x?period(x):h(c.priority)+(c.debt?' · '+money(c.debt*100)+' BYN':''))+'<small>'+(x?h(x.who||x.performer||''):c.sales?'Есть продажи':'')+'</small></span><span>'+h(names(c.employee))+'<small>'+(x?day(x.received):day(c.deadline))+'</small></span>'+
      '<span class="'+(tab==='Контроль'?('va-stage-'+states.indexOf(c.progress)):c.late?'warn':c.covered?'ok':'')+'">'+(x?status(x):(tab==='Контроль'?c.progress:c.state)+(!c.real.length&&c.all.some(a=>a.test)?' · Тест':''))+'</span></button>').join('');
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
    return '<tr><td>'+people(a)+'</td><td>'+roles[a.kind]+'</td><td>'+a.assigned+'</td><td>'+a.fact+'</td><td>'+
      (a.target?'<div class="va-dose"><progress aria-label="Выполнение плана" max="'+a.target+'" value="'+a.fact+'"></progress><b>'+pct+' %</b></div>':'—')+'</td><td class="'+(late?'va-hot':'')+'">'+late+'</td></tr>'
  }
  return (month<data.opening?'<p>Первый план · '+day(data.opening)+'</p>':'')+
    '<div class="va-stats">'+[['Назначено',assigned.length],['Подписано лично',fact],['Осталось по плану',Math.max(0,target-fact)],['Просрочено',assigned.filter(c=>c.late).length]].map(([label,num])=>'<div class="va-box">'+label+'<strong>'+num+'</strong></div>').join('')+'</div>'+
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
  if((!x.proof||x.difference!==0))return '';
  const label=x.difference===0?'Совпадает':x.difference==null?'Проверить':'Расхождение';
  const info=x.recognition==='ocr'?'Распознано и проверено':x.recognition==='corrected'?'Исправлено вручную':'Проверено вручную';
  const rows=(x.previous||[]).map(old=>button('previous','Предыдущий скан · '+day(old.received)+' · '+money(old.difference),old.sha)).join('');
  return '<p class="'+(x.difference===0?'va-match':'va-dispute')+'"><b>'+label+'</b> · По данным клиента '+w.crmActScan.money(x.amount)+' · Разница '+w.crmActScan.money(x.difference)+'</p>'+
    '<small>'+info+(x.page?' · стр. '+x.page:'')+(x.read!=null?' · На скане прочитано '+w.crmActScan.money(x.read):'')+'</small>'+rows;
}
function status(x){return (x.test?'Тест · ':'')+(x.version>1?'Архив':x.proof&&x.difference!==0?'Расхождение':x.proof?'Подписано':x.contact?'На подписи':'Получен')}
function detail(c){
  return button('back','← Рабочие клиенты')+'<h2>'+h(c.name)+'</h2><p>'+h(c.manager)+' · УНП '+h(c.tax||'—')+' · '+h(c.priority)+' · Последняя сверка '+day(c.last)+'</p>'+
    (c.absent.length?'<p><b>'+h(c.progress)+'</b> · '+c.absent.map(([a,b])=>day(a)+' – '+day(b)).join(', ')+'</p>'+receipt()+openingNote():'')+
    (c.employee?'<p>План · '+h(names(c.employee))+' до '+day(c.deadline)+'</p>':'')+
    (data.role!=='om'?button('native','Клиент в CRM',c.id):'')+
    c.all.map(x=>'<section class="va-box"><div class="va-line"><b>'+period(x)+'</b><b class="'+(x.proof?'ok':'')+'">'+status(x)+'</b>Версия '+(1+x.versions-x.version)+' из '+x.versions+'</div>'+
    '<small>'+h(x.name)+' · УНП '+h(x.tax)+' · Загружен '+day(x.loaded)+'</small><p>Дебет '+money(x.debit)+' · Кредит '+money(x.credit)+' · Сальдо '+money(x.balance)+' BYN</p>'+
    '<div class="va-line">'+button('file','Акт 1С · '+String(x.original).toUpperCase(),x.id)+(navigator.share&&navigator.canShare?button('prepare-share','Поделиться',x.id):'')+button('history','Контакты',x.id)+
    (x.proof?button('signed','Скачать подписанный',x.id,'primary')+(x.difference!==0&&x.version===1?button('record','Приложить исправленный',x.id):''):x.version===1?button('record','Связь и подпись',x.id,'primary'):'')+'</div>'+
    (x.contact?'<p>Связался '+h(x.performer)+' · '+day(x.contact)+' · '+h(x.channel)+'</p>':'')+
    resultLine(x)+(x.proof?'<p>Провёл лично · '+h(x.who)+' · Подписан '+day(x.signed)+' · Получен '+day(x.received)+'</p>':'')+
    '<div id="log-'+x.id+'"></div></section>').join('');
}
function queue(){
  return '<p>По одному названию акт автоматически не привязывается. Сверьте УНП и реквизиты с оригиналом и карточкой клиента.</p>'+data.queue.map((q,i)=>'<form class="va-box" data-check="'+i+'"><b>'+h(q.name)+' · '+h(q.tax)+'</b><p>'+period(q)+' · '+h(q.reason)+'</p>'+
    button('inspect','Скачать оригинал',q.sha)+' <input type="search" placeholder="Поиск по названию" data-find="'+i+'"><select name="client" aria-label="Карточка" required><option value="">Выберите карточку</option></select>'+
    '<p><label><input required name="confirmed" value="yes" type="checkbox"> Проверил УНП и реквизиты в оригинале</label></p><button>Привязать</button></form>').join('');
}
function contactForm(id){
  const x=docs.find(a=>a.id===id);
  wrap.querySelector('#log-'+id).innerHTML='<form class="va-box" data-proof="'+id+'"><div class="va-line"><label>Контакт <input required type="date" min="'+x.start+'" max="'+today+'" name="contact" value="'+(x.contact||today)+'"></label>'+
    '<label>Способ <select name="channel">'+options(['E-mail','Лично','Мессенджер','ЭДО','Телефон','Почта'].map(s=>[s,s]),x.channel)+'</select></label>'+
    '<button name="mode" value="contact" formnovalidate>Записать контакт</button></div><h3>Подписанный акт</h3>'+
    '<div class="va-line"><label>Подписан <input required name="signed" type="date" max="'+today+'" min="'+(x.test?x.start:x.end)+'"></label>'+
    '<label>Получен <input required name="received" type="date" max="'+today+'" min="'+today.slice(0,8)+'01"></label>'+
    '<input required name="scan" aria-label="Скан до 4 МБ" type="file" accept=".pdf,.png,.jpg,.jpeg"></div>'+
    w.crmActScan.fields(x)+
    '<p><label><input required type="checkbox" name="personal" value="yes"> Я лично провёл сверку и проверил подпись · '+h(data.name)+'</label></p>'+
    '<button name="mode" value="sign" class="primary">Сохранить подписанный акт</button></form>';
  w.crmActScan.mount(wrap.querySelector('[data-proof="'+id+'"]'),x);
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
  if(!allowed()||!target.isConnected||!wrap.open)return;
  if(excelOnly){save(sheet,'Реестр_'+month.slice(0,7)+'.xlsx');return}
  const csv=[headers], entries=[];
  const notice=d.createElement('p');target.append(notice);
  for(const x of r.rows){
    if(!target.isConnected||!wrap.open||!allowed())return;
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
  if(allowed()&&target.isConnected&&wrap.open){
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
  if(form.id==='va-norms')await rpc('limits',{month,...values});
  else if(form.dataset.check){
    const x=data.queue[+form.dataset.check];
    await rpc('review',{sha:x.sha,...values});
    tab='Клиенты';
  }else if(form.dataset.proof){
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
  if(e.target.type==='month'&&e.target.value){
    month=e.target.value+'-01';filters.day='';page=0;load(selected?.id);
  }else if(e.target.id==='va-manager'){
    managerName=e.target.value;page=0;work();
  }else if(e.target.id==='va-person'||e.target.id==='va-status'){
    filters[e.target.id==='va-person'?'employee':'status']=e.target.value;
    page=0;list();
  }
});
wrap.addEventListener('close',()=>{if(!wrap.open){++seq;wrap.replaceChildren()}});
wrap.addEventListener('click',e=>{
  const b=e.target.closest('button[data-do]');
  if(!b)return;
  const id=b.dataset.id,cmd=b.dataset.do;
  if(cmd==='close'){wrap.close();return}
  run(async()=>{
    switch(cmd){
      case 'opening':month=data.opening;page=0;filters.day='';return load(selected?.id);
      case 'refresh':return load(selected?.id);
      case 'help':return w.alert('В январе ожидается годовой акт за прошлый год. В апреле — за первый квартал. В марте, июне, сентябре и декабре проверяются первые два месяца квартала. План строится раз в месяц. В плане — клиенты, у которых была хотя бы одна продажа за всё время. Сначала ПДЗ, затем долг по последнему акту, наличные и остальные клиенты. Охват учитывает юрлицо один раз за квартал. Тестовые акты исключены. Фильтр продаж использует доступные отчёты 1С. Реестр ЦО содержит подписанные акты по дате получения.');
      case 'tab':if(tab==='Контроль'&&states.includes(filters.status))filters.status='';tab=id;page=0;filters.day='';render();break;
      case 'filter':filters.status=filters.status===id?'':id;if(tab!=='Контроль')tab='Клиенты';page=0;work();break;
      case 'person':filters={text:'',employee:id,status:'',day:''};tab='Клиенты';page=0;work();break;
      case 'reset':managerName='';reminders=null;filters={text:'',status:'',employee:'',day:''};page=0;work();break;
      case 'prev':page--;list();break;
      case 'next':page++;list();break;
      case 'day':filters.day=filters.day===id?'':id;page=0;list();break;
      case 'card':return load(id);
      case 'native':wrap.close();return w.openClient(id);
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
      case 'record':await asset('315-act-reading.js');if(wrap.open&&allowed()&&docs.some(x=>x.id===id))contactForm(id);break;
      case 'history':{
        const {contacts}=await rpc('history',{id});
        wrap.querySelector('#log-'+id).innerHTML=contacts.map(c=>'<p>'+day(c.when)+' · '+h(c.method)+' · '+h(c.name)+'</p>').join('')||'<p>Связь пока не зафиксирована.</p>';
        break;
      }
    }
  });
});
})(window,document);
