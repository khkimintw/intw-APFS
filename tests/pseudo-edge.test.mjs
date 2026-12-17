// 가상 화면(Pseudo) 데이터 층 엣지케이스: 공유 저장소 동기화 엔진(pseudoSync)과 가짜 API(pseudoApi).
// 서버는 메모리 안의 가짜(jsonb처럼 키 순서를 바꾸고, Postgres처럼 \u0000·한 묶음 안 같은 키·4MB 넘는 본문을 거절)로 흉내 낸다.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// ───────── 브라우저 흉내 ─────────
const makeStorage = (quota = Infinity) => {
  const map = new Map();
  const api = {
    map, quota,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      const text = String(v);
      let total = text.length;
      for (const [key, value] of map) if (key !== k) total += value.length;
      if (total > api.quota) { const error = new Error('QuotaExceededError'); error.name = 'QuotaExceededError'; throw error; }
      map.set(k, text);
    },
    removeItem: k => map.delete(k),
  };
  return api;
};
const mainStorage = makeStorage();
globalThis.localStorage = mainStorage;
globalThis.window = { setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {}, addEventListener: () => {}, removeEventListener: () => {} };
globalThis.document = { visibilityState: 'visible' };

const sync = await import('../modules/pseudoSync.js');
const { hashValue, sameContent, applyRemote, mergeFirstSync, diffRecords, toRecords, fromRecords, recordKey, upgradeSeed, withSeedHashes, chunkRows, validatePseudoRows, PSEUDO_KEY, SETTLEMENT_KEY } = sync;
const { pseudoRequest } = await import('../modules/pseudoApi.js');

// jsonb가 돌려주는 키 순서: 짧은 키 먼저, 길이가 같으면 바이트 순
function jsonbOrder(value) {
  if (Array.isArray(value)) return value.map(jsonbOrder);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort((a, b) => Buffer.byteLength(a) - Buffer.byteLength(b) || Buffer.compare(Buffer.from(a), Buffer.from(b)))) out[key] = jsonbOrder(value[key]);
    return out;
  }
  return value;
}
const hasBadText = value => Object.values(flatStrings(value)).some(text => /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text));
function flatStrings(value, out = {}, path = '') {
  if (typeof value === 'string') out[path] = value;
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out[path + '/k:' + k] = k; flatStrings(v, out, path + '/' + k); }
  return out;
}

// ───────── 가짜 공유 저장소 서버 ─────────
function makeServer() {
  const server = { rows: new Map(), seq: 0, posts: 0, postedRows: 0, clock: Date.parse('2026-12-17T03:00:00Z') };
  const now = () => new Date(server.clock += 7).toISOString().replace('Z', '123+00:00');
  const put = (collection, id, data, deleted) => {
    server.rows.set(recordKey(collection, id), { collection, id, data: deleted ? null : jsonbOrder(JSON.parse(JSON.stringify(data))), deleted, version: ++server.seq, updated_at: now() });
  };
  server.reset = rows => { for (const row of server.rows.values()) if (!row.deleted) put(row.collection, row.id, null, true); for (const row of rows) put(row.collection, row.id, row.data, false); };
  server.live = () => fromRecords(new Map([...server.rows].filter(([, row]) => !row.deleted).map(([key, row]) => [key, row])));
  server.fetch = async (url, options = {}) => {
    const reply = (status, body) => ({ ok: status < 400, status, json: async () => JSON.parse(JSON.stringify(body)) });
    const path = url.replace(/^\/api\/v1/, '');
    if (options.method === 'POST') {
      if (Buffer.byteLength(options.body) > 4 * 1024 * 1024) return reply(413, { error: { code: 'BODY_TOO_LARGE', message: '요청 본문이 허용 크기를 넘었습니다.' } });
      const body = JSON.parse(options.body);
      if (path === '/pseudo-sync/restore') return reply(200, { data: { restored: true } });
      let rows;
      try { rows = validatePseudoRows(body.rows); } catch (error) { return reply(400, { error: { code: 'INVALID_VALUE', message: error.message } }); }
      if (path === '/pseudo-sync/reset') { server.reset(rows); return reply(200, { data: { backup_id: 'b1' } }); }
      const keys = new Set();
      for (const row of rows) {
        const key = recordKey(row.collection, row.id);
        if (keys.has(key)) return reply(500, { error: { code: 'DB', message: 'ON CONFLICT DO UPDATE command cannot affect row a second time' } });
        keys.add(key);
        if (!row.deleted && hasBadText(row.data)) return reply(500, { error: { code: 'DB', message: 'unsupported Unicode escape sequence' } });
      }
      server.posts++; server.postedRows += rows.length;
      for (const row of rows) put(row.collection, row.id, row.data, row.deleted);
      return reply(200, { data: { version: server.seq } });
    }
    const params = new URL('http://x' + path).searchParams;
    const since = Number(params.get('since')) || 0, recent = params.get('recent') || '';
    const list = [...server.rows.values()].filter(row => row.version > since || (recent && Date.parse(row.updated_at) > Date.parse(recent))).sort((a, b) => a.version - b.version).slice(0, 500);
    return reply(200, { data: { rows: list, cursor: list.reduce((max, row) => Math.max(max, row.version), since), more: list.length === 500 } });
  };
  return server;
}

