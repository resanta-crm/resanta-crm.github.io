import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';

const migration=new URL('../supabase/migrations/20261216085526_triovist_strategy_native_v1.sql',import.meta.url);
const goalMigration=new URL('../supabase/migrations/20261216123718_triovist_listing_goal_fields.sql',import.meta.url);
const evidenceMigration=new URL('../supabase/migrations/20261216123821_triovist_listing_current_evidence.sql',import.meta.url);
const autonomousMigration=new URL('../supabase/migrations/20261217135020_triovist_listing_strategy_autonomous_evidence.sql',import.meta.url);
const owner=randomUUID(), outsider=randomUUID();
const preset='5f86c24b-9470-4b6f-8136-f92dd79fc23b';
const group=createHash('sha256').update('Бытовая техника\0Обогреватели').digest('hex').slice(0,32);
const action={id:'description',kind:'description',sku:'conv-1',title:'Проверить описание',
  requires_approval:true,evidence:{card_at:new Date().toISOString()}};
const observing={id:'monitor',kind:'monitoring',sku:'conv-1',title:'Наблюдать'};
const draft=overrides=>({request_id:randomUUID(),group_id:group,sku_mode:'selected',skus:['conv-1'],target_rank:5,duration_days:14,...overrides});
const now=()=>new Date().toISOString();

