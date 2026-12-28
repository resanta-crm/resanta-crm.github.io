set local lock_timeout='3s';set local statement_timeout='26s';
do $guard$
begin
 if exists(select from vt_acts.assignment where month >= date '2027-01-01') then raise exception 'PLAN_ALREADY_STARTED'; end if;
 if exists(select from vt_acts.config where first_month<>'2027-01-01') then raise exception 'CHECK_PLAN_OPENING';end if;
 if (select count(*) from vt_acts.config)<>1 then raise exception 'VERIFY_BRANCH';end if;
end $guard$;
-- Use linked purchase evidence, verified branch roles and quarterly reconciliation plans.
alter table vt_acts.config add column branch_df uuid references public.users;
alter table vt_acts.config add constraint act_two_heads check(branch_df is null or branch_df<>director);
-- Keep user assignments in the private branch configuration.

create table vt_acts.days_off(branch uuid references vt_acts.config,day date not null,primary key(branch,day));
alter table vt_acts.days_off enable row level security;
revoke all on vt_acts.days_off from public,anon,authenticated,service_role;

-- Copy the one branch-authorized DF candidate before replacing the role view.
-- Abort if the confirmed roster or the original access scopes have changed.
do $assign$
declare b uuid; candidate uuid;
begin
 select branch into strict b from vt_acts.config;
 select id into strict candidate from vt_acts.staff where branch=b and kind='lead';
 update vt_acts.config set branch_df=candidate where branch=b and branch_df is null;
 if not found then raise exception 'ACT_MAPPING_CHANGED'; end if;
end $assign$;
insert into vt_acts.days_off(branch,day) select k.branch,h.dt from vt_acts.config k cross join (values(date '2027-01-01'),(date '2027-01-07'),(date '2027-03-08')) as h(dt) on conflict do nothing;
create or replace view vt_acts.staff with (security_invoker=true) as
 select k.branch, u.id,u.name,case when u.role='boss' and u.id=k.director then 'dfs'
 when u.role='boss' and u.id=k.branch_df then 'df' when u.role='office_manager' then 'om' else 'mpp' end kind
 from vt_acts.config k join public.crm_client_branches_v1 b on b.id=k.branch
 join public.users u on u.region=b.name join auth.users a on a.id=u.id and lower(a.email)=lower(u.email)
 where a.email_confirmed_at is not null and (a.banned_until is null or a.banned_until<now())
 and ((((u.role='boss' and u.id in (k.director,k.branch_df)) or u.role='manager') and u.access_scope='standard' and exists(
 select from public.crm_client_branch_users_v1 l where l.user_id=u.id and l.branch_id=k.branch))
 or (u.role='office_manager' and u.id=k.office and coalesce(u.access_scope,'standard') in ('standard','payments_only')));
