create table crm_private.visit_reviews_v2 (
 id uuid primary key default gen_random_uuid(),
 client_id uuid not null references public.clients(id),
 route_id uuid references public.route_plans(id),
 visit_id uuid unique references public.visits(id),
 task_id uuid unique references public.tasks(id),
 discussed_on date not null,
 director_id uuid not null references public.users(id),
 fact text not null,
 objection text not null default '',
 agreement text not null,
 closed_at timestamptz,
 updated_at timestamptz not null default now(),
 last_request uuid not null,
 check (visit_id is not null or task_id is not null)
);
create index visit_reviews_client_v2 on crm_private.visit_reviews_v2(client_id,discussed_on desc);
alter table crm_private.visit_reviews_v2 enable row level security;
revoke all on table crm_private.visit_reviews_v2 from public,anon,authenticated;

create function crm_private.visit_review_route_v2(v public.visits)
returns uuid language sql stable set search_path='' as $$
 select case when count(*)=1 then min(candidate.id::text)::uuid end
 from (
  select r.id from public.route_plans r
  where r.manager_name=coalesce(nullif(v.manager_name,''),(select name from public.users where id=v.manager_id))
    and (r.client_id=v.client_id or v.client_id=any(coalesce(r.linked_client_ids,'{}'::uuid[])))
    and not coalesce(r.is_network_point,false) and r.network_point_id is null
    and (
      r.id::text=nullif(v.route_plan_id,'') or
      (nullif(v.route_plan_id,'') is null and r.linked_visit_id::text=v.id::text) or
      (nullif(v.route_plan_id,'') is null and not coalesce(r.removed,false) and
       (r.approved or r.review_status='approved') and r.visit_date=v.date)
    )
 ) candidate
$$;

create function crm_private.visit_review_target_v2(p_visit uuid,p_task uuid)
returns table(client_id uuid,route_id uuid,visit_id uuid,task_id uuid,source_day date,manager_name text)
language plpgsql stable set search_path='' as $$
declare t public.tasks; a public.crm_task_assignments_v5; v public.visits; r uuid; candidates uuid[];
begin
 if (p_visit is null)=(p_task is null) then raise exception 'VISIT_REVIEW_TARGET'; end if;
 if p_task is not null then
  select * into t from public.tasks where id=p_task;
  if not found or not public.crm_tasks_access_v4(t.client_id,t.manager_name) then
   raise exception 'VISIT_REVIEW_FORBIDDEN' using errcode='42501';
  end if;
  select * into a from public.crm_task_assignments_v5 a1 where a1.task_id=t.id;
  select coalesce(a.route_id,(select k.route_id from public.crm_task_contracts_v4 k where k.task_id=t.id)) into r;
  if r is not null then
   select x.* into v from public.visits x where x.client_id=t.client_id
     and coalesce(nullif(x.manager_name,''),(select name from public.users where id=x.manager_id))=t.manager_name
     and not x.is_duplicate and ((x.date=coalesce(a.route_day,(select visit_date from public.route_plans where id=r))
      and crm_private.visit_review_route_v2(x)=r) or x.route_plan_id=r::text)
   order by (x.route_plan_id=r::text) desc nulls last,x.date desc,x.created_at desc,x.id limit 1;
  end if;
  return query select t.client_id,r,v.id,t.id,coalesce(v.date,a.route_day,t.due_date),t.manager_name;
 else
  select * into v from public.visits where id=p_visit and not is_duplicate;
  if not found or not public.crm_tasks_access_v4(v.client_id,v.manager_name) then
   raise exception 'VISIT_REVIEW_FORBIDDEN' using errcode='42501';
  end if;
  r:=crm_private.visit_review_route_v2(v);
  select array_agg(k.task_id) into candidates from public.crm_task_assignments_v5 k
   where k.kind='potential' and k.route_id=r and k.client_id=v.client_id and not k.cancelled;
  return query select v.client_id,r,v.id,case when cardinality(candidates)=1 then candidates[1] end,v.date,v.manager_name;
 end if;
end $$;

create function public.crm_visit_review_context_v2(p_route uuid,p_client uuid,p_before date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.users; target public.route_plans; previous jsonb; decisions jsonb; cutoff date; point_key text;
begin
 actor:=crm_private.visit_desk_actor_v1();
 if not public.crm_tasks_access_v4(p_client) then raise exception 'VISIT_REVIEW_FORBIDDEN' using errcode='42501'; end if;
 if p_route is not null then
  target:=crm_private.shelf_route_v6(p_client,p_route);
  point_key:=crm_private.task_shelf_point_v6(p_client,target);
 end if;
 cutoff:=coalesce(p_before,target.visit_date,(now() at time zone 'Europe/Minsk')::date+1);
 select coalesce(jsonb_agg(to_jsonb(x) order by x.date desc,x.id),'[]'::jsonb) into previous
 from (
  select v.id,v.date,left(v.result,140) result,left(v.text,1000) text,left(v.agreements,1000) agreements,left(v.objections,650) objections,
    case when point_key is not null and r.id is not null and crm_private.task_shelf_point_v6(p_client,r)=point_key then 'point' else 'client' end scope
  from public.visits v left join public.route_plans r on r.id=crm_private.visit_review_route_v2(v)
  where v.client_id=p_client and not v.is_duplicate and v.date<cutoff
  order by v.date desc,v.created_at desc,v.id limit 3
 ) x;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.discussed_on desc,x.updated_at desc),'[]'::jsonb) into decisions
 from (
  select f.id,f.discussed_on,f.updated_at,left(f.fact,600) fact,left(f.objection,400) objection,left(f.agreement,750) agreement,
    case when point_key is not null and r.id is not null and crm_private.task_shelf_point_v6(p_client,r)=point_key then 'point' else 'client' end scope
  from crm_private.visit_reviews_v2 f left join public.route_plans r on r.id=f.route_id
  where f.client_id=p_client and f.closed_at is not null and f.discussed_on<=cutoff
   and (p_route is null or f.route_id is null or (point_key is not null and r.id is not null
        and crm_private.task_shelf_point_v6(p_client,r)=point_key))
  order by f.discussed_on desc,f.updated_at desc,f.id limit 3
 ) x;
 return jsonb_build_object('visits',previous,'reviews',decisions);
