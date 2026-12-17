import test from 'node:test';
import assert from 'node:assert/strict';
import { kpiInput, adjustedCount, monthlyGoal, monthPace, irEventKpi, kpiCards, normalizeKpiSettings, computeKpis } from '../modules/kpiSettings.js';
import { withdrawInput, withdrawBlock, accountState, canRejoin, retainUntil, applyWithdraw } from '../modules/accountWithdraw.js';
import { handlePseudoAccount } from '../modules/pseudoAccount.js';
import { planBulkAccess } from '../modules/accessBulk.js';

const kst = (date, time = '14:00') => new Date(`${date}T${time}:00+09:00`).toISOString();
// 2026년 IR 일정(번호 회차 4번 지남 + 번호 없는 수산 IR 2번 + 로드쇼 미팅 + 앞으로 11차)
const events = [
  { kind: 'presentation', round_number: 7, starts_at: kst('2026-08-27') },
  { kind: 'presentation', round_number: null, title: '수산 IR', starts_at: kst('2026-09-10') },
  { kind: 'presentation', round_number: 8, starts_at: kst('2026-09-22') },
  { kind: 'presentation', round_number: 9, starts_at: kst('2026-10-22') },
  { kind: 'meeting', round_number: null, title: '로드쇼', starts_at: kst('2026-10-30') },
  { kind: 'presentation', round_number: null, title: '수산 IR', starts_at: kst('2026-11-12') },
  { kind: 'presentation', round_number: 10, starts_at: kst('2026-11-26') },
  { kind: 'deadline', round_number: 11, starts_at: kst('2026-12-17', '18:00') },
  { kind: 'presentation', round_number: 11, starts_at: kst('2026-12-23', '13:30') },
  { kind: 'presentation', round_number: 6, starts_at: kst('2025-11-20') },
];

test('IR 횟수는 IR 일정표의 올해 지난 발표만 센다: 번호 없는 IR은 설정으로', () => {
  const plain = irEventKpi(events, '2026-12-17');
  assert.equal(plain.count, 4);
  assert.equal(plain.unnumberedPast, 2);
  assert.equal(plain.next, '2026-12-23');
  assert.equal(irEventKpi(events, '2026-12-17', { countUnnumbered: true }).count, 6);
  // 자정 경계: 한국 시간 날짜로 비교
  assert.equal(irEventKpi([{ kind: 'presentation', round_number: 1, starts_at: '2026-12-16T15:30:00Z' }], '2026-12-17').next, '2026-12-17');
});

test('카드: 목표·수기 보정·월 목표 방식', () => {
  const settings = normalizeKpiSettings([{ kpi: 'ir', adjust_mode: 'add', adjust_value: 6, adjust_note: '1~6차' }, { kpi: 'diagnosis', year_target: 100, pacing: 'spread' }]);
  const done = n => Array.from({ length: n }, (_, i) => ({ scheduled_on: i < 2 ? '2026-12-03' : '2026-10-01' }));
  const cards = kpiCards({ settings, diagnosis: done(10), consulting: done(3), self: 2, irEvents: events, today: '2026-12-17' });
  const [diag, consult, ir] = cards;
  assert.equal(diag.target, 100);
  assert.equal(diag.goal, 92); // (100 − 지난달까지 8건) ÷ 남은 1달
  assert.equal(consult.count, 5); // 회차 3 + 자체 컨설턴트 2
  assert.equal(consult.goal, 30);
  assert.deepEqual([ir.auto, ir.count, ir.manual, ir.source, ir.pct], [4, 10, true, 'events', 67]);
  // IR 일정표가 비어 있으면 경영체 발표일로 센다
  const fallback = kpiCards({ settings: normalizeKpiSettings(), companyIRDates: ['2026-03-01', '2026-03-01', '2026-05-01', '2026-12-24'], today: '2026-12-17' })[2];
  assert.deepEqual([fallback.count, fallback.next, fallback.source], [2, '2026-12-24', 'companies']);
});

test('보정 계산·입력 검사', () => {
  assert.deepEqual(adjustedCount(4, { adjust_mode: 'replace', adjust_value: 9 }), { count: 9, auto: 4, manual: true, delta: 5 });
  assert.equal(adjustedCount(2, { adjust_mode: 'add', adjust_value: -5 }).count, 0);
  assert.equal(adjustedCount(2, { adjust_mode: 'none', adjust_value: 5 }).count, 2);
  assert.equal(monthPace(6, 0, '2026-12-17'), -3);
  assert.equal(monthlyGoal({ monthly_target: null, pacing: 'fixed' }), null);
  assert.ok(kpiInput('ir', { year_target: 0 }).error);
  assert.ok(kpiInput('ir', { adjust_mode: 'add', adjust_value: 3, adjust_note: '' }).error, '보정에는 이유가 필요');
  assert.ok(kpiInput('ir', { adjust_mode: 'replace', adjust_value: -1, adjust_note: 'x' }).error);
  assert.ok(kpiInput('x', { year_target: 1 }).error);
  assert.ok(kpiInput('ir', { role: 'host' }).error);
  assert.deepEqual(kpiInput('consulting', { year_target: '330', monthly_target: '', adjust_mode: 'none', adjust_note: '' }).payload, { year_target: 330, monthly_target: null, adjust_mode: 'none', adjust_value: 0, adjust_note: null });
  assert.equal(kpiInput('ir', { count_unnumbered_ir: true }).payload.count_unnumbered_ir, true);
});

