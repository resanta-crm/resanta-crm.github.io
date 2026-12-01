-- Keep the existing refresh cycle for CRM. The edge dispatcher enforces the mute.
SELECT cron.alter_job(jobid,active:=true) FROM cron.job
 WHERE jobname='promotion-telegram-15m' AND NOT active
   AND EXISTS(SELECT 1 FROM public.crm_telegram_runtime
    WHERE key='lera_telegram_notifications' AND value->>'enabled'='false');

-- The calendar should only announce Telegram when automatic delivery is enabled.
CREATE OR REPLACE FUNCTION crm_ai360_private.calendar_telegram_ready_v1(p_owner uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.crm_telegram_runtime s
  WHERE s.key='lera_telegram_notifications' AND s.value->'enabled'='true'::jsonb)
 AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_owner AND u.role IN('boss','manager') AND u.id IN(
  '544fb1e2-ef70-44de-bc62-e0e1596a4bfc','a24954b8-2fe1-4852-b629-d8f351e1bd36','ba55dfe5-7e48-4f1f-b40e-674c7752fe1a',
  '19dd9943-99ae-47c4-a39c-4f82a11059a6','3d935a76-c6fe-44b6-b248-fcbe58c6bf1c','4fd79fa0-232d-4768-8099-25f47923cc4f',
  '6efa656e-45c6-473d-a853-89eccb9ee43a','9076ccde-a8cc-47e3-b71e-c31170b693ff'))
 AND EXISTS(SELECT 1 FROM public.crm_telegram_bindings b WHERE b.user_id=p_owner AND b.active AND b.chat_id>0)
$$;
REVOKE ALL ON FUNCTION crm_ai360_private.calendar_telegram_ready_v1(uuid) FROM PUBLIC,anon,authenticated;
