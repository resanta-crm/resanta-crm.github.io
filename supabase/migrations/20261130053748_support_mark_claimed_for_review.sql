-- The already serialized worker claims its next batch before asking for a proposal.
create or replace function public.crm_support_pending_v1()
returns setof public.crm_support_tickets_v1
language sql volatile security definer set search_path='' as $$
 with batch as materialized (
  select t.* from public.crm_support_tickets_v1 t
  where revision>analyzed_revision and status in('new','review','needs_info','awaiting_approval')
  order by blocking desc,created_at limit 8
 ), taken as (
  update public.crm_support_tickets_v1 t set status='review',updated_at=now()
  from batch b where b.id=t.id and t.status='new' and t.revision=b.revision
  returning t.id
 )
 select b.* from batch b order by b.blocking desc,b.created_at
$$;
