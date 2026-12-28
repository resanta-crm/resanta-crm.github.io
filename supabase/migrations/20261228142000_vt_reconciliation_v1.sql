-- Reconciliation for the Vitebsk 1C organisation. No privileges on CRM business tables are changed.
create schema vt_acts;
revoke all on schema vt_acts from public,anon,authenticated,service_role;
alter default privileges in schema vt_acts revoke execute on functions from public;
create table vt_acts.config(
 branch uuid primary key references public.crm_client_branches_v1, firm text unique not null check(firm~'^\d{9}$'),
 director uuid not null references public.users, office uuid references public.users, sender text not null,
 first_month date not null, reminders boolean not null default false);
create table vt_acts.targets(
 branch uuid references vt_acts.config,period date not null,df int not null check(df between 0 and 1000),
 om int not null check(om between 0 and 1000),changed_by uuid not null,changed_at timestamptz not null default now(),primary key(branch,period));
create table vt_acts.files(
 sha text primary key check(sha~'^[a-f0-9]{64}$'),source text not null check(source in ('xls','xlsx','pdf','jpg','png')),
 bytes bytea not null check(octet_length(bytes) between 150 and 5242880),
 created_at timestamptz default now(),check(sha=encode(extensions.digest(bytes,'sha256'),'hex')));
create table vt_acts.parties(
 branch uuid references vt_acts.config,tax text not null check(tax ~ '^\d{9}$'), customer uuid not null references public.clients,
 linked_at timestamptz default now(),linked_by uuid,primary key(branch,tax),unique(branch,customer));
create table vt_acts.reports(
 id uuid primary key default gen_random_uuid(),branch uuid not null references vt_acts.config,
 tax text not null check(tax~'^\d{9}$'),client_name text not null,period_start date not null,period_end date not null,
 debit bigint not null,credit bigint not null,balance bigint not null,sha text not null references vt_acts.files,
 source_date timestamptz not null,imported_at timestamptz not null default clock_timestamp(),test boolean not null,
 unique(sha,test),check(period_start<=period_end));
create index vt_reports_i on vt_acts.reports(branch,tax,period_end desc,source_date desc);
create table vt_acts.receipts(
 msg text not null,digest text not null,received timestamptz default now(),outcome text not null,
 primary key(msg,digest));
create table vt_acts.exceptions(
 branch uuid references vt_acts.config,sha text primary key references vt_acts.files,
 msg text not null,details jsonb not null,reason text not null,resolved_at timestamptz,actor uuid,at timestamptz default now());
create table vt_acts.journal(
 id bigint generated always as identity primary key, actor uuid,action text not null,reference text,at timestamptz not null default now());
create table vt_acts.assignment(
 month date not null,branch uuid not null references vt_acts.config, client_key uuid not null, client uuid not null,
 employee uuid not null,priority text not null,deadline date not null,rank_no int not null,primary key(month,branch,client_key));
create table vt_acts.contacts(
 doc uuid references vt_acts.reports, actor uuid not null,contact date not null,channel text not null,
 logged_at timestamptz default now(),primary key(doc,actor,contact,channel));
create table vt_acts.proofs(
 doc uuid primary key references vt_acts.reports,employee uuid not null,contact date not null,channel text not null,
 signed date not null,received date not null,confirmed_at timestamptz not null default now(),sha text not null unique references vt_acts.files,
 check(contact<=signed and signed<=received));
create table vt_acts.notifications(
 actor uuid,entity uuid,period date,step int,kind text,message uuid not null unique,created_at timestamptz default now(),
 primary key(actor,entity,period,step,kind));
create table vt_acts.packs(
 branch uuid references vt_acts.config,month date,idx jsonb not null,formed timestamptz not null default now(),
 primary key(branch,month));
create table vt_acts.last_sync(
 branch uuid primary key references vt_acts.config,checked_at timestamptz not null default now(),issues int not null default 0);

-- Deployment configuration is populated separately through the private administrative channel.
create function vt_acts.key(s text) returns text language sql immutable set search_path='' as $$
 select lower(regexp_replace(btrim(replace(replace(replace(coalesce(s,''),'«',''),'»',''),'"','')),'[[:space:]]+',' ','g'))
$$;
create function vt_acts.today() returns date language sql stable set search_path='' as $$
 select (now() at time zone 'Europe/Minsk')::date
