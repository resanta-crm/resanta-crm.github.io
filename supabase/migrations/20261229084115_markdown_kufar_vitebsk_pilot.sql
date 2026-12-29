-- The branch-scoped roster is populated from a verified 1C warehouse report.
create table crm_private.markdown_kufar_pilot (
  item_id uuid primary key references public.markdown_items(id),
  slot smallint not null unique check (slot between 1 and 5),
  stock_report date not null,
  tool_type smallint not null check (tool_type in (30,65,75,85,112)),
  condition_code smallint not null check (condition_code in (1,2)),
  checked_condition text not null,
  media_key uuid not null unique default gen_random_uuid(),
  queued_at timestamptz,
  queued_by uuid,
  report_state text check (report_state in ('published','rejected')),
  report_note text,
  report_revision text,
  report_at timestamptz
);
create table crm_private.markdown_kufar_terms (
  branch text primary key check (branch='Витебск'),
  amount_byn numeric(12,2) not null check (amount_byn>=0),
  offer text not null check (length(trim(offer)) between 1 and 250),
  valid_until date not null,
  phone text not null check (phone ~ '^[+]375(24|25|29|33|44)[0-9]{7}$'),
  feed_key uuid not null default gen_random_uuid(),
  approved_by uuid not null,
  approved_at timestamptz not null default now()
);
alter table crm_private.markdown_kufar_pilot enable row level security;
alter table crm_private.markdown_kufar_terms enable row level security;
revoke all on crm_private.markdown_kufar_pilot,crm_private.markdown_kufar_terms from public,anon,authenticated;

create function crm_private.markdown_kufar_actor() returns text
language sql stable security definer set search_path='' as $$
  select case when lower(u.email)='payushin_ar@resanta.ru' and u.role='boss' then 'owner' else 'staff' end
  from public.users u where u.id=(select auth.uid()) and u.region='Витебск'
    and u.access_scope='standard' and u.role in ('boss','manager','service_manager','office_manager')
$$;
revoke all on function crm_private.markdown_kufar_actor() from public,anon,authenticated;

create view crm_private.markdown_kufar_offers as
select p.*,i.nomenclature as title,i.instance_code,i.condition_comment as description,i.final_price as price,
 i.warranty_months,ph.photos,
 case when not i.is_active or i.status<>'active' or i.quantity<>1 or exists
  (select 1 from public.markdown_sale_events e where e.item_id=i.id and e.event_type='sale_claim' and e.status in ('pending','discrepancy','confirmed'))
  then 'Экземпляр снят с продажи'
  when i.review_status is distinct from 'priced' or not coalesce(i.final_price>0,false) or i.currency is distinct from 'BYN'
   or i.discount_set_at is null or lower(coalesce(trim(i.discount_set_by),'')) not in ('александр паюшин','payushin_ar@resanta.ru')
  then 'Требуется утверждённая цена Паюшина в BYN'
  when nullif(trim(i.condition_comment),'') is null then 'Добавьте описание состояния в карточку'
  when length(trim(i.nomenclature)) not between 2 and 100 or length(trim(i.condition_comment)) not between 20 and 3900 then 'Проверьте длину названия и описания для Kufar'
  when trim(i.condition_comment) is distinct from trim(p.checked_condition) then 'Проверьте состояние по обновлённому описанию'
  when not coalesce(ph.has_overall and ph.has_defect,false) then 'Нужны доступные фото общего вида и дефекта'
 end as issue,
 md5(jsonb_build_array(p.queued_at,p.condition_code,i.nomenclature,i.condition_comment,i.final_price,i.warranty_months,ph.photos)::text) as revision
from crm_private.markdown_kufar_pilot p join public.markdown_items i on i.id=p.item_id
cross join lateral (
 select jsonb_agg(jsonb_build_object('id',f.id,'path',f.storage_path,'version',f.updated_at) order by f.ord,f.created_at,f.id) photos,
   bool_or(f.ord=1) has_overall,bool_or(f.ord=2) has_defect
 from (select im.id,im.storage_path,im.created_at,o.updated_at,
    case im.photo_type when 'overall' then 1 when 'defect' then 2 else 3 end ord
   from public.markdown_photos im join storage.objects o on o.bucket_id='markdown-photos' and o.name=im.storage_path
   where im.item_id=i.id and im.unit_no=1 and split_part(im.storage_path,'/',1)=i.id::text
    and im.photo_type in ('overall','defect','box') and o.metadata->>'mimetype' in ('image/jpeg','image/png','image/webp')
   order by ord,im.created_at,im.id limit 15) f
) ph;
revoke all on crm_private.markdown_kufar_offers from public,anon,authenticated;

