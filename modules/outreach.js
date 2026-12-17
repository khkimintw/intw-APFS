// IR 회차 안내 메일(AC/VC 모집·확정, 경영체 행사 안내)의 일정·대상·문안 규칙.
// 자동으로 보내지 않는다: 보낼 날이 되면 알림만 띄우고, 담당자가 화면에서 확인한 뒤 직접 보낸다.
import { attendeeOf, reportedOf, confirmRecipient } from './outreachResponse.js';
import { cleanCcSettings } from './outreachCc.js';
import { koreaDate, dayGap } from './operationsDashboard.js';

const DAY = 86400000;
export const addDays = (date, count) => new Date(Date.parse(date + 'T00:00:00Z') + count * DAY).toISOString().slice(0, 10);
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
const weekday = date => WEEKDAY[new Date(date + 'T00:00:00Z').getUTCDay()];

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_ATTACH_BYTES = 25 * 1024 * 1024; // Resend 한도 40MB(base64 후)보다 여유 있게
export const MAX_ATTACH_COUNT = 10;
export const MAX_BODY_CHARS = 12000;

// 기본 단계: offset이 있으면 행사일 기준 날짜(D-n), after가 있으면 앞 단계를 보낸 뒤 회신이 오는 대로.
// 모집 차수는 회차마다 고칠 수 있다(아래 campaignSteps). STEPS는 고치지 않은 회차의 기본 모양이다.
export const STEPS = [
  { id: 'acvc_r1', audience: 'investor', kind: 'recruit', template: 'acvc_recruit', label: 'AC/VC 1차 모집', offset: -21, target: '1차 대상 (최근 참여 인력)', date: '', upTo: 1, resend: false },
  { id: 'acvc_r2', audience: 'investor', kind: 'recruit', template: 'acvc_recruit', label: 'AC/VC 2차 모집', offset: -18, target: '2차 대상까지 (최근년도)', date: '', upTo: 2, resend: false },
  { id: 'acvc_r3', audience: 'investor', kind: 'recruit', template: 'acvc_recruit', label: 'AC/VC 3차 모집', offset: -15, target: '3차 대상까지', date: '', upTo: 3, resend: false },
  { id: 'acvc_r4', audience: 'investor', kind: 'recruit', template: 'acvc_recruit', label: 'AC/VC 4차 모집', offset: -7, target: 'AC/VC 리스트 전체 (미회신)', date: '', upTo: 0, resend: true },
  { id: 'acvc_c1', audience: 'investor', kind: 'confirm', template: 'acvc_confirm', label: 'AC/VC 1차 확정 안내', after: ['acvc_r2'], until: ['acvc_r3', 'acvc_r4'], target: '2차 모집까지 확정한 분 먼저' },
  { id: 'acvc_c2', audience: 'investor', kind: 'confirm', template: 'acvc_confirm', label: 'AC/VC 2차 확정 안내', after: ['acvc_r3', 'acvc_r4'], target: '3·4차 모집 뒤 확정한 분 · 정원 차면 바로' },
  // 경영체는 'IR 발표에 선정된 경영체께 행사 안내 메일' 한 번만 보낸다. 보낼 날은 기본 D-10, '행사 정보·서명' 탭에서 바꿀 수 있다(notice_date).
  // templateVersion: 문안 구조를 바꾼 단계. 예전 회차에서 이어받은(버전 표시 없는) 문안은 쓰지 않고 새 기본 문안을 쓴다.
  { id: 'co_all', audience: 'company', kind: 'notice', template: 'co_notice', templateVersion: 2, label: '경영체 행사 안내 메일', offset: -10, dateSetting: 'notice_date', target: '이번 회차 IR 발표 선정 경영체' },
];
// ───── 모집 차수(회차마다 고칠 수 있음) ─────
// 회차(캠페인) 설정의 stages에 저장한다. 없으면 기본 네 차수. 새 회차는 직전 회차의 차수 구조(날짜 D-n·대상)를 이어받는다.
// stage: { id: 'acvc_r5', label: 'AC/VC 5차 모집', offset: -10 (D-n), date: ''(직접 정한 날), upTo: n(1~n차 대상까지, 0 = 명단 전체), resend: 이미 받은 미회신 분께 다시, removed_at: 일정에서 뺀 시각(보낸 기록이 있는 차수만 남긴다) }
export const MAX_STAGES = 12;
export const MAX_TIER = 20;
export const DEFAULT_STAGES = [
  { id: 'acvc_r1', label: 'AC/VC 1차 모집', offset: -21, date: '', upTo: 1, resend: false },
  { id: 'acvc_r2', label: 'AC/VC 2차 모집', offset: -18, date: '', upTo: 2, resend: false },
  { id: 'acvc_r3', label: 'AC/VC 3차 모집', offset: -15, date: '', upTo: 3, resend: false },
  { id: 'acvc_r4', label: 'AC/VC 4차 모집', offset: -7, date: '', upTo: 0, resend: true },
];
const STAGE_ID = /^acvc_r([1-9]\d?)$/;
export const stageNumber = stage => Number(String(stage?.label || '').match(/(\d+)\s*차/)?.[1]) || Number(String(stage?.id || '').match(STAGE_ID)?.[1]) || 0;
export function stageTarget(stage) {
  if (!stage.upTo) return stage.resend ? 'AC/VC 리스트 전체 (미회신)' : 'AC/VC 리스트 전체 (아직 안 받은 분)';
  const base = stage.upTo === 1 ? '1차 대상 (최근 참여 인력)' : stage.upTo === 2 ? '2차 대상까지 (최근년도)' : `${stage.upTo}차 대상까지`;
  return stage.resend ? base + ' · 미회신 다시' : base;
}
const stageStep = stage => ({ id: stage.id, audience: 'investor', kind: 'recruit', template: 'acvc_recruit', label: stage.label, offset: stage.offset, date: stage.date || '', upTo: stage.upTo, resend: !!stage.resend, target: stageTarget(stage), ...(stage.removed_at ? { removed_at: stage.removed_at } : {}) });
const isoDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
// 저장할 차수 목록 검사(틀리면 Error). 차수는 보낼 날 순서(D-n이 이른 것부터)로 정렬한다.
export function cleanStages(list) {
  if (!Array.isArray(list) || list.length > MAX_STAGES * 3) throw new Error('모집 차수 목록을 확인해 주세요.');
  const seen = new Set(), out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') throw new Error('모집 차수 목록을 확인해 주세요.');
    const id = String(raw.id || '');
    const match = id.match(STAGE_ID);
    if (!match || seen.has(id)) throw new Error('모집 차수 id를 확인해 주세요.');
    seen.add(id);
    const offset = Number(raw.offset);
    if (!Number.isInteger(offset) || offset < -180 || offset > 0) throw new Error('보낼 날은 행사 180일 전부터 행사 당일까지예요.');
    const upTo = raw.upTo == null || raw.upTo === '' ? 0 : Number(raw.upTo);
    if (!Number.isInteger(upTo) || upTo < 0 || upTo > MAX_TIER) throw new Error(`대상 차수는 1~${MAX_TIER}차 또는 전체예요.`);
    const label = String(raw.label || `AC/VC ${match[1]}차 모집`).replace(/\s+/g, ' ').trim().slice(0, 40) || `AC/VC ${match[1]}차 모집`;
    const removed = typeof raw.removed_at === 'string' && raw.removed_at ? raw.removed_at.slice(0, 40) : '';
    out.push({ id, label, offset, date: isoDate(raw.date) ? raw.date : '', upTo, resend: raw.resend === true, ...(removed ? { removed_at: removed } : {}) });
  }
  const active = out.filter(stage => !stage.removed_at);
  if (!active.length) throw new Error('모집 차수는 하나 이상 있어야 해요.');
  if (active.length > MAX_STAGES) throw new Error(`모집 차수는 ${MAX_STAGES}개까지예요.`);
  return out.map((stage, index) => ({ stage, index })).sort((a, b) => a.stage.offset - b.stage.offset || a.index - b.index).map(item => item.stage);
}
// 캠페인의 차수(일정에서 뺀 것 포함). 저장된 값이 깨져 있으면 기본 네 차수.
export function campaignStages(campaign) {
  const saved = campaign?.settings?.stages;
  if (Array.isArray(saved) && saved.length) { try { return cleanStages(saved); } catch { /* 기본값 */ } }
  return DEFAULT_STAGES.map(stage => ({ ...stage }));
}
export const activeStages = campaign => campaignStages(campaign).filter(stage => !stage.removed_at);
// 새 회차로 이어받을 차수: 일정에서 뺀 차수와 직접 정한 날짜는 빼고 D-n·대상만.
export function inheritStages(stages) {
  if (!Array.isArray(stages) || !stages.length) return undefined;
  try { return cleanStages(stages).filter(stage => !stage.removed_at).map(({ removed_at, ...stage }) => ({ ...stage, date: '' })); } catch { return undefined; }
}
// 차수를 지울 때: 이미 메일을 보낸 차수는 기록을 남기려고 '일정에서 뺌(removed_at)'으로 남긴다. 안 보낸 차수는 그냥 지운다.
export function mergeRemovedStages(prev, next, sentStepIds, now = new Date().toISOString()) {
  const ids = new Set((next || []).map(stage => stage.id)), sent = new Set(sentStepIds || []);
  const kept = (prev || []).filter(stage => !ids.has(stage.id) && sent.has(stage.id)).map(stage => ({ ...stage, removed_at: stage.removed_at || now }));
  return [...(next || []), ...kept];
}
// 안내 차수(명단의 tier)로 고를 수 있는 값: 1차 ~ (차수 번호·대상 차수 중 가장 큰 값)
export function tierChoices(campaign) {
  const stages = activeStages(campaign);
  const top = Math.max(1, ...stages.map(stage => stage.upTo || 0), ...stages.map(stageNumber));
  return Array.from({ length: Math.min(MAX_TIER, top) }, (_, index) => index + 1);
}
// 새 차수 기본값: 번호는 지금까지 쓴 것(보낸 기록 포함) 다음, 보낼 날은 마지막 차수 3일 뒤(행사 전날까지), 대상은 그 번호 차수까지.
export function newStage(campaign, usedStepIds = []) {
  const stages = campaignStages(campaign);
  const used = [...stages.map(stage => stage.id), ...usedStepIds].map(id => Number(String(id).match(STAGE_ID)?.[1]) || 0);
  const id = Math.max(0, ...used) + 1;
  const active = stages.filter(stage => !stage.removed_at);
  const number = Math.max(0, ...active.map(stageNumber)) + 1;
  const last = active[active.length - 1];
  return { id: 'acvc_r' + id, label: `AC/VC ${number}차 모집`, offset: Math.min(-1, (last ? last.offset : -24) + 3), date: '', upTo: Math.min(MAX_TIER, number), resend: false };
}
// 확정 안내는 차수 순서 기준: 1차 확정은 앞쪽(2차까지) 모집 뒤, 2차 확정은 나머지 모집 뒤. 차수를 더하거나 지워도 같은 규칙.
function confirmSteps(recruit) {
  const ids = recruit.map(step => step.id), count = ids.length;
  const split = Math.min(2, Math.max(1, count - 1));
  const rest = ids.slice(split), numbers = recruit.slice(split).map(step => stageNumber(step) || '');
  const firstNo = stageNumber(recruit[split - 1]) || split;
  return [
    { ...STEPS.find(step => step.id === 'acvc_c1'), after: count ? [ids[split - 1]] : [], until: rest.length ? rest : undefined, target: `${firstNo}차 모집까지 확정한 분 먼저` },
    { ...STEPS.find(step => step.id === 'acvc_c2'), after: rest.length ? rest : count ? [ids[count - 1]] : [], target: rest.length ? `${numbers.join('·')}차 모집 뒤 확정한 분 · 정원 차면 바로` : '이후 확정한 분 · 정원 차면 바로' },
  ];
}
// 이 회차의 단계 목록. all: 일정에서 뺀 차수도(이름 표시·보낸 기록용).
export function campaignSteps(campaign, { all = false } = {}) {
  const stages = campaignStages(campaign);
  const active = stages.filter(stage => !stage.removed_at).map(stageStep);
  return [...(all ? stages.map(stageStep) : active), ...confirmSteps(active), ...STEPS.filter(step => step.audience === 'company')];
}
export const stepById = (id, campaign) => (campaign === undefined ? STEPS : campaignSteps(campaign, { all: true })).find(step => step.id === id) || null;
// 지금 보낼 수 있는 단계(일정에서 뺀 차수는 아님)
export const activeStepById = (id, campaign) => campaignSteps(campaign).find(step => step.id === id) || null;
// 없앤 단계(예전에 보낸 메일 기록에만 남아 있음)의 이름. 보낸 메일 목록 등에서만 쓴다.
const RETIRED_STEPS = { co_c1: '경영체 1차 확정 메일 (이전 단계)', co_each: '추가 경영체 확정 메일 (이전 단계)' };
export const stepLabel = (id, campaign) => { const step = stepById(id, campaign); return step ? step.label + (step.removed_at ? ' (일정에서 뺌)' : '') : RETIRED_STEPS[id] || (STAGE_ID.test(String(id)) ? `AC/VC 모집 (${String(id).replace('acvc_r', '')})` : String(id || '')); };
const recruitIds = campaign => campaignStages(campaign).map(stage => stage.id);
// 자동 발송을 켤 수 있는 단계: 모집 차수(확정 메일은 사람이 확인하고 보낸다). 기본 회차 기준 값.
export const AUTO_STEPS = DEFAULT_STAGES.map(stage => stage.id);
const INVESTOR_CONFIRM = ['acvc_c1', 'acvc_c2'];
const COMPANY_RETIRED = Object.keys(RETIRED_STEPS);

