-- Contextual assignments reuse public.tasks, CONNECT direct rooms and the existing delivery trigger.
CREATE TABLE private.crm_context_assignments_v1 (
 task_id uuid PRIMARY KEY REFERENCES public.tasks(id),
 author_id uuid NOT NULL REFERENCES public.users(id),
 assignee_id uuid NOT NULL REFERENCES public.users(id),
 room_id uuid NOT NULL REFERENCES public.connect_rooms_v1(id),
 message_id uuid NOT NULL UNIQUE REFERENCES public.connect_messages_v1(id),
 request_id uuid NOT NULL,
 due_at timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'delivered' CHECK (state IN ('delivered','in_progress','completed')),
 context jsonb NOT NULL,
 revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 UNIQUE (author_id,request_id)
);
CREATE INDEX crm_context_assignments_room_v1 ON private.crm_context_assignments_v1(room_id,created_at DESC);
CREATE INDEX crm_context_assignments_due_v1 ON private.crm_context_assignments_v1(due_at) WHERE state<>'completed';
CREATE TABLE private.crm_context_assignment_events_v1 (
 task_id uuid NOT NULL REFERENCES private.crm_context_assignments_v1(task_id),
 event_key text NOT NULL,
 action text NOT NULL,
 actor_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(task_id,event_key)
);
ALTER TABLE private.crm_context_assignments_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.crm_context_assignment_events_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.crm_context_assignments_v1,private.crm_context_assignment_events_v1 FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.crm_context_assignment_snapshot_v1(p_task uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT to_jsonb(a)||jsonb_build_object('title',t.title,'instruction',t.text,
  'author_name',author.name,'assignee_name',assignee.name,
  'status',CASE WHEN a.state<>'completed' AND a.due_at<=now() THEN 'overdue' ELSE a.state END)
 FROM private.crm_context_assignments_v1 a
 JOIN public.tasks t ON t.id=a.task_id
 JOIN public.users author ON author.id=a.author_id
 JOIN public.users assignee ON assignee.id=a.assignee_id
 WHERE a.task_id=p_task
$$;
REVOKE ALL ON FUNCTION private.crm_context_assignment_snapshot_v1(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.crm_context_assignment_room_v1(p_room uuid,p_author uuid,p_assignee uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.connect_rooms_v1 r WHERE r.id=p_room AND r.kind='direct'
  AND r.direct_key=least(p_author::text,p_assignee::text)||':'||greatest(p_author::text,p_assignee::text)
  AND EXISTS(SELECT 1 FROM public.connect_room_members_v1 m WHERE m.room_id=r.id AND m.user_id=p_author)
  AND EXISTS(SELECT 1 FROM public.connect_room_members_v1 m WHERE m.room_id=r.id AND m.user_id=p_assignee)
  AND NOT EXISTS(SELECT 1 FROM public.connect_room_members_v1 m WHERE m.room_id=r.id AND m.user_id NOT IN(p_author,p_assignee)))
  AND public.connect_active_staff_v1(p_author) AND public.connect_active_staff_v1(p_assignee)
$$;
REVOKE ALL ON FUNCTION private.crm_context_assignment_room_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.crm_context_assignment_v1(
 p_action text,p_room_id uuid,p_task_id uuid,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid:=auth.uid(); actor_role text; target public.users%rowtype;
 item private.crm_context_assignments_v1%rowtype; request uuid; deadline timestamptz;
 body text; section text; href text; label text; context_data jsonb;
 room uuid; task uuid; message uuid; updated jsonb; status_name text;
BEGIN
 IF actor IS NULL OR NOT public.connect_active_staff_v1(actor) THEN
  RAISE EXCEPTION 'Доступ к личному чату не предоставлен.' USING errcode='42501'; END IF;
 SELECT role INTO actor_role FROM public.users WHERE id=actor;
 IF p_action='directory' THEN
  IF actor_role<>'boss' THEN RAISE EXCEPTION 'Поручение создаёт руководитель.' USING errcode='42501'; END IF;
  RETURN jsonb_build_object('staff',coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,'role',u.role) ORDER BY u.name)
   FROM public.users u JOIN public.connect_permissions_v1 cp ON cp.user_id=u.id AND cp.chat_enabled
   WHERE u.id<>actor AND public.connect_active_staff_v1(u.id)),'[]'::jsonb));
 END IF;
 IF p_action='chat' THEN
  IF p_room_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.connect_room_members_v1 m WHERE m.room_id=p_room_id AND m.user_id=actor)
   THEN RAISE EXCEPTION 'Чат недоступен.' USING errcode='42501'; END IF;
  RETURN jsonb_build_object('tasks',coalesce((SELECT jsonb_agg(private.crm_context_assignment_snapshot_v1(a.task_id) ORDER BY a.created_at DESC)
   FROM private.crm_context_assignments_v1 a WHERE a.room_id=p_room_id AND actor IN(a.author_id,a.assignee_id)),'[]'::jsonb));
 END IF;
 IF p_action='read' THEN
  SELECT * INTO item FROM private.crm_context_assignments_v1 a WHERE a.task_id=p_task_id;
  IF item.task_id IS NULL OR actor NOT IN(item.author_id,item.assignee_id)
   OR NOT private.crm_context_assignment_room_v1(item.room_id,item.author_id,item.assignee_id)
  THEN RAISE EXCEPTION 'Поручение недоступно.' USING errcode='42501'; END IF;
  RETURN private.crm_context_assignment_snapshot_v1(item.task_id);
 END IF;
 IF p_action='create' THEN
  IF actor_role<>'boss' THEN RAISE EXCEPTION 'Поручение создаёт руководитель.' USING errcode='42501'; END IF;
  request:=(p_payload->>'request_id')::uuid;
  deadline:=(p_payload->>'due_at')::timestamptz;
  body:=btrim(p_payload->>'instruction');
  context_data:=p_payload->'context';
  section:=context_data->>'section';href:=context_data->>'href';label:=btrim(context_data->>'label');
  IF request IS NULL OR deadline IS NULL OR deadline<=now() OR deadline>now()+interval '2 years'
   OR coalesce(length(body),0) NOT BETWEEN 1 AND 2000 OR context_data IS NULL OR jsonb_typeof(context_data)<>'object'
   OR pg_column_size(context_data)>6000 OR coalesce(length(label),0) NOT BETWEEN 1 AND 300
   OR coalesce(length(section),0) NOT BETWEEN 1 AND 80 OR section !~ '^[a-z0-9-]+$'
   OR coalesce(length(href),0) NOT BETWEEN 2 AND 1600 OR href !~ '^/[A-Za-z0-9_/%?&=.#:+,-]+$'
   OR href LIKE '//%' OR href LIKE '%..%' OR href LIKE '%#%#%'
  THEN RAISE EXCEPTION 'Проверьте поручение, срок и ссылку на объект CRM.' USING errcode='22023'; END IF;
  -- The browser sends a same-origin path; the server accepts only existing CRM entry points.
  IF split_part(split_part(href,'?',1),'#',1) NOT IN ('/','/index.html','/assets/gps-viewer-v2360.html')
  THEN RAISE EXCEPTION 'Ссылка должна вести в CRM.' USING errcode='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('context-assignment:'||actor::text||':'||request::text,0));
  SELECT * INTO item FROM private.crm_context_assignments_v1 a WHERE a.author_id=actor AND a.request_id=request;
  IF item.task_id IS NOT NULL THEN
   IF item.assignee_id IS DISTINCT FROM (p_payload->>'assignee_id')::uuid OR item.context-'href' IS DISTINCT FROM context_data-'href'
   THEN RAISE EXCEPTION 'Идентификатор уже использован для другого поручения.' USING errcode='22023'; END IF;
   RETURN private.crm_context_assignment_snapshot_v1(item.task_id);
  END IF;
  SELECT u.* INTO target FROM public.users u JOIN public.connect_permissions_v1 cp ON cp.user_id=u.id AND cp.chat_enabled
   WHERE u.id=(p_payload->>'assignee_id')::uuid AND u.id<>actor AND public.connect_active_staff_v1(u.id);
  IF target.id IS NULL THEN RAISE EXCEPTION 'Исполнитель недоступен в личном чате.' USING errcode='42501'; END IF;
  room:=public.connect_create_room_v1('direct','',ARRAY[target.id]);
  IF NOT private.crm_context_assignment_room_v1(room,actor,target.id)
  THEN RAISE EXCEPTION 'Личный чат недоступен.' USING errcode='42501'; END IF;
  task:=gen_random_uuid();message:=gen_random_uuid();
  IF split_part(split_part(href,'?',1),'#',1) IN ('/','/index.html') THEN
   context_data:=jsonb_set(context_data,'{href}',to_jsonb('/#crm-assignment='||task::text));
  END IF;
  INSERT INTO public.tasks(id,manager_id,manager_name,title,text,due_date,done,auto_generated,review_status,reviewed_at,
   source,basis,ai_selection_context)
  VALUES(task,target.id,target.name,left(body,160),body,(deadline AT TIME ZONE 'Europe/Minsk')::date,false,false,'approved',now(),
   'context_assignment','Поручение из раздела '||section,
   jsonb_build_object('section',section,'context',context_data,'author_id',actor,'room_id',room,'message_id',message,'due_at',deadline));
  INSERT INTO public.connect_messages_v1(id,room_id,sender_id,body) VALUES(message,room,actor,
   left('Поручение · '||label||E'\n'||body||E'\nСрок · '||to_char(deadline AT TIME ZONE 'Europe/Minsk','DD.MM.YYYY HH24:MI')||
    E'\nОткрыть · https://resanta-crm.by/#crm-assignment='||task::text,4000));
  INSERT INTO private.crm_context_assignments_v1(task_id,author_id,assignee_id,room_id,message_id,request_id,due_at,context)
   VALUES(task,actor,target.id,room,message,request,deadline,context_data);
  INSERT INTO private.crm_context_assignment_events_v1(task_id,event_key,action,actor_id) VALUES(task,'create','delivered',actor);
  RETURN private.crm_context_assignment_snapshot_v1(task);
 END IF;
 IF p_action<>'status' THEN RAISE EXCEPTION 'Действие недоступно.' USING errcode='22023'; END IF;
 SELECT * INTO item FROM private.crm_context_assignments_v1 a WHERE a.task_id=p_task_id FOR UPDATE;
 IF item.task_id IS NULL OR actor NOT IN(item.author_id,item.assignee_id)
  OR NOT private.crm_context_assignment_room_v1(item.room_id,item.author_id,item.assignee_id)
 THEN RAISE EXCEPTION 'Поручение недоступно.' USING errcode='42501'; END IF;
 IF actor<>item.assignee_id THEN RAISE EXCEPTION 'Статус изменяет исполнитель.' USING errcode='42501'; END IF;
 request:=(p_payload->>'request_id')::uuid;
 IF request IS NULL THEN RAISE EXCEPTION 'Требуется идентификатор действия.' USING errcode='22023'; END IF;
 IF EXISTS(SELECT 1 FROM private.crm_context_assignment_events_v1 e WHERE e.task_id=item.task_id AND e.event_key=request::text AND e.actor_id=actor)
 THEN RETURN private.crm_context_assignment_snapshot_v1(item.task_id); END IF;
 IF (p_payload->>'revision')::int IS DISTINCT FROM item.revision
 THEN RAISE EXCEPTION 'Статус изменился. Обновите чат.' USING errcode='22023'; END IF;
 status_name:=p_payload->>'status';
 IF (status_name='in_progress' AND item.state='delivered') THEN
  UPDATE private.crm_context_assignments_v1 SET state='in_progress',revision=revision+1 WHERE task_id=item.task_id;
  body:='Взято в работу';
 ELSIF status_name='completed' AND item.state IN('delivered','in_progress') THEN
  UPDATE private.crm_context_assignments_v1 SET state='completed',completed_at=now(),revision=revision+1 WHERE task_id=item.task_id;
  UPDATE public.tasks SET done=true,done_at=now(),closed_by=(SELECT u.name FROM public.users u WHERE u.id=actor) WHERE id=item.task_id;
  body:='Выполнено';
 ELSE RAISE EXCEPTION 'Переход статуса недоступен.' USING errcode='22023'; END IF;
 INSERT INTO private.crm_context_assignment_events_v1(task_id,event_key,action,actor_id)
  VALUES(item.task_id,request::text,status_name,actor);
 SELECT title INTO label FROM public.tasks WHERE id=item.task_id;
 INSERT INTO public.connect_messages_v1(id,room_id,sender_id,body)
  VALUES(gen_random_uuid(),item.room_id,actor,'Поручение · '||left(label,160)||E'\nСтатус · '||body);
 RETURN private.crm_context_assignment_snapshot_v1(item.task_id);
