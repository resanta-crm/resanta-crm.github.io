import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAnswer, initialReview, report } from '../supabase/functions/crm-negotiation-training-v1/coach.mjs';
import { createScribe, normalizeBrandText, normalizeTranscript } from '../supabase/functions/crm-negotiation-training-v1/scribe.mjs';

const line = {time:2, speaker:'SPEAKER_00', text:'Рассмотрим пробную партию, если поставите до пятницы.'};
const makeCase = () => initialReview({summary:'Условие поставки', criteria:[
  {score:0,line:0,reason:'Не согласован срок'},
  {score:2,line:0}, {score:2,line:500},
],cases:[
  {line:0,issue:'Срок поставки',question:'Как проверите возможность доставки?'},
  {line:10,issue:'Несуществующая реплика',question:'Вопрос'},
]}, [line], ['SPEAKER_00']).cases[0];
const plan = {action:'Сверить срок и выслать предложение',result:'Ответ клиента на пробную партию',check:'Зафиксированный ответ клиента'};

test('Quality only uses applicable criteria with a real source line', () => {
  const review = initialReview({summary:'Вопрос о заказе',criteria:[{score:2,line:0},{score:0,line:0},{score:2,line:5}]},[line],['SPEAKER_00']);
  assert.equal(review.quality, 50);
  assert.equal(review.criteria.length,10);
  assert.equal(review.criteria[2].score,null);
  assert.deepEqual(review.criteria[0].evidence,line);
  assert.equal(makeCase().evidence.text,line.text);
});

test('Customer turns are only allowed as context for a manager action', () => {
  const buyer = {time:0,speaker:'SPEAKER_01',text:'Интересует генератор.'};
  const manager = {time:5,speaker:'SPEAKER_00',text:'Да, хорошо. Обсудим.'};
  const review = initialReview({summary:'Следующий шаг оставлен открытым',criteria:[
    {score:2,line:0,reason:'Клиент назвал интерес'}, {score:0,line:1,reason:'Менеджер не подтвердил время'},
  ],cases:[
    {line:0,context_line:1,issue:'Оценка клиента',question:'Какой генератор нужен?'},
    {line:1,context_line:0,issue:'Срок визита не согласован',question:'Как договоритесь о точном времени визита?'},
  ]},[buyer,manager],['SPEAKER_00']);
  assert.equal(review.criteria[0].score,null);
  assert.equal(review.criteria[0].reason,'');
  assert.equal(review.criteria[1].score,0);
  assert.equal(review.cases.length,1);
  assert.deepEqual(review.cases[0].evidence,manager);
  assert.deepEqual(review.cases[0].client_context,buyer);
});

test('A manager reporting a gap receives a follow-up and the reply is visibly saved', () => {
  const result = applyAnswer(makeCase(), 'Не выявил.', {
    verdict:'clarification', feedback:'Неясно, для чего клиенту нужен генератор.',
    followup:'Как вы выясните, какие приборы клиент хочет подключать?',
  });
  assert.deepEqual(result.attempts,['Не выявил.']);
  assert.deepEqual(result.last_reply,{text:'Не выявил.',status:'improve'});
  assert.match(result.followup,/какие приборы/);
  assert.equal(result.score,null);
});

test('Clarifications remain free and only three proposed decisions affect training scores', () => {
  const start = makeCase();
  const clarified = applyAnswer(start,'Какая доставка считается своевременной?',{verdict:'clarification',feedback:'До пятницы.'});
  assert.deepEqual(clarified.attempts,[]);
  const improve = (item) => applyAnswer(item,'Уточнить',{verdict:'improve',feedback:'Назовите итог проверки и следующий контакт.',...plan});
  const first = improve(clarified);
  const second = improve(first);
  assert.equal(first.plan,null);
  assert.equal(second.score,null);
  const done = improve(second);
  assert.equal(done.score,0);
  assert.equal(done.plan.source,'ai');
  assert.equal(done.attempts.length,3);
  assert.throws(() => improve(done),/case_completed/);
  for (const [item, expected] of [[start,2],[first,1],[second,0.5]]) {
    const result = applyAnswer(item,'Уточню сроки до полудня и согласую объём с клиентом',{verdict:'accept',feedback:'Следующий шаг согласован.',...plan});
    assert.equal(result.score,expected);
    assert.equal(result.plan.source,'manager');
  }
});

