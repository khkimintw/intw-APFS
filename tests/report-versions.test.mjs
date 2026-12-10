import test from 'node:test';
import assert from 'node:assert/strict';
import { groupByBusiness, otherYearRecords, companyReportState, buildReportRows, validateVersionInput, statusText } from '../modules/reportVersions.js';

const C = (id, brn, year, extra = {}) => ({ id, business_name: id, business_registration_number: brn, program_year: year, status: '컨설팅 진행', ...extra });
const today = '2026-12-10';
test('같은 사업자번호는 가장 최근 연도로 묶고 빈 번호는 묶지 않는다', () => {
  const list = [C('a25', '481-86-02986', 2025), C('a26', '4818602986', 2026), C('x', '', 2026), C('y', '', 2026), C('z', '220-86-35145', 2026)];
  const groups = groupByBusiness(list);
  assert.equal(groups.length, 4);
  const g = groups.find(item => item.key === '4818602986');
  assert.equal(g.latest.id, 'a26'); assert.deepEqual(g.earlier.map(c => c.id), ['a25']);
  assert.equal(otherYearRecords(list[1], list)[0].id, 'a25'); assert.deepEqual(otherYearRecords(list[2], list), []);
});
test('누락: 진단 없음, 방문 끝난 회차가 보고서 회차보다 큼', () => {
  const company = C('c', '123-45-67890', 2026);
  const visit = (round, kind = 'consulting') => ({ company_id: 'c', kind, round_number: round, scheduled_on: '2026-11-01' });
  let s = companyReportState({ company, sessions: [visit(1)], versions: [], today });
  assert.deepEqual(s.missing, ['진단 보고서', '컨설팅 보고서']);
  const v = [{ company_id: 'c', kind: 'diagnosis', created_at: '2026-10-01' }, { company_id: 'c', kind: 'consulting', round_completed: 1, created_at: '2026-11-05' }];
  s = companyReportState({ company, sessions: [visit(1)], versions: v, today });
  assert.deepEqual(s.missing, []); assert.equal(s.tone, 'ok');
  s = companyReportState({ company, sessions: [visit(1), visit(2)], versions: v, today });
  assert.deepEqual(s.missing, ['컨설팅 보고서(2차 이후)']); assert.match(statusText(s), /누락 있음/);
});
test('진행 전 기업은 누락이 아니다, 예전 회차 파일은 이력으로 인정', () => {
  const idle = C('i', '', 2026, { status: '진단 대기' });
  assert.equal(companyReportState({ company: idle, sessions: [], versions: [], today }).tone, 'idle');
  const company = C('c', '', 2026);
  const legacy = [{ company_id: 'c', kind: 'diagnosis', round_number: 1, report_status: '제출 완료' }, { company_id: 'c', kind: 'consulting', round_number: 2, report_status: '제출 완료', scheduled_on: '2026-11-01' }];
  const s = companyReportState({ company, sessions: legacy, versions: [], today });
  assert.equal(s.consultingRound, 2); assert.deepEqual(s.missing, []);
});
test('보고 현황은 사업체당 한 줄, 누락도 한 번만 센다', () => {
  const list = [C('o', '481-86-02986', 2025), C('n', '481-86-02986', 2026)];
  const sessions = [{ company_id: 'o', kind: 'consulting', round_number: 1, scheduled_on: '2025-08-01' }, { company_id: 'n', kind: 'consulting', round_number: 1, scheduled_on: '2026-08-01' }];
  const rows = buildReportRows({ companies: list, sessions, versions: [], today });
  assert.equal(rows.length, 1); assert.equal(rows[0].company.id, 'n'); assert.equal(rows[0].earlier.length, 1);
});
test('버전 입력 검증', () => {
  const ok = { kind: 'consulting', round_completed: 2, storage_path: 'cid/abc__r.pdf', file_name: 'r.pdf' };
  assert.equal(validateVersionInput(ok, 'cid'), '');
  assert.match(validateVersionInput({ ...ok, round_completed: 0 }, 'cid'), /차/);
  assert.match(validateVersionInput({ ...ok, storage_path: 'other/x' }, 'cid'), /저장 위치/);
  assert.equal(validateVersionInput({ kind: 'diagnosis', storage_path: 'cid/x__a.pdf', file_name: 'a.pdf' }, 'cid'), '');
});
