// 농금원 주간 보고 '투자전지원사업 관리일지' XLSX.
// 예전에는 Raw Data 탭에 행을 손으로 추가하면 나머지 탭이 채워졌다. 이제는 DB 기록으로 정해진 양식(빈 템플릿)의
// 각 탭을 채우고, 원본과 같은 암호(2026)를 걸어 내려준다. DB에 없는 값(투자상담 건수, 투자 후 지원사업 등)은 비워 둔다.
import { normalizeIntakeDate } from './intakeDate.js';
import { companyIRDate, koreaDate } from './operationsDashboard.js';
import { reviewSummary } from './investorReview.js';

export const LOG_TEMPLATE_URL = '/templates/management-log-template.xlsx';
export const LOG_TEMPLATE_PATH = 'public/templates/management-log-template.xlsx';
export const LOG_PASSWORD = '2026';
export const LOG_SHEETS = Object.freeze({
  raw: '투자 전 지원사업(Raw Data)', coaching: '1. 현장코칭', consulting: '2. 맞춤형 컨설팅',
  ir: '3. 사업설명회(IR)_투자 전', after: '4. 사업설명회(IR)_투자 후',
});
// 템플릿에서 서식 견본으로 남겨 둔 첫 데이터 행과 열 범위
const LAYOUT = { raw: [3, 18], coaching: [3, 9], consulting: [3, 24], ir: [3, 18] };

const PROVINCES = [
  ['서울', /^서울/], ['인천', /^인천/], ['경기', /^경기/], ['강원', /^강원/], ['세종', /^세종/], ['대전', /^대전/],
  ['충북', /^(충북|충청북)/], ['충남', /^(충남|충청남)/], ['전북', /^(전북|전라북)/], ['전남', /^(전남|전라남)/], ['광주', /^광주/],
  ['경북', /^(경북|경상북)/], ['경남', /^(경남|경상남)/], ['대구', /^대구/], ['울산', /^울산/], ['부산', /^부산/], ['제주', /^제주/],
];
const CAPITAL = new Set(['서울', '인천', '경기']);
const norm = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, '');
const payloadValue = (company, pattern) => {
  const payload = company?.source_payload;
  if (!payload || typeof payload !== 'object') return '';
  const key = Object.keys(payload).find(name => pattern.test(norm(name)));
  return key == null ? '' : String(payload[key] ?? '').trim();
};
/** 주소 첫머리로 시·도 약칭(서울·경기·충북…). 주소가 없으면 원본 엑셀의 권역 값. */
export function province(company) {
  const address = String(company?.address || '').trim();
  const hit = PROVINCES.find(([, pattern]) => pattern.test(address));
  if (hit) return hit[0];
  const fromSheet = payloadValue(company, /^(권역|지역)$/);
  return PROVINCES.find(([name]) => fromSheet.startsWith(name))?.[0] || '';
}
export const capitalArea = name => (!name ? '' : CAPITAL.has(name) ? '수도권' : '지방');

