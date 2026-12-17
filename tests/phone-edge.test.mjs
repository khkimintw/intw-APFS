import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTUP_STAGES, autoStartupStage, startupStage, suggestCategory, categoryOptions, companyCategory } from '../modules/companyClass.js';
import { PHONE_FIELDS, phoneDraft, phoneChanges, filledFieldKeys, blankFieldKeys, legacyValue, fieldValue, legacyPhoneLogged, phoneConsultState, callLogInput, selfConsultantInput, kpiCounts } from '../modules/phoneConsult.js';
import { sessionError } from '../modules/workflow.js';

const now = new Date('2026-12-17T00:00:00+09:00');
const [EARLY, MID, LATE] = STARTUP_STAGES;

test('창업 연혁: 설립연도 모양이 달라도 엑셀 업로드와 같이 읽는다', () => {
  for (const value of ['2021', 2021, ' 2021', '2021 ', '２０２１', '2021년', '2021.03.15', '2021-03', '21년']) assert.equal(autoStartupStage(value, now), MID, JSON.stringify(value));
  assert.equal(autoStartupStage('44256', now), MID); // 엑셀 일련번호 2021-03-01
  for (const value of ['', '   ', null, undefined, 0, '0', '1899', '2027', 'abc', '21', NaN]) assert.equal(autoStartupStage(value, now), '', JSON.stringify(value));
  assert.equal(autoStartupStage('1950', now), LATE);
});

test('창업 연혁: 경계(업력 0·2·3·7·8)와 연말·연초', () => {
  assert.equal(autoStartupStage('2026', now), EARLY);
  assert.equal(autoStartupStage('2024', now), EARLY);
  assert.equal(autoStartupStage('2023', now), MID);
  assert.equal(autoStartupStage('2019', now), MID);
  assert.equal(autoStartupStage('2018', now), LATE);
  const newYearsEve = new Date(2026, 11, 31, 23, 59, 59), newYear = new Date(2027, 0, 1, 0, 0, 0);
  assert.equal(autoStartupStage('2024', newYearsEve), EARLY);
  assert.equal(autoStartupStage('2024', newYear), MID);
  assert.equal(autoStartupStage('2027', newYearsEve), '');
  assert.equal(autoStartupStage('2027', newYear), EARLY);
});

test('창업 연혁: 직접 고른 값은 앞뒤 공백·띄어쓰기가 달라도 인정, 아닌 값은 자동', () => {
  assert.deepEqual(startupStage({ startup_stage: ' 7년 이상 ', founded_year: '2025' }, now), { stage: LATE, auto: false });
  assert.deepEqual(startupStage({ startup_stage: '7년이상', founded_year: '2025' }, now), { stage: LATE, auto: false });
  assert.deepEqual(startupStage({ startup_stage: '10년', founded_year: '2025' }, now), { stage: EARLY, auto: true });
  assert.deepEqual(startupStage(null, now), { stage: '', auto: true });
  assert.deepEqual(startupStage({}, now), { stage: '', auto: true });
});

test('분류 추천: 영문 낱말은 단어 안에 숨은 것을 세지 않는다', () => {
  assert.equal(suggestCategory({ business_name: 'Daily Farm', business_summary: '사과 농장' }).minor, '과수·원예');
  assert.deepEqual(suggestCategory({ business_summary: 'pilot 스마트팜' }).words, ['스마트팜']);
  assert.ok(!suggestCategory({ business_summary: 'pilot 딸기 재배' }).words.includes('iot'));
  assert.ok(suggestCategory({ business_summary: 'AI기반 수요 예측' }).words.includes('ai'));
  assert.ok(suggestCategory({ business_summary: 'IoT/AI 스마트팜' }).words.includes('iot'));
  assert.equal(suggestCategory({ business_summary: 'ＡＩ 플랫폼' }).minor, 'AI 기반 농식품 생산·유통'); // 전각
  assert.equal(suggestCategory({ business_summary: 'Rain Gear' }), null);
});

