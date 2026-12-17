// 로그인 없이 도는 안내 메일 기능 두 가지.
//  1) 예약 실행(/api/cron/outreach): Supabase 예약 작업(pg_cron)이 비밀값을 붙여 부른다. 알림 + 자동 발송을 켠 모집 메일 발송.
//  2) 응답 페이지(/r/{토큰}): 모집 메일의 [참석 가능]/[대리 참석]/[참석 어려움] 버튼. 링크를 여는 것만으로는 기록하지 않고(메일 보안 검사기가 링크를 미리 열 수 있음),
//     화면의 버튼을 눌러야 기록한다.
// DB 권한은 서비스 키 없이 '비밀값/토큰을 확인하는 DB 함수'로만 얻는다.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../public-config.js';
import {
  outreachAlarms, autoSendPlan, renderMail, templateVars, mailHtml, mailText, campaignSettings, eventDate,
  MAX_ATTACH_BYTES, SITE_DEFAULTS, validTime,
} from '../../modules/outreach.js';
import { koreanDay } from '../../modules/irCalendar.js';
import { readResponseForm, checkResponse } from '../../modules/outreachResponse.js';
import { mergeCc, ccText, cleanCcSettings, ccSummaryOn, ccSummaryMail } from '../../modules/outreachCc.js';
import { sendResendMail } from './outreachCc.js';

const anonDb = () => createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const validEmail = value => /^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$/.test(String(value || '').trim());

