-- Same authenticated endpoint and grants. Card drill-down is read-only and restricted to a visible legal entity.
create or replace function public.crm_vt_acts_v1(action text default 'list',payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me vt_acts.staff; k vt_acts.config; mo date; fin date; today date:=vt_acts.today(); mid date:=date_trunc('month',today)::date;
 focus_id uuid; focus_group uuid;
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
 elsif action in ('list','card') then
   if action='card' then
     focus_id:=(payload->>'client')::uuid;
     select c.legal_id into focus_group from vt_acts.directory c
     where c.id=focus_id and c.branch=me.branch and not c.archived and vt_acts.visible(c.id);
     if focus_group is null then raise insufficient_privilege using message='ACT_SCOPE';end if;
   end if;
   if action='list' and mo=mid and not exists(select from vt_acts.assignment where month=mo and branch=me.branch) then perform vt_acts.generate(me.branch,mo);end if;
   with scope as materialized(
     select c.* from vt_acts.directory c where c.branch=me.branch and (me.kind<>'mpp' or (not c.archived and c.manager=me.name))
   ), base as (
    select a.*,case when me.kind='mpp' then array(select s.id from scope s where s.legal_id=a.grp) else a.cards end visible_cards,
     p.employee,p.deadline,p.priority,p.rank_no
    from vt_acts.book(me.branch,mo) a left join vt_acts.assignment p on p.branch=me.branch and p.month=mo and p.client_key=a.grp
    where (focus_group is null or a.grp=focus_group) and exists(select from scope s where s.id=a.cid)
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
    where r.branch=me.branch and (focus_group is null or r.legal_id=focus_group) and vt_acts.visible(r.customer) and
      (r.period_end>=mo-interval '15 months' and r.period_end<greatest(fin,mid+interval '1 month')
       or (payload->>'client')::uuid in (select v.id from vt_acts.directory v where v.legal_id=r.legal_id)
       or exists(select from vt_acts.proofs pp where pp.doc=r.id and pp.received>=mo and pp.received<fin));
   if action='list' and me.kind in ('dfs','df') then
     select coalesce(jsonb_agg(jsonb_build_object('sha',x.sha,'name',x.details->>'name','tax',x.details->>'tax','reason',x.reason,'start',x.details->>'start','end',x.details->>'end')),'[]')
     into waiting from vt_acts.exceptions x where branch=me.branch and resolved_at is null;
   end if;
   select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'kind',a.kind,'target',case when a.kind='mpp' then (select count(*) from vt_acts.assignment pa where pa.employee=a.id and pa.month=mo and pa.branch=me.branch) else (vt_acts.norms(me.branch,mo)->>a.kind)::int end,
    'assigned',(select count(*) from vt_acts.assignment pl where pl.month=mo and pl.employee=a.id),
    'fact',(select count(*) from (select distinct on (r.legal_id) pr.employee from vt_acts.current_docs r join vt_acts.proofs pr on pr.doc=r.id
      where r.branch=a.branch and not r.test and r.rev=1 and pr.delta=0 and pr.received>=mo and pr.received<fin
      order by r.legal_id,pr.received,pr.confirmed_at,r.id) credited where credited.employee=a.id))
    order by a.kind,a.name),'[]') into plans from vt_acts.staff a where (focus_id is null or a.id=me.id or a.id in (select s.employee from vt_acts.assignment s where s.branch=me.branch and s.month=mo and s.client_key=focus_group)) and a.branch=me.branch and a.kind in ('df','om','mpp','dfs') and (me.kind in('df','dfs','om') or a.id=me.id);
   return jsonb_build_object('me',me.id,'role',me.kind,'staff',plans,'month',mo,'name',me.name,'opening',k.first_month,
      'branch',(select name from public.crm_client_branches_v1 where id=me.branch),'norms',vt_acts.norms(me.branch,mo),
      'cards',details,'docs',report,'queue',coalesce(waiting,'[]'::jsonb),'sync',(select jsonb_build_object('checked',checked_at,'issues',issues) from vt_acts.last_sync where branch=me.branch));
 else raise exception 'ACT_ACTION';end if;
 if h is null then raise insufficient_privilege;end if;
 insert into vt_acts.journal(actor,action,reference)values(me.id,'download',h);
 return (select jsonb_build_object('content',encode(bytes,'base64'),'ext',source,'sha',sha) from vt_acts.files where sha=h);
end$$;
