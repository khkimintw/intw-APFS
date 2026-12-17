import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 탈퇴·다시 가입·복구·5년 뒤 정보 지우기, KPI 설정 권한을 빈 메모리 DB에서 확인한다. 실제 Supabase에는 연결하지 않는다.
const db = new PGlite();
const id = n => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { host: id(1), admin: id(2), member: id(3), other: id(4), admin2: id(5) };
async function fails(sql, params, pattern) {
  await db.exec('savepoint s');
  try { await db.query(sql, params); } catch (error) { await db.exec('rollback to s'); if (pattern) assert.match(error.message, pattern); return true; }
  await db.exec('rollback to s'); return false;
}
async function peek(sql, params) {
  await db.exec('reset role');
  try { return await db.query(sql, params); } finally { await db.exec('set local role authenticated'); }
}
async function as(name, fn) {
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A[name]]);
  try { return await fn(); } finally { await db.exec('rollback;'); }
}
const profile = async who => (await db.query('select * from public.profiles where id=$1', [A[who]])).rows[0];

before(async () => {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb, encrypted_password text, banned_until timestamptz);
    create table auth.identities(id uuid primary key default gen_random_uuid(), user_id uuid, identity_data jsonb);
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
  await db.query("insert into auth.identities(user_id, identity_data) values ($1,'{\"email\":\"member@synthetic.invalid\"}')", [A.member]);
  await db.exec(`update public.profiles set role='host',approved=true where id='${A.host}';
    update public.profiles set role='admin',approved=true where id in ('${A.admin}','${A.admin2}');
    update public.profiles set approved=true where id in ('${A.member}','${A.other}');`);
  await db.exec(`create table if not exists public.company_document_links(id uuid primary key default gen_random_uuid(), company_id uuid);
    create table if not exists public.ir_events(id uuid primary key default gen_random_uuid());`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261203110000_p1_activity_log.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261204120000_p1_people_profiles.sql', import.meta.url), 'utf8'));
  // 이 시험에 필요한 이전 마이그레이션 조각: 아이디 칸, 알림 표, 관리자 알림 함수
  await db.exec(`alter table public.profiles add column if not exists username text;
    create table public.notifications(id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
      kind text not null, title text not null, body text not null default '', dedupe_key text not null, read_at timestamptz, created_at timestamptz not null default now(), unique(user_id, dedupe_key));
    create or replace function private.notify_admins(p_kind text, p_title text, p_body text, p_dedupe text) returns void language plpgsql security definer set search_path = pg_catalog, public, private as $fn$
    begin insert into public.notifications(user_id, kind, title, body, dedupe_key) select p.id, p_kind, left(p_title,120), left(coalesce(p_body,''),240), p_dedupe from public.profiles p
      where p.active and p.approved and p.role in ('host'::public.app_role,'admin'::public.app_role) on conflict (user_id, dedupe_key) do nothing; end $fn$;`);
  await db.query("update public.profiles set phone='010-0000-0000', region='서울', title='컨설턴트', username='member1' where id=$1", [A.member]);
  const sql = await readFile(new URL('../supabase/migrations/20261217140000_p1_withdraw_kpi.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql); // 다시 실행해도 안전
});
after(async () => { await db.close(); });

test('host cannot withdraw; members cannot flip their own status directly', async () => {
  await as('host', async () => { assert.ok(await fails('select public.withdraw_my_account(null)', [], /소유자/)); });
  await as('member', async () => {
    // 본인 행이라도 활성·승인은 직접 못 바꾼다(정책상 0행이거나 보호 트리거가 거절).
    const changed = await fails('update public.profiles set active=false where id=$1', [A.member]);
    assert.equal((await peek('select active from public.profiles where id=$1', [A.member])).rows[0].active, true, String(changed));
    assert.ok(await fails('select public.rejoin_my_account()', [], /탈퇴한 계정이 아닙니다/));
  });
});

test('withdraw keeps info for 5 years, stops access and notifies admins; rejoin restores to pending approval', async () => {
  await as('member', async () => {
    const out = (await db.query("select public.withdraw_my_account('이직') as r")).rows[0].r;
    assert.ok(out.retain_until);
    const row = (await peek('select active, approved, withdrawn_at, retain_until, withdraw_reason, phone, role from public.profiles where id=$1', [A.member])).rows[0];
    assert.equal(row.active, false);
    assert.equal(row.withdraw_reason, '이직');
    assert.equal(row.phone, '010-0000-0000');
    const years = (new Date(row.retain_until) - new Date(row.withdrawn_at)) / (365.25 * 86400000);
    assert.ok(years > 4.99 && years < 5.01);
    // 탈퇴 뒤에도 내 행은 읽을 수 있다(다시 가입 화면). 업무 권한은 없다.
    assert.equal((await db.query('select withdrawn_at from public.profiles where id=$1', [A.member])).rows.length, 1);
    assert.equal((await db.query('select private.current_app_role() as r')).rows[0].r, null);
    const notes = (await peek("select user_id from public.notifications where kind='account_withdrawn'")).rows.map(r => r.user_id).sort();
    assert.deepEqual(notes, [A.host, A.admin, A.admin2].sort());
    assert.ok(await fails("select public.withdraw_my_account(null)", [], /이미 탈퇴/));
    await db.query('select public.rejoin_my_account()');
    const back = (await peek('select active, approved, withdrawn_at, rejoined_at, phone, title from public.profiles where id=$1', [A.member])).rows[0];
    assert.deepEqual([back.active, back.approved, back.withdrawn_at, !!back.rejoined_at, back.phone, back.title], [true, false, null, true, '010-0000-0000', '컨설턴트']);
    assert.equal((await peek("select count(*)::int n from public.notifications where kind='account_rejoined'")).rows[0].n, 3);
  });
});

test('admin restore; activate toggle refused while withdrawn; last admin cannot leave', async () => {
  await as('member', async () => {
    await db.query('select public.withdraw_my_account(null)');
    await db.exec("select set_config('request.jwt.claim.sub','" + A.admin + "',true)");
    assert.ok(await fails('update public.profiles set active=true where id=$1', [A.member], /복구/));
    await db.query('select public.admin_restore_account($1)', [A.member]);
    const row = (await peek('select active, approved, withdrawn_at from public.profiles where id=$1', [A.member])).rows[0];
    assert.deepEqual([row.active, row.approved, row.withdrawn_at], [true, true, null]);
  });
  await as('member', async () => { assert.ok(await fails('select public.admin_restore_account($1)', [A.other], /관리자만/)); });
  // 소유자가 승인 대기면 admin은 마지막 관리자다.
  await db.query('begin');
  await db.query("update public.profiles set active=false where id in ($1,$2)", [A.host, A.admin2]);
  await db.exec('set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A.admin]);
  assert.ok(await fails('select public.withdraw_my_account(null)', [], /마지막 관리자/));
  await db.query('rollback');
});

test('purge wipes personal fields, activity copies, notifications and the login after retention', async () => {
  await db.query('begin');
  await db.exec('set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A.member]);
  await db.query("select public.withdraw_my_account('개인 사유')");
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub','',true)");
  await db.query("update public.profiles set retain_until = now() - interval '1 day' where id=$1", [A.member]);
  assert.equal((await db.query('select private.purge_expired_withdrawn_profiles() as n')).rows[0].n, 1);
  const row = await profile('member');
  assert.deepEqual([row.display_name, row.phone, row.region, row.username, row.withdraw_reason, !!row.purged_at], ['탈퇴한 사용자', null, null, null, null, true]);
  const logs = (await db.query("select old_row, new_row from public.activity_log where table_name='profiles' and row_id=$1", [A.member])).rows;
  assert.ok(logs.length > 0 && logs.every(l => !('phone' in (l.old_row || {})) && !('phone' in (l.new_row || {}))));
  const user = (await db.query('select email, banned_until from auth.users where id=$1', [A.member])).rows[0];
  assert.match(user.email, /@deleted\.invalid$/);
  assert.equal((await db.query('select count(*)::int n from auth.identities where user_id=$1', [A.member])).rows[0].n, 0);
  assert.equal((await db.query('select private.purge_expired_withdrawn_profiles() as n')).rows[0].n, 0);
  await db.exec('set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A.member]);
  assert.ok(await fails('select public.rejoin_my_account()', [], /보관 기간/));
  assert.ok(await fails('select private.purge_expired_withdrawn_profiles()'));
  await db.query('rollback');
});

test('kpi settings: everyone approved reads, only admins write, changes are logged', async () => {
  await as('member', async () => {
    assert.equal((await db.query('select count(*)::int n from public.kpi_settings')).rows[0].n, 3);
    assert.equal((await db.query("update public.kpi_settings set year_target=1 where kpi='ir' returning id")).rows.length, 0);
  });
  await as('admin', async () => {
    await db.query("update public.kpi_settings set adjust_mode='add', adjust_value=6, adjust_note='1~6차 이전 기록' where kpi='ir'");
    assert.ok(await fails("update public.kpi_settings set adjust_mode='replace', adjust_value=-1 where kpi='ir'"));
    assert.ok(await fails('delete from public.kpi_settings'));
    const log = (await peek("select actor_id, changed_keys from public.activity_log where table_name='kpi_settings' order by id desc limit 1")).rows[0];
    assert.equal(log.actor_id, A.admin);
    assert.ok(log.changed_keys.includes('adjust_value'));
    assert.equal((await peek("select updated_by from public.kpi_settings where kpi='ir'")).rows[0].updated_by, A.admin);
  });
});
