alter table public.crm_negotiation_training_v1
  add column if not exists workbook_assessment jsonb,
  add column if not exists workbook_state text not null default 'pending'
    check (workbook_state in ('pending','working','ready','insufficient','failed')),
  add column if not exists workbook_attempts integer not null default 0,
  add column if not exists workbook_next_poll_at timestamptz not null default '-infinity';

-- Existing evidence-backed grades remain intact. Even one observed stage is a valid
-- partial assessment; recover the average from stored stage scores without another AI request.
with grades as (
  select n.id,n.review->'workbook' as original,
    coalesce(n.review->'manager_speakers',case when n.manager_speaker is not null then jsonb_build_array(n.manager_speaker) else '[]'::jsonb end) manager_speakers,
    count(*) filter(where jsonb_typeof(stage->'score')='number') scored,
    round(avg(case when jsonb_typeof(stage->'score')='number' then (stage->>'score')::numeric end),1) overall
  from public.crm_negotiation_training_v1 n
  cross join lateral jsonb_array_elements(case when jsonb_typeof(n.review->'workbook'->'stages')='array'
    then n.review->'workbook'->'stages' else '[]'::jsonb end) stage
  where n.workbook_assessment is null
  group by n.id
)
update public.crm_negotiation_training_v1 n
set workbook_assessment=grades.original||jsonb_build_object(
  'version',2,'scored',grades.scored,'overall',grades.overall,'role_source','confirmed','manager_speakers',grades.manager_speakers),
  workbook_state='ready'
from grades where n.id=grades.id and grades.scored>0;

create index if not exists crm_negotiation_workbook_pending_v1
  on public.crm_negotiation_training_v1 (workbook_next_poll_at,created_at)
  where workspace='production' and audio_state='ready' and archived_at is null and workbook_state in ('pending','working');

CREATE OR REPLACE FUNCTION public.crm_negotiation_visit_effectiveness_v3(p_actor uuid, p_manager uuid, p_from date, p_to date, p_offset integer DEFAULT 0, p_recorded_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with report as materialized (
    select public.crm_negotiation_visit_effectiveness_v2(
      p_actor,p_manager,p_from,p_to,p_offset,p_recorded_only
    ) as data
  )
  select jsonb_set(report.data,'{rows}',coalesce((
    select jsonb_agg(visit.item || jsonb_build_object('assessment',case when recording.id is not null then
      jsonb_build_object(
        'state',case
          when jsonb_typeof(workbook.value->'overall')='number' then 'scored'
          when recording.audio_state='ready' and recording.workbook_state in ('pending','working') then 'processing'
          when recording.workbook_state in ('insufficient','failed') or jsonb_typeof(workbook.value)='object' then 'partial'
          when recording.audio_state='error' then 'audio_error'
          when recording.audio_state<>'ready' or recording.speaker_retry='queued' then 'processing'
          when not voices.distinct_pair and recording.speaker_retry is distinct from 'unchanged'
            and recording.audio_parts is not null and recording.manager_speaker is null
            and jsonb_typeof(recording.transcript)='array'
            and recording.transcript<>'[]'::jsonb then 'separate_voices'
          when not voices.distinct_pair then 'no_dialogue'
          when recording.review is null or recording.review->>'summary_only'='true' then 'needs_review'
          when recording.manager_speaker is not null then 'needs_score'
          else 'needs_review'
        end,
        'overall',workbook.value->'overall','scored',workbook.value->'scored','role_source',workbook.value->'role_source',
        'focus_stage',weakest.name,'audio_available',recording.audio_parts is not null
      ) end) order by visit.position)
    from jsonb_array_elements(report.data->'rows') with ordinality as visit(item,position)
    left join public.crm_negotiation_training_v1 recording
      on recording.id=(visit.item->>'recording_id')::uuid and recording.workspace='production'
    cross join lateral (select coalesce(recording.workbook_assessment,recording.review->'workbook') as value) workbook
    cross join lateral (
      select exists (
        select distinct line->>'speaker'
        from jsonb_array_elements(case
          when recording.audio_state='ready' and jsonb_typeof(workbook.value) is distinct from 'object'
            and jsonb_typeof(recording.transcript)='array' then recording.transcript
          else '[]'::jsonb end) line
        where nullif(line->>'speaker','') is not null
        offset 1
      ) as distinct_pair
    ) voices
    left join lateral (
      select stage->>'name' as name
      from jsonb_array_elements(case when jsonb_typeof(workbook.value->'stages')='array'
        then workbook.value->'stages' else '[]'::jsonb end) with ordinality as steps(stage,position)
      where jsonb_typeof(stage->'score')='number' and stage->'score'<'5'::jsonb
      order by stage->'score',steps.position limit 1
    ) weakest on true
  ),'[]'::jsonb))
  from report;
$function$
;
