begin;
create table private.route_watch_v1 (
 id uuid primary key default gen_random_uuid(),
 actor uuid not null, worker uuid not null, day date not null, ref text not null,
 kind text not null check (kind in ('plan','order','visit','reason','review','confirm','survey','card')),
 title text not null, lat double precision not null, lng double precision not null,
 note text not null, followup date, duration integer,
 created_at timestamptz not null default clock_timestamp()
);
create index route_watch_worker_day on private.route_watch_v1(worker,day,created_at);
create index route_watch_point on private.route_watch_v1(worker,ref,created_at desc);
alter table private.route_watch_v1 enable row level security;
revoke all on private.route_watch_v1 from public,anon,authenticated;
create function private.route_watch_api_v1(p_worker text,p_day date,p_event jsonb)
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='5s' as $$
declare
 uid uuid:=auth.uid();
 actor public.users; worker public.users;
 scope text; roster jsonb; summary jsonb;
 month_start date:=date_trunc('month',p_day)::date; result jsonb;
 v_kind text:=p_event->>'kind'; v_ref text:=p_event->>'ref';
 y float8; x float8; nowday date:=(now() at time zone 'Europe/Minsk')::date;
 mins int; 
begin
 select * into actor from public.users u where u.id=uid and u.email=public.current_user_email();
 if not found or p_day is null or not isfinite(p_day) or p_day not between nowday-730 and nowday+365 then raise exception 'WATCH_SCOPE' using errcode='42501';end if;
 scope:=private.crm_stands_role_v236346();
 if actor.role='manager' and actor.access_scope='standard' then scope:='self';
 elsif actor.role is distinct from 'boss' or scope is null or scope not in ('df','dfs') then raise exception 'WATCH_ROLE' using errcode='42501';end if;
 select jsonb_agg(u.name order by u.name) into roster from public.users u where u.role='manager'and u.access_scope='standard'
  and (scope='dfs' or scope='df' and u.region=actor.region or scope='self' and u.id=uid);
 if p_worker is null and p_event is null then
  if scope in ('df','dfs') then
   with staff as (
    select u.id,u.name from public.users u where roster ? u.name and u.role='manager' and u.access_scope='standard'
   ), calendar as(
    select t.worker,count(*)filter(where t.kind='plan') zones,
      count(*)filter(where t.kind='survey') done,
      count(distinct t.ref)filter(where t.kind='visit') negotiations,
      count(*)filter(where t.kind='confirm') confirmed,
      count(*)filter(where t.kind='order'and t.followup<nowday and not exists(
         select 1 from private.route_watch_v1 v where v.worker=t.worker and v.ref=t.ref and v.kind='visit' and v.day between t.followup and nowday)) delayed
    from private.route_watch_v1 t where t.day>=month_start and t.day<(month_start+interval '1 month')::date and t.worker in(select id from staff)group by t.worker
   ), summary_days as(
    select r.manager_name,count(*) planned,count(*)filter(where exists(
      select 1 from public.visits v where v.route_plan_id=r.id::text and v.manager_name=r.manager_name and v.date=r.visit_date
       and not coalesce(v.is_duplicate,false) and v.gps_status='confirmed'
    )) visited from public.route_plans r where r.manager_name in(select name from staff)
     and r.visit_date>=month_start and r.visit_date<(month_start+interval '1 month')::date
     and not coalesce(r.removed,false)and not coalesce(r.is_office_day,false)group by r.manager_name
   )
   select jsonb_agg(jsonb_build_object('name',s.name,'plan',d.planned,'visits',d.visited,
     'zones',c.zones,'done',c.done,'contacts',c.negotiations,'late',c.delayed,'confirmed',c.confirmed)order by s.name)
     into summary from staff s left join calendar c on c.worker=s.id left join summary_days d on d.manager_name=s.name;
  end if;
  return jsonb_build_object('monthly',coalesce(summary,'[]'::jsonb),'role',scope,'staff',coalesce(roster,'[]'::jsonb),'uid',uid);end if;
 if not coalesce(roster ? p_worker,false)then raise exception 'WATCH_SCOPE' using errcode='42501';end if;
 if (select count(*)from public.users u where u.name=p_worker)<>1 then raise exception 'WATCH_ID';end if;
 select * into strict worker from public.users u where u.name=p_worker and u.role='manager' and u.access_scope='standard';
 if p_event is not null then
  if jsonb_typeof(p_event)<>'object'or octet_length(p_event::text)>5000 or v_kind is null or v_ref is null
   or v_ref !~ '^(n[0-9]{1,14}|w[0-9]{1,14}|c[0-9a-f-]{36}|z[0-9.-]{3,48}|m[0-9a-f-]{36})$'
   or nullif(btrim(p_event->>'title'),'')is null or length(p_event->>'title')>180
   or nullif(btrim(p_event->>'note'),'')is null or length(p_event->>'note')>950
   or (v_kind in ('plan','order','review','confirm') and scope not in ('df','dfs'))
   or (v_kind in ('visit','reason','survey','card') and worker.id<>uid)
   or (v_kind in ('plan','order') and p_day<nowday)
   or (v_kind in ('visit','reason','survey','confirm','review')and p_day>nowday)
   or (v_kind='confirm' and length(btrim(p_event->>'note'))<12)
   or (v_kind in ('plan','survey')) is distinct from (left(v_ref,1)='z')
   or v_kind not in ('plan','order','visit','reason','survey','review','confirm','card')
   then raise exception 'WATCH_INVALID' using errcode='22023';end if;
  y:=(p_event->>'lat')::float8;x:=(p_event->>'lng')::float8;
  if y is null or x is null or y not between 51 and 57 or x not between 23 and 33 then raise exception 'WATCH_COORD';end if;
  if v_kind='order' and (p_event->>'followup') is null then raise exception 'WATCH_DATE';end if;
  if (p_event->>'followup') is not null and (not isfinite((p_event->>'followup')::date)or (p_event->>'followup')::date not between nowday and nowday+365)then raise exception 'WATCH_DATE';end if;
  if left(v_ref,1)='c'and not exists(select 1 from public.clients c where c.id=substr(v_ref,2)::uuid and c.manager_name=p_worker)then raise exception 'WATCH_OWNER';end if;
  perform pg_advisory_xact_lock(hashtextextended('watch:'||v_ref||p_day,0));
  if v_kind in ('plan','order')and exists(select 1 from private.route_watch_v1 t where t.ref=v_ref and t.day=p_day and t.kind=v_kind)then raise exception 'WATCH_DUPLICATE';end if;
  if v_kind='survey' and not exists(select 1 from private.route_watch_v1 t where t.worker=uid and t.day=p_day and t.ref=v_ref and t.kind='plan'and t.lat=y and t.lng=x)then raise exception 'WATCH_PLAN';end if;
  if v_kind='confirm'and exists(select 1 from private.route_watch_v1 t where t.worker=worker.id and t.day=p_day and t.ref=v_ref and t.kind='confirm')then raise exception 'WATCH_DUPLICATE';end if;
  if v_kind='confirm'and not exists(select 1 from private.route_watch_v1 t where t.worker=worker.id and t.day=p_day and t.ref=v_ref and t.kind in ('reason','review') and (t.actor<>uid or t.kind='review'))then raise exception 'WATCH_EVIDENCE';end if;
  if v_kind in ('visit','reason')and exists(select 1 from private.route_watch_v1 t where t.worker=worker.id and t.ref=v_ref and t.day=p_day and t.kind=v_kind and t.note=btrim(p_event->>'note') and t.created_at>now()-interval '2 minutes')then return jsonb_build_object('ok',true);end if;
  if v_kind='visit' then
   -- Do not infer meetings from a drive-by or gaps. Require a report plus a continuous stationary cluster.
   with near as (
    select recorded_at,lag(recorded_at)over(order by recorded_at) prev
    from public.gps_track_points
    where user_id=uid and recorded_at>=p_day::timestamp at time zone 'Europe/Minsk'
    and recorded_at<(p_day+1)::timestamp at time zone 'Europe/Minsk'
    and is_valid and not coalesce(is_mock,false) and accuracy between 0 and 40 and speed between 0 and 0.8
    and ((lat-y)*111195)^2+((lng-x)*111195*cos(radians(y)))^2<=2500
   ),grp as(select *,sum(case when prev is null or recorded_at-prev>interval '60 seconds'then 1 else 0 end)over(order by recorded_at) as g from near)
   select floor(extract(epoch from max(recorded_at)-min(recorded_at))/60)::int into mins from grp group by g having count(*)>=4 and max(recorded_at)-min(recorded_at)>=interval '3 minutes'order by max(recorded_at)-min(recorded_at) desc limit 1;
  end if;
  insert into private.route_watch_v1(actor,worker,day,ref,kind,title,lat,lng,note,followup,duration)
   values(uid,worker.id,p_day,v_ref,v_kind,btrim(p_event->>'title'),y,x,btrim(p_event->>'note'),(p_event->>'followup')::date,mins);
  return jsonb_build_object('ok',true);
 end if;
 with selected as (
   select c.id,c.name,c.tt_name,c.code,c.phone,c.address,c.city,c.assortment,c.client_status,c.gps_lat,c.gps_lng,c.lat,c.lng,(select e.tax_id from public.client360_entity_clients_v1 l join public.client360_entities_v1 e on e.id=l.entity_id where l.client_id=c.id limit 1) tax,public.crm_tasks_legal_key_v4(c.id) lk
   from public.clients c where c.manager_name=p_worker and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
 ),sales as (
  select s.legal_key,min(r.report_day) first_sale,max(r.report_day) last_sale from public.crm_daily_sales_rows_v4 s join public.crm_daily_sales_runs_v4 r on r.id=s.run_id
  where s.legal_key in(select lk from selected union all select 'client:'||id from selected)and r.report_day<=nowday and s.revenue>0 group by 1
 ),pts as (
  select c.id,c.name,c.tt_name shop,c.tax,c.phone,coalesce(nullif(p.address,''),c.address) address,coalesce(nullif(p.city,''),c.city) city,left(c.assortment,140) goods,c.client_status status,
  coalesce(p.lat,c.gps_lat,c.lat)lat,coalesce(p.lng,c.gps_lng,c.lng)lng,least(s.first_sale,s2.first_sale) first_sale,greatest(s.last_sale,s2.last_sale) last_sale,p.id point
  from selected c left join public.route_physical_point_clients l on l.client_id=c.id
   left join public.route_physical_points p on p.id=l.point_id and p.manager_name=p_worker and p.active is not false
   left join sales s on s.legal_key=c.lk left join sales s2 on s2.legal_key='client:'||c.id
 ),dayplan as (
  select r.id,r.client_id,r.client_name,r.city,r.address,r.sort_order,r.route_lat,r.route_lng,r.planned_start,r.planned_end,r.planned_minutes,r.category,r.physical_point_id,r.visited
  from public.route_plans r where r.manager_name=p_worker and r.visit_date=p_day and not coalesce(r.removed,false) and not coalesce(r.is_office_day,false)
 ),history as (
  select v.id,v.client_id,v.route_plan_id,v.date,v.gps_lat,v.gps_lng,v.gps_status,left(v.result,135) result
  from public.visits v where v.manager_name=p_worker and v.date between p_day-180 and p_day and not coalesce(v.is_duplicate,false)
 ),events as (
  select t.id,t.ref,t.day,t.kind,t.title,t.lat,t.lng,t.note,t.followup,t.duration,t.created_at,
    coalesce(u.name,'—') author from private.route_watch_v1 t left join public.users u on u.id=t.actor
   where t.worker=worker.id and (t.day between date_trunc('month',p_day)::date-180 and (date_trunc('month',p_day)+interval '2 months')::date or t.followup=p_day)
 ),trace as (
  select recorded_at,round(lat::numeric,5) y,round(lng::numeric,5) x
  from public.gps_track_points where user_id=worker.id and recorded_at>=p_day::timestamp at time zone 'Europe/Minsk'
   and recorded_at<(p_day+1)::timestamp at time zone 'Europe/Minsk'and is_valid and not coalesce(is_mock,false) and accuracy between 0 and 50
  order by recorded_at limit 6000
 )
 select jsonb_build_object('uid',uid,'clients',coalesce((select jsonb_agg(p)from pts p),'[]'),
 'plan',coalesce((select jsonb_agg(d order by d.sort_order,d.id)from dayplan d),'[]'),
 'events',coalesce((select jsonb_agg(e order by created_at)from events e),'[]'),
 'visits',coalesce((select jsonb_agg(v order by date desc)from history v),'[]'),
 'gps',coalesce((select jsonb_agg(jsonb_build_array(trace.y,trace.x,extract(epoch from recorded_at)::int)order by recorded_at)from trace),'[]'))into result;
 return result;
end $$;
revoke all on function private.route_watch_api_v1(text,date,jsonb) from public,anon,authenticated;
grant execute on function private.route_watch_api_v1(text,date,jsonb) to authenticated;
create function public.crm_route_watch_v1(p_worker text,p_day date,p_event jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
 select private.route_watch_api_v1(p_worker,p_day,p_event)
$$;
revoke all on function public.crm_route_watch_v1(text,date,jsonb) from public,anon,authenticated;
grant execute on function public.crm_route_watch_v1(text,date,jsonb) to authenticated;
commit;
