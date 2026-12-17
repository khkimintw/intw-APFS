// 가상 화면은 예시 업무 데이터 없이 빈 상태로 시작한다(전사원 테스트용). 예전 예시 기록은 한 번 지우고, 사람이 만든 기록은 남긴다.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makePseudoSeed, PSEUDO_SEED_VERSION, pseudoSampleFiles } from '../modules/pseudoSeed.js';
import { purgeLegacyDemo, LEGACY_DEMO_IDS } from '../modules/pseudoLegacyDemo.js';
import { upgradeSeed, toRecords, ARRAY_COLLECTIONS } from '../modules/pseudoSync.js';
import { personaList } from '../modules/teamScope.js';
import { demoData, makeDemoSeed, PSEUDO_KEY } from './fixtures/pseudoDemo.js';

const store = new Map();
globalThis.window = globalThis.window || {};
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const { pseudoRequest, readPseudoData } = await import('../modules/pseudoApi.js');
const admin = { pseudoMode: 'admin' }, user = { pseudoMode: 'user' };
beforeEach(() => store.clear());

const PERSONAS = ['p-admin', 'p-head1', 'p-owner', 'p-user'];

test('시작 데이터: 예시 업무 데이터 0건, 역할 바꾸기용 가상 계정만', () => {
  const seed = makePseudoSeed();
  for (const name of ['companies', 'sessions', 'reportVersions', 'emails', 'irEvents', 'aiRuns', 'batches', 'audits', 'feedback', 'activity'])
    assert.deepEqual(seed[name], [], name + '는 비어 있어야 함');
  for (const name of ['investorContacts', 'outreachCampaigns', 'outreachMessages', 'outreachParticipants', 'notifications', 'callLogs', 'teamAssignments', 'consultantNotices', 'contactReveals', 'kpiSettings', 'weeklySkips'])
    assert.ok(!seed[name]?.length, name + '는 없어야 함');
  assert.ok(!seed.pseudoApiKeys && !seed.monthlyReports);
  assert.deepEqual(seed.profiles.map(item => item.id).sort(), PERSONAS);
  assert.ok(seed.profiles.every(item => item.display_name.startsWith('가상 ') && item.email.endsWith('@example.invalid') && !item.phone && !item.company_id));
  assert.deepEqual(seed.consultants.map(item => [item.id, item.profile_id, item.is_head]), [['p-con-h1', 'p-head1', true], ['p-con-1', 'p-user', false]]);
  // 역할 바꾸기: 관리자·소유자·팀장·컨설턴트를 고를 수 있다
  const kinds = personaList(seed.profiles, seed.consultants).map(item => item.kind).sort();
  assert.deepEqual(kinds, ['admin', 'admin', 'consultant', 'head']);
  assert.deepEqual(pseudoSampleFiles(makeDemoSeed().companies), []);
  // 예전 예시 id가 새 시작 데이터에 섞이지 않았다(가상 계정 제외)
  for (const [name, ids] of Object.entries(LEGACY_DEMO_IDS)) for (const row of seed[name] || []) assert.ok(!ids.includes(row.id) || ['profiles', 'consultants'].includes(name), name + ':' + row.id);
});

test('빈 가상 화면: 목록 화면이 빈 배열·빈 상태로 열린다', () => {
  assert.deepEqual(pseudoRequest(admin, '/companies'), []);
  assert.deepEqual(pseudoRequest(admin, '/sessions'), []);
  assert.deepEqual(pseudoRequest(admin, '/report-versions'), []);
  assert.deepEqual(pseudoRequest(admin, '/ir-events'), []);
  assert.deepEqual(pseudoRequest(admin, '/delivery-history'), []);
  assert.deepEqual(pseudoRequest(admin, '/investor-contacts'), []);
  assert.deepEqual(pseudoRequest(admin, '/notifications'), { items: [], unread: 0 });
  assert.deepEqual(pseudoRequest(admin, '/pseudo-ai-runs'), []);
  assert.ok(pseudoRequest(admin, '/admin-keys').keys.every(row => !row.is_set), '연동 키 예시 상태 없음');
  assert.equal(pseudoRequest(admin, '/consultants').length, 2);
  assert.deepEqual(pseudoRequest(user, '/companies'), []);
  assert.ok(pseudoRequest(admin, '/team'));
  assert.equal(pseudoRequest(admin, '/me').id, 'p-admin');
  assert.equal(pseudoRequest(user, '/me').id, 'p-user');
});