export const PARTICIPANT_STATUS = { applied: '참여 회신', confirmed: '확정', declined: '불참' };

export const TOKENS = ['받는분', '기관', '경영체명', '회차', '사업연도', '행사명', '공식행사명', '일시', '날짜', '행사일', '월일', '월일점', '시간', '장소', '행사장', '행사장주소', '회신기한', '내용', '분야', '수당', '수당금액', '선정인원', '보내는사람', '보내는사람이름', '서명', '행사월일', '자료기한', '발표시간', '교육일', '교육시간', '참여경영체수', '줌링크', '회의ID', '줌암호', '회신메일', '최대참석인원', '요일', '이미지', '응답버튼'];

export const DEFAULT_SIGNATURE = '(주)인트윈 {{보내는사람}}\nwww.intw.co.kr\n서울시 영등포구 당산로41길 11 E동 1002호 | T. 02-6954-5988';

export const DEFAULT_TEMPLATES = {
  // 인트윈이 실제로 보내던 문안(2026 정기 10차 기준)을 그대로 옮기고, 회차마다 바뀌는 곳만 {{칸}}으로 비웠다.
  acvc_recruit: {
    subject: '[인트윈] 농금원_{{월일}}_{{행사명}} 심사(AC/VC) 참석 가능여부 요청의 건 (회신요청, ~{{회신기한}} 까지)',
    body: `안녕하세요,
(주)인트윈의 {{보내는사람}}입니다.

농업정책보험금융원 주관으로 {{일시}} <{{행사명}} 개최> 예정에 있습니다.

심사로 가능하신 분들은 {{회신기한}}까지 회신 부탁드리며, 참여 확정된 {{선정인원}}인에게는 확정 메일을 따로 보내드릴 예정이오니 참고 부탁드립니다.

{{응답버튼}}

* 참여 운용사의 중복을 피하기 위해, 특별한 이슈가 없을 경우 각 운용사별 1인만 선정되는 점 양해 부탁드립니다.

* 또한, 참여가 어려우셔도 주변 선·후임 심사역님 참석도 가능하오니 많은 관심부탁드립니다.

_________________________________________

[{{행사명}} 개요]

- 일시 : {{날짜}}
- 시간 : {{시간}} (예정, 변경 시 사전 안내)
- 장소 : {{장소}}
- 내용 : {{내용}}
- 분야 : {{분야}}
- 수당 : {{수당}}

_________________________________________

{{이미지}}

참여 가능하신 분들은 회신 부탁드리며,
그 외 궁금한 사항은 편하게 문의주세요!

감사합니다.

{{서명}}`,
  },
  acvc_confirm: {
    subject: '[인트윈] {{월일점}} 농업정책보험금융원 {{행사명}} 개최 행사 AC/VC 확정 안내의 건',
    body: `안녕하세요.
농업정책보험금융원(이하 농금원) {{사업연도}} 투자 전 지원사업 수행 운영사
(주)인트윈의 {{보내는사람}}입니다.

농금원에서 주최하는 {{사업연도}} 투자 전 지원사업_정기 {{회차}}차 사업설명회(IR) 행사
AC·VC 참석 확정 안내 메일 공유드리며 참석에 응해주셔서 진심으로 감사드립니다.

{{이미지}}

[IR 참여 투자사(AC·VC) 참석 확정 안내 메일]
행사명 : {{공식행사명}}
일시 : {{행사일}}
시간 : {{시간}}
장소 : {{행사장}}
         {{행사장주소}}
테마 : {{분야}}
내용 : 사업설명회(IR) 행사 참여, 검토의견서 작성, 네트워킹 진행
수당 : {{수당금액}} (8.8% 포함, 기타소득 공제 후 지급)
         - 참여 수당(지불조서) 전자결재 서명으로 전달 예정
         - 수당 지급은 익월 10일에 지급  (*변동시 사전 안내)

첨부자료 : (농식품 투자정보 플랫폼) ASSIST 플랫폼 IR 검토의견서 작성 매뉴얼 (숙지 必)
*원활한 행사 진행을 위해 IR 검토의견서 작성 숙지 부탁드립니다.

PS. 추후, IR자료도 미리 받아보실 수 있도록 전달 드리겠습니다. 추가로 연락처도 남겨주시면 감사하겠습니다!

감사합니다.

{{보내는사람이름}} 드림.

{{서명}}`,
  },
  // 경영체 행사 안내 메일: 인트윈이 실제로 보낸 경영체 안내 메일(2026 정기 11차) 구조 그대로.
  // 회차마다 바뀌는 값(날짜·시간·장소·줌·회신 주소·보내는 사람)만 {{ }} 칸('행사 정보·서명' 탭)으로 비웠다.
  co_notice: {
    subject: '[인트윈] (농업정책보험금융원) {{사업연도}} 정기 {{회차}}차 사업설명회(IR) ({{행사월일}}) 참여 확정 안내',
    body: `안녕하세요. 대표님
농업정책보험금융원(이하 농금원) {{사업연도}} 투자 전 지원사업
수행 운영 담당자 인트윈 {{보내는사람}}입니다.

농금원에서 주관하는 <{{사업연도}} {{공식행사명}}> 안내드립니다.

(첨부파일: 농업정책보험금융원_{{사업연도}} 투자 전 지원사업 (어시스트 가입 및 사업설명회) 가이드 파일 참고)

★★ IR 최종 발표 자료는 {{자료기한}} 까지 회신必 부탁드립니다. ★★
회신 메일 : {{회신메일}}


1. [사업설명회(IR) 참여 경영체 안내 메일]

행사명 : {{사업연도}} {{공식행사명}}
일시 : {{행사일}}
시간 : {{시간}} (행사 당일)
장소 : {{행사장}}
         {{행사장주소}}
발표시간 : {{발표시간}}
              (10분 IR 진행으로 약 20~25P 내외의 IR자료를 준비해 주시면됩니다.  *페이지 수 제한은 없지만 빠르게 넘겨야 할 수도 있습니다!)

PS. 검토의견서 경우 실제 AC/VC 분들께서 작성하는 양식으로 IR 발표 진행시 해당 내용(MARKET, PRODUCT, COMPANY)
       중심으로 보시기때문에 '가이드 자료 검토의견서(예시)' 부분 참고 (가이드 자료 31P)


2. [사업설명회(IR) 참여 경영체 사전 안내 줌(ZOOM) 교육]

행사명 : {{사업연도}} {{공식행사명}} 가이드 교육
안내교육 : {{교육일}} ({{행사월일}}일 IR 본행사 진행 전 사전교육)
시간 : {{교육시간}} (약 1시간 이내)
대상 : IR 참여 경영체 {{참여경영체수}}개 社
내용 : 현장 IR 진행시 관련 사항 및 안내 교육
          사전 가이드 교육에 참여가 어려우신 대표님은 행사 당일 같이 참석하시는 분으로 대리 참석도 가능

줌 링크 : {{줌링크}}
회의 ID : {{회의ID}}
암호 : {{줌암호}}


3. [{{행사월일}}일 ({{요일}}) {{사업연도}} {{공식행사명}} 참석 인원]  (회신 필수)

3-1. 참석인원 :  ㅇㅇ명 (1명 ~ {{최대참석인원}}명)
    **참석 인원은 최대 {{최대참석인원}}명**
3-2. 발표자 : 대표자 ㅇㅇㅇ
    (다른 분이 발표 시 성함과 직함 작성 부탁드립니다.)
3-3. 참석자 성함 : 대표자 : ㅇㅇㅇ,  이사: ㅇㅇㅇ  등
3-4. 차량여부 : O/X , (차량번호:                     )
    (*농금원에서 최대 6시간 지원, 중복 등록이 어려워 {{행사장}} 건물 내에 다른 장소(카페, 식당 등)에서 1~2시간 등록 시 추가 중복 등록 불가X)


4. [{{행사월일}} ({{요일}})_{{사업연도}} {{공식행사명}} 식순]

식순과 오시는 길(안내 지도) 이미지를 함께 보내드립니다. (아래 이미지 / 첨부파일 참고)

{{이미지}}


5. [행사 당일 특이사항]

5-1. 발표 경영체분들은 IR 발표 시작 최소 30분 전까지 여유있게 도착하여 전시 공간 세팅 후 발표자 분들은 대기실에서 대기
   (대기실 공간이 협소하여, 동행하시는 일행은 전시 부스에서 상주)

   EX) 1부 첫번째 경영체의 경우, 1시까지 도착하여, 세팅 준비, 대기 후 IR 발표 진행
        1부 마지막 경영체의 경우, 2시까지 도착하여, 세팅 준비, 대기 후 IR 발표 진행
         (1부 마지막 경영체 IR 발표 종료 후 AC/VC 네트워킹 진행(약 15분~20분) 후 종료, 1부 IR 경영체 전체 종료 및 퇴장)

        2부 첫번째~두번째 경영체의 경우, 1부 IR 및 네트워킹 진행중으로 대기실에서 대기
         2부 첫번째~두번째 경영체는 (1부 네트워킹 진행으로) -> 우선 IR 발표 진행 -> IR 발표 후 전시 세팅
        2부 마지막 IR 발표 후 AC/VC 네트워킹 진행 후 폐회(내부 AC/VC) 후 2부 네트워킹 진행

5-2. AC/VC 네트워킹 전시에 필요한 제품, 홍보물, 팜플렛, 브로슈어 등 세팅 가능
   (단, 대형X 배너 불가(공간 협소), 전시 테이블 위에 올릴 수 있는 수준까지는 가능)

*추가적으로 궁금하신 사항은 편하게 연락주세요.

감사합니다.

{{보내는사람이름}} 드림.

{{서명}}`,
  },
};

