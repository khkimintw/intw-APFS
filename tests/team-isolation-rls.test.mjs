import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 팀 경계 마이그레이션(20261217120000)을 빈 메모리 DB에 적용해 확인한다. 실제 Supabase에는 연결하지 않는다.
// 가상 구성: A팀(팀장 headA + memberA), B팀(팀장 headB + memberB), 관리자 admin. 이름은 모두 합성 값.
const db = new PGlite();
const id = n => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { host: id(1), admin: id(2), headA: id(3), memberA: id(4), headB: id(5), memberB: id(6), staff: id(7) };
const CO = { a: id(101), b: id(102) };
const C = { headA: id(201), memberA: id(202), headB: id(203), memberB: id(204) };
const mig = name => readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8');
async function as(name, fn) {
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A[name]]);
  try { return await fn(); } finally { await db.exec('rollback;'); }
}
async function fails(sql, params) {
  await db.exec('savepoint s');
  try { await db.query(sql, params); } catch { await db.exec('rollback to s'); return true; }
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
  let schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  await db.exec(schema.replace('create extension if not exists pgcrypto;', ''));
  await db.exec(await readFile(new URL('../supabase/drafts/20261117_api_rls_hardening.sql', import.meta.url), 'utf8'));
  for (const [name, uid] of Object.entries(A)) await db.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{}'::jsonb)", [uid, name + '@synthetic.invalid']);
  await db.exec(`create table if not exists public.company_document_links(id uuid primary key default gen_random_uuid(), company_id uuid);
    create table if not exists public.ir_events(id uuid primary key default gen_random_uuid());`);
  await db.exec(await mig('20261203110000_p1_activity_log.sql'));
  await db.exec(await mig('20261204120000_p1_people_profiles.sql'));
  await db.exec(await mig('20261204140000_p1_consultant_roster.sql'));
  await db.exec(await mig('20261214150000_p1_consultant_teams.sql'));
  await db.exec(await mig('20261215090000_p1_company_designated_consultants.sql'));
  await db.exec(await mig('20261217120000_p1_team_manager.sql'));
  await db.exec(await mig('20261217120000_p1_team_manager.sql')); // 두 번 적용해도 안전
  await db.exec(`update public.profiles set role='host',approved=true where id='${A.host}';
    update public.profiles set role='admin',approved=true where id='${A.admin}';
    update public.profiles set approved=true,user_kind='consultant' where id in ('${A.headA}','${A.memberA}','${A.headB}','${A.memberB}');
    update public.profiles set approved=true,user_kind='client' where id='${A.staff}';
    insert into public.consultants(id,name,is_head,profile_id) values ('${C.headA}','합성팀장A',true,'${A.headA}'),('${C.headB}','합성팀장B',true,'${A.headB}');
    insert into public.consultants(id,name,head_id,profile_id) values ('${C.memberA}','합성구성원A','${C.headA}','${A.memberA}'),('${C.memberB}','합성구성원B','${C.headB}','${A.memberB}');
    insert into public.companies(id,business_name) values ('${CO.a}','합성기업A'),('${CO.b}','합성기업B');
    insert into public.company_assignments(company_id,consultant_id,kind) values ('${CO.a}','${C.memberA}','custom'),('${CO.a}','${C.memberB}','diagnosis'),('${CO.b}','${C.memberB}','custom');`);
});
after(async () => { await db.close(); });

test('사람 목록: 팀장 A는 팀장 B·B팀을 모르고, 운영 계정·관리자는 본다', async () => {
  await as('headA', async () => {
    const names = (await db.query('select id from public.list_people()')).rows.map(r => r.id);
    assert.ok(names.includes(A.memberA) && names.includes(A.admin) && names.includes(A.staff));
    assert.ok(!names.includes(A.headB) && !names.includes(A.memberB));
  });
  await as('memberB', async () => {
    const names = (await db.query('select id from public.list_people()')).rows.map(r => r.id);
    assert.ok(!names.includes(A.headA) && !names.includes(A.memberA) && !names.includes(A.headB)); // 일반 컨설턴트는 다른 컨설턴트를 안 본다
  });
  await as('admin', async () => { assert.equal((await db.query('select id from public.list_people()')).rows.length, 7); });
});

test('배정 줄: 같은 경영체라도 다른 팀 컨설턴트의 줄은 안 보인다', async () => {
  await as('headA', async () => {
    const rows = (await db.query('select consultant_id from public.company_assignments')).rows.map(r => r.consultant_id);
    assert.deepEqual(rows, [C.memberA]);
    const names = (await db.query('select name from public.consultants order by name')).rows.map(r => r.name);
    assert.deepEqual(names, ['합성구성원A', '합성팀장A']);
  });
  await as('admin', async () => { assert.equal((await db.query('select * from public.company_assignments')).rows.length, 3); });
});

test('지역·전문분야·정원: 팀장은 자기 팀만, 기록에 팀장이 남는다', async () => {
  await as('headA', async () => {
    const row = (await db.query("select * from public.update_team_consultant_fit($1, '{충남,대전}', '{축산}', 5)", [C.memberA])).rows[0];
    assert.equal(row.capacity, 5);
    assert.ok(await fails("select public.update_team_consultant_fit($1, '{서울}', null, null)", [C.memberB]));
    assert.ok(await fails("select public.update_team_consultant_fit($1, null, null, 999)", [C.memberA]));
    const log = (await db.query("select actor_id from public.activity_log where table_name='consultants' order by id desc limit 1")).rows;
    assert.equal(log.length, 0); // 팀장은 활동 기록을 읽지 못한다(관리자만)
  });
  await as('memberA', async () => { assert.ok(await fails("select public.update_team_consultant_fit($1, null, null, 3)", [C.memberA])); });
  await as('admin', async () => {
    await db.query("select public.update_team_consultant_fit($1, '{충남}', '{축산}', 6)", [C.memberA]);
    const log = (await db.query("select actor_id from public.activity_log where table_name='consultants' and action='UPDATE' order by id desc limit 1")).rows[0];
    assert.equal(log.actor_id, A.admin);
  });
});
