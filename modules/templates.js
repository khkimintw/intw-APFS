// 양식 관리(관리자) 브라우저 쪽: 목록·올리기·사용 중 바꾸기·지우기, 그리고 다운로드가 쓸 '사용 중' 양식 읽기.
// 운영: 비공개 버킷 document-templates/{key}/… + /api/v1/templates. 가상 화면: 이 브라우저의 IndexedDB에만 둔다.
import { SUPABASE_URL, SUPABASE_KEY } from '../lib/public-config';

export const TEMPLATE_KINDS = Object.freeze([
  { key: 'management_log', label: '관리일지', ext: 'xlsx', fallback: '/templates/management-log-template.xlsx',
    hint: '농금원에 마지막으로 낸 관리일지를 올려 두세요(암호 2026이어도 됨). 내려받을 때 이 파일의 행은 그대로 두고, 그 뒤 시스템 기록(현장코칭·맞춤형 컨설팅·IR)만 이어 붙여요.',
    sheets: ['실적요약', '투자 전 지원사업(Raw Data)', '1. 현장코칭', '2. 맞춤형 컨설팅', '3. 사업설명회(IR)_투자 전'] },
  { key: 'settlement_claim', label: '세부 청구내역', ext: 'xlsx', fallback: '/templates/settlement-claim-template.xlsx',
    hint: '분기마다 내는 세부 청구내역 엑셀 양식이에요. 시트 이름·머리글(2~4행)은 그대로 두고 서식·문구만 바꿔 올리세요. 데이터는 5행부터 채워요.',
    sheets: ['1. 기업진단_청구내역', '2. 컨설팅_청구내역', '3. 사업설명회(IR)_청구내역'] },
  { key: 'investor_review', label: '검토의견서 PPT', ext: 'pptx', fallback: '/templates/investor-review-template.pptx',
    hint: '{{COMPANY}}, {{MARKET_1}} 같은 칸 이름은 그대로 두고 디자인만 바꿔 올리세요. 칸 이름이 빠지면 그 값은 들어가지 않아요.',
    placeholders: ['{{COMPANY}}', '{{YEAR}}', '{{ROUND}}', '{{MARKET_1}}', '{{PRODUCT_1}}', '{{TEAM_1}}', '{{OVERALL_1}}'] },
]);
export const kindOf = key => TEMPLATE_KINDS.find(kind => kind.key === key);
const BUCKET = 'document-templates';
const MAX_BYTES = 20 * 1024 * 1024;
const objectUrl = path => `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;

// ── 가상 화면 저장소 ──
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('apfs-pseudo-templates', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('files', { keyPath: 'id' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('files', mode), store = tx.objectStore('files');
      const request = fn(store);
      tx.oncomplete = () => { db.close(); resolve(request?.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}
const pseudoAll = () => idb('readonly', store => store.getAll()).then(list => list || []);

async function api(session, path, init = {}) {
  if (!session?.access_token) throw new Error('로그인이 필요합니다.');
  const response = await fetch('/api/v1/templates' + path, { ...init, cache: 'no-store',
    headers: { Authorization: `Bearer ${session.access_token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) } });
  if (!response.ok) { const problem = await response.json().catch(() => null); throw new Error(problem?.error?.message || '양식 요청을 처리하지 못했습니다.'); }
  return response;
}

export async function listTemplates(session) {
  if (session?.pseudoMode) return (await pseudoAll()).map(({ bytes, ...row }) => row).sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (await (await api(session, '')).json()).data || [];
}

