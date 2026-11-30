-- Exercise live policy and calculation functions. All fixture data is rolled back.
begin;
create temp table outlet_fixture(kind text,client_id uuid,route_id uuid,return_route uuid,task_id uuid);
insert into outlet_fixture values
  ('work',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),null),
  ('potential',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),null);
insert into public.clients(id,name,region,manager_name,role_type,client_status,sku_count)
select client_id,'Тест сверки '||kind,'Витебск','Руднев','AAA',
       case when kind='work' then 'Рабочий' else 'Потенциальный' end,
       case when kind='work' then 99 else 100 end
from outlet_fixture;
insert into public.route_plans(id,client_id,client_name,manager_name,visit_date,region,address,approved,review_status)
select case when n=0 then f.route_id else f.return_route end,f.client_id,'Тест сверки '||kind,'Руднев',
       case when f.kind='work' then (now() at time zone 'Europe/Minsk')::date
            else (date_trunc('month',now() at time zone 'Europe/Minsk')+interval '1 month')::date+n end,
       'Витебск','Тестовый адрес 100',true,'approved'
from outlet_fixture f cross join generate_series(0,1) n;
do $$begin
 if not exists (select 1 from public.users where role='boss' and region in ('Витебск','Все филиалы')) then raise exception 'FIXTURE_BOSS_REQUIRED'; end if;
 if not exists (select 1 from public.users where role='manager' and name='Руднев') then raise exception 'FIXTURE_MANAGER_REQUIRED'; end if;
 if crm_private.task_product_season_v6('Конвектор','Насосы','')<>'winter'
    or crm_private.task_product_season_v6('Насос фекальный','','')<>'summer'
    or crm_private.task_product_season_v6('Шуруповерт','Электроинструмент','')<>'all' then raise exception 'SEASON_POLICY'; end if;
end$$;
insert into public.purchase_history(client_id,client_name,sku,month,qty,revenue,product,category,subgroup,manager_name)
select f.client_id,'Тест сверки work',v.sku,(date_trunc('month',now() at time zone 'Europe/Minsk')-v.from_today)::date,
       v.qty,0,'Тестовая позиция','Тест','Тест','Руднев'
from outlet_fixture f cross join (values
 ('fixture-85',20,interval '1 month'),('fixture-85',-3,interval '0'),
 ('fixture-50',20,interval '1 month'),('fixture-50',-10,interval '0'),
 ('fixture-old',1,interval '6 months'),('fixture-return',-1,interval '0')
) v(sku,qty,from_today) where f.kind='work';
do $$
declare f outlet_fixture;r public.route_plans;t jsonb; fixture_run uuid;
begin
 select * into f from outlet_fixture where kind='work';
 select * into r from public.route_plans where id=f.route_id;
 if not exists(select 1 from crm_private.task_outlet_purchase_v6(f.client_id,r) where sku='fixture-85' and eligible and shipped=20 and returned=3 and kept_pct=85)
   or (select count(*) from crm_private.task_outlet_purchase_v6(f.client_id,r) where not eligible and sku in('fixture-50','fixture-old','fixture-return'))<>3 then
   raise exception 'RETURN_AND_AGE_POLICY'; end if;
 t:=crm_private.task_group_targets_v6('[{"sku":"67/3/16","qty":2},{"sku":"67/3/22","qty":3}]');
 if jsonb_array_length(t)<>1 or (t->0->>'qty')::numeric<>5 then raise exception 'DUPLICATED_GROUP_TARGET'; end if;
 insert into public.crm_daily_sales_runs_v4(branch,report_day,source_message_at,source_message_id,content_sha256,
   explicit_empty,total_qty,total_revenue,row_count,parser)
 values('Витебск',date '2000-01-30',timestamptz '2000-01-30 15:00+03','fixture-group',repeat('0',64),
   false,11,0,3,'fixture-group') returning id into fixture_run;
 insert into public.crm_daily_sales_rows_v4(run_id,line_no,client_name,legal_key,sku,product,qty,revenue) values
   (fixture_run,1,'Тест','fixture-group','67/3/22','Заменяющий артикул',3,0),
   (fixture_run,2,'Тест','fixture-group','67/3/22','Возврат по группе',-1,0),
   (fixture_run,3,'Тест','fixture-group','75/6/1','Другая группа',9,0);
 if crm_private.task_target_quantity_v6('fixture-group',t->0,date '2000-01-30')<>2
    or crm_private.task_target_quantity_v6('fixture-other',t->0,date '2000-01-30')<>0
    or crm_private.task_target_quantity_v6('fixture-group',t->0,date '2000-01-30',timestamptz '2000-01-30 14:59+03')<>0
    or crm_private.task_target_quantity_v6('fixture-group','{"sku":"67/3/16"}',date '2000-01-30')<>0
 then raise exception 'GROUP_OR_LEGACY_QUANTITY_POLICY'; end if;
end$$;
grant select,update on outlet_fixture to authenticated;
select set_config('request.jwt.claims',(select json_build_object('sub',id,'role','authenticated')::text
 from public.users where role='boss' and region in ('Витебск','Все филиалы') order by (region='Витебск') desc,id limit 1),true);
