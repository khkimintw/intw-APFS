import { SUPABASE_URL, SUPABASE_KEY } from '../lib/public-config';
import { apiRequest } from './api';

const BUCKET = 'review-opinions';
const objectUrl = path => SUPABASE_URL + '/storage/v1/object/' + BUCKET + '/' + path.split('/').map(encodeURIComponent).join('/');
const safe = name => String(name || 'file').normalize('NFKC').replace(/[^a-zA-Z0-9가-힣._-]/g, '_').slice(-120) || 'file';

async function putFile(session, path, blob, type) {
  let response;
  try { response = await fetch(objectUrl(path), { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': type || 'application/octet-stream', 'x-upsert': 'true' }, body: blob }); }
  catch { throw new Error('이력 저장소에 연결하지 못했어요.'); }
  if (!response.ok) throw new Error('이력 파일을 저장하지 못했어요.');
}
export async function removeStored(session, path) {
  if (!path || !session?.access_token) return;
  try { await fetch(objectUrl(path), { method: 'DELETE', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token } }); } catch { /* 정리는 최선만 */ }
}
const PPT = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

// 서버에 이력 한 건을 저장한다(PPT·PDF 파일 + 메타데이터). 파일을 올린 뒤 메타데이터가 실패하면 파일을 지운다.
export async function saveRun(session, entry) {
  const id = entry.id;
  const paths = {};
  try {
    if (entry.pdf) { paths.pdf_path = `${id}/pdf/${safe(entry.pdf.name)}`; await putFile(session, paths.pdf_path, entry.pdf, 'application/pdf'); }
    if (entry.ppt) { paths.ppt_path = `${id}/ppt/${safe(entry.filename)}`; await putFile(session, paths.ppt_path, entry.ppt, PPT); }
    return await apiRequest(session, '/review-runs', { method: 'POST', body: { id, company_id: entry.companyId || null, company_name: entry.company, pdf_name: entry.pdf?.name || null, ppt_name: entry.ppt ? entry.filename : null, ...paths,
      rows: entry.rows || null, meta: entry.meta || null, status: entry.ppt ? 'done' : 'failed', error: entry.error || null, edited: !!entry.edited, created_at: entry.finished || entry.time } });
  } catch (problem) { await removeStored(session, paths.pdf_path); await removeStored(session, paths.ppt_path); throw problem; }
}
// 다시 만든 PPT로 바꾼다(이전 PPT 파일은 정리).
export async function replacePpt(session, row, entry) {
  const path = `${row.id}/ppt/${Date.now()}-${safe(entry.filename)}`;
  await putFile(session, path, entry.ppt, PPT);
  try { const out = await apiRequest(session, '/review-runs/' + row.id, { method: 'PATCH', body: { rows: entry.rows, ppt_path: path, ppt_name: entry.filename } }); if (row.ppt_path && row.ppt_path !== path) await removeStored(session, row.ppt_path); return out; }
  catch (problem) { await removeStored(session, path); throw problem; }
}
export async function fetchRunFile(session, id, which) {
  const out = await apiRequest(session, `/review-runs/${id}/download?file=${which}`);
  if (!out?.url) throw new Error('저장된 파일을 찾지 못했어요.');
  const response = await fetch(out.url);
  if (!response.ok) throw new Error('파일을 내려받지 못했어요.');
  return { blob: await response.blob(), name: out.name };
}
