// 로그인 없이 도는 안내 메일 기능 두 가지.
//  1) 예약 실행(/api/cron/outreach): Supabase 예약 작업(pg_cron)이 비밀값을 붙여 부른다. 알림 + 자동 발송을 켠 모집 메일 발송.
//  2) 응답 페이지(/r/{토큰}): 모집 메일의 [참석 가능]/[참석 어려움] 버튼. 링크를 여는 것만으로는 기록하지 않고(메일 보안 검사기가 링크를 미리 열 수 있음),
//     화면의 버튼을 눌러야 기록한다.
// DB 권한은 서비스 키 없이 '비밀값/토큰을 확인하는 DB 함수'로만 얻는다.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../public-config.js';
import {
  outreachAlarms, autoSendPlan, renderMail, templateVars, mailHtml, mailText, campaignSettings, eventDate,
  MAX_ATTACH_BYTES, SITE_DEFAULTS, validTime,
} from '../../modules/outreach.js';
import { koreanDay } from '../../modules/irCalendar.js';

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
    let sent = 0, failed = 0, skipped = 0;
    for (const recipient of recipients) {
      if (Date.now() - started > 200000) { summary.deferred += 1; continue; } // 남은 분은 다음 실행(2분 뒤)에 이어서
      const mail = renderMail(template, templateVars({ event: item.event, settings, recipient, senderName: '' }));
      const begun = await rpc('outreach_cron_begin', { p_campaign: item.campaign.id, p_step: step.id, p_contact: recipient.id, p_recipient: recipient.email, p_subject: mail.subject, p_body: mail.body, p_attachments: template.attachments }).catch(() => null);
      if (!begun?.id) { skipped += 1; continue; }
      const responseUrl = begun.token ? new URL(request.url).origin + '/r/' + begun.token : null;
      try {
        const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `outreach-${begun.id}` },
          body: JSON.stringify({ from, to: [recipient.email], subject: mail.subject, html: mailHtml(mail.body, inline, responseUrl), text: mailText(mail.body, responseUrl), reply_to: replyTo, ...(attachments.length ? { attachments } : {}) }) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.id) throw new Error(response.status === 429 ? '메일 발송 한도에 도달했습니다.' : '메일 공급자가 발송을 거부했습니다.');
        await rpc('outreach_cron_finish', { p_id: begun.id, p_provider: payload.id, p_error: null });
        sent += 1;
      } catch (error) { await rpc('outreach_cron_finish', { p_id: begun.id, p_provider: null, p_error: String(error.message).slice(0, 300) }).catch(() => null); failed += 1; }
      await sleep(600); // 공급자 초당 발송 한도
    }
    summary.sent += sent; summary.failed += failed; summary.skipped += skipped;
    if (sent || failed) await notify('outreach_auto', `${round} ${step.label} 자동 발송 ${sent}명${failed ? ` · 실패 ${failed}명` : ''}`, failed ? '실패한 분은 안내 메일 > 보낸 메일에서 확인하고 다시 보내 주세요.' : '안내 메일 > 보낸 메일에서 확인할 수 있어요.', `${key}:done:${Date.now()}`);
  }
  if (!summary.deferred) await rpc('outreach_cron_ok', {}).catch(() => null);
  return json({ ok: true, ...summary });
}

// ───── 응답 페이지 ─────
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const page = (title, inner, status = 200) => new Response(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{margin:0;background:#f4f7f6;font-family:'Pretendard','Malgun Gothic','Apple SD Gothic Neo',sans-serif;color:#1d2522}main{max-width:520px;margin:40px auto;padding:0 16px}.card{background:#fff;border:1px solid #dfe7e3;border-radius:16px;padding:28px 24px;box-shadow:0 6px 24px rgba(0,0,0,.04)}h1{font-size:21px;margin:6px 0 14px}.brand{display:flex;align-items:center;gap:8px;color:#0a7a5a;font-weight:700;font-size:14px}.brand img{width:28px;height:28px}dl{margin:16px 0;display:grid;grid-template-columns:64px 1fr;gap:6px 10px;font-size:14px}dt{color:#6b7671}dd{margin:0}.btns{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}button{flex:1;min-width:140px;padding:14px;border-radius:10px;border:0;font-size:16px;font-weight:700;cursor:pointer}.yes{background:#0a7a5a;color:#fff}.no{background:#e9eeec;color:#33403b}.pick{outline:3px solid #f5c26b}.note{font-size:13px;color:#6b7671;margin-top:16px;line-height:1.6}.state{padding:12px 14px;border-radius:10px;background:#eef8f4;color:#0a5c44;font-weight:600}.state.warn{background:#fff6e6;color:#8a5a00}</style></head>
<body><main><div class="card"><div class="brand"><img src="/brand/intween-logo.png" alt="">인트윈 · 농업정책보험금융원 IR</div>${inner}</div></main></body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } });

