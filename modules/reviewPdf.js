// ASSIST(assist.apfs.kr) 'IR 투자자 검토의견서' 인쇄 PDF를 AI 없이 표 그대로 읽는다.
// 입력은 lib/server/pdfText.js의 쪽별 글자 조각({str,x,x2,y,size})과 테두리 사각형(rects)이다.
// 알 수 없는 양식이면 null을 돌려주고, 그때만 AI로 넘긴다.

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  hellip: '…', ndash: '–', mdash: '—', bull: '•', sbquo: '‚', bdquo: '„', laquo: '«', raquo: '»', times: '×', divide: '÷',
  rarr: '→', larr: '←', uarr: '↑', darr: '↓', harr: '↔', rArr: '⇒', middle: '·', copy: '©', reg: '®', trade: '™', deg: '°',
  plusmn: '±', sim: '∼', tilde: '˜', prime: '′', Prime: '″', lsaquo: '‹', rsaquo: '›', cent: '¢', pound: '£', yen: '¥', euro: '€',
  sup2: '²', sup3: '³', frac12: '½', frac14: '¼', frac34: '¾', ge: '≥', le: '≤', ne: '≠', asymp: '≈', infin: '∞', check: '✓',
};

/** HTML 문자 참조(&middot; &lsquo; &#39; &#x2F; …)를 글자로 바꾼다. 두 번 인코딩된 &amp;middot; 도 푼다. */
export function decodeEntities(value) {
  let text = String(value ?? '');
  for (let i = 0; i < 2 && /&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(text); i++) {
    text = text.replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (whole, body) => {
      if (body[0] === '#') {
        const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
        return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
      }
      return NAMED[body] ?? NAMED[body.toLowerCase()] ?? whole;
    });
  }
  // 일부 PDF 글꼴은 한자를 강희자전 부수 글자(U+2F00~)로 내보낸다 → 보통 한자로 바꾼다.
  return text.replace(/\u00a0/g, ' ').replace(/[\u2F00-\u2FD5]/g, ch => ch.normalize('NFKC'));
}

const HANGUL = /[\uac00-\ud7a3]/;
// 한글 목록 기호는 '가. 나. 다.' 순서 글자만(예전 [가-하]는 '큼. ' 같은 문장 끝까지 목록으로 잘못 봤다).
const BULLET = /^\s*(?:[-–—•·▪■□◦○●※*]\s|[-–•]\S|\d{1,2}[.)]\s|[①-⑳]|[가나다라마바사아자차카타파하][.)]\s|\(\d{1,2}\)\s)/;
// 한국어 어절 끝에 자주 오는 조사·어미. 줄이 이것으로 끝나면 띄어쓰기에서 끊겼다고 본다.
const WORD_END = /(?:[.,;:!?)\]’”…]|다|요|음|함|됨|임|는|은|을|를|이|가|에|의|로|와|과|고|며|서|도|및|등|만|면|게|지|나|든|여|해|위해|통해|대해|있어|없어)$/;

/**
 * PDF에서 좁은 칸 때문에 여러 줄로 끊긴 글을 다시 잇는다.
 * - '- ', '1) ', '※' 같은 글머리로 시작하는 줄은 새 줄로 둔다.
 * - 위치(right: 칸 오른쪽 끝 x, 줄의 x2·size)가 있으면: 줄 끝에 한 글자 이상 여유가 있었거나 앞줄에 띄어쓰기가 있으면 ' ',
 *   띄어쓰기 없는 꽉 찬 줄(칸보다 긴 한 어절)만 붙인다.
 * - keepAll(칸을 넘쳐 그린 어절이 있는 칸 = 어절 단위 줄바꿈)이면 줄바꿈은 모두 띄어쓰기 자리로 본다.
 * - 위치가 없으면: 영문·숫자끼리는 ' ', 한글끼리는 앞줄이 조사·어미·문장부호로 끝나면 ' ', 아니면 붙인다.
 * @param {(string|{text:string,x2?:number,size?:number})[]} lines
 */
