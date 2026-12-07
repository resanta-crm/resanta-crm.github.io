-- Warehouse manual ordering also uses group 900 from the same exact import.
-- Keep it outside the shared stock table, where Triovist intentionally excludes it.
create table crm_private.warehouse_chekhov_extra_stock_v1 (
  snapshot_date date not null, imported_at timestamptz not null, source_file text not null,
  sku text not null check (sku ~ '^900(/[0-9]+){1,6}$'), product text, box_qty numeric,
  qty_stock numeric,qty_nearby numeric,qty_total numeric,
  primary key (snapshot_date,imported_at,sku)
);
alter table crm_private.warehouse_chekhov_extra_stock_v1 enable row level security;
revoke all on crm_private.warehouse_chekhov_extra_stock_v1 from public,anon,authenticated;

create function public.warehouse_chekhov_stock_commit_v1(
  p_source text,p_import_id text,p_expected_rows integer,p_source_file text default null,p_snapshot_date text default null
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actual_count integer;
  extra_count integer;
  result jsonb;
  import_day date;
  import_at timestamptz;
  file_name text;
begin
  if not public.triovist_stock_import_allowed() or p_source is distinct from 'chekhov' then
    raise exception 'Нет доступа к загрузке остатков Чехова' using errcode='42501';
  end if;
  lock table public.triovist_chekhov_stock in share row exclusive mode;
  select count(*),count(*) filter(where sku ~ '^900(/[0-9]+){1,6}$') into actual_count,extra_count
  from public.triovist_chekhov_stock_stage where import_id=p_import_id;
  if actual_count is distinct from p_expected_rows or actual_count-extra_count<10 then
    raise exception 'Не все строки остатков Чехова загружены' using errcode='22023';
  end if;
  -- The existing commit replaces the shared snapshot only after validation.
  create temp table warehouse_chekhov_extra_stage on commit drop as
    with moved as (
      delete from public.triovist_chekhov_stock_stage
      where import_id=p_import_id and sku ~ '^900(/[0-9]+){1,6}$'
      returning sku,product,box_qty,qty_stock,qty_nearby,qty_total
    ) select * from moved;
  result:=public.triovist_stock_stage_commit('chekhov',p_import_id,actual_count-extra_count,p_source_file,p_snapshot_date);
  select snapshot_date,imported_at,coalesce(source_file,'') into strict import_day,import_at,file_name
  from public.triovist_chekhov_stock
  order by imported_at desc nulls last limit 1;
  insert into crm_private.warehouse_chekhov_extra_stock_v1
    (snapshot_date,imported_at,source_file,sku,product,box_qty,qty_stock,qty_nearby,qty_total)
  select import_day,import_at,file_name,s.sku,s.product,s.box_qty,s.qty_stock,s.qty_nearby,s.qty_total
  from pg_temp.warehouse_chekhov_extra_stage s;
  return result||jsonb_build_object('rows',actual_count,'warehouse_extra_rows',extra_count);
end;
$$;
revoke all on function public.warehouse_chekhov_stock_commit_v1(text,text,integer,text,text) from public,anon;
grant execute on function public.warehouse_chekhov_stock_commit_v1(text,text,integer,text,text) to authenticated,service_role;

create or replace function crm_private.warehouse_demand_supplier_stock_v2(p_day date)
returns table (sku text, product text, box numeric, source_stock numeric,
  source_nearby numeric, source_total numeric, chekhov numeric)
language sql stable set search_path = '' as $$
  with stock as (
    select sku,product,box_qty,qty_stock,qty_nearby,qty_total,source_file,snapshot_date,imported_at
    from public.triovist_chekhov_stock where snapshot_date=p_day
    union all
    select s.sku,s.product,s.box_qty,s.qty_stock,s.qty_nearby,s.qty_total,s.source_file,s.snapshot_date,s.imported_at
    from crm_private.warehouse_chekhov_extra_stock_v1 s where s.snapshot_date=p_day
      and s.imported_at=(select max(imported_at) from public.triovist_chekhov_stock where snapshot_date=p_day)
  ), source as (
    select crm_private.warehouse_demand_sku_v1(s.sku) as sku, s.product, s.box_qty,
      s.qty_stock,s.qty_nearby,s.qty_total,
      (s.source_file like '[Организация ТЕХНОМИР] %'
       or (s.snapshot_date='2026-12-07' and s.imported_at='2026-12-07 13:03:01.89579+00'::timestamptz
           and s.source_file='Остатки (15).xlsx')) as technomir
    from stock s
  )
  select s.sku,max(s.product),case when count(distinct s.box_qty)=1 then min(s.box_qty) end,
    sum(s.qty_stock),sum(s.qty_nearby),sum(s.qty_total),
    sum(case when s.technomir then s.qty_nearby else s.qty_stock end)
  from source s where s.sku<>'' group by s.sku;
$$;

create or replace function public.warehouse_demand_stock_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  snapshot date;
  result jsonb;
begin
  perform crm_private.warehouse_demand_actor_v1('stock');
  select max(snapshot_date) into snapshot from public.triovist_chekhov_stock;
  select jsonb_agg(jsonb_build_object(
    'sku',s.sku,'product',coalesce(p.product,s.product),
    'category',case when s.sku like '900/%' then 'Распродажа' else p.category end,
    'subgroup',p.subgroup,'qty',s.chekhov,'box_qty',s.box
  ) order by p.category nulls last,p.subgroup nulls last,s.sku) into result
  from crm_private.warehouse_demand_supplier_stock_v2(snapshot) s
  left join crm_private.warehouse_price_catalog_v1() p using(sku);
  return jsonb_build_object('date',snapshot,'rows',coalesce(result,'[]'::jsonb));
end;
$$;

create or replace function public.warehouse_demand_order_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  chekhov_date date;
  vitebsk_date date;
  local_today date := timezone('Europe/Minsk',now())::date;
  month_start date := date_trunc('month',local_today)::date;
  excluded_groups text[] := array['71','73','76','900','901'];
  projection jsonb;
  excess_page jsonb;
  excess_skus text[] := '{}'::text[];
  excess_offset integer := 0;
  excess_total integer;
  excess_ready boolean;
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  select max(snapshot_date) into chekhov_date from public.triovist_chekhov_stock where snapshot_date<=local_today;
  select max(report_date) into vitebsk_date from public.stock_balances where warehouse='Витебск' and report_date<=local_today;

  -- Use the same positive-perelimit result as the warehouse tab, including all pages.
  loop
    excess_page := public.warehouse_control_get_excess_smart_v23642('',500,excess_offset);
    excess_total := coalesce((excess_page->>'total')::integer,0);
    excess_skus := excess_skus || coalesce((
      select array_agg(crm_private.warehouse_demand_sku_v1(e->>'sku'))
      from jsonb_array_elements(excess_page->'rows') e where (e->>'excess_qty')::numeric>0
    ),'{}'::text[]);
    excess_offset := excess_offset + jsonb_array_length(excess_page->'rows');
    exit when excess_offset>=excess_total or jsonb_array_length(excess_page->'rows')=0;
  end loop;
  excess_ready := coalesce((excess_page->>'stock_date')::date=vitebsk_date and excess_offset=excess_total,false);

  with supplier as materialized (
    select * from crm_private.warehouse_demand_supplier_stock_v2(chekhov_date)
  ), vitebsk as (
    select crm_private.warehouse_demand_sku_v1(s.sku) sku,max(s.product) product,
      case when count(s.qty_avail)=count(*) then greatest(0,sum(s.qty_avail)) end available,
      case when count(s.qty_onhand)=count(*) then sum(s.qty_onhand) end onhand
    from public.stock_balances s where s.warehouse='Витебск' and s.report_date=vitebsk_date group by 1
  ), daily as materialized (
    select distinct on (h.report_day) h.report_day,h.id
    from public.crm_daily_sales_runs_v4 h
    where h.branch='Витебск' and h.report_day>=local_today-7 and h.report_day<local_today
    order by h.report_day,h.source_message_at desc,h.id desc
  ), weekly as (
    select crm_private.warehouse_demand_sku_v1(h.sku) sku,max(h.product) product,sum(h.qty) sales_week
    from daily d join public.crm_daily_sales_rows_v4 h on h.run_id=d.id
    where h.qty>0 and crm_private.warehouse_demand_sku_v1(h.sku)<>'' group by 1
  ), demand as materialized (
    select *,triovist+field demand_total from crm_private.warehouse_demand_totals_v1()
  ), catalog as materialized (
    select p.sku,p.product,
      case split_part(p.sku,'/',1)
        when '71' then 'Расходные материалы' when '73' then 'Ручной инструмент'
        when '76' then 'Лампы' when '900' then 'Распродажа' when '901' then 'Прочее'
        else p.category end category,p.subgroup
    from crm_private.warehouse_price_catalog_v1() p
  ), sku_set as (
    select sku from supplier union select sku from vitebsk union select sku from demand
    union select sku from weekly
    union select sku from catalog where split_part(sku,'/',1)=any(excluded_groups)
  ), sales as (
    select k.sku,coalesce(p.category,split_part(k.sku,'/',1)) category,
      coalesce(p.subgroup,regexp_replace(k.sku,'^([0-9]+/[0-9]+).*','\1')) subgroup,
      sum(h.revenue) revenue
    from public.purchase_history h
    join sku_set k on k.sku=crm_private.warehouse_demand_sku_v1(h.sku)
    left join catalog p on p.sku=k.sku
    where h.month>=month_start-interval '2 months' and h.month<month_start+interval '1 month'
    group by 1,2,3 having sum(h.revenue)>0
  ), ranked as (
    select sku,sum(revenue) over(partition by category,subgroup) subgroup_revenue,
      coalesce(sum(revenue) over(partition by category,subgroup order by revenue desc,sku
        rows between unbounded preceding and 1 preceding),0) prior_revenue
    from sales
  ), inputs as (
    select k.sku,coalesce(p.product,nullif(c.product,''),v.product,w.product,k.sku) product,
      case when k.sku like '900/%' then 'Распродажа' else p.category end category,p.subgroup,
      c.sku is not null in_supplier,c.source_stock,c.source_nearby,c.source_total,c.chekhov,c.box,v.available vitebsk,v.onhand vitebsk_onhand,
      coalesce(d.triovist,0) triovist,coalesce(d.field,0) field,coalesce(d.demand_total,0) demand_total,
      case when (select count(*) from daily)=7 or w.sales_week is not null then coalesce(w.sales_week,0) end sales_week,
      k.sku=any(excess_skus) excess,split_part(k.sku,'/',1)=any(excluded_groups) excluded,
      case when r.sku is null then null
           when r.prior_revenue<0.80*r.subgroup_revenue then 'A'
           when r.prior_revenue<0.95*r.subgroup_revenue then 'B' else 'C' end abc
    from sku_set k left join supplier c using(sku) left join vitebsk v using(sku)
    left join demand d using(sku) left join weekly w using(sku)
    left join catalog p using(sku) left join ranked r using(sku)
    where k.sku<>''
  ), expected as (
    select i.*,greatest(i.demand_total,coalesce(i.sales_week,0)) demand_base,
      case when i.excluded or i.excess or greatest(i.demand_total,coalesce(i.sales_week,0))=0 then 0
           when i.vitebsk is not null then greatest(0,ceil(greatest(i.demand_total,coalesce(i.sales_week,0))-i.vitebsk))
      end recommended
    from inputs i
  ), rows as materialized (
    select e.*,case when e.recommended=0 then 0
      when e.recommended is not null and e.chekhov is not null and e.box>0 and trunc(e.box)=e.box then
        least(ceil(e.recommended/e.box),floor(greatest(e.chekhov,0)/e.box))*e.box
      end autoorder
    from expected e
  )
  select jsonb_build_object(
    'schema_version',3,'chekhov_date',chekhov_date,'vitebsk_date',vitebsk_date,
    'abc_start',to_char(month_start-interval '2 months','YYYY-MM'),'abc_month',to_char(month_start,'YYYY-MM'),
    'week_from',local_today-7,'week_to',local_today-1,'week_days',(select count(*) from daily),
    'excess_ready',excess_ready,'excluded_groups',excluded_groups,
    'sources_fresh',coalesce(local_today-chekhov_date between 0 and 7 and local_today-vitebsk_date between 0 and 2
      and excess_ready and (select count(*) from daily)=7,false),
    'totals',jsonb_build_object(
      'demand_total',coalesce((select sum(r.demand_total) from rows r),0),
      'sales_week',coalesce((select sum(r.sales_week) from rows r),0),
      'autoorder',coalesce((select sum(r.autoorder) from rows r),0),
      'order_skus',(select count(*) from rows r where r.autoorder>0)),
    'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.category nulls last,r.subgroup nulls last,r.sku) from rows r),'[]'::jsonb),
    'missing_chekhov',coalesce((select jsonb_agg(to_jsonb(r) order by r.sku)
      from rows r where r.demand_base>0 and r.chekhov is null and not r.excluded),'[]'::jsonb),
    'excluded_demand',coalesce((select jsonb_agg(to_jsonb(r) order by r.sku)
      from rows r where r.demand_base>0 and (r.excluded or r.excess)),'[]'::jsonb),
    'demand_version',(
      select md5(coalesce(string_agg(i.batch_id::text||':'||i.sku||':'||i.qty::text,
        ',' order by i.batch_id,i.sku),''))
      from crm_private.warehouse_demand_open_lines_v1() i)
  ) into projection;
  return projection||jsonb_build_object('fingerprint',md5(projection::text));
end;
$$;

create function public.warehouse_demand_approve_v2(
  p_fingerprint text,p_quantities jsonb default '[]'::jsonb,p_replace_order_id uuid default null
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actor public.users := crm_private.warehouse_demand_actor_v1('order');
  result jsonb;
  adjusted_rows jsonb;
  overrides jsonb;
  units numeric;
  sku_count integer;
  approval crm_private.warehouse_demand_orders_v1;
  saved_fingerprint text;
begin
  if jsonb_typeof(p_quantities) is distinct from 'array' or jsonb_array_length(p_quantities)>12000 then
    raise exception 'Проверьте список ручных количеств' using errcode='22023';
  end if;
  lock table crm_private.warehouse_demand_batches_v1 in share row exclusive mode;
  result:=public.warehouse_demand_order_v1();
  if result->>'fingerprint' is distinct from p_fingerprint then
    raise exception 'Данные изменились. Сформируйте расчёт заново.' using errcode='22023';
  end if;
  if not coalesce((result->>'sources_fresh')::boolean,false) then
    raise exception 'Для согласования обновите данные склада и продаж.' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_quantities) q(sku text,qty numeric)
    left join jsonb_to_recordset(result->'rows') r(sku text,in_supplier boolean,chekhov numeric) on r.sku=q.sku
    where r.in_supplier is distinct from true or q.qty is null or q.qty<0 or trunc(q.qty)<>q.qty
      or q.qty>greatest(coalesce(r.chekhov,0),0)
  ) or (select count(distinct q.sku) from jsonb_to_recordset(p_quantities) q(sku text,qty numeric))<>jsonb_array_length(p_quantities)
  then raise exception 'Проверьте артикулы и количества по доступному остатку Чехова' using errcode='22023';end if;

  select coalesce(jsonb_object_agg(q.sku,q.qty),'{}'::jsonb) into overrides from jsonb_to_recordset(p_quantities) q(sku text,qty numeric);
  select jsonb_agg(row_data||jsonb_build_object('order_qty',chosen) order by position),
    coalesce(sum(chosen),0),count(*) filter(where chosen>0)
  into adjusted_rows,units,sku_count
  from (
    select r.row_data,r.position,coalesce((overrides->>(r.row_data->>'sku'))::numeric,
      (r.row_data->>'autoorder')::numeric,0) chosen
    from jsonb_array_elements(result->'rows') with ordinality r(row_data,position)
  ) final;
  if sku_count=0 then raise exception 'В заказе нет позиций' using errcode='22023';end if;
  saved_fingerprint:=md5(p_fingerprint||':'||overrides::text||':'||coalesce(p_replace_order_id::text,''));
  select * into approval from crm_private.warehouse_demand_orders_v1
  where fingerprint=saved_fingerprint and kind='autoorder' and restored_at is null;
  if found then
    return jsonb_build_object('id',approval.id,'approved_at',approval.approved_at,'snapshot',approval.snapshot);
  end if;
  select * into approval from crm_private.warehouse_demand_orders_v1
  where kind='autoorder' and exported_at is null and restored_at is null
  order by approved_at desc,id desc limit 1;
  if found then
    if approval.id is distinct from p_replace_order_id then
      raise exception 'Уже есть сохранённый заказ. Откройте его или подтвердите замену.' using errcode='22023';
    end if;
    update crm_private.warehouse_demand_orders_v1 set restored_at=now() where id=approval.id;
  end if;
  result:=result||jsonb_build_object(
    'rows',adjusted_rows,
    'totals',(result->'totals')||jsonb_build_object('order_units',units,'final_order_skus',sku_count),
    'request_lines',coalesce((
      select jsonb_agg(to_jsonb(l) order by l.batch_id,l.sku) from crm_private.warehouse_demand_open_lines_v1() l),'[]'::jsonb)
  );
  insert into crm_private.warehouse_demand_orders_v1(fingerprint,snapshot,approved_by)
  values(saved_fingerprint,result,actor.id) returning * into approval;
  return jsonb_build_object('id',approval.id,'approved_at',approval.approved_at,'snapshot',approval.snapshot);
