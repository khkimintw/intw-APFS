// 월간 보고서 발송(농금원): 기업진단 보고서·컨설팅 보고서를 달마다 ZIP 2개로 묶어 메일로 보낸다.
// 서버·브라우저·가상 화면·테스트가 같이 쓰는 순수 함수만 둔다.
//
// 어느 달에 넣을지(정산과 같은 기준): 회차의 방문일(consultation_sessions.scheduled_on)이 그 달인 경영체.
//   · 진단 회차가 그 달 → 기업진단 보고서 목록, 컨설팅 회차가 그 달 → 컨설팅 보고서 목록(경영체당 1줄).
//   · 그 달에 방문은 없지만 보고서를 그 달에 올린 경영체도 목록에 보이되, 기본으로는 빼 둔다(체크하면 포함).
// 어떤 파일을 쓸지: 그 종류의 가장 최근 보고서 버전(consulting_report_versions). 버전이 없으면 그 달 회차에 올린 예전 회차 파일.

export const KINDS = Object.freeze([
  { id: 'diagnosis', label: '기업진단 보고서', fileLabel: '기업진단보고서', zipNo: 1 },
  { id: 'consulting', label: '컨설팅 보고서', fileLabel: '컨설팅보고서', zipNo: 2 },
]);
export const kindOf = id => KINDS.find(kind => kind.id === id) || null;
export const MAX_TOTAL_BYTES = 25 * 1024 * 1024; // 첨부 합계 한도(메일 공급자 한도보다 여유 있게)
export const MAX_RECIPIENTS = 10;
export const DEFAULT_DUE_DAY = 5; // 지난달 보고서를 이 날까지 보내지 않으면 알림
export const BUCKETS = Object.freeze({ version: 'report-versions', session: 'consultation-reports', extra: 'monthly-report-files' });

const pad = n => String(n).padStart(2, '0');
const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '');
export const isMonth = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value || '');

/** 한국 시간 날짜(YYYY-MM-DD) */
export function kstDay(date = new Date()) {
  const time = date instanceof Date ? date.getTime() : Date.parse(date);
  if (!Number.isFinite(time)) return '';
  return new Date(time + 9 * 3600000).toISOString().slice(0, 10);
}
export function shiftMonth(month, delta) {
  const [year, mon] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, mon - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
}
export function monthRange(month) {
  if (!isMonth(month)) throw new Error('달을 YYYY-MM으로 골라 주세요.');
  const [year, mon] = month.split('-').map(Number);
  return { start: `${month}-01`, end: new Date(Date.UTC(year, mon, 0)).toISOString().slice(0, 10) };
}
export const monthLabel = month => (isMonth(month) ? `${Number(month.slice(0, 4))}년 ${Number(month.slice(5))}월` : '');

/**
 * 처음 열 때 고를 달: 지난달. 지난달을 이미 보냈으면 이번 달.
 * history: monthly_report_mails 행(status 'sent'만 셈)
 */
export function defaultMonth(today, history = []) {
  const current = (isDay(today) ? today : kstDay()).slice(0, 7);
  const previous = shiftMonth(current, -1);
  return sentFor(history, previous).length ? current : previous;
}
export const sentFor = (history = [], month) => history.filter(row => row.month === month && row.status === 'sent');
/** 같은 달을 이미 보냈으면 경고 문구 */
export function duplicateWarning(history, month) {
  const sent = sentFor(history, month);
  if (!sent.length) return '';
  const last = [...sent].sort((a, b) => String(b.sent_at || b.created_at || '').localeCompare(String(a.sent_at || a.created_at || '')))[0];
  return `${monthLabel(month)} 보고서는 이미 ${sent.length}번 보냈습니다(마지막 ${kstDay(last.sent_at || last.created_at)}). 다시 보내면 같은 메일이 한 번 더 갑니다.`;
}
/** 알림을 띄울지: 기한(매달 dueDay일)이 지났는데 지난달 메일을 아직 안 보냄 */
export function reminderDue(today, history = [], dueDay = DEFAULT_DUE_DAY) {
  if (!isDay(today)) return null;
  const previous = shiftMonth(today.slice(0, 7), -1);
  if (Number(today.slice(8, 10)) < dueDay || sentFor(history, previous).length) return null;
  return { month: previous, late: Number(today.slice(8, 10)) >= dueDay + 5 };
}

