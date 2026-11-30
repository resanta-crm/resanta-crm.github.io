-- Shelf selections are individual observations. An omitted SKU leaves the
-- last observed status of that SKU in place for the current evidence window.
create function crm_private.task_outlet_shelf_signals_v7(p_client uuid,p_route public.route_plans)
returns table(sku text,product text,present boolean,rotation_reason text,checked_on date)
language sql stable set search_path='' as $$
 with point as (
  select crm_private.task_shelf_point_v6(p_client,p_route) as point_key,
   coalesce(p_route.physical_point_id,(crm_private.shelf_point_history_link_v1(p_client,p_route)).point_id) as point_id,
   least(p_route.visit_date,(now() at time zone 'Europe/Minsk')::date) as as_of
 ), scans as materialized (
  select s.id,s.items,s.transcript,s.created_at,(s.created_at at time zone 'Europe/Minsk')::date as checked_on
  from public.crm_shelf_scans_v4 s join public.route_plans r on r.id=s.route_id cross join point p
  where r.visit_date<=p_route.visit_date
    and s.created_at >= ((p.as_of-90)::timestamp at time zone 'Europe/Minsk') and s.created_at<=now()
    and (s.client_id=p_client or (s.physical_point_id=p.point_id and public.crm_tasks_access_v4(s.client_id,s.manager_name)))
    and crm_private.task_shelf_point_v6(s.client_id,r)=p.point_key
 ), explicit_empty as (
  select s.created_at,s.id from scans s
  where s.items='[]'::jsonb and s.transcript='Подтверждаю: наших товаров на полке нет'
  order by s.created_at desc,s.id desc limit 1
 ), item_facts as (
  select s.created_at,s.id,s.checked_on,nullif(btrim(item->>'sku'),'') as sku,item->>'product' as product,
   item->>'status' as status,
   case when item->>'shelf_qty' ~ '^[0-9]+([.]0+)?$' then (item->>'shelf_qty')::numeric end as shelf_qty,
   case when item->>'reserve_qty' ~ '^[0-9]+([.]0+)?$' then (item->>'reserve_qty')::numeric end as reserve_qty
  from scans s
  cross join lateral jsonb_array_elements(s.items) item
  where not exists(select 1 from explicit_empty e where (s.created_at,s.id)<=(e.created_at,e.id))
 ), observations as (
  select f.*,
   case
    when f.shelf_qty>0 or f.reserve_qty>0 or f.status in('in_stock','slow_moving') then true
    when f.status='not_in_stock' or (f.status is null and f.shelf_qty=0) then false
   end as present
  from item_facts f where f.sku is not null
 ), changes as (
  select o.*, o.present is distinct from lag(o.present) over w
    or o.shelf_qty is distinct from lag(o.shelf_qty) over w
    or o.reserve_qty is distinct from lag(o.reserve_qty) over w as changed
  from observations o where o.present is not null
  window w as (partition by o.sku order by o.created_at,o.id)
 ), recent as (
  select c.*,max(c.checked_on) filter(where c.changed) over(
   partition by c.sku order by c.created_at,c.id rows between unbounded preceding and current row
  ) as unchanged_since
  from changes c
 ), current_items as (
  select distinct on(r.sku) r.* from recent r
  order by r.sku,r.created_at desc,r.id desc
 )
 select i.sku,i.product,i.present,
  case when i.present and i.status='slow_moving' then 'marked_slow'
   when i.present and i.shelf_qty>0 and i.checked_on-i.unchanged_since>=60 then 'stable_count'
  end,i.checked_on
 from current_items i
$$;
revoke all on function crm_private.task_outlet_shelf_signals_v7(uuid,public.route_plans) from public,anon,authenticated;

create or replace function crm_private.task_outlet_on_shelf_v6(p_client uuid,p_route public.route_plans)
returns text[] language sql stable set search_path='' as $$
 select coalesce(array_agg(i.sku order by i.sku),'{}'::text[])
 from crm_private.task_outlet_shelf_signals_v7(p_client,p_route) i where i.present
$$;

create function crm_private.task_outlet_rotation_v7(p_client uuid,p_route public.route_plans)
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(i)-'present' order by (i.rotation_reason='marked_slow') desc,i.checked_on desc,i.sku),'[]'::jsonb)
 from crm_private.task_outlet_shelf_signals_v7(p_client,p_route) i where i.rotation_reason is not null
$$;
revoke all on function crm_private.task_outlet_rotation_v7(uuid,public.route_plans) from public,anon,authenticated;

