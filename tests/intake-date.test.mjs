import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeIntakeDate } from '../modules/intakeDate.js';
import { intakeOptions, filterCompanies, ALL } from '../modules/companyFilters.js';

test('date-like intake values become YYYY-MM-DD', () => {
  for (const v of ['20261201', '2026-12-01', '2026.12.01', '2026/12/1', '2026. 12. 1.', '2026년 12월 1일', '12/1/26', '12/1/2026', '46357', '2026-12-01T09:00:00+09:00'])
    assert.equal(normalizeIntakeDate(v), '2026-12-01', v);
});
test('non-date values are kept, empty stays empty', () => {
  assert.equal(normalizeIntakeDate('12월 1주차'), '12월 1주차');
  assert.equal(normalizeIntakeDate('20261332'), '20261332');
  assert.equal(normalizeIntakeDate('2026-02-30'), '2026-02-30');
  assert.equal(normalizeIntakeDate(null), '');
  assert.equal(normalizeIntakeDate('  '), '');
});
test('filter options merge differently formatted same dates', () => {
  const rows = [{ intake_date: '20261201' }, { intake_date: '2026-12-01' }, { intake_date: '2026-12-10' }];
  assert.deepEqual(intakeOptions(rows), ['2026-12-10', '2026-12-01']);
  const base = { search: '', theme: ALL, status: ALL, consultant: ALL, intake: '2026-12-01' };
  assert.equal(filterCompanies(rows, base).length, 2);
});
test('yearless M/D uses the program year when given', () => {
  assert.equal(normalizeIntakeDate('1/12', 2026), '2026-01-12');
  assert.equal(normalizeIntakeDate('9/9', '2026'), '2026-09-09');
  assert.equal(normalizeIntakeDate('1월 12일', 2026), '2026-01-12');
  assert.equal(normalizeIntakeDate('1/12'), '1/12');
  assert.equal(normalizeIntakeDate('12월 1주차', 2026), '12월 1주차');
});
