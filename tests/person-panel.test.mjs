import { loadPseudoDemo } from './fixtures/pseudoDemo.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { panelPermissions, panelPatchPayload, canViewPanel, HEAD_CONSULTANT_FIELDS, ADMIN_CONSULTANT_FIELDS, HEAD_MEMBER_PROFILE_FIELDS } from '../modules/personPanel.js';
import { planIrRoundUpdate, planIrRoundDelete, irRoundUsage, ownsRound } from '../modules/irRounds.js';
import { exclusionInput } from '../modules/assignExclusion.js';
import { awaitingConsultant, isIrDirect, noConsultantLabel } from '../modules/phoneConsult.js';
import { needsAssignment } from '../modules/team.js';
import { PROFILE_FIELDS } from '../modules/people.js';

// 가상 화면은 브라우저 저장소 대신 메모리를 쓴다. 이름·연락처는 모두 합성 값.
const store = new Map();
globalThis.window = {};
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const { pseudoRequest } = await import('../modules/pseudoApi.js');
// 가상 화면은 빈 상태로 시작한다. 이 테스트들은 예전 예시 데이터(팀·배정·회차)를 테스트 자료로 넣고 쓴다.
beforeEach(() => { store.clear(); loadPseudoDemo(store); });

const host = { id: 'h', role: 'host' }, admin = { id: 'a', role: 'admin' }, manager = { id: 'm', role: 'user', user_kind: 'client', can_manage_people: true };
const headA = { id: 'ha', role: 'user', user_kind: 'consultant' }, memberA = { id: 'ma', role: 'user', user_kind: 'consultant' }, headB = { id: 'hb', role: 'user', user_kind: 'consultant' };
const rowHeadA = { id: 'c-ha', profile_id: 'ha', is_head: true }, rowMemberA = { id: 'c-ma', profile_id: 'ma', head_id: 'c-ha' }, rowMemberB = { id: 'c-mb', profile_id: 'mb', head_id: 'c-hb' };
const memberBProfile = { id: 'mb', role: 'user', user_kind: 'consultant' };