test('The third proposal closes the case with a plan even if the model omits optional fields', () => {
  const pending = {
    ...makeCase(), attempts:['Не выявил', 'Выясню на следующем визите'],
    followup:'Что вы спросите о нагрузке на генератор?',
  };
  const answer = 'Задам вопрос какие больше пользуются спросом';
  const outcome = applyAnswer(pending, answer, {
    verdict:'clarification', feedback:'Вопрос о спросе не уточняет требуемую нагрузку.',
    followup:'Какие приборы покупатель хочет питать от генератора?',
    action:'Уточнить, какие приборы клиент подключает к генератору, и согласовать дату следующего контакта.',
    result:'',
  });
  assert.equal(outcome.attempts.length,3);
  assert.equal(outcome.last_reply.text,answer);
  assert.equal(outcome.score,0);
  assert.match(outcome.plan.action,/какие приборы/);
  assert.match(outcome.plan.result,/Срок поставки/);
  assert.match(outcome.plan.check,/дата/);
  assert.throws(() => applyAnswer(outcome,answer,{verdict:'improve',feedback:'Повтор'}),/case_completed/);
});

test('Pending answers do not lower the rating and documented CRM tasks govern completion', () => {
  const done = {...makeCase(),score:2,task_id:'task-1'};
  const row = {owner_id:'manager',manager_name:'Менеджер',review:{quality:75,cases:[
    {...makeCase(),score:null},done,...Array.from({length:8},() => ({score:2})),
  ]}};
  const task = new Map([['task-1',{done:true}]]);
  const [before] = report([row],task);
  assert.equal(before.waiting,1);
  assert.equal(before.waiting_records,1);
  assert.equal(before.completed,9);
  assert.equal(before.independence,100);
  assert.equal(before.category,'Недостаточно данных');
  row.review.cases.push({score:0});
  const [after] = report([row],task);
  assert.equal(after.category,'Лидер');
  assert.equal(after.independence,90);
  assert.equal(after.done,1);
});

test('Transcriber protocol sends only authorized multipart requests and preserves unknown speakers',async () => {
  const calls = [];
  const scribe = createScribe('fixture-key',async (url,options) => {
    calls.push([new URL(url).pathname,options]);
    return Response.json({ok:true});
  });
  await scribe.start('crm-test.wav',19,'audio/wav');
  await scribe.part('upload',0,new Blob(['test']));
  await scribe.complete('upload');
  await scribe.result('job');
  await scribe.remove('job');
  assert.deepEqual(calls.map(([path,options]) => [options.method,path]), [
    ['POST','/api/v1/uploads'], ['POST','/api/v1/uploads/upload/parts/0'],
    ['POST','/api/v1/uploads/upload/complete'], ['GET','/api/v1/jobs/job/result'],['DELETE','/api/v1/jobs/job'],
  ]);
  const prompt = JSON.parse(calls[0][1].body).prompt;
  assert.match(prompt,/Ресанта, Хутер, Вихрь, Евролюкс/);
  assert.equal(normalizeBrandText('У нас бренды Ресанто, Фитер, Вихрь, Евролюкс.'),
    'У нас бренды Ресанта, Хутер, Вихрь, Евролюкс.');
  assert.equal(normalizeBrandText('Проверить оборудование Фитер.'),'Проверить оборудование Фитер.');
  assert.equal(calls[1][1].body.get('chunk').size,4);
  assert.equal(calls[2][1].body.get('done'),'1');
  assert(calls.every(([,options]) => options.headers.Authorization === 'Bearer fixture-key' && options.redirect === 'error'));
  assert.deepEqual(normalizeTranscript({segments:[{start:1,text:' Реплика ',speaker:null}]}),[{time:1,text:'Реплика',speaker:null}]);
  await assert.rejects(createScribe('').jobs(),/scribe_not_configured/);
});

