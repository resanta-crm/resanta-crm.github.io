-- Totals from the Vitebsk 1C report, one latest source per cutoff day.
-- Each row covers the first day of its month through report_day, inclusive.
create table public.crm_vitebsk_sales_cuts_v1 (
  report_day date primary key check (report_day >= date '2023-01-01'),
  source_at timestamptz not null check (timezone('Europe/Minsk',source_at)::date >= report_day),
  total_revenue numeric(16,2) not null,
  field_revenue numeric(16,2),
  triovist_revenue numeric(16,2) not null,
  imvbrb_revenue numeric(16,2) not null,
  source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$')
);
alter table public.crm_vitebsk_sales_cuts_v1 enable row level security;
revoke all on table public.crm_vitebsk_sales_cuts_v1 from public,anon,authenticated;
grant select on table public.crm_vitebsk_sales_cuts_v1 to service_role;

create function public.crm_record_vitebsk_sales_cut_v1(
  p_day date,p_source_at timestamptz,p_total numeric,p_field numeric,
  p_triovist numeric,p_imvbrb numeric,p_source_sha256 text
) returns boolean language sql security definer set search_path='' as $$
  with saved as (
    insert into public.crm_vitebsk_sales_cuts_v1 as stored (
      report_day,source_at,total_revenue,field_revenue,triovist_revenue,imvbrb_revenue,source_sha256
    ) values (p_day,p_source_at,p_total,p_field,p_triovist,p_imvbrb,p_source_sha256)
    on conflict (report_day) do update set
      source_at=excluded.source_at,total_revenue=excluded.total_revenue,
      field_revenue=excluded.field_revenue,triovist_revenue=excluded.triovist_revenue,
      imvbrb_revenue=excluded.imvbrb_revenue,source_sha256=excluded.source_sha256
    where excluded.source_at>stored.source_at
    returning report_day
  ) select exists(select 1 from saved);
$$;
revoke all on function public.crm_record_vitebsk_sales_cut_v1(date,timestamptz,numeric,numeric,numeric,numeric,text)
  from public,anon,authenticated;
grant execute on function public.crm_record_vitebsk_sales_cut_v1(date,timestamptz,numeric,numeric,numeric,numeric,text)
  to service_role;

create or replace function public.crm_branch_sales_periods_v1(
  p_from date default null, p_to date default null,
  p_previous_from date default null, p_previous_to date default null,
  p_manager text default null
) returns jsonb
language plpgsql stable security definer set search_path=''
as $$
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
  active_clients as materialized (
    select c.id,c.name,c.manager_name from public.clients c
    where manager is not null and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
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
  ), fields as (
    select ph.month,count(*) row_count,coalesce(sum(ph.revenue) filter(where manager is null
      or lower(btrim(coalesce(c.manager_name,e.manager_name,l.manager_name,ph.manager_name,'')))=lower(manager)),0) amount
    from months m join public.purchase_history ph on ph.month=m.month
    left join active_clients c on c.id=ph.client_id
    left join exact_map e on manager is not null and c.id is null and e.k=public.crm_client_key(ph.client_name)
    left join legal_map l on manager is not null and c.id is null and e.k is null and l.k=public.crm_client_legal_key_v236374(ph.client_name)
    where public.crm_client_exact_key_v236204(ph.client_name)<>'итого'
    group by ph.month
  ), available as (
    select b.*,cut.total_revenue branch_value,cut.imvbrb_revenue imvbrb_value,
      coalesce(cut.field_revenue,case when f.row_count is not null and b.slice_from=b.month and (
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
$$;

