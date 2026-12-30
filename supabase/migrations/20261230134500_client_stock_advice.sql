-- Client ABC and stock advice are independent of task contracts, evidence and KPIs.
begin;
create table crm_private.stock_advice_v1 (
 client_id uuid not null references public.clients(id) on delete cascade,
 sku text not null, manager_id uuid not null, priority integer not null,
 item jsonb not null, sent_v boolean not null default false, sent_c boolean not null default false,
 primary key(client_id,sku)
);
alter table crm_private.stock_advice_v1 enable row level security;
revoke all on crm_private.stock_advice_v1 from public,anon,authenticated;

-- The client card ranks each product category over the current and two preceding months.
create view crm_private.stock_advice_source_v1 as
with dates as (
 select (now() at time zone 'Europe/Minsk')::date today,
   date_trunc('month',now() at time zone 'Europe/Minsk')::date m,
   (select max(report_day) from public.crm_daily_sales_runs_v4
    where branch='Витебск' and report_day<(now() at time zone 'Europe/Minsk')::date) last_day,
   (select max(report_date) from public.warehouse_stock_import_state where warehouse='Витебск') vd,
   (select max(snapshot_date) from public.triovist_chekhov_stock) cd
), daily as materialized (
 select distinct on (h.report_day) h.report_day,h.id
 from public.crm_daily_sales_runs_v4 h cross join dates d
 where h.branch='Витебск' and h.report_day between d.last_day-89 and d.last_day
 order by h.report_day,h.source_message_at desc,h.received_at desc,h.id
), gaps as (
 select dt::date - (extract(day from dt)::int-1) as mon,count(*) missing,
        extract(day from date_trunc('month',dt)+interval '1 month - 1 day')::numeric days_in_month
 from dates d cross join lateral generate_series(d.last_day-89,d.last_day,interval '1 day') dt
 where not exists(select 1 from daily where report_day=dt::date)
 group by 1,3
), history as materialized (
 select p.*,crm_private.warehouse_demand_sku_v1(p.sku) article
 from public.purchase_history p cross join dates d
 where p.month>=least((d.m-interval '2 months')::date,date_trunc('month',d.last_day-89)::date)
   and p.month<=d.m and p.sku is not null and public.crm_client_key(p.client_name)<>public.crm_client_key('Итого')
), demand as (
 select sku,sum(q) qty from (
   select crm_private.warehouse_demand_sku_v1(r.sku) sku,sum(r.qty) q
   from daily h join public.crm_daily_sales_rows_v4 r on r.run_id=h.id group by 1
   union all
   select h.article,sum(h.qty*g.missing/g.days_in_month) from gaps g join history h on h.month=g.mon group by 1
 ) s group by 1 having sum(q)>0
), names as (
 select public.crm_client_key(name) k,id from public.clients where not coalesce(is_archived,false)
 union all select public.crm_client_key(alias_name),client_id from public.client_aliases
), resolved as (
 select k,min(id::text)::uuid id from names where k<>'' group by k having count(distinct id)=1
), sales as materialized (
 select coalesce(h.client_id,n.id) cid,h.category,h.article sku,h.product,h.revenue,h.qty
 from history h cross join dates d left join resolved n on h.client_id is null and n.k=public.crm_client_key(h.client_name)
 where h.month>=d.m-interval '2 months' and h.article<>'' and upper(trim(h.category)) in
 ('ИНСТРУМЕНТ','ИНСТРУМЕНТ РЕСАНТА','КЛИМАТИЧЕСКОЕ ОБОРУДОВАНИЕ','ЛАМПЫ','НАСОСЫ','НАСОСЫ РЕСАНТА',
 'ОБОРУДОВАНИЕ','РАСХОДНЫЕ МАТЕРИАЛЫ','РУЧНОЙ ИНСТРУМЕНТ','САДОВАЯ ТЕХНИКА','СВАРОЧНЫЕ АППАРАТЫ',
 'СТАБИЛИЗАТОРЫ, ЛАТРЫ','ЭЛЕКТРОГЕНЕРАТОРЫ','ЭЛЕКТРОУСТАНОВОЧНЫЕ ИЗДЕЛИЯ')
), ranked as (
 select cid,sku,max(product) product,sum(revenue) revenue,
   sum(sum(revenue)) over(partition by cid,upper(trim(category))) total,
   coalesce(sum(sum(revenue)) over(partition by cid,upper(trim(category)) order by sum(revenue) desc,
    sum(qty) desc,sku rows between unbounded preceding and 1 preceding),0) prior
 from sales where cid is not null group by cid,upper(trim(category)),sku having sum(revenue)>0
), top_items as (
 select cid,sku,max(product) product,max(revenue) revenue from ranked where prior<0.8*total group by cid,sku
), comparison as (
 -- Compare completed months YTD to the same months last year (January uses the last complete year).
 select coalesce(p.client_id,n.id) cid,
 sum(coalesce(p.revenue,0)) filter(where p.month>=period.start_month) curr,
 sum(coalesce(p.revenue,0)) filter(where p.month<period.start_month) prev
 from public.purchase_history p cross join dates d
 cross join lateral (select date_trunc('year',d.m-1)::date start_month) period
 left join resolved n on p.client_id is null and n.k=public.crm_client_key(p.client_name)
 where p.month>=period.start_month-interval '1 year' and p.month<d.m
 and (p.month>=period.start_month or p.month<d.m-interval '1 year')
 group by 1
), owners as (
 select c.id,u.id manager_id,
 (coalesce(c.is_vip,false) or exists(select 1 from public.vip_membership_v236429 v where v.client_id=c.id and v.active)) vip,
 coalesce(b.prev>0 and coalesce(b.curr,0)<b.prev-0.005,false) falling
 from public.clients c join public.users u on u.name=c.manager_name and u.role='manager' and u.access_scope='standard'
 left join comparison b on b.cid=c.id
 where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
 and not exists(select 1 from public.users other where other.role='manager' and other.name=u.name and other.id<>u.id)
 and (not exists(select 1 from public.crm_client_branch_links_v1 l where l.client_id=c.id)
 or exists(select 1 from public.crm_client_branch_links_v1 l join public.crm_client_branch_users_v1 b using(branch_id)
 where l.client_id=c.id and b.user_id=u.id))
), vitebsk as (
 select crm_private.warehouse_demand_sku_v1(s.sku) sku,
  case when count(s.qty_avail)=count(*) then greatest(0,sum(s.qty_avail)) end qty
 from public.stock_balances s join dates d on s.report_date=d.vd where s.warehouse='Витебск' group by 1
), facts as (
 select t.cid client_id,o.manager_id,t.sku,t.product,t.revenue,o.vip,o.falling,d.vd,d.cd,d.last_day,
   (select count(*) from daily) actual_days,
   v.qty v,case when c.chekhov is not null then greatest(c.chekhov,0) end ch,q.qty units90,q.qty/90.0 rate,
   d.today-d.vd between 0 and 2 vf,d.today-d.cd between 0 and 7 cf
 from top_items t join owners o on o.id=t.cid cross join dates d
 left join vitebsk v on v.sku=t.sku
 left join crm_private.warehouse_demand_supplier_stock_v2((select cd from dates)) c on c.sku=t.sku
 left join demand q on q.sku=t.sku and d.today-d.last_day between 1 and 2
), risk as (
 select *,coalesce(vf and (v=0 or v*90<=14*units90),false) vl,
          coalesce(cf and (ch=0 or ch*90<=14*units90),false) cl
 from facts
)
select client_id,manager_id,sku,vip::int+falling::int priority,
 jsonb_build_object('sku',sku,'product',product,'vip',vip,'falling',falling,'v',v,'ch',ch,
 'vd',vd,'cd',cd,'vf',vf,'cf',cf,'vl',vl,'cl',cl,'actual',actual_days,'through',last_day,
 'vdays',round(v/rate,2),'cdays',round(ch/rate,2),'rate',round(rate,5),'revenue',revenue)
 || jsonb_build_object('action',case
   when vl and cl and v=0 and ch=0 then 'Нет на обоих складах. Уточните пополнение.'
   when vl and cl then 'Уточните доступное количество на обоих складах.'
   when vl and cf and ch>0 then 'Предложите отгрузку из Чехова.'
   when cl and vf and v>0 then 'Предложите отгрузку из Витебска.'
   when vl and v>0 then 'Уточните остаток в Чехове. Доступен Витебск.'
   when cl and ch>0 then 'Уточните остаток в Витебске. Доступен Чехов.'
   else 'Проверьте наличие перед отгрузкой.' end) as item