test('권한: 본인은 내 프로필 칸만, 명단 행은 못 고친다(팀장이 아니면)', () => {
  const p = panelPermissions(memberA, { type: 'profile', profile: memberA, consultant: rowMemberA, headId: null });
  assert.deepEqual(p.profile, PROFILE_FIELDS);
  assert.deepEqual(p.consultant, []); assert.deepEqual(p.account, []);
});
test('권한: 팀장은 자기 팀 명단·구성원 프로필 일부만, 다른 팀은 아무것도', () => {
  const own = panelPermissions(headA, { type: 'consultant', profile: memberA, consultant: rowMemberA, headId: 'c-ha' });
  assert.deepEqual(own.consultant, HEAD_CONSULTANT_FIELDS);
  assert.deepEqual(own.profile, HEAD_MEMBER_PROFILE_FIELDS);
  assert.ok(!own.consultant.includes('head_id') && !own.consultant.includes('active'));
  const self = panelPermissions(headA, { type: 'consultant', profile: headA, consultant: rowHeadA, headId: 'c-ha' });
  assert.deepEqual(self.consultant, HEAD_CONSULTANT_FIELDS); assert.deepEqual(self.profile, PROFILE_FIELDS);
  const other = panelPermissions(headA, { type: 'consultant', profile: memberBProfile, consultant: rowMemberB, headId: 'c-ha' });
  assert.deepEqual(other, { profile: [], consultant: [], contact: [], account: [] });
  assert.equal(canViewPanel(headA, { type: 'consultant', consultant: rowMemberB, headId: 'c-ha' }), false);
  assert.equal(canViewPanel(headB, { type: 'contact' }), false);
});
test('권한: 관리자는 모두, 소유자 계정·구성원 관리 권한은 소유자만', () => {
  const p = panelPermissions(admin, { type: 'profile', profile: memberA, consultant: rowMemberA });
  assert.deepEqual(p.consultant, ADMIN_CONSULTANT_FIELDS);
  assert.ok(p.account.includes('approved') && !p.account.includes('can_manage_people'));
  assert.ok(panelPermissions(host, { type: 'profile', profile: memberA }).account.includes('can_manage_people'));
  const onHost = panelPermissions(admin, { type: 'profile', profile: host });
  assert.deepEqual(onHost.profile, []); assert.deepEqual(onHost.account, []);
  assert.ok(panelPermissions(admin, { type: 'contact' }).contact.includes('email'));
  assert.deepEqual(panelPermissions(manager, { type: 'profile', profile: memberA }).profile, PROFILE_FIELDS);
  assert.deepEqual(panelPermissions(manager, { type: 'profile', profile: memberA }).account, []);
});
test('수정 본문 검사: 권한 밖 칸은 거절, 값 형식 검사', () => {
  const head = panelPermissions(headA, { type: 'consultant', profile: memberA, consultant: rowMemberA, headId: 'c-ha' });
  assert.match(panelPatchPayload({ consultant: { team: 'X' } }, head).error, /권한/);
  assert.match(panelPatchPayload({ consultant: { head_id: null } }, head).error, /권한/);
  assert.match(panelPatchPayload({ profile: { department: 'X' } }, head).error, /권한/);
  assert.match(panelPatchPayload({ consultant: { capacity: 999 } }, head).error, /정원/);
  assert.match(panelPatchPayload({ consultant: { email: 'nope' } }, head).error, /이메일/);
  assert.match(panelPatchPayload({ profile: { phone: 'abc!' } }, head).error, /연락처/);
  assert.match(panelPatchPayload({ hack: {} }, head).error, /바꿀 수 없는/);
  const ok = panelPatchPayload({ consultant: { name: ' 합성 이름 ', region: ['충남', '충남', '대전'] }, profile: { title: '컨설턴트' } }, head);
  assert.deepEqual(ok.payload.consultant, { name: '합성 이름', region: ['충남', '대전'] });
  const adm = panelPermissions(admin, { type: 'profile', profile: memberA, consultant: rowMemberA });
  assert.deepEqual(panelPatchPayload({ consultant: { is_head: true, head_id: null } }, adm).payload.team, { is_head: true, head_id: null });
  assert.match(panelPatchPayload({ account: { role: 'host' } }, adm).error, /소유자/);
  assert.match(panelPatchPayload({ account: { approved: 'yes' } }, adm).error, /승인/);
});

test('IR 회차: 번호 바꾸면 경영체도 옮기고, 같은 유형 같은 번호는 거절', () => {
  const events = [{ id: 'e1', kind: 'presentation', round_number: 16 }, { id: 'e1d', kind: 'deadline', round_number: 16 }, { id: 'e2', kind: 'presentation', round_number: 17 }];
  const companies = [{ id: 'x', ir_round: 16 }, { id: 'y', ir_round: 16 }, { id: 'z', ir_round: 17 }];
  const plan = planIrRoundUpdate(events[0], { round_number: 15 }, { events, companies });
  assert.deepEqual(plan.moveCompanies, { from: 16, to: 15, ids: ['x', 'y'] });
  assert.deepEqual(plan.relatedIds, ['e1d']);
  assert.match(planIrRoundUpdate(events[0], { round_number: 17 }, { events, companies }).error, /이미/);
  assert.equal(planIrRoundUpdate(events[0], { round_number: 15 }, { events, companies, related: false }).relatedIds.length, 0);
  assert.equal(planIrRoundUpdate(events[0], { starts_at: '2026-12-01T05:00:00Z' }, { events, companies }).moveCompanies, null);
  assert.match(planIrRoundUpdate(events[0], { round_number: null }, { events, companies }).error, /비울 수 없어요/);
  // 같은 번호의 발표 일정이 두 개면 경영체 연결은 남은 일정을 따라간다(옮기지 않음)
  const twin = [...events, { id: 'e1b', kind: 'presentation', round_number: 16 }];
  assert.equal(ownsRound(events[0], twin), false);
  assert.equal(planIrRoundUpdate(events[0], { round_number: 14 }, { events: twin, companies }).moveCompanies, null);
});
test('IR 회차 삭제: 보낸 메일이 있으면 막고, 연결된 경영체는 옮기기·풀기·그대로 중 선택', () => {
  const events = [{ id: 'e1', kind: 'presentation', round_number: 16 }, { id: 'e2', kind: 'presentation', round_number: 17 }];
  const companies = [{ id: 'x', ir_round: 16 }];
  assert.match(planIrRoundDelete(events[0], {}, { events, companies, sent: 2 }).error, /2통/);
  assert.match(planIrRoundDelete(events[0], {}, { events, companies }).error, /1곳/);
  assert.match(planIrRoundDelete(events[0], { mode: 'move', move_to: 99 }, { events, companies }).error, /회차/);
  assert.deepEqual(planIrRoundDelete(events[0], { mode: 'move', move_to: '17' }, { events, companies }), { mode: 'move', moveTo: 17, companyIds: ['x'] });
  assert.equal(planIrRoundDelete(events[1], {}, { events, companies }).companyIds.length, 0);
  const usage = irRoundUsage(events[0], { events, companies, campaigns: [{ id: 'c', ir_event_id: 'e1' }], messages: [{ campaign_id: 'c', status: 'sent' }, { campaign_id: 'c', status: 'failed' }] });
  assert.equal(usage.sent, 1); assert.equal(usage.companies, 1); assert.ok(usage.campaign);
});

