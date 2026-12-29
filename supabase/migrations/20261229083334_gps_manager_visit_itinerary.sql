-- An employee's driving order references the approved visits. The approved plan remains authoritative.
create table private.gps_manager_itineraries_v1 (
  worker uuid not null references public.users(id),
  day date not null,
  stop_ids uuid[] not null,
  revision integer not null check (revision>0),
  primary key (worker,day)
);
alter table private.gps_manager_itineraries_v1 enable row level security;
revoke all on private.gps_manager_itineraries_v1 from public,anon,authenticated;

create function private.gps_visit_itinerary_v1(p_day date,p_worker text,p_order uuid[],p_revision integer)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, private as $$
declare
  actor public.users;
  employee public.users;
  scope text;
  allowed uuid[];
  submitted uuid[];
  stored private.gps_manager_itineraries_v1;
  origin jsonb;
  today date := (now() at time zone 'Europe/Minsk')::date;
begin
  select * into strict actor from public.users where id=auth.uid() and email=public.current_user_email();
  if actor.role='manager' and actor.access_scope='standard' then scope:='self';
  elsif actor.role='boss' then scope:=private.crm_stands_role_v236346();
  end if;
  if scope is null or scope not in ('self','df','dfs') or p_day is null or p_day not between today-730 and today+365 then
    raise exception 'ITINERARY_SCOPE' using errcode='42501';
  end if;
  select * into strict employee from public.users u where u.name=coalesce(p_worker,actor.name) and u.role='manager' and u.access_scope='standard'
    and (scope='self' and u.id=actor.id or scope='df' and u.region=actor.region or scope='dfs');
  if (select count(*) from public.users where name=employee.name)<>1 then raise exception 'ITINERARY_SCOPE' using errcode='42501';end if;
  if p_order is not null then
    if scope<>'self' or p_day<=today or cardinality(p_order) not between 1 and 60 then raise exception 'ITINERARY_SCOPE' using errcode='42501';end if;
    perform pg_advisory_xact_lock(hashtextextended(employee.id::text||p_day::text,0));
  end if;
  select coalesce(array_agg(id order by id),'{}') into allowed from public.route_plans
    where manager_name=employee.name and visit_date=p_day and not coalesce(removed,false) and not coalesce(is_office_day,false)
    and (approved is true or lower(review_status)='approved' or visited is true or linked_visit_id is not null);
  select * into stored from private.gps_manager_itineraries_v1 where worker=employee.id and day=p_day;
  if p_order is not null then
    select array_agg(v order by v) into submitted from unnest(p_order) v;
    if submitted is distinct from allowed then raise exception 'ITINERARY_PLAN_CHANGED' using errcode='22023';end if;
    if stored.stop_ids is distinct from p_order then
      if p_revision is distinct from coalesce(stored.revision,0) then raise exception 'ITINERARY_CONFLICT' using errcode='40001';end if;
      insert into private.gps_manager_itineraries_v1(worker,day,stop_ids,revision)
        values(employee.id,p_day,p_order,1)
        on conflict (worker,day) do update set stop_ids=excluded.stop_ids,revision=gps_manager_itineraries_v1.revision+1
        returning * into stored;
    end if;
  end if;
  if p_day>=today and scope='self' then
    select jsonb_build_array(confirmed_lat,confirmed_lng) into origin from public.gps_home_zones_v236417
      where user_id=actor.id and status='confirmed' and confirmed_lat between 51 and 57 and confirmed_lng between 23 and 33;
  end if;
  return jsonb_build_object('order',case when stored.stop_ids is not null and (select array_agg(v order by v) from unnest(stored.stop_ids) v)=allowed then to_jsonb(stored.stop_ids) else '[]'::jsonb end,
    'revision',coalesce(stored.revision,0),'origin',origin);
end $$;
revoke all on function private.gps_visit_itinerary_v1(date,text,uuid[],integer) from public,anon,authenticated;
grant execute on function private.gps_visit_itinerary_v1(date,text,uuid[],integer) to authenticated;
create function public.crm_gps_visit_itinerary_v1(p_day date,p_worker text default null,p_order uuid[] default null,p_revision integer default null)
returns jsonb language sql security invoker set search_path=pg_catalog as $$
  select private.gps_visit_itinerary_v1(p_day,p_worker,p_order,p_revision)
$$;
revoke all on function public.crm_gps_visit_itinerary_v1(date,text,uuid[],integer) from public,anon,authenticated;
grant execute on function public.crm_gps_visit_itinerary_v1(date,text,uuid[],integer) to authenticated;
