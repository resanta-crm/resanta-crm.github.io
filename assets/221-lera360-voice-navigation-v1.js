/* Lera routes local commands through the same controls as the CRM menu.
   Search and form preparation are local. Saving still uses the CRM workflow. */
(function(root,doc){
'use strict';
if(root.crmAI360NavigateV1)return;

const exact=pattern=>new RegExp('^(?:'+pattern.source+')$',pattern.flags);
const menus=[
 ['dashboard','Центр управления','Главная',/центр(?:а|е)?\s+управлен(?:ие|ия)|главн(?:ая|ую)|дашборд|сводк[ауи]\s+филиала/iu],
 ['alerts','Сигналы','Главная',/сигнал[ыа]?|уведомлени[яе]|проверк[ау]\s+источников/iu],
 ['vip','ВИП-клиенты','Продажи',/(?:вип|vip)(?:[- ]клиент(?:ы|ов|ам))?/iu],
 ['sales','Продажи','Продажи',/продаж[иу](?:\s+филиала)?|выручк[ау]/iu],
 ['falling','Падающие клиенты','Продажи',/падающ(?:ие|их)(?:\s+клиент(?:ы|ов))?|падени[ея]\s+клиентов/iu],
 ['abc','ABC-анализ','Продажи',/(?:abc|аб[сц]|а\s+б\s+с|вбц|wbc)(?:[- ]анализ)?/iu],
 ['triovist','Триовист','Продажи',/трио?вист(?:а|е)?|21(?:\s*век|vek)(?:\.by)?/iu],
 ['managers','Менеджеры','Продажи',/менеджер(?:ы|ов)|kpi|кпи|план[- ]факт(?:\s+менеджеров)?/iu],
 ['negotiations','Переговоры','Продажи',/переговор[ыа]|истори[яю]\s+переговоров|транскрибаци[яю]/iu],
 ['clients','Клиенты','Клиенты',/клиент(?:ы|ов)|список\s+клиентов|клиентск(?:ая|ую)\s+баз[ау]/iu],
 ['lpr-birthdays','ЛПР и дни рождения','Клиенты',/лпр(?:\s+и\s+дни рождения)?|дни рождения|контактны[ех]\s+лиц[а]?/iu],
 ['networks','Торговые сети','Клиенты',/(?:торгов(?:ые|ых)\s+)?сет[иь]/iu],
 ['client360','Клиенты 360','Клиенты',/клиент(?:ы|ов)\s*360|торгов(?:ые|ых)\s+точ(?:ки|ек)(?:\s+клиентов)?/iu],
 ['connect','Чаты','Рабочий день',/чат(?:ы|ов)?|коннект|connect|видеозвонк[ии]/iu],
 ['meeting-planner','Календарь','Рабочий день',/календар[ьяе]|планировщик|совещани[яе]|расписани[ея]\s+встреч/iu],
 ['tasks','Задачи','Рабочий день',/задач[иу]|поручени[яе]|мои\s+задачи/iu],
 ['visits','Визиты','Рабочий день',/визит[ыа]?|истори[яю]\s+визитов|разбор\s+визитов/iu],
 ['my-routes','Мой маршрут','Рабочий день',/мой\s+маршрут|мои\s+маршруты/iu],
 ['route','Маршрут дня','Рабочий день',/маршрут\s+(?:дня|сегодня|на сегодня)|на день/iu],
 ['workday','Рабочий день','Рабочий день',/рабочи[йе]\s+день|гпс[- ]смен[ау]/iu],
 ['control','Руководитель','Рабочий день',/руководител[ьяю]|контрол[ья]\s+руководителя|контроль/iu],
 ['gps-control','GPS-контроль','Рабочий день',/(?:gps|гпс|джипиэс)(?:[- ]контрол[ья])?|контроль gps|gps[- ]поездки/iu],
 ['routes-boss','Маршруты','Рабочий день',/маршрут[ыа]?|маршрут[ыа]?\s+менеджеров|согласовани[ея]\s+маршрутов/iu],
 ['my-run','Мой пробег','Рабочий день',/мой\s+пробег|пробег/iu],
 ['markdown','Уценка','Товары',/[уо]ценк[ауеи]|уцененн(?:ые|ых)\s+товар(?:ы|ов)/iu],
 ['warehouse-control','Склад','Товары',/склад(?:а|е|у)?(?:\s+витебск)?|складск(?:ой|ие)\s+остат(?:ок|ки)|остатки\s+на\s+складе/iu],
 ['promotions','Акции','Продвижение',/акци[июя]|промо|акции\s+филиала/iu],
 ['stands','Стенды филиала','Продвижение',/стенд(?:ы|ов)?(?:\s+филиала)?|управлени[ея]\s+стендами/iu],
 ['vip-actions','Акции ВИП','Продвижение',/акци[июя]\s+(?:вип|vip)|(?:вип|vip)[- ]акци[июя]/iu],
 ['budgets','Бюджеты','Деньги',/бюджет(?:ы|ов)?(?:\s+клиентов)?|резервы\s+бюджетов/iu],
 ['debt','Задолженность','Деньги',/пдз|долг(?:и|ов)?|(?:дебиторск(?:ая|ую)|просроченн(?:ая|ую))?\s*задолженност[ьи]/iu],
 ['payments','Поступления','Деньги',/поступлени[яе]|поступивши[ех]\s+(?:платежи|оплаты)|оплаты\s+клиентов/iu],
 ['payment-registry','Безналичная оплата','Деньги',/реестр\s+(?:оплат|платежей|счетов)|безналичн(?:ая|ую|ые)\s+оплат[уакы]|платеж(?:и|ей)|оплат[уы]|счета\s+к\s+оплате/iu],
 ['users','Пользователи и роли','Администрирование',/пользовател(?:и|ей)(?:\s+и\s+роли)?|роли(?:\s+пользователей)?|права\s+доступа/iu],
 ['support-v1','Техподдержка','Помощь',/техподдержк[ауи]|поддержк[ау]\s+срм|обращени[яе](?:\s+в\s+техподдержку)?/iu]
].map(([page,title,group,words])=>({page,title,group,words:exact(words)}));

const menuByPage=new Map(menus.map(menu=>[menu.page,menu]));
menuByPage.get('my-run').steps=[{
 selector:'#my-mileage-workday-v1, #my-mileage-open-v1',kind:'open',ready:'#my-mileage-modal-v1.open'
}];
function tab(page,title,words,steps){
 return {...menuByPage.get(page),title,words:exact(words),steps:steps.map(selector=>({selector,kind:'tab'}))};
}
const salesTab=(key,title,words)=>tab('sales',title,words,['[data-branch-view="'+key+'"]']);
const taskTab=(key,title,words)=>tab('tasks',title,words,['[data-tr="view"][data-value="'+key+'"]']);
const warehouseTab=(key,title,words)=>tab('warehouse-control',title,words,['#wc-v23620 .wc-tab[data-mode="'+key+'"]']);
const standTab=(key,title,words)=>tab('stands',title,words,[
 '[data-st346-tab="documents"]',...(key==='documents'?[]:['[data-st346-tab="'+key+'"]'])
]);
function promotionTab(key,title,words){
 const result=tab('promotions',title,words,['[data-pcc203-view="'+key+'"]']);
 if(['active','planned','pending','completed','all'].includes(key))result.steps[0].promotionMode=key;
 return result;
}
function triovistTab(key,title,words){
 const result=tab('triovist',title,words,['#tr14-shell [data-tr14="'+key+'"]']);
 result.steps[0].global=true;
 if(key==='sales'){
  result.steps[0].selector+=', [data-ux-sales]';
  result.steps[0].selected=()=>get('page-triovist')?.dataset?.triovistView==='sales';
  result.steps.unshift({selector:'#tr14-shell [data-tr14="home"]',kind:'tab',global:true});
 }
 return result;
}

const products=salesTab('products','Продажи по номенклатуре',/(?:продажи\s+)?по\s+номенклатуре|номенклатур[ау]|продажи\s+по\s+артикул(?:ам|у)/iu);
const shelf=taskTab('shelf','Сверка полки',/сверк[ау]\s+полки|пересчет\s+полки|полку\s+в\s+задачах|остатки\s+на\s+полке/iu);
const inventory=warehouseTab('inventory','Инвентаризация',/инвентаризаци[яюи](?:\s+склада)?/iu);
const receiving=warehouseTab('receiving','Приёмка товара',/приемк[ау](?:\s+товара)?/iu);
const orders=warehouseTab('orders','Заказы склада',/заказ[ыа]?\s+склада|заказы|сборк[ау]\s+заказов|тсд/iu);
const order=warehouseTab('order','Автозаказ',/автозаказ(?:ы|а)?|пополнени[ея]\s+склада/iu);
const approval=promotionTab('pending','Акции на согласовании',/акци[июя]\s+на\s+(?:согласовании|утверждении)|согласовани[ея]\s+акций/iu);
const standRequests=standTab('requests','Заявки на стенды',/заявк[иу]\s+на\s+стенд(?:ы)?/iu);
const standPlacements=standTab('placements','Размещения и договоры по стендам',/размещени[яе]\s+стендов|договор[ыа]\s+по\s+стендам|размещения\s+и\s+договоры/iu);
const submenus=[
 products,salesTab('overview','Обзор продаж',/обзор\s+продаж|сводк[ау]\s+продаж/iu),
 shelf,taskTab('control','Контроль задач',/контрол[ья]\s+(?:выполнения\s+)?задач/iu),
 taskTab('history','История задач',/истори[яю]\s+(?:всех\s+)?задач|выполненные\s+задачи/iu),
 inventory,receiving,orders,order,warehouseTab('excess','Перелимит склада',/перелимит(?:\s+(?:по\s+)?склад(?:а|у)?)?|излишки\s+на\s+складе/iu),
 warehouseTab('overview','Обзор склада',/обзор\s+(?:инвентаризации|склада)|сводк[ау]\s+склада/iu),
 approval,promotionTab('active','Действующие акции',/действующи[ех]\s+акци[ий]|активные\s+акции|акции\s+идут\s+сейчас/iu),
 promotionTab('completed','Завершённые акции',/завершенн(?:ые|ых)\s+акци[ий]|закрытые\s+акции/iu),
 promotionTab('planned','Запланированные акции',/запланированн(?:ые|ых)\s+акци[ий]/iu),
 promotionTab('attention','Акции требуют внимания',/акции\s+(?:требуют\s+внимания|на\s+контроле)/iu),
 promotionTab('rejected','Архив акций',/архив\s+акций|отклоненн(?:ые|ых)\s+акци[ий]/iu),
 tab('visits','История визитов',/истори[яю]\s+визитов|журнал\s+визитов/iu,['.vd-tab[data-view="journal"]']),
 tab('visits','Разбор визитов за неделю',/разбор\s+(?:недели|визитов\s+за\s+неделю)|визиты\s+за\s+неделю/iu,['.vd-tab[data-view="week"]']),
 tab('visits','Очередь решений по визитам',/разбор\s+визитов|очередь\s+решений(?:\s+по\s+визитам)?/iu,['.vd-tab[data-view="queue"]']),
 standRequests,standPlacements,standTab('documents','Учёт и документы по стендам',/учет\s+и\s+документы(?:\s+(?:по\s+стендам|стендов))?|документы\s+стендов/iu),
 standTab('os','Реестр основных средств',/реестр\s+ос|реестр\s+основных\s+средств|инвентарный\s+учет\s+стендов/iu),
 standTab('history','История стендов',/истори[яю]\s+стендов/iu),
 standTab('recommendations','Кандидаты на стенды',/кандидат[ыа]\s+на\s+стенд[ы]?/iu),
 tab('stands','Стенды у клиентов',/стенд[ыа]?\s+у\s+клиентов/iu,['[data-st346-tab="overview360"]']),
 triovistTab('home','Сводка Триовиста',/сводк[ау]\s+трио?виста|трио?вист\s+сводка/iu),
 triovistTab('sales','Продажи Триовиста',/продажи\s+трио?виста|трио?вист\s+продажи/iu),
 triovistTab('groups','Товарные группы Триовиста',/товарн(?:ые|ых)\s+групп[ы]?(?:\s+трио?виста)?|группы\s+и\s+категории|трио?вист\s+товарные группы/iu),
 triovistTab('shares','Доли 21vek',/дол[ию]\s+(?:21\s*века?|21vek|трио?виста)/iu),
 triovistTab('stock','Остатки и заказ Триовиста',/остатки\s+(?:и\s+заказ(?:\s+трио?виста)?|трио?виста)|трио?вист\s+остатки/iu),
 triovistTab('tasks','Задачи ИИ Триовиста',/задачи\s+(?:ии(?:\s+трио?виста)?|трио?виста)|трио?вист\s+задачи(?:\s+ии)?/iu),
 triovistTab('motivation','Бонусы и план Триовиста',/бонусы\s+и\s+план(?:\s+трио?виста)?|бонусы\s+трио?виста|мотиваци[яю]\s+трио?виста/iu),
 triovistTab('parser','Парсер 21vek',/парсер(?:\s+(?:21\s*века?|21vek|трио?виста))?|карточки\s+(?:21\s*века?|21vek)/iu),
 triovistTab('competitors','Конкуренты 21vek',/конкурент(?:ы|ов)(?:\s+(?:21\s*века?|21vek|трио?виста))?/iu),
 triovistTab('anp','АНП Триовиста',/анп(?:\s+трио?виста)?/iu),
 triovistTab('si','Компенсация СИ',/компенсаци[яю]\s+си/iu),
 triovistTab('budget','Бюджет Триовиста',/бюджет\s+трио?виста/iu)
];

const normalize=x=>String(x||'').toLocaleLowerCase('ru-RU').replaceAll('ё','е')
 .replace(/[«»"„“”]/gu,'').replace(/[.!?;:]+$/u,'').replace(/\s+/gu,' ').trim();
const lead=/^(?:(?:привет[,\s]+)?(?:лера|ресанта|резанта|рясанта|рисанта)[:,\s]+|пожалуйста[,\s]+|можешь[,\s]+|можно[,\s]+|давай[,\s]+){0,4}/iu;
const wakeLead=/^(?:привет[,.\s]+)?(?:лера|ресанта|резанта|рясанта|рисанта)(?:[:,.!?\s]+|$)/iu;
function cleanValue(x){
 const value=String(x||'').trim();
 const closing={'«':'»','"':'"','„':'“','“':'”'}[value[0]];
 return closing&&value.endsWith(closing)?value.slice(1,-1).trim():value;
}
const openPrefix=/^(открой|откройте|открыть|открывай|перейди|перейти|переходи|зайди|зайти|вернись|вернуться|покажи|выведи|выбери|выбрать)\s+(?:мне\s+)?(?:(?:в|на)\s+)?(?:(раздел|вкладку|страницу|меню)\s+)?(.+)$/iu;
const helpPrefix=/^(?:справка(?:\s+леры)?|помощь(?:\s+по\s+командам)?|(?:(?:покажи|назови|список)\s+)?(?:все\s+)?команды(?:\s+(?:срм|crm))?|какие\s+команды(?:\s+(?:срм|crm|доступны|ты\s+знаешь|ты\s+понимаешь))*|что\s+(?:ты\s+умеешь|можно\s+попросить))(?:\s+(?:по|для|в)\s+(.+))?$/iu;
const directTitle=(menu)=>menu?.title||'';
let sequence=0;

function actor(){
 const user=typeof currentUser==='undefined'?root.currentUser:currentUser;
 const profile=typeof currentProfile==='undefined'?root.currentProfile:currentProfile;
 const approved=root.crmAI360GreetingV1?.()||root.crmAI360StaffIdentityV1?.();
 if(!user?.id||approved?.id!==user.id||profile?.id&&profile.id!==user.id)return null;
 return {id:user.id,role:profile?.role||approved.tier||''};
}
function cssVisible(node){
 if(!node||node.hidden||node.disabled||node.style?.display==='none'||node.getAttribute?.('aria-hidden')==='true'||
    node.getAttribute?.('aria-disabled')==='true')return false;
 const style=root.getComputedStyle?.(node)||(typeof getComputedStyle==='function'?getComputedStyle(node):null);
 return style?.display!=='none'&&style?.visibility!=='hidden'&&style?.visibility!=='collapse';
}
const get=id=>doc.getElementById(id);
function visibleControl(selector,within=doc){
 const nodes=within.querySelectorAll?.(selector)||[];
 return [...nodes].find(node=>{
  for(let parent=node;parent&&parent!==within;parent=parent.parentElement)if(!cssVisible(parent))return false;
  return true;
 })||null;
}
function say(ui,message,speechSummary){
 const status=ui?.textStatus||ui?.setStatus;
 status?.('Лера · команды CRM');
 if(typeof ui?.answer==='function')ui.answer(message,speechSummary?{speechSummary}:{});
 else ui?.show?.(message,speechSummary?{speechSummary}:{});
}

function destination(target){
 const fallback=[];
 if(target.page==='alerts'&&root.RESANTA_CONTROL_CENTER_V1?.signalsMerged?.()===true){
  return {...target,actual:'dashboard',source:'dashboard',title:'Центр управления',force:true};
 }
 if(target.page==='client360'&&get('nav-client360')?.classList?.contains('uc-merged-nav'))fallback.push('clients');
 if(target.page==='routes-boss'&&!target.strict)fallback.push('my-routes','route');
 if(target.page==='my-run'){
  if(get('my-mileage-workday-v1'))fallback.push('workday');
  if(get('my-mileage-open-v1'))fallback.push('route');
 }
 const source=[target.page,...fallback].find(id=>['nav-','bn-'].some(prefix=>cssVisible(get(prefix+id))))||target.page;
 const title=target.steps?target.title:directTitle(menuByPage.get(source))||target.title;
 return {...target,actual:source,source,title};
}
function navControl(target){
 const controls=target.controlId?[get(target.controlId)]:['nav-','bn-'].map(prefix=>get(prefix+target.source));
 return controls.find(cssVisible)||null;
}
function isActive(target){
 if(target.overlay)return cssVisible(visibleControl(target.overlay));
 if(target.actual==='support-v1')return !!visibleControl('#support-v1');
 const page=get('page-'+target.actual);
 return page?.classList?.contains('active')||page?.style?.display==='block';
}
const activeTab=node=>node.getAttribute?.('aria-selected')==='true'||node.getAttribute?.('aria-pressed')==='true'||
 ['active','on','tr-selected','selected'].some(name=>node.classList?.contains(name));

// Delayed module controls are observed only in response to a command.
// A new question, a tab change or sign-out cancels follow-on actions.
function whenReady(read,current,callback,missing){
 const direct=read();
 if(direct){if(current())callback(direct);return;}
 const observe=root.MutationObserver||(typeof MutationObserver==='function'?MutationObserver:null);
 const target=doc.body||get('app');
 const later=root.setTimeout||(typeof setTimeout==='function'?setTimeout:null);
 const cancel=root.clearTimeout||(typeof clearTimeout==='function'?clearTimeout:null);
 if(!later){if(current())missing();return;}
 let timer,observer;
 const clear=()=>{observer?.disconnect();cancel?.(timer);};
 const check=()=>{
  if(!current()){clear();return;}
  const value=read();
  if(value){clear();callback(value);}
 };
 if(observe&&target){
  observer=new observe(check);
  observer.observe(target,{subtree:true,childList:true,attributes:true,attributeFilter:[
   'class','style','hidden','disabled','aria-pressed','aria-selected','data-active-page','data-p360-mode','data-triovist-view'
  ]});
 }else{
  timer=later(()=>{if(!current())return;const value=read();if(value)callback(value);else missing();},30);
  return;
 }
 timer=later(()=>{clear();if(current())missing();},5000);
}
function inputValue(node,value,replace){
 if(typeof node.value!=='string'||(!replace&&node.value.trim())||!value)return false;
 const limit=node.maxLength>0?node.maxLength:600;
 const applied=value.slice(0,limit);
 node.value=applied;
 const InputEvent=root.Event||(typeof Event==='function'?Event:null);
 if(InputEvent)node.dispatchEvent?.(new InputEvent('input',{bubbles:true}));
 return node.value===applied;
}

function run(request,ui,who,token){
 const target=destination(request.target);
 const button=navControl(target);
 if(!button){
  say(ui,'Раздел «'+target.title+'» сейчас недоступен для этой учётной записи.');
  return;
 }
 const current=()=>token===sequence&&actor()?.id===who.id&&!doc.hidden&&ui?.authorized?.()!==false;
 if(!current())return;
 const fail=()=>say(ui,'Не удалось открыть «'+target.title+'». Проверь меню CRM.');
 let pageEpoch;
 const samePage=()=>current()&&(pageEpoch===undefined||root.__crmNavEpoch===pageEpoch);
 const continueHere=()=>samePage()&&isActive(target);
 const steps=[...(target.steps||[]),...(request.steps||[])];
 const finish=()=>{
  const message=request.reply||'Открыла раздел «'+target.title+'».';
  ui?.onWorkspace?.({page:target.actual,title:target.title,message});
  say(ui,message);
 };
 const stepFailed=()=>say(ui,'Раздел открыт. Для команды «'+target.title+'» нужный элемент сейчас недоступен.');
 function advance(index){
  if(!continueHere())return;
  const step=steps[index];
  if(!step){finish();return;}
  const container=()=>step.global?doc:(get('page-'+target.actual)||doc);
  const promotion=()=>step.promotionMode&&root.RESANTA_PROMOTIONS360_V1?.enabled===true&&
   visibleControl('#promotions360-root',container());
  const control=()=>promotion()||visibleControl(step.selector,container());
  const apply=node=>{
   if(promotion()===node){
    if(!root.RESANTA_PROMOTIONS360_V1.openMode?.(step.promotionMode)){stepFailed();return;}
    whenReady(()=>promotion()?.dataset?.p360Mode===step.promotionMode,continueHere,()=>advance(index+1),stepFailed);
    return;
   }
   if(step.kind==='tab'){
    const selected=()=>step.selected?.()||activeTab(control()||{});
    if(!selected())node.click();
    pageEpoch=root.__crmNavEpoch;
    whenReady(selected,continueHere,()=>advance(index+1),stepFailed);
    return;
   }
   if(step.kind==='open'){
    if(!visibleControl(step.ready))node.click();
    whenReady(()=>visibleControl(step.ready),continueHere,()=>advance(index+1),stepFailed);
    return;
   }
   if(step.kind==='input'){
    if(step.fill){
     if(step.fill(node,container())===false){stepFailed();return;}
    }else inputValue(node,step.value,step.replace);
    node.focus?.({preventScroll:true});
   }else if(step.kind==='find'){
    node.click();
   }else{
    node.scrollIntoView?.({block:'nearest'});
    node.focus?.({preventScroll:true});
   }
   advance(index+1);
  };
  const awaitControl=()=>whenReady(control,continueHere,apply,stepFailed);
  if(step.afterClientReset&&root.RESANTA_V2262?.isolatedClientSearchState&&typeof root.crmSchedulePageHook==='function'){
   // The existing anti-autofill reset runs five milliseconds after navigation.
   root.crmSchedulePageHook(target.actual,awaitControl,15);
  }else awaitControl();
 }
 try{
  if(!isActive(target)||target.force){
   if(target.force&&typeof root.goPage==='function')root.goPage(target.page,target.title);
   else if(typeof button.click==='function')button.click();
   else if(!target.overlay&&typeof root.goPage==='function')root.goPage(target.actual,target.title);
   else{fail();return;}
  }
  pageEpoch=root.__crmNavEpoch;
  whenReady(()=>isActive(target),samePage,()=>advance(0),fail);
 }catch{if(current())fail();}
}

const step=(selector,kind,options={})=>({selector,kind,...options});
const paymentDue={
 ...menuByPage.get('payment-registry'),
 title:'Счета к оплате',
 steps:[step('#pr-status-filter','input',{fill(select){
  if(!Array.from(select.options||[]).some(option=>option.value==='approved'))return false;
  select.value='approved';
  if(select.value!=='approved')return false;
  const ChangeEvent=root.Event||(typeof Event==='function'?Event:null);
  if(!ChangeEvent)return false;
  select.dispatchEvent(new ChangeEvent('change',{bubbles:true}));
 }})]
};
const paymentNavigation=/^(?:(?:подскажи|скажи|пожалуйста)[,\s]+)?(?:открой|покажи|выведи|перейди|перекинь|перебрось|отведи|проведи|где\s+(?:(?:мне|можно)\s+)?(?:найти|открыть|увидеть|посмотреть)|куда\s+(?:(?:мне|можно)\s+)?(?:зайти|нажать|перейти)|хочу\s+(?:открыть|посмотреть))(?:[,\s]|$)/u;
const awaitingPayment=/счет(?:а|ам|ов|ах)?(?:\s+к\s+оплате|[,\s]+(?:которые\s+)?(?:все\s+)?(?:еще\s+|пока\s+)?(?:ждут\s+(?:нашей\s+)?оплаты|нам\s+(?:надо|нужно)\s+оплатить|мы\s+(?:еще\s+|пока\s+)?не\s+оплатили))(?:[,\s]|$)/u;
function paymentListRequest(question){
 if(!paymentNavigation.test(question)||!awaitingPayment.test(question)||
    /(?:^|[,\s])(?:сколько|задолженност[ьи]|должники|клиент[а-я]*\s+(?:нам\s+)?долж[а-я]*)(?:[,.!?\s]|$)/u.test(question)||
    /\s+(?:и|затем)\s+(?:скажи|посчитай|создай|оплати|согласуй|отметь|утверди|отправь)\s/u.test(question))return null;
 return {target:paymentDue,reply:'Открыла «Безналичную оплату» с фильтром «К оплате».'};
}
function lookup(question){
 const q=normalize(question);
 return submenus.find(target=>target.words.test(q))||menus.find(target=>target.words.test(q))||null;
}
function localMenu(name){
 const candidates=[...(doc.querySelectorAll?.('#app .sidebar button.nav-item[id^="nav-"]')||[])];
 const exact=candidates.filter(button=>cssVisible(button)&&
  normalize(button.textContent?.replace(/^[^\p{L}\d]+/u,'').replace(/\s+\d+$/u,''))===name);
 if(exact.length!==1)return null;
 const button=exact[0],page=button.id.slice(4);
 if(!get('page-'+page))return null;
 return {page,title:button.textContent.replace(/^[^\p{L}\d]+/u,'').trim(),controlId:button.id};
}
const menu=page=>menuByPage.get(page);

function findRequest(raw){
 const client=raw.match(/^(?:(?:найди|найти|открой|открыть)\s+(?:мне\s+)?(?:карточку\s+)?|покажи\s+(?:мне\s+)?карточку\s+)клиента(?:\s+по\s+названию)?[\s:]+(.+)$/iu);
 if(client&&!/^(?:в\s+crm|этого|выбранного|за\s+|по\s+)/iu.test(client[1])){
  const name=cleanValue(client[1]);
  const fill=field=>{
   // This is an explicit user search. Activate it without enabling browser autofill.
   if(field.id==='client-search'&&field.dataset?.crmActivated==='0'){
    field.dataset.crmActivated='1';
    field.readOnly=false;
   }
   return inputValue(field,name,true);
  };
  if(name)return {target:menu('clients'),steps:[step('#uc-search, #client-search','input',{fill,afterClientReset:true})],
   reply:'Открыла клиентов и ввела «'+name.slice(0,120)+'» в поиск. Выбери нужную карточку из результатов.'};
 }
 const article=raw.match(/^(?:найди|найти|покажи|открой)\s+(?:мне\s+)?(?:артикул|sku|скю|товар\s+по\s+артикулу)[\s:]+(.+)$/iu);
 if(article){
  const value=cleanValue(article[1]).replace(/\s*(?:\/|дробь|слэш)\s*/giu,'/').slice(0,120);
  if(value)return {target:products,steps:[step('[data-nom-search]','input',{value,replace:true}),
   step('.s360-nom-filters button[type="submit"]','find')],reply:'Открыла поиск по номенклатуре для «'+value+'».'};
 }
 const ticket=raw.match(/^(?:найди|найти|открой|открыть|покажи|проверь|возьми\s+в\s+работу)\s+(?:мне\s+)?обращение\s+(?:№\s*|номер\s+)?(\d{1,8})[.!?]?$/iu);
 if(ticket)return {target:menu('support-v1'),steps:[
  step('#support-v1 [data-list]','open',{ready:'#support-v1 #sp-search',global:true}),
  step('#sp-search','input',{value:'№ '+ticket[1],replace:true,global:true}),
  step('#sp-find','find',{global:true})],reply:'Открыла поиск обращения № '+ticket[1]+' в техподдержке.'};
 const task=raw.match(/^(?:найди|найти|открой)\s+(?:мне\s+)?(?:задачу|задачи)\s+(?:по\s+клиенту\s+|клиента\s+)?(.+)$/iu);
 if(task&&!lookup('задачи '+task[1])&&!/^(?:в\s+|на\s+|по\s+маршруту|ии(?:\s|$)|триовиста)/iu.test(task[1])){
  const value=cleanValue(task[1]);
  return {target:taskTab('tasks','Задачи',/задачи/iu),steps:[step('[data-tr-search]','input',{value,replace:true})],
   reply:'Открыла задачи и ввела «'+value.slice(0,120)+'» в поиск.'};
 }
 return null;
}

function draftRequest(raw){
 const client=raw.match(/^(?:(?:создай|добавь|заведи|оформи)\s+(?:нового\s+)?клиента|новый\s+клиент)(?:[\s:]+(.+))?$/iu);
 if(client)return {target:menu('clients'),steps:[
  step('[data-uc-action="new"], button[onclick="openAddClient()"]','open',{ready:'#modal-add-client.open'}),
  step('#modal-add-client.open #nc-name','input',{value:cleanValue(client[1]),global:true})
 ],reply:'Открыла форму нового клиента. Проверь название, торговую точку и остальные поля перед сохранением.'};
 const promotion=raw.match(/^(?:(?:создай|добавь|подготовь|оформи)\s+(?:новую\s+)?акцию|новая\s+акция)(?:[\s:]+(.+))?$/iu);
 if(promotion)return {target:menu('promotions'),steps:[
  step('[data-p360-create], button[onclick="openPromotionEditor()"]','open',{ready:'#modal-promotion-edit.open'}),
  step('#modal-promotion-edit.open #promotion-title','input',{value:cleanValue(promotion[1]),global:true})
 ],reply:'Открыла форму новой акции. Проверь клиента, период и условия перед сохранением.'};
 const support=raw.match(/^(?:(?:создай|добавь|оформи|заведи)\s+(?:новое\s+)?обращение|(?:сообщи|сообщить)\s+о\s+проблеме)(?:[\s:]+(.+))?$/iu);
 if(support)return {target:{...menu('support-v1'),controlId:'support-quick-v1',overlay:'#sp-create'},
  steps:[step('#sp-create textarea[name="description"]','input',{value:cleanValue(support[1]),global:true})],
  reply:'Открыла форму обращения в техподдержку. Проверь описание и отправь его из формы.'};
 const payment=raw.match(/^(?:(?:создай|добавь|подготовь|оформи)\s+(?:новый\s+)?плат[её]ж|новый\s+плат[её]ж)(?:[\s:]+(.+))?$/iu);
 if(payment){
  const details=cleanValue(payment[1]);
  const amount=details.match(/^(.+?)\s+на\s+(\d{1,9}(?:[.,]\d{1,2})?)\s+BYN$/iu);
  const fill=(description,page)=>{
   const total=visibleControl('#pr-amount',page);
   if(!total||description.value.trim()||total.value.trim())return;
   inputValue(description,amount?.[1]||details);
   if(amount)inputValue(total,amount[2].replace(',','.'));
  };
  return {target:menu('payment-registry'),steps:[step('#pr-desc','input',{fill})],
   reply:'Открыла форму платежа. Проверь назначение, сумму и документы перед сохранением.'};
 }
 if(/^(?:добавь|установи|зарегистрируй)\s+(?:новый|установленный)?\s*стенд$/iu.test(raw)){
  return {target:standPlacements,steps:[step('[data-st365-manual-add]','open',{ready:'#st346-modal.open #st365-client'})],
   reply:'Открыла добавление стенда. Выбери торговую точку и сверь инвентарный номер.'};
 }
 if(/^(?:создай|оформи|добавь)\s+заявку\s+на\s+стенд$/iu.test(raw)){
  return {target:standRequests,steps:[step('[data-st346-new-request]','open',{ready:'#st346-modal.open #st346-client'})],
   reply:'Открыла заявку на стенд. Выбери клиента и заполни данные торговой точки.'};
 }
 return null;
}

const guides=[
 [/^(?:начни|проведи|открой подготовку|закрой|заверши)\s+инвентаризаци[юию](?:\s+склада)?$/iu,inventory,'Открыла инвентаризацию. Выбери нужную сессию или начни новую в разделе.'],
 [/^(?:прими\s+товар|оформи\s+приемку|закрой\s+приемку)(?:\s+товара)?$/iu,receiving,'Открыла приёмку. Выбери поставку и сверь позиции перед подтверждением.'],
 [/^(?:собери|подтверди\s+сборку|выдай|проверь)\s+заказ(?:\s+(?:со склада|склада|№\s*\d+))?$/iu,orders,'Открыла заказы склада. Выбери нужный заказ для сборки или проверки.'],
 [/^(?:подготовь|рассчитай|обнови|согласуй)\s+автозаказ(?:\s+склада)?$/iu,order,'Открыла автозаказ. Проверь остатки и проект пополнения в этом разделе.'],
 [/^(?:сверь\s+полку|пересчитай\s+полку|заполни\s+сверку\s+полки|загрузи\s+остатки\s+полки)(?:\s+из\s+excel)?$/iu,shelf,'Открыла сверку полки. Выбери торговую точку для ввода или загрузки остатков.'],
 [/^(?:согласуй|утверди|отклони|проверь)\s+акци[юи](?:\s+на\s+согласовании)?$/iu,approval,'Открыла акции на согласовании. Выбери акцию и проверь условия в карточке.'],
 [/^(?:согласуй|утверди|отклони|оплати|отметь оплаченным)\s+(?:счет|платеж|оплату)(?:\s+№\s*\S+)?$/iu,menu('payment-registry'),'Открыла реестр оплат. Выбери платёж и проверь документ перед подтверждением.'],
 [/^(?:разбери|закрой|проверь)\s+визит[ы]?(?:\s+с\s+менеджером)?$/iu,menu('visits'),'Открыла визиты. Выбери запись, чтобы посмотреть итог разговора и сохранить договорённость.'],
 [/^(?:проверь|подтверди|разбери)\s+(?:gps|гпс|джипиэс)(?:[- ]день|[- ]отчет|[- ]маршрут)?$/iu,menu('gps-control'),'Открыла GPS-контроль. Выбери менеджера и день для проверки.'],
 [/^(?:согласуй|утверди|проверь|измени|отклони)\s+маршрут(?:ы)?$/iu,{...menu('routes-boss'),strict:true},'Открыла маршруты. Выбери менеджера и дату, затем проверь маршрут.'],
 [/^(?:возьми\s+в\s+работу|закрой|проверь)\s+обращение$/iu,menu('support-v1'),'Открыла техподдержку. Выбери обращение и проверь его историю.']
];
function guideRequest(q){
 const guide=guides.find(([words])=>words.test(q));
 return guide?{target:guide[1],reply:guide[2]}:null;
}
function navigateRequest(q){
 const correction=/^(?:нет[, ]+)?(?:не\s+оценк[иа][, ]+а\s+)?уценк[ауеи]?$/iu.test(q);
 const open=q.match(openPrefix);
 if(!correction&&!open)return null;
 if(!correction&&root.__resantaLeraDialogueV2===true&&/покажи|выведи/iu.test(open[1])&&!open[2])return null;
 const name=correction?'уценка':open[3];
 const nested=name.match(/^(.+?)\s*(?:[›>]|\s+вкладк[ау]\s+)\s*(.+)$/u);
 const submenu=nested&&lookup(nested[2]),section=nested&&lookup(nested[1]);
 const target=lookup(name)||(submenu?.page===section?.page?submenu:null)||localMenu(name);
 if(target?.page==='routes-boss'&&/менеджеров|согласовани[ея]/u.test(name))return {target:{...target,strict:true}};
 return target?{target}:null;
}

function commandHelp(scope,who,ui){
 const available=menus.filter(target=>{
  const resolved=destination(target);
  return navControl(resolved)&&(resolved.actual===target.page||target.page==='my-run');
 });
 const selected=scope?lookup(scope.replace(/^раздел[ае]\s+/u,'')):null;
 const group=available.find(target=>normalize(target.group)===scope)?.group||selected?.group;
 const entries=scope&&selected&&normalize(selected.title)===scope?[selected]:
  group?available.filter(target=>target.group===group):available;
 const authorized=entries.filter(target=>navControl(destination(target)));
 const lines=[];
 for(const category of new Set(authorized.map(target=>target.group))){
  lines.push(category+' · '+authorized.filter(target=>target.group===category).map(target=>target.title).join(', ')+'.');
 }
 if(selected&&navControl(destination(selected))){
  const views=submenus.filter(target=>target.page===selected.page).map(target=>target.title);
  if(views.length)lines.push('Вкладки · '+views.join(', ')+'.');
 }
 const examples=[
  ['clients','«Найди клиента <название>»', '«Создай клиента <название>»'],
  ['sales','«Открой продажи по номенклатуре»','«Найди артикул 67/3/16»'],
  ['tasks','«Открой сверку полки»','«Напомни завтра в 9 проверить задачи»'],
  ['warehouse-control','«Открой инвентаризацию»','«Открой автозаказ»'],
  ['triovist','«Открой товарные группы Триовиста»','«Открой задачи ИИ Триовиста»'],
  ['promotions','«Подготовь акцию <название>»','«Открой акции на согласовании»'],
  ['payment-registry','«Открой реестр оплат»','«Подготовь платёж»'],
  ['support-v1','«Открой обращение № 11»','«Создай обращение <описание>»']
 ].filter(([page])=>authorized.some(target=>target.page===page)).flatMap(example=>example.slice(1));
 if(authorized.some(target=>target.page==='meeting-planner'))examples.push('«Покажи мои встречи»','«Назначь встречу завтра в 11»');
 if(authorized.some(target=>target.page==='connect'))examples.push('«Создай чат с <имя сотрудника>»');
 if(authorized.some(target=>target.page==='routes-boss')&&who.role==='boss')examples.push('«Поставь Шкурану задачу на завтра»','«Сформируй задачи из маршрута»');
 if(lines.length){
  say(ui,'Назови раздел или скажи, что хочешь сделать. Например, «Где мне проверить расхождения по маршруту?»\n\n'+lines.join('\n')+
   (examples.length?'\n\nПримеры команд\n'+examples.join('\n'):''),
   'Доступные разделы и примеры команд показала на экране.');
 }else say(ui,'Для этого аккаунта не нашла открытых разделов по указанной команде.');
}

// The semantic agent can suggest only a registered workspace and a read-only
// search. It cannot provide URLs, selectors, clicks or writable form actions.
root.crmAI360OpenWorkspaceV1=function(data,ui){
 if(data?.mode!=='agent360_workspace_v1'||data.intent!=='open_crm_workspace'||data.protocol!=='lera_dialogue_v2'||
    data.created!==0||data.read_only!==true||data.answer_verified!==false)return false;
 const {title,search}=data.workspace||{};
 const who=actor();
 if(!who||typeof title!=='string'||title.length>100)return false;
 const label=normalize(title);
 const target=[...submenus,...menus].find(item=>normalize(item.title)===label);
 if(!target)return false;
 if(search===null){run({target},ui,who,++sequence);return true;}
 if(typeof search!=='string'||!search.trim()||search.length>120||/[\u0000-\u001f\u007f]/u.test(search))return false;
 const prefix={
  'клиенты':'Найди клиента ',
  'продажи по номенклатуре':'Найди артикул ',
  'техподдержка':/^\d{1,8}$/.test(search)?'Открой обращение № ':''
 }[label];
 const request=prefix&&findRequest(prefix+search);
 if(!request)return false;
 run(request,ui,who,++sequence);
 return true;
};
root.crmAI360NavigationCancelV1=()=>{sequence++;};
root.crmAI360DialogueQuestionV1=text=>String(text||'').trim().replace(wakeLead,'').trim();
root.crmAI360ConversationControlV1=text=>{
 const q=normalize(root.crmAI360DialogueQuestionV1(text));
 if(/^(?:стоп|остановись|останови\s+(?:ответ|речь|озвучку)|хватит\s+говорить|замолчи)$/u.test(q))return 'stop';
 if(/^(?:повтори(?:\s+(?:ответ|последний ответ))?|скажи еще раз)$/u.test(q))return 'repeat';
 return '';
};
const workspaceDomains={
 dashboard:'operations',alerts:'operations',sales:'sales',vip:'vip',falling:'clients',abc:'sales',
 triovist:'triovist',managers:'sales',clients:'clients',client360:'clients',tasks:'tasks',
 visits:'visits','gps-control':'gps','my-routes':'routes','routes-boss':'routes',route:'routes',
 markdown:'markdown','warehouse-control':'stock',promotions:'promotions',stands:'stands',
 budgets:'promotion_budgets',debt:'debt',payments:'cash','payment-registry':'payments'
};
root.crmAI360WorkspaceMemoryV1=(memory,page)=>({
 ...(memory?.weather_city?{weather_city:memory.weather_city}:{}),
 domain:workspaceDomains[page]||''
});

root.crmAI360NavigateV1=function navigation(text,ui){
 const raw=String(text||'').trim().replace(lead,'');
 const q=normalize(raw);
 if(!q)return false;
 const token=++sequence;
 const help=q.match(helpPrefix);
 const request=help?null:paymentListRequest(q)||findRequest(raw)||draftRequest(raw)||guideRequest(q)||navigateRequest(q);
 if(!help&&!request)return false;
 const who=actor();
 if(!who){say(ui,'Для этой команды сначала войди в CRM.');return true;}
 if(help){commandHelp(help[1]||'',who,ui);return true;}
 run(request,ui,who,token);
 return true;
};
})(window,document);
