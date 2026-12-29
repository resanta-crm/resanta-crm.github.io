-- Provision only a browser product covered for closed GPS monitoring within the existing budget.
-- An empty registry keeps the day viewer offline from Yandex. CRM roles cannot grant coverage.
create table private.gps_yandex_browser_license_v1 (
  singleton boolean primary key check (singleton),
  product text not null check (product in ('javascript','tiles')),
  settings_updated_at timestamptz not null,
  tiles_browser_key text,
  starts_on date not null,
  covered_until date not null check (covered_until>=starts_on),
  check (case product when 'tiles' then coalesce(length(trim(tiles_browser_key)),0)>0 else tiles_browser_key is null end)
);
alter table private.gps_yandex_browser_license_v1 enable row level security;
revoke all on private.gps_yandex_browser_license_v1 from public,anon,authenticated;

create function private.gps_licensed_basemap_v1(p_day date,p_worker text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare connection jsonb;
  today date := (now() at time zone 'Europe/Minsk')::date;
begin
  -- The itinerary read performs the same employee/date access check as the viewer.
  perform private.gps_visit_itinerary_v1(p_day,p_worker,null,null);
  select jsonb_build_object('product',l.product,'key',case l.product when 'tiles' then l.tiles_browser_key else m.api_key end,
      'revision',l.settings_updated_at,
      'until',least((today+1)::timestamp at time zone 'Europe/Minsk',now()+interval '10 minutes')) into connection
    from private.gps_yandex_browser_license_v1 l
    left join public.crm_yandex_maps_settings m on l.product='javascript' and m.setting_key='yandex_maps_js_api' and m.updated_at=l.settings_updated_at
   where today between l.starts_on and l.covered_until and (l.product='tiles' or nullif(trim(m.api_key),'') is not null);
  return connection;
end $$;
revoke all on function private.gps_licensed_basemap_v1(date,text) from public,anon,authenticated;
grant execute on function private.gps_licensed_basemap_v1(date,text) to authenticated;
create function public.crm_gps_licensed_basemap_v1(p_day date,p_worker text)
returns jsonb language sql security invoker set search_path=pg_catalog as $$
  select private.gps_licensed_basemap_v1(p_day,p_worker)
$$;
revoke all on function public.crm_gps_licensed_basemap_v1(date,text) from public,anon,authenticated;
grant execute on function public.crm_gps_licensed_basemap_v1(date,text) to authenticated;
