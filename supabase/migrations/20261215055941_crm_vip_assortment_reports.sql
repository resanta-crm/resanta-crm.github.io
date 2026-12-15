-- Dated VIP shelf and share reports. A new revision preserves the prior source.
create schema crm_vip_private;
revoke all on schema crm_vip_private from public,anon,authenticated;
grant usage on schema crm_vip_private to authenticated;
create function crm_vip_private.vip_assortment_access_v1(p_client uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.users u
    join public.clients c on c.id=p_client and not coalesce(c.is_archived,false)
    left join lateral (
      select m.region
      from public.users m
      where m.role='manager' and (m.id=c.manager_id or m.name=c.manager_name)
      order by (m.id=c.manager_id) desc nulls last,m.id
      limit 1
    ) assigned on true
    where u.id=auth.uid() and auth.jwt()->>'is_anonymous' is distinct from 'true'
      and coalesce(u.access_scope,'standard')='standard'
      and (
        (u.role='manager' and (u.id=c.manager_id or (c.manager_id is null and u.name=c.manager_name)))
        or (u.role='boss' and (u.region='Все филиалы' or u.region=coalesce(assigned.region,c.region)))
      )
  );
$$;
revoke all on function crm_vip_private.vip_assortment_access_v1(uuid) from public,anon,authenticated;
grant execute on function crm_vip_private.vip_assortment_access_v1(uuid) to authenticated;

create table public.crm_vip_assortment_reports_v1 (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id),
  partner_name text not null check (length(btrim(partner_name)) between 1 and 200),
  reported_client text not null check (length(btrim(reported_client)) between 1 and 200),
  point_id uuid references public.route_physical_points(id),
  scope_key text generated always as (coalesce(point_id::text,'client')) stored,
  period_start date not null,
  period_end date not null,
  counted_on date not null,
  source_filename text not null check (length(btrim(source_filename)) between 1 and 240),
  source_checksum text not null check (source_checksum ~ '^[0-9a-f]{64}$'),
  source_workbook text not null check (source_workbook like 'UEsD%' and length(source_workbook) between 32 and 16777216),
  summary jsonb not null check (jsonb_typeof(summary)='object'),
  rows jsonb not null check (jsonb_typeof(rows)='array' and jsonb_array_length(rows) between 1 and 300),
  created_by uuid default auth.uid() references public.users(id),
  created_at timestamptz not null default now(),
  check (period_end>=period_start),
  unique (client_id,scope_key,counted_on,source_checksum)
);
create index vip_assortment_client_date_v1 on public.crm_vip_assortment_reports_v1(client_id,counted_on desc,created_at desc);
alter table public.crm_vip_assortment_reports_v1 enable row level security;
revoke all on public.crm_vip_assortment_reports_v1 from public,anon,authenticated;
grant select on public.crm_vip_assortment_reports_v1 to authenticated;
grant insert (client_id,partner_name,reported_client,point_id,period_start,period_end,counted_on,
  source_filename,source_checksum,source_workbook,summary,rows) on public.crm_vip_assortment_reports_v1 to authenticated;

create policy vip_assortment_read_v1 on public.crm_vip_assortment_reports_v1 for select to authenticated
using (crm_vip_private.vip_assortment_access_v1(client_id));
create policy vip_assortment_append_v1 on public.crm_vip_assortment_reports_v1 for insert to authenticated
with check (
  created_by=(select auth.uid()) and crm_vip_private.vip_assortment_access_v1(client_id)
  and (point_id is null or exists (
    select 1 from public.route_physical_point_clients l
    where l.client_id=crm_vip_assortment_reports_v1.client_id
      and l.point_id=crm_vip_assortment_reports_v1.point_id
  ))
);

-- Only comparable observations of the same physical outlet may be compared.
-- Existing shelf visits record our SKUs. They cannot supply a market denominator.
create function crm_vip_private.vip_assortment_recounts_v1(
  p_client uuid,p_from date,p_to date,p_previous_from date,p_previous_to date
) returns jsonb language sql stable security definer set search_path = '' as $$
  with outlets as (
    select p.id,concat_ws(', ',nullif(p.city,''),nullif(p.address,'')) as label
    from public.route_physical_point_clients l join public.route_physical_points p on p.id=l.point_id
    where l.client_id=p_client and crm_vip_private.vip_assortment_access_v1(p_client)
  ), report_windows as (
    select 'current' as side,p_from as date_from,p_to as date_to
    union all select 'previous',p_previous_from,p_previous_to
  ), recent as (
    select o.id,w.side,s.created_at,s.items
    from outlets o cross join report_windows w
    cross join lateral (
      select scan.created_at,scan.items
      from public.crm_shelf_scans_v4 scan
      where scan.physical_point_id=o.id and scan.client_id=p_client
        and scan.created_at>=w.date_from::timestamp at time zone 'Europe/Minsk'
        and scan.created_at<(w.date_to+1)::timestamp at time zone 'Europe/Minsk'
      order by scan.created_at desc,scan.id desc
      limit 1
    ) s
  )
  select jsonb_build_object(
    'points',coalesce((select jsonb_agg(to_jsonb(o) order by o.label,o.id) from outlets o),'[]'::jsonb),
    'scans',coalesce((select jsonb_agg(jsonb_build_object(
      'point_id',s.id,'side',s.side,'counted_at',s.created_at,'skus',
      coalesce((select jsonb_agg(distinct r->>'sku') from jsonb_array_elements(s.items) r
        where nullif(btrim(r->>'sku'),'') is not null
          and r->>'status' in ('in_stock','slow_moving')
          and case when coalesce(r->>'shelf_qty','') ~ '^[0-9]{1,6}$'
            then (r->>'shelf_qty')::integer>0 else false end),'[]'::jsonb)
    )) from recent s),'[]'::jsonb)
  );
$$;
revoke all on function crm_vip_private.vip_assortment_recounts_v1(uuid,date,date,date,date) from public,anon,authenticated;
grant execute on function crm_vip_private.vip_assortment_recounts_v1(uuid,date,date,date,date) to authenticated;

create function public.crm_vip_assortment_recounts_v1(
  p_client uuid,p_from date,p_to date,p_previous_from date default null,p_previous_to date default null
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select crm_vip_private.vip_assortment_recounts_v1(p_client,p_from,p_to,p_previous_from,p_previous_to);
$$;
revoke all on function public.crm_vip_assortment_recounts_v1(uuid,date,date,date,date) from public,anon,authenticated;
grant execute on function public.crm_vip_assortment_recounts_v1(uuid,date,date,date,date) to authenticated;
