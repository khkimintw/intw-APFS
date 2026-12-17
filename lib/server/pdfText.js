// PDF 글자 층을 위치(x, y)와 함께 읽는 작은 파서. 외부 라이브러리 없이 node:zlib만 쓴다.
// 브라우저 '인쇄 → PDF 저장'(Chrome/Skia) 같은 일반 PDF를 대상으로 하며, 암호화·스캔 이미지 PDF는 읽지 못한다(빈 결과).
import { inflateSync } from 'node:zlib';

class Ref { constructor(num) { this.num = num; } }
class Name { constructor(name) { this.name = name; } }
const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([...'()<>[]{}/%'].map(c => c.charCodeAt(0)));

// --- 객체 문법 ---------------------------------------------------------------
function makeLexer(buf, start = 0, end = buf.length) {
  let pos = start;
  const skip = () => {
    while (pos < end) {
      const c = buf[pos];
      if (WS.has(c)) pos++;
      else if (c === 37) { while (pos < end && buf[pos] !== 10 && buf[pos] !== 13) pos++; }
      else break;
    }
  };
  const literal = () => {
    pos++; let depth = 1; const out = [];
    while (pos < end) {
      let c = buf[pos++];
      if (c === 92) {
        c = buf[pos++];
        const map = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };
        if (map[c] !== undefined) out.push(map[c]);
        else if (c >= 48 && c <= 55) {
          let n = c - 48;
          for (let i = 0; i < 2 && buf[pos] >= 48 && buf[pos] <= 55; i++) n = n * 8 + buf[pos++] - 48;
          out.push(n & 255);
        } else if (c === 13) { if (buf[pos] === 10) pos++; }
        else if (c !== 10) out.push(c);
      } else if (c === 40) { depth++; out.push(c); }
      else if (c === 41) { if (--depth === 0) break; out.push(c); }
      else out.push(c);
    }
    return Buffer.from(out);
  };
  const hex = () => {
    pos++; let digits = '';
    while (pos < end && buf[pos] !== 62) { const ch = String.fromCharCode(buf[pos++]); if (/[0-9a-fA-F]/.test(ch)) digits += ch; }
    pos++;
    if (digits.length % 2) digits += '0';
    return Buffer.from(digits, 'hex');
  };
  const word = () => { const s = pos; while (pos < end && !WS.has(buf[pos]) && !DELIM.has(buf[pos])) pos++; return buf.toString('latin1', s, pos); };
  // 하나의 토큰: {t:'v', v} 값 / {t:'op', v} 연산자 / {t:'[' | ']' | '<<' | '>>'}
  const token = () => {
    skip();
    if (pos >= end) return null;
    const c = buf[pos];
    if (c === 40) return { t: 'v', v: literal() };
    if (c === 60) { if (buf[pos + 1] === 60) { pos += 2; return { t: '<<' }; } return { t: 'v', v: hex() }; }
    if (c === 62 && buf[pos + 1] === 62) { pos += 2; return { t: '>>' }; }
    if (c === 91) { pos++; return { t: '[' }; }
    if (c === 93) { pos++; return { t: ']' }; }
    if (c === 123 || c === 125) { pos++; return { t: 'op', v: String.fromCharCode(c) }; }
    if (c === 47) { pos++; const s = pos; while (pos < end && !WS.has(buf[pos]) && !DELIM.has(buf[pos])) pos++; return { t: 'v', v: new Name(buf.toString('latin1', s, pos).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))) }; }
    const w = word();
    if (!w) { pos++; return token(); }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) return { t: 'v', v: Number(w) };
    if (w === 'true' || w === 'false') return { t: 'v', v: w === 'true' };
    if (w === 'null') return { t: 'v', v: null };
    return { t: 'op', v: w };
  };
  // 값 하나(배열·사전 포함). "n g R" 참조도 처리한다.
  const value = first => {
    const tok = first || token();
    if (!tok) return undefined;
    if (tok.t === '[') { const arr = []; for (;;) { const next = token(); if (!next || next.t === ']') return arr; arr.push(value(next)); } }
    if (tok.t === '<<') {
      const dict = {};
      for (;;) {
        const key = token();
        if (!key || key.t === '>>') return dict;
        if (key.t === 'v' && key.v instanceof Name) dict[key.v.name] = value();
      }
    }
    if (tok.t === 'v' && typeof tok.v === 'number' && Number.isInteger(tok.v)) {
      const save = pos;
      const a = token(), b = token();
      if (a?.t === 'v' && Number.isInteger(a.v) && b?.t === 'op' && b.v === 'R') return new Ref(tok.v);
      pos = save;
    }
    return tok.t === 'op' ? new Name('@' + tok.v) : tok.v;
  };
  return { token, value, get pos() { return pos; }, set pos(p) { pos = p; }, skip };
}