test('빈 가상 화면에서 처음부터: 경영체 등록 → 배정 → 회차 → 컨설턴트 화면, AC/VC·IR 일정 추가', () => {
  const company = pseudoRequest(admin, '/companies', { method: 'POST', body: { business_name: '테스트 농업회사법인', status: '배정 대기', program_year: 2026 } });
  assert.ok(company.id.startsWith('p-company-'));
  pseudoRequest(admin, '/companies/' + company.id, { method: 'PATCH', body: { consultant_id: 'p-con-1' } });
  assert.equal(pseudoRequest(admin, '/companies/' + company.id).consultant_id, 'p-con-1');
  const session = pseudoRequest(admin, `/companies/${company.id}/sessions`, { method: 'POST', body: { kind: 'diagnosis', round_number: 1, scheduled_on: '2026-12-20', report_status: '미제출' } });
  assert.deepEqual(pseudoRequest(user, '/companies').map(item => item.id), [company.id], '배정한 컨설턴트에게 보임');
  assert.deepEqual(pseudoRequest(user, '/sessions').map(item => item.id), [session.id]);
  const contact = pseudoRequest(admin, '/investor-contacts', { method: 'POST', body: { name: '테스트 심사역', email: 'acvc@example.invalid', org: '테스트벤처스' } });
  assert.deepEqual(pseudoRequest(admin, '/investor-contacts').map(item => item.id), [contact.id]);
  const event = pseudoRequest(admin, '/ir-events', { method: 'POST', body: { kind: 'presentation', round_number: 19, title: '테스트 IR', starts_at: '2027-01-14T05:00:00Z' } });
  assert.deepEqual(pseudoRequest(admin, '/ir-events').map(item => item.id), [event.id]);
  assert.ok(pseudoRequest(admin, '/outreach/' + event.id).event);
});

