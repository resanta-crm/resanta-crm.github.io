-- Run against the production schema inside a transaction. All fixture rows roll back.
begin;
do $$
declare
 c uuid:=gen_random_uuid();
 old_route uuid:=gen_random_uuid();
 middle_route uuid:=gen_random_uuid();
 last_route uuid:=gen_random_uuid();
 current_route uuid:=gen_random_uuid();
 other_route uuid:=gen_random_uuid();
 latest_scan uuid:=gen_random_uuid();
 boss_id uuid;
 stamp date:=(now() at time zone 'Europe/Minsk')::date;
 current_point public.route_plans;
 other_point public.route_plans;
 rules jsonb;
begin
 select id into strict boss_id from public.users where role='boss' and region='Витебск' order by id limit 1;
 perform set_config('request.jwt.claims',json_build_object('sub',boss_id,'role','authenticated')::text,true);
 insert into public.clients(id,name,region,manager_name,client_status)
 values(c,'Сверка ротации '||c,'Витебск','Руднев','Рабочий');
 insert into public.route_plans(id,client_id,client_name,manager_name,visit_date,region,address,approved,review_status)
 values
  (old_route,c,'Сверка ротации','Руднев',stamp-75,'Витебск','Первая ТТ '||c,true,'approved'),
  (middle_route,c,'Сверка ротации','Руднев',stamp-40,'Витебск','Первая ТТ '||c,true,'approved'),
  (last_route,c,'Сверка ротации','Руднев',stamp-5,'Витебск','Первая ТТ '||c,true,'approved'),
  (current_route,c,'Сверка ротации','Руднев',stamp,'Витебск','Первая ТТ '||c,true,'approved'),
  (other_route,c,'Сверка ротации','Руднев',stamp,'Витебск','Вторая ТТ '||c,true,'approved');
 insert into public.crm_shelf_scans_v4(id,client_id,route_id,manager_name,created_by,transcript,items,created_at)
 values
  (gen_random_uuid(),c,old_route,'Руднев',boss_id,'',
   '[{"sku":"67/3/16","status":"in_stock","shelf_qty":4}, {"sku":"67/3/22","status":"in_stock","shelf_qty":2},
     {"sku":"67/3/23","status":"in_stock","shelf_qty":5}, {"sku":"67/3/25","status":"in_stock","shelf_qty":2}]',
   (stamp-75)::timestamp at time zone 'Europe/Minsk'),
  (gen_random_uuid(),c,middle_route,'Руднев',boss_id,'',
   '[{"sku":"67/3/25","status":"in_stock","shelf_qty":1}]',(stamp-40)::timestamp at time zone 'Europe/Minsk'),
  (latest_scan,c,last_route,'Руднев',boss_id,'',
   '[{"sku":"67/3/16","status":"in_stock","shelf_qty":4},{"sku":"67/3/23","status":"not_in_stock","shelf_qty":0},
     {"sku":"67/3/24","status":"slow_moving"},{"sku":"67/3/25","status":"in_stock","shelf_qty":2}]',
   (stamp-5)::timestamp at time zone 'Europe/Minsk');
 select * into current_point from public.route_plans where id=current_route;
 select * into other_point from public.route_plans where id=other_route;
 rules:=public.crm_task_outlet_rules_v6(current_route,c);
 if not (rules->'on_shelf' ?& array['67/3/16','67/3/22','67/3/24','67/3/25'])
    or rules->'on_shelf' ? '67/3/23' or cardinality(crm_private.task_outlet_on_shelf_v6(c,other_point))<>0 then
  raise exception 'LAST_SEEN_PER_SKU_OR_OUTLET';
 end if;
 if jsonb_array_length(rules->'rotation')<>2
    or not (rules->'rotation' @> '[{"sku":"67/3/16","rotation_reason":"stable_count"},{"sku":"67/3/24","rotation_reason":"marked_slow"}]')
    or public.crm_shelf_visit_context_v6(c,current_route)->'rotation' is distinct from rules->'rotation' then
  raise exception 'ROTATION_REGRESSION: %',rules->'rotation';
 end if;
 update public.crm_shelf_scans_v4 set items='[]',transcript='Подтверждаю: наших товаров на полке нет' where id=latest_scan;
 if cardinality(crm_private.task_outlet_on_shelf_v6(c,current_point))<>0
    or jsonb_array_length(public.crm_task_outlet_rules_v6(current_route,c)->'rotation')<>0 then
  raise exception 'EXPLICIT_EMPTY_MUST_RESET_PRIOR_STOCK';
 end if;
end $$;
rollback;
