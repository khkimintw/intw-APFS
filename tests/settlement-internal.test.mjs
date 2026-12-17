import test from 'node:test';
import assert from 'node:assert/strict';
import { internalKindOf, internalOf, internalTotals, rateMap } from '../modules/settlementInternal.js';

test('내부용: 기본 단가 → 회차 고침 → 추가 항목(음수 포함) 합계', () => {
  const rates = rateMap([{ kind: 'diagnosis', amount: 300000 }, { kind: 'consulting', amount: 300000 }]);
  const sessions = [
    { id: 's1', kind: 'diagnosis', company_id: 'a' },
    { id: 's2', kind: 'consulting', round_number: 1, company_id: 'a' },
    { id: 's3', kind: 'consulting', round_number: 2, remote: true, company_id: 'b' },
    { id: 's4', kind: 'consulting', round_number: 5, company_id: 'b' },
  ];
  assert.equal(internalKindOf(sessions[2]), 'consultingRemote');
  assert.equal(internalKindOf(sessions[3]), null);
  const items = [{ id: 'i1', session_id: 's2', amount: 250000 }, { id: 'i2', consultant_id: 'c1', label: '교통비', amount: 40000 }, { id: 'i3', consultant_id: 'c2', label: '공제', amount: -10000 }];
  const owner = { a: 'c1', b: 'c2' };
  const out = internalTotals({ sessions, rates, items, consultantOf: s => owner[s.company_id] });
  assert.equal(out.total, 300000 + 250000 + 40000 - 10000);
  assert.equal(out.missing, 1); // 비대면 단가 미설정
  assert.equal(out.byConsultant.get('c1'), 590000);
  assert.equal(out.byConsultant.get('c2'), -10000);
  assert.equal(internalOf(sessions[1], rates, out.overrides).source, 'override');
});
