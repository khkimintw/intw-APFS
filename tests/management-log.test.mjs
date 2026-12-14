import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { buildLogRows, writeManagementLog, province, excelSerial, managementLogFilename, LOG_SHEETS } from '../modules/managementLog.js';

const XlsxPopulate = createRequire(import.meta.url)('xlsx-populate');
// 모두 가상의 값이다.
const companies = [
  { id: 'c1', business_name: '들녘팜', business_registration_number: '111-11-11111', intake_date: '1/12', program_year: 2026, representative_name: '김들녘', representative_phone: '010-0000-0001',
    representative_email: 'a@example.invalid', representative_birth_year: '1980', representative_gender: '남', contact_name: '이담당', contact_phone: '010-0000-0002', contact_email: 'b@example.invalid',
    founded_year: '2019', address: '충청북도 청주시 어딘가', business_summary: '쌀 가공', status: '진행', ir_round: 9, ir_confirmed: true, theme: '농식품 일반', source_payload: { '상담경로': '온라인' } },
  { id: 'c2', business_name: '바다상회', business_registration_number: '222-22-22222', intake_date: '2026-02-03', program_year: 2026, representative_name: '박바다', address: '서울 마포구', status: '진행', ir_round: 9, ir_confirmed: true, theme: '수산' },
  { id: 'c3', business_name: '미래농장', intake_date: '2026-12-30', program_year: 2026, status: '진행' },
];
const sessions = [
  { id: 's1', company_id: 'c1', kind: 'diagnosis', round_number: 1, scheduled_on: '2026-03-05', remote: false },
  { id: 's2', company_id: 'c2', kind: 'diagnosis', round_number: 1, scheduled_on: null },
  { id: 's3', company_id: 'c1', kind: 'consulting', round_number: 1, scheduled_on: '2026-04-02', remote: false },
  { id: 's4', company_id: 'c1', kind: 'consulting', round_number: 2, scheduled_on: '2026-04-20', remote: true },
  { id: 's5', company_id: 'c1', kind: 'consulting', round_number: 3, scheduled_on: '2026-12-28', remote: false },
];
const rounds = [{ id: 'r9', round_number: 9, kind: 'presentation', title: null, starts_at: '2026-10-22T05:00:00Z' }];
const reviews = [{ company_id: 'c1', status: 'done', created_at: '2026-10-23T00:00:00Z', rows: [{ interest: '3', followup: '희망' }, { interest: '2', followup: '없음' }] }];

test('주소로 시·도 약칭, 엑셀 날짜 일련번호, 파일 이름', () => {
  assert.equal(province({ address: '충청북도 청주시' }), '충북');
  assert.equal(province({ address: '경기 광주시' }), '경기');
  assert.equal(province({ address: '', source_payload: { '권역': '제주' } }), '제주');
  assert.equal(excelSerial('2026-01-02'), 46024);
  assert.equal(managementLogFilename('2026-12-11'), '투자전지원사업 관리일지_12.11.xlsx');
});

test('DB 기록을 관리일지 탭별 행으로 바꾼다', () => {
  const rows = buildLogRows({ companies, sessions, rounds, reviews, asOf: '2026-12-11' });
  assert.equal(rows.raw.length, 2, '기준일 뒤에 접수된 곳은 빠진다');
  assert.deepEqual(rows.raw[0].slice(0, 4), [1, excelSerial('2026-01-12'), '111-11-11111', '들녘팜']);
  assert.equal(rows.raw[0][7], 1980);
  assert.equal(rows.raw[0][14], '충북');
  assert.equal(rows.raw[0][17], '온라인');
  assert.deepEqual(rows.coaching[0].slice(1, 3), ['3월', excelSerial('2026-03-05')]);
  assert.equal(rows.coaching[1][2], '(협의중)');
  assert.equal(rows.consulting.length, 1);
  const c = rows.consulting[0];
  assert.deepEqual(c.slice(12, 21), ['4월', excelSerial('2026-04-02'), '대면', '4월', excelSerial('2026-04-20'), '비대면', '', '(12/28 예정)', '대면']);
  assert.equal(rows.ir.length, 2);
  assert.equal(rows.ir[0][6].startsWith('정기 9차 사업설명회'), true);
  assert.deepEqual(rows.irGroups, [{ key: '2026-10-22:9', start: 0, end: 1 }]);
  const lead = rows.ir.find(row => row[3] === '들녘팜');
  assert.deepEqual(lead.slice(15, 18), [2.5, 2, 1]);
});

test('템플릿을 채워 암호 2026으로 저장하고, 같은 암호로 다시 열린다', async () => {
  const template = await readFile(new URL('../public/templates/management-log-template.xlsx', import.meta.url));
  const rows = buildLogRows({ companies, sessions, rounds, reviews, asOf: '2026-12-11' });
  const out = await writeManagementLog(XlsxPopulate, template, rows);
  await assert.rejects(XlsxPopulate.fromDataAsync(out), '암호 없이는 열리지 않는다');
  const book = await XlsxPopulate.fromDataAsync(out, { password: '2026' });
  const raw = book.sheet(LOG_SHEETS.raw);
  assert.equal(raw.cell('D3').value(), '들녘팜');
  assert.equal(raw.cell('F3').value(), '010-0000-0001');
  assert.equal(raw.cell('D4').value(), '바다상회');
  assert.equal(raw.cell('D5').value(), undefined);
  assert.equal(raw.cell('B4')._styleId, raw.cell('B3')._styleId, '견본 행 서식을 따른다');
  assert.equal(book.sheet(LOG_SHEETS.coaching).cell('B3').value(), '3월');
  assert.equal(book.sheet(LOG_SHEETS.consulting).cell('R3').value(), '비대면');
  const ir = book.sheet(LOG_SHEETS.ir);
  assert.equal(ir.cell('E3').value(), '10월');
  assert.ok(ir.range('G3:G4').merged());
  assert.match(book.sheet('실적요약').cell('F9').formula(), /COUNTIF/);
  for (const name of Object.values(LOG_SHEETS)) {
    const filters = book.sheet(name)._node.children.filter(child => child?.name === 'autoFilter');
    assert.ok(filters.length <= 1, `${name}: 필터는 하나만 (둘이면 Excel이 복구를 요구한다)`);
  }
  assert.equal(raw._node.children.find(child => child?.name === 'autoFilter').attributes.ref, 'A2:R4');
});
