// 월간 보고서 발송 화면의 서버 호출(브라우저). 가상 화면은 pseudoMonthlyReports로 처리한다(실제 메일 없음).
import { SUPABASE_URL, SUPABASE_KEY } from '../lib/public-config';
import { BUCKETS, planZip, KINDS, pinsToQuery } from './monthlyReports.js';
import { addReportVersion } from './reportVersionFiles.js';
import { apiRequest } from './api.js';
import { buildZip } from './zipBundle.js';
import { pseudoLoad, pseudoSaveSettings, pseudoSend, fakePdf } from './pseudoMonthlyReports.js';

async function live(session, path, { method = 'GET', body } = {}) {
  if (!session?.access_token) throw new Error('로그인이 필요합니다. 다시 로그인해 주세요.');
  let response;
  try {
    response = await fetch(`/api/v1/monthly-reports${path}`, { method, cache: 'no-store',
      headers: { Authorization: `Bearer ${session.access_token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch { throw new Error('서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.error) { const problem = new Error(result?.error?.message || '요청을 처리하지 못했습니다.'); problem.code = result?.error?.code || ''; throw problem; }
  return result;
}

export async function loadMonthlyReports(session, month, pins = null) {
  if (session?.pseudoMode) return pseudoLoad(month, pins);
  const query = new URLSearchParams();
  if (month) query.set('month', month);
  const pin = pinsToQuery(pins);
  if (pin) query.set('pin', pin);
  const text = query.toString();
  return (await live(session, text ? `?${text}` : '')).data;
}
export async function saveMonthlySettings(session, value) {
  if (session?.pseudoMode) return pseudoSaveSettings(value);
  return (await live(session, '/settings', { method: 'POST', body: value })).data;
}
export async function sendMonthlyReports(session, payload, senderName) {
  if (session?.pseudoMode) return { data: pseudoSend(payload, senderName), message: '가상 화면이라 실제 메일은 보내지 않고 기록만 남겼습니다.' };
  return live(session, '/send', { method: 'POST', body: payload });
}

const objectUrl = (bucket, path) => `${SUPABASE_URL}/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;
const pseudoFiles = new Map(); // 가상 화면에서 직접 올린 파일(이 창에서만)

/**
 * 폴더에서 끌어온 PDF를 그 경영체의 보고서 버전으로 저장한다(컨설턴트 업로드와 같은 저장소·기록).
 * 파일은 저장소에 브라우저가 바로 올리고(서버 요청 크기 한도와 무관), 서버에는 기록만 보낸다.
 * 다음 달·경영체 상세 보고서 이력에서도 그대로 쓴다.
 */
export async function saveReportToCompany(session, { companyId, kind, round, file }) {
  const row = await addReportVersion({ request: apiRequest, session, rawSession: session, companyId, kind, round: kind === 'consulting' ? (Number(round) || 1) : null, file });
  if (session?.pseudoMode && row?.id) pseudoFiles.set(`pseudo/${row.id}`, new Uint8Array(await file.arrayBuffer()));
  return row;
}

/** 빠진 보고서를 직접 올림(PDF, 30MB 이하). 돌려준 값을 extras에 넣는다. */
export async function uploadExtraFile(session, month, kind, file) {
  if (!file?.size || file.size > 30 * 1024 * 1024) throw new Error('파일은 30MB 이하로 골라 주세요.');
  if (!/\.pdf$/i.test(file.name)) throw new Error('PDF 파일만 올릴 수 있습니다.');
  const id = crypto.randomUUID();
  const safe = file.name.normalize('NFC').replace(/[^a-zA-Z0-9가-힣._-]/g, '_').slice(-120);
  const path = `${month}/${id}__${safe}`;
  const label = file.name.replace(/\.pdf$/i, '').replace(/^\s*\d+\s*[.)]\s*/, '').replace(/_?(기업진단|컨설팅)\s*보고서.*$/, '').trim();
  if (session?.pseudoMode) pseudoFiles.set(path, new Uint8Array(await file.arrayBuffer()));
  else {
    let response;
    try { response = await fetch(objectUrl(BUCKETS.extra, path), { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/pdf' }, body: file }); }
    catch { throw new Error('저장소에 연결하지 못했습니다.'); }
    if (!response.ok) throw new Error('파일을 올리지 못했습니다. 관리자 권한과 파일 크기를 확인하세요.');
  }
  return { id, kind, label: label || file.name, path, originalName: file.name, size: file.size };
}
export async function removeExtraFile(session, extra) {
  if (session?.pseudoMode) { pseudoFiles.delete(extra.path); return; }
  try { await fetch(objectUrl(BUCKETS.extra, extra.path), { method: 'DELETE', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token } }); } catch { /* 정리는 최선만 */ }
}

async function fileBytes(session, file) {
  if (session?.pseudoMode) return pseudoFiles.get(file.path) || fakePdf(`${file.name} (${file.path})`);
  let response;
  try { response = await fetch(objectUrl(file.bucket, file.path), { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token } }); }
  catch { throw new Error('저장소에 연결하지 못했습니다.'); }
  if (!response.ok) throw new Error(`보고서 파일을 받지 못했습니다: ${file.company || file.name}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** 보고서 한 개 내려받기용 바이트 */
export async function reportFileBytes(session, row) { return fileBytes(session, { bucket: row.bucket, path: row.path, name: row.originalName, company: row.company }); }
/** 화면에서 고른 그대로 ZIP 2개를 만든다(확인용 내려받기). onProgress(done, total) */
export async function buildMonthlyZips(session, { month, lists, selection, extras, only = null }, onProgress) {
  const plans = KINDS.filter(kind => !only || kind.id === only).map(kind => planZip({ kind: kind.id, month, rows: lists[kind.id] || [], entries: selection[kind.id], extras }));
  const total = plans.reduce((sum, plan) => sum + plan.files.length, 0);
  let done = 0;
  const out = [];
  for (const plan of plans) {
    if (!plan.files.length) continue;
    const files = [];
    for (const file of plan.files) { files.push({ name: file.name, data: await fileBytes(session, file) }); onProgress?.(++done, total); }
    const bytes = await buildZip(files);
    out.push({ name: plan.zipName, bytes, blob: new Blob([bytes], { type: 'application/zip' }), count: plan.files.length });
  }
  return out;
}
