// 프로필 사진: 정사각형으로 잘라 줄인 뒤 올린다. 브라우저에서만 쓴다.
import { SUPABASE_URL, SUPABASE_KEY } from '../lib/public-config';
import { apiRequest } from './api';
import { AVATAR_MAX_BYTES, avatarSizeError, avatarStoragePath } from './people';

export const CROP_SIZE = 480;
export function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('사진을 열지 못했어요. 다른 파일을 선택해 주세요.')); };
    img.src = url;
  });
}
// zoom(1~3)·offsetX/Y(-1~1)로 정한 정사각형 영역을 size×size 캔버스에 그린다.
export function drawCrop(canvas, img, { zoom = 1, offsetX = 0, offsetY = 0 }, size = canvas.width) {
  const ctx = canvas.getContext('2d');
  const base = Math.min(img.naturalWidth, img.naturalHeight), side = base / zoom;
  const maxX = (img.naturalWidth - side) / 2, maxY = (img.naturalHeight - side) / 2;
  const sx = maxX + offsetX * maxX, sy = maxY + offsetY * maxY;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
}
export async function cropToBlob(img, crop) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = CROP_SIZE;
  drawCrop(canvas, img, crop, CROP_SIZE);
  for (const quality of [0.88, 0.78, 0.66, 0.5]) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= AVATAR_MAX_BYTES) return blob;
  }
  throw new Error(avatarSizeError(AVATAR_MAX_BYTES + 1));
}
const toDataUrl = blob => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });

// 저장소(또는 Pseudo 저장소)에 올리고 avatar_path를 돌려준다. 프로필에 연결하는 일은 호출한 쪽이 한다.
export async function uploadAvatarBlob(session, profileId, blob) {
  const path = avatarStoragePath(profileId, 'image/jpeg');
  if (session?.pseudoMode) {
    await apiRequest(session, '/pseudo-avatar', { method: 'POST', body: { path, data: await toDataUrl(blob) } });
    return path;
  }
  if (!session?.access_token) throw new Error('로그인이 필요합니다. 다시 로그인해 주세요.');
  let response;
  try {
    response = await fetch(SUPABASE_URL + '/storage/v1/object/avatars/' + path.split('/').map(encodeURIComponent).join('/'), {
      method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: blob,
    });
  } catch { throw new Error('사진 저장소에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'); }
  if (!response.ok) throw new Error('사진을 올리지 못했어요. 파일이 1MB 이하인지, 권한이 있는지 확인해 주세요.');
  return path;
}
export async function removeAvatarObject(session, path) {
  if (!path || session?.pseudoMode || !session?.access_token) return;
  try { await fetch(SUPABASE_URL + '/storage/v1/object/avatars/' + path.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token } }); } catch { /* 남은 파일은 무해하다 */ }
}
