-- A listing follows one physical unit throughout its lifetime, even if another unit has the same article.
create table crm_private.markdown_kufar_listings (
  item_id uuid primary key references public.markdown_items(id),
  listing_id text not null unique check (listing_id ~ '^[0-9]{1,20}$'),
  state text not null check (state in ('published','removed')),
  content_revision text not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default now()
);
alter table crm_private.markdown_kufar_listings enable row level security;
revoke all on crm_private.markdown_kufar_listings from public, anon, authenticated;

-- Preserve previously verified links if the pilot already has them.
insert into crm_private.markdown_kufar_listings(item_id,listing_id,state,content_revision,recorded_by)
select item_id,substring(report_note from '/item/([0-9]+)'),'published',report_revision,queued_by
from crm_private.markdown_kufar_pilot
where report_state='published' and report_note ~ '^https://(www[.])?kufar[.]by/item/[0-9]{1,20}/?$'
 and queued_by is not null and report_revision is not null;

create view crm_private.markdown_kufar_inventory as
with units as (
 select i.id,i.instance_code,i.article,i.nomenclature as title,i.condition_comment as description,
   i.is_active and i.status='active' and i.quantity=1 and not exists (
     select 1 from public.markdown_sale_events e where e.item_id=i.id and e.event_type='sale_claim'
      and e.status in ('pending','discrepancy','confirmed')
   ) as available,
   case when i.review_status='priced' and i.currency='BYN' and i.final_price>0 and i.discount_set_at is not null
      and lower(trim(i.discount_set_by)) in ('александр паюшин','payushin_ar@resanta.ru') then i.final_price end price,
   l.listing_id,l.state as recorded_state,l.content_revision
 from public.markdown_items i left join crm_private.markdown_kufar_listings l on l.item_id=i.id
 where (i.is_active and i.status='active') or l.state='published'
), media as (
 select u.*,coalesce(p.photos,'[]'::jsonb) photos
 from units u cross join lateral (
   select jsonb_agg(jsonb_build_object('id',x.id,'version',x.updated_at) order by x.ord,x.created_at,x.id) photos
   from (
     select f.id,f.created_at,o.updated_at,
       case f.photo_type when 'overall' then 1 when 'defect' then 2 else 3 end ord
     from public.markdown_photos f join storage.objects o on o.bucket_id='markdown-photos' and o.name=f.storage_path
     where f.item_id=u.id and f.unit_no=1 and split_part(f.storage_path,'/',1)=u.id::text
      and f.photo_type in ('overall','defect','box') and o.metadata->>'mimetype' in ('image/jpeg','image/png')
      and case when (o.metadata->>'size') ~ '^[0-9]{1,12}$' then (o.metadata->>'size')::bigint between 1 and 10485760 else false end
     order by ord,f.created_at,f.id limit 9
   ) x
 ) p
), prepared as (
 select m.*,
   md5(jsonb_build_array(m.title,m.description,m.price,m.photos)::text) as revision,
   case when not available then 'Экземпляр снят с продажи'
    when jsonb_array_length(photos)=0 then 'Нет фото экземпляра для покупателя'
    when price is null then 'Требуется утверждённая цена в BYN'
    when coalesce(length(trim(title)),0) not between 2 and 100 then 'Для названия нужны от 2 до 100 символов'
    when coalesce(length(trim(description)),0) not between 20 and 4000 then 'Уточните описание состояния в карточке'
    when concat_ws(' ',title,description) ~ '(\+375|8[ (.-]*0)[ (.-]*[0-9]{2}([ ()/.-]*[0-9]){7}\M' then 'В тексте указан телефон. Для связи выбран чат'
   end issue
 from media m where (available and jsonb_array_length(photos)>0) or recorded_state='published'
)
select p.*,case
 when recorded_state='published' and issue is not null then 'withdraw'
 when recorded_state='published' and content_revision<>revision then 'update'
 when recorded_state='published' then 'published'
 when issue is not null then 'incomplete'
 else 'ready' end as stage
from prepared p;
revoke all on crm_private.markdown_kufar_inventory from public,anon,authenticated;

