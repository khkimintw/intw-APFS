import test from 'node:test';
import assert from 'node:assert/strict';
import { lastRequestAt, needsUpdate, monthGrid, cleanAvailability, shortDays, mondayOf, kstToday } from '../modules/availability.js';

test('월요일 09:00(한국) 기준: 월요일 8시면 지난주 월요일, 9시 넘으면 이번 주', () => {
  assert.equal(lastRequestAt(new Date('2026-12-21T08:59:00+09:00')), new Date('2026-12-14T09:00:00+09:00').toISOString());
  assert.equal(lastRequestAt(new Date('2026-12-21T09:00:00+09:00')), new Date('2026-12-21T09:00:00+09:00').toISOString());
  assert.equal(lastRequestAt(new Date('2026-12-20T23:00:00+09:00')), new Date('2026-12-14T09:00:00+09:00').toISOString());
  const now = new Date('2026-12-22T10:00:00+09:00');
  assert.equal(needsUpdate([], now), true);
  assert.equal(needsUpdate([{ updated_at: '2026-12-20T00:00:00.000Z' }], now), true);
  assert.equal(needsUpdate([{ updated_at: '2026-12-21T01:00:00.000Z' }], now), false);
});
test('달력 칸은 월요일 시작, 그 달 날짜만', () => {
  const cells = monthGrid('2026-12');
  assert.equal(cells.length % 7, 0);
  assert.equal(cells.filter(Boolean).length, 31);
  assert.equal(cells[1], '2026-12-01'); // 12/1은 화요일
  assert.equal(mondayOf('2026-12-17'), '2026-12-14');
  assert.match(kstToday(new Date('2026-12-17T15:30:00Z')), /^2026-12-18$/);
});
test('저장 값 정리: 다른 달·잘못된 날짜·중복 제거', () => {
  const out = cleanAvailability({ month: '2026-12', days: ['2026-12-03', '2026-12-03', '2026-11-30', '2026-12-32', 'x', '2026-12-01'], note: '  오전만 ' });
  assert.deepEqual(out.days, ['2026-12-01', '2026-12-03']);
  assert.equal(out.note, '오전만');
  assert.throws(() => cleanAvailability({ month: '2026-13', days: [] }));
  assert.equal(shortDays(new Set(['2026-12-14', '2026-12-16']), ['2026-12-14', '2026-12-15', '2026-12-16']), '월·수');
});

test('가상: 본인 저장 → 팀장 알림, 다른 팀은 못 고침, 월요일 요청 알림', async () => {
  const store = new Map(); globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  globalThis.window = { setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };
  globalThis.document = { visibilityState: 'visible' };
  const { pseudoRequest, readPseudoData, writePseudoData } = await import('../modules/pseudoApi.js');
  pseudoRequest({ pseudoMode: 'admin' }, '/companies');
  const d = readPseudoData();
  const head = d.consultants.find(c => c.is_head), member = d.consultants.find(c => !c.is_head && c.head_id === head.id);
  assert.ok(head?.profile_id && member?.profile_id, '예시 데이터에 팀장·구성원 계정이 있어야 함');
  const outsider = { id: 'p-con-x', name: '다른 팀', is_head: false, head_id: null, active: true, profile_id: null, source: 'team' };
  writePseudoData({ ...d, consultants: [...d.consultants, outsider] });
  const asMember = { pseudoMode: 'user', pseudoAs: member.profile_id }, asHead = { pseudoMode: 'user', pseudoAs: head.profile_id };
  const month = kstToday().slice(0, 7);
  // 월요일 요청 알림(가상은 알림을 열 때 만든다)
  const first = pseudoRequest(asMember, '/notifications');
  assert.ok(first.items.some(n => n.kind === 'availability_request'));
  pseudoRequest(asMember, '/availability', { method: 'PUT', body: { consultant_id: member.id, month, days: [month + '-28', month + '-29'], note: '오전만' } });
  assert.ok(pseudoRequest(asMember, '/notifications').items.every(n => n.kind !== 'availability_request' || n.read_at), '갱신하면 요청 알림은 읽음');
  const headNotes = pseudoRequest(asHead, '/notifications').items;
  assert.ok(headNotes.some(n => n.kind === 'availability_updated'), '팀장에게 갱신 알림');
  const seen = pseudoRequest(asHead, `/availability?from=${month}&to=${month}`);
  assert.ok(seen.some(r => r.consultant_id === member.id));
  assert.throws(() => pseudoRequest(asMember, '/availability', { method: 'PUT', body: { consultant_id: 'p-con-x', month, days: [] } }), /권한/);
  pseudoRequest(asHead, '/availability', { method: 'PUT', body: { consultant_id: member.id, month, days: [month + '-30'] } });
  assert.deepEqual(pseudoRequest(asHead, `/availability?from=${month}&to=${month}`).find(r => r.consultant_id === member.id).days, [month + '-30']);
});
