-- Sales-only, director-only daily signal. Existing 1C importers and shipment
-- rules are untouched. The report proves a client-day amount, not a document
-- or the exact minute when overdue debt arose.

create or replace function crm_private.sales_pdz_rows_v1(p_from date, p_to date)
returns table (
  report_day date, client_key text, client_name text, manager_name text,
  shipment_amount numeric, overdue_on_day numeric,
  sales_report_at timestamptz, debt_report_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  with latest_runs as materialized (
    select distinct on (r.report_day) r.id, r.report_day, r.source_message_at
    from public.crm_daily_sales_runs_v4 r
    where r.branch = 'Витебск' and r.report_day between p_from and p_to
    order by r.report_day, r.source_message_at desc, r.received_at desc, r.id desc
  ),
  sales as materialized (
    select r.report_day, public.crm_client_key(s.client_name) client_key,
           min(s.client_name) client_name,
           count(distinct lower(btrim(s.client_name))) name_count,
           round(sum(s.revenue), 2) shipment_amount,
           max(r.source_message_at) sales_report_at
    from latest_runs r
    join public.crm_daily_sales_rows_v4 s on s.run_id = r.id
    where nullif(btrim(s.client_name), '') is not null
    group by r.report_day, public.crm_client_key(s.client_name)
  ),
  debt as materialized (
    select d.report_date, public.crm_client_key(d.client_name) client_key,
           min(d.manager_name) manager_name,
           count(distinct lower(btrim(d.client_name))) name_count,
           count(distinct lower(btrim(d.manager_name))) manager_count,
           round(sum(d.debt_overdue), 2) overdue_amount,
           max(d.source_message_at) debt_report_at
    from public.client_debt_history_v1 d
    where d.report_date between p_from and p_to and d.debt_overdue > 0
    group by d.report_date, public.crm_client_key(d.client_name)
  ),
  identities as materialized (
    select public.crm_client_key(c.name) client_key, count(distinct c.id) cards
    from public.clients c where c.region = 'Витебск'
    group by public.crm_client_key(c.name)
  )
  select s.report_day, s.client_key, s.client_name, d.manager_name,
         s.shipment_amount, d.overdue_amount,
         s.sales_report_at, d.debt_report_at
  from sales s
  join debt d on d.report_date = s.report_day and d.client_key = s.client_key
  left join identities i on i.client_key = s.client_key
  where s.name_count = 1 and d.name_count = 1 and d.manager_count = 1
    and coalesce(i.cards, 0) <= 1
    and s.shipment_amount > 0 and d.overdue_amount > 0;
$$;
revoke all on function crm_private.sales_pdz_rows_v1(date,date)
  from public, anon, authenticated;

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
           case when cr.report_date is null or coalesce(cd.name_count, 0) > 1 then null
                else coalesce(cd.overdue_amount, 0) end as overdue_current,
           cr.report_date as current_report_date,
           r.report_day = today_minsk as preliminary
    from rows_all r cross join current_report cr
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
               overdue_on_day, overdue_current, current_report_date,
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
  is 'Alexander Payushin only. Positive net daily 1C revenue joined to the same-day PDZ report; not minute-level shipment evidence.';
revoke all on function public.crm_sales_pdz_daily_private_v1(date,date,text,text,integer,integer)
  from public, anon, authenticated;
grant execute on function public.crm_sales_pdz_daily_private_v1(date,date,text,text,integer,integer)
  to authenticated;

-- One private Connect message per report day, only after the evening 1C cut.
-- The activation date prevents a flood of historical messages at deployment.
create table crm_private.sales_pdz_runtime_v1 (
  singleton boolean primary key default true check(singleton),
  activated_on date not null default (now() at time zone 'Europe/Minsk')::date
);
insert into crm_private.sales_pdz_runtime_v1(singleton) values(true);
alter table crm_private.sales_pdz_runtime_v1 enable row level security;
revoke all on crm_private.sales_pdz_runtime_v1 from public, anon, authenticated;

create table crm_private.sales_pdz_notices_v1 (
  report_day date primary key,
  message_id uuid not null unique references public.connect_messages_v1(id),
  sent_at timestamptz not null default now()
);
alter table crm_private.sales_pdz_notices_v1 enable row level security;
revoke all on crm_private.sales_pdz_notices_v1 from public, anon, authenticated;

create or replace function crm_private.send_sales_pdz_private_v1()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id constant uuid := '544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid;
  today_minsk date := (now() at time zone 'Europe/Minsk')::date;
  first_day date;
  day_to_send date;
  private_room_id uuid;
  message_id uuid;
  client_count integer;
  total_amount numeric;
  list_text text;
  sent_count integer := 0;
begin
  perform pg_advisory_xact_lock(hashtext('crm_sales_pdz_private_v1'));
  if not exists (
    select 1 from public.users u
    join public.connect_permissions_v1 p on p.user_id = u.id
    where u.id = owner_id and u.role = 'boss' and p.chat_enabled
      and public.connect_active_staff_v1(u.id)
  ) then return jsonb_build_object('status', 'connect_unavailable'); end if;

  select activated_on into first_day
  from crm_private.sales_pdz_runtime_v1 where singleton = true;
  for day_to_send in
    select g::date from generate_series(greatest(first_day, today_minsk - 7),
                                        today_minsk, interval '1 day') g
  loop
    if exists(select 1 from crm_private.sales_pdz_notices_v1 n
              where n.report_day = day_to_send) then continue; end if;
    if not exists (
      select 1 from public.crm_daily_sales_runs_v4 r
      where r.branch = 'Витебск' and r.report_day = day_to_send
        and (r.source_message_at at time zone 'Europe/Minsk')::time >= time '18:00'
    ) then continue; end if;
    if not exists (select 1 from public.client_debt_history_v1 d
                   where d.report_date = day_to_send) then continue; end if;

    with day_rows as materialized (
      select * from crm_private.sales_pdz_rows_v1(day_to_send, day_to_send)
    )
    select (select count(*)::integer from day_rows),
           (select coalesce(round(sum(shipment_amount), 2), 0) from day_rows),
           (select string_agg(format('• %s · %s · %s BYN · ПДЗ %s BYN',
                     x.client_name, x.manager_name,
                     to_char(x.shipment_amount, 'FM999G999G999G990D00'),
                     to_char(x.overdue_on_day, 'FM999G999G999G990D00')),
                     E'\n' order by x.shipment_amount desc, x.client_name)
            from (select * from day_rows order by shipment_amount desc, client_name limit 20) x)
      into client_count, total_amount, list_text;
    if client_count = 0 then continue; end if;

    -- This direct room has exactly one member and cannot be invited through
    -- the normal Connect interface. Verify before every delivery.
    insert into public.connect_rooms_v1(kind, title, direct_key)
      values('direct', 'Отгрузки в ПДЗ', 'crm-sales-pdz:' || owner_id::text)
      on conflict(direct_key) do nothing;
    select r.id into strict private_room_id from public.connect_rooms_v1 r
      where r.direct_key = 'crm-sales-pdz:' || owner_id::text and r.kind = 'direct';
    if exists(select 1 from public.connect_room_members_v1 m
              where m.room_id = private_room_id and m.user_id <> owner_id) then
      raise exception 'SALES_PDZ_PRIVATE_ROOM_INVALID' using errcode = '42501';
    end if;
    insert into public.connect_room_members_v1(room_id, user_id, role)
      values(private_room_id, owner_id, 'owner') on conflict do nothing;

    message_id := gen_random_uuid();
    insert into public.connect_messages_v1(id, room_id, sender_id, body)
      values(message_id, private_room_id, null,
        'Отгрузки в ПДЗ · ' || to_char(day_to_send, 'DD.MM.YYYY') || E'\n' ||
        'Контрагентов: ' || client_count || ' · ' ||
        to_char(total_amount, 'FM999G999G999G990D00') || ' BYN' || E'\n\n' ||
        left(list_text, 3200) ||
        case when client_count > 20 then E'\n… Остальные — в разделе «Продажи».' else '' end ||
        E'\n\nПДЗ — срез 1С за тот же день, не точная минута отгрузки.');
    insert into crm_private.sales_pdz_notices_v1(report_day, message_id)
      values(day_to_send, message_id);
    sent_count := sent_count + 1;
  end loop;
  return jsonb_build_object('status', 'ok', 'sent', sent_count);
end;
$$;
revoke all on function crm_private.send_sales_pdz_private_v1()
  from public, anon, authenticated;

-- 19:10 Minsk for a same-day signal; 09:10 retries late imports.
select cron.schedule('crm-sales-pdz-private-v1', '10 6,16 * * *',
  'select crm_private.send_sales_pdz_private_v1()');
