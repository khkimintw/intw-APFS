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
  'notifications', 'consultantNotices', 'contactReveals', 'callLogs', 'teamAssignments', 'kpiSettings', 'weeklySkips', 'availability',
  'investorContacts', 'outreachCampaigns', 'outreachMessages', 'outreachParticipants',
  'settlement_periods', 'settlement_submissions', 'settlement_rates', 'settlement_internalItems', 'docLinks',
];
const KEY_FN = {
  settlement_rates: row => String(row.id || ''),
  availability: row => `${row.consultant_id}:${row.month}`,
  outreachParticipants: row => `${row.campaign_id}:${row.contact_id}`,
  weeklySkips: row => String(row.week_start || ''),
  kpiSettings: row => String(row.id || row.kpi || ''),
};
export const MAP_COLLECTIONS = ['avatars', 'feedbackShots', 'pseudoInboxSeen', 'seedHashes'];
// 한 줄(_meta)로 두는 값. 여기 없는 새 칸도 _meta로 올라가지만, 테스트가 이 목록에 넣으라고 알려 준다.
export const META_KEYS = ['seedVersion', 'privacy', 'mailReplyTo', 'notifyTime', 'notifyDayBefore', 'realRoster', 'monthlyReports', 'pseudoApiKeys', 'pseudoApiKeyEvents', 'availabilityMail', 'uploadCompress'];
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
// seedHashes의 키는 recordKey(구분 글자 \u0001 포함)다. 서버는 제어 글자가 든 id를 거절하므로(묶음 전체가 실패) 올릴 때는 '/'로 바꿔 둔다.
// 묶음 이름에는 '/'가 없으므로 첫 '/'를 되돌리면 원래 키가 된다.
const encodeMapId = (name, id) => (name === 'seedHashes' ? id.replace(SEP, '/') : id);
const decodeMapId = (name, id) => (name === 'seedHashes' && !id.includes(SEP) && id.includes('/') ? id.replace('/', SEP) : id);

// 짧은 지문(FNV-1a). 같은 값이면 같은 지문.
// 서버(jsonb)는 객체 키 순서를 바꿔 돌려준다. 내용이 같은지 볼 때는 키 순서를 무시한다.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') { const out = {}; for (const key of Object.keys(value).sort()) out[key] = canonical(value[key]); return out; }
  return value;
}
export function sameContent(a, b) { return JSON.stringify(canonical(a === undefined ? null : a)) === JSON.stringify(canonical(b === undefined ? null : b)); }
// '손대지 않은 예시' 지문: 키 순서를 무시한 지문으로 남긴다(서버를 거쳐 키 순서가 바뀌어도 알아본다). 예전에 남긴 순서 그대로의 지문도 계속 알아본다.
const seedHash = value => hashValue(canonical(value === undefined ? null : value));
const matchesSeed = (hash, value) => !!hash && (hash === hashValue(value) || hash === seedHash(value));
// 시각 비교: 서버(+00:00·마이크로초)와 브라우저(Z)·다른 시간대 표기가 섞여도 시각으로 본다. 읽지 못하면 글자로.
function later(a, b) {
  const x = Date.parse(a), y = Date.parse(b);
  return Number.isFinite(x) && Number.isFinite(y) ? x > y : String(a) > String(b);
}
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
      for (const [id, item] of Object.entries(value)) if (item !== undefined && id) put(name, encodeMapId(name, id), item);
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
    else if (MAP_COLLECTIONS.includes(collection)) { if (!maps.has(collection)) maps.set(collection, {}); maps.get(collection)[decodeMapId(collection, id)] = data; }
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
  const pristine = (key, record) => { const [collection, id] = splitKey(key); return seedIds.has(collection + ':' + id) && (!seedHashes[key] || matchesSeed(seedHashes[key], record.data)); };
  for (const row of serverRows || []) {
    const key = recordKey(row.collection, row.id), local = records.get(key);
    const system = SYSTEM_COLLECTIONS.includes(row.collection);
    if (row.deleted) {
      if (local && !system && !pristine(key, local) && recordTime(local.data) && later(recordTime(local.data), String(row.updated_at || ''))) continue; // 내 것이 더 나중 → 올림
      records.delete(key); continue;
    }
    const hash = hashValue(row.data);
    if (local && hashValue(local.data) !== hash && !system && !pristine(key, local) && recordTime(local.data) && later(recordTime(local.data), recordTime(row.data))) { base[key] = hash; continue; }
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
    if (!have) { if (!(key in hashes)) { out.set(key, record); nextHashes[key] = seedHash(record.data); } continue; }
    if (matchesSeed(hashes[key], have.data)) { out.set(key, record); nextHashes[key] = seedHash(record.data); }
  }
  const result = fromRecords(out);
  result.seedVersion = version;
  result.seedHashes = nextHashes;
  return result;
}
/** 새 예시 데이터에 '손대지 않은 예시' 지문을 붙인다. */
export function withSeedHashes(seed) {
  const hashes = {};
  for (const [key, record] of toRecords(seed)) if (!SYSTEM_COLLECTIONS.includes(record.collection)) hashes[key] = seedHash(record.data);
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

// UTF-8 바이트 수(서버는 본문을 바이트로 잰다: 한글 한 글자 = 3바이트)
function utf8Length(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdfff ? 2 : 3; }
  return n;
}
/** 올릴 기록을 크기·개수에 맞춰 나눈다(bytes: UTF-8 바이트). */
export function chunkRows(rows, { max = 300, bytes = 2.5 * 1024 * 1024 } = {}) {
  const out = [];
  let current = [], size = 0;
  for (const row of rows) {
    const length = utf8Length(JSON.stringify(row.data ?? null)) + 200;
    if (current.length && (current.length >= max || size + length > bytes)) { out.push(current); current = []; size = 0; }
    current.push(row); size += length;
  }
  if (current.length) out.push(current);
  return out;
}

