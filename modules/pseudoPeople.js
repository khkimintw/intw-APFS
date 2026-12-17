// Pseudo(가상 미리보기)의 사람·프로필·공개 범위·의견·활동 기록 API. 브라우저 localStorage에만 쓴다.
import { consultantScope, canSeePerson } from './teamScope.js';
import { feedbackPayload, screenshotPath, claudeQuota, claudeRunning, pseudoClaudeProgress, FEEDBACK_STATUS } from './feedback.js';
import { applyPrivacy, canEditPerson, canManagePeople, profileFieldsPayload, PRIVACY_FIELDS, PROFILE_FIELDS, DEFAULT_PRIVACY } from './people.js';

export const PSEUDO_SELF = { admin: 'p-admin', user: 'p-user', manager: 'p-planner' };
const tx = () => Date.now();

// 보는 사람: 고른 가상 프로필(session.pseudoAs)이 있으면 그 사람, 없으면 모드 기본 사람.
function me(session, d) {
  const chosen = session.pseudoAs && d.profiles.find(p => p.id === session.pseudoAs);
  if (chosen) return chosen;
  const id = PSEUDO_SELF[session.pseudoMode] || 'p-user';
  return d.profiles.find(p => p.id === id);
}
export const pseudoViewer = (d, session) => me(session, d);
// 서버 RLS가 하는 일을 흉내 낸다: 승인된 활성 구성원만 보이고, 칸마다 공개 범위가 적용된다.
function directory(session, d) {
  const viewer = me(session, d);
  // 팀 경계: 다른 팀 사람은 목록에 없다(서버 list_people과 같은 규칙).
  const consultants = d.consultants || [], scope = consultantScope(consultants, viewer) || new Set();
  const assignments = Array.isArray(d.teamAssignments) ? d.teamAssignments : (d.companies || []).filter(c => c.consultant_id).map(c => ({ company_id: c.id, consultant_id: c.consultant_id, kind: 'custom' }));
  const visibleCompanyIds = new Set((d.companies || []).filter(c => scope.has(c.consultant_id) || assignments.some(a => a.company_id === c.id && scope.has(a.consultant_id))).map(c => c.id));
  return d.profiles.filter(p => p.approved && p.active && canSeePerson(viewer, p, { consultants, scope, visibleCompanyIds, assignments })).map(p => applyPrivacy(viewer, p, d.privacy || DEFAULT_PRIVACY))
    .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name), 'ko'));
}
export function logActivity(d, session, entry) {
  if (!Array.isArray(d.activity)) d.activity = [];
  const actor = me(session, d);
  // id: 여러 관리자가 같은 가상 데이터를 함께 쓰므로 겹치지 않는 숫자(시각 기반)
  d.activity.unshift({ id: Math.max((d.activity[0]?.id || 0) + 1, Date.now() * 1000 + Math.floor(Math.random() * 1000)), created_at: new Date().toISOString(), tx_id: tx(), actor_id: actor?.id || null, company_id: null, changed_keys: null, revert_of: null, reverted_at: null, reverted_by: null, ...entry });
  d.activity = d.activity.slice(0, 300);
}
export function diffKeys(before, after) {
  return Object.keys(after).filter(key => JSON.stringify(before?.[key]) !== JSON.stringify(after[key])).sort();
}

