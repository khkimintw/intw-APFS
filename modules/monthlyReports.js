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
export const MAX_RECIPIENTS = 20; // 받는 사람·참조 각각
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
// 규칙(농금원 제출용): ZIP 안 PDF = {NN}_{경영체명}_{기업진단보고서|컨설팅보고서}.pdf
//   · NN은 01부터 두 자리(100건 넘으면 세 자리). · 띄어쓰기 없음. · 확장자 앞 말고는 점(.)을 쓰지 않고 _로 바꾼다.
//   · 경영체명에서 법인 표기((주)·주식회사·농업회사법인·㈜ 등)를 뺀다. 파일에 못 쓰는 글자도 _로 바꾸고, _가 겹치면 하나로.
// ZIP = 01_기업진단보고서_YYYY_MM.zip, 02_컨설팅보고서_YYYY_MM.zip
const CORP_WORDS = /(농업회사법인|영농조합법인|어업회사법인|영어조합법인|농업법인|주식회사|유한회사|협동조합|사단법인|재단법인|\(\s*주\s*\)|㈜|\(\s*유\s*\)|\(\s*농\s*\)|\(\s*영\s*\))/g;
/** 파일 이름에 넣을 경영체 이름: 법인 표기를 빼고, 띄어쓰기 없애고, 점·못 쓰는 글자는 _로. */
export function shortCompanyName(name) {
  const cleaned = String(name || '').normalize('NFC').replace(CORP_WORDS, ' ')
    .replace(/\s+/g, '')
    .replace(/[.\\/:*?"<>|#%&{}$!'@+`=\u0000-\u001f]/g, '_')
    .replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  return (cleaned || '이름없음').slice(0, 60).replace(/_+$/, '');
}
export const extensionOf = name => ((/\.([a-z0-9]{1,6})$/i.exec(String(name || '')) || [])[1] || '').toLowerCase();
/** 번호 자릿수: 두 자리(01~99), 100건 이상이면 그 자릿수 */
export const numberWidth = total => Math.max(2, String(Math.max(0, Number(total) || 0)).length);
export const fileNumber = (number, total = 0) => String(number).padStart(numberWidth(Math.max(total, number)), '0');
export function reportFileName(number, companyName, kindId, originalName = 'x.pdf', total = 0) {
  const ext = extensionOf(originalName) || 'pdf';
  return `${fileNumber(number, total)}_${shortCompanyName(companyName)}_${kindOf(kindId)?.fileLabel || '보고서'}.${ext}`;
}
export function zipFileName(kindId, month) {
  const kind = kindOf(kindId);
  return `${pad(kind.zipNo)}_${kind.fileLabel}_${String(month || '').replace(/[^0-9]+/g, '_')}.zip`;
}
export const FILE_RULE_TEXT = '{NN}_{경영체명}_{기업진단보고서|컨설팅보고서}.pdf';
export const ZIP_RULE_TEXT = '01_기업진단보고서_YYYY_MM.zip · 02_컨설팅보고서_YYYY_MM.zip';

// ── 폴더의 PDF를 경영체에 맞추기 ──
// 예: '6. 해유_컨설팅 보고서.pdf', '1. 에디션_기업진단보고서.pdf', '03_지니엘컴퍼니_컨설팅보고서(최종).pdf'
const KIND_WORDS = /(기업\s*진단\s*보고서|기업\s*진단|진단\s*보고서|컨설팅\s*결과\s*보고서|컨설팅\s*보고서|컨설팅|보고서|최종본?|수정본?|v\d+|\d{4}[-._]?\d{2}([-._]?\d{2})?)/gi;
/** 비교용 경영체 열쇠: 법인 표기·띄어쓰기·기호를 빼고 소문자 */
export function companyKey(name) {
  return String(name || '').normalize('NFC').replace(CORP_WORDS, '').replace(/[^0-9a-z가-힣]/gi, '').toLowerCase();
}
/** 파일 이름 → 경영체 열쇠(앞 번호·보고서 종류·확장자를 뺌) */
export function fileCompanyKey(fileName) {
  const base = String(fileName || '').normalize('NFC').replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]{1,6}$/i, '')
    .replace(/^\s*\d{1,3}\s*[._)\-]\s*/, '').replace(/\([^)]*\)|\[[^\]]*\]/g, m => (/주|유|농|영/.test(m) && m.length <= 4 ? m : ' '));
  return companyKey(base.replace(KIND_WORDS, ' '));
}
/** 파일 이름에 보이는 보고서 종류: 'diagnosis' | 'consulting' | '' */
export function kindFromFileName(fileName) {
  const text = String(fileName || '').normalize('NFC').replace(/\s+/g, '');
  if (/진단/.test(text)) return 'diagnosis';
  if (/컨설팅/.test(text)) return 'consulting';
  return '';
}
const bigrams = text => { const out = []; for (let i = 0; i < text.length - 1; i += 1) out.push(text.slice(i, i + 2)); return out.length ? out : [text]; };
export function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const left = bigrams(a), right = bigrams(b), pool = [...right];
  let hit = 0;
  for (const gram of left) { const at = pool.indexOf(gram); if (at >= 0) { hit += 1; pool.splice(at, 1); } }
  return (2 * hit) / (left.length + right.length);
}
/**
 * 파일 하나를 경영체에 맞춘다. companies: [{ id, business_name|name, preferred? }]
 * 돌려줌: { companyId, how: 'exact'|'contains'|'similar'|'none', score, key }
 *   preferred(그 달 목록에 있는 경영체)는 같은 점수일 때 먼저 고른다.
 */
