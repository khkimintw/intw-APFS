import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STEPS, DEFAULT_STAGES, cleanStages, campaignStages, campaignSteps, activeStepById, stepById, stepLabel, newStage, mergeRemovedStages, inheritStages, tierChoices,
  campaignPayload, contactPayload, recipientsFor, stepState, outreachAlarms, outreachReminders, autoSendPlan, stepDate, parseContactBook,
} from '../modules/outreach.js';
import { testRecipientAllowed, testRecipientProblem, splitPseudoSend, parseTestRecipients, MAX_REAL_PSEUDO_SENDS } from '../modules/pseudoTestMail.js';
import { sendButtonState, sendSummary } from '../modules/outreachComposer.js';
import { handlePseudoOutreach } from '../modules/pseudoOutreach.js';

const event = { id: 'e1', kind: 'presentation', round_number: 10, starts_at: '2026-11-26T04:30:00Z' };
const ids = steps => steps.map(step => step.id);
const withStages = (stages, extra = {}) => ({ id: 'c1', settings: { stages, ...extra }, templates: {}, done: {} });
const five = [...DEFAULT_STAGES, { id: 'acvc_r5', label: 'AC/VC 5차 모집', offset: -4, date: '', upTo: 5, resend: false }];

test('모집 차수: 기본 네 차수 = 예전 고정 단계와 같다', () => {
  const steps = campaignSteps(null);
  assert.deepEqual(ids(steps), ids(STEPS));
  for (const step of steps) {
    const old = STEPS.find(item => item.id === step.id);
    assert.equal(step.label, old.label); assert.equal(step.target, old.target); assert.equal(step.offset, old.offset);
    assert.deepEqual(step.after, old.after); assert.deepEqual(step.until, old.until);
  }
});

test('모집 차수 검사: id·날짜·대상·최소 1개·정렬', () => {
  assert.throws(() => cleanStages([{ id: 'x', offset: -3 }]), /id/);
  assert.throws(() => cleanStages([{ id: 'acvc_r1', offset: 3 }]), /보낼 날/);
  assert.throws(() => cleanStages([{ id: 'acvc_r1', offset: -3, upTo: 21 }]), /대상 차수/);
  assert.throws(() => cleanStages([{ id: 'acvc_r1', offset: -3 }, { id: 'acvc_r1', offset: -4 }]), /id/);
  assert.throws(() => cleanStages([{ id: 'acvc_r1', offset: -3, removed_at: 'x' }]), /하나 이상/);
  assert.throws(() => cleanStages('nope'), /목록/);
  const out = cleanStages([{ id: 'acvc_r2', offset: -5, upTo: '2', date: 'bad' }, { id: 'acvc_r7', offset: -30, label: '  특별   모집 ', resend: true }]);
  assert.deepEqual(ids(out), ['acvc_r7', 'acvc_r2']); // 보낼 날 순서
  assert.equal(out[0].label, '특별 모집'); assert.equal(out[1].date, ''); assert.equal(out[1].upTo, 2); assert.equal(out[1].label, 'AC/VC 2차 모집');
  // 깨진 저장 값은 기본 차수로
  assert.deepEqual(ids(campaignStages({ settings: { stages: [{ id: 'bad' }] } })), ids(DEFAULT_STAGES));
});

test('모집 차수 더하기: 번호·기본 날짜·대상, 보낸 기록의 id는 다시 쓰지 않음', () => {
  const next = newStage(null);
  assert.deepEqual(next, { id: 'acvc_r5', label: 'AC/VC 5차 모집', offset: -4, date: '', upTo: 5, resend: false });
  assert.equal(newStage(null, ['acvc_r9', 'co_all']).id, 'acvc_r10');
  const steps = campaignSteps(withStages(five));
  assert.deepEqual(ids(steps), ['acvc_r1', 'acvc_r2', 'acvc_r3', 'acvc_r4', 'acvc_r5', 'acvc_c1', 'acvc_c2', 'co_all']);
  assert.deepEqual(tierChoices(withStages(five)), [1, 2, 3, 4, 5]);
  assert.deepEqual(tierChoices(null), [1, 2, 3, 4]);
  // 5차 대상 명단 칸 저장(1~20차)
  assert.deepEqual(contactPayload({ tier: '5' }), { tier: 5 });
  assert.throws(() => contactPayload({ tier: 21 }), /1~20차/);
  // 시트 이름 '5차 안내메일'도 차수로 읽는다
  const head = ['운용사', '관련인력', 'e-mail'];
  assert.equal(parseContactBook([{ name: '5차 안내메일', table: [head, ['가', '김가 이사', 'k@a.kr']] }]).rows[0].tier, 5);
});

