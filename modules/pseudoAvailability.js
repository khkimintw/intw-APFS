// 가상 화면: 컨설턴트 가능 날짜 + 사람별 알림(실제 DB 함수 set_availability·availability_weekly_request·배정 알림과 같은 규칙).
import { cleanAvailability, kstToday, mondayOf, lastRequestAt } from './availability.js';
import { consultantScope } from './teamScope.js';

const uid = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const ADMIN_IDS = new Set(['p-admin', 'p-owner', 'p-planner', 'p-hr']);

/** 알림 한 건(같은 사람·같은 키는 한 번만, update면 다시 안 읽음으로) */
export function pseudoNotify(d, userId, { kind, title, body = '', key, companyId = null, refresh = false }) {
  if (!userId) return null;
  if (!Array.isArray(d.notifications)) d.notifications = [];
  const found = d.notifications.find(item => item.user_id === userId && item.dedupe_key === key);
  const now = new Date().toISOString();
  if (found) { if (refresh) Object.assign(found, { read_at: null, created_at: now, body: String(body).slice(0, 240) }); return found; }
  const row = { id: uid('n'), user_id: userId, kind, title: String(title).slice(0, 120), body: String(body).slice(0, 240), company_id: companyId, dedupe_key: key, read_at: null, created_at: now };
  d.notifications.push(row);
  return row;
}
/** 이 보는 사람의 알림만(관리자는 예전처럼 사람 지정 없는 알림 + 관리자 계정 알림) */
export function pseudoNotificationsFor(d, viewer, admin) {
  const mine = item => (admin ? !item.user_id || ADMIN_IDS.has(item.user_id) : item.user_id && item.user_id === viewer?.id);
  return (d.notifications || []).filter(mine);
}
const myConsultant = (d, viewer) => (d.consultants || []).filter(row => row.active !== false && row.profile_id && row.profile_id === viewer?.id).sort((a, b) => Number(!!b.is_head) - Number(!!a.is_head))[0] || null;

/** 매주 월요일 9시 요청(가상은 화면을 열 때 만든다) */
export function pseudoWeeklyRequest(d, viewer, now = new Date()) {
  const me = myConsultant(d, viewer);
  if (!me || me.source === 'company') return false;
  if (new Date(lastRequestAt(now)).getTime() > now.getTime()) return false;
  const updated = (d.availability || []).filter(row => row.consultant_id === me.id).reduce((max, row) => (row.updated_at > max ? row.updated_at : max), '');
  if (updated && updated >= lastRequestAt(now)) return false; // 이번 주에 이미 갱신함
  const week = mondayOf(kstToday(new Date(Date.parse(lastRequestAt(now)) + 1000)));
  const before = (d.notifications || []).length;
  pseudoNotify(d, viewer.id, { kind: 'availability_request', title: '이번 주 컨설팅 가능 날짜를 알려 주세요', body: '이번 달·다음 달 가능한 날짜를 눌러 갱신해 주세요. 팀장이 보고 배정해요.', key: 'avail-req:' + week });
  return (d.notifications || []).length !== before;
}
/** 배정 알림 */
export function pseudoNotifyAssignment(d, row, actorId) {
  const con = (d.consultants || []).find(item => item.id === row.consultant_id);
  if (!con?.profile_id || con.profile_id === actorId) return;
  const company = (d.companies || []).find(item => item.id === row.company_id);
  pseudoNotify(d, con.profile_id, { kind: 'assignment_new', title: `새 배정: ${company?.business_name || '경영체'} (${row.kind === 'diagnosis' ? '기업진단' : '맞춤형 컨설팅'})`, body: '담당 경영체에서 일정을 잡고 진행해 주세요.', key: `assign:${row.company_id}:${row.kind}:${row.consultant_id}`, companyId: row.company_id, refresh: true });
}

const canManage = (d, viewer, admin, consultantId) => admin || !!consultantScope(d.consultants || [], viewer)?.has(consultantId);

/** GET/PUT /availability */
export function handlePseudoAvailability(d, viewer, admin, method, query, body) {
  if (!Array.isArray(d.availability)) d.availability = [];
  if (method === 'GET') {
    const ok = v => /^\d{4}-(0[1-9]|1[0-2])$/.test(v || '');
    const from = ok(query.get('from')) ? query.get('from') : kstToday().slice(0, 7), to = ok(query.get('to')) ? query.get('to') : from;
    return { out: d.availability.filter(row => row.month >= from && row.month <= to && canManage(d, viewer, admin, row.consultant_id)), changed: false };
  }
  if (method !== 'PUT') throw Error('지원하지 않는 요청입니다.');
  const input = cleanAvailability(body || {});
  const con = input.consultant_id ? (d.consultants || []).find(row => row.id === input.consultant_id) : myConsultant(d, viewer);
  if (!con) throw Error(input.consultant_id ? '명단에 없는 컨설턴트입니다.' : '컨설턴트 명단과 연결된 계정만 가능 날짜를 적을 수 있어요.');
  if (!canManage(d, viewer, admin, con.id)) throw Error('이 컨설턴트의 가능 날짜를 고칠 권한이 없어요.');
  const now = new Date().toISOString();
  const row = { consultant_id: con.id, month: input.month, days: input.days, note: input.note, updated_at: now, updated_by: viewer?.id || null };
  d.availability = [...d.availability.filter(item => !(item.consultant_id === con.id && item.month === input.month)), row];
  if (con.profile_id && con.profile_id === viewer?.id) {
    for (const item of d.notifications || []) if (item.user_id === viewer.id && item.kind === 'availability_request' && !item.read_at) item.read_at = now;
    const head = !con.is_head && con.head_id ? (d.consultants || []).find(item => item.id === con.head_id) : null;
    if (head?.profile_id && head.profile_id !== viewer.id) pseudoNotify(d, head.profile_id, { kind: 'availability_updated', title: `${con.name}님이 가능 날짜를 갱신했어요`, body: `${Number(input.month.slice(5))}월 가능 ${input.days.length}일 · 컨설턴트 관리 > 가능 일정에서 보고 배정하세요.`, key: `avail-upd:${con.id}:${input.month}:${mondayOf(kstToday())}`, refresh: true });
  }
  return { out: { consultant_id: con.id, month: input.month, days: input.days, updated_at: now }, changed: true };
}

