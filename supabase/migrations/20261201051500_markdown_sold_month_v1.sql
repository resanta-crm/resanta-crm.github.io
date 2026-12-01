create function public.markdown_sold_list_v1(
  p_search text default null,
  p_month date default null,
  p_limit integer default 60,
  p_offset integer default 0
)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_email text:=lower(coalesce(auth.jwt()->>'email',''));
  v_q text:=btrim(coalesce(p_search,''));
  v_month date:=date_trunc('month',p_month::timestamp)::date;
  v_result jsonb;
begin
  if auth.uid() is null or not exists(select 1 from public.users u where lower(u.email)=v_email) then
    raise exception 'Нет доступа к разделу Уценка' using errcode='42501';
  end if;

  with sales as materialized (
    select i.*,(i.sold_at at time zone 'Europe/Minsk')::date as sale_day
    from public.markdown_items i
    where i.status in ('sold','sale_pending')
  ), filtered as (
    select i.* from sales i
    where (v_month is null or i.sale_day>=v_month and i.sale_day<v_month+interval '1 month')
      and (v_q='' or i.article ilike '%'||v_q||'%' or i.nomenclature ilike '%'||v_q||'%'
        or i.serial_no ilike '%'||v_q||'%' or i.source_document ilike '%'||v_q||'%'
        or i.instance_code ilike '%'||v_q||'%' or (i.article||' #'||i.instance_no::text) ilike '%'||v_q||'%')
  ), page as (
    select i.*,
      (select count(*) from public.markdown_photos p where p.item_id=i.id)::int as photo_count,
      (select p.storage_path from public.markdown_photos p where p.item_id=i.id
        order by (p.photo_type='overall') desc,p.created_at,p.id limit 1) as cover_path,
      (select count(*) from public.markdown_assignments a where a.item_id=i.id and a.status in ('assigned','in_work'))::int as active_assignment_count,
      (select string_agg(distinct a.manager_name,', ' order by a.manager_name) from public.markdown_assignments a
        where a.item_id=i.id and a.status in ('assigned','in_work')) as assigned_managers
    from filtered i
    order by i.sale_day desc nulls last,i.id
    limit least(greatest(coalesce(p_limit,60),1),100) offset greatest(coalesce(p_offset,0),0)
  ), months as (
    select distinct to_char(i.sale_day,'YYYY-MM') as month from sales i where i.sale_day is not null
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(to_jsonb(p) order by p.sale_day desc nulls last,p.id) from page p),'[]'::jsonb),
    'total',(select count(*) from filtered),
    'sold_total',(select count(*) from sales),
    'months',coalesce((select jsonb_agg(m.month order by m.month desc) from months m),'[]'::jsonb))
  into v_result;
  return v_result;
end $$;
revoke all on function public.markdown_sold_list_v1(text,date,integer,integer) from public,anon;
grant execute on function public.markdown_sold_list_v1(text,date,integer,integer) to authenticated;