test('확정 안내 규칙은 차수 순서를 따른다(더하고 지워도)', () => {
  const c = steps => Object.fromEntries(steps.filter(step => step.kind === 'confirm').map(step => [step.id, { after: step.after, until: step.until, target: step.target }]));
  assert.deepEqual(c(campaignSteps(withStages(five))), {
    acvc_c1: { after: ['acvc_r2'], until: ['acvc_r3', 'acvc_r4', 'acvc_r5'], target: '2차 모집까지 확정한 분 먼저' },
    acvc_c2: { after: ['acvc_r3', 'acvc_r4', 'acvc_r5'], until: undefined, target: '3·4·5차 모집 뒤 확정한 분 · 정원 차면 바로' },
  });
  // 2차를 지움(보낸 기록 있음 → 일정에서 뺌): 남은 1·3·4차 기준
  const removed = DEFAULT_STAGES.map(stage => (stage.id === 'acvc_r2' ? { ...stage, removed_at: '2026-11-01T00:00:00Z' } : stage));
  const r = c(campaignSteps(withStages(removed)));
  assert.deepEqual(r.acvc_c1.after, ['acvc_r3']); assert.deepEqual(r.acvc_c1.until, ['acvc_r4']); assert.deepEqual(r.acvc_c2.after, ['acvc_r4']);
  assert.equal(r.acvc_c1.target, '3차 모집까지 확정한 분 먼저');
  // 두 차수만: 1차 뒤 1차 확정, 2차 뒤 2차 확정
  const two = c(campaignSteps(withStages(DEFAULT_STAGES.slice(0, 2))));
  assert.deepEqual(two.acvc_c1, { after: ['acvc_r1'], until: ['acvc_r2'], target: '1차 모집까지 확정한 분 먼저' });
  assert.deepEqual(two.acvc_c2.after, ['acvc_r2']);
  // 한 차수만
  const one = c(campaignSteps(withStages(DEFAULT_STAGES.slice(0, 1))));
  assert.deepEqual(one.acvc_c1.after, ['acvc_r1']); assert.equal(one.acvc_c1.until, undefined); assert.deepEqual(one.acvc_c2.after, ['acvc_r1']);
  // 상태: 5차가 있으면 1차 확정은 3·4·5차 중 하나를 보내면 닫힌다
  const campaign = withStages(five);
  const contacts = [{ id: 'a', org: 'A', name: '가', email: 'a@a.kr', tier: 1 }];
  const ctx = (messages, participants = []) => ({ event, campaign, contacts, participants, messages, companies: [] });
  const sent = step => ({ step, contact_id: 'a', status: 'sent' });
  const confirmed = [{ contact_id: 'a', status: 'confirmed' }];
  assert.equal(stepState(activeStepById('acvc_c1', campaign), ctx([sent('acvc_r1')], confirmed), '2026-11-10').status, 'waiting');
  assert.equal(stepState(activeStepById('acvc_c1', campaign), ctx([sent('acvc_r2')], confirmed), '2026-11-10').status, 'action');
  assert.equal(stepState(activeStepById('acvc_c1', campaign), ctx([sent('acvc_r2'), sent('acvc_r5')], confirmed), '2026-11-23').status, 'closed');
  assert.equal(stepState(activeStepById('acvc_c2', campaign), ctx([sent('acvc_r2'), sent('acvc_r5')], confirmed), '2026-11-23').status, 'action');
});