export const eventDate = event => (event?.starts_at ? koreaDate(new Date(event.starts_at)) : '');
// 보낼 날: 단계에 따로 정한 날(설정의 dateSetting 칸, 예: 경영체 행사 안내 notice_date)이 있으면 그날, 없으면 행사일 + offset.
export const stepDate = (step, event, settings = null) => {
  if (step?.offset == null) return '';
  if (isoDate(step.date)) return step.date;
  if (!eventDate(event)) return '';
  const own = step.dateSetting ? settings?.[step.dateSetting] : '';
  return isoDate(own) ? own : addDays(eventDate(event), step.offset);
};
// 기본 보낼 날(D-n)과의 차이를 'D-10'처럼. 직접 정한 날이면 그 날 기준으로 계산한다.
export const stepDday = (step, event, settings = null) => {
  const send = stepDate(step, event, settings), date = eventDate(event);
  return send && date ? 'D' + Math.round((Date.parse(send) - Date.parse(date)) / DAY) : '';
};

export function defaultSettings(event) {
  const date = eventDate(event);
  const year = date ? date.slice(0, 4) : '';
  const round = event?.round_number;
  return {
    title: `${year ? year + '년 ' : ''}정기 ${round ? round + '차 ' : ''}사업설명회(IR)`,
    official_title: `농림수산식품경영체 정기 ${round ? round + '차 ' : ''}사업설명회(IR)`,
    time: '13:30~17:00',
    place: '농업정책보험금융원 1층 대회의실 (여의공원로 101 CCMM 빌딩 1층 가온누리 인베지움)',
    venue: '가온누리 인베지움 서울센터',
    address: '서울시 영등포구 여의공원로 101, 1층 (가온누리 인베지움, CCMM 빌딩)',
    fee_amount: '20만원',
    content: 'IR 행사 참여, 검토의견서 작성, 네트워킹 등',
    field: '농식품 일반',
    fee: '20만원 (8.8% 기타소득 공제 후 익월 10일 지급)',
    reply_by: date ? addDays(date, -8) : '',
    // 경영체 확정 메일
    deck_due: date ? addDays(date, -6) : '',
    talk_time: '10분 발표 & 5분 질의응답',
    edu_date: date ? addDays(date, -2) : '',
    edu_time: '15:00 ~ 16:00',
    company_count: '10',
    max_attendees: '2',
    // 경영체 행사 안내 메일 보낼 날: 비워 두면 행사 10일 전(D-10)
    notice_date: '',
    zoom_link: '',
    zoom_id: '',
    zoom_pw: '',
    quota: 10,
    sender: '',
    reply_to: '',
    signature: DEFAULT_SIGNATURE,
  };
}
export const campaignSettings = (campaign, event) => ({ ...defaultSettings(event), ...(campaign?.settings || {}) });

// 단계 문안: 캠페인에 저장한 것이 있으면 그것, 없으면 기본 문안.
// 문안 구조를 바꾼 단계(templateVersion)는 같은 버전으로 저장한 문안만 쓴다: 예전 문안이 새 회차로 이어져 와도 새 기본 문안이 나온다.
export function stepTemplate(campaign, step) {
  // 새로 더한 모집 차수: 저장한 문안이 없으면 다른 모집 차수에 저장해 둔 문안(제목·본문)을 쓴다.
  const sibling = step.kind === 'recruit' && !campaign?.templates?.[step.id] ? campaignStages(campaign).map(stage => campaign?.templates?.[stage.id]).filter(item => item?.subject && item?.body).pop() : null;
  const stored = campaign?.templates?.[step.id] || (sibling ? { subject: sibling.subject, body: sibling.body } : {});
  const saved = step.templateVersion && stored.v !== step.templateVersion ? { attachments: stored.attachments } : stored;
  const base = DEFAULT_TEMPLATES[step.template];
  return {
    subject: typeof saved.subject === 'string' && saved.subject ? saved.subject : base.subject,
    body: typeof saved.body === 'string' && saved.body ? saved.body : base.body,
    attachments: Array.isArray(saved.attachments) ? saved.attachments : [],
  };
}

