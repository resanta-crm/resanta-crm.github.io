import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const directory = new URL('../supabase/migrations/', import.meta.url);
const migration = name => readFile(new URL(name, directory), 'utf8');
const director = '10000000-0000-4000-8000-000000000001';
const networkDirector = '544fb1e2-ef70-44de-bc62-e0e1596a4bfc';
const branchDirector = 'ba55dfe5-7e48-4f1f-b40e-674c7752fe1a';
const directRoom = '10000000-0000-4000-9000-000000000004';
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
 CREATE TABLE public.users(id uuid PRIMARY KEY,name text,role text,region text,created_at timestamptz DEFAULT now());
 CREATE TABLE public.price_list(sku text,product text);
 CREATE TABLE public.purchase_history(client_id uuid,sku text,month date,qty numeric,revenue numeric DEFAULT 0);
 CREATE TABLE public.stand_asset_types_v236346(id uuid PRIMARY KEY,brand text);
 CREATE TABLE public.stand_assets_v236346(id uuid PRIMARY KEY,asset_code text);
 CREATE TABLE public.stand_placements_v236346(id uuid PRIMARY KEY,asset_id uuid,asset_type_id uuid,client_id uuid,client_name text,
   manager_name text,address text,status text,last_control_photo_path text,last_control_at timestamptz,
   installation_photo_path text,installed_at date,vision_status text,vision_summary text);
 CREATE TABLE public.stand_360_legal_bindings_v3(placement_id uuid PRIMARY KEY,legal_client_id uuid,physical_point_id uuid);
 CREATE TABLE public.stand_360_multi_sku_v3(placement_id uuid,catalog_sku text,raw_sku text);
 CREATE TABLE public.stand_360_sku_links_v2(placement_id uuid,catalog_sku text,raw_sku text);
 CREATE TABLE public.stand_placement_items_v236346(placement_id uuid,sku text,product_name text);
 CREATE TABLE public.stand_360_edit_audit_v3(placement_id uuid,action text,before_value jsonb,after_value jsonb,changed_by uuid);
 CREATE TABLE public.route_physical_points(id uuid PRIMARY KEY,city text,address text,active bool);
 CREATE TABLE public.route_physical_point_clients(point_id uuid,client_id uuid);
 CREATE TABLE public.route_plans(id uuid PRIMARY KEY,client_id uuid,linked_client_ids uuid[],manager_name text,
  physical_point_id uuid,city text,address text,visit_date date,review_status text,sort_order int,visited bool,removed bool,
  linked_visit_id text,is_office_day bool,is_network_point bool,approved bool,published_at timestamptz);
 CREATE TABLE storage.objects(bucket_id text,name text);
 CREATE TABLE public.stand_photos_v236346(id uuid DEFAULT gen_random_uuid(),placement_id uuid,storage_path text,
   stage text,captured_at timestamptz DEFAULT now(),created_at timestamptz DEFAULT now(),comment text,created_by uuid);
 CREATE TABLE public.stand_360_photo_sources_v1(placement_id uuid,photo_id uuid,origin text,source_note text,submitted_by uuid);
 CREATE TABLE public.stand_360_photo_requests_v1(placement_id uuid,status text,fulfilled_at timestamptz,photo_id uuid);
 CREATE TABLE public.visits(id uuid PRIMARY KEY, date date,route_plan_id text,is_duplicate bool,result text,client_id uuid,
   manager_id uuid,created_at timestamptz DEFAULT now());
 CREATE TABLE public.tasks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),client_id uuid,manager_id uuid,manager_name text,
  title text,text text,due_date date,next_contact_date date,done bool,auto_generated bool,review_status text,source text,priority text,
  basis text,expected_result text,reviewed_at timestamptz,ai_selection_context jsonb,created_at timestamptz DEFAULT now(),
  visit_id uuid,done_at timestamptz,closed_by text,done_comment text,result_achieved text,next_step text,proof text);
 ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
 CREATE POLICY tasks_read ON public.tasks FOR SELECT TO authenticated USING(manager_id=auth.uid());
 GRANT SELECT ON public.tasks TO authenticated,service_role;
 CREATE TABLE public.stand_vision_checks_v236347(id uuid,placement_id uuid,status text,photo_quality_score int);
 GRANT SELECT ON public.stand_placements_v236346,public.stand_vision_checks_v236347 TO service_role;
 CREATE FUNCTION public.crm_stands_vision_task_apply_v236367(uuid,uuid) RETURNS jsonb
 LANGUAGE sql AS $$ SELECT '{"status":"legacy"}'::jsonb $$;
 CREATE TABLE public.stand_roles_v236346(user_id uuid PRIMARY KEY,stand_role text);
 CREATE TABLE public.connect_rooms_v1(id uuid PRIMARY KEY,kind text,direct_key text UNIQUE);
 CREATE TABLE public.connect_room_members_v1(room_id uuid,user_id uuid,PRIMARY KEY(room_id,user_id));
 CREATE TABLE public.connect_permissions_v1(user_id uuid PRIMARY KEY,chat_enabled bool);
 CREATE TABLE public.connect_messages_v1(id uuid PRIMARY KEY,room_id uuid REFERENCES public.connect_rooms_v1,
  sender_id uuid,body text CHECK(body NOT LIKE '%[test write failure]%'));
 CREATE TABLE public.connect_preferences_v2(room_id uuid,user_id uuid,muted bool);
 CREATE TABLE public.test_connect_delivery(message_id uuid,recipient_id uuid,PRIMARY KEY(message_id,recipient_id));
 CREATE FUNCTION public.connect_enqueue_v2(text,uuid,uuid,uuid,uuid,text,timestamptz) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.test_connect_delivery VALUES($2,$5) ON CONFLICT DO NOTHING $$;
 CREATE FUNCTION public.connect_create_room_v1(text,text,uuid[]) RETURNS uuid LANGUAGE plpgsql AS $$
 DECLARE result uuid; owner_id uuid:=auth.uid(); recipient uuid:=$3[1]; key text;
 BEGIN
  key:=least(owner_id::text,recipient::text)||':'||greatest(owner_id::text,recipient::text);
  SELECT id INTO result FROM public.connect_rooms_v1 WHERE direct_key=key;
  IF result IS NULL THEN
   INSERT INTO public.connect_rooms_v1 VALUES(gen_random_uuid(),'direct',key) RETURNING id INTO result;
   INSERT INTO public.connect_room_members_v1 VALUES(result,owner_id),(result,recipient);
  END IF;
  RETURN result;
 END $$;
 CREATE FUNCTION public.test_connect_queue() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  INSERT INTO public.test_connect_delivery SELECT NEW.id,user_id FROM public.connect_room_members_v1
   WHERE room_id=NEW.room_id AND user_id<>NEW.sender_id ON CONFLICT DO NOTHING;
  RETURN NEW;
 END $$;
 CREATE TRIGGER test_connect_queue AFTER INSERT ON public.connect_messages_v1 FOR EACH ROW EXECUTE FUNCTION public.test_connect_queue();
 CREATE FUNCTION public.connect_active_staff_v1(p_user uuid) RETURNS bool LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) $$;
 CREATE FUNCTION private.crm_stands_role_v236346() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT stand_role FROM public.stand_roles_v236346 WHERE user_id=auth.uid()),
   (SELECT role FROM public.users WHERE id=auth.uid())) $$;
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
  await db.exec(await migration('20261216133842_stand_route_address_and_director_assignment.sql'));
  await db.exec(await migration('20261216141023_stand_route_exact_scope_for_existing_tasks.sql'));
  await db.exec(await migration('20261217050058_stand_director_workflow.sql'));
  const workerHash='a'.repeat(64);
  await db.exec(`
   INSERT INTO crm_private.stand_archive_worker_state_v1(key_hash) VALUES ('${workerHash}');
   INSERT INTO public.users(id,name,role) VALUES ('${director}','Директор','df'),('${manager}','Менеджер','manager'),('${other}','Другой','manager');
   INSERT INTO public.users(id,name,role) VALUES ('${networkDirector}','ДФС','boss'),('${branchDirector}','Сидарович К.Н.','boss');
   UPDATE public.users SET region='Витебск' WHERE id IN ('${manager}','${branchDirector}');
   INSERT INTO public.stand_roles_v236346 VALUES ('${networkDirector}','dfs'),('${branchDirector}','df');
   INSERT INTO public.connect_rooms_v1 VALUES ('${directRoom}','direct','${networkDirector}:${branchDirector}');
   INSERT INTO public.connect_room_members_v1 VALUES ('${directRoom}','${networkDirector}'),('${directRoom}','${branchDirector}');
   INSERT INTO public.connect_permissions_v1 VALUES ('${networkDirector}',true),('${branchDirector}',true);
   INSERT INTO public.stand_asset_types_v236346 VALUES ('${placement}','HUTER');
   INSERT INTO public.stand_placements_v236346(id,asset_type_id,client_id,manager_name,address,status,last_control_photo_path,last_control_at)
   VALUES ('${placement}','${placement}','${client}','Менеджер','ул. Центральная, 1','active','${photo}',now()-interval '31 days');
   INSERT INTO public.route_physical_points VALUES ('${point}','Полоцк','Центральная 1',true),
    ('${wrongPoint}','Новополоцк','Центральная 1',true);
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

test('an unbound stand attaches only to the same city, street and house when the route changes', async () => {
  const {db,actor,admin,resultFromWorker,addRoute,routeTasks}=await setup();
  try {
    await admin();
    await db.query('UPDATE public.stand_360_legal_bindings_v3 SET physical_point_id=NULL');
    await resultFromWorker({...report,evidence_version:3,regional_ocr:'vision'});
    await addRoute(otherVisit,wrongPoint,1);
    await db.query("UPDATE public.stand_placements_v236346 SET address='Витебская обл., г. Полоцк, ул. Центральная, д. 1'");
    await db.query("UPDATE public.route_physical_points SET address='Центральная 1 маг. Партнёр' WHERE id=$1",[point]);
    await actor('authenticated',manager);
    assert.deepEqual(await routeTasks([otherVisit]),[]);
    await addRoute(visit,point,7);
    await db.query("UPDATE public.route_plans SET approved=true WHERE id IN ($1,$2)",[visit,otherVisit]);
    const {rows:[card]}=await db.query("SELECT next_route_id,point_ambiguous FROM private.crm_stand_visit_context_v1($1,current_date)",[placement]);
    assert.deepEqual(card,{next_route_id:visit,point_ambiguous:false});
    await actor('authenticated',manager);
    const [task]=await routeTasks([otherVisit,visit]);
    assert.equal(task.ai_selection_context.point_id,point);
    assert.equal(task.ai_selection_context.route_id,visit);
    await admin();
    const {rows:[compounds]}=await db.query(`SELECT
      private.crm_stand_address_matches_v4('Полоцк, ул. Центральная, 114г-2','Полоцк','Центральная 114 г-2') same,
      private.crm_stand_address_matches_v4('Полоцк, ул. Центральная, 114г-2','Полоцк','Центральная 114г') other`);
    assert.deepEqual(compounds,{same:true,other:false});
    const legacy=await db.query(`INSERT INTO public.tasks(client_id,manager_id,manager_name,title,text,review_status,source,ai_selection_context)
      SELECT $1,$2,'Менеджер','Стенд: исправить выкладку','Историческая задача','approved','stand_vision',
      jsonb_build_object('placement_id',$3::uuid,'route_id',r)
      FROM unnest(ARRAY[$4::uuid,$5::uuid]) r RETURNING id,ai_selection_context`,
      [client,manager,placement,visit,otherVisit]);
    const exactLegacy=legacy.rows.find(t=>t.ai_selection_context.route_id===visit);
    await actor('authenticated',manager);
    assert.deepEqual((await routeTasks([visit,otherVisit])).map(t=>t.id).sort(),[task.id,exactLegacy.id].sort());
    await admin();
    await db.query('UPDATE public.route_physical_points SET active=false WHERE id=$1',[point]);
    await db.query('UPDATE public.route_plans SET visit_date=visit_date+1 WHERE id=$1',[visit]);
    const {rows:[blocked]}=await db.query("SELECT next_route_id,point_ambiguous FROM private.crm_stand_visit_context_v1($1,current_date)",[placement]);
    assert.deepEqual(blocked,{next_route_id:null,point_ambiguous:true});
    await actor('authenticated',manager);
    assert.deepEqual(await routeTasks([otherVisit,visit]),[]);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM public.tasks WHERE source='stand_vision'")).rows[0].n,2);
  } finally { await db.close(); }
});

test('DFS creates one separate DF obligation and sends exactly one private CONNECT message', async () => {
  const {db,actor,admin,rpc,review,resultFromWorker,addRoute,routeTasks}=await setup();
  const assign=(key=null,title=null,detail=null,path=photo)=>rpc('crm_stand_director_assignment_v1',
    ['uuid','text','text','text','text'],[placement,path,key,title,detail]);
  try {
    await resultFromWorker();
    await actor('authenticated',director);
    await assert.rejects(assign('replenish','Повторный заказ','Согласуйте количество'),{code:'42501'});
    await actor('authenticated',branchDirector);
    await assert.rejects(assign(),{code:'42501'});
    await actor('authenticated',networkDirector);
    assert.deepEqual(await assign(),{assignee:'Сидарович К.Н.',saved_tasks:{}});
    assert.ok((await review()).recommendations.some(item=>item.key==='replenish'));
    await assert.rejects(assign('replenish','Повторный заказ','Согласуйте количество','old.jpg'),{code:'22023'});
    await assert.rejects(assign('replenish','Повторный заказ','[test write failure]'),{code:'23514'});
    await admin();
    assert.deepEqual((await db.query("SELECT id FROM public.tasks WHERE source='stand_director'")).rows,[]);
    await db.query("UPDATE public.connect_rooms_v1 SET kind='group'");
    await actor('authenticated',networkDirector);
    await assert.rejects(assign('replenish','Повторный заказ','Согласуйте количество'),{code:'22023'});
    await admin();
    await db.query("UPDATE public.connect_rooms_v1 SET kind='direct'");
    await actor('authenticated',networkDirector);
    const first=await assign('replenish','Повторный заказ','Согласуйте количество с Рудневым');
    const retry=await assign('replenish','Текст с повторной попытки','Повторная отправка');
    assert.ok(first.task_id);
    assert.equal(first.existing,false);
    assert.deepEqual(retry,{...first,existing:true});
    assert.deepEqual((await assign()).saved_tasks,{replenish:{done:false}});
    await actor('authenticated',branchDirector);
    const tasks=(await db.query('SELECT id,manager_id,title,source FROM public.tasks')).rows;
    assert.deepEqual(tasks,[{id:first.task_id,manager_id:branchDirector,title:'Повторный заказ',source:'stand_director'}]);
    await addRoute(visit,point,1);
    await actor('authenticated',manager);
    assert.deepEqual(await routeTasks([visit]),[]);
    await admin();
    const messages=(await db.query('SELECT * FROM public.connect_messages_v1')).rows;
    assert.equal(messages.length,1);
    assert.deepEqual([messages[0].id,messages[0].room_id,messages[0].sender_id],[first.message_id,directRoom,networkDirector]);
    assert.match(messages[0].body,/Согласуйте количество с Рудневым/);
  } finally { await db.close(); }
});

test('director workflow tracks private reading, accepted work, postponement, reminders, delegation and completion', async () => {
  const {db,actor,admin,rpc,resultFromWorker,addRoute,routeTasks}=await setup();
  const second='10000000-0000-4000-8000-000000000010';
  const workflow=(action,params={})=>rpc('crm_stand_director_workflow_v2',['text','uuid','uuid','uuid','jsonb'],
    [action,params.placement||null,params.room||null,params.task||null,params.payload||{}]);
  const date=(offset)=>db.query("SELECT (timezone('Europe/Minsk',now())::date+$1::int)::text AS d",[offset]).then(r=>r.rows[0].d);
  const action=(task,kind,values={},id=crypto.randomUUID())=>workflow(kind,{task:task.task_id,payload:{request_id:id,revision:task.revision,...values}});
  try{
    await resultFromWorker();
    await admin();
    await db.query("INSERT INTO public.users(id,name,role,region) VALUES($1,'Самойлов','boss','Гомель')",[second]);
    await db.query("INSERT INTO public.stand_roles_v236346 VALUES($1,'df')",[second]);
    await db.query("INSERT INTO public.connect_permissions_v1 VALUES($1,true)",[second]);
    const due=await date(3),later=await date(6),reopened=await date(9);
    await actor('authenticated',networkDirector);
    const list=await workflow('list',{placement});
    assert.equal(list.directors.length,2);
    assert.equal(list.directors.find(x=>x.id===branchDirector).recommended,true);
    const payload={request_id:crypto.randomUUID(),assignee_id:branchDirector,title:'Повторная продажа',
     instruction:'Согласовать заказ',due_on:due,priority:'высокий',expected_result:'Получить заказ',advice_key:'replenish',photo_path:photo};
    let task=await workflow('create',{placement,payload});
    assert.equal(task.room_id,directRoom);assert.equal(task.state,'sent');assert.equal(task.due_on,due);
    assert.equal((await workflow('create',{placement,payload})).task_id,task.task_id);
    const secondTask=await workflow('create',{placement,payload:{...payload,request_id:crypto.randomUUID(),assignee_id:second,advice_key:null}});
    assert.notEqual(secondTask.room_id,directRoom);
    assert.equal(secondTask.assignee_id,second);
    await actor('authenticated',second);
    assert.equal((await workflow('list',{placement})).tasks.length,1);
    await assert.rejects(action(task,'accept'),{code:'42501'});
    await actor('authenticated',manager);
    await assert.rejects(workflow('list',{placement}),{code:'42501'});
    await actor('authenticated',branchDirector);
    let chat=await workflow('chat',{room:directRoom});
    assert.equal(chat.tasks[0].task_id,task.task_id);
    await assert.rejects(workflow('create',{placement,payload}),{code:'42501'});
    task=await workflow('read',{task:task.task_id});
    assert.ok(task.read_at);assert.equal(task.state,'sent');
    assert.equal((await workflow('read',{task:task.task_id})).history.filter(e=>e.action==='read').length,1);
    const acceptId=crypto.randomUUID();
    const old=task;task=await action(task,'accept',{},acceptId);
    assert.equal(task.state,'in_progress');
    assert.equal((await action(old,'accept',{},acceptId)).revision,task.revision);
    await assert.rejects(action(task,'postpone',{due_on:later}),{code:'22023'});
    task=await action(task,'postpone',{due_on:later,note:'Нужен ответ клиента'});
    assert.equal(task.state,'postponement');assert.equal(task.due_on,due);
    await admin();
    assert.equal((await db.query("SELECT due_date::text AS d FROM public.tasks WHERE id=$1",[task.task_id])).rows[0].d,due);
    await assert.rejects(db.query('UPDATE public.tasks SET due_date=$1 WHERE id=$2',[later,task.task_id]),{code:'22023'});
    await actor('authenticated',networkDirector);
    task=await action(task,'approve_postpone');assert.equal(task.due_on,later);
    await actor('authenticated',branchDirector);
    task=await action(task,'delegate',{title:'Согласовать заказ',instruction:'Сверить количество и поставить заказ'});
    assert.ok(task.linked_field_task_id);
    await addRoute(visit,point,8);
    await actor('authenticated',manager);
    assert.deepEqual((await routeTasks([visit])).map(t=>t.id),[task.linked_field_task_id]);
    await admin();
    const counts=await db.query('SELECT private.crm_stand_workflow_reminders_v2($1) n',[await date(5)]);
    assert.ok(counts.rows[0].n>=1);
    assert.equal((await db.query('SELECT private.crm_stand_workflow_reminders_v2($1) n',[await date(5)])).rows[0].n,0);
    await db.query('SELECT private.crm_stand_workflow_reminders_v2($1)',[await date(7)]);
    const deliveries=(await db.query("SELECT d.recipient_id,m.body FROM public.test_connect_delivery d JOIN public.connect_messages_v1 m ON m.id=d.message_id WHERE m.room_id=$1",[directRoom])).rows;
    assert.ok(deliveries.some(d=>d.recipient_id===networkDirector&&d.body.includes('Прочитал')));
    assert.ok(deliveries.some(d=>d.recipient_id===networkDirector&&d.body.includes('Запросил перенос')));
    assert.ok(deliveries.some(d=>d.recipient_id===branchDirector&&d.body.includes('Срок завтра')));
    assert.ok(deliveries.some(d=>d.recipient_id===networkDirector&&d.body.includes('Просрочено')));
    await actor('authenticated',branchDirector);
    task=await action(task,'complete',{note:'Заказ 3 штуки согласован'});
    assert.equal(task.state,'completed');assert.equal(task.result,'Заказ 3 штуки согласован');
    assert.equal((await db.query('SELECT done FROM public.tasks WHERE id=$1',[task.task_id])).rows[0].done,true);
    await actor('authenticated',networkDirector);
    task=await action(task,'reopen',{due_on:reopened,note:'Уточнить дату поставки'});
    assert.equal(task.state,'in_progress');assert.equal(task.due_on,reopened);
    assert.ok(task.history.some(e=>e.action==='complete'&&e.note==='Заказ 3 штуки согласован'));
    await actor('authenticated',branchDirector);
    task=await action(task,'postpone',{due_on:await date(12),note:'Перенести'});
    await actor('authenticated',networkDirector);
    task=await action(task,'reject_postpone');assert.equal(task.due_on,reopened);
    assert.equal(task.state,'in_progress');
    let manual=await workflow('create',{placement,payload:{...payload,request_id:crypto.randomUUID(),advice_key:null}});
    await actor('authenticated',branchDirector);
    manual=await action(manual,'postpone',{due_on:later,note:'Нужен новый срок'});
    await actor('authenticated',networkDirector);
    manual=await action(manual,'reject_postpone');assert.equal(manual.state,'sent');
    await actor('authenticated',branchDirector);
    manual=await action(manual,'accept');
    manual=await action(manual,'delegate',{title:'Расширить ассортимент',instruction:'Согласовать новые позиции с клиентом'});
    assert.ok(manual.linked_field_task_id);
    assert.equal(manual.field_task.manager,'Менеджер');
    await assert.rejects(action(manual,'delegate',{title:'Повтор',instruction:'Повтор'}),{code:'22023'});
    await actor('authenticated',manager);
    assert.deepEqual((await routeTasks([visit])).map(t=>t.id).sort(),[task.linked_field_task_id,manual.linked_field_task_id].sort());
  }finally{await db.close();}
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