create function public.markdown_kufar_inventory_v2(
 p_item uuid default null,p_search text default '',p_filter text default 'all',p_offset integer default 0,p_limit integer default 30
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor text:=crm_private.markdown_kufar_actor(); result jsonb;
begin
 if actor is null then raise insufficient_privilege using message='Нет доступа к уценке Витебска'; end if;
 if p_filter is null or p_filter not in ('all','ready','incomplete','published','update','withdraw') then raise exception 'Неизвестный фильтр Kufar'; end if;
 with inventory as materialized (
  select v.* from crm_private.markdown_kufar_inventory v
   where (p_item is null or v.id=p_item)
    and (coalesce(trim(p_search),'')='' or strpos(lower(concat_ws(' ',v.title,v.article,v.instance_code)),lower(trim(p_search)))>0)
 ), filtered as (
  select * from inventory where
    (p_filter='all' and (p_item is not null or (available and jsonb_array_length(photos)>0)))
    or stage=p_filter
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

create function public.markdown_kufar_record_v2(p_item uuid,p_revision text,p_url text,p_removed boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare v crm_private.markdown_kufar_inventory; ad text;
begin
 if crm_private.markdown_kufar_actor() is distinct from 'owner' then raise insufficient_privilege using message='Ссылку подтверждает руководитель'; end if;
 perform 1 from public.markdown_items where id=p_item for update;
 select * into v from crm_private.markdown_kufar_inventory where id=p_item;
 if not found or p_revision is distinct from v.revision then raise exception 'Данные изменились. Откройте карточку ещё раз'; end if;
 if p_removed then
  update crm_private.markdown_kufar_listings set state='removed',recorded_by=auth.uid(),recorded_at=now()
    where item_id=p_item and state='published' and listing_id=p_url;
  if not found then raise exception 'Ссылка изменилась. Обновите карточку'; end if;
  return;
 end if;
 ad:=substring(trim(p_url) from '^https://(?:www[.])?kufar[.]by/item/([0-9]{1,20})/?$');
 if ad is null or v.issue is not null then raise exception 'Проверьте ссылку опубликованного объявления и карточку изделия'; end if;
 if v.recorded_state='published' and v.listing_id<>ad then raise exception 'Сначала зафиксируйте снятие предыдущего объявления';end if;
 insert into crm_private.markdown_kufar_listings(item_id,listing_id,state,content_revision,recorded_by)
 values(p_item,ad,'published',p_revision,auth.uid())
 on conflict(item_id) do update set listing_id=excluded.listing_id,state='published',content_revision=excluded.content_revision,
  recorded_by=excluded.recorded_by,recorded_at=now();
end $$;
revoke all on function public.markdown_kufar_inventory_v2(uuid,text,text,integer,integer),
 public.markdown_kufar_record_v2(uuid,text,text,boolean) from public,anon;
grant execute on function public.markdown_kufar_inventory_v2(uuid,text,text,integer,integer),
 public.markdown_kufar_record_v2(uuid,text,text,boolean) to authenticated;

-- This channel is chat-only. Kufar's standard KML copies every phone into the public description.
-- Retire the phone-based pilot, including links given to an older client.
create or replace function public.markdown_kufar_export_v1(p_key uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('items','[]'::jsonb) from crm_private.markdown_kufar_terms where feed_key=p_key
$$;
create or replace function public.markdown_kufar_asset_v1(p_key uuid,p_photo uuid) returns text
language sql stable security definer set search_path='' as $$select null::text$$;
create or replace function public.markdown_kufar_pilot_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin raise exception 'Раздел Kufar обновлён. Перезагрузите CRM, чтобы открыть очередь уценки';end $$;
revoke all on function public.markdown_kufar_queue_v1(uuid,boolean,text,smallint),
 public.markdown_kufar_approve_terms_v1(text,numeric,date,text),public.markdown_kufar_report_v1(uuid,text,text,text)
 from public,anon,authenticated;

-- The existing per-assignment authorization, approved price and confirmation by 1C still run for Kufar sales.
do $adjust$
declare def text:=pg_get_functiondef('public.markdown_report_sale_v2(uuid,numeric,uuid,text,text,text)'::regprocedure);
 needle text:=$old$if crm_private.markdown_kufar_actor() is null or not exists
      (select 1 from crm_private.markdown_kufar_pilot where item_id=v_i.id) then
      raise exception 'Канал Kufar доступен только для пилота Витебска';$old$;
begin
 if strpos(def,needle)=0 then raise exception 'Unexpected markdown sale implementation';end if;
 execute replace(def,needle,$new$if crm_private.markdown_kufar_actor() is null then
      raise exception 'Нет доступа к продажам уценки Витебска';$new$);
end $adjust$;