test('받는 사람: 새 차수의 대상(upTo)·미회신 다시(resend), 일정에서 뺀 차수 받은 분도 받은 것으로', () => {
  const contacts = [
    { id: 't1', org: 'A', name: '일', email: 'a@a.kr', tier: 1 }, { id: 't5', org: 'B', name: '오', email: 'b@b.kr', tier: 5 },
    { id: 't6', org: 'C', name: '육', email: 'c@c.kr', tier: 6 }, { id: 'n', org: 'D', name: '무', email: 'd@d.kr' },
  ];
  const campaign = withStages([{ id: 'acvc_r1', offset: -21, upTo: 1 }, { id: 'acvc_r5', label: 'AC/VC 5차 모집', offset: -10, upTo: 5 }, { id: 'acvc_r6', label: 'AC/VC 6차 모집', offset: -3, upTo: 0, resend: true }]);
  const pick = (id, messages = [], participants = []) => recipientsFor(activeStepById(id, campaign), { event, campaign, contacts, participants, messages, companies: [] }).filter(item => item.selected).map(item => item.id).sort();
  assert.deepEqual(pick('acvc_r5'), ['n', 't1', 't5']); // 차수 없는 분은 3차부터 모두
  const got = [{ step: 'acvc_r1', contact_id: 't1', status: 'sent' }];
  assert.deepEqual(pick('acvc_r5', got), ['n', 't5']);
  assert.deepEqual(pick('acvc_r6', got), ['n', 't1', 't5', 't6']); // 전체 · 미회신 다시
  assert.deepEqual(pick('acvc_r6', got, [{ contact_id: 't1', status: 'declined' }]), ['n', 't5', 't6']);
  // 일정에서 뺀 차수로 받은 분: 받은 것으로 보고, 이름도 보인다
  const removedCampaign = withStages([{ id: 'acvc_r1', offset: -21, upTo: 1, removed_at: '2026-11-01T00:00:00Z' }, { id: 'acvc_r3', offset: -15, upTo: 3 }]);
  const list = recipientsFor(activeStepById('acvc_r3', removedCampaign), { event, campaign: removedCampaign, contacts, participants: [], messages: got, companies: [] });
  assert.equal(list.find(item => item.id === 't1').selected, false);
  assert.ok(list.find(item => item.id === 't1').badges.includes('1차 모집 받음'));
  assert.equal(activeStepById('acvc_r1', removedCampaign), null);
  assert.equal(stepLabel('acvc_r1', removedCampaign), 'AC/VC 1차 모집 (일정에서 뺌)');
  assert.equal(stepById('acvc_r1', removedCampaign).removed_at, '2026-11-01T00:00:00Z');
});

test('지우기: 보낸 차수는 일정에서 뺌으로 남기고, 안 보낸 차수는 그냥 지움 · 새 회차 이어받기', () => {
  const next = DEFAULT_STAGES.filter(stage => !['acvc_r2', 'acvc_r3'].includes(stage.id));
  const merged = mergeRemovedStages(DEFAULT_STAGES, next, ['acvc_r2', 'co_all'], 'NOW');
  assert.deepEqual(merged.map(stage => [stage.id, stage.removed_at || '']), [['acvc_r1', ''], ['acvc_r4', ''], ['acvc_r2', 'NOW']]);
  assert.deepEqual(ids(cleanStages(merged).filter(stage => !stage.removed_at)), ['acvc_r1', 'acvc_r4']);
  const inherited = inheritStages([...merged, { id: 'acvc_r5', label: 'AC/VC 5차 모집', offset: -4, date: '2026-11-22', upTo: 5 }]);
  assert.deepEqual(ids(inherited), ['acvc_r1', 'acvc_r4', 'acvc_r5']);
  assert.ok(inherited.every(stage => stage.date === '' && !stage.removed_at));
  assert.equal(inheritStages(undefined), undefined);
});

test('저장 검사(campaignPayload): 차수와 함께 자동 발송·문안·완료 표시를 그 차수 기준으로', () => {
  const out = campaignPayload({ settings: { stages: five, auto_steps: ['acvc_r5', 'acvc_r9', 'acvc_c1'] }, templates: { acvc_r5: { subject: 's', body: 'b' }, acvc_r9: { subject: 'x', body: 'y' } }, done: { acvc_r5: { note: '건너뜀' } } });
  assert.deepEqual(out.settings.auto_steps, ['acvc_r5']);
  assert.equal(out.settings.stages.length, 5);
  assert.deepEqual(Object.keys(out.templates), ['acvc_r5']);
  assert.deepEqual(Object.keys(out.done), ['acvc_r5']);
  // 차수 없이 보내면 저장된 캠페인 차수 기준
  assert.deepEqual(campaignPayload({ settings: { auto_steps: ['acvc_r5'] } }, withStages(five)).settings.auto_steps, ['acvc_r5']);
  assert.deepEqual(campaignPayload({ settings: { auto_steps: ['acvc_r5'] } }).settings.auto_steps, []);
  assert.throws(() => campaignPayload({ settings: { stages: [] } }), /하나 이상/);
});

