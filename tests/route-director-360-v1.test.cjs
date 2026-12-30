/* Regression checks for isolated director Routes 360 presentation module. */
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const src=fs.readFileSync(require('node:path').join(__dirname,'../assets/166-route-director-360-v1.js'),'utf8');
function app(role,plans=[],clients=[],tasks=[]){
 let dashboard=null;
 const node=(tag)=>({id:'',dataset:{},style:{},innerHTML:'',handlers:{},querySelector(){return null},addEventListener(name,fn){this.handlers[name]=fn;}});
 const title={insertAdjacentElement(place,el){dashboard=el;}};
 const classes=new Set(['active']);
 const page={querySelector:k=>k==='.page-title'?title:null,insertAdjacentElement(){},classList:{contains:k=>classes.has(k),add:k=>classes.add(k),toggle:(k,show)=>show?classes.add(k):classes.delete(k)}};
 const document={readyState:'loading',getElementById(id){return id==='page-routes-boss'?page:dashboard?.id===id?dashboard:null;},createElement:node,head:{appendChild(){}},addEventListener(){}};
 const opened=[];
 const window={addEventListener(){},renderRoutesBoss(){},goPage(){},loadData:async()=>{},openBossRouteDayEditor(...args){opened.push(args)}};
 class FixedDate extends Date { constructor(...args){super(...(args.length?args:['2026-11-20T12:00:00Z']));} }
 const sandbox={window,document,Date:FixedDate,currentProfile:{role},allClients:clients,allTasks:tasks,allRoutePlans:plans,routeManagerNames:()=>['Руднев','Шкуран'],localStorage:{getItem:()=> '2026-11'},setTimeout(){}};
 vm.runInNewContext(src,sandbox,{filename:'route-director-360-v1.js'});
 const api=window.RESANTA_ROUTE_DIRECTOR_360_V1;api.install();
 return{api,opened,get dashboard(){return dashboard},click(action,other={}){const t={dataset:{action,...other}};dashboard.handlers.click({target:{closest:()=>t}})},change(name,value){dashboard.handlers.change({target:{dataset:{change:name},value}})}};
}
const client=(id,manager='Руднев')=>({id,name:'Клиент '+id,manager_name:manager,client_status:'Рабочий'});
const route=(id,clientId,day='2026-11-02',key=id)=>({id,client_id:clientId,manager_name:'Руднев',visit_date:day,physical_point_key:key,approved:true,review_status:'approved'});
test('only director receives dashboard or snapshot',()=>{
 const m=app('manager',[route('r1','c1')],[client('c1')]);
 assert.equal(m.dashboard,null);assert.equal(m.api.snapshot(),null);
 const b=app('boss',[route('r1','c1')],[client('c1')]);
 assert.ok(b.dashboard);assert.equal(b.api.snapshot().percent,100);
});
test('renders the COMPLETE director screen, not just tabs (blank-screen regression)',()=>{
 const d=app('boss',[route('a','c1')],[client('c1')]);
 const html=d.dashboard.innerHTML;
 for(const section of ['class="rd-grid"','Клиенты без маршрута','data-rd-fact-coverage','Краткий брифинг','class="rd-cal"','Маршрут на месяц','data-action="audit"','data-change="manager"','data-change="month"']){
  assert.ok(html.includes(section),'Missing on rendered screen: '+section);
 }
 assert.ok(html.length>5000,'The dashboard markup was truncated to the toolbar');
 assert.ok(!html.includes('</div>+'),'Accidental concatenation operator displayed as text');
});
test('counts monthly physical visits and scheduled calls, never invents coverage',()=>{
 const p=[route('r1','c1'),route('r2','c1','2026-11-02','r1')];
 const c=[client('c1'),client('c2'),client('c3')];
 const t=[{source:'route_call_monthly',client_id:'c2',due_date:'2026-11-30',done:false,review_status:'approved'}];
 const s=app('boss',p,c,t).api.snapshot();
 assert.equal(s.percent,67);assert.equal(s.missing.length,1);
 assert.equal(s.days['2026-11-02'].count,1);assert.equal(s.filled,1);
 assert.equal(s.pending,0);
});
test('counts office day as filled, not as physical visit',()=>{
 const p=[{id:'office',manager_name:'Руднев',visit_date:'2026-11-03',is_office_day:true,approved:true}];
 const s=app('boss',p,[client('c1')]).api.snapshot();
 assert.equal(s.filled,1);assert.equal(s.days['2026-11-03'].count,0);assert.equal(s.missing.length,1);
});
test('detects physical-point limit by distinct point rather than legal-entity rows',()=>{
 const p=Array.from({length:21},(_,i)=>route('r'+i,'c'+i,'2026-11-02','point'+i));
 const s=app('boss',p,Array.from({length:21},(_,i)=>client('c'+i))).api.snapshot();
 assert.equal(s.over,1);assert.equal(s.days['2026-11-02'].count,21);
});
test('monthly planner exposes the selected day editor for office and field planning',()=>{
 const p=[route('a','a','2026-11-02'),route('b','b','2026-11-23')];
 const ctx=app('boss',p,[client('a'),client('b')]);
 assert.equal(ctx.api.snapshot().percent,100);
 assert.doesNotMatch(ctx.dashboard.innerHTML,/data-action="period"/);
 ctx.change('manager','Руднев');
 ctx.click('day',{date:'2026-11-23'});
 assert.match(ctx.dashboard.innerHTML,/data-manager="Руднев" disabled>Офисный день/);
 assert.match(ctx.dashboard.innerHTML,/data-action="edit-day"/);
 ctx.click('edit-day',{date:'2026-11-23'});
 assert.deepEqual(ctx.opened,[['2026-11-23','Руднев']]);
 ctx.click('next');
 assert.equal(ctx.api.snapshot().r.from,'2026-12-01');
 assert.equal(ctx.api.snapshot().r.to,'2026-12-31');
});

