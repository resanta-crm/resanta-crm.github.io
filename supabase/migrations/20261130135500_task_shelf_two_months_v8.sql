create function crm_private.task_shelf_next_due_v8(p_saved_at timestamptz)
returns date language sql immutable strict set search_path='' as $$
 select (((p_saved_at at time zone 'Europe/Minsk')::date)+interval '2 months')::date
$$;
revoke all on function crm_private.task_shelf_next_due_v8(timestamptz) from public,anon,authenticated;

create function crm_private.task_shelf_latest_scan_v8(p_client uuid,p_route public.route_plans,p_asof timestamptz default now())
returns public.crm_shelf_scans_v4 language sql stable set search_path='' as $$
 with point as (
  select crm_private.task_shelf_point_v6(p_client,p_route) scope_key,
   coalesce(p_route.physical_point_id,(crm_private.shelf_point_history_link_v1(p_client,p_route)).point_id) point_id
 )
 select s from public.crm_shelf_scans_v4 s join public.route_plans r on r.id=s.route_id cross join point p
 where s.created_at<=p_asof
   and (s.client_id=p_client or s.physical_point_id=p.point_id)
   and crm_private.task_shelf_point_v6(s.client_id,r)=p.scope_key
 order by s.created_at desc,s.id desc limit 1
$$;
revoke all on function crm_private.task_shelf_latest_scan_v8(uuid,public.route_plans,timestamptz) from public,anon,authenticated;

-- Keep the v6 signature for existing task/visit callers.
create or replace function crm_private.task_monthly_scan_v6(p_client uuid,p_route public.route_plans)
returns public.crm_shelf_scans_v4 language sql stable set search_path='' as $$
 select s from crm_private.task_shelf_latest_scan_v8(p_client,p_route) s
 where p_route.visit_date<crm_private.task_shelf_next_due_v8(s.created_at)
$$;

create or replace function crm_private.task_shelf_month_guard_v6()
returns trigger language plpgsql security definer set search_path='' as $$
declare r public.route_plans; existing public.crm_shelf_scans_v4;
begin
 select * into r from public.route_plans where id=new.route_id;
 if not found then return new; end if;
 new.physical_point_id:=coalesce(new.physical_point_id,(crm_private.shelf_point_history_link_v1(new.client_id,r)).point_id);
 r.physical_point_id:=coalesce(r.physical_point_id,new.physical_point_id);
 perform pg_advisory_xact_lock(hashtextextended('shelf-point:'||crm_private.task_shelf_point_v6(new.client_id,r),0));
 if exists(select 1 from public.crm_shelf_scans_v4 s where s.id=new.id and s.client_id=new.client_id and s.route_id=new.route_id) then
  return new;
 end if;
 existing:=crm_private.task_shelf_latest_scan_v8(new.client_id,r,clock_timestamp());
 if (new.created_at at time zone 'Europe/Minsk')::date<crm_private.task_shelf_next_due_v8(existing.created_at) then
  raise exception 'SHELF_MONTH_DONE';
 end if;
 return new;
end $$;

