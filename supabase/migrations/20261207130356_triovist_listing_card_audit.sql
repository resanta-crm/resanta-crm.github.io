-- Service-only audit results. One paid run owns a given evidence snapshot.
create table public.triovist_card_audits_v1(
 sku text not null,
 evidence_key text not null check(evidence_key ~ '^[0-9a-f]{64}$'),
 state text not null check(state in ('running','ready','failed')),
 lease uuid not null,
 started_at timestamptz not null default now(),
 finished_at timestamptz,
 result jsonb,
 error_code text,
 primary key(sku,evidence_key)
);
alter table public.triovist_card_audits_v1 enable row level security;
revoke all on public.triovist_card_audits_v1 from public,anon,authenticated;
grant select,insert,update on public.triovist_card_audits_v1 to service_role;

create function public.triovist_card_audit_claim_v1(p_sku text,p_evidence_key text,p_lease uuid)
returns text language plpgsql security invoker set search_path='' as $$
declare state_now text;
begin
 insert into public.triovist_card_audits_v1(sku,evidence_key,state,lease)
 values(p_sku,p_evidence_key,'running',p_lease)
 on conflict (sku,evidence_key) do nothing;
 if found then return 'claimed';end if;
 update public.triovist_card_audits_v1
 set state='running',lease=p_lease,started_at=now(),finished_at=null,result=null,error_code=null
 where sku=p_sku and evidence_key=p_evidence_key
   and (state='failed' and finished_at<now()-interval '15 seconds'
        or state='running' and started_at<now()-interval '3 minutes');
 if found then return 'claimed';end if;
 select state into state_now from public.triovist_card_audits_v1 where sku=p_sku and evidence_key=p_evidence_key;
 return state_now;
end $$;
revoke all on function public.triovist_card_audit_claim_v1(text,text,uuid) from public,anon,authenticated;
grant execute on function public.triovist_card_audit_claim_v1(text,text,uuid) to service_role;