export async function runOutreachCron(request) {
  const secret = request.headers.get('x-cron-secret') || '';
  if (!/^[a-f0-9]{64}$/.test(secret)) return json({ error: 'FORBIDDEN' }, 403);
  const db = anonDb();
  const rpc = async (fn, args) => { const { data, error } = await db.rpc(fn, { p_secret: secret, ...args }); if (error) throw Object.assign(new Error(fn + ' failed'), { code: error.code }); return data; };
  let ctx;
  try { ctx = await rpc('outreach_cron_context', {}); } catch (error) { return json({ error: error.code === '42501' ? 'FORBIDDEN' : 'CONTEXT_FAILED' }, error.code === '42501' ? 403 : 500); }
  const site = ctx?.settings || {};
  const time = validTime(site.notify_time) ? site.notify_time : SITE_DEFAULTS.notify_time;
  const dayBefore = site.notify_day_before !== 'off';
  const replyToSite = validEmail(site.mail_reply_to) ? site.mail_reply_to : SITE_DEFAULTS.reply_to;
  const items = (ctx?.items || []).map(item => ({ ...item, contacts: ctx.contacts || [] }));
  const notify = (kind, title, body, key) => rpc('outreach_cron_notify', { p_kind: kind, p_title: title, p_body: body, p_dedupe: key }).catch(() => null);
  const summary = { alarms: 0, sent: 0, failed: 0, skipped: 0, deferred: 0 };

  // 1) 알림(관리자가 사이트를 안 열어도)
  for (const alarm of outreachAlarms(items, { time, dayBefore })) { await notify(alarm.kind, alarm.title, alarm.body, alarm.key); summary.alarms++; }

  // 2) 자동 발송
  const apiKey = process.env.RESEND_API_KEY, from = process.env.P1_EMAIL_FROM;
  const started = Date.now();
  for (const plan of autoSendPlan(items, { time })) {
    const { ctx: item, step, settings, template, recipients } = plan;
    const round = item.event.round_number ? item.event.round_number + '회차' : 'IR';
    const key = `outreach:${item.event.id}:${step.id}:auto:${eventDate(item.event)}`;
    if (!recipients.length) { await notify('outreach_auto', `${round} ${step.label} 자동 발송: 보낼 분이 없어요`, '추천 대상이 없어 보내지 않았어요(정원·운용사 규칙 확인).', key + ':none'); continue; }
    const problems = [...plan.problems];
    if (!apiKey || !from) problems.push('메일 발송 설정(Resend)이 없습니다');
    // 첨부: 자동 발송을 켤 때 만들어 둔 내려받기 링크로 받는다.
    const links = item.campaign?.settings?.auto_files?.[step.id] || {};
    const attachments = [];
    let total = 0;
    if (!problems.length) {
      try {
        for (const [index, file] of template.attachments.entries()) {
          const url = links[file.path];
          if (!url) throw new Error(`첨부 링크가 없어요(${file.name}). 문안을 한 번 다시 저장해 주세요`);
          const response = await fetch(url);
          if (!response.ok) throw new Error(`첨부를 받지 못했어요(${file.name})`);
          const bytes = Buffer.from(await response.arrayBuffer());
          total += bytes.length;
          if (total > MAX_ATTACH_BYTES) throw new Error('첨부가 모두 합쳐 25MB를 넘어요');
          attachments.push({ filename: file.name, content: bytes.toString('base64'), ...(file.type ? { content_type: file.type } : {}), ...(file.inline ? { content_id: `img${index + 1}-auto` } : {}) });
        }
      } catch (error) { problems.push(error.message); }
    }
    if (problems.length) { await notify('outreach_auto', `${round} ${step.label} 자동 발송을 못 했어요`, problems.join(' · ').slice(0, 200), key + ':blocked'); continue; }
    const inline = attachments.filter(file => file.content_id).map(file => file.content_id);
    const replyTo = [settings.reply_to, replyToSite].map(value => String(value || '').trim()).find(validEmail);
    // 참조(CC): 회차에 저장한 관리자·추가 주소. 관리자 주소는 DB 함수가 승인·활성 관리자만 돌려준다.
    let ccSet = { cc_admins: [], cc_extra: [] };
    try { ccSet = cleanCcSettings({ cc_admins: settings.cc_admins || [], cc_extra: settings.cc_extra || [] }); } catch { /* 잘못 저장된 값은 참조 없이 */ }
    const ccAdmins = ccSet.cc_admins.length ? await rpc('outreach_cron_admin_cc', { p_ids: ccSet.cc_admins.filter(id => /^[0-9a-f-]{36}$/i.test(id)) }).catch(() => []) : [];
    const ccPeople = mergeCc({ admins: Array.isArray(ccAdmins) ? ccAdmins : [], extra: ccSet.cc_extra });
    const ccSummary = ccPeople.length > 0 && ccSummaryOn(settings.cc_summary, recipients.length);
    const results = [];
    let sent = 0, failed = 0, skipped = 0;
    for (const recipient of recipients) {
      if (Date.now() - started > 200000) { summary.deferred += 1; continue; } // 남은 분은 다음 실행(2분 뒤)에 이어서
      const mail = renderMail(template, templateVars({ event: item.event, settings, recipient, senderName: '' }));
      const begun = await rpc('outreach_cron_begin', { p_campaign: item.campaign.id, p_step: step.id, p_contact: recipient.id, p_recipient: recipient.email, p_subject: mail.subject, p_body: mail.body, p_attachments: template.attachments }).catch(() => null);
      if (!begun?.id) { skipped += 1; continue; }
      const responseUrl = begun.token ? new URL(request.url).origin + '/r/' + begun.token : null;
      const cc = ccSummary ? [] : mergeCc({ to: recipient.email, admins: ccPeople });
      if (cc.length) await rpc('outreach_cron_set_cc', { p_id: begun.id, p_cc: ccText(cc) }).catch(() => null);
      try {
        const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `outreach-${begun.id}` },
          body: JSON.stringify({ from, to: [recipient.email], ...(cc.length ? { cc } : {}), subject: mail.subject, html: mailHtml(mail.body, inline, responseUrl), text: mailText(mail.body, responseUrl), reply_to: replyTo, ...(attachments.length ? { attachments } : {}) }) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.id) throw new Error(response.status === 429 ? '메일 발송 한도에 도달했습니다.' : '메일 공급자가 발송을 거부했습니다.');
        await rpc('outreach_cron_finish', { p_id: begun.id, p_provider: payload.id, p_error: null });
        sent += 1; results.push({ name: recipient.name, recipient: recipient.email, subject: mail.subject, status: 'sent' });
      } catch (error) { await rpc('outreach_cron_finish', { p_id: begun.id, p_provider: null, p_error: String(error.message).slice(0, 300) }).catch(() => null); failed += 1; results.push({ name: recipient.name, recipient: recipient.email, subject: mail.subject, status: 'failed', error: error.message }); }
      await sleep(600); // 공급자 초당 발송 한도
    }
    summary.sent += sent; summary.failed += failed; summary.skipped += skipped;
    // 참조 대신 요약 1통(실패해도 발송 결과는 그대로)
    if (ccSummary && results.length) {
      const digest = ccSummaryMail({ round, stepLabel: step.label, rows: results, auto: true });
      try {
        const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `${key}:summary:${results.length}:${sent}` },
          body: JSON.stringify({ from, to: ccPeople, subject: digest.subject, text: digest.text, reply_to: replyTo }) });
        if (!response.ok) throw new Error('summary');
      } catch { await notify('outreach_auto', `${round} ${step.label} 자동 발송 요약 메일을 못 보냈어요`, '보낸 메일 목록에서 결과를 확인해 주세요.', `${key}:summary-failed:${Date.now()}`); }
    }
    if (sent || failed) await notify('outreach_auto', `${round} ${step.label} 자동 발송 ${sent}명${failed ? ` · 실패 ${failed}명` : ''}`, failed ? '실패한 분은 안내 메일 > 보낸 메일에서 확인하고 다시 보내 주세요.' : '안내 메일 > 보낸 메일에서 확인할 수 있어요.', `${key}:done:${Date.now()}`);
  }
  if (!summary.deferred) await rpc('outreach_cron_ok', {}).catch(() => null);
  // 3) 월요일 09시 '가능 날짜 갱신' 메일(관리자가 켠 경우만, DB가 시간·중복을 거른다)
  summary.availability = 0;
  if (apiKey && from) {
    const targets = await rpc('availability_mail_targets', {}).catch(() => []);
    const origin = new URL(request.url).origin, done = [];
    for (const item of Array.isArray(targets) ? targets : []) {
      if (Date.now() - started > 200000) break;
      try {
        await sendResendMail({ apiKey, from, to: [item.email], replyTo: replyToSite, key: `avail:${item.id}:${item.week}`,
          subject: '[농금원 지원사업] 이번 주 컨설팅 가능 날짜를 알려 주세요',
          text: `${item.name}님, 안녕하세요.\n\n이번 달·다음 달 컨설팅이 가능한 날짜를 갱신해 주세요. 팀장이 이 날짜를 보고 경영체를 배정합니다.\n\n로그인 후 '가능 일정' 메뉴에서 날짜를 눌러 고르고 저장하면 됩니다.\n${origin}/?s=availability\n\n(매주 월요일 오전 9시에 보내는 안내입니다.)` });
        done.push(item.id);
      } catch { /* 다음 분에 다시 */ }
    }
    if (done.length) { await rpc('availability_mail_mark', { p_ids: done }).catch(() => null); summary.availability = done.length; }
  }
  return json({ ok: true, ...summary });
}