$$;
create view vt_acts.staff with (security_invoker=true) as
 select k.branch, u.id,u.name,case when u.role='boss' and u.id=k.director then 'df'
 when u.role='boss' then 'lead' when u.role='office_manager' then 'om' else 'mpp' end kind
 from vt_acts.config k join public.crm_client_branches_v1 b on b.id=k.branch
 join public.users u on u.region=b.name join auth.users a on a.id=u.id and lower(a.email)=lower(u.email)
 where a.email_confirmed_at is not null and (a.banned_until is null or a.banned_until<now())
 and ((u.role in ('boss','manager') and u.access_scope='standard' and exists(
 select from public.crm_client_branch_users_v1 l where l.user_id=u.id and l.branch_id=k.branch))
 or (u.role='office_manager' and u.id=k.office and coalesce(u.access_scope,'standard') in ('standard','payments_only')));
create view vt_acts.directory with (security_invoker=true) as
 select l.branch_id branch,c.id,c.name,c.code,c.manager_name manager,coalesce(lg.entity_id,c.id) legal_id,
 coalesce(nullif(btrim(e.name),''),c.name) legal_name,
 nullif(regexp_replace(e.tax_id,'[^0-9]','','g'),'') tax,
 (coalesce(c.is_archived,false) or coalesce(c.to_delete,false)) archived
 from public.clients c join public.crm_client_branch_links_v1 l on c.id=l.client_id
 join vt_acts.config k on k.branch=l.branch_id
 left join public.client360_entity_clients_v1 lg on lg.client_id=c.id
 left join public.client360_entities_v1 e on e.id=lg.entity_id;
create view vt_acts.current_docs with (security_invoker=true) as
 select * from (select d.*,p.customer,cl.legal_id,cl.archived,cl.manager,
 row_number() over(partition by d.branch,d.tax,d.period_start,d.period_end,d.test order by d.source_date desc,d.imported_at desc,d.id) as rev,
 count(*) over(partition by d.branch,d.tax,d.period_start,d.period_end,d.test) versions
 from vt_acts.reports d join vt_acts.parties p on p.branch=d.branch and p.tax=d.tax
 join vt_acts.directory cl on cl.id=p.customer and cl.branch=d.branch) d;
create function vt_acts.authorize() returns vt_acts.staff language plpgsql stable security definer set search_path='' as $$
declare me vt_acts.staff;
begin
 select * into me from vt_acts.staff where id=auth.uid();
 if me.id is null then raise insufficient_privilege using message='ACT_ACCESS';end if;
 return me;
end$$;
create function vt_acts.visible(cid uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from vt_acts.staff a join vt_acts.directory h on h.branch=a.branch
 where a.id=auth.uid() and h.id=cid and (a.kind<>'mpp' or (not h.archived and h.manager=a.name)))
$$;

-- Strict exact legal name / verified UNP; no substring, initials or fuzzy auto-linking.
create function vt_acts.receive(m jsonb, manual_id uuid default null) returns jsonb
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
   if exists(select from vt_acts.reports d where d.sha=h and (d.test=is_test or not d.test)) or exists(select from vt_acts.exceptions x where x.sha=h and x.resolved_at is null) then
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
 where p.tax=taxid and p.branch=k.branch and (c.tax is null or c.tax=taxid);
 if r is null then
   select array_agg(distinct c.id) into candidates from vt_acts.directory c
   where c.branch=k.branch and not c.archived and c.tax=taxid;
   if coalesce(cardinality(candidates),0)=0 then
    select array_agg(distinct c.id) into candidates from vt_acts.directory c
    where c.branch=k.branch and not c.archived and (c.tax is null or c.tax=taxid)
     and (vt_acts.key(c.name)=vt_acts.key(cust) or vt_acts.key(c.legal_name)=vt_acts.key(cust)
       or exists(select from public.client_aliases x where x.client_id=c.id and vt_acts.key(x.alias_name)=vt_acts.key(cust)));
   end if;
   if cardinality(candidates)=1 then r:=candidates[1];end if;
 end if;
 if manual_id is not null then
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
 insert into vt_acts.parties(branch,tax,customer,linked_by) values(k.branch,taxid,r,auth.uid()) on conflict do nothing;

 insert into vt_acts.reports(branch,tax,client_name,period_start,period_end,debit,credit,balance,sha,source_date,test)
 values(k.branch,taxid,cust,first_day,last_day,(m->>'debit')::bigint,(m->>'credit')::bigint,(m->>'balance')::bigint,h,(m->>'sent')::timestamptz,is_test);
 update vt_acts.exceptions set resolved_at=now(),actor=auth.uid() where sha=h and resolved_at is null;
 insert into vt_acts.receipts(msg,digest,outcome) values(msg,h,'imported') on conflict on constraint receipts_pkey do update set outcome='imported';
 insert into vt_acts.journal(actor,action,reference) values(auth.uid(),'import',h);
 return jsonb_build_object('status','added','sha',h,'client',r,'test',is_test);
