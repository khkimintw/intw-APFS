// PDF 용량 줄이기: 글자·도형은 그대로 두고, 안에 든 사진(이미지)만 작게 다시 저장한다.
// - JPEG(DCTDecode) 사진, 압축만 된 RGB/흑백 사진(FlateDecode, 8bit)을 골라 encode()로 다시 만든다(브라우저에서는 canvas).
// - 바뀐 사진만 바꿔 끼우고 나머지 바이트는 그대로 둔 뒤, 맨 끝에 새 목차(xref stream)를 붙인다.
// - 암호 걸린 PDF, 구조를 읽지 못한 PDF, 줄어들지 않은 경우는 null(원본 그대로 올림).
import { unzlibSync, zlibSync } from 'fflate';

const latin1 = bytes => { let out = ''; for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return out; };
const asBytes = text => { const out = new Uint8Array(text.length); for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff; return out; };

/** 딕셔너리 '<< … >>' 끝 위치(중첩 허용). start는 '<<' 위치. */
function dictEnd(s, start) {
  let depth = 0;
  for (let i = start; i < s.length - 1; i++) {
    const c = s[i];
    if (c === '(') { let esc = false, level = 0; for (; i < s.length; i++) { const ch = s[i]; if (esc) { esc = false; continue; } if (ch === '\\') esc = true; else if (ch === '(') level++; else if (ch === ')') { level--; if (!level) break; } } continue; }
    if (c === '<' && s[i + 1] === '<') { depth++; i++; continue; }
    if (c === '>' && s[i + 1] === '>') { depth--; i++; if (!depth) return i + 1; }
  }
  return -1;
}
const numberIn = (dict, key) => { const m = new RegExp('/' + key + '\\s+(\\d+)(?!\\s+\\d+\\s+R)').exec(dict); return m ? Number(m[1]) : null; };

/** PNG 예측(Predictor 10~15) 풀기 */
function unpredict(data, width, channels) {
  const row = width * channels, out = new Uint8Array(row * Math.floor(data.length / (row + 1)));
  let prev = new Uint8Array(row);
  for (let r = 0, src = 0; src + row + 1 <= data.length; r++) {
    const type = data[src++], cur = out.subarray(r * row, (r + 1) * row);
    for (let i = 0; i < row; i++) {
      const left = i >= channels ? cur[i - channels] : 0, up = prev[i], ul = i >= channels ? prev[i - channels] : 0, x = data[src + i];
      if (type === 0) cur[i] = x; else if (type === 1) cur[i] = x + left; else if (type === 2) cur[i] = x + up;
      else if (type === 3) cur[i] = x + ((left + up) >> 1);
      else { const p = left + up - ul, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - ul); cur[i] = x + (pa <= pb && pa <= pc ? left : pb <= pc ? up : ul); }
    }
    src += row; prev = cur;
  }
  return out;
}

/**
 * @param {Uint8Array} input PDF 바이트
 * @param {(image:{kind:'jpeg'|'raw', bytes:Uint8Array, width:number, height:number, channels:number, keepSize:boolean}) => Promise<{bytes:Uint8Array,width:number,height:number}|null>} encode
 * @param {{minImageBytes?:number}} [options]
 * @returns {Promise<{bytes:Uint8Array, images:number}|null>}
 */
