// 가상 미리보기용 안내 메일: 실제로 보내지 않고 가상 데이터에만 기록한다(가상 데이터는 관리자끼리 공유 저장소로 함께 쓴다: modules/pseudoSync.js).
// 허용된 테스트 주소로 실제로 보낸 메일은 화면이 서버(/pseudo-outreach-email)로 보낸 뒤 여기에 delivered로 기록한다.
import { stepById, activeStepById, campaignStages, inheritStages, mergeRemovedStages, contactPayload, campaignPayload, cleanAttachments, outreachReminders, outreachAlarms, autoSendPlan, decideResponse, renderMail, templateVars, upcomingPresentations, eventDate, companyEmail, addDays } from './outreach.js';
import { koreaDate, dayGap } from './operationsDashboard.js';
import { responseRecord, confirmRecipient, reportedOf, PERSON_FIELDS } from './outreachResponse.js';
import { ccAdminList, resolveCcAdmins, cleanCcSettings, mergeCc, ccText, CC_MAX_TOTAL } from './outreachCc.js';

const uid = key => 'p-' + key + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
const fail = message => { throw Error(message); };
const keepAnswer = prev => (prev ? Object.fromEntries(['response', 'reported_info', 'reported_at', 'actual_attendee', 'actual_differs'].filter(key => key in prev).map(key => [key, prev[key]])) : {});

const SAMPLE_CONTACTS = [
  ['가온벤처스', '김가온', '수석심사역', true, 2026], ['누리인베스트', '이누리', '이사', true, 2026], ['다솜파트너스', '박다솜', '심사역', true, 2025],
  ['라온캐피탈', '최라온', '팀장', false, 2025], ['마루액셀러레이터', '정마루', '책임', false, 2026], ['바람투자', '한바람', '심사역', false, 2023],
  ['새벽벤처파트너스', '윤새벽', '상무', false, 2021], ['아라인베스트먼트', '오아라', '심사역', false, 2025], ['자람에이씨', '서자람', '매니저', true, 2026],
  ['하랑벤처스', '임하랑', '부장', false, 2022],
];

// 처음 열 때 예시 명단과 17회차 진행 상황(1·2차 모집 보냄, 회신 일부)을 만든다.
function ensure(d) {
  if (Array.isArray(d.investorContacts)) return false;
  const now = new Date().toISOString();
  d.investorContacts = SAMPLE_CONTACTS.map(([org, name, title, recent, year], index) => ({ id: 'p-inv-' + (index + 1), org, name, title, email: `investor${index + 1}@example.invalid`, phone: '', recent_participant: recent, last_year: year, note: '', active: true, created_at: now, updated_at: now }));
  d.outreachCampaigns = []; d.outreachParticipants = []; d.outreachMessages = [];
  const event = (d.irEvents || []).find(item => item.id === 'p-ir-17');
  if (event) {
    const campaign = { id: 'p-camp-17', ir_event_id: event.id, settings: { sender: '가상 매니저' }, templates: {}, done: {}, created_at: now, updated_at: now };
    d.outreachCampaigns.push(campaign);
    const date = eventDate(event);
    const at = offset => addDays(date, offset) + 'T01:00:00.000Z';
    const log = (step, contact, offset) => d.outreachMessages.push({ id: uid('om'), campaign_id: campaign.id, step, contact_id: contact.id, company_id: null, recipient: contact.email, subject: '(예시 기록) ' + stepById(step).label, body: '예시 기록 · 실제 발송 아님', attachments: [], actor_id: 'p-admin', actor_name: '가상 관리자', status: 'sent', sent_at: at(offset), created_at: at(offset), pseudo_seed: true });
    const today = koreaDate();
    if (addDays(date, -21) <= today) d.investorContacts.filter(item => item.recent_participant).forEach(item => log('acvc_r1', item, -21));
    if (addDays(date, -18) <= today) d.investorContacts.filter(item => !item.recent_participant && item.last_year >= Number(date.slice(0, 4)) - 1).forEach(item => log('acvc_r2', item, -18));
    d.outreachParticipants.push({ campaign_id: campaign.id, contact_id: 'p-inv-1', status: 'applied', note: '', updated_at: now }, { campaign_id: campaign.id, contact_id: 'p-inv-4', status: 'applied', note: '', updated_at: now }, { campaign_id: campaign.id, contact_id: 'p-inv-3', status: 'declined', note: '일정 겹침', updated_at: now });
  }
  return true;
}