end$$;

create function vt_acts.book(b uuid, mo date) returns table(grp uuid,cid uuid,title text,rep text,cards uuid[],unp text,
 overdue numeric,debt numeric,cash boolean,last_date date,done boolean,latest uuid,client_name text,code text,sales boolean)
language sql stable security definer set search_path='' as $$
 with dir as materialized (select * from vt_acts.directory where branch=b and not archived),
 sales as (select distinct lower(btrim(i.client_name)) nm from public.crm_daily_sales_rows_v4 i
 join public.crm_daily_sales_runs_v4 rr on rr.id=i.run_id join public.crm_client_branches_v1 bb on bb.id=b and bb.name=rr.branch
 where i.revenue>0 and rr.report_day>=case when extract(month from mo)=1 then (mo-interval '1 year')::date else (date_trunc('quarter',mo)-interval '3 months')::date end
 and rr.report_day<mo+interval '1 month'),
 overdue as (select lower(btrim(client_name)) nm,max(debt_overdue) amt from public.client_debt
 where report_date>=vt_acts.today()-31 group by 1),
 paid as (select distinct client_id from public.cash_receipts_1c where document_at>=mo-180 and document_at<mo+interval '1 month'),
 docs as (select d.*,p.received from vt_acts.current_docs d left join vt_acts.proofs p on p.doc=d.id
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
 left join paid y on y.client_id=c.id group by c.legal_id)
 select g.legal_id,g.id,g.title,c.manager,g.cards,g.tax,g.arrears,
 greatest(g.arrears,coalesce(h.balance/100.0,0)),g.cash,h.last_date,coalesce(h.done,false),h.latest,c.name,c.code,g.sales
 from grouped g join dir c on c.id=g.id left join history h on h.legal_id=g.legal_id
$$;
create function vt_acts.norms(b uuid, mo date) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select jsonb_build_object('df',df,'om',om) from vt_acts.targets where period<=mo and branch=b order by period desc limit 1),'{"df":30,"om":40}'::jsonb)
$$;
create function vt_acts.generate(b uuid,mo date) returns integer language plpgsql security definer set search_path='' as $$
declare lim jsonb; n int;begin
 if mo is null or mo<>date_trunc('month',mo)::date or mo<(select first_month from vt_acts.config where branch=b)
 or mo>date_trunc('month',vt_acts.today())::date then return 0;end if;
 perform pg_advisory_xact_lock(hashtextextended('recon-plan'||b||mo,0));
 lim:=vt_acts.norms(b,mo);
 with people as (
 select s.id,s.kind,(lim->>s.kind)::int quota from vt_acts.staff s where s.branch=b and s.kind in ('df','om')
 ), slots as (
 select id,row_number() over(order by i::numeric/greatest(quota,1),id) n
 from people cross join lateral generate_series(1,quota) g(i)
 ), candidates as (
 select a.*, case when a.overdue>0 then 'ПДЗ' when a.debt>0 then 'ДЗ' when a.cash then 'Наличные' else 'Общий охват' end why,
 row_number() over(order by a.done, (a.overdue>0) desc,a.overdue desc,a.debt desc,a.cash desc,a.sales desc,a.last_date nulls first,a.grp) n
 from vt_acts.book(b,mo) a where not exists(
  select from vt_acts.assignment x left join vt_acts.directory d on d.id=x.client
  where x.branch=b and x.month>=date_trunc('quarter',mo)::date and x.month<=mo and
  (x.client_key=a.grp or d.legal_id=a.grp))
 ), remaining as (
 select *, row_number() over(order by s.n) rn from slots s where (select count(*) from vt_acts.assignment p where p.branch=b and p.month=mo and p.employee=s.id)
  <(select count(*) from slots t where t.id=s.id and t.n<=s.n)
 )
 insert into vt_acts.assignment(month,branch,client_key,client,employee,priority,deadline,rank_no)
 select mo,b,x.grp,x.cid,r.id,x.why,
 mo+least((mo+interval '1 month')::date-mo-1, floor((x.n-1)*((mo+interval '1 month')::date-mo)/greatest(1,(select count(*) from slots)))::int),x.n::int
 from candidates x join remaining r on x.n=r.rn where not x.done on conflict do nothing;
 get diagnostics n=row_count;
 return n;
