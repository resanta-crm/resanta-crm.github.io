-- Keep elevated implementation in the existing non-exposed schema.
ALTER FUNCTION public.crm_stand_visit_advice_v1(uuid,text,text,uuid,date) SET SCHEMA private;
ALTER FUNCTION public.crm_stands_route_plan_v1(date) SET SCHEMA private;

CREATE FUNCTION public.crm_stand_visit_advice_v1(
  p_placement_id uuid,p_photo_path text,p_action_key text DEFAULT NULL,
  p_route_id uuid DEFAULT NULL,p_visit_date date DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $fn$
  SELECT private.crm_stand_visit_advice_v1(p_placement_id,p_photo_path,p_action_key,p_route_id,p_visit_date)
$fn$;
REVOKE ALL ON FUNCTION public.crm_stand_visit_advice_v1(uuid,text,text,uuid,date) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.crm_stand_visit_advice_v1(uuid,text,text,uuid,date) TO authenticated;

CREATE FUNCTION public.crm_stands_route_plan_v1(p_visit_date date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $fn$
  SELECT private.crm_stands_route_plan_v1(p_visit_date)
$fn$;
REVOKE ALL ON FUNCTION public.crm_stands_route_plan_v1(date) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.crm_stands_route_plan_v1(date) TO authenticated;