export function matchCompany(fileName, companies = []) {
  const key = fileCompanyKey(fileName);
  if (!key) return { companyId: '', how: 'none', score: 0, key };
  const scored = companies.map(company => ({ company, ckey: companyKey(company.business_name ?? company.name) })).filter(item => item.ckey);
  const rank = list => [...list].sort((a, b) => Number(!!b.company.preferred) - Number(!!a.company.preferred) || (Number(b.company.program_year) || 0) - (Number(a.company.program_year) || 0));
  const exact = rank(scored.filter(item => item.ckey === key));
  if (exact.length) return { companyId: exact[0].company.id, how: 'exact', score: 1, key };
  const contains = rank(scored.filter(item => Math.min(item.ckey.length, key.length) >= 2 && (item.ckey.includes(key) || key.includes(item.ckey))))
    .sort((a, b) => Math.abs(a.ckey.length - key.length) - Math.abs(b.ckey.length - key.length));
  if (contains.length) return { companyId: contains[0].company.id, how: 'contains', score: 0.9, key };
  const best = rank(scored).map(item => ({ ...item, score: similarity(item.ckey, key) })).sort((a, b) => b.score - a.score)[0];
  if (best && best.score >= 0.6) return { companyId: best.company.id, how: 'similar', score: Math.round(best.score * 100) / 100, key };
  return { companyId: '', how: 'none', score: best ? Math.round(best.score * 100) / 100 : 0, key };
}

/** 목록에 꼭 넣을 경영체(방금 올린 보고서 등) 정리: { diagnosis: [id], consulting: [id] } */
const SAFE_ID = /^[0-9a-z][0-9a-z-]{0,63}$/i;
export function cleanPins(value) {
  const out = {};
  for (const kind of KINDS) out[kind.id] = [...new Set((Array.isArray(value?.[kind.id]) ? value[kind.id] : []).map(String).filter(id => SAFE_ID.test(id)))].slice(0, 300);
  return out;
}
export const pinsToQuery = pins => KINDS.flatMap(kind => (pins?.[kind.id] || []).map(id => `${kind.id}:${id}`)).join(',');
export function pinsFromQuery(text) {
  const out = { diagnosis: [], consulting: [] };
  for (const part of String(text || '').split(',')) { const [kind, id] = part.split(':'); if (out[kind] && id) out[kind].push(id); }
  return cleanPins(out);
}
/** 다시 불러온 뒤 화면 순서·체크·이름 고친 것을 지키고, 새 줄만 뒤에 붙인다. */
export function mergeOrder(previous = {}, lists = {}, forceInclude = []) {
  const out = {};
  for (const kind of KINDS) {
    const rows = lists[kind.id] || [], byKey = new Map(rows.map(row => [row.key, row]));
    const kept = (previous[kind.id] || []).filter(entry => byKey.has(entry.key) || String(entry.key).startsWith('extra:'))
      .map(entry => (forceInclude.includes(entry.key) && byKey.get(entry.key)?.source !== 'none' ? { ...entry, include: true } : entry));
    const seen = new Set(kept.map(entry => entry.key));
    out[kind.id] = [...kept, ...rows.filter(row => !seen.has(row.key)).map(row => ({ key: row.key, include: row.include || (forceInclude.includes(row.key) && row.source !== 'none') }))];
  }
  return out;
}

// ── 목록 ──
const newest = (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''));
/**
 * 그 달 목록. versions: consulting_report_versions 행(storage_path 포함), sessions: report_file_path 포함.
 * consultantName(company) → 담당 컨설턴트 이름
 * 돌려주는 줄: { key, kind, company_id, company, consultant, reason, reportDate, source, sourceId, bucket, path, originalName, size, include, warnings[] }
 */