test('분류 추천: 빈 값·여러 분류 낱말·예전 엑셀 원본', () => {
  for (const value of [null, undefined, {}, { business_name: '   ' }, { source_payload: null }]) assert.equal(suggestCategory(value), null);
  const mixed = suggestCategory({ business_summary: '한우 사료와 스마트팜' });
  assert.equal(mixed.major, '축산');
  assert.deepEqual(mixed.words, ['한우', '사료']);
  assert.equal(suggestCategory({ source_payload: { '사업내용(주요제품 등)': '전복 양식' } }).major, '수산');
  assert.equal(suggestCategory({ source_payload: { 개념: '막걸리 양조' } }).minor, '전통식품·주류');
});

test('분류 선택지: null·빈 배열·null 원소·빈 source_payload', () => {
  for (const input of [null, undefined, [], [null, undefined, {}, { source_payload: null }], 'oops']) {
    const opts = categoryOptions(input);
    assert.ok(opts.majors.includes('축산'), JSON.stringify(input));
    assert.ok(opts.minorsOf(undefined).includes('축산업'));
  }
  const opts = categoryOptions([{ category_major: ' 축산 ', category_minor: '양봉' }, { category_minor: '기타' }]);
  assert.equal(opts.majors.filter(m => m === '축산').length, 1);
  assert.deepEqual(opts.minorsOf('축산').slice(0, 2), ['축산업', '양봉']);
  assert.ok(opts.minorsOf('없는 대구분').includes('기타'));
  assert.deepEqual(companyCategory({ category_major: '  ', source_payload: { 대구분: ' 수산 ' } }), { major: '수산', minor: '' });
  assert.deepEqual(companyCategory(null), { major: '', minor: '' });
});

test('유선상담 입력: null·빈 문자열·공백은 모두 같은 빈칸', () => {
  for (const blank of [null, undefined, '', '   ', '\n\t']) {
    const company = { theme: blank, revenue: '3억' };
    assert.equal(phoneDraft(company).theme, '', JSON.stringify(blank));
    assert.ok(blankFieldKeys(company).includes('theme'));
    for (const draftValue of [null, undefined, '', '  ']) assert.deepEqual(phoneChanges(company, { theme: draftValue }), {}, `${JSON.stringify(blank)}→${JSON.stringify(draftValue)}`);
  }
  assert.deepEqual(phoneChanges({ theme: '스마트팜' }, { theme: '  스마트팜  ' }), {});
  assert.deepEqual(phoneChanges({ theme: '스마트팜 ' }, { theme: '스마트팜' }), {});
  assert.deepEqual(phoneChanges({ theme: '스마트팜' }, { theme: '   ' }), { theme: null });
  assert.deepEqual(phoneChanges({ revenue: 0 }, phoneDraft({ revenue: 0 })), {});
  assert.equal(phoneDraft({ revenue: 0 }).revenue, '0');
  assert.deepEqual(phoneChanges({}, null), {});
  assert.deepEqual(phoneChanges(null, { theme: '새 테마' }), { theme: '새 테마' });
  assert.deepEqual(phoneChanges({}, { unknown_key: 'x', theme: 'y' }), { theme: 'y' });
  assert.equal(Object.keys(phoneDraft(null)).length, PHONE_FIELDS.length);
});

test('유선상담 입력: 메모·비고의 * 는 가린 연락처가 아니다', () => {
  const company = { notes: '*중요* 3월 재연락', intween_notes: '★ 우선', representative_phone: '***-****-5678' };
  const draft = phoneDraft(company);
  assert.equal(draft.notes, '*중요* 3월 재연락');
  assert.equal(draft.representative_phone, '');
  assert.deepEqual(phoneChanges(company, draft), {});
  assert.deepEqual(phoneChanges(company, { ...draft, notes: '' }), { notes: null });
  assert.deepEqual(phoneChanges(company, { ...draft, notes: '*중요* 4월' }), { notes: '*중요* 4월' });
  // 가린 연락처 칸은 비워 두면 그대로, 새로 넣으면 바뀐다
  assert.deepEqual(phoneChanges(company, { ...draft, representative_phone: '  ' }), {});
  assert.deepEqual(phoneChanges(company, { ...draft, representative_phone: '010-1111-2222' }), { representative_phone: '010-1111-2222' });
});

