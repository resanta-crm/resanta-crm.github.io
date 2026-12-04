-- Field Sales and KPI use the same net shipment fact for each manager.
-- Preserve the report's ownership precedence and exclude its total row.
create or replace function crm_private.field_sales_months_v1(
  p_months date[], p_attribute_managers boolean
)
returns table(month date, manager_key text, amount numeric)
language sql stable
set search_path = ''
as $$
with active_clients as materialized (
    select c.id,c.name,c.manager_name from public.clients c
    where p_attribute_managers and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
  ), names as materialized (
    select c.id,c.name,c.manager_name from active_clients c
    union all
    select c.id,a.alias_name,c.manager_name from public.client_aliases a join active_clients c on c.id=a.client_id
  ), exact_map as materialized (
    select k,min(manager_name) manager_name from
    (select public.crm_client_key(name) k,id,manager_name from names) s
    where k<>'' group by k having count(distinct id)=1
  ), legal_map as materialized (
    select k,min(manager_name) manager_name from
    (select public.crm_client_legal_key_v236374(name) k,manager_name from names) s
    where k<>'' group by k having count(distinct manager_name)=1
  )
select ph.month,
  case when p_attribute_managers
    then lower(btrim(coalesce(c.manager_name,e.manager_name,l.manager_name,ph.manager_name,'')))
    else '' end manager_key,
  sum(coalesce(ph.revenue,0)) amount
from public.purchase_history ph
left join active_clients c on c.id=ph.client_id
left join exact_map e on p_attribute_managers and c.id is null and e.k=public.crm_client_key(ph.client_name)
left join legal_map l on p_attribute_managers and c.id is null and e.k is null
  and l.k=public.crm_client_legal_key_v236374(ph.client_name)
where ph.month=any(p_months)
  and public.crm_client_exact_key_v236204(ph.client_name)<>'итого'
group by ph.month,2;
$$;