// ───── 응답 페이지 ─────
// 구글폼 대신: 받는 분이 누구인지 이미 알아서(전용 링크) 아는 정보는 미리 채워 두고, 참석 가능 / 대리 참석 / 참석 어려움 중 하나만 고르면 된다.
// 가능·대리일 때만 개인정보(성함·소속·직책·연락처·이메일)와 수집·이용 동의를 받는다. 어려움은 개인정보 없이 한 번에.
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const CSS = `body{margin:0;background:#f4f7f6;font-family:'Pretendard','Malgun Gothic','Apple SD Gothic Neo',sans-serif;color:#1d2522}main{max-width:560px;margin:32px auto;padding:0 14px}.card{background:#fff;border:1px solid #dfe7e3;border-radius:16px;padding:26px 22px;box-shadow:0 6px 24px rgba(0,0,0,.04)}h1{font-size:21px;margin:6px 0 12px}.brand{display:flex;align-items:center;gap:8px;color:#0a7a5a;font-weight:700;font-size:14px}.brand img{width:28px;height:28px}
dl{margin:14px 0;display:grid;grid-template-columns:52px 1fr;gap:6px 10px;font-size:14px;background:#f7faf9;border-radius:10px;padding:12px 14px}dt{color:#6b7671}dd{margin:0}
.choices{display:grid;gap:8px;margin:18px 0 6px}.choice{display:flex;gap:10px;align-items:flex-start;border:1.5px solid #dfe7e3;border-radius:12px;padding:12px 14px;cursor:pointer}.choice input{margin-top:3px;accent-color:#0a7a5a;width:18px;height:18px}.choice b{display:block;font-size:16px}.choice small{color:#6b7671;font-size:13px}.choice:has(input:checked){border-color:#0a7a5a;background:#f0f8f4}
fieldset{border:0;padding:0;margin:14px 0 0;display:none}fieldset legend{font-weight:700;font-size:15px;margin-bottom:8px}label.f{display:block;font-size:13px;color:#4a5651;margin:8px 0}label.f input{display:block;box-sizing:border-box;width:100%;margin-top:4px;padding:10px 12px;border:1px solid #cfdad5;border-radius:8px;font-size:15px}.two{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}
form:has(#a-yes:checked) .me,form:has(#a-proxy:checked) .me,form:has(#a-proxy:checked) .px,form:has(#a-yes:checked) .consent,form:has(#a-proxy:checked) .consent,form:has(#a-yes:checked) .other{display:block}
.me .for-proxy,form:has(#a-proxy:checked) .me .for-yes{display:none}form:has(#a-proxy:checked) .me .for-proxy{display:inline}.hint{font-size:13px;color:#4a5651;margin:0 0 4px;line-height:1.55}
.me label.f input{background:#f7faf9}.me label.f input:focus,.px label.f input:focus{background:#fff;border-color:#0a7a5a;outline:2px solid #cfe9df}
.other{display:none;margin:14px 0 0;padding:12px 14px;border-radius:10px;background:#fff4f4;border:1px solid #f1c9c9;font-size:14px;line-height:1.6;color:#7a2020}.other label{color:#a12626;font-weight:700;text-decoration:underline;cursor:pointer}
.px{border:1.5px solid #e3a5a5;border-radius:12px;padding:12px 14px 6px;background:#fffafa}.px legend{color:#a12626;padding:0 4px}
.consent{background:#f7faf9;border-radius:10px;padding:12px 14px}.consent p{font-size:12.5px;color:#4a5651;line-height:1.65;margin:0 0 8px}.consent label{font-size:14px;font-weight:700;display:flex;gap:8px;align-items:center}.consent input{width:18px;height:18px;accent-color:#0a7a5a}
button{width:100%;margin-top:18px;padding:14px;border-radius:10px;border:0;font-size:16px;font-weight:700;cursor:pointer;background:#0a7a5a;color:#fff}
.note{font-size:13px;color:#6b7671;margin-top:14px;line-height:1.6}.state{padding:12px 14px;border-radius:10px;background:#eef8f4;color:#0a5c44;font-weight:600}.state.warn{background:#fff6e6;color:#8a5a00}.err{padding:10px 12px;border-radius:8px;background:#fdecec;color:#a12626;font-size:14px;font-weight:600}.test{padding:8px 12px;border-radius:8px;background:#fff3d6;color:#7a5200;font-size:13px;font-weight:700;margin:10px 0}.link{display:block;text-align:center;margin-top:14px;padding:12px;border-radius:10px;background:#e9eeec;color:#1d2522;font-weight:700;text-decoration:none}
@media(max-width:420px){.two{grid-template-columns:1fr}}`;
const page = (title, inner, status = 200) => new Response(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${CSS}</style></head>
<body><main><div class="card"><div class="brand"><img src="/brand/intween-logo.png" alt="">인트윈 · 농업정책보험금융원 IR</div>${inner}</div></main></body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } });

