import test from 'node:test';
import assert from 'node:assert/strict';
import { buildImportPreview, editImportItem, sanitizeImportRow, mapHeaders, parseCsv, parsePastedTable, normalizePhone, normalizeName, normalizeBizNo, CATEGORY_ERROR, errorHint } from '../modules/companyImport.js';

const REAL_HEADER = ['구분','접수일자','배정 프로그램','컨설팅구분','사업자번호','경영체명','대표자명','대표자 연락처','대표자 메일','대표자 생년월일','대표자 성별','담당자명/직책','담당자 연락처','담당자 메일','설립년도','상세주소','권역','사업내용(주요제품 등)','비고'];
const realRow = (n, over = {}) => {
  const base = { 구분: String(n), 접수일자: '20261201', '배정 프로그램': '투자전지원사업', 컨설팅구분: '현장코칭', 사업자번호: `101-81-0000${n}`, 경영체명: `시연농장${n}`, 대표자명: '김대표', '대표자 연락처': `010-0000-000${n}`, '대표자 메일': 'a@example.com', '대표자 생년월일': '1/5/80', '대표자 성별': '남', '담당자명/직책': '', '담당자 연락처': '', '담당자 메일': '', 설립년도: '2019', 상세주소: '전남 나주시 시연로 1', 권역: '전남', '사업내용(주요제품 등)': '딸기', 비고: '' };
  const row = { ...base, ...over };
  return REAL_HEADER.map(h => row[h]);
};
const fieldOf = (preview, label) => preview.mapped.find(item => item.label === label)?.field;
const sanitize = (extra) => sanitizeImportRow({ business_name: '가농장', ...extra });

test('머리글 변형: 공백·칸 안 줄바꿈·전각·BOM·괄호 설명', () => {
  const { mapped } = mapHeaders(['﻿경영체명', ' 대표자\n연락처 ', '대표자\r\n메일', 'ＩＲ직행', '사업자 등록 번호', '대표자 연락처(휴대폰)', '설립 연도*']);
  const by = Object.fromEntries(mapped.map(item => [item.field, item.index]));
  assert.equal(by.business_name, 0);
  assert.equal(by.representative_email, 2);
  assert.equal(by.ir_direct, 3);
  assert.equal(by.business_registration_number, 4);
  assert.equal(by.founded_year, 6);
  assert.ok([1, 5].includes(by.representative_phone));
  const csv = buildImportPreview(parseCsv('﻿경영체명,대표자 휴대폰\n가농장,01012345678\n'), []);
  assert.equal(csv.items[0].values.business_name, '가농장');
  assert.equal(csv.items[0].values.representative_phone, '010-1234-5678');
});

test('머리글이 첫 행이 아니어도(제목 행·빈 행 위) 찾고, 행 번호는 엑셀 행 그대로', () => {
  const matrix = [['2026년 경영체 목록 (12월 1주)'], [], ['', ''], REAL_HEADER, realRow(1), realRow(2)];
  const out = buildImportPreview(matrix, []);
  assert.equal(out.error, undefined);
  assert.equal(out.headerLine, 4);
  assert.deepEqual(out.items.map(item => item.line), [5, 6]);
  assert.equal(out.counts.new, 2);
  assert.equal(fieldOf(out, '대표자 연락처'), 'representative_phone');
  assert.equal(out.items[0].values.representative_phone, '010-0000-0001');
  const none = buildImportPreview([['제목'], ['아무 열', '다른 열'], ['1', '2']], []);
  assert.match(none.error, /경영체명 열을 찾지 못했습니다/);
});

test('컨설팅구분 값: 컨설팅·현장코칭·IR 직행 변형, 빈칸은 컨설팅, 엉뚱한 값은 오류', () => {
  for (const v of ['컨설팅', '현장코칭', '현장 코칭', '컨설팅(현장코칭)', '컨설팅 (현장코칭)', '', '  ', null, undefined, false]) assert.equal(sanitize({ ir_direct: v }).values.ir_direct, false, String(v));
  for (const v of ['IR 직행', 'IR직행', 'ir직행', 'IR  직행', 'IR\n직행', true]) assert.equal(sanitize({ ir_direct: v }).values.ir_direct, true, String(v));
  for (const v of ['컨설팅', '', 'IR직행']) assert.deepEqual(sanitize({ ir_direct: v }).errors, [], v);
  const bad = sanitize({ ir_direct: '모름' });
  assert.deepEqual(bad.errors, [CATEGORY_ERROR]);
  assert.match(errorHint(bad.errors[0]), /컨설팅구분/);
});

