import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { readResponseForm, checkResponse, responseRecord, reportedChanges, attendeeDiffers, attendeeOf, confirmRecipient } from '../modules/outreachResponse.js';
import { recipientsFor, stepById } from '../modules/outreach.js';
import { handlePseudoOutreach } from '../modules/pseudoOutreach.js';

// 가상 인물·주소만 쓴다(실제 이름·이메일 없음).
const contact = { id: 'c1', name: '김가온', org: '가온벤처스', title: '심사역', email: 'gaon@example.invalid', phone: '010-1111-1234' };
const form = entries => ({ get: key => entries[key] ?? null });
const info = { name: contact.name, org: contact.org, email: contact.email, phone_tail: '1234' };

test('응답 화면 입력: 받는 분 정보 확인값(self)과 실제 참석자를 따로 읽고 검사한다', () => {
  const proxy = readResponseForm(form({ answer: 'proxy', consent: 'yes', px_name: '홍길동', px_org: '가온벤처스', px_phone: '010-2222-3333', px_email: 'hong@example.invalid', me_name: '김가온', me_email: 'new@example.invalid' }));
  assert.equal(proxy.detail.name, '홍길동'); assert.equal(proxy.detail.self.email, 'new@example.invalid');
  assert.equal(checkResponse(proxy, info), '');
  // 대리 참석인데 받는 분 본인 이름을 적으면 '참석 가능'으로 안내
  const same = readResponseForm(form({ answer: 'proxy', consent: 'yes', px_name: '김 가온', px_org: 'x', px_phone: '010-2222-3333', px_email: 'h@example.invalid' }));
  assert.match(checkResponse(same, info), /참석 가능/);
  // 받는 분 확인값의 이메일·연락처 형식도 본다
  const bad = readResponseForm(form({ answer: 'proxy', consent: 'yes', px_name: '홍길동', px_org: 'x', px_phone: '010-2222-3333', px_email: 'h@example.invalid', me_email: 'nope' }));
  assert.match(checkResponse(bad, info), /받는 분 이메일/);
  assert.match(checkResponse(readResponseForm(form({ answer: 'yes', consent: 'yes', me_phone: 'abc' })), info), /연락처/);
  // 대리 참석 필수 칸 안내는 '실제 참석하실 분'
  assert.match(checkResponse(readResponseForm(form({ answer: 'proxy', consent: 'yes', px_org: 'x' })), info), /실제 참석하실 분의 성함/);
});

test('실참여자 다름·정보 수정 요청 판단', () => {
  assert.equal(attendeeDiffers(contact, { name: '김 가온' }), false);
  assert.equal(attendeeDiffers(contact, { name: '홍길동' }), true);
  assert.equal(attendeeDiffers(contact, { name: '' }), false);
  assert.deepEqual(reportedChanges(contact, { name: '김가온', email: 'NEW@example.invalid', phone: '010 1111 1234', title: '' }), { email: { from: contact.email, to: 'new@example.invalid' } });
  assert.equal(reportedChanges(contact, { name: '김가온', phone: '010-1111-1234' }), null);
  // 본인 참석 + 이메일만 바뀜 → 같은 분의 정보 수정
  const yes = responseRecord({ answer: 'yes', contact, detail: { name: '김가온', email: 'new@example.invalid', phone: '' } });
  assert.equal(yes.actual_differs, false); assert.equal(yes.actual_attendee, null); assert.deepEqual(Object.keys(yes.reported_info), ['email']);
  // '참석 가능'인데 다른 사람 이름을 적음 → 실참여자 다름, 받는 분 정보 수정으로 보지 않음
  const other = responseRecord({ answer: 'yes', contact, detail: { name: '이누리', email: 'nuri@example.invalid', org: '가온벤처스' } });
  assert.equal(other.actual_differs, true); assert.equal(other.actual_attendee.name, '이누리'); assert.equal(other.reported_info, null);
  // 대리 참석 + 받는 분 직책 수정
  const px = responseRecord({ answer: 'proxy', contact, detail: { name: '홍길동', org: '가온벤처스', email: 'hong@example.invalid', phone: '010-2222-3333', self: { name: '김가온', title: '수석심사역' } } });
  assert.equal(px.actual_differs, true); assert.equal(px.actual_attendee.email, 'hong@example.invalid');
  assert.deepEqual(px.reported_info, { title: { from: '심사역', to: '수석심사역' } });
  const no = responseRecord({ answer: 'no', contact });
  assert.equal(no.actual_differs, false); assert.equal(no.reported_info, null);
});