// 맞는 경로가 없으면 undefined. 데이터를 바꾸면 changed=true.
export function handlePseudoPeople(d, session, path, method, body, id) {
  const admin = session.pseudoMode === 'admin', self = me(session, d), host = session.pseudoMode === 'admin';
  const result = (out, changed = false) => ({ out, changed });
  if (path === '/me' && method === 'GET') {
    const link = (d.consultants || []).find(c => c.profile_id === self?.id && c.active !== false);
    return result(self ? { ...self, consultant: link ? { id: link.id, name: link.name, is_head: !!link.is_head } : null } : self);
  }
  if (path === '/me' && method === 'PATCH') {
    const checked = profileFieldsPayload(body, { pseudo: true });
    if (checked.error) throw Error(checked.error);
    const before = { ...self };
    Object.assign(self, checked.payload);
    logActivity(d, session, { table_name: 'profiles', row_id: self.id, action: 'UPDATE', old_row: before, new_row: { ...self }, changed_keys: diffKeys(before, self) });
    return result(self, true);
  }
  if (path === '/people' && method === 'GET') return result(directory(session, d));
  const pm = path.match(/^\/people\/([^/]+)$/);
  if (pm && method === 'PATCH') {
    const target = d.profiles.find(p => p.id === pm[1]);
    if (!target) throw Error('구성원을 찾을 수 없습니다.');
    if (!canEditPerson(self, target)) throw Error('이 구성원의 정보를 고칠 권한이 없습니다.');
    const checked = profileFieldsPayload(body, { pseudo: true });
    if (checked.error) throw Error(checked.error);
    const before = { ...target };
    Object.assign(target, checked.payload);
    logActivity(d, session, { table_name: 'profiles', row_id: target.id, action: 'UPDATE', old_row: before, new_row: { ...target }, changed_keys: diffKeys(before, target) });
    return result({ id: target.id, saved: true }, true);
  }
  if (path === '/avatar-urls' && method === 'POST') {
    const map = {};
    for (const key of body.paths || []) if (d.avatars?.[key]) map[key] = d.avatars[key];
    return result(map);
  }
  if (path === '/pseudo-avatar' && method === 'POST') {
    if (!d.avatars) d.avatars = {};
    if (String(body.data || '').length > 1.4 * 1024 * 1024) throw Error('사진이 너무 커요. 1MB 이하로 줄여 주세요.');
    d.avatars[body.path] = body.data;
    return result({ path: body.path }, true);
  }
  if (path === '/privacy-settings' && method === 'GET') return result({ ...DEFAULT_PRIVACY, ...(d.privacy || {}) });
  if (path === '/privacy-settings' && method === 'PATCH') {
    if (!admin) throw Error('관리자만 공개 범위를 바꿀 수 있습니다.');
    const before = { ...d.privacy };
    for (const [field, level] of Object.entries(body || {})) {
      if (!PRIVACY_FIELDS.includes(field) || !['members', 'managers', 'admins'].includes(level)) throw Error('공개 범위 값을 확인해 주세요.');
      d.privacy[field] = level;
    }
    logActivity(d, session, { table_name: 'privacy_settings', row_id: 'all', action: 'UPDATE', old_row: before, new_row: { ...d.privacy }, changed_keys: diffKeys(before, d.privacy) });
    return result({ ...d.privacy }, true);
  }
  if (path === '/pseudo-feedback-shot' && method === 'POST') {
    // 가상 화면 캡처: 실제 저장소 대신 브라우저 저장소에 둔다(작게 줄인 이미지만).
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(String(body.data || ''))) throw Error('이미지 파일만 붙일 수 있어요.');
    if (String(body.data).length > 600 * 1024) throw Error('캡처가 너무 커요. 다시 캡처해 주세요.');
    const shotPath = screenshotPath(self.id, 'image/jpeg');
    if (!d.feedbackShots) d.feedbackShots = {};
    const keys = Object.keys(d.feedbackShots);
    if (keys.length >= 6) delete d.feedbackShots[keys[0]];
    d.feedbackShots[shotPath] = body.data;
    return result({ path: shotPath }, true);
  }
  if (path === '/feedback' && method === 'POST') {
    const checked = feedbackPayload(body, self.id);
    if (checked.error) throw Error(checked.error);
    if (checked.payload.screenshot_path && !d.feedbackShots?.[checked.payload.screenshot_path]) throw Error('첨부한 화면 캡처를 찾지 못했어요. 다시 캡처해 주세요.');
    if (!Array.isArray(d.feedback)) d.feedback = [];
    const now = new Date().toISOString(), urgent = checked.payload.urgent;
    // 가상 화면은 실제 Claude를 부르지 않는다. 하루 한도만 실제와 같게 본다.
    const quota = claudeQuota(d.feedback, self.id);
    const row = { id: 'p-fb-' + tx().toString(36), created_at: now, user_id: self.id, ...checked.payload, status: 'new',
      claude_status: !urgent ? 'none' : quota.ok ? 'queued' : 'limited', claude_started_at: urgent && quota.ok ? now : null, claude_updated_at: urgent ? now : null,
      claude_summary: null, claude_patch: null, pr_url: null, claude_error: null, claude_attempts: urgent && quota.ok ? 1 : 0 };
    d.feedback.unshift(row);
    d.feedback = d.feedback.slice(0, 200);
    return result({ id: row.id, created_at: row.created_at, claude_status: row.claude_status }, true);
  }
  if ((path === '/feedback' || path === '/feedback?mine=1') && method === 'GET') {
    const mine = path.endsWith('mine=1');
    if (!mine && !admin) throw Error('관리자만 볼 수 있습니다.');
    let changed = false;
    for (const row of d.feedback || []) { const next = pseudoClaudeProgress(row); if (next) { Object.assign(row, next); changed = true; } }
    const rows = (d.feedback || []).filter(row => !mine || row.user_id === self.id)
      .map(row => ({ ...row, screenshot_url: row.screenshot_path ? d.feedbackShots?.[row.screenshot_path] || null : null, sender_name: d.profiles.find(p => p.id === row.user_id)?.display_name || null, ...(mine ? { claude_patch: undefined, claude_error: undefined } : {}) }));
    return result(rows, changed);
  }
  const fm = path.match(/^\/feedback\/([^/]+)(\/claude)?$/);
  if (fm && (method === 'PATCH' || (fm[2] && method === 'POST'))) {
    if (!admin) throw Error('관리자만 바꿀 수 있습니다.');
    const row = (d.feedback || []).find(x => x.id === fm[1]);
    if (!row) throw Error('의견을 찾을 수 없습니다.');
    if (fm[2]) {
      if (!row.urgent) throw Error('긴급 의견만 Claude에게 맡길 수 있어요.');
      if (claudeRunning(row)) throw Error('이미 Claude가 살펴보고 있어요.');
      const now = new Date().toISOString();
      Object.assign(row, { claude_status: 'queued', claude_started_at: now, claude_updated_at: now, claude_error: null, claude_attempts: (row.claude_attempts || 0) + 1 });
      return result({ id: row.id, claude_status: 'queued' }, true);
    }
    if (method === 'PATCH' && body.claude_status === 'applied') { Object.assign(row, { claude_status: 'applied', status: 'done', claude_updated_at: new Date().toISOString() }); return result(row, true); }
    if (!Object.hasOwn(FEEDBACK_STATUS, body.status)) throw Error('상태 값을 확인해 주세요.');
    row.status = body.status; return result(row, true);
  }
  if (path.startsWith('/activity')) {
    if (!admin) throw Error('관리자만 볼 수 있습니다.');
    const rm = path.match(/^\/activity\/(\d+)\/revert$/);
    if (rm && method === 'POST') return result(revertPseudo(d, session, Number(rm[1])), true);
    if (method === 'GET') {
      const params = new URLSearchParams(path.split('?')[1] || '');
      let rows = [...(d.activity || [])];
      if (params.get('actor')) rows = rows.filter(r => r.actor_id === params.get('actor'));
      if (params.get('kind') === 'DELETE') rows = rows.filter(r => r.action === 'DELETE');
      if (params.get('company')) rows = rows.filter(r => r.company_id === params.get('company'));
      let heads = [];
      if (params.get('heads') === '1') {
        heads = (d.consultants || []).filter(c => c.is_head && c.profile_id).map(c => ({ id: c.id, name: c.name, profile_id: c.profile_id }));
        const ids = new Set(heads.map(h => h.profile_id)); rows = rows.filter(r => ids.has(r.actor_id));
      }
      const before = Number(params.get('before'));
      if (before) rows = rows.filter(r => r.id < before);
      rows = rows.slice(0, 150);
      const people = [...d.profiles.map(p => ({ id: p.id, display_name: p.display_name, email: p.email })), ...(d.consultants || []).map(c => ({ id: c.id, display_name: c.name, email: c.email }))];
      return result({ rows, people, heads, companies: d.companies.map(c => ({ id: c.id, business_name: c.business_name })) });
    }
  }
  return undefined;
}

