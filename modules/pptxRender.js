// 브라우저에서 PPTX를 가볍게 HTML로 그려 미리보기·썸네일을 만든다(서버·LibreOffice 없이).
// 완벽한 PowerPoint 재현이 목적이 아니라 "어떤 모양으로 나왔는지" 확인용이다.
// 지원: 도형(사각형·둥근 사각형·타원·삼각형·선), 단색·그라데이션 채우기, 테두리, 글자(크기·굵게·색·정렬·세로 맞춤),
//       그림, 표(열 너비·행 높이·칸 채우기·테두리·병합), 그룹, 슬라이드/레이아웃/마스터 배경.
// 모르는 요소는 건너뛰고, 도형 하나가 잘못돼도 전체가 실패하지 않는다.

const NS = {
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
};
const FONT_FALLBACK = "'Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif";
const BASE_WIDTH = 1280; // 그릴 때 기준 너비(px). 미리보기는 이걸 CSS로 줄여 보여 준다.

const kids = (node, ns, tag) => (node ? [...node.childNodes].filter(n => n.nodeType === 1 && n.namespaceURI === ns && (!tag || n.localName === tag)) : []);
const kid = (node, ns, tag) => kids(node, ns, tag)[0] || null;
const all = (node, ns, tag) => (node ? [...node.getElementsByTagNameNS(ns, tag)] : []);
const num = (value, fallback = 0) => { const n = Number(value); return Number.isFinite(n) ? n : fallback; };
const esc = text => String(text ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

function resolvePath(base, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const piece of target.split('/')) { if (piece === '..') parts.pop(); else if (piece !== '.') parts.push(piece); }
  return parts.join('/');
}
const relsPath = path => path.replace(/([^/]+)$/, '_rels/$1.rels');