const monthDay = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
export function templateVars({ event, settings, recipient, senderName }) {
  const date = eventDate(event);
  const s = settings || defaultSettings(event);
  const sender = String(s.sender || senderName || '').trim();
  const vars = {
    회차: event?.round_number ? String(event.round_number) : '',
    행사명: s.title || '',
    일시: date ? `${monthDay(date)}일 (${weekday(date)}) ${String(s.time || '').replace('~', ' ~ ')}`.trim() : '',
    날짜: date ? `${date.slice(0, 4)}. ${Number(date.slice(5, 7))}. ${Number(date.slice(8, 10))}.(${weekday(date)})` : '',
    시간: s.time || '',
    장소: s.place || '',
    회신기한: s.reply_by ? `${monthDay(s.reply_by)}(${weekday(s.reply_by)})` : '',
    내용: s.content || '',
    분야: s.field || '',
    수당: s.fee || '',
    선정인원: s.quota ? String(s.quota) : '',
    보내는사람: sender,
    // '최가은 매니저' → '최가은' (확정 메일 끝 '최가은 드림.')
    보내는사람이름: sender.split(/\s+/).length > 1 ? sender.split(/\s+/).slice(0, -1).join(' ') : sender,
    사업연도: date ? date.slice(0, 4) : '',
    공식행사명: s.official_title || '',
    행사일: date ? `${date.slice(0, 4)}.${date.slice(5, 7)}.${date.slice(8, 10)} (${weekday(date)})` : '',
    월일: date ? `${monthDay(date)} (${weekday(date)})` : '',
    월일점: date ? `${Number(date.slice(5, 7))}.${Number(date.slice(8, 10))} (${weekday(date)})` : '',
    행사장: s.venue || '',
    행사장주소: s.address || '',
    수당금액: s.fee_amount || '',
    받는분: recipient?.greeting || '',
    기관: recipient?.org || '',
    경영체명: recipient?.kind === 'company' ? recipient.name || '' : '',
    행사월일: date ? monthDay(date) : '',
    요일: date ? weekday(date) : '',
    자료기한: s.deck_due ? `${monthDay(s.deck_due)}일 (${weekday(s.deck_due)})` : '',
    발표시간: s.talk_time || '',
    교육일: s.edu_date ? `${s.edu_date.slice(0, 4)}.${s.edu_date.slice(5, 7)}.${s.edu_date.slice(8, 10)} (${weekday(s.edu_date)})` : '',
    교육시간: s.edu_time || '',
    참여경영체수: s.company_count ? String(s.company_count) : '',
    줌링크: s.zoom_link || '',
    회의ID: s.zoom_id || '',
    줌암호: s.zoom_pw || '',
    // 회차별 회신 주소 → 없으면 사이트 공통 회신 주소
    회신메일: s.reply_to || s.site_reply_to || '',
    최대참석인원: s.max_attendees ? String(s.max_attendees) : '',
  };
  vars.서명 = fillTokens(s.signature ?? DEFAULT_SIGNATURE, vars);
  // 응답 버튼은 보낼 때 서버가 받는 분마다 다른 링크로 바꾼다(미리보기에서는 모양만).
  vars.응답버튼 = '{{응답버튼}}';
  return vars;
}

// {{이미지}}는 남겨 둔다(HTML로 바꿀 때 본문 이미지 자리).
// mark: 미리보기용. 비어 있는 칸을 '[미입력: 줌링크]'처럼 눈에 띄게 남긴다(보내기는 빈칸이 있으면 막힌다).
const SPECIAL = ['이미지', '응답버튼'];
// tag: 미리보기용. 채운 값을 표시 문자(TAG_OPEN 칸 TAG_MID 값 TAG_CLOSE)로 감싸 어느 칸에서 왔는지 알 수 있게 한다(splitTagged로 나눔).
export const TAG_OPEN = '\uE000', TAG_MID = '\uE001', TAG_CLOSE = '\uE002';
export function fillTokens(text, vars, { mark = false, tag = false } = {}) {
  return String(text || '').replace(/\{\{\s*([가-힣a-zA-Z]+)\s*\}\}/g, (all, key) => {
    if (key === '이미지') return all;
    const value = key in vars ? vars[key] : undefined;
    const wrap = out => (tag && !SPECIAL.includes(key) ? TAG_OPEN + key + TAG_MID + out + TAG_CLOSE : out);
    if (mark && !SPECIAL.includes(key) && !String(value ?? '').trim()) return wrap(`[미입력: ${key}]`);
    return value === undefined ? all : wrap(value);
  });
}
// 감싼 글을 [{ text, token }] 조각으로(token이 없으면 문안 그대로인 부분).
export function splitTagged(text) {
  const out = [], re = /\uE000([^\uE001]*)\uE001([^\uE002]*)\uE002/g;
  let at = 0;
  for (const m of String(text || '').matchAll(re)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: m[2], token: m[1] });
    at = m.index + m[0].length;
  }
  if (at < String(text || '').length) out.push({ text: String(text).slice(at) });
  return out;
}
export function missingTokens(text, vars) {
  const out = new Set();
  for (const [, key] of String(text || '').matchAll(/\{\{\s*([가-힣a-zA-Z]+)\s*\}\}/g)) {
    if (SPECIAL.includes(key)) continue;
    if (!(key in vars) || !String(vars[key] ?? '').trim()) out.add(key);
  }
  return [...out];
}

export function renderMail(template, vars, options = {}) {
  return { subject: fillTokens(template.subject, vars, options).replace(/\s+/g, ' ').trim(), body: fillTokens(template.body, vars, options).trim() };
}

// ── 메일 쓰기 창의 '이 메일에 들어가는 값' 패널 ──
// 칸 종류: event = 회차 행사 정보(캠페인 설정, 창에서 바로 고침) · calendar = IR 캘린더의 행사 일정에서 옴(읽기 전용)
//          recipient = 받는 분마다 자동 · auto = 보낼 때 자동(응답 버튼·본문 이미지) · unknown = 모르는 칸(채울 수 없음)
// field: 고칠 설정 칸(campaignPayload가 받는 키)과 입력 모양.
export const TOKEN_FIELDS = {
  행사명: { key: 'title', label: '행사명' },
  공식행사명: { key: 'official_title', label: '공식 행사명' },
  시간: { key: 'time', label: '시간', placeholder: '13:30~17:00' },
  일시: { key: 'time', label: '시간', placeholder: '13:30~17:00', note: '날짜는 IR 캘린더의 IR 발표 일정에서 와요. 여기서는 시간만 고쳐요.' },
  장소: { key: 'place', label: '장소' },
  행사장: { key: 'venue', label: '행사장' },
  행사장주소: { key: 'address', label: '행사장 주소' },
  회신기한: { key: 'reply_by', label: '회신 기한', input: 'date' },
  내용: { key: 'content', label: '내용' },
  분야: { key: 'field', label: '분야' },
  수당: { key: 'fee', label: '수당' },
  수당금액: { key: 'fee_amount', label: '수당 금액', placeholder: '20만원' },
  선정인원: { key: 'quota', label: '선정 인원', input: 'number', min: 1, max: 100 },
  보내는사람: { key: 'sender', label: '보내는 사람', placeholder: '홍길동 매니저' },
  보내는사람이름: { key: 'sender', label: '보내는 사람', placeholder: '홍길동 매니저', note: "'홍길동 매니저'면 이름 '홍길동'만 들어가요." },
  서명: { key: 'signature', label: '서명', input: 'textarea' },
  자료기한: { key: 'deck_due', label: 'IR 자료 회신 기한', input: 'date' },
  발표시간: { key: 'talk_time', label: '발표시간', placeholder: '10분 발표 & 5분 질의응답' },
  교육일: { key: 'edu_date', label: '사전 줌 교육 날짜', input: 'date' },
  교육시간: { key: 'edu_time', label: '교육 시간', placeholder: '15:00 ~ 16:00' },
  참여경영체수: { key: 'company_count', label: '참여 경영체 수', input: 'number', min: 1, max: 999 },
  줌링크: { key: 'zoom_link', label: '줌 링크', input: 'url', placeholder: 'https://zoom.us/j/…' },
  회의ID: { key: 'zoom_id', label: '회의 ID', placeholder: '000 000 0000' },
  줌암호: { key: 'zoom_pw', label: '줌 암호' },
  회신메일: { key: 'reply_to', label: '회신 받을 주소', input: 'email', note: '비우면 사이트 공통 회신 주소가 들어가요.' },
  최대참석인원: { key: 'max_attendees', label: '최대 참석 인원', input: 'number', min: 1, max: 99 },
};
const CALENDAR_TOKENS = ['회차', '사업연도', '날짜', '행사일', '월일', '월일점', '행사월일', '요일'];
const RECIPIENT_TOKENS = ['받는분', '기관', '경영체명'];
const AUTO_TOKENS = ['응답버튼', '이미지'];
export const TOKEN_KIND_LABEL = { event: '행사 정보', calendar: 'IR 캘린더에서', recipient: '받는 분마다 자동', auto: '자동', unknown: '알 수 없는 칸' };

// 제목·본문에 실제로 쓰인 칸(나온 순서대로, 한 번씩).
export function usedTokens(subject, body) {
  const out = [];
  for (const [, key] of `${subject || ''}\n${body || ''}`.matchAll(/\{\{\s*([가-힣a-zA-Z]+)\s*\}\}/g)) if (!out.includes(key)) out.push(key);
  return out;
}
export function tokenKind(token) {
  if (TOKEN_FIELDS[token]) return 'event';
  if (CALENDAR_TOKENS.includes(token)) return 'calendar';
  if (RECIPIENT_TOKENS.includes(token)) return 'recipient';
  if (AUTO_TOKENS.includes(token)) return 'auto';
  return 'unknown';
}
// 패널 줄: 같은 설정 칸을 쓰는 칸(시간·일시, 보내는사람·보내는사람이름)은 한 줄로 묶는다.
export function tokenPanel({ subject, body, vars }) {
  const missing = new Set(missingTokens(`${subject || ''}\n${body || ''}`, vars || {}));
  const rows = [], byKey = {};
  for (const token of usedTokens(subject, body)) {
    const kind = tokenKind(token), field = TOKEN_FIELDS[token] || null;
    const item = { token, value: token === '응답버튼' || token === '이미지' ? '' : String(vars?.[token] ?? ''), empty: missing.has(token) };
    if (field && byKey[field.key]) { byKey[field.key].tokens.push(item); byKey[field.key].empty ||= item.empty; continue; }
    const row = { id: field ? field.key : token, kind, field, tokens: [item], empty: item.empty };
    if (field) byKey[field.key] = row;
    rows.push(row);
  }
  return { rows, emptyCount: missing.size, missing: [...missing] };
}
// 창에서 고친 한 칸을 저장할 모양으로(행사 정보 탭과 같은 검사: campaignPayload).
export function tokenSettingPatch(key, value) {
  return campaignPayload({ settings: { [key]: value } }).settings || {};
}

