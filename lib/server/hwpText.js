// 한글(HWP·HWPX) 문서에서 본문 글자만 뽑는다. 사수래 AI가 PDF로 바꾸지 않은 한글 파일도 읽게 하려는 것.
//  - HWPX: zip 안의 Contents/section*.xml
//  - HWP 5.0: OLE(CFB) 안의 BodyText/Section* 레코드(대부분 압축). 문단 글자 레코드(HWPTAG_PARA_TEXT=67)만 읽는다.
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { inflateRawSync } from 'node:zlib';

const LIMIT = 400000;
const unescapeXml = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export async function hwpxText(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const sections = Object.keys(zip.files).filter(name => /^Contents\/section\d+\.xml$/i.test(name))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/i)[1]) - Number(b.match(/(\d+)\.xml$/i)[1]));
  const parts = [];
  for (const name of sections) {
    const xml = await zip.file(name).async('string');
    parts.push(unescapeXml(xml.replace(/<\/hp:p>/g, '\n').replace(/<hp:tab[^>]*\/>/g, '\t').replace(/<[^>]+>/g, '')));
  }
  return parts.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, LIMIT);
}

// 문단 글자 안의 조절 문자: 0~31 중 일부는 뒤에 7글자(14바이트)짜리 부가 정보가 붙는다.
const EXTENDED = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
function paraText(buffer) {
  let out = '';
  for (let i = 0; i + 1 < buffer.length; i += 2) {
    const code = buffer.readUInt16LE(i);
    if (code >= 32) { out += String.fromCharCode(code); continue; }
    if (code === 9) out += '\t';
    else if (code === 10 || code === 13) out += '\n';
    if (EXTENDED.has(code)) i += 14;
  }
  return out;
}

export function hwpText(bytes) {
  const file = XLSX.CFB.read(Buffer.from(bytes), { type: 'buffer' });
  const header = XLSX.CFB.find(file, 'FileHeader');
  if (!header?.content) throw new Error('HWP 문서가 아니에요.');
  const flags = Buffer.from(header.content).readUInt32LE(36);
  if (flags & 2) throw new Error('암호가 걸린 HWP라 읽을 수 없어요.');
  const compressed = !!(flags & 1);
  const sections = file.FullPaths.map((path, index) => ({ path, entry: file.FileIndex[index] }))
    .filter(item => /\/BodyText\/Section\d+$/i.test(item.path))
    .sort((a, b) => Number(a.path.match(/(\d+)$/)[1]) - Number(b.path.match(/(\d+)$/)[1]));
  const parts = [];
  for (const { entry } of sections) {
    let data = Buffer.from(entry.content || []);
    if (compressed) { try { data = inflateRawSync(data); } catch { continue; } }
    for (let pos = 0; pos + 4 <= data.length;) {
      const head = data.readUInt32LE(pos); pos += 4;
      const tag = head & 0x3ff;
      let size = head >>> 20;
      if (size === 0xfff) { if (pos + 4 > data.length) break; size = data.readUInt32LE(pos); pos += 4; }
      if (tag === 67) parts.push(paraText(data.subarray(pos, pos + size)));
      pos += size;
    }
  }
  const text = parts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) {
    const preview = XLSX.CFB.find(file, 'PrvText');
    if (preview?.content) return Buffer.from(preview.content).toString('utf16le').trim().slice(0, LIMIT);
  }
  return text.slice(0, LIMIT);
}

/** 확장자에 맞춰 글자를 뽑는다. 한글 파일이 아니면 null. */
export async function hangulText(ext, bytes) {
  if (ext === 'hwpx') return hwpxText(bytes);
  if (ext === 'hwp') return hwpText(bytes);
  return null;
}