// 실제 DB 트리거(20261217380000)와 같게: 회차 날짜를 옮기면 그 회차 경영체(빈 날짜·예전 회차 날과 같은 날)의 IR 날짜를 같이 옮기고 담당·팀장에게 알림
export function pseudoIrMoved(d,e,before){
 if(e.kind!=='presentation'||!e.round_number||!e.starts_at||e.starts_at===before)return;
 const day=v=>v?new Date(new Date(v).getTime()+9*3600e3).toISOString().slice(0,10):'';
 const delta=before?Date.parse(e.starts_at)-Date.parse(before):0;
 for(const c of d.companies||[]){
  if(c.ir_round!==e.round_number||c.status==='포기')continue;
  if(c.ir_scheduled_at&&before&&day(c.ir_scheduled_at)!==day(before))continue;
  c.ir_scheduled_at=!c.ir_scheduled_at||!before?e.starts_at:new Date(Date.parse(c.ir_scheduled_at)+delta).toISOString();
  if(before)for(const k of ['ir_material_due_at','ir_rehearsal_at'])if(c[k])c[k]=new Date(Date.parse(c[k])+delta).toISOString();
  const con=(d.consultants||[]).find(x=>x.id===c.consultant_id),head=con?.head_id&&(d.consultants||[]).find(x=>x.id===con.head_id);
  for(const who of [con,head])if(who?.profile_id)pseudoNotify(d,who.profile_id,{kind:'ir_changed',title:`${e.round_number}회차 IR 일정이 바뀌었어요`,body:`${c.business_name||'경영체'} · 새 일정 ${day(e.starts_at).slice(5).replace('-','/')} (IR 캘린더에서 옮김)`,key:`ir:${c.id}:${e.starts_at}`,companyId:c.id});
 }
}

const CATEGORY_LABEL = { ir_materials: 'IR 자료', business_plan: '사업계획서', diagnosis_report: '기업진단보고서', consulting_report_1: '컨설팅 보고서 1회차', consulting_report_2: '컨설팅 보고서 2회차', consulting_report_3: '컨설팅 보고서 3회차', performance_confirmation: '수행 확인서', ai_report: '사수래 AI 보고서', review_opinion: '검토의견서', other: '기타 자료' };
/**
 * 가상 화면: 자료·Drive 링크가 들어오면 관리자와 담당 컨설턴트·헤드에게 알림(실제 화면의 DB 트리거와 같은 규칙).
 * 받는 사람마다 경영체 × 하루 한 건, 새로 오면 '오늘 N건'으로 고쳐 다시 안 읽음.
 */
export function pseudoNotifyUpload(d, { companyId, actorId, category, fileName, count = 1, link = false, version = 1 }) {
  const company = (d.companies || []).find(item => item.id === companyId);
  if (!company) return;
  const con = (d.consultants || []).find(item => item.id === company.consultant_id);
  const head = con?.head_id ? (d.consultants || []).find(item => item.id === con.head_id) : null;
  const actor = (d.profiles || []).find(item => item.id === actorId);
  const day = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10).replace(/-/g, '');
  const area = ['ai_report', 'review_opinion'].includes(category) ? 'out' : 'file';
  const key = `${area}:${companyId}:${day}`;
  const label = (CATEGORY_LABEL[category] || '기타 자료') + (link ? ` Drive 링크${version > 1 ? ' V' + version : ''}` : '');
  const targets = new Set([ADMIN_IDS.has(actorId) ? null : 'p-admin', con?.profile_id, head?.profile_id].filter(id => id && id !== actorId));
  for (const userId of targets) {
    const found = (d.notifications || []).find(item => item.user_id === userId && item.dedupe_key === key);
    const total = (found?.upload_count || 0) + count;
    const row = pseudoNotify(d, userId, { kind: 'file_uploaded', title: `${company.business_name} · 새 자료 ${total}건(오늘)`, body: `${label} · ${fileName || '파일'}${actor?.display_name ? ' · ' + actor.display_name + ' 올림' : ''}`, key, companyId, refresh: true });
    if (row) Object.assign(row, { title: `${company.business_name} · 새 자료 ${total}건(오늘)`, upload_count: total });
  }
}