test('예전 엑셀 원본 값: 빈 source_payload, 공백, 저장값이 먼저', () => {
  for (const payload of [null, undefined, {}, 'text', []]) {
    assert.equal(legacyValue({ source_payload: payload }, 'notes'), '');
    assert.equal(legacyValue({ source_payload: payload }, 'no_such_key'), '');
  }
  const company = { source_payload: { 비고: '  ', 특이사항: ' 오전 통화 ', 대구분: '농식품\n 일반', 개념: '딸기' } };
  assert.equal(fieldValue(company, 'notes'), '오전 통화');
  assert.equal(fieldValue(company, 'category_major'), '농식품 일반');
  assert.equal(fieldValue({ ...company, notes: '새 비고' }, 'notes'), '새 비고');
  assert.equal(fieldValue({ ...company, notes: '   ' }, 'notes'), '오전 통화');
  assert.equal(phoneDraft(company).business_summary, '딸기');
  // 고치지 않으면 보낼 것이 없고, 고치면 그 값만, 예전 값이 있던 칸은 '새로 채운 칸'이 아니다
  assert.deepEqual(phoneChanges(company, phoneDraft(company)), {});
  const changes = phoneChanges(company, { ...phoneDraft(company), business_summary: '딸기 잼', revenue: '1억' });
  assert.deepEqual(changes, { business_summary: '딸기 잼', revenue: '1억' });
  assert.deepEqual(filledFieldKeys(company, changes), ['revenue']);
  assert.deepEqual(filledFieldKeys(company, { revenue: null, theme: '  ', hack: 'x' }), []);
  assert.deepEqual(filledFieldKeys(company, null), []);
});

test('예전 엑셀 유선상담 기록: 미진행을 뜻하는 말은 완료로 보지 않는다', () => {
  const logged = value => legacyPhoneLogged({ source_payload: { '초기 사전 진단(유선 상담)': value } });
  for (const value of ['완료', 'O', '7/15 통화, IR 희망', true]) assert.equal(logged(value), true, String(value));
  for (const value of ['', '  ', null, 0, false, 'N', 'no', '미진행', '미완', '미정', '예정', '부재중', '부재', '0', '０', 'Ｘ', '×', '—', ' - ']) assert.equal(logged(value), false, String(value));
  assert.equal(legacyPhoneLogged(null), false);
  assert.equal(legacyPhoneLogged({ source_payload: null }), false);
  assert.deepEqual(phoneConsultState({ phone_consult_done_at: '', source_payload: { '초기 사전 진단(유선 상담)': '부재중' } }), { done: false, at: null, legacy: false });
});

test('이력·자체 컨설턴트·KPI 입력이 이상해도 던지는 오류는 정리된 Error', () => {
  assert.throws(() => callLogInput(null), /JSON 객체/);
  assert.throws(() => callLogInput([]), /JSON 객체/);
  assert.throws(() => callLogInput({ note: 'a\0b' }), /4000자/);
  assert.deepEqual(callLogInput({ note: '   ', filled_fields: 'revenue', mark_done: 'true' }), { note: null, filled_fields: [], mark_done: false });
  assert.deepEqual(callLogInput({ filled_fields: [null, {}, 'theme', 'theme', '__proto__', 'toString'] }).filled_fields, ['theme']);
  for (const body of [null, undefined, [], 'x']) assert.throws(() => selfConsultantInput(body), /JSON 객체/);
  assert.deepEqual(selfConsultantInput({ self_consultant_note: '   ' }), { self_consultant_note: null });
  assert.throws(() => selfConsultantInput({ self_consultant: 'true' }), /참\/거짓/);
  assert.deepEqual(kpiCounts(new Map(), null), { diagnosis: [], consulting: [], self: 0 });
});

