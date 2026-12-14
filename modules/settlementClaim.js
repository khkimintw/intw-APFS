// 분기 '세부 청구내역' XLSX(기업진단·맞춤형 컨설팅·사업설명회 3개 탭).
// 템플릿은 원본 청구내역에서 데이터 행을 걷어 내고 견본 행 1줄 + 아래 합계·단가 표만 남긴 것이다.
// 데이터 행 수만큼 아래 표를 내리고, 표의 수식(COUNTA 범위, 합계 참조)도 같이 옮긴다.
import { companyIRDate, koreaDate } from './operationsDashboard.js';
import { excelSerial, province, capitalArea } from './managementLog.js';

export const CLAIM_TEMPLATE_URL = '/templates/settlement-claim-template.xlsx';
export const CLAIM_PRICES = Object.freeze({ diagnosis: 420000, consulting: 420000, consultingRemote: 210000, irDeck: 420000, presentation: 3560000 });
const SHEETS = ['1. 기업진단_청구내역', '2. 컨설팅_청구내역', '3. 사업설명회(IR)_청구내역'];

/** 회차 한 건의 외부용(농금원 청구) 단가 */
export const claimPrice = session => session.kind === 'diagnosis' ? CLAIM_PRICES.diagnosis
  : session.kind === 'consulting' && session.round_number >= 1 && session.round_number <= 4 ? (session.remote ? CLAIM_PRICES.consultingRemote : CLAIM_PRICES.consulting) : 0;

export function quarterRange(quarter) {
  const m = /^(\d{4})-Q([1-4])$/.exec(quarter || '');
  if (!m) throw new Error('분기를 확인하세요.');
  const year = Number(m[1]), q = Number(m[2]), first = (q - 1) * 3 + 1;
  const pad = n => String(n).padStart(2, '0');
  const end = new Date(Date.UTC(year, first + 2, 0)).toISOString().slice(0, 10);
  return { year, q, start: `${year}-${pad(first)}-01`, end, months: [first, first + 1, first + 2] };
}
const monthOf = day => Number(day.slice(5, 7));
const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '');

/** 기간 안 회차·IR 일정 → 탭별 행 */
export function buildClaimRows({ companies = [], sessions = [], rounds = [], peopleById = {}, quarter, asOf, onlyReported = false }) {
  const range = quarterRange(quarter);
  const end = asOf && asOf < range.end ? asOf : range.end;
  const byId = new Map(companies.map(company => [company.id, company]));
  const consultant = company => peopleById[company.consultant_id]?.display_name || '';
  const inRange = session => isDay(session.scheduled_on) && session.scheduled_on >= range.start && session.scheduled_on <= end
    && byId.has(session.company_id) && (!onlyReported || session.report_status === '제출 완료');
  const today = koreaDate();
  const irOf = company => {
    if (!(company.ir_confirmed || company.ir_direct || company.ir_round || company.ir_scheduled_at)) return '';
    const event = company.ir_round && rounds.find(item => item.kind === 'presentation' && item.round_number === company.ir_round);
    return event?.starts_at ? koreaDate(new Date(event.starts_at)) : companyIRDate(company, today);
  };

  const diagnosis = sessions.filter(item => item.kind === 'diagnosis' && inRange(item))
    .sort((a, b) => a.scheduled_on.localeCompare(b.scheduled_on) || byId.get(a.company_id).business_name.localeCompare(byId.get(b.company_id).business_name, 'ko'))
    .map((session, index) => {
      const company = byId.get(session.company_id), ir = irOf(company);
      return { month: monthOf(session.scheduled_on), values: [index + 1, `${monthOf(session.scheduled_on)}월`, excelSerial(ir) ?? '', ir ? company.theme || '' : '',
        company.business_name, consultant(company), excelSerial(session.scheduled_on), capitalArea(province(company))] };
    });

  const groups = new Map();
  for (const session of sessions.filter(item => item.kind === 'consulting' && item.round_number >= 1 && item.round_number <= 4 && inRange(item))) {
    if (!groups.has(session.company_id)) groups.set(session.company_id, []);
    groups.get(session.company_id).push(session);
  }
  const first = list => list.map(item => item.scheduled_on).sort()[0];
  const consulting = [...groups].sort(([, a], [, b]) => first(a).localeCompare(first(b))).map(([id, list], index) => {
    const company = byId.get(id), ir = irOf(company), area = province(company);
    const visits = Array(8).fill('');
    for (const session of list) visits[(session.round_number - 1) * 2 + (session.remote ? 1 : 0)] = excelSerial(session.scheduled_on);
    return [index + 1, excelSerial(ir) ?? '', ir ? company.theme || '' : '', area ? `${capitalArea(area)}(${area})` : '', company.business_name, consultant(company), ...visits, ''];
  });

  const presentations = rounds.filter(event => event.kind === 'presentation' && event.starts_at)
    .map(event => ({ event, day: koreaDate(new Date(event.starts_at)) }))
    .filter(item => item.day >= range.start && item.day <= end)
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(({ event, day }, index) => {
      const themes = companies.filter(company => event.round_number && company.ir_round === event.round_number).map(company => company.theme).filter(Boolean);
      const counts = themes.reduce((map, theme) => map.set(theme, (map.get(theme) || 0) + 1), new Map());
      const theme = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      return [index + 1, event.title || (event.round_number ? `정기 ${event.round_number}차 사업설명회` : '사업설명회'), excelSerial(day), theme, ''];
    });
  return { range: { ...range, end }, diagnosis, consulting, presentations };
}