const STATUS_TEXT = { confirmed: '참석이 확정됐어요. 확정 안내 메일을 따로 보내드릴게요.', applied: '참석 가능으로 응답하셨어요. 담당자가 확인한 뒤 확정 메일을 보내드려요.', declined: '참석 어려움으로 응답하셨어요. 알려 주셔서 감사합니다.' };
const ANSWER_TEXT = { yes: '본인 참석', proxy: '대리 참석', no: '참석 어려움' };
export const CONSENT_TEXT = '수집·이용 주체: (주)인트윈(농업정책보험금융원 투자 전 지원사업 운영 수행기관) · 수집 항목: 성명, 소속 기관, 직책, 연락처, 이메일 · 이용 목적: 사업설명회(IR) 심사위원 모집·확정 안내, 행사 운영 연락, 심사 수당 지급 안내 · 보유 기간: 해당 사업연도 사업 종료 시까지(이후 지체 없이 파기) · 동의를 거부할 수 있으며, 거부하시면 심사위원 참석 신청이 어렵습니다.';

function eventFacts(info) {
  const settings = campaignSettings({ settings: Object.fromEntries(Object.entries(info.settings || {}).filter(([, value]) => value)) }, info.event);
  const date = eventDate(info.event);
  const row = (label, value) => (value ? `<dt>${label}</dt><dd>${esc(value)}</dd>` : '');
  return `<dl>${row('행사', settings.title)}${row('일시', `${date ? koreanDay(date) : ''} ${settings.time || ''}`.trim())}${row('장소', settings.place)}${row('내용', settings.content)}${row('분야', settings.field)}${row('수당', settings.fee)}</dl>`;
}

