import { loadPseudoDemo } from './fixtures/pseudoDemo.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.window = {};
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const { pseudoRequest } = await import('../modules/pseudoApi.js');
const admin = { pseudoMode: 'admin' }, user = { pseudoMode: 'user' }, manager = { pseudoMode: 'manager' };
// 가상 화면은 빈 상태로 시작한다. 이 테스트들은 예전 예시 데이터(팀·배정·회차)를 테스트 자료로 넣고 쓴다.
beforeEach(() => { store.clear(); loadPseudoDemo(store); });

test('seed roster has linked and unlinked consultants with workload', () => {
  const rows = pseudoRequest(admin, '/consultants');
  assert.ok(rows.length >= 5);
  assert.ok(rows.some(r => r.profile_id) && rows.some(r => !r.profile_id));
  assert.ok(rows.find(r => r.id === 'p-con-1').load > 0);
  const companies = pseudoRequest(admin, '/companies');
  assert.ok(companies.filter(c => c.assigned_consultant_id === 'p-user').every(c => c.consultant_id === 'p-con-1'));
});
test('only admins see the whole roster; consultants see their own row; managers none', () => {
  assert.deepEqual(pseudoRequest(user, '/consultants').map(r => r.id), ['p-con-1']);
  assert.equal(pseudoRequest(manager, '/consultants').length, 0);
  assert.throws(() => pseudoRequest(user, '/consultants', { method: 'POST', body: { name: 'x' } }));
});
test('create, edit, duplicate email, delete with unassign confirmation', () => {
  const row = pseudoRequest(admin, '/consultants', { method: 'POST', body: { name: '새 사람', email: 'New@A.kr', region: '경기,서울' } });
  assert.equal(row.email, 'new@a.kr'); assert.deepEqual(row.region, ['경기', '서울']);
  assert.throws(() => pseudoRequest(admin, '/consultants', { method: 'POST', body: { name: '또', email: 'new@a.kr' } }), /이미/);
  pseudoRequest(admin, '/consultants/' + row.id, { method: 'PATCH', body: { capacity: 4 } });
  const target = pseudoRequest(admin, '/companies').find(c => !c.consultant_id && c.status !== '포기');
  pseudoRequest(admin, '/companies/' + target.id, { method: 'PATCH', body: { consultant_id: row.id } });
  assert.equal(pseudoRequest(admin, '/companies/' + target.id).consultant_id, row.id);
  assert.throws(() => pseudoRequest(admin, '/consultants/' + row.id, { method: 'DELETE' }), /담당 경영체가 1곳/);
  const done = pseudoRequest(admin, '/consultants/' + row.id + '?unassign=1', { method: 'DELETE' });
  assert.equal(done.unassigned, 1);
  assert.equal(pseudoRequest(admin, '/companies/' + target.id).consultant_id, null);
});
test('assigning to a linked consultant keeps assigned_consultant_id in sync; legacy writes sync back', () => {
  const target = pseudoRequest(admin, '/companies').find(c => !c.consultant_id && c.status !== '포기');
  pseudoRequest(admin, '/companies/' + target.id, { method: 'PATCH', body: { consultant_id: 'p-con-2' } });
  assert.equal(pseudoRequest(admin, '/companies/' + target.id).assigned_consultant_id, 'p-other');
  pseudoRequest(admin, '/companies/' + target.id, { method: 'PATCH', body: { assigned_consultant_id: 'p-user' } });
  assert.equal(pseudoRequest(admin, '/companies/' + target.id).consultant_id, 'p-con-1');
  pseudoRequest(admin, '/companies/' + target.id, { method: 'PATCH', body: { consultant_id: null } });
  assert.equal(pseudoRequest(admin, '/companies/' + target.id).assigned_consultant_id, null);
});
test('inactive consultants cannot be assigned; link rules', () => {
  pseudoRequest(admin, '/consultants/p-con-5', { method: 'PATCH', body: { active: false } });
  const target = pseudoRequest(admin, '/companies').find(c => !c.consultant_id && c.status !== '포기');
  assert.throws(() => pseudoRequest(admin, '/companies/' + target.id, { method: 'PATCH', body: { consultant_id: 'p-con-5' } }), /비활성/);
  assert.throws(() => pseudoRequest(admin, '/consultants/p-con-4', { method: 'PATCH', body: { profile_id: 'p-client1' } }), /컨설턴트 계정/);
  assert.throws(() => pseudoRequest(admin, '/consultants/p-con-4', { method: 'PATCH', body: { profile_id: 'p-user' } }), /이미 다른/);
  const linked = pseudoRequest(admin, '/consultants/p-con-4', { method: 'PATCH', body: { profile_id: 'p-c4' } });
  assert.equal(linked.account.display_name, '가상 컨설턴트 바람');
});
test('import skips duplicates and bad rows; recommend returns top 3 and a plan', () => {
  const res = pseudoRequest(admin, '/consultants/import', { method: 'POST', body: { rows: [{ name: '가' , email: 'ga@a.kr' }, { name: '나', email: 'ga@a.kr' }, { team: 'x' }] } });
  assert.deepEqual(res, { inserted: 1, duplicate: 1, invalid: 1 });
  const target = pseudoRequest(admin, '/companies').find(c => !c.consultant_id && c.status !== '포기');
  const top = pseudoRequest(admin, '/consultants/recommend?company=' + target.id);
  assert.ok(top.length <= 3 && top.length > 0 && top[0].text);
  const plan = pseudoRequest(admin, '/consultants/recommend');
  assert.ok(plan.length > 0 && plan.every(p => p.company_id));
});
test('consultant deletions and edits appear in the activity log and can be reverted', () => {
  pseudoRequest(admin, '/consultants/p-con-5', { method: 'DELETE' });
  const entry = pseudoRequest(admin, '/activity').rows.find(a => a.table_name === 'consultants' && a.action === 'DELETE');
  assert.ok(entry);
  pseudoRequest(admin, '/activity/' + entry.id + '/revert', { method: 'POST' });
  assert.ok(pseudoRequest(admin, '/consultants').some(r => r.id === 'p-con-5'));
});