create or replace function vt_acts.receive(m jsonb, manual_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 k vt_acts.config; h text:=m->>'sha'; msg text:=m->>'mail'; cust text:=btrim(m->>'name'); taxid text:=m->>'tax';
 first_day date:=(m->>'start')::date; last_day date:=(m->>'end')::date;
 byt bytea; r uuid; candidates uuid[]; conflict text; is_test boolean;
begin
 select * into k from vt_acts.config where firm=m->>'orgTax' and sender=m->>'source';
 if k.branch is null or cust is null or length(cust) not between 2 and 200 or taxid is null or taxid !~ '^[0-9]{9}$'
 or taxid=k.firm or h is null or h !~ '^[a-f0-9]{64}$' or msg is null or msg!~'^[a-zA-Z0-9._-]{1,149}$'
 or (m->>'currency') is distinct from 'BYN' or first_day is null or last_day is null or first_day>last_day
 or first_day<'2020-01-01' or last_day>vt_acts.today()+370 or not (m ?& array['sent','debit','credit','balance','subject'])
 then raise exception 'ACT_IMPORT_INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended('vt:acts:'||k.branch,0));
 is_test:=coalesce(m->>'subject','')~*'\m(ТЕСТ|TEST)\M';
 perform pg_advisory_xact_lock(hashtextextended('recon-sha'||h,0));
 if manual_id is null then
   if exists(select from vt_acts.exceptions x where x.sha=h and x.resolved_at is null) then
    insert into vt_acts.receipts(msg,digest,outcome) values(msg,h,'review') on conflict do nothing;
    return jsonb_build_object('status','review','sha',h);
   end if;
   if exists(select from vt_acts.reports d where d.sha=h and (d.test=is_test or not d.test)) then
    insert into vt_acts.receipts(msg,digest,outcome) values(msg,h,'duplicate') on conflict do nothing;
    return jsonb_build_object('status','duplicate','sha',h);
   end if;
   byt=decode(m->>'xls','base64');
   if byt is null or octet_length(byt) not between 512 and 5242880 or (substring(byt from 1 for 8)<>decode('d0cf11e0a1b11ae1','hex') and substring(byt from 1 for 4)<>decode('504b0304','hex'))
     or octet_length(byt)<>(m->>'size')::integer then raise exception 'ACT_INVALID_XLS';end if;
   insert into vt_acts.files(sha,bytes,source) values(h,byt,case when substring(byt from 1 for 4)=decode('504b0304','hex') then 'xlsx' else 'xls' end) on conflict do nothing;
 else
   if not exists(select from vt_acts.exceptions x where x.sha=h and x.branch=k.branch and x.resolved_at is null) then raise exception 'ACT_QUEUE_CHANGED';end if;
 end if;
 -- An existing verified private link wins; a different verified tax number always blocks.
 select p.customer into r from vt_acts.parties p join vt_acts.directory c on c.id=p.customer and c.branch=p.branch
 where p.tax=taxid and p.branch=k.branch and not c.archived and (c.tax=taxid or (c.tax is null and p.linked_by is not null));
 if r is null then
   select array_agg(distinct c.id) into candidates from vt_acts.directory c
   where c.branch=k.branch and not c.archived and c.tax=taxid;
   -- A name or an alias alone is never sufficient to establish identity.
   if cardinality(candidates)=1 then r:=candidates[1];end if;
 end if;
 if manual_id is not null then
   if (r is not null and r<>manual_id) or exists(select from vt_acts.directory other
       where other.branch=k.branch and not other.archived and other.tax=taxid and other.id<>manual_id) then
      raise exception 'ACT_CONFLICT'; end if;
   if not exists(select from vt_acts.directory c where c.id=manual_id and c.branch=k.branch and not c.archived and (c.tax is null or c.tax=taxid)) then
    raise exception 'ACT_WRONG_BRANCH_OR_TAX'; end if;
   r:=manual_id;
 end if;
 if r is null or exists(select from vt_acts.parties p where p.branch=k.branch and ((p.customer=r and p.tax<>taxid) or(p.tax=taxid and p.customer<>r))) then
   if manual_id is not null then raise exception 'ACT_CONFLICT'; end if;
   delete from vt_acts.exceptions where sha=h and resolved_at is not null;
   insert into vt_acts.exceptions(branch,sha,msg,details,reason) values(k.branch,h,msg,m-'xls',case when r is null then 'Нет однозначной карточки' else 'Конфликт УНП' end);
   insert into vt_acts.receipts(msg,digest,outcome) values(msg,h,'review') on conflict on constraint receipts_pkey do update set outcome='review';
   return jsonb_build_object('status','review','sha',h);
 end if;
 if manual_id is not null then update vt_acts.parties set linked_by=auth.uid() where branch=k.branch and tax=taxid and customer=r;end if;
 insert into vt_acts.parties(branch,tax,customer,linked_by) values(k.branch,taxid,r,auth.uid()) on conflict do nothing;

 insert into vt_acts.reports(branch,tax,client_name,period_start,period_end,debit,credit,balance,sha,source_date,test)
 values(k.branch,taxid,cust,first_day,last_day,(m->>'debit')::bigint,(m->>'credit')::bigint,(m->>'balance')::bigint,h,(m->>'sent')::timestamptz,is_test);
 update vt_acts.exceptions set resolved_at=now(),actor=auth.uid() where sha=h and resolved_at is null;
 insert into vt_acts.receipts(msg,digest,outcome) values(msg,h,'imported') on conflict on constraint receipts_pkey do update set outcome='imported';
 insert into vt_acts.journal(actor,action,reference) values(auth.uid(),'import',h);
 return jsonb_build_object('status','added','sha',h,'client',r,'test',is_test);
end$$;
create or replace function vt_acts.book(b uuid, mo date) returns table(grp uuid,cid uuid,title text,rep text,cards uuid[],unp text,
 overdue numeric,debt numeric,cash boolean,last_date date,done boolean,latest uuid,client_name text,code text,sales boolean)
language sql stable security definer set search_path='' as $$
 -- A sale at any point in time qualifies. Never use a net snapshot, a visit,
 -- payment method, name match or editable client status as proof of purchase.
 with dir as materialized (select * from vt_acts.directory where branch=b and not archived),
 evidence as materialized (
    select distinct client_id from public.purchase_history where revenue>0
    union select client_id from public.client_purchases
      where greatest(rev_2023,rev_2024,rev_2025,rev_2026,revenue_total)>0
    union select client_id from public.client_purchase_items where revenue_total>0
    union select client_id from public.client_revenue_legacy_baseline where revenue_baseline>0
 ), eligible as materialized (
    select distinct a.legal_id from dir a join evidence e on e.client_id=a.id
 ),
 sales as (select distinct lower(btrim(i.client_name)) nm from public.crm_daily_sales_rows_v4 i
 join public.crm_daily_sales_runs_v4 rr on rr.id=i.run_id join public.crm_client_branches_v1 bb on bb.id=b and bb.name=rr.branch
 where i.revenue>0 and rr.report_day>=case when extract(month from mo)=1 then (mo-interval '1 year')::date else (date_trunc('quarter',mo)-interval '3 months')::date end
 and rr.report_day<mo),
 overdue as (select lower(btrim(client_name)) nm,max(debt_overdue) amt from public.client_debt
 where report_date>=vt_acts.today()-31 group by 1),
 paid as (select distinct client_id from public.cash_receipts_1c where document_at>=mo-180 and document_at<mo+interval '1 month'),
 docs as (select d.*,p.received from vt_acts.current_docs d left join vt_acts.proofs p on p.doc=d.id and p.delta=0
    where d.branch=b and not d.test and d.rev=1 and d.period_end<(mo+interval '1 month')),
 history as (select legal_id,max(received) filter(where received<(mo+interval '1 month')) as last_date,
   bool_or(received>=date_trunc('quarter',mo)::date and received<mo+interval '1 month') as done,
   (array_agg(id order by period_end desc,period_start desc,source_date desc))[1] latest,
   (array_agg(balance order by period_end desc,period_start desc,source_date desc))[1] balance from docs group by legal_id),
 grouped as (
 select c.legal_id, (array_agg(c.id order by (p.tax is not null) desc,c.id))[1] id,
 min(c.legal_name) as title, array_agg(c.id order by c.id) cards,coalesce(max(p.tax),max(c.tax)) tax,
 max(coalesce(o.amt,0)) arrears, bool_or(y.client_id is not null) cash, bool_or(sa.nm is not null) sales
 from dir c left join vt_acts.parties p on p.customer=c.id and p.branch=b
 left join overdue o on o.nm=lower(btrim(c.name))
 left join sales sa on sa.nm=lower(btrim(c.name))
 left join paid y on y.client_id=c.id group by c.legal_id having c.legal_id in (select legal_id from eligible))
 select g.legal_id,g.id,g.title,c.manager,g.cards,g.tax,g.arrears,
 greatest(g.arrears,coalesce(h.balance/100.0,0)),g.cash,h.last_date,coalesce(h.done,false),h.latest,c.name,c.code,g.sales
 from grouped g join dir c on c.id=g.id left join history h on h.legal_id=g.legal_id
$$;
create or replace function vt_acts.generate(b uuid,mo date) returns integer language plpgsql security definer set search_path='' as $$
declare lim jsonb; inserted_count int;begin
 if mo is null or mo<>date_trunc('month',mo)::date or mo<(select first_month from vt_acts.config where branch=b)
 or mo>date_trunc('month',vt_acts.today())::date then return 0;end if;
 perform pg_advisory_xact_lock(hashtextextended('vt:quarter:'||b||date_trunc('quarter',mo)::date,0));
 perform pg_advisory_xact_lock(hashtextextended('recon-plan'||b||mo,0));
 if (select count(*) from vt_acts.staff where branch=b and kind in ('df','om'))<>2
 or exists(select from vt_acts.assignment where month=mo and branch=b) then return 0;end if;
 lim:=vt_acts.norms(b,mo);
 with people as (
 select s.id,s.kind,(lim->>s.kind)::int quota from vt_acts.staff s where s.branch=b and s.kind in ('df','om')
 ), slots as (
 select id,row_number() over(order by i::numeric/greatest(quota,1),id) n
 from people cross join lateral generate_series(1,quota) g(i)
 ), candidates as (
 select a.*, case when a.overdue>0 then 'ПДЗ' when a.debt>0 then 'ДЗ' when a.cash then 'Наличные' else 'Общий охват' end why,
 row_number() over(order by a.done, (a.overdue>0) desc,a.overdue desc,a.debt desc,a.cash desc,a.sales desc,a.last_date nulls first,a.grp) n
 from vt_acts.book(b,mo) a where not a.done and not exists(
  select from vt_acts.assignment x left join vt_acts.directory d on d.id=x.client
  where x.branch=b and x.month>=date_trunc('quarter',mo)::date and x.month<=mo and
  (x.client_key=a.grp or d.legal_id=a.grp))
 ), managers as (
   select name,min(id::text)::uuid uid from vt_acts.staff where kind='mpp' and branch=b group by name having count(*)=1
 ), local_work as (
   select x.*, m.uid, row_number() over(partition by m.uid order by x.n) pos
   from candidates x join managers m on m.name=x.rep where x.n>(select count(*) from slots)
 ), forecast as (
   select 3-(extract(month from mo)::int-1)%3 months_left, (select count(*) from slots) core
 ), workload as (
   select greatest(0,ceil(((select count(*) from candidates)-core*months_left)::numeric/months_left)) extra from forecast
 ), rotating as (
   select lw.*,row_number() over(order by lw.pos,lw.n) slot_no from local_work lw
 ), chosen as (
   select x.grp,x.cid,r.id employee,x.why,x.n from candidates x join slots r on x.n=r.n
   union all select grp,cid,uid,why,n from rotating where slot_no<=(select extra from workload)
 ), calendar as (
   select *,row_number() over(partition by employee order by n) seq, count(*) over(partition by employee) cnt from chosen
 ), workdays as (
   select mo+i dt,row_number() over(order by i) rn,count(*) over() days from generate_series(0,(mo+interval '1 month')::date-mo-1) z(i)
   where extract(isodow from mo+i)<6 and not exists(select from vt_acts.days_off z where z.branch=b and z.day=mo+i)
 )
 insert into vt_acts.assignment(month,branch,client_key,client,employee,priority,deadline,rank_no)
 select mo,b,x.grp,x.cid,x.employee,x.why,w.dt,x.n::int from calendar x
 join workdays w on w.rn=1+floor((x.seq-1)*w.days::numeric/x.cnt) on conflict do nothing;
 get diagnostics inserted_count=row_count;
 return inserted_count;
end$$;
create or replace function vt_acts.registry(b uuid, mo date) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('branch',k.name,'name',r.client_name,'tax',r.tax,'start',r.period_start,'end',r.period_end,
 'manager',h.manager,'employee',e.name,'channel',p.channel,'contact',p.contact,'signed',p.signed,'received',p.received,
 'expected',r.balance,'actual',p.client_balance,'difference',p.delta,'recognition',p.recognition,'confirmed',p.confirmed_at,'id',r.id,'sha',p.sha,'type',f.source) order by r.client_name,r.period_end,r.id),'[]'::jsonb)
 from vt_acts.reports r join vt_acts.proofs p on p.doc=r.id join vt_acts.files f on f.sha=p.sha
 join public.users e on e.id=p.employee join public.crm_client_branches_v1 k on k.id=r.branch
 join vt_acts.current_docs h on h.id=r.id
 where r.branch=b and p.delta=0 and p.received>=mo and p.received<mo+interval '1 month' and not r.test and h.rev=1