test("'IR직행' 열에 O/Y/●, 빈칸·X는 컨설팅", () => {
  const out = buildImportPreview([['경영체명', 'IR직행'], ['가', 'O'], ['나', 'Y'], ['다', '●'], ['라', ''], ['마', 'X'], ['바', 'o']], []);
  assert.equal(fieldOf(out, 'IR직행'), 'ir_direct');
  assert.deepEqual(out.items.map(item => item.values.ir_direct), [true, true, true, false, false, true]);
  assert.equal(out.counts.error, 0);
});

test("'구분'만 있고 값이 순번이면 컨설팅구분으로 쓰지 않는다", () => {
  const out = buildImportPreview([['구분', '경영체명'], ['1', '가'], ['2', '나'], ['3', '다']], []);
  assert.equal(fieldOf(out, '구분'), undefined);
  assert.match(out.ignored.find(item => item.label === '구분').reason, /순번/);
  assert.equal(out.counts.error, 0);
  assert.equal(out.items.every(item => item.values.ir_direct === false), true);
  const one = buildImportPreview([['구분', '경영체명'], ['1', '가']], []);
  assert.equal(one.items[0].values.ir_direct, false);
});

test('사업자번호: 하이픈·공백·숫자 칸·.0 허용, 9자리·13자리 법인번호는 알기 쉬운 오류', () => {
  for (const v of ['101-81-00001', '101 81 00001', '1018100001', 1018100001, '1018100001.0', '１０１-８１-０００01', ' 101.81.00001 ']) {
    const out = sanitize({ business_registration_number: v });
    assert.deepEqual(out.errors, [], String(v)); assert.equal(out.values.business_registration_number, '101-81-00001', String(v));
  }
  const nine = sanitize({ business_registration_number: '101-81-0001' });
  assert.match(nine.errors[0], /^사업자번호는 숫자 10자리여야 합니다 \(지금 9자리\)/);
  const corp = sanitize({ business_registration_number: '110111-1234567' });
  assert.match(corp.errors[0], /법인등록번호/);
  assert.match(errorHint(corp.errors[0]), /10자리/);
  const sci = sanitize({ business_registration_number: '1.02E+09' });
  assert.match(sci.errors[0], /텍스트/);
});

test('전화번호: 숫자 칸에서 빠진 0, 공백 구분, +82, 유선 번호', () => {
  const cases = [[1012345678, '010-1234-5678'], ['1012345678', '010-1234-5678'], ['010 1234 5678', '010-1234-5678'], ['010.1234.5678', '010-1234-5678'],
    ['+82 10-1234-5678', '010-1234-5678'], ['+82-10-1234-5678', '010-1234-5678'], ['+82 (0)10 1234 5678', '010-1234-5678'], ['821012345678', '010-1234-5678'],
    ['01012345678', '010-1234-5678'], ['0212345678', '02-1234-5678'], ['212345678', '02-1234-5678'], ['021234567', '02-123-4567'], ['0611234567', '061-123-4567'],
    ['07012345678', '070-1234-5678'], ['15881234', '1588-1234'], ['010-1234-5678', '010-1234-5678'], ['010-1234-5678 (대표)', '010-1234-5678 (대표)'], ['', '']];
  for (const [input, expected] of cases) assert.equal(normalizePhone(input), expected, String(input));
  const row = sanitize({ representative_phone: 1012345678, contact_phone: '010 9999 8888' });
  assert.equal(row.values.representative_phone, '010-1234-5678'); assert.equal(row.values.contact_phone, '010-9999-8888');
  // 다시 검사해도 같은 값(서버에서 한 번 더 거친다)
  assert.deepEqual(sanitizeImportRow(row.values).values, row.values);
});

