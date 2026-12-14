import { SUPABASE_URL, SUPABASE_KEY } from '../lib/public-config';
import { MAX_FILE_BYTES } from './outreach.js';

// 안내 메일 첨부: 비공개 버킷 outreach-files/{캠페인 id}/{시각-난수.확장자}. 원래 파일 이름은 기록에만 둔다(저장소 키는 영문만).
const BUCKET = 'outreach-files';
const objectUrl = path => SUPABASE_URL + '/storage/v1/object/' + BUCKET + '/' + path.split('/').map(encodeURIComponent).join('/');

export async function uploadOutreachFile(session, campaignId, file) {
  if (!file) throw new Error('파일을 선택해 주세요.');
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: 파일 하나는 15MB까지 올릴 수 있어요.`);
  const ext = (String(file.name).match(/\.([a-z0-9]{1,8})$/i)?.[1] || 'bin').toLowerCase();
  const path = `${campaignId}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const meta = { path, name: String(file.name || 'file').slice(0, 200), size: file.size, type: file.type || '', inline: false };
  if (session?.pseudoMode) return { ...meta, pseudo: true }; // 가상 화면: 파일은 올리지 않고 이름만 기억
  let response;
  try { response = await fetch(objectUrl(path), { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': file.type || 'application/octet-stream', 'x-upsert': 'false' }, body: file }); }
  catch { throw new Error('첨부 파일 저장소에 연결하지 못했어요.'); }
  if (!response.ok) throw new Error(`${file.name}: 첨부 파일을 올리지 못했어요.`);
  return meta;
}
