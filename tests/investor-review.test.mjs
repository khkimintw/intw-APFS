import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewValues, reviewSummary, roundLabel, irDateLabel, interestOf } from '../modules/investorReview.js';

const company = { business_name: '굿대디', ir_round: 10 };
const rows = [
  { investor: 'A벤처스', reviewer: '김OO', title: '이사', phone: '010-0000-0001', email: 'a@example.com', interest: '3', followup: '희망', market: '시장 의견', product: '제품 의견', team: '팀 의견', comment: '종합 의견', request: '매출 자료' },
  { investor: 'B파트너스', interest: '1', followup: '미희망', comment: '보수적', request: '없음' },
  { investor: 'C캐피탈', interest: '2점', followup: '', market: '해당 없음' },
];

test('round and date labels follow the 농금원 cover format', () => {
  assert.equal(roundLabel('제10회'), '정기 10차');
  assert.equal(roundLabel(16), '정기 16차');
  assert.equal(roundLabel('정기 10차 사업설명회(IR)'), '정기 10차');
  assert.equal(roundLabel('수시 2차'), '수시 2차');
  assert.equal(roundLabel(''), '');
  assert.equal(irDateLabel('2026. 11. 26.(목) 14:00'), '2026. 11. 26');
  assert.equal(irDateLabel('2026-11-5'), '2026. 11. 05');
});

test('interest scores give max / min / average', () => {
  assert.equal(interestOf({ interest: '4' }), 4);
  assert.equal(interestOf({ score: '82점' }), null);
  assert.equal(interestOf({ score: '4.5/5' }), 4.5);
  const s = reviewSummary(rows);
  assert.deepEqual([s.count, s.max, s.min, s.mean, s.followupYes], [3, '3', '1', '2', 1]);
});

test('values fill section tables by number and list only follow-up investors', () => {
  const v = reviewValues({ company, rows, meta: { ir_date: '2026. 11. 26.' } });
  assert.equal(v.ROUND, '정기 10차');
  assert.equal(v.YEAR, '2026');
  assert.equal(v.IR_DATE, '2026. 11. 26');
  assert.equal(v.MARKET_1, '시장 의견');
  assert.equal(v.MARKET_3, '-');
  assert.equal(v.TEAM_2, '-');
  assert.equal(v.OVERALL_1, '종합 의견\n보완 요청: 매출 자료');
  assert.equal(v.OVERALL_2, '보수적');
  assert.equal(v.OVERALL_3, '-');
  assert.deepEqual([v.INVESTOR_COUNT, v.MAX_SCORE, v.MIN_SCORE, v.AVG_SCORE], ['3', '3', '1', '2']);
  assert.deepEqual([v.LEAD_ORG_1, v.LEAD_NAME_1, v.LEAD_TITLE_1, v.LEAD_PHONE_1, v.LEAD_EMAIL_1, v.LEAD_INTEREST_1, v.LEAD_NO_1], ['A벤처스', '김OO', '이사', '010-0000-0001', 'a@example.com', '3', '1']);
  assert.equal(Object.hasOwn(v, 'LEAD_ORG_2'), false);
});

test('no follow-up investors leaves one dash row', () => {
  const v = reviewValues({ company, rows: rows.slice(1) });
  assert.deepEqual([v.LEAD_ORG_1, v.LEAD_NO_1], ['-', '-']);
  assert.equal(Object.hasOwn(v, 'LEAD_ORG_2'), false);
});
