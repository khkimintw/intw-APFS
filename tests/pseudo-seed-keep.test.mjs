import test from 'node:test';
import assert from 'node:assert/strict';
import { PSEUDO_SEED_VERSION } from '../modules/pseudoSeed.js';
import { makeDemoSeed } from './fixtures/pseudoDemo.js'; // 예전 예시 데이터(채워진 시작 데이터로 합치기 규칙을 본다)
import { upgradeSeed, withSeedHashes, toRecords, fromRecords, diffRecords, applyRemote, mergeFirstSync, validatePseudoRows, chunkRows, hashValue, recordKey, seedIdSet, countUserRecords, ARRAY_COLLECTIONS, MAP_COLLECTIONS, META_KEYS } from '../modules/pseudoSync.js';
import { buildRealRosterData } from '../modules/pseudoRealRoster.js';
import { readFile, readdir } from 'node:fs/promises';

test('예시 버전이 바뀌어도 사람이 추가한 AC/VC·경영체와 고친 예시는 남는다', () => {
  const old = withSeedHashes(makeDemoSeed());
  old.seedVersion = PSEUDO_SEED_VERSION - 1;
  old.investorContacts = [{ id: 'p-inv-1', name: '예시', email: 'x@example.invalid' }, { id: 'p-inv-mine', name: '나인트', email: 'me@intw.co.kr', created_at: '2026-12-17T01:00:00Z' }];
  old.companies.push({ id: 'p-company-mine', business_name: '내가 만든 경영체', status: '배정 대기' });
  old.companies[0] = { ...old.companies[0], business_name: '이름 고친 예시' }; // 사람이 고친 예시
  const removedSeed = old.companies[1].id;
  old.companies.splice(1, 1); // 사람이 지운 예시
  const seed = makeDemoSeed();
  seed.companies.push({ id: 'p-company-new-seed', business_name: '새 예시' });
  const out = upgradeSeed(old, seed, PSEUDO_SEED_VERSION);
  assert.equal(out.seedVersion, PSEUDO_SEED_VERSION);
  assert.ok(out.investorContacts.some(item => item.id === 'p-inv-mine'));
  assert.ok(out.companies.some(item => item.id === 'p-company-mine'));
  assert.equal(out.companies.find(item => item.id === old.companies[0].id).business_name, '이름 고친 예시');
  assert.ok(!out.companies.some(item => item.id === removedSeed), '지운 예시는 되살리지 않음');
  assert.ok(out.companies.some(item => item.id === 'p-company-new-seed'), '새 예시는 더함');
  // 다시 읽어도 그대로
  const again = upgradeSeed(out, seed, PSEUDO_SEED_VERSION);
  assert.deepEqual(again.companies.map(item => item.id), out.companies.map(item => item.id));
  assert.ok(countUserRecords(out, makeDemoSeed()) >= 3);
});

test('실제 명단으로 채우기: 사람이 가상 화면에서 만든 기록은 남긴다', () => {
  const base = makeDemoSeed();
  base.profiles.push({ id: 'p-person-mine', display_name: '나인트', role: 'user', approved: true, active: true });
  base.companies.push({ id: 'p-company-mine', business_name: '내 경영체' });
  base.notifications = [{ id: 'p-note-mine', title: '내 알림' }];
  const team = { consultants: [{ id: 'c1', name: '실제 컨설턴트', team: 'A' }], companies: [{ id: 'k1', business_name: '실제 경영체' }], assignments: [], sessions: [] };
  const out = buildRealRosterData(base, team, '2026-12-17T00:00:00Z');
  assert.ok(out.profiles.some(item => item.id === 'p-person-mine'));
  assert.ok(out.companies.some(item => item.id === 'p-company-mine'));
  assert.ok(out.companies.some(item => item.id === 'p-rco-k1'));
  assert.ok(!out.companies.some(item => item.id === makeDemoSeed().companies[0].id), '예시 경영체는 실제 명단으로 바뀜');
  assert.ok(out.notifications.some(item => item.id === 'p-note-mine'));
});

test('공유 저장소 기록: 나누고 다시 합치면 같은 데이터(모든 묶음)', () => {
  const data = makeDemoSeed();
  data.investorContacts = [{ id: 'a', name: 'A' }]; data.outreachParticipants = [{ campaign_id: 'c', contact_id: 'a', status: 'applied' }];
  data.weeklySkips = [{ week_start: '2026-12-14', reason: 'x' }]; data.feedbackShots = { 'p/1.jpg': 'data:image/jpeg;base64,AA' }; data.mailReplyTo = 'r@intw.co.kr';
  const back = fromRecords(toRecords(data));
  const expected = JSON.parse(JSON.stringify(data));
  delete expected.avatars; // 빈 맵({})은 기록이 없어 빠진다(쓰는 곳이 없으면 새로 만든다)
  assert.deepEqual(back, expected);
  const settlement = { periods: [{ id: 'p-period-2026-1', due_on: '2026-04-10' }], submissions: [] };
  assert.deepEqual(fromRecords(toRecords(settlement, 'settlement_'), 'settlement_'), settlement);
  // 바꾼 기록만 올라간다
  const records = toRecords(data), base = Object.fromEntries([...records].map(([key, record]) => [key, hashValue(record.data)]));
  data.investorContacts.push({ id: 'b', name: 'B' });
  const diff = diffRecords(toRecords(data), base, '');
  assert.deepEqual(diff.upserts.map(item => item.collection + '/' + item.id).sort(), ['_order/investorContacts', 'investorContacts/b']);
  data.investorContacts = data.investorContacts.filter(item => item.id !== 'a');
  assert.ok(diffRecords(toRecords(data), base, '').deletes.some(item => item.collection === 'investorContacts' && item.id === 'a'));
});

