import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const { PGlite } = await import(process.env.CRM_PGLITE_MODULE || '@electric-sql/pglite');

test('Sales and KPI share net facts and the task loaders keep future work out of the manager’s queue', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema crm_private;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select ('00000000-0000-4000-8000-00000000000'||current_setting('fixture.actor'))::uuid
      $$;
      create table public.users(id uuid, name text, role text, region text, access_scope text);
      create function crm_private.client_actor_v1() returns public.users language sql stable as $$
        select u from public.users u where u.id=auth.uid()
      $$;
      create function public.crm_client_key(text) returns text language sql immutable as $$ select lower(trim($1)) $$;
      create function public.crm_client_exact_key_v236204(text) returns text language sql immutable as
        $$ select public.crm_client_key($1) $$;
      create function public.crm_client_legal_key_v236374(text) returns text language sql immutable as
        $$ select replace(public.crm_client_key($1),' ооо','') $$;
      create function public.crm_v2263_norm(text) returns text language sql immutable as $$ select public.crm_client_key($1) $$;
      create table public.clients(id uuid primary key, name text, manager_name text, is_archived boolean, to_delete boolean);
      create table public.client_aliases(client_id uuid, alias_name text);
      create table public.purchase_history(month date, client_id uuid, client_name text, manager_name text, revenue numeric, qty numeric);
      create table public.crm_import_status(source text, status text, report_period text, source_message_at timestamptz);
      create table public.crm_vitebsk_sales_cuts_v1(report_day date, source_at timestamptz, total_revenue numeric,
        imvbrb_revenue numeric, field_revenue numeric, triovist_revenue numeric);
      create table crm_private.vitebsk_archived_totals_v1(month date, total_revenue numeric);
      create table public.triovist_sales_imports(month date, revenue numeric);
      create table public.visits(manager_id integer, manager_name text, is_duplicate boolean, date date, created_at timestamptz);
      create table public.manager_kpi_plans(manager_name text, period_month date, shipment_plan numeric, akb_plan numeric, new_clients_plan numeric);
      create table public.tasks(id integer primary key, client_id uuid, manager_name text, manager_id integer, due_date date,
        done boolean, review_status text, closed_by text, fact_result text, done_comment text, source text,
        auto_generated boolean, visit_id integer, text text, ai_selection_context jsonb, created_at timestamptz);
      create table public.crm_task_assignments_v5(task_id integer primary key, week_start date,
        route_day date, kind text, cancelled boolean, completed_at timestamptz);
      create table public.crm_task_contracts_v4(task_id integer primary key, week_start date,
        route_id integer, route_day date, state text, check_issue text, control_at timestamptz, progress_pct numeric);
      insert into public.users values
        ('00000000-0000-4000-8000-000000000001','Шкуран','manager','Витебск','standard'),
        ('00000000-0000-4000-8000-000000000002','Руднев','manager','Витебск','standard'),
        ('00000000-0000-4000-8000-000000000003','Руководитель','boss','Витебск','standard');
      insert into public.clients values
        ('00000000-0000-4000-8000-000000000001','Точка ООО','Шкуран',false,false),
        ('00000000-0000-4000-8000-000000000002','Другая точка','Руднев',false,false),
        ('00000000-0000-4000-8000-000000000003','Архив','Руднев',true,false);
      insert into public.client_aliases values ('00000000-0000-4000-8000-000000000001','Старое название');
      insert into public.purchase_history values
        ('2025-11-01','00000000-0000-4000-8000-000000000001','Строка 1С','Руднев',300,1),
        ('2025-11-01',null,'Старое название','Руднев',50,1),
        ('2025-11-01',null,'Точка','Руднев',30,1),
        ('2025-11-01',null,'Точка','Руднев',-10,-1),
        ('2025-11-01','00000000-0000-4000-8000-000000000003','Архив','Шкуран',30,1),
        ('2025-11-01',null,'Другая точка','Шкуран',80,1),
        ('2025-11-01',null,'Итого','Шкуран',480,1),
        ('2024-11-01',null,'Точка','Руднев',200,1);
      insert into public.manager_kpi_plans values ('Шкуран','2025-11-01',500,10,5);
      insert into public.tasks(id, manager_name, due_date, done, review_status) values
        (1,'Шкуран',current_date-2,false,'approved'),
        (2,'Шкуран',current_date+3,false,'approved'),
        (3,'Шкуран',current_date+8,false,'approved'),
        (4,'Шкуран',current_date-2,true,'approved'),
        (5,'Шкуран',current_date-2,false,'approved'),
        (6,'Шкуран',current_date+8,false,'approved'),
        (7,'Руднев',current_date-2,false,'approved');
      insert into public.crm_task_assignments_v5(task_id, week_start, route_day, kind) values
        (1,date_trunc('week',current_date),current_date+3,'work'),
        (2,date_trunc('week',current_date),timezone('Europe/Minsk',now())::date,'potential'),
        (4,date_trunc('week',current_date),current_date-3,'work');
      insert into public.crm_task_contracts_v4(task_id, week_start, route_id, route_day, control_at) values
        (5,date_trunc('week',current_date),12,current_date+3,now()-interval '2 days'),
        (6,date_trunc('week',current_date),null,current_date+3,now()+interval '2 days');
      set fixture.actor='1';
    `);
    const migrations = new URL('../supabase/migrations/', import.meta.url);
    const name = (await readdir(migrations)).find(name => name.endsWith('_align_field_sales_and_route_task_visibility.sql'));
    await db.exec(await readFile(new URL(name, migrations), 'utf8'));
    const first = async sql => (await db.query(sql)).rows[0];
    const { fact, plan } = await first(`select shipment fact,shipment_plan plan
      from public.crm_manager_kpi_leaderboard('2025-11') where manager_name='Шкуран'`);
    const { periods } = await first(`select public.crm_branch_sales_periods_v1(
      '2025-11-01','2025-11-30','2024-11-01','2024-11-30')->'periods' periods`);
    assert.equal(Number(fact), 400);
    assert.equal(periods[0].field, Number(fact));
    assert.equal(periods[1].field, 200);
    assert.equal(Number(plan), 500);
    const ids = rows => rows.map(row => row.id).sort((a,b) => a-b);
    const queue = () => first('select public.crm_core_tasks_v236341() tasks');
    const overview = () => first("select public.crm_task_workspace_snapshot_v1(null,true)->'tasks' tasks");
    const week = () => first("select public.crm_task_workspace_snapshot_v1(date_trunc('week',current_date)::date,false)->'tasks' tasks");
    assert.deepEqual(ids((await queue()).tasks), [2,3,4,6]);
    assert.deepEqual(ids((await overview()).tasks), []);
    assert.ok(ids((await week()).tasks).includes(1), 'the approved weekly denominator includes planned work');
    await db.exec("set fixture.actor='3'");
    assert.deepEqual(ids((await queue()).tasks), [1,2,3,4,5,6,7]);
    assert.deepEqual(ids((await overview()).tasks), [1,5,7]);
  } finally {
    await db.close();
  }
});
