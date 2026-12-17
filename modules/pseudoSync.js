// 가상 화면(Pseudo) 데이터를 관리자끼리 함께 쓰는 공유 저장소(public.pseudo_records)와 맞추기.
// 실제 업무 표와는 완전히 따로다. 브라우저의 localStorage는 빠른 읽기용 사본(캐시)으로 두고:
//  - 가상 화면에서 무엇을 바꾸면(writePseudoData 등) 바뀐 기록만 골라 서버에 올린다(기록 단위).
//  - 화면을 열 때, 창으로 돌아올 때, 20초마다 다른 사람이 바꾼 기록을 받아 합친다.
//  - 같은 기록을 두 사람이 바꾸면 기록 단위로 나중 것이 이긴다. 내 쪽에 아직 안 올린 변경이 있으면 내 것을 먼저 올린다.
// 지우는 길은 관리자의 '예시로 되돌리기'(서버가 먼저 백업)뿐이다. 예시 데이터 버전이 바뀌어도 사람이 만든·고친 기록은 남긴다(upgradeSeed).

export const PSEUDO_KEY = 'apfs-pseudo-v1';
export const SETTLEMENT_KEY = 'apfs-pseudo-settlement-v1';
const SYNC_KEY = 'apfs-pseudo-sync-v1';
// 가상 데이터가 들어 있는 브라우저 저장소. prefix는 공유 저장소의 기록 묶음 이름 앞에 붙는다.
export const PSEUDO_STORES = [{ key: PSEUDO_KEY, prefix: '' }, { key: SETTLEMENT_KEY, prefix: 'settlement_' }];

// 기록 묶음(collection). 배열은 id(또는 KEY_FN)로 한 줄씩, 맵은 키마다 한 줄, 그 밖의 값은 _meta 한 줄.
export const ARRAY_COLLECTIONS = [
  'companies', 'sessions', 'consultants', 'profiles', 'reportVersions', 'emails', 'irEvents', 'aiRuns', 'batches', 'audits', 'feedback', 'activity',
  'notifications', 'consultantNotices', 'contactReveals', 'callLogs', 'teamAssignments', 'kpiSettings', 'weeklySkips',
  'investorContacts', 'outreachCampaigns', 'outreachMessages', 'outreachParticipants',
  'settlement_periods', 'settlement_submissions',
];
const KEY_FN = {
  outreachParticipants: row => `${row.campaign_id}:${row.contact_id}`,
  weeklySkips: row => String(row.week_start || ''),
  kpiSettings: row => String(row.id || row.kpi || ''),
};
export const MAP_COLLECTIONS = ['avatars', 'feedbackShots', 'pseudoInboxSeen', 'seedHashes'];
// 한 줄(_meta)로 두는 값. 여기 없는 새 칸도 _meta로 올라가지만, 테스트가 이 목록에 넣으라고 알려 준다.
export const META_KEYS = ['seedVersion', 'privacy', 'mailReplyTo', 'notifyTime', 'notifyDayBefore', 'realRoster', 'monthlyReports', 'pseudoApiKeys', 'pseudoApiKeyEvents'];
export const SYSTEM_COLLECTIONS = ['_meta', '_order'];
export const ALLOWED_COLLECTIONS = [...ARRAY_COLLECTIONS, ...MAP_COLLECTIONS, ...SYSTEM_COLLECTIONS];
const BIG = new Set(['avatars', 'feedbackShots']);
export const RECORD_LIMIT = 300 * 1024;
export const BIG_RECORD_LIMIT = 1600 * 1024;
export const BATCH_LIMIT = 400;
export const BATCH_BYTES = 3.8 * 1024 * 1024;

const SEP = '\u0001';
export const recordKey = (collection, id) => collection + SEP + id;
const splitKey = key => { const at = key.indexOf(SEP); return [key.slice(0, at), key.slice(at + 1)]; };

