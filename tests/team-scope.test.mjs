import { loadPseudoDemo } from './fixtures/pseudoDemo.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { consultantScope, canSeePerson, teamSummary, teamsForViewer, personaList, scrubCompanyAssignments, canEditFit, headRowOf } from '../modules/teamScope.js';
import { planBulkAccess, bulkPatchInput } from '../modules/accessBulk.js';
import { hasPseudoId, restoredId } from '../modules/idGuard.js';
import { scoreConsultant, expertiseSuggestions, planAutoAssign } from '../modules/consultantRecommend.js';
import { buildRealRosterData } from '../modules/pseudoRealRoster.js';

// 가상 팀 두 개(이름은 모두 가상): A팀(팀장 ha + a1, a2), B팀(팀장 hb + b1)
const roster = [
  { id: 'ha', name: '팀장A', is_head: true, profile_id: 'u-ha', active: true },
  { id: 'a1', name: '구성원A1', head_id: 'ha', profile_id: 'u-a1', active: true },
  { id: 'a2', name: '구성원A2', head_id: 'ha', profile_id: null, active: true },
  { id: 'hb', name: '팀장B', is_head: true, profile_id: 'u-hb', active: true },
  { id: 'b1', name: '구성원B1', head_id: 'hb', profile_id: 'u-b1', active: true },
];
const P = (id, extra = {}) => ({ id, role: 'user', user_kind: 'consultant', approved: true, active: true, ...extra });

test('consultantScope: 팀장은 자기 팀, 구성원은 본인, 관리자는 제한 없음', () => {
  assert.deepEqual([...consultantScope(roster, P('u-ha'))].sort(), ['a1', 'a2', 'ha']);
  assert.deepEqual([...consultantScope(roster, P('u-hb'))].sort(), ['b1', 'hb']);
  assert.deepEqual([...consultantScope(roster, P('u-a1'))], ['a1']);
  assert.equal(consultantScope(roster, P('x', { role: 'admin' })), null);
  assert.equal(headRowOf(roster, P('u-a1')), null);
});

test('canSeePerson: 팀끼리 서로 모른다 · 운영 계정은 보인다', () => {
  const scopeA = consultantScope(roster, P('u-ha'));
  const ctx = { consultants: roster, scope: scopeA };
  assert.equal(canSeePerson(P('u-ha'), P('u-a1'), ctx), true);
  assert.equal(canSeePerson(P('u-ha'), P('u-hb'), ctx), false);
  assert.equal(canSeePerson(P('u-ha'), P('u-b1'), ctx), false);
  assert.equal(canSeePerson(P('u-ha'), P('staff', { user_kind: 'client' }), ctx), true);
  assert.equal(canSeePerson(P('u-ha'), P('boss', { role: 'admin' }), ctx), true);
  const scopeA1 = consultantScope(roster, P('u-a1'));
  assert.equal(canSeePerson(P('u-a1'), P('u-ha'), { consultants: roster, scope: scopeA1 }), false); // 일반 컨설턴트는 다른 컨설턴트를 보지 않는다
  assert.equal(canSeePerson(P('adm', { role: 'admin' }), P('u-hb'), ctx), true);
  // 경영체 계정: 볼 수 없는 경영체의 계정은 안 보인다
  assert.equal(canSeePerson(P('u-ha'), P('c1', { user_kind: 'client', company_id: 'co-b' }), { ...ctx, visibleCompanyIds: new Set(['co-a']) }), false);
});

test('scrubCompanyAssignments: 다른 팀 담당 이름·id를 지운다', () => {
  const company = { id: 'co', consultant_id: 'hb', assigned_consultant_id: 'u-hb', assignments: { diagnosis: [{ id: 'a1', name: '구성원A1' }], custom: [{ id: 'hb', name: '팀장B' }] } };
  const out = scrubCompanyAssignments(company, new Set(['ha', 'a1', 'a2']), 'u-ha');
  assert.deepEqual(out.assignments.custom, []);
  assert.equal(out.assignments.diagnosis.length, 1);
  assert.equal(out.consultant_id, null); assert.equal(out.assigned_consultant_id, null);
  assert.equal(JSON.stringify(out).includes('팀장B'), false);
});

