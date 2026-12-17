begin;
do $$
declare
 director_id uuid; executor_id uuid; office_id uuid; manager_id uuid;
 first_id uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid(); pending_id uuid:=gen_random_uuid();
 request_id uuid:=gen_random_uuid(); paid_stamp timestamptz:=timestamptz '2024-12-02 18:00+03';
 report_month date:=date '2024-12-01'; transport_day date:=date '2024-12-02';
 document text:='Ведомость '||gen_random_uuid(); carrier_label text:='Тест перевозчика '||gen_random_uuid();
 data jsonb; first_link jsonb; repeated jsonb; carrier_row jsonb;
begin
 select id into strict director_id from public.users where lower(email)='payushin_ar@resanta.ru' and role='boss';
 select id into strict executor_id from public.users where lower(email)='nesterov_py@resanta.ru';
 select id into strict office_id from public.users where lower(email)='vitebsk@resanta.ru' and role='office_manager';
 select id into strict manager_id from public.users where name='Руднев' and role='manager';
 perform set_config('request.jwt.claims',json_build_object('sub',executor_id,'role','authenticated','email','nesterov_py@resanta.ru')::text,true);
 begin
  perform public.payment_transport_month_v1(report_month,array[first_id]);
  raise exception 'TRANSPORT_READ_BYPASSED';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claims',json_build_object('sub',director_id,'role','authenticated','email','payushin_ar@resanta.ru')::text,true);
 insert into public.payment_registry(id,month,category,description,expense_type,amount,currency,status,source_type,paid_at)
 values(first_id,report_month,'drivers','Акт за перевозку','transport',707,'BYN','paid','manual',paid_stamp),
       (second_id,report_month,'drivers','Доплата за перевозку','transport',100,'BYN','approved','manual',null),
       (pending_id,report_month,'drivers','Ожидает согласования','transport',1511,'BYN','submitted','manual',null);
 first_link:=public.payment_transport_confirm_v1(first_id,transport_day,document,carrier_label,42622,'',null,null,request_id);
 repeated:=public.payment_transport_confirm_v1(first_id,transport_day,document,carrier_label,42622,'',null,null,request_id);
 if repeated is distinct from first_link then raise exception 'TRANSPORT_RETRY';end if;
 perform public.payment_transport_confirm_v1(second_id,transport_day,lower(document),carrier_label,42622,'',null,null,gen_random_uuid());
 perform set_config('request.jwt.claims',json_build_object('sub',office_id,'role','authenticated','email','vitebsk@resanta.ru')::text,true);
 if not (public.payment_registry_context_v1()->>'can_confirm_transport')::boolean
   or (public.payment_registry_context_v1()->>'can_approve')::boolean
   or (public.payment_registry_context_v1()->>'can_pay')::boolean then raise exception 'TRANSPORT_OM_PERMISSION';end if;
 perform public.payment_transport_confirm_v1(pending_id,transport_day,document||' другой',carrier_label,40000,'',null,null,gen_random_uuid());
 begin
  perform public.payment_registry_decide_v1(pending_id,true,null);
  raise exception 'TRANSPORT_OM_APPROVAL_BYPASSED';
 exception when insufficient_privilege then null;
 end;
 data:=public.payment_transport_month_v1(report_month,array[first_id,second_id,pending_id]);
 if not exists(select 1 from jsonb_array_elements(data->'rows') x where (x->>'payment_id')::uuid=pending_id and x->>'confirmed_by'='Офис-менеджер Витебск') then raise exception 'TRANSPORT_OM_ACTOR';end if;
 perform set_config('request.jwt.claims',json_build_object('sub',manager_id,'role','authenticated')::text,true);
 begin
  perform public.payment_transport_month_v1(report_month,array[pending_id]);
  raise exception 'TRANSPORT_MANAGER_READ_BYPASSED';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.payment_transport_confirm_v1(pending_id,transport_day,document,carrier_label,42622,'',null,null,gen_random_uuid());
  raise exception 'TRANSPORT_MANAGER_WRITE_BYPASSED';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claims',json_build_object('sub',director_id,'role','authenticated','email','payushin_ar@resanta.ru')::text,true);
 data:=public.payment_transport_month_v1(report_month,array[first_id,second_id,pending_id]);
 select x into strict carrier_row from jsonb_array_elements(data->'carriers') x where x->>'carrier'=carrier_label;
 if (carrier_row->>'trips')::int is distinct from 1 or (carrier_row->>'shipment_byn')::numeric is distinct from 42622
  or (carrier_row->>'amount')::numeric is distinct from 807 then raise exception 'TRANSPORT_DUPLICATE_SHIPMENT';end if;
 if not exists(select 1 from jsonb_array_elements(data->'rows') x where (x->>'payment_id')::uuid=first_id
  and (x->>'percent')::numeric=round(70700::numeric/42622,4) and (x->>'over_limit')::boolean is false)
  or not exists(select 1 from jsonb_array_elements(data->'rows') x where (x->>'payment_id')::uuid=pending_id
  and (x->>'over_limit')::boolean is true) then raise exception 'TRANSPORT_RATIO';end if;
 if not exists(select 1 from public.payment_registry p where p.id=pending_id and p.status='submitted') or not exists(select 1 from public.payment_registry p where p.id=first_id and p.status='paid' and p.paid_at=paid_stamp)
  then raise exception 'TRANSPORT_CHANGED_PAID_STATE';end if;
end $$;
rollback;