const REF = /(\$?)([A-Z]{1,3})(\$?)(\d+)(?::(\$?)([A-Z]{1,3})(\$?)(\d+))?/g;
/** 수식 안 셀 참조의 행 번호를 옮긴다. map(row, 'start'|'end') → 새 행 */
export function shiftFormula(formula, map) {
  return formula.replace(REF, (all, d1, c1, d2, r1, d3, c2, d4, r2) => r2
    ? `${d1}${c1}${d2}${map(Number(r1), 'start')}:${d3}${c2}${d4}${map(Number(r2), 'end')}`
    : `${d1}${c1}${d2}${map(Number(r1), 'start')}`);
}

// 아래 표(합계·단가) 한 덩어리를 기억했다가 새 위치에 다시 쓴다.
function snapshot(sheet, from, to, width) {
  const cells = [];
  for (let r = from; r <= to; r++) for (let c = 1; c <= width; c++) {
    const cell = sheet.cell(r, c);
    cells.push({ r, c, styleId: cell._styleId, formula: cell.formula(), value: cell.formula() ? undefined : cell.value() });
  }
  const heights = Array.from({ length: to - from + 1 }, (_, i) => sheet.row(from + i).height());
  const merges = Object.keys(sheet._mergeCells).filter(ref => { const row = Number(/\d+/.exec(ref)[0]); return row >= from && row <= to; });
  return { from, to, cells, heights, merges };
}
function clear(sheet, block) {
  for (const ref of block.merges) sheet.range(ref).merged(false);
  for (const { r, c } of block.cells) { const cell = sheet.cell(r, c); cell.value(undefined); }
}
function place(sheet, block, offset, map) {
  for (const { r, c, styleId, formula, value } of block.cells) {
    const cell = sheet.cell(r + offset, c);
    if (styleId !== undefined) cell._styleId = styleId;
    if (formula) cell.formula(shiftFormula(formula, map)); else cell.value(value);
  }
  block.heights.forEach((height, i) => { if (height) sheet.row(block.from + i + offset).height(height); });
  for (const ref of block.merges) sheet.range(ref.replace(/\d+/g, n => String(Number(n) + offset))).merged(true);
}
function fill(sheet, row, width, values, styles) {
  for (let c = 1; c <= width; c++) {
    const cell = sheet.cell(row, c);
    if (styles[c - 1] !== undefined) cell._styleId = styles[c - 1];
    const value = values?.[c - 1];
    cell.value(value === '' || value == null ? undefined : value);
  }
}
const styleRow = (sheet, row, width) => Array.from({ length: width }, (_, i) => sheet.cell(row, i + 1)._styleId);

