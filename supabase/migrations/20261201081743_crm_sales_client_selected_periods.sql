-- Use the selected report slices for the client list, monthly detail and SKU drill-down.
create function public.crm_sales_client_periods_v1(
  p_from date, p_to date, p_previous_from date, p_previous_to date,
  p_manager text default null, p_client_key text default null,
  p_search text default '', p_offset integer default 0
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor public.users := crm_private.client_actor_v1();
  manager text := nullif(btrim(p_manager),'');
  client_key_filter text := nullif(left(btrim(p_client_key),300),'');
  search_filter text := lower(left(btrim(coalesce(p_search,'')),120));
  today date := timezone('Europe/Minsk',now())::date;
  source_month date;
  source_day date;
  response jsonb;
begin
  if coalesce(actor.access_scope,'standard') <> 'standard' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if lower(manager) = 'all' then manager := null; end if;
  if actor.role = 'manager' then
    if manager is not null and lower(manager) <> lower(btrim(actor.name)) then
      raise exception 'not_authorized' using errcode = '42501';
    end if;
    manager := btrim(actor.name);
  end if;
  if p_from is null or p_to is null or p_previous_from is null or p_previous_to is null
    or least(p_from,p_previous_from) < date '2023-01-01' or greatest(p_to,p_previous_to) > today
    or p_from > p_to or p_previous_from > p_previous_to
    or p_to >= p_from + interval '3 years' or p_previous_to >= p_previous_from + interval '3 years' then
    raise exception 'invalid_period' using errcode = '22023';
  end if;
  select (report_period||'-01')::date,timezone('Europe/Minsk',source_message_at)::date
    into source_month,source_day
  from public.crm_import_status
  where source='sales' and status='ok' and report_period ~ '^[0-9]{4}-[0-9]{2}$';

  with periods(pos,from_date,to_date) as (
    values (1,p_from,p_to),(2,p_previous_from,p_previous_to)
  ), bins as materialized (
    select p.pos,m::date as month,greatest(p.from_date,m::date) slice_from,
      least(p.to_date,(m+interval '1 month - 1 day')::date) slice_to,
      (m+interval '1 month - 1 day')::date month_end
    from periods p cross join lateral generate_series(date_trunc('month',p.from_date),p.to_date,interval '1 month') m
  ), month_keys as materialized (select distinct month from bins),
  coverage as materialized (
    select b.*,coalesce(b.slice_from=b.month and
      ((b.month_end<today and b.slice_to=b.month_end and (b.month is distinct from source_month or source_day>=b.month_end))
        or (b.month=source_month and b.slice_to=source_day)) and exists(
        select from public.purchase_history h where h.month=b.month
          and public.crm_client_exact_key_v236204(h.client_name)<>'итого'),false) complete
    from bins b
  ), available as (
    select bool_and(complete) filter(where pos=1) first_ok,bool_and(complete) filter(where pos=2) second_ok
    from coverage
  ), active_clients as materialized (
    select id,name,manager_name from public.clients where not coalesce(is_archived,false) and not coalesce(to_delete,false)
  ), names as materialized (
    select id,manager_name,name from active_clients
    union all
    select c.id,c.manager_name,x.alias_name from public.client_aliases x join active_clients c on c.id=x.client_id
  ), normalized as materialized (
    select id,manager_name,public.crm_client_key(name) exact_key,public.crm_client_legal_key_v236374(name) legal_key
    from names
  ), exact_names as (
    select exact_key,min(id::text) id,min(manager_name) manager_name from normalized
    where exact_key<>'' group by exact_key having count(distinct id)=1
  ), legal_names as (
    select legal_key,case when count(distinct id)=1 then min(id::text) end id,
      case when count(distinct manager_name)=1 then min(manager_name) end manager_name
    from normalized where legal_key<>'' group by legal_key
  ), sales as materialized (
    select h.client_id,coalesce(h.client_name,'') client_name,h.manager_name,
      h.month,h.revenue,h.qty,nullif(btrim(h.sku),'') sku,h.product,h.category,h.subgroup
    from month_keys m join public.purchase_history h on h.month=m.month
  ), sale_names as materialized (
    select x.client_name,public.crm_client_key(x.client_name) exact_key,
      public.crm_client_legal_key_v236374(x.client_name) legal_key
    from (select distinct client_name from sales) x
    where public.crm_client_exact_key_v236204(x.client_name)<>'итого'
  ), resolved as (
    select s.*,coalesce(c.id::text,e.id,l.id) resolved_id,
      coalesce(c.id::text,e.id,l.id,'name:'||n.exact_key) client_key,
      coalesce(c.name,nullif(s.client_name,''),'Клиент не указан') label,
      coalesce(c.manager_name,e.manager_name,l.manager_name,nullif(btrim(s.manager_name),'')) effective_manager
    from sales s join sale_names n on n.client_name=s.client_name
    left join active_clients c on c.id=s.client_id
    left join exact_names e on c.id is null and e.exact_key=n.exact_key
    left join legal_names l on c.id is null and e.id is null and l.legal_key=n.legal_key
  ), scoped as materialized (
    select r.* from resolved r
    where (manager is null or lower(btrim(r.effective_manager))=lower(manager))
      and (client_key_filter is null or client_key_filter=r.client_key)
  ), grouped as materialized (
    select r.client_key,max(r.label) client_name,max(r.resolved_id) client_id,max(r.effective_manager) manager_name,
      case when a.first_ok then round(coalesce(sum(r.revenue) filter(where b.pos=1),0),2) end current_revenue,
      case when a.second_ok then round(coalesce(sum(r.revenue) filter(where b.pos=2),0),2) end previous_revenue
    from scoped r join bins b on b.month=r.month cross join available a
    group by r.client_key,a.first_ok,a.second_ok
  ), matched as materialized (
    select g.* from grouped g
    where search_filter='' or strpos(lower(g.client_name),search_filter)>0
      or strpos(lower(coalesce(g.manager_name,'')),search_filter)>0
  ), paged as (
    select * from matched order by current_revenue desc nulls last,previous_revenue desc nulls last,client_name,client_key
    limit 20 offset greatest(0,least(10000,coalesce(p_offset,0)))
  ), monthly as (
    select r.month,round(sum(r.revenue),2) amount from scoped r where client_key_filter is not null group by r.month
  ), raw_products as (
    -- Sales facts and any historically uncatalogued articles are preserved.
    select coalesce(nullif(btrim(r.category),''),'Без группы') category,
      coalesce(nullif(btrim(r.subgroup),''),'Без подгруппы') subgroup,
      r.sku,coalesce(nullif(btrim(r.product),''),r.sku,'Без наименования') product,
      b.pos,r.revenue,r.qty
    from scoped r join coverage b on r.month=b.month and b.complete
    where client_key_filter is not null
  ), products as (
    select r.category,r.subgroup,r.sku,max(r.product) product,
      case when a.first_ok then round(coalesce(sum(r.revenue) filter(where r.pos=1),0),2) end current_revenue,
      case when a.second_ok then round(coalesce(sum(r.revenue) filter(where r.pos=2),0),2) end previous_revenue,
      case when a.first_ok then coalesce(sum(r.qty) filter(where r.pos=1),0) end current_qty,
      case when a.second_ok then coalesce(sum(r.qty) filter(where r.pos=2),0) end previous_qty
    from raw_products r cross join available a
    group by r.category,r.subgroup,r.sku,case when r.sku is null then r.product end,a.first_ok,a.second_ok
  )
  select jsonb_build_object(
    'version','sales.client.periods.1','total',(select count(*) from matched),
    'items',case when client_key_filter is null then coalesce((select jsonb_agg(to_jsonb(p)
      order by p.current_revenue desc nulls last,p.previous_revenue desc nulls last,p.client_name,p.client_key) from paged p),'[]')
      else '[]'::jsonb end,
    'detail',(select jsonb_build_object('client',to_jsonb(g),
      'months',(select jsonb_agg(to_jsonb(c)||jsonb_build_object('amount',case when c.complete then coalesce(m.amount,0) end)
        order by c.pos,c.month) from coverage c left join monthly m on m.month=c.month),
      'products',coalesce((select jsonb_agg(to_jsonb(p) order by p.category,p.subgroup,p.product,p.sku) from products p),'[]'))
      from grouped g where g.client_key=client_key_filter)
  ) into response;
  return response;
end;
$$;
revoke all on function public.crm_sales_client_periods_v1(date,date,date,date,text,text,text,integer) from public,anon;
grant execute on function public.crm_sales_client_periods_v1(date,date,date,date,text,text,text,integer) to authenticated;
