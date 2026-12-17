-- One initial monthly digest for the director after production activation.
-- Future days are handled by crm_private.send_sales_pdz_private_v1().
create table crm_private.sales_pdz_month_digest_v1 (
  month_start date primary key,
  message_id uuid not null unique references public.connect_messages_v1(id),
  sent_at timestamptz not null default now()
);
alter table crm_private.sales_pdz_month_digest_v1 enable row level security;
revoke all on crm_private.sales_pdz_month_digest_v1 from public, anon, authenticated;

do $$
declare
  v_owner constant uuid := '544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid;
  v_today date := (now() at time zone 'Europe/Minsk')::date;
  v_month date := date_trunc('month', now() at time zone 'Europe/Minsk')::date;
  v_room uuid;
  v_message uuid;
  v_days integer;
  v_clients integer;
  v_amount numeric;
  v_list text;
begin
  perform pg_advisory_xact_lock(hashtext('crm_sales_pdz_private_v1'));
  if exists(select 1 from crm_private.sales_pdz_month_digest_v1 x
            where x.month_start = v_month) then return; end if;

  select count(*)::integer, count(distinct r.client_key)::integer,
         coalesce(round(sum(r.shipment_amount), 2), 0)
    into v_days, v_clients, v_amount
  from crm_private.sales_pdz_rows_v1(v_month, v_today) r;
  if v_days = 0 then return; end if;

  if not exists(
    select 1 from public.users u
    join public.connect_permissions_v1 p on p.user_id = u.id
    where u.id = v_owner and u.role = 'boss' and p.chat_enabled
      and public.connect_active_staff_v1(u.id)
  ) then raise exception 'SALES_PDZ_CONNECT_UNAVAILABLE' using errcode = '42501'; end if;

  insert into public.connect_rooms_v1(kind, title, direct_key)
    values('direct', 'Отгрузки в ПДЗ', 'crm-sales-pdz:' || v_owner::text)
    on conflict(direct_key) do nothing;
  select r.id into strict v_room from public.connect_rooms_v1 r
    where r.direct_key = 'crm-sales-pdz:' || v_owner::text and r.kind = 'direct';
  if exists(select 1 from public.connect_room_members_v1 m
            where m.room_id = v_room and m.user_id <> v_owner) then
    raise exception 'SALES_PDZ_PRIVATE_ROOM_INVALID' using errcode = '42501';
  end if;
  insert into public.connect_room_members_v1(room_id, user_id, role)
    values(v_room, v_owner, 'owner') on conflict do nothing;

  with by_client as (
    select r.client_key, min(r.client_name) client_name,
           round(sum(r.shipment_amount), 2) amount
    from crm_private.sales_pdz_rows_v1(v_month, v_today) r
    group by r.client_key
  )
  select string_agg(format('• %s · %s BYN', x.client_name,
           to_char(x.amount, 'FM999G999G999G990D00')),
           E'\n' order by x.amount desc, x.client_name)
    into v_list
  from (select client_name, amount from by_client
        order by amount desc, client_name limit 20) x;

  v_message := gen_random_uuid();
  insert into public.connect_messages_v1(id, room_id, sender_id, body)
    values(v_message, v_room, null,
      'Отгрузки в ПДЗ · срез месяца' || E'\n' ||
      to_char(v_month, 'DD.MM.YYYY') || ' — ' || to_char(v_today, 'DD.MM.YYYY') ||
      E'\n' || v_clients || ' контр. · ' || v_days ||
      ' пар «контрагент — день» · ' ||
      to_char(v_amount, 'FM999G999G999G990D00') || ' BYN' ||
      E'\n\n' || left(v_list, 2900) ||
      E'\n\nПДЗ — срез дня, не точная минута отгрузки. Подробности — в разделе «Продажи».');
  insert into crm_private.sales_pdz_month_digest_v1(month_start, message_id)
    values(v_month, v_message);
end $$;
