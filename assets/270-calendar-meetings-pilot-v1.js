/* Calendar and meetings v2. Personal owner-RLS records, scoped read-only preparation.
 * Only explicit save/confirm gestures write meeting records. No background invitations. */
(function(window,document){
'use strict';
if(window.crmMeetingPlannerPilotV1)return;
const EXCLUDED='bcc330b8-9100-4c60-b87f-22a36988fc97',ENDPOINT='crm-meeting-prepare-v2';
const state={actor:'',focus:'',meetings:[],loaded:false,loading:false,loadError:'',meetingSeq:0,
 briefing:null,coverage:null,briefLoading:false,briefError:'',briefSeq:0,selected:new Set(),meetingId:'',editor:null,notice:'',saving:false,preparationId:'',directory:[],directoryLoading:false,directoryError:'',fieldErrors:{},deliveryStatus:[]};
const $=id=>document.getElementById(id),safe=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const one=()=>typeof db!=='undefined'?db:window.db;
const userId=()=>{try{return String(currentUser?.id||'');}catch{return '';}};
const authorized=()=>{try{return !!userId()&&userId()!==EXCLUDED&&currentProfile?.id===userId()&&currentProfile?.role!=='auditor_pending'&&$('app')?.style.display!=='none';}catch{return false;}};
const dateMinsk=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const utc=d=>new Date(d+'T12:00:00Z'),iso=d=>d.toISOString().slice(0,10),move=(d,n)=>iso(new Date(utc(d).getTime()+n*86400000));
const monthMove=(d,n)=>{const x=utc(d),last=new Date(Date.UTC(x.getUTCFullYear(),x.getUTCMonth()+n+1,0)).getUTCDate();return iso(new Date(Date.UTC(x.getUTCFullYear(),x.getUTCMonth()+n,Math.min(x.getUTCDate(),last),12)));};
const monthTitle=d=>utc(d).toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});
const shortDate=d=>utc(d).toLocaleDateString('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'});
const dayOf=x=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(x));
const time=x=>new Date(x).toLocaleTimeString('ru-RU',{timeZone:'Europe/Minsk',hour:'2-digit',minute:'2-digit'});
const button=(attrs,text,strong=false)=>'<button type="button" class="cmp-btn'+(strong?' strong':'')+'" '+attrs+'>'+text+'</button>';
const selectedMeeting=()=>state.meetings.find(x=>x.id===state.meetingId)||null;
const context=()=>({focus:state.focus,month:state.focus.slice(0,7),meeting_id:selectedMeeting()?.is_owner===false?null:state.meetingId||null,preparation_id:state.preparationId||null,topic_ids:[...state.selected]});
function clear(){state.meetingSeq++;state.briefSeq++;Object.assign(state,{meetings:[],loaded:false,loading:false,loadError:'',briefing:null,coverage:null,briefLoading:false,briefError:'',selected:new Set(),meetingId:'',editor:null,notice:'',saving:false,preparationId:'',directory:[],directoryLoading:false,directoryError:'',fieldErrors:{},deliveryStatus:[]});}
function invalidate(){state.preparationId='';state.briefSeq++;state.briefing=null;state.coverage=null;state.briefLoading=false;state.briefError='';state.selected.clear();}
function days(){const first=state.focus.slice(0,7)+'-01',start=move(first,-((utc(first).getUTCDay()+6)%7));return Array.from({length:42},(_,i)=>move(start,i));}
function meetingList(day){const from=Date.parse(day+'T00:00:00+03:00'),to=from+86400000;return state.meetings.filter(x=>x.status!=='cancelled'&&Date.parse(x.starts_at)<to&&Date.parse(x.starts_at)+x.duration_minutes*60000>from);}
function calendar(){const today=dateMinsk();return '<div class="cmp-calendar"><div class="cmp-weekdays">'+['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(x=>'<span>'+x+'</span>').join('')+'</div><div class="cmp-daygrid is-month">'+days().map(d=>'<button type="button" aria-label="'+d+', встреч: '+meetingList(d).length+'" data-cmp-date="'+d+'" class="cmp-day'+(d===state.focus?' selected':'')+(d===today?' today':'')+'" aria-pressed="'+(d===state.focus)+'"><strong>'+Number(d.slice(8))+'</strong><small>'+safe(shortDate(d))+'</small><b>'+(meetingList(d).length||'')+'</b></button>').join('')+'</div></div>';}
function meetingCards(){
 if(state.loadError)return '<p class="cmp-error">Не удалось прочитать календарь: '+safe(state.loadError)+'. Это не означает, что встреч нет.</p>';
 if(!state.loaded)return '<p class="cmp-muted">'+(state.loading?'Загружаю встречи…':'Обновите календарь.')+'</p>';
 const rows=meetingList(state.focus);if(!rows.length)return '';
 return rows.map(x=>'<article class="cmp-meeting'+(x.id===state.meetingId?' selected':'')+'"><div class="cmp-meeting-time">'+safe(time(x.starts_at))+'</div><div><b>'+safe(x.title)+'</b><p class="cmp-muted">'+safe(x.purpose)+'</p><small>'+x.duration_minutes+' мин · '+safe(x.format==='remote'?'Онлайн':x.format==='in_person'?'Очно':'Внутренняя встреча')+'</small>'+(x.participants?.length?'<small>Участники: '+safe(x.participants.join(', '))+(x.participant_ids?.length?' · приглашения созданы':'')+'</small>':'')+(x.is_owner===false?'<p class="cmp-muted">Организатор: '+safe(x.organizer)+'</p>':'')+button('data-cmp-meeting="'+x.id+'"',x.id===state.meetingId?'✓ Выбрано':x.is_owner===false?'Открыть приглашение':'Открыть повестку')+(x.is_owner===false?'':button('data-cmp-edit="'+x.id+'"','Изменить / перенести')+button('data-cmp-cancel="'+x.id+'"','Отменить встречу'))+'</div></article>').join('');
}
function combinedCards(){const primary=state.briefing?.cards||[],known=new Set(primary.map(x=>x.id));const more=(state.coverage?.signals||[]).filter(x=>!known.has(x.domain)).map(x=>({...x,level:x.priority}));return [...primary,...more].sort((a,b)=>({high:0,medium:1,unknown:2,info:3}[a.level]-{high:0,medium:1,unknown:2,info:3}[b.level]));}
function briefCards(){
 const errors=state.briefError?'<p class="cmp-error">Обновление не выполнено: '+safe(state.briefError)+'. Ранее полученные данные нельзя считать обновлёнными.</p>':'';
 if(!state.briefing)return errors+'<p class="cmp-muted">'+(state.briefLoading?'Лера проверяет разрешённые источники…':'Подготовьте совещание для выбранного месяца.')+'</p>';
 const labels={high:'Высокий приоритет',medium:'Требует внимания',info:'Информация',unknown:'Нет подтверждённых данных'};
 return errors+'<p class="cmp-source-note">Период продаж: '+safe(monthTitle(state.focus))+' · '+safe(state.briefing.scope)+' · Обновлено '+safe(new Date(state.briefing.generated_at).toLocaleString('ru-RU',{timeZone:'Europe/Minsk'}))+'</p>'+combinedCards().map(c=>'<article class="cmp-topic"><span class="cmp-tag '+safe(c.level)+'">'+safe(labels[c.level]||labels.medium)+'</span><h4>'+safe(c.title)+'</h4><p><b>Факт:</b> '+safe(c.fact)+'</p><p><b>Почему:</b> '+safe(c.reason||'Контрольный признак требует проверки в разделе.')+'</p><p><b>Предлагаю:</b> '+safe(c.action)+'</p><p class="cmp-muted">Источник: '+safe(c.source)+' · дата отчёта: '+safe(c.as_of||'не подтверждена')+'</p>'+button('data-cmp-topic="'+safe(c.id)+'"',(state.selected.has(c.id)?'✓ В повестке':'+ В повестку'),state.selected.has(c.id))+'</article>').join('')+'<details><summary>Ограничения и свежесть данных</summary>'+(state.briefing.warnings||[]).map(x=>'<p class="cmp-muted">'+safe(x)+'</p>').join('')+'</details>';
}
function agendaText(){const m=selectedMeeting(),topics=combinedCards().filter(x=>state.selected.has(x.id));const saved=m?.agenda?.topics||[];const use=topics.length?topics:saved;if(!use.length)return '';return 'Повестка · '+(m?m.title:shortDate(state.focus))+'\nАналитический месяц: '+state.focus.slice(0,7)+'\n'+use.map((x,i)=>(i+1)+'. '+x.title+'\n'+x.fact+'\nПредлагаю: '+x.action+'\nИсточник: '+x.source).join('\n\n')+'\nРешения и поручения создаются только после подтверждения.';}
function captureEditor(){if(!state.editor)return;const old=state.editor.values||{},val=(id,fallback)=>$(id)?.value??fallback;
 state.editor.values={title:val('cmp-title',old.title),purpose:val('cmp-purpose',old.purpose),date:val('cmp-date-input',old.date),time:val('cmp-time-input',old.time),duration:val('cmp-duration',old.duration),reminder:val('cmp-reminder',old.reminder),participant_ids:document.querySelectorAll?Array.from(document.querySelectorAll('[data-cmp-participant]')).filter(x=>x.checked).map(x=>x.value):old.participant_ids||[]};
}
async function directoryLoad(){if(!window.crmCalendarInvitesV3||state.directoryLoading||state.directory.length)return;const actor=userId();state.directoryLoading=true;state.directoryError='';try{const people=await window.crmCalendarInvitesV3.directory();if(actor===userId())state.directory=people;}catch{if(actor===userId())state.directoryError='Не удалось загрузить сотрудников. Повторите загрузку; приглашения без выбора участников не отправляются.';}finally{if(actor===userId()){state.directoryLoading=false;draw();}}}
async function deliveryLoad(){const m=selectedMeeting();state.deliveryStatus=[];if(!m||m.is_owner===false||!window.crmCalendarInvitesV3)return;const id=m.id,actor=userId();try{const rows=await window.crmCalendarInvitesV3.status(id);if(actor===userId()&&state.meetingId===id){state.deliveryStatus=rows;draw();}}catch{}}
function deliveryPanel(){if(!state.deliveryStatus.length)return '';const status={pending:'Уведомление в очереди',sending:'Отправляется',sent:'Передано службе уведомлений',partial:'Часть каналов недоступна',failed:'Ошибка доставки',unknown:'Доставка не подтверждена',no_channel:'Нет подключённого Telegram или push',cancelled:'Отправка отменена'};return '<section class="cmp-delivery"><h4>Участники и уведомления</h4>'+state.deliveryStatus.map(x=>'<p><b>'+safe(x.name)+'</b> · '+safe(status[x.delivery?.status]||'Приглашение создано')+(x.seen_at?' · прочитано в CRM':' · прочтение не подтверждено')+'</p>').join('')+button('data-cmp-delivery','Обновить доставку')+'</section>';}
function editor(){if(!state.editor)return '';const m=state.editor.id?state.meetings.find(x=>x.id===state.editor.id):null,v=state.editor.values||{},e=state.fieldErrors,picked=v.participant_ids||m?.participant_ids||[];
 const error=k=>e[k]?'<span class="cmp-field-error" role="alert">'+safe(e[k])+'</span>':'',attrs=k=>e[k]?' aria-invalid="true"':'';
 return '<section class="cmp-panel cmp-editor"><h3>'+(m?'Изменить встречу':'Новая встреча')+'</h3><div class="cmp-form"><label>Название · обязательно<input id="cmp-title" minlength="3" maxlength="160"'+attrs('title')+' value="'+safe(v.title??m?.title??'')+'" placeholder="Например: план продаж">'+error('title')+'</label><label>Цель · необязательно<textarea id="cmp-purpose" maxlength="800" placeholder="Что нужно обсудить">'+safe(v.purpose??m?.purpose??'')+'</textarea></label><label>Дата<input id="cmp-date-input" type="date"'+attrs('date')+' value="'+safe(v.date??(m?dayOf(m.starts_at):state.focus))+'">'+error('date')+'</label><label>Время · Минск<input id="cmp-time-input" type="time"'+attrs('time')+' value="'+safe(v.time??(m?time(m.starts_at):'10:00'))+'">'+error('time')+'</label><label>Продолжительность, мин<input id="cmp-duration" type="number" min="15" max="240"'+attrs('duration')+' value="'+safe(v.duration??m?.duration_minutes??60)+'">'+error('duration')+'</label><label>Напомнить перед началом<select id="cmp-reminder">'+Object.entries({0:'Без напоминания',15:'За 15 минут',30:'За 30 минут',60:'За час',1440:'За день'}).map(([k,label])=>'<option value="'+k+'"'+(Number(v.reminder??m?.reminder_minutes??15)===Number(k)?' selected':'')+'>'+label+'</option>').join('')+'</select></label></div><fieldset class="cmp-participants"><legend>Кого пригласить</legend><p class="cmp-muted">Выбранные сотрудники увидят встречу в своём календаре. Приглашения, изменения и отмены поступят в CRM; внешние уведомления — в подключённый Telegram и push.</p>'+(state.directoryLoading?'<p>Загружаю сотрудников…</p>':state.directoryError?'<p class="cmp-error">'+safe(state.directoryError)+'</p>'+button('data-cmp-directory','Загрузить сотрудников'):state.directory.map(x=>'<label><input type="checkbox" data-cmp-participant value="'+safe(x.id)+'"'+(picked.includes(x.id)?' checked':'')+'>'+safe(x.name)+(x.id===userId()?' (я)':'')+'<small>'+safe(x.telegram?'Telegram подключён':'CRM / подключённый push')+'</small></label>').join(''))+'</fieldset>'+button('data-cmp-save-meeting '+(state.saving?'disabled':''),state.saving?'Сохраняю…':'Подтвердить и сохранить',true)+button('data-cmp-editor-close','Закрыть')+'<p class="cmp-muted">Сохранение отправит приглашения выбранным участникам. Аналитическая повестка и ваши итоги остаются личными. Без участников сохраняется личная встреча.</p></section>';
}
function invitedPanel(m){return '<section class="cmp-panel"><h3>Приглашение · '+safe(m.title)+'</h3><p>Организатор: '+safe(m.organizer)+'</p><p>'+safe(shortDate(dayOf(m.starts_at)))+' · '+safe(time(m.starts_at))+' · Минск · '+m.duration_minutes+' мин.</p><p>'+safe(m.purpose||'Цель не указана.')+'</p><p class="cmp-muted">Встреча добавлена в ваш календарь. Изменить или отменить её может организатор. Личная аналитика организатора не передаётся.</p></section>';}
function draw(){const root=$('cmp-root');if(!root)return;
 if($('app')?.dataset?.activePage==='meeting-planner'&&$('topbar-title'))$('topbar-title').textContent='Календарь';
 const m=selectedMeeting();root.innerHTML='<header class="cmp-head"><div><h2>Календарь</h2></div><div class="cmp-row">'+button('data-cmp-refresh','↻ Обновить встречи')+button('data-cmp-voice','Лера',true)+'</div></header>'+(state.notice?'<p class="cmp-notice" role="status">'+safe(state.notice)+'</p>':'')+
 '<div class="cmp-row cmp-scope"><label>Дата совещания <input type="date" id="cmp-focus" value="'+state.focus+'"></label>'+button('data-cmp-apply-date','Выбрать дату')+'</div>'+editor()+
 '<div class="cmp-columns"><section class="cmp-panel"><div class="cmp-panel-title"><h3>Мой календарь</h3></div><div class="cmp-row cmp-date-nav">'+button('data-cmp-shift="-1"','‹')+'<b>'+safe(monthTitle(state.focus))+'</b>'+button('data-cmp-shift="1"','›')+button('data-cmp-today','Сегодня')+'</div>'+calendar()+(meetingList(state.focus).length?'<h4>Встречи · '+safe(shortDate(state.focus))+'</h4>':'')+meetingCards()+'<div class="cmp-row cmp-actions">'+button('data-cmp-new','+ Новая встреча',true)+(window.crmCalendarPersonalV1?button('data-cmp-direct-remind','+ Напоминание'):button('data-cmp-voice data-cmp-remind','Напомнить через Леру'))+button('data-cmp-connect','Открыть чаты')+(userId()==='544fb1e2-ef70-44de-bc62-e0e1596a4bfc'?button('data-cmp-gps','GPS · Первая ТТ'):'')+'</div><div id="cmp-personal-reminders"></div></section>'+
 (m?.is_owner===false?invitedPanel(m):'<section class="cmp-panel"><div class="cmp-panel-title"><h3>'+(m?'Повестка · '+safe(m.title):'Подготовка совещания')+'</h3>'+button('data-cmp-brief '+(state.briefLoading?'disabled':''),state.briefLoading?'Подготавливаю…':'Лера · Подготовить совещание',true)+'</div>'+briefCards()+
 (m?.agenda?.topics?.length?'<details><summary>Сохранённая повестка · '+m.agenda.topics.length+' тем</summary>'+m.agenda.topics.map(x=>'<p>'+safe(x.title)+'</p>').join('')+'</details>':'')+
 deliveryPanel()+'<div class="cmp-row cmp-actions">'+button('data-cmp-save-agenda '+(!m||!state.selected.size||state.saving?'disabled':''),'Сохранить повестку',true)+button('data-cmp-copy','Скопировать повестку')+'</div>'+(!m?'':'<label class="cmp-minutes">Решения и итоги<textarea id="cmp-minutes" maxlength="12000">'+safe(m.minutes||'')+'</textarea></label>'+button('data-cmp-save-minutes '+(state.saving?'disabled':''),'Подтвердить и сохранить итоги'))+'</section>')+'</div>';
 window.crmCalendarPersonalV1?.mount($('cmp-personal-reminders'),state.focus,days());
}
async function session(){const c=one(),r=await c.auth.getUser();if(r.error||r.data?.user?.id!==userId()||!authorized())throw Error('Сессия изменилась');return c;}
async function meetingsRefresh(){if(!authorized()||state.loading||!state.focus)return;const actor=userId(),seq=++state.meetingSeq;state.loading=true;state.loadError='';draw();try{
 const c=await session(),visible=days(),from=move(visible[0],-1)+'T00:00:00+03:00',to=move(visible.at(-1),1)+'T00:00:00+03:00';let rows=[];
 // Keyset pages: no 200-row truncation, stable ordering for equal start times.
 if(window.crmCalendarInvitesV3){rows=await window.crmCalendarInvitesV3.list(from,to);}else{let cursor=null;for(let page=0;page<100;page++){
  let q=c.from('crm_ai360_meetings_v1').select('id,title,kind,format,purpose,starts_at,duration_minutes,location,participants,client_name,status,agenda,minutes,updated_at').eq('owner_id',actor).eq('status','scheduled').gte('starts_at',from).lt('starts_at',to).order('starts_at',{ascending:true}).order('id',{ascending:true}).limit(200);
  if(cursor)q=q.or('starts_at.gt.'+cursor.starts_at+',and(starts_at.eq.'+cursor.starts_at+',id.gt.'+cursor.id+')');
  const r=await q;if(r.error)throw r.error;const data=r.data||[];rows.push(...data);if(data.length<200)break;cursor=data.at(-1);if(page===99)throw Error('Слишком много встреч: выберите более короткий период');
 }
 }
 if(seq!==state.meetingSeq||actor!==userId()||!authorized())return;state.meetings=rows;state.loaded=true;
 if(state.meetingId&&!selectedMeeting())state.meetingId='';
 }catch(e){if(seq===state.meetingSeq&&actor===userId()){state.loaded=false;state.loadError=String(e.message||e).slice(0,180);}}
 finally{if(seq===state.meetingSeq){state.loading=false;if(authorized())draw();}}}
async function deadline(promise,ms){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Источник не ответил вовремя. Обновите подготовку.')),ms);})]);}finally{clearTimeout(timer);}}
async function briefRefresh(){if(!authorized()||state.briefLoading)return;const actor=userId(),seq=++state.briefSeq;state.briefLoading=true;state.briefError='';const ctx=context();draw();try{
 const c=await session(),r=await deadline(c.functions.invoke(ENDPOINT,{body:{kind:'meeting_prepare',context:ctx}}),45000);
 if(r.error||r.data?.error)throw Error(r.data?.error||r.error.message);const d=r.data;
 if(d?.briefing?.mode!=='readonly'||!Array.isArray(d.briefing.cards)||!Array.isArray(d.coverage?.entries)||d.briefing.month!==ctx.month)throw Error('Некорректный ответ подготовки');
 if(seq!==state.briefSeq||actor!==userId()||!authorized())return;state.preparationId=d.preparation_id;state.briefing=d.briefing;state.coverage=d.coverage;state.selected=new Set(d.briefing.cards.filter(x=>x.attention).map(x=>x.id));state.notice='Подготовка готова. Причины приоритетов и ограничения показаны у источников.';
 }catch(e){if(seq===state.briefSeq&&actor===userId())state.briefError=String(e.message||e).slice(0,180);}
 finally{if(seq===state.briefSeq){state.briefLoading=false;if(authorized())draw();}}}
async function writeMeeting(m,patch){const c=await session(),r=await c.rpc('crm_calendar_update_v2',{p_id:m.id,p_expected:m.updated_at,p_patch:patch});if(r.error)throw r.error;return r.data;}
async function save(kind){if(state.saving||!authorized())return;const actor=userId(),m=selectedMeeting();let patch,row;
 try{
 if(kind==='meeting'){
  captureEditor();const v=state.editor.values,title=String(v.title||'').trim(),purpose=String(v.purpose||'').trim(),date=v.date,t=v.time,duration=Number(v.duration);state.fieldErrors={};
  if(title.length<3||title.length>160)state.fieldErrors.title='Введите название от 3 до 160 символов.';if(!/^20\d\d-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date+'T12:00Z'))||new Date(date+'T12:00Z').toISOString().slice(0,10)!==date)state.fieldErrors.date='Выберите корректную дату.';if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))state.fieldErrors.time='Укажите время встречи.';if(!Number.isInteger(duration)||duration<15||duration>240)state.fieldErrors.duration='От 15 до 240 минут.';if(Object.keys(state.fieldErrors).length)throw Error(Object.values(state.fieldErrors)[0]);
  patch={title,purpose,starts_at:new Date(date+'T'+t+':00+03:00').toISOString(),duration_minutes:duration,...(window.crmCalendarInvitesV3?{participant_ids:v.participant_ids||[],reminder_minutes:Number(v.reminder??15)}:{})};
 }else if(!m||m.is_owner===false)throw Error('Изменить встречу может только организатор');
 else if(kind==='agenda')patch={agenda:{version:2,context:context(),prepared_at:state.briefing?.generated_at||null,topics:combinedCards().filter(x=>state.selected.has(x.id)),coverage:state.coverage?.entries.map(({id,status,as_of})=>({id,status,as_of}))||[]}};
 else if(kind==='minutes')patch={minutes:$('cmp-minutes').value};
 else if(kind==='cancel'){if(!window.confirm('Отменить встречу «'+m.title+'»?'))return;patch={status:'cancelled'};}
 state.saving=true;
 const edit=kind==='meeting'&&state.editor?.id?state.meetings.find(x=>x.id===state.editor.id):m;
 if(kind==='meeting'&&!state.editor?.id){const c=await session(),r=await c.from('crm_ai360_meetings_v1').insert({...patch,owner_id:actor,kind:'meeting',format:'internal',source:'calendar_confirmed_v2'}).select('id').single();if(r.error)throw r.error;row=r.data;}
 else row=await writeMeeting(edit,patch);
 if(actor!==userId()||!authorized())return;
 if(kind==='meeting'){state.focus=dayOf(patch.starts_at);state.editor=null;invalidate();}
 state.meetingId=kind==='cancel'?'':row.id;state.notice=kind==='cancel'?'Встреча отменена. Участникам поставлено в очередь уведомление.':kind==='meeting'&&patch.participant_ids?.length?'Встреча сохранена. Приглашения созданы; доставка уведомлений проверяется отдельно ниже.':'Сохранено в личном календаре CRM.';
 await meetingsRefresh();void deliveryLoad();void window.crmCalendarInvitesV3?.poll?.();
 }catch(e){if(actor===userId()&&authorized())state.notice='Сохранение не подтверждено: '+String(e.message||e).replace('calendar_conflict','время пересекается с другой встречей').replace('meeting_changed_refresh','встреча уже изменена; обновите календарь').slice(0,240);}
 finally{if(actor===userId()){state.saving=false;if(authorized())draw();}}}