end $$;

create function public.crm_visit_review_get_v2(p_visit uuid default null,p_task uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.users; x record; v public.visits; f crm_private.visit_reviews_v2; t public.tasks; r public.route_plans; potential boolean;
begin
 actor:=crm_private.visit_desk_actor_v1();
 select * into x from crm_private.visit_review_target_v2(p_visit,p_task);
 if x.visit_id is not null then select * into v from public.visits where id=x.visit_id; end if;
 if x.route_id is not null then select * into r from public.route_plans where id=x.route_id; end if;
 if x.task_id is not null then select * into t from public.tasks where id=x.task_id; end if;
 select a.kind='potential' and not a.cancelled into potential from public.crm_task_assignments_v5 a
  where a.task_id=x.task_id and t.review_status='approved' and not t.done
    and not exists(select from public.crm_task_contracts_v4 k where k.task_id=a.task_id);
 select * into f from crm_private.visit_reviews_v2 z
 where (z.visit_id=x.visit_id or z.task_id=x.task_id)
 order by (z.visit_id=x.visit_id) desc nulls last,z.updated_at desc limit 1;
 return jsonb_build_object('review',case when f.id is not null then to_jsonb(f)-'last_request' end,
  'potential_open',coalesce(potential,false),'task_report',nullif(t.fact_result,''),
  'can_close',x.visit_id is not null or coalesce(potential,false),
  'visit',case when v.id is not null then jsonb_build_object('id',v.id,'date',v.date,'result',v.result,'text',v.text,'agreements',v.agreements,'objections',v.objections) end,
  'history',public.crm_visit_review_context_v2(case when not coalesce(r.removed,false) and (r.approved or r.review_status='approved') then r.id end,x.client_id,coalesce(x.source_day,(now() at time zone 'Europe/Minsk')::date+1)));
end $$;

create function public.crm_visit_review_list_v2(p_since date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.users; result jsonb;
begin
 actor:=crm_private.visit_desk_actor_v1();
 if actor.role<>'boss' or p_since is null or p_since<(now() at time zone 'Europe/Minsk')::date-90 then
  raise exception 'VISIT_REVIEW_FORBIDDEN' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'visit_id',f.visit_id,'task_id',f.task_id,
  'client_id',f.client_id,'client_name',c.name,'manager_name',coalesce(v.manager_name,t.manager_name,c.manager_name),
  'source_day',coalesce(v.date,t.due_date,f.discussed_on),'address',coalesce(r.address,c.address),
  'closed_at',f.closed_at,'updated_at',f.updated_at) order by f.updated_at desc),'[]'::jsonb) into result
 from crm_private.visit_reviews_v2 f join public.clients c on c.id=f.client_id
 left join public.tasks t on t.id=f.task_id left join public.visits v on v.id=f.visit_id
 left join public.route_plans r on r.id=f.route_id
 where f.updated_at>=p_since::timestamp at time zone 'Europe/Minsk' and c.region='Витебск';
 return result;
end $$;

create function public.crm_visit_review_save_v2(p_visit uuid,p_task uuid,p_fact text,p_objection text,p_agreement text,p_close boolean,p_request uuid)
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
   return jsonb_build_object('review',to_jsonb(f)-'last_request','task',case when t.id is not null then to_jsonb(t) end);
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

revoke all on function crm_private.visit_review_route_v2(public.visits),crm_private.visit_review_target_v2(uuid,uuid) from public,anon,authenticated;
revoke all on function public.crm_visit_review_context_v2(uuid,uuid,date),public.crm_visit_review_get_v2(uuid,uuid),
 public.crm_visit_review_list_v2(date),public.crm_visit_review_save_v2(uuid,uuid,text,text,text,boolean,uuid) from public,anon;
grant execute on function public.crm_visit_review_context_v2(uuid,uuid,date),public.crm_visit_review_get_v2(uuid,uuid),
 public.crm_visit_review_list_v2(date),public.crm_visit_review_save_v2(uuid,uuid,text,text,text,boolean,uuid) to authenticated;

-- The former completion entry point continues to work for directors on cached clients.
create or replace function public.crm_task_complete_potential_v5(p_task uuid,p_fact text,p_next text,p_date date,p_achieved boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.crm_task_assignments_v5; result jsonb;
begin
 select * into a from public.crm_task_assignments_v5 where task_id=p_task;
 if not found or a.kind<>'potential' or a.cancelled then raise exception 'TASK_COMPLETE_FORBIDDEN' using errcode='42501'; end if;
 if p_achieved is not true then raise exception 'TASK_RESULT_REQUIRED'; end if;
 result:=public.crm_visit_review_save_v2(null,p_task,p_fact,'',p_next,true,gen_random_uuid());
 return result||jsonb_build_object('closed',true,'sale_confirmed',false);
end $$;