// 브라우저(관리자) 하나 = 자기 저장소 + 자기 동기화 엔진(모듈 인스턴스)
let clientCount = 0;
async function makeClient(server, quota = Infinity) {
  const storage = makeStorage(quota);
  const engine = await import('../modules/pseudoSync.js?client=' + (++clientCount));
  const client = { storage, engine, remote: 0, stop: null };
  client.use = () => { globalThis.localStorage = storage; globalThis.fetch = server.fetch; };
  client.start = async () => { client.use(); client.stop = engine.startPseudoSync({ access_token: 't' }, { onRemote: n => { client.remote += n; } }); await flush(); };
  client.sync = async () => { client.use(); await engine.syncPseudoNow(); await flush(); };
  client.data = (key = PSEUDO_KEY) => JSON.parse(storage.getItem(key) || 'null');
  client.write = (data, key = PSEUDO_KEY) => storage.setItem(key, JSON.stringify(data));
  client.meta = () => JSON.parse(storage.getItem('apfs-pseudo-sync-v1') || 'null');
  return client;
}
const flush = async () => { for (let i = 0; i < 30; i++) await new Promise(resolve => setImmediate(resolve)); };
const company = (id, extra = {}) => ({ id, business_name: '경영체 ' + id, status: '배정 대기', created_at: '2026-12-01T00:00:00.000Z', source_payload: { 원본: '값', 순번: 1 }, ...extra });

// ───────── 동기화: 순수 함수 ─────────
test('sameContent: 키 순서만 다르면 같고, 숫자와 숫자 문자열·null과 빈 문자열은 다르다', () => {
  assert.ok(sameContent({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } }, { a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }));
  assert.ok(!sameContent({ a: 1 }, { a: '1' }));
  assert.ok(!sameContent({ a: null }, { a: '' }));
  assert.ok(!sameContent([1, 2], [2, 1]), '배열 순서는 내용이다');
  assert.ok(sameContent(undefined, null));
});

test('applyRemote: 같은 회차의 겹친 받기(최근 1분)에 같은 기록이 두 번 와도 한 번만 바뀐 것으로 센다', () => {
  const records = toRecords({ companies: [company('c1')] });
  const base = Object.fromEntries([...records].map(([key, record]) => [key, hashValue(record.data)]));
  const changed = jsonbOrder(company('c1', { business_name: '바뀜' }));
  const row = { collection: 'companies', id: 'c1', data: changed, deleted: false };
  const out = applyRemote(records, base, [row, { ...row }]);
  assert.equal(out.applied, 1);
  // 다음 받기에서 키 순서만 다른 같은 기록이 또 오면 바뀐 것이 아니다
  const again = applyRemote(out.records, out.base, [{ ...row, data: company('c1', { business_name: '바뀜' }) }]);
  assert.equal(again.applied, 0);
  assert.equal(diffRecords(again.records, again.base).upserts.length, 0, '다시 올릴 것도 없다');
});

test('mergeFirstSync: 서버 지움 시각(+00:00·마이크로초)과 내 기록 시각(Z)을 시각으로 비교한다', () => {
  const local = toRecords({ companies: [company('c1', { updated_at: '2026-12-17T12:00:00+09:00' })] });
  // 내 기록은 03:00Z, 서버가 지운 건 05:00Z → 서버가 나중이므로 지운다(문자열로 비교하면 '12' > '05'라 되살아난다)
  const out = mergeFirstSync(local, [{ collection: 'companies', id: 'c1', data: null, deleted: true, updated_at: '2026-12-17T05:00:00.000123+00:00' }]);
  assert.ok(!out.records.has(recordKey('companies', 'c1')));
  const newer = toRecords({ companies: [company('c2', { updated_at: '2026-12-17T06:00:00.000Z' })] });
  const kept = mergeFirstSync(newer, [{ collection: 'companies', id: 'c2', data: null, deleted: true, updated_at: '2026-12-17T05:00:00.000123+00:00' }]);
  assert.ok(kept.records.has(recordKey('companies', 'c2')), '내 것이 더 나중이면 남긴다');
});

