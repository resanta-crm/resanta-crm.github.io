-- Keep selected comparisons on the same monthly net 1C facts.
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
      -- Completed months use the updated net ledger, which can include
      -- 1C corrections received after the end-of-month snapshot.
      coalesce(case when b.slice_from=b.month and b.slice_to=b.month_end and b.month_end<today
        and (b.month is distinct from sales_period or sales_day>=b.month_end)
        then f.amount end,
        cut.field_revenue,
        case when b.slice_from=b.month and b.month=sales_period and b.slice_to=sales_day
          then f.amount end) field_value,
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

CREATE OR REPLACE FUNCTION public.crm_manager_kpi360_dashboard_v2(p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  actor public.users%rowtype;
  chosen date;
  previous date;
  last_available_month text;
  sales_rows jsonb;
  older_rows jsonb;
  summary jsonb;
  rows_out jsonb;
  clients_out jsonb;
  trend_out jsonb;
  prior_snapshot jsonb;
  field_sales numeric;
begin
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    then raise exception 'invalid_month'; end if;
  chosen := (p_month||'-01')::date;
  previous := (chosen-interval '1 year')::date;
  select * into actor from public.users where id=auth.uid();
  if actor.id is null then raise exception 'login_required'; end if;
  if not (
    (actor.role='boss' and actor.region='Витебск' and
      public.crm_v2263_norm(actor.name) in ('александр паюшин','сидарович к н'))
    or
    (actor.role='manager' and actor.region='Витебск' and
      public.crm_v2263_norm(actor.name) in ('руднев','ачинович','шкуран'))
    or
    (actor.role='boss'
     and actor.id='a24954b8-2fe1-4852-b629-d8f351e1bd36'::uuid
     and lower(actor.email)='petrovichev@resanta.ru'
     and actor.access_scope='standard'
     and actor.region='Все филиалы')
  ) then raise exception 'not_authorized'; end if;

  select to_char(max(month),'YYYY-MM') into last_available_month from public.purchase_history;
  -- Reuse the existing sales KPI calculation and plans: no change of selling methodology.
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into sales_rows
  from public.crm_manager_kpi_leaderboard(p_month) x
  where actor.role='boss' or
    public.crm_v2263_norm(x.manager_name)=public.crm_v2263_norm(actor.name);
  prior_snapshot := public.crm_manager_kpi360_yoy_v1(p_month);
  -- Both years use the net 1C fact, including returns. Retain the previous
  -- client KPI fields and the manager scope returned by the existing RPC.
  with net as materialized (
    select * from crm_private.field_sales_months_v1(array[chosen,previous],true)
  )
  select coalesce((
    select jsonb_agg(r.value || jsonb_build_object('sales_2025',
      case when exists(select 1 from net where month=previous)
        then round(coalesce(n.amount,0),2) end) order by r.ordinality)
    from jsonb_array_elements(coalesce(prior_snapshot->'rows','[]'::jsonb)) with ordinality r
    left join net n on n.month=previous and n.manager_key=lower(btrim(r.value->>'manager_name'))
  ),'[]'::jsonb),(
    select round(sum(amount),2) from net where month=chosen and actor.role='boss'
  ) into older_rows,field_sales;

  with allowed_managers as materialized (
    select public.crm_v2263_norm(u.name) mk, u.name
    from public.users u
    where u.role='manager' and u.region='Витебск'
      and public.crm_v2263_norm(u.name) in ('руднев','ачинович','шкуран')
      and (actor.role='boss' or public.crm_v2263_norm(u.name)=public.crm_v2263_norm(actor.name))
  ),
  names_raw as (
    select public.crm_client_key(c.name) k,c.id,c.manager_name from public.clients c
    where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
    union all
    select public.crm_client_key(a.alias_name) k,c.id,c.manager_name
    from public.client_aliases a join public.clients c on c.id=a.client_id
    where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
  ),
  name_map as materialized (
    select k,min(id::text)::uuid canonical_id,min(manager_name) owner_name
    from names_raw where k<>''
    group by k having count(distinct id)=1
  ),
  history as materialized (
    select ph.month::date period,
      case when coalesce(c.id,n.canonical_id) is not null
        then 'id:'||coalesce(c.id,n.canonical_id)::text
        else 'name:'||public.crm_client_key(ph.client_name) end client_key,
      public.crm_v2263_norm(coalesce(c.manager_name,n.owner_name,
        nullif(btrim(ph.manager_name),''))) mk,
      coalesce(c.name,ph.client_name) label,
      coalesce(ph.revenue,0)::numeric revenue,
      coalesce(ph.qty,0)::numeric qty
    from public.purchase_history ph
    left join public.clients c on c.id=ph.client_id
      and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
    left join name_map n on c.id is null and n.k=public.crm_client_key(ph.client_name)
    where ph.month<=chosen
      and public.crm_client_key(ph.client_name)<>public.crm_client_key('Итого')
  ),
  monthly as materialized (
    select period,client_key,mk,
      max(label) label,
      bool_or(revenue>0 or qty>0) positive,
      sum(revenue) filter(where revenue>0 or qty>0) positive_sales
    from history group by period,client_key,mk
  ),
  classified as materialized (
    select m.period,m.client_key,m.mk,m.label,
      coalesce(m.positive_sales,0) sales,
      (select max(prior.period) from monthly prior
        where prior.client_key=m.client_key and prior.period<m.period and prior.positive) last_period
    from monthly m
    join allowed_managers a on a.mk=m.mk
    where m.period in (chosen,previous) and m.positive
  ),
  categorized as materialized (
    select c.*,
      case when last_period is null then 'first'
           when last_period<(period-interval '6 months')::date then 'returned'
           else 'active' end client_type
    from classified c
  ),
  stats as materialized (
    select period,mk,
      count(distinct client_key)::int akb,
      count(*) filter(where client_type='first')::int first_count,
      count(*) filter(where client_type='returned')::int returned_count
    from categorized group by period,mk
  ),
  network as (
    select period,count(distinct client_key)::int unique_akb,
      count(distinct client_key) filter(where client_type in ('first','returned'))::int bonus_clients,
      count(distinct client_key) filter(where client_type='first')::int first_count,
      count(distinct client_key) filter(where client_type='returned')::int returned_count
    from categorized group by period
  )
  select
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'manager_name',am.name,
        'akb',coalesce(now_stats.akb,0),'first',coalesce(now_stats.first_count,0),
        'returned',coalesce(now_stats.returned_count,0),
        'bonus',coalesce(now_stats.first_count,0)+coalesce(now_stats.returned_count,0),
        'akb_previous',coalesce(before_stats.akb,0),
        'first_previous',coalesce(before_stats.first_count,0),
        'returned_previous',coalesce(before_stats.returned_count,0),
        'bonus_previous',coalesce(before_stats.first_count,0)+coalesce(before_stats.returned_count,0)
      ) order by am.name)
      from allowed_managers am
      left join stats now_stats on now_stats.mk=am.mk and now_stats.period=chosen
      left join stats before_stats on before_stats.mk=am.mk and before_stats.period=previous
    ),'[]'::jsonb),
    coalesce((
      select jsonb_build_object(
        'akb',coalesce(max(unique_akb) filter(where period=chosen),0),
        'akb_previous',coalesce(max(unique_akb) filter(where period=previous),0),
        'bonus',coalesce(max(bonus_clients) filter(where period=chosen),0),
        'bonus_previous',coalesce(max(bonus_clients) filter(where period=previous),0),
        'first',coalesce(max(first_count) filter(where period=chosen),0),
        'returned',coalesce(max(returned_count) filter(where period=chosen),0),
        'first_previous',coalesce(max(first_count) filter(where period=previous),0),
        'returned_previous',coalesce(max(returned_count) filter(where period=previous),0)
      ) from network
    ),'{}'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'manager_name',am.name,
        'client_key',c.client_key,'client_name',c.label,
        'type',c.client_type,'last_sale',to_char(c.last_period,'YYYY-MM'),
        'shipment',round(c.sales,2)
      ) order by am.name,c.client_type,c.sales desc,c.label)
      from categorized c join allowed_managers am on am.mk=c.mk
      where c.period=chosen
    ),'[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'month',to_char(m.sale_month,'YYYY-MM'),
        'current',coalesce((
          select sum(x.positive_sales) from monthly x
          join allowed_managers a on a.mk=x.mk where x.period=m.sale_month and x.positive
        ),0),
        'previous',coalesce((
          select sum(x.positive_sales) from monthly x
          join allowed_managers a on a.mk=x.mk
          where x.period=(m.sale_month-interval '1 year')::date and x.positive
        ),0)
      ) order by m.sale_month)
      from (select (chosen-(gs.idx||' months')::interval)::date as sale_month
        from generate_series(5,0,-1) as gs(idx)) m
    ),'[]'::jsonb)
  into rows_out,summary,clients_out,trend_out;

  return jsonb_build_object(
    'version','kpi360-visual-v2','month',p_month,
    'previous_month',to_char(previous,'YYYY-MM'),
    'latest_sales_month',last_available_month,
    'last_import',prior_snapshot->'last_sales_import',
    'scope',case when actor.role='boss' then 'director' else 'manager' end,
    'sales',sales_rows,'prior_sales',older_rows,'field_sales',field_sales,
    'managers',rows_out,'summary',summary,
    'clients',clients_out,'trend',trend_out,
    'method','one_canonical_client_history_2023_onwards_six_full_months'
  );
end;
$function$;