// ---- 색 ----
const PRESET = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080', grey: '808080' };
function hexToRgb(hex) { const n = parseInt(hex, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb([h, s, l]) {
  if (!s) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = t => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** 색 요소(srgbClr·schemeClr·sysClr·prstClr)와 lumMod/lumOff/tint/shade/alpha → CSS 색 */
function colorOf(node, ctx) {
  if (!node) return null;
  let hex = null;
  if (node.localName === 'srgbClr') hex = node.getAttribute('val');
  else if (node.localName === 'sysClr') hex = node.getAttribute('lastClr') || (node.getAttribute('val') === 'window' ? 'FFFFFF' : '000000');
  else if (node.localName === 'prstClr') hex = PRESET[node.getAttribute('val')] || '000000';
  else if (node.localName === 'schemeClr') {
    let key = node.getAttribute('val');
    if (key === 'phClr') return ctx.phColor || null;
    key = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' }[key] || key;
    hex = ctx.theme.colors[key] || '000000';
  } else return null;
  if (!/^[0-9a-f]{6}$/i.test(hex || '')) return null;
  let rgb = hexToRgb(hex), alpha = 1;
  for (const mod of kids(node, NS.a)) {
    const v = num(mod.getAttribute('val')) / 100000;
    if (mod.localName === 'alpha') alpha = v;
    else if (mod.localName === 'lumMod' || mod.localName === 'lumOff') { const hsl = rgbToHsl(rgb); hsl[2] = mod.localName === 'lumMod' ? hsl[2] * v : Math.min(1, hsl[2] + v); rgb = hslToRgb(hsl); }
    else if (mod.localName === 'tint') rgb = rgb.map(c => c + (255 - c) * (1 - v));
    else if (mod.localName === 'shade') rgb = rgb.map(c => c * v);
  }
  const [r, g, b] = rgb.map(c => Math.round(Math.max(0, Math.min(255, c))));
  return alpha < 1 ? `rgba(${r},${g},${b},${alpha.toFixed(3)})` : `rgb(${r},${g},${b})`;
}
const firstColor = (node, ctx) => colorOf(kids(node, NS.a).find(n => /Clr$/.test(n.localName)), ctx);

/** spPr/tcPr/bgPr 안의 채우기 → CSS background 값. undefined = 지정 없음, 'none' = 채우지 않음 */
function fillOf(props, ctx) {
  if (!props) return undefined;
  if (kid(props, NS.a, 'noFill')) return 'none';
  const solid = kid(props, NS.a, 'solidFill');
  if (solid) return firstColor(solid, ctx) || undefined;
  const grad = kid(props, NS.a, 'gradFill');
  if (grad) {
    const stops = all(grad, NS.a, 'gs').map(gs => ({ pos: num(gs.getAttribute('pos')) / 1000, color: firstColor(gs, ctx) })).filter(s => s.color).sort((a, b) => a.pos - b.pos);
    if (!stops.length) return undefined;
    if (stops.length === 1) return stops[0].color;
    const lin = kid(grad, NS.a, 'lin');
    const path = kid(grad, NS.a, 'path');
    const list = stops.map(s => `${s.color} ${s.pos.toFixed(1)}%`).join(',');
    if (path) return `radial-gradient(circle, ${list})`;
    const angle = lin ? num(lin.getAttribute('ang')) / 60000 : 0;
    return `linear-gradient(${(angle + 90) % 360}deg, ${list})`;
  }
  const patt = kid(props, NS.a, 'pattFill');
  if (patt) return firstColor(kid(patt, NS.a, 'fgClr'), ctx) || undefined;
  const blip = kid(props, NS.a, 'blipFill');
  if (blip) { const url = blipUrl(blip, ctx); return url ? `center / cover no-repeat url("${url}")` : undefined; }
  return undefined;
}
function blipUrl(blipFill, ctx) {
  const blip = kid(blipFill, NS.a, 'blip');
  const id = blip?.getAttributeNS(NS.r, 'embed');
  return id ? ctx.media(ctx.rels[id]) : null;
}

/** a:ln → {width(px), color, dash} 또는 null */
function lineOf(ln, ctx) {
  if (!ln || kid(ln, NS.a, 'noFill')) return null;
  const solid = kid(ln, NS.a, 'solidFill') || kid(ln, NS.a, 'gradFill');
  const color = solid ? (solid.localName === 'gradFill' ? firstColor(all(solid, NS.a, 'gs')[0], ctx) : firstColor(solid, ctx)) : null;
  if (!color) return null;
  const width = Math.max(0.6, num(ln.getAttribute('w'), 12700) * ctx.scale);
  const dash = kid(ln, NS.a, 'prstDash')?.getAttribute('val');
  return { width, color, dash: dash && dash !== 'solid' ? (/dot/i.test(dash) ? 'dotted' : 'dashed') : 'solid' };
}

// ---- 테마 ----
function parseTheme(xml) {
  const colors = {};
  const scheme = all(xml, NS.a, 'clrScheme')[0];
  for (const node of kids(scheme, NS.a)) {
    const c = kids(node, NS.a)[0];
    if (c) colors[node.localName] = c.localName === 'sysClr' ? (c.getAttribute('lastClr') || '000000') : c.getAttribute('val');
  }
  const font = (tag) => { const f = all(xml, NS.a, tag)[0]; return { latin: kid(f, NS.a, 'latin')?.getAttribute('typeface') || '', ea: kid(f, NS.a, 'ea')?.getAttribute('typeface') || '' }; };
  return { colors, major: font('majorFont'), minor: font('minorFont') };
}

// ---- 글자 ----
function fontFamily(rPr, ctx) {
  const pick = tag => kid(rPr, NS.a, tag)?.getAttribute('typeface') || '';
  let names = [pick('ea'), pick('latin')].filter(Boolean).map(name => name === '+mn-ea' ? ctx.theme.minor.ea : name === '+mn-lt' ? ctx.theme.minor.latin
    : name === '+mj-ea' ? ctx.theme.major.ea : name === '+mj-lt' ? ctx.theme.major.latin : name).filter(Boolean);
  if (!names.length) names = [ctx.theme.minor.ea, ctx.theme.minor.latin].filter(Boolean);
  return [...new Set(names)].map(name => `'${name.replace(/'/g, '')}'`).join(',') + ',' + FONT_FALLBACK;
}

/** 문단 기본 글자 속성(위에서부터 내려온 것) + 이 run의 rPr → CSS */
function runStyle(rPrs, ctx, scaleFont = 1) {
  let size = 18, bold = false, italic = false, underline = false, color = null, family = null, strike = false;
  for (const rPr of rPrs) {
    if (!rPr) continue;
    if (rPr.hasAttribute('sz')) size = num(rPr.getAttribute('sz')) / 100;
    if (rPr.hasAttribute('b')) bold = rPr.getAttribute('b') === '1' || rPr.getAttribute('b') === 'true';
    if (rPr.hasAttribute('i')) italic = rPr.getAttribute('i') === '1' || rPr.getAttribute('i') === 'true';
    if (rPr.hasAttribute('u')) underline = rPr.getAttribute('u') !== 'none';
    if (rPr.hasAttribute('strike')) strike = rPr.getAttribute('strike') !== 'noStrike';
    const fill = kid(rPr, NS.a, 'solidFill');
    if (fill) color = firstColor(fill, ctx) || color;
    if (kid(rPr, NS.a, 'latin') || kid(rPr, NS.a, 'ea')) family = fontFamily(rPr, ctx);
  }
  const px = size * scaleFont * ctx.ptPx;
  return {
    size: px,
    css: `font-size:${px.toFixed(2)}px;${bold ? 'font-weight:700;' : ''}${italic ? 'font-style:italic;' : ''}${underline || strike ? `text-decoration:${underline ? 'underline' : ''} ${strike ? 'line-through' : ''};` : ''}color:${color || ctx.textColor || '#000'};font-family:${family || fontFamily(null, ctx)};`,
  };
}

/** a:lstStyle·마스터 txStyles의 lvlNpPr에서 문단 수준 기본값 찾기 */
const levelProps = (list, level) => kid(list, NS.a, `lvl${level + 1}pPr`);

function renderText(txBody, ctx, { inherited = [] } = {}) {
  if (!txBody) return '';
  const bodyPr = kid(txBody, NS.a, 'bodyPr');
  const autofit = kid(bodyPr, NS.a, 'normAutofit');
  const fontScale = autofit ? num(autofit.getAttribute('fontScale'), 100000) / 100000 : 1;
  const spacingCut = autofit ? num(autofit.getAttribute('lnSpcReduction'), 0) / 100000 : 0;
  const lstStyle = kid(txBody, NS.a, 'lstStyle');
  let html = '';
  for (const p of kids(txBody, NS.a, 'p')) {
    const pPr = kid(p, NS.a, 'pPr');
    const level = num(pPr?.getAttribute('lvl'), 0);
    const chain = [...inherited.map(list => levelProps(list, level)), levelProps(lstStyle, level), pPr].filter(Boolean);
    const algn = chain.map(n => n.getAttribute('algn')).filter(Boolean).at(-1) || 'l';
    const align = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }[algn] || 'left';
    const defaults = chain.map(n => kid(n, NS.a, 'defRPr'));
    const lnPct = chain.map(n => kid(kid(n, NS.a, 'lnSpc'), NS.a, 'spcPct')?.getAttribute('val')).filter(Boolean).at(-1);
    const lnPts = chain.map(n => kid(kid(n, NS.a, 'lnSpc'), NS.a, 'spcPts')?.getAttribute('val')).filter(Boolean).at(-1);
    const before = chain.map(n => kid(kid(n, NS.a, 'spcBef'), NS.a, 'spcPts')?.getAttribute('val')).filter(Boolean).at(-1);
    const after = chain.map(n => kid(kid(n, NS.a, 'spcAft'), NS.a, 'spcPts')?.getAttribute('val')).filter(Boolean).at(-1);
    const marL = num(chain.map(n => n.getAttribute('marL')).filter(Boolean).at(-1), 0) * ctx.scale;
    const indent = num(chain.map(n => n.getAttribute('indent')).filter(Boolean).at(-1), 0) * ctx.scale;
    const bullet = chain.map(n => kid(n, NS.a, 'buChar')?.getAttribute('char') || (kid(n, NS.a, 'buNone') ? '' : null)).filter(v => v !== null).at(-1) || '';
    let runs = '', maxSize = 0;
    for (const node of kids(p, NS.a)) {
      if (node.localName === 'r' || node.localName === 'fld') {
        const style = runStyle([...defaults, kid(node, NS.a, 'rPr')], ctx, fontScale);
        maxSize = Math.max(maxSize, style.size);
        runs += `<span style="${style.css}">${esc(kid(node, NS.a, 't')?.textContent || '')}</span>`;
      } else if (node.localName === 'br') runs += '<br>';
    }
    const end = runStyle([...defaults, kid(p, NS.a, 'endParaRPr')], ctx, fontScale);
    if (!maxSize) maxSize = end.size;
    const lineHeight = lnPts ? `${(num(lnPts) / 100) * ctx.ptPx}px` : `${((lnPct ? num(lnPct) / 100000 : 1) * (1 - spacingCut) * 1.2).toFixed(3)}`;
    const bulletHtml = bullet && runs ? `<span style="${end.css}">${esc(bullet)}&nbsp;</span>` : '';
    html += `<p style="margin:0;padding:${before ? (num(before) / 100) * ctx.ptPx : 0}px 0 ${after ? (num(after) / 100) * ctx.ptPx : 0}px ${Math.max(0, marL)}px;text-indent:${indent}px;text-align:${align};line-height:${lineHeight};${runs ? '' : `font-size:${end.size.toFixed(2)}px;`}">${bulletHtml}${runs || '&nbsp;'}</p>`;
  }
  return html;
}

function textBoxStyle(bodyPr, ctx) {
  const ins = (attr, def) => num(bodyPr?.getAttribute(attr), def) * ctx.scale;
  const anchor = bodyPr?.getAttribute('anchor') || 't';
  const wrap = bodyPr?.getAttribute('wrap') !== 'none';
  const vert = bodyPr?.getAttribute('vert');
  return `display:flex;flex-direction:column;justify-content:${{ t: 'flex-start', ctr: 'center', b: 'flex-end' }[anchor] || 'flex-start'};`
    + `padding:${ins('tIns', 45720)}px ${ins('rIns', 91440)}px ${ins('bIns', 45720)}px ${ins('lIns', 91440)}px;box-sizing:border-box;`
    + `${wrap ? 'overflow-wrap:anywhere;word-break:keep-all;' : 'white-space:nowrap;'}${vert && vert !== 'horz' ? 'writing-mode:vertical-rl;' : ''}`;
}

// ---- 도형 ----
function xfrmOf(node) {
  const xfrm = kid(node, NS.a, 'xfrm') || kid(node, NS.p, 'xfrm');
  if (!xfrm) return null;
  const off = kid(xfrm, NS.a, 'off'), ext = kid(xfrm, NS.a, 'ext');
  return {
    x: num(off?.getAttribute('x')), y: num(off?.getAttribute('y')), w: num(ext?.getAttribute('cx')), h: num(ext?.getAttribute('cy')),
    rot: num(xfrm.getAttribute('rot')) / 60000, flipH: xfrm.getAttribute('flipH') === '1', flipV: xfrm.getAttribute('flipV') === '1',
    chOff: kid(xfrm, NS.a, 'chOff'), chExt: kid(xfrm, NS.a, 'chExt'),
  };
}
const placeholderOf = sp => all(sp, NS.p, 'ph')[0] || null;
function inheritedPlaceholder(ph, ctx) {
  if (!ph) return null;
  const type = ph.getAttribute('type') || 'body', idx = ph.getAttribute('idx');
  for (const tree of [ctx.layoutTree, ctx.masterTree]) {
    const list = all(tree, NS.p, 'sp');
    const hit = list.find(sp => { const p2 = placeholderOf(sp); return p2 && idx && p2.getAttribute('idx') === idx; })
      || list.find(sp => { const p2 = placeholderOf(sp); return p2 && (p2.getAttribute('type') || 'body') === type; });
    if (hit) return hit;
  }
  return null;
}

/** 그룹 좌표 변환을 거친 EMU 위치 → px 상자 */
function box(x, ctx) {
  let { x: left, y: top, w, h } = x;
  for (const g of ctx.groups) {
    left = g.x + (left - g.chX) * g.sx; top = g.y + (top - g.chY) * g.sy; w *= g.sx; h *= g.sy;
  }
  return { left: left * ctx.scale, top: top * ctx.scale, width: w * ctx.scale, height: h * ctx.scale };
}
const boxCss = (b, x) => `position:absolute;left:${b.left.toFixed(2)}px;top:${b.top.toFixed(2)}px;width:${Math.max(0, b.width).toFixed(2)}px;height:${Math.max(0, b.height).toFixed(2)}px;`
  + (x.rot || x.flipH || x.flipV ? `transform:${x.rot ? `rotate(${x.rot}deg)` : ''}${x.flipH ? ' scaleX(-1)' : ''}${x.flipV ? ' scaleY(-1)' : ''};` : '');

function shapeHtml(sp, ctx) {
  const spPr = kid(sp, NS.p, 'spPr');
  const ph = placeholderOf(sp);
  const base = inheritedPlaceholder(ph, ctx);
  const x = xfrmOf(spPr) || (base && xfrmOf(kid(base, NS.p, 'spPr')));
  if (!x) return '';
  const b = box(x, ctx);
  const style = kid(sp, NS.p, 'style');
  // 채우기: spPr → (테마 스타일 참조 fillRef)
  let fill = fillOf(spPr, ctx);
  if (fill === undefined && style) {
    const ref = kid(style, NS.p, 'fillRef') || kid(style, NS.a, 'fillRef');
    if (ref && num(ref.getAttribute('idx')) > 0) fill = firstColor(ref, ctx) || undefined;
  }
  let line = lineOf(kid(spPr, NS.a, 'ln'), ctx);
  if (!line && !kid(kid(spPr, NS.a, 'ln'), NS.a, 'noFill') && style) {
    const ref = kid(style, NS.p, 'lnRef') || kid(style, NS.a, 'lnRef');
    if (ref && num(ref.getAttribute('idx')) > 0) { const color = firstColor(ref, ctx); if (color) line = { width: Math.max(0.6, 12700 * ctx.scale), color, dash: 'solid' }; }
  }
  const geom = kid(spPr, NS.a, 'prstGeom')?.getAttribute('prst') || (kid(spPr, NS.a, 'custGeom') ? 'cust' : 'rect');
  const fontRef = style && (kid(style, NS.p, 'fontRef') || kid(style, NS.a, 'fontRef'));
  const textColor = fontRef ? firstColor(fontRef, ctx) : null;
  const inherited = [];
  if (ph) {
    const type = ph.getAttribute('type') || 'body';
    const txStyles = kid(ctx.masterTree?.ownerDocument?.documentElement, NS.p, 'txStyles');
    inherited.push(kid(txStyles, NS.p, type === 'title' || type === 'ctrTitle' ? 'titleStyle' : 'bodyStyle'));
    for (const holder of [inheritedPlaceholder(ph, { ...ctx, layoutTree: null }), base]) if (holder) inherited.push(kid(kid(holder, NS.p, 'txBody'), NS.a, 'lstStyle'));
  } else inherited.push(ctx.defaultTextStyle);
  const txBody = kid(sp, NS.p, 'txBody');
  const bodyPr = kid(txBody, NS.a, 'bodyPr') || kid(kid(base, NS.p, 'txBody'), NS.a, 'bodyPr');
  const text = renderText(txBody, { ...ctx, textColor: textColor || ctx.textColor }, { inherited });
  if (geom === 'line' || sp.localName === 'cxnSp') {
    if (!line) return '';
    const flip = x.flipH !== x.flipV;
    return `<svg style="position:absolute;left:${b.left}px;top:${b.top}px;overflow:visible" width="${Math.max(1, b.width)}" height="${Math.max(1, b.height)}">`
      + `<line x1="0" y1="${flip ? b.height : 0}" x2="${b.width}" y2="${flip ? 0 : b.height}" stroke="${line.color}" stroke-width="${line.width}"${line.dash !== 'solid' ? ` stroke-dasharray="${line.dash === 'dotted' ? `${line.width},${line.width * 2}` : `${line.width * 4},${line.width * 3}`}"` : ''}/></svg>`;
  }
  let shapeCss = '';
  if (geom === 'roundRect') {
    const adj = num(all(spPr, NS.a, 'gd').find(gd => gd.getAttribute('name') === 'adj')?.getAttribute('fmla')?.replace('val ', ''), 16667);
    shapeCss = `border-radius:${(Math.min(b.width, b.height) * adj / 100000).toFixed(2)}px;`;
  } else if (geom === 'ellipse') shapeCss = 'border-radius:50%;';
  else if (geom === 'triangle') shapeCss = 'clip-path:polygon(50% 0,100% 100%,0 100%);';
  else if (geom === 'rtTriangle') shapeCss = 'clip-path:polygon(0 0,100% 100%,0 100%);';
  else if (geom === 'diamond') shapeCss = 'clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%);';
  else if (geom === 'parallelogram') shapeCss = 'clip-path:polygon(25% 0,100% 0,75% 100%,0 100%);';
  else if (geom === 'chevron' || geom === 'homePlate') shapeCss = `clip-path:polygon(0 0,75% 0,100% 50%,75% 100%,0 100%${geom === 'chevron' ? ',25% 50%' : ''});`;
  if (geom === 'cust') return custHtml(spPr, b, x, fill, line, text, bodyPr, ctx);
  const fillCss = fill && fill !== 'none' ? `background:${fill};` : '';
  const lineCss = line && !shapeCss.startsWith('clip') ? `border:${line.width.toFixed(2)}px ${line.dash} ${line.color};` : '';
  return `<div style="${boxCss(b, x)}${fillCss}${lineCss}${shapeCss}box-sizing:border-box;${textBoxStyle(bodyPr, ctx)}">${text}</div>`;
}

// 자유형 도형: 경로를 SVG로
function custHtml(spPr, b, x, fill, line, text, bodyPr, ctx) {
  const paths = all(spPr, NS.a, 'path').map(path => {
    const w = num(path.getAttribute('w'), 1) || 1, h = num(path.getAttribute('h'), 1) || 1;
    const sx = b.width / w, sy = b.height / h;
    const pt = node => `${(num(node.getAttribute('x')) * sx).toFixed(2)} ${(num(node.getAttribute('y')) * sy).toFixed(2)}`;
    let d = '';
    for (const cmd of kids(path, NS.a)) {
      const pts = kids(cmd, NS.a, 'pt');
      if (cmd.localName === 'moveTo') d += `M${pt(pts[0])} `;
      else if (cmd.localName === 'lnTo') d += `L${pt(pts[0])} `;
      else if (cmd.localName === 'cubicBezTo' && pts.length === 3) d += `C${pts.map(pt).join(' ')} `;
      else if (cmd.localName === 'quadBezTo' && pts.length === 2) d += `Q${pts.map(pt).join(' ')} `;
      else if (cmd.localName === 'close') d += 'Z ';
    }
    return d;
  }).filter(Boolean);
  const solid = fill && fill !== 'none' && !/gradient|url\(/.test(fill) ? fill : fill && /gradient/.test(fill) ? (fill.match(/rgba?\([^)]*\)/)?.[0] || 'none') : 'none';
  return `<div style="${boxCss(b, x)}"><svg width="${b.width}" height="${b.height}" style="position:absolute;inset:0;overflow:visible">`
    + paths.map(d => `<path d="${d}" fill="${solid}"${line ? ` stroke="${line.color}" stroke-width="${line.width}"` : ''}/>`).join('')
    + `</svg><div style="position:absolute;inset:0;${textBoxStyle(bodyPr, ctx)}">${text}</div></div>`;
}

function picHtml(pic, ctx) {
  const spPr = kid(pic, NS.p, 'spPr');
  const x = xfrmOf(spPr);
  if (!x) return '';
  const b = box(x, ctx);
  const blipFill = kid(pic, NS.p, 'blipFill');
  const url = blipUrl(blipFill, ctx);
  if (!url) return '';
  const src = kid(blipFill, NS.a, 'srcRect');
  const crop = side => num(src?.getAttribute(side)) / 100000;
  const [l, t, r, btm] = ['l', 't', 'r', 'b'].map(crop);
  const w = b.width / Math.max(0.01, 1 - l - r), h = b.height / Math.max(0.01, 1 - t - btm);
  const geom = kid(spPr, NS.a, 'prstGeom')?.getAttribute('prst');
  const radius = geom === 'ellipse' ? 'border-radius:50%;' : '';
  return `<div style="${boxCss(b, x)}overflow:hidden;${radius}"><img src="${url}" alt="" style="position:absolute;left:${(-l * w).toFixed(2)}px;top:${(-t * h).toFixed(2)}px;width:${w.toFixed(2)}px;height:${h.toFixed(2)}px;max-width:none"></div>`;
}

function tableHtml(frame, ctx) {
  const x = xfrmOf(frame);
  const tbl = all(frame, NS.a, 'tbl')[0];
  if (!x || !tbl) return '';
  const b = box(x, ctx);
  const cols = all(kid(tbl, NS.a, 'tblGrid'), NS.a, 'gridCol').map(col => num(col.getAttribute('w')) * ctx.scale);
  let rows = '';
  for (const tr of kids(tbl, NS.a, 'tr')) {
    const h = num(tr.getAttribute('h')) * ctx.scale;
    let cells = '';
    for (const tc of kids(tr, NS.a, 'tc')) {
      if (tc.getAttribute('hMerge') === '1' || tc.getAttribute('vMerge') === '1') continue;
      const tcPr = kid(tc, NS.a, 'tcPr');
      const fill = fillOf(tcPr, ctx);
      const side = tag => { const l = lineOf(kid(tcPr, NS.a, tag), ctx); return l ? `${l.width.toFixed(2)}px ${l.dash} ${l.color}` : 'none'; };
      const mar = (attr, def) => num(tcPr?.getAttribute(attr), def) * ctx.scale;
      const anchor = { t: 'top', ctr: 'middle', b: 'bottom' }[tcPr?.getAttribute('anchor') || 't'];
      const span = num(tc.getAttribute('gridSpan'), 1), rowSpan = num(tc.getAttribute('rowSpan'), 1);
      cells += `<td${span > 1 ? ` colspan="${span}"` : ''}${rowSpan > 1 ? ` rowspan="${rowSpan}"` : ''} style="${fill && fill !== 'none' ? `background:${fill};` : ''}border-left:${side('lnL')};border-right:${side('lnR')};border-top:${side('lnT')};border-bottom:${side('lnB')};`
        + `padding:${mar('marT', 45720)}px ${mar('marR', 91440)}px ${mar('marB', 45720)}px ${mar('marL', 91440)}px;vertical-align:${anchor};overflow-wrap:anywhere;word-break:keep-all;">${renderText(kid(tc, NS.a, 'txBody'), ctx, { inherited: [ctx.defaultTextStyle] })}</td>`;
    }
    rows += `<tr style="height:${h.toFixed(2)}px">${cells}</tr>`;
  }
  return `<div style="${boxCss({ ...b, height: b.height }, x)}height:auto;"><table style="border-collapse:collapse;table-layout:fixed;width:${cols.reduce((a, c) => a + c, 0).toFixed(2)}px">`
    + `<colgroup>${cols.map(w => `<col style="width:${w.toFixed(2)}px">`).join('')}</colgroup>${rows}</table></div>`;
}

function treeHtml(tree, ctx, { skipPlaceholders = false } = {}) {
  let html = '';
  for (let node of kids(tree, NS.p).concat(kids(tree, 'http://schemas.openxmlformats.org/markup-compatibility/2006', 'AlternateContent'))) {
    try {
      if (node.localName === 'AlternateContent') {
        const pick = [...node.childNodes].find(n => n.localName === 'Fallback') || [...node.childNodes].find(n => n.localName === 'Choice');
        if (pick) html += treeHtml(pick, ctx, { skipPlaceholders });
        continue;
      }
      if (node.localName === 'sp' || node.localName === 'cxnSp') {
        if (skipPlaceholders && placeholderOf(node)) continue;
        html += shapeHtml(node, ctx);
      } else if (node.localName === 'pic') html += picHtml(node, ctx);
      else if (node.localName === 'graphicFrame') html += tableHtml(node, ctx);
      else if (node.localName === 'grpSp') {
        const x = xfrmOf(kid(node, NS.p, 'grpSpPr'));
        if (!x) continue;
        const ch = { x: num(x.chOff?.getAttribute('x'), x.x), y: num(x.chOff?.getAttribute('y'), x.y), w: num(x.chExt?.getAttribute('cx'), x.w) || 1, h: num(x.chExt?.getAttribute('cy'), x.h) || 1 };
        html += treeHtml(node, { ...ctx, groups: [{ x: x.x, y: x.y, chX: ch.x, chY: ch.y, sx: x.w / ch.w, sy: x.h / ch.h }, ...ctx.groups] }, { skipPlaceholders });
      }
    } catch (error) {
      // 도형 하나가 잘못돼도 나머지는 그린다.
      if (typeof console !== 'undefined') console.warn('pptx preview: skipped a shape', error?.message);
    }
  }
  return html;
}

function backgroundOf(docs, ctx) {
  for (const doc of docs) {
    const bg = all(doc, NS.p, 'bg')[0];
    if (!bg) continue;
    const fill = fillOf(kid(bg, NS.p, 'bgPr'), ctx);
    if (fill && fill !== 'none') return fill;
    const ref = kid(bg, NS.p, 'bgRef');
    if (ref) { const color = firstColor(ref, ctx); if (color) return color; }
  }
  return '#fff';
}

/**
 * PPTX(ArrayBuffer·Blob) → { width, height, slides: [() => HTMLElement], html: [string] }
 * width/height는 BASE_WIDTH 기준 px. 미리보기 쪽에서 원하는 크기로 줄여 쓴다.
 */
export async function renderPptx(data) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(data instanceof Blob ? await data.arrayBuffer() : data);
  const parser = new DOMParser();
  const cache = new Map();
  const xmlOf = async path => {
    if (!cache.has(path)) {
      const file = zip.file(path);
      cache.set(path, file ? parser.parseFromString(await file.async('string'), 'application/xml') : null);
    }
    return cache.get(path);
  };
  const relsOf = async path => {
    const doc = await xmlOf(relsPath(path));
    const out = {};
    for (const rel of all(doc, NS.rel, 'Relationship')) out[rel.getAttribute('Id')] = rel.getAttribute('TargetMode') === 'External' ? null : resolvePath(path, rel.getAttribute('Target'));
    return out;
  };
  const mediaUrls = new Map();
  const media = async path => {
    if (!path) return null;
    if (!mediaUrls.has(path)) {
      const file = zip.file(path);
      if (!file) { mediaUrls.set(path, null); return null; }
      const ext = path.split('.').pop().toLowerCase();
      const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' }[ext];
      // emf·wmf 같은 벡터 형식은 브라우저가 못 그린다 → 건너뜀
      mediaUrls.set(path, type ? URL.createObjectURL(new Blob([await file.async('arraybuffer')], { type })) : null);
    }
    return mediaUrls.get(path);
  };

  const presentation = await xmlOf('ppt/presentation.xml');
  if (!presentation) throw new Error('PPTX 파일이 아니에요.');
  const size = all(presentation, NS.p, 'sldSz')[0];
  const widthEmu = num(size?.getAttribute('cx'), 12192000), heightEmu = num(size?.getAttribute('cy'), 6858000);
  const scale = BASE_WIDTH / widthEmu;
  const presRels = await relsOf('ppt/presentation.xml');
  const slidePaths = all(presentation, NS.p, 'sldId').map(node => presRels[node.getAttributeNS(NS.r, 'id')]).filter(Boolean);
  const defaultTextStyle = all(presentation, NS.p, 'defaultTextStyle')[0] || null;

  const slides = [];
  for (const path of slidePaths) {
    const slide = await xmlOf(path);
    if (!slide) continue;
    const rels = await relsOf(path);
    const layoutPath = Object.values(rels).find(target => /slideLayouts\//.test(target || ''));
    const layout = layoutPath ? await xmlOf(layoutPath) : null;
    const layoutRels = layoutPath ? await relsOf(layoutPath) : {};
    const masterPath = Object.values(layoutRels).find(target => /slideMasters\//.test(target || ''));
    const master = masterPath ? await xmlOf(masterPath) : null;
    const masterRels = masterPath ? await relsOf(masterPath) : {};
    const themePath = Object.values(masterRels).find(target => /theme\//.test(target || ''));
    const theme = parseTheme(themePath ? await xmlOf(themePath) : null);
    // 그림 주소는 미리 만들어 둔다(그리는 함수는 동기).
    const urls = {};
    for (const [source, map] of [['slide', rels], ['layout', layoutRels], ['master', masterRels]]) {
      urls[source] = {};
      for (const [id, target] of Object.entries(map)) urls[source][id] = target && /\/media\//.test(target) ? await media(target) : null;
    }
    const baseCtx = {
      theme, scale, ptPx: 12700 * scale, groups: [], defaultTextStyle, media: url => url,
      layoutTree: kid(kid(layout?.documentElement, NS.p, 'cSld'), NS.p, 'spTree'),
      masterTree: kid(kid(master?.documentElement, NS.p, 'cSld'), NS.p, 'spTree'),
    };
    const ctxFor = source => ({ ...baseCtx, rels: urls[source] });
    const showMaster = slide.documentElement.getAttribute('showMasterSp') !== '0' && layout?.documentElement?.getAttribute('showMasterSp') !== '0';
    const background = backgroundOf([slide, layout, master].filter(Boolean), ctxFor('slide'));
    const body = (showMaster && master ? treeHtml(baseCtx.masterTree, ctxFor('master'), { skipPlaceholders: true }) : '')
      + (layout ? treeHtml(baseCtx.layoutTree, ctxFor('layout'), { skipPlaceholders: true }) : '')
      + treeHtml(kid(kid(slide.documentElement, NS.p, 'cSld'), NS.p, 'spTree'), ctxFor('slide'));
    slides.push(`<div class="pptx-slide" style="position:relative;overflow:hidden;width:${BASE_WIDTH}px;height:${(heightEmu * scale).toFixed(2)}px;background:${background};font-family:${FONT_FALLBACK};color:#000;">${body}</div>`);
  }
  return {
    width: BASE_WIDTH, height: heightEmu * scale, html: slides,
    slides: slides.map(html => () => { const holder = document.createElement('div'); holder.innerHTML = html; return holder.firstElementChild; }),
    dispose: () => { for (const url of mediaUrls.values()) if (url) URL.revokeObjectURL(url); },
  };
}

/** PPTX → 슬라이드 썸네일(data URL, 기본 WebP). html2canvas가 실패하면 그 장은 null. */
export async function pptxThumbnails(data, { width = 360, type = 'image/webp', quality = 0.8, rendered = null, onProgress } = {}) {
  const deck = rendered || await renderPptx(data);
  const { default: html2canvas } = await import('html2canvas');
  const stage = document.createElement('div');
  stage.setAttribute('aria-hidden', 'true');
  stage.style.cssText = 'position:fixed;left:-20000px;top:0;pointer-events:none;';
  document.body.appendChild(stage);
  const out = [];
  try {
    for (let i = 0; i < deck.slides.length; i++) {
      const el = deck.slides[i]();
      stage.replaceChildren(el);
      await waitImages(el);
      try {
        const canvas = await html2canvas(el, { scale: width / deck.width, backgroundColor: '#ffffff', logging: false, useCORS: true, width: deck.width, height: deck.height, windowWidth: deck.width });
        let url = canvas.toDataURL(type, quality);
        if (!url.startsWith('data:' + type)) url = canvas.toDataURL('image/jpeg', quality); // WebP를 못 만드는 브라우저(구형 Safari)
        out.push(url);
      } catch { out.push(null); }
      onProgress?.(i + 1, deck.slides.length, out[i]);
    }
  } finally { stage.remove(); if (!rendered) deck.dispose(); }
  return out;
}

function waitImages(root) {
  const images = [...root.querySelectorAll('img')];
  return Promise.all(images.map(img => img.complete ? null : new Promise(resolve => { img.onload = img.onerror = resolve; setTimeout(resolve, 3000); })));
}

export { BASE_WIDTH };
