// 월간 보고서 발송(농금원). 경로: /api/v1/monthly-reports/...  관리자(소유자·관리자)만.
//   GET  /monthly-reports?month=YYYY-MM&pin=kind:id,...   그 달 기업진단·컨설팅 보고서 목록, 받는 사람·문안, 보낸 기록,
//        파일 맞추기용 경영체 목록(companies), 참조 빠른 추가용 관리자(admins). pin: 방금 올린 보고서의 경영체를 목록에 꼭 넣는다.
//   POST /monthly-reports/settings        { to, cc, subject, body, due_day } 받는 사람·문안 저장
//   POST /monthly-reports/send            { month, selection, extras, pins, to, cc, subject, body, confirmed: true, again? }
//        to·cc: 배열 또는 ';' ',' 줄바꿈으로 나눈 글. 서버가 다시 나누고 검사한다.
// 폴더째 올린 PDF는 브라우저가 report-versions 저장소에 바로 올리고 /companies/{id}/report-versions로 기록한다(컨설턴트 업로드와 같은 경로).
//        저장소에서 PDF를 받아 ZIP 2개를 만들고 메일 한 통(첨부 2개)으로 보낸다. 보낸 결과는 monthly_report_mails에 남는다.
// ZIP 내려받기(확인용)는 브라우저가 같은 목록으로 직접 만든다(서버 응답 크기 한도 때문).
import { ApiError, isAdmin } from './contracts';
import { authorizeRequest, errorResponse, jsonResponse } from './routeAuth';
import {
  buildMonthlyLists, planZip, monthRange, isMonth, defaultMonth, kstDay, settingsInput, recipientsProblem, renderTemplate, templateVars,
  sizeProblem, cleanSelection, cleanExtras, cleanPins, pinsFromQuery, DEFAULT_TEMPLATE, DEFAULT_DUE_DAY, KINDS, duplicateWarning, formatBytes,
} from '../../modules/monthlyReports.js';
import { loadCcAdmins } from './outreachCc';
import { buildZip } from '../../modules/zipBundle.js';

