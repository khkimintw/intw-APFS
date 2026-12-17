// 분기 정산 마감일·제출 상태 불러오기와 바꾸기(브라우저).
// 가상 미리보기는 실제 정산 표에 가지 않고 따로 저장한다(관리자 공유 가상 저장소에 'settlement_' 묶음으로 함께 올라간다).
import { defaultDueOn, validDueOn } from './settlementPeriods.js';
import { notifyPseudoWrite } from './pseudoSync.js';

const PSEUDO_KEY = 'apfs-pseudo-settlement-v1';
const PSEUDO_ROSTER = 'p-con-1'; // 가상 컨설턴트 화면의 명단 id

function pseudoStore() {
  let store = null;
  try { store = JSON.parse(localStorage.getItem(PSEUDO_KEY) || 'null'); } catch { store = null; }
  if (!store?.periods?.length) {
    const year = new Date().getFullYear();
    store = { periods: [year, year + 1].flatMap(y => [1, 2, 3, 4].map(q => ({ id: `p-period-${y}-${q}`, year: y, quarter: q, due_on: defaultDueOn(y, q), note: null }))), submissions: [] };
  }
  return store;
}
// 가상 정산 기록도 관리자 공유 가상 저장소로 올린다(modules/pseudoSync.js, 'settlement_' 묶음).
const savePseudo = store => { localStorage.setItem(PSEUDO_KEY, JSON.stringify(store)); notifyPseudoWrite(); };