// 짧은 지문(FNV-1a). 같은 값이면 같은 지문.
// 서버(jsonb)는 객체 키 순서를 바꿔 돌려준다. 내용이 같은지 볼 때는 키 순서를 무시한다.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') { const out = {}; for (const key of Object.keys(value).sort()) out[key] = canonical(value[key]); return out; }
  return value;
}
export function sameContent(a, b) { return JSON.stringify(canonical(a === undefined ? null : a)) === JSON.stringify(canonical(b === undefined ? null : b)); }
export function hashValue(value) {
  const text = JSON.stringify(value === undefined ? null : value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36) + ':' + text.length;
}
const idOf = (collection, item) => {
  const fn = KEY_FN[collection];
  const id = fn ? fn(item) : item && (typeof item.id === 'string' || typeof item.id === 'number') ? String(item.id) : '';
  return id && id.length <= 200 ? id : 'h' + hashValue(item).replace(':', '-');
};

/** 가상 데이터(객체) → 기록 Map(key → { collection, id, data }) */
export function toRecords(data, prefix = '') {
  const out = new Map();
  const put = (collection, id, value) => out.set(recordKey(collection, id), { collection, id, data: value });
  for (const [key, value] of Object.entries(data || {})) {
    if (value === undefined) continue;
    const name = prefix + key;
    if (ARRAY_COLLECTIONS.includes(name) && Array.isArray(value)) {
      const ids = [];
      for (const item of value) {
        if (!item || typeof item !== 'object') continue;
        const id = idOf(name, item);
        if (!ids.includes(id)) ids.push(id);
        put(name, id, item);
      }
      put('_order', name, ids);
    } else if (MAP_COLLECTIONS.includes(name) && value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [id, item] of Object.entries(value)) if (item !== undefined && id) put(name, id, item);
    } else put('_meta', name, value);
  }
  return out;
}

/** 기록 Map → 가상 데이터(객체). prefix가 맞는 것만. 순서는 _order를 따르고, 순서에 없는 기록은 뒤에 붙인다. */
export function fromRecords(records, prefix = '') {
  const own = name => (prefix ? name.startsWith(prefix) : !PSEUDO_STORES.some(store => store.prefix && name.startsWith(store.prefix)));
  const strip = name => name.slice(prefix.length);
  const arrays = new Map(), maps = new Map(), orders = new Map(), out = {};
  for (const { collection, id, data } of records.values()) {
    if (collection === '_meta') { if (own(id)) out[strip(id)] = data; continue; }
    if (collection === '_order') { if (own(id) && Array.isArray(data)) orders.set(id, data); continue; }
    if (!own(collection)) continue;
    if (ARRAY_COLLECTIONS.includes(collection)) { if (!arrays.has(collection)) arrays.set(collection, new Map()); arrays.get(collection).set(id, data); }
    else if (MAP_COLLECTIONS.includes(collection)) { if (!maps.has(collection)) maps.set(collection, {}); maps.get(collection)[id] = data; }
  }
  for (const name of new Set([...arrays.keys(), ...orders.keys()])) {
    const items = arrays.get(name) || new Map(), order = orders.get(name) || [];
    const list = order.filter(id => items.has(id)).map(id => items.get(id));
    const placed = new Set(order);
    for (const [id, item] of [...items.entries()].sort((a, b) => a[0].localeCompare(b[0]))) if (!placed.has(id)) list.push(item);
    out[strip(name)] = list;
  }
  for (const [name, value] of maps) out[strip(name)] = value;
  return out;
}

const inScope = (key, prefix) => {
  if (prefix === null) return true;
  const [collection, id] = splitKey(key);
  const name = SYSTEM_COLLECTIONS.includes(collection) ? id : collection;
  return prefix ? name.startsWith(prefix) : !PSEUDO_STORES.some(store => store.prefix && name.startsWith(store.prefix));
};

/** 올릴 것: 지난번 맞춘 지문(base)과 다른 기록, base에는 있는데 지금 없는 기록(지움). prefix null = 모든 저장소 */
export function diffRecords(records, base = {}, prefix = '') {
  const upserts = [], deletes = [];
  for (const [key, record] of records) if (base[key] !== hashValue(record.data)) upserts.push(record);
  for (const key of Object.keys(base)) if (inScope(key, prefix) && !records.has(key)) { const [collection, id] = splitKey(key); deletes.push({ collection, id }); }
  return { upserts, deletes };
}