test('teamSummary: 팀장 포함 구성원별 현황, 자체 컨설턴트·숨긴 경영체 제외, 밀린 보고', () => {
  const companies = [{ id: 'c1', business_name: '가', status: '컨설팅 진행' }, { id: 'c2', business_name: '나', status: '진단 대기', phone_consult_done_at: '2026-12-01T00:00:00Z' }, { id: 'c3', business_name: '다', self_consultant: true }, { id: 'c4', business_name: '라', archived_at: '2026-12-01' }];
  const assignments = [{ company_id: 'c1', consultant_id: 'ha', kind: 'custom' }, { company_id: 'c1', consultant_id: 'ha', kind: 'diagnosis' }, { company_id: 'c2', consultant_id: 'a1', kind: 'diagnosis' }, { company_id: 'c3', consultant_id: 'a1', kind: 'custom' }, { company_id: 'c4', consultant_id: 'a1', kind: 'custom' }];
  const sessions = [{ company_id: 'c1', kind: 'consulting', round_number: 1, scheduled_on: '2026-12-01', report_status: '미제출' }, { company_id: 'c1', kind: 'consulting', round_number: 2, scheduled_on: '2026-12-24', report_status: '미제출' }, { company_id: 'c2', kind: 'diagnosis', scheduled_on: '2026-12-16', report_status: '작성 중' }];
  const [team] = teamsForViewer(roster, P('u-ha'));
  assert.deepEqual(team.members.map(m => m.id), ['ha', 'a1', 'a2']);
  const out = teamSummary({ members: team.members, assignments, companies, sessions, today: '2026-12-17' });
  assert.deepEqual(out.totals, { members: 3, companies: 2, monthSessions: 3, overdue: 1 });
  const head = out.members[0];
  assert.equal(head.isHead, true); assert.equal(head.counts.companies, 1); assert.deepEqual(head.companies[0].kinds, ['custom', 'diagnosis']);
  assert.equal(head.companies[0].overdue, 1); assert.equal(head.companies[0].next.round_number, 2);
  const a1 = out.members[1];
  assert.equal(a1.counts.companies, 1); // 자체 컨설턴트·숨긴 경영체 빠짐
  assert.equal(a1.companies[0].phoneDone, true); assert.equal(a1.companies[0].overdue, 0);
  assert.deepEqual(teamsForViewer(roster, P('u-a1')), []);
  assert.equal(teamsForViewer(roster, P('x', { role: 'admin' })).length, 2);
});

test('personaList: 관리자·팀장·컨설턴트·경영체로 나눈다', () => {
  const list = personaList([P('adm', { role: 'admin', display_name: '관' }), P('u-ha', { display_name: '팀장A' }), P('u-a1', { display_name: '구성원A1' }), P('cl', { user_kind: 'client', company_id: 'co', display_name: '경' })], roster);
  assert.deepEqual(list.map(item => item.kind), ['admin', 'head', 'consultant', 'client']);
  assert.equal(list[2].team, '팀장A 팀');
});

test('planBulkAccess: 관리자만, host 권한·구성원 관리는 host만, 본인 보호', () => {
  const host = { id: 'h', role: 'host' }, admin = { id: 'a', role: 'admin' };
  const targets = [{ id: 'x', role: 'user', approved: false, display_name: 'X' }, { id: 'h', role: 'host', approved: true, active: true, display_name: '소유자' }, { id: 'a', role: 'admin', approved: true, active: true, display_name: '나' }];
  assert.match(planBulkAccess({ id: 'u', role: 'user' }, targets, { approved: true }).error, /관리자만/);
  assert.match(planBulkAccess(admin, targets, { role: 'host' }).error, /소유자/);
  assert.match(planBulkAccess(admin, targets, { can_manage_people: true }).error, /소유자/);
  const plan = planBulkAccess(admin, targets, { approved: true });
  assert.deepEqual(plan.apply.map(item => item.id), ['x']);
  assert.ok(plan.skipped.find(item => item.id === 'h')); // host 계정은 admin이 못 바꿈
  const off = planBulkAccess(host, targets, { active: false });
  assert.ok(off.skipped.find(item => item.id === 'h' && /본인/.test(item.reason)));
  assert.ok(off.apply.find(item => item.id === 'a'));
  assert.match(bulkPatchInput({ password: 'x' }).error, /바꿀 수 없는/);
  assert.match(bulkPatchInput({ approved: 'yes' }).error, /켜기/);
  assert.match(planBulkAccess(admin, [], { approved: true }).error, /골라/);
});

