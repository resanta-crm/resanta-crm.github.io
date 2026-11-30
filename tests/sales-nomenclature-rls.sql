-- Verify period, price, customer and quantity parity. Fixture rows are rolled back.
begin;
create temp table sales_sku_fixture(own_client uuid,other_client uuid,sku text,second_sku text,empty_sku text);
insert into sales_sku_fixture values(gen_random_uuid(),gen_random_uuid(),'fixture-nomenclature-1','fixture-nomenclature-2','fixture-nomenclature-empty');
insert into public.clients(id,name,region,manager_name)
select own_client,'Тест прайса · свой клиент','Витебск','Руднев' from sales_sku_fixture
union all select other_client,'Тест прайса · чужой клиент','Витебск','Ачинович' from sales_sku_fixture;
insert into crm_private.sales_price_workbook_v1(sku,product,group_code,category,subgroup_code,subgroup)
select sku,'Актуальное название из прайса','TEST','Тестовая группа','TEST/1','Тестовая подгруппа' from sales_sku_fixture
union all select second_sku,'Вторая позиция','TEST','Тестовая группа','TEST/2','Другая подгруппа' from sales_sku_fixture
union all select empty_sku,'Без продаж','TEST','Тестовая группа','TEST/3','Без отгрузок' from sales_sku_fixture;
insert into public.purchase_history(client_id,client_name,category,subgroup,product,month,qty,revenue,manager_name,sku)
select c.id,c.name,'Устаревшая группа','Устаревшая подгруппа','Старое название из выгрузки',d.month,d.qty,d.revenue,null,f.sku
from sales_sku_fixture f cross join lateral
 (values(f.own_client,date '2026-10-01',15,150),(f.own_client,date '2026-10-01',-3,-30),
        (f.other_client,date '2026-10-01',20,200),(f.own_client,date '2025-10-01',7,70)) d(cid,month,qty,revenue)
 join public.clients c on c.id=d.cid;
grant select on sales_sku_fixture to authenticated;
select set_config('request.jwt.claims',(select json_build_object('sub',u.id,'role','authenticated')::text
 from public.users u join auth.users a on a.id=u.id where u.role='manager' and u.name='Руднев' and a.email_confirmed_at is not null limit 1),true);
set local role authenticated;
do $$
declare f sales_sku_fixture; c jsonb; r jsonb; s jsonb;
begin
 select * into f from sales_sku_fixture;
 c:=public.crm_sales_price_catalog_v1('Тестовая группа','Тестовая подгруппа','актуальное');
 if c->>'total'<>'1' or c->'items'->0->>'sku' is distinct from f.sku then raise exception 'PRICE_SEARCH'; end if;
 r:=public.crm_sales_nomenclature_v1('2026-10-01','2026-10-31','2025-10-01','2025-10-31',
   null,'Тестовая группа','Тестовая подгруппа',null,'','items');
 if r->'items'->0->>'label' is distinct from 'Актуальное название из прайса' or r->'summary'->>'qty'<>'12'
   or (r->'summary'->>'revenue')::numeric<>120 or r->'summary'->>'previous_qty'<>'7' then raise exception 'NET_PRICE_SKU: %',r;end if;
 r:=public.crm_sales_nomenclature_v1('2026-10-01','2026-10-31','2025-10-01','2025-10-31',
    null,null,null,f.sku,'','clients');
 if r->>'total'<>'1' or r->'items'->0->>'item_key' is distinct from f.own_client::text
  or r->'items'->0->>'qty'<>'12' then raise exception 'CUSTOMER_SCOPE: %',r;end if;
 s:=public.crm_sales_nomenclature_v1('2026-10-01','2026-10-15','2025-10-01','2025-10-31',null,null,null,f.sku);
 if s->'summary'->>'qty' is not null or s->'periods'->0->>'complete'<>'false'
   or s->'summary'->>'previous_qty'<>'7' then raise exception 'PARTIAL_AS_TOTAL';end if;
 s:=public.crm_sales_nomenclature_v1('2026-10-01','2026-10-31','2025-10-01','2025-10-31',null,null,null,f.empty_sku);
 if s->'summary'->>'qty'<>'0' or s->>'total'<>'0' then raise exception 'COVERED_ZERO';end if;
 begin
  perform public.crm_sales_nomenclature_v1('2026-10-01','2026-10-31','2025-10-01','2025-10-31',
   'Ачинович',null,null,f.sku);
  raise exception 'ACCESS_TO_OTHER_MANAGER';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims',(select json_build_object('sub',u.id,'role','authenticated')::text
 from public.users u join auth.users a on a.id=u.id where u.role='boss' and a.email_confirmed_at is not null
 order by (u.id='544fb1e2-ef70-44de-bc62-e0e1596a4bfc') desc,u.id limit 1),true);
set local role authenticated;
do $$
declare f sales_sku_fixture; r jsonb; c jsonb;
begin
 select * into f from sales_sku_fixture;
 r:=public.crm_sales_nomenclature_v1('2026-10-01','2026-10-31','2025-10-01','2025-10-31',null,null,null,f.sku,'','clients');
 if r->>'total'<>'2' or r->'summary'->>'qty'<>'32' then raise exception 'BRANCH_CUSTOMERS: %',r;end if;
 c:=public.crm_branch_sales_periods_v1('2026-09-01','2026-10-31','2025-09-01','2025-10-31',null);
 if jsonb_array_length(c->'periods'->0->'field_months')<>2 or c->'periods'->0->'field_months'->1->>'month'<>'2026-10'
 then raise exception 'BRANCH_MONTHS_DIFFER_FROM_SELECTION';end if;
end $$;
reset role;
select 'PASS: catalogue hierarchy, exact SKU, net units, client and manager scope, two periods, covered zero, and missing 1C slice' result;
rollback;
