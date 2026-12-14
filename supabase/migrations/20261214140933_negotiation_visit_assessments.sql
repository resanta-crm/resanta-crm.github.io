create function public.crm_negotiation_visit_effectiveness_v3(
  p_actor uuid,p_manager uuid,p_from date,p_to date,p_offset integer default 0,p_recorded_only boolean default false
) returns jsonb language sql stable security invoker set search_path='' as $$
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
          when jsonb_typeof(workbook.value)='object' then 'partial'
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
        'overall',workbook.value->'overall','scored',workbook.value->'scored',
        'focus_stage',weakest.name,'audio_available',recording.audio_parts is not null
      ) end) order by visit.position)
    from jsonb_array_elements(report.data->'rows') with ordinality as visit(item,position)
    left join public.crm_negotiation_training_v1 recording
      on recording.id=(visit.item->>'recording_id')::uuid and recording.workspace='production'
    cross join lateral (select recording.review->'workbook' as value) workbook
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
$$;

revoke all on function public.crm_negotiation_visit_effectiveness_v3(uuid,uuid,date,date,integer,boolean)
  from public,anon,authenticated;
grant execute on function public.crm_negotiation_visit_effectiveness_v3(uuid,uuid,date,date,integer,boolean)
  to service_role;
