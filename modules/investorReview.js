import { companyIRDate, koreaDate } from './operationsDashboard.js';

export const REVIEW_TEMPLATE_URL = '/templates/investor-review-template.pptx';
export const REVIEW_SAMPLE_URL = '/samples/investor-review-sample.pdf';
const PPTX_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const NS = {
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
};

export function isReviewEligible(company, now = new Date(), rounds = []) {
  if (!company || company.status === '포기') return false;
  // IR 캘린더의 실제 회차 일정이 먼저: 배정된 회차의 발표일이 지났으면 IR을 마친 것으로 본다(회차를 옮기면 그대로 따라간다).
  const event = company.ir_round && (rounds || []).find(item => item.kind === 'presentation' && Number(item.round_number) === Number(company.ir_round) && item.starts_at);
  if (event) return Date.parse(event.starts_at) <= now.getTime();
  if (company.ir_scheduled_at) return company.ir_confirmed && Date.parse(company.ir_scheduled_at) <= now.getTime();
  const day = companyIRDate(company, koreaDate(now), rounds);
  return Boolean(day && day < koreaDate(now));
}

// "82점 / 100점", "4.5/5" 같은 값에서 첫 숫자를 읽는다.
const scoreNumber = value => { const m = String(value || '').match(/-?\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
export const wantsFollowup = value => {
  const text = String(value || '');
  return /희망|있음|원함|긍정|적극|^예$|yes/i.test(text) && !/미희망|없음|아니|불참|^no$/i.test(text);
};
// 투자관심도(1~5). 예전 양식처럼 관심도 없이 5점 만점 점수만 있으면 그 값을 쓴다.
export const interestOf = row => {
  const n = scoreNumber(row?.interest);
  if (n !== null && n >= 1 && n <= 5) return n;
  const score = scoreNumber(row?.score);
  return score !== null && score >= 1 && score <= 5 ? score : null;
};
const trimNumber = n => String(Math.round(n * 10) / 10);

export function reviewSummary(rows) {
  const interests = rows.map(interestOf).filter(n => n !== null);
  const scores = rows.map(row => scoreNumber(row.score)).filter(n => n !== null);
  let average = '—';
  if (interests.length) average = trimNumber(interests.reduce((a, b) => a + b, 0) / interests.length) + '/5';
  else if (scores.length) average = trimNumber(scores.reduce((a, b) => a + b, 0) / scores.length) + '점';
  return {
    count: rows.length,
    average,
    max: interests.length ? trimNumber(Math.max(...interests)) : '-',
    min: interests.length ? trimNumber(Math.min(...interests)) : '-',
    mean: interests.length ? trimNumber(interests.reduce((a, b) => a + b, 0) / interests.length) : '-',
    followupYes: rows.filter(row => wantsFollowup(row.followup)).length,
  };
}

const dotted = day => day ? day.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1. $2. $3.') : '';
// "2026. 11. 19.(목) 14:00", "2026-11-19" → "2026. 11. 19"
export function irDateLabel(value) {
  const m = String(value || '').match(/(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  return m ? `${m[1]}. ${m[2].padStart(2, '0')}. ${m[3].padStart(2, '0')}` : '';
}
// "제10회", "10", "정기 10차" → "정기 10차". 수시 IR 같은 표기는 그대로 둔다.
export function roundLabel(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (/정기|수시|특별/.test(text)) return text.replace(/(?:\s*(?:사업설명회|\(IR\)|IR))+\s*$/, '').trim();
  const n = text.match(/\d+/)?.[0];
  return n ? `정기 ${Number(n)}차` : text;
}
const NONE = /^(해당\s*없음|없음|-|—|n\/a)$/i;
const filled = value => { const text = String(value ?? '').trim(); return text && !NONE.test(text) ? text : ''; };
const LEAD_KEYS = { LEAD_ORG: 'investor', LEAD_NAME: 'reviewer', LEAD_TITLE: 'title', LEAD_PHONE: 'phone', LEAD_EMAIL: 'email' };

export function reviewValues({ company, rows, meta = {}, consultant = '' }) {
  const summary = reviewSummary(rows);
  const irDay = meta.ir_date || dotted(company.ir_scheduled_at ? koreaDate(new Date(company.ir_scheduled_at)) : '') || '—';
  const irLabel = irDateLabel(irDay);
  const values = {
    COMPANY: company.business_name, ROUND: roundLabel(meta.round || company.ir_round || ''),
    YEAR: (irLabel || koreaDate()).slice(0, 4), IR_DATE: irLabel || irDay, DATE: dotted(koreaDate()),
    CONSULTANT: consultant || '인트윈', INVESTOR_COUNT: String(summary.count),
    // 평균은 소수 첫째 자리까지 늘 보인다(2 → 2.0): 최고·최저(정수)와 구분되게
    AVG_SCORE: summary.mean === '-' ? summary.average : Number(summary.mean).toFixed(1),
    MAX_SCORE: summary.max, MIN_SCORE: summary.min, FOLLOWUP_YES: String(summary.followupYes),
  };
  rows.forEach((row, index) => {
    const n = index + 1;
    values['INVESTOR_' + n] = row.investor || '투자사 미기재';
    values['SCORE_' + n] = row.score || (interestOf(row) !== null ? `관심도 ${interestOf(row)}` : '—');
    values['FOLLOWUP_' + n] = row.followup || '—';
    const request = filled(row.request);
    values['OPINION_' + n] = row.comment || '의견 미기재';
    values['REQUEST_' + n] = request || '없음';
    // 직접 만든 양식용: 의견과 보완 요청을 한 칸에
    values['COMMENT_' + n] = [values['OPINION_' + n], request ? '보완 요청 · ' + request : ''].filter(Boolean).join('\n');
    // 농금원 실사용 양식: 항목별 의견(번호만 표기, 투자사명은 관심 투자자 표에만)
    values['MARKET_' + n] = filled(row.market) || '-';
    values['PRODUCT_' + n] = filled(row.product) || '-';
    values['TEAM_' + n] = filled(row.team) || '-';
    values['OVERALL_' + n] = [filled(row.comment), request ? '보완 요청: ' + request : ''].filter(Boolean).join('\n') || '-';
    values['INTEREST_' + n] = interestOf(row) !== null ? String(interestOf(row)) : '-';
  });
  // 관심 투자자 정보: 후속 미팅을 희망한 투자사만. 없으면 '-' 한 줄.
  const leads = rows.map((row, index) => ({ row, n: index + 1 })).filter(({ row }) => wantsFollowup(row.followup));
  (leads.length ? leads : [null]).forEach((lead, index) => {
    const n = index + 1;
    for (const [key, field] of Object.entries(LEAD_KEYS)) values[`${key}_${n}`] = lead ? filled(lead.row[field]) || '-' : '-';
    values['LEAD_INTEREST_' + n] = lead ? values['INTEREST_' + lead.n] : '-';
    values['LEAD_NO_' + n] = lead ? String(lead.n) : '-';
  });
  return values;
}

const TOKEN = /\{\{([A-Z]+(?:_[A-Z]+)*)(?:_(\d+))?\}\}/g;
const elements = (node, ns, tag) => [...node.getElementsByTagNameNS(ns, tag)];
const shapeName = node => node.getElementsByTagNameNS(NS.p, 'cNvPr')[0]?.getAttribute('name') || '';
const slotIndex = name => Number(name.match(/^SLOT_(\d+)_/)?.[1] || 0);

// 한 문단 안에서 여러 run에 걸쳐 쪼개진 {{TOKEN}}도 바꾼다.
function replaceInParagraph(paragraph, values, count, used) {
  const runs = elements(paragraph, NS.a, 't');
  let combined = '';
  const starts = runs.map(run => { const at = combined.length; combined += run.textContent; return at; });
  const matches = [...combined.matchAll(TOKEN)].reverse();
  if (!matches.length) return;
  let longest = 0;
  for (const match of matches) {
    const key = match[2] ? match[1] + '_' + match[2] : match[1];
    const value = match[2] && Number(match[2]) > count ? '' : (values[key] ?? '');
    if (Object.hasOwn(values, key)) used.add(key);
    if (/^(COMMENT|OPINION)_/.test(key)) longest = Math.max(longest, value.length);
    const end = match.index + match[0].length;
    let inserted = false;
    runs.forEach((run, i) => {
      const from = Math.max(match.index - starts[i], 0);
      const to = Math.min(end - starts[i], run.textContent.length);
      if (to <= from) return;
      run.textContent = run.textContent.slice(0, from) + (inserted ? '' : value) + run.textContent.slice(to);
      inserted = true;
    });
  }
  // 긴 코멘트는 칸을 넘지 않게 글자 크기를 줄인다.
  if (longest > 150) for (const rPr of elements(paragraph, NS.a, 'rPr')) rPr.setAttribute('sz', longest > 230 ? '900' : '1000');
  // 값 안의 줄바꿈은 문단을 나눠야 PowerPoint에서 보인다.
  const brokenIndex = runs.findIndex(run => run.textContent.includes('\n'));
  if (brokenIndex < 0) return;
  const lines = runs[brokenIndex].textContent.split('\n');
  runs[brokenIndex].textContent = lines[0];
  let after = paragraph;
  for (const line of lines.slice(1)) {
    const copy = paragraph.cloneNode(true);
    const copyRuns = elements(copy, NS.a, 't');
    copyRuns.forEach((run, i) => { run.textContent = i === brokenIndex ? line : ''; });
    after.parentNode.insertBefore(copy, after.nextSibling);
    after = copy;
  }
}

// 행이 늘어난 표(관심 투자자 등)가 슬라이드 아래로 넘치면 행 높이와 글자 크기를 함께 줄인다.
export function fitTables(xml, slideHeight, bottom = 0.94, floor = 0.55) {
  if (!slideHeight) return;
  for (const frame of elements(xml, NS.p, 'graphicFrame')) {
    const off = elements(frame, NS.a, 'off')[0];
    const rows = elements(frame, NS.a, 'tr');
    if (!off || !rows.length) continue;
    const top = Number(off.getAttribute('y')) || 0;
    const total = rows.reduce((sum, row) => sum + (Number(row.getAttribute('h')) || 0), 0);
    const room = slideHeight * bottom - top;
    if (!total || top + total <= slideHeight * bottom || room <= 0) continue;
    const ratio = Math.max(floor, room / total);
    rows.forEach(row => row.setAttribute('h', String(Math.round((Number(row.getAttribute('h')) || 0) * ratio))));
    for (const tag of ['rPr', 'endParaRPr', 'defRPr']) for (const node of elements(frame, NS.a, tag)) {
      const size = Number(node.getAttribute('sz'));
      if (size) node.setAttribute('sz', String(Math.max(900, Math.round(size * ratio / 100) * 100)));
    }
    // 셀 위아래 여백도 줄여야 PowerPoint가 줄인 행 높이를 지킨다.
    for (const cell of elements(frame, NS.a, 'tc')) {
      let props = cell.getElementsByTagNameNS(NS.a, 'tcPr')[0];
      if (!props) { props = xml.createElementNS(NS.a, 'a:tcPr'); cell.appendChild(props); }
      props.setAttribute('marT', '12700'); props.setAttribute('marB', '12700');
    }
    const ext = elements(frame, NS.p, 'xfrm')[0]?.getElementsByTagNameNS(NS.a, 'ext')[0];
    if (ext) ext.setAttribute('cy', String(Math.round(total * ratio)));
  }
}

// ---- 투자사가 많거나 의견이 길 때: 표 행 늘리기 · 글자 줄이기 · 슬라이드 나누기 ----
const EMU_PER_PT = 12700;
const ROW_TOKEN = /\{\{([A-Z]+(?:_[A-Z]+)*)_(\d+)\}\}/g;
const SECTION_TOKEN = /\{\{(?:MARKET|PRODUCT|TEAM|OVERALL|COMMENT|OPINION)_(\d+)\}\}/;

/** 글자 폭을 대략 잡아(한글·한자 1em, 그 밖 0.55em, 띄어쓰기 0.3em) 칸 너비에서 몇 줄이 되는지 센다. */
export function estimateTextLines(text, widthPt, sizePt) {
  const perLine = Math.max(1, widthPt / sizePt);
  return String(text ?? '').split('\n').reduce((sum, line) => {
    let em = 0;
    // 한글 글자 폭: Pretendard·Apple SD Gothic Neo 0.865em, Noto Sans KR·맑은 고딕 약 0.92em → 넓은 쪽(0.92)에 4% 여유
    for (const ch of line) em += /[ᄀ-ᇿ　-鿿가-힣＀-￯]/.test(ch) ? 0.92 : ch === ' ' ? 0.3 : 0.55;
    return sum + Math.max(1, Math.ceil(em * 1.04 / perLine));
  }, 0);
}

/** 행 높이 목록을 한 장에 들어가는 만큼씩 나눈다. 장 수는 최소로 하되 장마다 비슷한 양이 되게 고른다.
 *  한 행이 한 장보다 커도 그 행 혼자 한 장을 쓴다. */
export function planSectionPages(heights, available) {
  const fill = limit => {
    const pages = [];
    let current = [], used = 0;
    heights.forEach((h, i) => {
      if (current.length && used + h > limit) { pages.push(current); current = []; used = 0; }
      current.push(i); used += h;
    });
    if (current.length) pages.push(current);
    return pages;
  };
  const greedy = fill(available);
  if (greedy.length < 2) return greedy;
  // 9행 + 1행처럼 한쪽만 꽉 차지 않게, 같은 장 수 안에서 한 장 한도를 가장 낮춰 본다.
  const total = heights.reduce((a, b) => a + b, 0);
  for (let limit = Math.max(total / greedy.length, ...heights); limit < available; limit += available / 40) {
    const balanced = fill(limit);
    if (balanced.length <= greedy.length) return balanced;
  }
  return greedy;
}

// 양식 표에 칸이 모자라면(기본 양식 10곳) 마지막 번호 행을 복사해 번호를 이어 붙인다.
function extendTableRows(xml, count) {
  let extended = false;
  for (const table of elements(xml, NS.a, 'tbl')) {
    const rows = elements(table, NS.a, 'tr');
    const indexOf = row => { const m = [...row.textContent.matchAll(ROW_TOKEN)].map(x => Number(x[2])); return m.length && m.every(n => n === m[0]) ? m[0] : 0; };
    const max = Math.max(0, ...rows.map(indexOf));
    if (!max || max >= count) continue;
    let last = rows.findLast(row => indexOf(row) === max);
    for (let n = max + 1; n <= count; n++) {
      const copy = last.cloneNode(true);
      for (const t of elements(copy, NS.a, 't')) {
        if (t.textContent.trim() === String(n - 1)) t.textContent = String(n);
        else t.textContent = t.textContent.replace(ROW_TOKEN, (_, key) => `{{${key}_${n}}}`);
      }
      last.parentNode.insertBefore(copy, last.nextSibling);
      last = copy;
    }
    extended = true;
  }
  return extended;
}

/** 의견 표 글자 크기 후보(큰 것부터): 양식 크기 × 1.4 … 0.9, 0.5pt 단위. 14pt보다 작게는 줄이지 않는다(양식이 원래 작으면 그 크기까지). */
export function sectionSizes(baseSize) {
  const floor = Math.min(baseSize, 14);
  return [...new Set([1.4, 1.3, 1.2, 1.1, 1, 0.95, 0.9].map(f => Math.max(floor, Math.round(baseSize * f * 2) / 2)))];
}

const cellWidths = table => elements(table, NS.a, 'gridCol').map(col => Number(col.getAttribute('w')) || 0);
const runSize = node => { const sz = elements(node, NS.a, 'rPr').map(r => Number(r.getAttribute('sz'))).find(Boolean); return sz ? sz / 100 : 18; };
// 의견 글자 크기: 행 안에서 {{..}} 칸이 든 run의 크기(번호 칸 글자 크기와 다를 수 있다 — 기본 양식은 번호 21pt, 의견 16pt).
const tokenSize = row => {
  const run = elements(row, NS.a, 'r').find(r => /\{\{/.test(r.textContent)) || elements(row, NS.a, 'p').find(p => /\{\{/.test(p.textContent));
  return run ? runSize(run) : runSize(row);
};

/**
 * 투자자별 의견 표(MARKET·PRODUCT·COMPANY·종합의견)가 슬라이드를 넘치면
 * 남는 자리만큼 글자를 키우고(최대 1.4배), 넘치면 0.9배까지 줄여 보고, 그래도 넘치면 행을 나눠 같은 모양의 슬라이드를 더 만든다.
 * @returns {Document[]} 첫 장(원본)과 이어지는 장들
 */
function paginateSections(xml, slideHeight, values) {
  if (!slideHeight) return [xml];
  const frame = elements(xml, NS.p, 'graphicFrame').find(f => elements(f, NS.a, 'tr').some(row => SECTION_TOKEN.test(row.textContent)));
  if (!frame) return [xml];
  const top = Number(elements(frame, NS.a, 'off')[0]?.getAttribute('y')) || 0;
  const available = (slideHeight * 0.94 - top) / EMU_PER_PT;
  const table = elements(frame, NS.a, 'tbl')[0];
  const widths = cellWidths(table);
  const rows = elements(table, NS.a, 'tr');
  const fixed = rows.filter(row => !SECTION_TOKEN.test(row.textContent)).reduce((sum, row) => sum + (Number(row.getAttribute('h')) || 0) / EMU_PER_PT, 0);
  const body = rows.filter(row => SECTION_TOKEN.test(row.textContent));
  const baseSize = tokenSize(body[0]);
  const heightAt = size => body.map(row => {
    const minimum = (Number(row.getAttribute('h')) || 0) / EMU_PER_PT;
    const cells = elements(row, NS.a, 'tc');
    const lines = Math.max(1, ...cells.map((cell, i) => {
      const text = cell.textContent.replace(TOKEN, (_, key, n) => values[n ? key + '_' + n : key] ?? '');
      const margin = (Number(elements(cell, NS.a, 'tcPr')[0]?.getAttribute('marL') ?? 91440) + Number(elements(cell, NS.a, 'tcPr')[0]?.getAttribute('marR') ?? 91440)) / EMU_PER_PT;
      return estimateTextLines(text, (widths[i] || 0) / EMU_PER_PT - margin, size);
    }));
    return Math.max(minimum, lines * size * 1.2 + 7.2);
  });
  // 글자 크기: 남는 자리가 있으면 양식 크기(기본 18pt)의 1.4배까지 키우고(빈 아래쪽 대신 읽기 쉬운 글자),
  // 넘치면 0.9배(기본 16pt)까지만 줄여 본다. 그래도 넘치면 같은 모양의 장으로 나누고, 나눈 장 수가 같은 범위에서 가장 큰 크기를 쓴다.
  const sizes = sectionSizes(baseSize);
  const total = candidate => fixed + heightAt(candidate).reduce((a, b) => a + b, 0);
  // 의견 칸만 키우거나 줄인다(번호 칸 글자는 양식 그대로).
  const resize = target => {
    if (target === baseSize) return;
    for (const row of body) for (const cell of elements(row, NS.a, 'tc')) {
      if (!/\{\{/.test(cell.textContent)) continue;
      for (const tag of ['rPr', 'endParaRPr']) for (const node of elements(cell, NS.a, tag)) node.setAttribute('sz', String(Math.round(target * 100)));
    }
  };
  let size = sizes.find(candidate => total(candidate) <= available);
  if (size) { resize(size); return [xml]; }
  const pagesAt = candidate => planSectionPages(heightAt(candidate), available - fixed);
  const fewest = pagesAt(sizes.at(-1)).length;
  size = sizes.find(candidate => pagesAt(candidate).length <= fewest) ?? sizes.at(-1);
  resize(size);
  const groups = pagesAt(size);
  if (groups.length < 2) return [xml];
  const docs = groups.map((_, k) => (k ? xml.cloneNode(true) : xml));
  docs.forEach((doc, k) => {
    const keepRows = new Set(groups[k]);
    const docFrame = elements(doc, NS.p, 'graphicFrame').find(f => elements(f, NS.a, 'tr').some(row => SECTION_TOKEN.test(row.textContent)));
    elements(docFrame, NS.a, 'tr').filter(row => SECTION_TOKEN.test(row.textContent)).forEach((row, i) => { if (!keepRows.has(i)) row.parentNode.removeChild(row); });
    // 이어지는 장은 제목 끝에 (계속)을 붙인다.
    if (k) {
      const title = elements(doc, NS.a, 't').find(t => /투자자별 검토 결과\)?\s*$/.test(t.textContent));
      if (title) title.textContent = title.textContent.replace(/\s*$/, ' (계속)');
    }
  });
  return docs;
}

/**
 * PPT 양식의 {{토큰}} 칸을 채운다.
 * - SLOT_n_* 이름의 도형과 {{..._n}} 표 행은 투자사 수(count)를 넘으면 지운다.
 * - COMMENT_PAGE 표시가 있는 슬라이드에 남은 칸이 없으면 슬라이드째 뺀다.
 * - PAGE_NO 도형은 남은 슬라이드 순서대로 다시 번호를 매긴다.
 */
export async function fillReviewTemplate(template, values, count) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(template);
  const parse = async path => {
    const file = zip.file(path);
    if (!file) throw new Error('PPT 양식 구성이 올바르지 않습니다. 다른 PPTX를 선택하세요.');
    const xml = new DOMParser().parseFromString(await file.async('string'), 'application/xml');
    if (xml.getElementsByTagName('parsererror').length) throw new Error('PPT 양식을 읽을 수 없습니다. 다른 PPTX를 선택하세요.');
    return xml;
  };
  const save = (path, xml) => zip.file(path, new XMLSerializer().serializeToString(xml));
  const presentation = await parse('ppt/presentation.xml');
  const slideHeight = Number(elements(presentation, NS.p, 'sldSz')[0]?.getAttribute('cy')) || 0;
  const presRels = await parse('ppt/_rels/presentation.xml.rels');
  const relById = Object.fromEntries(elements(presRels, NS.rel, 'Relationship').map(rel => [rel.getAttribute('Id'), rel]));
  const order = elements(presentation, NS.p, 'sldId').map(node => {
    const rel = relById[node.getAttributeNS(NS.r, 'id')];
    const target = rel.getAttribute('Target');
    return { node, rel, path: target.startsWith('/') ? target.slice(1) : 'ppt/' + target.replace(/^\.\//, '') };
  });
  const raw = await Promise.all(order.map(({ path }) => zip.file(path)?.async('string') || ''));
  const capacity = Math.max(0, ...raw.flatMap(text => [...text.matchAll(/\{\{(?:INVESTOR|COMMENT|MARKET|OVERALL)_(\d+)\}\}/g)].map(m => Number(m[1]))));
  if (!capacity) throw new Error('PPT 양식에 투자사 칸({{INVESTOR_1}}, {{OVERALL_1}} 등)이 없습니다. 기본 양식을 쓰거나 칸을 지정해 주세요.');
  // 표 행으로 된 칸은 늘릴 수 있다. 도형(SLOT_n_)으로만 된 양식은 칸 수를 넘을 수 없다.
  const growable = raw.some(text => /<a:tr[\s>][\s\S]*?\{\{(?:INVESTOR|COMMENT|MARKET|OVERALL)_\d+\}\}/.test(text));
  if (count > capacity && !growable) throw new Error(`투자사 의견이 ${count}건인데 이 양식에는 ${capacity}곳까지만 들어갑니다. 양식에 칸을 늘려 주세요.`);

  const used = new Set();
  const keep = [];
  for (const slide of order) {
    const xml = await parse(slide.path);
    if (count > capacity) extendTableRows(xml, count);
    let commentPage = false;
    for (const shape of [...elements(xml, NS.p, 'sp'), ...elements(xml, NS.p, 'graphicFrame'), ...elements(xml, NS.p, 'pic')]) {
      if (!shape.parentNode) continue;
      const name = shapeName(shape);
      if (name === 'COMMENT_PAGE') { commentPage = true; shape.parentNode.removeChild(shape); }
      else if (slotIndex(name) > count) shape.parentNode.removeChild(shape);
    }
    for (const row of elements(xml, NS.a, 'tr')) {
      // 번호 붙은 칸이 모두 채울 값이 없는 행(남는 투자사·관심 투자자 행)은 지운다.
      const keys = [...row.textContent.matchAll(/\{\{([A-Z]+(?:_[A-Z]+)*)_(\d+)\}\}/g)].map(m => ({ key: m[1] + '_' + m[2], n: Number(m[2]) }));
      if (keys.length && keys.every(({ key, n }) => n > count || !Object.hasOwn(values, key))) row.parentNode.removeChild(row);
    }
    const hasSlot = [...elements(xml, NS.p, 'sp'), ...elements(xml, NS.p, 'graphicFrame')].some(shape => slotIndex(shapeName(shape)));
    if (commentPage && !hasSlot) { slide.drop = true; continue; }
    paginateSections(xml, slideHeight, values).forEach((doc, k) => {
      for (const paragraph of elements(doc, NS.a, 'p')) replaceInParagraph(paragraph, values, count, used);
      fitTables(doc, slideHeight);
      keep.push(k ? { copyOf: slide, xml: doc } : { ...slide, xml: doc });
    });
  }
  if (!['INVESTOR_1', 'COMMENT_1', 'MARKET_1', 'OVERALL_1'].some(key => used.has(key))) throw new Error('PPT 양식에서 투자사 칸을 채우지 못했습니다. 칸 이름을 확인해 주세요.');

  // 나눠 만든 장(copyOf)을 파일·관계·목록에 등록한다. 발표자 노트 연결은 복사하지 않는다.
  const copies = keep.filter(slide => slide.copyOf);
  const types = copies.length || order.some(slide => slide.drop) ? await parse('[Content_Types].xml') : null;
  if (copies.length) {
    let nextFile = Math.max(0, ...Object.keys(zip.files).map(name => Number(name.match(/^ppt\/slides\/slide(\d+)\.xml$/)?.[1] || 0))) + 1;
    let nextId = Math.max(255, ...elements(presentation, NS.p, 'sldId').map(node => Number(node.getAttribute('id')) || 0)) + 1;
    let nextRel = Math.max(0, ...elements(presRels, NS.rel, 'Relationship').map(rel => Number(rel.getAttribute('Id').replace(/\D/g, '')) || 0)) + 1;
    const lastNode = new Map();
    for (const slide of copies) {
      const source = slide.copyOf;
      const path = `ppt/slides/slide${nextFile++}.xml`;
      const relsXml = await parse(source.path.replace(/([^/]+)$/, '_rels/$1.rels'));
      for (const rel of elements(relsXml, NS.rel, 'Relationship')) if (/notesSlide$/.test(rel.getAttribute('Type'))) rel.parentNode.removeChild(rel);
      save(path.replace(/([^/]+)$/, '_rels/$1.rels'), relsXml);
      const rel = presRels.createElementNS(NS.rel, 'Relationship');
      const rid = 'rId' + nextRel++;
      rel.setAttribute('Id', rid); rel.setAttribute('Type', source.rel.getAttribute('Type')); rel.setAttribute('Target', path.replace(/^ppt\//, ''));
      presRels.documentElement.appendChild(rel);
      const node = presentation.createElementNS(NS.p, 'p:sldId');
      node.setAttribute('id', String(nextId++)); node.setAttributeNS(NS.r, 'r:id', rid);
      const after = lastNode.get(source) || source.node;
      after.parentNode.insertBefore(node, after.nextSibling);
      lastNode.set(source, node);
      const override = types.createElementNS(NS.ct, 'Override');
      override.setAttribute('PartName', '/' + path);
      override.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml');
      types.documentElement.appendChild(override);
      Object.assign(slide, { path, node, rel });
    }
  }

  keep.forEach((slide, index) => {
    for (const shape of elements(slide.xml, NS.p, 'sp')) if (shapeName(shape) === 'PAGE_NO') {
      const runs = elements(shape, NS.a, 't');
      runs.forEach((run, i) => { run.textContent = i ? '' : String(index + 1); });
    }
    save(slide.path, slide.xml);
  });

  const dropped = order.filter(slide => slide.drop);
  if (dropped.length || copies.length) {
    for (const slide of dropped) {
      slide.node.parentNode.removeChild(slide.node);
      slide.rel.parentNode.removeChild(slide.rel);
      zip.remove(slide.path);
      zip.remove(slide.path.replace(/([^/]+)$/, '_rels/$1.rels'));
      for (const item of elements(types, NS.ct, 'Override')) if (item.getAttribute('PartName') === '/' + slide.path) item.parentNode.removeChild(item);
    }
    save('ppt/presentation.xml', presentation);
    save('ppt/_rels/presentation.xml.rels', presRels);
    save('[Content_Types].xml', types);
  }
  const blob = await zip.generateAsync({ type: 'blob', mimeType: PPTX_TYPE, compression: 'DEFLATE' });
  return { blob, slides: keep.length };
}

export async function loadDefaultTemplate() {
  const response = await fetch(REVIEW_TEMPLATE_URL);
  if (!response.ok) throw new Error('기본 PPT 양식을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.');
  return response.arrayBuffer();
}
