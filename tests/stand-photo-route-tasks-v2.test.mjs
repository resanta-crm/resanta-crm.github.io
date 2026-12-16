import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const directory = new URL('../supabase/migrations/', import.meta.url);
const migration = name => readFile(new URL(name, directory), 'utf8');
const director = '10000000-0000-4000-8000-000000000001';
const manager = '10000000-0000-4000-8000-000000000002';
const other = '10000000-0000-4000-8000-000000000003';
const client = '20000000-0000-4000-8000-000000000001';
const placement = '30000000-0000-4000-8000-000000000001';
const point = '40000000-0000-4000-8000-000000000001';
const wrongPoint = '40000000-0000-4000-8000-000000000002';
const visit = '50000000-0000-4000-8000-000000000001';
const secondVisit = '50000000-0000-4000-8000-000000000002';
const otherVisit = '50000000-0000-4000-8000-000000000003';
const photo = 'fixture/photo.jpg';
const outline = [[0, 0], [1, 0], [1, 1], [0, 1]];
const observed = (id, brand, source, ocr_lines = []) => ({ id, brand, source, ocr_lines, outline, shelf: 'shelf_001' });
const products = [
  observed('product_001', 'Huter', 'ocr_exact_alias', ['Huter SGC 4100W']),
  observed('product_002', null, 'unconfirmed_visual', ['70 / 7 / 46']),
  observed('product_003', 'Huter', 'joint_visual', ['SGC 4100W']),
  observed('product_004', 'Ресанта', 'ocr_exact_alias', ['ОК-1000Е 70/7/46']),
  observed('product_005', 'Вихрь', 'ocr_exact_alias', ['Р-3А/82']),
  observed('product_006', 'Eurolux', 'ocr_exact_alias', ['IWM-160']),
  observed('product_007', 'Ресанта', 'ocr_exact_alias', ['ОК-1000Е']),
  observed('product_008', null, 'ambiguous_ocr', ['70/7/46']),
  observed('product_009', 'Huter', 'ocr_exact_alias', ['GGT-15004S']),
  observed('product_010', 'Ресанта', 'ocr_exact_alias', ['ОК-1000Е 67/4/12']),
];
const report = { revision: 'branded-shelf-20261130', evidence_version: 2, width: 900, height: 900,
  ocr_complete: true, shelves: [{ id: 'shelf_001', outline }], products };

