import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 연락처 보기 마이그레이션을 빈 메모리 DB에 적용해 권한과 열람 기록을 확인한다. 실제 Supabase에는 연결하지 않는다.
const db = new PGlite();
const id = n => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { host: id(1), admin: id(2), consultant: id(3), other: id(4), client: id(5) };
const CO = { mine: id(101), theirs: id(102) };
async function as(name, fn) {
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A[name]]);
  try { return await fn(); } finally { await db.exec('rollback;'); }
}
const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');

before(async () => {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as $q$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $q$;
    grant usage on schema auth to authenticated,anon;
    grant execute on function auth.uid() to authenticated,anon;
  `);
  let schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  schema = schema.replace('create extension if not exists pgcrypto;', '');
  await db.exec(schema);
  await db.exec(await readFile(new URL('../supabase/drafts/20261117_api_rls_hardening.sql', import.meta.url), 'utf8'));
  for (const [name, uid] of Object.entries(A)) await db.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{}'::jsonb)", [uid, name + '@synthetic.invalid']);
  await db.exec(`update public.profiles set role='host',approved=true where id='${A.host}';
    update public.profiles set role='admin',approved=true where id='${A.admin}';
    update public.profiles set approved=true,user_kind='consultant' where id in ('${A.consultant}','${A.other}');
    update public.profiles set approved=true,user_kind='client' where id='${A.client}';`);
  await db.exec(await migration('20261118064822_p1_private_notes_import_tracking.sql'));
  await db.exec(`alter table public.company_admin_private add column if not exists representative_name text, add column if not exists representative_phone text,
    add column if not exists contact_name text, add column if not exists contact_phone text;`);
  await db.exec(`insert into public.companies(id,business_name,assigned_consultant_id,representative_name,representative_phone) values
    ('${CO.mine}','담당 기업','${A.consultant}','원본대표','010-9999-0000'), ('${CO.theirs}','다른 기업','${A.other}',null,null);
    insert into public.company_admin_private(company_id,representative_phone,contact_name,contact_phone) values ('${CO.mine}','010-1111-2222','담당자','010-3333-4444');`);
  const sql = await migration('20261212092000_p1_company_contact_reveals.sql');
  await db.exec(sql);
  await db.exec(sql); // 두 번 적용해도 안전해야 한다
});
after(async () => { await db.close(); });

test('admin reveals both numbers and the reveal is logged with actor and time', async () => {
  await as('admin', async () => {
    const row = (await db.query('select * from public.reveal_company_contacts($1)', [CO.mine])).rows[0];
    assert.equal(row.representative_name, '원본대표');
    assert.equal(row.representative_phone, '010-1111-2222');
    assert.equal(row.contact_phone, '010-3333-4444');
    assert.ok(row.revealed_at);
    const log = (await db.query('select actor_id, company_id from public.company_contact_reveals')).rows;
    assert.deepEqual(log.map(item => [item.actor_id, item.company_id]), [[A.admin, CO.mine]]);
  });
});

test('consultant reveals only assigned companies and cannot read the log', async () => {
  await as('consultant', async () => {
    const row = (await db.query('select * from public.reveal_company_contacts($1)', [CO.mine])).rows[0];
    assert.equal(row.contact_name, '담당자');
    assert.equal((await db.query('select id from public.company_contact_reveals')).rows.length, 0);
  });
  await as('consultant', async () => {
    await assert.rejects(db.query('select * from public.reveal_company_contacts($1)', [CO.theirs]), /권한/);
  });
});

test('clients and direct writes are blocked', async () => {
  await as('client', async () => {
    await assert.rejects(db.query('select * from public.reveal_company_contacts($1)', [CO.mine]), /권한/);
  });
  await as('admin', async () => {
    await assert.rejects(db.query('insert into public.company_contact_reveals(company_id,actor_id) values ($1,$2)', [CO.mine, A.admin]), /permission denied/i);
  });
});
