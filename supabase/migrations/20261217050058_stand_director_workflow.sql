-- Structured DFS -> DF assignments keep one CRM task and one original CONNECT message.
CREATE TABLE private.stand_director_workflow_v2 (
 task_id uuid PRIMARY KEY REFERENCES public.tasks(id),
 placement_id uuid NOT NULL REFERENCES public.stand_placements_v236346(id),
 author_id uuid NOT NULL,
 assignee_id uuid NOT NULL,
 room_id uuid NOT NULL REFERENCES public.connect_rooms_v1(id),
 message_id uuid NOT NULL UNIQUE REFERENCES public.connect_messages_v1(id),
 request_id uuid NOT NULL,
 state text NOT NULL DEFAULT 'sent' CHECK(state IN ('sent','in_progress','postponement','completed')),
 due_on date NOT NULL,
 proposed_due_on date,
 proposed_reason text,
 resume_state text CHECK(resume_state IN ('sent','in_progress')),
 linked_field_task_id uuid REFERENCES public.tasks(id),
 read_at timestamptz,
 revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(author_id,request_id)
);
CREATE INDEX ON private.stand_director_workflow_v2(placement_id);
CREATE INDEX ON private.stand_director_workflow_v2(room_id);
CREATE TABLE private.stand_director_events_v2 (
 task_id uuid NOT NULL REFERENCES private.stand_director_workflow_v2(task_id),
 event_key text NOT NULL,
 action text NOT NULL,
 actor_id uuid,
 note text,
 requested_date date,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(task_id,event_key)
);
ALTER TABLE private.stand_director_workflow_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.stand_director_events_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.stand_director_workflow_v2,private.stand_director_events_v2 FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.crm_stand_workflow_snapshot_v2(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT to_jsonb(w)||jsonb_build_object('title',t.title,'instruction',t.text,'expected_result',t.expected_result,
  'priority',t.priority,'assignee',t.manager_name,'author_name',(SELECT u.name FROM public.users u WHERE u.id=w.author_id),
  'result',t.result_achieved,
  'can_delegate',w.linked_field_task_id IS NULL,
  'field_task',(SELECT jsonb_build_object('id',f.id,'manager',f.manager_name,'due_on',f.due_date,'done',coalesce(f.done,false))
    FROM public.tasks f WHERE f.id=w.linked_field_task_id),
  'overdue',w.state<>'completed' AND w.due_on<timezone('Europe/Minsk',now())::date,
  'history',coalesce((SELECT jsonb_agg(to_jsonb(e)-'task_id'-'event_key' ORDER BY e.created_at,e.event_key)
    FROM private.stand_director_events_v2 e WHERE e.task_id=w.task_id),'[]'::jsonb))
 FROM private.stand_director_workflow_v2 w JOIN public.tasks t ON t.id=w.task_id WHERE w.task_id=p_id
$$;
REVOKE ALL ON FUNCTION private.crm_stand_workflow_snapshot_v2(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.crm_stand_workflow_room_v2(p_room uuid,p_author uuid,p_assignee uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.connect_rooms_v1 r
  WHERE r.id=p_room AND r.kind='direct'
   AND r.direct_key=least(p_author::text,p_assignee::text)||':'||greatest(p_author::text,p_assignee::text)
   AND EXISTS(SELECT 1 FROM public.connect_room_members_v1 m WHERE m.room_id=r.id AND m.user_id=p_author)
   AND EXISTS(SELECT 1 FROM public.connect_room_members_v1 m WHERE m.room_id=r.id AND m.user_id=p_assignee)
   AND NOT EXISTS(SELECT 1 FROM public.connect_room_members_v1 m WHERE m.room_id=r.id AND m.user_id NOT IN(p_author,p_assignee)))
  AND public.connect_active_staff_v1(p_author) AND public.connect_active_staff_v1(p_assignee)
  AND EXISTS(SELECT 1 FROM public.connect_permissions_v1 WHERE user_id=p_author AND chat_enabled)
  AND EXISTS(SELECT 1 FROM public.connect_permissions_v1 WHERE user_id=p_assignee AND chat_enabled)
$$;
REVOKE ALL ON FUNCTION private.crm_stand_workflow_room_v2(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.crm_stand_director_workflow_v2(
 p_action text,p_placement_id uuid,p_room_id uuid,p_task_id uuid,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=(SELECT auth.uid()); role_name text:=private.crm_stands_role_v236346();
 today date:=timezone('Europe/Minsk',now())::date;
 w private.stand_director_workflow_v2%rowtype;
 placement public.stand_placements_v236346%rowtype;
 target public.users%rowtype;
 request uuid; deadline date; event text; note text; title text; instruction text; expected text; priority text;
 stand_ref text; room uuid; task uuid; message uuid; caption text; candidates jsonb; items jsonb;
 advice_key text; photo_path text; delegated jsonb; actor_name text;
 outlet record; route record; field_manager uuid; field_task uuid;
BEGIN
 IF actor IS NULL OR role_name NOT IN ('dfs','df') OR NOT public.connect_active_staff_v1(actor)
 THEN RAISE EXCEPTION 'Поручения доступны ДФС и ДФ.' USING errcode='42501'; END IF;
 SELECT name INTO actor_name FROM public.users WHERE id=actor;
 IF p_action IN ('list','chat') THEN
  IF p_action='list' THEN
   placement:=private.crm_stands_v3_check(p_placement_id,false);
   IF role_name='dfs' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,'region',u.region,
     'recommended',EXISTS(SELECT 1 FROM public.users manager WHERE manager.role='manager'
      AND manager.name=placement.manager_name AND manager.region=u.region)) ORDER BY u.region,u.name),'[]') INTO candidates
    FROM public.users u JOIN public.stand_roles_v236346 sr ON sr.user_id=u.id AND sr.stand_role='df'
    JOIN public.connect_permissions_v1 cp ON cp.user_id=u.id AND cp.chat_enabled
    WHERE u.role='boss' AND u.id<>actor AND public.connect_active_staff_v1(u.id);
   END IF;
  ELSIF p_room_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.connect_room_members_v1 m WHERE m.room_id=p_room_id AND m.user_id=actor)
   THEN RAISE EXCEPTION 'Чат недоступен.' USING errcode='42501'; END IF;
  SELECT coalesce(jsonb_agg(private.crm_stand_workflow_snapshot_v2(x.task_id) ORDER BY x.created_at DESC),'[]') INTO items
  FROM private.stand_director_workflow_v2 x
  WHERE actor IN (x.author_id,x.assignee_id)
   AND ((p_action='list' AND x.placement_id=p_placement_id) OR (p_action='chat' AND x.room_id=p_room_id));
  RETURN jsonb_build_object('can_create',role_name='dfs','directors',coalesce(candidates,'[]'),'tasks',items);
 END IF;
 IF p_action='create' THEN
  IF role_name<>'dfs' THEN RAISE EXCEPTION 'Назначает поручение ДФС.' USING errcode='42501'; END IF;
  placement:=private.crm_stands_v3_check(p_placement_id,true);
  IF placement.status NOT IN ('active','legacy_unreconciled') THEN RAISE EXCEPTION 'Стенд не активен.' USING errcode='22023'; END IF;
  request:=(p_payload->>'request_id')::uuid;
  deadline:=(p_payload->>'due_on')::date;
  title:=btrim(p_payload->>'title');instruction:=btrim(p_payload->>'instruction');expected:=btrim(p_payload->>'expected_result');
  priority:=p_payload->>'priority';advice_key:=nullif(p_payload->>'advice_key','');photo_path:=p_payload->>'photo_path';
  IF request IS NULL OR deadline IS NULL OR deadline<today OR coalesce(length(title),0) NOT BETWEEN 1 AND 160
   OR coalesce(length(instruction),0) NOT BETWEEN 1 AND 2000 OR coalesce(length(expected),0) NOT BETWEEN 1 AND 600
   OR coalesce(priority,'') NOT IN ('средний','высокий','срочный')
  THEN RAISE EXCEPTION 'Проверьте срок, приоритет, название, текст и ожидаемый результат.' USING errcode='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('stand-workflow:'||actor::text||':'||request::text,0));
  SELECT * INTO w FROM private.stand_director_workflow_v2 x WHERE x.author_id=actor AND x.request_id=request;
  IF w.task_id IS NOT NULL THEN
   IF w.placement_id<>placement.id OR w.assignee_id IS DISTINCT FROM (p_payload->>'assignee_id')::uuid
   THEN RAISE EXCEPTION 'Запрос уже использован для другого поручения.' USING errcode='22023'; END IF;
   RETURN private.crm_stand_workflow_snapshot_v2(w.task_id);
  END IF;
  SELECT u.* INTO target FROM public.users u JOIN public.stand_roles_v236346 sr ON sr.user_id=u.id AND sr.stand_role='df'
   JOIN public.connect_permissions_v1 cp ON cp.user_id=u.id AND cp.chat_enabled
   WHERE u.id=(p_payload->>'assignee_id')::uuid AND u.role='boss' AND u.id<>actor AND public.connect_active_staff_v1(u.id);
  IF target.id IS NULL THEN RAISE EXCEPTION 'Директор филиала недоступен.' USING errcode='42501'; END IF;
  IF advice_key IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM jsonb_array_elements(private.crm_stand_photo_review_v2(placement.id,photo_path,NULL,NULL,NULL)->'recommendations') item
   WHERE item->>'key'=advice_key)
  THEN RAISE EXCEPTION 'Рекомендация обновилась. Откройте карточку заново.' USING errcode='22023'; END IF;
  room:=public.connect_create_room_v1('direct','',ARRAY[target.id]);
  IF NOT private.crm_stand_workflow_room_v2(room,actor,target.id)
   THEN RAISE EXCEPTION 'Личный диалог недоступен.' USING errcode='42501'; END IF;
  SELECT a.asset_code INTO stand_ref FROM public.stand_assets_v236346 a WHERE a.id=placement.asset_id;
  stand_ref:=left(concat_ws(' · ',stand_ref,placement.client_name,placement.address),500);
  message:=gen_random_uuid();
  INSERT INTO public.tasks(manager_id,manager_name,title,text,due_date,done,auto_generated,review_status,reviewed_at,
    source,basis,priority,expected_result,ai_selection_context)
   VALUES(target.id,target.name,title,concat_ws(E'\n',nullif(stand_ref,''),instruction),deadline,false,false,'approved',now(),
    'stand_director','Поручение ДФС по стенду '||stand_ref,priority,expected,
    jsonb_build_object('placement_id',placement.id,'client_id',placement.client_id,'advice_key',advice_key,'photo_path',photo_path,
    'confirmed_by',actor,'room_id',room,'message_id',message))
   RETURNING id INTO task;
  INSERT INTO public.connect_messages_v1(id,room_id,sender_id,body) VALUES(message,room,actor,
   concat_ws(E'\n','Новое поручение ДФС · Стенды',stand_ref,title,instruction,'Срок · '||to_char(deadline,'DD.MM.YYYY'),
    'Приоритет · '||priority,'Ожидаемый результат · '||expected));
  INSERT INTO private.stand_director_workflow_v2(task_id,placement_id,author_id,assignee_id,room_id,message_id,request_id,due_on)
   VALUES(task,placement.id,actor,target.id,room,message,request,deadline);
  INSERT INTO private.stand_director_events_v2(task_id,event_key,action,actor_id,requested_date)
   VALUES(task,'create','create',actor,deadline);
  RETURN private.crm_stand_workflow_snapshot_v2(task);
 END IF;

 SELECT * INTO w FROM private.stand_director_workflow_v2 x WHERE x.task_id=p_task_id FOR UPDATE;
 IF w.task_id IS NULL OR actor NOT IN(w.author_id,w.assignee_id) OR
  NOT private.crm_stand_workflow_room_v2(w.room_id,w.author_id,w.assignee_id)
 THEN RAISE EXCEPTION 'Поручение недоступно.' USING errcode='42501'; END IF;
 IF (actor=w.author_id AND role_name<>'dfs') OR (actor=w.assignee_id AND role_name<>'df')
 THEN RAISE EXCEPTION 'Роль исполнителя изменилась.' USING errcode='42501'; END IF;
 SELECT t.title INTO title FROM public.tasks t WHERE t.id=w.task_id;
 IF p_action='read' THEN
  IF actor<>w.assignee_id THEN RAISE EXCEPTION 'Прочтение отмечает исполнитель.' USING errcode='42501'; END IF;
  IF w.read_at IS NOT NULL THEN RETURN private.crm_stand_workflow_snapshot_v2(w.task_id); END IF;
  UPDATE private.stand_director_workflow_v2 SET read_at=now() WHERE task_id=w.task_id;
  event:='read';caption:='Прочитал поручение';
 ELSE
  request:=(p_payload->>'request_id')::uuid;
  IF request IS NULL THEN RAISE EXCEPTION 'Требуется идентификатор действия.' USING errcode='22023'; END IF;
  event:=request::text;
  IF EXISTS(SELECT 1 FROM private.stand_director_events_v2 e WHERE e.task_id=w.task_id AND e.event_key=event AND e.actor_id=actor)
  THEN RETURN private.crm_stand_workflow_snapshot_v2(w.task_id); END IF;
  IF (p_payload->>'revision')::int IS DISTINCT FROM w.revision
  THEN RAISE EXCEPTION 'Статус изменился. Обновите поручение.' USING errcode='22023'; END IF;
  note:=nullif(btrim(p_payload->>'note'),'');deadline:=(p_payload->>'due_on')::date;
  IF coalesce(length(note),0)>2000 THEN RAISE EXCEPTION 'Слишком длинный комментарий.' USING errcode='22023'; END IF;
  IF p_action='accept' AND actor=w.assignee_id AND w.state='sent' THEN
   UPDATE private.stand_director_workflow_v2 SET state='in_progress',read_at=coalesce(read_at,now()) WHERE task_id=w.task_id;
   caption:='Взял в работу';
  ELSIF p_action='postpone' AND actor=w.assignee_id AND w.state IN ('sent','in_progress') THEN
   IF deadline IS NULL OR deadline<=greatest(today,w.due_on) OR note IS NULL
   THEN RAISE EXCEPTION 'Укажите новую дату позже срока и причину переноса.' USING errcode='22023'; END IF;
   UPDATE private.stand_director_workflow_v2 SET state='postponement',resume_state=w.state,proposed_due_on=deadline,proposed_reason=note,
    read_at=coalesce(read_at,now()) WHERE task_id=w.task_id;
   caption:='Запросил перенос на '||to_char(deadline,'DD.MM.YYYY');
  ELSIF p_action IN ('approve_postpone','reject_postpone') AND actor=w.author_id AND w.state='postponement' THEN
   IF p_action='approve_postpone' AND w.proposed_due_on<today THEN
    RAISE EXCEPTION 'Предложенный срок уже прошёл. Отклоните запрос и согласуйте новую дату.' USING errcode='22023'; END IF;
   deadline:=w.proposed_due_on;
   UPDATE private.stand_director_workflow_v2 SET state=coalesce(w.resume_state,'sent'),resume_state=NULL,proposed_due_on=NULL,proposed_reason=NULL,
     due_on=CASE WHEN p_action='approve_postpone' THEN deadline ELSE due_on END WHERE task_id=w.task_id;
   IF p_action='approve_postpone' THEN UPDATE public.tasks SET due_date=deadline WHERE id=w.task_id; END IF;
   caption:=CASE WHEN p_action='approve_postpone' THEN 'Согласовал перенос на '||to_char(deadline,'DD.MM.YYYY') ELSE 'Отклонил перенос. Срок сохранён' END;
  ELSIF p_action='complete' AND actor=w.assignee_id AND w.state='in_progress' THEN
   IF note IS NULL THEN RAISE EXCEPTION 'Опишите выполненный результат.' USING errcode='22023'; END IF;
   UPDATE private.stand_director_workflow_v2 SET state='completed' WHERE task_id=w.task_id;
   UPDATE public.tasks SET done=true,done_at=now(),closed_by=actor_name,result_achieved=note,done_comment=note WHERE id=w.task_id;
   caption:='Выполнил поручение';
  ELSIF p_action='reopen' AND actor=w.author_id AND w.state='completed' THEN
   IF note IS NULL OR deadline IS NULL OR deadline<today THEN RAISE EXCEPTION 'Укажите причину и новый срок.' USING errcode='22023'; END IF;
   UPDATE private.stand_director_workflow_v2 SET state='in_progress',due_on=deadline WHERE task_id=w.task_id;
   UPDATE public.tasks SET done=false,done_at=NULL,closed_by=NULL,due_date=deadline WHERE id=w.task_id;
   caption:='Вернул на доработку до '||to_char(deadline,'DD.MM.YYYY');
  ELSIF p_action='delegate' AND actor=w.assignee_id AND w.state='in_progress' AND w.linked_field_task_id IS NULL THEN
   IF NOT EXISTS(SELECT 1 FROM public.stand_placements_v236346 p JOIN public.users manager
     ON manager.name=p.manager_name AND manager.role='manager'
     JOIN public.users director ON director.id=actor AND nullif(director.region,'')=manager.region
     WHERE p.id=w.placement_id)
   THEN RAISE EXCEPTION 'Ответственный менеджер относится к другому филиалу.' USING errcode='42501'; END IF;
   SELECT ai_selection_context->>'advice_key',ai_selection_context->>'photo_path' INTO advice_key,photo_path FROM public.tasks WHERE id=w.task_id;
   title:=btrim(p_payload->>'title');instruction:=btrim(p_payload->>'instruction');
   IF coalesce(length(title),0) NOT BETWEEN 1 AND 160 OR coalesce(length(instruction),0) NOT BETWEEN 1 AND 2000
    THEN RAISE EXCEPTION 'Заполните задачу менеджеру.' USING errcode='22023'; END IF;
   IF advice_key IS NOT NULL THEN
    delegated:=private.crm_stand_photo_review_v2(w.placement_id,photo_path,advice_key,title,instruction);
    field_task:=(delegated->>'task_id')::uuid;
   ELSE
    placement:=private.crm_stands_v3_check(w.placement_id,true);
    IF placement.status NOT IN ('active','legacy_unreconciled') OR placement.client_id IS NULL
     THEN RAISE EXCEPTION 'Сверьте клиента и статус стенда.' USING errcode='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('stand-route:'||placement.manager_name,0));
    SELECT * INTO outlet FROM private.crm_stand_task_outlet_v2(placement.id);
    IF outlet.ambiguous OR outlet.point_id IS NULL THEN
     RAISE EXCEPTION 'Сверьте торговую точку в карточке стенда.' USING errcode='22023'; END IF;
    SELECT u.id INTO field_manager FROM public.users u WHERE u.role='manager' AND u.name=placement.manager_name
     ORDER BY u.created_at,u.id LIMIT 1;
    IF field_manager IS NULL THEN RAISE EXCEPTION 'Не найден ответственный менеджер.' USING errcode='22023'; END IF;
    SELECT * INTO route FROM private.crm_stand_task_route_v2(placement.client_id,placement.manager_name,outlet.point_id,outlet.address,NULL);
    SELECT ctx.photo_path INTO photo_path FROM private.crm_stand_visit_context_v1(placement.id,today) ctx;
    INSERT INTO public.tasks(client_id,manager_id,manager_name,title,text,due_date,next_contact_date,done,auto_generated,
      review_status,source,basis,expected_result,reviewed_at,ai_selection_context)
    VALUES(placement.client_id,field_manager,placement.manager_name,title,title||E'\n'||instruction,route.visit_date,route.visit_date,
      false,false,'approved','stand_advice','Поручение директора филиала по стенду',instruction,now(),
      jsonb_build_object('placement_id',placement.id,'point_id',outlet.point_id,'outlet_address',outlet.address,
       'advice_key','director:'||w.task_id::text,'director_task_id',w.task_id,'photo_path',photo_path,
       'route_id',route.route_id,'route_date',route.visit_date,'confirmed_by',actor))
    RETURNING id INTO field_task;
   END IF;
   IF field_task IS NULL THEN RAISE EXCEPTION 'Задача менеджера не подтверждена.' USING errcode='22023'; END IF;
   UPDATE private.stand_director_workflow_v2 SET linked_field_task_id=field_task WHERE task_id=w.task_id;
   SELECT 'Задача менеджера · '||t.title INTO note FROM public.tasks t WHERE t.id=field_task;
   SELECT t.title INTO title FROM public.tasks t WHERE t.id=w.task_id;
   caption:='Передал задачу менеджеру';
  ELSE RAISE EXCEPTION 'Действие недоступно для текущего статуса.' USING errcode='22023'; END IF;
  UPDATE private.stand_director_workflow_v2 SET revision=revision+1 WHERE task_id=w.task_id;
 END IF;
 INSERT INTO private.stand_director_events_v2(task_id,event_key,action,actor_id,note,requested_date)
  VALUES(w.task_id,event,p_action,actor,note,deadline);
 INSERT INTO public.connect_messages_v1(id,room_id,sender_id,body)
 VALUES(gen_random_uuid(),w.room_id,actor,concat_ws(E'\n','Поручение · '||title,caption,note));
 RETURN private.crm_stand_workflow_snapshot_v2(w.task_id);
