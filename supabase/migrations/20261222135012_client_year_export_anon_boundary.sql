alter policy crm_year_exports_owner_boundary on storage.objects to authenticated;
create policy crm_year_exports_anon_boundary on storage.objects as restrictive for all to anon
using (bucket_id<>'crm-year-exports') with check (bucket_id<>'crm-year-exports');