end$$;

create function vt_acts.registry(b uuid, mo date) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('branch',k.name,'name',r.client_name,'tax',r.tax,'start',r.period_start,'end',r.period_end,
 'manager',h.manager,'employee',e.name,'channel',p.channel,'contact',p.contact,'signed',p.signed,'received',p.received,
 'confirmed',p.confirmed_at,'id',r.id,'sha',p.sha,'type',f.source) order by r.client_name,r.period_end,r.id),'[]'::jsonb)
 from vt_acts.reports r join vt_acts.proofs p on p.doc=r.id join vt_acts.files f on f.sha=p.sha
 join public.users e on e.id=p.employee join public.crm_client_branches_v1 k on k.id=r.branch
 join vt_acts.current_docs h on h.id=r.id
 where r.branch=b and p.received>=mo and p.received<mo+interval '1 month' and not r.test and h.rev=1
$$;
create function vt_acts.batch(today date) returns jsonb language plpgsql security definer set search_path='' as $$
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
    join vt_acts.current_docs r on c.legal_id=r.legal_id and r.branch=c.branch and r.rev=1 and not r.test
    left join vt_acts.proofs p on p.doc=r.id
    where c.branch=k.branch and not c.archived and r.period_start in (q,(q+interval '1 month')::date)
    and r.period_end=(r.period_start+interval '1 month - 1 day')::date and p.doc is null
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


