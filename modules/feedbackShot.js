// 의견 보내기 화면 캡처(브라우저 전용): 지금 탭 한 장 캡처 → 줄여서 JPEG → 저장소(또는 Pseudo 저장소)에 올리기.
import { SUPABASE_URL, SUPABASE_KEY } from '../lib/public-config';
import { apiRequest } from './api';
import { loadImage } from './avatarUpload';
import { screenshotPath, SCREENSHOT_MAX_BYTES, SCREENSHOT_MAX_WIDTH } from './feedback';

export const canCaptureScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// 화면 공유 창에서 '이 탭'을 고르면 한 프레임만 찍고 바로 공유를 끈다.
export async function captureScreen() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude' });
  try {
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    await video.play();
    await wait(350); // 공유 안내 표시가 사라지고 화면이 다시 그려질 때까지
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    return await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  } finally { stream.getTracks().forEach(track => track.stop()); }
}

// 가로 maxWidth 이하, maxBytes 이하 JPEG로 줄인다.
export async function shrinkImage(file, { maxWidth = SCREENSHOT_MAX_WIDTH, maxBytes = SCREENSHOT_MAX_BYTES } = {}) {
  if (!file || !/^image\//.test(file.type || 'image/png')) throw new Error('이미지 파일만 붙일 수 있어요.');
  const { img, url } = await loadImage(file);
  try {
    for (const [scale, quality] of [[1, 0.85], [1, 0.72], [0.8, 0.7], [0.6, 0.65], [0.45, 0.6]]) {
      const width = Math.max(1, Math.round(Math.min(maxWidth, img.naturalWidth) * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * (width / img.naturalWidth)));
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= maxBytes) return blob;
    }
  } finally { URL.revokeObjectURL(url); }
  throw new Error('이미지가 너무 커요. 더 작은 이미지를 붙여 주세요.');
}

const toDataUrl = blob => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });

// 올리고 저장 경로를 돌려준다. Pseudo는 브라우저 저장소에 작게 저장한다.
export async function uploadShot(session, blob) {
  if (session?.pseudoMode) {
    const small = blob.size > 400 * 1024 ? await shrinkImage(blob, { maxWidth: 1000, maxBytes: 400 * 1024 }) : blob;
    return (await apiRequest(session, '/pseudo-feedback-shot', { method: 'POST', body: { data: await toDataUrl(small) } })).path;
  }
  const userId = session?.user?.id;
  if (!session?.access_token || !userId) throw new Error('로그인이 필요합니다. 다시 로그인해 주세요.');
  const path = screenshotPath(userId, 'image/jpeg');
  let response;
  try {
    response = await fetch(SUPABASE_URL + '/storage/v1/object/feedback/' + path.split('/').map(encodeURIComponent).join('/'), {
      method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: blob,
    });
  } catch { throw new Error('캡처 저장소에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'); }
  if (!response.ok) throw new Error('화면 캡처를 올리지 못했어요. 캡처 없이 보내거나 잠시 후 다시 시도해 주세요.');
  return path;
}