create or replace function public.crm_task_outlet_rules_v6(p_route uuid,p_client uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.route_plans; c public.clients; clearance jsonb; shelf_skus jsonb; rotation jsonb;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 if r.is_network_point or r.network_point_id is not null then raise exception 'TASK_ROUTE_REQUIRED'; end if;
 select * into c from public.clients where id=p_client;
 if c.client_status='Потенциальный' then
  select coalesce(jsonb_agg(to_jsonb(x) order by x.sku),'[]'::jsonb) into clearance
  from (select m.article sku,min(m.nomenclature) product,min(p.category) category,min(p.subgroup) subgroup
        from public.markdown_items m left join public.price_list p on p.sku=m.article
        where m.status='active' and m.is_active and m.review_status='priced' and m.final_price>0 and m.quantity>0
          and nullif(m.article,'') is not null group by m.article) x;
 end if;
 select coalesce(jsonb_agg(i.sku order by i.sku) filter(where i.present),'[]'::jsonb),
        coalesce(jsonb_agg(to_jsonb(i)-'present' order by (i.rotation_reason='marked_slow') desc,i.checked_on desc,i.sku)
          filter(where i.rotation_reason is not null and c.client_status='Рабочий'),'[]'::jsonb)
 into shelf_skus,rotation from crm_private.task_outlet_shelf_signals_v7(p_client,r) i;
 return jsonb_build_object('on_shelf',shelf_skus,'rotation',rotation,
  'history',case when c.client_status='Рабочий' then
    (select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from crm_private.task_outlet_purchase_v6(p_client,r) x) else '[]'::jsonb end,
  'markdown',coalesce(clearance,'[]'::jsonb));
end $$;

CREATE OR REPLACE FUNCTION public.crm_shelf_visit_context_v6(p_client uuid, p_route uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.route_plans; history jsonb; previous jsonb; saved jsonb; point_address text; linked_history_id uuid; legal_history boolean; monthly public.crm_shelf_scans_v4; outlet_skus integer;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 linked_history_id:=(crm_private.shelf_point_history_link_v1(p_client,r)).history_client_id;
 if coalesce(r.is_network_point,false) or r.network_point_id is not null then
   return jsonb_build_object('eligible',false);
 end if;
 with linked as (
   select p_client as id
   union
   select linked_history_id where linked_history_id is not null
   union
   select member.client_id from public.client360_entity_clients_v1 source
   join public.client360_entity_clients_v1 member using(entity_id)
   where source.client_id=p_client and public.crm_tasks_access_v4(member.client_id,r.manager_name)
 ), shipped as (
   select btrim(p.sku) sku, max(p.month) last_month, bool_or(p.client_id<>p_client) from_legal,
     (array_agg(nullif(btrim(p.product),'') order by p.month desc,p.product) filter (where nullif(btrim(p.product),'') is not null))[1] product
   from linked l join public.purchase_history p on p.client_id=l.id
   where p.month<=r.visit_date and p.qty>0 and nullif(btrim(p.sku),'') is not null
   group by btrim(p.sku)
 )
 select coalesce(jsonb_agg(to_jsonb(s)-'from_legal' order by s.last_month desc,s.sku),'[]'::jsonb),
   coalesce(bool_or(s.from_legal),false) into history,legal_history from shipped s;

 select jsonb_build_object('items',s.items,'at',s.created_at,'note',s.merchandising_note) into saved
 from public.crm_shelf_scans_v4 s where s.client_id=p_client and s.route_id=p_route
 order by s.created_at desc,s.id desc limit 1;

 if r.physical_point_id is not null then
   select p.address into point_address from public.route_physical_points p where p.id=r.physical_point_id;
   select jsonb_build_object('items',s.items,'at',s.created_at) into previous
   from public.crm_shelf_scans_v4 s join public.route_plans past on past.id=s.route_id
   where (s.client_id in(p_client,linked_history_id) and s.physical_point_id=r.physical_point_id
       or (s.client_id=p_client and s.physical_point_id is null and linked_history_id is not null
           and (crm_private.shelf_point_history_link_v1(p_client,past)).point_id=r.physical_point_id))
     and past.visit_date<r.visit_date
     and public.crm_tasks_access_v4(s.client_id,s.manager_name)
   order by past.visit_date desc,s.created_at desc,s.id desc limit 1;
 end if;
 monthly:=crm_private.task_monthly_scan_v6(p_client,r);
 select sku_count into outlet_skus from public.clients where id=p_client;
 return jsonb_build_object('eligible',true,'rotation',case when exists(
   select 1 from public.clients c where c.id=p_client and c.client_status='Рабочий')
   then crm_private.task_outlet_rotation_v7(p_client,r) else '[]'::jsonb end,'excel_enabled',greatest(coalesce(outlet_skus,0),jsonb_array_length(history))>=100,'month_due',monthly.id is null,
  'monthly_at',monthly.created_at,
  'monthly_items',case when monthly.id is not null and public.crm_tasks_access_v4(monthly.client_id,monthly.manager_name)
                       then monthly.items else '[]'::jsonb end,'address',coalesce(nullif(btrim(point_address),''),r.address),'items',history,'legal_history',legal_history,'previous',previous,'saved',saved);
end $function$;