const schemas = `
 CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA crm_private; CREATE SCHEMA storage;
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
 GRANT USAGE ON SCHEMA public,auth,private TO authenticated;
 GRANT USAGE ON SCHEMA public TO service_role;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 CREATE TABLE public.users(id uuid PRIMARY KEY,name text,role text,created_at timestamptz DEFAULT now());
 CREATE TABLE public.price_list(sku text,product text);
 CREATE TABLE public.purchase_history(client_id uuid,sku text,month date,qty numeric,revenue numeric DEFAULT 0);
 CREATE TABLE public.stand_asset_types_v236346(id uuid PRIMARY KEY,brand text);
 CREATE TABLE public.stand_assets_v236346(id uuid PRIMARY KEY,asset_code text);
 CREATE TABLE public.stand_placements_v236346(id uuid PRIMARY KEY,asset_id uuid,asset_type_id uuid,client_id uuid,
   manager_name text,address text,status text,last_control_photo_path text,last_control_at timestamptz,
   installation_photo_path text,installed_at date,vision_status text,vision_summary text);
 CREATE TABLE public.stand_360_legal_bindings_v3(placement_id uuid PRIMARY KEY,legal_client_id uuid,physical_point_id uuid);
 CREATE TABLE public.stand_360_multi_sku_v3(placement_id uuid,catalog_sku text,raw_sku text);
 CREATE TABLE public.stand_360_sku_links_v2(placement_id uuid,catalog_sku text,raw_sku text);
 CREATE TABLE public.stand_placement_items_v236346(placement_id uuid,sku text,product_name text);
 CREATE TABLE public.stand_360_edit_audit_v3(placement_id uuid,action text,before_value jsonb,after_value jsonb,changed_by uuid);
 CREATE TABLE public.route_physical_point_clients(point_id uuid,client_id uuid);
 CREATE TABLE public.route_plans(id uuid PRIMARY KEY,client_id uuid,linked_client_ids uuid[],manager_name text,
  physical_point_id uuid,address text,visit_date date,review_status text,sort_order int,visited bool,removed bool,
  linked_visit_id text,is_office_day bool,is_network_point bool,approved bool,published_at timestamptz);
 CREATE TABLE storage.objects(bucket_id text,name text);
 CREATE TABLE public.stand_photos_v236346(id uuid DEFAULT gen_random_uuid(),placement_id uuid,storage_path text,
   stage text,captured_at timestamptz DEFAULT now(),created_at timestamptz DEFAULT now(),comment text,created_by uuid);
 CREATE TABLE public.stand_360_photo_sources_v1(placement_id uuid,photo_id uuid,origin text,source_note text,submitted_by uuid);
 CREATE TABLE public.stand_360_photo_requests_v1(placement_id uuid,status text,fulfilled_at timestamptz,photo_id uuid);
 CREATE TABLE public.visits(id uuid PRIMARY KEY, date date,route_plan_id text,is_duplicate bool,result text,client_id uuid,
   manager_id uuid,created_at timestamptz DEFAULT now());
 CREATE TABLE public.tasks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),client_id uuid,manager_id uuid,manager_name text,
  title text,text text,due_date date,next_contact_date date,done bool,auto_generated bool,review_status text,source text,
  basis text,expected_result text,reviewed_at timestamptz,ai_selection_context jsonb,created_at timestamptz DEFAULT now(),
  visit_id uuid,done_at timestamptz,closed_by text,done_comment text,result_achieved text,next_step text,proof text);
 ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
 CREATE POLICY tasks_read ON public.tasks FOR SELECT TO authenticated USING(manager_id=auth.uid());
 GRANT SELECT ON public.tasks TO authenticated,service_role;
 CREATE TABLE public.stand_vision_checks_v236347(id uuid,placement_id uuid,status text,photo_quality_score int);
 GRANT SELECT ON public.stand_placements_v236346,public.stand_vision_checks_v236347 TO service_role;
 CREATE FUNCTION public.crm_stands_vision_task_apply_v236367(uuid,uuid) RETURNS jsonb
 LANGUAGE sql AS $$ SELECT '{"status":"legacy"}'::jsonb $$;
 CREATE FUNCTION private.crm_stands_role_v236346() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT role FROM public.users WHERE id=auth.uid() $$;
 CREATE FUNCTION private.crm_stands_user_name_v236346() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT name FROM public.users WHERE id=auth.uid() $$;
`;