test('확정 메일 받는 사람: 실제 참석자에게, 받은 분은 참조', () => {
  const part = { contact_id: 'c1', status: 'confirmed', response: { answer: 'proxy', name: '홍길동', email: 'hong@example.invalid' }, actual_attendee: { name: '홍길동', org: '가온벤처스', title: '팀장', email: 'hong@example.invalid', phone: '010-2222-3333' }, actual_differs: true };
  assert.deepEqual(confirmRecipient(contact, part), { to: 'hong@example.invalid', cc: contact.email, toAttendee: true, attendee: part.actual_attendee });
  // 본인 참석: 명단 주소 그대로, 참조 없음
  assert.deepEqual(confirmRecipient(contact, { response: { answer: 'yes', email: contact.email } }), { to: contact.email, cc: '', toAttendee: false, attendee: null });
  // 본인 참석인데 이메일을 고침: 새 주소로, 예전 주소는 참조
  assert.equal(confirmRecipient(contact, { response: { answer: 'yes', email: 'new@example.invalid' } }).cc, contact.email);
  // 예전 응답(actual_* 없는 대리 참석)도 실제 참석자로 읽는다
  assert.equal(attendeeOf({ response: { answer: 'proxy', name: '홍길동', email: 'hong@example.invalid' } }, contact).name, '홍길동');
  // 확정 단계 받는 사람 목록
  const event = { id: 'e1', round_number: 3, starts_at: '2099-05-20T05:00:00Z', kind: 'presentation' };
  const item = recipientsFor(stepById('acvc_c1'), { event, campaign: {}, contacts: [contact], participants: [part], messages: [] })[0];
  assert.equal(item.email, 'hong@example.invalid'); assert.equal(item.cc, contact.email); assert.equal(item.toAttendee, true);
  assert.equal(item.greeting, '홍길동 팀장님'); assert.ok(item.badges.includes('실참여자 다름: 홍길동'));
});