test('idGuard: 실제 서버 경로에 가상 id가 섞이면 막고, 복원 값도 거른다', () => {
  assert.equal(hasPseudoId('/companies/p-company-1/sessions'), true);
  assert.equal(hasPseudoId('/consultants/recommend?company=p-company-3'), true);
  assert.equal(hasPseudoId('/team/assignments/3f1c2b9e-1111-4222-8333-123456789abc'), false);
  assert.equal(hasPseudoId('/companies?x=1'), false);
  assert.equal(restoredId('p-company-1', false), '');
  assert.equal(restoredId('p-company-1', true), 'p-company-1');
  assert.equal(restoredId('3f1c2b9e-1111-4222-8333-123456789abc', false), '3f1c2b9e-1111-4222-8333-123456789abc');
});

test('canEditFit: 팀장은 자기 팀만, 관리자는 누구나', () => {
  assert.equal(canEditFit({ headId: 'ha' }, roster[1]), true);
  assert.equal(canEditFit({ headId: 'ha' }, roster[0]), true);
  assert.equal(canEditFit({ headId: 'ha' }, roster[4]), false);
  assert.equal(canEditFit({}, roster[1]), false);
  assert.equal(canEditFit({ admin: true }, roster[4]), true);
});

test('추천 점수: 대구분·소구분·테마도 보고, 띄어쓰기·대소문자 무시', () => {
  const company = { address: '충청남도 논산시', theme: '', source_payload: { 대구분: '스마트 농업', 소구분: 'ICT 온실' } };
  const out = scoreConsultant(company, { id: 'x', region: ['충청'], expertise: ['스마트농업', 'ict온실'], capacity: 4 }, { x: 1 });
  assert.equal(out.regionMatch, true);
  assert.match(out.reasons.join(' · '), /지역 일치 · 전문분야 일치\(스마트농업·ict온실\) · 담당 1\/4/);
  assert.deepEqual(expertiseSuggestions([{ theme: '축산' }, { theme: '축산', source_payload: { 대구분: '농식품' } }]), ['축산', '농식품']);
  // 팀장 팀 안 제안: 후보는 넘긴 팀원만
  const plan = planAutoAssign([{ id: 'c', business_name: '가', theme: '축산' }], [{ id: 'a1', name: '구성원A1', expertise: ['축산'], capacity: 3, active: true }], []);
  assert.equal(plan[0].consultant.id, 'a1');
});

test('buildRealRosterData: 이름·배정·일정만, 연락처 없음, id는 가상(p-…)으로', () => {
  const team = { admin: true, consultants: [{ id: 'r1', name: '실명X', phone: '010-1', is_head: true, profile_id: 'pr1', active: true }], companies: [{ id: 'k1', business_name: '회사', status: '진단 대기', diagnosis_consultant: '누군가' }],
    assignments: [{ id: 'z', company_id: 'k1', consultant_id: 'r1', kind: 'custom' }], sessions: [{ id: 's', company_id: 'k1', kind: 'diagnosis', scheduled_on: '2026-12-20', report_status: '미제출', report_note: '비밀' }] };
  const out = buildRealRosterData({ profiles: [{ id: 'p-admin', role: 'admin' }, { id: 'p-user' }] }, team, '2026-12-17T00:00:00Z');
  const text = JSON.stringify(out);
  assert.equal(text.includes('010-1'), false); assert.equal(text.includes('비밀'), false); assert.equal(text.includes('누군가'), false);
  assert.ok(out.consultants.every(row => row.id.startsWith('p-')) && out.companies.every(row => row.id.startsWith('p-')));
  assert.equal(out.companies[0].consultant_id, 'p-rc-r1'); assert.equal(out.companies[0].assigned_consultant_id, 'p-rp-pr1');
  assert.deepEqual(out.profiles.map(p => p.id), ['p-admin', 'p-rp-pr1']);
});

