import test from 'node:test';
import assert from 'node:assert/strict';
import { stageAfterAssign, stageFromReports, stageAfterMonthly } from '../modules/stageFlow.js';

test('배정하면 배정 대기 → 진단 중, 이미 담당이 있었거나 다른 단계면 그대로', () => {
  assert.equal(stageAfterAssign({ status: '배정 대기' }, { status: '배정 대기', consultant_id: 'c1' }), '진단 중');
  assert.equal(stageAfterAssign({ status: '배정 대기', consultant_id: 'c0' }, { status: '배정 대기', consultant_id: 'c1' }), '배정 대기');
  assert.equal(stageAfterAssign({ status: '포기' }, { status: '포기', consultant_id: 'c1' }), '포기');
  assert.equal(stageAfterAssign({ status: '배정 대기', consultant_id: 'c1' }, { status: '배정 대기', consultant_id: null }), '배정 대기');
});
test('보고서로 단계 진행: 진단 → 컨설팅 중, 3회차 → 보고서 검수, 뒤로는 안 감', () => {
  assert.equal(stageFromReports('진단 중', [{ kind: 'diagnosis' }]), '컨설팅 중');
  assert.equal(stageFromReports('컨설팅 중', [{ kind: 'diagnosis' }, { kind: 'consulting', round_completed: 2 }]), '컨설팅 중');
  assert.equal(stageFromReports('컨설팅 중', [{ kind: 'consulting', round_completed: 3 }]), '보고서 검수');
  assert.equal(stageFromReports('진단 중', [{ kind: 'consulting', round_completed: 3 }]), '진단 중', '진단 보고서 없이 바로 검수로 가지 않음');
  assert.equal(stageFromReports('진단 중', [{ kind: 'diagnosis' }, { kind: 'consulting', round_completed: '3' }]), '보고서 검수');
  assert.equal(stageFromReports('완료', [{ kind: 'diagnosis' }]), '완료');
  assert.equal(stageFromReports('포기', [{ kind: 'diagnosis' }]), '포기');
  assert.equal(stageFromReports('진단 중', null), '진단 중');
});
test('월간 보고서: 보고서 검수만 완료로, 중간 점검은 그대로', () => {
  assert.equal(stageAfterMonthly('보고서 검수'), '완료');
  assert.equal(stageAfterMonthly('컨설팅 중'), '컨설팅 중');
});

import { hasRealRoster, stripRealRoster } from '../modules/pseudoRealRoster.js';
test('가상 데이터에서 실제 명단을 걷어내고 가상 예시·사람이 만든 기록은 남김', () => {
  const base = { realRoster: { at: 'x' }, consultants: [{ id: 'p-rc-1', name: 'Lee', is_head: true }, { id: 'mine', name: '내가 만든', head_id: 'p-rc-1' }],
    profiles: [{ id: 'p-rp-1' }], companies: [{ id: 'p-rco-1' }, { id: 'c-mine', consultant_id: 'p-rc-1' }], teamAssignments: [{ id: 'p-rca-1', company_id: 'p-rco-1' }, { id: 'a1', company_id: 'c-mine', consultant_id: 'p-rc-1' }], sessions: [{ id: 's1', company_id: 'p-rco-1' }] };
  assert.equal(hasRealRoster(base), true);
  const out = stripRealRoster(base);
  assert.equal(hasRealRoster(out), false);
  assert.ok(out.consultants.some(row => row.id === 'mine' && row.head_id === null));
  assert.ok(out.consultants.length > 1, '가상 예시 컨설턴트가 되살아남');
  assert.deepEqual(out.companies.find(row => row.id === 'c-mine').consultant_id, null);
  assert.equal(out.teamAssignments.length, 0);
  assert.equal(out.sessions.length, 0);
});

test('가상: 보고서 버전 삭제는 관리자만, 지우면 목록에서 빠짐', async () => {
  const store = new Map(); globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  globalThis.window = { setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };
  globalThis.document = { visibilityState: 'visible' };
  const { pseudoRequest } = await import('../modules/pseudoApi.js');
  const admin = { pseudoMode: 'admin' };
  const company = await pseudoRequest(admin, '/companies', { method: 'POST', body: { business_name: '삭제시험농장', status: '배정 대기' } });
  const row = await pseudoRequest(admin, `/companies/${company.id}/report-versions`, { method: 'POST', body: { kind: 'diagnosis', file_name: 'a.pdf', file_size: 10, storage_path: `${company.id}/diagnosis/x__a.pdf` } });
  await assert.rejects(async () => pseudoRequest({ pseudoMode: 'user' }, `/report-versions/${row.id}`, { method: 'DELETE' }), /관리자만/);
  await pseudoRequest(admin, `/report-versions/${row.id}`, { method: 'DELETE' });
  const left = await pseudoRequest(admin, `/companies/${company.id}/report-versions`);
  assert.equal(left.some(item => item.id === row.id), false);
});
