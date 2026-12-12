import { SUPABASE_URL, SUPABASE_KEY } from '../lib/public-config';

const BUCKET = 'report-versions';
const MAX_BYTES = 30 * 1024 * 1024;
const EXTENSIONS = ['pdf', 'hwp', 'hwpx', 'doc', 'docx', 'xlsx', 'xls'];
const objectUrl = path => SUPABASE_URL + '/storage/v1/object/' + BUCKET + '/' + path.split('/').map(encodeURIComponent).join('/');

export function validateReportFile(file) {
  const ext = (String(file?.name || '').match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
  if (!EXTENSIONS.includes(ext)) throw new Error('PDF, HWP, HWPX, DOC, DOCX, XLS, XLSX 파일만 올릴 수 있어요.');
  if (!file?.size) throw new Error('빈 파일은 올릴 수 없어요.');
  if (file.size > MAX_BYTES) throw new Error('보고서 파일은 30MB 이하로 선택해 주세요.');
}
// 비공개 저장소에 올린다. 경로: {경영체}/{종류}/{uuid}__{파일명}
export async function uploadReportVersionFile(session, companyId, kind, file) {
  if (!session?.access_token) throw new Error('로그인이 필요합니다. 다시 로그인해 주세요.');
  validateReportFile(file);
  const safe = file.name.normalize('NFKC').replace(/[^a-zA-Z0-9가-힣._-]/g, '_').slice(-120) || 'report';
  const path = companyId + '/' + kind + '/' + crypto.randomUUID() + '__' + safe;
  let response;
  try { response = await fetch(objectUrl(path), { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': file.type || 'application/octet-stream' }, body: file }); }
  catch { throw new Error('비공개 보고서 저장소에 연결하지 못했어요.'); }
  if (!response.ok) throw new Error('파일을 올리지 못했어요. 배정 권한과 파일 크기를 확인해 주세요.');
  return { storage_path: path, file_name: file.name, file_size: file.size };
}
export async function removeReportVersionFile(session, path) {
  if (!path || !session?.access_token) return;
  try { await fetch(objectUrl(path), { method: 'DELETE', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token } }); } catch { /* 올리다 실패한 고아 파일 정리는 최선만 */ }
}
// 파일을 올리고 새 버전으로 기록한다(기업 상세 · 보고 현황 공용). 가상 미리보기는 파일 이름과 크기만 기록한다.
// request: modules/api의 apiRequest. 기록에 실패하면 방금 올린 파일을 지운다.
export async function addReportVersion({ request, session, rawSession, companyId, kind, round, file }) {
  validateReportFile(file);
  const pseudo = !!session?.pseudoMode;
  const meta = pseudo ? { storage_path: companyId + '/' + kind + '/pseudo__' + file.name, file_name: file.name, file_size: file.size } : await uploadReportVersionFile(rawSession, companyId, kind, file);
  try { return await request(session, `/companies/${companyId}/report-versions`, { method: 'POST', body: { ...meta, kind, round_completed: kind === 'consulting' ? round : null } }); }
  catch (problem) { if (!pseudo) await removeReportVersionFile(rawSession, meta.storage_path); throw problem; }
}