test('upgradeSeed: 서버를 거쳐 키 순서가 바뀐 손대지 않은 예시 기록도 새 예시로 바뀐다', () => {
  const seedV1 = { companies: [], profiles: [{ id: 'p-admin', display_name: '가상 관리자', role: 'admin', title: '옛 직함' }] };
  const stored = withSeedHashes(seedV1);
  stored.seedVersion = 1;
  // 공유 저장소에서 받아 온 사본: 키 순서가 jsonb 순서
  const roundTrip = fromRecords(new Map([...toRecords(stored)].map(([key, record]) => [key, { ...record, data: jsonbOrder(record.data) }])));
  const seedV2 = { companies: [], profiles: [{ id: 'p-admin', display_name: '가상 관리자', role: 'admin', title: '새 직함' }] };
  const out = upgradeSeed(roundTrip, seedV2, 2);
  assert.equal(out.profiles[0].title, '새 직함');
  // 사람이 고친 예시는 그대로
  const touched = structuredClone(roundTrip); touched.profiles[0].display_name = '내가 고침';
  assert.equal(upgradeSeed(touched, seedV2, 2).profiles[0].display_name, '내가 고침');
});

test('chunkRows: 한글이 많은 기록도 한 번에 보내는 본문이 4MB(바이트)를 넘지 않게 나눈다', () => {
  const big = '가'.repeat(100000); // 10만 자 = 30만 바이트
  const rows = Array.from({ length: 40 }, (_, i) => ({ collection: 'companies', id: 'c' + i, data: { id: 'c' + i, business_summary: big }, deleted: false }));
  for (const chunk of chunkRows(rows)) assert.ok(Buffer.byteLength(JSON.stringify({ rows: chunk })) < 4 * 1024 * 1024, 'chunk bytes');
});

// ───────── 동기화: 엔진(가짜 서버, 관리자 둘) ─────────
test('두 관리자: 한쪽이 고친 것만 다른 쪽에 들어가고, 키 순서 메아리로 다시 그리기가 반복되지 않는다', async () => {
  const server = makeServer();
  const a = await makeClient(server), b = await makeClient(server);
  a.write({ seedVersion: 1, companies: [company('c1'), company('c2')], sessions: [] });
  await a.start();
  assert.equal(server.live().companies.length, 2);
  await b.start();
  assert.deepEqual(b.data().companies.map(item => item.id), ['c1', 'c2']);
  const remoteBefore = a.remote;
  b.write({ ...b.data(), companies: b.data().companies.map(item => item.id === 'c2' ? { ...item, business_name: 'B가 고침', updated_at: '2026-12-17T04:00:00.000Z' } : item) });
  await b.sync();
  await a.sync();
  assert.equal(a.data().companies.find(item => item.id === 'c2').business_name, 'B가 고침');
  assert.equal(a.remote - remoteBefore, 1);
  for (let i = 0; i < 3; i++) { await a.sync(); await b.sync(); }
  assert.equal(a.remote - remoteBefore, 1, '메아리로 다시 그리지 않는다');
  const posts = server.posts;
  await a.sync(); await b.sync();
  assert.equal(server.posts, posts, '바뀐 게 없으면 올리지 않는다');
  a.stop(); b.stop();
});

test('브라우저 저장소가 가득 차 받은 기록을 못 쓰면, 다음 맞추기에서 옛 사본으로 남의 변경을 덮어쓰지 않는다', async () => {
  const server = makeServer();
  const a = await makeClient(server), b = await makeClient(server);
  a.write({ seedVersion: 1, companies: [company('c1')], sessions: [] });
  await a.start(); await b.start();
  a.write({ ...a.data(), companies: [{ ...a.data().companies[0], business_name: 'A가 고친 아주 긴 경영체 이름' }] });
  await a.sync();
  b.storage.quota = b.storage.getItem(PSEUDO_KEY).length + b.storage.getItem('apfs-pseudo-sync-v1').length + 10; // 사본을 더 키울 수 없음
  await b.sync();
  assert.notEqual(b.engine.pseudoSyncStatus().state, 'saved', '못 썼으면 저장됨으로 보이지 않는다');
  b.storage.quota = Infinity;
  await b.sync();
  assert.equal(server.live().companies[0].business_name, 'A가 고친 아주 긴 경영체 이름', '서버의 A 변경이 살아 있다');
  assert.equal(b.data().companies[0].business_name, 'A가 고친 아주 긴 경영체 이름');
  a.stop(); b.stop();
});

