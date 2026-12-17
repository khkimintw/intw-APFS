// Pseudo(가상 미리보기)의 컨설턴트 명단 API. 서버의 /consultants 와 같은 규칙을 브라우저 localStorage에서 흉내 낸다.
import { consultantPayload, RosterError, workloadByConsultant, totalAssigned } from './consultants.js';
import { recommend, planAutoAssign } from './consultantRecommend.js';
import { logActivity, diffKeys, pseudoViewer } from './pseudoPeople.js';
import { consultantScope } from './teamScope.js';

const newId = () => 'p-con-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
const wrap = fn => { try { return fn(); } catch (error) { if (error instanceof RosterError) throw Error(error.message); throw error; } };

/** consultant_id(명단)와 assigned_consultant_id(계정)를 서로 맞춘다. DB 트리거가 하는 일과 같다. */
export function applyAssignment(d, body, current = null) {
  const out = { ...body };
  if (out.consultant_id !== undefined) {
    const id = out.consultant_id || null;
    if (id) {
      const row = (d.consultants || []).find(item => item.id === id);
      if (!row) throw Error('명단에 없는 컨설턴트입니다.');
      if (!row.active && current?.consultant_id !== id) throw Error('비활성 컨설턴트에게는 배정할 수 없습니다.');
      out.assigned_consultant_id = row.profile_id || null;
    } else out.assigned_consultant_id = null;
    out.consultant_id = id;
  } else if (out.assigned_consultant_id !== undefined) {
    const pid = out.assigned_consultant_id || null;
    out.consultant_id = pid ? (d.consultants || []).find(item => item.profile_id === pid)?.id || null : null;
    out.assigned_consultant_id = pid;
  } else { delete out.consultant_id; }
  return out;
}

function present(d, row) {
  const companies = d.companies;
  const load = workloadByConsultant(companies), total = totalAssigned(companies);
  const account = row.profile_id ? d.profiles.find(p => p.id === row.profile_id) : null;
  return { ...row, load: load[row.id] || 0, total: total[row.id] || 0, account: account ? { id: account.id, display_name: account.display_name, email: account.email, approved: account.approved, active: account.active } : null };
}

function linkable(d, profileId, ownId) {
  const profile = d.profiles.find(p => p.id === profileId);
  if (!profile || profile.role !== 'user' || profile.user_kind !== 'consultant' || !profile.approved || !profile.active) throw Error('승인된 활성 컨설턴트 계정만 연결할 수 있어요.');
  if (d.consultants.some(item => item.profile_id === profileId && item.id !== ownId)) throw Error('이미 다른 명단에 연결된 계정이에요.');
}

function syncCompanies(d, row) {
  for (const company of d.companies) if (company.consultant_id === row.id) company.assigned_consultant_id = row.profile_id || null;
}

function autoLink(d, row) {
  if (row.profile_id || !row.email) return;
  const profile = d.profiles.find(p => p.email && p.email.toLowerCase() === row.email && p.role === 'user' && p.user_kind === 'consultant' && p.approved && p.active);
  if (profile && !d.consultants.some(item => item.profile_id === profile.id)) { row.profile_id = profile.id; syncCompanies(d, row); }
}