const esc = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const IMAGE_LINE = /^[ \t]*\{\{\s*이미지\s*\}\}[ \t]*$/m;
const RESPONSE_LINE = /^[ \t]*\{\{\s*응답버튼\s*\}\}[ \t]*$/;
export const RESPONSE_TOKEN = /\{\{\s*응답버튼\s*\}\}/g;
// 메일 속 응답 버튼(받는 분마다 다른 링크). 링크가 없으면(미리보기) 모양만 보인다.
export function responseButtons(url) {
  const href = answer => (url ? esc(url + '?a=' + answer) : '#');
  const button = (answer, label, bg) => `<a href="${href(answer)}" style="display:inline-block;padding:11px 22px;margin:0 8px 8px 0;border-radius:8px;background:${bg};color:#fff;text-decoration:none;font-weight:700">${label}</a>`;
  return `<div style="margin:16px 0;padding:14px 16px;border:1px solid #d7e3dd;border-radius:10px;background:#f6faf8"><div style="margin-bottom:10px;font-weight:700">아래 버튼으로 바로 응답해 주세요</div>${button('yes', '참석 가능', '#0a7a5a')}${button('proxy', '대리 참석', '#2f6f8f')}${button('no', '참석 어려움', '#7a8580')}<div style="font-size:12px;color:#667">버튼을 누르면 응답 화면이 열려요(1분이면 끝나요). 대리 참석은 다른 심사역님을 대신 보내실 때 눌러 주세요.</div></div>`;
}

// 메일 본문(텍스트) → HTML. {{이미지}} 줄에 본문 이미지(cid)를 넣는다. 자리가 없으면 맨 끝에 넣는다.
export function mailHtml(body, inlineIds = [], responseUrl = undefined) {
  const images = inlineIds.map(id => `<img src="cid:${esc(id)}" alt="" style="display:block;max-width:600px;width:100%;height:auto;margin:12px 0">`).join('');
  const lines = String(body || '').split('\n');
  let placed = false, buttons = false;
  const html = lines.map(line => {
    if (RESPONSE_LINE.test(line)) { if (responseUrl === null) return ''; buttons = true; return responseButtons(responseUrl); }
    if (IMAGE_LINE.test(line)) { const out = placed ? '' : images; placed = true; return out; }
    const safe = esc(line);
    const linked = safe.replace(/https?:\/\/[^\s<]+/g, url => `<a href="${url}">${url}</a>`);
    // 머리글 줄('[행사 안내]', '1. [ … ]', '★★ … ★★')은 굵게, 주소는 누를 수 있게
    return /^\s*(\d+\.\s*)?\[[^\]]+\]\s*(\([^)]*\))?\s*$|^\s*★/.test(line) ? `<b>${linked}</b><br>` : `${linked}<br>`;
  }).join('\n');
  // 응답 링크가 있는데 문안에 {{응답버튼}} 자리가 없으면 맨 끝에 넣는다.
  const tail = responseUrl && !buttons ? responseButtons(responseUrl) : '';
  return `<div style="font-family:'Malgun Gothic','Apple SD Gothic Neo',sans-serif;font-size:14px;line-height:1.7;color:#222">${html}${placed ? '' : images}${tail}</div>`;
}
export function mailText(body, responseUrl = null) {
  const links = responseUrl ? `[바로 응답하기]\n참석 가능: ${responseUrl}?a=yes\n대리 참석: ${responseUrl}?a=proxy\n참석 어려움: ${responseUrl}?a=no` : '';
  let used = false;
  const text = String(body || '').split('\n').filter(line => !IMAGE_LINE.test(line)).map(line => (RESPONSE_LINE.test(line) ? ((used = true), links) : line)).join('\n');
  return ((used || !links ? text : text + '\n\n' + links)).replace(/\n{3,}/g, '\n\n').trim();
}

const emailOk = value => /^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$/.test(String(value || '').trim());
export const companyEmail = company => [company?.contact_email, company?.representative_email].map(value => String(value || '').trim()).find(emailOk) || '';
// 이번 회차 IR 발표에 선정된 경영체: IR 회차가 이 회차이고 포기가 아닌 곳, 한 곳에 한 번만.
export const DROPPED_STATUS = ['포기'];
export function roundCompanies(companies, event) {
  const round = Number(event?.round_number);
  if (!round) return [];
  const seen = new Set();
  return (companies || []).filter(company => {
    if (!company || Number(company.ir_round) !== round || DROPPED_STATUS.includes(company.status) || seen.has(company.id)) return false;
    seen.add(company.id);
    return true;
  });
}

function sentBy(messages) {
  const map = new Map();
  for (const message of messages || []) {
    if (message.status !== 'sent') continue;
    const key = message.contact_id ? 'contact:' + message.contact_id : message.company_id ? 'company:' + message.company_id : '';
    if (!key) continue;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(message.step);
  }
  return map;
}
const stepSent = (messages, ids) => (messages || []).some(message => message.status === 'sent' && ids.includes(message.step));
// 앞 단계를 시스템으로 보냈거나, 밖에서 보내고 '완료'로 표시했으면 지난 것으로 본다.
const stepPassed = (ctx, ids) => stepSent(ctx.messages, ids) || ids.some(id => ctx.campaign?.done?.[id]);

// 이 단계의 받는 사람 후보(전체)와 기본 선택. 담당자가 체크를 바꿀 수 있다.
// 같은 운용사 비교용: 'BNK(비엔케이)벤처투자' → 비엔케이벤처투자, '로이투자파트너스(구.㈜세종벤처파트너스)' → 로이투자파트너스,
// '(주)·㈜·주식회사·유한회사·(유)·(공동업무집행조합원)' 같은 괄호 설명과 띄어쓰기는 뺀다. DB의 private.norm_org와 같은 규칙.
export const normOrg = value => String(value || '').replace(/[A-Za-z]+\(([가-힣]+)\)/g, '$1').replace(/\([^)]*\)|㈜|주식회사|유한회사|\s+/g, '').toLowerCase();
// 이번 회차 모집 상태: 확정 인원, 정원(기본 10), 확정·회신이 나온 운용사.
export function recruitState({ contacts = [], participants = [], quota = 10 }) {
  const byId = new Map((contacts || []).map(item => [item.id, item]));
  const confirmedOrgs = new Set(), repliedOrgs = new Set();
  let confirmed = 0, applied = 0;
  for (const item of participants || []) {
    const org = normOrg(byId.get(item.contact_id)?.org);
    if (item.status === 'confirmed') { confirmed++; if (org) confirmedOrgs.add(org); }
    if (item.status === 'applied') { applied++; if (org) repliedOrgs.add(org); }
  }
  const limit = Math.max(1, Number(quota) || 10);
  return { confirmed, applied, quota: limit, full: confirmed >= limit, confirmedOrgs, repliedOrgs };
}
export function recipientsFor(step, { event, campaign, contacts = [], participants = [], messages = [], companies = [] }) {
  const quota = campaign?.settings?.quota || 10;
  const sent = sentBy(messages);
  const status = new Map((participants || []).map(item => [item.contact_id, item.status]));
  const parts = new Map((participants || []).map(item => [item.contact_id, item]));
  const year = Number(eventDate(event).slice(0, 4)) || new Date().getFullYear();
  const recruit = recruitIds(campaign), names = new Map(campaignSteps(campaign, { all: true }).map(item => [item.id, item.label]));
  if (step.audience === 'investor') {
    // 운용사별 1인: 이미 확정(또는 참여 회신)된 분이 있는 운용사는 다음 차수 모집에서 뺀다. 정원이 차면 모집은 멈춘다.
    const { confirmedOrgs, repliedOrgs, full } = recruitState({ contacts, participants, quota });
    return (contacts || []).filter(contact => contact.active !== false).map(contact => {
      const key = 'contact:' + contact.id, got = sent.get(key) || new Set(), state = status.get(contact.id) || '';
      const invited = recruit.some(id => got.has(id)), confirmMailed = INVESTOR_CONFIRM.some(id => got.has(id));
      let rule = false;
      const orgKey = normOrg(contact.org);
      const orgTaken = !state && orgKey && (confirmedOrgs.has(orgKey) || repliedOrgs.has(orgKey));
      // 명단에 '몇 차 안내 대상'(tier)이 있으면 그대로 따른다. 없으면 1차 대상까지는 최근 참여, 2차까지는 최근 1년 참여, 3차부터는 모두.
      const tier = Number(contact.tier) || 0;
      const fits = upTo => (!upTo ? true : tier ? tier <= upTo : upTo === 1 ? !!contact.recent_participant : upTo === 2 ? Number(contact.last_year) >= year - 1 : true);
      // 모집 차수: 대상 차수(upTo)까지인 분 중 아직 안 받은 분(resend면 받았어도 미회신이면 다시). upTo 0 = 명단 전체.
      if (step.kind === 'recruit') rule = fits(step.upTo) && (step.resend || !invited) && !state;
      else if (step.kind === 'confirm') rule = state === 'confirmed' && !confirmMailed;
      if (step.kind === 'recruit' && (orgTaken || full)) rule = false;
      // 확정 메일은 응답 화면에 적은 주소로. 실제 참석자(대리 참석)가 따로 있으면 그분께 보내고 받은 분은 참조(CC).
      const part = parts.get(contact.id);
      const attendee = attendeeOf(part, contact), reported = reportedOf(part);
      const target = step.kind === 'confirm' ? confirmRecipient(contact, part) : null;
      const proxy = !!(target?.toAttendee && attendee);
      const email = String(target?.to || contact.email || '').trim();
      const cc = target?.cc || '';
      const badges = [
        ...(tier ? [tier + '차 대상'] : []),
        ...(attendee ? ['실참여자 다름: ' + (attendee.name || '')] : []),
        ...(reported ? ['정보 수정 요청'] : []),
        ...recruit.filter(id => got.has(id)).map(id => String(names.get(id) || id).replace('AC/VC ', '') + ' 받음'),
        ...(state ? [PARTICIPANT_STATUS[state]] : []),
        ...(orgTaken ? [confirmedOrgs.has(orgKey) ? '같은 운용사 선정됨' : '같은 운용사 회신 있음'] : []),
        ...(confirmMailed ? ['확정 메일 보냄'] : []),
        ...(!emailOk(email) ? ['이메일 없음'] : []),
      ];
      const greeting = proxy ? `${attendee.name}${attendee.title ? ' ' + attendee.title : ''}님` : `${contact.name || ''}${contact.title ? ' ' + contact.title : ''}님`.trim();
      return { key, kind: 'investor', id: contact.id, name: proxy ? `${attendee.name} (${contact.name} 대리)` : contact.name || '', org: (proxy && attendee.org) || contact.org || '', email, cc, toAttendee: proxy, attendee, recipientName: contact.name || '', reported: !!reported, greeting, state, badges, selected: rule && emailOk(email), sentThisStep: got.has(step.id) };
    }).sort((a, b) => Number(b.selected) - Number(a.selected) || (a.org || '').localeCompare(b.org || '', 'ko') || a.name.localeCompare(b.name, 'ko'));
  }
  return roundCompanies(companies, event).map(company => {
    const key = 'company:' + company.id, got = sent.get(key) || new Set();
    const rule = !got.has(step.id);
    const email = companyEmail(company);
    const who = String(company.contact_name || company.representative_name || '').trim();
    const badges = [...(COMPANY_RETIRED.some(id => got.has(id)) ? ['이전 확정 메일 받음'] : []), ...(got.has('co_all') ? ['행사 안내 메일 보냄'] : []), ...(!email ? ['이메일 없음'] : [])];
    return { key, kind: 'company', id: company.id, name: company.business_name || '', org: '', email, greeting: who ? who + '님' : '담당자님', state: '', badges, selected: rule && !!email, sentThisStep: got.has(step.id) };
  }).sort((a, b) => Number(b.selected) - Number(a.selected) || a.name.localeCompare(b.name, 'ko'));
}

