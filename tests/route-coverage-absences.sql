-- Run after migration with access to function definitions. Only temporary objects are used.
begin;
do $setup$
declare
  definition text := pg_get_functiondef('crm_private.route_coverage_core_v1(date,date,text,text[],boolean)'::regprocedure);
  relation text;
begin
  foreach relation in array array['users','clients','visits','route_plans','route_physical_point_clients','route_physical_points','manager_absences'] loop
    execute format('create temp table %I as select * from public.%I with no data',relation,relation);
    definition := replace(definition,'public.'||relation,'pg_temp.'||relation);
  end loop;
  definition := replace(definition,'crm_private.route_coverage_core_v1','pg_temp.fixture_coverage');
  definition := replace(definition,'auth.uid()','current_setting(''fixture.actor'')::uuid');
  execute definition;
end $setup$;

set local fixture.actor = '00000000-0000-0000-0000-000000000001';
insert into pg_temp.users(id,name,role) values
 ('00000000-0000-0000-0000-000000000001','Test Director','boss'),
 ('00000000-0000-0000-0000-000000000002','A','manager'),
 ('00000000-0000-0000-0000-000000000003','B','manager');
insert into pg_temp.manager_absences(manager_name,date_from,date_to,reason,status) values
 ('A','2026-10-05','2026-10-07','Отпуск','active'),
 ('A','2026-10-07','2026-10-08','Больничный','active'),
 ('A','2026-10-09','2026-10-09','Больничный','cancelled'),
 ('A','2026-10-10','2026-10-10','Командировка','active');

insert into pg_temp.route_plans(id,manager_name,visit_date,client_name,physical_point_key,approved)
select gen_random_uuid(),manager,make_date(2026,10,day),client,client,true
from (values
 ('A',5,'all-absent'),('A',7,'all-absent'),('A',8,'all-absent'),
 ('A',7,'rescheduled'),('A',12,'rescheduled'),
 ('A',5,'substitute'),('A',9,'cancelled'),('A',10,'trip'),('B',7,'other-manager'),
 ('A',5,'unconfirmed'),('A',6,'call-only')
) fixture(manager,day,client);
insert into pg_temp.visits(id,manager_name,route_plan_id,date,gps_status,result)
select gen_random_uuid(),'B',id::text,visit_date,
 case when client_name='unconfirmed' then 'pending' else 'confirmed' end,
 case when client_name='call-only' then 'call' else 'visit' end
from pg_temp.route_plans where client_name in ('substitute','unconfirmed','call-only');

do $validate$
declare
  x jsonb := pg_temp.fixture_coverage('2026-10-01','2026-10-31','all',null,true);
  all_excused jsonb := pg_temp.fixture_coverage('2026-10-08','2026-10-08','A',null,true);
  scoped jsonb := pg_temp.fixture_coverage('2026-10-01','2026-10-31','all',array['B'],false);
begin
  if not (x @> '{"original_planned_points":8,"excused_points":3,"planned_points":5,"covered_points":1,"due_points":5,"actual_points":1,"offplan_points":0}') then
    raise exception 'Incorrect period counts';
  end if;
  if not ((x->'excused_outlets') @> '[{"client":"all-absent"},{"client":"call-only"},{"client":"unconfirmed"}]'
    and jsonb_array_length(x->'excused_outlets')=3 and jsonb_array_length(x->'outlets')=5
    and (x->'outlets') @> '[{"client":"rescheduled","due":"2026-10-12"},{"manager":"A","client":"substitute","visited":"2026-10-05"},{"client":"cancelled"},{"client":"trip"},{"manager":"B","client":"other-manager"}]') then
    raise exception 'Incorrect drilldown, substitution or rescheduling';
  end if;
  if not ((x->'days'->'2026-10-07') @> '{"planned":1,"covered":0,"excused":2}' and
          (x->'days'->'2026-10-05') @> '{"planned":1,"covered":1,"excused":2}' and
          all_excused @> '{"planned_points":0,"covered_points":0,"excused_points":1,"missing_due":[]}') then
    raise exception 'Incorrect daily counts';
  end if;
  if not (scoped @> '{"planned_points":1,"covered_points":0,"excused_points":0}' and not (scoped ? 'excused_outlets')) then
    raise exception 'Team boundary or detail projection changed';
  end if;
  perform set_config('fixture.actor','00000000-0000-0000-0000-000000000003',true);
  begin
    perform pg_temp.fixture_coverage('2026-10-01','2026-10-31','all',null,true);
    raise exception 'Non-director read coverage';
  exception when insufficient_privilege then null;
  end;
end $validate$;
rollback;