function formHtml(info, { pick, values = {}, error = '', test = false }) {
  const prev = info.response || {};
  const chosen = pick || (info.status ? prev.answer || (info.status === 'declined' ? 'no' : 'yes') : '');
  const v = (key, fallback = '') => esc(values[key] ?? fallback);
  const mine = prev.answer === 'yes' ? prev : {};
  const theirs = prev.answer === 'proxy' ? prev : {};
  const radio = (value, title, hint) => `<label class="choice"><input type="radio" name="answer" id="a-${value}" value="${value}"${chosen === value ? ' checked' : ''}><span><b>${title}</b><small>${hint}</small></span></label>`;
  // 연락처는 메일이 다른 분께 전달될 수 있어 끝 4자리만 보여 준다(비워 두면 등록된 번호 그대로).
  const phoneHint = info.phone_tail ? `등록된 번호 …${esc(info.phone_tail)} (바뀐 경우만 적기)` : '010-0000-0000';
  const who = `${esc(info.name)}${info.title ? ' ' + esc(info.title) : ''}님${info.org ? ` <span style="color:#6b7671">(${esc(info.org)})</span>` : ''}`;
  const current = info.status ? `<p class="state${info.status === 'declined' ? ' warn' : ''}">지금 응답: ${esc(ANSWER_TEXT[prev.answer] ? ANSWER_TEXT[prev.answer] + ' · ' : '')}${esc(STATUS_TEXT[info.status])}</p>` : '';
  return `${test ? '<p class="test">가상 테스트 화면이에요. 실제 명단·응답에는 기록되지 않아요.</p>' : ''}<h1>IR 심사 참석 여부를 알려 주세요</h1><p>${who}</p>${eventFacts(info)}${current}
  ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
  <form method="post">
    <div class="choices">${radio('yes', '참석 가능', '메일을 받은 제가 직접 심사에 참석할게요')}${radio('proxy', '대리 참석', '다른 분이 대신 참석해요 (선·후임 등)')}${radio('no', '참석 어려움', '이번 회차는 어려워요')}</div>
    <fieldset class="me"><legend><span class="for-yes">참석하실 분 정보 확인</span><span class="for-proxy">메일 받으신 분(${esc(info.name)}님) 정보 확인</span></legend>
      <p class="hint">등록된 정보를 미리 채워 두었어요. <b>맞는지 한 번 확인</b>하시고, 다른 칸은 눌러서 고쳐 주세요.</p>
      <div class="two"><label class="f">성함<input name="me_name" maxlength="50" autocomplete="name" value="${v('me_name', mine.name || info.name)}"></label><label class="f">직책<input name="me_title" maxlength="50" value="${v('me_title', mine.title || info.title || '')}"></label></div>
      <label class="f">소속 기관<input name="me_org" maxlength="100" autocomplete="organization" value="${v('me_org', mine.org || info.org || '')}"></label>
      <div class="two"><label class="f">연락처<input name="me_phone" maxlength="40" inputmode="tel" autocomplete="tel" placeholder="${phoneHint}" value="${v('me_phone', mine.phone || '')}"></label><label class="f">이메일<input name="me_email" maxlength="240" type="email" autocomplete="email" value="${v('me_email', mine.email || info.email || '')}"></label></div>
    </fieldset>
    <div class="other" role="note">실제로 참석하시는 분이 <b>메일을 받은 분과 다른 경우</b>에는 <label for="a-proxy">위에서 '대리 참석'을 고르고</label> 실제 참석하실 분의 정보를 따로 적어 주세요. 위 칸을 그분 정보로 덮어쓰지 말아 주세요.</div>
    <fieldset class="px"><legend>실제 참석하실 분 정보 (필수)</legend>
      <p class="hint">메일을 받은 분과 실제 참석자가 다를 때 적어 주세요. 확정 안내 메일은 이 이메일로 보내고, 메일 받으신 분께도 참조로 보내드려요.</p>
      <div class="two"><label class="f">성함 *<input name="px_name" maxlength="50" value="${v('px_name', theirs.name || '')}"></label><label class="f">직책<input name="px_title" maxlength="50" value="${v('px_title', theirs.title || '')}"></label></div>
      <label class="f">소속 기관 *<input name="px_org" maxlength="100" value="${v('px_org', theirs.org || info.org || '')}"></label>
      <div class="two"><label class="f">연락처 *<input name="px_phone" maxlength="40" inputmode="tel" placeholder="010-0000-0000" value="${v('px_phone', theirs.phone || '')}"></label><label class="f">이메일 *<input name="px_email" maxlength="240" type="email" value="${v('px_email', theirs.email || '')}"></label></div>
    </fieldset>
    <fieldset class="consent"><legend>개인정보 수집·이용 동의 (필수)</legend><p>${esc(CONSENT_TEXT)}</p><label><input type="checkbox" name="consent" value="yes"${values.consent === 'yes' ? ' checked' : ''}>동의합니다</label></fieldset>
    <button type="submit">응답 보내기</button>
  </form>
  <p class="note">보내기를 눌러야 응답이 저장돼요. 운용사별 1인 선정 원칙에 따라, 확정되신 분께는 확정 메일을 따로 보내드려요. 행사 전까지는 같은 링크로 응답을 바꿀 수 있어요.</p>`;
}