set local role authenticated;
do $$
declare f outlet_fixture; t jsonb;
begin
 for f in select * from outlet_fixture loop
  t:=public.crm_task_create_v5(f.route_id,f.client_id,
    case when f.kind='work' then '[{"sku":"67/3/16","qty":2}]'::jsonb else '[]'::jsonb end,
    'Проверить новый сценарий','Тест нового сценария','Согласовать результат в торговой точке',
    case when f.kind='work' then 'shipment' else 'profile' end);
  update outlet_fixture set task_id=(t->'task'->>'id')::uuid where kind=f.kind;
  if f.kind='work' then
   if not starts_with(t->'task'->>'basis','Маст-лист · ') then raise exception 'MASTER_LIST_REQUIRED'; end if;
   if not exists(select 1 from public.crm_task_contracts_v4 where task_id=(t->'task'->>'id')::uuid and targets->0->>'group_key'='prefix:67/3') then
    raise exception 'APPROVAL_MISSING_GROUP'; end if;
  elsif t->'task'->>'expected_result' not like '%Предложить товары из уценки%' then raise exception 'POTENTIAL_REGULATION'; end if;
 end loop;
end$$;
reset role;
select set_config('request.jwt.claims',(select json_build_object('sub',id,'role','authenticated')::text
 from public.users where role='manager' and name='Руднев' limit 1),true);
set local role authenticated;
do $$
declare f outlet_fixture; first_scan uuid:=gen_random_uuid(); ctx jsonb; second_ctx jsonb; result jsonb;
begin
 select * into f from outlet_fixture where kind='potential';
 ctx:=public.crm_shelf_visit_context_v6(f.client_id,f.route_id);
 if not ((ctx->>'excel_enabled')::boolean and (ctx->>'eligible')::boolean and (ctx->>'month_due')::boolean) then raise exception 'LARGE_CLIENT_EXCEL'; end if;
 if not exists(select 1 from public.crm_shelf_catalog_v1(f.client_id,f.route_id,array['67/3/16'])) then raise exception 'LARGE_CLIENT_LOOKUP'; end if;
 perform public.crm_shelf_visit_save_v6(f.client_id,f.route_id,first_scan,'[{"sku":"67/3/16","status":"in_stock","shelf_qty":3}]');
 perform public.crm_shelf_visit_save_v6(f.client_id,f.route_id,first_scan,'[{"sku":"67/3/16","status":"in_stock","shelf_qty":3}]');
 second_ctx:=public.crm_shelf_visit_context_v6(f.client_id,f.return_route);
 if (second_ctx->>'month_due')::boolean or second_ctx->'monthly_items'->0->>'sku' is distinct from '67/3/16'
 then raise exception 'REPEATED_MONTHLY_CHECK'; end if;
 if not ((public.crm_task_outlet_rules_v6(f.return_route,f.client_id)->'on_shelf') ? '67/3/16') then raise exception 'CURRENT_OUTLET_STOCK'; end if;
 begin
  perform public.crm_shelf_visit_save_v6(f.client_id,f.return_route,gen_random_uuid(),'[{"sku":"67/3/16","status":"in_stock","shelf_qty":3}]');
  raise exception 'REPEATED_MONTHLY_SAVE_ALLOWED';
 exception when raise_exception then if sqlerrm<>'SHELF_MONTH_DONE' then raise; end if;
 end;
 begin
  perform public.crm_shelf_save_v4(f.client_id,f.return_route,'[{"sku":"67/3/16","shelf_qty":3}]');
  raise exception 'LEGACY_MONTHLY_SAVE_ALLOWED';
 exception when raise_exception then if sqlerrm<>'SHELF_MONTH_DONE' then raise; end if;
 end;
 perform public.crm_task_profile_v5(f.task_id,'{"role_type":"C","assortment":"Климатическое оборудование","sku_count":100,"sku_our":1}');
 begin
  perform public.crm_task_complete_potential_v5(f.task_id,'Подтверждён профиль и предложены новинки','Согласовать предложение',current_date+45,true);
  raise exception 'MANAGER_CLOSED_POTENTIAL';
 exception when insufficient_privilege then null; end;
end$$;
reset role;
select set_config('request.jwt.claims',(select json_build_object('sub',id,'role','authenticated')::text
 from public.users where role='boss' and region in ('Витебск','Все филиалы') order by (region='Витебск') desc,id limit 1),true);
set local role authenticated;
do $$
declare f outlet_fixture; result jsonb;
begin
 select * into f from outlet_fixture where kind='potential';
 result:=public.crm_visit_review_save_v2(null,f.task_id,'Подтверждён профиль и предложены новинки','','Согласовали предложение',true,gen_random_uuid());
 if not coalesce((result->>'potential_closed')::boolean,false) then raise exception 'POTENTIAL_RPC_FAILED'; end if;
end $$;
reset role;
do $$begin
 if not exists(select 1 from public.tasks t join outlet_fixture f on t.id=f.task_id where f.kind='potential' and t.done) then
  raise exception 'POTENTIAL_NOT_COMPLETED'; end if;
end$$;
select 'PASS: return and recency, season, group/legacy evidence, approval, monthly shelf and Excel, potential completion' result;
rollback;
