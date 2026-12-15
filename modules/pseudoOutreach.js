// 가상 미리보기용 안내 메일: 실제로 보내지 않고 이 브라우저(localStorage)에만 기록한다.
import { stepById, contactPayload, campaignPayload, cleanAttachments, outreachReminders, outreachAlarms, upcomingPresentations, eventDate, companyEmail, addDays } from './outreach.js';
import { koreaDate, dayGap } from './operationsDashboard.js';

const uid = key => 'p-' + key + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
const fail = message => { throw Error(message); };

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
    campaign = { id: uid('camp'), ir_event_id: event.id, settings: prev ? { ...prev.settings, title: undefined, reply_by: undefined } : {}, templates: Object.fromEntries(Object.entries(prev?.templates || {}).map(([key, value]) => [key, { ...value, attachments: [] }])), done: {}, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    for (const key of ['title', 'official_title', 'reply_by']) delete campaign.settings[key];
    d.outreachCampaigns.push(campaign);
  }
  return campaign || null;
}
function context(d, event, create) {
  const campaign = campaignFor(d, event, create);
  const companies = event.round_number ? d.companies.filter(company => company.ir_round === event.round_number).map(company => ({ id: company.id, business_name: company.business_name, ir_round: company.ir_round, status: company.status, contact_name: company.contact_name || '', contact_email: company.contact_email || '', representative_name: company.representative_name || '', representative_email: company.representative_email || '' })) : [];
  return {
    event, campaign, contacts: [...d.investorContacts].sort((a, b) => String(a.org || '').localeCompare(String(b.org || ''), 'ko')), companies,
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
    return done(outreachReminders(items, today));
  }
  const match = path.match(/^\/outreach\/([^/?]+)(?:\/(participants|send|file))?/);
  if (!match) return null;
  const event = (d.irEvents || []).find(item => item.id === match[1]);
  if (!event) fail('IR 일정을 찾을 수 없습니다.');
  if (event.kind !== 'presentation') fail('IR 발표 일정에서만 안내 메일을 보낼 수 있습니다.');
  if (!match[2] && method === 'GET') { const out = context(d, event, true); return { out, changed: true }; }
  const campaign = campaignFor(d, event, true); changed = true;
  if (!match[2] && method === 'PUT') {
    const payload = campaignPayload(body || {});
    if (payload.settings) campaign.settings = { ...campaign.settings, ...payload.settings };
    if (payload.templates) campaign.templates = { ...campaign.templates, ...payload.templates };
    if (payload.done || Array.isArray(body?.undone)) { campaign.done = { ...campaign.done, ...(payload.done || {}) }; for (const key of body.undone || []) delete campaign.done[key]; }
    campaign.updated_at = new Date().toISOString();
    return done(campaign);
  }
  if (match[2] === 'participants' && method === 'PATCH') {
    const contactId = body.contact_id;
    d.outreachParticipants = d.outreachParticipants.filter(item => !(item.campaign_id === campaign.id && item.contact_id === contactId));
    if (!body.status) return done({ contact_id: contactId, status: null });
    if (!['applied', 'confirmed', 'declined'].includes(body.status)) fail('회신 상태를 선택해 주세요.');
    const out = { campaign_id: campaign.id, contact_id: contactId, status: body.status, note: body.note || null, updated_at: new Date().toISOString() };
    d.outreachParticipants.push(out); return done(out);
  }
  if (match[2] === 'file') return done({ url: null });
  if (match[2] === 'send' && method === 'POST') {
    const step = stepById(body.step);
    if (!step) fail('보낼 단계를 확인해 주세요.');
    const [kind, id] = String(body.recipient_key || '').split(':');
    let recipient = '', contactId = null, companyId = null;
    if (kind === 'contact' && step.audience === 'investor') { const contact = d.investorContacts.find(item => item.id === id); if (!contact) fail('명단에서 찾지 못했습니다.'); recipient = contact.email; contactId = id; }
    else if (kind === 'company' && step.audience === 'company') { const company = d.companies.find(item => item.id === id); if (!company) fail('경영체를 찾지 못했습니다.'); if (!event.round_number || company.ir_round !== event.round_number) fail('이 회차로 지정된 경영체가 아닙니다.'); if (company.status === '포기') fail('포기 처리된 기업에는 메일을 보낼 수 없습니다.'); recipient = companyEmail(company); companyId = id; }
    else fail('받는 사람을 확인해 주세요.');
    if (!recipient) fail('받는 사람 이메일 주소가 없습니다. 명단이나 경영체 정보에서 이메일을 먼저 입력해 주세요.');
    if (!String(body.subject || '').trim() || !String(body.body || '').trim()) fail('메일 제목과 본문을 확인해 주세요.');
    if (/\{\{[^}]+\}\}/.test(String(body.subject) + String(body.body).replace(/\{\{\s*이미지\s*\}\}/g, ''))) fail('채워지지 않은 {{ }} 칸이 있습니다. 행사 정보를 확인해 주세요.');
    if (body.again !== true && d.outreachMessages.some(item => item.campaign_id === campaign.id && item.step === step.id && item.status === 'sent' && (contactId ? item.contact_id === contactId : item.company_id === companyId))) fail('이 단계 메일을 이미 보냈습니다. 다시 보내려면 다시 보내기를 선택해 주세요.');
    const at = new Date().toISOString();
    const out = { id: uid('om'), campaign_id: campaign.id, step: step.id, contact_id: contactId, company_id: companyId, recipient, subject: String(body.subject).trim(), body: String(body.body).trim(), attachments: cleanAttachments(body.attachments), actor_id: 'p-admin', actor_name: '가상 관리자', status: 'sent', sent_at: at, created_at: at, pseudo_test: true };
    d.outreachMessages.unshift(out);
    if (contactId && step.kind === 'confirm') {
      d.outreachParticipants = d.outreachParticipants.filter(item => !(item.campaign_id === campaign.id && item.contact_id === contactId));
      d.outreachParticipants.push({ campaign_id: campaign.id, contact_id: contactId, status: 'confirmed', note: null, updated_at: at });
    }
    return done(out);
  }
  return null;
}
