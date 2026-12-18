import test from 'node:test';
import assert from 'node:assert/strict';
import { demoData } from '../modules/pseudoDemo.js';
import { makePseudoSeed } from '../modules/pseudoSeed.js';
import { toRecords, chunkRows, validatePseudoRows } from '../modules/pseudoSync.js';

// 관리자 > 가상 화면 관리: '비우기'와 '더미 다시 넣기'가 서버(pseudo-sync/reset)로 보낼 기록이 검사를 통과하고,
// 비우면 업무 기록 없이 가상 계정만, 더미는 예시 업무 기록이 들어가는지.
const rowsOf = seed => [...toRecords(seed).values()].map(record => ({ collection: record.collection, id: record.id, data: record.data, deleted: false }));
const count = (rows, name) => rows.filter(row => row.collection === name).length;

test('비우기: 가상 계정만 남고 업무 기록은 없다', () => {
  const rows = rowsOf(makePseudoSeed());
  for (const name of ['companies', 'sessions', 'irEvents', 'reportVersions', 'outreachCampaigns']) assert.equal(count(rows, name), 0, name);
  assert.ok(count(rows, 'profiles') >= 4);
  assert.ok(count(rows, 'consultants') >= 2);
  for (const chunk of chunkRows(rows)) assert.doesNotThrow(() => validatePseudoRows(chunk));
});

test('더미 다시 넣기: 예시 경영체·회차·IR·메일이 들어가고 서버 검사를 통과한다', () => {
  const rows = rowsOf(demoData({ outreach: true }));
  assert.ok(count(rows, 'companies') >= 10);
  assert.ok(count(rows, 'sessions') > 0);
  assert.ok(count(rows, 'irEvents') > 0);
  assert.ok(count(rows, 'outreachCampaigns') > 0);
  for (const row of rows.filter(r => r.collection === 'companies')) assert.match(row.id, /^p-/);
  for (const chunk of chunkRows(rows)) assert.doesNotThrow(() => validatePseudoRows(chunk));
});
