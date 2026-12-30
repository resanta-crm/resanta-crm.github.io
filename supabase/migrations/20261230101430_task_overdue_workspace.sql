-- Opening the badge needs full cards for its candidates, not the entire branch history.
create function public.crm_task_overdue_workspace_v1() returns jsonb
language sql stable security invoker set search_path to pg_catalog, public, pg_temp as $$
 with snapshot as materialized (
   select public.crm_task_workspace_snapshot_v1(null,true) as value
 ), ids as materialized (
   select (t->>'id')::uuid as id from snapshot,jsonb_array_elements(value->'tasks') t
   where not coalesce((t->>'done')::boolean,false)
 ), tasks as materialized (
   select t.* from public.tasks t join ids on ids.id=t.id
 )
 select jsonb_build_object(
   'version','tasks.workspace.snapshot.1','managers',value->'managers',
   'tasks',coalesce((select jsonb_agg(to_jsonb(t)) from tasks t),'[]'::jsonb),
   'assignments',coalesce((select jsonb_agg(to_jsonb(a)) from public.crm_task_assignments_v5 a join ids on ids.id=a.task_id),'[]'::jsonb),
   'contracts',coalesce((select jsonb_agg(to_jsonb(c)-'baseline') from public.crm_task_contracts_v4 c join ids on ids.id=c.task_id),'[]'::jsonb),
   'clients',coalesce((select jsonb_agg(to_jsonb(cl)) from public.clients cl where cl.id in (select t.client_id from tasks t)),'[]'::jsonb),
   'shelf_plans',coalesce((select jsonb_agg(to_jsonb(sp)) from public.crm_shelf_plans_v4 sp join ids on ids.id=sp.task_id),'[]'::jsonb)
 ) from snapshot
$$;
revoke all on function public.crm_task_overdue_workspace_v1() from public, anon;
grant execute on function public.crm_task_overdue_workspace_v1() to authenticated;