export function joinWrapped(lines, { right, keepAll = false } = {}) {
  let out = '';
  let prev = null;
  for (const raw of lines) {
    const line = typeof raw === 'string' ? { text: raw } : raw;
    const text = decodeEntities(line.text).replace(/\s+/g, ' ').trim();
    if (!text) { if (out && !out.endsWith('\n')) out += '\n'; prev = null; continue; }
    if (!out || out.endsWith('\n')) { out += text; prev = { ...line, text }; continue; }
    const a = prev?.text || out.slice(-1), b = text;
    const last = a.slice(-1), first = b[0];
    let glue;
    if (BULLET.test(b)) glue = '\n';
    else if (/&[a-z#0-9]*$/i.test(a)) glue = '';
    else if (last === '·' || first === '·' || last === '/' || first === '/' || /^[,.)\]’”%:;!?]/.test(b) || /[(\[‘“]$/.test(a)) glue = '';
    else if (right && line.size && prev?.x2 && keepAll) {
      // 어절 단위로만 줄을 바꾸는 칸(keep-all: 칸보다 긴 어절을 자르지 않고 옆 칸까지 넘쳐 그린 흔적이 있음).
      // ASSIST 의견 칸이 이렇다('건강기능식품과'가 옆 칸까지 나감) → 줄바꿈은 모두 띄어쓰기 자리.
      // 예외: 영문·숫자가 꽉 찬 줄에서 이어지는 경우(URL·긴 영문 단어)만 붙인다.
      const slack = right - prev.x2;
      glue = slack < line.size * 0.6 && /[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b) && !/\s/.test(a.replace(BULLET, '')) ? '' : ' ';
    }
    else if (right && line.size && prev?.x2) {
      // 위치 정보가 있으면: 한 글자 이상 남았는데 끊겼거나 앞줄에 띄어쓰기가 있으면 띄어쓰기 자리다.
      // 글자 단위로 끊는 칸(투자사명 등)은 칸보다 긴 한 어절이 꽉 찬 줄에서 중간이 끊긴다.
      const slack = right - prev.x2;
      const body = a.replace(BULLET, '');
      // 앞줄이 이미 끊긴 어절의 뒷부분이면(두 줄을 넘는 어절은 드묾) 이번 끊김은 띄어쓰기로 본다.
      glue = slack < line.size * 1.05 && !/\s/.test(body) && !/[A-Za-z0-9]$/.test(a) && prev.glue !== '' ? '' : ' ';
    }
    else if (/[A-Za-z0-9]/.test(last) && /[A-Za-z0-9(]/.test(first)) glue = ' ';
    else if (HANGUL.test(last) && HANGUL.test(first)) glue = WORD_END.test(a) ? ' ' : '';
    else if (HANGUL.test(last) && /[A-Za-z0-9]/.test(first)) glue = ' ';
    else if (/[A-Za-z0-9]/.test(last) && HANGUL.test(first)) glue = '';
    else glue = ' ';
    out += glue + text;
    prev = { ...line, text, glue };
  }
  let text = decodeEntities(out).replace(/[ \t]+\n/g, '\n').trim();
  // '- 가 … - 나' 식 글머리 목록인데 화면에서 줄바꿈이 사라져 한 줄에 이어 붙은 경우: ' - '마다 새 줄로 나눈다.
  if (/^[-–•]\s/.test(text)) text = text.replace(/\s+([-–•])\s+(?=\S)/g, '\n$1 ');
  return text;
}

/** '정기10차(26.11.26)', '수시 2차 (2026.3.5)' → { round:'정기 10차', ir_date:'2026. 11. 26.' } */
export function parseEventMeta(value) {
  const text = decodeEntities(value).replace(/\s+/g, ' ').trim();
  const r = text.match(/(정기|수시|특별)?\s*(?:IR\s*)?(\d{1,3})\s*(?:차|회)/);
  const round = r ? `${r[1] || '정기'} ${Number(r[2])}차` : '';
  const d = text.match(/(\d{2}|\d{4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})/);
  let ir_date = '';
  if (d) {
    const year = d[1].length === 2 ? 2000 + Number(d[1]) : Number(d[1]);
    ir_date = `${year}. ${String(Number(d[2])).padStart(2, '0')}. ${String(Number(d[3])).padStart(2, '0')}.`;
  }
  return { round, ir_date };
}

// 법인 표기·띄어쓰기를 빼고 경영체명을 비교한다. '농업회사법인 (주)굿대디' = '굿대디'
const bareName = value => decodeEntities(value).replace(/\s+/g, '')
  .replace(/주식회사|유한회사|농업회사법인|영농조합법인|어업회사법인|영어조합법인|협동조합|\(주\)|㈜|\(유\)|\(농\)/g, '').toLowerCase();
export function sameCompanyName(a, b) {
  const x = bareName(a), y = bareName(b);
  return !x || !y || x === y || (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x)));
}

const squash = s => String(s || '').replace(/\s+/g, '');
const COLUMNS = [
  ['investor', /^투자(?:운용)?사|^운용사|^투자기관/],
  ['reviewer', /^작성자|^심사역|^성명/],
  ['market', /^MARKET/i],
  ['product', /^PRODUCT/i],
  ['team', /^COMPANY|^TEAM/i],
  ['comment', /^종합/],
  ['interest', /^투자관심/],
  ['followup', /^후속/],
];
// 브라우저 인쇄 머리말·꼬리말: "26. 12. 17. 오전 11:46 제목", "https://assist.apfs.kr/... 3/8"
const PRINT_MARGIN = /^\d{2}\.\s*\d{1,2}\.\s*\d{1,2}\.\s*(?:오전|오후|AM|PM)?\s*\d{1,2}:\d{2}|^\d{1,2}\/\d{1,2}\/\d{2,4},?\s*\d{1,2}:\d{2}|https?:\/\/|^\d+\s*\/\s*\d+$/i;

// 같은 줄에 붙어 있는 글자 조각을 한 덩어리(run)로 묶는다.
// PDF에 그려진 순서대로 바로 앞 조각에만 붙인다. 머리글처럼 옆 칸 글자가 겹쳐 그려져도 섞이지 않는다.
// starts(칸 글자 시작 x)를 주면, 옆 칸 시작 위치에서 새로 시작하는 한글 조각은 붙이지 않는다(긴 투자사명 뒤 성명 등).
// 이메일처럼 영문·숫자가 칸을 넘쳐 이어지는 경우는 그대로 붙인다.
function buildRuns(items, starts = []) {
  const runs = [];
  let last = null;
  for (const item of items) {
    if (!item.str) continue;
    const size = item.size || 10;
    const gap = last ? item.x - last.x2 : 0;
    // 앞 조각과 겹쳐 그려졌으면(옆 칸 글자가 넘친 경우) 항상 나눈다.
    const atColumn = last && (gap < -size * 0.15 || (starts.some(x => Math.abs(item.x - x) < 3 && last.x < x - 3)
      && !(/[\w@.()\-]$/.test(last.str) && /^[\w@.()\-]/.test(item.str))));
    if (last && !atColumn && Math.abs(last.y - item.y) < size * 0.35 && gap < size * 0.4) {
      last.str += (gap > size * 0.15 && !/\s$/.test(last.str) && !/^\s/.test(item.str) ? ' ' : '') + item.str;
      last.x2 = Math.max(last.x2, item.x2);
    } else { last = { str: item.str, x: item.x, x2: item.x2, y: item.y, size }; runs.push(last); }
  }
  return runs.filter(run => run.str.trim());
}

// 한 칸 안의 조각을 줄 단위로 묶는다.
function cellLines(runs) {
  const lines = [];
  for (const run of [...runs].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.find(l => Math.abs(l.y - run.y) < run.size * 0.5);
    if (line) { line.text += (run.x - line.x2 > run.size * 0.15 ? ' ' : '') + run.str; line.x2 = Math.max(line.x2, run.x2); }
    else lines.push({ text: run.str, x: run.x, x2: run.x2, y: run.y, size: run.size });
  }
  return lines;
}

function findHeader(runs) {
  const anchor = runs.find(run => COLUMNS[0][1].test(squash(run.str)) && /명|사$/.test(squash(run.str)));
  if (!anchor) return null;
  const near = runs.filter(run => Math.abs(run.y - anchor.y) < 40);
  const starts = {};
  for (const [key, pattern] of COLUMNS) {
    const hit = near.filter(run => pattern.test(squash(run.str))).sort((a, b) => Math.abs(a.y - anchor.y) - Math.abs(b.y - anchor.y))[0];
    if (hit) starts[key] = hit;
  }
  return { anchor, starts };
}

const ruleYs = (page, left, right) => {
  const ys = (page.rects || [])
    .filter(r => r.y2 - r.y < 3 && r.x2 - r.x > 12 && r.x < right && r.x2 > left)
    .map(r => (r.y + r.y2) / 2).sort((a, b) => a - b);
  return ys.filter((y, i) => !i || y - ys[i - 1] > 4);
};

/**
 * @param {{width:number,height:number,items:any[],rects?:any[]}[]} pages
 * @returns {null | {meta:{company:string,round:string,ir_date:string,event:string}, rows:object[], pages:number}}
 */
export function parseAssistReview(pages) {
  if (!Array.isArray(pages) || !pages.length) return null;
  const header0 = pages.map(page => findHeader(buildRuns(page.items || []))).find(Boolean);
  if (!header0) return null;
  const textStarts = Object.values(header0.starts).map(run => run.x);
  const pageRuns = pages.map(page => {
    const runs = buildRuns(page.items || [], textStarts);
    const margin = runs.filter(run => (run.y < 45 || run.y > page.height - 35));
    const drop = new Set();
    for (const run of margin) {
      const line = margin.filter(other => Math.abs(other.y - run.y) < 3);
      if (line.some(other => PRINT_MARGIN.test(other.str.trim()))) line.forEach(other => drop.add(other));
    }
    return runs.filter(run => !drop.has(run));
  });
  const first = pageRuns.map(findHeader).find(Boolean);
  if (!first) return null;
  const needed = ['investor', 'reviewer', 'market', 'product', 'team', 'comment'];
  if (!needed.every(key => first.starts[key])) return null;
  const order = COLUMNS.map(([key]) => key).filter(key => first.starts[key]);
  // 칸 경계: 머리글 글자 시작 x(본문과 같은 왼쪽 여백)보다 조금 왼쪽에서 다음 칸이 시작한다.
  const bounds = order.map(key => ({ key, left: first.starts[key].x - 6 })).sort((a, b) => a.left - b.left);
  const columnOf = x => (bounds.findLast(b => x >= b.left) || bounds[0]).key;
  const tableLeft = bounds[0].left, invRight = bounds[1]?.left ?? tableLeft + 60;

  // 1쪽 머리 부분: 행사명·경영체명
  const meta = { company: '', round: '', ir_date: '', event: '' };
  const metaRuns = pageRuns[0].filter(run => run.y < first.anchor.y - 5);
  const valueBelow = label => {
    const rest = squash(label.str).replace(/^(행사명|경영체명?|기업명)[:：]?/, '');
    if (rest) return rest;
    const cand = metaRuns.filter(run => run !== label && run.y > label.y + 2 && run.y - label.y < 40 && run.x > label.x - 25 && run.x < label.x + 160)
      .sort((a, b) => a.y - b.y || a.x - b.x);
    if (!cand.length) return '';
    const y = cand[0].y;
    return cand.filter(run => Math.abs(run.y - y) < 3 && run.x < label.x + 160).map(run => run.str).join(' ').trim();
  };
  const eventLabel = metaRuns.find(run => /^행사명/.test(squash(run.str)));
  const companyLabel = metaRuns.find(run => /^(경영체명?|기업명)/.test(squash(run.str)));
  if (eventLabel) { meta.event = decodeEntities(valueBelow(eventLabel)); Object.assign(meta, parseEventMeta(meta.event)); }
  if (companyLabel) meta.company = decodeEntities(valueBelow(companyLabel)).trim();

  // 쪽마다 머리글 아래를 테두리 선으로 나눈 칸(band)으로 자른다.
  const bands = [];
  pageRuns.forEach((runs, pageIndex) => {
    const page = pages[pageIndex];
    const header = findHeader(runs);
    let top;
    const rules = ruleYs(page, tableLeft - 10, invRight);
    if (header) {
      const below = rules.filter(y => y > header.anchor.y + 2);
      const labelBottom = Math.max(...runs.filter(run => Math.abs(run.y - header.anchor.y) < 30 && /문제점|가능성|솔루션|실현|해결|\(1~5\)|\(Y\/N\)|의향|TECH|명$|관심도/.test(squash(run.str))).map(run => run.y), header.anchor.y);
      top = below.find(y => y > labelBottom) ?? labelBottom + 6;
    } else top = pageIndex === 0 ? first.anchor.y + 20 : 0;
    const body = runs.filter(run => run.y > top && run.x >= tableLeft - 2);
    if (!body.length) return;
    let cuts = rules.filter(y => y > top + 2);
    const anchorsOn = body.filter(run => columnOf(run.x) === 'investor' || (columnOf(run.x) === 'interest' && /^[1-5]$/.test(run.str.trim())));
    if (!rules.length) {
      // 테두리 정보가 없으면 투자사명 사이 중간에서 자른다.
      const ys = [...new Set(anchorsOn.filter(run => columnOf(run.x) === 'investor').map(run => Math.round(run.y)))].sort((a, b) => a - b);
      cuts = ys.slice(1).map((y, i) => (y + ys[i]) / 2);
    }
    const edges = [top, ...cuts, Infinity];
    const pageBands = [];
    for (let i = 0; i < edges.length - 1; i++) {
      const inside = body.filter(run => run.y > edges[i] && run.y <= edges[i + 1]);
      if (!inside.length) continue;
      const cols = {};
      for (const run of inside) (cols[columnOf(run.x)] ||= []).push(run);
      const anchored = Boolean(cols.investor?.length || (cols.interest || []).some(run => /^[1-5]$/.test(run.str.trim())));
      pageBands.push({ page: pageIndex, cols, anchored });
    }
    pageBands.forEach((band, i) => { band.firstOnPage = i === 0; band.lastOnPage = i === pageBands.length - 1; });
    bands.push(...pageBands);
  });

  // 쪽이 넘어가며 잘린 행을 하나로 합친다. 투자사명(가운데 정렬)은 잘린 조각 중 한쪽에만 있다.
  const rows = [];
  let pending = null;
  const absorb = (target, band) => { for (const [key, list] of Object.entries(band.cols)) (target.cols[key] ||= []).push(...list.map(run => ({ ...run, y: run.y + band.page * 10000 }))); };
  for (const band of bands) {
    const lifted = { ...band, cols: {} };
    absorb(lifted, band);
    if (band.anchored) {
      if (pending) { absorb(pending, lifted); rows.push(pending); pending = null; } else rows.push(lifted);
      continue;
    }
    if (band.firstOnPage && rows.length && rows.at(-1).page < band.page && !pending) { absorb(rows.at(-1), lifted); continue; }
    if (band.lastOnPage) { pending = pending ? (absorb(pending, lifted), pending) : lifted; continue; }
    if (rows.length) absorb(rows.at(-1), lifted);
  }
  if (pending && rows.length) absorb(rows.at(-1), pending);

  const right = {};
  for (const row of rows) for (const [key, list] of Object.entries(row.cols)) for (const line of cellLines(list)) right[key] = Math.max(right[key] || 0, line.x2);
  // 칸 오른쪽 끝: 넘쳐 그려진 글자(이메일 등) 대신 다음 칸 시작 x를 기준으로 잡는다.
  bounds.forEach((b, i) => { const next = bounds[i + 1]; if (next && right[b.key]) right[b.key] = Math.min(right[b.key], next.left - 2); });
  // ASSIST 의견 칸은 어절 단위로만 줄을 바꾼다(keep-all: 긴 어절은 자르지 않고 옆 칸까지 넘쳐 그림 — 실제 인쇄 PDF에서 확인).
  // 그래서 의견 칸의 줄바꿈은 모두 띄어쓰기 자리다. 투자사명 칸은 글자 단위로 끊길 수 있어 예전 규칙을 쓴다.
  const OPINION = ['market', 'product', 'team', 'comment'];
  const keepAll = true;
  const cell = (row, key, mode) => {
    const lines = cellLines(row.cols[key] || []);
    if (mode === 'plain') return decodeEntities(lines.map(l => l.text).join(' ')).replace(/\s+/g, ' ').trim();
    return joinWrapped(lines, { right: right[key], keepAll: keepAll && OPINION.includes(key) });
  };
  const result = rows.map(row => {
    const who = cell(row, 'reviewer', 'plain');
    const emailMatch = squash(who).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/);
    const email = emailMatch ? emailMatch[0] : '';
    let reviewer = who;
    if (email) {
      const at = who.indexOf('(');
      reviewer = at >= 0 ? who.slice(0, at) : who.replace(/\S*@\S*/g, '');
    }
    reviewer = reviewer.replace(/[()]/g, '').trim();
    const interest = cell(row, 'interest', 'plain').match(/[1-5]/)?.[0] || '';
    const yn = cell(row, 'followup', 'plain').toUpperCase();
    const followup = /^Y|예|희망/.test(yn) && !/미희망/.test(yn) ? '희망' : /^N|아니|미희망/.test(yn) ? '미희망' : yn;
    return {
      investor: joinWrapped(cellLines(row.cols.investor || []), { right: right.investor }).replace(/\n/g, ' '),
      reviewer, title: '', phone: '', email, interest, score: '', followup,
      market: cell(row, 'market'), product: cell(row, 'product'), team: cell(row, 'team'), comment: cell(row, 'comment'),
      request: '', page: String(row.page + 1),
    };
  }).filter(row => row.investor || row.comment || row.market);
  if (!result.length) return null;
  return { meta, rows: result, pages: pages.length };
}
