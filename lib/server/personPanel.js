// 사람 상세 사이드바(/person-panel/:type/:id), IR 회차 고치기·삭제(/ir-events), '미배정에서 빼기'(/companies/:id/assign-exclusion).
// 권한 규칙은 modules/personPanel.js · modules/irRounds.js · modules/assignExclusion.js, DB 쪽은 20261217180000 마이그레이션 함수가 한 번 더 확인한다.
import { attendeeOf, reportedOf } from '../../modules/outreachResponse.js';
import { ApiError, assertId, isAdmin, irEventPayload, IR_EVENT_COLUMNS, profilePayload } from './contracts.js';
import { panelPermissions, panelPatchPayload, PANEL_TYPES, lastEditOf } from '../../modules/personPanel.js';
import { irRoundUsage, duplicateOf, duplicateMessage } from '../../modules/irRounds.js';
import { exclusionInput } from '../../modules/assignExclusion.js';

const PROFILE_DETAIL = ['phone', 'email', 'region', 'bio', 'expertise'];

// h: api.js 안의 공용 도우미 { jsonBody, result, one, rpcFailure, dbFailure, profileCols, withWithdrawal, linkByEmail }
async function myHeadId(db, profile) {
  if (isAdmin(profile)) return null;
  const { data } = await db.from('consultants').select('id').eq('profile_id', profile.id).eq('is_head', true).eq('active', true).limit(1);
  return data?.[0]?.id || null;
}
async function lastEdit(db, table, row) {
  if (!row) return null;
  const { data, error } = await db.rpc('person_last_edit', { p_table: table, p_row: row });
  if (error || !data?.length) return null; // 마이그레이션 전이거나 볼 수 없으면 비워 둔다
  return { ...data[0], table };
}
// 로그인 계정: 관리자는 그대로, 그 밖에는 list_people(공개 범위로 가린 값)에서 찾는다.
async function readProfile(db, profile, id, h) {
  if (isAdmin(profile)) {
    const { data, error } = await db.from('profiles').select([...(await h.profileCols(db)), ...PROFILE_DETAIL].join(',')).eq('id', id).maybeSingle();
    if (error) h.dbFailure(error);
    if (!data) return null;
    const [row] = await h.withWithdrawal(db, [data]);
    return { ...row, masked: [] };
  }
  const { data, error } = await db.rpc('list_people');
  if (error) h.dbFailure(error);
  return (data || []).find(row => row.id === id) || null;
}
async function companiesOf(db, consultantId, h) {
  const { data, error } = await db.from('company_assignments').select('company_id,kind,companies(id,business_name,status,ir_round,archived_at)').eq('consultant_id', consultantId).limit(500);
  const map = new Map();
  if (!error) for (const row of data || []) {
    const company = row.companies; if (!company || company.archived_at) continue;
    const item = map.get(company.id) || { id: company.id, business_name: company.business_name, status: company.status, ir_round: company.ir_round, kinds: [] };
    item.kinds.push(row.kind); map.set(company.id, item);
  }
  if (!map.size) { // 배정 표 이전 데이터: 대표 담당 열
    const legacy = await h.result(db.from('companies').select('id,business_name,status,ir_round').eq('consultant_id', consultantId).is('archived_at', null).limit(500));
    for (const company of legacy) map.set(company.id, { ...company, kinds: [] });
  }
  return [...map.values()].sort((a, b) => String(a.business_name).localeCompare(String(b.business_name), 'ko'));
}
async function sessionsOf(db, companies) {
  if (!companies.length) return [];
  const { data } = await db.from('consultation_sessions').select('id,company_id,kind,round_number,scheduled_on,report_status').in('company_id', companies.map(c => c.id).slice(0, 300)).not('scheduled_on', 'is', null).order('scheduled_on', { ascending: false }).limit(8);
  const names = new Map(companies.map(c => [c.id, c.business_name]));
  return (data || []).map(row => ({ ...row, business_name: names.get(row.company_id) || '' }));
}