// 단계 상태: upcoming(예정) today(오늘) overdue(지남·미발송) done(보냄/완료 표시) waiting(앞 단계 전) action(보낼 사람 있음) clear(지금은 없음) closed(다음 단계로 넘어감) ended(행사 끝)
export function stepState(step, ctx, today = koreaDate()) {
  const { event, campaign, messages = [] } = ctx;
  const date = eventDate(event);
  const sentCount = (messages || []).filter(message => message.step === step.id && message.status === 'sent').length;
  const marked = campaign?.done?.[step.id] || null;
  const pending = recipientsFor(step, ctx).filter(item => item.selected).length;
  const base = { step, sentCount, pending, marked, date: stepDate(step, event, campaign?.settings) };
  if (date && today > date) return { ...base, status: sentCount || marked ? 'done' : 'ended' };
  const recruit = step.audience === 'investor' ? recruitState({ contacts: ctx.contacts, participants: ctx.participants, quota: campaign?.settings?.quota }) : null;
  // 정원이 다 차면: 남은 모집은 '정원 참'으로 멈추고, 확정 메일은 보낼 사람이 있으면 바로 할 일로 띄운다.
  if (recruit?.full && step.kind === 'recruit' && !sentCount && !marked) return { ...base, status: 'full' };
  if (recruit?.full && step.kind === 'confirm' && pending) return { ...base, status: 'action', full: true };
  if (step.offset != null) {
    if (sentCount || marked) return { ...base, status: 'done' };
    if (!base.date) return { ...base, status: 'upcoming' };
    const gap = dayGap(base.date, today);
    return { ...base, days: gap, status: gap > 0 ? 'upcoming' : gap === 0 ? 'today' : 'overdue' };
  }
  if (marked) return { ...base, status: 'done' };
  if (!stepPassed(ctx, step.after)) return { ...base, status: 'waiting' };
  if (step.until && stepPassed(ctx, step.until)) return { ...base, status: 'closed' };
  return { ...base, status: pending ? 'action' : 'clear' };
}

export const DUE = ['today', 'overdue', 'action'];
// 알림: 오늘 보낼 단계, 지났는데 안 보낸 단계, 회신이 와서 확정 메일을 보낼 사람이 있는 단계.
export function outreachReminders(items, today = koreaDate()) {
  const out = [];
  for (const ctx of items || []) {
    const date = eventDate(ctx.event);
    if (!date || date < today) continue;
    for (const step of campaignSteps(ctx.campaign)) {
      const state = stepState(step, ctx, today);
      if (!DUE.includes(state.status)) continue;
      const round = ctx.event.round_number ? ctx.event.round_number + '회차' : 'IR';
      const message = state.status === 'action' ? `${state.pending}명에게 보낼 차례` : state.status === 'today' ? '오늘 보낼 날' : `${-state.days}일 지남 · 아직 안 보냄`;
      out.push({ id: ctx.event.id + ':' + step.id, eventId: ctx.event.id, step: step.id, round, label: step.label, status: state.status, message, date: state.date || date, pending: state.pending });
    }
  }
  return out.sort((a, b) => (a.status === 'overdue' ? 0 : 1) - (b.status === 'overdue' ? 0 : 1) || a.date.localeCompare(b.date));
}

export const upcomingPresentations = (events, today = koreaDate()) => (events || []).filter(event => event.kind === 'presentation' && eventDate(event) >= addDays(today, -1)).sort((a, b) => a.starts_at.localeCompare(b.starts_at));

// 엑셀에서 복사한 AC/VC 명단(탭 구분). 첫 줄이 머리글이면 열 이름으로, 아니면 기관·이름·직책·이메일·연락처 순서로 읽는다.
const HEAD = { org: /기관|회사|운용사|소속|투자사/, name: /이름|성명|담당자|심사역/, title: /직책|직급|직위/, email: /메일|email|e-mail/i, phone: /연락처|전화|휴대|핸드폰|phone|tel/i, recent: /최근\s*참여|참여\s*여부|가은/, last_year: /연도|년도|참여년|year/i, note: /메모|비고|note/i };
export function parseContacts(text) {
  const rows = String(text || '').replace(/\r/g, '').split('\n').map(line => line.split('\t').map(cell => cell.trim())).filter(row => row.some(Boolean));
  if (!rows.length) return { rows: [], skipped: 0 };
  const head = rows[0];
  const isHead = head.some(cell => HEAD.email.test(cell)) && !head.some(cell => emailOk(cell));
  const order = ['org', 'name', 'title', 'email', 'phone', 'recent', 'last_year', 'note'];
  const cols = isHead ? Object.fromEntries(Object.keys(HEAD).map(key => [key, head.findIndex(cell => HEAD[key].test(cell))])) : Object.fromEntries(order.map((key, index) => [key, index]));
  if (isHead && cols.org === cols.name) cols.org = -1;
  const pick = (row, key) => (cols[key] >= 0 ? row[cols[key]] || '' : '');
  let skipped = 0;
  const out = [];
  for (const row of isHead ? rows.slice(1) : rows) {
    const email = pick(row, 'email').replace(/^mailto:/i, '').trim();
    const name = pick(row, 'name') || email.split('@')[0];
    if (!emailOk(email)) { skipped++; continue; }
    const recent = pick(row, 'recent');
    const year = Number(String(pick(row, 'last_year')).match(/20\d\d/)?.[0]) || null;
    out.push({ org: pick(row, 'org').slice(0, 200) || null, name: name.slice(0, 100), title: pick(row, 'title').slice(0, 100) || null, email: email.toLowerCase().slice(0, 240), phone: pick(row, 'phone').slice(0, 40) || null,
      recent_participant: /^(y|yes|o|○|●|v|✓|1|true|예|최근|참여)/i.test(recent), last_year: year, note: pick(row, 'note').slice(0, 1000) || null });
  }
  return { rows: out, skipped };
}

export function contactPayload(body, { create = false } = {}) {
  const out = {};
  const text = (key, max) => { if (!(key in body)) return; const value = body[key] == null ? '' : String(body[key]).trim(); if (value.length > max || value.includes('\0')) throw new Error('입력값이 너무 깁니다.'); out[key] = value || null; };
  text('org', 200); text('name', 100); text('title', 100); text('phone', 40); text('note', 1000);
  if ('email' in body) { const email = String(body.email || '').trim().toLowerCase(); if (!emailOk(email) || email.length > 240) throw new Error('이메일 주소를 확인해 주세요.'); out.email = email; }
  if ('recent_participant' in body) out.recent_participant = body.recent_participant === true;
  if ('tier' in body) { const tier = body.tier === '' || body.tier == null ? null : Number(body.tier); if (tier !== null && !(Number.isInteger(tier) && tier >= 1 && tier <= MAX_TIER)) throw new Error(`안내 차수는 1~${MAX_TIER}차예요.`); out.tier = tier; }
  if ('active' in body) out.active = body.active !== false;
  if ('last_year' in body) { const year = body.last_year === '' || body.last_year == null ? null : Number(body.last_year); if (year !== null && !(Number.isInteger(year) && year >= 2000 && year <= 2100)) throw new Error('참여 연도를 확인해 주세요.'); out.last_year = year; }
  if (create && (!out.name || !out.email)) throw new Error('이름과 이메일을 입력해 주세요.');
  if ('name' in out && !out.name) throw new Error('이름을 입력해 주세요.');
  return out;
}