test('공유 저장소: 받은 기록 합치기 · 내 미반영 변경 우선 · 처음 맞출 때 내 기록 보존', () => {
  const mine = toRecords({ investorContacts: [{ id: 'a', name: 'A' }] });
  const base = Object.fromEntries([...mine].map(([key, record]) => [key, hashValue(record.data)]));
  const remote = [{ collection: 'investorContacts', id: 'a', data: { id: 'a', name: 'A2' } }, { collection: 'investorContacts', id: 'z', data: { id: 'z', name: 'Z' } }, { collection: '_order', id: 'investorContacts', data: ['a', 'z'] }];
  const merged = applyRemote(mine, base, remote);
  assert.deepEqual(fromRecords(merged.records).investorContacts.map(item => item.name), ['A2', 'Z']);
  // 내 쪽에 안 올린 변경이 있으면 서버 것을 덮어쓰지 않는다
  const dirty = toRecords({ investorContacts: [{ id: 'a', name: '내가 고침' }] });
  assert.equal(fromRecords(applyRemote(dirty, base, remote).records).investorContacts[0].name, '내가 고침');
  // 처음 맞추기: 서버에 없는 내 기록은 남고(올릴 대상), 손대지 않은 예시는 서버 것을 따른다
  const seed = { companies: [{ id: 's1', business_name: '예시', created_at: '2026-12-17T09:00:00Z' }] };
  const local = toRecords({ companies: [...seed.companies, { id: 'mine', business_name: '내 것' }] });
  const seedHashes = { [recordKey('companies', 's1')]: hashValue(seed.companies[0]) };
  const server = [{ collection: 'companies', id: 's1', data: { id: 's1', business_name: '공유에서 고친 예시', created_at: '2026-12-01T00:00:00Z' } }, { collection: '_order', id: 'companies', data: ['s1'] }];
  const first = mergeFirstSync(local, server, { seedIds: seedIdSet(seed), seedHashes });
  assert.deepEqual(fromRecords(first.records).companies.map(item => item.business_name), ['공유에서 고친 예시', '내 것']);
  assert.ok(!(recordKey('companies', 'mine') in first.base), '내 기록은 올릴 대상');
});

test('공유 저장소 검사: 묶음 이름·id·크기', () => {
  assert.throws(() => validatePseudoRows([{ collection: 'auth_users', id: 'x', data: {} }]), /알 수 없는/);
  assert.throws(() => validatePseudoRows([{ collection: 'companies', id: '', data: {} }]), /id/);
  assert.throws(() => validatePseudoRows([{ collection: 'companies', id: 'a', data: 'x'.repeat(10) }]), /모양/);
  assert.throws(() => validatePseudoRows([{ collection: 'companies', id: 'a', data: { x: 'y'.repeat(400 * 1024) } }]), /너무 큽니다/);
  assert.throws(() => validatePseudoRows([{ collection: '_order', id: 'nope', data: [] }]), /순서/);
  assert.throws(() => validatePseudoRows(new Array(401).fill({ collection: 'companies', id: 'a', data: {} })), /400건/);
  assert.deepEqual(validatePseudoRows([{ collection: 'companies', id: 'a', deleted: true, data: { big: 1 } }]), [{ collection: 'companies', id: 'a', data: null, deleted: true }]);
  assert.equal(validatePseudoRows([{ collection: 'avatars', id: 'p/1', data: 'd'.repeat(1000 * 1024) }]).length, 1);
  assert.equal(chunkRows(Array.from({ length: 650 }, (_, i) => ({ collection: 'companies', id: String(i), data: {} }))).length, 3);
});

test('가상 데이터의 모든 칸이 공유 저장소 묶음 목록에 있다(코드에서 찾기)', async () => {
  const dir = new URL('../modules/', import.meta.url);
  const files = (await readdir(dir)).filter(name => /^pseudo.*\.js$|^consultantNotice\.js$/.test(name) && name !== 'pseudoSync.js');
  const keys = new Set();
  for (const name of files) for (const [, key] of (await readFile(new URL(name, dir), 'utf8')).matchAll(/\bd\.([a-zA-Z_]+)\b/g)) keys.add(key);
  for (const key of Object.keys(makeDemoSeed())) keys.add(key);
  const known = new Set([...ARRAY_COLLECTIONS, ...MAP_COLLECTIONS, ...META_KEYS]);
  const ignore = new Set(['people', 'length']); // 읽기만 하는 옛 이름 등
  const unknown = [...keys].filter(key => !known.has(key) && !ignore.has(key));
  assert.deepEqual(unknown, [], '새 가상 데이터 칸은 modules/pseudoSync.js 목록에 넣어 주세요');
});