export async function setup() {
  const db = new PGlite();
  await db.exec(schemas);
  const scope = await migration('20261112133500_stands360_v3_feedback.sql');
  await db.exec(scope.slice(scope.indexOf('create or replace function private.crm_stands_v3_check'),
    scope.indexOf('create or replace function public.crm_stands_multi_sku_save_v3')));
  const context = await migration('20261201124029_stands_outlet_visits_and_closed_months.sql');
  await db.exec(context.slice(context.indexOf('CREATE FUNCTION private.crm_stand_visit_context_v1'),
    context.indexOf('CREATE OR REPLACE FUNCTION public.crm_stands_360_v3')));
  await db.exec(await migration('20261201132802_stands_360_archive_recognition_jobs.sql'));
  await db.exec(await migration('20261209143844_stand_visit_recommendations_pilot.sql'));
  await db.exec(await migration('20261209144109_stand_visit_recommendations_private_api.sql'));
  await db.exec(await migration('20261216112817_stand_photo_catalog_and_route_tasks.sql'));
  await db.exec(await migration('20261216123617_stand_photo_regions_v3.sql'));
  await db.exec(await migration('20261216130005_stand_workspace_photo_commerce.sql'));
  const workerHash='a'.repeat(64);
  await db.exec(`
   INSERT INTO crm_private.stand_archive_worker_state_v1(key_hash) VALUES ('${workerHash}');
   INSERT INTO public.users(id,name,role) VALUES ('${director}','Директор','df'),('${manager}','Менеджер','manager'),('${other}','Другой','manager');
   INSERT INTO public.stand_asset_types_v236346 VALUES ('${placement}','HUTER');
   INSERT INTO public.stand_placements_v236346(id,asset_type_id,client_id,manager_name,address,status,last_control_photo_path,last_control_at)
   VALUES ('${placement}','${placement}','${client}','Менеджер','ул. Центральная, 1','active','${photo}',now()-interval '31 days');
   INSERT INTO public.route_physical_point_clients VALUES ('${point}','${client}'),('${wrongPoint}','${client}');
   INSERT INTO public.stand_360_legal_bindings_v3 VALUES ('${placement}','${client}','${point}');
   INSERT INTO public.price_list VALUES ('70/7/46','Снегоуборщик Huter SGC 4100W'),('72/5/6','Рубанок электрический Р-3А/82 Вихрь'),
    ('67/4/12','Конвектор ОК-1000Е (LED) Ресанта'),('70/52/160','Сварочный аппарат IWM-160 Eurolux'),
    ('70/2/188','Триммер GGT-15004S Huter'),('70/2/199','Триммер GGT-15004S (другая комплектация) Huter');
   INSERT INTO public.stand_placement_items_v236346 VALUES ('${placement}','70/2/188');
   INSERT INTO public.purchase_history VALUES ('${client}','70/7/46',(date_trunc('month',now())-interval '1 month')::date,3),
    ('${client}','70/2/188',(date_trunc('month',now())-interval '4 months')::date,5);
   INSERT INTO public.purchase_history SELECT '${other}','70/2/199',d::date,1
   FROM generate_series(date_trunc('month',now())-interval '6 months',date_trunc('month',now())-interval '1 month',interval '1 month') d;
  `);
  async function actor(role, user) {
    await db.exec('RESET ROLE');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[user||'']);
    await db.exec('SET ROLE '+role);
  }
  async function admin() { await actor('postgres'); }
  async function rpc(name,types,args) {
    return (await db.query('SELECT public.'+name+'('+types.map((type,i)=>'$'+(i+1)+'::'+type).join(',')+') AS result',args)).rows[0].result;
  }
  function review(key=null,title=null,detail=null,path=photo) {
    return rpc('crm_stand_photo_review_v2',['uuid','text','text','text','text'],[placement,path,key,title,detail]);
  }
  async function resultFromWorker(input=report) {
    await actor('authenticated',director);
    await rpc('crm_stand_archive_recognition_v1',['uuid','text','text'],[placement,'request',photo]);
    await actor('service_role');
    const worker=(action,jobId,lease,report)=>rpc('crm_stand_archive_worker_v1',
      ['text','text','uuid','uuid','jsonb','text'],[workerHash,action,jobId,lease,report,null]);
    const claimed=(await worker('claim',null,null,null)).job;
    assert.equal(claimed.photo_path,photo);
    assert.equal((await worker('finish',claimed.id,claimed.lease,input)).ok,true);
    return claimed.id;
  }
  async function addRoute(id, outlet, offset) {
    await admin();
    await db.query(`INSERT INTO public.route_plans(id,client_id,manager_name,physical_point_id,visit_date,review_status)
      VALUES ($1,$2,'Менеджер',$3,timezone('Europe/Minsk',now())::date+$4::int,'pending')`,[id,client,outlet,offset]);
  }
  function routeTasks(ids) {
    return db.query('SELECT * FROM public.crm_stand_route_tasks_v2($1::uuid[])',[ids]).then(result=>result.rows);
  }
  async function saveStandVisit(routeId,taskIds) {
    await admin();
    return db.transaction(async tx=>{
      const {rows:[saved]}=await tx.query(`INSERT INTO public.visits(id,date,route_plan_id,result,client_id,manager_id)
        SELECT gen_random_uuid(),visit_date,id::text,'Переговоры',client_id,$2 FROM public.route_plans WHERE id=$1
        RETURNING *`,[routeId,manager]);
      await tx.query('UPDATE public.route_plans SET visited=true,linked_visit_id=$2 WHERE id=$1',[routeId,saved.id]);
      const updated=await tx.query('UPDATE public.tasks SET done=true WHERE id=ANY($1::uuid[]) RETURNING *',[taskIds]);
      return {visit:saved,tasks:updated.rows};
    });
  }
  async function uploadStandPhoto(name,origin='manager') {
    const path='control/'+placement+'/'+name;
    await admin();
    await db.query("INSERT INTO storage.objects VALUES ('stand-files',$1)",[path]);
    await actor('authenticated',manager);
    return rpc('crm_stands_photo_control_v1',['uuid','text','text','text'],[placement,path,origin,'Контрольный снимок']);
  }
  return { db, actor, admin, rpc, review, resultFromWorker, addRoute, routeTasks, saveStandVisit, uploadStandPhoto };
}

