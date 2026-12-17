// 올리기 전에 브라우저에서 파일 용량 줄이기(글자·표는 그대로, 안에 든 사진만 작게).
// - PDF: modules/pdfShrink.js (사진만 다시 저장)
// - PPTX·DOCX·HWPX: zip 안 사진(ppt/media, word/media, BinData)을 줄이고 다시 압축
// - HWP(옛 한글 파일)·엑셀 등은 그대로 올린다.
// 줄어든 크기가 원본의 90%를 넘으면 원본을 그대로 쓴다.
import { shrinkPdf } from './pdfShrink';

export const SHRINK_MODES = [
  ['auto', '자동으로 줄이기', '1MB가 넘는 PDF·PPT·Word·한글(HWPX)은 올릴 때 자동으로 용량을 줄여요.'],
  ['ask', '올리는 사람이 고르기', '올리는 화면에 "용량 줄여서 올리기" 체크가 보이고, 기본은 켜져 있어요.'],
  ['off', '줄이지 않기', '원본 그대로 올려요.'],
];
export const DEFAULT_SHRINK_MODE = 'auto';
export const cleanShrinkMode = value => (SHRINK_MODES.some(([id]) => id === value) ? value : DEFAULT_SHRINK_MODE);

const MIN_FILE = 1024 * 1024;           // 1MB 미만은 그냥 올림
const MAX_SIDE = 1600;                   // 사진 긴 변 최대(px)
const QUALITY = 0.72;
const ZIP_MEDIA = /^(ppt\/media|word\/media|BinData|Contents\/BinData)\/[^/]+\.(jpe?g|png)$/i;

const extOf = name => (String(name).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
export const shrinkable = file => ['pdf', 'pptx', 'docx', 'hwpx'].includes(extOf(file?.name)) && file.size >= MIN_FILE;

/** JPEG 머리에서 색 채널 수(CMYK=4면 브라우저가 색을 틀리게 읽을 수 있어 건너뜀) */
function jpegComponents(bytes) {
  for (let i = 2; i + 9 < bytes.length;) {
    if (bytes[i] !== 0xff) return 0;
    const marker = bytes[i + 1], length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return bytes[i + 9];
    i += 2 + length;
  }
  return 0;
}

function canvasOf(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; return canvas;
}
async function toBlob(canvas, type, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('이미지를 저장하지 못했어요.'))), type, quality));
}
const fit = (width, height, keep) => {
  if (keep) return [width, height];
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
};

/** pdfShrink용: 사진 한 장을 JPEG로 다시 저장 */
export async function encodePdfImage({ kind, bytes, width, height, channels, keepSize }) {
  let source;
  if (kind === 'jpeg') {
    if (jpegComponents(bytes) !== 3 && jpegComponents(bytes) !== 1) return null;
    source = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  } else {
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let p = 0, q = 0; p < width * height; p++, q += channels) {
      const o = p * 4;
      if (channels === 3) { rgba[o] = bytes[q]; rgba[o + 1] = bytes[q + 1]; rgba[o + 2] = bytes[q + 2]; }
      else rgba[o] = rgba[o + 1] = rgba[o + 2] = bytes[q];
      rgba[o + 3] = 255;
    }
    source = await createImageBitmap(new ImageData(rgba, width, height));
  }
  const [w, h] = fit(width, height, keepSize);
  const canvas = canvasOf(w, h);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff'; context.fillRect(0, 0, w, h);
  context.drawImage(source, 0, 0, w, h);
  source.close?.();
  const blob = await toBlob(canvas, 'image/jpeg', QUALITY);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
}

/** zip(PPTX·DOCX·HWPX) 안 사진 하나 줄이기. 이름(확장자)은 그대로: JPEG는 JPEG로, PNG는 크기만 줄여 PNG로. */
async function shrinkZipImage(name, bytes) {
  const png = /\.png$/i.test(name);
  if (!png && jpegComponents(bytes) !== 3 && jpegComponents(bytes) !== 1) return null;
  const source = await createImageBitmap(new Blob([bytes], { type: png ? 'image/png' : 'image/jpeg' }));
  const [w, h] = fit(source.width, source.height, false);
  if (png && w === source.width) { source.close?.(); return null; } // PNG는 줄일 크기가 없으면 그대로
  const canvas = canvasOf(w, h);
  const context = canvas.getContext('2d');
  if (!png) { context.fillStyle = '#fff'; context.fillRect(0, 0, w, h); }
  context.drawImage(source, 0, 0, w, h);
  source.close?.();
  const blob = await toBlob(canvas, png ? 'image/png' : 'image/jpeg', QUALITY);
  return new Uint8Array(await blob.arrayBuffer());
}

async function shrinkZip(file) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  let images = 0;
  for (const name of Object.keys(zip.files)) {
    const entry = zip.files[name];
    if (entry.dir || !ZIP_MEDIA.test(name)) continue;
    const bytes = await entry.async('uint8array');
    if (bytes.length < 80 * 1024) continue;
    let smaller = null;
    try { smaller = await shrinkZipImage(name, bytes); } catch { smaller = null; }
    if (smaller && smaller.length < bytes.length * 0.85) { zip.file(name, smaller); images++; }
  }
  if (!images) return null;
  if (zip.files.mimetype) zip.file('mimetype', await zip.files.mimetype.async('uint8array'), { compression: 'STORE' });
  // mimetype(HWPX)은 맨 앞·무압축이어야 하므로 그대로 둔다
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 }, mimeType: file.type || 'application/octet-stream' });
  return { blob, images };
}

/**
 * 파일 하나 줄이기. 줄였으면 {file, before, after, images}, 아니면 null(원본 그대로 올리면 됨).
 * 실패해도 throw하지 않는다(업로드가 막히지 않게).
 */
export async function shrinkUpload(file) {
  if (!shrinkable(file)) return null;
  try {
    const ext = extOf(file.name);
    let blob = null, images = 0;
    if (ext === 'pdf') {
      const out = await shrinkPdf(new Uint8Array(await file.arrayBuffer()), encodePdfImage);
      if (out) { blob = new Blob([out.bytes], { type: 'application/pdf' }); images = out.images; }
    } else {
      const out = await shrinkZip(file);
      if (out) ({ blob, images } = out);
    }
    if (!blob || blob.size > file.size * 0.9) return null;
    return { file: new File([blob], file.name, { type: file.type || blob.type, lastModified: file.lastModified }), before: file.size, after: blob.size, images };
  } catch {
    return null;
  }
}

export const mb = bytes => (bytes / 1024 / 1024).toFixed(1) + 'MB';