test('미배정 규칙: IR 직행·뺀 곳·자체 컨설턴트·포기는 미배정이 아니다', () => {
  assert.equal(awaitingConsultant({ id: 'a' }), true);
  assert.equal(awaitingConsultant({ id: 'a', ir_direct: true }), false);
  assert.equal(awaitingConsultant({ id: 'a', status: 'IR 직행' }), false);
  assert.equal(awaitingConsultant({ id: 'a', assign_excluded_at: '2026-12-17T00:00:00Z' }), false);
  assert.equal(awaitingConsultant({ id: 'a', self_consultant: true }), false);
  assert.equal(awaitingConsultant({ id: 'a', status: '포기' }), false);
  assert.equal(needsAssignment({ id: 'a', assign_excluded_at: 'x' }, undefined), false);
  assert.ok(isIrDirect({ status: 'IR 직행' }));
  assert.equal(noConsultantLabel({ ir_direct: true }), 'IR 직행(배정 불필요)');
  assert.equal(noConsultantLabel({}), '미배정');
});
test('미배정에서 빼기 입력: 이유 필수, 기타는 메모 필수, IR 직행은 표시도 함께', () => {
  assert.ok(exclusionInput({}).error);
  assert.ok(exclusionInput({ reason: '기타' }).error);
  assert.deepEqual(exclusionInput({ reason: 'IR 직행' }), { reason: 'IR 직행', irDirect: true });
  assert.equal(exclusionInput({ reason: '기타', memo: '  다른 연도  기록 ' }).reason, '기타 · 다른 연도 기록');
  assert.ok(exclusionInput({ reason: '배정 불필요', memo: 'x'.repeat(300) }).error);
});

