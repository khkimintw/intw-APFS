import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 안내 메일(AC/VC 명단·캠페인·발송 기록) 표의 권한을 빈 메모리 DB에서 확인한다. 실제 Supabase에는 연결하지 않는다.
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
  await db.exec(`create table if not exists public.ir_events(id uuid primary key default gen_random_uuid());`);
  const sql = await readFile(new URL('../supabase/migrations/20261214100000_p1_outreach_mail.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql); // 두 번 적용해도 안전해야 한다
});
after(async () => { await db.close(); });

test('관리자만 AC/VC 명단·캠페인·회신 상태를 다룬다', async () => {
  await db.exec('reset role');
  const ev = (await db.query('insert into public.ir_events default values returning id')).rows[0].id;
  const ids = await as('admin', async () => {
    const contact = (await db.query("insert into public.investor_contacts(org,name,email) values ('A벤처','홍길동','hong@a.kr') returning id")).rows[0].id;
    assert.ok(await fails("insert into public.investor_contacts(name,email) values ('중복','HONG@a.kr ')"), '같은 이메일은 한 번만');
    const campaign = (await db.query("insert into public.outreach_campaigns(ir_event_id,settings) values ($1,'{\"place\":\"x\"}') returning id", [ev])).rows[0].id;
    await db.query("insert into public.outreach_participants(campaign_id,contact_id,status) values ($1,$2,'applied')", [campaign, contact]);
    assert.ok(await fails("insert into public.outreach_participants(campaign_id,contact_id,status) values ($1,$2,'maybe')", [campaign, contact]));
    return { contact, campaign };
  });
  await db.exec('reset role');
  const contact = (await db.query("insert into public.investor_contacts(name,email) values ('김','k@b.kr') returning id")).rows[0].id;
  const campaign = (await db.query('insert into public.outreach_campaigns(ir_event_id) values ($1) returning id', [ev])).rows[0].id;
  await db.query("insert into public.outreach_participants(campaign_id,contact_id,status) values ($1,$2,'applied')", [campaign, contact]);
  await as('host', async () => {
    assert.equal((await db.query('select id from public.investor_contacts')).rows.length, 1);
    assert.equal((await db.query("update public.outreach_campaigns set settings='{}' where id=$1 returning id", [campaign])).rows.length, 1);
  });
  for (const who of ['consultant', 'client', 'other']) await as(who, async () => {
    assert.equal((await db.query('select id from public.investor_contacts')).rows.length, 0);
    assert.equal((await db.query('select id from public.outreach_campaigns')).rows.length, 0);
    assert.equal((await db.query('select id from public.outreach_participants')).rows.length, 0);
    assert.ok(await fails("insert into public.investor_contacts(name,email) values ('x','x@y.kr')"));
  });
  assert.ok(ids.contact);
});

test('발송 기록: 관리자 본인 이름으로만 남기고 결과만 바꾼다', async () => {
  await db.exec('reset role');
  const ev = (await db.query('insert into public.ir_events default values returning id')).rows[0].id;
  const campaign = (await db.query('insert into public.outreach_campaigns(ir_event_id) values ($1) returning id', [ev])).rows[0].id;
  const insert = "insert into public.outreach_messages(campaign_id,step,recipient,subject,body,actor_id,attachments) values ($1,'acvc_r1','a@b.kr','제목','본문',$2,'[{\"name\":\"poster.png\"}]') returning id";
  const row = await as('admin', async () => {
    const out = (await db.query(insert, [campaign, A.admin])).rows[0];
    assert.equal((await db.query("update public.outreach_messages set status='sent', sent_at=now() where id=$1 returning id", [out.id])).rows.length, 1);
    assert.ok(await fails("update public.outreach_messages set body='바꿈' where id=$1", [out.id]), '본문은 고칠 수 없다');
    assert.ok(await fails(insert, [campaign, A.host]), '다른 사람 이름으로 기록할 수 없다');
    return out;
  });
  assert.equal(row.id.length, 36);
  await db.exec('reset role');
  const pending = "insert into public.outreach_messages(campaign_id,step,contact_id,recipient,subject,body,actor_id) values ($1,'acvc_r1',$2,'a@b.kr','s','b',$3)";
  const who = (await db.query("insert into public.investor_contacts(name,email) values ('중복방지','dup@x.kr') returning id")).rows[0].id;
  await db.query(pending, [campaign, who, A.admin]);
  await db.exec('begin');
  assert.ok(await fails(pending, [campaign, who, A.admin], /duplicate|unique/i), '같은 사람·단계의 보내는 중 기록은 1건만');
  await db.exec('commit');
  await db.query("update public.outreach_messages set status='failed' where contact_id=$1", [who]);
  await db.query(pending, [campaign, who, A.admin]);
  await db.query('delete from public.outreach_messages where contact_id=$1', [who]);
  const kept = (await db.query(insert, [campaign, A.admin])).rows[0].id;
  await as('host', async () => {
    assert.equal((await db.query('select id from public.outreach_messages')).rows.length, 1);
    assert.equal((await db.query("update public.outreach_messages set status='failed' where id=$1 returning id", [kept])).rows.length, 0, '남이 만든 행은 바꾸지 못한다');
  });
  for (const who of ['consultant', 'client']) await as(who, async () => {
    assert.equal((await db.query('select id from public.outreach_messages')).rows.length, 0);
    assert.ok(await fails(insert, [campaign, A[who]]));
  });
  await db.exec('reset role');
  await db.query('delete from public.ir_events where id=$1', [ev]);
  assert.equal((await db.query('select id from public.outreach_messages where campaign_id=$1', [campaign])).rows.length, 0, '회차를 지우면 캠페인과 기록도 지운다');
  const bucket = (await db.query("select public, file_size_limit from storage.buckets where id='outreach-files'")).rows[0];
  assert.deepEqual(bucket, { public: false, file_size_limit: 15728640 });
});