test('computeKpis: 포기·다른 연도 경영체는 빼고 보고서 제출 완료 회차를 센다', () => {
  const companies = [{ id: 'a', program_year: 2026, status: '진행' }, { id: 'b', program_year: 2025, status: '진행' }, { id: 'c', status: '포기' }];
  const sessions = [{ company_id: 'a', kind: 'diagnosis', report_status: '제출 완료', scheduled_on: '2026-12-01' }, { company_id: 'b', kind: 'diagnosis', report_status: '제출 완료' }, { company_id: 'a', kind: 'consulting', report_status: '검토 중' }];
  const [diag, consult] = computeKpis({ companies, sessions, settings: normalizeKpiSettings(), today: '2026-12-17' });
  assert.deepEqual([diag.count, consult.count], [1, 0]);
});

test('탈퇴 규칙: 확인 단어·소유자·마지막 관리자·상태·보관 기간', () => {
  assert.ok(withdrawInput({ confirm: '네' }).error);
  assert.deepEqual(withdrawInput({ confirm: ' 탈퇴 ', reason: '  ' }), { reason: null });
  assert.ok(withdrawInput({ confirm: '탈퇴', reason: 'x'.repeat(301) }).error);
  assert.match(withdrawBlock({ role: 'host' }), /소유자/);
  const admin = { id: 'a', role: 'admin', active: true, approved: true };
  assert.match(withdrawBlock(admin, [admin, { id: 'u', role: 'user', active: true, approved: true }]), /마지막 관리자/);
  assert.equal(withdrawBlock(admin, [admin, { id: 'h', role: 'host', active: true, approved: true }]), '');
  const at = new Date('2026-12-17T00:00:00Z');
  assert.equal(retainUntil(at), '2031-12-17T00:00:00.000Z');
  const person = applyWithdraw({ id: 'u', active: true, approved: true }, '이직', at);
  assert.equal(accountState(person).key, 'withdrawn');
  assert.ok(canRejoin(person, Date.parse('2031-12-16')));
  assert.ok(!canRejoin(person, Date.parse('2031-12-18')));
  assert.equal(accountState({ approved: false, active: true, rejoined_at: 'x' }).label, '다시 가입 · 승인 대기');
});

test('가상 화면: 탈퇴 → 다시 가입(승인 대기) → 관리자 복구, 관리자 알림, 탈퇴 계정 활성 단추 막기', () => {
  const d = { profiles: [{ id: 'p-owner', role: 'host', active: true, approved: true, display_name: '소유자' }, { id: 'p-admin', role: 'admin', active: true, approved: true }, { id: 'p-user', role: 'user', user_kind: 'consultant', active: true, approved: true, display_name: '컨설턴트', phone: '010' }], activity: [], notifications: [] };
  const user = { pseudoMode: 'user', pseudoAs: 'p-user' }, admin = { pseudoMode: 'admin', pseudoAs: 'p-admin' };
  assert.throws(() => handlePseudoAccount(d, user, '/me/withdraw', 'POST', { confirm: '아니요' }), /탈퇴/);
  assert.throws(() => handlePseudoAccount(d, { pseudoMode: 'admin', pseudoAs: 'p-owner' }, '/me/withdraw', 'POST', { confirm: '탈퇴' }), /소유자/);
  handlePseudoAccount(d, user, '/me/withdraw', 'POST', { confirm: '탈퇴', reason: '이직' });
  const me = d.profiles[2];
  assert.deepEqual([me.active, !!me.withdrawn_at, me.phone], [false, true, '010']);
  assert.equal(d.notifications[0].kind, 'account_withdrawn');
  assert.throws(() => handlePseudoAccount(d, admin, '/profiles/p-user', 'PATCH', { active: true }), /복구/);
  handlePseudoAccount(d, user, '/me/rejoin', 'POST', {});
  assert.deepEqual([me.active, me.approved, me.withdrawn_at], [true, false, null]);
  assert.equal(d.notifications[0].kind, 'account_rejoined');
  handlePseudoAccount(d, user, '/me/withdraw', 'POST', { confirm: '탈퇴' });
  assert.throws(() => handlePseudoAccount(d, user, '/profiles/p-user/restore', 'POST', {}), /관리자만/);
  handlePseudoAccount(d, admin, '/profiles/p-user/restore', 'POST', {});
  assert.deepEqual([me.active, me.approved, me.withdrawn_at], [true, true, null]);
  assert.equal(planBulkAccess({ role: 'admin', id: 'p-admin' }, [{ id: 'x', role: 'user', withdrawn_at: 'y' }], { active: true }).skipped.length, 1);
});

test('가상 화면: KPI 설정 저장·기록, 관리자만', () => {
  const d = { profiles: [{ id: 'p-admin', role: 'admin', display_name: '가상 관리자' }], activity: [] };
  const admin = { pseudoMode: 'admin', pseudoAs: 'p-admin' };
  assert.equal(handlePseudoAccount(d, admin, '/kpi-settings', 'GET').out.settings.ir.year_target, 15);
  assert.throws(() => handlePseudoAccount(d, { pseudoMode: 'user' }, '/kpi-settings/ir', 'PUT', { year_target: 3 }), /관리자만/);
  const saved = handlePseudoAccount(d, admin, '/kpi-settings/ir', 'PUT', { adjust_mode: 'add', adjust_value: 6, adjust_note: '이전 기록', count_unnumbered_ir: true }).out;
  assert.deepEqual([saved.adjust_value, saved.count_unnumbered_ir, saved.year_target], [6, true, 15]);
  const history = handlePseudoAccount(d, admin, '/kpi-settings/history', 'GET').out;
  assert.equal(history[0].kpi, 'ir');
  assert.ok(history[0].changed_keys.includes('adjust_value'));
});