test('completed photo prepares one immediate obligation and carries it to the correct future visit', async () => {
  const {db, actor, admin, rpc, review, resultFromWorker, addRoute, routeTasks}=await setup();
  try {
    await resultFromWorker({...report,evidence_version:3,regional_ocr:'vision'});
    await admin();
    const {rows:[created]}=await db.query("SELECT id,due_date,ai_selection_context FROM public.tasks WHERE source='stand_advice'");
    assert.ok(created.id);
    assert.equal(created.due_date,null);
    assert.equal(created.ai_selection_context.auto_prepared,true);
    const key=created.ai_selection_context.advice_key;
    await actor('authenticated',director);
    const preview=await rpc('crm_stand_photo_followup_v3',['uuid','text'],[placement,photo]);
    assert.equal(preview.saved_tasks[key].auto_prepared,true);
    assert.equal((await review(key,'Уточнить остатки','Сверить точное количество к заказу')).task_id,created.id);
    await addRoute(otherVisit,wrongPoint,28);
    await addRoute(visit,point,28);
    await actor('authenticated',manager);
    const routed=await routeTasks([visit,otherVisit]);
    assert.equal(routed.length,1);
    assert.equal(routed[0].id,created.id);
    assert.equal(routed[0].ai_selection_context.route_id,visit);
    assert.equal(routed[0].title,'Уточнить остатки');
  } finally { await db.close(); }
});

test('a task waits while the stand outlet is ambiguous and attaches when that outlet is confirmed', async () => {
  const {db, actor, admin, resultFromWorker, addRoute, routeTasks}=await setup();
  try {
    await admin();
    await db.query('UPDATE public.stand_360_legal_bindings_v3 SET physical_point_id=NULL WHERE placement_id=$1',[placement]);
    await resultFromWorker({...report,evidence_version:3,regional_ocr:'vision'});
    await addRoute(visit,point,28);
    await addRoute(otherVisit,wrongPoint,28);
    const {rows:[waiting]}=await db.query("SELECT id,due_date FROM public.tasks WHERE source='stand_advice'");
    assert.ok(waiting.id);
    assert.equal(waiting.due_date,null);
    await actor('authenticated',manager);
    assert.deepEqual(await routeTasks([visit,otherVisit]),[]);
    await admin();
    await db.query('UPDATE public.stand_360_legal_bindings_v3 SET physical_point_id=$1 WHERE placement_id=$2',[point,placement]);
    await actor('authenticated',manager);
    const tasks=await routeTasks([visit,otherVisit]);
    assert.deepEqual(tasks.map(t=>[t.id,t.ai_selection_context.route_id]),[[waiting.id,visit]]);
  } finally { await db.close(); }
});

test('manual photo SKU overrides the OCR match, records audit and adds 1C facts once', async () => {
  const {db, actor, admin, rpc, review, resultFromWorker}=await setup();
  try {
    await resultFromWorker();
    await admin();
    await db.query("UPDATE public.purchase_history SET revenue=400 WHERE sku='70/7/46'");
    await db.query("UPDATE public.purchase_history SET revenue=500 WHERE sku='70/2/188'");
    await db.query("INSERT INTO public.stand_placement_items_v236346 VALUES ($1,'несверенная группа','описание')",[placement]);
    await actor('authenticated',manager);
    const save=(sku,product=null,slot=null,path=photo)=>rpc('crm_stand_photo_sku_save_v3',
      ['uuid','text','text','text','text'],[placement,path,product,slot,sku]);
    await assert.rejects(save('73/6/2/6'),{code:'22023'});
    await assert.rejects(save('70/2/188',null,null,'replaced.jpg'),{code:'22023'});
    assert.equal((await save('70/2/188','product_004')).matches.product_004.evidence,'manual');
    const extra=Object.values((await save('70/7/46')).matches)
      .find(x=>x.evidence==='manual'&&x.sku==='70/7/46');
    assert.equal(extra.sku,'70/7/46');
    await save('70/7/46');
    const totals=await rpc('crm_stands_360_skus_v3',['uuid'],[placement]);
    assert.equal(totals.ship_6m,900);
    assert.equal(totals.unresolved_groups,1);
    assert.equal(totals.rows.filter(x=>x.raw_sku==='70/7/46').length,1);
    assert.equal(totals.rows.find(x=>x.raw_sku==='70/7/46').from_photo,true);
    await save(null,null,extra.slot);
    assert.equal((await review()).matches[extra.slot],undefined);
    await actor('authenticated',other);
    await assert.rejects(save('70/2/188'),{code:'42501'});
    await admin();
    assert.equal((await db.query('SELECT count(*)::int n FROM public.stand_360_edit_audit_v3')).rows[0].n,3);
  } finally { await db.close(); }
});