/** 서버에서 받은 기록을 합친다. 내 쪽에 아직 안 올린 변경(지문이 base와 다름)이 있는 기록은 건너뛴다(내 변경을 먼저 올린다). */
export function applyRemote(records, base, rows) {
  const next = new Map(records), nextBase = { ...base };
  let applied = 0;
  for (const row of rows || []) {
    const key = recordKey(row.collection, row.id), local = next.get(key);
    const localHash = local ? hashValue(local.data) : undefined;
    if (localHash !== base[key]) continue;
    if (row.deleted) { if (local) { next.delete(key); applied++; } delete nextBase[key]; continue; }
    // 내가 올린 기록이 키 순서만 바뀌어 돌아온 것이면 바뀐 게 아니다(화면을 다시 그리지 않는다).
    if (local && sameContent(local.data, row.data)) { nextBase[key] = localHash; continue; }
    const hash = hashValue(row.data);
    if (hash !== localHash) { next.set(key, { collection: row.collection, id: row.id, data: row.data }); applied++; }
    nextBase[key] = hash;
  }
  return { records: next, base: nextBase, applied };
}

const recordTime = value => String((value && typeof value === 'object' && (value.updated_at || value.created_at || value.at)) || '');

/**
 * 처음 공유 저장소와 맞출 때: 이 브라우저에만 있던 기록은 올리고(잃지 않게), 양쪽에 있으면 기록 단위로 나중 것이 이긴다.
 * 손대지 않은 예시 기록(seedIds·seedHashes)은 서버 것을 따른다. 서버에서 지운 기록은 내 것이 더 나중에 고친 것일 때만 되살린다.
 */
export function mergeFirstSync(localRecords, serverRows, { seedIds = new Set(), seedHashes = {} } = {}) {
  const records = new Map(localRecords), base = {};
  const pristine = (key, record) => { const [collection, id] = splitKey(key); return seedIds.has(collection + ':' + id) && (!seedHashes[key] || seedHashes[key] === hashValue(record.data)); };
  for (const row of serverRows || []) {
    const key = recordKey(row.collection, row.id), local = records.get(key);
    const system = SYSTEM_COLLECTIONS.includes(row.collection);
    if (row.deleted) {
      if (local && !system && !pristine(key, local) && recordTime(local.data) > String(row.updated_at || '')) continue; // 내 것이 더 나중 → 올림
      records.delete(key); continue;
    }
    const hash = hashValue(row.data);
    if (local && hashValue(local.data) !== hash && !system && !pristine(key, local) && recordTime(local.data) && recordTime(local.data) > recordTime(row.data)) { base[key] = hash; continue; }
    records.set(key, { collection: row.collection, id: row.id, data: row.data });
    base[key] = hash;
  }
  // 서버에 없던 내 기록은 base가 없어 다음 올리기에 들어간다. 순서(_order)는 서버 것 + 내게만 있는 것을 뒤에.
  for (const [key, record] of records) {
    if (record.collection !== '_order' || !(key in base)) continue;
    const local = localRecords.get(key);
    const extra = (local?.data || []).filter(id => !record.data.includes(id) && records.has(recordKey(record.id, id)));
    if (extra.length) records.set(key, { ...record, data: [...record.data, ...extra] });
  }
  return { records, base };
}

/** 예시 데이터 버전이 바뀌었을 때: 새 예시 기록은 더하고, 손대지 않은 예시 기록만 새 것으로 바꾼다. 사람이 만든·고친 기록과 지운 예시 기록은 그대로. */
export function upgradeSeed(data, seed, version) {
  const hashes = { ...(data?.seedHashes || {}) };
  const current = toRecords({ ...data, seedHashes: undefined });
  const out = new Map(current), nextHashes = { ...hashes };
  for (const [key, record] of toRecords(seed)) {
    if (record.collection === '_order') continue;
    const have = out.get(key);
    if (record.collection === '_meta') { if (!have) out.set(key, record); continue; }
    if (!have) { if (!(key in hashes)) { out.set(key, record); nextHashes[key] = hashValue(record.data); } continue; }
    if (hashes[key] && hashes[key] === hashValue(have.data)) { out.set(key, record); nextHashes[key] = hashValue(record.data); }
  }
  const result = fromRecords(out);
  result.seedVersion = version;
  result.seedHashes = nextHashes;
  return result;
}
/** 새 예시 데이터에 '손대지 않은 예시' 지문을 붙인다. */
export function withSeedHashes(seed) {
  const hashes = {};
  for (const [key, record] of toRecords(seed)) if (!SYSTEM_COLLECTIONS.includes(record.collection)) hashes[key] = hashValue(record.data);
  return { ...seed, seedHashes: hashes };
}
/** 예시 기록 id 모음('collection:id') */
export function seedIdSet(seed) {
  const out = new Set();
  for (const record of toRecords(seed).values()) if (!SYSTEM_COLLECTIONS.includes(record.collection)) out.add(record.collection + ':' + record.id);
  return out;
}
/** 되돌리기 전에 알려 줄 '사람이 추가한 기록' 수(예시에 없는 id) */
export function countUserRecords(data, seed) {
  const ids = seedIdSet(seed);
  let count = 0;
  for (const record of toRecords(data).values()) if (ARRAY_COLLECTIONS.includes(record.collection) && !ids.has(record.collection + ':' + record.id)) count++;
  return count;
}

