import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleEvents, unscheduledCompanies, nextEventByCompany, todaySummary, weekOf, addDays, REPORT_DUE_DAYS } from '../modules/consultantSchedule.js';

const today = '2026-12-10'; // 목요일
const C = (id, extra = {}) => ({ id, business_name: id, status: '컨설팅 진행', program_year: 2026, ...extra });
const S = (id, company_id, kind, round_number, scheduled_on, extra = {}) => ({ id, company_id, kind, round_number, scheduled_on, scheduled_time: scheduled_on ? '10:00:00' : null, remote: false, report_status: '미제출', ...extra });

test('주는 월요일부터 일요일까지', () => {
  assert.deepEqual(weekOf(today), { start: '2026-12-07', end: '2026-12-13' });
  assert.deepEqual(weekOf('2026-12-13'), { start: '2026-12-07', end: '2026-12-13' });
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
});

test('방문·비대면 상담·보고서 기한·IR 일정을 한 목록으로 만든다', () => {
  const companies = [C('a', { ir_round: 17, ir_scheduled_at: '2026-12-20T05:00:00Z' }), C('b'), C('x', { status: '포기' })];
  const sessions = [
    S('s1', 'a', 'diagnosis', 1, '2026-12-01'),
    S('s2', 'a', 'consulting', 1, '2026-12-10', { remote: true }),
    S('s3', 'b', 'diagnosis', 1, '2026-11-20', { report_status: '제출 완료' }),
    S('s4', 'x', 'diagnosis', 1, '2026-12-10'),
  ];
  const rounds = [{ id: 'r', round_number: 17, kind: 'deadline', starts_at: '2026-12-15T09:00:00Z' }, { id: 'm', round_number: null, kind: 'meeting', starts_at: '2026-12-16T09:00:00Z' }];
  const events = scheduleEvents({ companies, sessions, versions: [], rounds, today });
  const types = events.map(event => `${event.company.id}:${event.type}:${event.date}`);
  assert.ok(types.includes('a:visit:2026-12-01'));
  assert.ok(types.includes('a:phone:2026-12-10'));
  assert.ok(types.includes(`a:report:${addDays('2026-12-01', REPORT_DUE_DAYS)}`), '진단 보고서 기한');
  assert.ok(types.includes('a:deadline:2026-12-15'), '회차 일정에서 IR 자료 마감');
  assert.ok(types.includes('a:presentation:2026-12-20'), '기업 IR 발표일');
  assert.ok(!types.some(item => item.startsWith('b:report')), '제출 완료 회차는 기한 없음');
  assert.ok(!types.some(item => item.startsWith('x:')), '포기 기업 제외');
  assert.equal(events.find(event => event.type === 'phone').time, '10:00');
  assert.equal(events.find(event => event.id === 'r:s1').overdue, true, '12-08 기한 지남');
  assert.equal(events.find(event => event.id === 'r:s2').overdue, false);
  // 정렬: 날짜 순
  assert.deepEqual(events.map(event => event.date), [...events.map(event => event.date)].sort());
});

test('보고서 버전의 "N차까지"로 올린 회차는 기한에서 빠진다', () => {
  const companies = [C('a')];
  const sessions = [S('d', 'a', 'diagnosis', 1, '2026-11-01'), S('c1', 'a', 'consulting', 1, '2026-11-10'), S('c2', 'a', 'consulting', 2, '2026-11-20')];
  const versions = [{ company_id: 'a', kind: 'diagnosis', created_at: '2026-11-02' }, { company_id: 'a', kind: 'consulting', round_completed: 1, created_at: '2026-11-12' }];
  const reports = scheduleEvents({ companies, sessions, versions, today }).filter(event => event.type === 'report');
  assert.deepEqual(reports.map(event => event.session.id), ['c2']);
  assert.equal(reports[0].overdue, true);
});

test('일정 미정: 날짜 없는 회차, 다가오는 일정 없음. 완료·포기·일정 있음은 제외', () => {
  const companies = [C('undated'), C('none', { status: '진단 대기' }), C('next'), C('future'), C('done', { status: '완료' }), C('gone', { status: '포기' }), C('all3')];
  const sessions = [
    S('u', 'undated', 'diagnosis', 1, null),
    S('n1', 'next', 'diagnosis', 1, '2026-11-01'),
    S('f1', 'future', 'diagnosis', 1, '2026-12-12'),
    S('a1', 'all3', 'diagnosis', 1, '2026-09-01'), S('a2', 'all3', 'consulting', 3, '2026-11-01'),
  ];
  const list = unscheduledCompanies({ companies, sessions, today });
  assert.deepEqual(list.map(item => [item.company.id, item.reason]), [
    ['undated', '진단 1회 날짜 미정'], ['none', '진단 일정 없음'], ['next', '컨설팅 1회 일정 없음'],
  ]);
});

test('다음 일정과 오늘 할 일 요약', () => {
  const companies = [C('a'), C('b')];
  const sessions = [S('p', 'a', 'diagnosis', 1, '2026-12-03'), S('t', 'a', 'consulting', 1, '2026-12-10'), S('w', 'b', 'diagnosis', 1, '2026-12-12')];
  const events = scheduleEvents({ companies, sessions, today });
  const next = nextEventByCompany(events, today);
  assert.equal(next.get('a').id, 's:t', '보고서 기한보다 실제 일정 우선');
  assert.equal(next.get('b').id, 's:w');
  const summary = todaySummary({ events, unscheduled: [], today });
  assert.deepEqual(summary.today.map(event => event.id), ['s:t']);
  assert.deepEqual(summary.weekDue.map(event => event.id), ['r:p'], '진단 보고서 기한 12-10 (이번 주)');
  assert.equal(summary.overdue.length, 0);
  assert.ok(summary.weekEvents.every(event => event.date >= '2026-12-07' && event.date <= '2026-12-13'));
});
