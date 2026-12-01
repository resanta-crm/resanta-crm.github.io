import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.env.CRM_PGLITE_MODULE||'@electric-sql/pglite');
const db = new PGlite();
await db.exec(`
  create role anon;
  create role authenticated;
  create table public.visits(id uuid, client_id uuid, date date, manager_name text);
  create table public.tasks(id uuid primary key, ai_stock_items jsonb);
  create table public.crm_task_contracts_v4(task_id uuid primary key, client_id uuid, week_start date, manager_name text, state text, targets jsonb);
  create table public.crm_task_events_v4(task_id uuid, kind text, actor_id uuid, payload jsonb);
  create function public.crm_v2264_norm(text) returns text language sql immutable as 'select lower(trim($1))';
  create function public.crm_tasks_access_v4(uuid,text) returns boolean language sql stable as 'select $2 = ''Руднев''';
`);
const previous = await readFile('supabase/migrations/20261125183529_tasks_visit_sku_results.sql', 'utf8');
await db.exec(previous.split('CREATE OR REPLACE FUNCTION public.crm_v2264_save_visit')[0]);
await db.exec(`
  insert into public.tasks values
    ('00000000-0000-4000-8000-000000000001','[{"sku":"73/5/1/14","product":"Первая лестница","qty":1},{"sku":"73/5/1/15","product":"Вторая лестница","qty":2}]');
  insert into public.crm_task_contracts_v4 values
    ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',date '2026-11-30','Руднев','in_progress',
      '[{"sku":"73/5/1/14","product":"Товарная группа","qty":3,"group_key":"group:fixture","planned_skus":["73/5/1/14","73/5/1/15"],"match_skus":["73/5/1/14","73/5/1/15","73/5/1/16"]}]');
`);
const first = {sku:'73/5/1/14', result:'refused', reason:'нет спроса'};
const second = {...first, sku:'73/5/1/15'};
const save = items => db.query(`select public.crm_visit_record_sku_results_v1(
  row('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002','2026-12-01','Руднев')::public.visits,
  '00000000-0000-4000-8000-000000000001',$1::jsonb,'00000000-0000-4000-8000-000000000004')`,
  [JSON.stringify(items)]);
await assert.rejects(save([first,second]),/Укажите итог по каждому утверждённому артикулу/);
await db.exec(await readFile('supabase/migrations/20261201055802_visit_grouped_task_sku_results.sql', 'utf8'));
await assert.rejects(save([first]),/Укажите итог по каждому утверждённому артикулу/);
await assert.rejects(save([first,first]),/Список утверждённых артикулов изменился/);
await assert.rejects(save([first,{...second,sku:'73/5/1/16'}]),/Список утверждённых артикулов изменился/);
await save([first,second]);
const initial = await db.query("SELECT payload->'items' AS items FROM public.crm_task_events_v4");
assert.deepEqual(initial.rows[0].items.map(({product,plan})=>[product,plan]),[['Первая лестница',1],['Вторая лестница',2]]);
await save([second,first]);
await assert.rejects(save([first,{...second,reason:'Другая причина'}]),/уже сохранены другие итоги/);
await db.exec(`update public.crm_task_events_v4
  set payload=jsonb_set(payload,'{items,0,product}','"Старое название группы"')`);
await save([first,second]);
const {rows} = await db.query("SELECT payload->'items' AS items FROM public.crm_task_events_v4");
assert.equal(rows.length,1);
assert.deepEqual(rows[0].items.map(({product,plan})=>[product,plan]),[['Старое название группы',1],['Вторая лестница',2]]);
console.log('PASS: PostgreSQL reproduces the old error; new validation stores two approved articles and rejects partial, duplicate and substitute articles');
await db.close();
