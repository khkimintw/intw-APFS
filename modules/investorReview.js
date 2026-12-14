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

export function isReviewEligible(company, now = new Date()) {
  if (!company || company.status === '포기') return false;
  if (company.ir_scheduled_at) return company.ir_confirmed && Date.parse(company.ir_scheduled_at) <= now.getTime();
  const day = companyIRDate(company, koreaDate(now));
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
    CONSULTANT: consultant || '인트윈', INVESTOR_COUNT: String(summary.count), AVG_SCORE: summary.mean === '-' ? summary.average : summary.mean,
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
  if (count > capacity) throw new Error(`투자사 의견이 ${count}건인데 이 양식에는 ${capacity}곳까지만 들어갑니다. 양식에 칸을 늘려 주세요.`);

  const used = new Set();
  const keep = [];
  for (const slide of order) {
    const xml = await parse(slide.path);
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
    for (const paragraph of elements(xml, NS.a, 'p')) replaceInParagraph(paragraph, values, count, used);
    fitTables(xml, slideHeight);
    keep.push({ ...slide, xml });
  }
  if (!['INVESTOR_1', 'COMMENT_1', 'MARKET_1', 'OVERALL_1'].some(key => used.has(key))) throw new Error('PPT 양식에서 투자사 칸을 채우지 못했습니다. 칸 이름을 확인해 주세요.');

  keep.forEach((slide, index) => {
    for (const shape of elements(slide.xml, NS.p, 'sp')) if (shapeName(shape) === 'PAGE_NO') {
      const runs = elements(shape, NS.a, 't');
      runs.forEach((run, i) => { run.textContent = i ? '' : String(index + 1); });
    }
    save(slide.path, slide.xml);
  });

  const dropped = order.filter(slide => slide.drop);
  if (dropped.length) {
    const types = await parse('[Content_Types].xml');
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
