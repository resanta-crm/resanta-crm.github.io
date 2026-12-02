begin;
do $$
declare
 client_id uuid:=gen_random_uuid();
 historical uuid:=gen_random_uuid();
 before_due uuid:=gen_random_uuid();
 on_due uuid:=gen_random_uuid();
 next_visit uuid:=gen_random_uuid();
 other_point uuid:=gen_random_uuid();
 first_scan uuid:=gen_random_uuid();
 current_scan uuid:=gen_random_uuid();
 boss_id uuid;
 task_id uuid;
 stamp date:=(now() at time zone 'Europe/Minsk')::date;
 prior_save timestamptz:=((stamp-interval '2 months')::date::timestamp at time zone 'Europe/Minsk');
 due_day date:=crm_private.task_shelf_next_due_v8(prior_save);
 expected_next date:=(stamp+interval '2 months')::date;
 r public.route_plans;
 result jsonb;
 known_sku text:='fixture-classified-'||client_id;
 unknown_sku text:='fixture-unclassified-'||client_id;
begin
 if crm_private.task_shelf_next_due_v8(timestamptz '2026-12-31 23:50+03')<>date '2027-02-28'
   or crm_private.task_shelf_next_due_v8(timestamptz '2026-11-30 00:01+03')<>date '2027-01-30' then
  raise exception 'CALENDAR_MONTH_BOUNDARIES';
 end if;
 select id into strict boss_id from public.users where role='boss' and region='Витебск' order by id limit 1;
 perform set_config('request.jwt.claims',json_build_object('sub',boss_id,'role','authenticated')::text,true);
 insert into public.clients(id,name,region,manager_name,client_status)
 values(client_id,'Двухмесячная сверка '||client_id,'Витебск','Руднев','Рабочий');
 insert into public.route_plans(id,client_id,client_name,manager_name,visit_date,region,address,approved,review_status)
 values
  (historical,client_id,'Проверка полки','Руднев',(prior_save at time zone 'Europe/Minsk')::date,'Витебск','Первая ТТ '||client_id,true,'approved'),
  (before_due,client_id,'Проверка полки','Руднев',due_day-1,'Витебск','Первая ТТ '||client_id,true,'approved'),
  (on_due,client_id,'Проверка полки','Руднев',stamp,'Витебск','Первая ТТ '||client_id,true,'approved'),
  (next_visit,client_id,'Проверка полки','Руднев',stamp+10,'Витебск','Первая ТТ '||client_id,true,'approved'),
  (other_point,client_id,'Проверка полки','Руднев',stamp,'Витебск','Вторая ТТ '||client_id,true,'approved');
 insert into public.crm_shelf_scans_v4(id,client_id,route_id,manager_name,created_by,transcript,items,created_at)
 values(first_scan,client_id,historical,'Руднев',boss_id,'','[{"sku":"67/3/16","status":"in_stock","shelf_qty":3}]',prior_save);
 insert into crm_private.sales_price_workbook_v1(sku,product,group_code,category,subgroup_code,subgroup)
 values(known_sku,'Стабилизатор по прайсу','63','Стабилизаторы, ЛАТРы','63/6','Релейные и инверторные');
 insert into public.purchase_history(client_id,client_name,sku,month,qty,revenue,product,category,subgroup,manager_name)
 values(client_id,'Тест сверки',' '||known_sku||' ',date_trunc('month',stamp)::date,2,100,'Старое название','Прежняя группа',null,'Руднев'),
       (client_id,'Тест сверки',unknown_sku,date_trunc('month',stamp)::date,1,50,'Снятая с прайса позиция','Прежняя группа',null,'Руднев');
 select * into strict r from public.route_plans where id=before_due;
 if (crm_private.task_monthly_scan_v6(client_id,r)).id is distinct from first_scan then
  raise exception 'FRESH_BEFORE_DUE_DATE';
 end if;
 perform crm_private.task_shelf_plan_month_v6(r,client_id,gen_random_uuid());
 if exists(select 1 from public.crm_shelf_plans_v4 where route_id=before_due) then raise exception 'QUIET_VISIT_PLAN'; end if;
 select * into strict r from public.route_plans where id=on_due;
 if (crm_private.task_monthly_scan_v6(client_id,r)).id is not null then raise exception 'DUE_DATE_ACTIVE'; end if;
 result:=public.crm_shelf_visit_context_v6(client_id,on_due);
 if jsonb_array_length(result->'items')<>2 or not (result->'items' @> jsonb_build_array(
    jsonb_build_object('sku',known_sku,'product','Стабилизатор по прайсу','category','Стабилизаторы, ЛАТРы','subgroup','Релейные и инверторные'),
    jsonb_build_object('sku',unknown_sku,'product','Снятая с прайса позиция','category',null,'subgroup',null))) then
  raise exception 'SHELF_PRICE_GROUPS_MISSING';
 end if;
 if (result->>'shelf_due')::boolean is distinct from true or (result->>'next_due_on')::date is distinct from due_day then
  raise exception 'REMINDER_DUE';
 end if;
 insert into public.tasks(client_id,manager_name,text) values(client_id,'Руднев','Тест пересчёта') returning id into task_id;
 perform crm_private.task_shelf_plan_month_v6(r,client_id,task_id);
 if not exists(select 1 from public.crm_shelf_plans_v4 where route_id=on_due and scan_id is null) then
  raise exception 'MISSED_DUE_PLAN';
 end if;
 result:=public.crm_shelf_visit_save_v6(client_id,on_due,current_scan,'[{"sku":"67/3/16","status":"in_stock","shelf_qty":3}]');
 if (result->>'next_due_on')::date is distinct from expected_next then raise exception 'WRONG_NEXT_DUE'; end if;
 perform public.crm_shelf_visit_save_v6(client_id,on_due,current_scan,'[{"sku":"67/3/16","status":"in_stock","shelf_qty":3}]');
 if not exists(select 1 from public.crm_shelf_plans_v4 where route_id=on_due and scan_id=current_scan) then
  raise exception 'SAVED_PLAN_EVIDENCE_MISSING';
 end if;
 result:=public.crm_shelf_visit_context_v6(client_id,next_visit);
 if (result->>'shelf_due')::boolean is distinct from false or (result->>'next_due_on')::date is distinct from expected_next
    or result->'monthly_items'->0->>'sku' is distinct from '67/3/16' then raise exception 'NEXT_VISIT_STAYS_QUIET'; end if;
 begin
  perform public.crm_shelf_visit_save_v6(client_id,next_visit,gen_random_uuid(),'[{"sku":"67/3/16","status":"in_stock","shelf_qty":3}]');
  raise exception 'EARLY_SAVE_SUCCEEDED';
 exception when raise_exception then if sqlerrm<>'SHELF_MONTH_DONE' then raise; end if;
 end;
 if (public.crm_shelf_visit_context_v6(client_id,other_point)->>'shelf_due')::boolean is distinct from true then
  raise exception 'ANOTHER_OUTLET_NEEDS_ITS_OWN_SCAN';
 end if;
end $$;
rollback;