async function liveFetch(session, path, { method = 'GET', body } = {}) {
  if (!session?.access_token) throw new Error('로그인이 필요합니다. 다시 로그인해 주세요.');
  let response;
  try {
    response = await fetch(`/api/v1/settlement${path}`, { method, cache: 'no-store',
      headers: { Authorization: `Bearer ${session.access_token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch { throw new Error('서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.error) throw new Error(result?.error?.message || '정산 정보를 처리하지 못했습니다.');
  return result.data;
}

/** { ready, periods, submissions, rosterId } */
export async function loadSettlement(session) {
  if (session?.pseudoMode) {
    const store = pseudoStore(); savePseudo(store);
    return { ready: true, pseudo: true, periods: store.periods, submissions: store.submissions, rosterId: session.pseudoMode === 'admin' ? null : PSEUDO_ROSTER };
  }
  return liveFetch(session, '');
}

export async function changeDueOn(session, period, dueOn) {
  if (session?.pseudoMode) {
    const problem = validDueOn(dueOn, period); if (problem) throw new Error(problem);
    const store = pseudoStore();
    store.periods = store.periods.map(item => item.id === period.id ? { ...item, due_on: dueOn, updated_at: new Date().toISOString() } : item);
    savePseudo(store); return store.periods.find(item => item.id === period.id);
  }
  return liveFetch(session, `/periods/${period.id}`, { method: 'PATCH', body: { due_on: dueOn, confirmed: true } });
}

/** status: '제출' | '확인' | null(취소). 관리자는 consultantId를 넘긴다. */
export async function setSubmission(session, { periodId, consultantId, status }) {
  if (session?.pseudoMode) {
    const admin = session.pseudoMode === 'admin';
    if (status === '확인' && !admin) throw new Error('정산 확인은 관리자만 할 수 있습니다.');
    const store = pseudoStore(), who = admin ? consultantId : PSEUDO_ROSTER, now = new Date().toISOString();
    store.submissions = store.submissions.filter(item => !(item.period_id === periodId && item.consultant_id === who));
    if (status) store.submissions.push({ id: `p-sub-${periodId}-${who}`, period_id: periodId, consultant_id: who, status, submitted_at: now, confirmed_at: status === '확인' ? now : null });
    savePseudo(store); return null;
  }
  return liveFetch(session, '/submissions', { method: 'POST', body: { period_id: periodId, consultant_id: consultantId, status } });
}

/** 컨설턴트 본인 알림(종 아이콘) 만들기. 가상 미리보기·관리자는 하지 않는다. */
export async function requestReminders(session) {
  if (session?.pseudoMode || !session?.access_token) return 0;
  try { return (await liveFetch(session, '/reminders', { method: 'POST' }))?.created || 0; } catch { return 0; }
}


// ── 내부용(컨설턴트 지급) 금액: 관리자만 ──
const pseudoUid = () => 'p-int-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const cleanMoney = (value, min = 0) => { const n = Math.round(Number(String(value ?? '').replace(/[^\d-]/g, ''))); if (String(value ?? '').trim() === '' || !Number.isFinite(n) || n < min || n > 100000000) throw new Error('금액을 숫자로 적어 주세요.'); return n; };

/** 단가 표 { ready, rows: [{audience, kind, region, amount}] } */
export async function loadRates(session) {
  if (session?.pseudoMode) return { ready: true, rows: pseudoStore().rates || [] };
  return liveFetch(session, '/rates');
}
/** rows: [{audience, kind, region, amount|null}] (null = 칸 비우기) */
export async function saveRates(session, rows) {
  if (session?.pseudoMode) {
    const store = pseudoStore(), now = new Date().toISOString();
    let list = store.rates || [];
    for (const row of rows) {
      const id = `${row.audience}:${row.kind}:${row.region}`;
      list = list.filter(old => old.id !== id);
      if (row.amount !== null && row.amount !== '') list.push({ id, audience: row.audience, kind: row.kind, region: row.region, amount: cleanMoney(row.amount), updated_at: now });
    }
    store.rates = list; savePseudo(store); return { ready: true, rows: list };
  }
  return liveFetch(session, '/rates', { method: 'PUT', body: { rows } });
}

/** 분기 내부용 항목 { ready, items } */
export async function loadInternal(session, quarter) {
  if (session?.pseudoMode) return { ready: true, items: (pseudoStore().internalItems || []).filter(item => !quarter || item.quarter === quarter) };
  return liveFetch(session, '/internal?quarter=' + encodeURIComponent(quarter || ''));
}

/** 회차 금액 고치기(session_id) 또는 추가 항목(consultant_id+label). 회차는 한 줄만 남는다. */
export async function addInternalItem(session, item) {
  if (session?.pseudoMode) {
    const store = pseudoStore(), list = store.internalItems || [];
    if (!item.session_id && !item.consultant_id) throw new Error('컨설턴트를 고르세요.');
    if (!item.session_id && !String(item.label || '').trim()) throw new Error('항목 이름을 적어 주세요.');
    const row = { id: pseudoUid(), quarter: item.quarter, session_id: item.session_id || null, consultant_id: item.consultant_id || null, label: String(item.label || '').trim().slice(0, 80), amount: cleanMoney(item.amount, -100000000), note: String(item.note || '').trim().slice(0, 200) || null, updated_at: new Date().toISOString() };
    store.internalItems = [...list.filter(old => !(row.session_id && old.session_id === row.session_id)), row];
    savePseudo(store); return row;
  }
  return liveFetch(session, '/internal/items', { method: 'POST', body: item });
}

export async function updateInternalItem(session, id, patch) {
  if (session?.pseudoMode) {
    const store = pseudoStore(); let saved = null;
    const clean = { ...patch }; if (clean.amount !== undefined) clean.amount = cleanMoney(clean.amount, -100000000);
    store.internalItems = (store.internalItems || []).map(item => item.id === id ? (saved = { ...item, ...clean, updated_at: new Date().toISOString() }) : item);
    if (!saved) throw new Error('항목을 찾지 못했습니다.');
    savePseudo(store); return saved;
  }
  return liveFetch(session, '/internal/items/' + id, { method: 'PATCH', body: patch });
}

export async function removeInternalItem(session, id) {
  if (session?.pseudoMode) { const store = pseudoStore(); store.internalItems = (store.internalItems || []).filter(item => item.id !== id); savePseudo(store); return null; }
  return liveFetch(session, '/internal/items/' + id, { method: 'DELETE' });
}