test('날짜로 정한 차수·알림·자동 발송이 고친 차수를 따른다', () => {
  const stages = [...DEFAULT_STAGES.filter(stage => stage.id !== 'acvc_r4'), { id: 'acvc_r5', label: 'AC/VC 5차 모집', offset: -6, date: '2026-11-21', upTo: 0, resend: true }];
  const campaign = withStages(stages, { auto_steps: ['acvc_r5', 'acvc_r4'], sender: '가상 매니저' });
  assert.equal(stepDate(activeStepById('acvc_r5', campaign), event), '2026-11-21');
  const contacts = [{ id: 'a', org: 'A', name: '가', email: 'a@a.kr', tier: 1 }];
  const ctx = { event, campaign, contacts, participants: [], messages: [], companies: [] };
  const at = iso => new Date(iso);
  const keys = now => outreachAlarms([ctx], { now: at(now) }).map(alarm => alarm.key);
  assert.ok(keys('2026-11-20T01:00:00Z').includes('outreach:e1:acvc_r5:2026-11-21:eve'));
  assert.ok(!keys('2026-11-18T01:00:00Z').some(key => key.includes('acvc_r4'))); // 지운 4차(D-7)는 알림 없음
  assert.ok(outreachReminders([ctx], '2026-11-21').some(item => item.step === 'acvc_r5' && item.status === 'today'));
  const plans = autoSendPlan([ctx], { now: at('2026-11-21T01:00:00Z') });
  assert.deepEqual(plans.map(plan => plan.step.id), ['acvc_r5']); // 지운 4차는 자동 발송 안 함
  assert.deepEqual(plans[0].recipients.map(item => item.id), ['a']);
});

test('가상 화면 테스트 메일 받는 주소: 내 계정·회사 도메인·등록 주소만', () => {
  const rule = { configured: parseTestRecipients('qa1@example.org, bad, QA2@example.org'), ownEmail: 'Me@Gmail.com', domain: 'intw.co.kr' };
  assert.deepEqual(rule.configured, ['qa1@example.org', 'qa2@example.org']);
  assert.equal(testRecipientAllowed('me@gmail.com', rule), true);
  assert.equal(testRecipientAllowed(' staff@INTW.co.kr ', rule), true);
  assert.equal(testRecipientAllowed('qa2@example.org', rule), true);
  assert.equal(testRecipientAllowed('vc@venture.kr', rule), false);
  assert.equal(testRecipientAllowed('x@notintw.co.kr', rule), false);
  assert.equal(testRecipientAllowed('evil@intw.co.kr.attacker.com', rule), false);
  assert.equal(testRecipientAllowed('preview@local', { ownEmail: 'preview@local' }), false);
  assert.match(testRecipientProblem('', rule), /입력/);
  assert.match(testRecipientProblem('vc@venture.kr', rule), /내 계정 주소/);
  assert.equal(testRecipientProblem('me@gmail.com', rule), '');
});

test('가상 화면 일괄 보내기: 허용 주소만 실제로(최대 20통), 나머지는 가상 기록', () => {
  const rule = { configured: [], ownEmail: 'me@gmail.com' };
  const people = [{ key: 'a', email: 'me@gmail.com' }, { key: 'b', email: 'vc@venture.kr' }, ...Array.from({ length: 25 }, (_, i) => ({ key: 's' + i, email: `s${i}@intw.co.kr` }))];
  const out = splitPseudoSend(people, rule);
  assert.equal(MAX_REAL_PSEUDO_SENDS, 20);
  assert.equal(out.real.length, 20); assert.equal(out.overCap, 6);
  assert.equal(out.simulated.length, 7);
  assert.ok(out.simulated.some(item => item.key === 'b'));
  assert.deepEqual(splitPseudoSend([{ key: 'b', email: 'vc@venture.kr' }], rule).real, []);
});

