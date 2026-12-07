import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const { PGlite } = await import(process.env.CRM_PGLITE_MODULE || '@electric-sql/pglite');
const migrations = new URL('../supabase/migrations/', import.meta.url);
const fix = await readFile(new URL('20261207114215_stabilize_task_overdue_and_1c_reconciliation.sql', migrations), 'utf8');
const inventoryRules = await readFile(new URL('20261130092502_tasks_quarterly_outlet_rules_v6.sql', migrations), 'utf8');
const matches = inventoryRules.slice(inventoryRules.indexOf('create function crm_private.task_target_matches_v6('),
  inventoryRules.indexOf('create function crm_private.task_group_targets_v6('));

test('task periods follow assignments and complete 1C evidence remains separate from the Friday cutoff', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create schema crm_private;
      create function auth.uid() returns integer language sql stable as $$
        select current_setting('fixture.actor')::integer
      $$;
      create table public.users(id integer, name text, role text, region text, access_scope text);
      create table public.tasks(id integer primary key, client_id integer, manager_name text, manager_id integer,
        due_date date, done boolean default false, review_status text default 'approved', closed_by text,
        done_at timestamptz, result_achieved text, fact_result text, done_comment text, source text, auto_generated boolean,
        visit_id integer, text text, ai_selection_context jsonb, proof text, ai_check text, ai_checked_at timestamptz,
        ai_check_note text);
      create table public.crm_task_assignments_v5(task_id integer primary key, week_start date, route_day date,
        kind text, cancelled boolean, completed_at timestamptz);
      create table public.crm_task_contracts_v4(task_id integer primary key, week_start date,
        route_id integer, route_day date, state text, check_issue text, control_at timestamptz, progress_pct numeric,
        approved_at timestamptz, legal_key text, branch text, targets jsonb, baseline jsonb, baseline_ready boolean,
        progress jsonb, checked_at timestamptz, verified_at timestamptz, cutoff_state text, cutoff_progress jsonb,
        cutoff_checked_at timestamptz);
      create table public.crm_daily_sales_runs_v4(id uuid primary key default gen_random_uuid(), branch text,
        report_day date, source_message_at timestamptz, received_at timestamptz default now());
      create table public.crm_daily_sales_rows_v4(run_id uuid, legal_key text, sku text, qty numeric);
      create table public.crm_task_events_v4(task_id integer, kind text, payload jsonb);
      insert into public.users values (1,'Руководитель','boss','Витебск','standard'),
        (2,'Ачинович','manager','Витебск','standard'),(3,'Руднев','manager','Витебск','standard');
      create view fixture_days as select timezone('Europe/Minsk',now())::date today;
      insert into public.tasks(id,manager_name,due_date,done,closed_by,done_comment)
      select id,case when id=5 then 'Руднев' else 'Ачинович' end,
        case when id=1 then today else today-2 end,id=4,
        case when id=4 then 'CRM' end,case when id=4 then 'Системно закрыта как заменённая' end
      from fixture_days cross join generate_series(1,5) id;
      insert into public.crm_task_assignments_v5(task_id,week_start,route_day,kind)
      select id,today-7,today-3,case when id in (1,5) then 'potential' else 'work' end
      from fixture_days cross join generate_series(1,5) id;
      insert into public.crm_task_contracts_v4(task_id,week_start,route_id,route_day,state,control_at,
        progress_pct,approved_at,legal_key,branch,targets,baseline,baseline_ready)
      select id,today-7,id,today-3,'in_progress',(today-2+time '15:00') at time zone 'Europe/Minsk',
        0,(today-3+time '09:00') at time zone 'Europe/Minsk','client:'||id,'Витебск',
        '[{"sku":"77/7/1","qty":2,"group_key":"pump","planned_skus":["77/7/1"],"match_skus":["77/7/1","77/7/2"]},
          {"sku":"67/1/55","qty":1,"group_key":"heater","planned_skus":["67/1/55"],"match_skus":["67/1/55"]}]','{}',true
      from fixture_days cross join generate_series(2,4) id;
      -- A day is covered, but there is no report in the pre-deadline window.
      insert into public.crm_daily_sales_runs_v4(branch,report_day,source_message_at)
      select 'Витебск',today-day,(today-day+time '19:00') at time zone 'Europe/Minsk'
      from fixture_days cross join generate_series(1,3) day;
      insert into public.crm_daily_sales_rows_v4
      select r.id,'client:'||subjects.id,'77/7/2',2 from public.crm_daily_sales_runs_v4 r
      join fixture_days d on r.report_day=d.today-1 cross join generate_series(2,4) subjects(id);
      insert into public.crm_daily_sales_rows_v4
      select r.id,'client:'||subjects.id,'67/1/55',1 from public.crm_daily_sales_runs_v4 r
      join fixture_days d on r.report_day=d.today-1 cross join (values(2),(4)) subjects(id);
      set fixture.actor='1';
    `);
    await db.exec(matches);
    await db.exec(`
      create function public.crm_tasks_daily_qty_v4(text,text,date) returns numeric language sql as $$
        select crm_private.task_target_quantity_v6($1,jsonb_build_object('sku',$2),$3)
      $$;
      create function public.crm_tasks_daily_qty_asof_v4(text,text,date,timestamptz) returns numeric language sql as $$
        select crm_private.task_target_quantity_v6($1,jsonb_build_object('sku',$2),$3,$4)
      $$;
    `);
    await db.exec(fix);
    const query = async sql => (await db.query(sql)).rows;
    const queue = async period => (await query(`select public.crm_task_workspace_snapshot_v1(${period},false)->'tasks' tasks from fixture_days`))[0].tasks.map(t=>t.id).sort();
    assert.deepEqual(await queue('today'), [], 'a moved due date does not expose an old assignment under a new week');
    assert.deepEqual(await queue('today-7'), [1,2,3,4,5]);
    const overview = async () => (await query("select public.crm_task_workspace_snapshot_v1(null,true)->'tasks' tasks"))[0].tasks.map(t=>t.id).sort();
    assert.ok((await overview()).includes(1), 'the approved week supplies the deadline for a prospect');
    await db.exec("set fixture.actor='2'");
    assert.deepEqual(await queue('today-7'), [1,2,3,4], 'a manager cannot load the other manager’s records');
    await db.exec('select public.crm_tasks_reconcile_v4()');
    const contracts = () => query('select c.task_id,c.state,c.cutoff_state,t.done,t.closed_by from public.crm_task_contracts_v4 c join public.tasks t on t.id=c.task_id order by c.task_id');
    assert.deepEqual(await contracts(), [
      {task_id:2,state:'verified',cutoff_state:'check_error',done:true,closed_by:'Проверка 1С'},
      {task_id:3,state:'check_error',cutoff_state:'check_error',done:false,closed_by:null},
      {task_id:4,state:'in_progress',cutoff_state:null,done:true,closed_by:'CRM'},
    ]);
    await db.exec('select public.crm_tasks_reconcile_v4()');
    assert.deepEqual(await query("select task_id,count(*)::int from public.crm_task_events_v4 where task_id=2 and kind='verification' group by 1"), [{task_id:2,count:1}]);
    await db.exec(`
      update public.crm_daily_sales_runs_v4 set report_day=report_day-20
      where report_day=(select today-2 from fixture_days);
      select public.crm_tasks_reconcile_v4();
    `);
    assert.equal((await contracts())[0].state,'verified','a missing report cannot reopen a confirmed shipment');
    await db.exec(`
      insert into public.crm_daily_sales_runs_v4(branch,report_day,source_message_at)
      select 'Витебск',today-day,(today-day+time '19:00') at time zone 'Europe/Minsk'
      from fixture_days cross join (values(0),(2)) days(day);
      update public.crm_daily_sales_rows_v4 set qty=0 where legal_key='client:2' and sku='67/1/55';
      select public.crm_tasks_reconcile_v4();
    `);
    assert.equal((await contracts())[0].state,'partial','a real correction must reopen an automatically closed task');
    assert.equal((await contracts())[0].done,false);
  } finally {
    await db.close();
  }
});
