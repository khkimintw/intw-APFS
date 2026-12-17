// 가상 화면(Pseudo)의 회원 탈퇴·다시 가입·관리자 복구, KPI 목표·수기 보정 API. 브라우저 localStorage에만 쓴다.
// 실제 서버 규칙(supabase/migrations/20261217140000_p1_withdraw_kpi.sql, lib/server/api.js)과 같은 모듈 함수를 쓴다.
import { pseudoViewer, logActivity, diffKeys } from './pseudoPeople.js';
import { withdrawInput, withdrawBlock, canRejoin, applyWithdraw, applyRejoin, applyRestore } from './accountWithdraw.js';
import { kpiInput, normalizeKpiSettings, KPI_IDS, KPI_DEFAULTS } from './kpiSettings.js';

function notifyAdmins(d, kind, title, body) {
  if (!Array.isArray(d.notifications)) d.notifications = [];
  d.notifications.unshift({ id: 'p-note-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind, title, body, created_at: new Date().toISOString(), read_at: null });
  d.notifications = d.notifications.slice(0, 100);
}
const ymd = iso => new Date(Date.parse(iso) + 9 * 3600000).toISOString().slice(0, 10);

export function handlePseudoAccount(d, session, path, method, body) {
  const admin = session.pseudoMode === 'admin';
  const result = (out, changed = false) => ({ out, changed });
  if (path === '/me/withdraw' && method === 'POST') {
    const self = pseudoViewer(d, session);
    const checked = withdrawInput(body);
    if (checked.error) throw Error(checked.error);
    const blocked = withdrawBlock(self, d.profiles);
    if (blocked) throw Error(blocked);
    const before = { ...self };
    applyWithdraw(self, checked.reason);
    logActivity(d, session, { table_name: 'profiles', row_id: self.id, action: 'UPDATE', old_row: before, new_row: { ...self }, changed_keys: diffKeys(before, self) });
    notifyAdmins(d, 'account_withdrawn', '계정 탈퇴', `${self.display_name || '구성원'}님이 탈퇴했어요 · 개인정보 보관 ${ymd(self.retain_until)}까지${checked.reason ? ' · 사유: ' + checked.reason.slice(0, 80) : ''}`);
    return result({ withdrawn_at: self.withdrawn_at, retain_until: self.retain_until }, true);
  }
  if (path === '/me/rejoin' && method === 'POST') {
    const self = pseudoViewer(d, session);
    if (!self?.withdrawn_at) throw Error('탈퇴한 계정이 아닙니다.');
    if (!canRejoin(self)) throw Error('보관 기간이 지나 이전 정보가 없습니다. 새로 가입해 주세요.');
    const before = { ...self };
    applyRejoin(self);
    logActivity(d, session, { table_name: 'profiles', row_id: self.id, action: 'UPDATE', old_row: before, new_row: { ...self }, changed_keys: diffKeys(before, self) });
    notifyAdmins(d, 'account_rejoined', '다시 가입 · 승인 필요', `${self.display_name || '구성원'}님이 이전 정보로 다시 가입했어요. 계정 및 권한에서 승인해 주세요.`);
    return result({ rejoined_at: self.rejoined_at, approved: false, profile: { ...self } }, true);
  }
  const restore = path.match(/^\/profiles\/([^/]+)\/restore$/);
  if (restore && method === 'POST') {
    if (!admin) throw Error('관리자만 복구할 수 있습니다.');
    const target = d.profiles.find(p => p.id === restore[1]);
    if (!target) throw Error('계정을 찾을 수 없습니다.');
    if (!target.withdrawn_at) throw Error('탈퇴한 계정이 아닙니다.');
    if (target.purged_at) throw Error('보관 기간이 지나 정보가 지워진 계정은 복구할 수 없습니다.');
    const before = { ...target };
    applyRestore(target);
    logActivity(d, session, { table_name: 'profiles', row_id: target.id, action: 'UPDATE', old_row: before, new_row: { ...target }, changed_keys: diffKeys(before, target) });
    return result({ ...target }, true);
  }
  const patch = path.match(/^\/profiles\/([^/]+)$/);
  if (patch && method === 'PATCH' && body?.active === true && d.profiles.find(p => p.id === patch[1])?.withdrawn_at) {
    throw Error("탈퇴한 계정이에요. 활성 단추 대신 '복구'로 되살려 주세요.");
  }
  if (path === '/kpi-settings' && method === 'GET') return result({ settings: normalizeKpiSettings(d.kpiSettings || []), ready: true });
  if (path === '/kpi-settings/history' && method === 'GET') {
    if (!admin) throw Error('관리자만 볼 수 있습니다.');
    const names = new Map(d.profiles.map(p => [p.id, p.display_name]));
    return result((d.activity || []).filter(row => row.table_name === 'kpi_settings').slice(0, 50)
      .map(row => ({ ...row, kpi: row.new_row?.kpi || row.old_row?.kpi, actor_name: names.get(row.actor_id) || '가상 관리자' })));
  }
  const kpi = path.match(/^\/kpi-settings\/([a-z]+)$/);
  if (kpi && method === 'PUT') {
    if (!admin) throw Error('관리자만 KPI를 바꿀 수 있습니다.');
    if (!KPI_IDS.includes(kpi[1])) throw Error('KPI 항목을 확인해 주세요.');
    const checked = kpiInput(kpi[1], body);
    if (checked.error) throw Error(checked.error);
    if (!Array.isArray(d.kpiSettings)) d.kpiSettings = [];
    let row = d.kpiSettings.find(item => item.kpi === kpi[1]);
    if (!row) { const { label, unit, ...base } = KPI_DEFAULTS[kpi[1]]; row = { id: 'p-kpi-' + kpi[1], ...base }; d.kpiSettings.push(row); }
    const before = { ...row };
    Object.assign(row, checked.payload, { updated_at: new Date().toISOString(), updated_by: pseudoViewer(d, session)?.id || null });
    logActivity(d, session, { table_name: 'kpi_settings', row_id: row.id, action: 'UPDATE', old_row: before, new_row: { ...row }, changed_keys: diffKeys(before, row).filter(key => !['updated_at', 'updated_by'].includes(key)) });
    return result(normalizeKpiSettings(d.kpiSettings)[kpi[1]], true);
  }
  return undefined;
}