test('예시 지문(seedHashes, 키에 구분 글자 \\u0001)이 든 사본도 서버 검사를 통과해 모두 올라가고, 예시로 되돌리기도 된다', async () => {
  const server = makeServer();
  const a = await makeClient(server), b = await makeClient(server);
  const seed = withSeedHashes({ seedVersion: 1, companies: [], profiles: [{ id: 'p-admin', display_name: '가상 관리자' }] });
  a.write({ ...seed, companies: [company('c1')] });
  await a.start();
  assert.equal(a.engine.pseudoSyncStatus().state, 'saved');
  assert.equal(a.engine.pseudoSyncStatus().message, '');
  assert.equal(server.live().companies.length, 1, '경영체도 올라갔다(예전에는 지문 때문에 묶음 전체가 거절됨)');
  const posts = server.posts;
  await a.sync();
  assert.equal(server.posts, posts, '모두 올라갔으니 다시 올리지 않는다');
  await b.start();
  assert.deepEqual(b.data().seedHashes, a.data().seedHashes, '지문 키가 그대로 돌아온다');
  a.use();
  await a.engine.resetSharedPseudo(withSeedHashes({ seedVersion: 2, companies: [], profiles: [{ id: 'p-admin', display_name: '가상 관리자' }] }));
  assert.equal(server.live().companies.length, 0);
  assert.deepEqual(a.data().seedHashes, seed.seedHashes);
  a.stop(); b.stop();
});

test('되돌리기로 정산 저장소가 통째로 비면, 다른 관리자의 옛 정산 사본이 되살아나지 않는다', async () => {
  const server = makeServer();
  const a = await makeClient(server), b = await makeClient(server);
  a.write({ seedVersion: 1, companies: [company('c1')] });
  a.write({ periods: [{ id: 'p1', year: 2026, quarter: 1 }], submissions: [{ id: 's1', period_id: 'p1' }] }, SETTLEMENT_KEY);
  await a.start(); await b.start();
  assert.equal(b.data(SETTLEMENT_KEY).periods.length, 1);
  // A가 예시로 되돌림: 서버는 모두 지우고 예시(정산 없음)만 넣는다
  a.use();
  await a.engine.resetSharedPseudo({ seedVersion: 2, companies: [] });
  await b.sync(); await b.sync();
  assert.equal(server.live().settlement_periods, undefined, '정산 기록이 서버에 되살아나지 않았다');
  assert.ok(!(b.data(SETTLEMENT_KEY)?.periods?.length), 'B 사본에서도 지워졌다');
  a.stop(); b.stop();
});

test('너무 큰 기록 하나 때문에 다른 변경까지 못 올리지 않는다', async () => {
  const server = makeServer();
  const a = await makeClient(server);
  a.write({ seedVersion: 1, companies: [company('c1')] });
  await a.start();
  a.write({ ...a.data(), companies: [{ ...a.data().companies[0], business_name: '고친 이름' }], monthlyReports: { history: [{ html: 'x'.repeat(400 * 1024) }] } });
  await a.sync();
  assert.equal(server.live().companies[0].business_name, '고친 이름');
  assert.equal(server.live().monthlyReports, undefined, '큰 기록은 올리지 않는다');
  assert.match(a.engine.pseudoSyncStatus().message, /크/);
  a.stop();
});

test('글자 \\u0000(Postgres jsonb가 거절)이 든 기록도 맞추기를 멈추지 않고, 같은 기록을 끝없이 다시 올리지 않는다', async () => {
  const server = makeServer();
  const a = await makeClient(server);
  a.write({ seedVersion: 1, companies: [company('c1', { notes: '엑셀\u0000메모', source_payload: { 'a\u0000b': '\ud800' } }), company('c2')] });
  await a.start();
  assert.equal(a.engine.pseudoSyncStatus().state, 'saved');
  assert.equal(server.live().companies.length, 2);
  assert.equal(server.live().companies.find(item => item.id === 'c1').notes, '엑셀메모');
  const posts = server.posts;
  await a.sync(); await a.sync();
  assert.equal(server.posts, posts, '다시 올리지 않는다');
  a.stop();
});

