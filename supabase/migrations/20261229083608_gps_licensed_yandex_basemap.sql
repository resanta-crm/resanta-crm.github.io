-- Only the already licensed browser JS key can be served. No write path from the CRM UI.
create table private.gps_yandex_browser_license_v1 (
  singleton boolean primary key check (singleton),
  settings_updated_at timestamptz not null,
  starts_on date not null,
  covered_until date not null check (covered_until>=starts_on)
);
alter table private.gps_yandex_browser_license_v1 enable row level security;
revoke all on private.gps_yandex_browser_license_v1 from public,anon,authenticated;

create function private.gps_licensed_basemap_v1(p_day date,p_worker text)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare browser_key text;
begin
  -- Same permitted worker/date as the card. Only the JS browser credential is returned.
  perform private.gps_visit_itinerary_v1(p_day,p_worker,null,null);
  select m.api_key into browser_key
    from public.crm_yandex_maps_settings m join private.gps_yandex_browser_license_v1 l on m.updated_at=l.settings_updated_at
   where m.setting_key='yandex_maps_js_api' and (now() at time zone 'Europe/Minsk')::date between l.starts_on and l.covered_until;
  return browser_key;
end $$;
revoke all on function private.gps_licensed_basemap_v1(date,text) from public,anon,authenticated;
grant execute on function private.gps_licensed_basemap_v1(date,text) to authenticated;
create function public.crm_gps_licensed_basemap_v1(p_day date,p_worker text)
returns text language sql security invoker set search_path=pg_catalog as $$
  select private.gps_licensed_basemap_v1(p_day,p_worker)
$$;
revoke all on function public.crm_gps_licensed_basemap_v1(date,text) from public,anon,authenticated;
grant execute on function public.crm_gps_licensed_basemap_v1(date,text) to authenticated;
