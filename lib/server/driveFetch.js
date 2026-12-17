// Google Drive '전체공유' 링크에서 파일을 받아 온다(사수래 AI가 링크 자료도 읽도록).
// 구글 주소만 받는다(다른 주소로 서버가 요청을 보내지 않게). 문서·슬라이드·시트는 PDF/XLSX로 내보내 받는다.
import { ApiError } from './contracts.js';

const GOOGLE_HOSTS = new Set(['drive.google.com', 'docs.google.com', 'drive.usercontent.google.com']);
const MIME_BY_EXT = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain', csv: 'text/csv', hwp: 'application/x-hwp', hwpx: 'application/hwp+zip', doc: 'application/msword', ppt: 'application/vnd.ms-powerpoint', xls: 'application/vnd.ms-excel', md: 'text/markdown' };

/** Drive 링크 → {download, ext?} 또는 null(구글 링크가 아님). 폴더 링크는 오류. */
export function driveDownload(url) {
  let parsed;
  try { parsed = new URL(String(url || '').trim()); } catch { return null; }
  if (parsed.protocol !== 'https:' || !GOOGLE_HOSTS.has(parsed.hostname)) return null;
  const path = parsed.pathname;
  if (/\/folders\//.test(path)) throw new ApiError(400, 'DRIVE_FOLDER', '폴더 링크는 분석할 수 없어요. 파일 하나의 링크를 넣어 주세요.');
  const doc = path.match(/^\/(document|presentation|spreadsheets)\/d\/([A-Za-z0-9_-]{10,})/);
  if (doc) {
    const [, kind, id] = doc;
    if (kind === 'spreadsheets') return { id, download: `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`, ext: 'xlsx' };
    if (kind === 'presentation') return { id, download: `https://docs.google.com/presentation/d/${id}/export/pdf`, ext: 'pdf' };
    return { id, download: `https://docs.google.com/document/d/${id}/export?format=pdf`, ext: 'pdf' };
  }
  const id = path.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/)?.[1] || parsed.searchParams.get('id');
  if (!id || !/^[A-Za-z0-9_-]{10,}$/.test(id)) return null;
  return { id, download: `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` };
}

function nameFrom(disposition) {
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition || '');
  if (star) { try { return decodeURIComponent(star[1].trim()); } catch { /* 아래로 */ } }
  return /filename="?([^";]+)"?/i.exec(disposition || '')?.[1] || '';
}

/** 공개 링크 파일을 받는다. 공유가 안 됐으면 구글이 로그인 화면(HTML)을 주므로 그걸로 알아챈다. */
export async function fetchDriveFile(url, { title = '', maxBytes = 15 * 1024 * 1024, timeoutMs = 30000 } = {}) {
  const target = driveDownload(url);
  if (!target) throw new ApiError(400, 'DRIVE_URL', `'${title || url}': Google Drive 파일 링크만 분석할 수 있어요.`);
  let response;
  try { response = await fetch(target.download, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) }); }
  catch { throw new ApiError(502, 'DRIVE_UNREACHABLE', `'${title || 'Drive 링크'}' 파일을 받지 못했어요. 잠시 뒤 다시 시도해 주세요.`); }
  const type = String(response.headers.get('content-type') || '');
  if (!response.ok || type.startsWith('text/html')) {
    throw new ApiError(403, 'DRIVE_NOT_SHARED', `'${title || 'Drive 링크'}' 파일을 열 수 없어요. Drive에서 공유를 '링크가 있는 모든 사용자(전체공유)'로 바꿔 주세요.`);
  }
  const length = Number(response.headers.get('content-length') || 0);
  if (length > maxBytes) throw new ApiError(413, 'AI_FILE_TOO_LARGE', `'${title || 'Drive 링크'}' 파일이 너무 커요(최대 ${Math.round(maxBytes / 1048576)}MB).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxBytes) throw new ApiError(413, 'AI_FILE_TOO_LARGE', `'${title || 'Drive 링크'}' 파일이 너무 커요(최대 ${Math.round(maxBytes / 1048576)}MB).`);
  let name = nameFrom(response.headers.get('content-disposition')) || title || 'drive-file';
  let ext = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (target.ext && ext !== target.ext) { name = name + '.' + target.ext; ext = target.ext; }
  if (!ext || !MIME_BY_EXT[ext]) {
    if (type.includes('pdf')) { name += '.pdf'; ext = 'pdf'; }
    else throw new ApiError(415, 'AI_FILE_UNSUPPORTED', `'${name}' 형식을 알 수 없어요. PDF·한글·Word·PowerPoint·Excel 파일 링크를 넣어 주세요.`);
  }
  return { bytes, name: name.slice(-200), mime: MIME_BY_EXT[ext] };
}
