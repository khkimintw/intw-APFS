import test from 'node:test';
import assert from 'node:assert/strict';
import { assignedCompanies, noticeStatus, composeConsultantNotice, buildConsultantNotices, prepareConsultantNotice, simulateConsultantNotice, noticeEmail } from '../modules/consultantNotice.js';

const co = (id, name, address, consultant_id, status = '진단 대기') => ({ id, business_name: name, address, consultant_id, status });
const companies = [
  co('a', '나래농산', '충청남도 공주시 우성면', 'k1'),
  co('b', '가온팜', '전라남도 나주시', 'k1'),
  co('c', '다올', '충남 논산시', 'k1', '포기'),
  co('d', '바다향', '경상북도 포항시', 'k2'),
  co('e', '미배정', '서울특별시', null),
];
const consultants = [
  { id: 'k1', name: '김하늘', email: ' Sky@Example.com ' },
  { id: 'k2', name: '이슬', email: null },
  { id: 'k3', name: '빈손', email: 'empty@example.com' },
];

test('맡은 경영체만, 포기는 빼고 권역 → 이름 순으로', () => {
  const items = assignedCompanies(companies, 'k1');
  assert.deepEqual(items.map(item => item.id), ['b', 'a']);
  assert.equal(items[1].region, '충청권');
  assert.deepEqual(assignedCompanies(companies, null), []);
});

test('이메일은 명단 값만, 소문자로', () => {
  assert.equal(noticeEmail(consultants[0]), 'sky@example.com');
  assert.equal(noticeEmail(consultants[1]), '');
  assert.equal(noticeEmail({ email: 'not-an-email' }), '');
});

test('상태: 미발송 → 발송 → 새로 맡으면 추가 배정', () => {
  assert.equal(noticeStatus([], 'k1', ['a', 'b']).state, 'unsent');
  const sent = { consultant_id: 'k1', status: 'sent', company_ids: ['a', 'b'], sent_at: '2026-12-10T01:00:00Z' };
  assert.equal(noticeStatus([sent], 'k1', ['a', 'b']).state, 'sent');
  assert.equal(noticeStatus([sent], 'k1', ['a']).state, 'sent', '배정이 빠진 것만으로는 다시 보낼 필요가 없다');
  const changed = noticeStatus([sent], 'k1', ['a', 'b', 'x']);
  assert.equal(changed.state, 'changed'); assert.deepEqual(changed.added, ['x']);
  const failed = { consultant_id: 'k1', status: 'failed', company_ids: ['a', 'b', 'x'], created_at: '2026-12-11T01:00:00Z' };
  const after = noticeStatus([failed, sent], 'k1', ['a', 'b', 'x']);
  assert.equal(after.state, 'changed'); assert.equal(after.failed, failed);
  assert.equal(noticeStatus([sent], 'k2', ['d']).state, 'unsent', '다른 컨설턴트 기록은 세지 않는다');
});

test('본문에 기업명 · 권역을 한 줄씩, 새로 맡은 곳 표시', () => {
  const items = assignedCompanies(companies, 'k1');
  const mail = composeConsultantNotice(consultants[0], items, ['a']);
  assert.match(mail.subject, /담당 경영체 배정 안내 \(2곳\)/);
  assert.match(mail.body, /김하늘 컨설턴트님/);
  assert.match(mail.body, /· 가온팜 · 전라권\n· 나래농산 · 충청권 \(새로 배정\)/);
  assert.match(mail.body, /총 2곳, 새로 배정 1곳/);
  assert.doesNotMatch(composeConsultantNotice(consultants[0], items).body, /새로 배정/);
  assert.match(composeConsultantNotice({ name: '가상 컨설턴트' }, items).body, /^가상 컨설턴트님,/);
});

test('화면 목록: 맡은 곳 없는 사람은 빼고, 이메일 없으면 보낼 수 없다', () => {
  const list = buildConsultantNotices({ consultants, companies, records: [] });
  assert.deepEqual(list.map(item => item.consultant.id), ['k1', 'k2']);
  assert.equal(list.find(item => item.consultant.id === 'k2').canSend, false);
  const sent = [{ consultant_id: 'k1', status: 'sent', company_ids: ['a', 'b'], sent_at: '2026-12-10T01:00:00Z' }];
  assert.deepEqual(buildConsultantNotices({ consultants, companies, records: sent }).map(item => item.state), ['unsent', 'sent']);
});

test('보낼 메일 준비: 명단 이메일·담당 경영체가 없으면 막는다', () => {
  assert.throws(() => prepareConsultantNotice({ consultant: null, companies, records: [] }), /명단에 없는/);
  assert.throws(() => prepareConsultantNotice({ consultant: consultants[1], companies, records: [] }), /이메일이 없는/);
  assert.throws(() => prepareConsultantNotice({ consultant: consultants[2], companies, records: [] }), /맡은 경영체가 없/);
  const mail = prepareConsultantNotice({ consultant: consultants[0], companies, records: [] });
  assert.equal(mail.recipient, 'sky@example.com');
  assert.deepEqual(mail.company_ids, ['b', 'a']);
});

test('Pseudo는 기록만 남기고, 다시 보면 발송 완료', () => {
  const d = { consultants, companies: companies.map(item => ({ ...item })) };
  const record = simulateConsultantNotice(d, 'k1', { id: 'r1', now: '2026-12-12T00:00:00Z' });
  assert.equal(record.status, 'sent'); assert.equal(record.simulated, true);
  assert.equal(d.consultantNotices.length, 1);
  assert.equal(buildConsultantNotices({ consultants, companies: d.companies, records: d.consultantNotices })[1].state, 'sent');
  d.companies.push(co('f', '새싹', '충남 아산시', 'k1'));
  const row = buildConsultantNotices({ consultants, companies: d.companies, records: d.consultantNotices }).find(item => item.consultant.id === 'k1');
  assert.equal(row.state, 'changed'); assert.match(row.body, /새싹 · 충청권 \(새로 배정\)/);
  assert.throws(() => simulateConsultantNotice(d, 'k2'), /이메일이 없는/);
});