// --- 파일 구조 ---------------------------------------------------------------
function indexObjects(buf) {
  const text = buf.toString('latin1');
  const objects = new Map();
  for (const m of text.matchAll(/(?:^|[\s>])(\d+)\s+(\d+)\s+obj\b/g)) {
    const num = Number(m[1]);
    objects.set(num, { offset: m.index + m[0].length });
  }
  return { text, objects };
}

function loadDocument(buf) {
  const { text, objects } = indexObjects(buf);
  const cache = new Map();
  const readAt = num => {
    const entry = objects.get(num);
    if (!entry) return null;
    if (entry.inStream) return entry.value;
    const lex = makeLexer(buf, entry.offset);
    const head = lex.value();
    lex.skip();
    if (head && typeof head === 'object' && !Array.isArray(head) && text.startsWith('stream', lex.pos)) {
      let start = lex.pos + 6;
      if (buf[start] === 13) start++;
      if (buf[start] === 10) start++;
      let length = head.Length;
      if (length instanceof Ref) length = resolve(length);
      let end = typeof length === 'number' && text.startsWith('endstream', skipWs(start + length)) ? start + length : -1;
      if (end < 0) { end = text.indexOf('endstream', start); while (end > start && (buf[end - 1] === 10 || buf[end - 1] === 13)) end--; }
      return { dict: head, raw: buf.subarray(start, end) };
    }
    return head;
  };
  const skipWs = p => { while (p < buf.length && WS.has(buf[p])) p++; return p; };
  const resolve = value => {
    let guard = 0;
    while (value instanceof Ref && guard++ < 20) {
      if (!cache.has(value.num)) { cache.set(value.num, null); cache.set(value.num, readAt(value.num)); }
      value = cache.get(value.num);
    }
    return value;
  };
  // 압축된 객체 묶음(ObjStm) 안의 객체도 찾을 수 있게 한다.
  for (const [num] of [...objects]) {
    const obj = resolve(new Ref(num));
    if (obj?.dict?.Type instanceof Name && obj.dict.Type.name === 'ObjStm') {
      try {
        const data = streamData(obj, resolve);
        const n = obj.dict.N, first = obj.dict.First;
        const lex = makeLexer(data);
        const pairs = [];
        for (let i = 0; i < n; i++) pairs.push([lex.value(), lex.value()]);
        for (const [objNum, off] of pairs) {
          if (objects.has(objNum) && !objects.get(objNum).inStream) continue;
          const inner = makeLexer(data, first + off);
          objects.set(objNum, { inStream: true, value: inner.value() });
        }
      } catch { /* 읽을 수 없는 묶음은 건너뛴다 */ }
    }
  }
  const encrypted = /\/Encrypt\s/.test(text.slice(-4096)) || /\/Encrypt\s+\d+\s+\d+\s+R/.test(text);
  return { resolve, objects, text, encrypted };
}

function streamData(stream, resolve) {
  if (!stream?.raw) return Buffer.alloc(0);
  let filters = resolve(stream.dict.Filter);
  filters = Array.isArray(filters) ? filters.map(resolve) : filters ? [filters] : [];
  let data = stream.raw;
  for (const filter of filters) {
    const name = filter instanceof Name ? filter.name : '';
    if (name === 'FlateDecode' || name === 'Fl') {
      try { data = inflateSync(data); } catch { data = inflateSync(data, { finishFlush: 2 }); }
    } else return Buffer.alloc(0); // 그림용 필터 등은 글자 추출에 필요 없다
  }
  return data;
}

