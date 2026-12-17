// 가상 화면(Pseudo)의 사람 상세 사이드바·IR 회차 고치기·미배정에서 빼기. 서버(lib/server/personPanel.js)와 같은 규칙·같은 응답 모양.
import { attendeeOf, reportedOf } from './outreachResponse.js';
import { pseudoIrMoved } from './pseudoAvailability.js';
import { panelPermissions, panelPatchPayload, lastEditOf } from './personPanel.js';
import { irRoundUsage, planIrRoundUpdate, planIrRoundDelete, duplicateOf, duplicateMessage } from './irRounds.js';
import { exclusionInput } from './assignExclusion.js';
import { pseudoViewer, logActivity, diffKeys, handlePseudoPeople } from './pseudoPeople.js';
import { consultantScope, headRowOf, isStaffAdmin } from './teamScope.js';
import { applyPrivacy, DEFAULT_PRIVACY } from './people.js';

const uid = k => `p-${k}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const now = () => new Date().toISOString();
const isAdminMode = (session, viewer) => session.pseudoMode === 'admin' || isStaffAdmin(viewer);

function lastEditFor(d, table, rowId) {
  const entry = (d.activity || []).find(row => row.table_name === table && row.row_id === rowId && ['INSERT', 'UPDATE'].includes(row.action));
  if (!entry) return null;
  const actor = d.profiles.find(p => p.id === entry.actor_id);
  return { actor_id: entry.actor_id, actor_name: actor?.display_name || '알 수 없음', created_at: entry.created_at, changed_keys: entry.changed_keys || null, action: entry.action, table };
}
function readProfile(d, session, viewer, id, admin) {
  const raw = d.profiles.find(p => p.id === id);
  if (!raw) return null;
  if (admin) return { ...raw, masked: [] };
  const visible = handlePseudoPeople(d, session, '/people', 'GET', {})?.out || [];
  return visible.find(p => p.id === id) ? applyPrivacy(viewer, raw, d.privacy || DEFAULT_PRIVACY) : null;
}
function assignmentRows(d) {
  return Array.isArray(d.teamAssignments) ? d.teamAssignments : (d.companies || []).filter(c => c.consultant_id).map(c => ({ company_id: c.id, consultant_id: c.consultant_id, kind: 'custom' }));
}

export function buildPseudoPanel(d, session, type, id) {
  const viewer = pseudoViewer(d, session), admin = isAdminMode(session, viewer);
  const headRow = admin ? null : headRowOf(d.consultants || [], viewer), headId = headRow?.id || null;
  const notFound = () => Error('이 사람을 찾을 수 없거나 볼 권한이 없어요.');
  const actor = admin ? { ...viewer, role: viewer?.role === 'host' ? 'host' : 'admin' } : viewer;
  if (type === 'contact') {
    if (!admin) throw notFound();
    const contact = (d.investorContacts || []).find(c => c.id === id);
    if (!contact) throw notFound();
    const campaigns = d.outreachCampaigns || [], events = d.irEvents || [];
    const roundOf = campaignId => { const c = campaigns.find(x => x.id === campaignId); const e = c && events.find(x => x.id === c.ir_event_id); return e || null; };
    return {
      type, id, name: contact.name, contact,
      participation: (d.outreachParticipants || []).filter(p => p.contact_id === id).map(p => { const e = roundOf(p.campaign_id); return { status: p.status, updated_at: p.updated_at, responded_at: p.responded_at || null, event_id: e?.id || null, attendee: attendeeOf(p, contact), reported_info: reportedOf(p), answer: p.response?.answer || null, round_number: e?.round_number || null, starts_at: e?.starts_at || null }; }),
      messages: (d.outreachMessages || []).filter(m => m.contact_id === id).slice(0, 10).map(m => ({ step: m.step, status: m.status, sent_at: m.sent_at || m.created_at, round_number: roundOf(m.campaign_id)?.round_number || null })),
      permissions: panelPermissions(actor, { type }), last_edit: lastEditFor(d, 'investor_contacts', id),
    };
  }
  const roster = d.consultants || [];
  const scope = admin ? null : consultantScope(roster, viewer);
  const canSeeRow = row => !!row && (admin || scope.has(row.id) || row.profile_id === viewer?.id);
  let person = null, consultant = null;
  if (type === 'profile') {
    person = readProfile(d, session, viewer, id, admin);
    if (!person) throw notFound();
    consultant = roster.find(row => row.profile_id === id && canSeeRow(row)) || null;
  } else if (type === 'consultant') {
    consultant = roster.find(row => row.id === id);
    if (!canSeeRow(consultant)) throw notFound();
    if (consultant.profile_id) person = readProfile(d, session, viewer, consultant.profile_id, admin);
  } else throw Error('지원하지 않는 사람 유형입니다.');
  const head = consultant?.head_id ? roster.find(row => row.id === consultant.head_id && canSeeRow(row)) || null : null;
  const members = consultant?.is_head ? roster.filter(row => row.head_id === consultant.id).map(row => ({ id: row.id, name: row.name, active: row.active !== false })) : [];
  const byCompany = new Map();
  if (consultant) for (const row of assignmentRows(d)) {
    if (row.consultant_id !== consultant.id) continue;
    const c = d.companies.find(x => x.id === row.company_id); if (!c || c.archived_at) continue;
    const item = byCompany.get(c.id) || { id: c.id, business_name: c.business_name, status: c.status, ir_round: c.ir_round, kinds: [] };
    item.kinds.push(row.kind); byCompany.set(c.id, item);
  }
  const companies = [...byCompany.values()].sort((a, b) => String(a.business_name).localeCompare(String(b.business_name), 'ko'));
  const ids = new Set(companies.map(c => c.id));
  const sessions = (d.sessions || []).filter(s => ids.has(s.company_id) && s.scheduled_on).sort((a, b) => String(b.scheduled_on).localeCompare(String(a.scheduled_on))).slice(0, 8)
    .map(s => ({ id: s.id, company_id: s.company_id, kind: s.kind, round_number: s.round_number, scheduled_on: s.scheduled_on, report_status: s.report_status, business_name: byCompany.get(s.company_id)?.business_name || '' }));
  const company = person?.company_id ? d.companies.find(c => c.id === person.company_id) || null : null;
  const perms = panelPermissions(actor, { type, profile: person, consultant, headId });
  return {
    type, id, name: person?.display_name || consultant?.name || '', profile: person, consultant, head: head ? { id: head.id, name: head.name } : null, members, companies,
    company: company ? { id: company.id, business_name: company.business_name, status: company.status } : null, sessions,
    account: admin && person ? { role: person.role, user_kind: person.user_kind, approved: person.approved, active: person.active, withdrawn_at: person.withdrawn_at || null, username: person.username || null, can_manage_people: !!person.can_manage_people } : null,
    permissions: perms, last_edit: lastEditOf([person && lastEditFor(d, 'profiles', person.id), consultant && lastEditFor(d, 'consultants', consultant.id)]), self: person?.id === viewer?.id,
  };
}

function patchPseudoPanel(d, session, type, id, body) {
  const current = buildPseudoPanel(d, session, type, id);
  const checked = panelPatchPayload(body, current.permissions, { pseudo: true });
  if (checked.error) throw Error(checked.error);
  const { payload } = checked;
  const apply = (table, row, patch) => {
    const before = { ...row }; Object.assign(row, patch, { updated_at: now() });
    const keys = diffKeys(before, row).filter(key => key !== 'updated_at');
    if (keys.length) logActivity(d, session, { table_name: table, row_id: row.id, action: 'UPDATE', old_row: before, new_row: { ...row }, changed_keys: keys });
  };
  if (payload.contact) {
    const row = d.investorContacts.find(c => c.id === id);
    if (payload.contact.email && d.investorContacts.some(c => c.id !== id && String(c.email).toLowerCase() === payload.contact.email)) throw Error('같은 이메일이 이미 명단에 있습니다.');
    apply('investor_contacts', row, payload.contact);
  }
  if (payload.consultant || payload.team) {
    const row = d.consultants.find(c => c.id === current.consultant.id);
    const patch = { ...(payload.consultant || {}), ...(payload.team || {}) };
    if (patch.head_id === row.id) patch.head_id = null;
    if (patch.email && d.consultants.some(c => c.id !== row.id && String(c.email || '').toLowerCase() === patch.email)) throw Error('같은 이메일의 컨설턴트가 이미 명단에 있어요.');
    apply('consultants', row, patch);
  }
  if (payload.profile) apply('profiles', d.profiles.find(p => p.id === current.profile.id), payload.profile);
  if (payload.account) {
    const target = d.profiles.find(p => p.id === current.profile.id);
    if (target.withdrawn_at && payload.account.active === true) throw Error("탈퇴한 계정이에요. 활성 대신 '계정 및 권한'에서 복구해 주세요.");
    apply('profiles', target, payload.account);
    if (payload.account.approved === true) target.email_unconfirmed = false;
  }
  return buildPseudoPanel(d, session, type, id);
}

function pseudoIr(d, session, path, method, body) {
  const viewer = pseudoViewer(d, session), admin = isAdminMode(session, viewer);
  const [pathname, query = ''] = path.split('?');
  const [, , eid, child] = pathname.split('/');
  if (!admin && !(pathname === '/ir-events' && method === 'GET')) throw Error('가상 관리자만 IR 일정을 관리할 수 있습니다.');
  if (!Array.isArray(d.irEvents)) d.irEvents = [];
  const events = d.irEvents;
  if (!eid && method === 'GET') return { out: [...events].sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at))), changed: false };
  if (!eid && method === 'POST') {
    const row = { id: uid('ir'), round_number: null, title: null, note: null, ...body, created_at: now(), updated_at: now() };
    if (!row.kind || !row.starts_at) throw Error('일정 유형과 날짜를 확인하세요.');
    if (row.kind !== 'meeting' && !row.round_number) throw Error('IR 발표·마감·리허설은 회차를 입력하세요.');
    if (duplicateOf(events, row)) throw Error(duplicateMessage(row.round_number, row.kind));
    events.push(row); logActivity(d, session, { table_name: 'ir_events', row_id: row.id, action: 'INSERT', old_row: null, new_row: { ...row } });
    return { out: row, changed: true };
  }
  const event = events.find(x => x.id === eid);
  if (!event) throw Error('IR 일정을 찾을 수 없습니다.');
  const sentCount = () => { const c = (d.outreachCampaigns || []).find(x => x.ir_event_id === event.id); return c ? (d.outreachMessages || []).filter(m => m.campaign_id === c.id && m.status === 'sent').length : 0; };
  if (child === 'usage' && method === 'GET') return { out: { event, ...irRoundUsage(event, { events, companies: d.companies, campaigns: d.outreachCampaigns || [], messages: d.outreachMessages || [], participants: d.outreachParticipants || [] }) }, changed: false };
  if (!child && method === 'PATCH') {
    const { move_related, ...patch } = body || {};
    const plan = planIrRoundUpdate(event, patch, { events, companies: d.companies, related: move_related !== false });
    if (plan.error) throw Error(plan.error);
    let moved = 0;
    if (plan.moveCompanies) for (const company of d.companies) if (company.ir_round === plan.moveCompanies.from) {
      const before = { ...company }; company.ir_round = plan.moveCompanies.to; moved++;
      logActivity(d, session, { table_name: 'companies', row_id: company.id, company_id: company.id, action: 'UPDATE', old_row: before, new_row: { ...company }, changed_keys: ['ir_round'] });
    }
    for (const rid of plan.relatedIds) { const item = events.find(x => x.id === rid); item.round_number = plan.patch.round_number; item.updated_at = now(); }
    const before = { ...event }; Object.assign(event, plan.patch, { updated_at: now() });
    pseudoIrMoved(d, event, before.starts_at); // 회차 날짜를 옮기면 그 회차 경영체 IR 날짜도 같이(실제 DB 트리거와 같게)
    logActivity(d, session, { table_name: 'ir_events', row_id: event.id, action: 'UPDATE', old_row: before, new_row: { ...event }, changed_keys: diffKeys(before, event).filter(key => key !== 'updated_at') });
    return { out: { ...event, moved_companies: moved, moved_events: plan.relatedIds.length }, changed: true };
  }
  if (!child && method === 'DELETE') {
    const params = new URLSearchParams(query);
    const plan = planIrRoundDelete(event, { mode: params.get('companies'), move_to: params.get('move_to') }, { events, companies: d.companies, sent: sentCount() });
    if (plan.error) throw Error(plan.error);
    for (const company of d.companies) if (plan.companyIds.includes(company.id) && plan.mode !== 'keep') company.ir_round = plan.mode === 'move' ? plan.moveTo : null;
    d.irEvents = events.filter(x => x.id !== event.id);
    const campaign = (d.outreachCampaigns || []).find(x => x.ir_event_id === event.id);
    if (campaign) { // DB의 on delete cascade와 같게
      d.outreachCampaigns = d.outreachCampaigns.filter(x => x.id !== campaign.id);
      d.outreachParticipants = (d.outreachParticipants || []).filter(x => x.campaign_id !== campaign.id);
      d.outreachMessages = (d.outreachMessages || []).filter(x => x.campaign_id !== campaign.id);
    }
    logActivity(d, session, { table_name: 'ir_events', row_id: event.id, action: 'DELETE', old_row: { ...event }, new_row: null });
    return { out: { id: event.id, companies: plan.companyIds.length, mode: plan.mode, move_to: plan.moveTo }, changed: true };
  }
  throw Error('지원하지 않는 가상 요청입니다.');
}

function pseudoExclusion(d, session, companyId, method, body) {
  const viewer = pseudoViewer(d, session);
  if (!isAdminMode(session, viewer)) throw Error('관리자만 미배정에서 뺄 수 있어요.');
  const company = d.companies.find(c => c.id === companyId);
  if (!company) throw Error('경영체를 찾을 수 없습니다.');
  const before = { ...company };
  if (method === 'POST') {
    const checked = exclusionInput(body);
    if (checked.error) throw Error(checked.error);
    Object.assign(company, { assign_excluded_at: now(), assign_excluded_by: viewer?.id || null, assign_excluded_reason: checked.reason }, checked.irDirect ? { ir_direct: true } : {});
  } else Object.assign(company, { assign_excluded_at: null, assign_excluded_by: null, assign_excluded_reason: null });
  logActivity(d, session, { table_name: 'companies', row_id: company.id, company_id: company.id, action: 'UPDATE', old_row: before, new_row: { ...company }, changed_keys: diffKeys(before, company) });
  return { id: company.id, assign_excluded_at: company.assign_excluded_at, assign_excluded_by: company.assign_excluded_by, assign_excluded_reason: company.assign_excluded_reason, ir_direct: company.ir_direct };
}

/** 맞는 경로가 없으면 undefined. 데이터를 바꾸면 changed=true. */
export function handlePseudoPersonPanel(d, session, path, method, body) {
  const pm = path.match(/^\/person-panel\/([a-z]+)\/([^/?]+)$/);
  if (pm && method === 'GET') return { out: buildPseudoPanel(d, session, pm[1], decodeURIComponent(pm[2])), changed: false };
  if (pm && method === 'PATCH') return { out: patchPseudoPanel(d, session, pm[1], decodeURIComponent(pm[2]), body), changed: true };
  if (/^\/ir-events(\/|\?|$)/.test(path)) return pseudoIr(d, session, path, method, body);
  const em = path.match(/^\/companies\/([^/?]+)\/assign-exclusion$/);
  if (em && (method === 'POST' || method === 'DELETE')) return { out: pseudoExclusion(d, session, decodeURIComponent(em[1]), method, body), changed: true };
  return undefined;
}
