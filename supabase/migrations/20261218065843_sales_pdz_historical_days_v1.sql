-- Expose stored overdue days from the same historical PDZ report as the shipment signal.
-- Do not infer missing history from the current debt table.

create or replace function public.crm_sales_pdz_daily_private_v1(
  p_from date, p_to date, p_manager text default null, p_client text default null,
  p_limit integer default 50, p_offset integer default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  today_minsk date := (now() at time zone 'Europe/Minsk')::date;
  row_limit integer := least(100, greatest(1, coalesce(p_limit, 50)));
  row_offset integer := greatest(0, coalesce(p_offset, 0));
  manager_filter text := nullif(btrim(coalesce(p_manager, '')), '');
  client_filter text := nullif(btrim(coalesce(p_client, '')), '');
begin
  if (select auth.uid()) is distinct from '544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid then
    raise exception 'SALES_PDZ_PRIVATE_FORBIDDEN' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to > today_minsk
     or p_to - p_from > 366 or length(coalesce(manager_filter, '')) > 120
     or length(coalesce(client_filter, '')) > 120 or row_offset > 10000 then
    raise exception 'SALES_PDZ_INVALID_FILTER';
  end if;

  with rows_all as materialized (
    select * from crm_private.sales_pdz_rows_v1(p_from, p_to)
  ),
  historical_days as materialized (
    select d.report_date, public.crm_client_key(d.client_name) client_key,
           count(distinct lower(btrim(d.client_name))) name_count,
           case when count(*) = count(d.debt_overdue_days)
                then max(d.debt_overdue_days) end overdue_days_on_day
    from public.client_debt_history_v1 d
    where d.report_date between p_from and p_to and d.debt_overdue > 0
    group by d.report_date, public.crm_client_key(d.client_name)
  ),
  current_report as materialized (
    select max(report_date) report_date from public.client_debt
  ),
  current_debt as materialized (
    select public.crm_client_key(d.client_name) client_key,
           count(distinct lower(btrim(d.client_name))) name_count,
           round(sum(d.debt_overdue), 2) overdue_amount
    from public.client_debt d
    where d.report_date = (select report_date from current_report)
    group by public.crm_client_key(d.client_name)
  ),
  filtered as materialized (
    select r.*,
           case when coalesce(hd.name_count, 0) = 1 then hd.overdue_days_on_day end as overdue_days_on_day,
           case when cr.report_date is null or coalesce(cd.name_count, 0) > 1 then null
                else coalesce(cd.overdue_amount, 0) end as overdue_current,
           cr.report_date as current_report_date,
           r.report_day = today_minsk as preliminary
    from rows_all r cross join current_report cr
    left join historical_days hd on hd.report_date = r.report_day and hd.client_key = r.client_key
    left join current_debt cd on cd.client_key = r.client_key
    where (manager_filter is null or lower(r.manager_name) = lower(manager_filter))
      and (client_filter is null or position(lower(client_filter) in lower(r.client_name)) > 0)
  )
  select jsonb_build_object(
    'version', 'sales.pdz.daily.private.1',
    'from_date', p_from, 'to_date', p_to,
    'basis', 'daily_snapshot_not_shipment_minute',
    'amount_kind', 'positive_net_revenue_per_client_day',
    'sales_report_days', (select count(distinct report_day) from public.crm_daily_sales_runs_v4
                          where branch = 'Витебск' and report_day between p_from and p_to),
    'pdz_report_days', (select count(distinct report_date) from public.client_debt_history_v1
                        where report_date between p_from and p_to),
    'total_amount', coalesce((select round(sum(shipment_amount), 2) from filtered), 0),
    'client_count', (select count(distinct client_key) from filtered),
    'day_count', (select count(*) from filtered),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(q) order by q.report_day desc, q.client_name)
      from (
        select report_day, client_name, manager_name, shipment_amount,
               overdue_on_day, overdue_days_on_day, overdue_current, current_report_date,
               sales_report_at, debt_report_at, preliminary
        from filtered order by report_day desc, client_name
        limit row_limit offset row_offset
      ) q
    ), '[]'::jsonb),
    'managers', coalesce((
      select jsonb_agg(manager_name order by manager_name)
      from (select distinct manager_name from rows_all) m
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;
comment on function public.crm_sales_pdz_daily_private_v1(date,date,text,text,integer,integer)
  is 'Alexander Payushin only. Positive net daily 1C revenue, same-day PDZ amount and stored maximum overdue days; not minute-level shipment evidence.';
revoke all on function public.crm_sales_pdz_daily_private_v1(date,date,text,text,integer,integer)
  from public, anon, authenticated;
grant execute on function public.crm_sales_pdz_daily_private_v1(date,date,text,text,integer,integer)
  to authenticated;