test('되돌리기(서버에서 다시 받기) 중에 끝난 이전 맞추기가 새 기준을 옛것으로 덮어 지움을 올리지 않는다', async () => {
  const server = makeServer();
  const a = await makeClient(server);
  a.write({ seedVersion: 1, companies: [company('c1'), company('c2')] });
  await a.start();
  // 받기 하나를 붙잡아 둔다
  let release;
  const realFetch = server.fetch;
  let held = false;
  globalThis.fetch = async (url, options) => {
    if (!held && (!options?.method || options.method === 'GET')) { held = true; await new Promise(resolve => { release = resolve; }); }
    return realFetch(url, options);
  };
  const pending = a.engine.syncPseudoNow();
  await flush();
  server.reset([...toRecords({ seedVersion: 2, companies: [company('c9')] }).values()].map(record => ({ ...record, deleted: false })));
  const restoring = a.engine.restoreSharedPseudo('00000000-0000-4000-8000-000000000000').catch(() => {});
  await flush();
  release();
  await pending; await restoring; await flush();
  globalThis.fetch = realFetch;
  const live = server.live().companies.map(item => item.id);
  const posts = server.posts;
  await a.sync();
  assert.deepEqual(server.live().companies.map(item => item.id), live, '서버 기록을 지우지 않았다');
  assert.deepEqual(a.data().companies.map(item => item.id), ['c9']);
  assert.equal(server.posts, posts, '옛 기준 때문에 이미 서버와 같은 기록·지움을 다시 올리지 않는다(그사이 다른 관리자 변경을 덮을 수 있음)');
  a.stop();
});

// ───────── 가짜 API(pseudoApi) ─────────
const admin = { pseudoMode: 'admin' }, user = { pseudoMode: 'user' };
const req = (session, path, options) => pseudoRequest(session, path, options);
beforeEach(() => {
  globalThis.localStorage = mainStorage; mainStorage.quota = Infinity; mainStorage.map.clear();
  req(admin, '/companies'); // 빈 시작 데이터
  const d = JSON.parse(mainStorage.getItem(PSEUDO_KEY));
  d.companies = [company('p-c1', { business_name: '들녘 농장', business_registration_number: '123-45-67890' }), company('p-c2', { business_name: '포기 농원', status: '포기' })];
  d.sessions = [{ id: 'p-s1', company_id: 'p-c1', kind: 'diagnosis', round_number: 1 }];
  d.batches = [];
  mainStorage.setItem(PSEUDO_KEY, JSON.stringify(d));
});
const companies = () => JSON.parse(mainStorage.getItem(PSEUDO_KEY)).companies;
const importRows = (rows, extra = {}) => req(admin, '/companies/import', { method: 'POST', body: { rows, filename: 't.xlsx', batch_id: 'b-1', received_count: rows.length, ...extra } });

test('엑셀 업로드: 이름(띄어쓰기·기호 무시)으로도 중복을 찾고, 같은 파일 안의 같은 이름도 한 번만 넣는다', () => {
  const out = importRows([{ business_name: '들녘-농장' }, { business_name: '새 농장' }, { business_name: '새농장' }, { business_name: '   ' }, { _invalid: true }]);
  assert.equal(out.inserted, 1);
  assert.equal(out.skipped_duplicate, 2);
  assert.equal(out.invalid, 2);
  assert.equal(companies().filter(item => item.import_batch_id === 'b-1').length, 1);
});

test('엑셀 업로드: 사업자번호는 하이픈·공백 차이를 무시해 중복을 찾고, 10자리가 아니면 오류 행(서버와 같게)', () => {
  const out = importRows([{ business_name: '다른 이름', business_registration_number: '1234567890' }, { business_name: '또 다른 이름', business_registration_number: '123 45 67890' }, { business_name: '짧은번호 A', business_registration_number: '123' }, { business_name: '새 번호', business_registration_number: '9876543210' }]);
  assert.equal(out.skipped_duplicate, 2);
  assert.equal(out.invalid, 1);
  assert.equal(out.inserted, 1);
  assert.equal(companies().find(item => item.business_name === '새 번호').business_registration_number, '987-65-43210');
});