const SETTINGS_COLUMNS = 'to_emails,cc_emails,subject,body,due_day,updated_at';
const MAIL_COLUMNS = 'id,month,to_emails,cc_emails,subject,diagnosis_count,consulting_count,files,total_bytes,status,error_message,provider_id,sent_by,sent_by_name,created_at,sent_at';
const missingTable = error => ['42P01', 'PGRST205', 'PGRST202', '42703'].includes(error?.code) || /does not exist|schema cache/i.test(error?.message || '');
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
function dbFailure(error) {
  if (missingTable(error)) throw new ApiError(503, 'NOT_READY', '월간 보고서 발송은 DB 준비(마이그레이션) 후 쓸 수 있습니다.');
  if (error?.code === '42501') throw new ApiError(403, 'FORBIDDEN', '관리자만 쓸 수 있습니다.');
  throw new ApiError(503, 'DATA_UNAVAILABLE', '월간 보고서 정보를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
}
const rows = async query => { const { data, error } = await query; if (error) dbFailure(error); return data || []; };
async function body(request) {
  try { const value = await request.json(); if (value && typeof value === 'object' && !Array.isArray(value)) return value; } catch { /* 아래 오류 */ }
  throw new ApiError(400, 'INVALID_BODY', 'JSON 객체가 필요합니다.');
}

async function replyTo(db) {
  const { data } = await db.from('app_settings').select('value').eq('key', 'mail_reply_to').maybeSingle();
  return [data?.value, process.env.P1_EMAIL_REPLY_TO].map(value => String(value || '').trim()).find(value => EMAIL.test(value)) || null;
}
async function readSettings(db) {
  const { data, error } = await db.from('monthly_report_settings').select(SETTINGS_COLUMNS).eq('id', 1).maybeSingle();
  if (error) { if (missingTable(error)) return null; dbFailure(error); }
  return { to_emails: data?.to_emails || [], cc_emails: data?.cc_emails || [], subject: data?.subject || DEFAULT_TEMPLATE.subject, body: data?.body || DEFAULT_TEMPLATE.body,
    due_day: data?.due_day || DEFAULT_DUE_DAY, updated_at: data?.updated_at || null };
}
async function saveSettings(db, value) {
  const saved = await db.from('monthly_report_settings').upsert({ id: 1, ...value }, { onConflict: 'id' }).select(SETTINGS_COLUMNS).maybeSingle();
  if (saved.error) dbFailure(saved.error);
  return saved.data;
}

/** 그 달 목록을 DB에서 만든다(관리자 토큰, RLS 적용). */
async function monthLists(db, month, pins = null) {
  const { start, end } = monthRange(month);
  const sessions = await rows(db.from('consultation_sessions')
    .select('id,company_id,kind,round_number,scheduled_on,report_status,report_file_path,report_file_name,report_file_size,report_file_uploaded_at')
    .gte('scheduled_on', start).lte('scheduled_on', end).limit(2000));
  const nextStart = new Date(Date.parse(`${end}T00:00:00+09:00`) + 86400000).toISOString();
  const uploaded = await rows(db.from('consulting_report_versions').select('company_id')
    .gte('created_at', new Date(Date.parse(`${start}T00:00:00+09:00`)).toISOString()).lt('created_at', nextStart).limit(2000));
  const pinned = KINDS.flatMap(kind => pins?.[kind.id] || []);
  const staged = await rows(db.from('companies').select('id').in('status', ['보고서 검수', '완료']).limit(2000));
  const ids = [...new Set([...sessions.map(item => item.company_id), ...uploaded.map(item => item.company_id), ...pinned, ...staged.map(item => item.id)])];
  if (!ids.length) return buildMonthlyLists({ month });
  const [companies, versions] = await Promise.all([
    rows(db.from('companies').select('id,business_name,consultant_id,status').in('id', ids)),
    rows(db.from('consulting_report_versions').select('id,company_id,kind,storage_path,file_name,file_size,created_at').in('company_id', ids).order('created_at', { ascending: false }).limit(5000)),
  ]);
  const consultantIds = [...new Set(companies.map(item => item.consultant_id).filter(Boolean))];
  const consultants = consultantIds.length ? await db.from('consultants').select('id,name').in('id', consultantIds) : { data: [] };
  const names = new Map((consultants.data || []).map(item => [item.id, item.name]));
  return buildMonthlyLists({ month, companies, sessions, versions, pins, consultantName: company => names.get(company.consultant_id) || '' });
}

/** 파일 맞추기용 경영체 목록: 보관하지 않은 경영체 + 마지막 컨설팅 차수(컨설팅 보고서 기록에 필요) */
async function matchCandidates(db, month, lists) {
  const { end } = monthRange(month);
  let result = await db.from('companies').select('id,business_name,status,program_year,archived_at').limit(3000);
  if (result.error) result = await db.from('companies').select('id,business_name,status').limit(3000);
  if (result.error) return [];
  const rounds = await db.from('consultation_sessions').select('company_id,round_number').eq('kind', 'consulting').lte('scheduled_on', end).limit(10000);
  const lastRound = new Map();
  for (const item of rounds.data || []) lastRound.set(item.company_id, Math.max(lastRound.get(item.company_id) || 0, Number(item.round_number) || 0));
  const listed = new Set(KINDS.flatMap(kind => (lists[kind.id] || []).map(row => row.company_id)));
  return (result.data || []).filter(item => !item.archived_at && item.business_name).map(item => ({ id: item.id, name: item.business_name, status: item.status || '',
    program_year: item.program_year || null, preferred: listed.has(item.id), round: Math.min(9, lastRound.get(item.id) || 0) || null }));
}

async function download(db, file) {
  const { data, error } = await db.storage.from(file.bucket).download(file.path);
  if (error || !data) throw new ApiError(404, 'FILE_MISSING', `보고서 파일을 찾지 못했습니다: ${file.company || file.name}`);
  return new Uint8Array(await data.arrayBuffer());
}

export async function handleMonthlyReports(request, segments = []) {
  try {
    const { db, profile } = await authorizeRequest(request);
    if (!isAdmin(profile)) throw new ApiError(403, 'FORBIDDEN', '관리자만 쓸 수 있습니다.');
    const [resource] = segments;
    const method = request.method;
    const today = kstDay();

    if (!resource && method === 'GET') {
      const settings = await readSettings(db);
      if (!settings) return jsonResponse(200, { data: { ready: false, today } });
      await db.rpc('monthly_report_reminders').then(() => null, () => null); // 안 보낸 달 알림(중복 없음, 예약 작업과 같은 확인)
      const history = await rows(db.from('monthly_report_mails').select(MAIL_COLUMNS).order('created_at', { ascending: false }).limit(60));
      const params = new URL(request.url).searchParams, asked = params.get('month');
      const month = isMonth(asked) ? asked : defaultMonth(today, history);
      const pins = pinsFromQuery(params.get('pin'));
      const lists = await monthLists(db, month, pins);
      const [companies, admins] = await Promise.all([matchCandidates(db, month, lists), loadCcAdmins(db).catch(() => [])]);
      return jsonResponse(200, { data: { ready: true, today, month, defaultMonth: defaultMonth(today, history), lists, settings, history, companies, admins,
        replyTo: await replyTo(db), sendReady: !!(process.env.RESEND_API_KEY && process.env.P1_EMAIL_FROM) } });
    }

    if (resource === 'settings' && method === 'POST') {
      const { problem, value } = settingsInput(await body(request));
      if (problem) throw new ApiError(400, 'INVALID_VALUE', problem);
      return jsonResponse(200, { data: await saveSettings(db, value) });
    }

    if (resource === 'send' && method === 'POST') {
      const input = await body(request);
      if (input.confirmed !== true) throw new ApiError(400, 'CONFIRM_REQUIRED', '보내기 전에 한 번 더 확인해 주세요.');
      const month = String(input.month || '');
      if (!isMonth(month)) throw new ApiError(400, 'INVALID_VALUE', '보낼 달을 골라 주세요.');
      const { problem, value: mail } = settingsInput(input);
      if (problem) throw new ApiError(400, 'INVALID_VALUE', problem);
      const recipients = recipientsProblem(mail.to_emails, mail.cc_emails);
      if (recipients) throw new ApiError(400, 'INVALID_RECIPIENT', recipients);
      const apiKey = process.env.RESEND_API_KEY, from = process.env.P1_EMAIL_FROM;
      if (!apiKey || !from) throw new ApiError(503, 'EMAIL_NOT_CONFIGURED', '메일 발송 설정(Resend 발신 주소·API 키)이 아직 없습니다.');

      // 두 번 누름·이미 보낸 달 확인
      const recent = await rows(db.from('monthly_report_mails').select('id,status,created_at,sent_at,month').eq('month', month).order('created_at', { ascending: false }).limit(20));
      if (recent.some(item => item.status === 'pending' && Date.now() - Date.parse(item.created_at) < 180000)) throw new ApiError(409, 'SEND_IN_PROGRESS', '이 달 보고서 메일을 보내는 중입니다. 잠시 후 기록을 확인해 주세요.');
      const stale = recent.filter(item => item.status === 'pending').map(item => item.id);
      if (stale.length) await db.from('monthly_report_mails').update({ status: 'failed', error_message: '발송 결과를 확인하지 못했습니다. 받은편지함을 확인해 주세요.' }).in('id', stale).eq('status', 'pending');
      if (input.again !== true && recent.some(item => item.status === 'sent')) throw new ApiError(409, 'ALREADY_SENT', duplicateWarning(recent, month) + ' 다시 보내려면 다시 보내기를 선택해 주세요.');

      await saveSettings(db, mail).catch(() => null); // 받는 사람·문안은 다음 달에도 쓰도록 저장(실패해도 발송은 계속)
      const lists = await monthLists(db, month, cleanPins(input.pins));
      const selection = cleanSelection(input.selection), extras = cleanExtras(input.extras, month);
      const plans = KINDS.map(kind => planZip({ kind: kind.id, month, rows: lists[kind.id], entries: selection[kind.id], extras }));
      const count = plans.reduce((sum, plan) => sum + plan.files.length, 0);
      if (!count) throw new ApiError(400, 'NOTHING_TO_SEND', '보낼 보고서가 없습니다. 목록에서 체크하거나 파일을 올려 주세요.');
      const estimated = sizeProblem(plans.reduce((sum, plan) => sum + plan.bytes, 0));
      if (estimated) throw new ApiError(413, 'ATTACHMENT_TOO_LARGE', estimated);

      const [diagnosis, consulting] = plans;
      const vars = templateVars({ month, diagnosisCount: diagnosis.files.length, consultingCount: consulting.files.length, sender: profile.display_name });
      const subject = renderTemplate(mail.subject, vars), text = renderTemplate(mail.body, vars);
      const fileLog = plans.map(plan => ({ kind: plan.kind, zip: plan.zipName, files: plan.files.map(file => ({ name: file.name, company: file.company, source: file.source, size: file.size })) }));
      const inserted = await db.from('monthly_report_mails').insert({ month, to_emails: mail.to_emails, cc_emails: mail.cc_emails, subject, diagnosis_count: diagnosis.files.length,
        consulting_count: consulting.files.length, files: fileLog, total_bytes: 0, status: 'pending', sent_by: profile.id, sent_by_name: profile.display_name || null }).select('id').single();
      if (inserted.error?.code === '23505') throw new ApiError(409, 'SEND_IN_PROGRESS', '이 달 보고서 메일을 보내는 중입니다. 잠시 후 기록을 확인해 주세요.');
      if (inserted.error) dbFailure(inserted.error);
      const logId = inserted.data.id;
      const fail = async message => { await db.from('monthly_report_mails').update({ status: 'failed', error_message: String(message).slice(0, 300) }).eq('id', logId); };

      let attachments = [], total = 0;
      try {
        for (const plan of plans) {
          if (!plan.files.length) continue;
          const files = [];
          for (const file of plan.files) files.push({ name: file.name, data: await download(db, file) });
          const zip = await buildZip(files);
          total += zip.length;
          const tooLarge = sizeProblem(total);
          if (tooLarge) throw new ApiError(413, 'ATTACHMENT_TOO_LARGE', tooLarge);
          attachments.push({ filename: plan.zipName, content: Buffer.from(zip).toString('base64'), content_type: 'application/zip' });
        }
      } catch (error) {
        await fail(error?.message || '첨부 파일 오류');
        if (error instanceof ApiError) throw error;
        throw new ApiError(502, 'ATTACHMENT_FAILED', '보고서 파일을 읽지 못했습니다.');
      }
      const reply = await replyTo(db);
      let providerId = null;
      try {
        const response = await fetch('https://api.resend.com/emails', { method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `monthly-report-${logId}` },
          body: JSON.stringify({ from, to: mail.to_emails, ...(mail.cc_emails.length ? { cc: mail.cc_emails } : {}), subject, text, ...(reply ? { reply_to: reply } : {}), attachments }) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.id) throw new Error(response.status === 429 ? '메일 발송 한도에 도달했습니다. 잠시 후 다시 시도하세요.' : response.status === 413 ? '첨부가 너무 커서 메일 공급자가 거부했습니다. 나눠서 보내 주세요.' : '메일 공급자에서 발송을 거부했습니다. 발신 도메인과 첨부 파일을 확인하세요.');
        providerId = payload.id;
      } catch (error) { await fail(error?.message || '발송 실패'); throw new ApiError(502, 'EMAIL_SEND_FAILED', String(error?.message || '메일 발송에 실패했습니다.').slice(0, 300)); }
      const saved = await db.from('monthly_report_mails').update({ status: 'sent', provider_id: providerId, sent_at: new Date().toISOString(), total_bytes: total, error_message: null })
        .eq('id', logId).select(MAIL_COLUMNS).maybeSingle();
      return jsonResponse(201, { data: saved.data || { id: logId, month, status: 'sent' }, message: `보냈습니다 · 첨부 ${attachments.length}개 ${formatBytes(total)}` });
    }
    throw new ApiError(404, 'NOT_FOUND', '요청한 기능을 찾지 못했습니다.');
  } catch (error) {
    return errorResponse(error, '월간 보고서 정보를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
}