test('접수일자: 엑셀 일련번호·2026.12.01·26.12.01·12/1·Date 객체', () => {
  const now = new Date();
  const y = now.getFullYear();
  assert.equal(sanitize({ intake_date: '46357' }).values.intake_date, '2026-12-01');
  assert.equal(sanitize({ intake_date: 46357 }).values.intake_date, '2026-12-01');
  assert.equal(sanitize({ intake_date: '46357.375' }).values.intake_date, '2026-12-01');
  assert.equal(sanitize({ intake_date: '2026.12.01' }).values.intake_date, '2026-12-01');
  assert.equal(sanitize({ intake_date: '2026. 12. 1.' }).values.intake_date, '2026-12-01');
  assert.equal(sanitize({ intake_date: '26.12.01' }).values.intake_date, '2026-12-01');
  assert.equal(sanitize({ intake_date: '26-12-01' }).values.intake_date, '2026-12-01');
  assert.equal(sanitize({ intake_date: '12/1/26' }).values.intake_date, '2026-12-01');
  assert.equal(sanitize({ intake_date: '12/1', program_year: '2026' }).values.intake_date, '2026-12-01');
  assert.match(sanitize({ intake_date: '12/1' }).values.intake_date, /^\d{4}-12-01$/);
  const md = `${now.getMonth() + 1}/${now.getDate()}`;
  assert.equal(sanitize({ intake_date: md }).values.intake_date, `${y}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`);
  assert.equal(sanitize({ intake_date: new Date(2026, 11, 1) }).values.intake_date, '2026-12-01');
  assert.equal(sanitize({ founded_year: new Date(2019, 3, 1) }).values.founded_year, '2019');
  assert.equal(sanitize({ intake_date: '12월 1주차' }).values.intake_date, '12월 1주차');
});

test('중복: (주)·농업회사법인 표기, 사업자번호 모양이 달라도, 같은 파일 안의 두 번째 행', () => {
  assert.equal(normalizeName('농업회사법인 햇살딸기농장(주)'), normalizeName('햇살딸기농장'));
  assert.equal(normalizeName('㈜ 햇살 딸기농장'), normalizeName('햇살딸기농장'));
  assert.equal(normalizeName('영농조합법인 은하수양봉'), normalizeName('은하수 양봉'));
  assert.equal(normalizeBizNo('101 81 00001'), normalizeBizNo('101-81-00001'));
  const existing = [{ business_name: '햇살딸기농장', business_registration_number: '101-81-00001' }];
  const out = buildImportPreview([['경영체명', '사업자번호'],
    ['농업회사법인 햇살딸기농장(주)', ''], ['다른이름', '1018100001'], ['새농장', '101-81-00009'], ['(주)새농장', ''], ['또다른', '101 81 00009'], ['새농장2', '101-81-00010']], existing);
  assert.deepEqual(out.items.map(item => item.status), ['duplicate', 'duplicate', 'new', 'duplicate', 'duplicate', 'new']);
  assert.deepEqual(out.items.map(item => item.duplicateOf), ['existing', 'existing', undefined, 4, 4, undefined]);
  assert.deepEqual(out.counts, { total: 6, new: 2, duplicate: 4, error: 0 });
});

test('빈 줄·순번만 있는 줄은 건너뛰고, 병합 셀처럼 빈 접수일자는 위 행 값을 잇는다', () => {
  const matrix = [REAL_HEADER, realRow(1), realRow(2, { 접수일자: '' }), ['3', '', '', '', '', '', '', '', ''], ['4', '', '투자전지원사업', '현장코칭'], [], ['', '', '', ''], realRow(5, { 접수일자: '20261208' }), realRow(6, { 접수일자: '' }), ['7'], [], []];
  const out = buildImportPreview(matrix, []);
  assert.equal(out.error, undefined);
  assert.equal(out.skipped, 3);
  assert.deepEqual(out.items.map(item => item.line), [2, 3, 8, 9]);
  assert.deepEqual(out.items.map(item => item.values.intake_date), ['2026-12-01', '2026-12-01', '2026-12-08', '2026-12-08']);
  assert.equal(out.counts.error, 0);
  const onlyNumbers = buildImportPreview([REAL_HEADER, ['1'], ['2']], []);
  assert.equal(onlyNumbers.error, '데이터 행이 없습니다.');
});