test('an empty past day offers office confirmation without reopening historical routes',()=>{
 const ctx=app('boss');
 ctx.change('manager','Руднев');
 ctx.click('day',{date:'2026-11-18'});
 assert.match(ctx.dashboard.innerHTML,/data-action="office-day" data-date="2026-11-18"/);
 assert.doesNotMatch(ctx.dashboard.innerHTML,/data-action="edit-day"/);
});

test('office cancellation identifies the specific manager and their unused markers',()=>{
 const day='2026-11-23';
 const ordinary={id:'office-a',manager_name:'Руднев',visit_date:day,is_office_day:true,approved:true};
 const protectedOffice={...ordinary,id:'office-b',manager_name:'Шкуран',visited:true};
 const ctx=app('boss',[ordinary,protectedOffice]);
 ctx.click('day',{date:day});
 assert.match(ctx.dashboard.innerHTML,/data-action="clear-office" data-date="2026-11-23" data-manager="Руднев" data-markers="office-a"/);
 assert.doesNotMatch(ctx.dashboard.innerHTML,/data-markers="office-b"/);
 assert.doesNotMatch(app('manager',[ordinary]).dashboard?.innerHTML||'',/clear-office/);
});

test('all-managers dashboard keeps independent daily capacity and office-day counts',()=>{
 const p=[
  ...Array.from({length:10},(_,i)=>route('r'+i,'c'+i,'2026-11-02','point'+i)),
  ...Array.from({length:10},(_,i)=>({id:'s'+i,client_id:'z'+i,manager_name:'Шкуран',visit_date:'2026-11-02',physical_point_key:'other'+i,approved:true})),
  {id:'office',manager_name:'Шкуран',visit_date:'2026-11-03',is_office_day:true,approved:true}
 ];
 const c=[...Array.from({length:10},(_,i)=>client('c'+i)),...Array.from({length:10},(_,i)=>client('z'+i,'Шкуран'))];
 const s=app('boss',p,c).api.snapshot();
 assert.equal(s.days['2026-11-02'].count,20);
 assert.equal(s.days['2026-11-02'].maxLoad,10);
 assert.equal(s.over,0); // 20 total across two managers is not over the individual 20-point limit.
 assert.equal(s.filled,3); // Mon: two managers, Tue: office day for one manager.
 assert.equal(s.working,30); // Two managers × 15 weekdays through the fixture date.
 assert.equal(s.checkDays.length,27);
 assert.ok(s.checkDays.every(x=>x.date<='2026-11-20'));
 assert.equal(s.percent,100);
});
test('all-managers view rejects historical rows for managers outside configured field scope',()=>{
 const p=[route('a','c1'),{...route('b','c2'),manager_name:'Чужой'}];
 const s=app('boss',p,[client('c1'),client('c2','Чужой')]).api.snapshot();
 assert.equal(s.scoped.length,1);
 assert.equal(s.percent,100);
});
test('module has no direct Supabase database mutations or GPS writes',()=>{
 assert.doesNotMatch(src,/db\s*\.\s*from\s*\(|\.insert\s*\(|\.update\s*\(|\.upsert\s*\(/);
 assert.match(src,/db\.rpc\('client360_route_labels_v2'\)/); // Read-only scoped lookup is allowed.
});

test('switching manager updates the day, its count and the GPS link together',()=>{
 const day='2026-11-23'
 const ctx=app('boss',[{...route('r1','a',day),client_name:'Первый учебный магазин'},
  {...route('r2','b',day),manager_name:'Шкуран',client_name:'Второй учебный магазин'}])
 ctx.click('day',{date:day});ctx.change('manager','Руднев')
 assert.match(ctx.dashboard.innerHTML,/Первый учебный магазин/)
 assert.doesNotMatch(ctx.dashboard.innerHTML,/Второй учебный магазин|data-day-manager/)
 ctx.change('manager','Шкуран')
 assert.match(ctx.dashboard.innerHTML,/Второй учебный магазин/)
 assert.doesNotMatch(ctx.dashboard.innerHTML,/Первый учебный магазин/)
 assert.ok(ctx.dashboard.innerHTML.includes('day='+day+'&amp;worker='+encodeURIComponent('Шкуран')))
})
