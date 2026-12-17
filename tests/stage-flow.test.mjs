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
