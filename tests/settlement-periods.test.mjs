import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { defaultDueOn, dueState, findPeriod, pendingReminders, quarterBounds, quarterOfDay, settlementTargets, validDueOn, withDefaultPeriods } from '../modules/settlementPeriods.js';

test('분기 경계와 기본 마감일(분기 마지막 날)', () => {
  assert.deepEqual(quarterBounds(2027, 1), { start: '2027-01-01', end: '2027-03-31' });
  assert.equal(defaultDueOn(2026, 4), '2026-12-31');
  assert.equal(defaultDueOn(2028, 1), '2028-03-31');
  assert.deepEqual(quarterOfDay('2027-05-02'), { year: 2027, quarter: 2, key: '2027-Q2' });
  const periods = withDefaultPeriods([{ id: 'x', year: 2027, quarter: 1, due_on: '2027-04-10' }], [2027]);
  assert.equal(periods.length, 4);
  assert.equal(findPeriod(periods, '2027-Q1').due_on, '2027-04-10', 'DB 값이 기본값보다 우선');
  assert.equal(findPeriod(periods, '2027-Q2').placeholder, true);
});

test('마감 상태 문구', () => {
  assert.equal(dueState('2026-12-31', '2026-12-14').label, '마감 D-17');
  assert.equal(dueState('2026-12-31', '2026-12-24').tone, 'amber');
  assert.equal(dueState('2026-12-31', '2026-12-31').label, '오늘 마감');
  assert.equal(dueState('2026-12-31', '2027-01-03').label, '마감 3일 지남');
});

test('마감일 검사', () => {
  const period = { year: 2026, quarter: 4 };
  assert.equal(validDueOn('2027-01-10', period), '');
  assert.match(validDueOn('2026-09-30', period), /분기 시작일/);
  assert.match(validDueOn('2028-01-01', period), /너무 늦/);
  assert.match(validDueOn('12/31', period), /YYYY-MM-DD/);
});

const companies = [{ id: 'a', consultant_id: 'k1' }, { id: 'b', consultant_id: 'k2' }, { id: 'c', consultant_id: null }];
const sessions = [
  { company_id: 'a', kind: 'diagnosis', scheduled_on: '2026-10-05', report_status: '제출 완료' },
  { company_id: 'a', kind: 'consulting', round_number: 1, remote: true, scheduled_on: '2026-11-05' },
  { company_id: 'b', kind: 'diagnosis', scheduled_on: '2026-09-30' },
  { company_id: 'c', kind: 'diagnosis', scheduled_on: '2026-10-07' },
];

test('분기에 회차가 있는 컨설턴트만 정산 대상', () => {
  const period = { id: 'p4', year: 2026, quarter: 4, due_on: '2026-12-31' };
  const rows = settlementTargets({ companies, sessions, peopleById: { k1: { display_name: '김위원' } }, submissions: [{ period_id: 'p4', consultant_id: 'k1', status: '제출' }], period });
  assert.equal(rows.length, 1);
  assert.deepEqual({ name: rows[0].name, sessions: rows[0].sessions, reported: rows[0].reported, amount: rows[0].amount, status: rows[0].status }, { name: '김위원', sessions: 2, reported: 1, amount: 630000, status: '제출' });
});

test('컨설턴트 안내: 14일 안의 미제출 분기만', () => {
  const periods = [{ id: 'p3', year: 2026, quarter: 3, due_on: '2026-09-30' }, { id: 'p4', year: 2026, quarter: 4, due_on: '2026-12-31' }];
  const mine = sessions.filter(item => item.company_id === 'a');
  assert.deepEqual(pendingReminders({ periods, submissions: [], sessions: mine, rosterId: 'k1', today: '2026-12-14' }).map(item => item.period.id), []);
  assert.deepEqual(pendingReminders({ periods, submissions: [], sessions: mine, rosterId: 'k1', today: '2026-12-20' }).map(item => item.period.id), ['p4']);
  assert.deepEqual(pendingReminders({ periods, submissions: [{ period_id: 'p4', consultant_id: 'k1', status: '제출' }], sessions: mine, rosterId: 'k1', today: '2026-12-20' }), []);
  assert.deepEqual(pendingReminders({ periods, submissions: [], sessions: mine, rosterId: 'k1', today: '2027-01-05' }).map(item => item.state.label), ['마감 5일 지남']);
});

test('마이그레이션: 권한·활동 기록·알림', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261214120000_p1_settlement_periods.sql', import.meta.url), 'utf8');
  assert.match(sql, /grant update \(due_on, note\) on public\.settlement_periods/);
  assert.match(sql, /activity_log_trg after insert or update or delete on public\.settlement_periods/);
  assert.match(sql, /activity_log_trg after insert or update or delete on public\.settlement_submissions/);
  assert.match(sql, /'settlement_due'/);
  assert.match(sql, /status = '제출' and consultant_id in/, '컨설턴트는 본인 것을 제출 상태로만');
  assert.doesNotMatch(sql, /grant execute on function public\.settlement_reminders\(\) to anon/);
  assert.doesNotMatch(sql, /net\.http|send_email|resend/i, '메일을 보내지 않는다');
});