test('엑셀 업로드: 행에 id·내부 칸이 섞여 와도 새 id로 넣고 허용된 칸만 받는다', () => {
  importRows([{ business_name: '주입 농장', id: 'p-c1', import_batch_id: 'x', archived_at: '2026-01-01', consultant_id: 'p-con-1', ir_direct: true }]);
  const list = companies();
  assert.equal(list.filter(item => item.id === 'p-c1').length, 1, '기존 경영체 id를 덮지 않는다');
  const made = list.find(item => item.business_name === '주입 농장');
  assert.notEqual(made.id, 'p-c1');
  assert.equal(made.import_batch_id, 'b-1');
  assert.equal(made.archived_at, undefined);
  assert.equal(made.ir_direct, true);
  assert.equal(made.status, '배정 대기');
});

test('엑셀 업로드: batch_id 없이 올려도 되돌리기로 지울 수 있다', () => {
  const out = req(admin, '/companies/import', { method: 'POST', body: { rows: [{ business_name: '배치없음 농장' }] } });
  assert.equal(out.inserted, 1);
  const batch = JSON.parse(mainStorage.getItem(PSEUDO_KEY)).batches[0];
  req(admin, '/companies/import-undo', { method: 'POST', body: { batch_id: batch.id } });
  assert.ok(!companies().some(item => item.business_name === '배치없음 농장'));
});

test('엑셀 업로드 되돌리기: 관리자만, 한 번만, 회차가 붙었거나 고친 경영체가 있으면 막는다', () => {
  importRows([{ business_name: '되돌릴 농장' }, { business_name: '회차 붙일 농장' }]);
  assert.throws(() => req(user, '/companies/import-undo', { method: 'POST', body: { batch_id: 'b-1' } }));
  const target = companies().find(item => item.business_name === '회차 붙일 농장');
  req(admin, `/companies/${target.id}/sessions`, { method: 'POST', body: { kind: 'consulting', round_number: 1 } });
  assert.throws(() => req(admin, '/companies/import-undo', { method: 'POST', body: { batch_id: 'b-1' } }), /회차|수정/);
  assert.equal(companies().filter(item => item.import_batch_id === 'b-1').length, 2, '아무것도 지우지 않았다');
  // 업로드 직후의 IR 회차 지정은 업로드의 일부라 되돌릴 수 있다
  importRows([{ business_name: 'IR 직행 농장', ir_direct: true }], { batch_id: 'b-2' });
  const ir = companies().find(item => item.business_name === 'IR 직행 농장');
  req(admin, '/companies/' + ir.id, { method: 'PATCH', body: { ir_round: 3 } });
  assert.equal(companies().find(item => item.id === ir.id).ir_round, 3);
  req(admin, '/companies/import-undo', { method: 'POST', body: { batch_id: 'b-2' } });
  assert.ok(!companies().some(item => item.business_name === 'IR 직행 농장'));
  // 업로드 5분 뒤에 고친 경영체가 있으면 막는다
  importRows([{ business_name: '나중에 고친 농장' }], { batch_id: 'b-4' });
  { const d = JSON.parse(mainStorage.getItem(PSEUDO_KEY)); const late = d.companies.find(item => item.business_name === '나중에 고친 농장'); late.updated_at = new Date(Date.parse(late.created_at) + 10 * 60000).toISOString(); mainStorage.setItem(PSEUDO_KEY, JSON.stringify(d)); }
  assert.throws(() => req(admin, '/companies/import-undo', { method: 'POST', body: { batch_id: 'b-4' } }));
  // 손대지 않은 배치는 되돌리고, 두 번은 안 된다
  importRows([{ business_name: '깨끗한 농장' }], { batch_id: 'b-3' });
  req(admin, '/companies/import-undo', { method: 'POST', body: { batch_id: 'b-3' } });
  assert.ok(!companies().some(item => item.business_name === '깨끗한 농장'));
  assert.throws(() => req(admin, '/companies/import-undo', { method: 'POST', body: { batch_id: 'b-3' } }));
});

