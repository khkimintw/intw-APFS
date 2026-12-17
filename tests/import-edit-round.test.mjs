import test from 'node:test';
import assert from 'node:assert/strict';
import { buildImportPreview, editImportItem, sanitizeImportRow, CATEGORY_ERROR } from '../modules/companyImport.js';
import { suggestIrRound, irRoundOptions } from '../modules/irRoundSuggest.js';

test('구분: IR 직행은 띄어쓰기·대소문자·전각과 상관없이 읽고, 오류 문구는 세 가지 값을 알려 준다', () => {
  for (const value of ['IR 직행', 'IR직행', 'ir  직행', 'ＩＲ직행', '직행']) assert.equal(sanitizeImportRow({ business_name: '가', ir_direct: value }).values.ir_direct, true, value);
  for (const value of ['컨설팅', '현장코칭', '현장 코칭']) assert.equal(sanitizeImportRow({ business_name: '가', ir_direct: value }).values.ir_direct, false, value);
  assert.deepEqual(sanitizeImportRow({ business_name: '가', ir_direct: '모름' }).errors, [CATEGORY_ERROR]);
  assert.match(CATEGORY_ERROR, /'컨설팅', '현장코칭' 또는 'IR 직행'/);
});

test('미리보기에서 오류 행을 고치면 다시 검사하고, 중복도 다시 본다', () => {
  const preview = buildImportPreview([['경영체명', '사업자번호', '컨설팅구분'], ['가농장', '101-81-0001', '현장코칭'], ['나농장', '101-81-00002', '모름']], [{ business_name: '다농장', business_registration_number: '101-81-00003' }]);
  assert.equal(preview.counts.error, 2);
  let next = editImportItem(preview, 2, { business_registration_number: '1018100001' });
  assert.equal(next.items[0].status, 'new'); assert.equal(next.items[0].values.business_registration_number, '101-81-00001'); assert.equal(next.items[0].edited, true);
  next = editImportItem(next, 3, { ir_direct: true });
  assert.equal(next.items[1].status, 'new'); assert.equal(next.items[1].values.ir_direct, true);
  assert.deepEqual(next.counts, { total: 2, new: 2, duplicate: 0, error: 0 });
  next = editImportItem(next, 3, { business_registration_number: '101-81-00003' }, [{ business_name: '다농장', business_registration_number: '101-81-00003' }]);
  assert.equal(next.items[1].status, 'duplicate');
  assert.equal(next.items[0].values.source_payload['경영체명'], '가농장');
});

const ev = (kind, round_number, day) => ({ kind, round_number, starts_at: `${day}T05:00:00Z` });
test('IR 회차 추천: 가장 빠른 회차와, 자료 마감까지 7일 이상 남고 정원이 안 찬 가장 빠른 회차', () => {
  const events = [ev('presentation', 16, '2026-12-18'), ev('deadline', 16, '2026-12-15'), ev('presentation', 17, '2027-01-08'), ev('deadline', 17, '2027-01-02'), ev('presentation', 15, '2026-12-04'), ev('rehearsal', 17, '2027-01-06')];
  const out = suggestIrRound(events, [], { today: '2026-12-17' });
  assert.deepEqual(out.options.map(item => item.round), [16, 17]);
  assert.equal(out.earliest.round, 16);
  assert.equal(out.recommended.round, 17);
  assert.match(out.reason, /16차는 자료 마감\(12\/15\)이 너무 가까워요/);
  const roomy = suggestIrRound(events, [], { today: '2026-12-05' });
  assert.equal(roomy.recommended.round, 16);
  const full = suggestIrRound(events, Array.from({ length: 10 }, () => ({ ir_round: 16 })), { today: '2026-12-05' });
  assert.equal(full.recommended.round, 17);
  assert.equal(irRoundOptions(events, [{ ir_round: 17 }], { today: '2026-12-01' }).find(item => item.round === 17).linked, 1);
  const none = suggestIrRound([], [], { today: '2026-12-17' });
  assert.equal(none.recommended, null); assert.match(none.reason, /회차를 먼저 추가/);
});