-- A sold/reserved item must stay out even if a later 1C correction reopens it.
create function crm_private.markdown_kufar_stop_item() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update crm_private.markdown_kufar_pilot set queued_at=null,queued_by=null,
  report_state=null,report_revision=null,report_note=null,report_at=null where item_id=new.id and queued_at is not null;
 return new;
end $$;
revoke all on function crm_private.markdown_kufar_stop_item() from public,anon,authenticated;
create trigger markdown_kufar_stop_item after update of status,is_active,quantity on public.markdown_items
for each row when (new.status is distinct from 'active' or not new.is_active or new.quantity<>1)
execute function crm_private.markdown_kufar_stop_item();

create function public.markdown_kufar_pilot_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor text:=crm_private.markdown_kufar_actor(); terms crm_private.markdown_kufar_terms; enabled boolean; items jsonb;
begin
 if actor is null then raise insufficient_privilege using message='Пилот доступен сотрудникам Витебска'; end if;
 select * into terms from crm_private.markdown_kufar_terms where branch='Витебск';
 enabled:=coalesce(terms.valid_until>=(now() at time zone 'Europe/Minsk')::date,false);
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',v.item_id,'instance_code',v.instance_code,'title',v.title,'price',v.price,'description',v.description,
   'condition',v.condition_code,'photos',coalesce((select jsonb_agg(x->'id') from jsonb_array_elements(v.photos) x),'[]'::jsonb),
   'issue',v.issue,'queued',v.queued_at is not null,'revision',v.revision,
   'state',case when v.issue is not null then 'blocked' when v.queued_at is null then 'draft'
      when not enabled then 'awaiting_tariff' when v.report_revision=v.revision then v.report_state else 'queued' end,
   'report',case when v.report_revision=v.revision and v.queued_at is not null then v.report_note end
 ) order by v.slot),'[]'::jsonb) into items from crm_private.markdown_kufar_offers v;
 return jsonb_build_object('items',items,'owner',actor='owner','enabled',enabled,
   'amount',terms.amount_byn,'until',terms.valid_until,'offer',terms.offer,
   'feed_key',case when actor='owner' and enabled then terms.feed_key end);
end $$;

create function public.markdown_kufar_queue_v1(p_item uuid,p_send boolean,p_revision text,p_condition smallint default null) returns void
language plpgsql security definer set search_path='' as $$
declare v crm_private.markdown_kufar_offers;
begin
 if crm_private.markdown_kufar_actor() is null then raise insufficient_privilege using message='Нет доступа к пилоту'; end if;
 if p_send is null then raise exception 'Укажите действие'; end if;
 perform 1 from public.markdown_items where id=p_item for update;
 perform 1 from crm_private.markdown_kufar_pilot where item_id=p_item for update;
 if not found then raise exception 'Экземпляр вне пилота Витебска'; end if;
 select * into v from crm_private.markdown_kufar_offers where item_id=p_item;
 if v.revision is distinct from p_revision then
   raise exception 'Карточка изменилась. Откройте её ещё раз';
 end if;
 if p_send and v.issue='Проверьте состояние по обновлённому описанию' and p_condition in (1,2) then
   update crm_private.markdown_kufar_pilot set condition_code=p_condition,checked_condition=v.description where item_id=p_item;
   select * into v from crm_private.markdown_kufar_offers where item_id=p_item;
 end if;
 if p_send and v.issue is not null then raise exception '%',v.issue; end if;
 if p_send=(v.queued_at is not null) and v.report_state is distinct from 'rejected' then return; end if;
 update crm_private.markdown_kufar_pilot set queued_at=case when p_send then clock_timestamp() end,
  queued_by=case when p_send then auth.uid() end,report_state=null,report_note=null,report_revision=null,report_at=null
 where item_id=p_item;
end $$;