// Postgres jsonb가 받지 않는 글자(\u0000, 짝 없는 UTF-16 반쪽)를 지운다/바꾼다. 바꿀 게 없으면 같은 값을 돌려준다.
const BAD_TEXT = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const cleanText = text => (BAD_TEXT.test(text) ? text.replace(/\u0000/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd') : text);
export function jsonSafe(value) {
  if (typeof value === 'string') return cleanText(value);
  if (Array.isArray(value)) { let changed = false; const out = value.map(item => { const next = jsonSafe(item); if (next !== item) changed = true; return next; }); return changed ? out : value; }
  if (value && typeof value === 'object') {
    let changed = false; const out = {};
    for (const [key, item] of Object.entries(value)) { const k = cleanText(key), next = jsonSafe(item); if (k !== key || next !== item) changed = true; out[k] = next; }
    return changed ? out : value;
  }
  return value;
}
/** 올릴 기록 다듬기: 서버가 거절할 글자는 고치고, 서버 검사(크기·id·모양)를 못 넘는 기록은 따로 둔다(하나 때문에 전부 못 올리지 않게). */
export function preparePushRows(rows) {
  const ready = [], held = [];
  for (const row of rows) {
    const clean = row.deleted ? row : { ...row, data: jsonSafe(row.data) };
    try { validatePseudoRows([clean]); ready.push(clean); } catch { held.push(row); }
  }
  return { ready, held };
}

// ───────── 브라우저 쪽 동기화 엔진 ─────────
const state = { session: null, timer: null, pushTimer: null, running: false, again: false, epoch: 0, status: { state: 'local', pending: 0, at: null, message: '' }, listeners: new Set(), onRemote: null };
const hasWindow = () => typeof window !== 'undefined' && typeof localStorage !== 'undefined';
const readMeta = () => { try { return JSON.parse(localStorage.getItem(SYNC_KEY) || 'null'); } catch { return null; } };
const writeMeta = meta => { try { localStorage.setItem(SYNC_KEY, JSON.stringify(meta)); } catch { /* 저장소 가득 */ } };
const readStore = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const writeStore = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
function setStatus(patch) { state.status = { ...state.status, ...patch }; for (const fn of state.listeners) { try { fn(state.status); } catch { /* 화면 쪽 오류 무시 */ } } }
export const pseudoSyncStatus = () => state.status;
export function subscribePseudoSync(fn) { state.listeners.add(fn); fn(state.status); return () => state.listeners.delete(fn); }
/** 한 번이라도 공유 저장소와 맞췄으면 true(예시 버전이 바뀌어도 통째로 바꾸지 않는다) */
export const isPseudoShared = () => hasWindow() && !!readMeta()?.synced;

async function call(path, { method = 'GET', body } = {}) {
  const token = state.session?.access_token || state.admin?.access_token;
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
// 사본에 쓴다. 못 쓰면(저장소 가득) 오류를 던진다: 기준(base)만 앞서 나가면 다음 올리기가 옛 사본으로 남의 변경을 덮거나 지운다.
// 저장소 하나가 통째로 비면(되돌리기 등) 사본도 지운다: 남겨 두면 다음 올리기가 지워진 기록을 되살린다.
function writeAllLocal(records) {
  let ok = true;
  for (const store of PSEUDO_STORES) {
    const data = fromRecords(records, store.prefix);
    if (Object.keys(data).length) ok = writeStore(store.key, data) && ok;
    else { try { localStorage.removeItem(store.key); } catch { /* 무시 */ } }
  }
  if (!ok) throw new Error('브라우저 저장 공간이 가득 차 받은 가상 데이터를 저장하지 못했어요. 큰 사진·첨부를 줄인 뒤 다시 시도해 주세요.');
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
  const epoch = state.epoch, stale = () => epoch !== state.epoch; // 중간에 서버에서 통째로 다시 받았으면(되돌리기) 이 회차는 쓰지 않고 그만둔다
  let held = 0;
  try {
    let meta = readMeta();
    if (!meta?.synced) {
      setStatus({ state: 'saving', message: '공유 저장소와 처음 맞추는 중…' });
      const { rows, cursor } = await pullAll(0);
      if (stale()) return;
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
    const all = [...upserts.map(record => ({ collection: record.collection, id: record.id, data: record.data, deleted: false })), ...deletes.map(item => ({ ...item, data: null, deleted: true }))];
    const { ready: rows, held: skipped } = preparePushRows(all);
    held = skipped.length;
    if (rows.length) {
      setStatus({ state: 'saving', pending: rows.length, message: '' });
      // 기준에는 이 브라우저 사본의 지문을 남긴다(고쳐서 올린 글자는 서버가 돌려줄 때 사본에 들어간다)
      const localHash = new Map(upserts.map(record => [recordKey(record.collection, record.id), hashValue(record.data)]));
      await pushRows(rows);
      if (stale()) return;
      const base = { ...meta.base };
      for (const row of rows) { const key = recordKey(row.collection, row.id); if (row.deleted) delete base[key]; else base[key] = localHash.get(key) ?? hashValue(row.data); }
      meta = { ...meta, base };
      writeMeta(meta);
    }
    // 받기(잠깐 늦게 끝난 저장도 놓치지 않게 최근 1분은 겹쳐서 다시 본다)
    const recent = meta.pulledAt ? new Date(Date.parse(meta.pulledAt) - 60000).toISOString() : '';
    const pulledAt = new Date().toISOString();
    const { rows: remote, cursor } = await pullAll(meta.cursor || 0, recent);
    if (stale()) return;
    const merged = applyRemote(allLocalRecords(), meta.base, remote);
    if (merged.applied) writeAllLocal(merged.records);
    writeMeta({ ...meta, base: merged.base, cursor: Math.max(meta.cursor || 0, cursor), pulledAt });
    setStatus({ state: 'saved', pending: 0, at: new Date().toISOString(), message: held ? `너무 크거나 형식이 맞지 않는 기록 ${held}건은 공유 저장소에 올리지 못해 이 브라우저에만 두었어요.` : '' });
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
export async function resetSharedPseudo(seed, reason = '예시로 되돌리기') {
  const rows = [...toRecords(seed).values()].map(record => ({ collection: record.collection, id: record.id, data: record.data, deleted: false }));
  const [first, ...rest] = chunkRows(rows);
  const out = await call('/pseudo-sync/reset', { method: 'POST', body: { rows: first || [], reason } });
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
/** 관리자 페이지(운영 화면)에서 가상 데이터를 다룰 때 쓰는 실제 로그인. 가상 화면 맞추기(startPseudoSync)가 꺼져 있어도 부를 수 있게. */
export function setPseudoAdminSession(session) { state.admin = session?.access_token ? session : null; }
/** 공유 가상 데이터 현황: 묶음별 기록 수(지운 것 제외) */
export async function sharedPseudoCounts() {
  const { rows } = await pullAll(0);
  const counts = {};
  for (const row of rows) if (!row.deleted) counts[row.collection] = (counts[row.collection] || 0) + 1;
  return counts;
}
/** 서버 상태 그대로 이 브라우저 사본을 다시 만든다(되돌리기 뒤). */
async function replaceFromServer() {
  state.epoch++; // 지금 도는 맞추기가 끝나며 옛 기준을 쓰지 않게
  const { rows, cursor } = await pullAll(0);
  const records = new Map(), base = {};
  for (const row of rows) { if (row.deleted) continue; const key = recordKey(row.collection, row.id); records.set(key, { collection: row.collection, id: row.id, data: row.data }); base[key] = hashValue(row.data); }
  for (const store of PSEUDO_STORES) { try { localStorage.removeItem(store.key); } catch { /* 무시 */ } }
  writeAllLocal(records);
  writeMeta({ synced: true, cursor, base, pulledAt: new Date().toISOString() });
  state.epoch++;
  state.onRemote?.(rows.length, true);
}