$$;
create or replace function vt_acts.batch(today date) returns jsonb language plpgsql security definer set search_path='' as $$
declare k vt_acts.config;mo date:=date_trunc('month',today)::date; closed_m date:=(mo-interval '1 month')::date;
 q date:=date_trunc('quarter',today)::date; who record; rr uuid; msgid uuid; n int:=0;made int:=0; stage int; title text; missing int;
begin
 perform pg_advisory_xact_lock(hashtextextended('vt:monthly-acts',0));
 for k in select * from vt_acts.config where first_month<=mo loop
   made:=made+vt_acts.generate(k.branch,mo);
   if closed_m>=k.first_month then
    insert into vt_acts.packs(branch,month,idx) values(k.branch,closed_m,vt_acts.registry(k.branch,closed_m))
    on conflict(branch,month)do nothing;
   end if;
   if extract(month from today)::int%3<>0 or not k.reminders or extract(day from today)>28 then continue;end if;
   stage:=(extract(day from today)::int-1)/7;
   for who in
    select s.id as employee, array_agg(distinct c.id) clients
    from vt_acts.directory c join vt_acts.staff s on s.branch=c.branch and s.kind='mpp' and s.name=c.manager
     and 1=(select count(*) from vt_acts.staff staff_check where staff_check.kind='mpp' and staff_check.branch=c.branch and staff_check.name=c.manager)
    join vt_acts.current_docs r on c.legal_id=r.legal_id and r.branch=c.branch and r.customer=c.id and r.rev=1 and not r.test
    left join vt_acts.proofs p on p.doc=r.id
    where c.branch=k.branch and not c.archived and not r.archived and r.period_start in (q,(q+interval '1 month')::date)
    and r.period_end=(r.period_start+interval '1 month - 1 day')::date and (p.doc is null or p.delta is distinct from 0)
    group by s.id
   loop
    if exists(select from vt_acts.notifications z where z.actor=who.employee and z.period=mo and z.kind='sign' and (z.step=stage or z.created_at>now()-interval '6 days')) then continue;end if;
    select r.id into rr from public.connect_rooms_v1 r
    where r.kind='direct' and r.direct_key=least(k.director::text,who.employee::text)||':'||greatest(k.director::text,who.employee::text)
    and exists(select from public.connect_room_members_v1 t where t.room_id=r.id and t.user_id=who.employee)
    and exists(select from public.connect_room_members_v1 t where t.room_id=r.id and t.user_id=k.director)
    and not exists(select from public.connect_room_members_v1 t where t.room_id=r.id and t.user_id not in (k.director,who.employee));
    if rr is null or not public.connect_active_staff_v1(who.employee) then continue;end if;
    msgid:=gen_random_uuid();
    insert into vt_acts.notifications(actor,entity,period,step,kind,message) values(who.employee,k.branch,mo,stage,'sign',msgid)
    on conflict do nothing;
    if found then
      insert into public.connect_messages_v1(id,room_id,sender_id,body) values(msgid,rr,null,
       format('Акты сверки · Не хватает подписей за первые два месяца квартала. Проверьте карточки клиентов. [act:%s]',array_to_string(who.clients,',')));
      n:=n+1;
    end if;
   end loop;
 end loop;
 return jsonb_build_object('planned',made,'notifications',n);
