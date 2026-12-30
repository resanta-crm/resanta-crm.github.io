const sections=['Аналитика','Задолженность','Падающие клиенты','Остатки','Календарь','Задачи','Отчёты','ИИ','Продажи','Маршруты','Акции','Стенды','Triovist','21vek','Карточки клиентов','Финансы','Визиты','Контроль','Менеджеры','Чаты','Склад','Платежи','Переговоры','GPS-контроль','Уценка','Доступы','ВИП-акции','ВИП-клиенты','Прайс','Рабочий день','Другие экраны','ABC-анализ']
const reportSections=[27,8,2,31,12,18,22,19,5,16,23,9,24,10,11,1]
const abcStart='2026-12-30'
const platforms=['ПК','Мобильный браузер','APK']
const weekView=(()=>{
const $=id=>document.getElementById(id)
const short=['Пн','Вт','Ср','Чт','Пт','Сб','Вс']
const months=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря']
const day=n=>new Date(Date.UTC(2026,0,n))
const offset=(m,d)=>Math.round((Date.UTC(2026,m-1,d)-Date.UTC(2026,0,0))/86400000)
const firstWeek=offset(6,29)
const monthName=n=>months[day(n).getUTCMonth()]
const range=n=>day(n).getUTCDate()+(monthName(n)!==monthName(n+6)?' '+monthName(n):'')+' — '+day(n+6).getUTCDate()+' '+monthName(n+6)
const stamp=n=>day(n).getUTCDate()+' '+monthName(n)
const number=n=>n.toLocaleString('ru-RU')
const sum=arr=>arr.reduce((a,b)=>a+b,0)
const word=(n,one,two,many)=>n%100>=11&&n%100<=14?many:n%10===1?one:n%10>=2&&n%10<=4?two:many
const dates=n=>n+' '+word(n,'день','дня','дней')
const tones=['#225dba','#108679','#9355b6','#dc8044','#447ca4','#9b6b32','#6869c8','#5c872e']
const order=[0,7,2,12,11]
function weekView(data,types,safe,popup,measure,method,today){
 const now=offset((+today.slice(0,4)-2026)*12+Number(today.slice(5,7)),Number(today.slice(8)))
 const finalWeek=now-(now-firstWeek)%7
 const initial=finalWeek

 const root=$('weekly')
 const profiles=[...new Map(data.map(x=>[x.id,{id:x.id,name:x.name,branch:x.branch,since:offset(Math.floor(x.joined/100),x.joined%100),logs:new Map()}])).values()]
 for(const r of data){
  const u=profiles.find(x=>x.id===r.id)
  for(const [d,counts] of Object.entries(r.days))u.logs.set(offset(r.month,+d),counts)
 }
 const codes=Object.keys(types).filter(k=>!['v','h','j','u'].includes(k))
 const featured=['a','t','c','s','z','p','g','o','d','w','e','r','k','n']
 let start=initial,user='',branch='',metric='',chosen=-1
 const list=()=>profiles.filter(x=>!branch||x.branch===branch)
 const visible=()=>list().filter(x=>!user||String(x.id)===user)
 const days=(base=start)=>Array.from({length:7},(_,i)=>base+i)
 const records=(x,d,k)=>x.logs.get(d)?.[k]||0
 const has=(x,d,k)=>k?records(x,d,k)>0:codes.some(key=>records(x,d,key)>0)
 const daysFor=(x,k,base=start)=>days(base).filter(d=>has(x,d,k)).length
 const staffFor=(xs,k,base=start)=>xs.filter(x=>daysFor(x,k,base)>0).length
 const entries=(xs,k,base=start)=>sum(xs.map(x=>sum(days(base).map(d=>records(x,d,k)))))
 const total=(xs,k,base=start)=>k?entries(xs,k,base):xs.length===1?daysFor(xs[0],k,base):staffFor(xs,k,base)
 const name=k=>k?types[k][1]:'Все инструменты'
 const monthsList=Array.from({length:1+(finalWeek-firstWeek)/7},(_,i)=>finalWeek-i*7)
 const options=(xs,v)=>xs.map(([n,s])=>'<option value="'+n+'" '+(String(n)===String(v)?'selected':'')+'>'+s+'</option>').join('')
 const hasBefore=()=>start>firstWeek
 function delta(n,prev){
  if(!hasBefore())return 'Нет предыдущей недели в срезе'
  if(n===prev)return 'Без изменений'
  if(!prev)return 'В прошлый период записей нет'
  const value=Math.abs(n-prev)*100/prev
  return (n>prev?'↑ +':'↓ −')+number(Math.abs(n-prev))+' ('+value.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%)'
 }
 function chart(xs){
  const personal=xs.length===1
  const series=base=>days(base).map(d=>metric?sum(xs.map(x=>records(x,d,metric))):personal?codes.filter(k=>records(xs[0],d,k)).length:xs.filter(x=>has(x,d,metric)).length)
  const current=series(start),before=series(start-7)
  const top=Math.max(...current,...before,1)
  const value=total(xs,metric)
  const comparison=total(xs,metric,start-7)
  const unit=metric?word(value,'запись','записи','записей'):personal?'из 7 дней':'из '+xs.length+' '+word(xs.length,'профиля','профилей','профилей')
  const description=metric?'Количество записей':personal?'Инструменты с записями за день':'Профили с записями за день'
  const color=metric?tones[featured.indexOf(metric)%tones.length]||tones[1]:tones[0]
  return '<article class="daily"><div class="wkrow"><h2>'+(user?safe(xs[0].name)+' · ':'')+name(metric)+'</h2><button class="how" data-how>Как считаем?</button></div>'+
   '<div class="headline"><b>'+value+'</b> '+unit+'<span class="change">'+delta(value,comparison)+'</span></div>'+
   '<div class="wkrow"><small>'+description+'</small><small class="prevkey">Предыдущая неделя</small></div>'+
   '<div class="plot">'+current.map((n,j)=>'<button data-day="'+j+'" class="'+(chosen===j?'pick':'')+'" title="'+stamp(start+j)+' · '+n+(hasBefore()?' · неделей ранее '+before[j]:'')+'"><div class="sticks">'+
   (hasBefore()?'<i style="height:'+Math.round(104*before[j]/top)+'px"></i>':'')+
   '<em style="background:'+color+';height:'+Math.round(104*n/top)+'px"><b>'+n+'</b></em></div><span>'+short[j]+'</span><small>'+day(start+j).getUTCDate()+'</small></button>').join('')+'</div>'+
   '<small class="footnote">'+(chosen>=0?'<button data-clearday>← Вся неделя</button>':'Выберите столбец для разбивки по сотрудникам.')+'</small></article>'
 }
 function tools(xs){
  const existing=featured.concat(codes.filter(k=>!featured.includes(k)))
  const list=existing.map((k,i)=>({k,i,n:entries(xs,k),reach:staffFor(xs,k),days:days(start).filter(d=>xs.some(x=>records(x,d,k))).length})).filter(v=>v.n||metric===v.k)
  list.sort((a,b)=>b.reach-a.reach||b.days-a.days||a.i-b.i)
  const den=xs.length===1?7:xs.length

  return '<article class="usage"><div class="wkrow"><h2>По инструментам</h2><button data-code="" class="how">'+(metric?'Сбросить выбор':'Все разделы')+'</button></div>'+
   '<small>'+ (xs.length===1?'Полоса — в скольких днях из 7 были записи':'Полоса — у скольких из '+xs.length+' профилей есть записи')+'</small>'+
   '<div class="toolslist">'+list.map(({k,i,n,days,reach})=>{
     const v=xs.length===1?days:reach
     return '<button data-code="'+k+'" class="'+(metric===k?'marked':'')+'"><i style="background:'+tones[i%tones.length]+'"></i><span>'+types[k][1]+'<small class="ratio"><span style="background:'+tones[i%tones.length]+';width:'+v/den*100+'%"></span></small></span><b>'+number(n)+'<small>'+v+' из '+den+'</small></b></button>'
   }).join('')+(list.length?'':'<p>Записей в выбранных источниках нет.</p>')+'</div></article>'
 }
 function showDetail(x,focus=-1){
  const codesFor=d=>codes.filter(k=>records(x,d,k)&&(!metric||k===metric))
  const dayRows=days().filter((d,j)=>focus===-1||focus===j).map(d=>'<article><div class="wkrow"><h2>'+short[days().indexOf(d)]+' · '+stamp(d)+'</h2><small>'+safe(x.branch)+'</small></div>'+
   (d<x.since?'Профиль ещё не создан':codesFor(d).map(k=>'<div class="itemline"><span>'+types[k][1]+'</span><b>'+number(records(x,d,k))+'</b></div>').join('')||'<small>Нет подтверждённых записей</small>')+'</article>').join('')
  popup(x.name,'<small>'+range(start)+' · '+day(start+6).getUTCFullYear()+' · Беларусь</small><p>Фильтр · '+name(metric)+'</p>'+dayRows+'<small>Одна команда может запускать несколько запросов ИИ. Работа вне CRM и чтение без сохранения могли не отразиться в журнале.</small>')
 }
 function people(xs){
  const people=list().sort((x,y)=>{
    const score=x=>order.includes(x.id)?order.indexOf(x.id):50
    return score(x)-score(y)||x.name.localeCompare(y.name,'ru')
  })
  const chosenDate=chosen<0?null:start+chosen
  const dts=chosenDate?[chosenDate]:days()
  const labels=metric?[metric]:['t','a','c']
  const rows=people.map(x=>{
    const v=k=>sum(dts.map(d=>records(x,d,k)))
    const size=dts.filter(d=>has(x,d,metric)).length
    const recent=x.since>dts.at(-1)
    const daysHtml=days().map((d,j)=>'<button data-day-id="'+x.id+'" data-index="'+j+'" aria-label="'+safe(x.name)+' · '+stamp(d)+'" class="'+(j===chosen?'picked ':'')+(has(x,d,metric)?'exists':'')+'">'+(d<x.since?'×':has(x,d,metric)?'●':'·')+'</button>').join('')
    const figure=k=>v(k)?'<button data-card="'+x.id+'" data-key="'+k+'">'+number(v(k))+'</button>':'—'
    return '<tr class="'+(String(x.id)===user?'selectedRow':'')+'"><td><button class="personname" data-who="'+x.id+'"><span class="avatar av'+(x.id%5)+'">'+safe(x.name.split(' ').map(s=>s[0]).slice(0,2).join(''))+'</span><span>'+safe(x.name)+'<small>'+safe(x.branch)+'</small></span></button></td>'+
    '<td><div class="weekdots">'+daysHtml+'</div></td><td>'+(recent?'До создания':size?size+' из '+dts.length:'—')+'</td>'+labels.map(k=>'<td>'+figure(k)+'</td>').join('')+
    '<td><button class="more" data-detail="'+x.id+'" aria-label="По датам · '+safe(x.name)+'">›</button></td></tr>'
  })
  return '<article class="allstaff"><div class="wkrow"><h2>Сотрудники · '+people.length+'</h2><small>'+(chosenDate?stamp(chosenDate):range(start))+' · '+name(metric)+'</small></div>'+
  '<div class="scroll"><table><thead><tr><th>Сотрудник</th><th><div class="weekdots">'+short.map(s=>'<span>'+s+'</span>').join('')+'</div></th><th>Дней с записями</th>'+
  labels.map(k=>'<th>'+({t:'Отчёты по задачам',a:'Запросы ИИ',c:'Закрыто с коммент.'}[k]||types[k][1])+'</th>').join('')+'<th></th></tr></thead><tbody>'+rows.join('')+'</tbody></table></div>'+
  '<small>Нажмите на имя для персонального обзора, на дату — для проверки событий. Прочерк означает, что в выборке нет записей. Это не признак отсутствия на работе.</small></article>'
 }
 function render(){
  const xs=visible()
  root.innerHTML='<div class="weekhead"><div class="weekpick"><button data-shift="-1" aria-label="Предыдущая неделя" '+(start===firstWeek?'disabled':'')+'>‹</button><select id="dateRange" aria-label="Неделя">'+options(monthsList.map(d=>[d,range(d)+' '+day(d+6).getUTCFullYear()]),start)+'</select><button data-shift="1" aria-label="Следующая неделя" '+(start===finalWeek?'disabled':'')+'>›</button></div>'+
    '<select aria-label="Филиал" id="wBranch">'+options([['','Все подразделения'],['Гомель','Гомель'],['Витебск','Витебск']],branch)+'</select><select id="wPerson" aria-label="Сотрудник">'+options([['','Все пользователи'],...list().map(x=>[x.id,safe(x.name)])],user)+'</select><button data-reset>Сбросить</button></div>'+
    '<div class="timing"><div class="clockIcon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg></div><div><b>Записи операций за неделю</b><small>Визиты отдельно в журнале. Длительность смотрите в «Экранном времени» с начала сбора. Беларусь</small></div><button id="liveTime">Экранное время →</button></div>'+
    '<div class="duo">'+chart(xs)+tools(xs)+'</div>'+
    (metric?'<p class="aboutTool">'+types[metric][2]+'</p>':'')+
    '<div id="roster">'+people(xs)+'</div>'+
    '<article class="missingViews"><h2>Просмотры экранов</h2><p>Аналитика, ПДЗ, падающие клиенты, остатки и календарь · в архиве нет длительности и истории открытия страниц. Отмеченные даты могут включать операции сервисов.</p><button id="infoWeek">Методика и границы данных</button></article>'
  $('wBranch').onchange=e=>{branch=e.target.value;user='';chosen=-1;render()}
  $('dateRange').onchange=e=>{start=+e.target.value;chosen=-1;render()}
  $('wPerson').onchange=e=>{user=e.target.value;chosen=-1;render()}
  $('liveTime').onclick=measure
  $('infoWeek').onclick=method
 }
 root.onclick=e=>{
  const b=e.target.closest('button')
  if(!b)return
  const d=b.dataset
  const find=id=>profiles.find(x=>String(x.id)===id)
  if(d.code===''&&!metric){
   popup('Инструменты за неделю','<p>'+range(start)+' · '+(user?safe(visible()[0].name):'Все выбранные профили')+'</p>'+
    codes.map(k=>[k,entries(visible(),k)]).sort((a,b)=>b[1]-a[1]).map(([k,n])=>'<div class="itemline"><span>'+types[k][1]+'</span><b>'+(n||'—')+'</b></div>').join('')+'<p>Прочерк означает отсутствие записей в выборке. Данные о времени доступны с даты подключения замера.</p>')
   return
  }
  if(d.how!==undefined){
    popup('Что показывает график','<p>Выбрана неделя '+range(start)+'. Сравнение с '+(hasBefore()?range(start-7):'недоступным периодом')+'.</p><p>В общем обзоре высота столбца — число разных профилей с операциями за день. В карточке сотрудника — число инструментов с записями. При выборе отдельного показателя столбцы показывают количество записей этого вида.</p><p>В обзоре исключены визиты, подмножества закрытий, озвучивания и ошибки. Просмотры экранов, время и доля рабочего дня за прошедшие недели неизвестны. Списки операций могут содержать связанные события одной команды.</p><p>Для замера по разделам откройте «Проверить на себе». Измерения действуют только в этом окне, в показателях сотрудников они не учитываются.</p>')
    return
  }
  if(d.detail!==undefined){showDetail(find(d.detail),chosen);return}
  if(d.dayId!==undefined){showDetail(find(d.dayId),+d.index);return}
  if(d.card!==undefined){const old=metric;metric=d.key;showDetail(find(d.card),chosen);metric=old;return}
  if(d.reset!==undefined){user='';branch='';metric='';chosen=-1;start=initial}
  else if(d.shift)start+=Number(d.shift)*7
  else if(d.code!==undefined){metric=metric===d.code?'':d.code;chosen=-1}
  else if(d.who!==undefined){user=user===d.who?'':d.who;chosen=-1}
  else if(d.day!==undefined)chosen=chosen===+d.day?-1:+d.day
  else if(d.clearDay!==undefined)chosen=-1
  else return
  if(d.shift)chosen=-1
  render()
  if(d.who!==undefined||d.code!==undefined)window.scrollTo(0,0)
  if(d.day!==undefined&&window.innerWidth<900)$('roster').scrollIntoView({block:'start'})
 }
 render()
}
return weekView
})()
const clockView=(()=>{
const $=id=>document.getElementById(id)
const part=(rows,key)=>rows.reduce((n,r)=>n+Number(r[key]||0),0)
const dayMs=86400000
const day=d=>Date.parse(d+'T00:00:00Z')
const iso=n=>new Date(n).toISOString().slice(0,10)
const shift=(d,n)=>iso(day(d)+n*dayMs)
const stamp=d=>String(d).split('-').reverse().join('.')
const monday=d=>shift(d,-(new Date(day(d)).getUTCDay()+6)%7)
const local=t=>new Date(Date.parse(t)+10800000).toISOString()
const time=n=>{
 if(!n)return '0 с'
 n=Math.round(n)
 if(n<60)return n+' с'
 return (n>=3600?Math.floor(n/3600)+' ч ':'')+Math.floor(n%3600/60)+' мин'+(n<3600&&n%60?' '+n%60+' с':'')
}
const portion=(n,d)=>d?(100*n/d).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%':'—'
const palette=['#205fb5','#168578','#9256bb','#da7b33','#4c8db2','#665fba','#a25466']
const diff=(a,b)=>!b?'—':(a>b?'↑ ':a<b?'↓ ':'')+portion(Math.abs(a-b),b)
const unit=(t,full)=>full?time(t):'н/д'
const span=(start,end)=>stamp(start).slice(0,5)+' – '+stamp(end)
function clockView(payload,safe,grid,popup){
 const {today,time:all}=payload
 const since=local(payload.since).slice(0,10)
 const cutoff=shift(today,-399)
 const earliest=since<cutoff?cutoff:since
 const roster=payload.people.filter(x=>x.month===6)
 let from=monday(today),to=today,person='',branch='',more=false
 const parent=$('times')
 const option=(value,label,current)=>'<option value="'+safe(String(value))+'" '+(String(value)===current?'selected':'')+'>'+safe(label)+'</option>'
 function range(){
   const first=$('from').value,last=$('to').value
   if(!first||!last||last<first||last>today||first<cutoff){
     $('rangeError').textContent='Выберите допустимые даты. Конец периода должен быть не раньше начала.'
     return
   }
   from=first;to=last;render()
 }
 const relevant=(x)=>!branch||x.branch===branch
 function aggregate(rows){
   const active=part(rows,'active'),focus=part(rows,'focus')
   const dates=new Set(rows.filter(r=>r.active).map(r=>r.profile+':'+r.day))
   const stats=sections.map((name,i)=>{
     const n=j=>rows.reduce((s,r)=>s+(r.sections[i]?.[j]||0),0)
     return {name,i,active:n(0),focus:n(1),starts:n(2),changes:n(3),
       days:new Set(rows.filter(r=>r.sections[i]?.[0]).map(r=>r.profile+':'+r.day)).size}
   }).sort((a,b)=>b.active-a.active||b.focus-a.focus)
   return {active,focus,days:dates.size,stats,avg:dates.size?active/dates.size:0,
     starts:part(stats,'starts'),changes:part(stats,'changes'),sessions:part(rows,'sessions'),
     last:rows.map(r=>r.last_at).filter(Boolean).sort().at(-1),
     devices:platforms.map((_,i)=>rows.reduce((s,r)=>s+(r.platforms[i]||0),0))}
 }
 const lastTime=r=>r.last?stamp(local(r.last).slice(0,10)).slice(0,5)+' · '+local(r.last).slice(11,16):'—'
 const ranking=(a,showAll=false)=>'<div class="sectionrank">'+a.stats.filter(x=>reportSections.includes(x.i)&&(showAll||x.focus)).map(x=>
  '<div class="band"><div><b>'+x.name+'</b><small>'+x.days+' дн. с взаимодействием　·　Изменения фильтров '+x.changes+'</small></div><div class="meter"><i style="background:'+palette[x.i%7]+';width:'+(a.active?100*x.active/a.active:0)+'%"></i></div><strong>'+time(x.active)+'</strong><span>'+portion(x.active,a.active)+'</span></div>').join('')+'</div>'
 function individual(p,rows){
   const a=aggregate(rows)
   const months=new Map()
   for(const r of all.filter(r=>r.profile===p.id)){
    const k=r.day.slice(0,7)
    if(!months.has(k))months.set(k,[])
    months.get(k).push(r)
   }
   popup(p.name,'<p>'+safe(p.branch)+' · '+span(from,to)+' · Беларусь</p>'+
    '<article><h2>По устройствам · активно</h2>'+platforms.map((v,i)=>'<div class="itemline"><span>'+v+'</span><b>'+time(a.devices[i])+'</b></div>').join('')+'</article>'+
    '<article><h2>Разделы за период</h2>'+grid(['Инструмент','Активно','В фокусе¹','Дни','Доля','Изменения фильтров'],a.stats.filter(s=>reportSections.includes(s.i)&&s.focus).map(s=>[s.name,time(s.active),time(s.focus),s.days,portion(s.active,a.active),s.changes]))+'<small>¹ При одновременных устройствах подтверждённое взаимодействие имеет приоритет. Пересечение засчитывается один раз по первому принятому интервалу.</small></article>'+
    '<article><h2>История замеров · по месяцам</h2>'+grid(['Месяц','Дней','Активно','В фокусе','За активный день','Новых сессий'],[...months].sort().map(([m,rs])=>{const t=aggregate(rs);return [m,t.days,time(t.active),time(t.focus),time(t.avg),t.sessions]}))+'</article>'+
    '<article><h2>По дням</h2>'+grid(['Дата','Активно','В фокусе','Основной раздел','Последнее действие'],rows.map(r=>{const a=aggregate([r]);return [stamp(r.day),time(r.active),time(r.focus),a.stats.find(x=>x.active&&reportSections.includes(x.i))?.name||'—',lastTime(a)]}))+'</article><small>Без пакетов — нет замера. Измерения до обновления клиента отсутствуют.</small>')
 }
 function chart(rows,n){
   const chunks=[]
   const size=n>35?Math.ceil(n/14):n>7?7:1
   for(let i=0;i<n;i+=size){
    const l=shift(from,i),h=shift(from,Math.min(n-1,i+size-1))
    chunks.push({l,h,a:aggregate(rows.filter(x=>x.day>=l&&x.day<=h))})
   }
   const peak=Math.max(1,...chunks.map(c=>c.a.active))
   return '<div class="tcolumns">'+chunks.map(({l,h,a})=>{
    const d=new Date(day(l))
    const label=size===1?['Вс','Пн','Вт','Ср','Чт','Пт','Сб'][d.getUTCDay()]:stamp(l).slice(0,5)
    return '<button data-when="'+l+'" data-until="'+h+'"><small>'+time(a.active)+'</small><div>'+a.stats.filter(x=>reportSections.includes(x.i)&&x.active).map(x=>'<i style="height:'+130*x.active/peak+'px;background:'+palette[x.i%7]+'" title="'+x.name+' · '+time(x.active)+'"></i>').join('')+'</div><b>'+label+'</b><small>'+(size===1?stamp(l).slice(0,5):'до '+stamp(h).slice(0,5))+'</small></button>'
   }).join('')+'</div>'
 }
 function render(){
  const group=roster.filter(relevant)
  const profiles=group.filter(x=>!person||String(x.id)===person)
  const filter=r=>profiles.some(p=>r.profile===p.id)
  const n=1+(day(to)-day(from))/dayMs
  const rows=all.filter(r=>filter(r)&&r.day>=from&&r.day<=to)
  const present=profiles.filter(x=>rows.some(r=>r.profile===x.id)).length
  const prevFrom=shift(from,-n)
  const prior=all.filter(r=>filter(r)&&r.day>=prevFrom&&r.day<from)
  const a=aggregate(rows),before=aggregate(prior)
  const compare=prevFrom>earliest&&prior.length&&to<today&&profiles.filter(p=>rows.some(r=>r.profile===p.id)||prior.some(r=>r.profile===p.id)).every(p=>rows.some(r=>r.profile===p.id)&&prior.some(r=>r.profile===p.id))
  const hrs=stamp(since)+' '+local(payload.since).slice(11,16)
  const groupName=person?safe(profiles[0].name):'Все пользователи'
  const controls='<div class="filters clockFilter"><label>С<input type="date" id="from" value="'+from+'" min="'+cutoff+'" max="'+today+'"></label><label>По<input type="date" id="to" value="'+to+'" min="'+cutoff+'" max="'+today+'"></label>'+
   '<label>Филиал<select id="clockBranch">'+option('','Все подразделения',branch)+['Гомель','Витебск'].map(b=>option(b,b,branch)).join('')+'</select></label>'+
   '<label>Профиль<select id="clockWho">'+option('','Все пользователи',person)+group.map(x=>option(x.id,x.name,person)).join('')+'</select></label></div>'+
   '<div class="clockbuttons"><button data-days="1">Сегодня</button><button data-days="7">7 дней</button><button data-days="30">30 дней</button><button data-week="0">Эта неделя</button><button data-week="1">Прошлая неделя</button><button id="clockReset">Сбросить</button></div><small id="rangeError" role="status"></small>'
  const note='<p class="clocknote">Сбор с '+hrs+' · Беларусь. Пакеты получены от '+present+' из '+profiles.length+' профилей. '+(from<=since?'Начало периода покрыто частично. ':'')+'Новые данные могут запаздывать на несколько минут. Время чтения без действий после 60 секунд учитывается только в фокусе.</p>'
  const kpis=[['Активно в CRM',time(a.active),compare?'К прошлому периоду · '+diff(a.active,before.active):'Сравнение после полных периодов'],['В фокусе',time(a.focus),'Доля активного времени · '+portion(a.active,a.focus)],['Дни с активностью',a.days||'—',person?'Разные даты с действиями':'Сумма по профилям'],['За активный день',time(a.avg),'Активное время / дни с активностью']]
  const report=rows.length?'<div class="columns">'+kpis.map(([k,v,t])=>'<article>'+k+'<b>'+v+'</b><small>'+t+'</small></article>').join('')+'</div>'+
    '<div class="duo clockpair"><article><h2>'+groupName+' · '+span(from,to)+'</h2>'+chart(rows,n)+'<small>Нажмите на столбец для детализации. Доли разделов посчитаны от подтверждённого активного времени.</small></article>'+
    '<article><div class="line"><h2>По разделам</h2><button id="allScreens">'+(more?'Свернуть':'Все разделы')+'</button></div>'+ranking(a,more)+'</article></div>':
    '<article class="emptytime"><h2>'+(to<since?'Этот период предшествует замерам':'Пока нет полученных интервалов')+'</h2><p>Историю операций откройте во вкладке «Неделя». Время появится после работы в обновлённой CRM и передачи первого пакета.</p><button id="toWeek">Посмотреть неделю →</button></article>'
  const who=x=>'<button data-employee-id="'+x.id+'">'+safe(x.name)+'</button><small>'+safe(x.branch)+'</small>'
  const staffTable=grid(['Профиль','Активно','В фокусе','Дней','В среднем','Основной раздел','Новые сессии','Последнее действие'],profiles.map(p=>{
    const matches=rows.filter(x=>x.profile===p.id)
    if(!matches.length)return [who(p),'Нет замера',...Array(6).fill('—')]
    const v=aggregate(matches)
    return [who(p),time(v.active),time(v.focus),v.days,time(v.avg),v.stats.find(x=>x.active&&reportSections.includes(x.i))?.name||'—',v.sessions,lastTime(v)]
  }))
  const cache=new Map(profiles.map(p=>[p.id,aggregate(rows.filter(x=>x.profile===p.id))]))
  const matrix=grid(['Раздел',...profiles.map(who)],reportSections.map(j=>[sections[j],...profiles.map(p=>{
   const t=cache.get(p.id)
   const v=t.stats.find(s=>s.i===j).active
   return v?'<div class="cell" style="background:rgba(35,104,181,'+(.07+.4*v/t.active)+')">'+time(v)+'<small>'+portion(v,t.active)+'</small></div>':'—'
  })]),'heat')
  parent.innerHTML=controls+note+report+'<article><h2>Сотрудники · '+profiles.length+'</h2>'+staffTable+'<small>Показаны только сохранившиеся входы за дни с замерами. Входы и чтение могут учитываться частично. Время вне системы, отпуск и чтение без взаимодействия требуют отдельной проверки.</small></article>'+
   (rows.length?'<article><h2>Время и доля по разделам</h2>'+matrix+'<small>Прочерк — нет измерений или активных секунд. Учитываются поддерживаемые версии CRM.</small></article>':'')+
   '<details><summary>Как устроен замер</summary><p>Пакеты поступают из обновлённого клиента. Периоды без полученных пакетов остаются без замера. Окно должно быть видно и в фокусе. Касание, прокрутка, нажатие или выбор фильтра запускают отсчёт на 60 секунд. Видимое неактивное окно в это время остаётся в показателе «В фокусе». Длительность измеряется в секундах, без записи текста, содержимого экрана и нажатых клавиш.</p><p>Среднее рассчитывается за даты, в которые есть активные секунды. В группе совпадающие даты суммируются по отдельным сотрудникам. Сравнение требует полных данных по обоим периодам. Пропуски связи могут уменьшить итог. Нативное приложение определяется по признаку оболочки, тип браузера — приблизительно.</p></details>'
  $('from').onchange=$('to').onchange=range
  $('clockBranch').onchange=e=>{branch=e.target.value;person='';render()}
  $('clockWho').onchange=e=>{person=e.target.value;render()}
  $('clockReset').onclick=()=>{from=monday(today);to=today;person=branch='';more=false;render()}
  parent.onclick=e=>{
   const b=e.target.closest('button')
   if(!b)return
   if(b.dataset.employeeId){const id=+b.dataset.employeeId;individual(profiles.find(p=>p.id===id),rows.filter(x=>x.profile===id));return}
   if(b.id==='toWeek'){$('weekTab').click();return}
   if(b.dataset.days){to=today;from=shift(today,1-Number(b.dataset.days))}
   else if(b.dataset.week){from=shift(monday(today),-7*Number(b.dataset.week));to=Number(b.dataset.week)?shift(from,6):today}
   else if(b.dataset.when){from=b.dataset.when;to=b.dataset.until}
   else if(b.id==='allScreens')more=!more
   else return
   render()
  }
 }
 render()
}
return clockView
})()
const $=id=>document.getElementById(id)
const months=[]
let latest=0,asOf=''
const yyyy=m=>2026+Math.floor((m-1)/12)
const shortMonth=m=>(m-1)%12+1
const pad=n=>String(n).padStart(2,'0')
const date=d=>pad(d%100)+'.'+pad(shortMonth(Math.floor(d/100)))+'.'+yyyy(Math.floor(d/100))
const fmt=n=>n.toLocaleString('ru-RU')
const safe=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const profile=x=>'<button data-profile="'+x.id+'">'+safe(x.name)+'</button><small>'+safe(x.branch)+'</small>'
const types={
 c:['Задачи','Закрытия с комментарием','Завершённые задачи с заполненным комментарием. Поле закрывшего точно совпало с одним именем из справочника. Системные закрытия, неподтверждённые имена и пустые комментарии исключены. Это текущее состояние задачи на дату среза.'],
 t:['Задачи','Отчёты менеджера','Событие отправки отчёта с указанным автором. Повторных отчётов по одной задаче может быть несколько. Журнал содержит 33 отправки по 19 задачам с 7 декабря. Закрытия и отчёты могут относиться к одной задаче.'],
 h:['Падающие клиенты','Закрытия по падающим клиентам','Подмножество закрытий с комментарием по задачам возврата клиентов. Можно закрыть через список задач. Это косвенное свидетельство работы с клиентом, просмотр аналитики здесь неизвестен.'],
 a:['ИИ','Успешные запросы ИИ','Успешные обращения серверного ядра. Одна команда может вызвать несколько обращений. Содержимое вопросов и ответов в отчёте отсутствует.'],
 d:['Голос','Голосовые запросы','Сумма суточных счётчиков запросов голосового сервиса. Может пересекаться с запросами ИИ.'],
 j:['ИИ','Ошибки запросов ИИ','Запросы со статусом ошибки. Отделены от успешных.'],
 u:['Голос','Озвучивания','Число вызовов синтеза речи. Может включать системное воспроизведение.'],
 w:['Календарь','Созданные встречи','Записи встреч по владельцу на дату создания. Встречу можно создать через помощника.'],
 n:['Календарь','Созданные напоминания','Напоминания по владельцу на дату создания. Доставка и автоматическая отправка не учитываются.'],
 f:['Календарь','Подготовки к встречам','Созданные материалы для подготовки к встрече по владельцу.'],
 e:['Календарь','Подтверждения уведомлений','По отметке seen_at. Можно перейти из уведомления или закрыть его. Это не число открытий календаря.'],
 o:['Задачи','Подтверждения профиля клиента','Подтверждения с указанным исполнителем в журнале задач.'],
 z:['Задачи','Результаты по товарам','Записи по товарам визита с указанным исполнителем. Не подтверждают просмотр остатков.'],
 r:['Triovist','Переходы по задачам Triovist','Переходы по задачам, сопоставленные по учётной почте. Автоматическая сверка продаж и обновление ИИ исключены.'],
 k:['21vek','Обновления 21vek','Запросы обновления по инициатору. Автоматические обновления и простое чтение готовой таблицы не учитываются.'],
 g:['Маршруты','Черновики задач маршрута','Создание черновиков по полю created_by. Один запуск может сформировать несколько строк.'],
 m:['Маршруты','Изменения маршрутов','Сохранения и сбросы плана по автору.'],
 p:['Платежи','Отметки оплаты','Смена статуса на «оплачено» с привязкой к учётной записи по почте.'],
 b:['Стенды','События стендов','Только события со связанным профилем автора.'],
 s:['Ассортимент','Сканирования полки','Созданные сканирования по автору. Не свидетельствуют об открытии раздела остатков.'],
 l:['Переговоры','Тренировки переговоров','Создание записей в тренажёре по владельцу.'],
 y:['Клиенты','Заявки на новую точку','Заявки с указанным менеджером.'],
 x:['Клиенты','Заявки на архивирование','Заявки по отправителю на дату запроса.'],
 v:['Визиты','Записи визитов','Визиты без признака дубля, привязанные по менеджеру. Время синхронизации может отличаться от времени выезда.']
}
const main=['c','t','a','d','w','n','e']
const codes=Object.keys(types)
const allBranches=['Гомель','Витебск']
const lost='Журнал отражает сохранённые операции. Время и просмотры доступны на вкладке «Экранное время» с даты начала замера. Прочерк не означает отсутствие на работе.'
let data=[],shown=[],view='core'
function grid(cols,rows,cls=''){
 return '<div class="scroll"><table class="'+cls+'"><thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'
}
function popup(t,h){
 $('caption').textContent=t
 $('body').innerHTML=h
 if(!$('detail').open)$('detail').showModal()
 $('detail').scrollTop=0
}
const first=Object.create(null)
const period=()=>+$('period').value
const title=()=>safe($('period').selectedOptions[0].text)
function total(rows){
 const a={...rows[0],events:[],nums:{},dates:new Set()}
 for(const r of rows){
  for(const [d,counts] of Object.entries(r.days)){
   const stamp=100*r.month+Number(d)
   a.events.push([stamp,counts])
   for(const [k,n] of Object.entries(counts)){
    a.nums[k]=(a.nums[k]||0)+n
    if(k!=='v')a.dates.add(stamp)
   }
  }
 }
 a.events.sort((u,v)=>u[0]-v[0])
 a.end=Math.max(...rows.map(y=>100*y.month+new Date(Date.UTC(2026,y.month,0)).getUTCDate()))
 a.start=Math.min(...rows.map(y=>y.month*100+1))
 a.before=rows.length===1&&a.end<a.joined
 return a
}
function cell(x,k){
 if(x.before)return '<span title="Профиль ещё не создан">·</span>'
 if(!first[k]||first[k]>x.end)return '<span class="missing" title="Первые записи источника позже периода">н/д</span>'
 if(!x.nums[k])return '—'
 return '<button class="amount" data-record="'+k+'" data-person="'+x.id+'">'+fmt(x.nums[k])+'</button>'
}
function selected(id,m=period()){return total(data.filter(r=>r.id===id&&(!m||r.month===m)))}
function openRecords(x,k){
 const days=x.events.filter(([,a])=>a[k])
 popup(types[k][1],'<p><b>'+safe(x.name)+' · '+title()+'</b></p><p>'+types[k][2]+'</p><p>Первые записи источника в базе · '+date(first[k])+'</p>'+grid(['Дата · Беларусь','Количество'],days.map(([day,vals])=>[date(day),fmt(vals[k])]))+'<p>Итого за период · <b>'+fmt(x.nums[k])+'</b></p>')
}
function method(){
 popup('Откуда взяты цифры','<p>Актуально на '+asOf+'. Отчёт включает все профили, в том числе общие и служебные. Действия общего профиля нельзя приписать одному сотруднику.</p><p>Учитываем даты записей по Беларуси, с 29 июня 2026 года по текущую дату. Точка означает период до создания профиля. «н/д» означает, что первые записи источника появились позднее. «—» означает, что совпадений за период не найдено. Начало доступной истории может отличаться от даты запуска функции.</p><p>Одна операция может попасть в несколько журналов. Показатели не складываются в балл или общее количество действий. '+lost+'</p>'+codes.map(k=>'<p><b>'+types[k][1]+' · с '+date(first[k])+'</b><br>'+types[k][2]+'</p>').join(''))
}
function cards(xs){
 const x=total(data.filter(r=>xs.some(y=>y.id===r.id)&&(!period()||r.month===period())))
 const value=k=>x.nums[k]||(!first[k]||first[k]>x.end?'н/д':'—')
 const blocks=[['Профили CRM',xs.length,'Созданы к концу периода: '+xs.filter(a=>!a.before).length],['Задачи с комментарием',value('c'),'Закрыто за период'],['Отчёты по задачам',value('t'),'Журнал с 07.12.2026'],['Успешные запросы ИИ',value('a'),'История с 28.10.2026']]
 return '<div class="columns">'+blocks.map(([s,v,n])=>'<article>'+s+'<b>'+v+'</b><small>'+n+'</small></article>').join('')+'</div>'
}
function employeeTable(xs){
 const groups={core:['Задачи, ИИ и календарь',main],tasks:['Задачи и отчётность',['c','t','h','o','z','g']],ai:['ИИ и голос',['a','j','d','u']],calendar:['Календарь',['w','n','f','e']],extra:['Остальные инструменты',['r','k','m','b','s','l','x','y','p']]}
 const headers={c:'Закрыто<br>с коммент.',t:'Отчёты<br>по задачам',a:'ИИ<br>успешно',d:'Голосовые<br>запросы',w:'Встречи',n:'Напоминания',e:'Уведомления<br>подтверждены'}
 const cols=groups[view][1]
 return '<article><div class="line"><h2>Пользователи · '+xs.length+'</h2><select id="group" aria-label="Группа инструментов">'+Object.entries(groups).map(([v,[s]])=>'<option value="'+v+'" '+(v===view?'selected':'')+'>'+s+'</option>').join('')+'</select></div><p class="legend">Имя открывает карточку. Нажмите на число для проверки по датам.</p>'+
 grid(['Сотрудник',...cols.map(k=>'<button class="source" data-code="'+k+'">'+(headers[k]||types[k][1])+'</button>')],xs.map(x=>[profile(x)+(x.before?'<small>Профиль с '+date(x.joined)+'</small>':''),...cols.map(k=>cell(x,k))]),'people')+
 '<small>н/д — нет истории за период. Прочерк — нет записей. Точка — профиль ещё не создан.</small><p class="legend">ИИ и голос могут относиться к одной операции. Отчёт и закрытие задачи также могут пересекаться.</p></article>'
}
function coverage(xs){
 const evidence=[
  ['Аналитика продаж','Открытие отчёта, применение фильтров и выгрузка'],
  ['ПДЗ','Просмотр просрочки и карточки долга'],
  ['Падающие клиенты','Открытие списка, выбор клиента и просмотр причин снижения','h'],
  ['Остатки','Поиск товара, наличие по складам и проверка замен'],
  ['Календарь','Открытие календаря и чтение события','e']
 ]
 return '<article class="limits"><div class="line"><h2>Какие разделы открывали</h2><button id="panel">Экранное время</button></div><p>'+lost+'</p>'+
 '<div class="context">'+evidence.map(([s,t,k])=>{
   const n=xs.reduce((sum,x)=>sum+(x.nums[k]||0),0)
   return '<div><b>'+s+'</b><small>'+t+'</small><div class="missing">Нет истории просмотров</div>'+(n?'<small>'+types[k][1]+' · '+n+'</small>':'')+'</div>'
 }).join('')+'</div><p>Задачи по падающим клиентам доступны и в списке задач. Уведомление можно закрыть без перехода в календарь.</p></article>'
}
function trend(xs,k){
 const values=months.map((m,i)=>{
  const rows=data.filter(a=>a.month===i+6&&xs.some(x=>x.id===a.id)&&a.joined<100*(a.month+1))
  const n=rows.length?total(rows).nums[k]:null
  return n||null
 })
 const peak=Math.max(1,...values)
 return '<article><div class="line"><h2>По месяцам</h2><select id="series" aria-label="Показатель графика">'+codes.filter(i=>i!=='v').map(i=>'<option value="'+i+'" '+(k===i?'selected':'')+'>'+types[i][1]+'</option>').join('')+'</select></div>'+
 '<div class="histogram">'+values.map((n,i)=>'<button data-month="'+(i+6)+'" class="'+(period()===i+6?'chosen':'')+'"><strong>'+(n||'—')+'</strong><span style="height:'+Math.round(115*n/peak)+'px"></span><small>'+months[i].slice(0,3)+'</small></button>').join('')+'</div><small>Показатель по выбранным профилям за всю историю. Первый и текущий месяцы неполные. Нажмите на месяц, чтобы сменить период.</small></article>'
}
function detail(x){
 const rows=data.filter(r=>r.id===x.id)
 const history=rows.map(y=>total([y]))
 const active=codes.filter(k=>k!=='v'&&x.nums[k])
 const byDay=x.events.filter(([,d])=>Object.keys(d).some(k=>k!=='v'))
 const days=byDay.map(([stamp,vals])=>[date(stamp),Object.entries(vals).filter(([k])=>k!=='v').map(([k,v])=>types[k][1]+' · '+v).join('<br>')])
 const events=active.length?grid(['Операция','Записей','Дат с записями'],active.map(k=>[types[k][1],x.nums[k],byDay.filter(([,d])=>d[k]).length])):'<p>Подтверждённых записей по этим инструментам нет.</p>'
 popup(x.name,'<small>'+safe(x.branch)+' · '+title()+' · Беларусь · Профиль с '+date(x.joined)+'</small><p>'+lost+'</p><article><h2>События без визитов</h2>'+events+'</article><article><h2>История</h2>'+grid(['Месяц','Даты¹','Закрытия²','Отчёты','ИИ','Голос','Встречи','Уведомления'],history.map(y=>[months[y.month-6]+' '+yyyy(y.month),y.dates.size||'—',...['c','t','a','d','w','e'].map(k=>y.before?'·':y.nums[k]||(!first[k]||first[k]>y.end?'н/д':'—'))]))+'<small>¹ Разные даты без визитов. ² Закрыто с комментарием. Уведомления учтены по дате подтверждения.</small></article>'+
 (days.length?'<article><h2>По датам · '+title()+'</h2>'+grid(['Дата','Подтверждённые записи'],days,'daylist')+'</article>':'')+'<p>Визиты за выбранный период отдельно · '+(x.nums.v||'—')+'</p>')
}
let graph='c'
function render(){
 const branch=$('branch').value
 const matches=data.filter(x=>!branch||x.branch===branch)
 const old=$('employee').value
 const opts=new Map(matches.map(x=>[String(x.id),x.name]))
 $('employee').replaceChildren(new Option('Все пользователи',''),new Option('Менеджеры филиалов','managers'),...[...opts].map(([id,name])=>new Option(name,id)))
 if(opts.has(old)||old==='managers')$('employee').value=old
 const choice=$('employee').value
 shown=matches.filter(r=>r.month===(period()||latest)&&(!choice|| (choice==='managers'?r.manager:String(r.id)===choice))).map(r=>selected(r.id))
 shown.sort((x,y)=>Number(y.manager)-Number(x.manager)||x.name.localeCompare(y.name,'ru'))
 if(!shown.length){
  $('out').innerHTML='<article>Нет отдельных профилей менеджеров для этого филиала. <button id="all">Показать все профили</button></article>'
  $('all').onclick=()=>{$('employee').value='';render()}
  return
 }
 const warning='<p class="coverage">Беларусь · История операций. Данные по разделам доступны на вкладке «Экранное время» с момента подключения.</p>'
 $('out').innerHTML=cards(shown)+warning+employeeTable(shown)+coverage(shown)+'<div id="trend">'+trend(shown,graph)+'</div><details><summary>Визиты отдельно</summary>'+grid(['Сотрудник','Записи визитов'],shown.map(x=>[profile(x),cell(x,'v')]))+'</details>'
 $('group').onchange=e=>{view=e.target.value;render()}
 $('panel').onclick=()=>tab('clock')
 $('trend').onchange=e=>{graph=e.target.value;$('trend').innerHTML=trend(shown,graph)}
}
$('reset').onclick=()=>{$('branch').value=$('employee').value='';$('period').value=String(latest);view='core';graph='c';render()}
for(const id of ['period','branch','employee'])$(id).onchange=render
$('out').onclick=e=>{
 const b=e.target.closest('button')
 if(!b)return
 if(b.dataset.profile!==undefined)detail(selected(+b.dataset.profile))
 if(b.dataset.code)popup(types[b.dataset.code][1],'<p>'+types[b.dataset.code][2]+'</p><p>Первая запись в источнике · '+date(first[b.dataset.code])+'</p>')
 if(b.dataset.record)openRecords(selected(+b.dataset.person),b.dataset.record)
 if(b.dataset.month){$('period').value=b.dataset.month;render()}
}
$('close').onclick=()=>$('detail').close()
$('method').onclick=method
function tab(id){
 for(const [k,v] of [['monthly','monthly'],['clock','times'],['week','weekly'],['journal','archive']]){
   $(v).hidden=id!==k
   $(k+'Tab').setAttribute('aria-pressed',String(id===k))
 }
 window.scrollTo(0,0)
}
for(const k of ['monthly','clock','week','journal'])$(k+'Tab').onclick=()=>tab(k)
let channel=null
function exit(){
 data=[];document.body.replaceChildren()
 channel?.postMessage('close')
}
$('stop').onclick=exit
$('refresh').onclick=()=>location.reload()
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('detail').open)exit()},true)
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
if(window.parent===window)document.body.textContent='Для просмотра войдите в CRM и откройте «Рабочий день → Активность CRM».'
window.addEventListener('message',e=>{
 if(e.source!==window.parent||window===window.parent||e.origin!==location.origin||e.data!=='crm-usage-init'||!e.ports[0]||channel)return
 channel=e.ports[0]
 channel.onmessage=({data:r})=>{
  if(!r.ok){
    $('monthly').innerHTML=$('times').innerHTML='<article>Отчёт недоступен. Проверьте личный вход и нажмите «Обновить».</article>'
    return
  }
  init(r.payload)
 }
 channel.postMessage('read')
 let lastPulse=0
 const pulse=e=>{
  if(!e.isTrusted||document.hidden||performance.now()-lastPulse<1500)return
  lastPulse=performance.now();channel.postMessage('activity')
 }
 for(const type of ['pointerdown','keydown','wheel','touchstart'])document.addEventListener(type,pulse,{capture:true,passive:true})
 setInterval(()=>{if(!document.hidden)channel.postMessage('check')},60000)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)channel.postMessage('check')})
 setTimeout(exit,900000)
})
function monthlyView(payload){
 const local=t=>new Date(Date.parse(t)+10800000).toISOString()
 const shift=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10)
 const host=$('monthly')
 const users=payload.people.filter(p=>p.month===6)
 const start=local(payload.since).slice(0,10)
 const cutoff=shift(payload.today,-399)
 const firstDay=start>cutoff?start:cutoff
 const current=payload.today.slice(0,7)
 let month=current,branch='',col='total',chosen='',descending=true
 const keys=reportSections
 const label=i=>i==='total'?'Всего':sections[i]
 const fmt=n=>n>=3600?Math.floor(n/3600)+' ч '+Math.floor(n%3600/60)+' мин '+n%60+' с':n>=60?Math.floor(n/60)+' мин '+n%60+' с':n+' с'
 const dateLabel=d=>d.split('-').reverse().join('.')
 const title=m=>new Date(m+'-01T00:00:00Z').toLocaleString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'}).replace(/ г\.$/,'')
 const get=(r,k)=>k==='total'?r.active:r.sections[k]?.[0]||0
 const sum=(rs,k)=>rs.reduce((a,r)=>a+get(r,k),0)
 const opts=(pairs,v)=>pairs.map(([x,l])=>'<option value="'+x+'" '+(String(x)===v?'selected':'')+'>'+safe(l)+'</option>').join('')
 const periods=[]
 for(let m=current;m>='2026-06';m=shift(m+'-01',-1).slice(0,7))periods.push([m,title(m)])
 const branches=['Гомель','Витебск'].filter(b=>users.some(p=>p.branch===b))
 function render(){
  const columns=chosen===''?keys:[Number(chosen)]
  const rows=payload.time.filter(r=>r.day.startsWith(month)&&r.day>=firstDay)
  const roster=users.filter(p=>!branch||p.branch===branch).map(p=>({...p,rs:rows.filter(r=>r.profile===p.id)}))
  const measured=roster.filter(p=>p.rs.length)
  const totals=k=>measured.reduce((n,p)=>n+sum(p.rs,k),0)
  const abcMissing=rs=>!rs.some(r=>r.day>=abcStart&&r.sections[31])
  const metric=k=>(k===31&&abcMissing(rows))||!measured.length?'н/д':fmt(totals(k))
  const max=Math.max(1,...measured.map(p=>sum(p.rs,'total')))
  const sort=(a,b)=>a.name.localeCompare(b.name,'ru')
  roster.sort((a,b)=>Number(!!b.rs.length)-Number(!!a.rs.length)||(col==='name'?sort(a,b)*(descending?-1:1):(sum(a.rs,col)-sum(b.rs,col))*(descending?-1:1))||sort(a,b))
  const header=k=>'<th scope="col"><button data-sort="'+k+'">'+(k==='name'?'Сотрудник':label(k))+(k===col?(descending?' ↓':' ↑'):'')+'</button></th>'
  const row=p=>'<tr><th scope="row">'+(p.rs.length?'<button data-row="'+p.id+'" data-key="total">'+safe(p.name)+'</button>':safe(p.name))+'</th>'+['total',...columns].map(k=>{
    const n=sum(p.rs,k)
    if(!p.rs.length)return '<td>'+(k==='total'?'Нет замера':'·')+'</td>'
    if(k===31&&abcMissing(p.rs))return '<td title="Отдельных замеров ABC пока нет">н/д</td>'
    if(!n)return '<td>—</td>'
    return '<td><button data-row="'+p.id+'" data-key="'+k+'" title="'+n+' с · по дням" style="--pct:'+100*n/max+'%">'+fmt(n)+'</button></td>'
  }).join('')+'</tr>'
  const from=month+'-01'>firstDay?month+'-01':firstDay
  const to=month===current?payload.today:shift(shift(month+'-01',32).slice(0,7)+'-01',-1)
  const intro=month<firstDay.slice(0,7)?'За этот месяц нет замеров времени. Сбор начался '+dateLabel(start)+'. Действия за месяц доступны во вкладке «Журнал операций».':
   'Замеры с '+dateLabel(from)+(from===start?' в '+local(payload.since).slice(11,16):'')+' по '+dateLabel(to)+'. «Всего» учитывает активное время во всей CRM, включая разделы за пределами таблицы.'
  host.innerHTML='<div class="filters"><label>Месяц<select id="mxMonth">'+opts(periods,month)+'</select></label><label>Филиал<select id="mxBranch">'+opts([['','Все филиалы'],...branches.map(b=>[b,b])],branch)+'</select></label><label>Раздел<select id="mxSection">'+opts([['','Все разделы'],...keys.map(k=>[k,label(k)])],chosen)+'</select></label><button id="mxReset">Сбросить</button></div>'+
  '<div class="mxnote">'+intro+'</div><div class="mxwrap"><table><thead><tr>'+['name','total',...columns].map(header).join('')+'</tr></thead><tbody><tr class="mxsum"><th>С замерами · '+measured.length+' из '+roster.length+'</th>'+['total',...columns].map(k=>'<td>'+metric(k)+'</td>').join('')+'</tr>'+roster.map(row).join('')+'</tbody></table></div>'+
  '<p class="mxhint">Нажмите на время, чтобы увидеть дни. Нажмите на заголовок для сортировки. Прокрутите вправо для остальных разделов.</p><p class="mxhint">— Нет активных секунд в разделе по полученным замерам.　· Нет данных сотрудника.　н/д Нет отдельного замера ABC. С 30.12.2026 обновлённая CRM учитывает ABC отдельно. Ранее он входил в аналитику.</p>'
  $('mxMonth').onchange=e=>{month=e.target.value;render()}
  $('mxBranch').onchange=e=>{branch=e.target.value;render()}
  $('mxSection').onchange=e=>{chosen=e.target.value;col=chosen===''?'total':Number(chosen);descending=true;render()}
  $('mxReset').onclick=()=>{month=current;branch=chosen='';col='total';descending=true;render()}
  host.onclick=e=>{
   const b=e.target.closest('button')
   if(!b)return
   if(b.dataset.sort){
    const k=b.dataset.sort
    const next=['total','name'].includes(k)?k:Number(k)
    const pos=host.querySelector('.mxwrap').scrollLeft
    descending=col===next?!descending:next!=='name'
    col=next;render();host.querySelector('.mxwrap').scrollLeft=pos
   }
   if(b.dataset.row){
    const p=roster.find(x=>String(x.id)===b.dataset.row)
    const k=b.dataset.key==='total'?'total':Number(b.dataset.key)
    const days=p.rs.filter(r=>get(r,k)).sort((a,b)=>a.day.localeCompare(b.day))
    popup(p.name+' · '+label(k),'<p>'+title(month)+' · '+sum(days,k)+' с</p><table><thead><tr><th>Дата</th><th>Активное время</th><th>Доля за день</th></tr></thead><tbody>'+days.map(r=>'<tr><td>'+dateLabel(r.day)+'</td><td>'+fmt(get(r,k))+'</td><td>'+Math.round(get(r,k)*100/r.active)+'%</td></tr>').join('')+'</tbody></table>')
   }
  }
 }
 render()
}
function init(payload){
 monthlyView(payload)
 tab("monthly")
 data=payload.people
 const clock=new Date(Date.parse(payload.at)+10800000).toISOString()
 asOf=clock.slice(0,10).split('-').reverse().join('.')+' '+clock.slice(11,16)
 $('asof').textContent='Беларусь · '+asOf
 latest=Math.max(...data.map(x=>x.month))
 for(let i=6;i<=latest;i++){
   const v=new Date(Date.UTC(2026,i-1,1)).toLocaleDateString('ru-RU',{month:'long'})
   months.push(v[0].toUpperCase()+v.slice(1))
 }
 for(const row of data)for(const [d,o] of Object.entries(row.days))for(const k of Object.keys(o))first[k]=Math.min(first[k]||Infinity,row.month*100+Number(d))
 months.forEach((v,i)=>$('period').add(new Option(v+' '+yyyy(i+6)+(i===0||i+6===latest?' *':''),i+6)))
 $('branch').replaceChildren(new Option('Все пользователи CRM',''),...allBranches.map(x=>new Option(x,x)))
 $('employee').add(new Option('Все пользователи',''))
 $('reset').click()
 weekView(data,types,safe,popup,()=>$('clockTab').click(),method,payload.today)
 clockView(payload,safe,grid,popup)
}