/** 서버가 받을 기록 묶음 검사(틀리면 Error) */
export function validatePseudoRows(rows, { max = BATCH_LIMIT } = {}) {
  if (!Array.isArray(rows)) throw new Error('올릴 기록 목록이 필요합니다.');
  if (rows.length > max) throw new Error(`한 번에 ${max}건까지 올릴 수 있습니다.`);
  let total = 0;
  return rows.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('기록 모양을 확인해 주세요.');
    const collection = String(raw.collection || ''), id = typeof raw.id === 'string' ? raw.id : '';
    if (!ALLOWED_COLLECTIONS.includes(collection)) throw new Error(`알 수 없는 기록 묶음: ${collection.slice(0, 40)}`);
    if (!id || id.length > 200 || /[\u0000-\u001f]/.test(id)) throw new Error('기록 id를 확인해 주세요.');
    if (collection === '_meta' && !/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(id)) throw new Error('설정 이름을 확인해 주세요.');
    if (collection === '_order' && !ARRAY_COLLECTIONS.includes(id)) throw new Error('순서 기록 이름을 확인해 주세요.');
    const deleted = raw.deleted === true;
    if (deleted) return { collection, id, data: null, deleted };
    if (raw.data === undefined) throw new Error('기록 값이 비어 있습니다.');
    const size = JSON.stringify(raw.data).length;
    if (size > (BIG.has(collection) ? BIG_RECORD_LIMIT : RECORD_LIMIT)) throw new Error(`기록이 너무 큽니다: ${collection}`);
    if (ARRAY_COLLECTIONS.includes(collection) && (typeof raw.data !== 'object' || raw.data === null || Array.isArray(raw.data))) throw new Error('기록 값 모양을 확인해 주세요.');
    if (collection === '_order' && (!Array.isArray(raw.data) || raw.data.some(item => typeof item !== 'string'))) throw new Error('순서 기록 모양을 확인해 주세요.');
    total += size;
    if (total > BATCH_BYTES) throw new Error('한 번에 올리는 기록이 너무 큽니다.');
    return { collection, id, data: raw.data, deleted };
  });
}

/** 올릴 기록을 크기·개수에 맞춰 나눈다. */
export function chunkRows(rows, { max = 300, bytes = 2.5 * 1024 * 1024 } = {}) {
  const out = [];
  let current = [], size = 0;
  for (const row of rows) {
    const length = JSON.stringify(row.data ?? null).length + 200;
    if (current.length && (current.length >= max || size + length > bytes)) { out.push(current); current = []; size = 0; }
    current.push(row); size += length;
  }
  if (current.length) out.push(current);
  return out;
}