test('가상 화면: 응답 → 실참여자·정보 수정 요청 → 받은 정보로 고치기 → 확정 메일(참조)', () => {
  const d = { irEvents: [{ id: 'p-ir-9', kind: 'presentation', round_number: 9, starts_at: '2099-05-20T05:00:00Z' }], companies: [], notifications: [] };
  const session = { pseudoMode: 'admin' };
  const call = (path, method = 'GET', body = {}) => handlePseudoOutreach(d, session, path, method, body).out;
  call('/outreach/p-ir-9');
  const c = call('/investor-contacts', 'POST', { name: '김가온', email: 'gaon@example.invalid', org: '가온벤처스', title: '심사역' });
  call('/outreach/p-ir-9/simulate-response', 'POST', { contact_id: c.id, answer: 'proxy', detail: { name: '홍길동', org: '가온벤처스', title: '팀장', phone: '010-2222-3333', email: 'hong@example.invalid', consent: true, self: { name: '김가온', email: 'gaon2@example.invalid' } } });
  let ctx = call('/outreach/p-ir-9');
  let part = ctx.participants.find(item => item.contact_id === c.id);
  assert.equal(part.actual_differs, true); assert.equal(part.actual_attendee.name, '홍길동');
  assert.deepEqual(part.reported_info, { email: { from: 'gaon@example.invalid', to: 'gaon2@example.invalid' } });
  assert.ok(d.notifications.some(item => /실참여자 다름: 홍길동/.test(item.body) && /정보 수정 요청/.test(item.body)));
  // 관리자가 회신 상태를 직접 바꿔도 응답 내용은 남는다
  call('/outreach/p-ir-9/participants', 'PATCH', { contact_id: c.id, status: 'confirmed' });
  part = call('/outreach/p-ir-9').participants.find(item => item.contact_id === c.id);
  assert.equal(part.actual_attendee.name, '홍길동'); assert.ok(part.reported_info);
  // 받은 정보로 고치기
  call('/outreach/p-ir-9/reported', 'POST', { contact_id: c.id, action: 'apply' });
  ctx = call('/outreach/p-ir-9');
  assert.equal(ctx.contacts.find(item => item.id === c.id).email, 'gaon2@example.invalid');
  assert.equal(ctx.participants.find(item => item.contact_id === c.id).reported_info, null);
  assert.throws(() => call('/outreach/p-ir-9/reported', 'POST', { contact_id: c.id, action: 'apply' }), /수정 요청이 없어요/);
  // 확정 메일: 실제 참석자에게, 받은 분(고친 주소) 참조. 보낸 뒤에도 실참여자 정보는 남는다
  const sent = call('/outreach/p-ir-9/send', 'POST', { step: 'acvc_c1', recipient_key: 'contact:' + c.id, subject: '확정', body: '본문' });
  assert.equal(sent.recipient, 'hong@example.invalid'); assert.equal(sent.cc, 'gaon2@example.invalid');
  assert.equal(call('/outreach/p-ir-9').participants.find(item => item.contact_id === c.id).actual_differs, true);
  // 다시 본인 참석으로 → 실참여자 다름이 풀리고 확인 필요
  call('/outreach/p-ir-9/simulate-response', 'POST', { contact_id: c.id, answer: 'yes', detail: { name: '김가온', email: 'gaon2@example.invalid', consent: true } });
  part = call('/outreach/p-ir-9').participants.find(item => item.contact_id === c.id);
  assert.equal(part.actual_differs, false); assert.equal(part.needs_review, true);
});

