import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// 가상 화면 공유 저장소(pseudo_records·pseudo_backups) 권한과 올리기·되돌리기·복원을 빈 메모리 DB에서 확인한다. 실제 Supabase에는 연결하지 않는다.
const db = new PGlite();
const id = n => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { host: id(1), admin: id(2), consultant: id(3), other: id(4) };
async function fails(sql, params) {
  await db.exec('savepoint s');
  try { await db.query(sql, params); } catch { await db.exec('rollback to s'); return true; }
  await db.exec('rollback to s'); return false;
}
async function as(name, fn) {
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [A[name]]);
  try { const out = await fn(); await db.exec('commit;'); return out; } catch (error) { await db.exec('rollback;'); throw error; }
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
  for (const [name, uid] of Object.entries(A)) await db.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{}'::jsonb)", [uid, name + '@synthetic.invalid']);
  await db.exec(`update public.profiles set role='host',approved=true where id='${A.host}';
    update public.profiles set role='admin',approved=true where id='${A.admin}';
    update public.profiles set approved=true,user_kind='consultant' where id='${A.consultant}';`);
  const sql = await readFile(new URL('../supabase/migrations/20261217190000_p1_pseudo_shared_store.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql); // 두 번 적용해도 안전
  await db.exec('reset role');
});
after(async () => { await db.close(); });

const rows = list => JSON.stringify(list);

test('관리자끼리 같은 가상 기록을 본다 · 다른 사람은 못 본다', async () => {
  // 관리자(권은서 역할)가 AC/VC 한 명을 추가하면 소유자(박시하 역할)도 본다
  await as('admin', () => db.query('select public.pseudo_sync_apply($1::jsonb)', [rows([{ collection: 'investorContacts', id: 'p-inv-x', data: { id: 'p-inv-x', name: '테스트', email: 'staff@intw.co.kr' } }])]));
  const seen = await as('host', () => db.query("select data->>'name' as name, updated_by from public.pseudo_records where collection='investorContacts'"));
  assert.equal(seen.rows[0].name, '테스트');
  assert.equal(seen.rows[0].updated_by, A.admin);
  for (const who of ['consultant', 'other']) {
    assert.equal((await as(who, () => db.query('select * from public.pseudo_records'))).rows.length, 0);
    await assert.rejects(as(who, () => db.query('select public.pseudo_sync_apply($1::jsonb)', [rows([{ collection: 'companies', id: 'x', data: {} }])])));
    await assert.rejects(as(who, () => db.query("insert into public.pseudo_records(collection,id,data) values ('companies','y','{}')")));
  }
});

test('고칠 때마다 순번이 올라가고, 바꿀 수 있는 칸은 값·지움 표시뿐', async () => {
  const before = (await as('admin', () => db.query("select version from public.pseudo_records where id='p-inv-x'"))).rows[0].version;
  await as('host', () => db.query('select public.pseudo_sync_apply($1::jsonb)', [rows([{ collection: 'investorContacts', id: 'p-inv-x', data: { id: 'p-inv-x', name: '고침' } }])]));
  const after = (await as('admin', () => db.query("select version, updated_by, data->>'name' as name from public.pseudo_records where id='p-inv-x'"))).rows[0];
  assert.ok(BigInt(after.version) > BigInt(before)); assert.equal(after.updated_by, A.host); assert.equal(after.name, '고침');
  await as('admin', async () => {
    assert.ok(await fails("update public.pseudo_records set version=1 where id='p-inv-x'"));
    assert.ok(await fails("update public.pseudo_records set collection='x' where id='p-inv-x'"));
    assert.ok(await fails("insert into public.pseudo_records(collection,id,data) values ('bad name!','z','{}')"));
  });
});

test('예시로 되돌리기는 백업 뒤 지움 표시, 백업으로 복원', async () => {
  await as('admin', () => db.query('select public.pseudo_sync_apply($1::jsonb)', [rows([{ collection: 'companies', id: 'p-company-mine', data: { id: 'p-company-mine' } }])]));
  const reset = (await as('host', () => db.query('select public.pseudo_sync_reset($1::jsonb, $2) as out', [rows([{ collection: 'companies', id: 'p-company-1', data: { id: 'p-company-1' } }]), '예시로 되돌리기']))).rows[0].out;
  assert.ok(reset.backup_id);
  const live = (await as('admin', () => db.query('select collection, id from public.pseudo_records where not deleted order by id'))).rows.map(row => row.id);
  assert.deepEqual(live, ['p-company-1']);
  const backup = (await as('admin', () => db.query('select record_count from public.pseudo_backups where id=$1', [reset.backup_id]))).rows[0];
  assert.equal(backup.record_count, 2);
  // 되돌리기 취소
  const restored = (await as('admin', () => db.query('select public.pseudo_sync_restore($1) as out', [reset.backup_id]))).rows[0].out;
  assert.equal(restored.restored, 2);
  const back = (await as('admin', () => db.query('select id from public.pseudo_records where not deleted order by id'))).rows.map(row => row.id);
  assert.deepEqual(back, ['p-company-mine', 'p-inv-x']);
  // 다른 사람은 되돌리기·복원 못 함
  await assert.rejects(as('consultant', () => db.query('select public.pseudo_sync_reset($1::jsonb, $2)', ['[]', 'x'])));
  await assert.rejects(as('other', () => db.query('select public.pseudo_sync_restore($1)', [reset.backup_id])));
  assert.equal((await as('consultant', () => db.query('select * from public.pseudo_backups'))).rows.length, 0);
});
