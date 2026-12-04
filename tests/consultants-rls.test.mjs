import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 컨설턴트 명단 마이그레이션을 빈 메모리 DB에 적용해 권한·트리거·되돌리기를 확인한다. 실제 Supabase에는 연결하지 않는다.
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
const mkSky = async () => (await db.query("insert into public.consultants(name,email,team,region,expertise,capacity) values ('김하늘','sky@example.com','컨설팅 1팀','{경기}','{스마트농업}',3) returning id")).rows[0].id;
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
  await db.exec(sql); // 두 번 적용해도 안전해야 한다
});
after(async () => { await db.close(); });

test('backfill creates a linked roster row for existing assignments', async () => {
  const rows = (await db.query("select c.name, c.profile_id, co.consultant_id from public.consultants c join public.companies co on co.consultant_id = c.id")).rows;
  assert.equal(rows.length, 2);
  assert.equal(rows.find(r => r.profile_id === A.other)?.profile_id, A.other);
  // 비활성 계정이 맡던 경영체도 마이그레이션이 멈추지 않고, 계정 연결(assigned)은 그대로 남는다
  const old = (await db.query("select consultant_id, assigned_consultant_id from public.companies where id=$1", [CO.four])).rows[0];
  assert.ok(old.consultant_id); assert.equal(old.assigned_consultant_id, A.legacy);
});

test('admins manage the roster; consultants read only their own row; clients read nothing', async () => {
  await as('admin', async () => {
    assert.ok(await fails("insert into public.consultants(name,email) values ('대문자','Sky@Example.com')"), '이메일은 소문자로 저장해야 한다');
    await db.query("insert into public.consultants(name,email,team,region,expertise,capacity) values ('김하늘','sky@example.com','컨설팅 1팀','{경기}','{스마트농업}',3)");
    await db.query("insert into public.consultants(name) values ('이름만')");
    assert.equal((await db.query('select * from public.consultants')).rows.length, 4);
    assert.ok(await fails("insert into public.consultants(name,email) values ('중복','sky@example.com')", [], /duplicate|unique/i));
  });
  await as('other', async () => { assert.equal((await db.query('select * from public.consultants')).rows.length, 1); });
  await as('client', async () => {
    assert.equal((await db.query('select * from public.consultants')).rows.length, 0);
    assert.ok(await fails("insert into public.consultants(name) values ('몰래')"));
  });
  await as('consultant', async () => { assert.equal((await db.query('select * from public.consultants')).rows.length, 0); });
  await as('other', async () => {
    const r = await db.query("update public.consultants set capacity=99 returning id");
    assert.equal(r.rows.length, 0);
  });
});

test('assigning by consultant_id syncs assigned_consultant_id (linked and unlinked)', async () => {
  await as('admin', async () => {
    const sky = await mkSky();
    await db.query('update public.companies set consultant_id=$1 where id=$2', [sky, CO.two]);
    let c = (await db.query('select consultant_id, assigned_consultant_id from public.companies where id=$1', [CO.two])).rows[0];
    assert.equal(c.consultant_id, sky); assert.equal(c.assigned_consultant_id, null);
    const linked = (await db.query("select id from public.consultants where profile_id=$1", [A.other])).rows[0].id;
    await db.query('update public.companies set consultant_id=$1 where id=$2', [linked, CO.three]);
    c = (await db.query('select assigned_consultant_id from public.companies where id=$1', [CO.three])).rows[0];
    assert.equal(c.assigned_consultant_id, A.other);
    await db.query('update public.companies set consultant_id=null where id=$1', [CO.three]);
    c = (await db.query('select assigned_consultant_id from public.companies where id=$1', [CO.three])).rows[0];
    assert.equal(c.assigned_consultant_id, null);
  });
});

test('legacy assigned_consultant_id writes keep consultant_id in sync', async () => {
  await as('admin', async () => {
    await db.query('update public.companies set assigned_consultant_id=null where id=$1', [CO.one]);
    assert.equal((await db.query('select consultant_id from public.companies where id=$1', [CO.one])).rows[0].consultant_id, null);
    await db.query('update public.companies set assigned_consultant_id=$1 where id=$2', [A.other, CO.one]);
    const linked = (await db.query("select id from public.consultants where profile_id=$1", [A.other])).rows[0].id;
    assert.equal((await db.query('select consultant_id from public.companies where id=$1', [CO.one])).rows[0].consultant_id, linked);
  });
});