/** 맞는 경로가 없으면 undefined. 데이터를 바꾸면 changed=true. */
export function handlePseudoConsultants(d, session, rawPath, method, body) {
  const [path, query = ''] = rawPath.split('?');
  if (!/^\/consultants(\/|$)/.test(path)) return undefined;
  if (!Array.isArray(d.consultants)) d.consultants = [];
  const admin = session.pseudoMode === 'admin';
  const params = new URLSearchParams(query);
  const result = (out, changed = false) => ({ out, changed });
  const parts = path.split('/').filter(Boolean);
  const log = (action, before, after, row) => logActivity(d, session, { table_name: 'consultants', row_id: row.id, action, old_row: before, new_row: after, changed_keys: action === 'UPDATE' ? diffKeys(before, after) : null });
  if (parts.length === 1 && method === 'GET') {
    // 관리자 전체, 팀장은 팀(본인+소속), 컨설턴트는 본인 행만(서버 RLS와 같음)
    const scope = admin ? null : consultantScope(d.consultants, pseudoViewer(d, session));
    const rows = admin ? d.consultants : d.consultants.filter(item => scope.has(item.id));
    return result(rows.map(row => present(d, row)).sort((a, b) => String(a.team || '힣').localeCompare(String(b.team || '힣'), 'ko') || a.name.localeCompare(b.name, 'ko')));
  }
  if (!admin) throw Error('가상 관리자만 컨설턴트 명단을 바꿀 수 있습니다.');
  if (parts.length === 1 && method === 'POST') {
    const payload = wrap(() => consultantPayload(body, { create: true, pseudo: true }));
    if (payload.email && d.consultants.some(item => item.email === payload.email)) throw Error('이미 등록된 이메일이에요.');
    if (payload.profile_id) linkable(d, payload.profile_id);
    const row = { id: newId(), email: null, phone: null, team: null, region: [], expertise: [], capacity: 10, memo: null, active: true, profile_id: null, created_at: new Date().toISOString(), ...payload };
    autoLink(d, row);
    d.consultants.push(row);
    log('INSERT', null, { ...row }, row);
    return result(present(d, row), true);
  }
  if (parts[1] === 'bootstrap' && (method === 'GET' || method === 'POST')) {
    const skip = new Set(['', '없음', '기업진단']);
    const byName = new Map();
    for (const company of d.companies) { const name = String(company.diagnosis_consultant || '').trim(); if (skip.has(name)) continue; if (!byName.has(name)) byName.set(name, []); byName.get(name).push(company); }
    const names = [...byName.entries()].map(([name, list]) => ({ name, count: list.length, exists: d.consultants.some(item => item.name === name) })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko'));
    if (method === 'GET') return result({ names, total: names.reduce((sum, item) => sum + item.count, 0) });
    const wanted = Array.isArray(body?.names) ? new Set(body.names) : null;
    let created = 0, assigned = 0;
    for (const item of names.filter(entry => !wanted || wanted.has(entry.name))) {
      let row = d.consultants.find(entry => entry.name === item.name);
      if (!row) { row = { id: newId(), name: item.name, email: null, phone: null, team: null, region: [], expertise: [], capacity: 10, memo: null, active: true, profile_id: null, created_at: new Date().toISOString() }; d.consultants.push(row); log('INSERT', null, { ...row }, row); created++; }
      if (body?.assign) for (const company of byName.get(item.name)) if (!company.consultant_id && company.status !== '포기') { company.consultant_id = row.id; assigned++; }
    }
    return result({ created, assigned, names: names.filter(entry => !wanted || wanted.has(entry.name)).length }, true);
  }
  if (parts[1] === 'import' && method === 'POST') {
    const seen = new Set(d.consultants.map(item => item.email).filter(Boolean));
    let inserted = 0, duplicate = 0, invalid = 0;
    for (const raw of body.rows || []) {
      let payload;
      try { payload = consultantPayload(raw, { create: true }); } catch { invalid++; continue; }
      if (payload.email && seen.has(payload.email)) { duplicate++; continue; }
      if (payload.email) seen.add(payload.email);
      const row = { id: newId(), email: null, phone: null, team: null, region: [], expertise: [], capacity: 10, memo: null, active: true, profile_id: null, created_at: new Date().toISOString(), ...payload, profile_id: null };
      autoLink(d, row);
      d.consultants.push(row); log('INSERT', null, { ...row }, row); inserted++;
    }
    return result({ inserted, duplicate, invalid }, inserted > 0);
  }
  if (parts[1] === 'recommend' && method === 'GET') {
    const roster = d.consultants.filter(item => item.active);
    if (params.get('company')) {
      const target = d.companies.find(item => item.id === params.get('company'));
      if (!target) throw Error('경영체를 찾을 수 없습니다.');
      return result(recommend(target, roster, d.companies).map(item => ({ consultant_id: item.consultant.id, score: item.score, text: item.text, full: item.full })));
    }
    const open = d.companies.filter(item => !item.archived_at && !item.consultant_id && item.status !== '포기' && item.self_consultant !== true); // 숨긴·자체 컨설턴트 경영체는 배정 대상 아님
    return result(planAutoAssign(open, roster, d.companies).map(item => ({ company_id: item.company.id, consultant_id: item.consultant?.id || null, text: item.text })));
  }
  const row = d.consultants.find(item => item.id === parts[1]);
  if (!row) throw Error('컨설턴트를 찾을 수 없습니다.');
  if (method === 'PATCH') {
    const payload = wrap(() => consultantPayload(body, { pseudo: true }));
    if (payload.email && d.consultants.some(item => item.email === payload.email && item.id !== row.id)) throw Error('이미 등록된 이메일이에요.');
    if (payload.profile_id) linkable(d, payload.profile_id, row.id);
    const before = { ...row };
    Object.assign(row, payload);
    if ('profile_id' in payload) syncCompanies(d, row);
    if ('email' in payload) autoLink(d, row);
    if (JSON.stringify(before) !== JSON.stringify(row)) log('UPDATE', before, { ...row }, row);
    return result(present(d, row), true);
  }
  if (method === 'DELETE') {
    const owned = d.companies.filter(item => item.consultant_id === row.id);
    if (owned.length && params.get('unassign') !== '1') throw Error(`담당 경영체가 ${owned.length}곳 있어요. 배정을 비우고 삭제할지 확인해 주세요.`);
    for (const company of owned) { company.consultant_id = null; company.assigned_consultant_id = null; }
    d.consultants = d.consultants.filter(item => item.id !== row.id);
    log('DELETE', { ...row }, null, row);
    return result({ id: row.id, deleted: true, unassigned: owned.length }, true);
  }
  return undefined;
}
