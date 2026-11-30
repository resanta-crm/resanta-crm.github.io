create or replace function crm_private.gps_days_for_review_v1(p_from date,p_to date)
returns table(manager_id uuid,manager text,work_date date,plans integer,workday_id uuid,active boolean)
language sql stable set search_path='' as $$
 with managers as (
  select u.id,u.name from public.users u where u.role='manager' and u.region='Витебск'
   and u.name in ('Ачинович','Руднев','Шкуран')
 ), points as (
  select m.id,r.visit_date as day,count(*)::integer plans
  from managers m join public.route_plans r on r.manager_name=m.name
  where r.visit_date between p_from and p_to and (r.approved or r.review_status='approved')
   and not coalesce(r.removed,false) and not coalesce(r.is_office_day,false)
  group by m.id,r.visit_date
 ), dates as (
  select id,day from points
  union select m.id,w.work_date from managers m join public.gps_workdays w on w.user_id=m.id
   where w.work_date between p_from and p_to
  union select m.id,v.date from managers m join public.visits v on coalesce(nullif(v.manager_name,''),(select name from public.users where id=v.manager_id))=m.name
   where v.date between p_from and p_to and not v.is_duplicate
 )
 select m.id,m.name,d.day,coalesce(pt.plans,0),w.id,
  d.day=timezone('Europe/Minsk',now())::date and coalesce(w.status='active',true)
 from dates d join managers m on m.id=d.id left join points pt on pt.id=d.id and pt.day=d.day
 left join lateral (
  select g.id,g.status from public.gps_workdays g where g.user_id=m.id and g.work_date=d.day
  order by (g.status='active') desc,g.started_at desc nulls last,g.id limit 1
 ) w on true
$$;

create or replace function public.crm_support_take_v2(p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.crm_support_tickets_v1; pending_plan uuid;
begin
 if not private.crm_support_approver_v1() then raise exception 'SUPPORT_FORBIDDEN' using errcode='42501';end if;
 select * into t from public.crm_support_tickets_v1 where id=p_id for update;
 if not found then raise exception 'SUPPORT_FORBIDDEN' using errcode='42501';end if;
 if t.status='in_progress' then return to_jsonb(t);end if;
 if t.status not in ('approved','awaiting_approval') or t.analyzed_revision<t.revision then raise exception 'SUPPORT_TAKE_STATE';end if;
 if t.status='awaiting_approval' then
  select id into pending_plan from public.crm_support_plans_v1
   where ticket_id=t.id and revision=t.revision and state='pending' order by created_at desc limit 1;
  if pending_plan is null then raise exception 'SUPPORT_TAKE_STATE';end if;
  perform public.crm_support_action_v1('approve',t.id,jsonb_build_object('plan_id',pending_plan));
 end if;
 update public.crm_support_tickets_v1 set status='in_progress',updated_at=now() where id=t.id returning * into t;
 insert into public.crm_support_events_v1(ticket_id,actor_id,kind,body)
 values(t.id,auth.uid(),'in_progress','Руководитель взял обращение в работу.');
 return to_jsonb(t);
end $$;