// ── 파일 이름 ──
const CORP_WORDS = /(농업회사법인|영농조합법인|어업회사법인|영어조합법인|농업법인|주식회사|유한회사|협동조합|사단법인|재단법인|\(주\)|㈜|\(유\)|\(농\)|\(영\))/g;
/** 파일 이름에 넣을 경영체 이름: 법인 표기·파일에 못 쓰는 글자를 뺀다. */
export function shortCompanyName(name) {
  const cleaned = String(name || '').normalize('NFC').replace(CORP_WORDS, ' ')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/[_\s]+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
  return (cleaned || '이름없음').replace(/ /g, '').slice(0, 60);
}
export const extensionOf = name => ((/\.([a-z0-9]{1,6})$/i.exec(String(name || '')) || [])[1] || '').toLowerCase();
export function reportFileName(number, companyName, kindId, originalName = 'x.pdf') {
  const ext = extensionOf(originalName) || 'pdf';
  return `${number}. ${shortCompanyName(companyName)}_${kindOf(kindId)?.fileLabel || '보고서'}.${ext}`;
}
export function zipFileName(kindId, month) {
  const kind = kindOf(kindId);
  return `${kind.zipNo}. ${kind.fileLabel}_${month}.zip`;
}

// ── 목록 ──
const newest = (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''));
/**
 * 그 달 목록. versions: consulting_report_versions 행(storage_path 포함), sessions: report_file_path 포함.
 * consultantName(company) → 담당 컨설턴트 이름
 * 돌려주는 줄: { key, kind, company_id, company, consultant, reason, reportDate, source, sourceId, bucket, path, originalName, size, include, warnings[] }
 */
export function buildMonthlyLists({ month, companies = [], sessions = [], versions = [], consultantName = () => '' }) {
  const { start, end } = monthRange(month);
  const inMonth = day => isDay(day) && day >= start && day <= end;
  const byId = new Map(companies.map(company => [company.id, company]));
  const out = {};
  for (const kind of KINDS) {
    const rows = new Map();
    for (const session of sessions) {
      if (session.kind !== kind.id || !inMonth(session.scheduled_on) || !byId.has(session.company_id)) continue;
      const row = rows.get(session.company_id) || { visits: [], uploads: [] };
      row.visits.push(session); rows.set(session.company_id, row);
    }
    for (const version of versions) {
      if (version.kind !== kind.id || !byId.has(version.company_id) || !inMonth(kstDay(version.created_at))) continue;
      const row = rows.get(version.company_id) || { visits: [], uploads: [] };
      row.uploads.push(version); rows.set(version.company_id, row);
    }
    const list = [...rows].map(([companyId, { visits, uploads }]) => {
      const company = byId.get(companyId);
      const latest = versions.filter(item => item.company_id === companyId && item.kind === kind.id).sort(newest)[0] || null;
      const legacy = visits.filter(item => item.report_file_path).sort((a, b) => String(b.report_file_uploaded_at || '').localeCompare(String(a.report_file_uploaded_at || '')))[0] || null;
      const file = latest
        ? { source: 'version', sourceId: latest.id, bucket: BUCKETS.version, path: latest.storage_path || '', originalName: latest.file_name, size: Number(latest.file_size) || 0, uploadedAt: latest.created_at }
        : legacy ? { source: 'session', sourceId: legacy.id, bucket: BUCKETS.session, path: legacy.report_file_path, originalName: legacy.report_file_name || 'report.pdf', size: Number(legacy.report_file_size) || 0, uploadedAt: legacy.report_file_uploaded_at }
          : { source: 'none', sourceId: null, bucket: '', path: '', originalName: '', size: 0, uploadedAt: null };
      const visitDays = visits.map(item => item.scheduled_on).sort();
      const warnings = [];
      if (file.source === 'none') warnings.push('올린 보고서 파일이 없습니다');
      else if (extensionOf(file.originalName) !== 'pdf') warnings.push(`PDF가 아닙니다(${extensionOf(file.originalName) || '확장자 없음'})`);
      if (uploads.length > 1) warnings.push(`이 달에 올린 파일이 ${uploads.length}개입니다. 가장 최근 파일을 씁니다`);
      if (kind.id === 'consulting' && visits.length > 1) warnings.push(`이 달 방문 ${visits.length}회(${visits.map(item => item.round_number + '차').join('·')})`);
      if (company.status === '포기') warnings.push('포기한 경영체입니다');
      return {
        key: `${kind.id}:${companyId}`, kind: kind.id, company_id: companyId, company: company.business_name || '', consultant: consultantName(company) || '',
        reason: visits.length ? 'visit' : 'upload', reportDate: visitDays[visitDays.length - 1] || kstDay(uploads.sort(newest)[0]?.created_at),
        rounds: visits.map(item => item.round_number).filter(Boolean),
        ...file, include: visits.length > 0 && file.source !== 'none', warnings,
      };
    });
    out[kind.id] = list.sort((a, b) => (a.reason === b.reason ? 0 : a.reason === 'visit' ? -1 : 1) || String(a.reportDate).localeCompare(String(b.reportDate)) || a.company.localeCompare(b.company, 'ko'));
  }
  return out;
}