create function public.crm_vt_acts_v1(action text default 'list',payload jsonb default '{}') returns jsonb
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
   if me.kind not in ('df','lead') then raise insufficient_privilege; end if;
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
   if me.kind not in ('df','lead') or payload->>'confirmed' is distinct from 'yes' then raise insufficient_privilege;end if;
   select x.details into strict details from vt_acts.exceptions x where x.sha=payload->>'sha' and x.branch=me.branch and x.resolved_at is null;
   return vt_acts.receive(details,(payload->>'client')::uuid);
 end if;
 if action='queue-file' then
   if me.kind not in ('df','lead') then raise insufficient_privilege;end if;
   select x.sha into strict h from vt_acts.exceptions x where x.branch=me.branch and x.sha=payload->>'sha' and x.resolved_at is null;
 elsif action in ('get','contact','sign','history') then
   obj:=(payload->>'id')::uuid;
   select * into entry from vt_acts.current_docs where id=obj and branch=me.branch;
   if entry.id is null or not vt_acts.visible(entry.customer) then raise insufficient_privilege using message='ACT_SCOPE';end if;
   if action='get' then
     if payload->>'type'='signed' then select p.sha into strict h from vt_acts.proofs p where p.doc=obj;else h:=entry.sha;end if;
   elsif action='history' then
     return jsonb_build_object('contacts',(select coalesce(jsonb_agg(jsonb_build_object('when',c.contact,'method',c.channel,'name',u.name,'at',c.logged_at) order by c.logged_at desc),'[]') from vt_acts.contacts c join public.users u on u.id=c.actor where doc=obj));
   else
     if entry.rev<>1 or entry.archived then raise exception 'ACT_HISTORY';end if;
     perform pg_advisory_xact_lock(hashtextextended('vt:acts:'||me.branch,0));
     if exists(select from vt_acts.proofs where doc=obj) or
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
       insert into vt_acts.proofs(doc,employee,contact,channel,signed,received,sha) values(obj,me.id,dt,channel,sig,got,h);
       insert into vt_acts.journal(actor,action,reference)values(me.id,'signed_personally',obj::text);
     end if;
     return jsonb_build_object('ok',true);
   end if;
 elsif action='registry' then
   if me.kind not in ('df','lead','om') then raise insufficient_privilege;end if;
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
    'at',p.confirmed_at,'proof',p.sha) order by r.period_end desc,r.source_date desc,r.imported_at desc),'[]')
    into report from vt_acts.current_docs r join vt_acts.files orig on orig.sha=r.sha left join vt_acts.proofs p on p.doc=r.id
    left join vt_acts.files f on f.sha=p.sha left join public.users u on u.id=p.employee
    left join lateral (select * from vt_acts.contacts log where log.doc=r.id order by log.logged_at desc limit 1)cc on true
    left join public.users cu on cu.id=cc.actor
    where r.branch=me.branch and vt_acts.visible(r.customer) and
      (r.period_end>=mo-interval '15 months' and r.period_end<greatest(fin,mid+interval '1 month')
       or (payload->>'client')::uuid in (select v.id from vt_acts.directory v where v.legal_id=r.legal_id)
       or exists(select from vt_acts.proofs pp where pp.doc=r.id and pp.received>=mo and pp.received<fin));
   if me.kind in ('lead','df') then
     select coalesce(jsonb_agg(jsonb_build_object('sha',x.sha,'name',x.details->>'name','tax',x.details->>'tax','reason',x.reason,'start',x.details->>'start','end',x.details->>'end')),'[]')
     into waiting from vt_acts.exceptions x where branch=me.branch and resolved_at is null;
   end if;
   select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'kind',a.kind,'target',(vt_acts.norms(me.branch,mo)->>a.kind)::int,
    'assigned',(select count(*) from vt_acts.assignment pl where pl.month=mo and pl.employee=a.id),
    'fact',(select count(distinct r.legal_id) from vt_acts.current_docs r join vt_acts.proofs pr on pr.doc=r.id where r.branch=a.branch and not r.test and r.rev=1 and pr.employee=a.id and pr.received>=mo and pr.received<fin))
    order by a.kind,a.name),'[]') into plans from vt_acts.staff a where a.branch=me.branch and a.kind in ('df','om','mpp') and (me.kind in('df','lead','om') or a.id=me.id);
   return jsonb_build_object('me',me.id,'role',me.kind,'staff',plans,'month',mo,'name',me.name,'opening',k.first_month,
      'branch',(select name from public.crm_client_branches_v1 where id=me.branch),'norms',vt_acts.norms(me.branch,mo),
      'cards',details,'docs',report,'queue',coalesce(waiting,'[]'::jsonb),'sync',(select jsonb_build_object('checked',checked_at,'issues',issues) from vt_acts.last_sync where branch=me.branch));
 else raise exception 'ACT_ACTION';end if;
 if h is null then raise insufficient_privilege;end if;
 insert into vt_acts.journal(actor,action,reference)values(me.id,'download',h);
 return (select jsonb_build_object('content',encode(bytes,'base64'),'ext',source,'sha',sha) from vt_acts.files where sha=h);
end$$;
create function public.crm_vt_import_v1(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if (select auth.role()) is distinct from 'service_role' then raise insufficient_privilege;end if;
 if payload->>'mode'='source' then return (select jsonb_build_object('sender',sender,'org',firm) from vt_acts.config limit 1);end if;
 if payload->>'mode'='seen' then return (select jsonb_build_object('ids',coalesce(jsonb_agg(distinct msg),'[]')) from vt_acts.receipts where outcome<>'review');end if;
 if payload->>'mode'='batch' then
  insert into vt_acts.last_sync(branch,issues)select branch,coalesce((payload->>'issues')::int,0) from vt_acts.config
   on conflict(branch)do update set checked_at=now(),issues=excluded.issues;
  return vt_acts.batch(vt_acts.today());
 end if;
 return vt_acts.receive(payload);
end$$;

do $$declare t text;begin
 for t in select tablename from pg_tables where schemaname='vt_acts' loop
 execute format('alter table vt_acts.%I enable row level security',t);
 end loop;
end$$;
revoke all on all tables in schema vt_acts from public,anon,authenticated,service_role;
revoke all on all functions in schema vt_acts from public,anon,authenticated,service_role;
revoke all on function public.crm_vt_acts_v1(text,jsonb), public.crm_vt_import_v1(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.crm_vt_acts_v1(text,jsonb) to authenticated;
grant execute on function public.crm_vt_import_v1(jsonb) to service_role;