from risk;
revoke all on crm_private.stock_advice_source_v1 from public,anon,authenticated;

create function crm_private.stock_advice_label_v1(i jsonb,k text)
returns text language sql immutable set search_path='' as $$
 select case when i->>k is null then 'нет данных'
  else (i->>k)||' шт. '||case
   when not coalesce((i->>(k||'f'))::boolean,false) then '(устарело)'||coalesce(' · на дату отчёта '||(i->>(k||'days'))||' дн.','')
   when i->>(k||'days') is null then '(нет прогноза)'
   else '· '||(i->>(k||'days'))||' дн.' end end
$$;
revoke all on function crm_private.stock_advice_label_v1(jsonb,text) from public,anon,authenticated;

-- Snapshot-only advice. Retain the delivery latch across missing readings,
-- reset only on a confirmed recovery or a new responsible manager.
create function crm_private.refresh_stock_advice_v1(seed boolean default false)
returns integer language plpgsql security definer set search_path='' as $$
declare
 recipient uuid; room uuid; msg uuid; batch record; body_text text; delivered integer:=0;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('stock-advice-v1',0)) then return 0; end if;
 if not exists(
   select 1 from public.warehouse_stock_import_state s where s.warehouse='Витебск'
   and s.row_count>0 and s.row_count=(select count(*) from public.stock_balances b
    where b.warehouse=s.warehouse and b.report_date=s.report_date)
 ) then return -1; end if;

 create temporary table stock_candidates on commit drop as select * from crm_private.stock_advice_source_v1;
 delete from crm_private.stock_advice_v1 a where not exists(
  select 1 from pg_temp.stock_candidates s where s.client_id=a.client_id and s.sku=a.sku);
 insert into crm_private.stock_advice_v1 as a(client_id,manager_id,sku,priority,item,sent_v,sent_c)
 select client_id,manager_id,sku,priority,item,seed and (item->>'vl')::boolean,seed and (item->>'cl')::boolean
 from pg_temp.stock_candidates
 on conflict(client_id,sku) do update set
 manager_id=excluded.manager_id,priority=excluded.priority,item=excluded.item,
 sent_v=a.manager_id=excluded.manager_id and a.sent_v and not coalesce(
  (excluded.item->>'vf')::boolean and (excluded.item->>'v')::numeric>0 and
  excluded.item->>'rate' is not null and not (excluded.item->>'vl')::boolean,false),
 sent_c=a.manager_id=excluded.manager_id and a.sent_c and not coalesce(
  (excluded.item->>'cf')::boolean and (excluded.item->>'ch')::numeric>0 and
  excluded.item->>'rate' is not null and not (excluded.item->>'cl')::boolean,false);
 drop table pg_temp.stock_candidates;
 if seed then return 0; end if;

 for batch in
  with pending as (
   select a.*,c.name,c.tt_name,
    row_number() over(partition by a.client_id order by (item->>'revenue')::numeric desc,a.sku) pos
   from crm_private.stock_advice_v1 a join public.clients c on c.id=a.client_id
   where ((not sent_v and (item->>'vl')::boolean) or (not sent_c and (item->>'cl')::boolean))
    and public.connect_active_staff_v1(a.manager_id)
  )
  select client_id,manager_id,max(name) client_name,max(tt_name) point,
   (array_agg(item order by pos))[1] first_item,count(*) total,
   string_agg(format(E'%s · %s\nВитебск %s · Чехов %s\n%s',
    left(coalesce(item->>'product','Товар'),75),left(sku,40),
    crm_private.stock_advice_label_v1(item,'v'),crm_private.stock_advice_label_v1(item,'c'),
    item->>'action'),E'\n\n' order by pos) filter(where pos<=8) lines
  from pending group by client_id,manager_id order by max(priority) desc,client_id
 loop
  recipient:=batch.manager_id;
  msg:=gen_random_uuid();
  insert into public.connect_rooms_v1(kind,title,direct_key)
   values('direct','Остатки ходовых товаров','crm-stock:'||recipient)
   on conflict(direct_key) do nothing;
  select id into strict room from public.connect_rooms_v1 where direct_key='crm-stock:'||recipient and kind='direct' for update;
  if exists(select 1 from public.connect_room_members_v1 m where m.room_id=room and m.user_id<>recipient) then
   raise exception 'invalid_stock_private_room';
  end if;
  insert into public.connect_room_members_v1(room_id,user_id,role) values(room,recipient,'member') on conflict do nothing;
  body_text:=concat('Заканчивается товар группы A · ',left(batch.client_name,100),
   case when nullif(batch.point,'') is not null then ' · '||left(batch.point,65) end,
   case when (batch.first_item->>'vip')::boolean then ' · VIP' end,
   case when (batch.first_item->>'falling')::boolean then ' · Падение продаж' end,
   E'\nВитебск на ',batch.first_item->>'vd',' · Чехов на ',batch.first_item->>'cd',
   E'\nПо продажам Витебска за 90 дней до ',batch.first_item->>'through',' включительно',
   case when (batch.first_item->>'actual')::int<90 then ' · оценочно' end,
   E'\n\n',batch.lines,
   case when batch.total>8 then E'\nЕщё '||(batch.total-8)||' поз. в карточке клиента' end,
   E'\n\nУточните потребность при визите. Отчёт не требуется.');
  insert into public.connect_messages_v1(id,room_id,sender_id,body) values(msg,room,null,body_text);
  perform public.connect_enqueue_v2('message:'||msg,msg,room,null,recipient,'message',now()+interval '1 day');
  update crm_private.stock_advice_v1 a set sent_v=sent_v or (item->>'vl')::boolean,
   sent_c=sent_c or (item->>'cl')::boolean where a.client_id=batch.client_id and a.manager_id=recipient;
  delivered:=delivered+1;
 end loop;
 return delivered;
