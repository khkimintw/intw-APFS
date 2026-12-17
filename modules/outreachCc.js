// 안내 메일 참조(CC): 관리자 N명 + 추가 주소. 화면(OutreachView), 서버(lib/server/api.js · outreachAuto.js), 가상 화면, 테스트가 함께 쓴다.
//  - 관리자 참조는 id로만 저장·전송한다. 이메일은 서버가 profiles에서 다시 읽는다(화면이 보낸 주소를 믿지 않음).
//  - 추가 주소는 최대 5개, 관리자+추가 합쳐 최대 10명.
//  - 한 분께 한 통씩 보내므로 참조된 관리자는 받는 분 수만큼 메일을 받는다. 그래서 '참조 대신 요약 1통' 방식을 둔다.
//    cc_summary: auto(받는 분 5명 넘으면 요약) | on(항상 요약) | off(항상 메일마다 참조).
const EMAIL = /^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CC_MAX_TOTAL = 10;
export const CC_MAX_EXTRA = 5;
export const CC_SUMMARY_THRESHOLD = 5;
export const CC_SUMMARY_MODES = ['auto', 'on', 'off'];
export const CC_TEXT_MAX = 2400;

const lower = value => String(value || '').trim().toLowerCase();
export const validCcEmail = value => { const v = lower(value); return v.length <= 240 && EMAIL.test(v); };
const isId = value => typeof value === 'string' && (UUID.test(value) || /^p-[a-z0-9-]{1,40}$/i.test(value)); // p-… = 가상 화면 계정

// 저장할 CC 설정 정리 + 검사. 틀리면 Error(화면에 보여 줄 문장).
export function cleanCcSettings(raw = {}) {
  const out = {};
  if ('cc_admins' in raw) {
    const list = Array.isArray(raw.cc_admins) ? raw.cc_admins : [];
    if (list.some(id => !isId(id))) throw new Error('참조할 관리자를 다시 골라 주세요.');
    out.cc_admins = [...new Set(list)];
  }
  if ('cc_extra' in raw) {
    const list = (Array.isArray(raw.cc_extra) ? raw.cc_extra : String(raw.cc_extra || '').split(/[,;\s]+/)).map(lower).filter(Boolean);
    const bad = list.find(item => !validCcEmail(item));
    if (bad) throw new Error(`참조 주소를 확인해 주세요: ${bad.slice(0, 60)}`);
    const unique = [...new Set(list)];
    if (unique.length > CC_MAX_EXTRA) throw new Error(`추가 참조 주소는 ${CC_MAX_EXTRA}개까지 넣을 수 있어요.`);
    out.cc_extra = unique;
  }
  if ('cc_summary' in raw) out.cc_summary = CC_SUMMARY_MODES.includes(raw.cc_summary) ? raw.cc_summary : 'auto';
  const admins = out.cc_admins || [], extra = out.cc_extra || [];
  if (admins.length + extra.length > CC_MAX_TOTAL) throw new Error(`참조는 관리자와 추가 주소를 합쳐 ${CC_MAX_TOTAL}명까지예요.`);
  return out;
}