test('가상 화면: 팀장이 자기 팀 구성원을 고치면 저장되고 기록이 남는다, 다른 팀은 막힌다', () => {
  const head = { pseudoMode: 'user', pseudoAs: 'p-head1' };
  const panel = pseudoRequest(head, '/person-panel/consultant/p-con-1');
  assert.ok(panel.permissions.consultant.includes('phone'));
  const saved = pseudoRequest(head, '/person-panel/consultant/p-con-1', { method: 'PATCH', body: { consultant: { phone: '010-0000-9999', capacity: 7 } } });
  assert.equal(saved.consultant.phone, '010-0000-9999');
  assert.equal(saved.last_edit.actor_name, '가상 팀장 한빛');
  assert.throws(() => pseudoRequest(head, '/person-panel/consultant/p-con-1', { method: 'PATCH', body: { consultant: { head_id: null } } }), /권한/);
  assert.throws(() => pseudoRequest(head, '/person-panel/consultant/p-con-4'), /권한|찾을 수 없/); // 마루 팀
  const admin = { pseudoMode: 'admin' };
  const log = pseudoRequest(admin, '/activity').rows.find(row => row.table_name === 'consultants' && row.row_id === 'p-con-1');
  assert.deepEqual(log.changed_keys, ['capacity', 'phone']);
  // 관리자는 팀·소속까지
  const moved = pseudoRequest(admin, '/person-panel/consultant/p-con-1', { method: 'PATCH', body: { consultant: { head_id: 'p-con-h2' } } });
  assert.equal(moved.consultant.head_id, 'p-con-h2');
});
test('가상 화면: 공개 범위에 따라 연락처가 가려지고, 본인은 내 프로필을 고친다', () => {
  const user = { pseudoMode: 'user' };
  const hr = pseudoRequest(user, '/person-panel/profile/p-hr');
  assert.equal(hr.profile.phone, null); assert.ok(hr.profile.masked.includes('phone'));
  assert.deepEqual(hr.permissions.profile, []);
  const me = pseudoRequest(user, '/person-panel/profile/p-user', { method: 'PATCH', body: { profile: { title: '합성 직함' } } });
  assert.equal(me.profile.title, '합성 직함'); assert.equal(me.self, true);
  assert.throws(() => pseudoRequest(user, '/person-panel/contact/p-inv-1'));
});
test('가상 화면: IR 회차 번호를 고치면 경영체가 따라오고, 중복·삭제 보호가 동작한다', () => {
  const admin = { pseudoMode: 'admin' };
  const before = pseudoRequest(admin, '/companies').filter(c => c.ir_round === 18).map(c => c.id);
  assert.throws(() => pseudoRequest(admin, '/ir-events/p-ir-18', { method: 'PATCH', body: { round_number: 17 } }), /이미/);
  const saved = pseudoRequest(admin, '/ir-events/p-ir-18', { method: 'PATCH', body: { round_number: 19 } });
  assert.equal(saved.round_number, 19); assert.equal(saved.moved_companies, before.length);
  const after = pseudoRequest(admin, '/companies').filter(c => c.ir_round === 19).map(c => c.id);
  assert.deepEqual(after.sort(), before.sort());
  assert.equal(pseudoRequest(admin, '/ir-events').find(e => e.id === 'p-ir-18d').round_number, 19); // 마감 일정도 함께
  if (before.length) assert.throws(() => pseudoRequest(admin, '/ir-events/p-ir-18', { method: 'DELETE' }), /곳/);
  pseudoRequest(admin, '/ir-events/p-ir-18?companies=unlink', { method: 'DELETE' });
  assert.equal(pseudoRequest(admin, '/companies').filter(c => c.ir_round === 19).length, 0);
  assert.throws(() => pseudoRequest({ pseudoMode: 'user' }, '/ir-events/p-ir-17', { method: 'PATCH', body: { round_number: 30 } }), /관리자/);
});
test('가상 화면: 미배정에서 빼기·다시 넣기는 관리자만', () => {
  const admin = { pseudoMode: 'admin' };
  const open = pseudoRequest(admin, '/companies').find(awaitingConsultant);
  assert.ok(open, '가상 데이터에 미배정 경영체가 있어야 한다');
  assert.throws(() => pseudoRequest({ pseudoMode: 'user' }, `/companies/${open.id}/assign-exclusion`, { method: 'POST', body: { reason: '배정 불필요' } }), /관리자/);
  const out = pseudoRequest(admin, `/companies/${open.id}/assign-exclusion`, { method: 'POST', body: { reason: 'IR 직행' } });
  assert.equal(out.ir_direct, true);
  assert.equal(awaitingConsultant(pseudoRequest(admin, '/companies').find(c => c.id === open.id)), false);
  pseudoRequest(admin, `/companies/${open.id}/assign-exclusion`, { method: 'DELETE' });
  assert.equal(pseudoRequest(admin, '/companies').find(c => c.id === open.id).assign_excluded_at, null);
});
