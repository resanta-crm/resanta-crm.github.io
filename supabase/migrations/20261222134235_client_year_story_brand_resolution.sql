-- Resolve brands from explicit 1C nomenclature or an unambiguous exact catalog SKU.
-- Aggregate product groups without a brand remain correctly identified as such.
create function crm_private.year_story_brand_v1(p_product text) returns text
language sql immutable set search_path='' as $$
  select case when count(*)=1 then min(brand) end from (values
    ('Huter','huter|хутер'),('Ресанта','ресанта|resanta'),('Вихрь','вихрь|vikhr|vihr'),
    ('Eurolux','eurolux|евролюкс|евролукс|евро[ -]люкс')
  ) b(brand,pattern)
  where lower(coalesce(p_product,'')) ~ ('(^|[^a-zа-яё])('||pattern||')([^a-zа-яё]|$)');
$$;
revoke all on function crm_private.year_story_brand_v1(text) from public,anon,authenticated;

-- Customer-facing annual review. No writes, AI requests or internal financial data.
create or replace function public.crm_client_year_story_v1(p_client_id uuid, p_year integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.users := crm_private.client_actor_v1();
  card public.clients%rowtype;
  today date := timezone('Europe/Minsk',now())::date;
  start_day date;
  end_day date;
  current_through date;
  source_month date;
  source_day date;
  source_at timestamptz;
  v_entity_id uuid;
  ids uuid[];
  scope_ids uuid[];
  partial_scope boolean := false;
  client_label text;
  stats jsonb;
  activity jsonb;
begin
  if coalesce(actor.access_scope,'standard') <> 'standard' then
    raise exception 'not_authorized' using errcode='42501';
  end if;
  if p_year is null or p_year < 2025 or p_year > extract(year from today)::int then
    raise exception 'invalid_year' using errcode='22023';
  end if;
  select array_agg(s) into scope_ids from crm_private.client_scope_v1() s;
  if not coalesce(p_client_id = any(scope_ids),false) then
    raise exception 'client_not_authorized' using errcode='42501';
  end if;
  select * into strict card from public.clients where id=p_client_id;
  select l.entity_id into v_entity_id from public.client360_entity_clients_v1 l where l.client_id=p_client_id;
  ids:=array[p_client_id];
  client_label:=card.name;
  if v_entity_id is not null then
    select exists(select 1 from public.client360_entity_clients_v1 l join public.clients c on c.id=l.client_id
      where l.entity_id=v_entity_id and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
        and not coalesce(c.id=any(scope_ids),false)) into partial_scope;
    if not partial_scope then
      select array_agg(c.id) into ids from public.client360_entity_clients_v1 l
        join public.clients c on c.id=l.client_id
        where l.entity_id=v_entity_id and c.id=any(scope_ids);
      select e.name into client_label from public.client360_entities_v1 e where e.id=v_entity_id;
    end if;
  end if;
  start_day:=make_date(p_year,1,1);
  end_day:=make_date(p_year+1,1,1);
  select (report_period||'-01')::date,timezone('Europe/Minsk',source_message_at)::date,source_message_at
    into source_month,source_day,source_at from public.crm_import_status
    where source='sales' and report_period ~ '^[0-9]{4}-[0-9]{2}$' and source_message_at is not null;
  -- The source report is month-to-date even when its report_date is the last day of the month.
  current_through:=least(today,end_day-1,coalesce(source_day,start_day-1),coalesce((source_month+interval '1 month - 1 day')::date,start_day-1));
  if source_month is null then current_through:=start_day-1; end if;

  with active_clients as materialized (
    select c.id,c.name from public.clients c where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
  ), active_names as materialized (
    select c.id,public.crm_client_key(c.name) k from active_clients c
    union all select c.id,public.crm_client_key(a.alias_name) from active_clients c join public.client_aliases a on a.client_id=c.id
    union all select c.id,public.crm_client_key(e.name) from public.client360_entities_v1 e
      join public.client360_entity_clients_v1 l on l.entity_id=e.id join active_clients c on c.id=l.client_id
  ), names as materialized (
    select k,bool_or(id=any(ids)) chosen,bool_and(id=any(ids)) exclusive
      from active_names where k<>'' group by k having bool_or(id=any(ids))
  ), all_sales as materialized (
    select h.*,n.exclusive,n.chosen from public.purchase_history h
      left join names n on n.k=public.crm_client_key(h.client_name) and h.client_id is null
      where h.month>=make_date(p_year-1,1,1) and h.month<end_day
        and public.crm_client_exact_key_v236204(h.client_name)<>'итого'
  ), covered_months as materialized (
    select distinct month from all_sales
  ), periods as materialized (
    select m::date as month, (m+interval '1 month - 1 day')::date as month_end
      from generate_series(start_day,end_day-1,interval '1 month') m
  ), coverage as materialized (
    select p.*,
      (p.month<=current_through and p.month in(select month from covered_months)) available,
      (p.month_end<=current_through and p.month in(select month from covered_months)
         and (p.month-interval '1 year')::date in(select month from covered_months)) comparable
    from periods p
  ), history as materialized (
    select month,coalesce(qty,0) qty,coalesce(revenue,0) revenue,
      nullif(btrim(sku),'') sku,nullif(btrim(product),'') product,nullif(btrim(category),'') category
    from all_sales where client_id=any(ids) or (client_id is null and exclusive)
  ), cur as materialized (
    select * from history where month in(select month from coverage where available)
  ), prior as materialized (
    select * from history where month>=make_date(p_year-1,1,1) and month<start_day
  ), sku_now as materialized (
    select sku, (array_agg(product order by month desc,product) filter(where product is not null))[1] product,
      sum(qty) qty from cur where sku is not null group by sku having sum(qty)>0
  ), sku_previous as materialized (
    select distinct sku from prior where sku is not null and qty>0
  ), category_qty as (
    select coalesce(category,'Группа не указана') name,sum(qty) qty from cur where qty>0 group by 1
  ), catalog_brands as materialized (
    select sku,min(brand) brand from (
      select nullif(btrim(p.sku),'') sku,crm_private.year_story_brand_v1(p.product) brand
      from public.price_list p
    ) c where sku is not null and brand is not null group by sku having count(distinct brand)=1
  ), brand_qty as (
    select coalesce(crm_private.year_story_brand_v1(c.product),b.brand,'Без маркировки') name,sum(c.qty) qty
    from cur c left join catalog_brands b on b.sku=coalesce(c.sku,
      case when c.product ~ '^[0-9]+(/[0-9]+)+$' then c.product end)
    where c.qty>0 group by 1
  ), months as (
    select c.month,c.available,c.comparable,
      case when c.available then coalesce((select sum(qty) from cur h where h.month=c.month),0) end qty,
      case when c.available then coalesce((select sum(revenue) from cur h where h.month=c.month),0) end revenue,
      case when c.comparable then coalesce((select sum(qty) from prior h where h.month=(c.month-interval '1 year')::date),0) end prior_qty,
      case when c.comparable then coalesce((select sum(revenue) from prior h where h.month=(c.month-interval '1 year')::date),0) end prior_revenue
      from coverage c
  )
  select jsonb_build_object(
    'months',(select jsonb_agg(to_jsonb(m) order by month) from months m),
    'available_months',(select count(*) from coverage where available),
    'total_qty',(select sum(qty) from cur),
    'total_revenue',(select sum(revenue) from cur),
    'purchase_months',(select count(distinct month) from cur where qty>0),
    'known_sku',(select count(*) from sku_now),
    'prior_known_sku',(select count(*) from sku_previous),
    'sku_without_code',(select count(*) from cur where sku is null and qty>0),
    'prior_sku_without_code',(select count(*) from prior where sku is null and qty>0),
    'new_known_sku',case when (select count(*) from covered_months where month>=make_date(p_year-1,1,1) and month<start_day)=12
        and exists(select from prior where qty>0) then (select count(*) from sku_now a where not exists(select from sku_previous b where b.sku=a.sku)) end,
    'categories',(select coalesce(jsonb_agg(to_jsonb(x) order by qty desc,name),'[]') from category_qty x),
    'brands',(select coalesce(jsonb_agg(to_jsonb(x) order by qty desc,name),'[]') from brand_qty x),
    'products',(select coalesce(jsonb_agg(to_jsonb(x) order by qty desc,sku),'[]') from (select * from sku_now order by qty desc,sku limit 5) x),
    'ambiguous_rows',(select count(*) from all_sales where client_id is null and chosen and not exclusive and month>=start_day and month<=current_through)
  ) into stats;

  -- A visit is an actual customer meeting with a linked CRM report, not a plan or phone call.
  with confirmed_visits as (
    select v.id,v.date,r.physical_point_id
    from public.visits v join public.route_plans r on r.id::text=v.route_plan_id and r.linked_visit_id=v.id::text
    where v.client_id=any(ids) and v.date>=start_day and v.date<=least(today,end_day-1)
      and not coalesce(v.is_duplicate,false) and not coalesce(r.removed,false) and r.visited
      and v.result in ('🤝 Переговоры','✅ Заказ','📦 Мерчендайзинг','📚 Обучение','💬 Работа с ЛПР')
  ) select jsonb_build_object(
    'visits',(select count(*) from confirmed_visits),
    'visited_points',(select count(distinct physical_point_id) from confirmed_visits),
    'visits_from',(select min(date) from public.visits where date>=start_day and date<=least(today,end_day-1) and not coalesce(is_duplicate,false)),
    'promotions',(select count(*) from public.promotions p where p.client_id=any(ids) and p.status='completed' and p.approved_at is not null
      and p.closed_at is not null and timezone('Europe/Minsk',p.closed_at)::date between start_day and least(today,end_day-1))
  ) into activity;

  return jsonb_build_object('version','client.year.story.1','client_id',p_client_id,'name',coalesce(client_label,card.name),
    'manager',card.manager_name,'year',p_year,'source_at',source_at,'through',current_through,'today',today,
    'partial_scope',partial_scope,'card_count',cardinality(ids),'sales',stats,'activity',activity);
end $$;
revoke all on function public.crm_client_year_story_v1(uuid,integer) from public,anon;
grant execute on function public.crm_client_year_story_v1(uuid,integer) to authenticated;