// --- 글꼴: 코드 → 유니코드, 글자 폭 --------------------------------------------
function parseCMap(data) {
  const map = new Map();
  let codeBytes = 1;
  const text = data.toString('latin1');
  const hexStr = h => Buffer.from(h.length % 2 ? h + '0' : h, 'hex');
  const uni = h => { const b = hexStr(h); let s = ''; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b.readUInt16BE(i)); return s; };
  const range = text.match(/begincodespacerange\s*<([0-9a-fA-F]+)>/);
  if (range) codeBytes = Math.max(1, range[1].length / 2);
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(parseInt(m[1], 16), uni(m[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]*)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(m[1], 16), hi = parseInt(m[2], 16);
      if (hi - lo > 65535) continue;
      if (m[4] !== undefined) {
        const base = hexStr(m[4]);
        for (let code = lo; code <= hi; code++) {
          const b = Buffer.from(base); const add = code - lo;
          if (b.length >= 2) b.writeUInt16BE((b.readUInt16BE(b.length - 2) + add) & 0xffff, b.length - 2);
          let s = ''; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b.readUInt16BE(i));
          map.set(code, s);
        }
      } else {
        const items = [...m[5].matchAll(/<([0-9a-fA-F]*)>/g)].map(x => uni(x[1]));
        items.forEach((s, i) => map.set(lo + i, s));
      }
    }
  }
  return { map, codeBytes };
}

function loadFont(doc, fontRef) {
  const { resolve } = doc;
  const font = resolve(fontRef) || {};
  const subtype = resolve(font.Subtype)?.name || '';
  const composite = subtype === 'Type0';
  let toUnicode = null;
  const tu = resolve(font.ToUnicode);
  if (tu?.raw) toUnicode = parseCMap(streamData(tu, resolve));
  const widths = new Map();
  let defaultWidth = composite ? 1000 : 500;
  let scale = 0.001;
  if (composite) {
    const desc = resolve((resolve(font.DescendantFonts) || [])[0]) || {};
    if (typeof resolve(desc.DW) === 'number') defaultWidth = resolve(desc.DW);
    const w = resolve(desc.W) || [];
    for (let i = 0; i < w.length;) {
      const first = resolve(w[i]); const next = resolve(w[i + 1]);
      if (Array.isArray(next)) { next.forEach((v, j) => widths.set(first + j, resolve(v))); i += 2; }
      else { const width = resolve(w[i + 2]); for (let c = first; c <= next; c++) widths.set(c, width); i += 3; }
    }
  } else {
    const firstChar = resolve(font.FirstChar) || 0;
    (resolve(font.Widths) || []).forEach((v, i) => widths.set(firstChar + i, resolve(v)));
    if (subtype === 'Type3') { const fm = resolve(font.FontMatrix); if (Array.isArray(fm)) scale = Math.abs(resolve(fm[0])) || 0.001; }
  }
  const codeBytes = composite ? 2 : 1;
  return {
    decode(bytes) {
      const glyphs = [];
      for (let i = 0; i + codeBytes <= bytes.length; i += codeBytes) {
        const code = codeBytes === 2 ? bytes.readUInt16BE(i) : bytes[i];
        let ch = toUnicode?.map.get(code);
        if (ch === undefined) ch = composite ? '' : String.fromCharCode(code);
        glyphs.push({ ch, width: (widths.get(code) ?? defaultWidth) * scale, space: !composite && code === 32 });
      }
      return glyphs;
    },
  };
}

// --- 페이지 내용 해석 ------------------------------------------------------------
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

