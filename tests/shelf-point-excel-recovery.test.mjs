import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {PGlite}=await import(process.env.CRM_PGLITE_MODULE||'@electric-sql/pglite');
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('point history, same-visit supplements and early recounts are scoped and atomic',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`
   create schema auth;
   create schema crm_private;
   create schema storage;
   create role anon;
   create role authenticated;
   create role service_role;
   create function auth.uid() returns uuid language sql stable as $$
    select '00000000-0000-0000-0000-000000000001'::uuid
   $$;
   create table public.clients(id uuid primary key,name text,code text,client_status text,sku_count integer,
    is_archived boolean,to_delete boolean);
   create table public.route_physical_points(id uuid primary key,city text,address text,active boolean);
   create table public.route_physical_point_clients(point_id uuid,client_id uuid);
   create table public.client360_entity_clients_v1(client_id uuid,entity_id uuid);
   create table public.route_plans(id uuid primary key,client_id uuid,city text,address text,manager_name text,
    visit_date date,physical_point_id uuid,is_network_point boolean,network_point_id uuid);
   create table public.purchase_history(client_id uuid,client_name text,sku text,product text,month date,qty numeric);
   create table public.price_list(sku text,product text);
   create table crm_private.sales_price_workbook_v1(sku text,product text,category text,subgroup text);
   create table public.crm_shelf_scans_v4(id uuid primary key,client_id uuid,route_id uuid,physical_point_id uuid,
    created_by uuid,manager_name text,transcript text,items jsonb,merchandising_note text,photo_paths jsonb,
    created_at timestamptz not null default now());
   create table storage.objects(bucket_id text,name text);
   create function public.crm_client_exact_key_v236204(p_value text) returns text language sql immutable as $$
    select trim(regexp_replace(lower(coalesce(p_value,'')),'[^[:alnum:]]+',' ','g'))
   $$;
   create function public.crm_client_legal_key_v236374(p_value text) returns text language sql immutable as $$
    select split_part(public.crm_client_exact_key_v236204(p_value),' ',1)
   $$;
   create function public.crm_tasks_access_v4(p_client uuid,p_manager text) returns boolean language sql stable as $$
    select p_manager='Менеджер'
   $$;
   create function crm_private.shelf_route_v6(p_client uuid,p_route uuid) returns public.route_plans
    language plpgsql stable as $$
    declare r public.route_plans;
    begin
     select * into r from public.route_plans where id=p_route and client_id=p_client;
     if not found or not public.crm_tasks_access_v4(p_client,r.manager_name) then raise exception 'SHELF_SCOPE';end if;
     return r;
    end $$;
   create type crm_private.shelf_point_link as (point_id uuid,history_client_id uuid);
   create function crm_private.shelf_point_history_link_v1(p_client uuid,r public.route_plans)
    returns crm_private.shelf_point_link language sql stable as $$ select null::crm_private.shelf_point_link $$;
   create function crm_private.task_shelf_point_v6(p_client uuid,r public.route_plans) returns text
    language sql stable as $$ select coalesce(r.physical_point_id::text,p_client::text||':'||r.city||':'||r.address) $$;
   create function crm_private.task_shelf_next_due_v8(p_saved_at timestamptz) returns date
    language sql immutable strict as $$ select (((p_saved_at at time zone 'Europe/Minsk')::date)+interval '2 months')::date $$;
   create function crm_private.task_outlet_rotation_v7(p_client uuid,r public.route_plans) returns jsonb
    language sql stable as $$ select '[]'::jsonb $$;
   create function public.crm_shelf_price_catalog_v2(p_client uuid,p_route uuid,p_skus text[])
    returns table(sku text,product text) language sql stable as $$
    select w.sku,w.product from crm_private.sales_price_workbook_v1 w where w.sku=any(p_skus) $$;
  `);
  await db.exec(read('supabase/migrations/20261204062645_shelf_point_excel_recovery.sql'));
  const client='00000000-0000-0000-0000-000000000010', sibling='00000000-0000-0000-0000-000000000011';
  const point='00000000-0000-0000-0000-000000000020', otherPoint='00000000-0000-0000-0000-000000000021';
  const route='00000000-0000-0000-0000-000000000030', later='00000000-0000-0000-0000-000000000031';
  const prior='00000000-0000-0000-0000-000000000040', foreignPrior='00000000-0000-0000-0000-000000000041';
  const added='00000000-0000-0000-0000-000000000042', recovered='00000000-0000-0000-0000-000000000043';
  await db.exec(`
   insert into public.clients values
    ('${client}','Белтеплобриз (Мозырь, Гагарина 83)',null,'Рабочий',20,false,false),
    ('${sibling}','Белтеплобриз (Калинковичи, Первомайская 17)',null,'Рабочий',20,false,false);
   insert into public.route_physical_points values ('${point}','Мозырь','Гагарина 83',true),
    ('${otherPoint}','Калинковичи','Первомайская 17',true);
   insert into public.route_physical_point_clients values ('${point}','${client}'),('${otherPoint}','${sibling}');
   insert into public.route_plans values ('${route}','${client}','Мозырь','Гагарина 83','Менеджер',current_date-1,'${point}',false,null),
    ('${later}','${client}','Мозырь','Гагарина 83','Менеджер',current_date,'${point}',false,null);
   insert into public.purchase_history values
    ('${client}','Белтеплобриз ЧП','63/6/37','Без адреса',current_date-30,1),
    ('${client}','Белтеплобриз (Мозырь, Гагарина 83)','63/6/99','Отгрузка точки',current_date-30,1),
    ('${sibling}','Белтеплобриз (Калинковичи, Первомайская 17)','63/6/63','Товар другой точки',current_date-30,1);
   insert into crm_private.sales_price_workbook_v1 values ('74/2/1','Товар из Excel','Группа','Подгруппа');
   insert into public.crm_shelf_scans_v4(id,client_id,route_id,physical_point_id,created_by,manager_name,
      transcript,items,merchandising_note,photo_paths,created_at)
    values
    ('${prior}','${client}','${route}','${point}',auth.uid(),'Менеджер','',
     '[{"sku":"63/6/99","shelf_qty":1,"status":"in_stock"}]','ручная строка','[]',now()-interval '1 day'),
    ('${foreignPrior}','${sibling}','${route}','${otherPoint}',auth.uid(),'Менеджер','',
     '[{"sku":"63/6/63","shelf_qty":5,"status":"in_stock"}]','','[]',now());
   create trigger shelf_guard before insert on public.crm_shelf_scans_v4 for each row
    execute function crm_private.task_shelf_month_guard_v6();
  `);
  const one=async(sql,params)=> (await db.query(sql,params)).rows[0].value;
  const context=await one('select public.crm_shelf_visit_context_v6($1,$2) value',[client,route]);
  assert.equal(context.history_shared,true);
  assert.deepEqual(context.items.map(row=>row.sku),['63/6/99']);
  assert.equal(context.review_scan_id,prior);
  assert.equal(context.excel_enabled,true);
  assert.equal(context.saved.items.length,1);

  const items=JSON.stringify([{sku:'74/2/1',status:'in_stock',shelf_qty:2,reserve_qty:null}]);
  const save='select public.crm_shelf_visit_save_v9($1,$2,$3,$4::jsonb,\'\',\'\',\'[]\',$5) value';
  await assert.rejects(one(save,[client,route,added,items,foreignPrior]),/SHELF_REVIEW_STALE/);
  const result=await one(save,[client,route,added,items,prior]);
  assert.deepEqual(result.items.map(row=>row.sku),['63/6/99','74/2/1']);
  assert.equal(result.note,'ручная строка');
  assert.deepEqual(await one(save,[client,route,added,items,prior]),result);
  await assert.rejects(one(save,[client,later,recovered,items,prior]),/SHELF_REVIEW_STALE/);
  await assert.rejects(one(save,[client,later,recovered,items,null]),/SHELF_MONTH_DONE/);
  const recount=await one(save,[client,later,recovered,items,added]);
  assert.deepEqual(recount.items.map(row=>row.sku),['74/2/1']);
  const original=await one('select items value from public.crm_shelf_scans_v4 where id=$1',[prior]);
  assert.equal(original.length,1);
 } finally {
  await db.close();
 }
});
