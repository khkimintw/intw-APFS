import test from 'node:test';
import assert from 'node:assert/strict';
import { companyPayload, sessionPayload, irEventPayload, COMPANY_EDIT, COMPANY_COLUMNS } from '../lib/server/contracts.js';

const bad = (fn, code = 'INVALID_VALUE') => assert.throws(fn, error => error.code === code && error.status === 400);
const current = { kind: 'consulting', round_number: 1 };

test('COMPANY_EDIT 항목은 모두 COMPANY_COLUMNS로 다시 읽을 수 있다', () => {
  for (const key of COMPANY_EDIT) assert.ok(COMPANY_COLUMNS.includes(key), key);
});

test('분류: 공백은 한 칸으로, 앞뒤 공백 뒤 100자까지, 객체·배열·불린은 거절', () => {
  assert.equal(companyPayload({ category_major: '  축산\n\t 가공  ' }).category_major, '축산 가공');
  assert.equal(companyPayload({ category_minor: '   ' }).category_minor, null);
  assert.equal(companyPayload({ category_minor: null }).category_minor, null);
  assert.equal(companyPayload({ category_major: '' }).category_major, null);
  assert.equal(companyPayload({ category_major: ' ' + '가'.repeat(100) + ' ' }).category_major, '가'.repeat(100));
  assert.equal(companyPayload({ category_major: 2024 }).category_major, '2024');
  bad(() => companyPayload({ category_major: '가'.repeat(101) }));
  for (const value of [{}, ['a', 'b'], true, NaN]) bad(() => companyPayload({ category_major: value }));
  bad(() => companyPayload({ category_minor: 'a\u0000b' }));
  // 주입처럼 보이는 문자열은 그대로 텍스트로 저장한다(쿼리는 매개변수로 간다).
  assert.equal(companyPayload({ category_major: "x'); drop table companies;--" }).category_major, "x'); drop table companies;--");
});

test('창업 연혁: DB check와 같은 세 값만, 공백·전각 물결은 정리', () => {
  for (const v of ['1~3년 미만', '4~7년 이내', '7년 이상']) assert.equal(companyPayload({ startup_stage: v }).startup_stage, v);
  assert.equal(companyPayload({ startup_stage: ' 7년  이상 ' }).startup_stage, '7년 이상');
  assert.equal(companyPayload({ startup_stage: '１～３년 미만' }).startup_stage, '1~3년 미만');
  assert.equal(companyPayload({ startup_stage: '' }).startup_stage, null);
  assert.equal(companyPayload({ startup_stage: '  ' }).startup_stage, null);
  for (const v of ['3년', '7년이상x', 7, true, {}]) bad(() => companyPayload({ startup_stage: v }));
});

test('IR 일시: ISO 모양만 받고, DB가 거절할 느슨한 값은 400', () => {
  assert.equal(companyPayload({ ir_scheduled_at: '2026-12-20T05:00:00.000Z' }).ir_scheduled_at, '2026-12-20T05:00:00.000Z');
  assert.equal(companyPayload({ ir_rehearsal_at: '2026-12-20T14:00+09:00' }).ir_rehearsal_at, '2026-12-20T14:00+09:00');
  assert.equal(companyPayload({ ir_material_due_at: '2026-12-20' }).ir_material_due_at, '2026-12-20');
  assert.equal(companyPayload({ ir_confirmed_at: '2026-11-19T05:00:00.123456+00:00' }).ir_confirmed_at, '2026-11-19T05:00:00.123456+00:00');
  assert.equal(companyPayload({ ir_scheduled_at: '' }).ir_scheduled_at, null);
  assert.equal(companyPayload({ ir_scheduled_at: '   ' }).ir_scheduled_at, null);
  for (const v of ['1', 'Dec 1 2026', '2026-02-30', '2026-13-01', '0000-01-01T00:00:00Z', '2026-12-20T24:00', 'now', 1766000000000, {}]) bad(() => companyPayload({ ir_scheduled_at: v }));
});

