import test from 'node:test';
import assert from 'node:assert/strict';
import { STEPS, stepById, recipientsFor, stepState, outreachReminders, templateVars, renderMail, missingTokens, mailHtml, mailText, defaultSettings, stepTemplate, parseContacts, contactPayload, campaignPayload, stepDate } from '../modules/outreach.js';

const event = { id: 'ev1', round_number: 10, kind: 'presentation', starts_at: '2026-11-26T04:30:00Z' }; // 13:30 KST
const contacts = [
  { id: 'a', org: '가나벤처스', name: '김가나', title: '심사역', email: 'a@x.kr', recent_participant: true, last_year: 2026 },
  { id: 'b', org: '다라파트너스', name: '이다라', email: 'b@x.kr', recent_participant: false, last_year: 2025 },
  { id: 'c', org: '마바캐피탈', name: '박마바', email: 'c@x.kr', recent_participant: false, last_year: 2021 },
  { id: 'd', org: '사아', name: '최사아', email: '', recent_participant: true, last_year: 2026 },
];
const companies = [
  { id: 'k1', business_name: '청년딸기농장', ir_round: 10, status: '진행', contact_name: '정담당', contact_email: 'k1@x.kr' },
  { id: 'k2', business_name: '바다향수산', ir_round: 10, status: '포기', contact_email: 'k2@x.kr' },
  { id: 'k3', business_name: '다른회차', ir_round: 9, status: '진행', contact_email: 'k3@x.kr' },
  { id: 'k4', business_name: '메일없음농원', ir_round: 10, status: '진행' },
];
const sent = (step, extra) => ({ step, status: 'sent', ...extra });
const sel = list => list.filter(item => item.selected).map(item => item.id);

test('steps are dated from the IR day in Seoul', () => {
  assert.equal(stepDate(stepById('acvc_r1'), event), '2026-11-05');
  assert.equal(stepDate(stepById('acvc_r2'), event), '2026-11-08');
  assert.equal(stepDate(stepById('acvc_r3'), event), '2026-11-11');
  assert.equal(stepDate(stepById('acvc_r4'), event), '2026-11-19');
  assert.equal(stepDate(stepById('co_c1'), event), '2026-11-05');
  assert.equal(defaultSettings(event).reply_by, '2026-11-18');
  assert.equal(defaultSettings(event).title, '2026년 정기 10차 사업설명회(IR)');
  assert.equal(STEPS.length, 9);
});

test('recruit waves expand and skip people already invited or answered', () => {
  const ctx = { event, contacts, participants: [], messages: [], companies };
  assert.deepEqual(sel(recipientsFor(stepById('acvc_r1'), ctx)), ['a']); // d has no email
  const after1 = { ...ctx, messages: [sent('acvc_r1', { contact_id: 'a' })] };
  assert.deepEqual(sel(recipientsFor(stepById('acvc_r2'), after1)), ['b']);
  assert.deepEqual(sel(recipientsFor(stepById('acvc_r3'), after1)).sort(), ['b', 'c']);
  const answered = { ...after1, participants: [{ contact_id: 'a', status: 'applied' }, { contact_id: 'c', status: 'declined' }] };
  assert.deepEqual(sel(recipientsFor(stepById('acvc_r4'), answered)), ['b']);
  const a = recipientsFor(stepById('acvc_r4'), answered).find(item => item.id === 'a');
  assert.ok(a.badges.includes('1차 모집 받음') && a.badges.includes('참여 회신'));
  assert.equal(a.greeting, '김가나 심사역님');
});

test('confirmation mails go to confirmed people once (replied-only people wait for 확정)', () => {
  const ctx = { event, contacts, companies, participants: [{ contact_id: 'a', status: 'confirmed' }, { contact_id: 'b', status: 'confirmed' }, { contact_id: 'c', status: 'applied' }], messages: [sent('acvc_c1', { contact_id: 'b' })] };
  assert.deepEqual(sel(recipientsFor(stepById('acvc_c2'), ctx)), ['a']);
});

test('company steps use the round companies and skip 포기', () => {
  const ctx = { event, contacts, participants: [], messages: [], companies };
  const list = recipientsFor(stepById('co_c1'), ctx);
  assert.deepEqual(list.map(item => item.id).sort(), ['k1', 'k4']);
  assert.deepEqual(sel(list), ['k1']);
  assert.equal(list.find(item => item.id === 'k1').greeting, '정담당님');
  const later = { ...ctx, messages: [sent('co_c1', { company_id: 'k1' })] };
  assert.deepEqual(sel(recipientsFor(stepById('co_each'), later)), []);
  assert.deepEqual(sel(recipientsFor(stepById('co_all'), later)), ['k1']);
});