test('inactive roster rows cannot receive new assignments', async () => {
  await as('admin', async () => {
    const r = await db.query("insert into public.consultants(name,active) values ('쉬는 분', false) returning id");
    assert.ok(await fails('update public.companies set consultant_id=$1 where id=$2', [r.rows[0].id, CO.two], /비활성/));
  });
});

test('linking an account moves the assignments; unlinking clears them without losing consultant_id', async () => {
  await as('admin', async () => {
    const sky = await mkSky();
    await db.query('update public.companies set consultant_id=$1 where id=$2', [sky, CO.two]);
    await peek("update public.profiles set approved=true, active=true, role='user', user_kind='consultant' where id=$1", [A.consultant]);
    await db.query('update public.consultants set profile_id=$1 where id=$2', [A.consultant, sky]);
    let c = (await db.query('select consultant_id, assigned_consultant_id from public.companies where id=$1', [CO.two])).rows[0];
    assert.equal(c.assigned_consultant_id, A.consultant); assert.equal(c.consultant_id, sky);
    await db.query('update public.consultants set profile_id=null where id=$1', [sky]);
    c = (await db.query('select consultant_id, assigned_consultant_id from public.companies where id=$1', [CO.two])).rows[0];
    assert.equal(c.assigned_consultant_id, null); assert.equal(c.consultant_id, sky);
  });
});

test('linking requires an approved active consultant account', async () => {
  await as('admin', async () => {
    const r = await db.query("insert into public.consultants(name) values ('연결 시험') returning id");
    assert.ok(await fails('update public.consultants set profile_id=$1 where id=$2', [A.client, r.rows[0].id], /컨설턴트 계정/));
  });
});

test('approving a consultant account whose email is on the roster links it automatically', async () => {
  await as('admin', async () => {
    await db.query("insert into public.consultants(name,email) values ('자동 연결','client@synthetic.invalid')");
    await peek("update public.profiles set user_kind='consultant', approved=true, active=true where id=$1", [A.client]);
    const row = (await db.query("select profile_id from public.consultants where name='자동 연결'")).rows[0];
    assert.equal(row.profile_id, A.client);
  });
});

test('deleting a consultant unassigns companies; activity is logged and revertable', async () => {
  // 시작 상태는 트랜잭션 밖에서 확정해 두고(되돌리기는 같은 트랜잭션의 기록 전체를 되돌리므로) 삭제만 시험한다.
  const sky = (await db.query("insert into public.consultants(name) values ('삭제 시험') returning id")).rows[0].id;
  await db.query('update public.companies set consultant_id=$1 where id=$2', [sky, CO.two]);
  try {
    await as('host', async () => {
      await db.query('delete from public.consultants where id=$1', [sky]);
      assert.equal((await db.query('select consultant_id from public.companies where id=$1', [CO.two])).rows[0].consultant_id, null);
      const log = (await db.query("select id from public.activity_log where table_name='consultants' and action='DELETE' and row_id=$1", [sky])).rows[0];
      assert.ok(log, '삭제가 기록돼야 한다');
      await db.query('select public.revert_activity($1)', [log.id]);
      assert.equal((await db.query("select count(*)::int n from public.consultants where id=$1", [sky])).rows[0].n, 1);
      assert.equal((await db.query('select consultant_id from public.companies where id=$1', [CO.two])).rows[0].consultant_id, sky);
    });
  } finally {
    await db.query('update public.companies set consultant_id=null where id=$1', [CO.two]);
    await db.query('delete from public.consultants where id=$1', [sky]);
  }
});

test('non-admins cannot set the roster assignment', async () => {
  const mine = (await db.query("select id from public.consultants where profile_id=$1", [A.other])).rows[0].id;
  await as('other', async () => {
    let changed = 0;
    try { changed = (await db.query('update public.companies set consultant_id=null where id=$1 returning id', [CO.one])).rows.length; await db.query('select 1'); } catch { changed = 0; }
    assert.equal(changed === 0 || (await peek('select consultant_id from public.companies where id=$1', [CO.one])).rows[0].consultant_id === mine, true);
  });
  await as('client', async () => { assert.ok(await fails("insert into public.consultants(name) values ('x')")); });
});