function render(){const root=$('cmp-root');if(!root)return;if(state.actor!==userId()){clear();state.actor=userId();state.focus=dateMinsk();}if(!authorized()){root.textContent='Нет доступа к календарю.';return;}draw();if(!state.loaded&&!state.loading)void meetingsRefresh();}
async function onClick(e){const target=e.target.closest?.('#page-meeting-planner button[data-cmp-date], #page-meeting-planner button');if(!target||!authorized())return;
 captureEditor();let reload=false;
 if(target.hasAttribute('data-cmp-date')){state.focus=target.dataset.cmpDate;reload=true;}
 else if(target.hasAttribute('data-cmp-apply-date')){const date=$('cmp-focus').value;if(!date)return;state.focus=date;reload=true;}
 else if(target.hasAttribute('data-cmp-today')){state.focus=dateMinsk();reload=true;}
 else if(target.hasAttribute('data-cmp-shift')){const d=Number(target.dataset.cmpShift);state.focus=monthMove(state.focus,d);reload=true;}
 else if(target.hasAttribute('data-cmp-refresh')){void meetingsRefresh();void window.crmCalendarPersonalV1?.refresh();return;}
 else if(target.hasAttribute('data-cmp-brief')){void briefRefresh();return;}
 else if(target.hasAttribute('data-cmp-topic')){const id=target.dataset.cmpTopic;state.selected.has(id)?state.selected.delete(id):state.selected.add(id);}
 else if(target.hasAttribute('data-cmp-meeting')){state.meetingId=target.dataset.cmpMeeting;invalidate();state.notice='Выбрана встреча.';void deliveryLoad();}
 else if(target.hasAttribute('data-cmp-new')){state.editor={};state.fieldErrors={};void directoryLoad();}
 else if(target.hasAttribute('data-cmp-edit')){state.editor={id:target.dataset.cmpEdit};state.fieldErrors={};void directoryLoad();}
 else if(target.hasAttribute('data-cmp-editor-close'))state.editor=null;
 else if(target.hasAttribute('data-cmp-directory')){void directoryLoad();return;}
 else if(target.hasAttribute('data-cmp-delivery')){void deliveryLoad();return;}
 else if(target.hasAttribute('data-cmp-save-meeting')){void save('meeting');return;}
 else if(target.hasAttribute('data-cmp-save-agenda')){void save('agenda');return;}
 else if(target.hasAttribute('data-cmp-save-minutes')){void save('minutes');return;}
 else if(target.hasAttribute('data-cmp-cancel')){state.meetingId=target.dataset.cmpCancel;void save('cancel');return;}
 else if(target.hasAttribute('data-cmp-copy')){const text=agendaText();if(!text){state.notice='Сначала выберите темы или сохранённую повестку.';}else{try{await navigator.clipboard.writeText(text);state.notice='Повестка скопирована.';}catch{window.prompt('Скопируйте повестку:',text);}}}
 else if(target.hasAttribute('data-cmp-gps')){if(typeof goPage==='function'){goPage('gps-control','GPS-контроль');setTimeout(()=>window.crmGPSFirstTTv1?.open(),350);}return;}
 else if(target.hasAttribute('data-cmp-connect')){if(typeof window.crmConnectOpen126==='function')void window.crmConnectOpen126();else state.notice='Чаты пока недоступны.';return;}
 else if(target.hasAttribute('data-cmp-direct-remind')){window.crmCalendarPersonalV1?.openForm(state.focus);return;}
 else if(target.hasAttribute('data-cmp-voice')){
  const panel='.rva-window:not([hidden]):not(.rva-mini), .rsa-branch-panel:not([hidden])';
  const opened=document.querySelector(panel);
  const launch=opened?null:document.querySelector('.rva-launch:not([hidden]), .rva-ai360-safe-launch:not([hidden]), .rsa-branch-launch:not([hidden]), .rsa-mobile-voice-launch:not([hidden])');
  if(opened||launch){
   launch?.click();
   if(target.hasAttribute('data-cmp-remind')){
    const focus=state.focus.split('-').reverse().join('.');
    window.setTimeout?.(()=>{
     if(!authorized()||$('app')?.dataset?.activePage!=='meeting-planner')return;
     const input=document.querySelector(panel)?.querySelector?.('.rva-input, input[type="text"], textarea');
     if(input&&!input.value){input.value='Напомни мне '+focus+' в ';input.focus();}
    },350);
   }
   return;
  }
  state.notice='Лера недоступна для этой учётной записи.';
 }
 else return;
 if(reload){invalidate();state.meetingId='';state.loaded=false;state.meetingSeq++;state.loading=false;}
 draw();if(reload)void meetingsRefresh();}
document.addEventListener('click',onClick);
document.addEventListener('input',e=>{if(e.target.closest?.('.cmp-editor'))captureEditor();});document.addEventListener('change',e=>{if(e.target.closest?.('.cmp-editor'))captureEditor();});
window.crmMeetingPlannerPilotV1=Object.freeze({openInvitation(id,day){if(!authorized())return;if(state.actor!==userId()){clear();state.actor=userId();}state.focus=day;state.meetingId=id;state.loaded=false;invalidate();render();},openReminder(day){if(!authorized()||!/^20\d\d-\d\d-\d\d$/.test(day))return;if(state.actor!==userId()){clear();state.actor=userId();}state.focus=day;state.meetingId='';state.loaded=false;state.meetingSeq++;state.loading=false;invalidate();render();},render,async refresh(){await meetingsRefresh();void deliveryLoad();},brief:briefRefresh,version:'meetings-v2',
 prepareAgentRequest(question,memory){if(!authorized()||$('app')?.dataset?.activePage!=='meeting-planner')return null;return {question,memory:{...memory,month:state.focus.slice(0,7)},meeting_context:context()};}});
})(window,document);