revoke all on function crm_private.field_sales_months_v1(date[],boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_branch_sales_periods_v1(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_previous_from date DEFAULT NULL::date, p_previous_to date DEFAULT NULL::date, p_manager text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor public.users;
  manager text;
  include_shop boolean;
  today date:=timezone('Europe/Minsk',now())::date;
  sales_period date;
  shop_period date;
  sales_at timestamptz;
  shop_at timestamptz;
  sales_day date;
  shop_day date;
  first_from date:=p_from;
  first_to date:=p_to;
  second_from date:=p_previous_from;
  second_to date:=p_previous_to;
  current_month date:=date_trunc('month',today)::date;
  branch_day date;
  branch_at timestamptz;
  current_cutoff date;
  totals jsonb;
begin
  actor:=crm_private.client_actor_v1();
  manager:=case when actor.role='manager' then actor.name else nullif(btrim(p_manager),'') end;
  if lower(manager)='all' then manager:=null; end if;
  if actor.role='manager' and (manager is null or
    coalesce(nullif(btrim(p_manager),''),actor.name) not in ('all',actor.name)) then
    raise exception 'not_authorized' using errcode='42501';
  end if;
  include_shop:=actor.role='boss' and manager is null and actor.id in (
    '544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid,'ba55dfe5-7e48-4f1f-b40e-674c7752fe1a'::uuid
  );
  select (report_period||'-01')::date,source_message_at into sales_period,sales_at
  from public.crm_import_status where source='sales' and status='ok' and report_period ~ '^\d{4}-\d{2}$';
  if include_shop then
    select (report_period||'-01')::date,source_message_at into shop_period,shop_at
    from public.crm_import_status where source='triovist_sales' and status='ok' and report_period ~ '^\d{4}-\d{2}$';
  end if;
  sales_day:=timezone('Europe/Minsk',sales_at)::date;
  shop_day:=timezone('Europe/Minsk',shop_at)::date;
  if include_shop then
    select max(report_day) filter(where report_day>=current_month),max(source_at)
      into branch_day,branch_at
    from public.crm_vitebsk_sales_cuts_v1 where report_day<=today;
  end if;
  current_cutoff:=coalesce(greatest(branch_day,
    case when sales_period=current_month and sales_day between current_month and today then sales_day end),today);
  if p_from is null and p_to is null and p_previous_from is null and p_previous_to is null then
    first_from:=current_month;
    first_to:=current_cutoff;
    second_from:=(first_from-interval '1 year')::date;
    second_to:=(first_to-interval '1 year')::date;
  end if;
  if first_from is null or first_to is null or second_from is null or second_to is null
    or first_from<date '2023-01-01' or second_from<date '2023-01-01'
    or first_from>first_to or second_from>second_to or first_to>today or second_to>today
    or first_to>=first_from+interval '3 years' or second_to>=second_from+interval '3 years' then
    raise exception 'invalid_period' using errcode='22023';
  end if;

  with periods(pos,from_date,to_date) as (
    values(1,first_from,first_to),(2,second_from,second_to)
  ), bins as materialized (
    select p.*,m::date as month,(m+interval '1 month - 1 day')::date month_end,
      greatest(p.from_date,m::date) slice_from,least(p.to_date,(m+interval '1 month - 1 day')::date) slice_to
    from periods p cross join lateral generate_series(
      date_trunc('month',p.from_date),date_trunc('month',p.to_date),interval '1 month'
    ) m
  ), months as materialized (select distinct month from bins),
  fields as (
    select f.month,coalesce(sum(f.amount) filter(where manager is null or f.manager_key=lower(manager)),0) amount
    from crm_private.field_sales_months_v1(array(select month from months),manager is not null) f
    group by f.month
  ), available as (
    select b.*,coalesce(cut.total_revenue,archive.total_revenue) branch_value,cut.imvbrb_revenue imvbrb_value,
      coalesce(cut.field_revenue,case when f.month is not null and b.slice_from=b.month and (
        (b.month_end<today and b.slice_to=b.month_end and (b.month is distinct from sales_period or sales_day>=b.month_end))
        or (b.month=sales_period and b.slice_to=sales_day)
      ) then f.amount end) field_value,
      coalesce(cut.triovist_revenue,case when t.month is not null and b.slice_from=b.month and (
        (b.month_end<today and b.slice_to=b.month_end and (b.month is distinct from shop_period or shop_day>=b.month_end))
        or (b.month=shop_period and b.slice_to=shop_day and shop_at=sales_at)
      ) then t.revenue end) shop_value
    from bins b left join fields f on f.month=b.month
    left join public.triovist_sales_imports t on include_shop and t.month=b.month
    left join public.crm_vitebsk_sales_cuts_v1 cut
      on include_shop and b.slice_from=b.month and cut.report_day=b.slice_to
    left join crm_private.vitebsk_archived_totals_v1 archive
      on include_shop and archive.month=b.month
      and b.slice_from=b.month and b.slice_to=b.month_end and b.month_end<today
  ), grouped as (
    select pos,from_date,to_date,
      case when count(field_value)=count(*) then round(sum(field_value),2) end field,
      case when count(shop_value)=count(*) then round(sum(shop_value),2) end triovist,
      case when count(branch_value)=count(*) then round(sum(branch_value),2) end branch,
      case when count(imvbrb_value)=count(*) then round(sum(imvbrb_value),2) end imvbrb,
      bool_and(field_value is not null and (not include_shop or shop_value is not null)) complete,
      bool_and(branch_value is not null) branch_complete,
      bool_and(slice_from=month and slice_to=month_end) full_months,
      count(*) months,
      jsonb_agg(jsonb_build_object('month',to_char(month,'YYYY-MM'),'from',slice_from,'to',slice_to,
        'field',round(field_value,2),'complete',field_value is not null) order by month) field_months,
      coalesce(jsonb_agg(jsonb_build_object('from',slice_from,'to',slice_to,'field',field_value is not null,
        'triovist',not include_shop or shop_value is not null,'branch',not include_shop or branch_value is not null) order by month)
        filter(where field_value is null or (include_shop and (shop_value is null or branch_value is null))),'[]'::jsonb) missing
    from available group by pos,from_date,to_date
  )
  select jsonb_agg(to_jsonb(g)-'branch'||jsonb_build_object('total',case when include_shop then g.branch else g.field end) order by pos)
  into totals from grouped g;
  return jsonb_build_object('periods',totals,'include_triovist',include_shop,'manager',manager,
    'source_message_at',sales_at,'shop_source_message_at',shop_at,'branch_source_message_at',branch_at,
    'current_cutoff_date',current_cutoff,'today',today);
end;
$function$;

CREATE OR REPLACE FUNCTION public.crm_manager_kpi_leaderboard(p_month text)
 RETURNS TABLE(manager_name text, region text, visits bigint, tasks_open bigint, overdue bigint, clients bigint, shipment numeric, shipment_plan numeric, akb bigint, akb_plan numeric, new_clients bigint, new_clients_plan numeric)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with params as (
  select date_trunc('month',(left(p_month,7)||'-01')::date)::date cur_month
),
fm as (
  select
    u.name::text manager_name,
    coalesce(u.region,'—')::text region,
    public.crm_v2263_norm(u.name) mgr_key
  from public.users u
  where u.role='manager'
    and public.crm_v2263_norm(u.name) in ('руднев','ачинович','шкуран')
),
key_sources as (
  select public.crm_client_key(c.name) k,c.id,c.name,c.manager_name
  from public.clients c
  where public.crm_client_key(c.name)<>''
  union all
  select public.crm_client_key(a.alias_name),c.id,c.name,c.manager_name
  from public.client_aliases a
  join public.clients c on c.id=a.client_id
  where public.crm_client_key(a.alias_name)<>''
),
key_map as (
  select
    k,
    min(id::text)::uuid client_id,
    min(name) client_name,
    min(manager_name) manager_name
  from key_sources
  group by k
  having count(distinct id)=1
),
activity as materialized (
  select
    ph.month::date sale_month,
    case
      when coalesce(ph.client_id,km.client_id) is not null
        then 'id:'||coalesce(ph.client_id,km.client_id)::text
      else 'name:'||public.crm_client_key(ph.client_name)
    end client_key,
    coalesce(nullif(trim(ph.manager_name),''),km.manager_name) manager_name,
    coalesce(ph.revenue,0)::numeric revenue,
    coalesce(ph.qty,0)::numeric qty
  from public.purchase_history ph
  join params p on true
  left join key_map km on km.k=public.crm_client_key(ph.client_name)
  where ph.month >= (p.cur_month-interval '6 months')::date
    and ph.month < (p.cur_month+interval '1 month')::date
    and public.crm_client_key(ph.client_name)<>public.crm_client_key('Итого')
),
current_clients as (
  select
    public.crm_v2263_norm(a.manager_name) mgr_key,
    a.client_key
  from activity a,params p
  where a.sale_month=p.cur_month
    and (a.revenue>0 or a.qty>0)
    and coalesce(public.crm_v2263_norm(a.manager_name),'')<>''
  group by public.crm_v2263_norm(a.manager_name),a.client_key
),
new_month as (
  select cc.mgr_key,count(*)::bigint new_clients
  from current_clients cc,params p
  where not exists (
    select 1
    from activity old
    where old.client_key=cc.client_key
      and old.sale_month between (p.cur_month-interval '6 months')::date
                             and (p.cur_month-interval '1 month')::date
      and (old.revenue>0 or old.qty>0)
  )
  group by cc.mgr_key
),
sales_month as (
  select
    public.crm_v2263_norm(coalesce(nullif(trim(ph.manager_name),''),c.manager_name)) mgr_key,
    count(distinct public.crm_v2263_norm(ph.client_name))::bigint akb
  from public.purchase_history ph
  join params p on true
  left join lateral (
    select x.manager_name
    from (
      select c0.manager_name,0 priority
      from public.clients c0
      where public.crm_v2263_norm(c0.name)=public.crm_v2263_norm(ph.client_name)
      union all
      select c1.manager_name,1 priority
      from public.client_aliases a
      join public.clients c1 on c1.id::text=a.client_id::text
      where public.crm_v2263_norm(a.alias_name)=public.crm_v2263_norm(ph.client_name)
    ) x
    order by x.priority
    limit 1
  ) c on true
  where ph.month>=p.cur_month
    and ph.month<(p.cur_month+interval '1 month')::date
    and (coalesce(ph.revenue,0)>0 or coalesce(ph.qty,0)>0)
  group by public.crm_v2263_norm(coalesce(nullif(trim(ph.manager_name),''),c.manager_name))
),
visit_month as (
  select
    public.crm_v2263_norm(coalesce(nullif(trim(v.manager_name),''),u.name)) mgr_key,
    count(*)::bigint visits
  from public.visits v
  left join public.users u on u.id::text=v.manager_id::text
  join params p on true
  where coalesce(v.is_duplicate,false)=false
    and coalesce(v.date::date,v.created_at::date)>=p.cur_month
    and coalesce(v.date::date,v.created_at::date)<(p.cur_month+interval '1 month')::date
  group by public.crm_v2263_norm(coalesce(nullif(trim(v.manager_name),''),u.name))
),
task_totals as (
  select
    public.crm_v2263_norm(coalesce(nullif(trim(t.manager_name),''),c.manager_name)) mgr_key,
    count(*) filter(where not coalesce(t.done,false))::bigint tasks_open,
    count(*) filter(
      where not coalesce(t.done,false)
        and t.due_date is not null
        and t.due_date::date<current_date
    )::bigint overdue
  from public.tasks t
  left join public.clients c on c.id::text=t.client_id::text
  group by public.crm_v2263_norm(coalesce(nullif(trim(t.manager_name),''),c.manager_name))
),
client_totals as (
  select
    public.crm_v2263_norm(c.manager_name) mgr_key,
    count(*)::bigint clients
  from public.clients c
  where coalesce(public.crm_v2263_norm(c.manager_name),'')<>''
    and coalesce(to_jsonb(c)->>'archived','false') not in ('true','1')
  group by public.crm_v2263_norm(c.manager_name)
),
plans as (
  select
    public.crm_v2263_norm(k.manager_name) mgr_key,
    max(coalesce(k.shipment_plan,0))::numeric shipment_plan,
    max(coalesce(k.akb_plan,0))::numeric akb_plan,
    max(coalesce(k.new_clients_plan,0))::numeric new_clients_plan
  from public.manager_kpi_plans k
  where left(k.period_month::text,7)=left(p_month,7)
  group by public.crm_v2263_norm(k.manager_name)
)
select
  fm.manager_name,
  fm.region,
  coalesce(vm.visits,0),
  coalesce(tt.tasks_open,0),
  coalesce(tt.overdue,0),
  coalesce(ct.clients,0),
  round(coalesce(sf.amount,0),2),
  coalesce(pl.shipment_plan,0),
  coalesce(sm.akb,0),
  coalesce(pl.akb_plan,0),
  coalesce(nm.new_clients,0),
  coalesce(pl.new_clients_plan,0)
from fm
left join crm_private.field_sales_months_v1(array(select cur_month from params),true) sf
  on sf.manager_key=lower(btrim(fm.manager_name))
left join sales_month sm using(mgr_key)
left join new_month nm using(mgr_key)
left join visit_month vm using(mgr_key)
left join task_totals tt using(mgr_key)
left join client_totals ct using(mgr_key)
left join plans pl using(mgr_key)
order by fm.manager_name;
$function$;

-- Keep the director's planned assignments and history intact.
-- The legacy operational task loader and manager's overdue summary respect the visit date.
CREATE OR REPLACE FUNCTION public.crm_core_tasks_v236341()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
 SET work_mem TO '8MB'
AS $function$
declare
  v_actor public.users%rowtype;
  v_rows jsonb;
begin
  select * into v_actor from public.users where id=auth.uid();
  if v_actor.id is null then raise exception 'Требуется вход в CRM'; end if;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.due_date nulls last,t.created_at nulls last),'[]'::jsonb)
  into v_rows
  from public.tasks t
  left join public.crm_task_assignments_v5 a on a.task_id=t.id and v_actor.role='manager'
  left join public.crm_task_contracts_v4 c on c.task_id=t.id and v_actor.role='manager' and a.task_id is null
  where (lower(coalesce(v_actor.role,''))='boss'
     or t.manager_name=v_actor.name
     or t.manager_name is null
     or btrim(t.manager_name)='')
    and (
      v_actor.role is distinct from 'manager'
      or coalesce(a.route_day, case when c.route_id is not null then c.route_day end, '-infinity'::date)
        <= timezone('Europe/Minsk',now())::date
    );

  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.crm_task_workspace_snapshot_v1(p_week date DEFAULT NULL::date, p_summary boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  actor public.users;
  managers text[];
  day_cutoff date := timezone('Europe/Minsk', now())::date;
  result jsonb;
begin
  select u.* into actor from public.users u where u.id = auth.uid();
  if actor.id is null or not (
    actor.role = 'boss' and actor.region in ('Витебск', 'Все филиалы')
    or actor.role = 'manager' and actor.region = 'Витебск'
  ) or coalesce(actor.access_scope, 'standard') in ('triovist', 'payment_executor', 'service_manager') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct u.name order by u.name), '{}'::text[]) into managers
  from public.users u
  where u.role = 'manager' and u.region = 'Витебск'
    and (actor.role = 'boss' or u.id = actor.id);

  if (p_week is null and not p_summary) or (p_week is not null and p_summary) then
    raise exception 'invalid_workspace_period' using errcode = '22023';
  end if;

  with assignments as materialized (
    select a.* from public.crm_task_assignments_v5 a
    where p_week is null or a.week_start = p_week
  ), contracts as materialized (
    select c.* from public.crm_task_contracts_v4 c
    where p_week is null or c.week_start = p_week
  ), tasks as materialized (
    select t.* from public.tasks t
    left join assignments a on a.task_id = t.id
    left join contracts c on c.task_id = t.id
    where t.manager_name = any(managers)
      and (p_week is null or t.due_date between p_week and p_week + 6 or a.task_id is not null)
      and (not p_summary or (
        (actor.role = 'boss' or coalesce(a.route_day,
          case when c.route_id is not null then c.route_day end, '-infinity'::date) <= day_cutoff)
        and coalesce(t.review_status, '') not in ('pending', 'stale_review')
        and (not coalesce(t.done, false) or c.task_id is not null)
        and (t.due_date < day_cutoff or c.control_at < now())
      ))
  )
  select jsonb_build_object(
    'version', 'tasks.workspace.snapshot.1',
    'managers', to_jsonb(managers),
    'tasks', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'id', t.id, 'client_id', t.client_id, 'manager_name', t.manager_name, 'manager_id', t.manager_id,
      'due_date', t.due_date, 'done', t.done, 'review_status', t.review_status, 'closed_by', t.closed_by,
      'fact_result', case when t.done and t.closed_by = 'CRM' then t.fact_result end,
      'done_comment', case when t.done and t.closed_by = 'CRM' then t.done_comment end,
      'source', t.source, 'auto_generated', t.auto_generated, 'visit_id', t.visit_id,
      'text', left(ltrim(t.text, U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff'), 1),
      'ai_selection_context', jsonb_build_object('master_list', t.ai_selection_context->'master_list')
    ) else to_jsonb(t) end) from tasks t), '[]'::jsonb),
    'assignments', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'task_id', a.task_id, 'route_day', a.route_day, 'kind', a.kind, 'cancelled', a.cancelled, 'completed_at', a.completed_at
    ) else to_jsonb(a) end) from assignments a join tasks t on t.id = a.task_id), '[]'::jsonb),
    'contracts', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'task_id', c.task_id, 'route_id', c.route_id, 'route_day', c.route_day, 'state', c.state, 'check_issue', c.check_issue,
      'control_at', c.control_at, 'progress_pct', c.progress_pct
    ) else to_jsonb(c) - 'baseline' end) from contracts c join tasks t on t.id = c.task_id), '[]'::jsonb)
  ) into result;
  return result;
end
$function$;