/**
 * 고른 줄(+직접 올린 파일)을 번호 순서대로 ZIP 안 파일 이름과 함께 정리한다.
 * entries: [{ key, include, label? }] 순서대로. extras: [{ id, kind, label, path, originalName, size }]
 */
export function planZip({ kind, month, rows = [], entries = null, extras = [] }) {
  const byKey = new Map(rows.map(row => [row.key, row]));
  const extraRows = extras.filter(item => item.kind === kind).map(item => ({
    key: `extra:${item.id}`, kind, company: item.label || '', consultant: '', source: 'extra', sourceId: item.id, bucket: BUCKETS.extra,
    path: item.path, originalName: item.originalName || 'file.pdf', size: Number(item.size) || 0, include: true, warnings: [],
  }));
  for (const row of extraRows) byKey.set(row.key, row);
  const order = entries ? entries.map(entry => ({ ...byKey.get(entry.key), include: entry.include !== false, label: entry.label })).filter(row => row.key)
    : [...rows, ...extraRows].map(row => ({ ...row }));
  const files = [], skipped = [];
  for (const row of order) {
    if (!row.include) continue;
    if (row.source === 'none' || !row.path) { skipped.push(row); continue; }
    const name = reportFileName(files.length + 1, row.label || row.company, kind, row.originalName);
    files.push({ ...row, name });
  }
  const names = new Set();
  for (const file of files) { if (names.has(file.name)) throw new Error(`ZIP 안 파일 이름이 겹칩니다: ${file.name}`); names.add(file.name); }
  return { kind, month, zipName: zipFileName(kind, month), files, skipped, bytes: files.reduce((sum, file) => sum + (file.size || 0), 0) };
}

/** 합계 크기 확인. 넘으면 문구, 아니면 '' */
export function sizeProblem(totalBytes, limit = MAX_TOTAL_BYTES) {
  if (!(totalBytes > limit)) return '';
  return `첨부 합계가 ${formatBytes(totalBytes)}로 한도(${formatBytes(limit)})를 넘습니다. 보고서를 두 번에 나눠 보내 주세요(일부만 체크해서 먼저 보내고, 나머지를 다시 보내기).`;
}
export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return (value / 1024 / 1024).toFixed(1) + 'MB';
  if (value >= 1024) return Math.round(value / 1024) + 'KB';
  return value + 'B';
}

// ── 받는 사람·문안 ──
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
export function parseEmails(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/);
  const seen = new Set(), out = [];
  for (const raw of list) { const email = String(raw || '').trim().toLowerCase(); if (email && !seen.has(email)) { seen.add(email); out.push(email); } }
  return out;
}
export const TEMPLATE_TOKENS = Object.freeze(['월', '기업진단건수', '컨설팅건수', '보내는사람', '기업진단파일', '컨설팅파일']);
export const DEFAULT_TEMPLATE = Object.freeze({
  subject: '[인트윈] 2026 투자 전 지원사업 {{월}} 기업진단·컨설팅 보고서 송부의 건',
  body: [
    '안녕하세요.',
    '농업정책보험금융원 2026 투자 전 지원사업 수행 운영 담당 인트윈 {{보내는사람}}입니다.',
    '',
    '{{월}} 기업진단 보고서와 컨설팅 보고서를 아래와 같이 송부드립니다.',
    '',
    '1. 기업진단 보고서: {{기업진단건수}}건 ({{기업진단파일}})',
    '2. 컨설팅 보고서: {{컨설팅건수}}건 ({{컨설팅파일}})',
    '',
    '확인 부탁드리며, 궁금하신 점은 회신 주시면 안내드리겠습니다.',
    '',
    '감사합니다.',
    '{{보내는사람}} 드림',
  ].join('\n'),
});

