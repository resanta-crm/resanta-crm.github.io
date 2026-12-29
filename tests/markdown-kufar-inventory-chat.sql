-- Run against the linked CRM within this transaction. No fixture changes survive.
begin;
do $test$
declare
  owner_id uuid;
  staff_id uuid;
  item uuid;
  photo uuid;
  original_kind text;
  original_path text;
  code text;
  rev text;
  first_page jsonb;
  second_page jsonb;
  detail jsonb;
  ad_id text := '99999999999999999999';
begin
  select id into strict owner_id from public.users where lower(email)='payushin_ar@resanta.ru';
  select id into strict staff_id from public.users
    where region='Витебск' and access_scope='standard' and role='manager' order by id limit 1;
  select id,instance_code into strict item,code from crm_private.markdown_kufar_inventory
    where stage='ready' and jsonb_array_length(photos)>=2 order by id limit 1;

  perform set_config('request.jwt.claims', jsonb_build_object('sub',staff_id,'role','authenticated')::text,true);
  first_page := public.markdown_kufar_inventory_v2(p_limit=>1);
  second_page := public.markdown_kufar_inventory_v2(p_limit=>1,p_offset=>1);
  if first_page->>'contact_mode'<>'chat_only' or first_page->>'seller_kind'<>'company'
      or first_page->>'contact'<>'Евгений' or (first_page->>'owner')::boolean
      or first_page->'items'->0->>'id'=second_page->'items'->0->>'id'
      or (first_page->>'total')::int <> (select count(*) from crm_private.markdown_kufar_inventory where available and jsonb_array_length(photos)>0)
  then raise exception 'Incorrect scope, contact settings or pagination';end if;
  detail := public.markdown_kufar_inventory_v2(p_item=>item)->'items'->0;
  rev := detail->>'revision';
  if detail->>'stage'<>'ready' or jsonb_array_length(detail->'photos') < 2
      or (public.markdown_kufar_inventory_v2(p_search=>code)->>'total')::int<>1
  then raise exception 'Missing unit details or search result';end if;
  begin
    perform public.markdown_kufar_record_v2(item,rev,'https://www.kufar.by/item/'||ad_id);
    raise exception 'Staff should not record external publications';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims','{}',true);
  begin
    perform public.markdown_kufar_inventory_v2();
    raise exception 'Unexpected anonymous inventory';
  exception when insufficient_privilege then null;
  end;
  if has_function_privilege('authenticated','public.markdown_kufar_queue_v1(uuid,boolean,text,smallint)','execute')
     or has_function_privilege('authenticated','public.markdown_kufar_approve_terms_v1(text,numeric,date,text)','execute')
     or has_function_privilege('anon','public.markdown_kufar_inventory_v2(uuid,text,text,integer,integer)','execute')
  then raise exception 'Unexpected access to the old feed or anonymous inventory';end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);

  -- Use one actual photo and temporarily classify the other photos as service labels.
  photo := (detail->'photos'->>0)::uuid;
  select photo_type,storage_path into strict original_kind,original_path from public.markdown_photos where id=photo;
  update public.markdown_photos set photo_type='label' where item_id=item and id<>photo and photo_type in ('overall','defect','box');
  detail := public.markdown_kufar_inventory_v2(p_item=>item)->'items'->0;
  if detail->>'stage' is distinct from 'ready' or detail->>'photo_count' is distinct from '1' then raise exception 'One verified photo should qualify';end if;
  update public.markdown_photos set photo_type='label' where id=photo;
  if (public.markdown_kufar_inventory_v2(p_item=>item)->>'total')::int<>0 then raise exception 'Service labels are not buyer photos';end if;
  update public.markdown_photos set photo_type=original_kind,unit_no=2 where id=photo;
  if (public.markdown_kufar_inventory_v2(p_item=>item)->>'total')::int<>0 then raise exception 'Different physical unit';end if;
  update public.markdown_photos set unit_no=1,storage_path=item||'/missing-fixture-'||gen_random_uuid() where id=photo;
  if (public.markdown_kufar_inventory_v2(p_item=>item)->>'total')::int<>0 then raise exception 'Missing storage file';end if;
  update public.markdown_photos set storage_path=original_path where id=photo;

  detail := public.markdown_kufar_inventory_v2(p_item=>item)->'items'->0;
  if detail->>'stage' is distinct from 'ready' then raise exception 'Restored photo must qualify automatically';end if;
  begin
    perform public.markdown_kufar_record_v2(item,rev,'https://www.kufar.by/item/'||ad_id);
    raise exception using errcode='23514', message='A stale photo revision was accepted';
  exception when raise_exception then null;
  end;
  rev := detail->>'revision';
  perform public.markdown_kufar_record_v2(item,rev,'https://www.kufar.by/item/'||ad_id);
  perform public.markdown_kufar_record_v2(item,rev,'https://www.kufar.by/item/'||ad_id);
  detail := public.markdown_kufar_inventory_v2(p_item=>item)->'items'->0;
  if detail->>'stage' is distinct from 'published' or detail->>'listing_id' is distinct from ad_id then raise exception 'Verified external link not recorded';end if;
  update public.markdown_items set condition_comment='Описание состояния экземпляра уточнено для проверки сверки.' where id=item;
  if public.markdown_kufar_inventory_v2(p_item=>item)->'items'->0->>'stage' is distinct from 'update' then raise exception 'Changed product must be reconciled';end if;
  update public.markdown_photos set photo_type='label' where id=photo;
  detail := public.markdown_kufar_inventory_v2(p_item=>item)->'items'->0;
  if detail->>'stage' is distinct from 'withdraw'
     or (public.markdown_kufar_inventory_v2(p_search=>code)->>'total')::int<>0
     or (public.markdown_kufar_inventory_v2(p_search=>code,p_filter=>'withdraw')->>'total')::int<>1
  then raise exception 'Last photo removed: hide from queue, flag existing external ad';end if;
  perform public.markdown_kufar_record_v2(item,detail->>'revision',ad_id,true);
  if (public.markdown_kufar_inventory_v2(p_item=>item)->>'total')::int<>0 then raise exception 'Removed listing remains in queue';end if;
  update public.markdown_photos set photo_type=original_kind where id=photo;
  update public.markdown_items set discount_set_at=null where id=item;
  detail := public.markdown_kufar_inventory_v2(p_item=>item)->'items'->0;
  if detail->>'stage' is distinct from 'incomplete' or detail->>'price' is not null then raise exception 'An unapproved price qualified';end if;
  update public.markdown_items set is_active=false where id=item;
  if (public.markdown_kufar_inventory_v2(p_item=>item)->>'total')::int<>0 then raise exception 'An unavailable item qualified';end if;
end $test$;
rollback;
