-- Keep property suffixes. A building or unit number must never match its base house.
CREATE OR REPLACE FUNCTION private.crm_stand_address_key_v4(p_address text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT regexp_replace(
  btrim(regexp_replace(
   regexp_replace(
    regexp_replace(translate(replace(lower(p_address),'ё','е'),'–—−','---'),
     '(?<![[:alnum:]])(г[.]п|г|ул|д|аг|п|пос)[.][[:space:]]*',' ','g'),
    '[[:space:],]+(маг[.]|магазин)[[:space:]].*$','','i'),
   '[^[:alnum:]/-]+',' ','g')),
  '([0-9]) ([[:alpha:]])(?= *[-/]|$)','\1\2','g')
$$;

CREATE OR REPLACE FUNCTION private.crm_stand_address_matches_v4(p_stand text,p_city text,p_address text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH keys AS (
  SELECT private.crm_stand_address_key_v4(p_stand) AS stand,
   private.crm_stand_address_key_v4(p_city) AS city,
   private.crm_stand_address_key_v4(p_address) AS street
 )
 SELECT coalesce(street ~ '[[:alpha:]].* [0-9]+[[:alpha:]]?([/-][0-9]+[[:alpha:]]?)?$' AND (
  stand=street OR (nullif(city,'') IS NOT NULL AND (
   stand=city||' '||street OR right(stand,length(city||' '||street)+1)=' '||city||' '||street
  ))
 ),false) FROM keys
$$;

-- Use the same outlet for the visit date, photo reminder and field assignment.
CREATE OR REPLACE FUNCTION private.crm_stand_visit_context_v1(p_placement_id uuid,p_today date)
RETURNS TABLE(last_visit_date date,next_visit_date date,next_route_id uuid,point_ambiguous boolean,
              photo_path text,photo_date date,photo_request_open boolean,remind_on_visit boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH stand AS (
  SELECT p.id,p.client_id,p.manager_name,p.status,p.last_control_photo_path,p.last_control_at,
   p.installation_photo_path,p.installed_at,o.point_id,o.address,o.ambiguous,
   (SELECT count(DISTINCT pc.point_id)<=1 FROM public.route_physical_point_clients pc
    WHERE pc.client_id=p.client_id) AS single_outlet
  FROM public.stand_placements_v236346 p
  CROSS JOIN LATERAL private.crm_stand_task_outlet_v2(p.id) o
  WHERE p.id=p_placement_id
 ),
 facts AS (
  SELECT s.*,
   coalesce(ph.storage_path,s.last_control_photo_path,s.installation_photo_path) evidence_path,
   coalesce(timezone('Europe/Minsk',ph.captured_at)::date,
    CASE WHEN s.last_control_photo_path IS NOT NULL THEN timezone('Europe/Minsk',s.last_control_at)::date END,
    CASE WHEN s.installation_photo_path IS NOT NULL THEN s.installed_at END) evidence_date,
   EXISTS (SELECT 1 FROM public.stand_360_photo_requests_v1 r
           WHERE r.placement_id=s.id AND r.status='open') request_open
  FROM stand s
  LEFT JOIN LATERAL (
   SELECT x.storage_path,x.captured_at
   FROM public.stand_photos_v236346 x
   WHERE x.placement_id=s.id AND nullif(x.storage_path,'') IS NOT NULL
     AND (x.stage IN ('control','install','installation') OR x.storage_path IN (s.last_control_photo_path,s.installation_photo_path))
   ORDER BY x.captured_at DESC NULLS LAST,x.created_at DESC,x.id LIMIT 1
  ) ph ON true
 )
 SELECT lv.date,nv.visit_date,nv.id,s.ambiguous,s.evidence_path,s.evidence_date,s.request_open,
  nv.id IS NOT NULL AND s.status IN ('active','legacy_unreconciled')
   AND (s.request_open OR s.evidence_path IS NULL OR s.evidence_date IS NULL OR nv.visit_date-s.evidence_date>30)
 FROM facts s
 LEFT JOIN LATERAL (
  SELECT v.date
  FROM public.visits v
  LEFT JOIN public.route_plans r ON r.id::text=v.route_plan_id
  WHERE v.date<=p_today AND NOT coalesce(v.is_duplicate,false)
    AND coalesce(v.result,'') !~* '(^call$|^phone$|звонок)'
    AND (v.client_id=s.client_id OR r.client_id=s.client_id OR s.client_id=ANY(r.linked_client_ids))
    AND NOT s.ambiguous
    AND ((s.point_id IS NOT NULL AND r.physical_point_id=s.point_id)
      OR (r.id IS NOT NULL AND s.point_id IS NULL AND private.crm_stand_address_matches_v4(s.address,r.city,r.address))
      OR (r.id IS NULL AND s.single_outlet AND v.client_id=s.client_id))
  ORDER BY v.date DESC LIMIT 1
 ) lv ON true
 LEFT JOIN LATERAL (
  SELECT r.id,r.visit_date
  FROM public.route_plans r
  WHERE r.manager_name=s.manager_name AND r.visit_date>=p_today
   AND (r.approved IS TRUE OR r.review_status='approved' OR r.published_at IS NOT NULL)
   AND NOT coalesce(r.removed,false) AND NOT coalesce(r.visited,false)
   AND coalesce(r.review_status,'pending') NOT IN ('rejected','cancelled')
   AND r.linked_visit_id IS NULL AND NOT coalesce(r.is_office_day,false) AND NOT coalesce(r.is_network_point,false)
   AND (r.client_id=s.client_id OR s.client_id=ANY(r.linked_client_ids))
   AND NOT s.ambiguous
   AND ((s.point_id IS NOT NULL AND r.physical_point_id=s.point_id)
     OR (s.point_id IS NULL AND private.crm_stand_address_matches_v4(s.address,r.city,r.address)))
  ORDER BY r.visit_date,r.sort_order NULLS LAST,r.id LIMIT 1
 ) nv ON true
$$;

-- Apply outlet checks to open legacy Vision tasks even when they already have a saved route.
-- The public reader still applies tasks RLS. This helper returns only a match for the caller's own task.
CREATE FUNCTION private.crm_stand_task_matches_saved_route_v4(p_task_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS (
  SELECT 1
  FROM public.tasks t
  JOIN public.stand_placements_v236346 p ON p.id::text=t.ai_selection_context->>'placement_id'
  JOIN public.route_plans r ON r.id::text=t.ai_selection_context->>'route_id'
  CROSS JOIN LATERAL private.crm_stand_task_outlet_v2(p.id) o
  WHERE t.id=p_task_id AND t.manager_id=(SELECT auth.uid())
   AND t.source IN ('stand_advice','stand_vision') AND NOT coalesce(t.done,false) AND t.review_status='approved'
   AND p.status IN ('active','legacy_unreconciled','return_requested')
   AND p.manager_name=t.manager_name AND r.manager_name=t.manager_name
   AND p.client_id=t.client_id AND (r.client_id=p.client_id OR p.client_id=ANY(r.linked_client_ids))
   AND NOT coalesce(r.removed,false) AND NOT coalesce(r.is_network_point,false) AND NOT coalesce(r.is_office_day,false)
   AND coalesce(r.review_status,'pending') NOT IN ('rejected','cancelled')
   AND ((t.source='stand_advice' AND t.ai_selection_context->>'completion_visit_id'=r.linked_visit_id::text AND r.linked_visit_id IS NOT NULL)
    OR (NOT o.ambiguous AND (
      (o.point_id IS NOT NULL AND r.physical_point_id=o.point_id)
      OR (o.point_id IS NULL AND private.crm_stand_address_matches_v4(o.address,r.city,r.address))
    )))
 )
$$;
REVOKE ALL ON FUNCTION private.crm_stand_task_matches_saved_route_v4(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.crm_stand_task_matches_saved_route_v4(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_stand_route_tasks_v2(p_route_ids uuid[])
RETURNS SETOF public.tasks LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT t.* FROM public.tasks t
 WHERE t.source IN ('stand_advice','stand_vision') AND t.manager_id=(SELECT auth.uid())
   AND NOT coalesce(t.done,false) AND t.review_status='approved'
   AND cardinality(p_route_ids)<=1000
   AND (t.ai_selection_context->>'route_id')=ANY(p_route_ids::text[])
   AND private.crm_stand_task_matches_saved_route_v4(t.id)
 ORDER BY t.created_at,t.id
$$;