/** 받는 사람·문안 저장 전 확인. 문제가 있으면 문장, 없으면 정리된 값 */
export function settingsInput(body = {}) {
  const to = parseEmails(body.to), cc = parseEmails(body.cc);
  const bad = [...to, ...cc].find(email => email.length > 240 || !EMAIL.test(email));
  if (bad) return { problem: `이메일 주소를 확인해 주세요: ${bad}` };
  if (to.length > MAX_RECIPIENTS || cc.length > MAX_RECIPIENTS) return { problem: `받는 사람과 참조는 각각 ${MAX_RECIPIENTS}명까지 넣을 수 있습니다.` };
  const subject = String(body.subject ?? DEFAULT_TEMPLATE.subject).trim(), text = String(body.body ?? DEFAULT_TEMPLATE.body).replace(/\r\n/g, '\n').trim();
  if (!subject || subject.length > 300) return { problem: '메일 제목을 300자 안으로 써 주세요.' };
  if (!text || text.length > 5000) return { problem: '메일 본문을 5,000자 안으로 써 주세요.' };
  const unknown = [...(subject + text).matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map(match => match[1]).find(token => !TEMPLATE_TOKENS.includes(token));
  if (unknown) return { problem: `모르는 칸이 있습니다: {{${unknown}}}. 쓸 수 있는 칸: ${TEMPLATE_TOKENS.map(token => `{{${token}}}`).join(' ')}` };
  const dueDay = body.due_day === undefined || body.due_day === null || body.due_day === '' ? DEFAULT_DUE_DAY : Number(body.due_day);
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) return { problem: '알림 날짜는 매달 1~28일 중에서 골라 주세요.' };
  return { value: { to_emails: to, cc_emails: cc, subject, body: text, due_day: dueDay } };
}
/** 보내기 전 확인: 받는 사람이 1명 이상, 겹침 없음 */
export function recipientsProblem(to = [], cc = []) {
  if (!to.length) return '받는 사람을 한 명 이상 넣어 주세요.';
  const overlap = cc.find(email => to.includes(email));
  if (overlap) return `받는 사람과 참조에 같은 주소가 있습니다: ${overlap}`;
  return '';
}
export function renderTemplate(text, vars) {
  return String(text || '').replace(/\{\{\s*([^}]+?)\s*\}\}/g, (all, token) => (token in vars ? String(vars[token]) : all));
}
export function templateVars({ month, diagnosisCount, consultingCount, sender }) {
  return { 월: monthLabel(month), 기업진단건수: diagnosisCount, 컨설팅건수: consultingCount, 보내는사람: sender || '담당자',
    기업진단파일: zipFileName('diagnosis', month), 컨설팅파일: zipFileName('consulting', month) };
}

/** 메일 요청에서 받은 순서·포함 목록 정리(서버). kind별 [{ key, include, label }] */
export function cleanSelection(value) {
  const out = {};
  for (const kind of KINDS) {
    const list = Array.isArray(value?.[kind.id]) ? value[kind.id].slice(0, 200) : null;
    out[kind.id] = list && list.map(item => ({ key: String(item?.key || '').slice(0, 120), include: item?.include !== false,
      label: typeof item?.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : undefined })).filter(item => item.key);
  }
  return out;
}
export function cleanExtras(value, month) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).map(item => ({
    id: String(item?.id || '').slice(0, 80), kind: KINDS.some(kind => kind.id === item?.kind) ? item.kind : '',
    label: String(item?.label || '').trim().slice(0, 80), path: String(item?.path || ''), originalName: String(item?.originalName || '').slice(0, 200), size: Number(item?.size) || 0,
  })).filter(item => item.id && item.kind && item.path.startsWith(month + '/') && !item.path.includes('..') && item.path.length <= 400);
}