/** 사람 상세 한 명 읽기(보는 사람 기준으로 가리고 자른 값) */
export async function buildPersonPanel(db, profile, type, rawId, h) {
  if (!PANEL_TYPES.includes(type)) throw new ApiError(404, 'NOT_FOUND', '지원하지 않는 사람 유형입니다.');
  const id = assertId(rawId), admin = isAdmin(profile), headId = await myHeadId(db, profile);
  const notFound = () => new ApiError(404, 'NOT_FOUND', '이 사람을 찾을 수 없거나 볼 권한이 없어요.');
  if (type === 'contact') {
    if (!admin) throw notFound();
    const contact = await h.one(db.from('investor_contacts').select('id,org,name,title,email,phone,recent_participant,last_year,tier,note,active,created_at,updated_at').eq('id', id));
    const [participations, messages] = await Promise.all([
      db.from('outreach_participants').select('status,updated_at,responded_at,response,reported_info,actual_attendee,actual_differs,outreach_campaigns(ir_event_id,ir_events(round_number,starts_at,kind,title))').eq('contact_id', id).order('updated_at', { ascending: false }).limit(20).then(({ data }) => data || [], () => []),
      db.from('outreach_messages').select('step,status,sent_at,created_at,campaign_id,outreach_campaigns(ir_events(round_number))').eq('contact_id', id).order('created_at', { ascending: false }).limit(10).then(({ data }) => data || [], () => []),
    ]);
    const perms = panelPermissions(profile, { type });
    return {
      type, id, name: contact.name, contact,
      participation: participations.map(row => ({ status: row.status, updated_at: row.updated_at, responded_at: row.responded_at, event_id: row.outreach_campaigns?.ir_event_id || null, attendee: attendeeOf(row, contact), reported_info: reportedOf(row), answer: row.response?.answer || null, round_number: row.outreach_campaigns?.ir_events?.round_number || null, starts_at: row.outreach_campaigns?.ir_events?.starts_at || null })),
      messages: messages.map(row => ({ step: row.step, status: row.status, sent_at: row.sent_at || row.created_at, round_number: row.outreach_campaigns?.ir_events?.round_number || null })),
      permissions: perms, last_edit: await lastEdit(db, 'investor_contacts', id),
    };
  }
  let person = null, consultant = null;
  if (type === 'profile') {
    person = await readProfile(db, profile, id, h);
    if (!person) throw notFound();
    const { data } = await db.from('consultants').select('*').eq('profile_id', id).limit(1); // RLS: 관리자 전체, 팀장은 팀, 본인
    consultant = data?.[0] || null;
  } else {
    const { data, error } = await db.from('consultants').select('*').eq('id', id).maybeSingle();
    if (error) h.dbFailure(error);
    if (!data) throw notFound();
    consultant = data;
    if (consultant.profile_id) person = await readProfile(db, profile, consultant.profile_id, h);
  }
  let head = null;
  if (consultant?.head_id) { const { data } = await db.from('consultants').select('id,name').eq('id', consultant.head_id).maybeSingle(); head = data || null; }
  let members = [];
  if (consultant?.is_head) members = await h.result(db.from('consultants').select('id,name,active').eq('head_id', consultant.id).order('name').limit(200));
  const companies = consultant ? await companiesOf(db, consultant.id, h) : [];
  let company = null;
  if (person?.company_id) { const { data } = await db.from('companies').select('id,business_name,status').eq('id', person.company_id).maybeSingle(); company = data || null; }
  const sessions = await sessionsOf(db, companies);
  const perms = panelPermissions(profile, { type, profile: person, consultant, headId });
  const edits = await Promise.all([person ? lastEdit(db, 'profiles', person.id) : null, consultant ? lastEdit(db, 'consultants', consultant.id) : null]);
  // 계정 상태(승인·활성·탈퇴)는 관리자만
  const account = admin && person ? { role: person.role, user_kind: person.user_kind, approved: person.approved, active: person.active, withdrawn_at: person.withdrawn_at || null, username: person.username || null, can_manage_people: !!person.can_manage_people } : null;
  return {
    type, id, name: person?.display_name || consultant?.name || '', profile: person, consultant: consultant ? { ...consultant, memo: admin || perms.consultant.length ? consultant.memo : undefined } : null,
    head, members, companies, company, sessions, account, permissions: perms, last_edit: lastEditOf(edits), self: person?.id === profile.id,
  };
}