// 참조로 고를 수 있는 관리자: 승인·활성 host/admin 중 이메일이 있는 분.
export function ccAdminList(profiles = []) {
  return (profiles || [])
    .filter(p => p && ['host', 'admin'].includes(p.role) && p.approved !== false && p.active !== false && !p.withdrawn_at && validCcEmail(p.email))
    .map(p => ({ id: p.id, name: String(p.display_name || p.name || '').slice(0, 60) || lower(p.email), email: lower(p.email) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

// 고른 id → 실제 관리자(서버가 읽은 목록 기준). 없는 id는 missing으로.
export function resolveCcAdmins(ids = [], admins = []) {
  const byId = new Map((admins || []).map(item => [item.id, item]));
  const found = [], missing = [];
  for (const id of [...new Set(ids || [])]) (byId.has(id) ? found : missing).push(byId.has(id) ? byId.get(id) : id);
  return { found, missing };
}

// 요약 1통으로 받을지: 모드와 받는 분 수로 정한다.
export function ccSummaryOn(mode, recipientCount) {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return Number(recipientCount) > CC_SUMMARY_THRESHOLD;
}

// 한 통의 참조 목록: 기본 참조(실참여자 메일일 때 원래 받은 분) → 관리자 → 추가 주소. 소문자·중복 제거, 받는 주소는 빼고, 최대 limit명.
export function mergeCc({ to = '', base = [], admins = [], extra = [], limit = CC_MAX_TOTAL + 1 } = {}) {
  const target = lower(to), out = [];
  for (const value of [...[].concat(base || []), ...(admins || []), ...(extra || [])]) {
    const email = lower(typeof value === 'object' && value ? value.email : value);
    if (!validCcEmail(email) || email === target || out.includes(email)) continue;
    out.push(email);
    if (out.length >= limit) break;
  }
  return out;
}

// DB(outreach_messages.cc, 쉼표로 이은 글) ↔ 목록
export const ccText = list => { const text = (list || []).join(', '); return text ? text.slice(0, CC_TEXT_MAX) : null; };
export const ccList = text => (Array.isArray(text) ? text : String(text || '').split(/[,;]\s*/)).map(lower).filter(validCcEmail);

// 가상 화면: 허용된 테스트 주소만 실제 참조, 나머지는 '가상 처리'.
export function splitPseudoCc(list, allowed) {
  const real = [], simulated = [];
  for (const email of list || []) (allowed(email) ? real : simulated).push(email);
  return { real, simulated };
}

// 화면 안내 문장
export function ccNotice({ adminCount = 0, extraCount = 0, recipients = 0, summary = false } = {}) {
  const people = adminCount + extraCount;
  if (!people) return '';
  if (summary) return `참조 ${people}명은 메일마다 참조되지 않고, 다 보낸 뒤 결과 요약 메일 1통만 받아요.`;
  return `참조 ${people}명 · 한 분께 한 통씩 보내서, 받는 분 ${recipients}명이면 참조된 분은 메일 ${recipients}통을 받아요.`;
}

const STATUS_LABEL = { sent: '보냄', failed: '실패', pending: '결과 확인 중', simulated: '가상 기록' };
// 보내기 결과 요약 메일(관리자에게 1통). rows: [{ name, recipient, cc, subject, status, error }]
export function ccSummaryMail({ round = '', stepLabel = '', actor = '', rows = [], auto = false, pseudo = false } = {}) {
  const sent = rows.filter(row => row.status === 'sent').length, failed = rows.filter(row => row.status === 'failed').length;
  const head = `${pseudo ? '[가상 테스트] ' : ''}[발송 요약] ${round ? round + ' ' : ''}${stepLabel} · 보냄 ${sent}${failed ? ` · 실패 ${failed}` : ''}`;
  const lines = rows.slice(0, 300).map((row, index) => {
    const who = [row.name, row.recipient].filter(Boolean).join(' ');
    const cc = row.cc ? ` (참조 ${row.cc})` : '';
    return `${index + 1}. ${who}${cc} — ${STATUS_LABEL[row.status] || row.status}${row.error ? ': ' + String(row.error).slice(0, 160) : ''}${row.subject ? `\n   제목: ${String(row.subject).slice(0, 200)}` : ''}`;
  });
  const text = [
    `${round ? round + ' ' : ''}${stepLabel} 안내 메일을 ${auto ? '자동 발송했어요' : (actor ? actor + '님이 ' : '') + '보냈어요'}.`,
    `보냄 ${sent}명 · 실패 ${failed}명 · 전체 ${rows.length}명`,
    '',
    ...lines,
    rows.length > 300 ? `… 외 ${rows.length - 300}명` : '',
    '',
    failed ? '실패한 분은 안내 메일 > 보낸 메일에서 확인하고 다시 보내 주세요.' : '안내 메일 > 보낸 메일에서 받는 분별 메일을 확인할 수 있어요.',
    '이 메일은 참조(CC) 대신 받는 발송 결과 요약이에요.',
  ].filter((line, index, all) => line !== '' || all[index - 1] !== '').join('\n');
  return { subject: head.slice(0, 300), text: text.slice(0, 60000) };
}
