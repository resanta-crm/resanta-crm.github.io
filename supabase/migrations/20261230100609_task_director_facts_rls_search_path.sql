-- Existing visit/route policies call invoker helpers which resolve users in public.
-- Only trusted schemas precede pg_temp. The reader still runs as the signed-in user.
alter function public.crm_task_director_facts_v1(uuid[]) set search_path to pg_catalog, public, pg_temp;