test('회차: 진단은 1회, 컨설팅은 3회까지, 같은 유형·회차는 한 번만', () => {
  const add = body => req(admin, '/companies/p-c1/sessions', { method: 'POST', body });
  assert.throws(() => add({ kind: 'diagnosis', round_number: 1 }), /이미/);
  assert.throws(() => add({ kind: 'diagnosis', round_number: 2 }));
  assert.throws(() => add({ kind: 'consulting', round_number: 4 }));
  assert.throws(() => add({ kind: 'consulting', round_number: 0 }));
  assert.throws(() => add({ kind: 'visit', round_number: 1 }));
  assert.throws(() => add({ kind: 'consulting', round_number: 1.5 }));
  assert.throws(() => add({ kind: 'consulting', round_number: 1, scheduled_on: '2026-02-30' }));
  const one = add({ kind: 'consulting', round_number: 1, scheduled_on: '2026-12-20', scheduled_time: '10:00', remote: false });
  assert.equal(one.company_id, 'p-c1');
  assert.throws(() => add({ kind: 'consulting', round_number: 1 }), /이미/);
  add({ kind: 'consulting', round_number: '2' }); // 숫자 글자도 받는다
  assert.throws(() => req(admin, '/companies/p-c2/sessions', { method: 'POST', body: { kind: 'consulting', round_number: 1 } }), /포기/);
  assert.throws(() => req(admin, '/companies/nope/sessions', { method: 'POST', body: { kind: 'consulting', round_number: 1 } }));
  const injected = add({ kind: 'consulting', round_number: 3, company_id: 'p-c2', id: 'p-s1' });
  assert.equal(injected.company_id, 'p-c1'); assert.notEqual(injected.id, 'p-s1');
});

test('회차 고치기: 다른 회차와 겹치거나 범위를 넘게 바꾸지 못하고, 날짜는 바로 고친다', () => {
  const two = req(admin, '/companies/p-c1/sessions', { method: 'POST', body: { kind: 'consulting', round_number: 2 } });
  req(admin, '/companies/p-c1/sessions', { method: 'POST', body: { kind: 'consulting', round_number: 1 } });
  assert.throws(() => req(admin, '/sessions/' + two.id, { method: 'PATCH', body: { round_number: 1 } }), /이미/);
  assert.throws(() => req(admin, '/sessions/' + two.id, { method: 'PATCH', body: { round_number: 4 } }));
  assert.throws(() => req(admin, '/sessions/' + two.id, { method: 'PATCH', body: { kind: 'diagnosis' } }));
  assert.throws(() => req(admin, '/sessions/' + two.id, { method: 'PATCH', body: { scheduled_on: '12/20' } }));
  assert.throws(() => req(admin, '/sessions/missing', { method: 'PATCH', body: { scheduled_on: '2026-12-20' } }));
  const saved = req(admin, '/sessions/' + two.id, { method: 'PATCH', body: { scheduled_on: '2026-12-21', scheduled_time: '', remote: true, company_id: 'p-c2', id: 'x' } });
  assert.equal(saved.scheduled_on, '2026-12-21'); assert.equal(saved.scheduled_time, null); assert.equal(saved.company_id, 'p-c1'); assert.equal(saved.id, two.id);
  assert.throws(() => req(user, '/sessions/' + two.id, { method: 'DELETE' }));
  req(admin, '/sessions/' + two.id, { method: 'DELETE' });
  assert.ok(!JSON.parse(mainStorage.getItem(PSEUDO_KEY)).sessions.some(item => item.id === two.id));
});

test('경영체 고치기: 대구분·소구분·창업 연혁을 서버와 같은 규칙으로', () => {
  const patch = body => req(admin, '/companies/p-c1', { method: 'PATCH', body });
  let out = patch({ category_major: '  농업   생산 ', category_minor: '', startup_stage: '4~7년 이내' });
  assert.equal(out.category_major, '농업 생산'); assert.equal(out.category_minor, null); assert.equal(out.startup_stage, '4~7년 이내');
  out = patch({ startup_stage: '' });
  assert.equal(out.startup_stage, null);
  assert.throws(() => patch({ startup_stage: '10년' }), /창업 연혁/);
  assert.throws(() => patch({ category_major: 'x'.repeat(101) }));
  assert.ok(out.updated_at, '고친 시각을 남긴다(공유 저장소 합치기에서 나중 것 판단)');
});

test('경영체 삭제: 회차가 연결돼 있으면 막는다(서버와 같게)', () => {
  assert.throws(() => req(admin, '/companies/p-c1', { method: 'DELETE' }), /회차/);
  assert.ok(companies().some(item => item.id === 'p-c1'));
  req(admin, '/companies/p-c2', { method: 'DELETE' });
  assert.ok(!companies().some(item => item.id === 'p-c2'));
});
