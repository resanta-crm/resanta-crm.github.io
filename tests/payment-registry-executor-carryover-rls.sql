-- Run in the database with an administrative test connection. Rolls back all fixtures.
begin;
create temp table carryover_fixture(id uuid primary key);
with added as (
 insert into public.payment_registry(month,description,amount,status,expense_type)
 values ((date_trunc('month',now() at time zone 'Europe/Minsk')-interval '3 months')::date,
         'Регрессия переноса оплат d81d',1,'approved','office')
 returning id
) insert into carryover_fixture select id from added;
grant select on carryover_fixture to authenticated;

select set_config('request.jwt.claims',(
 select jsonb_build_object('sub',id,'email',email,'role','authenticated')::text
 from public.users where lower(email)='payushin_ar@resanta.ru'
),true);
set local role authenticated;
do $$
declare m date:=date_trunc('month',now() at time zone 'Europe/Minsk')::date;
begin
 if (public.payment_registry_list_v2(m,'approved','d81d','office',20,0)->>'total')::int<>0 then
  raise exception 'Executor carryover altered the approver month'; end if;
end$$;

reset role;
select set_config('request.jwt.claims',(
 select jsonb_build_object('sub',id,'email',email,'role','authenticated')::text
 from public.users where lower(email)='nesterov_py@resanta.ru'
),true);
set local role authenticated;
do $$
declare
 m date:=date_trunc('month',now() at time zone 'Europe/Minsk')::date;
 v_id uuid:=(select id from carryover_fixture);
 q jsonb; before_dashboard jsonb; after_dashboard jsonb;
begin
 q:=public.payment_registry_list_v2(m,'approved','d81d','office',20,0);
 if (q->>'total')::int<>1 or q->'rows'->0->>'id' is distinct from v_id::text
   or q->'rows'->0->>'is_carryover' is distinct from 'true' then
  raise exception 'Older invoice missing from queue'; end if;
 before_dashboard:=public.payment_registry_dashboard_v2(m,'office');
 if public.payment_registry_mark_paid_v1(v_id,'Тест с откатом')->>'status' is distinct from 'paid' then
  raise exception 'Could not mark approved invoice paid'; end if;
 if (public.payment_registry_list_v2(m,'approved','d81d','office',20,0)->>'total')::int<>0
   or (public.payment_registry_list_v2(m,'paid','d81d','office',20,0)->>'total')::int<>1 then
  raise exception 'Paid invoice did not move into the current paid tab'; end if;
 after_dashboard:=public.payment_registry_dashboard_v2(m,'office');
 if (after_dashboard->>'carryover_approved_count')::int<>(before_dashboard->>'carryover_approved_count')::int-1
   or (after_dashboard->>'paid_count')::int<>(before_dashboard->>'paid_count')::int+1 then
  raise exception 'Queue, paid tab and dashboard disagree'; end if;
 begin
  perform public.payment_registry_mark_paid_v1(v_id,'Повтор');
  raise exception 'Duplicate accepted';
 exception when raise_exception then
  if sqlerrm='Duplicate accepted' then raise; end if;
 end;
end$$;
reset role;
do $$begin
 if (select count(*) from public.payment_registry_payment_audit where payment_id=(select id from carryover_fixture))<>1 then
  raise exception 'Expected one audit event';
 end if;
end$$;

select 'PASS: three-month carryover, actor scope, current paid tab, dashboard reconciliation, no duplicate; rolled back' as result;
rollback;