end $$;
revoke all on function crm_private.refresh_stock_advice_v1(boolean) from public,anon,authenticated;

create function public.crm_stock_advice_v1(p_clients uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(client_id,items),'{}'::jsonb) from (
  select a.client_id,jsonb_agg(a.item order by (a.item->>'revenue')::numeric desc,sku) items
  from crm_private.stock_advice_v1 a where a.client_id=any(p_clients)
  and a.client_id in(select * from crm_private.client_scope_v1())
  and ((a.item->>'vl')::boolean or (a.item->>'cl')::boolean)
  group by a.client_id
 ) visible;
$$;
revoke all on function public.crm_stock_advice_v1(uuid[]) from public,anon;
grant execute on function public.crm_stock_advice_v1(uuid[]) to authenticated;

-- Watch committed imports. No call to chat runs in a stock or 1C import transaction.
create table crm_private.stock_advice_checkpoint_v1(
 singleton boolean primary key check(singleton), signature text not null
);
revoke all on crm_private.stock_advice_checkpoint_v1 from public,anon,authenticated;
create function crm_private.poll_stock_advice_v1(seed boolean default false)
returns integer language plpgsql security definer set search_path='' as $$
declare stamp text; result integer;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('stock-advice-v1',0)) then return 0; end if;
 select concat_ws('|',(now() at time zone 'Europe/Minsk')::date,
  (select concat(max(source_message_at),max(updated_at)) from public.warehouse_stock_import_state where warehouse='Витебск'),
  (select max(imported_at) from public.triovist_chekhov_stock),
  (select max(received_at) from public.crm_daily_sales_runs_v4 where branch='Витебск'),
  (select concat(max(id),'/',count(*)) from public.purchase_history),
  (select max(updated_at) from public.vip_membership_v236429),
  (select md5(string_agg(concat_ws('/',id,manager_name,is_vip,is_archived,to_delete),',' order by id)) from public.clients)
 ) into stamp;
 if not seed and exists(select from crm_private.stock_advice_checkpoint_v1 where signature=stamp) then return 0; end if;
 result:=crm_private.refresh_stock_advice_v1(seed);
 if result<0 then
   if seed then raise exception 'stock snapshot incomplete at initialization';end if;
   return 0;
 end if;
 insert into crm_private.stock_advice_checkpoint_v1 values(true,stamp)
 on conflict(singleton) do update set signature=excluded.signature;
 return result;
end $$;
revoke all on function crm_private.poll_stock_advice_v1(boolean) from public,anon,authenticated;
-- The first snapshot is visible in CRM immediately, with no historical chat delivery.
select crm_private.poll_stock_advice_v1(true);
do $seed$
begin
 if not exists(select from crm_private.stock_advice_checkpoint_v1) then
  raise exception 'stock advice initialization was skipped';
 end if;
end $seed$;
select cron.schedule('client-stock-advice-v1','*/3 * * * *','select crm_private.poll_stock_advice_v1()');
commit;
