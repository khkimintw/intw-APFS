import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blankFieldKeys, phoneDraft, phoneChanges, filledFieldKeys, phoneConsultState, awaitingConsultant, isSelfConsultant, callLogInput, selfConsultantInput, kpiCounts } from '../modules/phoneConsult.js';
import { needsAssignment } from '../modules/team.js';
import { filterCompanies } from '../modules/companyFilters.js';
import { unscheduledCompanies } from '../modules/consultantSchedule.js';
import { settlementTargets } from '../modules/settlementPeriods.js';
import { dashboardRows } from '../modules/operationsDashboard.js';

const company = { id: 'c1', business_name: '들녘', representative_name: '김들녘', representative_phone: '***-****-5678', contact_name: '', theme: '스마트팜', revenue: null };

test('빈칸 찾기·입력 초깃값: 가려진 연락처는 빈칸이 아니고 입력 칸은 비워 둔다', () => {
  const blanks = blankFieldKeys(company);
  assert.ok(!blanks.includes('contact_name') && blanks.includes('revenue'));
  assert.ok(!blanks.includes('representative_phone') && !blanks.includes('theme'));
  const draft = phoneDraft(company);
  assert.equal(draft.representative_phone, '');
  assert.equal(draft.theme, '스마트팜');
});

test('바뀐 항목만 보내고, 새로 채운 빈칸을 따로 센다', () => {
  const draft = { ...phoneDraft(company), contact_name: ' 이담당 ', representative_phone: '', revenue: '3억', theme: '' };
  const changes = phoneChanges(company, draft);
  assert.deepEqual(changes, { contact_name: '이담당', revenue: '3억', theme: null });
  assert.deepEqual(filledFieldKeys(company, changes).sort(), ['contact_name', 'revenue']);
  assert.deepEqual(phoneChanges(company, phoneDraft(company)), {});
  assert.equal(phoneChanges(company, { ...phoneDraft(company), representative_phone: '010-1111-2222' }).representative_phone, '010-1111-2222');
});

test('유선상담 상태: 완료 시각, 예전 엑셀 기록, 미진행', () => {
  assert.deepEqual(phoneConsultState({ phone_consult_done_at: '2026-12-17T01:00:00Z' }), { done: true, at: '2026-12-17T01:00:00Z', legacy: false });
  assert.equal(phoneConsultState({ source_payload: { '초기 사전 진단(유선 상담)': '완료' } }).legacy, true);
  assert.equal(phoneConsultState({ source_payload: { '초기 사전 진단(유선 상담)': '미진행' } }).done, false);
  assert.equal(phoneConsultState({}).done, false);
});

test('이력·자체 컨설턴트 입력 정리', () => {
  assert.deepEqual(callLogInput({ note: ' 통화함 ', filled_fields: ['revenue', 'revenue', 'hack'], mark_done: true }), { note: '통화함', filled_fields: ['revenue'], mark_done: true });
  assert.deepEqual(callLogInput({}), { note: null, filled_fields: [], mark_done: false });
  assert.throws(() => callLogInput(null));
  assert.deepEqual(selfConsultantInput({ self_consultant: true, self_consultant_note: '' }), { self_consultant: true, self_consultant_note: null });
  assert.throws(() => selfConsultantInput({ self_consultant: 'yes' }));
});

test('자체 컨설턴트: 미배정·배정 대상·일정 미정·정산에서 빠진다', () => {
  const self = { id: 's1', business_name: '자체', status: '배정 대기', self_consultant: true, consultant_id: null };
  const open = { id: 'o1', business_name: '미배정', status: '배정 대기', consultant_id: null };
  assert.equal(isSelfConsultant(self), true);
  assert.equal(awaitingConsultant(self), false);
  assert.equal(awaitingConsultant(open), true);
  assert.equal(needsAssignment(self, null), false);
  assert.equal(needsAssignment(open, null), true);
  assert.deepEqual(filterCompanies([self, open], { consultant: 'none' }).map(c => c.id), ['o1']);
  assert.deepEqual(filterCompanies([self, open], { consultant: 'self' }).map(c => c.id), ['s1']);
  assert.deepEqual(unscheduledCompanies({ companies: [self, open], sessions: [], today: '2026-12-17' }).map(item => item.company.id), ['o1']);
  const withConsultant = { ...self, consultant_id: 'k1' };
  const rows = settlementTargets({ companies: [withConsultant], sessions: [{ id: 'x', company_id: 's1', kind: 'diagnosis', scheduled_on: '2026-11-02' }], period: { id: null, year: 2026, quarter: 4 } });
  assert.equal(rows.length, 0);
  const tasks = dashboardRows([self, open], [], { emails: [], irFiles: {}, aiRuns: [] }, '2026-12-17');
  assert.ok(!tasks.find(row => row.company.id === 's1').tasks.includes('unassigned'));
  assert.ok(tasks.find(row => row.company.id === 'o1').tasks.includes('unassigned'));
});

test('유선상담 필터', () => {
  const done = { id: 'd', business_name: 'a', phone_consult_done_at: '2026-12-17T00:00:00Z' }, todo = { id: 't', business_name: 'b' };
  assert.deepEqual(filterCompanies([done, todo], { phone: 'done' }).map(c => c.id), ['d']);
  assert.deepEqual(filterCompanies([done, todo], { phone: 'todo' }).map(c => c.id), ['t']);
  assert.equal(filterCompanies([done, todo], { phone: '전체' }).length, 2);
});

test('KPI: 자체 컨설턴트는 1곳 1건, 그 경영체의 회차는 중복으로 세지 않는다', () => {
  const eligible = new Map([['a', { id: 'a' }], ['s', { id: 's', self_consultant: true }], ['s2', { id: 's2', self_consultant: true }]]);
  const sessions = [
    { company_id: 'a', kind: 'consulting', report_status: '제출 완료' },
    { company_id: 'a', kind: 'diagnosis', report_status: '제출 완료' },
    { company_id: 's', kind: 'consulting', report_status: '제출 완료' },
    { company_id: 'x', kind: 'consulting', report_status: '제출 완료' },
  ];
  const kpi = kpiCounts(eligible, sessions);
  assert.equal(kpi.consulting.length, 1);
  assert.equal(kpi.diagnosis.length, 1);
  assert.equal(kpi.self, 2);
});

test('마이그레이션: 새 열 권한과 이력 RLS(관리자만)', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261217110000_p1_phone_consult_self_consultant.sql', import.meta.url), 'utf8');
  assert.match(sql, /grant select \(phone_consult_done_at, phone_consult_by, self_consultant, self_consultant_note, revenue, ir_hope_period, diagnosis_need\)/);
  assert.match(sql, /grant update \(phone_consult_done_at/);
  assert.match(sql, /create table if not exists public\.company_call_logs/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on public\.company_call_logs from public, anon, authenticated/);
  assert.doesNotMatch(sql, /\bdrop table\b|\bdrop column\b|\btruncate\b|\bdelete from\b/i);
});
