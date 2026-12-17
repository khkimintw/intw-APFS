import test from 'node:test';
import assert from 'node:assert/strict';
import { quarterSummary, rateTable, regionOf, sessionAmounts, sessionKind } from '../modules/settlementRates.js';

test('단가 표: 외부용 기본값, 권역별 내부용, 회차 고침, 추가 항목', () => {
  const table = rateTable([
    { audience: 'internal', kind: 'diagnosis', region: 'capital', amount: 300000 },
    { audience: 'internal', kind: 'diagnosis', region: 'local', amount: 350000 },
    { audience: 'internal', kind: 'consulting', region: 'capital', amount: 300000 },
    { audience: 'internal', kind: 'consulting', region: 'local', amount: 330000 },
    { audience: 'external', kind: 'consulting', region: 'local', amount: 450000 },
  ]);
  assert.equal(table.external.diagnosis.capital, 420000);
  assert.equal(table.external.consulting.local, 450000);
  const seoul = { id: 'a', address: '서울특별시 강남구', consultant_id: 'c1' }, jeju = { id: 'b', address: '제주특별자치도 제주시', consultant_id: 'c2' };
  assert.equal(regionOf(seoul), 'capital'); assert.equal(regionOf(jeju), 'local');
  const sessions = [
    { id: 's1', kind: 'diagnosis', company_id: 'a', scheduled_on: '2026-10-02' },
    { id: 's2', kind: 'consulting', round_number: 1, company_id: 'b', scheduled_on: '2026-11-03' },
    { id: 's3', kind: 'consulting', round_number: 2, remote: true, company_id: 'b', scheduled_on: '2026-11-20' },
    { id: 's4', kind: 'consulting', round_number: 5, company_id: 'b', scheduled_on: '2026-11-21' },
  ];
  assert.equal(sessionKind(sessions[3]), null);
  const byId = { a: seoul, b: jeju };
  const items = [{ id: 'i1', session_id: 's2', amount: 250000 }, { id: 'i2', consultant_id: 'c1', label: '교통비', amount: 40000 }];
  const out = quarterSummary({ sessions, companyOf: s => byId[s.company_id], table, items, presentations: 1 });
  assert.equal(out.external, 420000 + 450000 + 210000 + 3560000);
  assert.equal(out.internal, 300000 + 250000 + 40000);
  assert.equal(out.missing, 1); // 비대면 내부 단가 없음
  assert.equal(out.byConsultant.get('c1').internal, 340000);
  assert.equal(out.byMonth.get('2026-11').external, 660000);
  assert.equal(sessionAmounts(sessions[1], jeju, table, out.overrides).internalSource, 'override');
});