END $$;

CREATE FUNCTION public.crm_stand_director_workflow_v2(
 p_action text,p_placement_id uuid DEFAULT NULL,p_room_id uuid DEFAULT NULL,p_task_id uuid DEFAULT NULL,p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT private.crm_stand_director_workflow_v2(p_action,p_placement_id,p_room_id,p_task_id,p_payload)
$$;
REVOKE ALL ON FUNCTION private.crm_stand_director_workflow_v2(text,uuid,uuid,uuid,jsonb),
 public.crm_stand_director_workflow_v2(text,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.crm_stand_director_workflow_v2(text,uuid,uuid,uuid,jsonb),
 public.crm_stand_director_workflow_v2(text,uuid,uuid,uuid,jsonb) TO authenticated;

-- Guard the shared task against divergent deadline/completion changes from legacy task editors.
CREATE FUNCTION private.crm_stand_workflow_task_guard_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w private.stand_director_workflow_v2%rowtype;
BEGIN
 SELECT * INTO w FROM private.stand_director_workflow_v2 WHERE task_id=OLD.id;
 IF w.task_id IS NOT NULL AND (NEW.manager_id IS DISTINCT FROM w.assignee_id
  OR NEW.due_date IS DISTINCT FROM w.due_on OR coalesce(NEW.done,false)<>(w.state='completed')
  OR NEW.source IS DISTINCT FROM 'stand_director' OR NEW.review_status IS DISTINCT FROM 'approved'
  OR (NEW.manager_name,NEW.title,NEW.text,NEW.expected_result,NEW.priority,NEW.ai_selection_context)
   IS DISTINCT FROM (OLD.manager_name,OLD.title,OLD.text,OLD.expected_result,OLD.priority,OLD.ai_selection_context))
 THEN RAISE EXCEPTION 'Измените срок и статус поручения в личном чате или карточке стенда.' USING errcode='22023'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_stand_workflow_task_guard_v2 BEFORE UPDATE OF due_date,done,manager_id,source,review_status,
 manager_name,title,text,expected_result,priority,ai_selection_context
 ON public.tasks FOR EACH ROW WHEN(OLD.source='stand_director')
 EXECUTE FUNCTION private.crm_stand_workflow_task_guard_v2();
REVOKE ALL ON FUNCTION private.crm_stand_workflow_task_guard_v2() FROM PUBLIC,anon,authenticated;

-- Scheduled system notifications use the existing CONNECT delivery queue. The original task deadline
-- remains visible while a postponement request awaits a decision.
CREATE FUNCTION private.crm_stand_workflow_reminders_v2(p_today date DEFAULT timezone('Europe/Minsk',now())::date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w record; event text; caption text; recipient uuid; message uuid; n integer:=0;
BEGIN
 FOR w IN SELECT x.*,t.title FROM private.stand_director_workflow_v2 x JOIN public.tasks t ON t.id=x.task_id
 WHERE x.state<>'completed' AND x.due_on<=p_today+1 ORDER BY x.task_id FOR UPDATE OF x SKIP LOCKED LOOP
  IF NOT private.crm_stand_workflow_room_v2(w.room_id,w.author_id,w.assignee_id) THEN CONTINUE; END IF;
  IF w.due_on<p_today THEN
   event:='overdue:'||w.due_on::text;caption:='Просрочено';recipient:=w.author_id;
  ELSIF w.due_on=p_today+1 THEN
   event:='reminder:'||w.due_on::text;caption:='Срок завтра';recipient:=w.assignee_id;
  ELSE CONTINUE; END IF;
  INSERT INTO private.stand_director_events_v2(task_id,event_key,action,note,requested_date)
   VALUES(w.task_id,event,split_part(event,':',1),caption,w.due_on) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN CONTINUE; END IF;
  message:=gen_random_uuid();
  INSERT INTO public.connect_messages_v1(id,room_id,sender_id,body)
   VALUES(message,w.room_id,NULL,concat_ws(E'\n','Ресанта CRM · '||caption,w.title,'Срок · '||to_char(w.due_on,'DD.MM.YYYY')));
  IF NOT EXISTS(SELECT 1 FROM public.connect_preferences_v2 pref WHERE pref.user_id=recipient AND pref.room_id=w.room_id AND pref.muted)
  THEN PERFORM public.connect_enqueue_v2('message:'||message,message,w.room_id,NULL,recipient,'message',now()+interval '1 day'); END IF;
  n:=n+1;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION private.crm_stand_workflow_reminders_v2(date) FROM PUBLIC,anon,authenticated;
DO $$ BEGIN
 IF to_regnamespace('cron') IS NOT NULL THEN
  EXECUTE $q$SELECT cron.schedule('stand-director-reminders-v2','0 6 * * *','SELECT private.crm_stand_workflow_reminders_v2()')$q$;
 END IF;
END $$;
