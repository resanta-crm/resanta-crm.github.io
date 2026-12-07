create table crm_private.warehouse_chekhov_extra_stage_v1 (
  import_id text not null,actor_key text not null,created_at timestamptz not null default now(),
  sku text not null check (sku ~ '^900(/[0-9]+){1,6}$'),product text not null,
  box_qty numeric,qty_stock numeric,qty_nearby numeric,qty_total numeric,
  primary key (import_id,actor_key,sku)
);
alter table crm_private.warehouse_chekhov_extra_stage_v1 enable row level security;
revoke all on crm_private.warehouse_chekhov_extra_stage_v1 from public,anon,authenticated;

create function public.warehouse_chekhov_stock_stage_batch_v1(p_source text,p_import_id text,p_rows jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  caller_key text := coalesce(auth.uid()::text,auth.jwt()->>'role');
  normal_rows jsonb;
  ordinary_count integer;
  extra_count integer;
begin
  if caller_key is null or not public.triovist_stock_import_allowed() or p_source is distinct from 'chekhov' then
    raise exception 'Нет прав на загрузку остатков Чехова' using errcode='42501';
  end if;
  if length(btrim(coalesce(p_import_id,'')))<8 or jsonb_typeof(p_rows) is distinct from 'array'
    or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Некорректный пакет остатков Чехова' using errcode='22023';
  end if;
  delete from crm_private.warehouse_chekhov_extra_stage_v1 where created_at<now()-interval '2 days';
  select coalesce(jsonb_agg(r),'[]'::jsonb) into normal_rows
  from jsonb_array_elements(p_rows) r where btrim(coalesce(r->>'sku','')) !~ '^900(/[0-9]+){1,6}$';
  if jsonb_array_length(normal_rows)>0 then
    perform public.triovist_stock_stage_batch('chekhov',p_import_id,normal_rows);
  end if;
  insert into crm_private.warehouse_chekhov_extra_stage_v1 as staging
    (import_id,actor_key,sku,product,box_qty,qty_stock,qty_nearby,qty_total)
  select p_import_id,caller_key,btrim(i.sku),btrim(i.product),round(public.triovist_to_numeric(i.box_qty),3),
    round(public.triovist_to_numeric(i.qty_stock),3),round(public.triovist_to_numeric(i.qty_nearby),3),
    round(public.triovist_to_numeric(i.qty_total),3)
  from jsonb_to_recordset(p_rows) i(sku text,product text,box_qty text,qty_stock text,qty_nearby text,qty_total text)
  where btrim(i.sku) ~ '^900(/[0-9]+){1,6}$' and nullif(btrim(i.product),'') is not null
  on conflict on constraint warehouse_chekhov_extra_stage_v1_pkey do update set
    product=excluded.product,box_qty=excluded.box_qty,qty_stock=excluded.qty_stock,
    qty_nearby=excluded.qty_nearby,qty_total=excluded.qty_total,created_at=now();
  select count(*) into ordinary_count from public.triovist_chekhov_stock_stage where import_id=p_import_id;
  select count(*) into extra_count from crm_private.warehouse_chekhov_extra_stage_v1 s
    where s.import_id=p_import_id and s.actor_key=caller_key;
  return jsonb_build_object('ok',true,'source',p_source,'staged_rows',ordinary_count+extra_count);
end;
$$;
revoke all on function public.warehouse_chekhov_stock_stage_batch_v1(text,text,jsonb) from public,anon;
grant execute on function public.warehouse_chekhov_stock_stage_batch_v1(text,text,jsonb) to authenticated,service_role;

create or replace function public.warehouse_chekhov_stock_commit_v1(
  p_source text,p_import_id text,p_expected_rows integer,p_source_file text default null,p_snapshot_date text default null
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  caller_key text := coalesce(auth.uid()::text,auth.jwt()->>'role');
  ordinary_count integer;
  extra_count integer;
  result jsonb;
  import_day date;
  import_at timestamptz;
  file_name text;
begin
  if caller_key is null or not public.triovist_stock_import_allowed() or p_source is distinct from 'chekhov' then
    raise exception 'Нет прав на загрузку остатков Чехова' using errcode='42501';
  end if;
  lock table public.triovist_chekhov_stock in share row exclusive mode;
  select count(*) into ordinary_count from public.triovist_chekhov_stock_stage where import_id=p_import_id;
  select count(*) into extra_count from crm_private.warehouse_chekhov_extra_stage_v1 s
  where s.import_id=p_import_id and s.actor_key=caller_key;
  if ordinary_count+extra_count is distinct from p_expected_rows or ordinary_count<10 then
    raise exception 'Не все строки остатков Чехова загружены' using errcode='22023';
  end if;
  result:=public.triovist_stock_stage_commit('chekhov',p_import_id,ordinary_count,p_source_file,p_snapshot_date);
  select snapshot_date,imported_at,coalesce(source_file,'') into strict import_day,import_at,file_name
  from public.triovist_chekhov_stock order by imported_at desc nulls last limit 1;
  insert into crm_private.warehouse_chekhov_extra_stock_v1
    (snapshot_date,imported_at,source_file,sku,product,box_qty,qty_stock,qty_nearby,qty_total)
  select import_day,import_at,file_name,s.sku,s.product,s.box_qty,s.qty_stock,s.qty_nearby,s.qty_total
  from crm_private.warehouse_chekhov_extra_stage_v1 s
  where s.import_id=p_import_id and s.actor_key=caller_key;
  delete from crm_private.warehouse_chekhov_extra_stage_v1 s
  where s.import_id=p_import_id and s.actor_key=caller_key;
  return result||jsonb_build_object('rows',ordinary_count+extra_count,'warehouse_extra_rows',extra_count);
end;
$$;