/** 'YYYY-MM-DD' → 엑셀 날짜 일련번호(시간대와 무관). 날짜가 아니면 null. */
export function excelSerial(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
  if (!m) return null;
  return (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000;
}
const monthLabel = day => (day ? `${Number(day.slice(5, 7))}월` : '');
const roundName = round => (round ? `정기 ${round}차 사업설명회` : '사업설명회');
const mode = values => {
  const counts = new Map();
  for (const value of values.filter(Boolean)) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
};
const birthYear = value => { const m = /(\d{4})/.exec(String(value || '')); return m ? Number(m[1]) : ''; };
const yearNumber = value => { const n = Number(String(value || '').trim()); return Number.isInteger(n) && n > 1800 ? n : String(value || '').trim(); };
const pending = day => (day ? `(${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} 예정)` : '(협의중)');

/** IR 발표일(회차 일정 우선, 없으면 기업별 IR 일정). */
function irDay(company, rounds, today) {
  const event = company.ir_round && rounds.find(item => item.kind === 'presentation' && item.round_number === company.ir_round);
  if (event?.starts_at) return { day: koreaDate(new Date(event.starts_at)), event };
  const day = companyIRDate(company, today);
  return day ? { day, event: null } : null;
}
const hadIR = company => company.status !== '포기' && Boolean(company.ir_confirmed || company.ir_direct || company.ir_round || company.ir_scheduled_at);

/**
 * DB 기록 → 탭별 행(값 배열). 순수 함수라 서버·브라우저·테스트에서 같은 결과를 낸다.
 * companies: 연락처가 가려지지 않은 관리자 기록, sessions: 상담 회차, rounds: ir_events, reviews: 검토 의견서 기록.
 */
export function buildLogRows({ companies = [], sessions = [], rounds = [], reviews = [], asOf }) {
  const today = asOf || koreaDate();
  const byId = new Map(companies.map(company => [company.id, company]));
  const intake = company => normalizeIntakeDate(company.intake_date, company.program_year);

  const raw = companies
    .filter(company => { const day = intake(company); return !/^\d{4}-\d{2}-\d{2}$/.test(day) || day <= today; })
    .sort((a, b) => (intake(a) || '9999').localeCompare(intake(b) || '9999') || String(a.created_at || '').localeCompare(String(b.created_at || '')))
    .map((company, index) => {
      const day = intake(company);
      return [index + 1, excelSerial(day) ?? day, company.business_registration_number || '', company.business_name || '',
        company.representative_name || '', company.representative_phone || '', company.representative_email || '',
        birthYear(company.representative_birth_year), company.representative_gender || '',
        company.contact_name || '', company.contact_phone || '', company.contact_email || '',
        yearNumber(company.founded_year), company.address || '', province(company), company.business_summary || '',
        payloadValue(company, /수출/), payloadValue(company, /상담경로|유입경로/)];
    });

  const dated = session => /^\d{4}-\d{2}-\d{2}$/.test(session.scheduled_on || '') ? session.scheduled_on : '';
  const own = sessions.filter(session => byId.has(session.company_id) && byId.get(session.company_id).status !== '포기');
  const order = (a, b) => (dated(a) || '9999').localeCompare(dated(b) || '9999');

  const coaching = own.filter(session => session.kind === 'diagnosis').sort(order).map((session, index) => {
    const company = byId.get(session.company_id), day = dated(session), done = day && day <= today;
    return [index + 1, done ? monthLabel(day) : '', done ? excelSerial(day) : pending(day), company.business_registration_number || '',
      company.business_name || '', company.representative_name || '', '', province(company), company.contact_name || company.representative_name || ''];
  });

  const consultingByCompany = new Map();
  for (const session of own.filter(item => item.kind === 'consulting' && item.round_number >= 1 && item.round_number <= 4)) {
    if (!consultingByCompany.has(session.company_id)) consultingByCompany.set(session.company_id, []);
    consultingByCompany.get(session.company_id).push(session);
  }
  const firstDay = list => list.map(dated).filter(Boolean).sort()[0] || '9999';
  const consulting = [...consultingByCompany].sort(([, a], [, b]) => firstDay(a).localeCompare(firstDay(b))).map(([id, list], index) => {
    const company = byId.get(id);
    const cells = [1, 2, 3, 4].flatMap(round => {
      const session = list.find(item => item.round_number === round);
      if (!session) return ['', '', ''];
      const day = dated(session), done = day && day <= today;
      return [done ? monthLabel(day) : '', done ? excelSerial(day) : pending(day), session.remote ? '비대면' : '대면'];
    });
    return [index + 1, company.business_registration_number || '', company.business_name || '', company.representative_name || '', '',
      province(company), company.reapplicant ? '재도전' : '', company.ir_round ? roundName(company.ir_round) : '', '', '', '', '', ...cells];
  });

  const latestReview = new Map();
  for (const run of [...reviews].filter(run => run?.company_id && run.status !== 'failed' && Array.isArray(run.rows) && run.rows.length)
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))) if (!latestReview.has(run.company_id)) latestReview.set(run.company_id, run);
  const irItems = companies.filter(hadIR).map(company => ({ company, ...(irDay(company, rounds, today) || {}) }))
    .filter(item => item.day && item.day <= today)
    .sort((a, b) => a.day.localeCompare(b.day) || (a.company.ir_round || 0) - (b.company.ir_round || 0) || a.company.business_name.localeCompare(b.company.business_name, 'ko'));
  const groupKey = item => item.day + ':' + (item.company.ir_round || '');
  const themes = new Map();
  for (const item of irItems) { const key = groupKey(item); if (!themes.has(key)) themes.set(key, []); themes.get(key).push(item.company.theme); }
  const irGroups = [];
  const ir = irItems.map((item, index) => {
    const { company, day, event } = item, key = groupKey(item);
    const theme = mode(themes.get(key));
    const title = event?.title || roundName(company.ir_round);
    const last = irGroups[irGroups.length - 1];
    if (last?.key === key) last.end = index; else irGroups.push({ key, start: index, end: index });
    const run = latestReview.get(company.id), summary = run ? reviewSummary(run.rows) : null;
    return [index + 1, '투자 전 지원사업', company.business_registration_number || '', company.business_name || '', monthLabel(day), excelSerial(day),
      theme && !title.includes(theme) ? `${title} (${theme})` : title, '', '', '',
      company.representative_name || '', company.representative_phone || '', company.contact_name || '', company.contact_phone || '', company.contact_email || '',
      summary && summary.mean !== '-' ? Number(summary.mean) : '', summary ? summary.count : '', summary ? (summary.followupYes || '-') : ''];
  });
  return { raw, coaching, consulting, ir, irGroups };
}