export async function shrinkPdf(input, encode, { minImageBytes = 60 * 1024 } = {}) {
  const s = latin1(input);
  if (!s.startsWith('%PDF-')) return null;
  const lastStart = s.lastIndexOf('startxref');
  const startxref = Number(/startxref\s+(\d+)/.exec(s.slice(lastStart))?.[1]);
  if (!Number.isFinite(startxref)) return null;
  const trailerAt = s.slice(startxref, startxref + 8).startsWith('xref') ? s.indexOf('trailer', startxref) : startxref;
  const trailerDictStart = s.indexOf('<<', trailerAt);
  const trailer = s.slice(trailerDictStart, dictEnd(s, trailerDictStart));
  if (!trailer || /\/Encrypt\b/.test(trailer)) return null;
  const root = /\/Root\s+(\d+\s+\d+\s+R)/.exec(trailer)?.[1];
  if (!root) return null;
  const info = /\/Info\s+(\d+\s+\d+\s+R)/.exec(trailer)?.[1];
  const id = /\/ID\s*(\[[^\]]*\])/.exec(trailer)?.[1];

  // 1) 위쪽부터 객체를 훑는다(스트림 안의 바이너리는 건너뜀)
  const objects = []; // {num, gen, start, end, dictStart, dictEnd, dataStart, dataEnd}
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index;
    if (start > 0 && !/[\s>]/.test(s[start - 1])) continue;
    const obj = { num: Number(m[1]), gen: Number(m[2]), start };
    let cursor = re.lastIndex;
    while (/\s/.test(s[cursor])) cursor++;
    if (s.startsWith('<<', cursor)) {
      obj.dictStart = cursor; obj.dictEnd = dictEnd(s, cursor);
      if (obj.dictEnd < 0) return null;
      let after = obj.dictEnd;
      while (/\s/.test(s[after]) && after - obj.dictEnd < 4) after++;
      if (s.startsWith('stream', after)) {
        let data = after + 6;
        if (s[data] === '\r') data++;
        if (s[data] === '\n') data++;
        const dict = s.slice(obj.dictStart, obj.dictEnd);
        let length = numberIn(dict, 'Length');
        if (length === null) {
          const ref = /\/Length\s+(\d+)\s+(\d+)\s+R/.exec(dict);
          if (ref) length = Number(new RegExp('(?:^|\\s)' + ref[1] + '\\s+' + ref[2] + '\\s+obj\\s*(\\d+)\\s*endobj').exec(s)?.[1]);
        }
        const endsAt = at => { let k = at; while (k < s.length && /\s/.test(s[k]) && k - at < 4) k++; return s.startsWith('endstream', k); };
        if (!Number.isFinite(length) || !endsAt(data + length)) {
          const found = s.indexOf('endstream', data);
          if (found < 0) return null;
          length = found - data;
          while (length > 0 && (s[data + length - 1] === '\n' || s[data + length - 1] === '\r')) length--;
        }
        obj.dataStart = data; obj.dataEnd = data + length;
        cursor = data + length;
      }
    }
    const end = s.indexOf('endobj', cursor);
    if (end < 0) return null;
    obj.end = end + 6;
    re.lastIndex = obj.end;
    objects.push(obj);
  }
  if (!objects.length) return null;

  // 2) 사진 다시 저장. 다른 사진의 투명 마스크(SMask/Mask)로 쓰이는 사진은 흑백·크기가 맞아야 하므로 건드리지 않는다.
  const masks = new Set();
  for (const hit of s.matchAll(/\/(?:SMask|Mask)\s+(\d+)\s+\d+\s+R/g)) masks.add(Number(hit[1]));
  const replaced = new Map(); // obj index → {dict, data}
  for (const [index, obj] of objects.entries()) {
    if (obj.dataStart === undefined || masks.has(obj.num)) continue;
    const dict = s.slice(obj.dictStart, obj.dictEnd);
    if (/\/Matte\b/.test(dict)) continue;
    const keepSize = /\/(?:SMask|Mask)\s+\d+\s+\d+\s+R/.test(dict); // 마스크와 크기가 같아야 하는 경우
    if (!/\/Subtype\s*\/Image\b/.test(dict) || /\/ImageMask\s+true/.test(dict) || /\/Decode\s*\[/.test(dict)) continue;
    const size = obj.dataEnd - obj.dataStart;
    if (size < minImageBytes) continue;
    const width = numberIn(dict, 'Width'), height = numberIn(dict, 'Height');
    if (!width || !height) continue;
    const filter = /\/Filter\s*(\/\w+|\[\s*\/\w+\s*\])/.exec(dict)?.[1]?.replace(/[[\]\s]/g, '');
    const data = input.subarray(obj.dataStart, obj.dataEnd);
    let image;
    if (filter === '/DCTDecode') image = { kind: 'jpeg', bytes: data, width, height, channels: 3, keepSize };
    else if (filter === '/FlateDecode') {
      const space = /\/ColorSpace\s*\/(DeviceRGB|DeviceGray)\b/.exec(dict)?.[1];
      if (!space || numberIn(dict, 'BitsPerComponent') !== 8) continue;
      const channels = space === 'DeviceRGB' ? 3 : 1;
      let raw;
      try { raw = unzlibSync(data); } catch { continue; }
      const predictor = numberIn(dict, 'Predictor');
      if (predictor && predictor >= 10) raw = unpredict(raw, width, channels);
      else if (predictor && predictor !== 1) continue;
      if (raw.length < width * height * channels) continue;
      image = { kind: 'raw', bytes: raw, width, height, channels, keepSize };
    } else continue;
    let out;
    try { out = await encode(image); } catch { out = null; }
    if (!out?.bytes?.length || out.bytes.length >= size * 0.85 || (keepSize && (out.width !== width || out.height !== height))) continue;
    let next = dict.replace(/\/Filter\s*(\/\w+|\[[^\]]*\])/, '/Filter /DCTDecode').replace(/\/DecodeParms\s*<<[^>]*>>/, '').replace(/\/DecodeParms\s*\[[^\]]*\]/, '')
      .replace(/\/Width\s+\d+/, '/Width ' + out.width).replace(/\/Height\s+\d+/, '/Height ' + out.height)
      .replace(/\/ColorSpace\s*(\/\w+|\[[^\]]*\]|\d+\s+\d+\s+R)/, '/ColorSpace /DeviceRGB').replace(/\/BitsPerComponent\s+\d+/, '/BitsPerComponent 8')
      .replace(/\/Length\s+\d+(\s+\d+\s+R)?/, '/Length ' + out.bytes.length);
    if (!/\/Length\s/.test(next)) next = next.replace(/>>\s*$/, ' /Length ' + out.bytes.length + ' >>');
    replaced.set(index, { dict: next, data: out.bytes });
  }
  if (!replaced.size) return null;

  // 3) 바이트 다시 잇기(바뀐 객체만 교체) + 새 위치 기록
  const parts = [];
  const offsets = new Map(); // num → {offset} (나중 것이 이김)
  let pos = 0, written = 0;
  const push = bytes => { parts.push(bytes); written += bytes.length; };
  for (const [index, obj] of objects.entries()) {
    push(input.subarray(pos, obj.start));
    offsets.set(obj.num, { offset: written, gen: obj.gen });
    const change = replaced.get(index);
    if (change) {
      push(asBytes(s.slice(obj.start, obj.dictStart) + change.dict + '\nstream\n'));
      push(change.data);
      push(asBytes('\nendstream\nendobj'));
    } else push(input.subarray(obj.start, obj.end));
    pos = obj.end;
  }
  push(input.subarray(pos));

  // 4) 객체 묶음(ObjStm) 안 객체
  const packed = new Map(); // num → {stream, index}
  for (const obj of objects) {
    if (obj.dataStart === undefined) continue;
    const dict = s.slice(obj.dictStart, obj.dictEnd);
    if (!/\/Type\s*\/ObjStm\b/.test(dict)) continue;
    let body;
    try { body = /\/FlateDecode/.test(dict) ? unzlibSync(input.subarray(obj.dataStart, obj.dataEnd)) : input.subarray(obj.dataStart, obj.dataEnd); } catch { return null; }
    const first = numberIn(dict, 'First'), count = numberIn(dict, 'N');
    if (first === null || count === null) return null;
    const head = latin1(body.subarray(0, first)).trim().split(/\s+/).map(Number);
    for (let k = 0; k < count; k++) if (!offsets.has(head[2 * k])) packed.set(head[2 * k], { stream: obj.num, index: k });
  }

  // 5) 새 목차(xref stream)
  const maxNum = Math.max(...offsets.keys(), ...packed.keys());
  const xrefNum = maxNum + 1, size = xrefNum + 1;
  const xrefOffset = written + 1;
  const table = new Uint8Array(size * 7);
  const put = (row, type, a, b) => { const o = row * 7; table[o] = type; table[o + 1] = (a >>> 24) & 255; table[o + 2] = (a >>> 16) & 255; table[o + 3] = (a >>> 8) & 255; table[o + 4] = a & 255; table[o + 5] = (b >>> 8) & 255; table[o + 6] = b & 255; };
  put(0, 0, 0, 65535);
  for (let n = 1; n < size; n++) {
    if (n === xrefNum) put(n, 1, xrefOffset, 0);
    else if (offsets.has(n)) put(n, 1, offsets.get(n).offset, offsets.get(n).gen);
    else if (packed.has(n)) put(n, 2, packed.get(n).stream, packed.get(n).index);
    else put(n, 0, 0, 0);
  }
  const zipped = zlibSync(table, { level: 9 });
  push(asBytes(`\n${xrefNum} 0 obj\n<< /Type /XRef /Size ${size} /W [1 4 2] /Root ${root}${info ? ' /Info ' + info : ''}${id ? ' /ID ' + id : ''} /Filter /FlateDecode /Length ${zipped.length} >>\nstream\n`));
  push(zipped);
  push(asBytes(`\nendstream\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`));

  const output = new Uint8Array(written);
  let at = 0;
  for (const part of parts) { output.set(part, at); at += part.length; }
  // xref stream은 PDF 1.5부터: 머리글 버전이 낮으면 같은 길이로 올린다
  if (output[5] === 0x31 && output[6] === 0x2e && output[7] < 0x35) output[7] = 0x35;
  // 6) 확인: 목차가 가리키는 자리마다 'N G obj'가 있어야 한다
  const check = latin1(output);
  for (const [num, { offset }] of offsets) if (!new RegExp('^' + num + '\\s+\\d+\\s+obj').test(check.slice(offset, offset + 24))) return null;
  if (!check.slice(xrefOffset, xrefOffset + 20).startsWith(xrefNum + ' 0 obj')) return null;
  return { bytes: output, images: replaced.size };
}