// 응답 뒤 보여 줄 요약: 참석하실 분과(다르면) 메일 받으신 분을 함께.
function summaryHtml(info, input) {
  if (input.answer === 'no') return '';
  const d = input.detail, self = input.answer === 'proxy' ? d.self || {} : d;
  const row = (label, value) => (value ? `<dt>${label}</dt><dd>${esc(value)}</dd>` : '');
  const phone = (value, tail) => value || (tail ? '등록된 번호 …' + tail : '');
  const attendee = `<dl>${row('참석', ANSWER_TEXT[input.answer])}${row('성함', `${d.name || info.name}${d.title ? ' ' + d.title : ''}`)}${row('소속', d.org || info.org)}${row('연락처', phone(d.phone, input.answer === 'yes' && info.phone_tail))}${row('이메일', d.email || info.email)}</dl>`;
  if (input.answer !== 'proxy') return attendee;
  return `<p class="hint" style="margin-top:12px"><b>실제 참석하실 분</b></p>${attendee}<p class="hint"><b>메일 받으신 분</b></p><dl>${row('성함', `${self.name || info.name}${(self.title || info.title) ? ' ' + (self.title || info.title) : ''}`)}${row('소속', self.org || info.org)}${row('연락처', phone(self.phone, info.phone_tail))}${row('이메일', self.email || info.email)}</dl>`;
}

// ── 가상(Pseudo) 테스트 링크: 실제 DB 대신 서명한 값으로 같은 화면을 보여 준다(기록은 하지 않음). ──
const pseudoKey = () => (process.env.RESEND_API_KEY ? createHash('sha256').update('apfs-pseudo-response:' + process.env.RESEND_API_KEY).digest() : null);
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const sign = (key, text) => createHmac('sha256', key).update(text).digest('base64url').slice(0, 32);
export function pseudoResponseToken(data) {
  const key = pseudoKey();
  if (!key) return null;
  const body = b64({ ...data, x: Date.now() + 14 * 86400000 });
  return 'p.' + body + '.' + sign(key, body);
}
function readPseudoToken(token) {
  const key = pseudoKey();
  const [, body, sig] = String(token).split('.');
  if (!key || !body || !sig || body.length > 3000) return null;
  const want = Buffer.from(sign(key, body)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try { const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); return data && data.x > Date.now() ? data : null; } catch { return null; }
}

