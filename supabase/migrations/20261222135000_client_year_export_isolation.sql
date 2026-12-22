-- A legacy permissive storage grant applies to other CRM users. Enforce ownership
-- in this bucket even when an unrelated permissive policy also matches.
create policy crm_year_exports_owner_boundary on storage.objects as restrictive for all to public
using (bucket_id<>'crm-year-exports' or (
  auth.uid() is not null and (storage.foldername(name))[1]=auth.uid()::text
  and public.crm_year_export_allowed_v1()
))
with check (bucket_id<>'crm-year-exports' or (
  auth.uid() is not null and (storage.foldername(name))[1]=auth.uid()::text
  and public.crm_year_export_allowed_v1()
));
