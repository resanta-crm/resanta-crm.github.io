-- Human updates retain the CRM user. Independently verified public listings retain their source.
alter table crm_private.markdown_kufar_listings
  add column verified_profile_url text check (verified_profile_url ~ '^https://www[.]kufar[.]by/user/[A-Za-z0-9_-]{1,128}$'),
  alter column recorded_by drop not null,
  add constraint markdown_kufar_listing_provenance check (recorded_by is not null or verified_profile_url is not null);

-- Only the trusted importer can record a publication verified against the seller's active inventory.
create function public.markdown_kufar_record_verified_v1(
  p_item uuid, p_revision text, p_listing_id text, p_profile_url text
) returns void language plpgsql security definer set search_path='' as $$
declare
  unit crm_private.markdown_kufar_inventory;
  previous crm_private.markdown_kufar_listings;
begin
  if p_listing_id is null or p_listing_id !~ '^[1-9][0-9]{0,19}$' or p_profile_url is null
      or p_profile_url !~ '^https://www[.]kufar[.]by/user/[A-Za-z0-9_-]{1,128}$' then
    raise exception 'Не указан подтверждённый номер объявления или профиль продавца';
  end if;
  perform 1 from public.markdown_items where id=p_item for update;
  select * into unit from crm_private.markdown_kufar_inventory where id=p_item;
  if not found or unit.issue is not null or unit.revision is distinct from p_revision then
    raise exception 'Данные экземпляра изменились. Требуется повторная сверка';
  end if;
  select * into previous from crm_private.markdown_kufar_listings where item_id=p_item;
  if found then
    if previous.listing_id=p_listing_id and previous.state='published'
       and previous.content_revision=p_revision and
       (previous.verified_profile_url is null or previous.verified_profile_url=p_profile_url) then return; end if;
    raise exception 'У экземпляра уже есть другая публикация или предыдущая сверка';
  end if;
  insert into crm_private.markdown_kufar_listings(item_id,listing_id,state,content_revision,verified_profile_url)
  values(p_item,p_listing_id,'published',p_revision,p_profile_url);
end $$;
revoke all on function public.markdown_kufar_record_verified_v1(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.markdown_kufar_record_verified_v1(uuid,text,text,text) to service_role;

create or replace function public.markdown_kufar_inventory_v2(
 p_item uuid default null,p_search text default '',p_filter text default 'all',p_offset integer default 0,p_limit integer default 30
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor text:=crm_private.markdown_kufar_actor(); result jsonb;
begin
 if actor is null then raise insufficient_privilege using message='Нет доступа к уценке Витебска'; end if;
 if p_filter is null or p_filter not in ('all','ready','incomplete','published','update','withdraw','live') then raise exception 'Неизвестный фильтр Kufar'; end if;
 with inventory as materialized (
  select v.* from crm_private.markdown_kufar_inventory v
   where (p_item is null or v.id=p_item)
    and (coalesce(trim(p_search),'')='' or strpos(lower(concat_ws(' ',v.title,v.article,v.instance_code)),lower(trim(p_search)))>0)
 ), filtered as (
  select * from inventory where
    (p_filter='all' and (p_item is not null or (available and jsonb_array_length(photos)>0)))
    or (p_filter='live' and recorded_state='published') or stage=p_filter
 ), page as (
  select * from filtered order by case stage when 'withdraw' then 1 when 'update' then 2 when 'ready' then 3
    when 'incomplete' then 4 else 5 end,title,instance_code,id
  limit least(greatest(coalesce(p_limit,30),1),100) offset greatest(coalesce(p_offset,0),0)
 )
 select jsonb_build_object('owner',actor='owner','seller_kind','company','contact','Евгений','contact_mode','chat_only',
  'total',(select count(*) from filtered),'counts',coalesce((select jsonb_object_agg(stage,n) from (select stage,count(*) n from inventory group by stage) s),'{}'),
  'items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'instance_code',instance_code,'article',article,'title',title,
    'price',price,'stage',stage,'issue',issue,'photo_count',jsonb_array_length(photos),'listing_id',case when recorded_state='published' then listing_id end)
    || case when p_item is null then '{}'::jsonb else jsonb_build_object('description',description,'revision',revision,
       'photos',coalesce((select jsonb_agg(f->'id' order by j) from jsonb_array_elements(photos) with ordinality fs(f,j)),'[]'::jsonb)) end
    order by case stage when 'withdraw' then 1 when 'update' then 2 when 'ready' then 3 when 'incomplete' then 4 else 5 end,title,instance_code,id) from page),'[]')
 ) into result;
 return result;
end $$;