/** 사람 상세에서 고치기. 칸마다 권한을 다시 확인하고, 각 변경은 DB 활동 기록 트리거로 남는다. */
export async function patchPersonPanel(db, profile, type, rawId, body, h) {
  const current = await buildPersonPanel(db, profile, type, rawId, h);
  const checked = panelPatchPayload(body, current.permissions);
  if (checked.error) throw new ApiError(400, 'INVALID_VALUE', checked.error);
  const { payload } = checked, admin = isAdmin(profile);
  if (payload.contact) {
    const { error } = await db.from('investor_contacts').update({ ...payload.contact, updated_at: new Date().toISOString() }).eq('id', current.id).select('id').single();
    if (error?.code === '23505') throw new ApiError(409, 'DUPLICATE_EMAIL', '같은 이메일이 이미 명단에 있습니다.');
    if (error) h.dbFailure(error);
  }
  if (payload.consultant || payload.team) {
    const row = current.consultant;
    if (admin) {
      const patch = { ...(payload.consultant || {}), ...(payload.team || {}) };
      if (patch.head_id && patch.head_id === row.id) patch.head_id = null;
      const { data, error } = await db.from('consultants').update(patch).eq('id', row.id).select('*').single();
      if (error?.code === '23505') throw new ApiError(409, 'DUPLICATE_EMAIL', '같은 이메일의 컨설턴트가 이미 명단에 있어요.');
      if (error) h.dbFailure(error);
      if ('email' in patch && !data.profile_id) await h.linkByEmail(db, data);
    } else {
      if (payload.team) throw new ApiError(403, 'FORBIDDEN', '헤드 지정·소속은 관리자만 바꿀 수 있어요.');
      const { error } = await db.rpc('update_team_consultant', { p_id: row.id, p_fields: payload.consultant });
      if (error) h.rpcFailure(error, error.code === '42501' ? 403 : 400, error.code === '42501' ? 'FORBIDDEN' : 'INVALID_VALUE');
    }
  }
  if (payload.profile) {
    const target = current.profile;
    const self = target.id === profile.id;
    const fn = self ? ['update_own_profile_details', { p_fields: payload.profile }]
      : current.permissions.profile.includes('department') ? ['manage_person_profile', { p_id: target.id, p_fields: payload.profile }]
        : ['update_team_member_profile', { p_id: target.id, p_fields: payload.profile }];
    const { error } = await db.rpc(fn[0], fn[1]);
    if (error) h.rpcFailure(error, error.code === '42501' ? 403 : 400, error.code === '42501' ? 'FORBIDDEN' : 'INVALID_VALUE');
  }
  if (payload.account) {
    const target = current.profile;
    const patch = profilePayload(payload.account, profile, target);
    if (target.withdrawn_at && patch.active === true) throw new ApiError(409, 'WITHDRAWN', "탈퇴한 계정이에요. 활성 대신 '계정 및 권한'에서 복구해 주세요.");
    const { error } = await db.from('profiles').update(patch).eq('id', target.id).select('id').single();
    if (error) throw new ApiError(403, 'FORBIDDEN', error.message || '계정 상태를 바꾸지 못했어요.');
    if (patch.approved === true) await db.rpc('admin_confirm_account', { p_profile: target.id });
  }
  return buildPersonPanel(db, profile, type, rawId, h);
}