const columnName = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

/** 견본 행의 서식을 복사하며 값을 쓴다. xlsx-populate의 내부 _styleId를 그대로 옮긴다. */
function writeRows(sheet, [sampleRow, width], rows) {
  const styles = Array.from({ length: width }, (_, i) => sheet.cell(sampleRow, i + 1)._styleId);
  const height = sheet.row(sampleRow).height();
  rows.forEach((values, r) => {
    const row = sampleRow + r;
    if (height) sheet.row(row).height(height);
    for (let c = 0; c < width; c++) {
      const cell = sheet.cell(row, c + 1);
      if (styles[c] !== undefined) cell._styleId = styles[c];
      const value = values[c];
      cell.value(value === '' || value === null || value === undefined ? undefined : value);
    }
  });
  const last = sampleRow + Math.max(rows.length, 1) - 1;
  // 템플릿에 이미 있는 필터의 범위만 넓힌다. sheet.autoFilter()는 필터를 하나 더 만들어 Excel이 '복구'를 요구한다.
  const filter = (sheet._node?.children || []).find(child => child?.name === 'autoFilter');
  if (filter) {
    filter.attributes.ref = `A${sampleRow - 1}:${columnName(width)}${last}`;
    filter.children = (filter.children || []).filter(child => child?.name !== 'sortState');
  }
  return last;
}

/** 템플릿(ArrayBuffer/Buffer)에 행을 채워 암호를 건 파일을 돌려준다(브라우저: Blob, Node: Buffer). */
export async function writeManagementLog(XlsxPopulate, template, rows, { password = LOG_PASSWORD } = {}) {
  const workbook = await XlsxPopulate.fromDataAsync(template);
  writeRows(workbook.sheet(LOG_SHEETS.raw), LAYOUT.raw, rows.raw);
  writeRows(workbook.sheet(LOG_SHEETS.coaching), LAYOUT.coaching, rows.coaching);
  writeRows(workbook.sheet(LOG_SHEETS.consulting), LAYOUT.consulting, rows.consulting);
  const irSheet = workbook.sheet(LOG_SHEETS.ir);
  writeRows(irSheet, LAYOUT.ir, rows.ir);
  for (const group of rows.irGroups || []) {
    if (group.end > group.start) irSheet.range(`G${LAYOUT.ir[0] + group.start}:G${LAYOUT.ir[0] + group.end}`).merged(true);
  }
  return workbook.outputAsync(password ? { password } : undefined);
}

/** '투자전지원사업 관리일지_12.11.xlsx' (기준일의 월.일) */
export const managementLogFilename = asOf => `투자전지원사업 관리일지_${Number(asOf.slice(5, 7))}.${asOf.slice(8, 10)}.xlsx`;
