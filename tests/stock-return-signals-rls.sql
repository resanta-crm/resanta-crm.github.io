begin;
do $$
declare
 snapshot public.warehouse_stock_import_state;
 stock_sku text:='fixture-return-'||gen_random_uuid();
 gap_sku text:='fixture-gap-'||gen_random_uuid();
 day date:=date '2024-01-01'; previous_day date; event_day date:=date '2024-04-04';
 from_day date:=day;
begin
 snapshot.warehouse:='Витебск';
 snapshot.row_count:=2;
 insert into public.stock_balances(sku,warehouse,product,qty_avail,report_date)
 values(stock_sku,'Витебск','Проверка возврата на склад',0,day),
       (gap_sku,'Витебск','Проверка пропуска',0,day);
 while day<=event_day loop
  snapshot.report_date:=day;
  snapshot.source_message_at:=day::timestamptz;
  update public.stock_balances b set report_date=day,
   qty_avail=case when day=event_day then 5 when b.sku=gap_sku and day=date '2024-02-10' then null else 0 end
  where b.sku in (stock_sku,gap_sku) and b.warehouse='Витебск';
  perform crm_private.record_stock_availability_v1(snapshot,previous_day);
  previous_day:=day;
  day:=day+1;
 end loop;
 if not exists(select 1 from crm_private.stock_availability_ledger_v1 l
   where l.sku=stock_sku and l.returned_on=event_day and l.returned_after=from_day and l.observed_qty=5) then
  raise exception 'STOCK_RETURN_NOT_RECORDED';
 end if;
 if exists(select 1 from crm_private.stock_availability_ledger_v1 l where l.sku=gap_sku and l.returned_on is not null)
  then raise exception 'STOCK_MISSING_QUANTITY_COUNTED_AS_ZERO';end if;
 snapshot.report_date:=day;
 snapshot.row_count:=3;
 update public.stock_balances b set report_date=day,qty_avail=0
 where b.sku in (stock_sku,gap_sku) and b.warehouse='Витебск';
 perform crm_private.record_stock_availability_v1(snapshot,previous_day);
 if not exists(select 1 from crm_private.stock_availability_ledger_v1 l where l.sku=stock_sku and l.observed_on=event_day)
  then raise exception 'STOCK_INCOMPLETE_IMPORT_RECORDED';end if;
end $$;
rollback;