test('설립연도: 4자리 연도(전각 포함)만, 16진수·지수·배열은 거절, 공백은 비움', () => {
  assert.equal(companyPayload({ founded_year: '２０２０' }).founded_year, '2020');
  assert.equal(companyPayload({ founded_year: ' 2018 ' }).founded_year, '2018');
  assert.equal(companyPayload({ founded_year: '2018.0' }).founded_year, '2018');
  assert.equal(companyPayload({ founded_year: 2018 }).founded_year, '2018');
  assert.equal(companyPayload({ founded_year: '  ' }).founded_year, null);
  for (const v of ['0x7D0', '2e3', [2020], '1899', '20201', true, '2018년']) bad(() => companyPayload({ founded_year: v }));
});

test('사업자번호: 숫자형·전각도 10자리면 000-00-00000, 아니면 400', () => {
  assert.equal(companyPayload({ business_registration_number: 1018100001 }).business_registration_number, '101-81-00001');
  assert.equal(companyPayload({ business_registration_number: '１０１-８１-０００１' + '1' }).business_registration_number, '101-81-00011');
  assert.equal(companyPayload({ business_registration_number: '' }).business_registration_number, null);
  for (const v of ['101-81-0001', '110111-1234567', {}, 'a'.repeat(41)]) bad(() => companyPayload({ business_registration_number: v }));
});

test('사업 연도·IR 회차: 숫자만 있는 문자열도 정수로 받는다', () => {
  assert.equal(companyPayload({ program_year: '2026' }).program_year, 2026);
  assert.equal(companyPayload({ program_year: 2026 }).program_year, 2026);
  assert.equal(companyPayload({ ir_round: '３' }).ir_round, 3);
  assert.equal(companyPayload({ ir_round: '' }).ir_round, null);
  for (const v of ['2026.5', 1999, '20 26', true]) bad(() => companyPayload({ program_year: v }));
  for (const v of [0, 1000, 1.5, '-1', '1e2']) bad(() => companyPayload({ ir_round: v }));
});

test('진행 상태: DB NOT NULL이므로 null·빈 값은 보내지 않는다', () => {
  assert.equal('status' in companyPayload({ status: null, theme: 'a' }), false);
  assert.equal('status' in companyPayload({ status: '   ', theme: 'a' }), false);
  assert.equal(companyPayload({ status: ' 배정 대기 ' }).status, '배정 대기');
  bad(() => companyPayload({ status: 3 }));
});

test('접수일자·유선상담·기업진단: 객체/불린 거절, 빈 값 정리', () => {
  assert.equal(companyPayload({ intake_date: 46357 }).intake_date, '2026-12-01');
  assert.equal(companyPayload({ intake_date: '' }).intake_date, null);
  for (const v of [{ a: 1 }, true, ['2026-12-01']]) bad(() => companyPayload({ intake_date: v }));
  const cleared = companyPayload({ phone_consult_done_at: '' });
  assert.equal(cleared.phone_consult_done_at, null);
  assert.equal(cleared.phone_consult_by, null);
  bad(() => companyPayload({ phone_consult_done_at: '2026-12-01' }));
  assert.equal(companyPayload({ diagnosis_need: ' 필요 ' }).diagnosis_need, '필요');
  bad(() => companyPayload({ diagnosis_need: '아마도' }));
});

test('경영체명·알 수 없는 키·빈 객체·__proto__', () => {
  bad(() => companyPayload({ business_name: '   ' }));
  bad(() => companyPayload({ business_name: null }));
  bad(() => companyPayload({ business_name: 'a'.repeat(301) }));
  bad(() => companyPayload({}, false), 'INVALID_FIELDS');
  bad(() => companyPayload({ representative_phone: '010' }), 'INVALID_FIELDS');
  bad(() => companyPayload(JSON.parse('{"__proto__":{"x":1}}')), 'INVALID_FIELDS');
  bad(() => companyPayload(null), 'INVALID_BODY');
  bad(() => companyPayload([]), 'INVALID_BODY');
  bad(() => companyPayload({ ir_direct: 'true' }));
  bad(() => companyPayload({ assigned_consultant_id: 'not-a-uuid' }), 'INVALID_ID');
});

