-- Keep an absence only across consecutive complete warehouse snapshots with explicit free quantity.
create table crm_private.stock_availability_ledger_v1 (
 sku text primary key,
 observed_on date not null,
 observed_qty numeric not null,
 unavailable_since date,
 returned_on date,
 returned_after date
);
alter table crm_private.stock_availability_ledger_v1 enable row level security;
revoke all on crm_private.stock_availability_ledger_v1 from public,anon,authenticated;
create index stock_availability_latest_return_v1 on crm_private.stock_availability_ledger_v1(returned_on desc,sku)
 where returned_on is not null;

create function crm_private.record_stock_availability_v1(
 p_snapshot public.warehouse_stock_import_state,p_previous_day date
) returns void language plpgsql volatile set search_path='' as $$
declare actual_rows integer; distinct_skus integer;
begin
 if p_snapshot.warehouse<>'Витебск' or p_snapshot.report_date is null or p_snapshot.source_message_at is null
   or coalesce(p_snapshot.row_count,0)<=0 then return;end if;
 select count(*),count(distinct nullif(btrim(b.sku),'')) into actual_rows,distinct_skus
 from public.stock_balances b where b.warehouse=p_snapshot.warehouse and b.report_date=p_snapshot.report_date;
 if actual_rows<>p_snapshot.row_count or distinct_skus<>actual_rows then return;end if;
 insert into crm_private.stock_availability_ledger_v1 as l
  (sku,observed_on,observed_qty,unavailable_since)
 select btrim(b.sku),b.report_date,b.qty_avail,case when b.qty_avail<=0 then b.report_date end
 from public.stock_balances b where b.warehouse=p_snapshot.warehouse and b.report_date=p_snapshot.report_date
  and b.qty_avail is not null and b.qty_avail::text not in ('NaN','Infinity','-Infinity')
 on conflict(sku) do update set
  observed_on=excluded.observed_on,observed_qty=excluded.observed_qty,
  unavailable_since=case when excluded.observed_qty<=0
    then case when l.observed_on=p_previous_day and excluded.observed_on-l.observed_on<=4
      then coalesce(l.unavailable_since,excluded.observed_on) else excluded.observed_on end end,
  returned_on=case when excluded.observed_qty>0 then
    case when l.unavailable_since is not null and l.observed_on=p_previous_day and excluded.observed_on-l.observed_on<=4
      and l.observed_on>(l.unavailable_since+interval '3 months')::date then excluded.observed_on
      when l.observed_qty>0 then l.returned_on end end,
  returned_after=case when excluded.observed_qty>0 then
    case when l.unavailable_since is not null and l.observed_on=p_previous_day and excluded.observed_on-l.observed_on<=4
      and l.observed_on>(l.unavailable_since+interval '3 months')::date then l.unavailable_since
      when l.observed_qty>0 then l.returned_after end end
 where excluded.observed_on>=l.observed_on;
end $$;
revoke all on function crm_private.record_stock_availability_v1(public.warehouse_stock_import_state,date)
 from public,anon,authenticated;

create function crm_private.record_stock_availability_snapshot_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.warehouse='Витебск' then
  if tg_op='INSERT' then
   perform crm_private.record_stock_availability_v1(new,null);
  elsif new.report_date>=old.report_date and (new.source_message_at,new.report_date) is distinct from (old.source_message_at,old.report_date) then
   perform crm_private.record_stock_availability_v1(new,old.report_date);
  end if;
 end if;
 return new;
end $$;
revoke all on function crm_private.record_stock_availability_snapshot_v1() from public,anon,authenticated;
create trigger stock_availability_complete_file_v1
 after insert or update of report_date,source_message_at on public.warehouse_stock_import_state
 for each row execute function crm_private.record_stock_availability_snapshot_v1();

-- The present file starts the history. An older gap is never inferred from missing files.
select crm_private.record_stock_availability_v1(i,null)
from public.warehouse_stock_import_state i where i.warehouse='Витебск';

create function public.crm_sales_stock_return_signals_v1(p_manager text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.users; selected_manager text:=nullif(btrim(coalesce(p_manager,'')),''); result jsonb;
begin
 select * into actor from public.users where id=auth.uid();
 if actor.id is null or coalesce(actor.access_scope,'') in ('triovist','service_manager','payment_executor') or not (
  actor.role='boss' and actor.region in ('Витебск','Все филиалы')
  or actor.role='manager' and actor.region='Витебск' and actor.name in ('Ачинович','Руднев','Шкуран')) then
  raise exception 'STOCK_SIGNALS_FORBIDDEN' using errcode='42501';
 end if;
 if actor.role='manager' then selected_manager:=actor.name;end if;
 if selected_manager is not null and selected_manager not in ('Ачинович','Руднев','Шкуран') then
  raise exception 'STOCK_SIGNALS_MANAGER' using errcode='22023';
 end if;
 with latest as (
  select i.report_date from public.warehouse_stock_import_state i
  where i.warehouse='Витебск' and i.source_message_at is not null
   and i.report_date between timezone('Europe/Minsk',now())::date-3 and timezone('Europe/Minsk',now())::date
 ), signals as materialized (
  select l.sku,l.returned_on,l.returned_after,b.qty_avail,coalesce(w.product,b.product,l.sku) product
  from latest i join crm_private.stock_availability_ledger_v1 l on l.observed_on=i.report_date
  join public.stock_balances b on b.warehouse='Витебск' and b.sku=l.sku and b.report_date=i.report_date
    and b.qty_avail=l.observed_qty and b.qty_avail>0
  left join crm_private.sales_price_workbook_v1 w on w.sku=l.sku
  where l.returned_on>=i.report_date-30
  order by l.returned_on desc,l.sku limit 60
 ), purchasers as (
  select r.*,coalesce((
   select jsonb_agg(to_jsonb(buyer) order by buyer.last_month desc,buyer.name)
   from (
    select c.id,c.name,c.manager_name,sum(h.qty) units,max(h.month) last_month,min(h.month) first_month
    from public.purchase_history h join public.clients c on c.id=h.client_id
    where h.sku=r.sku and h.qty>0 and h.month<r.returned_on
      and h.month>=date_trunc('month',r.returned_on-interval '12 months')::date
      and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
      and c.client_status='Рабочий' and c.manager_name in ('Ачинович','Руднев','Шкуран')
      and (selected_manager is null or c.manager_name=selected_manager)
    group by c.id,c.name,c.manager_name order by last_month desc,c.id limit 50
   ) buyer
  ),'[]'::jsonb) clients
  from signals r
 )
 select jsonb_build_object('version','stock.return.signals.1','source_date',(select report_date from latest),
  'observed_on',(select max(observed_on) from crm_private.stock_availability_ledger_v1),
  'items',coalesce((select jsonb_agg(to_jsonb(p) order by p.returned_on desc,p.sku) from purchasers p),'[]'::jsonb))
 into result;
 return result;
end $$;
revoke all on function public.crm_sales_stock_return_signals_v1(text) from public,anon;
grant execute on function public.crm_sales_stock_return_signals_v1(text) to authenticated;