async function open(t,{catalogCount=32}={}) {
  let engine=process.env.LISTING_RESEARCH_PGLITE_MODULE;
  if (!engine) {
    try { engine=fileURLToPath(import.meta.resolve('@electric-sql/pglite')); }
    catch { t.skip('Use an installed PGlite or set LISTING_RESEARCH_PGLITE_MODULE.'); return null; }
  }
  const {PGlite}=await import(pathToFileURL(engine).href);
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable set search_path=''
    as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create schema triovist_listing_ai;
    create table triovist_listing_ai.settings(singleton boolean primary key default true,owner_id uuid,enabled boolean);
    create function triovist_listing_ai.owner_allowed() returns boolean language sql stable security definer set search_path=''
    as $$ select exists(select 1 from triovist_listing_ai.settings s where s.enabled and s.owner_id=auth.uid()) $$;
    create table triovist_listing_ai.example_catalog(sku text,product_name text,category text,subgroup text);
    create function triovist_listing_ai.source_rows() returns setof triovist_listing_ai.example_catalog
    language sql stable set search_path='' as $$ select * from triovist_listing_ai.example_catalog $$;
    create schema triovist_ranking_private_v2;
    create table triovist_ranking_private_v2.runs(id bigint primary key,source_at timestamptz,finished_at timestamptz,status text,source_key text);
    create table triovist_ranking_private_v2.jobs(id bigint primary key,run_id bigint,group_id text,category text,subgroup text);
    create table triovist_ranking_private_v2.results(job_id bigint primary key,hypotheses jsonb);
    create function triovist_ranking_private_v2.group_id(p_category text,p_subgroup text)
    returns text language sql immutable strict set search_path=''
    as $$ select left(encode(sha256(convert_to(p_category,'UTF8')||decode('00','hex')||convert_to(p_subgroup,'UTF8')),'hex'),32) $$;
  `);
  await db.query('insert into auth.users values($1),($2)',[owner,outsider]);
  await db.query('insert into triovist_listing_ai.settings(owner_id,enabled) values($1,true)',[owner]);
  await db.query(`insert into triovist_listing_ai.example_catalog
    select 'conv-'||n,'Конвектор электрический '||n,'Бытовая техника','Обогреватели' from generate_series(1,$1::integer) n`,[catalogCount]);
  await db.exec(`insert into triovist_listing_ai.example_catalog values
    ('radiator','Радиатор','Бытовая техника','Обогреватели'),('wrong','Конвектор','Инструмент','Обогреватели')`);
  await db.exec(await readFile(migration,'utf8'));
  await db.exec(await readFile(goalMigration,'utf8'));
  await db.exec(await readFile(evidenceMigration,'utf8'));
  await db.exec(await readFile(autonomousMigration,'utf8'));
  return db;
}

const client=(db,role,actor,sql,params=[])=>db.transaction(async tx=>{
  if (actor) await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[actor]);
  await tx.exec('set local role '+role);
  return (await tx.query(sql,params)).rows[0].value;
});
const read=(db,view,id=null)=>client(db,'authenticated',owner,'select public.triovist_strategy_read_v1($1,$2) value',[view,id]);
const change=(db,kind,id,payload)=>client(db,'authenticated',owner,
  'select public.triovist_strategy_action_v1($1,$2,$3::jsonb) value',[kind,id,JSON.stringify(payload)]);
const worker=(db,kind,payload={})=>client(db,'service_role',null,
  'select public.triovist_strategy_worker_v1($1,$2::jsonb) value',[kind,JSON.stringify(payload)]);
const point=(item,key='initial',observed_at=now(),result=null)=>({plan_id:item.plan.id,lease_token:item.lease_token,
  checkpoint_key:key,observed_at,summary:{metrics:{top_skus:1}},actions:[action,observing],result});

test('preserves the pilot draft and validates the goal count and informational budget',async t=>{
  const db=await open(t);
  if (!db) return;
  await db.exec(await readFile(autonomousMigration,'utf8'));
  const pilot=(await read(db,'list')).experiments[0];
  assert.equal(pilot.id,preset);
  assert.equal(pilot.target_count,null);
  assert.equal(pilot.budget_byn,0);
  assert.equal(pilot.status,'draft');
  await assert.rejects(change(db,'create',null,draft({target_count:2})),{code:'22023'});
  await assert.rejects(change(db,'create',null,draft({target_count:0})),{code:'22023'});
  await assert.rejects(change(db,'create',null,draft({budget_byn:-1})),{code:'22023'});
  await assert.rejects(change(db,'create',null,draft({budget_byn:2.345})),{code:'22023'});
  await assert.rejects(change(db,'create',null,draft({budget_byn:'1'})),{code:'22023'});
  const input=draft({skus:['conv-1','conv-2'],target_count:1,budget_byn:10.45});
  const created=await change(db,'create',null,input);
  assert.equal(created.experiment.status,'draft');
  assert.equal(created.experiment.target_count,1);
  assert.equal(created.experiment.budget_byn,10.45);
  assert.equal((await change(db,'create',null,input)).reused,true);
  await assert.rejects(change(db,'start',created.id,{request_id:randomUUID(),target_count:2}),{code:'22023'});
  await assert.rejects(change(db,'start',created.id,{request_id:randomUUID(),confirm:true,target_count:3}),{code:'22023'});
  const started=await change(db,'start',created.id,{request_id:randomUUID(),confirm:true,target_count:2});
  assert.equal(started.experiment.target_count,2);
  assert.equal(started.experiment.budget_byn,10.45);
  assert.equal((await read(db,'detail',preset)).experiment.status,'draft');
});

test('safe deterministic preset, strict ACL, group scope, target bounds and idempotent native action',async t=>{
  const db=await open(t);
  if (!db) return;
  assert.deepEqual((await read(db,'list')).experiments.map(p=>[p.id,p.title,p.status,p.budget_byn,p.skus.length]),
    [[preset,'Конвекторы · ТОП-5','draft',0,32]]);
  const {items}=await read(db,'catalog',group);
  assert.equal(items.length,33);
  assert.ok(items.some(x=>x.sku==='radiator'));
  assert.ok(!items.some(x=>x.sku==='wrong' || x.category!==undefined));
  await assert.rejects(client(db,'authenticated',outsider,"select public.triovist_strategy_read_v1('list') value"),{code:'42501'});
  await assert.rejects(client(db,'anon',owner,"select public.triovist_strategy_read_v1('list') value"),{code:'42501'});
  await assert.rejects(client(db,'service_role',owner,"select public.triovist_strategy_read_v1('list') value"),{code:'42501'});
  await assert.rejects(client(db,'authenticated',owner,"select public.triovist_strategy_worker_v1('watch') value"),{code:'42501'});
  await assert.rejects(client(db,'service_role',null,'select count(*) value from triovist_strategy_private_v1.plans'),{code:'42501'});
  await assert.rejects(client(db,'authenticated',owner,'select count(*) value from triovist_strategy_private_v1.plans'),{code:'42501'});
  await assert.rejects(change(db,'create',null,draft({skus:['wrong']})),{code:'22023'});
  await assert.rejects(change(db,'create',null,draft({target_rank:121})),{code:'22023'});
  const input=draft({target_rank:120,sku_mode:'all',skus:['wrong']});
  const first=await change(db,'create',null,input);
  assert.equal(first.experiment.status,'draft');
  assert.equal(first.experiment.skus.length,33);
  assert.equal(first.experiment.owner_id,undefined);
  assert.equal(first.experiment.lease_token,undefined);
  assert.equal((await change(db,'create',null,{...input,skus:[]})).reused,true);
  await assert.rejects(change(db,'create',null,{...input,duration_days:15}),{code:'23505'});
  await db.exec('update triovist_listing_ai.settings set enabled=false');
  await assert.rejects(read(db,'list'),{code:'42501'});
  assert.deepEqual(await worker(db,'watch'),{plans:[]});
});

test('leases, immutable manual action and final observation agree under worker and owner RPCs',async t=>{
  const db=await open(t);
  if (!db) return;
  const {plans:[leased]}=await worker(db,'watch',{limit:1});
  assert.equal(leased.plan.id,preset);
  assert.match(leased.lease_token,/^[0-9a-f-]{36}$/);
  assert.deepEqual(await worker(db,'watch'),{plans:[]});
  assert.equal((await worker(db,'checkpoint',point(leased))).reused,false);
  assert.equal((await worker(db,'checkpoint',{...point(leased),summary:{ignored_retry:true}})).reused,true);
  assert.equal((await worker(db,'checkpoint',point(leased,'unleased'))).status,'lease_lost');
  assert.deepEqual(await worker(db,'watch'),{plans:[]});
  assert.equal((await read(db,'detail',preset)).recommendations[0].status,'proposed');
  await assert.rejects(change(db,'approve',preset,{request_id:randomUUID(),recommendation_id:observing.id}),{code:'23505'});
  const approval=await change(db,'approve',preset,{request_id:randomUUID(),recommendation_id:action.id});
  assert.deepEqual(approval.event.details.action,action);
  assert.equal((await read(db,'detail',preset)).recommendations[0].status,'approved');
  await assert.rejects(change(db,'start',preset,{request_id:randomUUID(),confirm:'true'}),{code:'22023'});
  const start={request_id:randomUUID(),confirm:true,duration_days:4};
  assert.equal((await change(db,'start',preset,start)).experiment.duration_days,4);
  assert.equal((await change(db,'start',preset,start)).reused,true);
  const record={request_id:randomUUID(),recommendation_id:action.id,changed_at:now(),detail:'Описание действительно обновлено.'};
  const recorded=await change(db,'record',preset,record);
  assert.equal(recorded.event.kind,'apply');
  assert.equal(recorded.event.details.note,record.detail);
  assert.equal((await change(db,'record',preset,record)).reused,true);
  const result={status:'insufficient_data',usage:'association_only',applied_at:record.changed_at,sku:action.sku,factor:action.kind};
  const {plans:[second]}=await worker(db,'watch');
  await assert.rejects(worker(db,'checkpoint',point(second,'invented',now(),{...result,sku:'other'})),{code:'22023'});
  assert.equal((await worker(db,'checkpoint',point(second,'measured',now(),result))).status,'saved');
  await db.query(`update triovist_strategy_private_v1.plans set ends_at=clock_timestamp()-interval '1 second',
    started_at=clock_timestamp()-interval '5 days',next_check_at=clock_timestamp() where id=$1`,[preset]);
  const {plans:[final]}=await worker(db,'watch');
  assert.equal((await worker(db,'touch',{plan_id:preset,lease_token:final.lease_token})).status,'final_checkpoint_required');
  assert.equal((await worker(db,'checkpoint',point(final,'final',final.plan.ends_at))).status,'saved');
  const finished=await read(db,'detail',preset);
  assert.equal(finished.experiment.status,'completed');
  assert.equal(finished.history[0].kind,'complete');
  for (const row of finished.history) assert.equal(row.owner_id,undefined);
});

test('marks recorded recommendations absent from the latest checkpoint as historical',async t=>{
  const db=await open(t);
  if (!db) return;
  const {plans:[initial]}=await worker(db,'watch',{limit:1});
  await worker(db,'checkpoint',point(initial));
  await change(db,'approve',preset,{request_id:randomUUID(),recommendation_id:action.id});
  assert.equal((await read(db,'detail',preset)).recommendations.find(row=>row.id===action.id).evidence_current,true);
  await db.query('update triovist_strategy_private_v1.plans set next_check_at=clock_timestamp() where id=$1',[preset]);
  const {plans:[latest]}=await worker(db,'watch',{limit:1});
  await worker(db,'checkpoint',{...point(latest,'latest'),actions:[observing]});
  const result=await read(db,'detail',preset);
  const historical=result.recommendations.find(row=>row.id===action.id);
  assert.equal(historical.status,'approved');
  assert.equal(historical.evidence_current,false);
  assert.equal(historical.requires_approval,false);
  assert.equal(result.recommendations.find(row=>row.id===observing.id).evidence_current,true);
  await assert.rejects(change(db,'approve',preset,{request_id:randomUUID(),recommendation_id:action.id}),{code:'P0002'});
});

test('catalog drift skips preset; stopped feedback requires a recorded application; failures retry fairly',async t=>{
  const db=await open(t,{catalogCount:31});
  if (!db) return;
  assert.deepEqual((await read(db,'list')).experiments,[]);
  const {id}=await change(db,'create',null,draft());
  const {plans:[item]}=await worker(db,'watch');
  assert.equal((await worker(db,'failure',{plan_id:id,lease_token:item.lease_token,code:'input_unavailable'})).status,'retry_scheduled');
  assert.deepEqual(await worker(db,'watch'),{plans:[]});
  assert.equal((await read(db,'list')).experiments[0].last_error_code,'input_unavailable');
  await db.query('update triovist_strategy_private_v1.plans set next_check_at=clock_timestamp() where id=$1',[id]);
  const {plans:[renewed]}=await worker(db,'watch');
  assert.notEqual(renewed.lease_token,item.lease_token);
  await worker(db,'checkpoint',point(renewed));
  await change(db,'approve',id,{request_id:randomUUID(),action_id:action.id});
  const {plans:[canceled]}=await worker(db,'watch');
  const started=await change(db,'start',id,{request_id:randomUUID(),confirm:true});
  assert.equal((await worker(db,'checkpoint',point(canceled,'stale_after_start'))).status,'lease_lost');
  const record={request_id:randomUUID(),action_id:action.id,applied_at:started.experiment.started_at};
  await change(db,'apply',id,record);
  const {plans:[afterApply]}=await worker(db,'watch');
  const result={status:'insufficient_data',usage:'association_only',applied_at:record.applied_at,sku:action.sku,factor:action.kind};
  await worker(db,'checkpoint',point(afterApply,'post_application',now(),result));
  await change(db,'stop',id,{request_id:randomUUID()});
  const {items}=await worker(db,'feedback',{group_id:group});
  assert.equal(items.length,1);
  assert.equal(items[0].experiment_status,'stopped');
  assert.equal(items[0].usage,'association_only');
  assert.equal((await worker(db,'checkpoint',point(afterApply,'after_stop'))).status,'lease_lost');
});

test('worker handoff is association-only, exact-group, and point-in-time',async t=>{
  const db=await open(t);
  if (!db) return;
  await db.exec(`insert into triovist_ranking_private_v2.runs values
    (1,'2026-01-01Z','2026-01-02Z','completed','refresh-a'),(2,'2026-01-02Z','2026-01-05Z','completed','refresh-b');`);
  await db.query(`insert into triovist_ranking_private_v2.jobs values(1,1,$1,'Категория','Группа'),(2,2,$1,'Категория','Группа')`,[group]);
  await db.exec(`insert into triovist_ranking_private_v2.results values
    (1,'[{"factor":"price","status":"probable","usage":"experimental"},{"factor":"other","status":"confirmed_experimental"}]'),
    (2,'[{"factor":"delivery","status":"probable"}]')`);
  const handoff=await worker(db,'handoff',{group_id:group,cutoff:'2026-01-03T00:00:00Z'});
  assert.equal(handoff.run_id,1);
  assert.deepEqual(handoff.hypotheses.map(row=>[row.factor,row.status,row.usage]),[['price','probable','association_only']]);
});