test('regional photo report keeps loose markings, conflicting codes and visual matches out of confirmed SKUs', async () => {
  const {db, actor, rpc, review, resultFromWorker}=await setup();
  try {
    const enhanced={
      ...report,evidence_version:3,regional_ocr:'vision',regional_tiles:4,processing_ms:1234,
      regions:[{id:'area_001',kind:'marking',outline,text:'70/7/46'}],
      products:[
        {...products[0],origin:'segment'},
        {...products[1],origin:'package',shelf:null},
        {...products[2],origin:'segment',reference_sku:'70/7/46'},
        {...products[1],id:'product_010',origin:'segment',ocr_lines:['70/7/46','70/7/48']},
        {...products[1],id:'product_011',origin:'segment',ocr_lines:['70/7/46','70 / 7 / 46']},
        {...products[0],id:'product_012',origin:'package'},
      ],
    };
    await resultFromWorker(enhanced);
    await actor('authenticated',director);
    const preview=await review();
    assert.deepEqual(Object.keys(preview.matches).sort(),['product_001','product_011']);
    assert.equal(preview.matches.product_001.evidence,'model');
    assert.equal(preview.matches.product_011.evidence,'article');
    const status=await rpc('crm_stand_archive_recognition_v1',['uuid','text','text'],[placement,'refresh',photo]);
    assert.equal(status.status,'completed');
    assert.deepEqual(status.report.regions,enhanced.regions);
  } finally { await db.close(); }
});

test('photo evidence, edited approval before routing, exact outlet and stable task through rescheduling', async () => {
  const {db, actor, admin, rpc, review, resultFromWorker, addRoute, routeTasks}=await setup();
  try {
    await actor('authenticated',director);
    const archive=action=>rpc('crm_stand_archive_recognition_v1',['uuid','text','text'],[placement,action,photo]);
    assert.equal((await archive('request')).status,'queued');
    const job=await resultFromWorker();
    await actor('authenticated',director);
    const preview=await review();
    assert.deepEqual(Object.keys(preview.matches).sort(),[
      'product_001','product_002','product_005','product_006','product_007','product_010',
    ]);
    assert.equal(new Set(Object.values(preview.matches).map(row=>row.sku)).size,4);
    assert.equal(preview.matches.product_001.evidence,'model');
    assert.equal(preview.matches.product_002.evidence,'article');
    assert.equal(preview.recommendations.find(item=>item.key==='replenish').instruction.includes('70/7/46'),true);
    assert.equal(preview.visit_date,null);
    await assert.rejects(review('display','Задача','Текст','stale.jpg'),{code:'22023'});
    await actor('authenticated',manager);
    assert.equal((await review()).can_approve,false);
    await assert.rejects(review('photo','Задача','Текст'),{code:'42501'});
    await actor('authenticated',director);
    const approved=await review('photo','Уточнить выкладку','Снять маркировку с верхней полки');
    assert.equal(approved.visit_date,null);
    assert.ok(approved.task_id);
    const repeated=await review('photo','Дубль','Этот текст не должен заменить утверждённый');
    assert.equal(repeated.task_id,approved.task_id);

    await addRoute(otherVisit,wrongPoint,1);
    await addRoute(visit,point,2);
    await addRoute(secondVisit,point,4);
    await admin();
    await db.query("UPDATE public.route_plans SET approved=true WHERE id=$1",[visit]);
    await db.query("INSERT INTO crm_private.stand_visit_advice_v1(route_id,recognition_id,advice_key,title,instruction,created_by) VALUES ($1,$2,'photo','Дубль из пилота','Текст',$3)",
      [visit,job,director]);
    await actor('authenticated',manager);
    let tasks=await routeTasks([visit,otherVisit,secondVisit]);
    assert.equal(tasks.length,1);
    assert.equal(tasks[0].id,approved.task_id);
    assert.equal(tasks[0].text,'Уточнить выкладку\nСнять маркировку с верхней полки');
    assert.equal(tasks[0].ai_selection_context.route_id,visit);
    const day=tasks[0].ai_selection_context.route_date;
    const reminders=await rpc('crm_stands_route_plan_v1',['date'],[day]);
    assert.equal(reminders.some(row=>row.advice_title==='Дубль из пилота'),false);
    const originalDate=tasks[0].due_date;
    await actor('authenticated',other);
    assert.deepEqual(await routeTasks([visit,otherVisit,secondVisit]),[]);
    await admin();
    await db.query('UPDATE public.route_plans SET visit_date=visit_date+5 WHERE id=$1',[visit]);
    await actor('authenticated',manager);
    tasks=await routeTasks([visit,otherVisit,secondVisit]);
    assert.equal(tasks.length,1);
    assert.equal(tasks[0].id,approved.task_id);
    assert.notEqual(+tasks[0].due_date,+originalDate);
    assert.equal(tasks[0].ai_selection_context.route_id,visit);
    await admin();
    await db.query('UPDATE public.route_plans SET removed=true WHERE id=$1',[visit]);
    await actor('authenticated',manager);
    tasks=await routeTasks([visit,otherVisit,secondVisit]);
    assert.equal(tasks.length,1);
    assert.equal(tasks[0].ai_selection_context.route_id,secondVisit);
    await admin();
    const visionId='70000000-0000-4000-8000-000000000001';
    await db.query("INSERT INTO public.stand_vision_checks_v236347 VALUES ($1,$2,'completed',30)",[visionId,placement]);
    await actor('service_role');
    const vision=await rpc('crm_stands_vision_task_apply_v236367',['uuid','uuid'],[placement,visionId]);
    assert.equal(vision.task_id,approved.task_id);
  } finally { await db.close(); }
});

