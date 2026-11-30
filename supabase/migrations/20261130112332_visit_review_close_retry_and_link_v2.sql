-- Keep review closure idempotent and link records entered after the discussion.
create or replace function public.crm_visit_review_save_v2(p_visit uuid,p_task uuid,p_fact text,p_objection text,p_agreement text,p_close boolean,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.users; x record; f crm_private.visit_reviews_v2; a public.crm_task_assignments_v5; t public.tasks;
 today date:=(now() at time zone 'Europe/Minsk')::date; task_closed boolean:=false;
begin
 actor:=crm_private.visit_desk_actor_v1();
 if actor.role<>'boss' then raise exception 'VISIT_REVIEW_FORBIDDEN' using errcode='42501'; end if;
 if p_request is null or p_close is null or coalesce(length(btrim(p_fact)),0) not between 3 and 2000 or length(coalesce(p_objection,''))>2000
   or length(coalesce(p_agreement,''))>2000 or (p_close and coalesce(length(btrim(p_agreement)),0)<5) then
  raise exception 'VISIT_REVIEW_FIELDS'; end if;
 select * into x from crm_private.visit_review_target_v2(p_visit,p_task);
 perform pg_advisory_xact_lock(hashtextextended('visit-review:'||x.client_id::text,0));
 select * into f from crm_private.visit_reviews_v2 z
 where (z.visit_id=x.visit_id or z.task_id=x.task_id)
 order by (z.visit_id=x.visit_id) desc nulls last,z.updated_at desc limit 1 for update;
 if f.id is not null and f.task_id is not null and x.task_id is not null and f.task_id<>x.task_id then
  raise exception 'VISIT_REVIEW_DIFFERENT_TASK';
 end if;
 if f.id is not null and f.closed_at is not null then
  if f.last_request=p_request and f.director_id=actor.id then
   select * into t from public.tasks where id=f.task_id;
   return jsonb_build_object('review',to_jsonb(f)-'last_request','task',case when t.id is not null then to_jsonb(t) end,
    'potential_closed',coalesce(t.done,false) and exists(select from public.crm_task_events_v4 e
      where e.task_id=t.id and e.kind='potential_stage_completed' and e.payload->>'review_id'=f.id::text));
  end if;
  raise exception 'VISIT_REVIEW_ALREADY_CLOSED';
 end if;
 if x.task_id is not null then
  select * into a from public.crm_task_assignments_v5 where task_id=x.task_id for update;
  select * into t from public.tasks where id=x.task_id for update;
  if p_close and p_task is not null and x.visit_id is null and
    (a.kind is distinct from 'potential' or a.cancelled or t.review_status is distinct from 'approved' or t.done or
      exists(select from public.crm_task_contracts_v4 k where k.task_id=t.id)) then
   raise exception 'VISIT_REVIEW_ACTUAL_VISIT_REQUIRED';
  end if;
 end if;
 if f.id is null then
  insert into crm_private.visit_reviews_v2(client_id,route_id,visit_id,task_id,discussed_on,director_id,fact,objection,agreement,closed_at,last_request)
  values(x.client_id,x.route_id,x.visit_id,x.task_id,today,actor.id,btrim(p_fact),btrim(coalesce(p_objection,'')),btrim(coalesce(p_agreement,'')),
   case when p_close then now() end,p_request) returning * into f;
 else
  update crm_private.visit_reviews_v2 set director_id=actor.id,route_id=coalesce(f.route_id,x.route_id),fact=btrim(p_fact),objection=btrim(coalesce(p_objection,'')),
    agreement=btrim(coalesce(p_agreement,'')),closed_at=case when p_close then now() end,last_request=p_request,
    updated_at=now(),discussed_on=today,visit_id=coalesce(f.visit_id,x.visit_id),task_id=coalesce(f.task_id,x.task_id)
  where id=f.id returning * into f;
 end if;
 if p_close and a.kind='potential' and not a.cancelled and t.review_status='approved' and not t.done
   and not exists(select from public.crm_task_contracts_v4 k where k.task_id=t.id) then
  update public.tasks set done=true,result_achieved='yes',done_at=now(),closed_by=actor.name
   where id=t.id returning * into t;
  update public.crm_task_assignments_v5 set completed_at=coalesce(completed_at,now()) where task_id=t.id;
  task_closed:=true;
 end if;
 if p_close and t.id is not null then
  insert into public.crm_task_events_v4(task_id,kind,actor_id,payload)
   values(t.id,case when task_closed then 'potential_stage_completed' else 'visit_review_closed' end,actor.id,
    jsonb_build_object('fact',f.fact,'objection',f.objection,'agreement',f.agreement,'visit_id',f.visit_id,'review_id',f.id));
 end if;
 return jsonb_build_object('review',to_jsonb(f)-'last_request','task',case when t.id is not null then to_jsonb(t) end,'potential_closed',task_closed);
end $$;

create or replace function public.crm_visit_review_list_v2(p_since date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.users; result jsonb;
begin
 actor:=crm_private.visit_desk_actor_v1();
 if actor.role<>'boss' or p_since is null or p_since<(now() at time zone 'Europe/Minsk')::date-90 then
  raise exception 'VISIT_REVIEW_FORBIDDEN' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'visit_id',coalesce(f.visit_id,linked.visit_id),'task_id',f.task_id,
  'client_id',f.client_id,'client_name',c.name,'manager_name',coalesce(v.manager_name,t.manager_name,c.manager_name),
  'source_day',coalesce(v.date,linked.source_day,t.due_date,f.discussed_on),'address',coalesce(r.address,c.address),
  'closed_at',f.closed_at,'updated_at',f.updated_at) order by f.updated_at desc),'[]'::jsonb) into result
 from crm_private.visit_reviews_v2 f join public.clients c on c.id=f.client_id
 left join public.tasks t on t.id=f.task_id left join public.visits v on v.id=f.visit_id
 left join public.route_plans r on r.id=f.route_id
 left join lateral (
  select target.* from (
   select t.id where f.visit_id is null and t.id is not null and public.crm_tasks_access_v4(t.client_id,t.manager_name)
  ) lookup cross join lateral crm_private.visit_review_target_v2(null,lookup.id) target
 ) linked on true
 where f.updated_at>=p_since::timestamp at time zone 'Europe/Minsk' and c.region='Витебск';
 return result;
end $$;
