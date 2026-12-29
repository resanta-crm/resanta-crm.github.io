create function public.markdown_kufar_cover_specs_v1(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if crm_private.markdown_kufar_actor() is null then raise insufficient_privilege using message='Нет доступа к уценке Витебска'; end if;
  return (with source as (
    select s.specs_raw from crm_private.markdown_kufar_inventory i
    join public.triovist_market_own_specs_current_v1 s on s.sku=i.article
    where i.id=p_item and s.error_text is null and jsonb_typeof(s.specs_raw)='array' and s.specs_raw<>'[]'::jsonb
    order by s.specs_fetched_at desc nulls last,s.observed_at desc nulls last,s.scope_key limit 1
  ), facts as (
    select distinct on (f->>'label') f->>'label' as label,f->>'value' as value,n
    from source cross join lateral jsonb_array_elements(specs_raw) with ordinality as a(f,n)
    where length(trim(f->>'label')) between 1 and 60 and length(trim(f->>'value')) between 1 and 65
      and f->>'label' !~* '(гаранти|цен[аы]|скидк|ссылк|поставщик)' and f->>'value' !~* '(https?://|www[.])'
    order by f->>'label',n
  ), chosen as (
    select *, case when value ~ '[0-9]' then 0 else 1 end as priority from facts order by priority,n limit 3
  ) select coalesce(jsonb_agg(jsonb_build_object('label',label,'value',value) order by priority,n),'[]'::jsonb) from chosen);
end $$;
revoke all on function public.markdown_kufar_cover_specs_v1(uuid) from public,anon;
grant execute on function public.markdown_kufar_cover_specs_v1(uuid) to authenticated;