test('Audio archive verifies expected part sizes and signs ordered private objects', async () => {
  const {partSize,verifyParts,signedParts,pathFor}=await import('../supabase/functions/crm-negotiation-training-v1/recordings.mjs');
  const row={workspace:'production',id:'owner-record',audio_storage_id:'one-upload',
    audio_type:'audio/mp4',audio_parts:2,upload_size:partSize+18};
  const storage={
    async list(prefix) {
      assert.equal(prefix,'production/owner-record/one-upload');
      return {data:[{name:'1',metadata:{size:18}},{name:'0',metadata:{size:partSize}}]};
    },
    async createSignedUrls(paths,seconds) {
      assert.deepEqual(paths,[pathFor(row,0),pathFor(row,1)]);
      assert.equal(seconds,300);
      return {data:paths.slice().reverse().map(path=>({path,signedUrl:'https://storage.test/'+path}))};
    },
  };
  assert.equal(await verifyParts(storage,row),2);
  assert.deepEqual((await signedParts(storage,row)).urls,[0,1].map(index=>'https://storage.test/'+pathFor(row,index)));
  await assert.rejects(verifyParts({list:async()=>({data:[]})},row),/audio_parts_missing/);
  assert.equal(await signedParts(storage,{...row,audio_parts:null}),null);
});

test('Server queue saves the transcript before any provider cleanup', async () => {
  const {processOne}=await import('../supabase/functions/crm-negotiation-training-v1/recordings.mjs');
  const row={id:'record',version:1,job_id:'provider-record',audio_state:'queued',
    audio_parts:null,scribe_failures:0,next_poll_at:'1970-01-01',busy_until:'1970-01-01'};
  const patches=[];
  const query={
    eq(){return this;},is(){return this;},lte(){return this;},select(){return this;},
    maybeSingle(){return Promise.resolve({data:{id:row.id}});},
    then(resolve){return resolve({data:null});},
  };
  const svc={from(){return {update(patch){patches.push(patch);return query;}};},storage:{from(){return {};}}};
  const scribe={
    status:async()=>({status:'done'}),
    result:async()=>({segments:[{start:1,text:'Тестовая речь',speaker:'speaker'}]}),
    remove:async()=>assert.fail('Transcript commit cannot remove the source'),
  };
  await processOne(svc,scribe,row);
  assert.equal(patches[0].version,2);
  assert.equal(patches[1].audio_state,'ready');
  assert.equal(patches[1].transcript.length,1);
  assert.equal(patches[1].job_id,undefined);

  await processOne(svc,{...scribe,audio:async()=>null},{...row,audio_state:'ready'});
  assert.equal(patches.at(-1).job_id,undefined);

  const previous=[{time:1,speaker:'speaker',text:'Исходная речь'}];
  const redo={...row,audio_state:'ready',speaker_retry:'queued',transcript:previous};
  await processOne(svc,scribe,redo);
  assert.equal(patches.at(-1).speaker_retry,'unchanged');
  assert.equal(patches.at(-1).transcript,undefined);
  await processOne(svc,{...scribe,result:async()=>({segments:[
    {start:1,speaker:0,text:'Уточним ассортимент.'},{start:3,speaker:1,text:'Да, интересуют обогреватели.'},
  ]})},redo);
  assert.equal(patches.at(-1).speaker_retry,'improved');
  assert.deepEqual(patches.at(-1).transcript_previous,previous);
  assert.equal(patches.at(-1).followup_state,'pending');
});

test('A coach forecast cannot attribute a single unidentified voice to the client',async()=>{
  const {followupDialogue,followupResult}=await import('../supabase/functions/crm-negotiation-training-v1/followup.mjs');
  const manager={time:1,speaker:'manager',text:'Есть ли интерес к этой группе?'};
  const client={time:2,speaker:'second',text:'Да, перезвоните в пятницу.'};
  const value={action:'Уточнить удобное время звонка',recap:'Обсудили ассортимент',
    check:'Записать договорённость',outlook:'agreed_next_step',client_line:0};
  const single=followupResult(value,followupDialogue([manager],[]));
  assert.equal(single.outlook,'unknown');
  assert.equal(single.client_evidence,null);
  assert.equal(single.recap,'');
  const two=followupResult({...value,client_line:1},followupDialogue([manager,client],['manager']));
  assert.equal(two.outlook,'agreed_next_step');
  assert.deepEqual(two.client_evidence,{time:2,text:client.text});
});

