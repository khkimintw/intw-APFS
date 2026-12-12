import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 컨설턴트 안내 메일 기록 표의 권한을 빈 메모리 DB에서 확인한다. 실제 Supabase에는 연결하지 않는다.
const db = new PGlite();
const id = n => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { host: id(1), admin: id(2), consultant: id(3), client: id(4), other: id(5), legacy: id(6) };
const CO = { one: id(101), two: id(102), three: id(103), four: id(104) };
async function fails(sql, params, pattern) {
  await db.exec('savepoint s');
  try { await db.query(sql, params); } catch (error) { await db.exec('rollback to s'); if (pattern) assert.match(error.message, pattern); return true; }
  await db.exec('rollback to s'); return false;
}
async function as(name, fn) {
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A[name]]);
  try { return await fn(); } finally { await db.exec('rollback;'); }
}
async function peek(sql, params) {
  await db.exec('reset role');
  try { return await db.query(sql, params); } finally { await db.exec('set local role authenticated'); }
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
    update public.profiles set approved=true,user_kind='client' where id='${A.client}';`);
  await db.exec(`create table if not exists public.company_document_links(id uuid primary key default gen_random_uuid(), company_id uuid);
    create table if not exists public.ir_events(id uuid primary key default gen_random_uuid());`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261203110000_p1_activity_log.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261204120000_p1_people_profiles.sql', import.meta.url), 'utf8'));
  // 이 시점에 이미 배정된 경영체가 있는 운영 상황을 흉내 낸다: other 계정이 승인된 컨설턴트이고 한 곳을 맡고 있다.
  await db.exec(`update public.profiles set approved=true,user_kind='consultant' where id in ('${A.other}','${A.legacy}');`);
  await db.exec(`insert into public.companies(id,business_name,assigned_consultant_id) values ('${CO.four}','옛 배정 기업','${A.legacy}'), ('${CO.one}','기존 배정 기업','${A.other}'), ('${CO.two}','미배정 기업',null), ('${CO.three}','다른 기업',null);`);
  await db.exec(`update public.profiles set approved=true,user_kind='consultant',active=false where id='${A.legacy}'`);
  const sql = await readFile(new URL('../supabase/migrations/20261204140000_p1_consultant_roster.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql);
  const notice = await readFile(new URL('../supabase/migrations/20261212090300_p1_consultant_notice_messages.sql', import.meta.url), 'utf8');
  await db.exec(notice);
  await db.exec(notice); // 두 번 적용해도 안전해야 한다
});
after(async () => { await db.close(); });

test('관리자만 안내 기록을 남기고 읽는다, 상태는 만든 사람만 바꾼다', async () => {
  await db.exec('reset role');
  const sky = (await db.query("insert into public.consultants(name,email) values ('김하늘','sky@example.com') returning id")).rows[0].id;
  const insert = "insert into public.consultant_notice_messages(consultant_id,actor_id,recipient,subject,body,company_ids) values ($1,$2,'sky@example.com','[농금원] 담당 경영체 배정 안내 (1곳)','본문',$3) returning id";
  const row = await as('admin', async () => {
    const out = (await db.query(insert, [sky, A.admin, [CO.one]])).rows[0];
    assert.equal((await db.query("update public.consultant_notice_messages set status='sent', sent_at=now() where id=$1 returning id", [out.id])).rows.length, 1);
    assert.ok(await fails(insert, [sky, A.host, [CO.one]]), '다른 사람 이름으로 기록할 수 없다');
    return out;
  });
  assert.equal(row.id.length, 36);
  await db.exec('reset role');
  const kept = (await db.query(insert, [sky, A.admin, [CO.one, CO.two]])).rows[0].id;
  await as('host', async () => {
    assert.equal((await db.query('select id from public.consultant_notice_messages')).rows.length, 1);
    assert.equal((await db.query("update public.consultant_notice_messages set status='failed' where id=$1 returning id", [kept])).rows.length, 0, '남이 만든 행은 바꾸지 못한다');
  });
  for (const who of ['consultant', 'client', 'other']) await as(who, async () => {
    assert.equal((await db.query('select id from public.consultant_notice_messages')).rows.length, 0);
    assert.ok(await fails(insert, [sky, A[who], [CO.one]]));
  });
  await db.exec('reset role; begin;');
  assert.ok(await fails("insert into public.consultant_notice_messages(consultant_id,recipient,subject,body,status) values ($1,'x@y.z','s','b','queued')", [sky]), '상태 값은 정해진 것만');
  await db.exec('commit');
  await db.query('delete from public.consultants where id=$1', [sky]);
  assert.equal((await db.query('select id from public.consultant_notice_messages')).rows.length, 0, '명단에서 지우면 기록도 지운다');
});