test('회차: 유형·회차 범위·날짜·시간', () => {
  assert.deepEqual(sessionPayload({ kind: 'diagnosis', round_number: 1 }, { create: true }), { kind: 'diagnosis', round_number: 1 });
  bad(() => sessionPayload({ kind: 'diagnosis', round_number: 2 }, { create: true }), 'INVALID_ROUND');
  bad(() => sessionPayload({ kind: 'consulting', round_number: 4 }, { create: true }), 'INVALID_ROUND');
  bad(() => sessionPayload({ kind: 'consulting' }, { create: true }), 'INVALID_ROUND');
  bad(() => sessionPayload({ kind: 'consulting', round_number: '1' }, { create: true }));
  bad(() => sessionPayload({ kind: 'consulting', round_number: null }, { create: true }));
  bad(() => sessionPayload({ kind: 'other', round_number: 1 }, { create: true }));
  bad(() => sessionPayload({ kind: 'diagnosis' }, { current: { kind: 'consulting', round_number: 2 } }), 'INVALID_ROUND');
  assert.equal(sessionPayload({ scheduled_on: '2028-02-29' }, { current }).scheduled_on, '2028-02-29');
  assert.equal(sessionPayload({ scheduled_on: '' }, { current }).scheduled_on, null);
  for (const v of ['2027-02-29', '0000-01-01', '2026-1-01', '2026-12-01T00:00', 20261201]) bad(() => sessionPayload({ scheduled_on: v }, { current }), 'INVALID_DATE');
  assert.equal(sessionPayload({ scheduled_time: '09:30' }, { current }).scheduled_time, '09:30');
  assert.equal(sessionPayload({ scheduled_time: '' }, { current }).scheduled_time, null);
  for (const v of ['24:00', '9:30', '09:60', 930]) bad(() => sessionPayload({ scheduled_time: v }, { current }), 'INVALID_TIME');
  bad(() => sessionPayload({ report_status: null }, { current }));
  bad(() => sessionPayload({ remote: 'false' }, { current }));
  bad(() => sessionPayload({ company_id: 'x' }, { current }), 'INVALID_FIELDS');
});

test('회차: 확정자·확정 시각은 클라이언트 값을 버린다(서버가 정함)', () => {
  const payload = sessionPayload({ confirmed_by: 'x', confirmed_at: 'garbage', remote: true }, { current });
  assert.deepEqual(payload, { remote: true });
  assert.deepEqual(sessionPayload({ confirmed_by: '00000000-0000-4000-8000-000000000000' }, { current }), {});
});

test('IR 일정: 본문이 객체가 아니면 400(500 아님)', () => {
  bad(() => irEventPayload(null, true), 'INVALID_BODY');
  bad(() => irEventPayload([], false), 'INVALID_BODY');
  bad(() => irEventPayload({ kind: 'presentation', starts_at: '2026-12-20T05:00:00Z' }, true));
  assert.equal(irEventPayload({ kind: 'presentation', starts_at: '2026-12-20T05:00:00Z', round_number: 3 }, true).round_number, 3);
});

// 알려진 버그(modules/companyImport.js, 이 파일 범위 밖): sanitizeImportRow의 fields 목록에 program_year가 없어
// 엑셀 '진행연도' 열이 버려지고, 연도 없는 접수일('12/1')은 진행연도가 아니라 올해로 바뀐다.
test('엑셀 가져오기: 진행연도 열을 살린다', async () => {
  const { sanitizeImportRow } = await import('../modules/companyImport.js');
  const { values } = sanitizeImportRow({ business_name: '가', program_year: '2025', intake_date: '12/1' });
  assert.equal(values.program_year, 2025);
  assert.equal(values.intake_date, '2025-12-01');
});