function runContent(doc, data, resources, ctm, out, fontCache, depth = 0) {
  const { resolve } = doc;
  const lex = makeLexer(data);
  const fontsDict = resolve(resolve(resources)?.Font) || {};
  const xobjects = resolve(resolve(resources)?.XObject) || {};
  let gs = { ctm, charSpace: 0, wordSpace: 0, scale: 1, leading: 0, rise: 0, font: null, size: 0 };
  const stack = [];
  let tm = [1, 0, 0, 1, 0, 0], tlm = tm;
  let operands = [];
  let path = [], cursor = null;
  const point = (x, y) => [x * gs.ctm[0] + y * gs.ctm[2] + gs.ctm[4], x * gs.ctm[1] + y * gs.ctm[3] + gs.ctm[5]];
  // 표 테두리(가는 사각형·선)를 그림 영역으로 모은다. 행 경계를 찾는 데 쓴다.
  const paint = () => {
    for (const [p1, p2] of path) out.rects.push({ x: Math.min(p1[0], p2[0]), x2: Math.max(p1[0], p2[0]), y: Math.min(p1[1], p2[1]), y2: Math.max(p1[1], p2[1]) });
    path = [];
  };
  const fontOf = name => {
    const ref = fontsDict[name];
    if (!ref) return null;
    const key = ref instanceof Ref ? ref.num : name + depth;
    if (!fontCache.has(key)) fontCache.set(key, loadFont(doc, ref));
    return fontCache.get(key);
  };
  const show = bytes => {
    if (!gs.font || !(bytes instanceof Buffer)) return;
    const glyphs = gs.font.decode(bytes);
    const trm = mul([gs.size * gs.scale, 0, 0, gs.size, 0, gs.rise], mul(tm, gs.ctm));
    let str = '', advance = 0;
    for (const g of glyphs) {
      str += g.ch;
      advance += (g.width * gs.size + gs.charSpace + (g.space ? gs.wordSpace : 0)) * gs.scale;
    }
    const start = trm;
    tm = mul([1, 0, 0, 1, advance, 0], tm);
    const endM = mul([1, 0, 0, 1, 0, 0], mul(tm, gs.ctm));
    const fontSize = Math.hypot(start[2], start[3]);
    if (str) out.items.push({ str, x: start[4], y: start[5], x2: endM[4], size: fontSize });
  };
  for (;;) {
    const tok = lex.token();
    if (!tok) break;
    if (tok.t !== 'op') { operands.push(lex.value(tok)); continue; }
    const op = tok.v, a = operands;
    switch (op) {
      case 'q': stack.push({ ...gs }); break;
      case 'Q': if (stack.length) gs = stack.pop(); break;
      case 'cm': if (a.length >= 6) gs.ctm = mul(a.slice(-6), gs.ctm); break;
      case 'BT': tm = tlm = [1, 0, 0, 1, 0, 0]; break;
      case 'Tf': gs.font = a[0] instanceof Name ? fontOf(a[0].name) : null; gs.size = a[1] || 0; break;
      case 'Tc': gs.charSpace = a[0] || 0; break;
      case 'Tw': gs.wordSpace = a[0] || 0; break;
      case 'Tz': gs.scale = (a[0] ?? 100) / 100; break;
      case 'TL': gs.leading = a[0] || 0; break;
      case 'Ts': gs.rise = a[0] || 0; break;
      case 'Td': tlm = mul([1, 0, 0, 1, a[0] || 0, a[1] || 0], tlm); tm = tlm; break;
      case 'TD': gs.leading = -(a[1] || 0); tlm = mul([1, 0, 0, 1, a[0] || 0, a[1] || 0], tlm); tm = tlm; break;
      case 'Tm': if (a.length >= 6) { tlm = a.slice(-6); tm = tlm; } break;
      case 'T*': tlm = mul([1, 0, 0, 1, 0, -gs.leading], tlm); tm = tlm; break;
      case 'Tj': show(a[0]); break;
      case "'": tlm = mul([1, 0, 0, 1, 0, -gs.leading], tlm); tm = tlm; show(a[0]); break;
      case '"': gs.wordSpace = a[0] || 0; gs.charSpace = a[1] || 0; tlm = mul([1, 0, 0, 1, 0, -gs.leading], tlm); tm = tlm; show(a[2]); break;
      case 'TJ': {
        // 한 TJ는 한 덩어리로 본다(글자 사이 간격 숫자는 위치만 옮김).
        const parts = Array.isArray(a[0]) ? a[0] : [];
        const before = out.items.length;
        for (const part of parts) {
          if (typeof part === 'number') tm = mul([1, 0, 0, 1, -part / 1000 * gs.size * gs.scale, 0], tm);
          else show(part);
        }
        if (out.items.length - before > 1) {
          const merged = out.items.splice(before);
          out.items.push({ ...merged[0], str: merged.map(m => m.str).join(''), x2: merged.at(-1).x2 });
        }
        break;
      }
      case 're': if (a.length >= 4) path.push([point(a[0], a[1]), point(a[0] + a[2], a[1] + a[3])]); break;
      case 'm': cursor = point(a[0] || 0, a[1] || 0); break;
      case 'l': { const next = point(a[0] || 0, a[1] || 0); if (cursor) path.push([cursor, next]); cursor = next; break; }
      case 'f': case 'F': case 'f*': case 'S': case 's': case 'B': case 'B*': case 'b': case 'b*': paint(); break;
      case 'n': path = []; break;
      case 'Do': {
        const xo = resolve(xobjects[a[0]?.name]);
        if (depth < 8 && xo?.dict && resolve(xo.dict.Subtype)?.name === 'Form') {
          const matrix = resolve(xo.dict.Matrix);
          const inner = Array.isArray(matrix) ? mul(matrix.map(resolve), gs.ctm) : gs.ctm;
          runContent(doc, streamData(xo, resolve), xo.dict.Resources || resources, inner, out, fontCache, depth + 1);
        }
        break;
      }
      case 'BI': {
        // 인라인 그림은 EI까지 건너뛴다.
        const text = data.toString('latin1');
        const idx = text.indexOf('EI', lex.pos);
        lex.pos = idx < 0 ? data.length : idx + 2;
        break;
      }
      default: break;
    }
    operands = [];
  }
}