create function public.markdown_kufar_approve_terms_v1(p_offer text,p_total numeric,p_until date,p_phone text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if crm_private.markdown_kufar_actor() is distinct from 'owner' then raise insufficient_privilege using message='Тариф согласует Александр Паюшин'; end if;
 if p_total is null or p_total<0 or p_total<>round(p_total,2) or p_until is null or p_until<(now() at time zone 'Europe/Minsk')::date
   or coalesce(trim(p_offer),'')='' or coalesce(p_phone,'') !~ '^[+]375(24|25|29|33|44)[0-9]{7}$' then raise exception 'Проверьте сумму за весь период, название тарифа, срок и рабочий телефон'; end if;
 insert into crm_private.markdown_kufar_terms(branch,amount_byn,offer,valid_until,phone,approved_by)
 values ('Витебск',p_total,trim(p_offer),p_until,p_phone,auth.uid())
 on conflict(branch) do update set amount_byn=excluded.amount_byn,offer=excluded.offer,valid_until=excluded.valid_until,
 phone=excluded.phone,approved_by=excluded.approved_by,approved_at=clock_timestamp();
end $$;

create function public.markdown_kufar_report_v1(p_item uuid,p_revision text,p_state text,p_note text) returns void
language plpgsql security definer set search_path='' as $$
declare v crm_private.markdown_kufar_offers;
begin
 if crm_private.markdown_kufar_actor() is distinct from 'owner' then raise insufficient_privilege using message='Подтвердите результат у руководителя'; end if;
 perform 1 from crm_private.markdown_kufar_pilot where item_id=p_item for update;
 select * into v from crm_private.markdown_kufar_offers where item_id=p_item;
 if not found or v.queued_at is null or v.issue is not null or v.revision is distinct from p_revision or not exists
  (select 1 from crm_private.markdown_kufar_terms where valid_until>=(now() at time zone 'Europe/Minsk')::date) then raise exception 'Обновите карточку. Текущая версия не ожидает отчёта'; end if;
 if p_state is null or p_state not in ('published','rejected') or length(coalesce(trim(p_note),'')) not between 1 and 500
  or (p_state='published' and trim(p_note) !~ '^https://(www[.])?kufar[.]by/item/[0-9]+/?$') then raise exception 'Укажите ссылку на объявление Kufar или причину отклонения'; end if;
 update crm_private.markdown_kufar_pilot set report_state=p_state,report_note=trim(p_note),report_revision=v.revision,report_at=now() where item_id=p_item;
end $$;
-- Only the importer gateway can read these narrowly scoped public payloads.
create function public.markdown_kufar_export_v1(p_key uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('phone',t.phone,'items',coalesce((
  select jsonb_agg(jsonb_build_object('id',replace(v.item_id::text,'-',''),'title',v.title,'description',v.description,
    'price',v.price,'condition',v.condition_code,'tool',v.tool_type,'months',case when i.warranty_active then v.warranty_months end,
    'media_key',v.media_key,'photos',(select jsonb_agg(jsonb_build_object('id',x->'id','version',x->'version'))
       from jsonb_array_elements(v.photos) x)) order by v.slot)
   from crm_private.markdown_kufar_offers v join public.markdown_items i on i.id=v.item_id
   where v.issue is null and v.queued_at is not null and t.valid_until>=(now() at time zone 'Europe/Minsk')::date
  ),'[]'::jsonb)) from crm_private.markdown_kufar_terms t where t.feed_key=p_key
$$;
create function public.markdown_kufar_asset_v1(p_key uuid,p_photo uuid) returns text
language sql stable security definer set search_path='' as $$
 select x->>'path' from crm_private.markdown_kufar_offers v cross join lateral jsonb_array_elements(v.photos) x
 where v.media_key=p_key and x->>'id'=p_photo::text and v.issue is null and v.queued_at is not null
  and exists(select from crm_private.markdown_kufar_terms where valid_until>=(now() at time zone 'Europe/Minsk')::date)
$$;
revoke all on function public.markdown_kufar_export_v1(uuid), public.markdown_kufar_asset_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.markdown_kufar_export_v1(uuid), public.markdown_kufar_asset_v1(uuid,uuid) to service_role;
revoke all on function public.markdown_kufar_pilot_v1(),public.markdown_kufar_queue_v1(uuid,boolean,text,smallint),
 public.markdown_kufar_approve_terms_v1(text,numeric,date,text),public.markdown_kufar_report_v1(uuid,text,text,text) from public,anon;
grant execute on function public.markdown_kufar_pilot_v1(),public.markdown_kufar_queue_v1(uuid,boolean,text,smallint),
 public.markdown_kufar_approve_terms_v1(text,numeric,date,text),public.markdown_kufar_report_v1(uuid,text,text,text) to authenticated;

-- Preserve the existing sale/1C path; add origin only for Vitebsk pilot units.
alter table public.markdown_sale_events drop constraint markdown_sale_events_sale_channel_check,
 add constraint markdown_sale_events_sale_channel_check check (sale_channel in ('crm_client','retail_other','system_1c','kufar'));
do $migration$
declare def text:=pg_get_functiondef('public.markdown_report_sale_v2(uuid,numeric,uuid,text,text,text)'::regprocedure);
 needle text:='elsif v_channel=''retail_other'' then';
begin
 if strpos(def,needle)=0 then raise exception 'Unexpected markdown sale implementation'; end if;
 execute replace(def,needle,$patch$elsif v_channel='kufar' then
    if crm_private.markdown_kufar_actor() is null or not exists
      (select 1 from crm_private.markdown_kufar_pilot where item_id=v_i.id) then
      raise exception 'Канал Kufar доступен только для пилота Витебска';
    end if;
    v_client_name:='Покупатель Kufar';
  elsif v_channel='retail_other' then$patch$);
end $migration$;