// 견본 1행(sample) + 그 아래 표(from~to): 데이터 N행을 쓰고 표를 N-1행 내린다.
function fillWithFooter(sheet, { sample, footerFrom, footerTo, width }, rows, perRow) {
  const count = Math.max(rows.length, 1), offset = count - 1, last = sample + count - 1;
  const footer = snapshot(sheet, footerFrom, footerTo, width), styles = styleRow(sheet, sample, width);
  clear(sheet, footer);
  for (const ref of Object.keys(sheet._mergeCells)) if (Number(/\d+/.exec(ref)[0]) === sample) sheet.range(ref).merged(false);
  rows.forEach((values, i) => { fill(sheet, sample + i, width, values, styles); perRow?.(sample + i, i); });
  if (!rows.length) fill(sheet, sample, width, [], styles);
  place(sheet, footer, offset, (row, side) => row === sample && side === 'end' ? last : row > sample ? row + offset : row);
  return last;
}

export async function writeSettlementClaim(XlsxPopulate, template, data) {
  const workbook = await XlsxPopulate.fromDataAsync(template);
  const { year, q } = data.range;
  const label = `(${year}년 ${q}/4분기) ${year} 투자 전 지원사업`;
  const [diag, cons, ir] = SHEETS.map(name => workbook.sheet(name));

  diag.cell('A1').value(`${label}_기업진단(현장코칭) 기업별 청구내역`);
  // 진단일(G)은 원본에서 위원 이름 칸이라 글자 서식이다. IR 날짜(C)와 같은 날짜 서식을 쓴다.
  const dateStyle = diag.cell('C5')._styleId;
  fillWithFooter(diag, { sample: 5, footerFrom: 6, footerTo: 14, width: 13 }, data.diagnosis.map(item => item.values));
  data.diagnosis.forEach((_, i) => { diag.cell(5 + i, 7)._styleId = dateStyle; });
  let start = 0;
  data.diagnosis.forEach((item, i) => {
    const next = data.diagnosis[i + 1];
    if (next?.month === item.month) { diag.cell(5 + i + 1, 2).value(undefined); return; }
    if (i > start) diag.range(`B${5 + start}:B${5 + i}`).merged(true);
    start = i + 1;
  });

  cons.cell('A1').value(`${label}_맞춤형 컨설팅 기업별 청구내역`);
  fillWithFooter(cons, { sample: 5, footerFrom: 6, footerTo: 14, width: 16 }, data.consulting, row => cons.range(`O${row}:P${row}`).merged(true));

  ir.cell('A1').value(`(${year}년 ${q}/4분기) 투자 전 지원사업_사업설명회 청구내역`);
  // 사업설명회 탭: 행사 목록(3행~) → 총계·단가(4~8행) → 행사별 금액(9행, 행사 수만큼) → 횟수·청구금액(10~11행)
  const events = data.presentations, n = Math.max(events.length, 1), offset = n - 1;
  const partA = snapshot(ir, 4, 8, 5), perEvent = snapshot(ir, 9, 9, 5), partB = snapshot(ir, 10, 11, 5), styles = styleRow(ir, 3, 5);
  for (const block of [partA, perEvent, partB]) clear(ir, block);
  events.forEach((values, i) => fill(ir, 3 + i, 5, values, styles));
  if (!events.length) fill(ir, 3, 5, [], styles);
  const unitRow = 8 + offset, eventFrom = 9 + offset, eventTo = eventFrom + n - 1;
  const map = (row, side) => row === 3 && side === 'end' ? 2 + n : row === 9 ? (side === 'end' ? eventTo : eventFrom) : row >= 10 ? row + offset + n - 1 : row >= 4 ? row + offset : row;
  place(ir, partA, offset, map);
  for (let i = 0; i < n; i++) {
    place(ir, perEvent, offset + i, map);
    if (!events[i]) continue;
    ir.cell(eventFrom + i, 2).value(events[i][1]);
    ir.cell(eventFrom + i, 3).formula(`$C$${unitRow}`);
  }
  place(ir, partB, offset + n - 1, map);
  return workbook.outputAsync();
}

export const settlementClaimFilename = range =>
  `${String(range.year).slice(2)}년 ${range.q}분기(${range.months[0]}~${range.months[2]}월) 투자 전 지원사업_세부 청구내역.xlsx`;
