-- Match street and house within the linked client's outlets. A known city
-- distinguishes otherwise identical addresses in different towns.
CREATE FUNCTION private.crm_stand_address_key_v4(p_address text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT btrim(regexp_replace(
  regexp_replace(
   regexp_replace(replace(lower(p_address),'ё','е'),
    '(?<![[:alnum:]])(г[.]п|г|ул|д|аг|п|пос)[.][[:space:]]*',' ','g'),
   '[[:space:],]+(маг[.]|магазин)[[:space:]].*$','','i'),
  '[^[:alnum:]/]+',' ','g'))
$$;

CREATE FUNCTION private.crm_stand_address_matches_v4(p_stand text,p_city text,p_address text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH keys AS (
  SELECT private.crm_stand_address_key_v4(p_stand) AS stand,
   private.crm_stand_address_key_v4(p_city) AS city,
   private.crm_stand_address_key_v4(p_address) AS street
 )
 SELECT coalesce(street ~ '[[:alpha:]].* [0-9]+[[:alpha:]]?(/[0-9]+[[:alpha:]]?)?$' AND (
  stand=street OR (nullif(city,'') IS NOT NULL AND (
   stand=city||' '||street OR right(stand,length(city||' '||street)+1)=' '||city||' '||street
  ))
 ),false) FROM keys
$$;

CREATE OR REPLACE FUNCTION private.crm_stand_task_outlet_v2(p_placement_id uuid)
RETURNS TABLE(point_id uuid,address text,ambiguous boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN b.physical_point_id IS NOT NULL THEN links.explicit_point
             WHEN links.matches=1 THEN links.matched_point END,
        nullif(btrim(p.address),''),
        CASE WHEN b.physical_point_id IS NOT NULL THEN links.explicit_point IS NULL
             WHEN links.total=0 THEN nullif(btrim(p.address),'') IS NULL
             ELSE links.matches<>1 END
 FROM public.stand_placements_v236346 p
 LEFT JOIN public.stand_360_legal_bindings_v3 b ON b.placement_id=p.id
 CROSS JOIN LATERAL (
  SELECT count(*) AS total,
   min(pt.id::text) FILTER (WHERE pt.id=b.physical_point_id)::uuid AS explicit_point,
   count(*) FILTER (WHERE m.exact_address) AS matches,
   min(pt.id::text) FILTER (WHERE m.exact_address)::uuid AS matched_point
  FROM (
   SELECT DISTINCT l.point_id FROM public.route_physical_point_clients l
   WHERE l.client_id IN (p.client_id,b.legal_client_id)
  ) linked
  JOIN public.route_physical_points pt ON pt.id=linked.point_id
  CROSS JOIN LATERAL (SELECT private.crm_stand_address_matches_v4(p.address,pt.city,pt.address) AS exact_address) m
  WHERE pt.active IS NOT FALSE
 ) links
 WHERE p.id=p_placement_id
$$;

CREATE OR REPLACE FUNCTION private.crm_stand_task_route_v2(
 p_client_id uuid,p_manager text,p_point_id uuid,p_address text,p_preferred text
) RETURNS TABLE(route_id uuid,visit_date date)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT r.id,r.visit_date FROM public.route_plans r
 WHERE r.manager_name=p_manager AND r.visit_date>=timezone('Europe/Minsk',now())::date
   AND NOT coalesce(r.removed,false) AND NOT coalesce(r.visited,false)
   AND r.linked_visit_id IS NULL AND NOT coalesce(r.is_office_day,false) AND NOT coalesce(r.is_network_point,false)
   AND coalesce(r.review_status,'pending') NOT IN ('rejected','cancelled')
   AND (r.client_id=p_client_id OR p_client_id=ANY(r.linked_client_ids))
   AND ((p_point_id IS NOT NULL AND r.physical_point_id=p_point_id) OR
        (p_point_id IS NULL AND private.crm_stand_address_matches_v4(p_address,r.city,r.address)))
 ORDER BY (r.id::text IS NOT DISTINCT FROM p_preferred) DESC,r.visit_date,r.sort_order NULLS LAST,r.id LIMIT 1
$$;

REVOKE ALL ON FUNCTION private.crm_stand_address_key_v4(text),
 private.crm_stand_address_matches_v4(text,text,text) FROM PUBLIC,anon,authenticated;

-- Resolve points again when CRM creates, edits or moves a route stop.
CREATE OR REPLACE FUNCTION private.crm_stand_task_route_sync_v2()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE managers text[]; manager text; t record; outlet record; route record;
 affected_clients uuid[]:=ARRAY[]::uuid[]; affected_routes text[]:=ARRAY[]::text[];
BEGIN
 managers:=CASE TG_OP WHEN 'INSERT' THEN ARRAY[NEW.manager_name] WHEN 'DELETE' THEN ARRAY[OLD.manager_name]
                        ELSE ARRAY[OLD.manager_name,NEW.manager_name] END;
 IF TG_OP<>'INSERT' THEN
  affected_clients:=array_append(coalesce(OLD.linked_client_ids,ARRAY[]::uuid[]),OLD.client_id);
  affected_routes:=array_append(affected_routes,OLD.id::text);
 END IF;
 IF TG_OP<>'DELETE' THEN
  affected_clients:=affected_clients||array_append(coalesce(NEW.linked_client_ids,ARRAY[]::uuid[]),NEW.client_id);
  affected_routes:=array_append(affected_routes,NEW.id::text);
 END IF;
 FOR manager IN SELECT DISTINCT m FROM unnest(managers) m WHERE m IS NOT NULL ORDER BY m LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('stand-route:'||manager,0));
 END LOOP;
 FOR t IN
  SELECT x.id,x.client_id,x.manager_name,x.ai_selection_context,x.due_date
  FROM public.tasks x
  WHERE x.source='stand_advice' AND NOT coalesce(x.done,false) AND x.manager_name=ANY(managers)
    AND (x.client_id=ANY(affected_clients) OR x.ai_selection_context->>'route_id'=ANY(affected_routes))
    AND NOT (coalesce(x.ai_selection_context,'{}'::jsonb) ? 'completion_visit_id')
    AND NOT EXISTS (
     SELECT 1 FROM public.route_plans saved
     WHERE saved.id::text=x.ai_selection_context->>'route_id' AND saved.linked_visit_id IS NOT NULL
       AND x.review_status='approved'
    )
  FOR UPDATE
 LOOP
  SELECT * INTO outlet FROM private.crm_stand_task_outlet_v2((t.ai_selection_context->>'placement_id')::uuid);
  SELECT * INTO route FROM private.crm_stand_task_route_v2(t.client_id,t.manager_name,
      outlet.point_id,outlet.address,t.ai_selection_context->>'route_id') WHERE NOT outlet.ambiguous;
  IF (t.ai_selection_context->>'route_id',t.due_date,t.ai_selection_context->>'point_id',t.ai_selection_context->>'outlet_address')
   IS DISTINCT FROM (route.route_id::text,route.visit_date,outlet.point_id::text,
    CASE WHEN NOT outlet.ambiguous THEN outlet.address END)
  THEN
   UPDATE public.tasks SET due_date=route.visit_date,next_contact_date=route.visit_date,
    ai_selection_context=ai_selection_context||jsonb_build_object('route_id',route.route_id,'route_date',route.visit_date,
     'point_id',outlet.point_id,'outlet_address',CASE WHEN NOT outlet.ambiguous THEN outlet.address END)
   WHERE id=t.id;
  END IF;
 END LOOP;
 RETURN NULL;
END $$;

DROP TRIGGER crm_stand_task_route_sync_v2 ON public.route_plans;
CREATE TRIGGER crm_stand_task_route_sync_v2
AFTER INSERT OR DELETE OR UPDATE OF visit_date,manager_name,client_id,linked_client_ids,physical_point_id,
 city,address,removed,visited,linked_visit_id,review_status,is_office_day,is_network_point
ON public.route_plans FOR EACH ROW EXECUTE FUNCTION private.crm_stand_task_route_sync_v2();

CREATE INDEX tasks_stand_director_placement_v1
ON public.tasks ((ai_selection_context->>'placement_id'),(ai_selection_context->>'advice_key'))
WHERE source='stand_director';

-- This follows the same DFS → DF authority as the existing AI360 actions.
-- The personal room is resolved on the server and the task and message commit together.
CREATE FUNCTION private.crm_stand_director_assignment_v1(
 p_placement_id uuid,p_photo_path text,p_advice_key text,p_title text,p_instruction text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=(SELECT auth.uid());
 assignee constant uuid:='ba55dfe5-7e48-4f1f-b40e-674c7752fe1a';
 p public.stand_placements_v236346%rowtype;
 recipient_name text; room_id uuid; stand_ref text;
 selected jsonb; task_id uuid; message_id uuid; saved jsonb;
BEGIN
 IF actor IS DISTINCT FROM '544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid
  OR private.crm_stands_role_v236346() IS DISTINCT FROM 'dfs'
 THEN RAISE EXCEPTION 'Поручения ДФ доступны директору филиальной сети.' USING errcode='42501'; END IF;
 p:=private.crm_stands_v3_check(p_placement_id,p_advice_key IS NOT NULL);
 IF p.status NOT IN ('active','legacy_unreconciled') THEN
  RAISE EXCEPTION 'Стенд больше не активен.' USING errcode='22023';
 END IF;

 SELECT u.name,r.id INTO recipient_name,room_id
 FROM public.users u
 JOIN public.stand_roles_v236346 sr ON sr.user_id=u.id AND sr.stand_role='df'
 JOIN public.connect_rooms_v1 r ON r.kind='direct'
  AND r.direct_key=least(actor::text,assignee::text)||':'||greatest(actor::text,assignee::text)
 JOIN public.connect_room_members_v1 sender ON sender.room_id=r.id AND sender.user_id=actor
 JOIN public.connect_room_members_v1 recipient ON recipient.room_id=r.id AND recipient.user_id=assignee
 JOIN public.connect_permissions_v1 send_permission ON send_permission.user_id=actor AND send_permission.chat_enabled
 JOIN public.connect_permissions_v1 recv_permission ON recv_permission.user_id=assignee AND recv_permission.chat_enabled
 WHERE u.id=assignee AND u.role='boss' AND public.connect_active_staff_v1(actor)
   AND public.connect_active_staff_v1(assignee)
   AND NOT EXISTS (SELECT 1 FROM public.connect_room_members_v1 m
                   WHERE m.room_id=r.id AND m.user_id NOT IN (actor,assignee))
 FOR SHARE OF r,sender,recipient,send_permission,recv_permission;
 IF room_id IS NULL THEN
  RAISE EXCEPTION 'Личный диалог с директором филиала недоступен.' USING errcode='22023';
 END IF;
 IF p_advice_key IS NULL THEN
  SELECT coalesce(jsonb_object_agg(t.key,jsonb_build_object('done',t.done)),'{}'::jsonb) INTO saved
  FROM (
   SELECT DISTINCT ON (ai_selection_context->>'advice_key')
    ai_selection_context->>'advice_key' AS key,coalesce(done,false) AS done
   FROM public.tasks WHERE source='stand_director' AND manager_id=assignee
     AND ai_selection_context->>'placement_id'=p.id::text
     AND (NOT coalesce(done,false) OR ai_selection_context->>'photo_path'=p_photo_path)
   ORDER BY ai_selection_context->>'advice_key',coalesce(done,false),created_at DESC
  ) t;
  RETURN jsonb_build_object('assignee',recipient_name,'saved_tasks',saved);
 END IF;

 IF coalesce(length(p_advice_key),0) NOT BETWEEN 1 AND 160
    OR coalesce(length(btrim(p_title)),0) NOT BETWEEN 1 AND 160
    OR coalesce(length(btrim(p_instruction)),0) NOT BETWEEN 1 AND 2000
 THEN RAISE EXCEPTION 'Проверьте название и текст поручения.' USING errcode='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('stand-director:'||p.id::text||':'||p_advice_key,0));
 SELECT * INTO STRICT p FROM public.stand_placements_v236346 WHERE id=p.id FOR SHARE;
 SELECT t.id,(t.ai_selection_context->>'message_id')::uuid INTO task_id,message_id
 FROM public.tasks t WHERE t.source='stand_director' AND t.manager_id=assignee
  AND t.ai_selection_context->>'placement_id'=p.id::text AND t.ai_selection_context->>'advice_key'=p_advice_key
  AND (NOT coalesce(t.done,false) OR t.ai_selection_context->>'photo_path'=p_photo_path)
 ORDER BY coalesce(t.done,false),t.created_at DESC LIMIT 1;
 IF task_id IS NOT NULL THEN
  RETURN jsonb_build_object('assignee',recipient_name,'task_id',task_id,'message_id',message_id,'existing',true);
 END IF;
 SELECT item INTO selected FROM jsonb_array_elements(
  private.crm_stand_photo_review_v2(p.id,p_photo_path,NULL,NULL,NULL)->'recommendations'
 ) AS item WHERE item->>'key'=p_advice_key;
 IF selected IS NULL THEN
  RAISE EXCEPTION 'Рекомендация обновилась. Откройте карточку стенда заново.' USING errcode='22023';
 END IF;

 SELECT asset_code INTO stand_ref FROM public.stand_assets_v236346 WHERE id=p.asset_id;
 stand_ref:=concat_ws(' · ',nullif(stand_ref,''),nullif(p.client_name,''),nullif(p.address,''));
 message_id:=gen_random_uuid();
 INSERT INTO public.tasks(manager_id,manager_name,title,text,done,auto_generated,review_status,reviewed_at,
  source,basis,expected_result,ai_selection_context)
 VALUES(assignee,recipient_name,btrim(p_title),
  concat_ws(E'\n',nullif(stand_ref,''),btrim(p_instruction)),false,false,'approved',now(),
  'stand_director',selected->>'reason',btrim(p_instruction),
  jsonb_build_object('placement_id',p.id,'client_id',p.client_id,'advice_key',p_advice_key,
   'photo_path',p_photo_path,'confirmed_by',actor,'room_id',room_id,'message_id',message_id))
 RETURNING id INTO task_id;
 INSERT INTO public.connect_messages_v1(id,room_id,sender_id,body)
 VALUES(message_id,room_id,actor,concat_ws(E'\n',
  'Поручение ДФ · Стенды',nullif(left(stand_ref,500),''),btrim(p_title),btrim(p_instruction)));
 RETURN jsonb_build_object('assignee',recipient_name,'task_id',task_id,'message_id',message_id,'existing',false);
END $$;

CREATE FUNCTION public.crm_stand_director_assignment_v1(
 p_placement_id uuid,p_photo_path text,p_advice_key text DEFAULT NULL,
 p_title text DEFAULT NULL,p_instruction text DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT private.crm_stand_director_assignment_v1(p_placement_id,p_photo_path,p_advice_key,p_title,p_instruction)
$$;
REVOKE ALL ON FUNCTION private.crm_stand_director_assignment_v1(uuid,text,text,text,text),
 public.crm_stand_director_assignment_v1(uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.crm_stand_director_assignment_v1(uuid,text,text,text,text),
 public.crm_stand_director_assignment_v1(uuid,text,text,text,text) TO authenticated;