function campaignFor(d, event, create) {
  let campaign = d.outreachCampaigns.find(item => item.ir_event_id === event.id);
  if (!campaign && create) {
    const prev = d.outreachCampaigns[d.outreachCampaigns.length - 1];
    campaign = { id: uid('camp'), ir_event_id: event.id, settings: prev ? { ...prev.settings, title: undefined, reply_by: undefined } : {}, templates: Object.fromEntries(Object.entries(prev?.templates || {}).map(([key, value]) => [key, { subject: value?.subject || '', body: value?.body || '', attachments: [] }])), done: {}, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    // 회차마다 다른 값(날짜·줌 정보)은 이어받지 않는다. 실제 서버(lib/server/api.js outreachCampaign)도 문안은 제목·본문만 이어받는다.
    for (const key of ['title', 'official_title', 'reply_by', 'deck_due', 'edu_date', 'notice_date', 'zoom_link', 'zoom_id', 'zoom_pw', 'auto_steps', 'auto_files', 'stages']) delete campaign.settings[key];
    // 모집 차수 구조(D-n·대상)는 이어받는다. 일정에서 뺀 차수·직접 정한 날짜는 빼고.
    const stages = inheritStages(prev?.settings?.stages);
    if (stages) campaign.settings.stages = stages;
    d.outreachCampaigns.push(campaign);
  }
  return campaign || null;
}
function context(d, event, create) {
  const campaign = campaignFor(d, event, create);
  const companies = event.round_number ? d.companies.filter(company => company.ir_round === event.round_number).map(company => ({ id: company.id, business_name: company.business_name, ir_round: company.ir_round, status: company.status, contact_name: company.contact_name || '', contact_email: company.contact_email || '', representative_name: company.representative_name || '', representative_email: company.representative_email || '' })) : [];
  return {
    event, campaign, site_reply_to: d.mailReplyTo || 'sasurae@intw.co.kr', contacts: [...d.investorContacts].sort((a, b) => String(a.org || '').localeCompare(String(b.org || ''), 'ko')), companies,
    participants: campaign ? d.outreachParticipants.filter(item => item.campaign_id === campaign.id) : [],
    messages: campaign ? d.outreachMessages.filter(item => item.campaign_id === campaign.id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(item => ({ ...item, actor_name: item.actor_name || '가상 관리자' })) : [],
  };
}

export function handlePseudoOutreach(d, session, path, method, body) {
  if (!path.startsWith('/investor-contacts') && !path.startsWith('/outreach')) return null;
  if (session.pseudoMode !== 'admin') fail('가상 관리자만 안내 메일을 다룰 수 있습니다.');
  let changed = ensure(d);
  const done = out => ({ out, changed });
  const input = (value, create) => { try { return contactPayload(value || {}, { create }); } catch (error) { fail(error.message); } };
  if (path === '/investor-contacts' && method === 'GET') return done([...d.investorContacts]);
  // 참조(CC)로 고를 수 있는 가상 관리자(실제 서버와 같은 규칙)
  if (path === '/outreach-cc-admins' && method === 'GET') return done(ccAdminList(d.profiles || []));
  // 가상 테스트 메일 응답 중 이미 넣은 것(공유 가상 데이터에 둬서 다른 관리자 화면에서도 두 번 넣지 않게)
  if (path === '/outreach/inbox-seen' && method === 'GET') return done({ ...(d.pseudoInboxSeen || {}) });
  if (path === '/outreach/inbox-seen' && method === 'POST') {
    d.pseudoInboxSeen = d.pseudoInboxSeen || {};
    for (const [sig, at] of Object.entries(body?.seen || {}).slice(0, 500)) if (/^[A-Za-z0-9_-]{1,200}$/.test(sig)) d.pseudoInboxSeen[sig] = String(at || '').slice(0, 40);
    const keys = Object.keys(d.pseudoInboxSeen);
    for (const key of keys.slice(0, Math.max(0, keys.length - 500))) delete d.pseudoInboxSeen[key];
    changed = true; return done({ ok: true });
  }
  if (path === '/investor-contacts' && method === 'POST') {
    const row = input(body, true);
    if (d.investorContacts.some(item => item.email.toLowerCase() === row.email)) fail('같은 이메일이 이미 명단에 있습니다.');
    const out = { id: uid('inv'), org: null, title: null, phone: null, note: null, recent_participant: false, last_year: null, active: true, ...row, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    d.investorContacts.push(out); changed = true; return done(out);
  }
  if (path === '/investor-contacts/import' && method === 'POST') {
    let inserted = 0, updated = 0; const seen = new Set();
    for (const raw of (body.rows || []).slice(0, 2000)) {
      let row; try { row = contactPayload(raw || {}, { create: true }); } catch { continue; }
      if (seen.has(row.email)) continue; seen.add(row.email);
      const found = d.investorContacts.find(item => item.email.toLowerCase() === row.email);
      if (found) { for (const [key, value] of Object.entries(row)) if (value !== null && value !== '' && !(key === 'recent_participant' && value === false)) found[key] = value; updated++; }
      else { d.investorContacts.push({ id: uid('inv'), active: true, ...row, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }); inserted++; }
    }
    if (!inserted && !updated) fail('붙여 넣은 명단에서 이메일이 있는 행을 찾지 못했습니다.');
    changed = true; return done({ inserted, updated });
  }
  const contactMatch = path.match(/^\/investor-contacts\/([^/]+)$/);
  if (contactMatch) {
    const index = d.investorContacts.findIndex(item => item.id === contactMatch[1]);
    if (index < 0) fail('명단에서 찾지 못했습니다.');
    if (method === 'DELETE') { d.investorContacts.splice(index, 1); d.outreachParticipants = d.outreachParticipants.filter(item => item.contact_id !== contactMatch[1]); changed = true; return done({ id: contactMatch[1] }); }
    if (method === 'PATCH') {
      const patch = input(body, false);
      if (patch.email && d.investorContacts.some((item, i) => i !== index && item.email.toLowerCase() === patch.email)) fail('같은 이메일이 이미 명단에 있습니다.');
      Object.assign(d.investorContacts[index], patch, { updated_at: new Date().toISOString() }); changed = true; return done(d.investorContacts[index]);
    }
  }
  if (path === '/outreach/reminders' && method === 'GET') {
    const today = koreaDate();
    const events = upcomingPresentations(d.irEvents || [], today).filter(event => dayGap(eventDate(event), today) <= 30);
    const items = events.map(event => context(d, event, false));
    // 실제 서버와 같은 규칙으로 알림을 만든다(가상 관리자 한 명에게).
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(d.notifyTime || '') ? d.notifyTime : '10:00';
    d.notifications = d.notifications || [];
    for (const alarm of outreachAlarms(items, { time, dayBefore: d.notifyDayBefore !== 'off' })) {
      if (d.notifications.some(item => item.dedupe_key === alarm.key)) continue;
      d.notifications.push({ id: 'p-nt-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind: alarm.kind, title: alarm.title, body: alarm.body, dedupe_key: alarm.key, event_id: alarm.eventId, step: alarm.step, read_at: null, created_at: new Date().toISOString() });
      changed = true;
    }
    // 가상 자동 발송: 실제는 예약 실행(서버)이 보내고, 가상 화면은 이 확인(1분마다) 때 보낸 것으로 기록만 한다.
    for (const plan of autoSendPlan(items, { time })) {
      const round = plan.ctx.event.round_number ? plan.ctx.event.round_number + '회차' : 'IR', key = `outreach:${plan.ctx.event.id}:${plan.step.id}:auto`;
      const note = (kind, title, text, dedupe) => { if (!d.notifications.some(item => item.dedupe_key === dedupe)) d.notifications.push({ id: uid('nt'), kind, title, body: text, dedupe_key: dedupe, event_id: plan.ctx.event.id, step: plan.step.id, read_at: null, created_at: new Date().toISOString() }); };
      if (plan.problems.length) { note('outreach_auto', `${round} ${plan.step.label} 자동 발송을 못 했어요`, plan.problems.join(' · '), key + ':blocked'); changed = true; continue; }
      if (!plan.recipients.length) { note('outreach_auto', `${round} ${plan.step.label} 자동 발송: 보낼 분이 없어요`, '추천 대상이 없어 보내지 않았어요.', key + ':none'); changed = true; continue; }
      const at = new Date().toISOString();
      for (const recipient of plan.recipients) {
        const mail = renderMail(plan.template, templateVars({ event: plan.ctx.event, settings: plan.settings, recipient, senderName: '' }));
        d.outreachMessages.unshift({ id: uid('om'), campaign_id: plan.ctx.campaign.id, step: plan.step.id, contact_id: recipient.id, company_id: null, recipient: recipient.email, subject: mail.subject, body: mail.body, attachments: plan.template.attachments, actor_id: null, actor_name: '자동 발송', status: 'sent', sent_at: at, created_at: at, pseudo_test: true });
      }
      note('outreach_auto', `${round} ${plan.step.label} 자동 발송 ${plan.recipients.length}명`, '가상 화면: 실제로 보내지 않고 기록만 남겼어요.', key + ':done:' + at);
      changed = true;
    }
    return done(outreachReminders(items, today));
  }
  const match = path.match(/^\/outreach\/([^/?]+)(?:\/(participants|send|file|simulate-response|reported))?/);
  if (!match) return null;
  const event = (d.irEvents || []).find(item => item.id === match[1]);
  if (!event) fail('IR 일정을 찾을 수 없습니다.');
  if (event.kind !== 'presentation') fail('IR 발표 일정에서만 안내 메일을 보낼 수 있습니다.');
  if (!match[2] && method === 'GET') { const out = context(d, event, true); return { out, changed: true }; }
  const campaign = campaignFor(d, event, true); changed = true;
  if (!match[2] && method === 'PUT') {
    const payload = campaignPayload(body || {}, campaign);
    if (payload.settings?.stages) {
      // 메일을 보낸 차수를 지우면 기록을 남기려고 '일정에서 뺌'으로 남긴다(실제 서버와 같은 규칙).
      const sent = [...new Set(d.outreachMessages.filter(item => item.campaign_id === campaign.id && item.status === 'sent').map(item => item.step))];
      payload.settings.stages = mergeRemovedStages(campaignStages(campaign), payload.settings.stages, sent);
      const active = payload.settings.stages.filter(stage => !stage.removed_at).map(stage => stage.id);
      payload.settings.auto_steps = (payload.settings.auto_steps || campaign.settings?.auto_steps || []).filter(id => active.includes(id));
    }
    if (payload.settings) campaign.settings = { ...campaign.settings, ...payload.settings };
    if (payload.templates) campaign.templates = { ...campaign.templates, ...payload.templates };
    if (payload.done || Array.isArray(body?.undone)) { campaign.done = { ...campaign.done, ...(payload.done || {}) }; for (const key of body.undone || []) delete campaign.done[key]; }
    campaign.updated_at = new Date().toISOString();
    return done(campaign);
  }
  if (match[2] === 'participants' && method === 'PATCH') {
    const contactId = body.contact_id;
    const before = d.outreachParticipants.find(item => item.campaign_id === campaign.id && item.contact_id === contactId);
    d.outreachParticipants = d.outreachParticipants.filter(item => !(item.campaign_id === campaign.id && item.contact_id === contactId));
    if (!body.status) return done({ contact_id: contactId, status: null });
    if (!['applied', 'confirmed', 'declined'].includes(body.status)) fail('회신 상태를 선택해 주세요.');
    const prev = before;
    // 실제 서버(upsert)처럼 응답 내용·실참여자·정보 수정 요청은 그대로 둔다.
    const out = { ...keepAnswer(prev), campaign_id: campaign.id, contact_id: contactId, status: body.status, note: body.note || null, updated_at: new Date().toISOString(), source: 'manual', needs_review: false, responded_at: prev?.responded_at || null };
    d.outreachParticipants.push(out); return done(out);
  }
  if (match[2] === 'file') return done({ url: null });
  // 가상 화면: 받는 분이 메일 속 버튼을 누른 것처럼(실제는 /r/{토큰} 화면 → DB 함수가 같은 규칙으로 처리)
  if (match[2] === 'simulate-response' && method === 'POST') {
    const contact = d.investorContacts.find(item => item.id === body.contact_id);
    if (!contact) fail('명단에서 찾지 못했습니다.');
    const participants = d.outreachParticipants.filter(item => item.campaign_id === campaign.id);
    const prevRow = participants.find(item => item.contact_id === contact.id);
    const current = prevRow?.status || '';
    const answer = ['yes', 'proxy', 'no'].includes(body.answer) ? body.answer : 'no';
    const detail = body.detail && typeof body.detail === 'object' ? body.detail : {};
    if (answer !== 'no' && !detail.consent) fail('개인정보 수집·이용에 동의해 주세요.');
    const at = new Date().toISOString();
    // 실제 DB 함수 outreach_respond와 같은 규칙(modules/outreachResponse.js responseRecord): 실참여자 다름·정보 수정 요청
    const rec = responseRecord({ answer, detail, contact, at });
    const response = rec.response;
    const extras = { actual_attendee: rec.actual_attendee, actual_differs: rec.actual_differs,
      reported_info: answer === 'no' ? prevRow?.reported_info || null : rec.reported_info, reported_at: answer === 'no' ? prevRow?.reported_at || null : rec.reported_info ? at : null };
    const out = decideResponse({ answer, detail: response, currentResponse: prevRow?.response, contact, current, contacts: d.investorContacts, participants, quota: campaign.settings?.quota || 10, auto: campaign.settings?.auto_confirm === 'on', differs: rec.actual_differs, wasDiffers: !!prevRow?.actual_differs });
    if (!out.changed) { if (prevRow && answer !== 'no') Object.assign(prevRow, { response }, extras); return done(out); }
    d.outreachParticipants = d.outreachParticipants.filter(item => !(item.campaign_id === campaign.id && item.contact_id === contact.id));
    d.outreachParticipants.push({ campaign_id: campaign.id, contact_id: contact.id, status: out.status, note: out.reason, updated_at: at, source: out.keep ? prevRow.source : out.source, responded_at: at, needs_review: out.review || (out.keep && prevRow.needs_review), response, ...extras });
    const confirmed = d.outreachParticipants.filter(item => item.campaign_id === campaign.id && item.status === 'confirmed').length, quota = campaign.settings?.quota || 10;
    const round = event.round_number ? event.round_number + '회차' : 'IR';
    const push = (kind, title, text, key) => { d.notifications = d.notifications || []; if (!d.notifications.some(item => item.dedupe_key === key)) d.notifications.push({ id: uid('nt'), kind, title, body: text, dedupe_key: key, event_id: event.id, read_at: null, created_at: at }); };
    push('outreach_reply', `${round} ${contact.name}${contact.org ? '(' + contact.org + ')' : ''} ${answer === 'no' ? '참석 어려움' : answer === 'proxy' ? '대리 참석' + (out.status === 'confirmed' && !out.keep ? ' → 자동 확정' : out.review ? ' · 확인 필요' : '') : out.status === 'confirmed' ? '참석 가능 → 자동 확정' : out.review ? '참석 가능 · 확인 필요' : '참석 가능'}`, `${out.reason ? out.reason + ' · ' : ''}확정 ${confirmed}/${quota}명${rec.actual_attendee ? ` · 실참여자 다름: ${rec.actual_attendee.name}${rec.actual_attendee.org ? ' (' + rec.actual_attendee.org + ')' : ''}` : ''}${rec.reported_info ? ' · 정보 수정 요청' : ''}`, `outreach:reply:${campaign.id}:${contact.id}:${Date.now()}`);
    if (out.status === 'confirmed' && confirmed >= quota) push('outreach_full', `${round} AC/VC 확정 ${confirmed}명, 정원이 찼어요`, '확정 메일을 보내 주세요.', `outreach:${event.id}:full:${confirmed}`);
    return done(out);
  }
  if (match[2] === 'reported' && method === 'POST') {
    const row = d.outreachParticipants.find(item => item.campaign_id === campaign.id && item.contact_id === body.contact_id);
    const reported = reportedOf(row);
    if (!reported) fail('반영할 정보 수정 요청이 없어요.');
    if (body.action === 'apply') {
      const contact = d.investorContacts.find(item => item.id === body.contact_id);
      if (!contact) fail('명단에서 찾지 못했습니다.');
      const keys = (Array.isArray(body.fields) ? body.fields : Object.keys(reported)).filter(key => PERSON_FIELDS.includes(key) && reported[key]);
      const patch = contactPayload(Object.fromEntries(keys.map(key => [key, reported[key].to])), { create: false });
      if (patch.email && d.investorContacts.some(item => item.id !== contact.id && String(item.email).toLowerCase() === patch.email)) fail('같은 이메일이 이미 명단에 있습니다.');
      Object.assign(contact, patch, { updated_at: new Date().toISOString() });
    } else if (body.action !== 'dismiss') fail('처리 방법을 골라 주세요.');
    Object.assign(row, { reported_info: null, reported_at: null, updated_at: new Date().toISOString() });
    return done(row);
  }
  if (match[2] === 'send' && method === 'POST') {
    const step = activeStepById(body.step, campaign);
    if (!step) fail('보낼 단계를 확인해 주세요.');
    const [kind, id] = String(body.recipient_key || '').split(':');
    let recipient = '', cc = null, contactId = null, companyId = null;
    if (kind === 'contact' && step.audience === 'investor') {
      const contact = d.investorContacts.find(item => item.id === id); if (!contact) fail('명단에서 찾지 못했습니다.'); recipient = contact.email; contactId = id;
      // 확정 메일: 실제 참석자가 있으면 그분께, 받은 분은 참조(실제 서버와 같은 규칙)
      if (step.kind === 'confirm') { const target = confirmRecipient(contact, d.outreachParticipants.find(item => item.campaign_id === campaign.id && item.contact_id === id)); if (target.to) { recipient = target.to; cc = target.cc || null; } }
    }
    else if (kind === 'company' && step.audience === 'company') { const company = d.companies.find(item => item.id === id); if (!company) fail('경영체를 찾지 못했습니다.'); if (!event.round_number || company.ir_round !== event.round_number) fail('이 회차로 지정된 경영체가 아닙니다.'); if (company.status === '포기') fail('포기 처리된 기업에는 메일을 보낼 수 없습니다.'); recipient = companyEmail(company); companyId = id; }
    else fail('받는 사람을 확인해 주세요.');
    if (!recipient) fail('받는 사람 이메일 주소가 없습니다. 명단이나 경영체 정보에서 이메일을 먼저 입력해 주세요.');
    // 참조(CC): 메일마다 참조를 고른 경우 관리자(가상 계정 목록에서 다시 찾음)·추가 주소를 더한다. 실제로 나간 참조는 화면이 delivered_cc로 알려 준다.
    if (body.cc_per_mail === true) {
      let clean; try { clean = cleanCcSettings({ cc_admins: body.cc_admin_ids || [], cc_extra: body.cc_extra || [] }); } catch (error) { fail(error.message); }
      const { found, missing } = resolveCcAdmins(clean.cc_admins, ccAdminList(d.profiles || []));
      if (missing.length) fail('참조로 고른 관리자 중 사용 중이 아닌 계정이 있어요. 참조 목록을 다시 골라 주세요.');
      cc = ccText(mergeCc({ to: recipient, base: cc ? [cc] : [], admins: found, extra: clean.cc_extra, limit: CC_MAX_TOTAL + 1 }));
    }
    if (!String(body.subject || '').trim() || !String(body.body || '').trim()) fail('메일 제목과 본문을 확인해 주세요.');
    if (/\{\{[^}]+\}\}/.test(String(body.subject) + String(body.body).replace(/\{\{\s*(이미지|응답버튼)\s*\}\}/g, ''))) fail('채워지지 않은 {{ }} 칸이 있습니다. 행사 정보를 확인해 주세요.');
    if (body.again !== true && d.outreachMessages.some(item => item.campaign_id === campaign.id && item.step === step.id && item.status === 'sent' && (contactId ? item.contact_id === contactId : item.company_id === companyId))) fail('이 단계 메일을 이미 보냈습니다. 다시 보내려면 다시 보내기를 선택해 주세요.');
    const at = new Date().toISOString();
    const out = { id: uid('om'), campaign_id: campaign.id, step: step.id, contact_id: contactId, company_id: companyId, recipient, cc, subject: String(body.subject).trim(), body: String(body.body).trim(), attachments: cleanAttachments(body.attachments), actor_id: 'p-admin', actor_name: body.actor_name ? String(body.actor_name).slice(0, 60) : '가상 관리자', status: 'sent', sent_at: at, created_at: at, pseudo_test: true, ...(body.delivered ? { pseudo_delivered: true, provider_email_id: String(body.provider_email_id || '').slice(0, 100) || null, pseudo_cc_real: ccText((Array.isArray(body.delivered_cc) ? body.delivered_cc : []).slice(0, CC_MAX_TOTAL + 1)) } : {}) };
    d.outreachMessages.unshift(out);
    if (contactId && step.kind === 'confirm') {
      const prev = d.outreachParticipants.find(item => item.campaign_id === campaign.id && item.contact_id === contactId);
      d.outreachParticipants = d.outreachParticipants.filter(item => !(item.campaign_id === campaign.id && item.contact_id === contactId));
      d.outreachParticipants.push({ ...(prev || {}), campaign_id: campaign.id, contact_id: contactId, status: 'confirmed', note: prev?.note ?? null, updated_at: at });
    }
    return done(out);
  }
  return null;
}
