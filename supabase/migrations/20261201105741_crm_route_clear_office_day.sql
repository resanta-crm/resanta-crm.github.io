-- Remove only the selected office markers. Keep route rows and the month workflow intact.
create function public.crm_route_clear_office_v1(
  p_manager text, p_day date, p_request uuid, p_marker_ids uuid[]
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  before_day jsonb;
  after_day jsonb;
  result jsonb;
  requested_ids uuid[];
  active_ids uuid[];
  cleared integer;
  uid uuid := auth.uid();
begin
  -- The day reader verifies the director and acquires the route editor's manager lock.
  before_day := public.crm_route_day_v1('read',p_manager,p_day);
  if p_request is null then raise exception 'ROUTE_REQUEST_REQUIRED'; end if;
  if p_day < (now() at time zone 'Europe/Minsk')::date then
    raise exception 'ROUTE_PAST_READ_ONLY';
  end if;
  requested_ids := array(select id from unnest(p_marker_ids) as markers(id) order by id);
  if cardinality(requested_ids) = 0 then raise exception 'ROUTE_OFFICE_CHANGED'; end if;

  select c.result into result
  from public.crm_route_changes_v1 c
  where c.request_id = p_request and c.actor_id = uid
    and c.manager_name = p_manager and c.route_date = p_day and c.action = 'clear_office'
    and c.result->'marker_ids' = to_jsonb(requested_ids);
  if found then return result; end if;

  select array_agg(r.id order by r.id) into active_ids
  from public.route_plans r
  where r.manager_name = p_manager and r.visit_date = p_day
    and r.is_office_day and not coalesce(r.removed,false);
  if active_ids is distinct from requested_ids then raise exception 'ROUTE_OFFICE_CHANGED'; end if;

  update public.route_plans r
  set removed = true, approved = false, review_status = 'superseded'
  where r.id = any(requested_ids) and r.manager_name = p_manager and r.visit_date = p_day
    and r.is_office_day and not coalesce(r.removed,false)
    and r.client_id is null and r.network_point_id is null and not coalesce(r.is_network_point,false)
    and not coalesce(r.visited,false) and r.linked_visit_id is null
    and r.link_status is distinct from 'verified_visit';
  get diagnostics cleared = row_count;
  if cleared <> cardinality(requested_ids) then raise exception 'ROUTE_OFFICE_PROTECTED'; end if;

  after_day := public.crm_route_day_v1('read',p_manager,p_day);
  result := jsonb_build_object('ok',true,'date',p_day,'rows',after_day->'rows',
    'office_removed',true,'marker_ids',requested_ids);
  insert into public.crm_route_changes_v1(
    request_id,actor_id,manager_name,route_date,action,before_rows,after_rows,result
  ) values (p_request,uid,p_manager,p_day,'clear_office',before_day->'rows',after_day->'rows',result);
  return result;
end;
$$;
revoke all on function public.crm_route_clear_office_v1(text,date,uuid,uuid[]) from public,anon;
grant execute on function public.crm_route_clear_office_v1(text,date,uuid,uuid[]) to authenticated;