test('예전(14) 예시 데이터: 예시 기록만 지우고 사람이 만든 기록·가상 계정은 남긴다', () => {
  const old = demoData({ outreach: true, apiKeys: true });
  old.seedVersion = 14;
  // 사람이 만든 기록
  old.companies.unshift({ id: 'p-company-mine-1', business_name: '내가 만든 경영체', consultant_id: 'p-con-2', assigned_consultant_id: 'p-other', status: '배정 대기' });
  old.sessions.push({ id: 'p-session-mine-1', company_id: 'p-company-mine-1', kind: 'diagnosis', round_number: 1 });
  old.sessions.push({ id: 'p-session-mine-2', company_id: 'p-company-1', kind: 'consulting', round_number: 4 }); // 예시 경영체에 만든 회차 → 경영체와 함께 사라짐
  old.investorContacts.push({ id: 'p-inv-mine-1', name: '나인트', email: 'me@example.invalid' });
  old.profiles.push({ id: 'p-person-mine', display_name: '직접 만든 사람', role: 'user', user_kind: 'consultant', approved: true, active: true });
  old.consultants.push({ id: 'p-con-mine', name: '직접 만든 컨설턴트', head_id: 'p-con-h2', active: true });
  old.feedback = [{ id: 'p-fb-mine', message: '의견' }];
  old.notifications = [{ id: 'p-nt-a', event_id: 'p-ir-17', title: '예시 IR 알림' }, { id: 'p-nt-b', title: '내 알림' }];
  old.companies.find(item => item.id === 'p-company-u3').business_name = '사람이 고친 예시'; // 고쳐도 예시에서 온 기록은 지운다
  old.profiles.find(item => item.id === 'p-user').bio = '내가 고친 소개'; // 가상 계정은 남김
  old.pseudoApiKeyEvents = [{ name: 'openai_api_key', action: 'set', actor_name: '가상 관리자', created_at: '2026-12-17T00:00:00Z' }];
  old.pseudoApiKeys.openai_api_key = { is_set: true, last4: 'XXXX', set_by_name: '가상 관리자', set_at: '2026-12-17T00:00:00Z' };
  store.set(PSEUDO_KEY, JSON.stringify(old));

  const d = readPseudoData();
  assert.equal(d.seedVersion, PSEUDO_SEED_VERSION);
  assert.deepEqual(d.companies.map(item => item.id), ['p-company-mine-1']);
  assert.equal(d.companies[0].consultant_id, null, '지운 예시 컨설턴트 배정은 비움');
  assert.equal(d.companies[0].assigned_consultant_id, null);
  assert.deepEqual(d.sessions.map(item => item.id), ['p-session-mine-1']);
  assert.deepEqual(d.investorContacts.map(item => item.id), ['p-inv-mine-1']);
  assert.deepEqual(d.outreachCampaigns, []); assert.deepEqual(d.outreachMessages, []); assert.deepEqual(d.outreachParticipants, []);
  for (const name of ['reportVersions', 'emails', 'irEvents', 'aiRuns']) assert.deepEqual(d[name], [], name);
  assert.deepEqual(d.profiles.map(item => item.id).sort(), [...PERSONAS, 'p-person-mine'].sort());
  assert.equal(d.profiles.find(item => item.id === 'p-user').bio, '내가 고친 소개');
  assert.deepEqual(d.consultants.map(item => item.id).sort(), ['p-con-1', 'p-con-h1', 'p-con-mine']);
  assert.equal(d.consultants.find(item => item.id === 'p-con-mine').head_id, null);
  assert.deepEqual(d.feedback.map(item => item.id), ['p-fb-mine']);
  assert.deepEqual(d.notifications.map(item => item.id), ['p-nt-b']);
  assert.deepEqual(Object.keys(d.pseudoApiKeys), ['openai_api_key'], '연동 키 예시 상태는 지우고 사람이 설정한 키는 남김');
  // 손대지 않은 가상 계정은 새 이름으로
  assert.equal(d.profiles.find(item => item.id === 'p-head1').display_name, '가상 팀장');
  // 지운 예시의 지문은 남겨 둔다: 예전 코드(예전 예시)로 다시 합쳐도 되살아나지 않는다
  const replay = upgradeSeed(d, withVersion(makeDemoSeed()), 14);
  assert.deepEqual(replay.companies.map(item => item.id), ['p-company-mine-1']);
  assert.ok(!replay.sessions.some(item => item.id === 'p-session-1'));
  // 다시 읽어도 그대로
  assert.deepEqual(readPseudoData().companies.map(item => item.id), ['p-company-mine-1']);
});

test('purgeLegacyDemo: 사람이 만든 기록만 있으면 아무것도 지우지 않는다', () => {
  const data = { companies: [{ id: 'p-company-x-1', business_name: 'A' }], sessions: [{ id: 'p-session-x', company_id: 'p-company-x-1' }], profiles: [], consultants: [] };
  const { data: out, removed } = purgeLegacyDemo(data, makePseudoSeed());
  assert.deepEqual(removed, {});
  assert.deepEqual(out.companies, data.companies); assert.deepEqual(out.sessions, data.sessions);
  // 새 시작 데이터의 기록은 모두 공유 저장소 묶음에 속한다
  for (const record of toRecords(makePseudoSeed()).values()) assert.ok(['_meta', '_order', ...ARRAY_COLLECTIONS].includes(record.collection));
});

function withVersion(seed) { return { ...seed, seedVersion: 14 }; }