/* ───────── IR 회차 ───────── */
export async function irEventUsage(db, id, h) {
  const event = await h.one(db.from('ir_events').select(IR_EVENT_COLUMNS).eq('id', assertId(id)));
  const events = await h.result(db.from('ir_events').select('id,kind,round_number,starts_at').limit(1000));
  const companies = event.round_number ? await h.result(db.from('companies').select('id,business_name,ir_round').eq('ir_round', event.round_number).limit(1000)) : [];
  const campaigns = await h.result(db.from('outreach_campaigns').select('id,ir_event_id').eq('ir_event_id', event.id).limit(1));
  const [messages, participants] = campaigns.length ? await Promise.all([
    h.result(db.from('outreach_messages').select('id,campaign_id,status').eq('campaign_id', campaigns[0].id).limit(5000)),
    h.result(db.from('outreach_participants').select('id,campaign_id').eq('campaign_id', campaigns[0].id).limit(5000)),
  ]) : [[], []];
  return { event, ...irRoundUsage(event, { events, companies, campaigns, messages, participants }) };
}
export async function createIrEvent(db, body, h) {
  const payload = irEventPayload(body, true);
  const events = await h.result(db.from('ir_events').select('id,kind,round_number').limit(1000));
  if (duplicateOf(events, payload)) throw new ApiError(409, 'DUPLICATE_ROUND', duplicateMessage(payload.round_number, payload.kind));
  return h.one(db.from('ir_events').insert(payload).select(IR_EVENT_COLUMNS));
}
export async function updateIrEvent(db, id, body, h) {
  const { move_related, ...rest } = body || {};
  const payload = irEventPayload(rest);
  delete payload.updated_at;
  const { data, error } = await db.rpc('save_ir_round', { p_id: assertId(id), p_fields: payload, p_related: move_related !== false });
  // 마이그레이션 전: 번호를 바꾸지 않는 수정(날짜 옮기기 등)은 예전처럼 바로 고친다.
  if (error && ['PGRST202', '42883'].includes(error.code) && !('round_number' in payload)) return h.one(db.from('ir_events').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', id).select(IR_EVENT_COLUMNS));
  if (error) h.rpcFailure(error, error.code === '42501' ? 403 : 409, error.code === '42501' ? 'FORBIDDEN' : 'IR_ROUND_CONFLICT');
  return { ...data.event, moved_companies: data.moved_companies, moved_events: data.moved_events };
}
export async function deleteIrEvent(db, id, params, h) {
  const mode = params.get('companies'), moveTo = params.get('move_to');
  const { data, error } = await db.rpc('delete_ir_round', { p_id: assertId(id), p_mode: mode || null, p_move_to: moveTo ? Number(moveTo) : null });
  if (error) h.rpcFailure(error, error.code === '42501' ? 403 : 409, error.code === '42501' ? 'FORBIDDEN' : 'IR_ROUND_IN_USE');
  return data;
}

/* ───────── 미배정에서 빼기 ───────── */
export async function setAssignExclusion(db, profile, companyId, body, h) {
  if (!isAdmin(profile)) throw new ApiError(403, 'FORBIDDEN', '관리자만 미배정에서 뺄 수 있어요.');
  let reason = null, irDirect = false;
  if (body) { const checked = exclusionInput(body); if (checked.error) throw new ApiError(400, 'INVALID_VALUE', checked.error); reason = checked.reason; irDirect = checked.irDirect; }
  const { data, error } = await db.rpc('set_company_assign_exclusion', { p_company: assertId(companyId), p_reason: reason, p_ir_direct: irDirect });
  if (error) h.rpcFailure(error, error.code === '42501' ? 403 : 400, error.code === '42501' ? 'FORBIDDEN' : 'INVALID_VALUE');
  return data;
}
/** 관리자 경영체 목록에 '미배정에서 뺌' 표시를 붙인다. 마이그레이션 전이면 그대로. */
export async function withAssignExclusion(db, companies) {
  if (!companies?.length) return companies;
  const { data, error } = await db.from('companies').select('id,assign_excluded_at,assign_excluded_by,assign_excluded_reason').in('id', companies.map(c => c.id)).not('assign_excluded_at', 'is', null).limit(2000);
  if (error || !data?.length) return companies;
  const map = new Map(data.map(row => [row.id, row]));
  return companies.map(company => (map.has(company.id) ? { ...company, ...map.get(company.id) } : company));
}
