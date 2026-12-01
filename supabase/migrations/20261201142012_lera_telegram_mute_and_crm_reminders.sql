-- Lera Telegram notifications are disabled. Keep scheduling for CRM-only work.
INSERT INTO public.crm_telegram_runtime(key,value)
VALUES ('lera_telegram_notifications','{"enabled":false}'::jsonb)
ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now();

UPDATE public.crm_promotion360_settings_v1
 SET telegram_enabled=false
 WHERE id='main' AND telegram_enabled;

SELECT cron.alter_job(jobid,active:=false) FROM cron.job
 WHERE active AND jobname IN (
   'promotion-telegram-15m',
   'pdz-telegram-daily-11-minsk','pdz-telegram-refresh-1230-minsk','pdz-telegram-refresh-1530-minsk',
   'gps-workday-reminder-1810-minsk','gps-workday-reminder-2000-minsk',
   'crm_lpr_birthdays_daily_v1','stands360-telegram-0840-minsk'
 );

SELECT cron.alter_job(jobid,active:=true) FROM cron.job
 WHERE jobname='promotions360-lera-0905-minsk' AND NOT active
   AND EXISTS(SELECT 1 FROM public.crm_promotion360_settings_v1 WHERE id='main' AND NOT telegram_enabled);

-- Preserve historical reminders and the owner-only policies. New reminders can
-- use CRM storage and Android delivery without a Telegram binding.
ALTER TABLE public.crm_ai360_reminders_v1
 DROP CONSTRAINT crm_ai360_reminders_v1_channel_check,
 ADD CONSTRAINT crm_ai360_reminders_v1_channel_check CHECK (channel IN ('telegram','crm')),
 ALTER COLUMN channel SET DEFAULT 'crm';

CREATE TABLE public.crm_lera_weather_cache_v1 (
 city_key text PRIMARY KEY CHECK (city_key ~ '^[a-z-]{2,40}$'),
 forecast jsonb NOT NULL CHECK (jsonb_typeof(forecast)='object' AND octet_length(forecast::text)<50000),
 fetched_at timestamptz NOT NULL,
 fresh_until timestamptz NOT NULL CHECK (fresh_until>fetched_at)
);
ALTER TABLE public.crm_lera_weather_cache_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_lera_weather_cache_v1 FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.crm_lera_weather_cache_v1 TO service_role;
