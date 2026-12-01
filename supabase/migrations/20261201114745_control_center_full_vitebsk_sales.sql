-- Historical 1C exports stored one grand-total row per closed month.
-- Keep it separate from client details and prefer the original dated cut when available.
create view crm_private.vitebsk_archived_totals_v1 as
select h.month, min(h.revenue) as total_revenue
from public.purchase_history h
where h.month >= date '2023-02-01' and h.month < date '2026-07-01'
  and h.client_name = 'Итого'
group by h.month
having count(*) = 1 and count(h.revenue) = 1
  and bool_and(h.sku is null and h.manager_name is null and h.client_id is null
    and nullif(btrim(h.product), '') is null
    and nullif(btrim(h.category), '') is null);
revoke all on crm_private.vitebsk_archived_totals_v1 from public, anon, authenticated;

create or replace function public.crm_control_sales_year_v1(p_year integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a public.users%rowtype;today date:=timezone('Europe/Minsk',now())::date;out_rows jsonb;tri boolean;
begin
 a:=crm_private.client_actor_v1();
 if p_year is null or p_year<2024 or p_year>extract(year from today)::int then raise exception 'invalid_year';end if;
 if not ((a.role='boss' and a.id in ('544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid,'ba55dfe5-7e48-4f1f-b40e-674c7752fe1a'::uuid,'a24954b8-2fe1-4852-b629-d8f351e1bd36'::uuid))
 or (a.role='manager' and a.region='Витебск' and a.name in('Ачинович','Руднев','Шкуран'))) then raise exception 'not_authorized' using errcode='42501';end if;
 tri:=a.role='boss' and a.id in('544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid,'ba55dfe5-7e48-4f1f-b40e-674c7752fe1a'::uuid);
 with managers as materialized(select distinct u.name,public.crm_v2263_norm(u.name) mk from public.users u where u.role='manager'
 and u.name in('Ачинович','Руднев','Шкуран') and(a.role='boss' or u.id=a.id)),
 ph as materialized(select * from public.purchase_history where month>=make_date(p_year-1,1,1) and month<make_date(p_year+1,1,1)),
 keys as (select public.crm_client_key(c.name) k,c.id,c.manager_name from public.clients c where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
 union all select public.crm_client_key(x.alias_name),c.id,c.manager_name from public.client_aliases x join public.clients c on c.id=x.client_id where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)),
 nm as materialized(select k,min(id::text)::uuid id,min(manager_name) manager_name from keys where k<>'' group by k having count(distinct id)=1),
 fallback as materialized(select s.client_name,f.manager_name from(select distinct client_name from ph) s left join lateral(
 select x.manager_name from(select c.manager_name,0 priority from public.clients c where public.crm_v2263_norm(c.name)=public.crm_v2263_norm(s.client_name)
 union all select c.manager_name,1 from public.client_aliases x join public.clients c on c.id=x.client_id where public.crm_v2263_norm(x.alias_name)=public.crm_v2263_norm(s.client_name)) x order by priority limit 1) f on true),
 field as materialized(select ph.month,public.crm_v2263_norm(case when extract(year from ph.month)=p_year
 then coalesce(nullif(trim(ph.manager_name),''),f.manager_name) else coalesce(c.manager_name,nm.manager_name) end) mk,
 sum(ph.revenue) amount from ph left join fallback f on f.client_name=ph.client_name
 left join public.clients c on c.id=ph.client_id and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
 left join nm on c.id is null and nm.k=public.crm_client_key(ph.client_name)
 where (coalesce(ph.revenue,0)>0 or coalesce(ph.qty,0)>0)
 and public.crm_client_key(ph.client_name)<>public.crm_client_key('Итого') group by 1,2),
 shops as materialized(select month,sum(revenue) amount from public.triovist_sales_resolved_cache
 where tri and month>=make_date(p_year-1,1,1) and month<make_date(p_year+1,1,1) group by month),
 months as (
   select make_date(p_year,i,1) cur, make_date(p_year-1,i,1) prev, i,
     (make_date(p_year,i,1)+interval '1 month - 1 day')::date cur_end,
     (make_date(p_year-1,i,1)+interval '1 month - 1 day')::date prev_end
   from generate_series(1,12) g(i)
 )
 select jsonb_agg(jsonb_build_object('month',to_char(m.cur,'YYYY-MM'),'previous_month',to_char(m.prev,'YYYY-MM'),
 'partial',m.cur=date_trunc('month',today)::date,'future',m.cur>today,
 'field_available',exists(select 1 from ph where month=m.cur) and m.cur<=today,
 'field_previous_available',exists(select 1 from ph where month=m.prev),
 'tri_available',tri and exists(select 1 from shops where month=m.cur) and m.cur<=today,
 'tri_previous_available',tri and exists(select 1 from shops where month=m.prev),
 'managers',(select jsonb_agg(jsonb_build_object('name',u.name,'current',case when m.cur<=today and exists(select 1 from ph where month=m.cur) then coalesce((select amount from field where month=m.cur and mk=u.mk),0) end,
 'previous',case when exists(select 1 from ph where month=m.prev) then coalesce((select amount from field where month=m.prev and mk=u.mk),0) end) order by u.name) from managers u),
 'tri_current',case when tri and m.cur<=today then (select amount from shops where month=m.cur) end,
 'tri_previous',case when tri then(select amount from shops where month=m.prev) end,
 'branch_current',coalesce(current_cut.total_revenue,current_archive.total_revenue),
 'branch_previous',coalesce(previous_cut.total_revenue,previous_archive.total_revenue),
 'branch_current_through',coalesce(current_cut.report_day,case when current_archive.total_revenue is not null then m.cur_end end),
 'imvbrb_current',current_cut.imvbrb_revenue,
 'imvbrb_previous',previous_cut.imvbrb_revenue) order by m.i)
 into out_rows
 from months m
 left join lateral (
   select r.report_day,r.total_revenue,r.imvbrb_revenue
   from public.crm_vitebsk_sales_cuts_v1 r
   where tri and r.report_day between m.cur and least(today,m.cur_end)
     and (m.cur=date_trunc('month',today)::date or r.report_day=m.cur_end)
   order by r.report_day desc
   limit 1
 ) current_cut on true
 left join public.crm_vitebsk_sales_cuts_v1 previous_cut on tri and previous_cut.report_day=m.prev_end
 left join crm_private.vitebsk_archived_totals_v1 current_archive on tri and current_archive.month=m.cur and m.cur_end<today
 left join crm_private.vitebsk_archived_totals_v1 previous_archive on tri and previous_archive.month=m.prev;
 return jsonb_build_object('version','control.sales.year.1','year',p_year,'previous_year',p_year-1,'today',today,'include_triovist',tri,'include_branch',tri,'months',out_rows,
 'scope',case when a.role='manager' then a.name else 'Команда Витебска'||case when tri then ' и Триовист' else '' end end,
 'as_of',(select max(last_success_at) from public.crm_import_status where source='sales'),
 'tri_as_of',case when tri then(select max(imported_at) from public.triovist_sales_imports) end,
 'method','Текущий год: действующая методика KPI отгрузок; прошлый: действующая база KPI 2025; Триовист — отдельный источник. Только месячные суммы.');
end $$;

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
    select b.*,coalesce(cut.total_revenue,archive.total_revenue) branch_value,cut.imvbrb_revenue imvbrb_value,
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
$$;
