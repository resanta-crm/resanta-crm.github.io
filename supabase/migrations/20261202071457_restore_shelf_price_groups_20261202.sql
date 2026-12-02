-- Classify historical shelf articles with the same workbook as Sales.
-- Keep the physical-point scope and two-calendar-month scan rules.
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
 select coalesce(jsonb_agg((to_jsonb(s)-'from_legal')||jsonb_build_object(
   'product',coalesce(nullif(btrim(p.product),''),s.product,s.sku),
   'category',nullif(btrim(p.category),''),'subgroup',nullif(btrim(p.subgroup),''))
   order by s.last_month desc,s.sku),'[]'::jsonb),
   coalesce(bool_or(s.from_legal),false)
 into history,legal_history
 from shipped s
 left join crm_private.sales_price_workbook_v1 p on p.sku=s.sku;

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