// ───────── 브라우저 쪽 동기화 엔진 ─────────
const state = { session: null, timer: null, pushTimer: null, running: false, again: false, status: { state: 'local', pending: 0, at: null, message: '' }, listeners: new Set(), onRemote: null };
const hasWindow = () => typeof window !== 'undefined' && typeof localStorage !== 'undefined';
const readMeta = () => { try { return JSON.parse(localStorage.getItem(SYNC_KEY) || 'null'); } catch { return null; } };
const writeMeta = meta => { try { localStorage.setItem(SYNC_KEY, JSON.stringify(meta)); } catch { /* 저장소 가득 */ } };
const readStore = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const writeStore = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 저장소 가득 */ } };
function setStatus(patch) { state.status = { ...state.status, ...patch }; for (const fn of state.listeners) { try { fn(state.status); } catch { /* 화면 쪽 오류 무시 */ } } }
export const pseudoSyncStatus = () => state.status;
export function subscribePseudoSync(fn) { state.listeners.add(fn); fn(state.status); return () => state.listeners.delete(fn); }
/** 한 번이라도 공유 저장소와 맞췄으면 true(예시 버전이 바뀌어도 통째로 바꾸지 않는다) */
export const isPseudoShared = () => hasWindow() && !!readMeta()?.synced;

