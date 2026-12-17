import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 월간 보고서 발송 표·저장소·알림 권한을 빈 메모리 DB에서 확인한다. 실제 Supabase·메일에는 연결하지 않는다.
const db = new PGlite();
const id = n => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { host: id(1), admin: id(2), member: id(3) };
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
async function asCommit(name, fn) {
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A[name]]);
  try { const out = await fn(); await db.exec('commit;'); return out; } catch (error) { await db.exec('rollback;'); throw error; }
}
const kstToday = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
const prevMonth = () => { const d = new Date(kstToday() + 'T00:00:00Z'); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };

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
    grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated;
  `);
  let schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  schema = schema.replace('create extension if not exists pgcrypto;', '');
  await db.exec(schema);
  await db.exec(await readFile(new URL('../supabase/drafts/20261117_api_rls_hardening.sql', import.meta.url), 'utf8'));
  for (const [name, uid] of Object.entries(A)) await db.query("insert into auth.users(id,email) values ($1,$2)", [uid, name + '@synthetic.invalid']);
  await db.exec(`update public.profiles set role='host',approved=true where id='${A.host}';
    update public.profiles set role='admin',approved=true where id='${A.admin}';
    update public.profiles set approved=true where id='${A.member}';`);
  // 이전 마이그레이션 조각: 알림 표(예전 종류 제약 + 다른 마이그레이션이 더한 가상의 종류), 관리자 알림 함수
  await db.exec(`create table public.notifications(id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
      kind text not null, title text not null, body text not null default '', dedupe_key text not null, read_at timestamptz, created_at timestamptz not null default now(), unique(user_id, dedupe_key));
    alter table public.notifications add constraint notifications_kind_check check (kind = any (array['email_sent','outreach_due','some_new_kind']));
    insert into public.notifications(user_id, kind, title, dedupe_key) values ('${A.admin}', 'some_new_kind', 'x', 'x');
    create or replace function private.notify_admins(p_kind text, p_title text, p_body text, p_dedupe text) returns void language plpgsql security definer set search_path = pg_catalog, public, private as $fn$
    begin insert into public.notifications(user_id, kind, title, body, dedupe_key) select p.id, p_kind, left(p_title,120), left(coalesce(p_body,''),240), p_dedupe from public.profiles p
      where p.active and p.approved and p.role in ('host'::public.app_role,'admin'::public.app_role) on conflict (user_id, dedupe_key) do nothing; end $fn$;`);
  const sql = await readFile(new URL('../supabase/migrations/20261217170000_p1_monthly_report_mail.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql); // 다시 실행해도 안전
});
after(async () => { await db.close(); });

test('notification kinds keep existing ones and add monthly_report_due', async () => {
  const def = (await db.query("select pg_get_constraintdef(oid) d from pg_constraint where conname='notifications_kind_check'")).rows[0].d;
  for (const kind of ['monthly_report_due', 'some_new_kind', 'email_sent', 'account_rejoined', 'outreach_auto']) assert.match(def, new RegExp(`'${kind}'`));
});

test('settings: admins read and write, members see nothing and cannot write', async () => {
  await asCommit('admin', async () => {
    await db.query("insert into public.monthly_report_settings(id,to_emails,subject,body,due_day) values (1, array['a@synthetic.invalid'], 's', 'b', 5) on conflict (id) do update set to_emails=excluded.to_emails");
  });
  await as('host', async () => { assert.equal((await db.query('select to_emails from public.monthly_report_settings')).rows[0].to_emails[0], 'a@synthetic.invalid'); });
  await as('member', async () => {
    assert.equal((await db.query('select * from public.monthly_report_settings')).rows.length, 0);
    assert.equal((await db.query('update public.monthly_report_settings set due_day=6 where id=1 returning id')).rows.length, 0);
    assert.ok(await fails("insert into public.monthly_report_settings(id,due_day) values (1,7)"));
  });
  await db.exec('begin'); assert.ok(await fails("insert into public.monthly_report_settings(id) values (2)", [], /check/)); await db.exec('rollback');
});

test('mail history: admin-only, one pending per month, sent rows are frozen', async () => {
  await as('admin', async () => {
    const row = (await db.query("insert into public.monthly_report_mails(month,to_emails,subject,status,sent_by) values ('2026-11', array['a@synthetic.invalid'], 's', 'pending', $1) returning id", [A.admin])).rows[0];
    assert.ok(await fails("insert into public.monthly_report_mails(month,status,sent_by) values ('2026-11','pending',$1)", [A.admin], /duplicate|unique/));
    assert.ok(await fails("insert into public.monthly_report_mails(month,status,sent_by) values ('2026-13','pending',$1)", [A.admin], /check/));
    assert.ok(await fails("insert into public.monthly_report_mails(month,status,sent_by) values ('2026-10','sent',$1)", [A.admin], /row-level security/));
    assert.ok(await fails("insert into public.monthly_report_mails(month,status,sent_by) values ('2026-10','pending',$1)", [A.host], /row-level security/));
    await db.query("update public.monthly_report_mails set status='sent', provider_id='p', sent_at=now() where id=$1", [row.id]);
    assert.equal((await db.query("update public.monthly_report_mails set status='failed' where id=$1 returning id", [row.id])).rows.length, 0, '보낸 기록은 바꾸지 못한다');
    assert.ok(await fails("update public.monthly_report_mails set subject='x' where id=$1", [row.id], /permission/));
    assert.ok(await fails("delete from public.monthly_report_mails where id=$1", [row.id], /permission/));
  });
  await as('member', async () => {
    assert.ok(await fails("insert into public.monthly_report_mails(month,status,sent_by) values ('2026-11','pending',$1)", [A.member], /row-level security/));
    assert.equal((await db.query('select * from public.monthly_report_mails')).rows.length, 0);
  });
});

test('storage: only admins upload into a month folder and read', async () => {
  await as('admin', async () => {
    await db.query("insert into storage.objects(bucket_id,name) values ('monthly-report-files','2026-11/a__x.pdf')");
    assert.ok(await fails("insert into storage.objects(bucket_id,name) values ('monthly-report-files','misc/x.pdf')", [], /row-level security/));
    assert.equal((await db.query("select name from storage.objects where bucket_id='monthly-report-files'")).rows.length, 1);
  });
  await as('member', async () => {
    assert.ok(await fails("insert into storage.objects(bucket_id,name) values ('monthly-report-files','2026-11/b.pdf')", [], /row-level security/));
  });
  const bucket = (await db.query("select public, allowed_mime_types from storage.buckets where id='monthly-report-files'")).rows[0];
  assert.equal(bucket.public, false); assert.deepEqual(bucket.allowed_mime_types, ['application/pdf']);
});

test('reminder: admins get one notification when last month is unsent; none after it is sent; members cannot trigger', async () => {
  await db.exec("update public.monthly_report_settings set due_day=1 where id=1");
  const day = Number(kstToday().slice(8, 10));
  await as('member', async () => { assert.equal((await db.query('select public.monthly_report_reminders() n')).rows[0].n, 0); });
  assert.equal((await db.query('select public.monthly_report_reminders() n')).rows[0].n, day >= 6 ? 2 : 1);
  await db.query('select public.monthly_report_reminders()'); // 두 번째: 같은 알림을 또 만들지 않는다
  const notes = (await db.query("select user_id, dedupe_key from public.notifications where kind='monthly_report_due'")).rows;
  assert.equal(notes.length, (day >= 6 ? 2 : 1) * 2, '소유자·관리자 두 명');
  assert.ok(notes.every(row => row.user_id !== A.member));
  assert.ok(notes.some(row => row.dedupe_key === `monthly-report:${prevMonth()}:due`));
  await db.query("insert into public.monthly_report_mails(month,status,sent_at) values ($1,'sent',now())", [prevMonth()]);
  assert.equal((await db.query('select public.monthly_report_reminders() n')).rows[0].n, 0);
  await db.exec('begin; set local role anon;');
  try { assert.ok(await fails('select public.monthly_report_reminders()', [], /permission/)); } finally { await db.exec('rollback'); }
});