const STAGE_AUTO = new Set(['보고서 검수', '완료']);
const prevMonth = month => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
export function buildMonthlyLists({ month, companies = [], sessions = [], versions = [], consultantName = () => '', pins = null }) {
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
    for (const id of pins?.[kind.id] || []) if (byId.has(id) && !rows.has(id)) rows.set(id, { visits: [], uploads: [], pinned: true });
    // 진행 단계로 자연스럽게: '보고서 검수'는 늘, '완료'는 최근(이 달·지난달) 보고서가 있는 곳만(오래전에 끝난 곳이 매달 쌓이지 않게). 이 종류 보고서가 있어야 넣는다.
    const prevStart = monthRange(prevMonth(month)).start;
    for (const company of companies) {
      if (rows.has(company.id) || !STAGE_AUTO.has(company.status)) continue;
      const mine = versions.filter(item => item.company_id === company.id && item.kind === kind.id);
      if (!mine.length) continue;
      if (company.status === '완료' && !versions.some(item => item.company_id === company.id && kstDay(item.created_at) >= prevStart && kstDay(item.created_at) <= end)) continue;
      rows.set(company.id, { visits: [], uploads: [], stage: company.status });
    }
    const list = [...rows].map(([companyId, { visits, uploads, stage }]) => {
      const pinned = (pins?.[kind.id] || []).includes(companyId);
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
        key: `${kind.id}:${companyId}`, kind: kind.id, company_id: companyId, company: company.business_name || '', consultant: consultantName(company) || '', consultant_id: company.consultant_id || null,
        reason: visits.length ? 'visit' : uploads.length ? 'upload' : stage && !pinned ? 'stage' : 'pinned', pinned, stage: company.status || '', reportDate: visitDays[visitDays.length - 1] || kstDay(uploads.sort(newest)[0]?.created_at) || kstDay(file.uploadedAt),
        rounds: visits.map(item => item.round_number).filter(Boolean),
        ...file, include: (visits.length > 0 || pinned || !!stage) && file.source !== 'none', warnings,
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
    files.push({ ...row });
  }
  files.forEach((file, index) => { file.number = fileNumber(index + 1, files.length); file.name = reportFileName(index + 1, file.label || file.company, kind, file.originalName, files.length); });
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
export const isEmail = value => { const email = String(value || '').trim().toLowerCase(); return email.length <= 240 && EMAIL.test(email); };
/** '이름 <a@b.c>' 꼴이면 주소만 */
const bareAddress = raw => { const text = String(raw || '').trim(); const angle = /<([^<>]+)>\s*$/.exec(text); return (angle ? angle[1] : text).trim().replace(/^mailto:/i, ''); };
/** 주소 여러 개(; , 줄바꿈 · 띄어쓰기로 구분)를 나누고, 다듬고, 겹친 것은 하나로. 소문자로 맞춘다. */
export function parseEmails(value) {
  const list = Array.isArray(value) ? value.flatMap(item => String(item ?? '').split(/[\n\r,;]+/)) : String(value || '').split(/[\n\r,;]+/);
  const seen = new Set(), out = [];
  for (const piece of list) {
    const parts = /</.test(piece) ? [bareAddress(piece)] : String(piece).split(/\s+/);
    for (const raw of parts) { const email = bareAddress(raw).toLowerCase(); if (email && !seen.has(email)) { seen.add(email); out.push(email); } }
  }
  return out;
}
/** 주소 목록 검사: 틀린 주소 목록 */
export const invalidEmails = list => parseEmails(list).filter(email => !isEmail(email));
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
  const bad = [...to, ...cc].filter(email => !isEmail(email));
  if (bad.length) return { problem: `이메일 주소를 확인해 주세요: ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? ` 외 ${bad.length - 5}개` : ''}` };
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
export const TEMPLATE_HELP = Object.freeze({
  월: '보낼 달(예: 2026년 11월)',
  기업진단건수: 'ZIP 1에 넣는 기업진단 보고서 수',
  컨설팅건수: 'ZIP 2에 넣는 컨설팅 보고서 수',
  보내는사람: '지금 로그인한 관리자 이름',
  기업진단파일: '기업진단 보고서 ZIP 파일 이름',
  컨설팅파일: '컨설팅 보고서 ZIP 파일 이름',
});
/** 문안에서 모르는 칸 목록(겹침 없이) */
export function unknownTokens(text) {
  return [...new Set([...String(text || '').matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map(match => match[1]).filter(token => !TEMPLATE_TOKENS.includes(token)))];
}
/** 미리보기용 조각: [{ text, type: 'text'|'var'|'unknown', token? }] */
export function templateSegments(text, vars = {}) {
  const out = [], source = String(text || '');
  let last = 0;
  for (const match of source.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) {
    if (match.index > last) out.push({ text: source.slice(last, match.index), type: 'text' });
    const token = match[1], known = TEMPLATE_TOKENS.includes(token) && token in vars;
    out.push(known ? { text: String(vars[token]), type: 'var', token } : { text: match[0], type: 'unknown', token });
    last = match.index + match[0].length;
  }
  if (last < source.length) out.push({ text: source.slice(last), type: 'text' });
  return out;
}
/** 글 안 커서 자리에 칸을 넣는다 → { value, cursor } */
export function insertToken(value, token, start, end) {
  const text = String(value || ''), insert = `{{${token}}}`;
  const from = Number.isInteger(start) ? Math.max(0, Math.min(start, text.length)) : text.length;
  const to = Number.isInteger(end) ? Math.max(from, Math.min(end, text.length)) : from;
  return { value: text.slice(0, from) + insert + text.slice(to), cursor: from + insert.length };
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