async function call(path, { method = 'GET', body } = {}) {
  const token = state.session?.access_token;
  if (!token) throw Object.assign(new Error('로그인이 필요합니다.'), { offline: true });
  let response;
  try { response = await fetch('/api/v1' + path, { method, cache: 'no-store', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); }
  catch { throw Object.assign(new Error('서버에 연결하지 못했어요.'), { offline: true }); }
  const out = await response.json().catch(() => null);
  if (!response.ok || out?.error) throw Object.assign(new Error(out?.error?.message || '공유 저장소에 저장하지 못했어요.'), { code: out?.error?.code || '' });
  return out.data;
}
const allLocalRecords = () => {
  const out = new Map();
  for (const store of PSEUDO_STORES) { const data = readStore(store.key); if (data) for (const [key, record] of toRecords(data, store.prefix)) out.set(key, record); }
  return out;
};
function writeAllLocal(records) {
  for (const store of PSEUDO_STORES) {
    const data = fromRecords(records, store.prefix);
    if (Object.keys(data).length) writeStore(store.key, data);
  }
}
async function pullAll(since = 0, recent = '') {
  const rows = [];
  let cursor = since, more = true, first = true;
  while (more) {
    const out = await call(`/pseudo-sync?since=${cursor}${first && recent ? '&recent=' + encodeURIComponent(recent) : ''}`);
    first = false;
    rows.push(...(out.rows || []));
    cursor = Math.max(cursor, Number(out.cursor) || 0);
    more = !!out.more && (out.rows || []).length > 0;
  }
  return { rows, cursor };
}
async function pushRows(rows) {
  for (const chunk of chunkRows(rows)) await call('/pseudo-sync', { method: 'POST', body: { rows: chunk } });
}
/** 한 번 맞추기: 처음이면 합치기, 아니면 올리기 → 받기 */
async function syncOnce() {
  if (state.running) { state.again = true; return; }
  state.running = true;
  try {
    let meta = readMeta();
    if (!meta?.synced) {
      setStatus({ state: 'saving', message: '공유 저장소와 처음 맞추는 중…' });
      const { rows, cursor } = await pullAll(0);
      const local = allLocalRecords();
      const { seedIds = new Set(), seedHashes = {} } = state.seedInfo?.() || {};
      const merged = mergeFirstSync(local, rows, { seedIds, seedHashes });
      writeAllLocal(merged.records);
      meta = { synced: true, cursor, base: merged.base, pulledAt: new Date().toISOString() };
      writeMeta(meta);
      if (rows.length) state.onRemote?.(rows.length, true);
    }
    // 올리기
    const records = allLocalRecords();
    const { upserts, deletes } = diffRecords(records, meta.base, null);
    const rows = [...upserts.map(record => ({ collection: record.collection, id: record.id, data: record.data, deleted: false })), ...deletes.map(item => ({ ...item, data: null, deleted: true }))];
    if (rows.length) {
      setStatus({ state: 'saving', pending: rows.length, message: '' });
      await pushRows(rows);
      const base = { ...meta.base };
      for (const row of rows) { const key = recordKey(row.collection, row.id); if (row.deleted) delete base[key]; else base[key] = hashValue(row.data); }
      meta = { ...meta, base };
      writeMeta(meta);
    }
    // 받기(잠깐 늦게 끝난 저장도 놓치지 않게 최근 1분은 겹쳐서 다시 본다)
    const recent = meta.pulledAt ? new Date(Date.parse(meta.pulledAt) - 60000).toISOString() : '';
    const pulledAt = new Date().toISOString();
    const { rows: remote, cursor } = await pullAll(meta.cursor || 0, recent);
    const merged = applyRemote(allLocalRecords(), meta.base, remote);
    if (merged.applied) writeAllLocal(merged.records);
    writeMeta({ ...meta, base: merged.base, cursor: Math.max(meta.cursor || 0, cursor), pulledAt });
    setStatus({ state: 'saved', pending: 0, at: new Date().toISOString(), message: '' });
    if (merged.applied) state.onRemote?.(merged.applied, false);
  } catch (error) {
    setStatus({ state: error.offline ? 'offline' : 'error', message: error.message });
  } finally {
    state.running = false;
    if (state.again) { state.again = false; schedulePush(300); }
  }
}
function schedulePush(delay = 500) {
  if (!state.session || !hasWindow()) return;
  window.clearTimeout(state.pushTimer);
  state.pushTimer = window.setTimeout(syncOnce, delay);
}
/** 가상 데이터를 바꾼 뒤 부른다(바뀐 기록만 곧 올린다). 공유를 안 켰으면(로그인 없는 미리보기) 아무것도 안 한다. */
export function notifyPseudoWrite() { if (state.session) { setStatus({ state: 'saving' }); schedulePush(); } }
/** 실제 관리자 로그인으로 가상 화면을 켜면 시작. 돌려준 함수로 멈춘다. */
export function startPseudoSync(session, { onRemote, seedInfo } = {}) {
  if (!hasWindow() || !session?.access_token) { setStatus({ state: 'local', message: '' }); return () => {}; }
  state.session = session; state.onRemote = onRemote || null; state.seedInfo = seedInfo || null;
  syncOnce();
  const tick = () => { if (document.visibilityState !== 'hidden') syncOnce(); };
  state.timer = window.setInterval(tick, 20000);
  window.addEventListener('focus', tick);
  const online = () => syncOnce();
  window.addEventListener('online', online);
  return () => { window.clearInterval(state.timer); window.clearTimeout(state.pushTimer); window.removeEventListener('focus', tick); window.removeEventListener('online', online); state.session = null; setStatus({ state: 'local' }); };
}
/** 로그인 토큰이 바뀌면 새 토큰으로 */
export function updatePseudoSyncSession(session) { if (state.session && session?.access_token) state.session = session; }
export const syncPseudoNow = () => syncOnce();

/** 관리자: 공유 가상 데이터를 예시로 되돌리기(서버가 먼저 백업). seed: 새 예시 데이터(지문 포함) */
export async function resetSharedPseudo(seed) {
  const rows = [...toRecords(seed).values()].map(record => ({ collection: record.collection, id: record.id, data: record.data, deleted: false }));
  const [first, ...rest] = chunkRows(rows);
  const out = await call('/pseudo-sync/reset', { method: 'POST', body: { rows: first || [], reason: '예시로 되돌리기' } });
  for (const chunk of rest) await call('/pseudo-sync', { method: 'POST', body: { rows: chunk } });
  await replaceFromServer();
  return out;
}
/** 관리자: 최근 백업으로 되돌리기(되돌리기 취소) */
export async function restoreSharedPseudo(backupId) {
  const out = await call('/pseudo-sync/restore', { method: 'POST', body: { backup_id: backupId } });
  await replaceFromServer();
  return out;
}
export const listPseudoBackups = () => call('/pseudo-sync/backups');
/** 서버 상태 그대로 이 브라우저 사본을 다시 만든다(되돌리기 뒤). */
async function replaceFromServer() {
  const { rows, cursor } = await pullAll(0);
  const records = new Map(), base = {};
  for (const row of rows) { if (row.deleted) continue; const key = recordKey(row.collection, row.id); records.set(key, { collection: row.collection, id: row.id, data: row.data }); base[key] = hashValue(row.data); }
  for (const store of PSEUDO_STORES) { try { localStorage.removeItem(store.key); } catch { /* 무시 */ } }
  writeAllLocal(records);
  writeMeta({ synced: true, cursor, base, pulledAt: new Date().toISOString() });
  state.onRemote?.(rows.length, true);
}
