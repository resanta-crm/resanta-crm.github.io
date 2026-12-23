-- Recover a deleted-card link only when its exact name is also present on the confirmed current card.
-- Other orphan aliases require reconciliation before customer-facing comparisons.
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
    where source='sales' and status='ok' and report_period ~ '^[0-9]{4}-[0-9]{2}$' and source_message_at is not null;
  -- The source report is month-to-date even when its report_date is the last day of the month.
  current_through:=least(today,end_day-1,coalesce(source_day,start_day-1),coalesce((source_month+interval '1 month - 1 day')::date,start_day-1));
  if source_month is null then current_through:=start_day-1; end if;

  with active_clients as materialized (
    select c.id,c.name,c.code from public.clients c where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
  ), active_names as materialized (
    select c.id,c.name raw from active_clients c
    union all select c.id,a.alias_name from active_clients c join public.client_aliases a on a.client_id=c.id
    union all select c.id,e.name from public.client360_entities_v1 e
      join public.client360_entity_clients_v1 l on l.entity_id=e.id join active_clients c on c.id=l.client_id
  ), exact_names as materialized (
    select k,bool_or(id=any(ids)) chosen,bool_and(id=any(ids)) exclusive
    from (select id,public.crm_client_key(raw) k from active_names) n where k<>'' group by k
  ), legal_names as materialized (
    select k,bool_or(id=any(ids)) chosen,bool_and(id=any(ids)) exclusive
    from (select id,crm_private.year_story_legal_name_v1(raw) k from active_names) n where k<>'' group by k
  ), confirmed_codes as materialized (
    select v.source_name,min(c.id::text)::uuid id
    from (values ('Чашники Продмаркет ООО','00-00000101'),('Свиптрейд ООО','00-00000036'),
      ('Нарэк-торг ��ТЧП','00-00000098')) v(source_name,code)
    join active_clients c on btrim(c.code)=v.code and (crm_private.year_story_legal_name_v1(c.name)=crm_private.year_story_legal_name_v1(v.source_name)
      or (v.code='00-00000098' and crm_private.year_story_legal_name_v1(c.name)='нарэк торг утчп')) group by v.source_name having count(*)=1
  ), source_sales as materialized (
    select h.*,(h.client_id is not null and c.id is null) orphan from public.purchase_history h
    left join public.clients c on c.id=h.client_id
    where h.month>=make_date(p_year-1,1,1) and h.month<end_day
      and public.crm_client_exact_key_v236204(h.client_name)<>'итого'
  ), source_names as materialized (
    select h.client_name,public.crm_client_key(h.client_name) exact_key,
      crm_private.year_story_legal_name_v1(h.client_name) legal_key
    from (select distinct client_name from source_sales where client_id is null or orphan) h
  ), matched_names as materialized (
    select n.client_name,
      case when c.id is not null then c.id=any(ids) or coalesce(l.chosen,false)
           else coalesce(e.chosen,l.chosen,false) end chosen,
      case when c.id is not null then c.id=any(ids) else coalesce(e.exclusive,l.exclusive,false) end exclusive
    from source_names n left join exact_names e on e.k=n.exact_key
    left join legal_names l on l.k=n.legal_key left join confirmed_codes c on c.source_name=n.client_name
  ), orphan_names as materialized (
    select n.client_name,coalesce(e.chosen,false) chosen,
      coalesce(e.exclusive,false) and exists(select from source_sales h where h.client_id=any(ids) and h.client_name=n.client_name) exclusive
    from source_names n left join exact_names e on e.k=n.exact_key
    where exists(select from source_sales h where h.orphan and h.client_name=n.client_name)
  ), all_sales as materialized (
    select h.*,case when h.orphan then o.exclusive else n.exclusive end exclusive,
      case when h.orphan then o.chosen else n.chosen end chosen,
      h.orphan and coalesce(o.exclusive,false) recovered_orphan from source_sales h
      left join matched_names n on n.client_name=h.client_name and h.client_id is null
      left join orphan_names o on o.client_name=h.client_name and h.orphan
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
  ), catalog_names as materialized (
    select lower(btrim(product)) k,min(btrim(sku)) sku from public.price_list
    where nullif(btrim(product),'') is not null and nullif(btrim(sku),'') is not null
    group by 1 having count(distinct btrim(sku))=1
  ), catalog_sku_names as materialized (
    select btrim(sku) sku,min(product) product from public.price_list where nullif(btrim(sku),'') is not null
    group by 1 having count(distinct product)=1
  ), raw_history as materialized (
    select h.month,coalesce(h.qty,0) qty,coalesce(h.revenue,0) revenue,
      coalesce(nullif(btrim(h.sku),''),case when btrim(h.product) ~ '^[0-9]+(/[0-9]+)+$' then btrim(h.product) end,n.sku) sku,
      nullif(btrim(h.product),'') product,nullif(btrim(h.category),'') category,h.recovered_orphan
    from all_sales h left join catalog_names n on n.k=lower(btrim(h.product))
    where h.client_id=any(ids) or ((h.client_id is null or h.orphan) and h.exclusive)
  ), history as materialized (
    select h.month,h.qty,h.revenue,h.sku,
      case when h.product is null or h.product ~ '^[0-9]+(/[0-9]+)+$' then coalesce(p.product,h.product) else h.product end product,
      h.category,h.recovered_orphan from raw_history h left join catalog_sku_names p on p.sku=h.sku
  ), cur as materialized (
    select * from history where month in(select month from coverage where available)
  ), prior as materialized (
    select * from history where month>=make_date(p_year-1,1,1) and month<start_day
  ), legacy as materialized (
    -- This independent snapshot was imported on 6 July 2026 for January–June and all of 2025.
    select client_id,sum(qty_2026) qty_2026,sum(rev_2026) rev_2026,sum(qty_2025) qty_2025,sum(rev_2025) rev_2025
    from public.client_purchases where client_id=any(ids) and timezone('Europe/Minsk',updated_at)::date=date '2026-07-06'
    group by client_id
  ), reconciliation as materialized (
    select (p_year=2026 and current_through>=date '2026-06-30'
      and exists(select from legacy where coalesce(qty_2026,0)<>0 or coalesce(rev_2026,0)<>0)
      and not exists(select from legacy where (coalesce(qty_2026,0)<>0 or coalesce(rev_2026,0)<>0) and (
        (coalesce(qty_2026,0)=coalesce((select sum(qty) from cur where month<'2026-07-01'),0)
        and abs(coalesce(rev_2026,0)-coalesce((select sum(revenue) from cur where month<'2026-07-01'),0))<0.05)
        or (coalesce(qty_2026,0)=coalesce((select sum(qty) from cur where month<'2026-07-01' and not recovered_orphan),0)
        and abs(coalesce(rev_2026,0)-coalesce((select sum(revenue) from cur where month<'2026-07-01' and not recovered_orphan),0))<0.05)))) legacy_mismatch,
      (p_year=2026 and exists(select from legacy where coalesce(qty_2025,0)<>0 or coalesce(rev_2025,0)<>0)
      and not exists(select from legacy where (coalesce(qty_2025,0)<>0 or coalesce(rev_2025,0)<>0) and (
        (coalesce(qty_2025,0)=coalesce((select sum(qty) from prior),0)
        and abs(coalesce(rev_2025,0)-coalesce((select sum(revenue) from prior),0))<0.05)
        or (coalesce(qty_2025,0)=coalesce((select sum(qty) from prior where not recovered_orphan),0)
        and abs(coalesce(rev_2025,0)-coalesce((select sum(revenue) from prior where not recovered_orphan),0))<0.05)))) prior_legacy_mismatch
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
    'gross_qty',(select coalesce(sum(qty) filter(where qty>0),0) from cur),
    'current_rows',(select count(*) from cur),
    'recovered_orphan_rows',(select count(*) from cur where recovered_orphan),
    'prior_rows',(select count(*) from prior),
    'legacy_mismatch',(select legacy_mismatch from reconciliation),
    'prior_legacy_mismatch',(select prior_legacy_mismatch from reconciliation),
    'purchase_months',(select count(distinct month) from cur where qty>0),
    'known_sku',(select count(*) from sku_now),
    'prior_known_sku',(select count(*) from sku_previous),
    'sku_without_code',(select count(*) from cur where sku is null and qty>0),
    'prior_sku_without_code',(select count(*) from prior where sku is null and qty>0),
    'new_known_sku',case when (select count(*) from covered_months where month>=make_date(p_year-1,1,1) and month<start_day)=12
        and exists(select from prior where qty>0) and not exists(select from prior where qty>0 and sku is null)
        and not (select prior_legacy_mismatch from reconciliation) then (select count(*) from sku_now a where not exists(select from sku_previous b where b.sku=a.sku)) end,
    'categories',(select coalesce(jsonb_agg(to_jsonb(x) order by qty desc,name),'[]') from category_qty x),
    'brands',(select coalesce(jsonb_agg(to_jsonb(x) order by qty desc,name),'[]') from brand_qty x),
    'products',(select coalesce(jsonb_agg(to_jsonb(x) order by qty desc,sku),'[]') from (select * from sku_now where product is not null and product !~ '^[0-9]+(/[0-9]+)+$' order by qty desc,sku limit 5) x),
    'ambiguous_rows',(select count(*) from all_sales where (client_id is null or orphan) and chosen and not exclusive and month>=start_day and month<=current_through),
    'prior_ambiguous_rows',(select count(*) from all_sales where (client_id is null or orphan) and chosen and not exclusive and month<start_day)
  ) into stats;

  -- A greeting is still available when a client has insufficient or inconsistent data.
  -- Guard the actual payload as well as the current UI so old cached clients fail safely.
  stats:=stats||jsonb_build_object('quality_reason',case
    when partial_scope then 'scope'
    when (stats->>'ambiguous_rows')::int>0 then 'ambiguous'
    when (stats->>'legacy_mismatch')::boolean then 'historical_mismatch'
    when (stats->>'available_months')::int < greatest(0,extract(month from current_through)::int)
      and current_through>=start_day then 'missing_month'
    when (stats->>'current_rows')::int=0 then 'no_history'
    when coalesce((stats->>'total_qty')::numeric,0)<=0 then 'nonpositive'
    else 'verified' end);
  if stats->>'quality_reason'<>'verified' then
    stats:=stats||jsonb_build_object('total_qty',null,'total_revenue',null,'known_sku',null,
      'new_known_sku',null,'categories','[]'::jsonb,'brands','[]'::jsonb,'products','[]'::jsonb);
  end if;
  if partial_scope or (stats->>'prior_legacy_mismatch')::boolean or (stats->>'prior_ambiguous_rows')::int>0
    or (stats->>'prior_rows')::int=0 then
    stats:=stats||jsonb_build_object('prior_verified',false,'new_known_sku',null,'months',
      (select jsonb_agg(m||jsonb_build_object('comparable',false,'prior_qty',null,'prior_revenue',null) order by m->>'month')
       from jsonb_array_elements(stats->'months') m));
  else
    stats:=stats||jsonb_build_object('prior_verified',true);
  end if;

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

  if stats->>'quality_reason'='verified' and not partial_scope and v_entity_id is null then
    if btrim(card.code)='00-00000101' and crm_private.year_story_legal_name_v1(card.name)='чашники продмаркет' then
      client_label:='Чашники Продмаркет ООО';
    elsif btrim(card.code)='00-00000036' and crm_private.year_story_legal_name_v1(card.name)='свиптрейд' then
      client_label:='Свиптрейд ООО';
    end if;
  end if;
  return jsonb_build_object('version','client.year.story.1','client_id',p_client_id,'name',coalesce(client_label,card.name),
    'manager',card.manager_name,'year',p_year,'source_at',source_at,'through',current_through,'today',today,
    'partial_scope',partial_scope,'card_count',cardinality(ids),'sales',stats,'activity',activity);
end $$;
revoke all on function public.crm_client_year_story_v1(uuid,integer) from public,anon;
grant execute on function public.crm_client_year_story_v1(uuid,integer) to authenticated;
