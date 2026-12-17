import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 의견 보내기(캡처·긴급·Claude 상태) 마이그레이션의 권한 규칙을 빈 메모리 DB에서 확인한다. 실제 Supabase에는 연결하지 않는다.
const db = new PGlite();
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let secret = '';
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
  const sql = await readFile(new URL('../supabase/migrations/20261217130000_p1_feedback_urgent.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql); // 다시 실행해도 안전
  secret = (await db.query("select value from private.app_secrets where name='feedback_claude'")).rows[0].value;
});
after(async () => { await db.close(); });

const shot = who => `${A[who]}/shot-abc.jpg`;
async function insertAs(who, values) {
  return db.query("insert into public.feedback(user_id, kind, message, urgent, screenshot_path, claude_status) values ($1,'bug',$2,$3,$4,$5) returning id, claude_status, status", [A[who], values.message || '화면이 깨져요', !!values.urgent, values.screenshot_path ?? null, values.claude_status ?? 'none']);
}

test('secret is generated once and kept private', async () => {
  assert.match(secret, /^[0-9a-f]{64}$/);
  await as('member', async () => { assert.ok(await fails("select value from private.app_secrets")); });
});

test('members attach only their own screenshot and cannot forge Claude columns', async () => {
  await as('member', async () => {
    const row = (await insertAs('member', { urgent: true, screenshot_path: shot('member'), claude_status: 'applied' })).rows[0];
    assert.equal(row.claude_status, 'queued');
    assert.ok(await fails("insert into public.feedback(user_id, kind, message, screenshot_path) values ($1,'bug','남의 캡처',$2)", [A.member, shot('other')]));
    assert.ok(await fails("insert into public.feedback(user_id, kind, message, pr_url) values ($1,'bug','가짜','https://github.com/a/b/pull/1')", [A.member]));
    assert.ok(await fails("update public.feedback set claude_status='applied' where id=$1", [row.id]));
    assert.ok(await fails("update public.feedback set claude_summary='가짜' where id=$1", [row.id]));
    const plain = (await insertAs('member', { urgent: false, claude_status: 'running' })).rows[0];
    assert.equal(plain.claude_status, 'none');
    const nokey = (await insertAs('member', { urgent: true, claude_status: 'no_key' })).rows[0];
    assert.equal(nokey.claude_status, 'no_key');
  });
});

test('members read only their own feedback; admins read all and change status only', async () => {
  const mine = (await db.query("insert into public.feedback(user_id, kind, message, urgent) values ($1,'bug','내 의견',true) returning id", [A.member])).rows[0].id;
  await db.query("insert into public.feedback(user_id, kind, message) values ($1,'idea','남의 의견')", [A.other]);
  await as('member', async () => {
    const rows = (await db.query('select user_id from public.feedback')).rows;
    assert.ok(rows.length >= 1 && rows.every(row => row.user_id === A.member));
  });
  await as('admin', async () => {
    assert.ok((await db.query('select distinct user_id from public.feedback')).rows.length >= 2);
    await db.query("update public.feedback set status='read' where id=$1", [mine]);
    assert.ok(await fails("update public.feedback set claude_status='applied' where id=$1", [mine]));
    await db.query('select public.feedback_mark_applied($1)', [mine]);
    const row = (await peek('select claude_status, status from public.feedback where id=$1', [mine])).rows[0];
    assert.deepEqual([row.claude_status, row.status], ['applied', 'done']);
  });
  await as('member', async () => { assert.ok(await fails('select public.feedback_mark_applied($1)', [mine], /FORBIDDEN/)); });
});

test('storage: own folder only for upload, admins read every screenshot', async () => {
  await as('member', async () => {
    await db.query("insert into storage.objects(bucket_id, name) values ('feedback',$1)", [shot('member')]);
    assert.ok(await fails("insert into storage.objects(bucket_id, name) values ('feedback',$1)", [shot('other')]));
  });
  await db.query("insert into storage.objects(bucket_id, name) values ('feedback',$1),('feedback',$2)", [shot('member'), shot('other')]);
  await as('member', async () => { assert.equal((await db.query("select name from storage.objects where bucket_id='feedback'")).rows.length, 1); });
  await as('admin', async () => { assert.equal((await db.query("select name from storage.objects where bucket_id='feedback'")).rows.length, 2); });
  assert.equal((await db.query("select public from storage.buckets where id='feedback'")).rows[0].public, false);
});

test('job functions need the server secret, enforce the daily limit and one running job', async () => {
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push((await db.query("insert into public.feedback(user_id, kind, message, urgent) values ($1,'bug',$2,true) returning id", [A.other, '긴급 ' + i])).rows[0].id);
  await as('other', async () => {
    assert.ok(await fails('select public.feedback_claude_begin($1,$2,5)', ['f'.repeat(64), ids[0]], /FORBIDDEN/));
    assert.ok(await fails("select public.feedback_claude_finish($1,$2,'pr_open',null,null,null,null)", ['f'.repeat(64), ids[0]], /FORBIDDEN/));
    const first = (await db.query('select public.feedback_claude_begin($1,$2,2) r', [secret, ids[0]])).rows[0].r;
    assert.equal(first.state, 'started'); assert.equal(first.message, '긴급 0');
    assert.equal((await db.query('select public.feedback_claude_begin($1,$2,2) r', [secret, ids[0]])).rows[0].r.state, 'busy');
    assert.equal((await db.query('select public.feedback_claude_begin($1,$2,2) r', [secret, ids[1]])).rows[0].r.state, 'started');
    assert.equal((await db.query('select public.feedback_claude_begin($1,$2,2) r', [secret, ids[2]])).rows[0].r.state, 'limited');
    assert.equal((await db.query('select public.feedback_claude_begin($1,$2,null) r', [secret, ids[3]])).rows[0].r.state, 'started');
    await db.query("select public.feedback_claude_finish($1,$2,'pr_open','요약','--- a/x',$3,null)", [secret, ids[0], 'https://github.com/o/r/pull/7']);
    await db.query("select public.feedback_claude_finish($1,$2,'proposed','요약',null,$3,null)", [secret, ids[1], 'https://evil.example/pull/1']);
    assert.ok(await fails("select public.feedback_claude_finish($1,$2,'applied',null,null,null,null)", [secret, ids[1]]));
    const rows = (await peek('select id, claude_status, pr_url, claude_attempts from public.feedback where id = any($1::uuid[]) order by message', [ids])).rows;
    assert.deepEqual(rows.map(row => row.claude_status), ['pr_open', 'proposed', 'limited', 'running']);
    assert.equal(rows[0].pr_url, 'https://github.com/o/r/pull/7');
    assert.equal(rows[1].pr_url, null);
  });
});
