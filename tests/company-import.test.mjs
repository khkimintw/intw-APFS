import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFoundedYear, sanitizeImportRow, buildImportPreview, errorRowsCsv, errorHint, mappingLabel } from '../modules/companyImport.js';

const now = new Date('2026-12-10T00:00:00Z');
test('설립연도: 여러 형식을 연도로 읽는다', () => {
  const cases = [['2018', 2018], ['2018.03.15', 2018], ['2018-03-15', 2018], ['2018/3/15', 2018], ['1/16/18', 2018], ['1/16/2018', 2018],
    ['3/4/99', 1999], ['1/1/26', 2026], ['1/1/27', 1927], ['18년', 2018], ['2018년', 2018], ['2018년 3월', 2018], ['43101', 2018], ['  2020 ', 2020], ['２０１９', 2019]];
  for (const [input, expected] of cases) assert.equal(parseFoundedYear(input, now), expected, input);
});
test('설립연도: 읽을 수 없으면 null', () => {
  for (const input of ['', null, 'abc', '1850', '2999', '12', '99999999', '미정']) assert.equal(parseFoundedYear(input, now), null, String(input));
});
test('설립연도 오류는 행을 막지 않고 경고만 남긴다', () => {
  const { values, errors, warnings } = sanitizeImportRow({ business_name: '소계리와인', founded_year: '미정' });
  assert.deepEqual(errors, []); assert.equal(values.founded_year, undefined); assert.equal(warnings.length, 1);
  const ok = sanitizeImportRow({ business_name: '소계리와인', founded_year: '1/16/18' });
  assert.equal(ok.values.founded_year, '2018'); assert.deepEqual(ok.warnings, []);
});
test('오류 행이 있어도 정상 행은 등록 대상이다', () => {
  const matrix = [['기업명', '사업자등록번호', '설립연도'], ['가', '123-45-67890', '1/16/18'], ['', '', '2020'], ['나', '12', '2019'], ['다', '', '미정']];
  const preview = buildImportPreview(matrix, []);
  assert.deepEqual(preview.counts, { total: 4, new: 2, duplicate: 0, error: 2 });
  const csv = errorRowsCsv(preview.items);
  assert.match(csv, /경영체명이 비어/); assert.match(csv, /사업자번호는/); assert.equal(csv.split('\r\n').filter(Boolean).length, 3);
  assert.match(errorHint('사업자번호는 숫자 10자리여야 합니다'), /10자리/);
});
test('인식한 열: 이름이 같으면 화살표를 쓰지 않는다', () => {
  assert.equal(mappingLabel({ label: '접수일자', field: 'intake_date' }), '접수일자');
  assert.equal(mappingLabel({ label: '기업명', field: 'business_name' }), '기업명 → 경영체명');
});

test('구분·컨설팅구분의 현장코칭은 컨설팅으로 읽는다', () => {
  const out = buildImportPreview([['기업명', '컨설팅구분'], ['가농장', '현장코칭'], ['나농장', '현장 코칭'], ['다농장', '기업진단'], ['라농장', 'IR 직행'], ['마농장', '모름']], []);
  assert.equal(out.mapped.find(item => item.label === '컨설팅구분')?.field, 'ir_direct');
  assert.deepEqual(out.items.map(item => item.values.ir_direct), [false, false, false, true, undefined]);
  assert.equal(out.items[4].status, 'error');
  assert.equal(out.items.slice(0, 4).every(item => item.status === 'new'), true);
});

test('실제 경영체목록 양식: 구분(순번)이 아니라 컨설팅구분을 쓰고, 대표자·담당자·주소·사업내용·비고를 읽는다', () => {
  const header = ['구분','접수일자','배정 프로그램','컨설팅구분','사업자번호','경영체명','대표자명','대표자 연락처','대표자 메일','대표자 생년월일','대표자 성별','담당자명/직책','담당자 연락처','담당자 메일','설립년도','상세주소','권역','사업내용(주요제품 등)','비고'];
  const out = buildImportPreview([header,
    ['1','20261201','투자전지원사업','현장코칭','101-81-00001','가농장','김가','010-0000-0001','a@example.com','1/5/54','남','김가/대표','010-0000-0002','b@example.com','1/16/18','전라남도 나주시 시연로 1','전남','딸기',''],
    ['2','20261201','투자전지원사업','IR직행','101-81-00002','나농장','이나','010-0000-0003','c@example.com','820315','여','박나/팀장','010-0000-0004','d@example.com','2020','경기도 수원시 시연로 2','경기','데이터','메모']], []);
  const field = label => out.mapped.find(item => item.label === label)?.field;
  assert.equal(field('컨설팅구분'), 'ir_direct');
  assert.equal(field('구분'), undefined);
  for (const [label, key] of [['대표자 연락처','representative_phone'],['대표자 메일','representative_email'],['대표자 생년월일','representative_birth_year'],['대표자 성별','representative_gender'],['담당자명/직책','contact_name'],['상세주소','address'],['사업내용(주요제품 등)','business_summary'],['비고','notes']]) assert.equal(field(label), key, label);
  assert.equal(out.counts.error, 0);
  const [a, b] = out.items.map(item => item.values);
  assert.equal(a.ir_direct, false); assert.equal(b.ir_direct, true);
  assert.equal(a.representative_birth_year, '1954'); assert.equal(b.representative_birth_year, '1982');
  assert.equal(a.founded_year, '2018'); assert.equal(a.intake_date, '2026-12-01');
  assert.equal(a.source_payload['권역'], '전남');
});