test('칸 안 줄바꿈: 한 줄 항목은 공백 하나로, 사업 개요·비고는 줄바꿈 유지', () => {
  const out = sanitize({ address: '전남 나주시\n시연로 1', representative_name: '김\r\n대표', business_summary: '딸기\n스마트팜', notes: '첫째\r\n둘째', business_name: '가\n농장' });
  assert.equal(out.values.address, '전남 나주시 시연로 1');
  assert.equal(out.values.representative_name, '김 대표');
  assert.equal(out.values.business_name, '가 농장');
  assert.equal(out.values.business_summary, '딸기\n스마트팜');
  assert.equal(out.values.notes, '첫째\n둘째');
  const pasted = buildImportPreview(parsePastedTable('경영체명\t상세주소\t사업내용\r\n가농장\t"전남 나주시\r\n시연로 1"\t"딸기\r\n스마트팜"\r\n'), []);
  assert.equal(pasted.items[0].values.address, '전남 나주시 시연로 1');
  assert.equal(pasted.items[0].values.business_summary, '딸기\n스마트팜');
});

test('parsePastedTable: 탭·CRLF·따옴표 칸(줄바꿈·탭·"")·끝 빈 줄, 탭 없으면 CSV', () => {
  assert.deepEqual(parsePastedTable('a\tb\r\n1\t2\r\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parsePastedTable('a\tb\n"x\r\ny"\t"탭\t안"\n"그는 ""예""라고"\t\n\n\n'), [['a', 'b'], ['x\r\ny', '탭\t안'], ['그는 "예"라고', '']]);
  assert.deepEqual(parsePastedTable('a\tb\n12"\t3'), [['a', 'b'], ['12"', '3']]);
  assert.deepEqual(parsePastedTable('﻿a,b\r\n"1,5",2'), [['a', 'b'], ['1,5', '2']]);
  assert.deepEqual(parsePastedTable('a\t\tc\n1\t\t3'), [['a', '', 'c'], ['1', '', '3']]);
  assert.deepEqual(parsePastedTable(''), []);
  assert.deepEqual(parsePastedTable('   \n\t\n'), []);
  assert.deepEqual(parsePastedTable(null), []);
  const out = buildImportPreview(parsePastedTable(['2026 경영체 목록', REAL_HEADER.join('\t'), realRow(1).join('\t'), realRow(2, { 컨설팅구분: 'IR 직행' }).join('\t')].join('\r\n') + '\r\n'), []);
  assert.equal(out.counts.new, 2); assert.equal(out.items[1].values.ir_direct, true); assert.deepEqual(out.items.map(item => item.line), [3, 4]);
});

test('editImportItem: 오류 행 고치기, ir_direct boolean, 중복 → 신규, 파일 안 다른 행과 겹치면 중복', () => {
  const existing = [{ business_name: '기존농장', business_registration_number: '101-81-00099' }];
  const preview = buildImportPreview([['경영체명', '사업자번호', '컨설팅구분', '대표자 연락처'], ['', '101-81-00001', '현장코칭', ''], ['나농장', '101-81-00002', '모름', ''], ['기존농장', '', '컨설팅', ''], ['라농장', '101-81-00004', '컨설팅', '']], existing);
  assert.deepEqual(preview.items.map(item => item.status), ['error', 'error', 'duplicate', 'new']);
  let next = editImportItem(preview, 2, { business_name: '가농장', representative_phone: '1011112222' }, existing);
  assert.equal(next.items[0].status, 'new'); assert.equal(next.items[0].values.representative_phone, '010-1111-2222'); assert.equal(next.items[0].edited, true);
  next = editImportItem(next, 3, { ir_direct: true }, existing);
  assert.equal(next.items[1].status, 'new'); assert.equal(next.items[1].values.ir_direct, true);
  next = editImportItem(next, 3, { ir_direct: false }, existing);
  assert.equal(next.items[1].values.ir_direct, false);
  next = editImportItem(next, 4, { business_name: '새이름농장' }, existing);
  assert.equal(next.items[2].status, 'new'); assert.equal(next.items[2].duplicateOf, undefined);
  next = editImportItem(next, 5, { business_registration_number: '1018100001' }, existing);
  assert.equal(next.items[3].status, 'duplicate'); assert.equal(next.items[3].duplicateOf, 2);
  next = editImportItem(next, 5, { business_registration_number: '101-81-00005', business_name: '(주) 가농장' }, existing);
  assert.equal(next.items[3].status, 'duplicate');
  next = editImportItem(next, 5, { business_name: '라농장' }, existing);
  assert.deepEqual(next.counts, { total: 4, new: 4, duplicate: 0, error: 0 });
  next = editImportItem(next, 2, { business_registration_number: '12345' }, existing);
  assert.equal(next.items[0].status, 'error');
  // 오류가 된 행은 다른 행의 중복 기준이 되지 않는다
  assert.equal(next.items.filter(item => item.status === 'new').length, 3);
  // UI처럼 values 전체를 다시 넣어도 값이 바뀌지 않는다
  const again = editImportItem(next, 3, { ...next.items[1].values }, existing);
  assert.deepEqual(again.items[1].values, next.items[1].values);
  assert.equal(editImportItem(next, 999, { business_name: 'x' }, existing).counts.total, 4);
});

test('엑셀이 숫자·Date·boolean을 그대로 넘겨도(raw 모드) 읽는다', () => {
  const out = buildImportPreview([['경영체명', '사업자번호', '대표자 연락처', '접수일자', '설립연도', 'IR직행'], ['가농장', 1018100001, 1012345678, new Date(2026, 11, 1), 2018, true], ['나농장', 1018100002, null, 46357, undefined, false]], []);
  assert.deepEqual(out.counts, { total: 2, new: 2, duplicate: 0, error: 0 });
  const [a, b] = out.items.map(item => item.values);
  assert.equal(a.business_registration_number, '101-81-00001'); assert.equal(a.representative_phone, '010-1234-5678');
  assert.equal(a.intake_date, '2026-12-01'); assert.equal(a.founded_year, '2018'); assert.equal(a.ir_direct, true);
  assert.equal(a.source_payload['접수일자'], '2026-12-01');
  assert.equal(b.intake_date, '2026-12-01'); assert.equal(b.ir_direct, false); assert.equal(b.representative_phone, undefined);
});

test('실제 양식(더미와 같은 모양): 대표자 연락처가 빠지지 않는다', () => {
  const out = buildImportPreview([REAL_HEADER, realRow(1, { '대표자 연락처': 1000000001 }), realRow(2, { 컨설팅구분: 'IR직행', 경영체명: '농업회사법인 시연농장1(주)', 사업자번호: '101-81-00001' })], []);
  assert.equal(out.items[0].values.representative_phone, '010-0000-0001');
  assert.equal(out.items[1].status, 'duplicate'); assert.equal(out.items[1].duplicateOf, 2);
});

import { applyRemote, hashValue as pseudoHash, recordKey } from '../modules/pseudoSync.js';
test('가상 공유: 키 순서만 바뀌어 돌아온 내 기록은 바뀐 것으로 보지 않는다', () => {
  const data = { name: '가', id: 'c1', nested: { b: 1, a: 2 } };
  const K = recordKey('companies', 'c1');
  const records = new Map([[K, { collection: 'companies', id: 'c1', data }]]);
  const base = { [K]: pseudoHash(data) };
  const out = applyRemote(records, base, [{ collection: 'companies', id: 'c1', data: { id: 'c1', nested: { a: 2, b: 1 }, name: '가' }, deleted: false }]);
  assert.equal(out.applied, 0);
  assert.equal(out.base[K], pseudoHash(data));
  const changed = applyRemote(records, base, [{ collection: 'companies', id: 'c1', data: { id: 'c1', name: '나', nested: { a: 2, b: 1 } }, deleted: false }]);
  assert.equal(changed.applied, 1);
});
