import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { buildClaimRows, writeSettlementClaim, shiftFormula, quarterRange, claimPrice, settlementClaimFilename } from '../modules/settlementClaim.js';
import { excelSerial } from '../modules/managementLog.js';

const XlsxPopulate = createRequire(import.meta.url)('xlsx-populate');
const companies = [
  { id: 'a', business_name: '가람농원', address: '충북 청주시', consultant_id: 'k1', ir_round: 7, ir_confirmed: true, theme: '농식품 일반' },
  { id: 'b', business_name: '나래수산', address: '서울 강서구', consultant_id: 'k2' },
];
const peopleById = { k1: { display_name: '김위원' }, k2: { display_name: '박위원' } };
const sessions = [
  { company_id: 'a', kind: 'diagnosis', round_number: 1, scheduled_on: '2026-07-15' },
  { company_id: 'b', kind: 'diagnosis', round_number: 1, scheduled_on: '2026-07-20' },
  { company_id: 'b', kind: 'diagnosis', round_number: 1, scheduled_on: '2026-08-03' },
  { company_id: 'a', kind: 'consulting', round_number: 1, scheduled_on: '2026-08-10', remote: false },
  { company_id: 'a', kind: 'consulting', round_number: 2, scheduled_on: '2026-08-14', remote: true },
  { company_id: 'a', kind: 'consulting', round_number: 3, scheduled_on: '2026-10-02', remote: false },
];
const rounds = [
  { kind: 'presentation', round_number: 7, title: null, starts_at: '2026-08-27T04:30:00Z' },
  { kind: 'presentation', round_number: 8, title: '정기 8차 NextStep 사업설명회', starts_at: '2026-09-22T04:30:00Z' },
];

test('분기 범위, 단가, 수식 행 이동', () => {
  assert.deepEqual(quarterRange('2026-Q3'), { year: 2026, q: 3, start: '2026-07-01', end: '2026-09-30', months: [7, 8, 9] });
  assert.equal(claimPrice({ kind: 'consulting', round_number: 2, remote: true }), 210000);
  assert.equal(claimPrice({ kind: 'diagnosis' }), 420000);
  assert.equal(shiftFormula('COUNTA(G5:G5)', (r, side) => r === 5 && side === 'end' ? 40 : r), 'COUNTA(G5:G40)');
  assert.equal(shiftFormula('F11*F12', r => r + 2), 'F13*F14');
  assert.equal(settlementClaimFilename(quarterRange('2026-Q3')), '26년 3분기(7~9월) 투자 전 지원사업_세부 청구내역.xlsx');
});

test('분기 안 회차만 행으로 만든다', () => {
  const data = buildClaimRows({ companies, sessions, rounds, peopleById, quarter: '2026-Q3' });
  assert.equal(data.diagnosis.length, 3);
  assert.deepEqual(data.diagnosis[0].values.slice(1), ['7월', excelSerial('2026-08-27'), '농식품 일반', '가람농원', '김위원', excelSerial('2026-07-15'), '지방']);
  assert.equal(data.diagnosis[1].values[7], '수도권');
  assert.equal(data.consulting.length, 1);
  assert.deepEqual(data.consulting[0].slice(3, 10), ['지방(충북)', '가람농원', '김위원', excelSerial('2026-08-10'), '', '', excelSerial('2026-08-14')]);
  assert.equal(data.consulting[0][10], '', '분기 밖 3차는 빠진다');
  assert.deepEqual(data.presentations.map(row => row[1]), ['정기 7차 사업설명회', '정기 8차 NextStep 사업설명회']);
});

test('템플릿에 채우면 합계 표가 데이터 아래로 내려가고 수식 범위가 늘어난다', async () => {
  const template = await readFile(new URL('../public/templates/settlement-claim-template.xlsx', import.meta.url));
  const data = buildClaimRows({ companies, sessions, rounds, peopleById, quarter: '2026-Q3' });
  const book = await XlsxPopulate.fromDataAsync(await writeSettlementClaim(XlsxPopulate, template, data));
  const diag = book.sheet('1. 기업진단_청구내역');
  assert.match(diag.cell('A1').value(), /2026년 3\/4분기/);
  assert.equal(diag.cell('E7').value(), '나래수산');
  assert.equal(diag.cell('G5')._styleId, diag.cell('C5')._styleId, '진단일은 날짜 서식');
  assert.ok(diag.range('B5:B6').merged(), '같은 달은 월 칸을 합친다');
  assert.equal(diag.cell('A8').value(), '총계');
  assert.equal(diag.cell('F8').formula(), 'COUNTA(G5:G7)');
  assert.equal(diag.cell('F15').formula(), 'F13*F14');
  assert.equal(diag.cell('F13').value(), 420000);
  const cons = book.sheet('2. 컨설팅_청구내역');
  assert.equal(cons.cell('G6').formula(), 'COUNTA(G5:G5)');
  assert.ok(cons.range('O5:P5').merged());
  const ir = book.sheet('3. 사업설명회(IR)_청구내역');
  assert.equal(ir.cell('B4').value(), '정기 8차 NextStep 사업설명회');
  assert.equal(ir.cell('C5').formula(), 'COUNTA(C3:C4)');
  assert.equal(ir.cell('B9').value(), '사업설명회 단가(원)');
  assert.equal(ir.cell('C11').formula(), '$C$9');
  assert.equal(ir.cell('B11').value(), '정기 8차 NextStep 사업설명회');
  assert.equal(ir.cell('C12').formula(), 'C5');
  assert.equal(ir.cell('C13').formula(), 'SUM(C10:D11)');
});