test('states and reminders: dated, event-driven, done, ended', () => {
  const ctx = { event, campaign: { done: {} }, contacts, participants: [], messages: [], companies };
  assert.equal(stepState(stepById('acvc_r1'), ctx, '2026-11-01').status, 'upcoming');
  assert.equal(stepState(stepById('acvc_r1'), ctx, '2026-11-05').status, 'today');
  assert.equal(stepState(stepById('acvc_r1'), ctx, '2026-11-07').status, 'overdue');
  assert.equal(stepState(stepById('acvc_r1'), { ...ctx, campaign: { done: { acvc_r1: { at: 'x' } } } }, '2026-11-07').status, 'done');
  assert.equal(stepState(stepById('acvc_c1'), ctx, '2026-11-10').status, 'waiting');
  const replied = { ...ctx, messages: [sent('acvc_r2', { contact_id: 'b' })], participants: [{ contact_id: 'b', status: 'confirmed' }] };
  assert.equal(stepState(stepById('acvc_c1'), replied, '2026-11-10').status, 'action');
  const third = { ...replied, messages: [...replied.messages, sent('acvc_r3', { contact_id: 'c' })] };
  assert.equal(stepState(stepById('acvc_c1'), third, '2026-11-12').status, 'closed');
  assert.equal(stepState(stepById('acvc_c2'), third, '2026-11-12').status, 'action');
  assert.equal(stepState(stepById('acvc_r1'), ctx, '2026-11-27').status, 'ended');
  const reminders = outreachReminders([ctx], '2026-11-05');
  assert.deepEqual(reminders.map(item => item.step).sort(), ['acvc_r1', 'co_c1']);
  assert.match(reminders[0].message, /오늘/);
  assert.deepEqual(outreachReminders([ctx], '2026-11-27'), []);
  assert.equal(outreachReminders([ctx], '2026-11-06').find(item => item.step === 'acvc_r1').message, '1일 지남 · 아직 안 보냄');
});