// 저장할 캠페인 설정·문안 정리(받은 값 중 아는 칸만, 길이 제한).
// campaign: 지금 저장된 캠페인(모집 차수 검사용). 차수(settings.stages)를 함께 보내면 그 차수 기준으로 검사한다. 틀린 차수는 Error.
export function campaignPayload(body, campaign = null) {
  const out = {};
  const stages = body.settings && typeof body.settings === 'object' && 'stages' in body.settings ? cleanStages(body.settings.stages) : null;
  const scope = stages ? { settings: { stages } } : campaign;
  const steps = campaignSteps(scope, { all: true }), active = campaignSteps(scope).filter(step => step.kind === 'recruit').map(step => step.id);
  if (body.settings && typeof body.settings === 'object') {
    const s = {};
    if (stages) s.stages = stages;
    for (const key of ['title', 'official_title', 'time', 'place', 'venue', 'address', 'content', 'field', 'fee', 'fee_amount', 'sender', 'reply_to', 'talk_time', 'edu_time', 'company_count', 'zoom_link', 'zoom_id', 'zoom_pw']) if (key in body.settings) s[key] = String(body.settings[key] ?? '').slice(0, 300);
    if ('signature' in body.settings) s.signature = String(body.settings.signature ?? '').slice(0, 1000);
    if ('max_attendees' in body.settings) s.max_attendees = String(body.settings.max_attendees ?? '').replace(/\D/g, '').slice(0, 2);
    for (const key of ['reply_by', 'deck_due', 'edu_date', 'notice_date']) if (key in body.settings) s[key] = /^\d{4}-\d{2}-\d{2}$/.test(body.settings[key]) ? body.settings[key] : '';
    if ('quota' in body.settings) s.quota = Math.max(1, Math.min(100, Number(body.settings.quota) || 10));
    if ('auto_steps' in body.settings) s.auto_steps = (Array.isArray(body.settings.auto_steps) ? body.settings.auto_steps : []).filter(id => active.includes(id));
    if ('auto_confirm' in body.settings) s.auto_confirm = body.settings.auto_confirm === 'on' || body.settings.auto_confirm === true ? 'on' : 'off';
    // 참조(CC): 관리자 id + 추가 주소 + 요약 방식. 틀리면 Error(서버가 400으로). 관리자가 실제로 있는지는 서버가 확인한다.
    const ccKeys = ['cc_admins', 'cc_extra', 'cc_summary'].filter(key => key in body.settings);
    if (ccKeys.length) {
      const merged = { ...Object.fromEntries(['cc_admins', 'cc_extra'].map(key => [key, campaign?.settings?.[key] || []])), ...Object.fromEntries(ccKeys.map(key => [key, body.settings[key]])) };
      const clean = cleanCcSettings(merged);
      for (const key of ccKeys) s[key] = clean[key];
    }
    out.settings = s;
  }
  if (body.templates && typeof body.templates === 'object') {
    const t = {};
    for (const step of steps) {
      const item = body.templates[step.id];
      if (!item || typeof item !== 'object') continue;
      t[step.id] = { subject: String(item.subject ?? '').slice(0, 300), body: String(item.body ?? '').slice(0, MAX_BODY_CHARS), attachments: cleanAttachments(item.attachments) };
      // 이 회차에서 담당자가 저장한 문안이라는 표시(새 회차로 이어질 때는 빠진다)
      if (step.templateVersion) t[step.id].v = step.templateVersion;
    }
    out.templates = t;
  }
  if (body.done && typeof body.done === 'object') {
    const d = {};
    for (const step of steps) if (body.done[step.id]) d[step.id] = { at: String(body.done[step.id].at || new Date().toISOString()).slice(0, 40), note: String(body.done[step.id].note || '').slice(0, 100) };
    out.done = d;
  }
  return out;
}

export function cleanAttachments(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_ATTACH_COUNT).filter(item => item && typeof item.path === 'string' && item.path.length <= 400).map(item => ({
    path: item.path, name: String(item.name || 'file').slice(0, 200), size: Math.max(0, Number(item.size) || 0), type: String(item.type || '').slice(0, 100), inline: item.inline === true && /^image\//.test(String(item.type || '')),
  }));
}
export const attachmentsTotal = list => (list || []).reduce((sum, item) => sum + (Number(item.size) || 0), 0);
export const safeFileName = name => String(name || 'file').normalize('NFKC').replace(/[^a-zA-Z0-9가-힣._-]/g, '_').slice(-120) || 'file';

// 엑셀 파일(시트를 2차원 배열로 읽은 것)에서 명단 읽기. 인트윈이 쓰던 '심사역(VC) 모집 명단' 모양을 그대로 받는다:
//  '□ 2022년 신규선정 운용사' 같은 구역 줄 → 그 아래 분들의 연도, 머리글(운용사·관련인력·휴대폰·e-mail)은 구역마다 다시 나와도 된다.
//  '송진호 부사장(대펀)' → 이름 송진호 · 직책 부사장(대펀). 이메일이 같은 분은 한 번만(가장 최근 연도).
const SHEET_HEAD = { org: /운용사|기관|회사|소속|투자사/, name: /관련\s*인력|이름|성명|담당자|심사역|인력/, title: /직책|직급|직위/, email: /메일|email|e-mail/i, mobile: /휴대|핸드폰|모바일/, phone: /연락처|전\s*화|phone|tel/i, recent: /최근\s*참여|참여\s*여부|가은/, last_year: /참여\s*연도|참여\s*년도|year/i, note: /메모|비고|note/i };
const firstEmail = value => String(value || '').split(/[\s,;/]+/).map(item => item.replace(/^mailto:/i, '').trim()).find(emailOk) || '';
export function parseContactSheet(table) {
  const rows = (table || []).map(row => (row || []).map(cell => String(cell ?? '').replace(/\s+/g, ' ').trim()));
  let cols = null, year = null, skipped = 0;
  const byEmail = new Map();
  for (const row of rows) {
    if (!row.some(Boolean)) continue;
    const filled = row.filter(Boolean);
    const hasEmail = row.some(cell => firstEmail(cell));
    const section = !hasEmail && filled.length <= 3 ? filled.join(' ').match(/(20\d\d)\s*년/) : null;
    if (section) { year = Number(section[1]); continue; }
    if (!hasEmail && row.some(cell => SHEET_HEAD.email.test(cell))) {
      const used = new Set(); cols = {};
      for (const key of Object.keys(SHEET_HEAD)) { const index = row.findIndex((cell, i) => !used.has(i) && SHEET_HEAD[key].test(cell)); cols[key] = index; if (index >= 0 && key !== 'title') used.add(index); }
      continue;
    }
    if (!cols) continue;
    const pick = key => (cols[key] >= 0 ? row[cols[key]] || '' : '');
    const email = firstEmail(pick('email')).toLowerCase();
    if (!email) { if (pick('name') || pick('org')) skipped++; continue; }
    const person = pick('name') || email.split('@')[0];
    const match = person.match(/^([가-힣A-Za-z]{2,10})\s*(.*)$/);
    let name = (match ? match[1] : person), rest = match ? match[2] : '';
    // '박민욱차장 (대펀)'처럼 이름에 직급이 붙은 경우 나눈다
    const glued = name.match(/^([가-힣]{2,4}?)(대표이사|대표|부사장|사장|부문장|전무|상무|이사|부장|차장|과장|팀장|실장|대리|주임|사원|매니저|수석|책임|선임|심사역|파트너)$/);
    if (glued) { name = glued[1]; rest = glued[2] + rest.replace(/^\s+/, ''); }
    name = name.slice(0, 100);
    const title = (pick('title') || rest).slice(0, 100) || null;
    const rowYear = Number(String(pick('last_year')).match(/20\d\d/)?.[0]) || year;
    const item = { org: pick('org').slice(0, 200) || null, name, title, email: email.slice(0, 240), phone: (pick('mobile') || pick('phone')).slice(0, 40) || null,
      recent_participant: /^(y|yes|o|○|●|v|✓|1|true|예|최근|참여)/i.test(pick('recent')), last_year: rowYear || null, note: pick('note').slice(0, 1000) || null };
    const prev = byEmail.get(email);
    if (!prev || (item.last_year || 0) > (prev.last_year || 0)) byEmail.set(email, item);
  }
  return { rows: [...byEmail.values()], skipped };
}

// 시트가 여러 개인 명단 파일: 시트 이름이 '1차 안내메일'처럼 차수를 가리키면 그 분들은 그 차수 안내 대상(tier).
// 여러 시트에 나오는 분은 가장 앞 차수로. 차수가 없는 시트는 기존처럼 최근 참여·연도로 고른다.
export function parseContactBook(sheets) {
  const byEmail = new Map();
  let skipped = 0;
  for (const { name, table } of sheets || []) {
    const found = Number(String(name || '').match(/(\d{1,2})\s*차/)?.[1]) || null;
    const tier = found && found <= MAX_TIER ? found : null;
    const out = parseContactSheet(table);
    skipped += out.skipped;
    for (const row of out.rows) {
      const item = tier ? { ...row, tier } : row;
      const prev = byEmail.get(row.email);
      if (!prev) { byEmail.set(row.email, item); continue; }
      const keep = { ...prev };
      if (item.tier && (!prev.tier || item.tier < prev.tier)) keep.tier = item.tier;
      for (const key of ['org', 'title', 'phone']) if (!keep[key] && item[key]) keep[key] = item[key];
      byEmail.set(row.email, keep);
    }
  }
  return { rows: [...byEmail.values()], skipped };
}

