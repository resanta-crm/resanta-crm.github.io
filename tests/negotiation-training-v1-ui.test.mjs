import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {parseHTML} from 'linkedom';

test('New client sends audio with consent and can link to an existing card without a visit',async () => {
  const html = readFileSync('index.html','utf8');
  const source = readFileSync('assets/298-crm-negotiations-v1.js','utf8');
  const {document,window} = parseHTML(html);
  const root = document.getElementById('page-negotiations');
  const dialog = document.getElementById('neg-training-dialog');
  dialog.show = () => {dialog.open = true;};
  dialog.close = () => {dialog.open = false; dialog.dispatchEvent(new window.Event('close'));};
  const actor = {id:'owner',role:'manager',access_scope:'standard',region:'Витебск'};
  const requests = [];
  let row;
  const calls = async (url, options) => {
    const urlObject = new URL(url);
    const action = urlObject.searchParams.has('part') ? 'part' : JSON.parse(options.body).action;
    const payload = action === 'part' ? Object.fromEntries(urlObject.searchParams) : JSON.parse(options.body);
    requests.push({action,payload});
    if (action === 'create') row = {...payload,owner_id:actor.id,audio_state:'draft',created_at:'2026-11-24T13:10:00Z'};
    if (action === 'list') return Response.json({rows:row ? [row] : [],more:false,
      managers:[{id:'owner',name:'Первый менеджер'},{id:'second',name:'Второй менеджер'}]});
    if (action === 'start') return Response.json({partSize:4});
    if (action === 'complete') row.audio_state = 'queued';
    if (action === 'clients') return Response.json({clients:[{id:'real-client',name:'Точка Тест',city:'Минск',address:'ул. Тестовая'}]});
    if (action === 'link_client') row.client_id = payload.client_id;
    return Response.json({row});
  };
  runInNewContext(source, {
    window,document,currentUser:actor,currentProfile:actor,allVisits:[],navigator:{},crypto,
    fetch:calls,AbortSignal,URLSearchParams,Intl,MutationObserver:window.MutationObserver,
    setTimeout:() => 1,clearTimeout:() => {},confirm:() => true,
    db:{auth:{getSession:async () => ({data:{session:{user:actor,access_token:'fixture'}}})}},
    SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'fixture',
    goPage:() => root.classList.add('active'),
  });
  const click = (at,text) => {
    const target = [...at.querySelectorAll('button')].find(el => el.textContent === text);
    assert(target, text);
    target.click();
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  window.crmNegotiations.open('new');
  const name = root.querySelector('input[type="text"]');
  name.value = 'Точка Тест';
  click(root,'Перейти к записи');
  assert.equal(dialog.open,true);
  assert.equal(requests.length,0);
  const file = dialog.querySelector('input[type="file"]');
  Object.defineProperty(file,'files',{value:[new File(['synthetic audio'],'test.wav',{type:'audio/wav'})]});
  file.dispatchEvent(new window.Event('change'));
  click(dialog,'Отправить на расшифровку');
  await settle();
  assert.equal(requests.length,0);
  dialog.querySelector('input[type="checkbox"]').checked = true;
  click(dialog,'Отправить на расшифровку');
  await settle();
  await settle();
  assert.equal(dialog.open,false);
  assert.deepEqual(requests.map(r => r.action), ['create','start','part','part','part','part','complete','get']);
  assert.equal(requests[0].payload.prospect_name,'Точка Тест');
  assert.equal(requests[0].payload.client_id,undefined);
  assert.equal(requests[0].payload.visit_id,undefined);
  click(root,'Найти в CRM');
  await settle();
  click(root,'Привязать');
  await settle();
  assert.equal(row.client_id,'real-client');
  assert.equal(row.visit_id,undefined);

  row.audio_state = 'ready';
  row.transcript = [
    {time:4,speaker:'SPEAKER_03',text:'Какие товары чаще спрашивают ваши покупатели?'},
    {time:12,speaker:'SPEAKER_02',text:'Нам нужно получить пробную партию до пятницы.'},
    {time:16,speaker:'SPEAKER_01',text:'Уточню срок доставки и вернусь с предложением.'},
  ];
  window.crmNegotiations.open();
  await settle();
  click(root,'Разобрать');
  await settle();
  assert.match(root.textContent,/Какие реплики ваши/);
  assert.match(root.textContent,/Голос 1.*0:04.*Какие товары/);
  assert.match(root.textContent,/Голос 2.*0:12.*пробную партию/);
  assert.doesNotMatch(root.textContent,/SPEAKER_03/);
  const analyse = [...root.querySelectorAll('button')].find(el => el.textContent === 'Запустить разбор');
  assert.equal(analyse.disabled,true);
  const selected = root.querySelector('input[value="SPEAKER_03"]');
  selected.setAttribute('checked','');
  selected.dispatchEvent(new window.Event('change'));
  assert.equal(analyse.disabled,false);
  const another = root.querySelector('input[value="SPEAKER_01"]');
  another.setAttribute('checked','');
  another.dispatchEvent(new window.Event('change'));
  const clientVoice = root.querySelector('input[value="SPEAKER_02"]');
  clientVoice.setAttribute('checked','');
  clientVoice.dispatchEvent(new window.Event('change'));
  assert.equal(analyse.disabled,true);
  clientVoice.removeAttribute('checked');
  clientVoice.dispatchEvent(new window.Event('change'));
  assert.equal(analyse.disabled,false);
  analyse.click();
  await settle();
  assert.deepEqual(requests.find(r => r.action === 'analyse').payload.speakers, ['SPEAKER_03','SPEAKER_01']);

  row.review = {coach_version:2,quality:44,summary:'Разбор действий менеджера',criteria:[],cases:[
    {id:'complete',score:0,issue:'Следующий контакт',attempts:['а','б','в'],
      plan:{source:'ai',action:'Назначить следующее время визита.',result:'Согласована дата',check:'Подтверждение в CRM'}},
    {id:'pending',score:null,issue:'Другой вопрос',attempts:[],question:'Что уточнить?',
      evidence:row.transcript[0]},
  ]};
  window.crmNegotiations.open();
  await settle();
  const list = root.querySelector('form');
  list.querySelector('input[type="search"]').value = 'Точка';
  list.querySelector('input[type="date"]').value = '2026-11-01';
  list.querySelector('select').querySelector('option[value="second"]').selected = true;
  list.dispatchEvent(new window.Event('submit'));
  await settle();
  const applied = requests.filter(r => r.action === 'list').at(-1).payload;
  assert.equal(applied.search,'Точка');
  assert.equal(applied.from,'2026-11-01');
  assert.equal(applied.manager_id,'second');
  click(root,'Открыть вопросы');
  await settle();
  const reviewText = root.textContent;
  assert(reviewText.indexOf('Что сделать дальше') < reviewText.indexOf('Ситуация 2 из 2'));
  assert.match(reviewText, /Подсказка ИИ.*Назначить следующее время визита/);
});

test('Tablet recording recovers from an encoder failure and survives navigation inside CRM',async () => {
  const {document,window} = parseHTML(readFileSync('index.html','utf8'));
  const source = readFileSync('assets/298-crm-negotiations-v1.js','utf8');
  const dialog = document.getElementById('neg-training-dialog');
  dialog.show = () => {dialog.open = true;};
  dialog.close = () => {dialog.open = false; dialog.dispatchEvent(new window.Event('close'));};
  const actor = {id:'owner',role:'manager',access_scope:'standard',region:'Витебск'};
  const clientId = '11111111-1111-4111-a111-111111111111';
  document.getElementById('qv-client-id').value = clientId;
  const visitModal=document.getElementById('modal-quick-visit');
  visitModal.classList.add('open');
  const requests = [];
  const formats = [];
  let microphoneRequests = 0;
  let trackStops = 0;
  const navigator = {mediaDevices:{getUserMedia: async () => {
    if (++microphoneRequests === 1) throw new DOMException('Blocked','NotAllowedError');
    return {getTracks: () => [{stop: () => trackStops++}]};
  }}};
  let settingsOpened = 0;
  window.Capacitor = {getPlatform: () => 'android',Plugins:{WorkdayTracker:{
    async openAppSettings(){settingsOpened++;}
  }}};
  window.MediaRecorder = class {
    static isTypeSupported(type) {return ['audio/webm;codecs=opus','audio/mp4'].includes(type);}
    constructor(stream,{mimeType}) {this.mimeType = mimeType;}
    start() {
      formats.push(this.mimeType);
      if (this.mimeType.includes('webm')) throw new DOMException('Encoder unavailable','NotSupportedError');
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable({data:new Blob(['audio'],{type:this.mimeType})});
      this.onstop();
    }
  };
  runInNewContext(source,{
    window,document,navigator,currentUser:actor,currentProfile:actor,qvRoutePlanId:null,
    crypto,Blob,AbortSignal,URLSearchParams,Intl,MutationObserver:window.MutationObserver,
    setTimeout,clearTimeout,db:{auth:{getSession:async () => ({data:{session:{user:actor,access_token:'fixture'}}})}},
    SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'fixture',
    fetch:async (url,options) => {
      const isPart = new URL(url).searchParams.has('part');
      requests.push(isPart ? {action:'part',size:options.body.size} : JSON.parse(options.body));
      return Response.json({partSize:16});
    },
  });
  const click = text => {
    const target = [...dialog.querySelectorAll('button')].find(el => el.textContent === text);
    assert(target, text);
    target.click();
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  window.crmNegotiations.recordVisit('quick');
  click('Начать запись');
  assert.equal(microphoneRequests,0);
  dialog.querySelector('input[type="checkbox"]').checked = true;
  click('Начать запись');
  await settle();
  assert.match(dialog.textContent,/Откройте разрешения Android и разрешите доступ к микрофону/);
  assert.equal(dialog.querySelector('.nt-permission-settings').hidden,false);
  click('Открыть разрешения Android');
  await settle();
  assert.equal(settingsOpened,1);
  assert.equal(microphoneRequests,1);
  assert.equal(requests.length,0);
  click('Начать запись');
  await settle();
  assert.match(dialog.textContent,/Идёт запись/);
  assert.equal(dialog.dataset.docked,'true');
  assert.equal(visitModal.classList.contains('open'),false);
  const app=document.getElementById('app');
  for (const page of ['tasks','abc','stock']) {
    app.dataset.activePage=page;
    await settle();
    assert.equal(dialog.open,true);
    assert.equal(trackStops,0);
  }
  assert.deepEqual(formats,['audio/webm;codecs=opus','audio/mp4']);
  click('Остановить и отправить');
  await settle();
  await settle();
  assert.equal(dialog.open,false);
  assert.equal(trackStops,1);
  assert.deepEqual(requests.map(request => request.action),['create','start','part','complete']);
  assert.equal(requests[0].client_id,clientId);
  assert.equal(requests[1].type,'audio/mp4');
  assert.equal(requests[2].size,5);
});

test('Android keeps the M4A through a failed upload and discards it only after confirmation',async () => {
  const {document,window} = parseHTML(readFileSync('index.html','utf8'));
  const source = readFileSync('assets/298-crm-negotiations-v1.js','utf8');
  const dialog = document.getElementById('neg-training-dialog');
  dialog.show = () => {dialog.open = true;};
  dialog.close = () => {dialog.open = false;dialog.dispatchEvent(new window.Event('close'));};
  const actor = {id:'owner',role:'manager',access_scope:'standard',region:'Витебск'};
  document.getElementById('qv-client-id').value = '11111111-1111-4111-a111-111111111111';
  const events = [];
  const uploadIds = [];
  let session;
  let interrupted = false;
  const native = {
    async start(payload) {
      events.push('native-start');
      if (events.length === 1) throw {code:'microphone_denied'};
      session = payload.session;
    },
    async stop(payload) {assert.equal(payload.session,session);return {path:'file:///app/audio.m4a'};},
    async discardRecording() {events.push('discard');},
    async openSettings() {events.push('settings');},
  };
  window.Capacitor = {
    getPlatform:() => 'android',isPluginAvailable:name => name === 'NegotiationAudio',
    Plugins:{NegotiationAudio:native},convertFileSrc:path => path.replace('file://','https://resanta-crm.by/_capacitor_file_'),
  };
  runInNewContext(source,{
    window,document,navigator:{},currentUser:actor,currentProfile:actor,qvRoutePlanId:null,
    crypto,Blob,AbortSignal,URLSearchParams,Intl,MutationObserver:window.MutationObserver,setTimeout,clearTimeout,
    db:{auth:{getSession:async () => ({data:{session:{user:actor,access_token:'fixture'}}})}},
    SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'fixture',
    fetch:async (url,options) => {
      if (url === 'https://resanta-crm.by/_capacitor_file_/app/audio.m4a') {
        events.push('read-local-file');
        return new Response('audio');
      }
      const isPart = new URL(url).searchParams.has('part');
      const body = isPart ? {action:'part'} : JSON.parse(options.body);
      events.push(body.action);
      if (body.action === 'create') uploadIds.push(body.id);
      if (body.action === 'start') assert.equal(body.type,'audio/mp4');
      if (isPart && !interrupted) {
        interrupted = true;
        throw TypeError('Connection lost');
      }
      return Response.json({partSize:16});
    },
  });
  const press = label => {
    const button = [...dialog.querySelectorAll('button')].find(el => el.textContent === label);
    assert(button,label);
    button.click();
    return button;
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  window.crmNegotiations.recordVisit('quick');
  press('Начать запись');
  assert.equal(events.length,0);
  dialog.querySelector('input[type="checkbox"]').checked = true;
  press('Начать запись');
  await settle();
  assert.match(dialog.textContent,/Android не разрешил запись/);
  assert.equal(press('Открыть разрешения Android').hidden,false);
  press('Начать запись');
  await settle();
  press('Остановить и отправить');
  await settle();
  assert.equal(dialog.open,true);
  assert.equal(events.includes('discard'),false);
  press('Отправить на расшифровку');
  await settle();
  assert.equal(dialog.open,false);
  assert(events.indexOf('read-local-file') < events.indexOf('create'));
  assert.deepEqual(events.slice(-5),['create','start','part','complete','discard']);
  assert.equal(uploadIds.length,2);
  assert.equal(uploadIds[0],uploadIds[1]);
});

test('Production navigation and point reminder are scoped to field staff',async () => {
  const html = readFileSync('index.html','utf8');
  const source = readFileSync('assets/298-crm-negotiations-v1.js','utf8');
  const {document,window} = parseHTML(html);
  const actor = {id:'staff',name:'Руднев',role:'manager',access_scope:'standard',region:'Витебск'};
  const profile = {...actor};
  const host = document.createElement('section');
  host.id = 'nt-client-point';
  host.hidden = true;
  document.getElementById('modal-client').append(host);
  const requests = [];
  runInNewContext(source, {
    window,document,currentUser:actor,currentProfile:profile,location:{origin:'https://resanta-crm.by'},
    navigator:{onLine:true}, allClients:[{id:'own',manager_name:actor.name},{id:'other',manager_name:'Другой'}],
    allVisits:[],allRoutePlans:[],MutationObserver:window.MutationObserver,
    SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'fixture',AbortSignal,Intl,clearTimeout,
    db:{auth:{getSession:async () => ({data:{session:{user:actor,access_token:'fixture'}}})}},
    fetch:async (url,options) => {
      requests.push(JSON.parse(options.body));
      return Response.json({previous:{date:'2026-11-20',recap:'Обсудили ассортимент.'},
        last_review:{id:'review',created_at:'2026-11-20T12:00:00Z',action:'Уточнить остаток.'}});
    },
  });
  assert.equal(document.getElementById('nav-negotiations').hidden,false);
  assert.equal(document.getElementById('bn-negotiations').hidden,false);
  assert.equal(window.crmNegotiations.beginCheckin('other',null,'client'),null);
  assert.equal(requests.length,0);
  window.crmNegotiations.mountPoint('own');
  assert.match(host.textContent,/Записать разговор/);
  const returnToCard = window.crmNegotiations.beginCheckin('own',null,'client');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(returnToCard(),false);
  assert.deepEqual(requests,[{action:'visit_context',client_id:'own',route_plan_id:null}]);
  assert.match(host.textContent,/Обсудили ассортимент/);
  assert.match(host.textContent,/Уточнить остаток/);
  profile.access_scope = 'triovist';
  document.getElementById('app').dataset.activePage = 'dashboard';
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(document.getElementById('nav-negotiations').hidden,true);
  assert.equal(document.getElementById('bn-negotiations').hidden,true);
  assert.equal(host.hidden,true);
});

test('A director can open a private player and read the manager transcript',async () => {
  const {document,window}=parseHTML(readFileSync('index.html','utf8'));
  const source=readFileSync('assets/298-crm-negotiations-v1.js','utf8');
  const root=document.getElementById('page-negotiations');
  const director={id:'boss',role:'boss',access_scope:'standard',region:'Витебск'};
  const row={id:'record',owner_id:'manager',prospect_name:'Учебная запись',manager_name:'Менеджер',
    audio_state:'ready',audio_available:true,created_at:'2026-12-09T12:00:00Z',followup_state:'ready',
    visit_followup:{action:'Уточнить потребность при следующем визите.',recap:'Прозвучало предложение.',
      check:'Записать ответ клиента.',outlook:'unknown'},
    transcript:[{time:1,speaker:'one',text:'Тестовый разговор'}]};
  const link='https://fixture.invalid/storage/v1/object/sign/recordings/0?token=example';
  const actions=[];
  runInNewContext(readFileSync('assets/crm-workspace-help.js','utf8'),{window,document});
  runInNewContext(source,{
    window,document,currentUser:director,currentProfile:director,navigator:{},URL,URLSearchParams,Intl,AbortSignal,
    MutationObserver:window.MutationObserver,setTimeout,clearTimeout,
    SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'fixture',
    db:{auth:{getSession:async()=>({data:{session:{user:director,access_token:'fixture'}}})}},
    goPage:()=>root.classList.add('active'),
    fetch:async (_url,opts)=>{
      const action=JSON.parse(opts.body).action;
      actions.push(action);
      if (action==='list') return Response.json({rows:[row],more:false,managers:[]});
      if (action==='effectiveness') return Response.json({managers:[{id:'manager',name:'Менеджер'}],more:false,
        metrics:{visits:2,covered:1,orders:1,checked:1,shipped:1,with_forecast:1,interest:0,agreed:0},
        rows:[{day:'2026-12-09',client_name:row.prospect_name,manager_name:row.manager_name,
          result:'Переговоры',recording_id:row.id,forecast:row.visit_followup,
          assessment:{state:'no_dialogue',audio_available:true},
          outcome:{state:'checked',shipped:true,turnover:240,from:'2026-12-10',to:'2026-12-16'}},
        {day:'2026-12-08',client_name:'Вторая точка',manager_name:row.manager_name,recording_id:'scored',
          assessment:{state:'scored',overall:4.3,scored:4,focus_stage:'Выявление потребностей'},
          outcome:{state:'observing',shipped:false,from:'2026-12-09',to:'2026-12-15'}},
        {day:'2026-12-08',client_name:'Третья точка',manager_name:row.manager_name,recording_id:'review',
          assessment:{state:'needs_review'}}]});
      if (action==='report') return Response.json({managers:[{id:'manager',name:'Менеджер'}],report:[
        {id:'manager',name:'Менеджер',recordings:2,ready_to_review:1,reviewed:1,waiting:0,audio_pending:1,
          queue:[{id:row.id,name:row.prospect_name,created_at:row.created_at}],
          workbook_mean:4.3,workbook_count:1,workbook_steps:[{name:'Выявление потребностей',count:1,mean:3}]},
      ]});
      if (action==='playback') return Response.json({audio:{urls:[link],size:8,type:'audio/mp4'}});
      return Response.json({row});
    },
  });
  const click=label=>root.querySelectorAll('button').forEach(button=>{if(button.textContent===label)button.click();});
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  const help = label => {
    const hint = root.querySelector(`.crm-workspace-help[data-floating] > summary[aria-label="${label}"]`)?.parentElement;
    assert(hint, label);
    assert.equal(hint.hasAttribute('open'), false);
    return hint.textContent;
  };
  const metric = label => {
    const tile = [...root.querySelectorAll('.nt-metric')].find(item => item.lastElementChild.textContent===label);
    assert(tile, label);
    help(label);
    return tile.querySelector('.nt-metric-top > strong').textContent;
  };
  window.crmNegotiations.open();
  await settle();
  click('Разобрать');
  await settle();
  assert.match(root.textContent,/Вся расшифровка.*Тестовый разговор/);
  assert.match(root.textContent,/К следующему визиту · рекомендация ИИ.*Уточнить потребность/);
  assert.equal(root.querySelector('.nt-overall-grade').textContent,'— из 5');
  assert.match(root.querySelector('.nt-assessment > p').textContent,/Голоса менеджера и клиента не разделены/);
  assert(root.textContent.indexOf('Оценка по тетради') < root.textContent.indexOf('К следующему визиту'));
  assert.match(help('Шкала оценки переговоров'),/1 — существенная ошибка.*5 — этап выполнен полно/);
  assert.match(root.textContent,/Ответ клиента по записи не подтверждён/);
  assert.doesNotMatch(root.textContent,/Прозвучало предложение/);
  assert.doesNotMatch(root.textContent,/Запустить разбор|Приложить исходную запись/);
  click('Прослушать запись');
  await settle();
  assert.equal(root.querySelector('audio').src,link);
  assert.deepEqual(actions,['list','get','playback']);
  click('Эффективность продаж');
  await settle();
  assert.equal(metric('Визиты с клиентами'),'2');
  assert.equal(metric('Визиты с заказом по отчёту'),'1 из 2 · 50%');
  assert.equal(metric('Визиты с отгрузкой по 1С'),'1 из 1 сверенных · 100%');
  assert.equal(metric('Визиты с записью'),'1 из 2');
  const method=help('Как считать эффективность визитов');
  assert.match(method,/Заказы берём.*Оценка ИИ показывает качество разговора.*Прогноз ИИ по визитам с записью.*Пока нет визитов/);
  assert.doesNotMatch(root.querySelector('.nt-report').textContent,/Заказы берём|Руководитель может проверить|Пока нет визитов с подтверждённым интересом/);
  const [unscored,scored,review]=root.querySelectorAll('.nt-visit-result');
  assert.match(unscored.querySelector('.nt-visit-cell').textContent,/Оценка ИИБез оценкиГолоса не разделены/);
  assert.match(unscored.textContent,/Отгрузка 1СЕсть отгрузка.*Проверить аудио/);
  assert.match(scored.textContent,/Оценка ИИ4,3 из 5.*Сверка до 15.12.*Отработать · Выявление потребностей.*Посмотреть оценку/);
  assert.match(review.textContent,/Разбор не готов.*К разбору/);
  const logged=help('Подробности визита · Учебная запись');
  assert.match(logged,/Итог по отчёту.*Отгрузки по 1С.*240 BYN/);
  assert.match(logged,/Прогноз продаж.*Пока не подтверждён.*На следующем визите.*Уточнить потребность/);
  click('Проверить аудио');
  await settle();
  assert.match(root.textContent,/К эффективности продаж/);
  click('К эффективности продаж');
  await settle();
  assert.match(root.textContent,/Эффективность продаж по визитам/);
  click('Разбор переговоров');
  await settle();
  assert.match(help('Как работает разбор переговоров'),/Отметьте голос менеджера.*Руководитель видит/);
  assert.match(help('Записей переговоров'),/Записей без готовой расшифровки · 1/);
  assert.equal(metric('Ждут учебного разбора'),'1');
  assert.equal(metric('Разборы запущены'),'1');
  assert.equal(metric('Средняя оценка по тетради'),'4,3 из 5');
  assert.equal(metric('Переговоров ждут ответа'),'0');
  assert.match(root.textContent,/Этап для совместной отработки.*Выявление потребностей/);
  row.review={criteria:[],cases:[],quality:70,summary:'Оценка действий менеджера',
    workbook:{overall:4.3,scored:3,stages:[
      {name:'Выявление потребностей',score:3,reason:'Вопрос был, уточнения не прозвучали.',
        practice:'Задать уточняющий вопрос об ассортименте.',evidence:{time:17,text:'Какие товары спрашивают?'}},
      {name:'Работа с сомнениями и возражениями',score:null},
    ]}};
  click('Открыть расшифровку');
  await settle();
  assert.match(root.textContent,/К разбору переговоров.*Учебная запись/);
  assert.match(root.textContent,/Оценка по тетради «Искусство переговоров».*4,3 из 5.*Задать уточняющий вопрос/);
  assert.match(root.textContent,/Менеджер · 0:17 · Какие товары спрашивают?/);
  assert.deepEqual([...root.querySelectorAll('.nt-stage-grades li strong')].map(item=>item.textContent),['3 из 5','Без оценки']);
  assert.equal(root.querySelector('.nt-overall-grade').textContent,'4,3 из 5');
  row.workbook_assessment={...row.review.workbook,overall:3,scored:1,role_source:'inferred',manager_speakers:['SPEAKER_00']};
  row.workbook_state='ready';
  row.review=null;
  window.crmNegotiations.open();
  await settle();
  click('Разобрать');
  await settle();
  assert.equal(root.querySelector('.nt-overall-grade').textContent,'3 из 5');
  assert.match(root.querySelector('.nt-assessment').textContent,/Частичная оценка.*Предварительная/);
});

test('Director archives a trial conversation and related attempts, then restores it from the archive', async () => {
  const {document,window}=parseHTML(readFileSync('index.html','utf8'));
  const root=document.getElementById('page-negotiations');
  const actor={id:'boss',role:'boss',access_scope:'standard',region:'Витебск'};
  const calls=[];
  const row={id:'main',owner_id:'manager',prospect_name:'Тестовая точка',manager_name:'Менеджер',created_at:'2026-12-17T10:00:00Z',audio_state:'ready',voice_count:1,audio_available:true,attempts:[{id:'retry',created_at:'2026-12-17T10:00:30Z',audio_state:'error',audio_available:false}]};
  let archived=false, refreshes=0;
  window.crmActionCounts={refresh(){refreshes++;}};
  runInNewContext(readFileSync('assets/298-crm-negotiations-v1.js','utf8'),{
    window,document,currentUser:actor,currentProfile:actor,allVisits:[],navigator:{},crypto,
    AbortSignal,URLSearchParams,Intl,MutationObserver:window.MutationObserver,
    setTimeout:()=>1,clearTimeout:()=>{},confirm:()=>true,
    db:{auth:{getSession:async()=>({data:{session:{user:actor,access_token:'fixture'}}})}},
    SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'fixture',goPage:()=>root.classList.add('active'),
    fetch:async(url,options)=>{
      const payload=JSON.parse(options.body);calls.push(payload);
      if(payload.action==='archive'||payload.action==='restore') archived=payload.action==='archive';
      const item=archived?{...row,archived_at:'2026-12-17T11:00:00Z',attempts:row.attempts.map(a=>({...a,archived_at:'2026-12-17T11:00:00Z'}))}:row;
      if(payload.action==='list') return Response.json({rows:(payload.view==='archive')===archived?[item]:[],more:false,managers:[],counts:{work:archived?0:1,processing:0,problem:0,done:0,all:archived?0:1,archive:archived?1:0}});
      return Response.json({changed:2});
    },
  });
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  const click=label=>{
    const control=[...root.querySelectorAll('button')].find(b=>b.textContent===label);assert(control,label);control.click();
  };
  window.crmNegotiations.open();await settle();
  click('Закрыть в архив');await settle();await settle();
  assert.deepEqual(calls.find(c=>c.action==='archive').ids,['main','retry']);
  assert.match(root.textContent,/К работе · 0/);
  assert.doesNotMatch(root.textContent,/Тестовая точка/);
  click('Архив · 1');await settle();
  assert.match(root.textContent,/Тестовая точка/);
  assert.match(root.textContent,/В архиве/);
  click('Восстановить');await settle();await settle();
  assert.deepEqual(calls.find(c=>c.action==='restore').ids,['main','retry']);
  assert.match(root.textContent,/Архив · 0/);
  assert.equal(refreshes,2);
});
