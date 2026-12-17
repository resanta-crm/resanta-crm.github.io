alter table public.crm_negotiation_training_v1
  add column if not exists recording_duration_ms integer check (recording_duration_ms >= 0),
  add column if not exists recording_stop_reason text check (recording_stop_reason in (
    'manual','notification_stop','recorder_error','microphone_silenced','size_limit','service_destroyed','session_closed','browser_interrupted','unknown'
  ));
