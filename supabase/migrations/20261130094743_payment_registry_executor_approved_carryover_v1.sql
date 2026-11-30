-- Keep every previously approved, unpaid invoice in the executor's current queue.
-- Older reports and the existing roles retain the original one-month scope.
CREATE OR REPLACE FUNCTION public.payment_registry_dashboard_v2(p_month date DEFAULT (date_trunc('month'::text, (CURRENT_DATE)::timestamp with time zone))::date, p_expense_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog', 'pg_temp'
AS $function$
declare
  m date:=date_trunc('month',coalesce(p_month,current_date))::date;
  executor_current_month boolean := public.payment_registry_can_pay()
    and m=date_trunc('month',now() at time zone 'Europe/Minsk')::date;
  first_carryover_month date := case when executor_current_month then '-infinity'::date
    else (m-interval '1 month')::date end;
  et text:=nullif(lower(trim(coalesce(p_expense_type,''))),'');
  j jsonb;
begin
  if not public.payment_registry_can_view() then
    raise exception 'Нет доступа' using errcode='42501';
  end if;
  if et is not null and et not in ('transport','loading','rent','utilities','advertising','office','packaging','service','equipment','other') then
    raise exception 'Некорректная статья расходов';
  end if;

  with scoped_all as materialized (
    select p.*,
      (p.status='approved' and p.month>=first_carryover_month and p.month<m) as is_carryover,
      (p.status='paid' and p.month>=first_carryover_month and p.month<m and (case when executor_current_month then date_trunc('month',p.paid_at at time zone 'Europe/Minsk')::date
         else date_trunc('month',p.paid_at)::date end)=m) as paid_from_previous
    from public.payment_registry p
    where p.month=m
       or (p.status='approved' and p.month>=first_carryover_month and p.month<m)
       or (p.status='paid' and p.month>=first_carryover_month and p.month<m and (case when executor_current_month then date_trunc('month',p.paid_at at time zone 'Europe/Minsk')::date
         else date_trunc('month',p.paid_at)::date end)=m)
  ),
  scoped as materialized (
    select * from scoped_all p
    where et is null or p.expense_type=et
  ),
  articles as (
    select
      expense_type,
      public.payment_registry_expense_label_v2(expense_type) expense_label,
      count(*)::int total_count,
      coalesce(sum(amount),0)::numeric total_amount,
      count(*) filter(where status='submitted' and month=m)::int submitted_count,
      coalesce(sum(amount) filter(where status='submitted' and month=m),0)::numeric submitted_amount,
      count(*) filter(where status='approved')::int approved_count,
      coalesce(sum(amount) filter(where status='approved'),0)::numeric approved_amount,
      count(*) filter(where status='paid' and (month=m or paid_from_previous))::int paid_count,
      coalesce(sum(amount) filter(where status='paid' and (month=m or paid_from_previous)),0)::numeric paid_amount,
      count(*) filter(where status='rejected' and month=m)::int rejected_count,
      coalesce(sum(amount) filter(where status='rejected' and month=m),0)::numeric rejected_amount,
      count(*) filter(where status='draft' and month=m)::int draft_count,
      coalesce(sum(amount) filter(where status='draft' and month=m),0)::numeric draft_amount
    from scoped_all
    group by expense_type
  ),
  recipients as (
    select
      description recipient,
      count(*)::int total_count,
      coalesce(sum(amount),0)::numeric total_amount,
      coalesce(sum(amount) filter(where status='paid' and (month=m or paid_from_previous)),0)::numeric paid_amount,
      coalesce(sum(amount) filter(where status in ('submitted','approved')),0)::numeric pending_amount
    from scoped
    group by description
    order by sum(amount) desc,description
    limit 20
  )
  select jsonb_build_object(
    'month',m,
    'expense_type',et,
    'expense_label',case when et is null then 'Все расходы' else public.payment_registry_expense_label_v2(et) end,
    'total_count',count(*),
    'total_amount',coalesce(sum(amount),0),
    'submitted_count',count(*) filter(where status='submitted' and month=m),
    'submitted_amount',coalesce(sum(amount) filter(where status='submitted' and month=m),0),
    'approved_count',count(*) filter(where status='approved'),
    'approved_amount',coalesce(sum(amount) filter(where status='approved'),0),
    'carryover_approved_count',count(*) filter(where is_carryover),
    'carryover_approved_amount',coalesce(sum(amount) filter(where is_carryover),0),
    'paid_count',count(*) filter(where status='paid' and (month=m or paid_from_previous)),
    'paid_amount',coalesce(sum(amount) filter(where status='paid' and (month=m or paid_from_previous)),0),
    'paid_from_previous_count',count(*) filter(where paid_from_previous),
    'paid_from_previous_amount',coalesce(sum(amount) filter(where paid_from_previous),0),
    'rejected_count',count(*) filter(where status='rejected' and month=m),
    'rejected_amount',coalesce(sum(amount) filter(where status='rejected' and month=m),0),
    'imported_count',count(*) filter(where status='imported' and month=m),
    'imported_amount',coalesce(sum(amount) filter(where status='imported' and month=m),0),
    'draft_count',count(*) filter(where status='draft' and month=m),
    'draft_amount',coalesce(sum(amount) filter(where status='draft' and month=m),0),
    'article_summary',coalesce((select jsonb_agg(to_jsonb(a) order by a.total_amount desc,a.expense_label) from articles a),'[]'::jsonb),
    'recipients',coalesce((select jsonb_agg(to_jsonb(r) order by r.total_amount desc,r.recipient) from recipients r),'[]'::jsonb)
  )
  into j
  from scoped;

  return j;
end;
$function$;

CREATE OR REPLACE FUNCTION public.payment_registry_list_v2(p_month date DEFAULT (date_trunc('month'::text, (CURRENT_DATE)::timestamp with time zone))::date, p_status text DEFAULT NULL::text, p_search text DEFAULT ''::text, p_expense_type text DEFAULT NULL::text, p_limit integer DEFAULT 200, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog', 'pg_temp'
AS $function$
declare
  m date:=date_trunc('month',coalesce(p_month,current_date))::date;
  executor_current_month boolean := public.payment_registry_can_pay()
    and m=date_trunc('month',now() at time zone 'Europe/Minsk')::date;
  first_carryover_month date := case when executor_current_month then '-infinity'::date
    else (m-interval '1 month')::date end;
  q text:=lower(trim(coalesce(p_search,'')));
  et text:=nullif(lower(trim(coalesce(p_expense_type,''))),'');
  lim integer:=least(greatest(coalesce(p_limit,200),1),500);
  off integer:=greatest(coalesce(p_offset,0),0);
  total bigint;
  rows jsonb;
begin
  if not public.payment_registry_can_view() then
    raise exception 'Нет доступа' using errcode='42501';
  end if;
  if et is not null and et not in ('transport','loading','rent','utilities','advertising','office','packaging','service','equipment','other') then
    raise exception 'Некорректная статья расходов';
  end if;

  with scoped as (
    select p.*,
      public.payment_registry_expense_label_v2(p.expense_type) expense_label,
      (p.status='approved' and p.month>=first_carryover_month and p.month<m) as is_carryover,
      case
        when p.status='approved' and p.month>=first_carryover_month and p.month<m then 'approved_carryover'
        when p.status='paid' and p.month>=first_carryover_month and p.month<m and (case when executor_current_month then date_trunc('month',p.paid_at at time zone 'Europe/Minsk')::date
         else date_trunc('month',p.paid_at)::date end)=m then 'paid_from_previous'
        else 'origin_month'
      end as operational_reason
    from public.payment_registry p
    where (p.month=m
       or (p.status='approved' and p.month>=first_carryover_month and p.month<m)
       or (p.status='paid' and p.month>=first_carryover_month and p.month<m and (case when executor_current_month then date_trunc('month',p.paid_at at time zone 'Europe/Minsk')::date
         else date_trunc('month',p.paid_at)::date end)=m))
      and (et is null or p.expense_type=et)
  )
  select count(*) into total
  from scoped p
  where (p_status is null or p_status='' or p.status=p_status)
    and (
      q='' or lower(p.description) like '%'||q||'%'
      or lower(coalesce(p.creator_comment,'')) like '%'||q||'%'
      or lower(coalesce(p.expense_label,'')) like '%'||q||'%'
      or lower(coalesce(p.created_by_email,'')) like '%'||q||'%'
      or lower(coalesce(p.approved_by_email,'')) like '%'||q||'%'
      or lower(coalesce(p.paid_by_email,'')) like '%'||q||'%'
    );

  with scoped as (
    select p.*,
      public.payment_registry_expense_label_v2(p.expense_type) expense_label,
      (p.status='approved' and p.month>=first_carryover_month and p.month<m) as is_carryover,
      case
        when p.status='approved' and p.month>=first_carryover_month and p.month<m then 'approved_carryover'
        when p.status='paid' and p.month>=first_carryover_month and p.month<m and (case when executor_current_month then date_trunc('month',p.paid_at at time zone 'Europe/Minsk')::date
         else date_trunc('month',p.paid_at)::date end)=m then 'paid_from_previous'
        else 'origin_month'
      end as operational_reason
    from public.payment_registry p
    where (p.month=m
       or (p.status='approved' and p.month>=first_carryover_month and p.month<m)
       or (p.status='paid' and p.month>=first_carryover_month and p.month<m and (case when executor_current_month then date_trunc('month',p.paid_at at time zone 'Europe/Minsk')::date
         else date_trunc('month',p.paid_at)::date end)=m))
      and (et is null or p.expense_type=et)
  )
  select coalesce(jsonb_agg(to_jsonb(x) order by x.sort_rank,x.created_at desc),'[]'::jsonb)
  into rows
  from (
    select p.*,
      case p.status
        when 'submitted' then 0 when 'approved' then 1 when 'paid' then 2
        when 'draft' then 3 when 'rejected' then 4 else 5
      end as sort_rank,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id',f.id,'storage_path',f.storage_path,'original_name',f.original_name,
          'mime_type',f.mime_type,'size_bytes',f.size_bytes,'created_at',f.created_at
        ) order by f.created_at)
        from public.payment_registry_files f where f.payment_id=p.id
      ),'[]'::jsonb) files
    from scoped p
    where (p_status is null or p_status='' or p.status=p_status)
      and (
        q='' or lower(p.description) like '%'||q||'%'
        or lower(coalesce(p.creator_comment,'')) like '%'||q||'%'
        or lower(coalesce(p.expense_label,'')) like '%'||q||'%'
        or lower(coalesce(p.created_by_email,'')) like '%'||q||'%'
        or lower(coalesce(p.approved_by_email,'')) like '%'||q||'%'
        or lower(coalesce(p.paid_by_email,'')) like '%'||q||'%'
      )
    order by
      case p.status when 'submitted' then 0 when 'approved' then 1 when 'paid' then 2
        when 'draft' then 3 when 'rejected' then 4 else 5 end,
      p.created_at desc
    limit lim offset off
  ) x;

  return jsonb_build_object(
    'month',m,'expense_type',et,'total',total,'rows',rows,'limit',lim,'offset',off
  );
end;
$function$;