END $$;

CREATE FUNCTION public.crm_context_assignment_v1(
 p_action text,p_room_id uuid DEFAULT NULL,p_task_id uuid DEFAULT NULL,p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT private.crm_context_assignment_v1(p_action,p_room_id,p_task_id,p_payload)
$$;
REVOKE ALL ON FUNCTION private.crm_context_assignment_v1(text,uuid,uuid,jsonb),
 public.crm_context_assignment_v1(text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.crm_context_assignment_v1(text,uuid,uuid,jsonb),
 public.crm_context_assignment_v1(text,uuid,uuid,jsonb) TO authenticated;

-- Status is changed in the chat workflow so the ordinary task editor cannot diverge.
CREATE FUNCTION private.crm_context_assignment_task_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item private.crm_context_assignments_v1%rowtype;
BEGIN
 SELECT * INTO item FROM private.crm_context_assignments_v1 WHERE task_id=OLD.id;
 IF item.task_id IS NULL THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Поручение связано с личным чатом.' USING errcode='42501'; END IF;
 IF NEW.manager_id IS DISTINCT FROM item.assignee_id OR NEW.due_date IS DISTINCT FROM (item.due_at AT TIME ZONE 'Europe/Minsk')::date
  OR coalesce(NEW.done,false)<>(item.state='completed') OR NEW.source IS DISTINCT FROM 'context_assignment'
  OR (NEW.manager_name,NEW.title,NEW.text,NEW.review_status,NEW.ai_selection_context)
   IS DISTINCT FROM (OLD.manager_name,OLD.title,OLD.text,OLD.review_status,OLD.ai_selection_context)
 THEN RAISE EXCEPTION 'Измените статус поручения в личном чате.' USING errcode='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_context_assignment_task_guard_v1 BEFORE UPDATE OR DELETE ON public.tasks
 FOR EACH ROW WHEN(OLD.source='context_assignment') EXECUTE FUNCTION private.crm_context_assignment_task_guard_v1();
REVOKE ALL ON FUNCTION private.crm_context_assignment_task_guard_v1() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.crm_context_assignment_overdue_v1() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item record; n integer:=0;
BEGIN
 FOR item IN SELECT a.*,t.title FROM private.crm_context_assignments_v1 a JOIN public.tasks t ON t.id=a.task_id
  WHERE a.state<>'completed' AND a.due_at<=now() ORDER BY a.task_id FOR UPDATE OF a SKIP LOCKED LOOP
  IF NOT private.crm_context_assignment_room_v1(item.room_id,item.author_id,item.assignee_id) THEN CONTINUE; END IF;
  INSERT INTO private.crm_context_assignment_events_v1(task_id,event_key,action)
   VALUES(item.task_id,'overdue:'||item.due_at::text,'overdue') ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN CONTINUE; END IF;
  INSERT INTO public.connect_messages_v1(id,room_id,sender_id,body)
   VALUES(gen_random_uuid(),item.room_id,NULL,'Ресанта CRM · Просрочено'||E'\n'||item.title);
  n:=n+1;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION private.crm_context_assignment_overdue_v1() FROM PUBLIC,anon,authenticated;
DO $$ BEGIN
 IF to_regnamespace('cron') IS NOT NULL THEN
  PERFORM cron.schedule('crm-context-assignment-overdue-v1','*/5 * * * *','SELECT private.crm_context_assignment_overdue_v1()');
 END IF;
END $$;
