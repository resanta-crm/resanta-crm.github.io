import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const group='0123456789abcdef0123456789abcdef';
const group2='fedcba9876543210fedcba9876543210';
const actor='10000000-0000-4000-8000-000000000001';
const other='10000000-0000-4000-8000-000000000002';
const source='2026-12-17T02:32:24Z';
const migration=new URL('../supabase/migrations/20261217134719_triovist_listing_python_models.sql',import.meta.url);

test('model runs publish atomically, resume and bind every view to its authorized role',async t=>{
  const module=process.env.LISTING_RESEARCH_PGLITE_MODULE;
  if(!module){t.skip('PGlite module unavailable');return;}
  const {PGlite}=await import(pathToFileURL(module).href);
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema triovist_listing_ai; create table triovist_listing_ai.settings(owner_id uuid,enabled boolean);
    create function triovist_listing_ai.owner_allowed() returns boolean language sql stable security definer set search_path=''
    as $$ select exists(select 1 from triovist_listing_ai.settings where enabled and owner_id::text=current_setting('request.jwt.claim.sub',true)) $$;
    create schema triovist_ranking_private_v2;
    create table triovist_ranking_private_v2.runs(id bigint primary key,source_at timestamptz,status text);
    create table triovist_ranking_private_v2.jobs(run_id bigint,group_id text,category text,subgroup text);
    create schema triovist_ranking_worker_private;
    create function triovist_ranking_worker_private.strategy_input(text,text,timestamptz) returns jsonb language sql
    as $$ select jsonb_build_object('portfolio',jsonb_build_array(jsonb_build_object('category',$1,'subgroup',$2))) $$;
  `);
  await db.query('insert into triovist_listing_ai.settings values($1,true)',[actor]);
  await db.query("insert into triovist_ranking_private_v2.runs values(1,$1,'completed')",[source]);
  await db.query("insert into triovist_ranking_private_v2.jobs values(1,$1,'Товары','Пилы'),(1,$2,'Товары','Косы')",[group,group2]);
  await db.exec(await readFile(migration,'utf8'));
  const call=(role,user,query,args=[])=>db.transaction(async tx=>{
    if(user)await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user]);
    await tx.exec('set local role '+role);
    return (await tx.query(query,args)).rows[0].value;
  });
  const work=(action,payload)=>call('service_role',null,'select public.triovist_listing_python_v1($1,$2::jsonb) value',[action,JSON.stringify(payload)]);
  const read=(who,id)=>call('authenticated',who,'select public.triovist_listing_python_read_v1($1) value',[id]);
  const manifest=await work('manifest',{engine:'test-v1'});
  assert.equal(manifest.groups.length,2);
  assert.equal((await work('manifest',{engine:'test-v1'})).run_id,manifest.run_id);
  const input=await work('input',{run_id:manifest.run_id,group_id:group});
  assert.equal(input.snapshot.portfolio[0].subgroup,'Пилы');
  const result=id=>({group_id:id,status:'model_qualified',quality:{},metrics:{},active_model:{version:'test',targets:{5:{family:'logistic',coef:[5]}}}});
  const publish=(id,payload=result(id))=>work('publish',{run_id:manifest.run_id,source_at:manifest.source_at,group_id:id,result:payload});
  await assert.rejects(publish(group,result(group2)),{code:'22023'});
  assert.equal((await publish(group)).status,'saved');
  assert.equal((await publish(group)).status,'unchanged');
  assert.equal((await work('finish',{run_id:manifest.run_id})).status,'partial');
  assert.equal((await read(actor,group)).status,'awaiting_calculation');
  assert.equal((await work('manifest',{engine:'test-v1'})).groups.length,1);
  await publish(group2);
  assert.equal((await work('finish',{run_id:manifest.run_id})).status,'completed');
  const visible=await read(actor,group);
  assert.equal(visible.status,'model_qualified');
  assert.equal(visible.model.active_model.targets[5].family,'logistic');
  assert.equal(visible.model.active_model.targets[5].coef,undefined);
  await assert.rejects(read(other,group),{code:'42501'});
  await assert.rejects(call('anon',actor,'select public.triovist_listing_python_read_v1($1) value',[group]),{code:'42501'});
  await assert.rejects(call('authenticated',actor,"select public.triovist_listing_python_v1('manifest','{}') value"),{code:'42501'});
  await assert.rejects(call('authenticated',actor,'select count(*) value from triovist_listing_python_private.groups'),{code:'42501'});
  assert.equal(await call('service_role',null,'select public.triovist_listing_python_service_read_v1($1,$2) value',[group,source]),null);
});