end$$;

create or replace function public.crm_vt_acts_v1(action text default 'list',payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me vt_acts.staff; k vt_acts.config; mo date; fin date; today date:=vt_acts.today(); mid date:=date_trunc('month',today)::date;
 obj uuid; entry vt_acts.current_docs; person uuid; h text; raw bytea; mime text; channel text; dt date; sig date; got date;
 details jsonb; report jsonb; waiting jsonb; registry jsonb; group_ids uuid[]; plans jsonb;
 df int; om int; token text; result jsonb;actor_name text;startq date;finishq date;
begin

 me:=vt_acts.authorize();
 if action='access' then return jsonb_build_object('id',me.id,'role',me.kind);end if;
 select * into strict k from vt_acts.config where branch=me.branch;
 mo:=coalesce((payload->>'month')::date,mid);
 if mo<>date_trunc('month',mo)::date or mo<'2020-01-01' or mo>mid+interval '12 months' then raise exception 'ACT_MONTH'; end if;
 fin:=(mo+interval '1 month')::date;
 startq:=date_trunc('quarter',mo)::date;
 finishq:=(startq+interval '3 months')::date;
 if action='limits' then
   perform pg_advisory_xact_lock(hashtextextended('recon-plan'||me.branch||mo,0));
   if me.kind not in ('df','dfs') then raise insufficient_privilege; end if;
   df:=(payload->>'df')::int; om:=(payload->>'om')::int;
   if mo<greatest(mid,k.first_month) or df is null or om is null or df not between 0 and 1000 or om not between 0 and 1000 then raise exception 'ACT_LIMIT';end if;
   perform pg_advisory_xact_lock(hashtextextended('recon-plan'||me.branch||mo,0));
   if exists(select from vt_acts.assignment where branch=me.branch and month=mo) then raise exception 'ACT_PLAN_FIXED';end if;
   insert into vt_acts.targets(branch,period,df,om,changed_by) values(me.branch,mo,df,om,me.id)
    on conflict(branch,period)do update set df=excluded.df,om=excluded.om,changed_at=now(),changed_by=me.id;
   insert into vt_acts.journal(actor,action,reference)values(me.id,'limits',mo||' '||df||'/'||om);
   if mo=mid then perform vt_acts.generate(me.branch,mo);end if;
   return vt_acts.norms(me.branch,mo);
 end if;
 if action='review' then
   if me.kind not in ('df','dfs') or payload->>'confirmed' is distinct from 'yes' then raise insufficient_privilege;end if;
   select x.details into strict details from vt_acts.exceptions x where x.sha=payload->>'sha' and x.branch=me.branch and x.resolved_at is null;
   return vt_acts.receive(details,(payload->>'client')::uuid);
 end if;
 if action='queue-file' then
   if me.kind not in ('df','dfs') then raise insufficient_privilege;end if;
   select x.sha into strict h from vt_acts.exceptions x where x.branch=me.branch and x.sha=payload->>'sha' and x.resolved_at is null;
 elsif action in ('get','contact','sign','history') then
   obj:=(payload->>'id')::uuid;
   select * into entry from vt_acts.current_docs where id=obj and branch=me.branch;
   if entry.id is null or not vt_acts.visible(entry.customer) then raise insufficient_privilege using message='ACT_SCOPE';end if;
   if action='get' then
     if payload->>'type'='previous' then
       select old_sha into strict h from vt_acts.replaced_scans where doc=obj and old_sha=payload->>'sha';
     elsif payload->>'type'='signed' then select p.sha into strict h from vt_acts.proofs p where p.doc=obj;else h:=entry.sha;end if;
   elsif action='history' then
     return jsonb_build_object('contacts',(select coalesce(jsonb_agg(jsonb_build_object('when',c.contact,'method',c.channel,'name',u.name,'at',c.logged_at) order by c.logged_at desc),'[]') from vt_acts.contacts c join public.users u on u.id=c.actor where doc=obj));
   else
     if entry.rev<>1 or entry.archived then raise exception 'ACT_HISTORY';end if;
     perform pg_advisory_xact_lock(hashtextextended('vt:acts:'||me.branch,0));
     if exists(select from vt_acts.proofs where doc=obj and
        (action<>'sign' or delta=0 or payload->>'replaces' is distinct from sha)) or
        not exists(select from vt_acts.current_docs where id=obj and rev=1) then raise exception 'ACT_ALREADY_CLOSED';end if;
     dt:=(payload->>'contact')::date;channel:=payload->>'channel';
     if dt is null or dt>today or dt<entry.period_start or channel is null or channel not in('E-mail','Лично','Мессенджер','ЭДО','Телефон','Почта') then raise exception 'ACT_CONTACT';end if;
     insert into vt_acts.contacts(doc,actor,contact,channel)values(obj,me.id,dt,channel) on conflict do nothing;
     if action='sign' then
       sig:=(payload->>'signed')::date;got:=(payload->>'received')::date;
       if payload->>'personal' is distinct from 'yes' or sig is null or got is null or dt>sig or sig>got or got>today or
          (not entry.test and (sig<entry.period_end or got<mid)) then raise exception 'ACT_CONFIRM';end if;
       raw:=decode(payload->>'data','base64');
       if raw is null or octet_length(raw) not between 150 and 4194304 then raise exception 'ACT_FILE_SIZE';end if;
       mime:=case when substring(raw from 1 for 5)=decode('255044462d','hex') and position(decode('2525454f46','hex') in substring(raw from greatest(1,octet_length(raw)-1024)))>0 then 'pdf'
        when substring(raw from 1 for 8)=decode('89504e470d0a1a0a','hex') and substring(raw from octet_length(raw)-7 for 8)=decode('49454e44ae426082','hex') then 'png'
        when substring(raw from 1 for 3)=decode('ffd8ff','hex') and substring(raw from octet_length(raw)-1 for 2)=decode('ffd9','hex') then 'jpg' end;
       if mime is null then raise exception 'ACT_PDF_PHOTO';end if;
       h:=encode(extensions.digest(raw,'sha256'),'hex');
       if exists(select from vt_acts.files where sha=h) then raise exception 'ACT_DUPLICATE_SIGNED';end if;
       insert into vt_acts.files values(h,mime,raw,now());
       if payload->>'verified' is distinct from 'yes' or coalesce(payload->>'balance','') !~ '^-?[0-9]{1,15}$'
          or coalesce(payload->>'recognition','') not in ('manual','ocr','corrected')
          or (payload->>'recognition'='ocr' and (payload->>'reading' is distinct from payload->>'balance' or
          coalesce((payload->>'confidence')::int,0)<65)) then raise exception 'ACT_AMOUNT';end if;
       insert into vt_acts.replaced_scans(doc,old_sha,old_fields,replaced_by)
         select obj,p.sha,to_jsonb(p),me.id from vt_acts.proofs p where p.doc=obj and p.delta is distinct from 0;
       delete from vt_acts.proofs where doc=obj and delta is distinct from 0;
       insert into vt_acts.proofs(doc,employee,contact,channel,signed,received,sha,client_balance,delta,reading,recognition,confidence,file_page)
       values(obj,me.id,dt,channel,sig,got,h,(payload->>'balance')::bigint,(payload->>'balance')::bigint-entry.balance,
        (payload->>'reading')::bigint,payload->>'recognition',(payload->>'confidence')::int,(payload->>'page')::int);
       insert into vt_acts.journal(actor,action,reference)values(me.id,'signed_personally',obj::text);
     end if;
     return jsonb_build_object('ok',true);
   end if;
 elsif action='registry' then
   if me.kind not in ('df','dfs','om') then raise insufficient_privilege;end if;
   select idx into registry from vt_acts.packs where branch=me.branch and month=mo;
   return jsonb_build_object('closed',registry is not null,'rows',coalesce(registry,vt_acts.registry(me.branch,mo)));
 elsif action='list' then
   if mo=mid and not exists(select from vt_acts.assignment where month=mo and branch=me.branch) then perform vt_acts.generate(me.branch,mo);end if;
   with scope as materialized(
     select c.* from vt_acts.directory c where c.branch=me.branch and (me.kind<>'mpp' or (not c.archived and c.manager=me.name))
   ), base as (
    select a.*,case when me.kind='mpp' then array(select s.id from scope s where s.legal_id=a.grp) else a.cards end visible_cards,
     p.employee,p.deadline,p.priority,p.rank_no
    from vt_acts.book(me.branch,mo) a left join vt_acts.assignment p on p.branch=me.branch and p.month=mo and p.client_key=a.grp
    where exists(select from scope s where s.id=a.cid)
   )
   select coalesce(jsonb_agg(jsonb_build_object('id',cid,'group',grp,'cards',visible_cards,'name',title,'client',client_name,'tax',unp,'code',code,'manager',rep,
   'overdue',overdue,'debt',debt,'cash',cash,'sales',sales,'last',last_date,'covered',done,'employee',employee,'deadline',deadline,
    'priority',coalesce(priority,case when overdue>0 then 'ПДЗ' when debt>0 then 'ДЗ' when cash then 'Наличные' else 'Общий охват' end),'order',rank_no)
   order by rank_no nulls last,done,overdue desc,debt desc,cash desc,last_date nulls first,title),'[]') into details from base;
   select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'client',r.customer,'group',r.legal_id,'name',r.client_name,'tax',r.tax,'start',r.period_start,
    'end',r.period_end,'test',r.test,'original',orig.source,'debit',r.debit,'credit',r.credit,'balance',r.balance,'version',r.rev,'versions',r.versions,
    'sent',r.source_date,'loaded',r.imported_at,'sha',r.sha,'manager',r.manager,
    'contact',cc.contact,'channel',cc.channel,'performer',cu.name,'signed',p.signed,'received',p.received,'employee',p.employee,'who',u.name,'ext',f.source,
    'at',p.confirmed_at,'proof',p.sha,'amount',p.client_balance,'difference',p.delta,'recognition',p.recognition,
    'confidence',p.confidence,'page',p.file_page,'read',p.reading,
    'previous',(select coalesce(jsonb_agg(jsonb_build_object('sha',o.old_sha,'amount',o.old_fields->'client_balance',
      'difference',o.old_fields->'delta','received',o.old_fields->'received') order by o.replaced_at desc),'[]') from vt_acts.replaced_scans o where o.doc=r.id)) order by r.period_end desc,r.source_date desc,r.imported_at desc),'[]')
    into report from vt_acts.current_docs r join vt_acts.files orig on orig.sha=r.sha left join vt_acts.proofs p on p.doc=r.id
    left join vt_acts.files f on f.sha=p.sha left join public.users u on u.id=p.employee
    left join lateral (select * from vt_acts.contacts log where log.doc=r.id order by log.logged_at desc limit 1)cc on true
    left join public.users cu on cu.id=cc.actor
    where r.branch=me.branch and vt_acts.visible(r.customer) and
      (r.period_end>=mo-interval '15 months' and r.period_end<greatest(fin,mid+interval '1 month')
       or (payload->>'client')::uuid in (select v.id from vt_acts.directory v where v.legal_id=r.legal_id)
       or exists(select from vt_acts.proofs pp where pp.doc=r.id and pp.received>=mo and pp.received<fin));
   if me.kind in ('dfs','df') then
     select coalesce(jsonb_agg(jsonb_build_object('sha',x.sha,'name',x.details->>'name','tax',x.details->>'tax','reason',x.reason,'start',x.details->>'start','end',x.details->>'end')),'[]')
     into waiting from vt_acts.exceptions x where branch=me.branch and resolved_at is null;
   end if;
   select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'kind',a.kind,'target',case when a.kind='mpp' then (select count(*) from vt_acts.assignment pa where pa.employee=a.id and pa.month=mo and pa.branch=me.branch) else (vt_acts.norms(me.branch,mo)->>a.kind)::int end,
    'assigned',(select count(*) from vt_acts.assignment pl where pl.month=mo and pl.employee=a.id),
    'fact',(select count(*) from (select distinct on (r.legal_id) pr.employee from vt_acts.current_docs r join vt_acts.proofs pr on pr.doc=r.id
      where r.branch=a.branch and not r.test and r.rev=1 and pr.delta=0 and pr.received>=mo and pr.received<fin
      order by r.legal_id,pr.received,pr.confirmed_at,r.id) credited where credited.employee=a.id))
    order by a.kind,a.name),'[]') into plans from vt_acts.staff a where a.branch=me.branch and a.kind in ('df','om','mpp','dfs') and (me.kind in('df','dfs','om') or a.id=me.id);
   return jsonb_build_object('me',me.id,'role',me.kind,'staff',plans,'month',mo,'name',me.name,'opening',k.first_month,
      'branch',(select name from public.crm_client_branches_v1 where id=me.branch),'norms',vt_acts.norms(me.branch,mo),
      'cards',details,'docs',report,'queue',coalesce(waiting,'[]'::jsonb),'sync',(select jsonb_build_object('checked',checked_at,'issues',issues) from vt_acts.last_sync where branch=me.branch));
 else raise exception 'ACT_ACTION';end if;
 if h is null then raise insufficient_privilege;end if;
 insert into vt_acts.journal(actor,action,reference)values(me.id,'download',h);
 return (select jsonb_build_object('content',encode(bytes,'base64'),'ext',source,'sha',sha) from vt_acts.files where sha=h);
end$$;

do $check$
declare b uuid; begin
 select branch into strict b from vt_acts.config;
 if (select count(*) from vt_acts.staff where branch=b and kind in ('df','dfs','om'))<>3
 or (select count(*) from vt_acts.staff where branch=b and kind='mpp')<>3
 or (select count(distinct name) from vt_acts.staff where branch=b and kind='mpp')<>3
 or exists(select from vt_acts.staff where branch=b and kind not in ('df','dfs','om','mpp'))
 or (select count(*) from vt_acts.staff where branch=b and kind='df')<>1
 or (select count(*) from vt_acts.staff where branch=b and kind='dfs')<>1
 then raise exception 'REGION_STAFF_MISMATCH'; end if;
 if has_function_privilege('anon','public.crm_vt_acts_v1(text,jsonb)','execute')
 or has_function_privilege('authenticated','public.crm_vt_import_v1(jsonb)','execute')
 or not has_function_privilege('authenticated','public.crm_vt_acts_v1(text,jsonb)','execute')
 or not has_function_privilege('service_role','public.crm_vt_import_v1(jsonb)','execute')
 then raise exception 'UNSAFE_ACL'; end if;
end $check$;