// ── 가상 화면 '보는 사람': 팀장 A로 보면 팀장 B의 흔적이 없다 ──
const store = new Map();
globalThis.window = globalThis.window || {};
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const { pseudoRequest } = await import('../modules/pseudoApi.js');
const as = id => ({ pseudoMode: 'user', pseudoAs: id });
// 가상 화면은 빈 상태로 시작한다. 이 테스트들은 예전 예시 데이터(팀·배정·회차)를 테스트 자료로 넣고 쓴다.
beforeEach(() => { store.clear(); loadPseudoDemo(store); });

test('가상: 팀장 한빛은 마루 팀을 모르고, 마루 팀장도 한빛 팀을 모른다', () => {
  const A = as('p-head1'), B = as('p-head2');
  assert.equal(pseudoRequest(A, '/me').consultant.is_head, true);
  const teamA = pseudoRequest(A, '/team');
  const textA = JSON.stringify(teamA);
  assert.equal(textA.includes('가상 팀장 마루'), false); assert.equal(textA.includes('p-con-h2'), false); assert.equal(textA.includes('가상마루축산'), false);
  assert.equal(teamA.consultants.length, 9); // 팀장 + 8명
  assert.ok(teamA.sessions.length > 0);
  const teamB = pseudoRequest(B, '/team');
  assert.equal(JSON.stringify(teamB).includes('가상 팀장 한빛'), false);
  assert.deepEqual(teamB.consultants.map(c => c.id).sort(), ['p-con-10', 'p-con-4', 'p-con-h2']);
  for (const path of ['/people', '/companies', '/consultants', '/sessions']) {
    assert.equal(JSON.stringify(pseudoRequest(A, path)).includes('마루'), false, path);
    assert.equal(JSON.stringify(pseudoRequest(B, path)).includes('한빛'), false, path);
  }
  // 일반 컨설턴트는 팀 화면을 못 보고, 동료 경영체도 안 보인다
  assert.throws(() => pseudoRequest(as('p-user'), '/team'), /팀장/);
  assert.ok(pseudoRequest(as('p-user'), '/companies').every(c => c.consultant_id === 'p-con-1'));
  // 팀장은 다른 팀 컨설턴트에게 배정할 수 없다
  assert.throws(() => pseudoRequest(A, '/team/assignments', { method: 'POST', body: { company_id: 'p-company-h1b', consultant_id: 'p-con-10', kind: 'custom' } }), /권한/);
});

test('가상: 팀장은 자기 팀 지역·전문분야만 고치고, 관리자는 팀장 변경 내역을 본다', () => {
  const A = as('p-head1');
  const saved = pseudoRequest(A, '/team/consultants/p-con-6/fit', { method: 'PATCH', body: { region: ['충북', '대전'], expertise: '버섯, 유통', capacity: 7 } });
  assert.deepEqual(saved.region, ['충북', '대전']); assert.equal(saved.capacity, 7);
  assert.throws(() => pseudoRequest(A, '/team/consultants/p-con-10/fit', { method: 'PATCH', body: { capacity: 3 } }), /권한/);
  assert.throws(() => pseudoRequest(A, '/team/consultants/p-con-6/fit', { method: 'PATCH', body: { name: '바꿈' } }), /지역·전문분야·정원만/);
  assert.throws(() => pseudoRequest(A, '/team/consultants/p-con-6', { method: 'PATCH', body: { is_head: true } }), /관리자/);
  pseudoRequest(A, '/team/members', { method: 'POST', body: { name: '가상 새 구성원' } });
  const log = pseudoRequest({ pseudoMode: 'admin' }, '/activity?heads=1');
  assert.ok(log.rows.length >= 2 && log.rows.every(row => row.actor_id === 'p-head1'));
  assert.ok(log.heads.some(h => h.profile_id === 'p-head2'));
  assert.throws(() => pseudoRequest(A, '/activity?heads=1'), /관리자/);
});

test('가상: 권한 한꺼번에 바꾸기', () => {
  const admin = { pseudoMode: 'admin' };
  const out = pseudoRequest(admin, '/profiles/bulk', { method: 'POST', body: { ids: ['p-new', 'p-owner'], patch: { approved: true } } });
  assert.deepEqual(out.done, ['p-new']);
  assert.ok(out.failed.find(item => item.id === 'p-owner'));
  assert.throws(() => pseudoRequest(as('p-head1'), '/profiles/bulk', { method: 'POST', body: { ids: ['p-new'], patch: { approved: true } } }), /관리자/);
});