test('Workbook assigns five stages, cites real speakers and averages observed stages only',async()=>{
  const {workbookGrade}=await import('../supabase/functions/crm-negotiation-training-v1/workbook.mjs');
  const dialogue=[{time:5,role:'manager',text:'Зашёл обсудить ассортимент.'},
    {time:10,role:'client',text:'Такие модели у нас долго лежат.'}];
  const stages=[['contact',4,0],['needs',3,0],['proposal',5,0],['objections',2,0],['close',5,1]]
    .map(([id,score,line])=>({id,score,line,reason:'Проверяемая причина'}));
  const grade=workbookGrade({stages},dialogue);
  assert.deepEqual(grade.stages.map(stage=>stage.score),[4,3,5,null,null]);
  assert.equal(grade.overall,4);
  assert.equal(grade.scored,3);
  assert.equal(grade.stages[0].evidence.time,5);
  const withObjection=workbookGrade({stages:stages.map(step=>({...step,client_line:1}))},dialogue);
  assert.equal(withObjection.stages[3].client_evidence.time,10);
  assert.equal(withObjection.overall,3.5);
  assert.equal(workbookGrade({stages},dialogue.slice(0,1)).overall,4);
  assert.equal(workbookGrade({stages:[stages[0]]},dialogue).overall,4);
  const [summary]=report([{owner_id:'manager',manager_name:'Менеджер',audio_state:'ready',id:'ready'},
    {owner_id:'manager',manager_name:'Менеджер',audio_state:'ready',review:{quality:60,cases:[],workbook:grade}}],new Map());
  assert.equal(summary.workbook_mean,4);
  assert.equal(summary.ready_to_review,1);
  assert.equal(summary.workbook_steps[0].name,'Выявление потребностей');
});

test('Workbook grades confirmed manager speech even with three voices and keeps inferred roles provisional',async()=>{
  const {workbookFromResponse}=await import('../supabase/functions/crm-negotiation-training-v1/workbook.mjs');
  const lines=[{time:0,speaker:'seller',text:'Я представляю Ресанту, подскажите, что нужно?'},
    {time:3,speaker:'person1',text:'Есть инструмент.'},{time:5,speaker:'person2',text:'Нужно уточнить.'},
    {time:7,speaker:'seller',text:'Уточню остатки и пришлю предложение.'}];
  const stages=[{id:'contact',score:4,line:0,reason:'Представился'},
    {id:'close',score:3,line:3,reason:'Предложил следующий шаг'},
    {id:'objections',score:2,line:3,client_line:2,reason:'Неизвестный собеседник'}];
  const confirmed=workbookFromResponse({stages},lines,['seller']);
  assert.equal(confirmed.overall,3.5);
  assert.equal(confirmed.scored,2);
  assert.equal(confirmed.role_source,'confirmed');
  assert.equal(confirmed.stages[3].score,null);
  const provisional=workbookFromResponse({stages,manager_voices:[{speaker:'seller',line:0,reason:'Назвал поставщика'}]},lines);
  assert.equal(provisional.overall,3.5);
  assert.equal(provisional.role_source,'inferred');
  assert.equal(workbookFromResponse({stages,manager_voices:[{speaker:'seller',line:1,reason:'Неверная ссылка'}]},lines).overall,null);
});

test('History groups nearby failed attempts without hiding valid conversations or older work', async () => {
  const {historyRows} = await import('../supabase/functions/crm-negotiation-training-v1/history.mjs');
  const base = {owner_id:'one',client_id:'client',city:'city',address:'point',audio_state:'ready',audio_parts:1,transcript:[{speaker:'a'},{speaker:'b'}]};
  const row = (id,created_at,extra={}) => ({...base,id,created_at,...extra});
  const completed = row('completed','2026-12-17T08:04:30Z',{review:{cases:[{score:5}]}});
  const retry = row('retry','2026-12-17T08:04:54Z',{audio_state:'error',processing_error:'scribe_failed',transcript:null});
  const otherPoint = row('other','2026-12-17T08:04:55Z',{address:'other',audio_state:'error',audio_parts:null,transcript:null});
  const separate = row('separate','2026-12-17T08:04:10Z');
  const older = row('older','2026-12-10T12:00:00Z',{audio_state:'uploading',audio_parts:null,transcript:null});
  const now=Date.parse('2026-12-17T12:00:00Z');
  const all=historyRows([retry,otherPoint,completed,separate,older],'all',0,now);
  assert.deepEqual(all.counts,{work:1,processing:0,problem:2,done:1,archive:0,all:4});
  assert.equal(all.rows.find(item=>item.id==='completed').attempts[0].id,'retry');
  assert.equal(all.rows.find(item=>item.id==='completed').attempts[0].audio_available,true);
  assert.equal(all.rows.find(item=>item.id==='older').audio_available,false);
  assert.equal(all.rows.find(item=>item.id==='separate').voice_count,2);
  assert.deepEqual(historyRows([retry,otherPoint,completed,separate,older],'work',0,now).rows.map(item=>item.id),['separate']);
  const archived = {...completed,archived_at:'2026-12-17T10:00:00Z'};
  const archivedRetry = {...retry,archived_at:archived.archived_at};
  const active = historyRows([archived,archivedRetry,otherPoint,separate,older],'all',0,now);
  assert.deepEqual(active.counts,{work:1,processing:0,problem:2,done:0,archive:1,all:3});
  assert.deepEqual(active.rows.map(item=>item.id),['other','separate','older']);
  const archive = historyRows([archived,archivedRetry,otherPoint,separate,older],'archive',0,now);
  assert.equal(archive.rows[0].id,'completed');
  assert.equal(archive.rows[0].queue,'archive');
  assert.equal(archive.rows[0].attempts[0].id,'retry');
  assert.equal(archive.rows[0].attempts[0].audio_available,true);
  assert.equal(historyRows([archived,retry,separate],'work',0,now).rows[0].attempts[0].id,'retry');
});