// ───── 안내 메일 알림(관리자 전원) ─────
// 사이트 전체 설정의 기본값. 관리자 > 메일·알림 설정에서 바꾸고 '기본값으로 되돌리기'로 이 값으로 돌아간다.
export const SITE_DEFAULTS = { reply_to: 'sasurae@intw.co.kr', notify_time: '10:00', notify_day_before: 'on' };
export const koreaTime = (value = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(value);
export const validTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''));
// 보낼 날 전날·당일의 알림 시각(기본 오전 10시)이 지났으면 알림을 만든다. 같은 알림은 dedupe 키로 한 번만.
//  - 전날: '내일 AC/VC 2차 모집 보내는 날이에요'
//  - 당일: '오늘 AC/VC 2차 모집 보내는 날이에요'
//  - 당일 알림을 놓치고(사이트를 아무도 안 열어) 날이 지났으면 '지났는데 안 보냄' 한 번
//  - 확정 인원이 정원에 차면 '확정 메일을 보내 주세요' 한 번
export function outreachAlarms(items, { now = new Date(), time = SITE_DEFAULTS.notify_time, dayBefore = true } = {}) {
  const today = koreaDate(now), hm = koreaTime(now), at = validTime(time) ? time : SITE_DEFAULTS.notify_time;
  const out = [];
  for (const ctx of items || []) {
    const date = eventDate(ctx.event);
    if (!date || date < today) continue;
    const round = ctx.event.round_number ? ctx.event.round_number + '회차' : 'IR';
    for (const step of campaignSteps(ctx.campaign)) {
      if (step.offset == null) continue;
      const state = stepState(step, ctx, today);
      if (['done', 'full', 'ended'].includes(state.status)) continue;
      const send = state.date;
      if (!send) continue;
      const label = `${round} ${step.label}`;
      const base = { eventId: ctx.event.id, step: step.id, kind: 'outreach_due' };
      const people = state.pending ? ` · 추천 ${state.pending}명` : '';
      if (dayBefore && today === addDays(send, -1) && hm >= at)
        out.push({ ...base, key: `outreach:${ctx.event.id}:${step.id}:${send}:eve`, title: `내일 ${label} 보내는 날이에요`, body: `${send.slice(5).replace('-', '/')} ${at}에 다시 알려드려요. 받는 사람·첨부를 미리 확인해 두세요.${people}` });
      if (today === send && hm >= at)
        out.push({ ...base, key: `outreach:${ctx.event.id}:${step.id}:${send}:day`, title: `오늘 ${label} 보내는 날이에요`, body: `안내 메일에서 받는 사람·첨부를 확인하고 보내 주세요.${people}` });
      if (today > send)
        out.push({ ...base, key: `outreach:${ctx.event.id}:${step.id}:${send}:late`, title: `${label} 보낼 날이 지났어요`, body: `${send.slice(5).replace('-', '/')}에 보낼 메일을 아직 안 보냈어요.${people}` });
    }
    const recruit = recruitState({ contacts: ctx.contacts, participants: ctx.participants, quota: ctx.campaign?.settings?.quota });
    const confirm = ['acvc_c1', 'acvc_c2'].map(id => stepState(activeStepById(id, ctx.campaign), ctx, today)).find(state => state.status === 'action');
    if (recruit.full && confirm) out.push({ eventId: ctx.event.id, step: confirm.step.id, kind: 'outreach_full', key: `outreach:${ctx.event.id}:full:${recruit.confirmed}`, title: `${round} AC/VC 확정 ${recruit.confirmed}명, 정원이 찼어요`, body: `확정 메일을 보내 주세요 (${confirm.pending}명).` });
  }
  return out;
}

// ───── 모집 메일 자동 발송 ─────
// 자동 발송을 켠 모집 단계가 보낼 날(지났어도 행사 전이면)이고, 알림 시각이 지났으면 그때의 추천 대상에게 보낸다.
// 문안에 빈칸이 있거나(예: 보내는 사람) 받는 사람이 없으면 보내지 않고 problems로 알려 준다.
export function autoSendPlan(items, { now = new Date(), time = SITE_DEFAULTS.notify_time } = {}) {
  const today = koreaDate(now), hm = koreaTime(now), at = validTime(time) ? time : SITE_DEFAULTS.notify_time;
  const out = [];
  for (const ctx of items || []) {
    const steps = ctx.campaign?.settings?.auto_steps || [];
    if (!steps.length) continue;
    const settings = campaignSettings(ctx.campaign, ctx.event);
    for (const id of steps) {
      const step = activeStepById(id, ctx.campaign);
      if (!step || step.kind !== 'recruit') continue;
      const state = stepState(step, ctx, today);
      if (!['today', 'overdue'].includes(state.status)) continue;
      if (state.status === 'today' && hm < at) continue;
      const recipients = recipientsFor(step, ctx).filter(item => item.selected);
      const template = stepTemplate(ctx.campaign, step);
      const sample = recipients[0] || { greeting: '담당자님', name: '', org: '' };
      const missing = missingTokens(template.subject + '\n' + template.body, templateVars({ event: ctx.event, settings, recipient: sample, senderName: '' }));
      out.push({ ctx, step, state, settings, template, recipients, problems: missing.length ? [`빈칸: ${missing.map(key => '{{' + key + '}}').join(' ')}`] : [] });
    }
  }
  return out;
}

// ───── 응답 버튼 → 회신 상태(가상 화면용. 실제는 DB 함수 outreach_respond가 같은 규칙으로 처리) ─────
// 자동 확정이 켜져 있으면: 운용사당 1명·정원까지 먼저 누른 분을 확정. 애매하면(같은 운용사, 정원 참, 운용사 없음, 불참→가능) 확인 필요.
// differs: 적은 성함이 받는 분과 다름(실참여자 다름), wasDiffers: 지난 응답도 그랬는지.
export function decideResponse({ answer, contact, current = '', currentResponse = null, detail = {}, contacts = [], participants = [], quota = 10, auto = false, differs = false, wasDiffers = false }) {
  const proxy = answer === 'proxy';
  if (answer === 'no') {
    if (current === 'declined') return { status: 'declined', changed: false };
    return current === 'confirmed' ? { status: 'declined', changed: true, review: true, reason: '확정됐던 분이 참석 어려움으로 바꿨어요', source: 'button' } : { status: 'declined', changed: true, review: false, reason: null, source: 'button' };
  }
  if (current === 'confirmed' || current === 'applied') {
    const wasProxy = (currentResponse?.answer || 'yes') === 'proxy';
    if (wasProxy !== proxy) return { status: current, changed: true, review: true, reason: proxy ? `본인 참석에서 대리 참석(${detail.name || ''}, ${detail.org || ''})으로 바꿨어요` : '대리 참석에서 본인 참석으로 바꿨어요', source: 'button', keep: true };
    if (differs && !wasDiffers) return { status: current, changed: true, review: true, reason: '참석 가능으로 응답했지만 적은 성함이 받은 분과 달라요', source: 'button', keep: true };
    return { status: current, changed: false };
  }
  const byId = new Map(contacts.map(item => [item.id, item]));
  const org = normOrg(proxy ? detail.org : contact?.org || detail.org);
  const others = participants.filter(item => item.contact_id !== contact?.id && ['confirmed', 'applied'].includes(item.status));
  const taken = org && others.map(item => ({ item, other: byId.get(item.contact_id) })).filter(({ item, other }) => other && (normOrg(other.org) === org || normOrg(item.response?.org) === org)).sort((a, b) => Number(b.item.status === 'confirmed') - Number(a.item.status === 'confirmed'))[0];
  const proxyNote = proxy ? `대리 참석: ${detail.name || ''} (${detail.org || ''}${detail.title ? ' ' + detail.title : ''})` : null;
  const confirmed = participants.filter(item => item.status === 'confirmed').length;
  const limit = Math.max(1, Number(quota) || 10);
  const wait = reason => ({ status: 'applied', changed: true, review: true, reason: proxyNote ? proxyNote + ' · ' + reason : reason, source: 'button' });
  if (!auto) return { status: 'applied', changed: true, review: false, reason: proxyNote, source: 'button' };
  if (!org) return { ...wait('운용사 정보가 없어 자동 확정하지 않았어요'), reason: '운용사 정보가 없어 자동 확정하지 않았어요' };
  if (proxy && org !== normOrg(contact?.org)) return wait('다른 운용사 분이라 확인이 필요해요');
  if (!proxy && differs) return { ...wait(''), reason: `참석 가능으로 응답했지만 적은 성함(${detail.name || ''})이 받은 분과 달라요` };
  if (taken) return wait(`같은 운용사에서 ${taken.other.name}님이 먼저 응답했어요`);
  if (confirmed >= limit) return wait(`정원(${limit}명)이 이미 찼어요`);
  if (current === 'declined') return wait('불참이라고 했다가 참석 가능으로 바꿨어요');
  return { status: 'confirmed', changed: true, review: false, reason: proxyNote, source: 'auto' };
}