const STATUS_TEXT = { confirmed: '참석이 확정됐어요. 확정 안내 메일을 따로 보내드릴게요.', applied: '참석 가능으로 응답하셨어요. 담당자가 확인한 뒤 확정 메일을 보내드려요.', declined: '참석 어려움으로 응답하셨어요. 알려 주셔서 감사합니다.' };

function eventFacts(info) {
  const settings = campaignSettings({ settings: Object.fromEntries(Object.entries(info.settings || {}).filter(([, value]) => value)) }, info.event);
  const date = eventDate(info.event);
  return `<dl><dt>행사</dt><dd>${esc(settings.title)}</dd><dt>일시</dt><dd>${esc(date ? koreanDay(date) : '')} ${esc(settings.time)}</dd><dt>장소</dt><dd>${esc(settings.place)}</dd></dl>`;
}

export async function respondPage(request, token) {
  const db = anonDb();
  const { data: info, error } = await db.rpc('outreach_response_info', { p_token: String(token || '') });
  if (error) return page('잠시 후 다시 시도해 주세요', '<h1>잠시 후 다시 시도해 주세요</h1><p class="note">응답 화면을 불러오지 못했어요. 메일로 회신해 주셔도 됩니다.</p>', 503);
  if (!info) return page('링크를 확인해 주세요', '<h1>링크를 확인해 주세요</h1><p class="note">응답 링크가 올바르지 않거나 만료됐어요. 받으신 메일로 회신해 주셔도 됩니다.</p>', 404);
  const who = `${esc(info.name)}${info.title ? ' ' + esc(info.title) : ''}님${info.org ? ` <span style="color:#6b7671">(${esc(info.org)})</span>` : ''}`;
  if (request.method === 'POST') {
    const form = await request.formData().catch(() => null);
    const answer = form?.get('answer');
    if (info.closed) return page('응답이 마감됐어요', `<h1>응답이 마감됐어요</h1>${eventFacts(info)}<p class="note">행사가 끝나 응답을 받지 않아요.</p>`);
    const { data: out, error: respondError } = await db.rpc('outreach_respond', { p_token: String(token), p_answer: answer === 'yes' ? 'yes' : 'no' });
    if (respondError) return page('응답을 저장하지 못했어요', '<h1>응답을 저장하지 못했어요</h1><p class="note">잠시 후 다시 눌러 주시거나 메일로 회신해 주세요.</p>', 500);
    const status = out?.status;
    return page('응답해 주셔서 감사합니다', `<h1>응답해 주셔서 감사합니다</h1><p>${who}</p>${eventFacts(info)}<p class="state${status === 'declined' ? ' warn' : ''}">${esc(STATUS_TEXT[status] || '응답을 받았어요.')}</p>
      <p class="note">응답을 바꾸려면 메일 속 버튼을 다시 누르거나 메일로 회신해 주세요.</p>`);
  }
  const pick = new URL(request.url).searchParams.get('a');
  const current = info.status ? `<p class="state${info.status === 'declined' ? ' warn' : ''}">지금 응답: ${esc(STATUS_TEXT[info.status])}</p>` : '';
  if (info.closed) return page('응답이 마감됐어요', `<h1>응답이 마감됐어요</h1><p>${who}</p>${eventFacts(info)}${current}`);
  return page('IR 심사 참석 응답', `<h1>IR 심사 참석 여부를 알려 주세요</h1><p>${who}</p>${eventFacts(info)}${current}
    <form method="post"><div class="btns"><button class="yes${pick === 'yes' ? ' pick' : ''}" name="answer" value="yes">참석 가능</button><button class="no${pick === 'no' ? ' pick' : ''}" name="answer" value="no">참석 어려움</button></div></form>
    <p class="note">버튼을 눌러야 응답이 저장돼요. 운용사별 1인 선정 원칙에 따라, 확정되신 분께는 확정 메일을 따로 보내드려요.</p>`);
}
