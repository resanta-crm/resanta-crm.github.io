-- Short-lived, private export delivery for Android WebView and browsers that cannot save Blob URLs.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('crm-year-exports','crm-year-exports',false,52428800,array[
  'video/mp4','video/webm','application/vnd.openxmlformats-officedocument.presentationml.presentation'
]) on conflict(id) do nothing;

create function public.crm_year_export_allowed_v1()
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.users u join auth.users a on a.id=u.id
    where u.id=auth.uid() and a.email_confirmed_at is not null and lower(a.email)=lower(u.email)
      and u.role in ('boss','manager') and coalesce(u.access_scope,'standard')='standard');
$$;
revoke all on function public.crm_year_export_allowed_v1() from public,anon;
grant execute on function public.crm_year_export_allowed_v1() to authenticated;

create policy crm_year_export_own_insert on storage.objects for insert to authenticated
with check (bucket_id='crm-year-exports' and (storage.foldername(name))[1]=auth.uid()::text
  and public.crm_year_export_allowed_v1());
create policy crm_year_export_own_read on storage.objects for select to authenticated
using (bucket_id='crm-year-exports' and (storage.foldername(name))[1]=auth.uid()::text
  and public.crm_year_export_allowed_v1());
create policy crm_year_export_own_delete on storage.objects for delete to authenticated
using (bucket_id='crm-year-exports' and (storage.foldername(name))[1]=auth.uid()::text
  and public.crm_year_export_allowed_v1());

-- The hourly cleanup request is authenticated independently of the browser session.
do $$begin
  if not exists(select 1 from vault.secrets where name='crm_year_export_cleanup_v1') then
    perform vault.create_secret(gen_random_uuid()::text||gen_random_uuid()::text,'crm_year_export_cleanup_v1','Private cleanup of expired CRM year exports');
  end if;
end$$;
create function public.crm_year_export_expired_v1(p_secret text)
returns text[] language plpgsql stable security definer set search_path='' as $$
begin
  if coalesce(auth.jwt()->>'role','')<>'service_role' or nullif(p_secret,'') is null or not exists(
    select 1 from vault.decrypted_secrets where name='crm_year_export_cleanup_v1' and decrypted_secret=p_secret
  ) then raise exception 'not_authorized' using errcode='42501';end if;
  return array(select name from storage.objects where bucket_id='crm-year-exports' and created_at<now()-interval '2 hours' order by created_at limit 500);
end$$;
revoke all on function public.crm_year_export_expired_v1(text) from public,anon,authenticated;
grant execute on function public.crm_year_export_expired_v1(text) to service_role;
