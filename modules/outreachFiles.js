import { SUPABASE_URL, SUPABASE_KEY } from '../lib/public-config';
import { MAX_FILE_BYTES } from './outreach.js';

// 안내 메일 첨부: 비공개 버킷 outreach-files/{캠페인 id}/{시각-난수.확장자}. 원래 파일 이름은 기록에만 둔다(저장소 키는 영문만).
const BUCKET = 'outreach-files';
const objectUrl = path => SUPABASE_URL + '/storage/v1/object/' + BUCKET + '/' + path.split('/').map(encodeURIComponent).join('/');

// 이미지 첨부 미리보기(썸네일·메일 미리보기): 방금 올린 파일은 바로, 저장된 파일은 한 번만 받아 브라우저 안에서만 보여 준다.
const thumbs = new Map();
export function outreachThumb(session, file) {
  if (!file?.path || !/^image\//.test(file.type || '') || (file.pseudo && !file.uploaded) || !session?.access_token) return Promise.resolve(null);
  if (!thumbs.has(file.path)) thumbs.set(file.path, fetch(objectUrl(file.path), { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token } })
    .then(response => (response.ok ? response.blob() : null)).then(blob => (blob ? URL.createObjectURL(blob) : null)).catch(() => null));
  return thumbs.get(file.path);
}

/** 가상 화면에서 올린 파일 열기(브라우저 안 임시 주소) */
export async function outreachFileUrl(session, file) {
  if (!file?.path || !session?.access_token) return null;
  try { const response = await fetch(objectUrl(file.path), { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token } }); return response.ok ? URL.createObjectURL(await response.blob()) : null; }
  catch { return null; }
}

export async function uploadOutreachFile(session, campaignId, file) {
  if (!file) throw new Error('파일을 선택해 주세요.');
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: 파일 하나는 15MB까지 올릴 수 있어요.`);
  const ext = (String(file.name).match(/\.([a-z0-9]{1,8})$/i)?.[1] || 'bin').toLowerCase();
  // 가상 화면도 파일을 실제로 올린다(pseudo/ 폴더): 테스트 주소로 실제 메일을 보낼 때 첨부·본문 이미지가 같이 가야 한다.
  const safeCampaign = String(campaignId || 'x').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) || 'x';
  const path = `${session?.pseudoMode ? 'pseudo/' : ''}${safeCampaign}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const meta = { path, name: String(file.name || 'file').slice(0, 200), size: file.size, type: file.type || '', inline: false, ...(session?.pseudoMode ? { pseudo: true, uploaded: true } : {}) };
  let response;
  try { response = await fetch(objectUrl(path), { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': file.type || 'application/octet-stream', 'x-upsert': 'false' }, body: file }); }
  catch { throw new Error('첨부 파일 저장소에 연결하지 못했어요.'); }
  if (!response.ok) throw new Error(`${file.name}: 첨부 파일을 올리지 못했어요.`);
  if (/^image\//.test(file.type || '')) thumbs.set(path, Promise.resolve(URL.createObjectURL(file)));
  return meta;
}