test('legacy recognition is readable and can be refreshed without another task', async () => {
  const { db,actor,rpc,review,resultFromWorker }=await setup();
  try {
    const {evidence_version,...legacy}=report;
    legacy.products=products.map(({ocr_lines,...item})=>item);
    await resultFromWorker(legacy);
    await actor('authenticated',director);
    assert.deepEqual((await review()).matches,{});
    const archive=action=>rpc('crm_stand_archive_recognition_v1',['uuid','text','text'],[placement,action,photo]);
    assert.equal((await archive('refresh')).status,'queued');
    assert.equal((await archive('refresh')).status,'queued');
    await resultFromWorker();
    await actor('authenticated',director);
    assert.ok(Object.keys((await review()).matches).length);
    assert.equal((await archive('refresh')).status,'queued');
    await resultFromWorker({...report,evidence_version:3,regional_ocr:'unavailable'});
    await actor('authenticated',director);
    assert.equal((await archive('refresh')).status,'queued');
    await resultFromWorker({...report,evidence_version:3,regional_ocr:'vision'});
    await actor('authenticated',director);
    assert.equal((await archive('refresh')).status,'completed');
  } finally { await db.close(); }
});

test('two commercial tasks share the exact visit and close only with a new representative photo', async () => {
  const {db,actor,admin,review,resultFromWorker,addRoute,routeTasks,saveStandVisit,uploadStandPhoto}=await setup();
  try {
    await resultFromWorker();
    await actor('authenticated',director);
    const preview=await review();
    assert.deepEqual(preview.recommendations.slice(0,2).map(item=>item.key),['replenish','restore']);
    assert.match(preview.recommendations[1].instruction,/70\/2\/188/);
    assert.match(preview.recommendations[1].reason,/5 шт/);
    const a=await review('replenish','Пополнить ходовой товар','Согласовать 3 штуки с продавцом');
    const b=await review('restore','Повторный заказ','Согласовать объём и дату поставки');
    await addRoute(otherVisit,wrongPoint,0);
    await addRoute(visit,point,0);
    await actor('authenticated',manager);
    const tasks=await routeTasks([visit,otherVisit]);
    assert.equal(tasks.length,2);
    assert.ok(tasks.every(t=>t.ai_selection_context.route_id===visit));
    await admin();
    await assert.rejects(db.query('UPDATE public.tasks SET done=true WHERE id=$1',[a.task_id]),{code:'22023'});
    const waiting=await saveStandVisit(visit,[a.task_id,b.task_id]);
    assert.ok(waiting.tasks.every(t=>!t.done&&t.visit_id===waiting.visit.id&&t.ai_selection_context.completion_visit_id===waiting.visit.id));
    assert.equal((await uploadStandPhoto('from-seller.jpg','seller')).tasks_closed,0);
    assert.equal((await uploadStandPhoto('from-visit.jpg')).tasks_closed,2);
    const done=(await routeTasks([visit,otherVisit]));
    assert.deepEqual(done,[]);
    await admin();
    const history=(await db.query('SELECT done,visit_id,proof FROM public.tasks ORDER BY id')).rows;
    assert.ok(history.every(t=>t.done&&t.visit_id===waiting.visit.id&&t.proof.endsWith('/from-visit.jpg')));
  } finally { await db.close(); }
});
