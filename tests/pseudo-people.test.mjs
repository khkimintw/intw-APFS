import { loadPseudoDemo } from './fixtures/pseudoDemo.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// 브라우저 저장소 대신 메모리를 쓴다.
const store = new Map();
globalThis.window = {};
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const { pseudoRequest } = await import('../modules/pseudoApi.js');
const as = mode => ({ pseudoMode: mode });
// 가상 화면은 빈 상태로 시작한다. 이 테스트들은 예전 예시 데이터(팀·배정·회차)를 테스트 자료로 넣고 쓴다.
beforeEach(() => { store.clear(); loadPseudoDemo(store); });

test('me returns the seeded profile for each pseudo mode', () => {
  assert.equal(pseudoRequest(as('admin'), '/me').role, 'admin');
  assert.equal(pseudoRequest(as('user'), '/me').user_kind, 'consultant');
  assert.equal(pseudoRequest(as('manager'), '/me').can_manage_people, true);
});
test('people directory masks phone for plain members but not managers', () => {
  // 일반 컨설턴트는 다른 컨설턴트를 보지 않으므로(팀 경계) 내부 운영 계정으로 확인한다.
  const asUser = pseudoRequest(as('user'), '/people').find(p => p.id === 'p-hr');
  assert.equal(asUser.phone, null); assert.ok(asUser.masked.includes('phone'));
  const asManager = pseudoRequest(as('manager'), '/people').find(p => p.id === 'p-hr');
  assert.ok(asManager.phone);
  const own = pseudoRequest(as('user'), '/people').find(p => p.id === 'p-user');
  assert.ok(own.phone);
});
test('privacy settings change what members see', () => {
  pseudoRequest(as('admin'), '/privacy-settings', { method: 'PATCH', body: { phone: 'members' } });
  assert.ok(pseudoRequest(as('user'), '/people').find(p => p.id === 'p-hr').phone);
  assert.throws(() => pseudoRequest(as('user'), '/privacy-settings', { method: 'PATCH', body: { phone: 'admins' } }));
});
test('self edit cannot touch role and managers can edit others', () => {
  assert.throws(() => pseudoRequest(as('user'), '/me', { method: 'PATCH', body: { role: 'admin' } }));
  pseudoRequest(as('user'), '/me', { method: 'PATCH', body: { title: '책임 컨설턴트', expertise: 'AI, 투자' } });
  assert.equal(pseudoRequest(as('user'), '/me').title, '책임 컨설턴트');
  assert.deepEqual(pseudoRequest(as('user'), '/me').expertise, ['AI', '투자']);
  assert.throws(() => pseudoRequest(as('user'), '/people/p-other', { method: 'PATCH', body: { department: '기획실' } }));
  pseudoRequest(as('manager'), '/people/p-other', { method: 'PATCH', body: { department: '기획실' } });
  assert.equal(pseudoRequest(as('admin'), '/people').find(p => p.id === 'p-other').department, '기획실');
  assert.equal(pseudoRequest(as('admin'), '/people').find(p => p.id === 'p-other').role, 'user');
});
test('manager cannot edit the host', () => {
  assert.throws(() => pseudoRequest(as('manager'), '/people/p-owner', { method: 'PATCH', body: { title: 'x' } }));
});
test('mutations are logged and can be reverted', () => {
  const company = pseudoRequest(as('admin'), '/companies')[0];
  pseudoRequest(as('admin'), '/companies/' + company.id, { method: 'PATCH', body: { status: '완료' } });
  const log = pseudoRequest(as('admin'), '/activity');
  const entry = log.rows.find(r => r.table_name === 'companies' && r.row_id === company.id);
  assert.ok(entry); assert.deepEqual(entry.changed_keys, ['status']);
  pseudoRequest(as('admin'), `/activity/${entry.id}/revert`, { method: 'POST' });
  assert.equal(pseudoRequest(as('admin'), '/companies/' + company.id).status, company.status);
  assert.throws(() => pseudoRequest(as('user'), '/activity'));
});
test('feedback is stored and visible only to admins', () => {
  pseudoRequest(as('user'), '/feedback', { method: 'POST', body: { kind: 'idea', message: '좋아요' } });
  assert.equal(pseudoRequest(as('admin'), '/feedback').length, 1);
  assert.throws(() => pseudoRequest(as('user'), '/feedback'));
  assert.throws(() => pseudoRequest(as('user'), '/feedback', { method: 'POST', body: { message: '  ' } }));
});