const consulting = (round, extra = {}) => ({ kind: 'consulting', round_number: round, ...extra });
test('상담 회차: 진단 1회, 컨설팅 1~3회, 회차 값 모양', () => {
  assert.equal(sessionError({ kind: 'diagnosis', round_number: 1 }), '');
  assert.match(sessionError({ kind: 'diagnosis', round_number: 2 }), /진단은 1회/);
  assert.match(sessionError({ kind: 'diagnosis', round_number: 1 }, [{ kind: 'diagnosis', round_number: 1 }]), /이미 있습니다/);
  assert.equal(sessionError({ kind: 'diagnosis', round_number: '1' }), '');
  for (const round of [0, -1, 4, 1.5, '', ' ', null, undefined, true, 'abc', NaN, Infinity]) assert.notEqual(sessionError(consulting(round)), '', JSON.stringify(round));
  assert.match(sessionError({ kind: 'Consulting', round_number: 1 }), /상담 유형/);
  assert.match(sessionError(null), /상담 유형/);
  assert.equal(sessionError(consulting(1), null), '');
  assert.equal(sessionError(consulting(1), [null, undefined]), '');
});

test('상담 회차: 앞 회차가 있어야 등록, 중복·순서 뒤섞임·중간 회차 삭제', () => {
  assert.match(sessionError(consulting(2), []), /1회를 먼저/);
  assert.match(sessionError(consulting(3), [consulting(1)]), /2회를 먼저/);
  assert.equal(sessionError(consulting(2), [consulting(1)]), '');
  assert.equal(sessionError(consulting(3), [consulting(2), consulting(1)]), '');
  assert.equal(sessionError(consulting(3), [consulting('2'), consulting('1')]), ''); // 문자열 회차
  // 진단 1회는 컨설팅 1회 대신이 아니다
  assert.match(sessionError(consulting(2), [{ kind: 'diagnosis', round_number: 1 }]), /1회를 먼저/);
  // 2회를 지우고 3회만 남은 경우: 2회 다시 등록 가능, 3회 중복 불가
  const afterDelete = [consulting(1), consulting(3)];
  assert.equal(sessionError(consulting(2), afterDelete), '');
  assert.match(sessionError(consulting(3), afterDelete), /이미 있습니다/);
  // 1회를 지운 경우: 1회 다시 등록 가능
  assert.equal(sessionError(consulting(1), [consulting(2), consulting(3)]), '');
  // 중복 데이터가 있어도 판단은 같다
  assert.match(sessionError(consulting(1), [consulting(1), consulting(1)]), /이미 있습니다/);
});

test('상담 회차: 날짜·시간은 서버와 같은 규칙(지난 날짜는 기록용으로 허용)', () => {
  assert.equal(sessionError(consulting(1, { scheduled_on: '2020-01-01' })), '');
  assert.equal(sessionError(consulting(1, { scheduled_on: '2028-02-29' })), '');
  for (const date of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-1-1', '20261201', '2026/12/01', ' 2026-12-01']) assert.match(sessionError(consulting(1, { scheduled_on: date })), /방문 가능일/, date);
  assert.equal(sessionError(consulting(1, { scheduled_on: '' })), '');
  assert.equal(sessionError(consulting(1, { scheduled_on: null })), '');
  for (const time of ['09:00', '23:59', '00:00', '14:30:00']) assert.equal(sessionError(consulting(1, { scheduled_time: time })), '', time);
  for (const time of ['24:00', '9:00', '12:60', '오후 2시', '14:30:60']) assert.match(sessionError(consulting(1, { scheduled_time: time })), /방문 시간/, time);
  assert.equal(sessionError(consulting(1, { scheduled_time: '' })), '');
});

test('새로 채운 칸 목록도 상속 이름(toString·__proto__)은 뺀다', () => {
  assert.deepEqual(filledFieldKeys({}, { toString: 'x', constructor: 'y', theme: '스마트팜' }), ['theme']);
});
