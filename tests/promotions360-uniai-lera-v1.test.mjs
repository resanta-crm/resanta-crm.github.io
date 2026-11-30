import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {evaluate,voiceBrief,greeting,personalFor,daysSince} from '../supabase/functions/crm-promotion360-lera-v1/logic.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const sql=read('supabase/migrations/20261112183000_promotions360_uniai_v1.sql');
const ui=read('assets/210-promotions360-uniai-v1.js');
const core=read('assets/01-crm-core.js');
const html=read('index.html');
const edge=read('supabase/functions/crm-promotion360-lera-v1/index.ts');
test('exact client_id + SKU + fresh source needed for a verified 7/14 day zero',()=>{
 const p={start_date:'2026-11-01'};
 const truth={scope_mode:'exact_sku',item_count:1,client_match_mode:'client_id',sales_exact:true,
  manual_conflict:false,data_quality:'live_month',current_sales_1c:0};
 const r=evaluate(p,truth,'2026-11-12T06:40:04Z','2026-11-12');
 assert.equal(r.verified,true);assert.equal(r.milestone,7);assert.equal(daysSince(p.start_date,'2026-11-12'),11);
 assert.equal(evaluate({...p,start_date:'2026-10-20'},truth,'2026-11-12T06:40:04Z','2026-11-12').milestone,14);
 assert.equal(evaluate(p,{...truth,client_match_mode:'no_history'},'2026-11-12T06:40:04Z','2026-11-12').milestone,null);
 assert.equal(evaluate(p,{...truth,sales_exact:false},'2026-11-12T06:40:04Z','2026-11-12').milestone,null);
 assert.equal(evaluate(p,{...truth,current_sales_1c:100},'2026-11-12T06:40:04Z','2026-11-12').milestone,null);
 assert.equal(evaluate(p,truth,'2026-11-01T06:40:04Z','2026-11-12').milestone,null);
});
test('greetings and ownership match only correct manager; director gets all',()=>{
 const owner={id:'544fb1e2-ef70-44de-bc62-e0e1596a4bfc',name:'Александр Паюшин',role:'boss'};
 const shk={id:'4fd79fa0-232d-4768-8099-25f47923cc4f',name:'Шкуран',role:'manager'};
 const rud={name:'Руднев',role:'manager'},ach={name:'Ачинович',role:'manager'};
 assert.equal(greeting(owner),'Александр');assert.equal(greeting(shk),'Татьяна');
 assert.equal(greeting(rud),'Александр');assert.equal(greeting(ach),'Екатерина');
 const data=[{manager_name:'Шкуран',client_name:'Руд Буд'},{manager_name:'Руднев',client_name:'ИТ технологии'},{manager_name:'Ачинович',client_name:'Бахус'}];
 assert.equal(personalFor(owner,data).length,3);
 assert.deepEqual(personalFor(shk,data).map(x=>x.client_name),['Руд Буд']);
 assert.equal(voiceBrief(shk,data,[]),null);
 assert.match(voiceBrief(shk,data,[{...data[0],status:'open',milestone:7}]),/Привет, Татьяна/);
 assert.doesNotMatch(voiceBrief(shk,data,[{...data[0],status:'open',milestone:7}]),/ИТ технологии/);
});
test('overview is sourced from a single scoped server RPC not client 1C history',()=>{
 assert.match(ui,/crm_promotions360_overview_v1/);
 assert.doesNotMatch(ui,/purchase_history/);
 assert.match(sql,/crm_promotions_effectiveness_v236203/);
 assert.match(sql,/source_exact AND NOT manual_conflict/);
 assert.match(sql,/client_match_mode='client_id'/);
 assert.match(sql,/verified_sales_total/);
 assert.match(sql,/financial_roi_available',false/);
 assert.match(sql,/p\.manager_name=actor\.name/);
 assert.match(ui,/План \/ факт по менеджерам/);
 assert.match(ui,/Эффективность акции/);
 assert.match(ui,/Поручения Леры/);
});
test('feature flag and legacy approvals remain available',()=>{
 assert.match(sql,/enabled boolean not null default false/);
 assert.match(sql,/telegram_enabled boolean not null default false/);
 assert.match(sql,/auto_tasks_enabled boolean not null default false/);
 assert.match(core,/RESANTA_PROMOTIONS360_V1/);
 assert.match(html,/210-promotions360-uniai-v1\.js/);
 assert.match(ui,/data-p360-operate/);
 assert.match(ui,/window\.renderPromotions/);
 assert.match(ui,/promotion-photos/);
});
test('manager action requires identity, nonempty cause and 48-hour check',()=>{
 assert.match(sql,/actor\.id<>task\.manager_id/);
 assert.match(sql,/promotion\.manager_name<>actor\.name/);
 assert.match(sql,/next_check_at=now\(\)\+interval '48 hours'/);
 assert.match(sql,/crm_promotion360_action_history_v1/);
 assert.match(sql,/revoke all on function public\.crm_promotion360_action_update_v1/mi);
 assert.match(ui,/data-p360-action/);
});
test('Telegram sends only with dispatch secret, scheduled config and never from dry_run',()=>{
 assert.match(edge,/x-crm-dispatch-secret/);
 assert.match(edge,/mode==='dry_run'/);
 assert.match(edge,/cfg\.telegram_enabled/);
 assert.match(edge,/cfg\.auto_tasks_enabled/);
 assert.match(edge,/promo360_digest_v1:/);
 assert.match(edge,/crm_ai360_yandex_monthly_claim_v1/);
 assert.match(edge,/VOICE_MESSAGES_FORBIDDEN/);
 assert.match(edge,/crm_promotion_sales_truth_v236360/);
 assert.match(edge,/client_id/);
 assert.match(edge,/wouldEscalate/);
});

test("video regression: old screen is never mixed into director dashboard and return works",()=>{
 assert.match(html,/id="promo360-css"/);
 assert.match(ui,/view\(\)\?\.classList\.remove\(\x27p360-legacy\x27\)/);
 assert.match(ui,/if\(r\)r\.hidden=false;draw\(\)/);
 assert.doesNotMatch(ui,/if\(r\)r\.hidden=false;display\(\)/);
 assert.match(ui,/data-p360-operate/);
 assert.match(ui,/fmtDateTime\(t\.due_at\)/);
 assert.match(ui,/stageLabel\[p\.stage\]/);
 assert.match(ui,/selected\?detail\(leraOpen\):/);
});

test('the overview has readable numbers without the briefing and redundant labels',()=>{
 for(const text of ['Акций из CRM','Заявленные планы','Не факт затрат','Только точные данные',
  'Открытые действия','Лера · Утренний брифинг','Рекомендации по данным CRM','Планы из CRM','Подтверждённый факт (частичный охват)']){
  assert.ok(!ui.includes(text),text);
 }
 assert.match(ui,/<th scope="col">В даты акции<\/th><th scope="col">За 14 дней до старта<\/th>/);
 assert.match(ui,/x.confirmed\+' из '\+x.total/);
});

test('The compact effectiveness card uses verified plan/fact and keeps monthly context separate',()=>{
 assert.match(ui,/function effectiveness\(p\)/);
 assert.match(ui,/Факт затрат/);
 assert.match(ui,/Резерв бюджета/);
 assert.match(ui,/Отгружено до старта/);
 assert.match(ui,/Ответственный · /);
 assert.match(ui,/missing_start_snapshot:'Нет среза перед началом акции'/);
 assert.match(ui,/Календарный оборот 1С/);
 assert.match(ui,/Точный факт рассчитывается за даты акции/);
 assert.match(ui,/Справочный оборот за календарные месяцы/);
 assert.match(ui,/Выполнение в даты акции/);
 assert.match(ui,/percent\(total,plan\)/);
 assert.match(ui,/Доступен факт 1С/);
 assert.match(ui,/Нужна привязка точки к 1С/);
 assert.match(ui,/План не задан/);
 assert.match(ui,/По итогу закрытия/);
 assert.match(ui,/После начала акции/);
 assert.match(ui,/actionCard\(p\)\+effectiveness\(p\)/);
 assert.match(ui,/Math\.max\(x\.plan,x\.fact\)/);
 assert.match(html,/20261112-sales-chart3/);
});

test('sales explanations and Lera actions start collapsed, with no standalone reconciliation panel',()=>{
 assert.doesNotMatch(ui,/<h3>Сверка 1С<\/h3>|<div class="p360-muted">Это отгрузки/);
 assert.match(ui,/aria-controls="p360-sales-help"/);
 assert.match(ui,/id="p360-sales-help" hidden/);
 assert.match(ui,/pointerenter/);
 assert.match(ui,/taskRows.length\?'<details/);
 assert.match(ui,/data-p360-action/);
});

test('the current promotion fact discloses its date and monthly turnover is collapsed',()=>{
 assert.match(ui,/<h2>Акции<\/h2>/);
 assert.match(ui,/p\.sales_through\?'1С по '/);
 assert.match(ui,/<details><summary>Календарный оборот 1С<\/summary>/);
});

test('shipment totals display confirmed zero, partial coverage and documented closing results independently per card',()=>{
 const window={};
 runInNewContext(ui,{window,document:{addEventListener(){}}});
 const render=window.RESANTA_PROMOTIONS360_V1.effectiveness;
 const row=p=>render(p).match(/p360-shipment-progress">([\s\S]*?)<\/section>/)[1];
 const completedEarly=sales=>({sales,qty:0,complete:true,covered_days:14,missing_days:[]});
 const reference={sales_plan:3500,confirmed_1c:true,completion_sales:1037.04,early_shipments:completedEarly(2193.4)};
 assert.match(row(reference),/Итого по отгрузкам.*2.193,40 BYN до старта \+ 1.037,04 BYN в даты акции.*3.230,44 BYN.*92,3% от плана/);

 const zeroEarly={sales_plan:4000,confirmed_1c:true,completion_sales:4594.56,early_shipments:completedEarly(0)};
 assert.match(row(zeroEarly),/Итого по отгрузкам.*0 BYN до старта \+ 4.594,56 BYN в даты акции.*4.594,56 BYN.*114,9% от плана/);
 assert.doesNotMatch(row(zeroEarly),/3.230,44/);
 assert.match(row({...zeroEarly,completion_sales:0}),/Итого по отгрузкам.*<strong>0 BYN<\/strong>.*0% от плана/);
 assert.match(row({...zeroEarly,early_shipments:{sales:0,complete:false,covered_days:13,missing_days:['2026-11-02']}}),
  /Подтверждённая часть отгрузок.*4.594,56 BYN.*114,9% от плана по доступным данным/);
 assert.match(row({...zeroEarly,early_shipments:null}),/Подтверждённая часть отгрузок.*до старта нет подтверждённой суммы/);
 assert.match(row({...reference,confirmed_1c:false,completion_sales:null}),/Подтверждённая часть отгрузок.*факт за даты акции ожидается.*2.193,40 BYN/);
 assert.match(row({sales_plan:3000,verification:'client_id_check'}),/Итого по отгрузкам.*Нужна привязка точки к 1С.*<strong>—<\/strong>/);
 assert.match(row({sales_plan:5000,completion_sales:760,completion_source:'closing_report',early_shipments:completedEarly(100)}),
  /Итого по отгрузкам.*По итогу закрытия.*<strong>760 BYN<\/strong>.*15,2% от плана/);
});

test('calendar turnover uses calendar amounts, ignores future months and specifies its range',()=>{
 const window={};
 runInNewContext(ui,{window,document:{addEventListener(){}}});
 const format=window.RESANTA_PROMOTIONS360_V1.formatMonths;
 const months=[{month:'2026-10-01',sales:2193.4},{month:'2026-11-01',sales:1037.04},{month:'2026-12-01',sales:999}];
 const result=format({months},'2026-11-30');
 assert.match(result,/Справочный оборот за календарные месяцы.*3.230,44 BYN/);
 assert.match(result,/за пределами дат акции и 14 дней до старта/);
 assert.doesNotMatch(result,/999 BYN/);
 assert.doesNotMatch(format({verification:'client_id_check',months:[{month:'2026-11-01',sales:0}]},'2026-11-30'),/0 BYN/);
});