test('Route recording uses the exact client and can recover a uniquely saved legacy visit', async () => {
  const {readFileSync} = await import('node:fs');
  const {runInNewContext} = await import('node:vm');
  const core = readFileSync(new URL('../assets/01-crm-core.js', import.meta.url), 'utf8');
  const routeClientSource = core.slice(core.indexOf('function clientForRoutePlan('), core.indexOf('function matchClientByName('));
  const wrong = {id:'old',name:'РонаКомфорт ООО'};
  const right = {id:'right',name:'РонаКомфорт Общество с ограниченной ответственностью'};
  const clientForRoute = runInNewContext(routeClientSource + '\nclientForRoutePlan', {
    allClients:[wrong,right],matchClientByName:() => wrong,
  });
  assert.equal(clientForRoute({client_id:'right',client_name:right.name}),right);
  assert.equal(clientForRoute({client_id:'missing',client_name:wrong.name}),null);
  assert.equal(clientForRoute({client_id:'missing',linked_client_ids:['right'],client_name:wrong.name}),right);

  const edge = readFileSync(new URL('../supabase/functions/crm-negotiation-training-v1/index.ts', import.meta.url),'utf8');
  const source = edge.slice(edge.indexOf('async function selectedRoute('),edge.indexOf('async function visitNotes('))
    .replace('selected: any','selected').replace('savedVisitOwner?: string','savedVisitOwner');
  const routeId='be54be27-ad0c-423f-91d0-e9afde2af0d0';
  const route = {id:routeId,client_id:'right',manager_name:'Шкуран',linked_client_ids:['right']};
  let visits = [{id:'saved-visit'}];
  const filters = [];
  const selectRoute = runInNewContext(source + '\nselectedRoute', {
    uuid:/^[a-f0-9-]{36}$/i,body:{route_plan_id:routeId},actor:{name:'Шкуран'},leader:false,
    fail:code => Error(code),check:value => value,
    svc:{from(table){return {
      select(){return this;},eq(key,value){filters.push([table,key,value]);return this;},or(){return this;},
      limit(){return visits;},maybeSingle(){return route;},
    };}},
  });
  assert.equal(await selectRoute(right),route);
  await assert.rejects(selectRoute(wrong),/invalid_visit/);
  const recovered=await selectRoute(wrong,routeId,'owner');
  assert.equal(recovered.recovered_visit_id,'saved-visit');
  for(const entry of [['visits','route_plan_id',routeId],['visits','client_id','old'],['visits','manager_id','owner']])
    assert(filters.some(item=>item.every((value,index)=>value===entry[index])));
  visits=[];
  await assert.rejects(selectRoute(wrong,routeId,'owner'),/invalid_visit/);
  visits=[{id:'one'},{id:'two'}];
  await assert.rejects(selectRoute(wrong,routeId,'owner'),/invalid_visit/);
  route.manager_name='Другой менеджер';
  await assert.rejects(selectRoute(wrong,routeId,'owner'),/invalid_visit/);
});
