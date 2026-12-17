import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 사람 상세 고치기·IR 회차 고치기·미배정에서 빼기 마이그레이션(20261217180000)을 빈 메모리 DB에서 확인한다. 실제 Supabase에는 연결하지 않는다.
// 가상 구성: A팀(팀장 headA + memberA), B팀(팀장 headB + memberB), 관리자 admin. 이름은 모두 합성 값.
const db = new PGlite();
const id = n => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { host: id(1), admin: id(2), headA: id(3), memberA: id(4), headB: id(5), memberB: id(6) };
const CO = { a: id(101), b: id(102), c: id(103) };
const C = { headA: id(201), memberA: id(202), headB: id(203), memberB: id(204), loose: id(205) };
const EV = { r16: id(301), r16d: id(302), r17: id(303), r18: id(304) };
const mig = name => readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8');
async function as(name, fn) {
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A[name]]);
  try { return await fn(); } finally { await db.exec('rollback;'); }
}
async function fails(sql, params, pattern) {
  await db.exec('savepoint s');
  try { await db.query(sql, params); } catch (error) { await db.exec('rollback to s'); if (pattern) assert.match(error.message, pattern); return true; }
  await db.exec('rollback to s'); return false;
}
before(async () => {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as $q$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $q$;
    grant usage on schema auth to authenticated,anon;
    grant execute on function auth.uid() to authenticated,anon;
    create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner_id text, metadata jsonb);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $q$ select string_to_array(name, '/') $q$;
    grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated;
    create schema extensions;
  `);
  const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  await db.exec(schema.replace('create extension if not exists pgcrypto;', ''));
  await db.exec(await readFile(new URL('../supabase/drafts/20261117_api_rls_hardening.sql', import.meta.url), 'utf8'));
  for (const [name, uid] of Object.entries(A)) await db.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{}'::jsonb)", [uid, name + '@synthetic.invalid']);
  await db.exec('create table if not exists public.company_document_links(id uuid primary key default gen_random_uuid(), company_id uuid);');
  await db.exec(await mig('20261201100000_p1_ir_rounds.sql'));
  for (const name of ['20261203110000_p1_activity_log.sql', '20261204120000_p1_people_profiles.sql', '20261204140000_p1_consultant_roster.sql', '20261214150000_p1_consultant_teams.sql',
    '20261215090000_p1_company_designated_consultants.sql', '20261217120000_p1_team_manager.sql', '20261214100000_p1_outreach_mail.sql']) await db.exec(await mig(name));
  const mine = await mig('20261217180000_p1_person_panel_ir_edit.sql');
  await db.exec(mine); await db.exec(mine); // 두 번 적용해도 안전
  await db.exec(`update public.profiles set role='host',approved=true where id='${A.host}';
    update public.profiles set role='admin',approved=true where id='${A.admin}';
    update public.profiles set approved=true,user_kind='consultant' where id in ('${A.headA}','${A.memberA}','${A.headB}','${A.memberB}');
    insert into public.consultants(id,name,is_head,profile_id) values ('${C.headA}','합성팀장A',true,'${A.headA}'),('${C.headB}','합성팀장B',true,'${A.headB}');
    insert into public.consultants(id,name,head_id,profile_id,email) values ('${C.memberA}','합성구성원A','${C.headA}','${A.memberA}','ma@synthetic.invalid'),('${C.memberB}','합성구성원B','${C.headB}','${A.memberB}','mb@synthetic.invalid');
    insert into public.consultants(id,name) values ('${C.loose}','합성무소속');
    insert into public.companies(id,business_name,ir_round) values ('${CO.a}','합성기업A',16),('${CO.b}','합성기업B',16),('${CO.c}','합성기업C',17);
    insert into public.ir_events(id,kind,round_number,starts_at) values ('${EV.r16}','presentation',16,now()),('${EV.r16d}','deadline',16,now()),('${EV.r17}','presentation',17,now()),('${EV.r18}','presentation',18,now());`);
});
after(async () => { await db.close(); });

test('팀장은 자기 팀 명단 행만 고치고, 팀·헤드 같은 칸은 못 바꾼다', async () => {
  await as('headA', async () => {
    const row = (await db.query(`select (public.update_team_consultant($1,'{"phone":"010-0000-0001","capacity":7,"region":["충남","대전"]}'::jsonb)).*`, [C.memberA])).rows[0];
    assert.equal(row.phone, '010-0000-0001'); assert.equal(row.capacity, 7);
    await db.query(`select public.update_team_consultant($1,'{"name":"합성팀장A2"}'::jsonb)`, [C.headA]); // 본인 행
    assert.ok(await fails(`select public.update_team_consultant($1,'{"phone":"1"}'::jsonb)`, [C.memberB], /권한/));
    assert.ok(await fails(`select public.update_team_consultant($1,'{"phone":"1"}'::jsonb)`, [C.loose], /권한/));
    assert.ok(await fails(`select public.update_team_consultant($1,'{"head_id":null}'::jsonb)`, [C.memberA], /바꿀 수 없는/));
    assert.ok(await fails(`select public.update_team_consultant($1,'{"capacity":0}'::jsonb)`, [C.memberA], /정원/));
    assert.ok(await fails(`select public.update_team_consultant($1,'{"email":"mb@synthetic.invalid"}'::jsonb)`, [C.memberA], /이미/));
    const log = (await db.query(`select actor_id, actor_name, changed_keys from public.person_last_edit('consultants',$1)`, [C.memberA])).rows[0];
    assert.equal(log.actor_id, A.headA); assert.ok(log.actor_name); // 기록이 남고 팀장도 읽을 수 있다
    assert.ok(await fails(`select * from public.person_last_edit('consultants',$1)`, [C.memberB], /볼 수 없는/));
  });
  await as('memberA', async () => {
    assert.ok(await fails(`select public.update_team_consultant($1,'{"phone":"1"}'::jsonb)`, [C.memberA], /권한/)); // 일반 컨설턴트는 명단 행을 고치지 않는다
  });
  await as('admin', async () => {
    await db.query(`select public.update_team_consultant($1,'{"memo":"합성 메모"}'::jsonb)`, [C.memberB]);
  });
});

test('팀장은 자기 팀 구성원 프로필 일부만, 관리자 계정·다른 팀은 막힌다', async () => {
  await as('headA', async () => {
    await db.query(`select public.update_team_member_profile($1,'{"title":"합성 직함","phone":"010-0000-0002"}'::jsonb)`, [A.memberA]);
    assert.ok(await fails(`select public.update_team_member_profile($1,'{"department":"X"}'::jsonb)`, [A.memberA], /바꿀 수 없는/));
    assert.ok(await fails(`select public.update_team_member_profile($1,'{"title":"X"}'::jsonb)`, [A.memberB], /자기 팀/));
    assert.ok(await fails(`select public.update_team_member_profile($1,'{"title":"X"}'::jsonb)`, [A.admin], /자기 팀/));
    const edit = (await db.query(`select actor_id from public.person_last_edit('profiles',$1)`, [A.memberA])).rows[0];
    assert.equal(edit.actor_id, A.headA);
  });
  await as('memberA', async () => {
    assert.ok(await fails(`select public.update_team_member_profile($1,'{"title":"X"}'::jsonb)`, [A.headA], /팀장만/));
  });
});

test('IR 회차 번호를 바꾸면 경영체·같은 회차 마감도 함께 옮겨지고, 중복은 거절된다', async () => {
  await as('admin', async () => {
    assert.ok(await fails(`select public.save_ir_round($1,'{"round_number":17}'::jsonb,true)`, [EV.r16], /이미/));
    const out = (await db.query(`select public.save_ir_round($1,'{"round_number":15,"title":"합성 IR"}'::jsonb,true) as r`, [EV.r16])).rows[0].r;
    assert.equal(out.moved_companies, 2); assert.equal(out.moved_events, 1);
    const rounds = (await db.query(`select id, ir_round from public.companies order by business_name`)).rows.map(r => r.ir_round);
    assert.deepEqual(rounds, [15, 15, 17]);
    assert.equal((await db.query(`select round_number from public.ir_events where id=$1`, [EV.r16d])).rows[0].round_number, 15);
    const keep = (await db.query(`select public.save_ir_round($1,'{"round_number":14}'::jsonb,false) as r`, [EV.r16])).rows[0].r;
    assert.equal(keep.moved_events, 0);
    assert.equal((await db.query(`select round_number from public.ir_events where id=$1`, [EV.r16d])).rows[0].round_number, 15);
  });
  await as('headA', async () => {
    assert.ok(await fails(`select public.save_ir_round($1,'{"round_number":20}'::jsonb,true)`, [EV.r17], /관리자/));
  });
});

test('IR 회차 삭제: 보낸 메일이 있으면 막고, 연결된 경영체는 옮기기·풀기를 골라야 한다', async () => {
  await as('admin', async () => {
    assert.ok(await fails(`select public.delete_ir_round($1)`, [EV.r17], /1곳/));
    assert.ok(await fails(`select public.delete_ir_round($1,'move',99)`, [EV.r17], /옮길 회차/));
    await db.query(`select public.delete_ir_round($1,'move',18)`, [EV.r17]);
    assert.equal((await db.query(`select ir_round from public.companies where id=$1`, [CO.c])).rows[0].ir_round, 18);
    // 안내 메일을 보낸 회차
    const camp = (await db.query(`insert into public.outreach_campaigns(ir_event_id) values ($1) returning id`, [EV.r18])).rows[0].id;
    await db.query(`insert into public.outreach_messages(campaign_id,step,recipient,subject,body,actor_id,status) values ($1,'recruit','x@synthetic.invalid','s','b',$2,'sent')`, [camp, A.admin]);
    assert.ok(await fails(`select public.delete_ir_round($1,'unlink')`, [EV.r18], /1통/));
  });
  await as('headA', async () => { assert.ok(await fails(`select public.delete_ir_round($1,'unlink')`, [EV.r18], /관리자/)); });
});

test('미배정에서 빼기: 관리자만, IR 직행 이유는 IR 직행 표시도 함께, 열은 읽기만 열려 있다', async () => {
  await as('admin', async () => {
    const out = (await db.query(`select public.set_company_assign_exclusion($1,'IR 직행',true) as r`, [CO.a])).rows[0].r;
    assert.equal(out.ir_direct, true); assert.ok(out.assign_excluded_at);
    const row = (await db.query(`select assign_excluded_reason, assign_excluded_by from public.companies where id=$1`, [CO.a])).rows[0];
    assert.equal(row.assign_excluded_reason, 'IR 직행'); assert.equal(row.assign_excluded_by, A.admin);
    assert.ok(await fails(`update public.companies set assign_excluded_reason='x' where id=$1`, [CO.a])); // 직접 쓰기는 막힘
    await db.query(`select public.set_company_assign_exclusion($1,null)`, [CO.a]);
    assert.equal((await db.query(`select assign_excluded_at from public.companies where id=$1`, [CO.a])).rows[0].assign_excluded_at, null);
    const logged = (await db.query(`select count(*)::int n from public.activity_log where table_name='companies' and row_id=$1 and 'assign_excluded_at' = any(changed_keys)`, [CO.a])).rows[0].n;
    assert.ok(logged >= 2);
  });
  await as('headA', async () => { assert.ok(await fails(`select public.set_company_assign_exclusion($1,'배정 불필요')`, [CO.b], /관리자/)); });
});

test('보안 고침: 팀장은 소속 없는 컨설턴트의 지역·전문분야(fit)도 못 바꾼다', async () => {
  await as('headA', async () => {
    assert.ok(await fails(`select public.update_team_consultant_fit($1,array['서울'],null,null)`, [C.loose], /권한/));
    await db.query(`select public.update_team_consultant_fit($1,array['서울'],null,null)`, [C.memberA]);
  });
});
