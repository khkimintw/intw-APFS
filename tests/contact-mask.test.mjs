import test from 'node:test';
import assert from 'node:assert/strict';
import { maskCompanyContacts, dropMaskedContacts } from '../modules/contactReveal.js';

test('company payload masks phones, including source rows', () => {
  const out = maskCompanyContacts({ business_name: '들녘', representative_phone: '010-1234-5678', contact_phone: '', contact_email: 'a@b.kr',
    source_payload: { '대표핸드폰': '01012345678', '사업자번호': '123-45-67890', '비고': '연락 010 2222 3333', '이메일': 'x@y.kr', '매출': '350000000', '설립일': '2019-03-02' } });
  assert.equal(out.representative_phone, '***-****-5678');
  assert.equal(out.contact_phone, '');
  assert.equal(out.contact_email, 'a@b.kr');
  assert.equal(out.source_payload['대표핸드폰'], '*******5678');
  assert.equal(out.source_payload['비고'], '연락 *** **** 3333');
  assert.equal(out.source_payload['이메일'], 'x@y.kr');
  assert.equal(out.source_payload['매출'], '350000000');
  assert.equal(out.source_payload['설립일'], '2019-03-02');
  assert.equal(out.source_payload['사업자번호'], '123-45-67890');
});

test('masked phones in a save request are ignored, real edits pass', () => {
  assert.deepEqual(dropMaskedContacts({ representative_phone: '***-****-5678', contact_phone: '010-9999-0000', notes: 'x' }), { contact_phone: '010-9999-0000', notes: 'x' });
  assert.deepEqual(dropMaskedContacts({ contact_phone: '' }), { contact_phone: '' });
});