const TABLE_KEY = { companies: 'companies', consultation_sessions: 'sessions', profiles: 'profiles', consultants: 'consultants' };
function revertPseudo(d, session, entryId) {
  const entry = (d.activity || []).find(x => x.id === entryId);
  if (!entry) throw Error('기록을 찾을 수 없습니다.');
  if (entry.reverted_at) throw Error('이미 되돌린 기록입니다.');
  const list = d[TABLE_KEY[entry.table_name]];
  if (!list) {
    if (entry.table_name === 'privacy_settings') { d.privacy = { ...entry.old_row }; }
    else throw Error('이 기록은 되돌릴 수 없습니다.');
  } else if (entry.action === 'INSERT') {
    d[TABLE_KEY[entry.table_name]] = list.filter(x => x.id !== entry.row_id);
  } else if (entry.action === 'DELETE') {
    list.unshift(entry.old_row);
  } else {
    const row = list.find(x => x.id === entry.row_id);
    if (!row) throw Error('항목이 이미 삭제되어 되돌릴 수 없습니다.');
    for (const key of entry.changed_keys || []) {
      if (JSON.stringify(row[key]) !== JSON.stringify(entry.new_row?.[key])) throw Error(`이후에 같은 항목(${key})이 다시 바뀌었습니다. 더 최근 기록부터 되돌려 주세요.`);
    }
    for (const key of entry.changed_keys || []) row[key] = entry.old_row?.[key];
  }
  entry.reverted_at = new Date().toISOString(); entry.reverted_by = me(session, d)?.id;
  return { id: entryId, reverted: 1 };
}
