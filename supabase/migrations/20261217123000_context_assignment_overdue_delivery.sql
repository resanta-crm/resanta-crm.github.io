-- A system message has no sender; CONNECT's insert trigger therefore does not enqueue it.
-- Enqueue the overdue notice for the author through the existing CONNECT delivery pipeline.
CREATE OR REPLACE FUNCTION private.crm_context_assignment_overdue_v1() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item record; n integer:=0; notice_id uuid;
BEGIN
 FOR item IN SELECT a.*,t.title FROM private.crm_context_assignments_v1 a JOIN public.tasks t ON t.id=a.task_id
  WHERE a.state<>'completed' AND a.due_at<=now() ORDER BY a.task_id FOR UPDATE OF a SKIP LOCKED LOOP
  IF NOT private.crm_context_assignment_room_v1(item.room_id,item.author_id,item.assignee_id) THEN CONTINUE; END IF;
  INSERT INTO private.crm_context_assignment_events_v1(task_id,event_key,action)
   VALUES(item.task_id,'overdue:'||item.due_at::text,'overdue') ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN CONTINUE; END IF;
  notice_id:=gen_random_uuid();
  INSERT INTO public.connect_messages_v1(id,room_id,sender_id,body)
   VALUES(notice_id,item.room_id,NULL,'Ресанта CRM · Просрочено'||E'\n'||item.title);
  IF EXISTS(SELECT 1 FROM public.connect_permissions_v1 p WHERE p.user_id=item.author_id AND p.chat_enabled)
   AND NOT EXISTS(SELECT 1 FROM public.connect_preferences_v2 pref
    WHERE pref.user_id=item.author_id AND pref.room_id=item.room_id AND pref.muted) THEN
   PERFORM public.connect_enqueue_v2('message:'||notice_id::text,notice_id,item.room_id,NULL,item.author_id,
    'message',now()+interval '1 day');
   IF EXISTS(SELECT 1 FROM public.connect_delivery_v2 WHERE message_id=notice_id AND channel<>'none') THEN
    PERFORM public.connect_dispatch_v2(false);
   END IF;
  END IF;
  n:=n+1;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION private.crm_context_assignment_overdue_v1() FROM PUBLIC,anon,authenticated;
