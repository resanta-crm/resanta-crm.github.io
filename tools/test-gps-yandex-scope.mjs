import fs from 'node:fs'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
const pg=new PGlite(),exec=s=>pg.exec(s),q=async(s,args=[])=>(await pg.query(s,args)).rows[0]
const migration='20261229083334_gps_manager_visit_itinerary.sql'
await exec(`create schema private;create schema auth;create role anon;create role authenticated;grant usage on schema private,auth to authenticated;
create table public.users(id uuid primary key,name text,role text,region text,access_scope text,email text);
create table public.route_plans(id uuid primary key,manager_name text, visit_date date,approved boolean,review_status text,removed boolean,is_office_day boolean,visited boolean,linked_visit_id uuid);
create table public.gps_home_zones_v236417(user_id uuid,status text,confirmed_lat float8,confirmed_lng float8);
create function auth.uid()returns uuid language sql as $$select current_setting('fixture.uid')::uuid$$;
create function public.current_user_email()returns text language sql as $$select email from public.users where id=auth.uid()$$;
create function private.crm_stands_role_v236346()returns text language sql as $$select current_setting('fixture.scope')$$;
insert into users select ('10000000-0000-0000-0000-00000000000'||i)::uuid,'T'||i,case when i<=3 then 'manager' else 'boss' end,case when i=3 then 'east' else 'west'end,'standard',i||'@test.invalid' from generate_series(1,5)i;
insert into gps_home_zones_v236417 select id,case when name='T1' then 'confirmed' else 'suggested' end,54,28 from users;
insert into route_plans(id,manager_name,visit_date,approved) select ('20000000-0000-0000-0000-00000000000'||i)::uuid,case when i<=3 then 'T1' else 'T2'end,(now() at time zone 'Europe/Minsk')::date+1,i<>3 from generate_series(1,4)i;`)
await exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'))
const login=(id,scope)=>exec(`set role authenticated;set fixture.uid='10000000-0000-0000-0000-00000000000${id}';set fixture.scope='${scope}'`)

await exec(`create table public.crm_yandex_maps_settings(setting_key text,api_key text,updated_at timestamptz);
insert into public.crm_yandex_maps_settings values('yandex_maps_js_api','SYNTHETIC',now());`)
const licenseMigrations=fs.readdirSync('supabase/migrations').filter(name=>name.endsWith('_gps_licensed_yandex_basemap.sql'))
assert.equal(licenseMigrations.length,1)
await exec(fs.readFileSync('supabase/migrations/'+licenseMigrations[0],'utf8'))
const config=async worker=>(await q('select public.crm_gps_licensed_basemap_v1(current_date,$1) as map',[worker])).map
await login(1,'self');assert.equal(await config('T1'),null)
await assert.rejects(q('select * from private.gps_yandex_browser_license_v1'))
await assert.rejects(q('select * from public.crm_yandex_maps_settings'))
await assert.rejects(q("insert into private.gps_yandex_browser_license_v1 values(true,'javascript',now(),null,current_date,current_date)"))
await exec("reset role;insert into private.gps_yandex_browser_license_v1 select true,'javascript',updated_at,null,current_date,current_date+30 from public.crm_yandex_maps_settings")
await login(1,'self')
const active=await config('T1')
assert.deepEqual(Object.keys(active).sort(),['key','product','revision','until']);assert.equal(active.product,'javascript')
assert.equal(active.key,'SYNTHETIC');assert.ok(new Date(active.until)>new Date())
await assert.rejects(config('T2'))
await login(4,'df');assert.equal((await config('T1')).key,'SYNTHETIC');await assert.rejects(config('T3'))
await login(5,'dfs');assert.equal((await config('T3')).key,'SYNTHETIC')
await exec('reset role;update private.gps_yandex_browser_license_v1 set starts_on=current_date-20,covered_until=current_date-1')
await login(1,'self');assert.equal(await config('T1'),null)
await exec('reset role;update private.gps_yandex_browser_license_v1 set starts_on=current_date+1,covered_until=current_date+5')
await login(1,'self');assert.equal(await config('T1'),null)
await exec("reset role;update private.gps_yandex_browser_license_v1 set starts_on=current_date;update public.crm_yandex_maps_settings set updated_at=updated_at+interval '1 second'")
await login(1,'self');assert.equal(await config('T1'),null)
await exec("reset role;update private.gps_yandex_browser_license_v1 set product='tiles',tiles_browser_key='SYNTHETIC_TILES',settings_updated_at=now()")
await login(1,'self');const tiles=await config('T1');assert.equal(tiles.product,'tiles');assert.equal(tiles.key,'SYNTHETIC_TILES');await assert.rejects(config('T2'))
await exec('reset role;set role anon');await assert.rejects(config('T1'))
console.log('PASS: manager, director region, DFS, anonymous; absent, active, premature, expired and replaced key; settings private.')
await pg.close()