/**
 * PDF 바이트 → 쪽별 글자 조각. 좌표는 PDF 기준(왼쪽 아래 원점)을 위쪽 원점으로 뒤집어 돌려준다.
 * @returns {{pages: {width:number,height:number,items:{str:string,x:number,y:number,x2:number,size:number}[],rects:{x:number,x2:number,y:number,y2:number}[]}[], encrypted:boolean}}
 */
export function extractPdfText(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const doc = loadDocument(buf);
  if (doc.encrypted) return { pages: [], encrypted: true };
  const { resolve } = doc;
  const trailerRoot = [...doc.text.matchAll(/\/Root\s+(\d+)\s+\d+\s+R/g)].at(-1);
  let catalog = trailerRoot ? resolve(new Ref(Number(trailerRoot[1]))) : null;
  if (!catalog?.Pages) for (const [num] of doc.objects) { const o = resolve(new Ref(num)); if (o?.Type instanceof Name && o.Type.name === 'Catalog') { catalog = o; break; } }
  const pages = [];
  const fontCache = new Map();
  const walk = (node, inherited, seen = new Set()) => {
    node = resolve(node);
    if (!node || seen.has(node)) return;
    seen.add(node);
    const attrs = { resources: node.Resources ?? inherited.resources, box: node.MediaBox ?? inherited.box };
    const kids = resolve(node.Kids);
    if (Array.isArray(kids)) { for (const kid of kids) walk(kid, attrs, seen); return; }
    const box = (resolve(attrs.box) || [0, 0, 612, 792]).map(resolve);
    const height = box[3] - box[1], width = box[2] - box[0];
    let contents = resolve(node.Contents);
    contents = Array.isArray(contents) ? contents.map(resolve) : contents ? [contents] : [];
    const data = Buffer.concat(contents.flatMap(c => [streamData(c, resolve), Buffer.from('\n')]));
    const out = { items: [], rects: [] };
    try { runContent(doc, data, attrs.resources, [1, 0, 0, 1, -box[0], -box[1]], out, fontCache); } catch { /* 일부만 읽혀도 쓴다 */ }
    pages.push({
      width, height,
      items: out.items.map(item => ({ ...item, y: height - item.y })),
      rects: out.rects.map(r => ({ x: r.x, x2: r.x2, y: height - r.y2, y2: height - r.y })),
    });
  };
  if (catalog?.Pages) walk(catalog.Pages, {});
  return { pages, encrypted: false };
}