test('보내기 버튼 글자: 0명일 때·보내는 중·빈 칸·실패 다시 보내기', () => {
  assert.deepEqual(sendButtonState({ selected: 0 }), { label: '받는 사람을 골라 주세요', disabled: true, tone: 'primary' });
  assert.equal(sendButtonState({ selected: 18 }).label, '선택한 18명에게 보내기');
  assert.equal(sendButtonState({ selected: 18 }).disabled, false);
  assert.deepEqual([sendButtonState({ selected: 18, running: true, done: 3, total: 18 }).label, sendButtonState({ selected: 18, running: true }).disabled], ['보내는 중… 3/18', true]);
  assert.equal(sendButtonState({ selected: 2, missing: 1 }).label, '빈 칸 1개를 채워 주세요');
  assert.equal(sendButtonState({ selected: 2, oversize: 1 }).disabled, true);
  assert.equal(sendButtonState({ selected: 2, retry: 2 }).label, '실패한 2명 다시 보내기');
  assert.equal(sendButtonState({ selected: 3, retry: 2 }).label, '선택한 3명에게 보내기');
  const ok = sendSummary({ label: 'AC/VC 1차 모집', rows: Array.from({ length: 18 }, () => ({ state: 'sent' })) });
  assert.deepEqual(ok, { text: '1차 모집 메일 18명에게 보냈어요', sent: 18, failed: 0, close: true });
  const pseudo = sendSummary({ label: 'AC/VC 1차 모집', pseudo: true, rows: [{ state: 'sent', real: true }, { state: 'sent' }, { state: 'sent' }] });
  assert.equal(pseudo.text, '1차 모집 · 가상으로 2명 처리 · 실제로 테스트 주소 1명에게 보냄');
  const failed = sendSummary({ label: 'AC/VC 1차 모집', rows: [{ state: 'sent' }, { state: 'failed' }] });
  assert.equal(failed.close, false); assert.equal(failed.failed, 1);
});

test('가상 화면: 차수 고치기·지우기(보낸 차수는 남김)·실제 발송 기록', () => {
  const d = { irEvents: [{ ...event, id: 'p-ir-1' }], companies: [], notifications: [] };
  const session = { pseudoMode: 'admin' };
  const call = (path, method = 'GET', body = {}) => handlePseudoOutreach(d, session, path, method, body).out;
  const ctx = call('/outreach/p-ir-1');
  const contact = call('/investor-contacts', 'POST', { name: '테스트', email: 'staff@intw.co.kr', tier: 1, org: '테스트벤처' });
  // 실제로 보낸(delivered) 1차 모집 기록
  const sent = call('/outreach/p-ir-1/send', 'POST', { step: 'acvc_r1', recipient_key: 'contact:' + contact.id, subject: '제목', body: '본문', delivered: true, provider_email_id: 'em_1' });
  assert.equal(sent.pseudo_delivered, true); assert.equal(sent.provider_email_id, 'em_1');
  // 5차 더하기
  call('/outreach/p-ir-1', 'PUT', { settings: { stages: five } });
  assert.deepEqual(ids(campaignSteps(d.outreachCampaigns.find(item => item.id === ctx.campaign.id)).filter(step => step.kind === 'recruit')), ['acvc_r1', 'acvc_r2', 'acvc_r3', 'acvc_r4', 'acvc_r5']);
  // 1차(보냄)·2차(안 보냄) 지우기 → 1차는 일정에서 뺌, 2차는 사라짐
  const campaign = call('/outreach/p-ir-1', 'PUT', { settings: { stages: five.filter(stage => !['acvc_r1', 'acvc_r2'].includes(stage.id)), auto_steps: ['acvc_r1', 'acvc_r5'] } });
  const all = campaignStages(campaign);
  assert.deepEqual(all.map(stage => [stage.id, !!stage.removed_at]), [['acvc_r1', true], ['acvc_r3', false], ['acvc_r4', false], ['acvc_r5', false]]);
  assert.deepEqual(campaign.settings.auto_steps, ['acvc_r5']);
  assert.throws(() => call('/outreach/p-ir-1/send', 'POST', { step: 'acvc_r1', recipient_key: 'contact:' + contact.id, subject: 's', body: 'b', again: true }), /단계/);
  // 보낸 기록은 그대로
  assert.equal(d.outreachMessages.filter(item => item.step === 'acvc_r1' && item.contact_id === contact.id).length, 1);
  // 다음 회차는 남은 차수 구조를 이어받는다
  d.irEvents.push({ id: 'p-ir-2', kind: 'presentation', round_number: 11, starts_at: '2026-12-26T04:30:00Z' });
  const nextCtx = call('/outreach/p-ir-2');
  assert.deepEqual(ids(activeStages(nextCtx.campaign)), ['acvc_r3', 'acvc_r4', 'acvc_r5']);
});
const activeStages = campaign => campaignStages(campaign).filter(stage => !stage.removed_at);
