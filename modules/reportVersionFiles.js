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