end;
$$;
revoke all on function public.warehouse_demand_approve_v2(text,jsonb,uuid) from public,anon;
grant execute on function public.warehouse_demand_approve_v2(text,jsonb,uuid) to authenticated;

create or replace function public.warehouse_demand_approve_v1(p_fingerprint text)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select public.warehouse_demand_approve_v2(p_fingerprint);
$$;

create or replace function public.warehouse_demand_last_order_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  approval crm_private.warehouse_demand_orders_v1;
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  select * into approval from crm_private.warehouse_demand_orders_v1
  where kind='autoorder' and restored_at is null and exported_at is null
  order by approved_at desc,id desc limit 1;
  if not found then return null;end if;
  return jsonb_build_object('id',approval.id,'approved_at',approval.approved_at,'snapshot',approval.snapshot);
end;
$$;

-- An older cached client must not archive requests by downloading its file.
create or replace function public.warehouse_demand_export_order_v1(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  raise exception 'Обновите CRM. Выгрузка и перенос заказа в архив теперь выполняются отдельно.' using errcode='22023';
end;
$$;

create function public.warehouse_demand_archive_order_v3(p_order_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actor public.users := crm_private.warehouse_demand_actor_v1('order');
  approved crm_private.warehouse_demand_orders_v1;
begin
  lock table crm_private.warehouse_demand_batches_v1 in share row exclusive mode;
  select * into approved from crm_private.warehouse_demand_orders_v1
  where id=p_order_id and kind='autoorder' and restored_at is null;
  if not found then raise exception 'Сохранённый заказ не найден. Обновите список заказов.' using errcode='22023';end if;
  if jsonb_typeof(approved.snapshot->'request_lines') is distinct from 'array' then
    raise exception 'Пересохраните заказ в новой версии, чтобы закрепить заявки за ним.' using errcode='22023';
  end if;

  if approved.exported_at is null then
    insert into crm_private.warehouse_demand_order_lines_v1(order_id,batch_id,sku,qty,ordered_qty,outcome)
    with planned as (
      select * from jsonb_to_recordset(approved.snapshot->'rows')
        r(sku text,order_qty numeric,vitebsk numeric,excluded boolean,excess boolean)
    ), requests as (
      select l.batch_id,l.sku,least(l.qty,s.qty) qty,b.created_at
      from jsonb_to_recordset(approved.snapshot->'request_lines') s(batch_id uuid,sku text,qty integer)
      join crm_private.warehouse_demand_open_lines_v1() l using(batch_id,sku)
      join crm_private.warehouse_demand_batches_v1 b on b.id=l.batch_id
    ), allocated as (
      select l.*,p.excluded,p.excess,
        floor(greatest(coalesce(p.vitebsk,0),0)) in_stock,coalesce(p.order_qty,0) order_qty,
        coalesce(sum(l.qty) over(partition by l.sku order by l.created_at,l.batch_id
          rows between unbounded preceding and 1 preceding),0) prior_qty
      from requests l join planned p using(sku)
    ), resolved as (
      select a.*,least(a.qty,greatest(a.in_stock-a.prior_qty,0)) local_qty,
        greatest(0,least(a.qty+a.prior_qty,a.in_stock+a.order_qty)-greatest(a.prior_qty,a.in_stock)) from_order
      from allocated a
    )
    select approved.id,batch_id,sku,qty,from_order::integer,
      case when from_order+local_qty=qty then case when from_order>0 then 'ordered' else 'covered' end
           when from_order>0 then 'shortfall'
           when excluded then 'excluded' when excess then 'excess' else 'shortfall' end
    from resolved;
    update crm_private.warehouse_demand_orders_v1 set exported_at=now(),exported_by=actor.id
    where id=approved.id returning * into approved;
  end if;

  return jsonb_build_object('id',approved.id,'archived_at',approved.exported_at,
    'archived_qty',(select coalesce(sum(qty),0) from crm_private.warehouse_demand_order_lines_v1 where order_id=approved.id));
end;
$$;
revoke all on function public.warehouse_demand_archive_order_v3(uuid) from public,anon;
grant execute on function public.warehouse_demand_archive_order_v3(uuid) to authenticated;