/** 올리기 전에 양식이 맞는지 본다. 반환: 경고 문장 목록(빈 배열이면 통과) */
export async function checkTemplate(key, file) {
  const kind = kindOf(key), warnings = [];
  if (!file) return ['파일을 골라 주세요.'];
  if (!file.name.toLowerCase().endsWith('.' + kind.ext)) return [`${kind.label} 양식은 .${kind.ext} 파일이어야 해요.`];
  if (file.size > MAX_BYTES) return ['파일은 20MB까지 올릴 수 있어요.'];
  try {
    if (kind.ext === 'xlsx') {
      const XlsxPopulate = await (await import('./reportDownloads.js')).loadXlsxPopulate();
      const data = await file.arrayBuffer();
      const workbook = await XlsxPopulate.fromDataAsync(data).catch(() => XlsxPopulate.fromDataAsync(data, { password: '2026' }));
      const names = workbook.sheets().map(sheet => sheet.name());
      for (const sheet of kind.sheets || []) if (!names.includes(sheet)) warnings.push(`'${sheet}' 시트가 없어요. 시트 이름을 바꾸면 그 탭은 채워지지 않아요.`);
    } else {
      const JSZip = (await import('jszip')).default;
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const text = (await Promise.all(Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).map(name => zip.file(name).async('string'))))
        .join('').replace(/<[^>]+>/g, '');
      for (const mark of kind.placeholders || []) if (!text.includes(mark)) warnings.push(`${mark} 칸이 없어요.`);
    }
  } catch { return ['파일을 열지 못했어요. 손상되었거나 다른 암호가 걸려 있는지 확인해 주세요.']; }
  return warnings;
}

export async function uploadTemplate(session, key, file, note = '') {
  const kind = kindOf(key);
  const storage_path = `${key}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${kind.ext}`;
  const row = { key, storage_path, file_name: file.name.slice(0, 200), file_size: file.size, note: note || null };
  if (session?.pseudoMode) {
    const bytes = await file.arrayBuffer();
    const list = await pseudoAll();
    await idb('readwrite', store => { for (const item of list) if (item.key === key && item.active) store.put({ ...item, active: false }); return store.put({ ...row, id: 'tpl-' + Date.now().toString(36), active: true, created_at: new Date().toISOString(), bytes }); });
    return;
  }
  let response;
  try { response = await fetch(objectUrl(storage_path), { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': file.type || 'application/octet-stream', 'x-upsert': 'false' }, body: file }); }
  catch { throw new Error('양식 저장소에 연결하지 못했어요.'); }
  if (!response.ok) throw new Error('양식 파일을 올리지 못했어요.');
  await api(session, '', { method: 'POST', body: JSON.stringify(row) });
}

export async function setActiveTemplate(session, row, active = true) {
  if (session?.pseudoMode) {
    const list = await pseudoAll();
    await idb('readwrite', store => { let last; for (const item of list) if (item.key === row.key) last = store.put({ ...item, active: active && item.id === row.id }); return last; });
    return;
  }
  await api(session, '/' + row.id, { method: 'PATCH', body: JSON.stringify({ active }) });
}

export async function deleteTemplate(session, row) {
  if (session?.pseudoMode) { await idb('readwrite', store => store.delete(row.id)); return; }
  await api(session, '/' + row.id, { method: 'DELETE' });
}

/** 키의 '사용 중' 양식 ArrayBuffer(없으면 null). id를 주면 그 버전. */
export async function templateBytes(session, key, id = null) {
  if (session?.pseudoMode) {
    const list = await pseudoAll();
    const hit = list.find(item => item.key === key && (id ? item.id === id : item.active));
    return hit?.bytes || null;
  }
  if (!session?.access_token) return null;
  try {
    const response = await api(session, `/file?key=${encodeURIComponent(key)}${id ? '&id=' + encodeURIComponent(id) : ''}`);
    return response.status === 204 ? null : await response.arrayBuffer();
  } catch { return null; }
}

/** 사용 중 양식, 없으면 기본 양식 */
export async function resolveTemplate(session, key) {
  const own = await templateBytes(session, key);
  if (own) return own;
  const response = await fetch(kindOf(key).fallback);
  if (!response.ok) throw new Error('양식 파일을 불러오지 못했습니다.');
  return response.arrayBuffer();
}