test('template fills every token for the example mail', () => {
  const settings = { ...defaultSettings(event), sender: '최가은 매니저' };
  const recipient = recipientsFor(stepById('acvc_r1'), { event, contacts, participants: [], messages: [], companies }).find(item => item.id === 'a');
  const vars = templateVars({ event, settings, recipient });
  const mail = renderMail(stepTemplate({}, stepById('acvc_r1')), vars);
  assert.match(mail.body, /11\/26일 \(목\) 13:30 ~ 17:00 <2026년 정기 10차 사업설명회\(IR\) 개최>/);
  assert.match(mail.body, /11\/18\(수\)까지 회신/);
  assert.match(mail.body, /일시 : 2026\. 11\. 26\.\(목\)/);
  assert.match(mail.body, /\(주\)인트윈 최가은 매니저\nwww\.intw\.co\.kr/);
  assert.match(mail.body, /\{\{이미지\}\}/);
  assert.equal(mail.subject, '[인트윈] 농금원_11/26 (목)_2026년 정기 10차 사업설명회(IR) 심사(AC/VC) 참석 가능여부 요청의 건 (회신요청, ~11/18(수) 까지)');
  assert.deepEqual(missingTokens(stepTemplate({}, stepById('acvc_r1')).body, vars), []);
  const confirm = renderMail(stepTemplate({}, stepById('acvc_c1')), vars);
  assert.equal(confirm.subject, '[인트윈] 11.26 (목) 농업정책보험금융원 2026년 정기 10차 사업설명회(IR) 개최 행사 AC/VC 확정 안내의 건');
  assert.match(confirm.body, /행사명 : 농림수산식품경영체 정기 10차 사업설명회\(IR\)\n일시 : 2026\.11\.26 \(목\)/);
  assert.match(confirm.body, /수당 : 20만원 \(8\.8% 포함/);
  assert.match(confirm.body, /최가은 드림\./);
  assert.deepEqual(missingTokens(stepTemplate({}, stepById('acvc_c1')).body, vars), []);
  assert.deepEqual(missingTokens('{{없는칸}} {{보내는사람}}', { 보내는사람: '' }), ['없는칸', '보내는사람']);
  const custom = stepTemplate({ templates: { acvc_r1: { subject: '바꾼 제목', body: '', attachments: [{ path: 'x/y.png' }] } } }, stepById('acvc_r1'));
  assert.equal(custom.subject, '바꾼 제목');
  assert.match(custom.body, /심사로 가능하신 분들은/);
  assert.equal(custom.attachments.length, 1);
});

test('html puts inline images at the image line and escapes text', () => {
  const html = mailHtml('안녕 <b>\n[개요]\n{{이미지}}\n끝', ['poster-1']);
  assert.match(html, /안녕 &lt;b&gt;<br>/);
  assert.match(html, /<b>\[개요\]<\/b>/);
  assert.ok(html.indexOf('cid:poster-1') < html.indexOf('끝'));
  assert.match(mailHtml('본문만', ['p']), /본문만<br><img src="cid:p"/);
  assert.equal(mailText('a\n\n{{이미지}}\n\nb'), 'a\n\nb');
});

test('pasted AC/VC list with header or plain columns', () => {
  const withHead = parseContacts('운용사\t이름\t직책\t이메일\t연락처\t최근 참여\t참여년도\nA벤처\t홍길동\t이사\tHONG@A.KR\t010-1\tO\t2025\nB\t무메일\t\t\t\t\t');
  assert.equal(withHead.rows.length, 1);
  assert.equal(withHead.skipped, 1);
  assert.deepEqual(withHead.rows[0], { org: 'A벤처', name: '홍길동', title: '이사', email: 'hong@a.kr', phone: '010-1', recent_participant: true, last_year: 2025, note: null });
  const plain = parseContacts('C투자\t김\t\tk@c.kr');
  assert.equal(plain.rows[0].org, 'C투자');
  assert.equal(plain.rows[0].recent_participant, false);
  assert.throws(() => contactPayload({ name: 'x', email: 'bad' }, { create: true }), /이메일/);
  assert.deepEqual(contactPayload({ last_year: '2024', recent_participant: true }), { last_year: 2024, recent_participant: true });
});

test('campaign payload keeps known fields only', () => {
  const out = campaignPayload({ settings: { place: '여기', quota: '500', evil: 1, reply_by: 'nope' }, templates: { acvc_r1: { subject: 's', body: 'b', attachments: [{ path: 'c/1.png', name: 'p.png', size: 10, type: 'image/png', inline: true }, { path: 5 }] }, hack: {} }, done: { co_all: { note: '건너뜀' } } });
  assert.deepEqual(out.settings, { place: '여기', quota: 100, reply_by: '' });
  assert.deepEqual(Object.keys(out.templates), ['acvc_r1']);
  assert.equal(out.templates.acvc_r1.attachments.length, 1);
  assert.equal(out.templates.acvc_r1.attachments[0].inline, true);
  assert.equal(out.done.co_all.note, '건너뜀');
});

test('steps marked done outside the system still open the next step', () => {
  const ctx = { event, campaign: { done: { acvc_r2: { at: 'x' } } }, contacts, companies, participants: [{ contact_id: 'b', status: 'confirmed' }], messages: [] };
  assert.equal(stepState(stepById('acvc_c1'), ctx, '2026-11-10').status, 'action');
  const later = { ...ctx, campaign: { done: { acvc_r2: { at: 'x' }, acvc_r3: { at: 'y' } } } };
  assert.equal(stepState(stepById('acvc_c1'), later, '2026-11-12').status, 'closed');
  assert.equal(stepState(stepById('acvc_c2'), later, '2026-11-12').status, 'action');
});

test('parseContactSheet reads the VC 모집 명단 layout (sections, repeated headers, name+title)', async () => {
  const { parseContactSheet } = await import('../modules/outreach.js');
  const out = parseContactSheet([
    [], ['심사역(VC) 모집'], ['□ 2022년 신규선정 운용사'],
    ['운용사', '조합상태', '관련인력', '전 화', '휴대폰', 'e-mail'],
    ['가온벤처스', '운용중', '김가온 대표', '02-000-0000', '', 'kim@example.com'],
    ['가온벤처스', '운용중', '이나래 부사장(대펀)', '02-000-0000', '010-0000-0000', 'Lee@Example.com / lee2@example.com'],
    ['□ 2024년 신규선정 운용사'],
    ['운용사', '조합상태', '관련인력', '전 화', '휴대폰', 'e-mail'],
    ['나래투자', '운용중', '김가온 이사', '', '', 'kim@example.com'],
    ['나래투자', '운용중', '박빈칸', '', '', ''],
  ]);
  assert.equal(out.rows.length, 2);
  const kim = out.rows.find(row => row.email === 'kim@example.com');
  assert.deepEqual([kim.org, kim.name, kim.title, kim.last_year], ['나래투자', '김가온', '이사', 2024]);
  const lee = out.rows.find(row => row.email === 'lee@example.com');
  assert.deepEqual([lee.name, lee.title, lee.phone, lee.last_year], ['이나래', '부사장(대펀)', '010-0000-0000', 2022]);
  assert.equal(out.skipped, 1);
});

test('outreachAlarms: 전날·당일 10시, 시간 설정, 지난 날, 정원 참', async () => {
  const { outreachAlarms, recipientsFor, stepById: byId } = await import('../modules/outreach.js');
  const ev = { id: 'e1', kind: 'presentation', round_number: 10, starts_at: '2026-11-26T04:30:00Z' }; // 11/26, 1차 모집 D-21 = 11/05
  const ctx = { event: ev, campaign: { settings: { quota: 2 }, done: {} }, contacts: [], participants: [], messages: [], companies: [] };
  const at = iso => new Date(iso);
  assert.deepEqual(outreachAlarms([ctx], { now: at('2026-11-04T00:59:00Z') }).map(a => a.key), []); // 11/04 09:59 KST
  assert.deepEqual(outreachAlarms([ctx], { now: at('2026-11-04T01:00:00Z') }).map(a => a.key), ['outreach:e1:acvc_r1:2026-11-05:eve', 'outreach:e1:co_c1:2026-11-05:eve']);
  assert.deepEqual(outreachAlarms([ctx], { now: at('2026-11-04T01:00:00Z'), dayBefore: false }), []);
  assert.equal(outreachAlarms([ctx], { now: at('2026-11-05T05:35:00Z'), time: '14:36' }).length, 0); // 14:35 < 14:36
  assert.deepEqual(outreachAlarms([ctx], { now: at('2026-11-05T05:36:00Z'), time: '14:36' }).map(a => a.key.split(':').slice(2).join(':')), ['acvc_r1:2026-11-05:day', 'co_c1:2026-11-05:day']);
  // 정원 2명이 확정되면: 남은 모집 알림은 멈추고 확정 메일 알림
  const full = { ...ctx, contacts: [{ id: 'a', org: '가', email: 'a@x.kr', name: 'A' }, { id: 'b', org: '나', email: 'b@x.kr', name: 'B' }, { id: 'c', org: '가', email: 'c@x.kr', name: 'C', last_year: 2026 }],
    participants: [{ contact_id: 'a', status: 'confirmed' }, { contact_id: 'b', status: 'confirmed' }] };
  const alarms = outreachAlarms([full], { now: at('2026-11-08T01:00:00Z') });
  assert.ok(alarms.some(a => a.kind === 'outreach_full'));
  assert.ok(!alarms.some(a => a.step === 'acvc_r2'));
  // 같은 운용사가 확정된 C는 모집 추천에서 빠진다
  const partial = { ...full, participants: [{ contact_id: 'a', status: 'confirmed' }] };
  const r2 = recipientsFor(byId('acvc_r2'), partial).find(item => item.id === 'c');
  assert.equal(r2.selected, false);
  assert.ok(r2.badges.includes('같은 운용사 선정됨'));
});

test('decideResponse: 선착순 자동 확정, 애매하면 확인 필요', async () => {
  const { decideResponse } = await import('../modules/outreach.js');
  const contacts = [{ id: 'a', org: '가온벤처스', name: 'A' }, { id: 'b', org: '(주)가온벤처스', name: 'B' }, { id: 'c', org: '나래', name: 'C' }, { id: 'd', org: '', name: 'D' }];
  const base = { contacts, quota: 2, auto: true };
  assert.equal(decideResponse({ ...base, answer: 'yes', contact: contacts[0], participants: [] }).status, 'confirmed');
  const same = decideResponse({ ...base, answer: 'yes', contact: contacts[1], participants: [{ contact_id: 'a', status: 'confirmed' }] });
  assert.deepEqual([same.status, same.review], ['applied', true]); assert.match(same.reason, /같은 운용사.*A님/);
  const full = decideResponse({ ...base, answer: 'yes', contact: contacts[2], participants: [{ contact_id: 'a', status: 'confirmed' }, { contact_id: 'x', status: 'confirmed' }] });
  assert.deepEqual([full.status, full.review], ['applied', true]);
  assert.equal(decideResponse({ ...base, answer: 'yes', contact: contacts[3], participants: [] }).review, true);
  assert.deepEqual(decideResponse({ ...base, auto: false, answer: 'yes', contact: contacts[2], participants: [] }).status, 'applied');
  const back = decideResponse({ ...base, answer: 'no', contact: contacts[0], current: 'confirmed', participants: [] });
  assert.deepEqual([back.status, back.review], ['declined', true]);
  assert.equal(decideResponse({ ...base, answer: 'yes', contact: contacts[0], current: 'confirmed', participants: [] }).changed, false);
});

test('mail buttons: {{응답버튼}} 자리에 받는 분 링크, 없으면 맨 끝, 미리보기는 모양만', async () => {
  const { mailHtml, mailText } = await import('../modules/outreach.js');
  const body = '안녕하세요\n{{응답버튼}}\n감사합니다';
  const html = mailHtml(body, [], 'https://x.test/r/abc');
  assert.match(html, /href="https:\/\/x\.test\/r\/abc\?a=yes"/); assert.ok(html.indexOf('참석 가능') < html.indexOf('감사합니다'));
  assert.match(mailHtml('본문만', [], 'https://x.test/r/abc'), /r\/abc\?a=no/);
  assert.match(mailHtml(body), /href="#"/);
  assert.doesNotMatch(mailHtml(body, [], null), /참석 가능|응답버튼/);
  assert.match(mailText(body, 'https://x.test/r/abc'), /참석 가능: https:\/\/x\.test\/r\/abc\?a=yes/);
  assert.doesNotMatch(mailText(body), /응답버튼/);
});

test('autoSendPlan: 켠 모집 단계만, 보낼 날 알림 시각 이후, 빈칸이면 막음', async () => {
  const { autoSendPlan, campaignPayload } = await import('../modules/outreach.js');
  assert.deepEqual(campaignPayload({ settings: { auto_steps: ['acvc_r1', 'acvc_c1', 'x'], auto_confirm: true } }).settings, { auto_steps: ['acvc_r1'], auto_confirm: 'on' });
  const ev = { id: 'e1', kind: 'presentation', round_number: 10, starts_at: '2026-11-26T04:30:00Z' }; // 1차 모집 11/05
  const contacts = [{ id: 'a', org: '가', name: 'A', email: 'a@x.kr', recent_participant: true, last_year: 2026 }];
  const ctx = on => ({ event: ev, campaign: { id: 'c1', settings: { quota: 10, sender: '홍길동', reply_by: '2026-11-12', auto_steps: on }, templates: {}, done: {} }, contacts, participants: [], messages: [], companies: [] });
  const at = iso => new Date(iso);
  assert.equal(autoSendPlan([ctx([])], { now: at('2026-11-05T02:00:00Z') }).length, 0);
  assert.equal(autoSendPlan([ctx(['acvc_r1'])], { now: at('2026-11-05T00:59:00Z') }).length, 0); // 09:59
  const plan = autoSendPlan([ctx(['acvc_r1'])], { now: at('2026-11-05T01:00:00Z') });
  assert.equal(plan.length, 1); assert.deepEqual(plan[0].recipients.map(r => r.id), ['a']); assert.deepEqual(plan[0].problems, []);
  const noSender = ctx(['acvc_r1']); delete noSender.campaign.settings.sender;
  assert.match(autoSendPlan([noSender], { now: at('2026-11-05T01:00:00Z') })[0].problems[0], /보내는사람/);
  const sent = { ...ctx(['acvc_r1']), messages: [{ step: 'acvc_r1', contact_id: 'a', status: 'sent' }] };
  assert.equal(autoSendPlan([sent], { now: at('2026-11-05T01:00:00Z') }).length, 0);
});

test('경영체 확정 메일: 실제 문안, 회차 값 칸, 비어 있으면 막음', async () => {
  const { stepTemplate, stepById: byId, templateVars, renderMail, missingTokens, campaignSettings, mailHtml } = await import('../modules/outreach.js');
  const ev = { id: 'e', kind: 'presentation', round_number: 11, starts_at: '2026-12-23T04:30:00Z' };
  const tpl = stepTemplate({}, byId('co_c1'));
  const settings = { ...campaignSettings({ settings: { sender: '최가은 매니저' } }, ev), site_reply_to: 'eun@intw.co.kr' };
  const vars = templateVars({ event: ev, settings, recipient: { kind: 'company', name: '가나농장', greeting: '홍길동님' } });
  assert.deepEqual(missingTokens(tpl.subject + tpl.body, vars).sort(), ['줌링크', '줌암호', '회의ID']);
  const full = templateVars({ event: ev, settings: { ...settings, zoom_link: 'https://zoom.us/j/1', zoom_id: '1', zoom_pw: 'x' }, recipient: { kind: 'company', name: '가나농장' } });
  const mail = renderMail(tpl, full);
  assert.equal(mail.subject, '[인트윈] (농업정책보험금융원) 2026 정기 11차 사업설명회(IR) (12/23) 참여 확정 안내의 건');
  assert.match(mail.body, /IR 최종 발표 자료는 12\/17일 \(목\)까지/);
  assert.match(mail.body, /회신 메일 : eun@intw\.co\.kr/);
  assert.match(mail.body, /안내교육 : 2026\.12\.21 \(월\)/);
  assert.match(mail.body, /최가은 드림\./);
  const html = mailHtml(mail.body, ['a', 'b']);
  assert.match(html, /<b>1\. \[사업설명회\(IR\) 참여 경영체 안내\]<\/b>/);
  assert.match(html, /<a href="https:\/\/zoom\.us\/j\/1">/);
  assert.ok(html.indexOf('cid:a') > html.indexOf('식순') && html.indexOf('cid:b') < html.indexOf('5. [행사 당일'));
});

test('응답 화면: 대리 참석·차수별 명단·확정 메일은 응답 주소로', async () => {
  const { decideResponse, parseContactBook, recipientsFor, stepById: byId, mailText, mailHtml } = await import('../modules/outreach.js');
  const contacts = [{ id: 'a', org: '(주)가나투자', name: '가A' }, { id: 'b', org: '다라벤처스', name: '다B' }];
  // 같은 운용사 대리 → 자동 확정, 다른 운용사 대리 → 확인 필요
  let out = decideResponse({ answer: 'proxy', detail: { name: '홍길동', org: '다라벤처스' }, contact: contacts[1], contacts, participants: [], quota: 3, auto: true });
  assert.equal(out.status, 'confirmed'); assert.match(out.reason, /대리 참석: 홍길동/);
  out = decideResponse({ answer: 'proxy', detail: { name: '김대리', org: '마바투자' }, contact: contacts[1], contacts, participants: [], quota: 3, auto: true });
  assert.equal(out.status, 'applied'); assert.equal(out.review, true); assert.match(out.reason, /다른 운용사/);
  // 확정된 분이 대리로 바꾸면 상태는 그대로, 확인 필요
  out = decideResponse({ answer: 'proxy', detail: { name: '홍', org: '가나투자' }, contact: contacts[0], current: 'confirmed', currentResponse: { answer: 'yes' }, contacts, participants: [], auto: true });
  assert.equal(out.status, 'confirmed'); assert.equal(out.review, true); assert.equal(out.keep, true);
  // 버튼 세 개
  assert.match(mailText('본문\n{{응답버튼}}', 'https://x/r/t'), /대리 참석: https:\/\/x\/r\/t\?a=proxy/);
  assert.match(mailHtml('{{응답버튼}}', [], 'https://x/r/t'), /a=proxy/);
  // 시트 이름으로 차수, 여러 시트면 앞 차수
  const head = ['운용사', '조합명', '관련인력', '휴대폰', 'e-mail'];
  const book = parseContactBook([
    { name: '1차 안내메일', table: [head, ['가나투자', '펀드1', '김가나 이사(대펀)', '010-1', 'k@a.kr']] },
    { name: '3차 안내메일', table: [head, ['다라벤처스', '펀드2', '이다라 팀장', '', 'l@b.kr'], ['가나투자', '펀드1', '김가나 이사', '', 'K@a.kr'], ['무소속투자', '', '박무', '', '']] },
  ]);
  assert.equal(book.rows.length, 2); assert.equal(book.skipped, 1);
  assert.deepEqual(book.rows.map(row => [row.email, row.tier, row.title]), [['k@a.kr', 1, '이사(대펀)'], ['l@b.kr', 3, '팀장']]);
  // 차수 규칙: 1차는 tier 1만, 3차는 3차까지
  const event = { id: 'e', kind: 'presentation', starts_at: '2026-12-23T04:30:00Z' };
  const people = [{ id: 'p1', org: 'A', name: '일', email: 'a@a.kr', tier: 1 }, { id: 'p3', org: 'B', name: '삼', email: 'b@b.kr', tier: 3 }, { id: 'p0', org: 'C', name: '영', email: 'c@c.kr', recent_participant: true }];
  const pick = id => recipientsFor(byId(id), { event, campaign: {}, contacts: people, participants: [], messages: [] }).filter(item => item.selected).map(item => item.id).sort();
  assert.deepEqual(pick('acvc_r1'), ['p0', 'p1']);
  assert.deepEqual(pick('acvc_r2'), ['p1']); // 차수 없는 분은 기존처럼 참여 연도로
  assert.deepEqual(pick('acvc_r3'), ['p0', 'p1', 'p3']);
  // 대리 참석 확정 → 확정 메일은 대리인 주소·이름으로
  const confirm = recipientsFor(byId('acvc_c1'), { event, campaign: {}, contacts: people, participants: [{ contact_id: 'p1', status: 'confirmed', response: { answer: 'proxy', name: '홍길동', title: '심사역', org: 'A', email: 'hong@a.kr' } }], messages: [] }).find(item => item.id === 'p1');
  assert.equal(confirm.email, 'hong@a.kr'); assert.equal(confirm.greeting, '홍길동 심사역님'); assert.equal(confirm.selected, true);
});

test('응답 화면 입력 확인', async () => {
  const { readResponseForm, checkResponse } = await import('../modules/outreachResponse.js');
  const form = entries => ({ get: key => entries[key] ?? null });
  const info = { name: '김가나', org: '가나투자', email: 'k@a.kr', phone_tail: '1234' };
  assert.equal(checkResponse(readResponseForm(form({ answer: 'no' })), info), '');
  assert.match(checkResponse(readResponseForm(form({ answer: 'yes' })), info), /동의/);
  assert.equal(checkResponse(readResponseForm(form({ answer: 'yes', consent: 'yes' })), info), '');
  assert.match(checkResponse(readResponseForm(form({ answer: 'yes', consent: 'yes' })), { ...info, phone_tail: null }), /연락처/);
  assert.match(checkResponse(readResponseForm(form({ answer: 'proxy', consent: 'yes', px_name: '홍', px_org: '가나', px_email: 'h@a.kr' })), info), /연락처/);
  const proxy = readResponseForm(form({ answer: 'proxy', consent: 'yes', px_name: '홍', px_org: '가나', px_phone: '010-1111-2222', px_email: 'h@a.kr', me_name: '무시' }));
  assert.equal(checkResponse(proxy, info), ''); assert.equal(proxy.detail.name, '홍');
});

test('명단 정리: 이름에 붙은 직급, 같은 운용사 다른 표기', async () => {
  const { parseContactSheet, normOrg } = await import('../modules/outreach.js');
  const out = parseContactSheet([['운용사', '관련인력', 'e-mail'], ['농협은행', '박민욱차장(대펀)', 'a@a.kr'], ['나이스', '이슬기부문장 (관리인력)', 'b@b.kr'], ['소풍', '소담', 'c@c.kr'], ['x', '최고', 'd@d.kr']]);
  assert.deepEqual(out.rows.map(row => [row.name, row.title]), [['박민욱', '차장(대펀)'], ['이슬기', '부문장(관리인력)'], ['소담', null], ['최고', null]]);
  assert.equal(normOrg('BNK(비엔케이)벤처투자'), normOrg('비엔케이벤처투자'));
  assert.equal(normOrg('로이투자파트너스(구.㈜세종벤처파트너스)'), normOrg('로이투자파트너스'));
  assert.equal(normOrg('이크럭스벤처파트너스(유) (공동업무집행조합원)'), normOrg('이크럭스벤처파트너스'));
  assert.equal(normOrg('케이프투자증권㈜'), normOrg('케이프투자증권'));
  assert.equal(normOrg('아이엠투자파트너스(iM, 구.하이투자파트너스)'), normOrg('아이엠투자파트너스'));
  assert.notEqual(normOrg('비하이인베스트먼트'), normOrg('비엔케이벤처투자'));
});