export async function respondPage(request, token) {
  const url = new URL(request.url);
  const test = String(token || '').startsWith('p.');
  let info;
  if (test) {
    info = readPseudoToken(token);
    if (info) info = { ...info, status: null, response: null, closed: false };
  } else {
    const { data, error } = await anonDb().rpc('outreach_response_info', { p_token: String(token || '') });
    if (error) return page('잠시 후 다시 시도해 주세요', '<h1>잠시 후 다시 시도해 주세요</h1><p class="note">응답 화면을 불러오지 못했어요. 메일로 회신해 주셔도 됩니다.</p>', 503);
    info = data;
  }
  if (!info) return page('링크를 확인해 주세요', '<h1>링크를 확인해 주세요</h1><p class="note">응답 링크가 올바르지 않거나 만료됐어요. 받으신 메일로 회신해 주셔도 됩니다.</p>', 404);
  if (info.closed) return page('응답이 마감됐어요', `<h1>응답이 마감됐어요</h1>${eventFacts(info)}<p class="note">행사가 끝나 응답을 받지 않아요.</p>`);
  if (request.method !== 'POST') return page('IR 심사 참석 응답', formHtml(info, { pick: url.searchParams.get('a'), test }));

  const form = await request.formData().catch(() => null);
  const input = readResponseForm(form);
  const values = Object.fromEntries([...(form?.entries?.() || [])].map(([key, value]) => [key, String(value).slice(0, 240)]));
  const problem = checkResponse(input, info);
  if (problem) return page('IR 심사 참석 응답', formHtml(info, { pick: input.answer, values, error: problem, test }), 400);
  const summary = summaryHtml(info, input);
  if (test) {
    // 가상 화면(관리자 브라우저)에 같은 응답을 넣어 볼 수 있는 링크
    const { data: kept } = await anonDb().rpc('outreach_pseudo_respond', { p_sig: String(token).split('.')[2], p_answer: input.answer, p_detail: input.detail });
    const back = url.origin + '/?s=outreach&e=' + encodeURIComponent(info.event?.id || '') + '&pr=' + b64({ c: info.c, a: input.answer, d: input.detail });
    const after = kept === true
      ? ''
      : `<a class="link" href="${esc(back)}">가상 화면(모집 현황)에 이 응답 넣어 보기</a><p class="note">가상 화면을 쓰던 브라우저에서 열어야 반영돼요.</p>`;
    return page('응답해 주셔서 감사합니다', `<p class="test">가상 테스트 응답이에요. 실제 명단·응답에는 기록되지 않았어요.</p><h1>응답해 주셔서 감사합니다</h1><p>${esc(info.name)}님 · ${esc(ANSWER_TEXT[input.answer])}</p>${summary}${after}`);
  }
  const { data: out, error } = await anonDb().rpc('outreach_respond', { p_token: String(token), p_answer: input.answer, p_detail: input.detail });
  if (error) {
    const text = /CONSENT_REQUIRED/.test(error.message) ? '개인정보 수집·이용에 동의해 주셔야 신청할 수 있어요.' : /BAD_DETAIL/.test(error.message) ? '입력하신 정보를 확인해 주세요(성함·소속·연락처·이메일).' : /CLOSED/.test(error.message) ? '행사가 끝나 응답을 받지 않아요.' : '';
    if (text) return page('IR 심사 참석 응답', formHtml(info, { pick: input.answer, values, error: text }), 400);
    return page('응답을 저장하지 못했어요', '<h1>응답을 저장하지 못했어요</h1><p class="note">잠시 후 다시 눌러 주시거나 메일로 회신해 주세요.</p>', 500);
  }
  const status = out?.status;
  return page('응답해 주셔서 감사합니다', `<h1>응답해 주셔서 감사합니다</h1><p>${esc(info.name)}님 · ${esc(ANSWER_TEXT[input.answer])}</p>${summary}<p class="state${status === 'declined' ? ' warn' : ''}">${esc(STATUS_TEXT[status] || '응답을 받았어요.')}</p>
    <p class="note">응답을 바꾸려면 메일 속 버튼을 다시 누르거나 메일로 회신해 주세요.</p>`);
}
