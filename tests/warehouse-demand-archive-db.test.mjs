import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const {PGlite}=await import(process.env.CRM_PGLITE_MODULE||'@electric-sql/pglite');
const migrations=[
  '20261203080039_warehouse_channel_demand_v1.sql',
  '20261203103741_warehouse_price_groups_v1.sql',
  '20261204094217_warehouse_demand_archive_and_excel_attachments.sql',
];
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');

test('approved export archives only allocated units and retains customer and actor history',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create schema storage;
      create schema crm_private;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create table public.users(id uuid primary key,name text,email text,role text,access_scope text);
      create table public.clients(id uuid primary key,name text,tt_name text,city text,address text,
        manager_id uuid,manager_name text,is_archived boolean,to_delete boolean);
      create table public.price_list(id int primary key,sku text,product text,category text,subgroup text,uploaded_at timestamptz);
      create table public.triovist_chekhov_stock(snapshot_date date,sku text,product text,qty_stock numeric,box_qty numeric);
      create table public.stock_balances(report_date date,warehouse text,sku text,product text,qty_avail numeric);
      create table public.purchase_history(month date,sku text,revenue numeric);
      create table public.crm_import_status(source text,report_period text,source_message_at timestamptz,
        last_success_at timestamptz,last_check_at timestamptz,status text);
      create table storage.buckets(id text primary key,allowed_mime_types text[]);
      insert into storage.buckets values ('crm-support-v1',array['image/jpeg']);
      create function public.warehouse_control_abc_classes_v1(date) returns jsonb language sql as $$ select '{}'::jsonb $$;
      create function public.crm_control_sales_summary_v1(text) returns jsonb language sql as $$ select '{}'::jsonb $$;
      insert into public.users values
        ('${id(1)}','Руководитель','boss@fixture.test','boss','standard'),
        ('${id(2)}','Шкуран','shkyran_tg@resanta.ru','manager','standard'),
        ('${id(3)}','Руднев','rudnev_a@resanta.ru','manager','standard'),
        ('${id(4)}','21 век','tv@fixture.test','manager','triovist');
      insert into public.clients values
        ('${id(10)}','Магазин А',null,'Витебск','Адрес А',null,'Шкуран',false,false),
        ('${id(11)}','Магазин Б',null,'Витебск','Адрес Б','${id(3)}','Руднев',false,false);
      insert into public.price_list values
        (1,'72/19/4','Пылесос','Инструмент','Пылесосы',now()),
        (2,'71/1/1','Исключённая позиция','Расходники','Группа',now());
      insert into public.triovist_chekhov_stock values
        (timezone('Europe/Minsk',now())::date,'72/19/4','Пылесос',10,5),
        (timezone('Europe/Minsk',now())::date,'71/1/1','Исключённая позиция',10,1);
      insert into public.stock_balances values
        (timezone('Europe/Minsk',now())::date,'Витебск','72/19/4','Пылесос',0);
    `);
    for(const file of migrations)await db.exec(readFileSync(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
    const rows=async(sql,params=[]) => (await db.query(sql,params)).rows;
    const value=async(sql,params=[]) => (await rows(sql,params))[0].value;
    const actor=n=>value("select set_config('request.jwt.claim.sub',$1,false) as value",[id(n)]);
    const add=(channel,number,items,client=null)=>value(
      'select public.warehouse_demand_add_v2($1,$2,$3,$4) as value',
      [channel,id(number),JSON.stringify(items),client],
    );
    const loadOrder=()=>value('select public.warehouse_demand_order_v1() as value');
    const approve=current=>value('select public.warehouse_demand_approve_v1($1) as value',[current.fingerprint]);
    const exportOrder=order=>value('select public.warehouse_demand_export_order_v1($1) as value',[order.id]);
    const readArchive=channel=>value('select public.warehouse_demand_archive_v1($1) as value',[channel]);
    await db.exec('set role authenticated');

    await actor(2);
    assert.deepEqual((await value('select public.warehouse_demand_clients_v1() as value')).map(client=>client.id),[id(10)]);
    const fieldItems=[{sku:'72/19/4',qty:8},{sku:'71/1/1',qty:6}];
    await assert.rejects(add('field',20,fieldItems),/доступного клиента/);
    await assert.rejects(add('field',20,fieldItems,id(11)),/доступного клиента/);
    assert.equal(await add('field',20,fieldItems,id(10)),id(20));
    assert.equal(await add('field',20,fieldItems,id(10)),id(20));
    await actor(4);
    await add('triovist',21,[{sku:'72/19/4',qty:5}]);
    await assert.rejects(loadOrder(),/Нет доступа/);

    await actor(1);
    const stale=await approve(await loadOrder());
    assert.deepEqual(await readArchive('triovist'),[]);
    await actor(4);
    await db.query("select public.warehouse_demand_cancel_v1('triovist',$1)",[id(21)]);
    await add('triovist',22,[{sku:'72/19/4',qty:5}]);
    await actor(1);
    await assert.rejects(exportOrder(stale),/изменились/);
    const current=await approve(await loadOrder());
    const exported=await exportOrder(current);
    assert.equal(exported.archived_qty,10);
    assert.deepEqual(await exportOrder(current),exported);
    assert.equal((await readArchive('triovist'))[0].qty,2);
    const archived=await value("select public.warehouse_demand_archive_v1('field','Шкуран','Магазин А','72/19/4') as value");
    assert.equal(archived.length,1);
    assert.equal(archived[0].qty,8);
    assert.equal(archived[0].client_label,'Магазин А · Витебск · Адрес А');
    assert.equal(archived[0].order_id,current.id);
    assert.deepEqual(await value("select public.warehouse_demand_archive_v1('field','Руднев') as value"),[]);
    const stillOpen=await value("select public.warehouse_demand_read_v1('field') as value");
    assert.deepEqual(stillOpen.rows.map(row=>[row.sku,row.qty]),[['71/1/1',6]]);
    assert.equal(stillOpen.batches[0].archived_qty,8);
    assert.equal(stillOpen.batches[0].remaining_qty,6);
    assert.deepEqual(stillOpen.batches[0].remaining_items,[{sku:'71/1/1',qty:6}]);
    await actor(3);
    assert.deepEqual(await readArchive('field'),[]);
    await assert.rejects(exportOrder(current),/Нет доступа/);
    await actor(2);
    await db.query("select public.warehouse_demand_cancel_v1('field',$1)",[id(20)]);
    assert.equal((await readArchive('field'))[0].qty,8);
    await db.exec('reset role');
    assert.equal(await value("select has_function_privilege('anon','public.warehouse_demand_export_order_v1(uuid)','EXECUTE') as value"),false);
    assert.equal(await value("select count(*)::int as value from crm_private.warehouse_demand_order_lines_v1"),2);
  }finally{await db.close()}
});
