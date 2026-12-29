begin;
do $test$
declare
  unit crm_private.markdown_kufar_inventory;
  profile_url text := 'https://www.kufar.by/user/fixture';
  fixture_id text := '98888888888888888881';
  actual jsonb;
  reader uuid;
begin
  if has_function_privilege('authenticated','public.markdown_kufar_record_verified_v1(uuid,text,text,text)','execute')
     or has_function_privilege('anon','public.markdown_kufar_record_verified_v1(uuid,text,text,text)','execute') then
    raise exception 'Unexpected write access';
  end if;
  select v.* into strict unit from crm_private.markdown_kufar_inventory v
    where v.stage='ready' and not exists(select 1 from crm_private.markdown_kufar_listings l where l.item_id=v.id)
    order by v.id limit 1;
  select id into strict reader from public.users
    where region='Витебск' and role='manager' and access_scope='standard' order by id limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',reader,'role','authenticated')::text,true);
  perform public.markdown_kufar_record_verified_v1(unit.id,unit.revision,fixture_id,profile_url);
  perform public.markdown_kufar_record_verified_v1(unit.id,unit.revision,fixture_id,profile_url);
  actual:=public.markdown_kufar_inventory_v2(p_item=>unit.id,p_filter=>'live')->'items'->0;
  if actual->>'stage' is distinct from 'published' or actual->>'listing_id' is distinct from fixture_id then
    raise exception 'Confirmed listing not visible';
  end if;
  begin
    perform public.markdown_kufar_record_verified_v1(unit.id,unit.revision,'98888888888888888882',profile_url);
    raise exception using errcode='23514', message='Incorrect ad replaced an existing link';
  exception when raise_exception then null;end;
  update crm_private.markdown_kufar_listings set content_revision='changed' where item_id=unit.id;
  actual:=public.markdown_kufar_inventory_v2(p_item=>unit.id,p_filter=>'live')->'items'->0;
  if actual->>'stage' is distinct from 'update' then raise exception 'Live filter lost changed listing';end if;
  update crm_private.markdown_kufar_listings set state='removed' where item_id=unit.id;
  if (public.markdown_kufar_inventory_v2(p_item=>unit.id,p_filter=>'live')->>'total')::int<>0 then
    raise exception 'Removed listing visible';
  end if;
end $test$;
rollback;
