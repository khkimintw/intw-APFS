import { loadPseudoDemo } from './fixtures/pseudoDemo.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, formatDateTime, formatTime, prependCallMemo } from '../modules/format.js';
import { CONTACT_REVEAL_MS, contactRows, maskName, maskPhone, revealExpired, revealRemaining, telHref } from '../modules/contactReveal.js';
import { genderOptions, programYearOptions, themeOptions, yearOptions } from '../modules/companyForm.js';
import { koreaTimestamp } from '../modules/operationsDashboard.js';

const store = new Map();
globalThis.window = globalThis.window || {};
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const { pseudoRequest } = await import('../modules/pseudoApi.js');
// 가상 화면은 빈 상태로 시작한다. 이 테스트들은 예전 예시 데이터(팀·배정·회차)를 테스트 자료로 넣고 쓴다.
beforeEach(() => { store.clear(); loadPseudoDemo(store); });

test('date-time helper shows Seoul time without seconds', () => {
  assert.equal(formatDateTime('2026-12-31T05:00:42Z'), '2026-12-31 14:00');
  assert.equal(formatDateTime('2026-12-31T15:30:59Z'), '2027-01-01 00:30');
  assert.equal(formatDate('2026-12-31T15:30:00Z'), '2027-01-01');
  assert.equal(formatDate('2026-03-04'), '2026-03-04');
  assert.equal(formatTime('2026-12-31T05:07:00Z'), '14:07');
  assert.equal(formatDateTime(null), '');
  assert.equal(formatDateTime('not a date', '—'), '—');
  assert.equal(koreaTimestamp('2026-12-31T05:00:42Z'), '2026-12-31 14:00');
  assert.equal(koreaTimestamp(''), '—');
});

test('call memo is prepended with a timestamp and keeps older notes', () => {
  const now = new Date('2026-12-12T01:05:00Z');
  assert.equal(prependCallMemo('', '  대표 통화  ', now), '[2026-12-12 10:05 통화] 대표 통화');
  assert.equal(prependCallMemo('기존 메모', '2차 방문 가능', now), '[2026-12-12 10:05 통화] 2차 방문 가능\n기존 메모');
  assert.equal(prependCallMemo('기존 메모', '   ', now), '기존 메모');
  assert.equal(prependCallMemo('x'.repeat(4000), '새 메모', now).length, 4000);
});

test('contacts are masked, dialable and re-masked after five minutes', () => {
  assert.equal(maskPhone('010-1234-5678'), '***-****-5678');
  assert.equal(maskPhone(''), '');
  assert.equal(maskName('김들녘'), '김**');
  assert.equal(telHref('010-1234-5678'), 'tel:01012345678');
  assert.equal(telHref('+82 10-1234-5678'), 'tel:+821012345678');
  assert.equal(telHref('없음'), '');
  const at = Date.parse('2026-12-12T00:00:00Z');
  assert.equal(revealExpired(at, at + CONTACT_REVEAL_MS - 1), false);
  assert.equal(revealExpired(at, at + CONTACT_REVEAL_MS), true);
  assert.equal(revealExpired(null), true);
  assert.equal(revealRemaining(at, at + 1000), '4:59');
  assert.deepEqual(contactRows({ representative_name: '김', representative_phone: '1', contact_name: '', contact_phone: null }).map(row => [row.label, row.name, row.phone]), [['대표자', '김', '1'], ['담당자', '', '']]);
});

test('edit panel select options keep unknown current values', () => {
  assert.equal(yearOptions('', { from: 2020, to: 2022 }).join(','), '2022,2021,2020');
  assert.equal(yearOptions('1999년', { from: 2020, to: 2021 })[0], '1999년');
  assert.equal(programYearOptions('', new Date('2026-06-01'))[0], '2027');
  assert.deepEqual(genderOptions('남성'), ['남성', '남', '여']);
  assert.deepEqual(genderOptions('여'), ['남', '여']);
  assert.deepEqual(themeOptions([{ theme: '축산' }, { theme: '농식품' }, { theme: '축산' }, {}], ''), ['농식품', '축산']);
  assert.deepEqual(themeOptions([{ theme: '축산' }], '수산'), ['수산', '축산']);
});

test('pseudo contact reveal returns both numbers and logs who and when', () => {
  const admin = { pseudoMode: 'admin' }, user = { pseudoMode: 'user' };
  const out = pseudoRequest(admin, '/companies/p-company-1/contact-reveal', { method: 'POST', body: {} });
  assert.equal(out.representative_phone, '010-0000-0001');
  assert.equal(out.contact_phone, '010-0000-1001');
  assert.ok(out.revealed_at);
  const mine = pseudoRequest(user, '/companies/p-company-u3/contact-reveal', { method: 'POST', body: {} });
  assert.equal(mine.contact_name, '이담당');
  assert.throws(() => pseudoRequest(user, '/companies/p-company-o2/contact-reveal', { method: 'POST', body: {} }), /권한/);
  const log = pseudoRequest(admin, '/companies/p-company-1/contact-reveals');
  assert.equal(log.length, 1);
  assert.equal(log[0].actor_name, '가상 관리자');
  assert.throws(() => pseudoRequest(user, '/companies/p-company-u3/contact-reveals'), /관리자/);
});
