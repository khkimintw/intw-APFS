import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 사람·프로필 마이그레이션을 빈 메모리 DB에 적용해 권한 규칙을 확인한다. 실제 Supabase에는 연결하지 않는다.
const db = new PGlite();
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { host: id(1), admin: id(2), planner: id(3), member: id(4), other: id(5), pending: id(6) };
// 시험 안에서 권한 없는 쪽이 일부러 실패하는 문장을 돌려도 트랜잭션이 깨지지 않게 저장점을 쓴다.
async function fails(sql, params, pattern) {
  await db.exec('savepoint s');
  try { await db.query(sql, params); } catch (error) { await db.exec('rollback to s'); if (pattern) assert.match(error.message, pattern); return true; }
  await db.exec('rollback to s'); return false;
}
// 같은 트랜잭션에서 권한 제한 없이 결과를 확인한다.
async function peek(sql, params) {
  await db.exec('reset role');
  try { return await db.query(sql, params); } finally { await db.exec('set local role authenticated'); }
}
async function as(name, fn) {
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A[name]]);
  try { return await fn(); } finally { await db.exec('rollback;'); }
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
  `);
  let schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  schema = schema.replace('create extension if not exists pgcrypto;', '');
  await db.exec(schema);
  await db.exec(await readFile(new URL('../supabase/drafts/20261117_api_rls_hardening.sql', import.meta.url), 'utf8'));
  for (const [name, uid] of Object.entries(A)) await db.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{}'::jsonb)", [uid, name + '@synthetic.invalid']);
  await db.exec(`update public.profiles set role='host',approved=true where id='${A.host}';
    update public.profiles set role='admin',approved=true where id='${A.admin}';
    update public.profiles set approved=true where id in ('${A.planner}','${A.member}','${A.other}');`);
  // 활동 기록 마이그레이션이 붙는 다른 표는 이 시험과 무관해서 빈 틀만 만든다.
  await db.exec(`create table if not exists public.company_document_links(id uuid primary key default gen_random_uuid(), company_id uuid);
    create table if not exists public.ir_events(id uuid primary key default gen_random_uuid());`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261203110000_p1_activity_log.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261204120000_p1_people_profiles.sql', import.meta.url), 'utf8'));
  await db.query("update public.profiles set can_manage_people=true where id=$1", [A.planner]);
  await db.query("update public.profiles set phone='010-1111-2222', display_name='다른 사람' where id=$1", [A.other]);
});
after(async () => { await db.close(); });

test('members edit their own details but not someone else', async () => {
  await as('member', async () => {
    await db.query("select public.update_own_profile_details($1::jsonb)", [JSON.stringify({ title: '컨설턴트', expertise: ['AI', '투자'], region: '충청' })]);
    const row = (await peek('select title, expertise, region from public.profiles where id=$1', [A.member])).rows[0];
    assert.equal(row.title, '컨설턴트'); assert.deepEqual(row.expertise, ['AI', '투자']);
    assert.ok(await fails("select public.manage_person_profile($1,$2::jsonb)", [A.other, JSON.stringify({ title: 'x' })], /권한/));
    assert.ok(await fails("select public.update_own_profile_details($1::jsonb)", [JSON.stringify({ role: 'admin' })], /not allowed/));
  });
});
test('members cannot raise their own role, approval or manager flag', async () => {
  await as('member', async () => {
    await fails("update public.profiles set role='admin' where id=$1", [A.member]);
    await fails("update public.profiles set can_manage_people=true where id=$1", [A.member]);
    const row = (await peek('select role, can_manage_people from public.profiles where id=$1', [A.member])).rows[0];
    assert.equal(row.role, 'user'); assert.equal(row.can_manage_people, false);
  });
});
test('people managers edit others but never the host; only host grants the flag', async () => {
  await as('planner', async () => {
    await db.query("select public.manage_person_profile($1,$2::jsonb)", [A.other, JSON.stringify({ department: '기획실' })]);
    assert.equal((await peek('select department from public.profiles where id=$1', [A.other])).rows[0].department, '기획실');
    assert.ok(await fails("select public.manage_person_profile($1,$2::jsonb)", [A.host, JSON.stringify({ title: 'x' })], /소유자/));
  });
  await as('admin', async () => {
    await fails("update public.profiles set can_manage_people=true where id=$1", [A.member], /소유자/);
    assert.equal((await peek('select can_manage_people from public.profiles where id=$1', [A.member])).rows[0].can_manage_people, false);
  });
  await as('host', async () => {
    await db.query("update public.profiles set can_manage_people=true where id=$1", [A.member]);
    assert.equal((await peek('select can_manage_people from public.profiles where id=$1', [A.member])).rows[0].can_manage_people, true);
  });
});
test('list_people masks phone by privacy level', async () => {
  const phoneOf = async who => (await as(who, async () => (await db.query('select phone, masked from public.list_people() where id=$1', [A.other])).rows[0]));
  assert.equal((await phoneOf('member')).phone, null); assert.ok((await phoneOf('member')).masked.includes('phone'));
  assert.equal((await phoneOf('planner')).phone, '010-1111-2222');
  assert.equal((await phoneOf('admin')).phone, '010-1111-2222');
  await db.query("update public.privacy_settings set level='members' where id='phone'");
  assert.equal((await phoneOf('member')).phone, '010-1111-2222');
  await db.query("update public.privacy_settings set level='admins' where id='phone'");
  assert.equal((await phoneOf('planner')).phone, null);
  assert.equal((await phoneOf('admin')).phone, '010-1111-2222');
});
test('pending accounts cannot list people; privacy writes are admin only', async () => {
  await as('pending', async () => { assert.ok(await fails('select * from public.list_people()', [], /승인/)); });
  await as('member', async () => {
    const result = await db.query("update public.privacy_settings set level='members' where id='email'");
    assert.equal(result.affectedRows, 0);
  });
});
test('feedback: members insert their own, only admins read all', async () => {
  await as('member', async () => {
    await db.query("insert into public.feedback(user_id, kind, message) values ($1,'idea','좋아요')", [A.member]);
    assert.ok(await fails("insert into public.feedback(user_id, kind, message) values ($1,'idea','가짜')", [A.other]));
    assert.equal((await db.query('select id from public.feedback')).rows.length, 1);
  });
  await db.query("insert into public.feedback(user_id, kind, message) values ($1,'bug','오류')", [A.other]);
  await as('admin', async () => { assert.equal((await db.query("select id from public.feedback where message='오류'")).rows.length, 1); });
  await as('other', async () => { assert.equal((await db.query('select id from public.feedback')).rows.length, 1); });
});
test('avatar bucket accepts only own folder (or managers) and 1MB images', async () => {
  const bucket = (await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id='avatars'")).rows[0];
  assert.equal(bucket.public, false); assert.equal(Number(bucket.file_size_limit), 1048576); assert.deepEqual(bucket.allowed_mime_types, ['image/jpeg', 'image/png', 'image/webp']);
  await as('member', async () => {
    await db.query("insert into storage.objects(bucket_id,name) values ('avatars',$1)", [A.member + '/avatar-1.jpg']);
    assert.ok(await fails("insert into storage.objects(bucket_id,name) values ('avatars',$1)", [A.other + '/avatar-1.jpg'], /row-level security/i));
  });
  await as('planner', async () => { await db.query("insert into storage.objects(bucket_id,name) values ('avatars',$1)", [A.other + '/avatar-2.jpg']); });
});
test('profile edits and privacy changes reach the activity log', async () => {
  await as('planner', async () => {
    await db.query("select public.manage_person_profile($1,$2::jsonb)", [A.other, JSON.stringify({ title: '기록 확인' })]);
    assert.ok((await peek("select count(*)::int n from public.activity_log where table_name='profiles' and new_row->>'title'='기록 확인'")).rows[0].n >= 1);
  });
  await db.query("update public.privacy_settings set level='members' where id='bio'");
  assert.ok((await db.query("select count(*)::int n from public.activity_log where table_name='privacy_settings'")).rows[0].n >= 1);
});
