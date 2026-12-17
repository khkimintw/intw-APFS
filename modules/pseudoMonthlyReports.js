// 가상 화면의 월간 보고서 발송: 가상 경영체·회차·보고서 버전으로 목록을 만들고, 파일은 가짜 PDF로 채운다.
// 메일은 실제로 보내지 않고 기록만 남긴다. 상태(받는 사람·문안·보낸 기록)는 공용 가상 기록(readPseudoData)에 둔다.
import { readPseudoData, writePseudoData } from './pseudoApi.js';
import { buildMonthlyLists, defaultMonth, isMonth, kstDay, settingsInput, recipientsProblem, renderTemplate, templateVars, planZip, sizeProblem,
  DEFAULT_TEMPLATE, DEFAULT_DUE_DAY, KINDS, duplicateWarning, cleanPins, monthRange } from './monthlyReports.js';
import { ccAdminList } from './outreachCc.js';

const asPdf = name => String(name || 'report').replace(/\.[a-z0-9]{1,6}$/i, '') + '.pdf';

/** 글자만 있는 아주 작은 PDF(가상 보고서). 영문·숫자만 넣는다(글꼴 없이 열리도록). */
export function fakePdf(title) {
  const text = String(title || 'Pseudo report').replace(/[^\x20-\x7e]/g, '?').replace(/[()\\]/g, ' ').slice(0, 80);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 18 Tf 60 760 Td (PSEUDO REPORT - TEST ONLY) Tj 0 -30 Td /F1 12 Tf (${text}) Tj ET`;
  objects[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => { offsets.push(out.length); out += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

function store(d) {
  const value = d.monthlyReports && typeof d.monthlyReports === 'object' ? d.monthlyReports : {};
  return { settings: value.settings || null, history: Array.isArray(value.history) ? value.history : [] };
}
const settingsOf = saved => ({ to_emails: saved?.to_emails || [], cc_emails: saved?.cc_emails || [], subject: saved?.subject || DEFAULT_TEMPLATE.subject,
  body: saved?.body || DEFAULT_TEMPLATE.body, due_day: saved?.due_day || DEFAULT_DUE_DAY, updated_at: saved?.updated_at || null });

function pseudoLists(d, month, pins = null) {
  const consultants = new Map((d.consultants || []).map(item => [item.id, item.name || item.display_name]));
  const people = new Map((d.profiles || d.people || []).map(item => [item.id, item.display_name]));
  const versions = (d.reportVersions || []).map(item => ({ ...item, storage_path: `pseudo/${item.id}`, file_name: asPdf(item.file_name) }));
  const sessions = (d.sessions || []).map(item => ({ ...item, report_file_path: item.report_file_name ? `pseudo/${item.id}` : null, report_file_name: item.report_file_name ? asPdf(item.report_file_name) : null }));
  return buildMonthlyLists({ month, companies: d.companies || [], sessions, versions, pins: cleanPins(pins),
    consultantName: company => consultants.get(company.consultant_id) || people.get(company.assigned_consultant_id) || (company.assigned_consultant_id ? '가상 컨설턴트' : '') });
}

function pseudoCandidates(d, month, lists) {
  const { end } = monthRange(month), listed = new Set(KINDS.flatMap(kind => (lists[kind.id] || []).map(row => row.company_id)));
  const lastRound = new Map();
  for (const item of d.sessions || []) if (item.kind === 'consulting' && String(item.scheduled_on || '') <= end) lastRound.set(item.company_id, Math.max(lastRound.get(item.company_id) || 0, Number(item.round_number) || 0));
  return (d.companies || []).filter(item => !item.archived_at && item.business_name).map(item => ({ id: item.id, name: item.business_name, status: item.status || '',
    program_year: item.program_year || null, preferred: listed.has(item.id), round: Math.min(9, lastRound.get(item.id) || 0) || null }));
}

export function pseudoLoad(month, pins = null) {
  const d = readPseudoData(), { settings, history } = store(d), today = kstDay();
  const chosen = isMonth(month) ? month : defaultMonth(today, history);
  const lists = pseudoLists(d, chosen, pins);
  return { ready: true, pseudo: true, today, month: chosen, defaultMonth: defaultMonth(today, history), lists, settings: settingsOf(settings),
    companies: pseudoCandidates(d, chosen, lists), admins: ccAdminList(d.profiles || []),
    history: [...history].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))), replyTo: d.mailReplyTo || null, sendReady: false };
}
export function pseudoSaveSettings(input) {
  const { problem, value } = settingsInput(input);
  if (problem) throw new Error(problem);
  const d = readPseudoData(), current = store(d);
  const settings = { ...value, updated_at: new Date().toISOString() };
  writePseudoData({ ...d, monthlyReports: { ...current, settings } });
  return settings;
}
/** 가상 발송: 확인·이름 계산은 실제와 같고, 메일은 보내지 않고 기록만 남긴다. */
export function pseudoSend(input, senderName) {
  if (input.confirmed !== true) throw new Error('보내기 전에 한 번 더 확인해 주세요.');
  const { problem, value: mail } = settingsInput(input);
  if (problem) throw new Error(problem);
  const recipients = recipientsProblem(mail.to_emails, mail.cc_emails);
  if (recipients) throw new Error(recipients);
  const d = readPseudoData(), current = store(d), month = input.month;
  if (!isMonth(month)) throw new Error('보낼 달을 골라 주세요.');
  if (input.again !== true && current.history.some(row => row.month === month && row.status === 'sent')) throw new Error(duplicateWarning(current.history, month) + ' 다시 보내려면 다시 보내기를 선택해 주세요.');
  const lists = pseudoLists(d, month, input.pins);
  const plans = KINDS.map(kind => planZip({ kind: kind.id, month, rows: lists[kind.id], entries: input.selection?.[kind.id] || null, extras: input.extras || [] }));
  const count = plans.reduce((sum, plan) => sum + plan.files.length, 0);
  if (!count) throw new Error('보낼 보고서가 없습니다. 목록에서 체크하거나 파일을 올려 주세요.');
  const total = plans.reduce((sum, plan) => sum + plan.bytes, 0), tooLarge = sizeProblem(total);
  if (tooLarge) throw new Error(tooLarge);
  const vars = templateVars({ month, diagnosisCount: plans[0].files.length, consultingCount: plans[1].files.length, sender: senderName });
  const now = new Date().toISOString();
  const row = { id: 'p-mrm-' + Date.now().toString(36), month, to_emails: mail.to_emails, cc_emails: mail.cc_emails, subject: renderTemplate(mail.subject, vars),
    diagnosis_count: plans[0].files.length, consulting_count: plans[1].files.length, total_bytes: total, status: 'sent', pseudo: true,
    files: plans.map(plan => ({ kind: plan.kind, zip: plan.zipName, files: plan.files.map(file => ({ name: file.name, company: file.company, source: file.source, size: file.size })) })),
    error_message: null, provider_id: null, sent_by_name: senderName || '가상 관리자', created_at: now, sent_at: now };
  writePseudoData({ ...d, monthlyReports: { settings: { ...mail, updated_at: now }, history: [row, ...current.history].slice(0, 60) } });
  return row;
}
