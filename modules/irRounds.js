// IR 회차 고치기·추가·삭제 규칙. 서버 DB 함수(save_ir_round·delete_ir_round, 20261217180000)·가상 화면·테스트가 같은 규칙을 쓴다.
// - 같은 유형(발표·마감·리허설)에 같은 회차 번호는 하나만.
// - 발표 일정의 회차 번호를 바꾸면 그 회차에 연결된 경영체(companies.ir_round)도 새 번호로 함께 옮긴다.
//   (같은 번호의 다른 발표 일정이 남아 있으면 경영체는 그대로 둔다.) 원하면 같은 회차의 마감·리허설 일정 번호도 함께 바꾼다.
// - 삭제: 안내 메일을 보낸 회차는 막는다. 연결된 경영체가 있으면 옮기기·연결 풀기·그대로 두기 중 하나를 골라야 한다.
export const IR_KINDS = ['presentation', 'deadline', 'rehearsal', 'meeting'];
export const IR_KIND_LABEL = { presentation: 'IR 발표', deadline: 'IR 자료 마감', rehearsal: 'IR 리허설', meeting: '미팅' };
export const DELETE_MODES = ['move', 'unlink', 'keep'];

const others = (events, event) => (events || []).filter(item => item.id !== event.id);
/** 이 일정이 회차의 '주인' 발표 일정인지(경영체 연결은 이 일정을 따라간다) */
export function ownsRound(event, events) {
  return !!event && event.kind === 'presentation' && !!event.round_number && !others(events, event).some(item => item.kind === 'presentation' && item.round_number === event.round_number);
}
export function duplicateOf(events, { id = null, kind, round_number }) {
  if (!round_number || kind === 'meeting') return null;
  return (events || []).find(item => item.id !== id && item.kind === kind && item.round_number === round_number) || null;
}
export const duplicateMessage = (round, kind) => `${round}회차 ${IR_KIND_LABEL[kind]} 일정이 이미 있어요. 그 일정을 고치거나 다른 번호를 써 주세요.`;

/** 회차를 고치기 전에 보여 줄 연결 정보 */
export function irRoundUsage(event, { events = [], companies = [], campaigns = [], messages = [], participants = [] } = {}) {
  const owner = ownsRound(event, events);
  const linked = owner ? companies.filter(company => company.ir_round === event.round_number) : [];
  const campaign = campaigns.find(item => item.ir_event_id === event.id) || null;
  const sent = campaign ? messages.filter(item => item.campaign_id === campaign.id && item.status === 'sent').length : 0;
  const related = event.kind === 'presentation' && event.round_number ? others(events, event).filter(item => ['deadline', 'rehearsal'].includes(item.kind) && item.round_number === event.round_number) : [];
  return {
    owner, companies: linked.length, company_names: linked.slice(0, 12).map(company => company.business_name),
    campaign: !!campaign, sent, participants: campaign ? participants.filter(item => item.campaign_id === campaign.id).length : 0,
    related: related.map(item => ({ id: item.id, kind: item.kind, starts_at: item.starts_at })),
  };
}

/**
 * 고치기 계획. patch는 서버 irEventPayload로 검사한 값(round_number·kind·title·starts_at·note 중 일부).
 * 돌려주는 값: { error } 또는 { patch, moveCompanies: {from,to,ids} | null, relatedIds: [] }
 */
export function planIrRoundUpdate(event, patch, { events = [], companies = [], related = true } = {}) {
  const kind = patch.kind || event.kind;
  const round = 'round_number' in patch ? patch.round_number : event.round_number;
  // 기존 일정은 회차 번호 없이 둘 수 있다(예: 번호 없는 수산 IR — KPI 설정에서 셀지 정한다). 새로 만들 때만 번호가 필요하다.
  const dup = duplicateOf(events, { id: event.id, kind, round_number: round });
  if (dup) return { error: duplicateMessage(round, kind) };
  let moveCompanies = null, relatedIds = [];
  if (ownsRound(event, events) && round !== event.round_number) {
    const ids = companies.filter(company => company.ir_round === event.round_number).map(company => company.id);
    if (!round && ids.length) return { error: `연결된 경영체가 ${ids.length}곳 있어 회차 번호를 비울 수 없어요.` };
    moveCompanies = { from: event.round_number, to: round, ids };
    if (related) {
      const list = others(events, event).filter(item => ['deadline', 'rehearsal'].includes(item.kind) && item.round_number === event.round_number);
      const clash = list.find(item => duplicateOf(events, { id: item.id, kind: item.kind, round_number: round }));
      if (clash) return { error: `${round}회차 ${IR_KIND_LABEL[clash.kind]} 일정이 이미 있어 함께 옮길 수 없어요. '마감·리허설도 함께 바꾸기'를 끄거나 그 일정을 먼저 정리해 주세요.` };
      relatedIds = list.map(item => item.id);
    }
  }
  return { patch: { ...patch, kind, round_number: round ?? null }, moveCompanies, relatedIds };
}

/** 삭제 계획: { error } 또는 { mode, moveTo, companyIds } */
export function planIrRoundDelete(event, { mode = null, move_to = null } = {}, { events = [], companies = [], sent = 0 } = {}) {
  if (sent > 0) return { error: `이 회차로 안내 메일을 ${sent}통 보냈어요. 보낸 기록을 지키려고 삭제를 막았어요. 번호·날짜가 틀렸다면 '회차 고치기'로 고쳐 주세요.` };
  const ids = ownsRound(event, events) ? companies.filter(company => company.ir_round === event.round_number).map(company => company.id) : [];
  if (!ids.length) return { mode: null, moveTo: null, companyIds: [] };
  if (!DELETE_MODES.includes(mode)) return { error: `이 회차에 연결된 경영체가 ${ids.length}곳 있어요. 다른 회차로 옮길지, 연결을 풀지, 그대로 둘지 골라 주세요.` };
  if (mode === 'move') {
    const target = Number(move_to);
    if (!Number.isInteger(target) || target === event.round_number || !others(events, event).some(item => item.kind === 'presentation' && item.round_number === target)) return { error: '경영체를 옮길 회차(발표 일정이 있는 회차)를 골라 주세요.' };
    return { mode, moveTo: target, companyIds: ids };
  }
  return { mode, moveTo: null, companyIds: ids };
}
