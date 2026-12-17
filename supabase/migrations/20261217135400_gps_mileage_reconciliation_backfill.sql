-- Reconcile each workday whose GPS samples arrived out of sequence or had repeated timestamps.
-- Raw coordinates, timestamps and the original movement decisions are retained in the audit tables.
do $backfill$
declare day_id uuid;
begin
  for day_id in
    with samples as (
      select workday_id,recorded_at,max(recorded_at) over(
        partition by workday_id order by id rows between unbounded preceding and 1 preceding
      ) previous_max
      from public.gps_track_points
      where is_valid or validation_reason in ('stationary','gps_jump','non_monotonic_time','duplicate_fix')
    )
    select distinct workday_id from samples where recorded_at<=previous_max order by workday_id
  loop
    perform crm_private.gps_reconcile_workday_v1(day_id,true);
  end loop;
end $backfill$;
