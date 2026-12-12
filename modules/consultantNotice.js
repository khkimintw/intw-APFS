// 배정 완료 → 담당 컨설턴트 안내 메일. 컨설턴트 한 명당 한 통, 맡은 경영체(기업명 · 권역)를 적는다.
// 서버(/consultant-notices)·Pseudo·화면이 모두 이 함수로 같은 제목과 본문을 만든다. 문자(SMS)는 보내지 않는다.
import { companyRegion } from './operationsDashboard.js';

export const CONSULTANT_NOTICE_SUBJECT = '담당 경영체 배정 안내';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const noticeEmail = consultant => {
  const value = String(consultant?.email || '').trim().toLowerCase();
  return value.length <= 240 && EMAIL.test(value) ? value : '';
};

/** 이 컨설턴트가 지금 맡은 경영체(포기 제외). 권역 → 기업명 순. */
export function assignedCompanies(companies, consultantId) {
  return (companies || [])
    .filter(company => consultantId && company.consultant_id === consultantId && company.status !== '포기')
    .map(company => ({ id: company.id, name: String(company.business_name || '이름 없음'), region: companyRegion(company) }))
    .sort((a, b) => a.region.localeCompare(b.region, 'ko') || a.name.localeCompare(b.name, 'ko'));
}

const when = record => String(record.sent_at || record.created_at || '');

/**
 * 발송 상태. 마지막으로 보낸 안내에 지금 맡은 곳이 모두 들어 있으면 'sent',
 * 보낸 적은 있지만 그 뒤 새로 맡은 곳이 있으면 'changed', 보낸 적이 없으면 'unsent'.
 */
export function noticeStatus(records, consultantId, currentIds) {
  const mine = (records || []).filter(record => record.consultant_id === consultantId).sort((a, b) => when(b).localeCompare(when(a)));
  const last = mine.find(record => record.status === 'sent') || null;
  const failed = mine[0]?.status === 'failed' ? mine[0] : null;
  if (!last) return { state: 'unsent', last: null, added: [], failed };
  const covered = new Set(last.company_ids || []);
  const added = currentIds.filter(id => !covered.has(id));
  return { state: added.length ? 'changed' : 'sent', last, added, failed };
}

/** 메일 제목과 본문. newIds에 든 곳은 "새로 배정"으로 표시한다. */
export function composeConsultantNotice(consultant, items, newIds = []) {
  const fresh = new Set(newIds);
  const name = String(consultant?.name || consultant?.display_name || '').trim() || '컨설턴트';
  const lines = items.map(item => `· ${item.name} · ${item.region}${fresh.has(item.id) ? ' (새로 배정)' : ''}`);
  const count = `총 ${items.length}곳${fresh.size ? `, 새로 배정 ${items.filter(item => fresh.has(item.id)).length}곳` : ''}`;
  const body = [
    `${/컨설턴트$/.test(name) ? name : name + ' 컨설턴트'}님, 안녕하세요.`,
    `농금원 투자 전 지원사업에서 담당하실 경영체를 알려드립니다. (${count})`,
    lines.join('\n'),
    '경영체 연락처와 진단 일정은 업무 시스템의 "내 경영체"에서 확인해 주세요.\n기업진단 일정 조율을 위해 각 경영체에 먼저 연락 부탁드립니다.',
    '감사합니다.',
  ].join('\n\n');
  return { subject: `[농금원] ${CONSULTANT_NOTICE_SUBJECT} (${items.length}곳)`, body };
}

/** 2단계 화면에 보일 컨설턴트별 안내. 맡은 곳이 없는 컨설턴트는 뺀다. 보낼 차례인 사람이 먼저 온다. */
export function buildConsultantNotices({ consultants, companies, records }) {
  const order = { unsent: 0, changed: 1, sent: 2 };
  return (consultants || []).map(consultant => {
    const items = assignedCompanies(companies, consultant.id);
    if (!items.length) return null;
    const status = noticeStatus(records, consultant.id, items.map(item => item.id));
    const mail = composeConsultantNotice(consultant, items, status.state === 'changed' ? status.added : []);
    const recipient = noticeEmail(consultant);
    return { consultant, items, recipient, ...status, ...mail, canSend: !!recipient };
  }).filter(Boolean)
    .sort((a, b) => order[a.state] - order[b.state] || String(a.consultant.name || a.consultant.display_name || '').localeCompare(String(b.consultant.name || b.consultant.display_name || ''), 'ko'));
}

/** 서버·Pseudo 공통: 보낼 메일 한 통을 만든다. 보낼 수 없으면 사용자에게 보일 문구로 Error를 던진다. */
export function prepareConsultantNotice({ consultant, companies, records }) {
  if (!consultant) throw new Error('명단에 없는 컨설턴트입니다.');
  const recipient = noticeEmail(consultant);
  if (!recipient) throw new Error('명단에 이메일이 없는 컨설턴트입니다. 컨설턴트 명단에서 이메일을 먼저 입력해 주세요.');
  const items = assignedCompanies(companies, consultant.id);
  if (!items.length) throw new Error('이 컨설턴트가 맡은 경영체가 없습니다.');
  const status = noticeStatus(records, consultant.id, items.map(item => item.id));
  const mail = composeConsultantNotice(consultant, items, status.state === 'changed' ? status.added : []);
  return { recipient, company_ids: items.map(item => item.id), ...mail };
}

/** Pseudo 전용: 실제로 보내지 않고 발송 기록만 남긴다. */
export function simulateConsultantNotice(d, consultantId, { id, now = new Date().toISOString(), actor = 'p-admin' } = {}) {
  if (!Array.isArray(d.consultantNotices)) d.consultantNotices = [];
  const consultant = (d.consultants || []).find(item => item.id === consultantId);
  const mail = prepareConsultantNotice({ consultant, companies: d.companies, records: d.consultantNotices });
  const record = { id: id || 'p-cn-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), consultant_id: consultantId, actor_id: actor, ...mail,
    status: 'sent', error_message: null, provider_email_id: null, sent_at: now, created_at: now, simulated: true };
  d.consultantNotices.unshift(record);
  return record;
}
