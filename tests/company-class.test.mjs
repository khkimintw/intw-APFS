import test from 'node:test';
import assert from 'node:assert/strict';
import { autoStartupStage, startupStage, suggestCategory, categoryOptions, companyCategory } from '../modules/companyClass.js';
import { PHONE_FIELDS } from '../modules/phoneConsult.js';

const now = new Date('2026-12-17T00:00:00+09:00');
test('창업 연혁: 설립연도로 3구간 자동, 직접 고른 값이 먼저', () => {
  assert.equal(autoStartupStage('2025', now), '1~3년 미만');
  assert.equal(autoStartupStage('2023', now), '4~7년 이내');
  assert.equal(autoStartupStage('2019', now), '4~7년 이내');
  assert.equal(autoStartupStage('2018', now), '7년 이상');
  assert.equal(autoStartupStage('', now), '');
  assert.deepEqual(startupStage({ founded_year: '2025', startup_stage: '7년 이상' }, now), { stage: '7년 이상', auto: false });
  assert.deepEqual(startupStage({ founded_year: '2025' }, now), { stage: '1~3년 미만', auto: true });
});
test('분류 추천과 선택지: 사업 내용 낱말, DB 값 합치기, 예전 엑셀 값', () => {
  assert.equal(suggestCategory({ business_summary: '스마트팜 딸기 재배' }).minor, '테크/스마트팜');
  assert.equal(suggestCategory({ business_summary: '한우 사육' }).major, '축산');
  assert.equal(suggestCategory({ business_summary: '배송 대행' })?.minor ?? '', '');
  const opts = categoryOptions([{ category_major: '수산', category_minor: '굴 양식' }, { source_payload: { 대구분: '농식품  일반' } }]);
  assert.ok(opts.majors.includes('수산'));
  assert.equal(opts.majors.filter(m => m.replace(/\s/g, '') === '농식품일반').length, 1);
  assert.equal(opts.minorsOf('수산')[0], '수산·양식');
  assert.deepEqual(companyCategory({ source_payload: { 대구분: '수산', 소구분: 'AI 기반\n유통' } }), { major: '수산', minor: 'AI 기반 유통' });
});
test('유선상담 항목: 담당자 연락처·이메일·설립연도 빼고 주소·분류·연혁 포함', () => {
  const keys = PHONE_FIELDS.map(f => f.key);
  for (const k of ['contact_phone', 'contact_email', 'founded_year']) assert.ok(!keys.includes(k), k);
  for (const k of ['address', 'category_major', 'category_minor', 'startup_stage', 'intween_notes']) assert.ok(keys.includes(k), k);
});
