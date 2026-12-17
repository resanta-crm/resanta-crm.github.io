alter table public.crm_negotiation_training_v1
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid;

create or replace function public.crm_negotiation_archive_v1(
  p_actor uuid, p_workspace text, p_ids uuid[], p_archive boolean
) returns integer language plpgsql security invoker set search_path='' as $$
declare
  actor public.users%rowtype;
  matched integer;
  leased boolean;
begin
  select * into actor from public.users where id=p_actor;
  if actor.id is null or actor.role is distinct from 'boss' or actor.access_scope is distinct from 'standard'
    or p_workspace is null or p_workspace not in ('production','pilot')
    or (p_workspace='production' and actor.region is distinct from 'Витебск')
    or (p_workspace='pilot' and actor.id <> '544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid)
  then raise exception 'forbidden' using errcode='42501'; end if;
  if p_archive is null or coalesce(cardinality(p_ids),0) not between 1 and 100
    or cardinality(p_ids) <> (select count(distinct id) from unnest(p_ids) id)
  then raise exception 'invalid_ids' using errcode='22023'; end if;
  with locked as materialized (
    select n.id, n.busy_until,
      (n.archived_at is not null) is distinct from p_archive as needs_change
    from public.crm_negotiation_training_v1 n
    join public.users u on u.id=n.owner_id
    where n.id=any(p_ids) and n.workspace=p_workspace
      and (p_workspace='pilot' and n.owner_id=p_actor or
        p_workspace='production' and u.region=actor.region and u.access_scope='standard'
        and u.role in ('boss','manager'))
    order by n.id for update of n
  )
  select count(*),coalesce(bool_or(needs_change and busy_until>now()),false)
  into matched,leased from locked;
  if matched<>cardinality(p_ids) then raise exception 'forbidden' using errcode='42501'; end if;
  if leased then raise exception 'busy' using errcode='55P03'; end if;
  update public.crm_negotiation_training_v1
  set archived_at=case when p_archive then now() else null end,
      archived_by=case when p_archive then p_actor else null end,
      version=version+1
  where id=any(p_ids) and workspace=p_workspace
    and (archived_at is not null) is distinct from p_archive;
  return matched;
end;
$$;
revoke all on function public.crm_negotiation_archive_v1(uuid,text,uuid[],boolean) from public,anon,authenticated;
grant execute on function public.crm_negotiation_archive_v1(uuid,text,uuid[],boolean) to service_role;

CREATE OR REPLACE FUNCTION public.crm_negotiation_visit_effectiveness_v2(p_actor uuid, p_manager uuid, p_from date, p_to date, p_offset integer DEFAULT 0, p_recorded_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor public.users;
  today date := timezone('Europe/Minsk',now())::date;
  result jsonb;
begin
  select * into actor from public.users u where u.id=p_actor;
  if actor.id is null or actor.access_scope is distinct from 'standard'
      or actor.region is distinct from 'Витебск' or actor.role not in ('manager','boss')
      or (actor.role='manager' and coalesce(p_manager,p_actor)<>p_actor) then
    raise exception 'not_authorized' using errcode='42501';
  end if;
  if p_manager is not null and not exists(select 1 from public.users u
    where u.id=p_manager and u.region=actor.region and u.access_scope='standard'
      and u.role='manager') then
    raise exception 'not_authorized' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_from>p_to or p_to-p_from>366 then
    raise exception 'invalid_period' using errcode='22023';
  end if;

  with field_team as materialized (
    select u.id,u.name from public.users u
    where u.region=actor.region and u.access_scope='standard' and u.role='manager'
  ), staff as materialized (
    select * from field_team where actor.role='boss' or id=actor.id
  ), chosen as (
    select * from staff where p_manager is null or id=p_manager
  ), branch_visits as materialized (
    select v.*,c.name as client_name,c.manager_name as client_manager,
      public.crm_tasks_legal_key_v4(v.client_id) as legal_key
    from crm_private.negotiation_client_visits_v1 v
    join field_team s on s.id=v.manager_id
    join public.clients c on c.id=v.client_id
    where v.date between p_from and least(p_to+7,today)
  ), days as (
    select legal_key,date,count(*) as same_day,lead(date) over(partition by legal_key order by date) as next_visit
    from branch_visits group by legal_key,date
  ), windows as materialized (
    select v.*,s.name as manager_name,v.date+1 as window_from,
      least(v.date+7,d.next_visit-1) as window_to,
      d.same_day=1 and (actor.role='boss' or v.client_manager is not distinct from actor.name) as can_check
    from branch_visits v join chosen s on s.id=v.manager_id
    join days d on d.legal_key=v.legal_key and d.date=v.date
    where v.date<=p_to
  ), daily_cuts as materialized (
    select distinct on (r.report_day) r.id,r.report_day,r.source_message_at
    from public.crm_daily_sales_runs_v4 r
    where r.branch='Витебск' and r.report_day between p_from+1 and least(p_to+7,today-1)
      and r.source_message_at<=now()
    order by r.report_day,r.source_message_at desc,r.received_at desc,r.id desc
  ), roster_names as materialized (
    select c.name as title,public.crm_tasks_legal_key_v4(c.id) as legal_key from public.clients c
    union all
    select a.alias_name,public.crm_tasks_legal_key_v4(a.client_id) from public.client_aliases a
    union all
    select e.name,'entity:'||e.id from public.client360_entities_v1 e
  ), roster_keys as materialized (
    select public.crm_client_exact_key_v236204(title) as exact_name,
      public.crm_client_legal_key_v236374(title) as legal_name,legal_key
    from roster_names
  ), unresolved_names as materialized (
    select distinct r.client_name as title,public.crm_client_exact_key_v236204(r.client_name) as exact_name,
      public.crm_client_legal_key_v236374(r.client_name) as legal_name
    from daily_cuts c join public.crm_daily_sales_rows_v4 r on r.run_id=c.id where r.legal_key is null
  ), exact_matches as (
    select u.title,min(k.legal_key) as legal_key
    from unresolved_names u join roster_keys k on k.exact_name=u.exact_name and u.exact_name<>''
    group by u.title having count(distinct k.legal_key)=1
  ), matching_rows as materialized (
    select c.report_day,r.client_name,coalesce(r.legal_key,m.legal_key) as legal_key,r.qty,r.revenue
    from daily_cuts c join public.crm_daily_sales_rows_v4 r on r.run_id=c.id
    left join exact_matches m on r.legal_key is null and m.title=r.client_name
  ), ambiguous_days as materialized (
    select distinct r.report_day,k.legal_key
    from matching_rows r join unresolved_names u on u.title=r.client_name
    join roster_keys k on u.legal_name<>'' and k.legal_name=u.legal_name
    where r.legal_key is null
  ), daily_sales as materialized (
    select r.report_day,r.legal_key,sum(r.revenue) as turnover,bool_or(r.qty>0 and r.revenue>0) as shipped
    from matching_rows r
    join (select distinct w.legal_key from windows w where w.can_check) k on k.legal_key=r.legal_key
    group by r.report_day,r.legal_key
  ), visit_facts as (
    select w.*,facts.shipped,facts.turnover,
      case
        when not w.can_check or w.window_from>w.window_to then 'unattributed'
        when w.window_to>=today then 'observing'
        when facts.closed_days=w.window_to-w.window_from+1 then 'checked'
        else 'incomplete'
      end as outcome_state
    from windows w
    left join lateral (
      select coalesce(bool_or(s.shipped),false) as shipped,round(sum(s.turnover),2) as turnover,
        count(*) filter(where a.legal_key is null and c.source_message_at >=
          ((c.report_day+time '19:00') at time zone 'Europe/Minsk')) as closed_days
      from daily_cuts c left join daily_sales s on s.report_day=c.report_day and s.legal_key=w.legal_key
      left join ambiguous_days a on a.report_day=c.report_day and a.legal_key=w.legal_key
      where w.can_check and c.report_day between w.window_from and w.window_to
    ) facts on true
  ), records as materialized (
    select n.* from public.crm_negotiation_training_v1 n join chosen s on s.id=n.owner_id
    where n.workspace='production' and n.archived_at is null and (n.audio_parts is not null or n.audio_state='ready')
      and n.created_at >= (p_from::timestamp at time zone 'Europe/Minsk')
      and n.created_at < ((p_to+1)::timestamp at time zone 'Europe/Minsk')
  ), combined as materialized (
    select v.id as visit_id,v.date as day,v.manager_name,v.client_name,v.result,v.has_order,
      n.id as recording_id,n.audio_state,n.visit_followup as forecast,
      n.review->'visit_brief'->>'action' as coaching_action,
      jsonb_build_object('state',v.outcome_state,'from',v.window_from,'to',v.window_to,
        'shipped',v.shipped,'turnover',v.turnover) as outcome,v.created_at as sort_at
    from visit_facts v
    left join lateral (
      select n.id,n.audio_state,n.visit_followup,n.review from public.crm_negotiation_training_v1 n
      where n.workspace='production' and n.archived_at is null and n.owner_id=v.manager_id and n.visit_id=v.id
        and (n.audio_parts is not null or n.audio_state='ready')
      order by (n.visit_followup is not null) desc,n.created_at desc,n.id desc limit 1
    ) n on true
    union all
    select null,(n.created_at at time zone 'Europe/Minsk')::date,n.manager_name,n.prospect_name,
      null,null,n.id,n.audio_state,n.visit_followup,n.review->'visit_brief'->>'action',null,n.created_at
    from records n
    where not exists(select 1 from windows v where v.id=n.visit_id and v.manager_id=n.owner_id)
  ), paged as (
    select * from combined
    where not coalesce(p_recorded_only,false) or recording_id is not null
    order by day desc,sort_at desc,visit_id,recording_id
    limit 31 offset greatest(0,coalesce(p_offset,0))
  )
  select jsonb_build_object(
    'managers',coalesce((select jsonb_agg(to_jsonb(s) order by s.name) from staff s),'[]'::jsonb),
    'metrics',(select jsonb_build_object(
      'visits',count(*) filter(where visit_id is not null),
      'covered',count(*) filter(where visit_id is not null and recording_id is not null),
      'forecasts',count(*) filter(where visit_id is not null and forecast->>'outlook' in ('possible','agreed_next_step')),
      'with_forecast',count(*) filter(where visit_id is not null and forecast is not null),
      'interest',count(*) filter(where visit_id is not null and forecast->>'outlook'='possible'),
      'agreed',count(*) filter(where visit_id is not null and forecast->>'outlook'='agreed_next_step'),
      'positive_checked',count(*) filter(where outcome->>'state'='checked' and forecast->>'outlook' in ('possible','agreed_next_step')),
      'positive_shipped',count(*) filter(where outcome->>'state'='checked' and outcome->>'shipped'='true'
        and forecast->>'outlook' in ('possible','agreed_next_step')),
      'orders',count(*) filter(where has_order),
      'checked',count(*) filter(where outcome->>'state'='checked'),
      'shipped',count(*) filter(where outcome->>'state'='checked' and outcome->>'shipped'='true')
    ) from combined),
    'rows',coalesce((select jsonb_agg(to_jsonb(p)-'sort_at' order by day desc,sort_at desc,visit_id,recording_id) from paged p),'[]'::jsonb)
  ) into result;
  return result;
end $function$
;

CREATE OR REPLACE FUNCTION crm_action_private.inbox_v1(p_section text)
 RETURNS TABLE(section text, item_id text, title text, action text, period date, detail text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with actor as materialized (
    select u.id,u.name,lower(u.email) as email,u.role,u.region,coalesce(u.access_scope,'standard') as scope,
      timezone('Europe/Minsk',now())::date as today
    from public.users u where u.id=auth.uid() and auth.jwt()->>'is_anonymous' is distinct from 'true'
      and public.crm_access_legacy_read_v1() and u.role<>'auditor'
  ), route_requests as (
    select r.manager_name,date_trunc('month',r.visit_date)::date as month
    from public.route_plans r cross join actor a
    where (p_section is null or p_section='routes-boss') and a.role='boss' and a.scope='standard'
      and r.source='manager' and r.review_status='pending' and not coalesce(r.removed,false)
      and r.visit_date>=date_trunc('month',a.today)
    union
    select m.manager_name,(m.route_month||'-01')::date
    from public.route_month_workflow m cross join actor a
    where a.role='boss' and a.scope='standard' and (p_section is null or p_section='routes-boss')
      and m.status='joint_review' and m.route_month>=to_char(a.today,'YYYY-MM')
      and exists (select 1 from public.route_plans r where r.manager_name=m.manager_name
        and to_char(r.visit_date,'YYYY-MM')=m.route_month
        and not coalesce(r.removed,false) and not coalesce(r.visited,false)
        and not coalesce(r.approved,false) and coalesce(r.review_status,'pending')<>'approved')
  )
  select 'payment-registry',p.id::text,p.description,
    case p.status when 'draft' then 'Отправить на согласование' when 'submitted' then 'Согласовать'
      else 'Отметить оплату' end,p.due_date,null::text
  from crm_action_private.payments_v1() p where p_section is null or p_section='payment-registry'
  union all
  select 'routes-boss',r.manager_name||':'||r.month,r.manager_name,'Проверить маршрут',r.month,r.manager_name
  from route_requests r cross join actor a
  where exists(select 1 from public.users u where u.name=r.manager_name and u.role='manager'
    and coalesce(u.access_scope,'standard')='standard' and (u.region=a.region or a.region='Все филиалы'))
  union all
  select 'my-routes',r.manager_name||':'||r.route_month,'Проект маршрута','Проверить и отправить',
    (r.route_month||'-01')::date,r.manager_name
  from public.route_month_workflow r cross join actor a
  where (p_section is null or p_section='my-routes') and a.role='manager' and a.scope='standard'
    and r.manager_name=a.name and r.status='boss_draft' and r.route_month>=to_char(a.today,'YYYY-MM')
    and exists(select 1 from public.route_plans d where d.manager_name=r.manager_name
      and to_char(d.visit_date,'YYYY-MM')=r.route_month
      and not coalesce(d.removed,false) and not coalesce(d.visited,false) and not coalesce(d.approved,false)
      and coalesce(d.review_status,'pending')<>'approved')
  union all
  select 'promotions',p.id::text,p.title,
    case p.status when 'draft_manager' then 'Отправить на согласование'
      when 'rejected' then 'Доработать заявку' when 'approved' then 'Взять в работу'
      else 'Согласовать' end,p.start_date,p.client_name
  from public.promotions p cross join actor a
  where (p_section is null or p_section='promotions') and a.scope='standard' and (
    (a.role='boss' and a.email='sidarovich_kn@resanta.ru' and p.status='pending_df'
      and p.manager_submitted_by is not null and p.manager_submitted_at is not null)
    or (a.role='boss' and a.email='payushin_ar@resanta.ru' and p.status='pending_dfs')
    or (a.role='manager' and p.manager_name=a.name and p.status in ('draft_manager','rejected','approved') and p.end_date>=a.today)
  )
  union all
  select 'triovist',t.id::text,t.title,
    case t.status when 'pending_approval' then 'Согласовать' when 'awaiting_check' then 'Проверить результат'
      when 'new' then 'Принять в работу' else 'Продолжить задачу' end,t.period_month,t.group_name
  from public.triovist_ai_tasks t cross join actor a
  where (p_section is null or p_section='triovist') and t.director_closed_at is null and t.closed_at is null
    and t.period_month=date_trunc('month',a.today)::date
    and lower(t.manager_email) in ('aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru')
    and ((a.role='boss' and a.email='payushin_ar@resanta.ru' and t.status in ('pending_approval','awaiting_check'))
      or (a.role='manager' and a.scope='triovist' and lower(t.manager_email)=a.email
        and t.status in ('new','accepted','in_progress','overdue','partial')))
  union all
  select 'negotiations',n.id::text,n.prospect_name,
    case when n.review is null or n.review->>'summary_only'='true' then 'Разобрать запись' else 'Ответить на вопрос разбора' end,
    timezone('Europe/Minsk',n.created_at)::date,n.manager_name
  from public.crm_negotiation_training_v1 n cross join actor a
  where (p_section is null or p_section='negotiations') and a.scope='standard' and a.region='Витебск'
    and a.role in ('manager','boss') and n.workspace='production' and n.archived_at is null and n.audio_state='ready'
    and (a.id=n.owner_id or (a.role='boss' and exists(
      select 1 from public.users u where u.id=n.owner_id and u.region=a.region and u.access_scope='standard'
    )))
    and ((a.id=n.owner_id and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(n.review->'cases')='array'
        then n.review->'cases' else '[]'::jsonb end) entry where entry->'score'='null'::jsonb
    )) or ((n.review is null or n.review->>'summary_only'='true')
      and timezone('Europe/Minsk',n.created_at)::date >= date_trunc('month',a.today)::date and exists (
      select distinct line->>'speaker' from jsonb_array_elements(case when jsonb_typeof(n.transcript)='array'
        then n.transcript else '[]'::jsonb end) line
      where nullif(line->>'speaker','') is not null offset 1
    )))
  union all
  select 'markdown',i.id::text,i.nomenclature,
    case when a.email='payushin_ar@resanta.ru' and i.review_status='ready_for_pricing'
      then 'Назначить цену' else 'Выполнить поручение по уценке' end,null::date,i.article
  from public.markdown_items i cross join actor a
  where (p_section is null or p_section='markdown') and i.is_active and i.status='active'
    and ((a.email='payushin_ar@resanta.ru' and i.review_status='ready_for_pricing') or exists (
      select 1 from public.markdown_assignments m where m.item_id=i.id and m.manager_id=a.id
        and m.task_id is null and m.status in ('assigned','in_work')
    ))
  union all
  select 'markdown',e.id::text,i.nomenclature,
    case when a.email='service_vitebsk@resanta.ru' then 'Дать пояснение по уценке'
      when e.event_type='sale_claim' then 'Проверить расхождение' else 'Проверить пояснение МСЦ' end,
    timezone('Europe/Minsk',e.reported_at)::date,
    case when a.email='service_vitebsk@resanta.ru' then 'service_needed'
      when e.event_type='sale_claim' then 'discrepancy' else 'service_waiting' end
  from public.markdown_sale_events e join public.markdown_items i on i.id=e.item_id cross join actor a
  where (p_section is null or p_section='markdown') and (
    (a.email='service_vitebsk@resanta.ru' and e.event_type in ('unreported_reduction','unreported_exit')
      and e.status='open' and coalesce(e.service_review_status,'')<>'submitted')
    or (a.email='payushin_ar@resanta.ru' and (
      (e.event_type='sale_claim' and e.status='discrepancy')
      or (e.event_type in ('unreported_reduction','unreported_exit') and e.status='open'
        and e.service_review_status='submitted')
    ))
  )
  union all
  select 'warehouse-control',s.id::text,'УПД · '||coalesce(s.document_no,'без номера'),
    case s.status when 'draft' then 'Начать приёмку' else 'Проверить ход приёмки' end,s.document_date,'receiving'
  from public.warehouse_receiving_sessions s cross join actor a
  where (p_section is null or p_section='warehouse-control') and public.warehouse_receiving_can_access_v1()
    and public.warehouse_receiving_can_manage_v1() and s.warehouse='Витебск' and (s.status='active' or (s.status='draft' and s.document_date>=date_trunc('month',a.today)::date))
  union all
  select 'warehouse-control',o.id::text,'Счёт · '||coalesce(o.document_no,'без номера'),
    case o.status when 'draft' then 'Назначить ТСД' when 'device_setup_pending' then 'Подключить ТСД'
      else 'Проверить недостачу' end,o.document_date,'orders'
  from public.warehouse_pick_orders_v1 o cross join actor a
  where (p_section is null or p_section='warehouse-control') and
    (public.warehouse_pick_role_v1()='supervisor' or (public.warehouse_pick_role_v1()='office' and lower(o.creator_email)=a.email))
    and o.shipped_at is null and o.realized_at is null
    and (o.status='shortage' or (o.status in ('draft','device_setup_pending')
      and o.document_date>=date_trunc('month',a.today)::date))
  union all
  select 'support',t.id::text,'Обращение №'||t.number,
    case t.status when 'needs_info' then 'Дополнить обращение'
      when 'resolved' then 'Проверить исправление' else 'Согласовать план' end,null::date,t.section
  from public.crm_support_tickets_v1 t cross join actor a
  join public.crm_support_acl_v1 acl on acl.user_id=a.id and acl.allowed
  where (p_section is null or p_section='support') and (
    (t.reporter_id=a.id and t.status in ('needs_info','resolved'))
    or (acl.approver and t.status='awaiting_approval')
  );
$function$
;