// DB 함수(outreach_respond)가 JS 규칙과 같게 저장하는지 빈 메모리 DB에서 확인. 실제 Supabase에는 연결하지 않는다.
test('DB: outreach_respond가 실참여자·정보 수정 요청을 저장한다', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema private;
      create table public.ir_events(id uuid primary key default gen_random_uuid(), round_number int, starts_at timestamptz);
      create table public.investor_contacts(id uuid primary key default gen_random_uuid(), name text, org text, title text, email text, phone text);
      create table public.outreach_campaigns(id uuid primary key default gen_random_uuid(), ir_event_id uuid, settings jsonb default '{}');
      create table public.outreach_participants(campaign_id uuid, contact_id uuid, status text, note text, updated_by uuid, updated_at timestamptz, source text, responded_at timestamptz,
        needs_review boolean not null default false, response jsonb, primary key (campaign_id, contact_id));
      create table public.outreach_messages(id uuid primary key default gen_random_uuid(), recipient text);
      create table public.outreach_tokens(token text primary key, campaign_id uuid, contact_id uuid);
      create table public.notes(kind text, title text, body text);
      create function private.notify_admins(k text, t text, b text, d text) returns void language sql as $q$ insert into public.notes values (k, t, b) $q$;
      create function private.norm_org(p text) returns text language sql immutable as $q$ select lower(regexp_replace(coalesce(p, ''), '\\s+', '', 'g')) $q$;
    `);
    const sql = await readFile(new URL('../supabase/migrations/20261217200000_p1_outreach_actual_attendee.sql', import.meta.url), 'utf8');
    await db.exec(sql);
    await db.exec(sql); // 두 번 적용해도 안전
    const ev = (await db.query("insert into public.ir_events(round_number, starts_at) values (9, now() + interval '30 days') returning id")).rows[0].id;
    const camp = (await db.query('insert into public.outreach_campaigns(ir_event_id) values ($1) returning id', [ev])).rows[0].id;
    const c = (await db.query("insert into public.investor_contacts(name, org, title, email, phone) values ('김가온', '가온벤처스', '심사역', 'gaon@example.invalid', '010-1111-1234') returning id")).rows[0].id;
    const token = 'a'.repeat(40);
    await db.query('insert into public.outreach_tokens values ($1, $2, $3)', [token, camp, c]);
    const respond = (answer, detail) => db.query('select public.outreach_respond($1, $2, $3::jsonb) as out', [token, answer, JSON.stringify(detail)]);
    const row = async () => (await db.query('select * from public.outreach_participants where contact_id = $1', [c])).rows[0];

    await respond('proxy', { name: '홍길동', org: '가온벤처스', title: '팀장', phone: '010-2222-3333', email: 'HONG@example.invalid', consent: 'yes', self: { name: '김가온', title: '수석심사역', email: 'gaon@example.invalid', phone: '' } });
    let r = await row();
    assert.equal(r.actual_differs, true);
    assert.deepEqual(r.actual_attendee, { name: '홍길동', org: '가온벤처스', title: '팀장', email: 'hong@example.invalid', phone: '010-2222-3333' });
    assert.deepEqual(r.reported_info, { title: { from: '심사역', to: '수석심사역' } });
    assert.ok(r.reported_at);
    // JS 규칙과 같은 결과
    const js = responseRecord({ answer: 'proxy', contact: { name: '김가온', org: '가온벤처스', title: '심사역', email: 'gaon@example.invalid', phone: '010-1111-1234' }, detail: { name: '홍길동', org: '가온벤처스', title: '팀장', phone: '010-2222-3333', email: 'HONG@example.invalid', self: { name: '김가온', title: '수석심사역', email: 'gaon@example.invalid', phone: '' } } });
    assert.deepEqual(r.actual_attendee, js.actual_attendee); assert.deepEqual(r.reported_info, js.reported_info);
    assert.ok((await db.query('select body from public.notes')).rows.some(n => /실참여자 다름: 홍길동/.test(n.body) && /정보 수정 요청\(직책\)/.test(n.body)));

    // 불참으로 바꿔도 정보 수정 요청은 남고, 실참여자는 지운다
    await respond('no', {});
    r = await row();
    assert.equal(r.status, 'declined'); assert.equal(r.actual_differs, false); assert.equal(r.actual_attendee, null); assert.ok(r.reported_info);

    // 본인 참석 + 연락처만 띄어쓰기 다름 → 수정 요청 없음
    await respond('yes', { name: '김가온', phone: '010 1111 1234', consent: 'yes' });
    r = await row();
    assert.equal(r.actual_differs, false); assert.equal(r.reported_info, null);
    // 같은 내용으로 다시 → 바뀐 것 없음
    assert.equal((await respond('yes', { name: '김가온', phone: '010 1111 1234', consent: 'yes' })).rows[0].out.changed, false);
    // 이미 응답한 뒤 다른 사람 이름으로 '참석 가능' → 실참여자 다름 + 확인 필요
    await respond('yes', { name: '이누리', org: '가온벤처스', email: 'nuri@example.invalid', consent: 'yes' });
    r = await row();
    assert.equal(r.actual_differs, true); assert.equal(r.needs_review, true); assert.equal(r.actual_attendee.name, '이누리'); assert.equal(r.reported_info, null);

    // 예전 대리 응답 옮기기(backfill)
    await db.query("update public.outreach_participants set actual_attendee = null, actual_differs = false, response = '{\"answer\":\"proxy\",\"name\":\"박다솜\",\"email\":\"ds@example.invalid\"}'");
    await db.exec(sql);
    r = await row();
    assert.equal(r.actual_differs, true); assert.equal(r.actual_attendee.name, '박다솜');
    // 확정 메일 참조 열
    await db.query("insert into public.outreach_messages(recipient, cc) values ('a@example.invalid', 'b@example.invalid')");
  } finally { await db.close(); }
});
