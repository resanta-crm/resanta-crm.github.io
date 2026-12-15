alter table public.price_list add column price_terms jsonb not null default '[]'::jsonb
 check(jsonb_typeof(price_terms)='array');

create or replace function public.crm_sales_price_page_v1(p_search text default '',p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 rights jsonb := public.crm_sales_price_permissions_v1();
 needle text := left(btrim(coalesce(p_search,'')),120);
begin
 if not (rights->>'can_read')::boolean then
  raise exception 'Нет доступа к прайсу' using errcode='42501';
 end if;
 return (
  with filtered as (
   select sku,product,category,subgroup,is_promo,price_terms from public.price_list
   where needle='' or strpos(lower(concat_ws(' ',sku,product,category,subgroup)),lower(needle))>0
  ), page as (
   select * from filtered order by sku limit 50 offset greatest(coalesce(p_offset,0),0)
  )
  select jsonb_build_object(
   'rows',coalesce((select jsonb_agg(page order by sku) from page),'[]'::jsonb),
   'filtered_count',(select count(*) from filtered),
   'total',(select count(*) from public.price_list),
   'uploaded_at',(select max(uploaded_at) from public.price_list),
   'can_upload',rights->'can_upload'
  )
 );
end
$$;

revoke all on function public.crm_sales_price_page_v1(text,integer) from public, anon;
grant execute on function public.crm_sales_price_page_v1(text,integer) to authenticated;

create or replace function public.crm_sales_price_replace_v1(p_rows jsonb,p_expected_uploaded_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 expected_count integer;
 valid_count integer;
 unique_count integer;
 updated_at timestamptz;
begin
 if not (public.crm_sales_price_permissions_v1()->>'can_upload')::boolean then
  raise exception 'Обновление прайса доступно руководителю' using errcode='42501';
 end if;
 if jsonb_typeof(p_rows) is distinct from 'array' then
  raise exception 'Передайте позиции прайса' using errcode='22023';
 end if;
 expected_count := jsonb_array_length(p_rows);
 if expected_count=0 or expected_count>50000 then
  raise exception 'Недопустимое количество позиций прайса' using errcode='22023';
 end if;
 select count(*),count(distinct btrim(sku)) into valid_count,unique_count
 from jsonb_to_recordset(p_rows) as row(sku text,product text,category text,subgroup text,is_promo boolean,price_terms jsonb)
 where btrim(sku) ~ '^[0-9]{1,6}(/[0-9]{1,8}){1,5}$' and nullif(btrim(product),'') is not null
   and (price_terms is null or jsonb_typeof(price_terms)='array');
 if valid_count<>expected_count or unique_count<>expected_count then
  raise exception 'В файле есть пустые, повторяющиеся или неверные артикулы' using errcode='22023';
 end if;

 lock table public.price_list in share row exclusive mode;
 if (select max(uploaded_at) from public.price_list) is distinct from p_expected_uploaded_at then
  raise exception 'Прайс уже обновился. Откройте актуальную версию и повторите загрузку.' using errcode='40001';
 end if;
 updated_at := clock_timestamp();
 insert into public.price_list(sku,product,category,subgroup,is_promo,uploaded_at,price_terms)
 select btrim(sku),btrim(product),nullif(btrim(category),''),nullif(btrim(subgroup),''),coalesce(is_promo,false),updated_at,coalesce(price_terms,'[]'::jsonb)
 from jsonb_to_recordset(p_rows) as row(sku text,product text,category text,subgroup text,is_promo boolean,price_terms jsonb)
 on conflict (sku) do update set product=excluded.product,category=excluded.category,subgroup=excluded.subgroup,
   is_promo=excluded.is_promo,uploaded_at=excluded.uploaded_at,price_terms=excluded.price_terms;
 delete from public.price_list where uploaded_at is distinct from updated_at;
 return jsonb_build_object('total',expected_count,'uploaded_at',updated_at);
end
$$;

revoke all on function public.crm_sales_price_replace_v1(jsonb,timestamptz) from public, anon;
grant execute on function public.crm_sales_price_replace_v1(jsonb,timestamptz) to authenticated;
