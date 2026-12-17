import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 관리자 > 연동 키 마이그레이션의 권한 규칙을 빈 메모리 DB에서 확인한다. 실제 Supabase에는 연결하지 않는다.
// Supabase Vault는 PGlite에 없어서 같은 이름의 작은 흉내(암호화 없음)를 만든다. 시험 값은 가짜다.
const db = new PGlite();
const id = n => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { host: id(1), admin: id(2), member: id(3), pending: id(4) };
const FAKE = 'sk-ant-' + 'k'.repeat(40) + 'Q9Z1';
let secret = '';
async function fails(sql, params, pattern) {
  await db.exec('savepoint s');
  try { await db.query(sql, params); } catch (error) { await db.exec('rollback to s'); if (pattern) assert.match(error.message, pattern); return true; }
  await db.exec('rollback to s'); return false;
}
async function as(name, fn, role = 'authenticated') {
  await db.exec(`begin; set local role ${role};`);
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [name ? A[name] : '']);
  try { return await fn(); } finally { await db.exec('rollback;'); }
}
async function commitAs(name, sql, params) {
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A[name]]);
  try { const out = await db.query(sql, params); await db.exec('commit;'); return out; } catch (error) { await db.exec('rollback;'); throw error; }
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
    create function storage.foldername(name text) returns text[] language sql immutable as $q$ select string_to_array(name, '/') $q$;
    -- Vault 흉내: 실제 Supabase처럼 일반 역할은 접근할 수 없다.
    create schema vault;
    create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text, created_at timestamptz default now(), updated_at timestamptz default now());
    create view vault.decrypted_secrets as select id, name, description, secret, secret as decrypted_secret from vault.secrets;
    create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid language sql as $q$ insert into vault.secrets(secret,name,description) values (new_secret,new_name,new_description) returning id $q$;
    create function vault.update_secret(secret_id uuid, new_secret text default null) returns void language sql as $q$ update vault.secrets set secret = coalesce(new_secret, secret), updated_at = now() where id = secret_id $q$;
    revoke all on schema vault from public; revoke all on all tables in schema vault from public;
    revoke all on all functions in schema vault from public;
  `);
  let schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  schema = schema.replace('create extension if not exists pgcrypto;', '');
  await db.exec(schema);
  await db.exec(await readFile(new URL('../supabase/drafts/20261117_api_rls_hardening.sql', import.meta.url), 'utf8'));
  for (const [name, uid] of Object.entries(A)) await db.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{}'::jsonb)", [uid, name + '@synthetic.invalid']);
  await db.exec(`update public.profiles set role='host',approved=true where id='${A.host}';
    update public.profiles set role='admin',approved=true where id='${A.admin}';
    update public.profiles set approved=true where id='${A.member}';
    alter table public.profiles add column if not exists display_name text;`);
  await db.exec(`create table if not exists public.company_document_links(id uuid primary key default gen_random_uuid(), company_id uuid);
    create table if not exists public.ir_events(id uuid primary key default gen_random_uuid());`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261203110000_p1_activity_log.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261204120000_p1_people_profiles.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261217130000_p1_feedback_urgent.sql', import.meta.url), 'utf8'));
  const sql = (await readFile(new URL('../supabase/migrations/20261217210000_p1_admin_api_keys.sql', import.meta.url), 'utf8')).replace(/create extension if not exists supabase_vault[^;]*;/, '');
  await db.exec(sql);
  await db.exec(sql); // 다시 실행해도 안전
  secret = (await db.query("select value from private.app_secrets where name='feedback_claude'")).rows[0].value;
});
after(async () => { await db.close(); });

test('member, pending and anon cannot set, clear, see status or read keys', async () => {
  for (const who of ['member', 'pending']) {
    await as(who, async () => {
      assert.ok(await fails('select public.admin_api_key_set($1,$2)', ['anthropic_api_key', FAKE], /소유자·관리자/));
      assert.ok(await fails('select public.admin_api_key_clear($1)', ['anthropic_api_key']));
      assert.ok(await fails('select public.admin_api_key_status()'));
      assert.ok(await fails('select public.app_api_keys_for_job($1)', ['x'.repeat(64)], /FORBIDDEN/));
      assert.ok(await fails('select public.app_api_keys_for_job(null)'));
      assert.ok(await fails('select * from private.api_key_meta'));
      assert.ok(await fails('select * from vault.decrypted_secrets'));
    });
  }
  await as(null, async () => {
    assert.ok(await fails('select public.admin_api_key_status()'));
    assert.ok(await fails('select public.app_api_keys_for_job($1)', [secret]));
    assert.ok(await fails('select public.admin_api_key_set($1,$2)', ['anthropic_api_key', FAKE]));
  }, 'anon');
});

test('admin sets a key; status shows only last4/fingerprint; nothing returns the value except the server secret path', async () => {
  const saved = (await commitAs('admin', 'select public.admin_api_key_set($1,$2) as out', ['anthropic_api_key', '  ' + FAKE + ' '])).rows[0].out;
  assert.ok(!JSON.stringify(saved).includes(FAKE));
  await commitAs('host', 'select public.admin_api_key_set($1,$2)', ['github_repo', 'org/apfs-ir-calendar']);
  await as('admin', async () => {
    const status = (await db.query('select public.admin_api_key_status() as s')).rows[0].s;
    const text = JSON.stringify(status);
    assert.ok(!text.includes(FAKE) && !text.includes('k'.repeat(20)));
    const row = status.keys.find(item => item.name === 'anthropic_api_key');
    assert.equal(row.is_set, true); assert.equal(row.last4, 'Q9Z1'); assert.match(row.fingerprint, /^[0-9a-f]{12}$/);
    assert.equal(status.keys.find(item => item.name === 'github_repo').display, 'org/apfs-ir-calendar');
    assert.equal(status.keys.find(item => item.name === 'openai_api_key').is_set, false);
    assert.equal(status.events[0].action, 'set');
    // 관리자도 표·Vault를 직접 읽을 수 없다.
    assert.ok(await fails('select * from private.api_key_meta'));
    assert.ok(await fails('select * from vault.secrets'));
    assert.ok(await fails('select * from vault.decrypted_secrets'));
    assert.ok(await fails('select public.app_api_keys_for_job($1)', [secret.slice(0, 63) + '0']));
    // 형식·이름 검사
    assert.ok(await fails('select public.admin_api_key_set($1,$2)', ['anthropic_api_key', 'sk-openai-xxxxxxxxxxxxxxxxxxxxxxxxxxxx'], /sk-ant-/));
    assert.ok(await fails('select public.admin_api_key_set($1,$2)', ['service_role_key', FAKE], /지원하지 않는/));
    assert.ok(await fails('select public.admin_api_key_set($1,$2)', ['github_repo', 'not a repo']));
  });
  // 저장된 값은 Vault에 들어가 있고(공백 제거), 서버 비밀값으로만 꺼낼 수 있다.
  assert.equal((await db.query("select secret from vault.secrets where name='app_api_key:anthropic_api_key'")).rows[0].secret, FAKE);
  await as('member', async () => {
    const keys = (await db.query('select public.app_api_keys_for_job($1) as k', [secret])).rows[0].k;
    assert.equal(keys.anthropic_api_key, FAKE);
    await db.query('select public.app_api_key_report($1,$2,false,$3,false)', [secret, 'anthropic_api_key', 'invalid x-api-key ' + FAKE]);
    assert.ok(await fails('select public.app_api_key_report($1,$2,true,null,false)', ['bad'.repeat(20), 'anthropic_api_key']));
  });
});

test('replacing keeps one vault entry; report scrubs key text; clear removes it', async () => {
  const next = 'sk-ant-' + 'n'.repeat(40) + 'AB12';
  await commitAs('host', 'select public.admin_api_key_set($1,$2)', ['anthropic_api_key', next]);
  assert.equal((await db.query("select count(*)::int as n from vault.secrets where name='app_api_key:anthropic_api_key'")).rows[0].n, 1);
  await commitAs('member', 'select public.app_api_key_report($1,$2,false,$3,false)', [secret, 'anthropic_api_key', 'Claude API 오류(401) ' + next]);
  const meta = (await db.query("select last4, last_error from private.api_key_meta where name='anthropic_api_key'")).rows[0];
  assert.equal(meta.last4, 'AB12');
  assert.ok(!meta.last_error.includes(next) && meta.last_error.includes('401'));
  await commitAs('admin', 'select public.admin_api_key_clear($1)', ['anthropic_api_key']);
  assert.equal((await db.query("select count(*)::int as n from vault.secrets where name='app_api_key:anthropic_api_key'")).rows[0].n, 0);
  await as('admin', async () => {
    const status = (await db.query('select public.admin_api_key_status() as s')).rows[0].s;
    assert.equal(status.keys.find(item => item.name === 'anthropic_api_key').is_set, false);
    assert.ok(!JSON.stringify(status).includes(next));
  });
});
