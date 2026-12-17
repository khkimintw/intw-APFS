// 안내 메일 참조(CC) 서버 도우미. 규칙은 modules/outreachCc.js.
// 관리자 참조 주소는 항상 여기서 profiles를 다시 읽어 정한다(화면이 보낸 이메일은 쓰지 않음).
import { ApiError } from './contracts';
import { ccAdminList, resolveCcAdmins, cleanCcSettings } from '../../modules/outreachCc.js';

export async function loadCcAdmins(db) {
  const { data, error } = await db.from('profiles').select('id,display_name,email,role,approved,active').in('role', ['host', 'admin']).limit(200);
  if (error) throw new ApiError(500, 'DB_ERROR', '관리자 목록을 읽지 못했습니다.');
  return ccAdminList(data || []);
}

// 보내기 요청의 참조 설정 → { admins:[{id,name,email}], extra:[email] }. 없는 관리자·틀린 주소는 400.
export async function resolveCcRequest(db, { ids, extra } = {}) {
  let clean;
  try { clean = cleanCcSettings({ cc_admins: Array.isArray(ids) ? ids : [], cc_extra: Array.isArray(extra) ? extra : [] }); }
  catch (error) { throw new ApiError(400, 'INVALID_CC', error.message); }
  if (!clean.cc_admins.length) return { admins: [], extra: clean.cc_extra };
  const { found, missing } = resolveCcAdmins(clean.cc_admins, await loadCcAdmins(db));
  if (missing.length) throw new ApiError(400, 'INVALID_CC', '참조로 고른 관리자 중 사용 중이 아닌 계정이 있어요. 참조 목록을 다시 골라 주세요.');
  return { admins: found, extra: clean.cc_extra };
}

// 요약 메일 1통(받는 사람 여럿을 한 통의 to로). Resend.
export async function sendResendMail({ apiKey, from, to, cc = [], subject, text, html, replyTo, key }) {
  const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify({ from, to, ...(cc.length ? { cc } : {}), subject, text, ...(html ? { html } : {}), ...(replyTo ? { reply_to: replyTo } : {}) }) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.id) throw new Error(response.status === 429 ? '메일 발송 한도에 도달했습니다. 잠시 후 다시 시도하세요.' : '메일 공급자가 요약 메일을 거부했습니다.');
  return payload.id;
}