create or replace function crm_private.task_shelf_plan_month_v6(p_route public.route_plans,p_client uuid,p_task uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare scope_key text; point_id uuid; saved public.crm_shelf_scans_v4;
begin
 if p_route.id is null or coalesce(p_route.removed,false) or p_route.is_network_point or p_route.network_point_id is not null then return; end if;
 scope_key:=crm_private.task_shelf_point_v6(p_client,p_route);
 point_id:=coalesce(p_route.physical_point_id,(crm_private.shelf_point_history_link_v1(p_client,p_route)).point_id);
 perform pg_advisory_xact_lock(hashtextextended('shelf-point:'||scope_key,0));
 saved:=crm_private.task_monthly_scan_v6(p_client,p_route);
 if saved.id is not null then return; end if;
 if exists (
   select 1 from public.crm_shelf_plans_v4 s join public.route_plans r on s.route_id=r.id
   where s.route_day between (now() at time zone 'Europe/Minsk')::date and p_route.visit_date
     and s.scan_id is null and not coalesce(r.removed,false) and not coalesce(r.visited,false)
     and (s.client_id=p_client or r.physical_point_id=point_id)
     and crm_private.task_shelf_point_v6(s.client_id,r)=scope_key
 ) then return; end if;
 insert into public.crm_shelf_plans_v4(route_id,client_id,task_id,manager_name,route_day)
 values(p_route.id,p_client,p_task,p_route.manager_name,p_route.visit_date)
 on conflict(route_id,client_id) do nothing;
end $$;

create or replace function public.crm_shelf_plan_enroll_v4()
returns trigger language plpgsql security definer set search_path='' as $$
declare r public.route_plans;
begin
 if exists(select 1 from public.tasks t where t.id=new.task_id and t.criteria='Автоматическая сверка товарных групп и количеств с дневными реализациями 1С') then
  return new;
 end if;
 if new.route_id is not null and not crm_private.shelf_large_client_v6(new.client_id) then
  select * into r from public.route_plans where id=new.route_id;
  perform crm_private.task_shelf_plan_month_v6(r,new.client_id,new.task_id);
 end if;
 return new;
end $$;

create or replace function public.crm_shelf_plan_complete_v4()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.crm_shelf_plans_v4 s set scan_id=new.id
 from public.route_plans scan_route,public.route_plans planned_route
 where scan_route.id=new.route_id and planned_route.id=s.route_id and s.scan_id is null
   and (s.route_id=new.route_id and s.client_id=new.client_id or
        s.route_day between ((new.created_at at time zone 'Europe/Minsk')::date-interval '2 months')::date
                         and crm_private.task_shelf_next_due_v8(new.created_at)-1)
   and (s.client_id=new.client_id or (new.physical_point_id is not null and planned_route.physical_point_id=new.physical_point_id))
   and crm_private.task_shelf_point_v6(s.client_id,planned_route)=crm_private.task_shelf_point_v6(new.client_id,scan_route);
 return new;
end $$;

CREATE OR REPLACE FUNCTION public.crm_shelf_visit_context_v6(p_client uuid, p_route uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.route_plans; history jsonb; previous jsonb; saved jsonb; point_address text; linked_history_id uuid; legal_history boolean; latest public.crm_shelf_scans_v4; next_due date; shelf_due boolean; outlet_skus integer;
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
 latest:=crm_private.task_shelf_latest_scan_v8(p_client,r);
 next_due:=crm_private.task_shelf_next_due_v8(latest.created_at);
 shelf_due:=next_due is null or next_due<=(now() at time zone 'Europe/Minsk')::date;
 select sku_count into outlet_skus from public.clients where id=p_client;
 return jsonb_build_object('eligible',true,'rotation',case when exists(
   select 1 from public.clients c where c.id=p_client and c.client_status='Рабочий')
   then crm_private.task_outlet_rotation_v7(p_client,r) else '[]'::jsonb end,'excel_enabled',greatest(coalesce(outlet_skus,0),jsonb_array_length(history))>=100,'shelf_due',shelf_due,'next_due_on',next_due,'last_scan_at',latest.created_at,
  'month_due',shelf_due,'monthly_at',latest.created_at,
  'monthly_items',case when latest.id is not null and public.crm_tasks_access_v4(latest.client_id,latest.manager_name)
                       then latest.items else '[]'::jsonb end,'address',coalesce(nullif(btrim(point_address),''),r.address),'items',history,'legal_history',legal_history,'previous',previous,'saved',saved);
end $function$;


CREATE OR REPLACE FUNCTION public.crm_shelf_visit_save_v6(p_client uuid, p_route uuid, p_request uuid, p_items jsonb, p_transcript text DEFAULT ''::text, p_note text DEFAULT ''::text, p_photos jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.route_plans; item jsonb; resolved_sku text; outcome text; counts text; path text;
 seen text[]:='{}'; saved public.crm_shelf_scans_v4; storage_items jsonb:='[]'; ctx jsonb; product text;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 if coalesce(r.is_network_point,false) or r.network_point_id is not null then
   raise exception 'SHELF_EXCLUDED' using errcode='42501';
 end if;
 if p_request is null or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_typeof(p_photos) is distinct from 'array'
    or p_transcript is null or p_note is null then raise exception 'SHELF_INVALID'; end if;
 if jsonb_array_length(p_items)>3000 or jsonb_array_length(p_photos)>6 or length(p_transcript)>10000
    or length(p_note)>2000 or (jsonb_array_length(p_items)=0 and p_transcript<>'Подтверждаю: наших товаров на полке нет')
 then raise exception 'SHELF_INVALID'; end if;

 for item in select value from jsonb_array_elements(p_items) loop
   resolved_sku:=nullif(btrim(item->>'sku'),'');
   outcome:=item->>'status';
   if resolved_sku is null or resolved_sku=any(seen) or outcome is null
      or outcome not in ('in_stock','not_in_stock','previous_special_order','ordered_for_delivery','slow_moving','shipped_reported','not_in_warehouse') then
     raise exception 'SHELF_INVALID';
   end if;
   seen:=array_append(seen,resolved_sku);
   select min(p.product) into product from public.price_list p where p.sku=resolved_sku;
   if product is null then
     ctx:=coalesce(ctx,public.crm_shelf_visit_context_v6(p_client,p_route));
     select x->>'product' into product from jsonb_array_elements(ctx->'items') x where x->>'sku'=resolved_sku;
     if not found then raise exception 'SHELF_UNKNOWN_SKU'; end if;
   end if;
   for counts in select val from (values (item->>'shelf_qty'),(item->>'reserve_qty')) v(val) where val is not null loop
     if counts !~ '^[0-9]{1,6}$' or counts::numeric>100000 then raise exception 'SHELF_QUANTITY'; end if;
   end loop;
   if (outcome='in_stock' and (item->>'shelf_qty')::numeric<=0)
      or (outcome='not_in_stock' and (item->>'shelf_qty')::numeric is distinct from 0) then
     raise exception 'SHELF_QUANTITY';
   end if;
   storage_items:=storage_items||jsonb_build_array(jsonb_build_object('sku',resolved_sku,'product',coalesce(product,resolved_sku),
     'status',outcome,'shelf_qty',(item->>'shelf_qty')::numeric,'reserve_qty',(item->>'reserve_qty')::numeric));
 end loop;

 for path in select jsonb_array_elements_text(p_photos) loop
   if not starts_with(path,auth.uid()::text||'/'||p_client::text||'/') or not exists(
      select 1 from storage.objects where bucket_id='crm-shelf-v4' and name=path
   ) then raise exception 'SHELF_PHOTO_SCOPE'; end if;
 end loop;
 insert into public.crm_shelf_scans_v4(id,client_id,route_id,physical_point_id,created_by,manager_name,transcript,items,merchandising_note,photo_paths)
 values(p_request,p_client,p_route,r.physical_point_id,auth.uid(),r.manager_name,p_transcript,storage_items,p_note,p_photos)
 on conflict(id) do nothing returning * into saved;
 if not found then
   select * into saved from public.crm_shelf_scans_v4 where id=p_request and client_id=p_client and route_id=p_route
      and created_by=auth.uid() and transcript=p_transcript and items=storage_items
      and merchandising_note=p_note and photo_paths=p_photos;
   if not found then raise exception 'SHELF_REQUEST_CONFLICT'; end if;
 end if;
 return jsonb_build_object('saved',true,'id',saved.id,'at',saved.created_at,'next_due_on',crm_private.task_shelf_next_due_v8(saved.created_at),'items',saved.items,'note',saved.merchandising_note);
end $function$;
