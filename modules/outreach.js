// IR 회차 안내 메일(AC/VC 모집·확정, 경영체 확정·전체 안내)의 일정·대상·문안 규칙.
// 자동으로 보내지 않는다: 보낼 날이 되면 알림만 띄우고, 담당자가 화면에서 확인한 뒤 직접 보낸다.
import { koreaDate, dayGap } from './operationsDashboard.js';

const DAY = 86400000;
export const addDays = (date, count) => new Date(Date.parse(date + 'T00:00:00Z') + count * DAY).toISOString().slice(0, 10);
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
const weekday = date => WEEKDAY[new Date(date + 'T00:00:00Z').getUTCDay()];

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_ATTACH_BYTES = 25 * 1024 * 1024; // Resend 한도 40MB(base64 후)보다 여유 있게
export const MAX_ATTACH_COUNT = 10;
export const MAX_BODY_CHARS = 12000;

// 단계: offset이 있으면 행사일 기준 날짜(D-n), after가 있으면 앞 단계를 보낸 뒤 회신이 오는 대로.
export const STEPS = [
  { id: 'acvc_r1', audience: 'investor', kind: 'recruit', template: 'acvc_recruit', label: 'AC/VC 1차 모집', offset: -21, target: '최근 참여 인력' },
  { id: 'acvc_r2', audience: 'investor', kind: 'recruit', template: 'acvc_recruit', label: 'AC/VC 2차 모집', offset: -18, target: 'AC/VC 리스트 중 최근년도' },
  { id: 'acvc_r3', audience: 'investor', kind: 'recruit', template: 'acvc_recruit', label: 'AC/VC 3차 모집', offset: -15, target: 'AC/VC 리스트 전체' },
  { id: 'acvc_r4', audience: 'investor', kind: 'recruit', template: 'acvc_recruit', label: 'AC/VC 4차 모집', offset: -7, target: 'AC/VC 리스트 전체 (미회신)' },
  { id: 'acvc_c1', audience: 'investor', kind: 'confirm', template: 'acvc_confirm', label: 'AC/VC 1차 확정 안내', after: ['acvc_r2'], until: ['acvc_r3', 'acvc_r4'], target: '2차 모집까지 확정한 분 먼저' },
  { id: 'acvc_c2', audience: 'investor', kind: 'confirm', template: 'acvc_confirm', label: 'AC/VC 2차 확정 안내', after: ['acvc_r3', 'acvc_r4'], target: '3·4차 모집 뒤 확정한 분 · 정원 차면 바로' },
  { id: 'co_c1', audience: 'company', kind: 'confirm', template: 'co_confirm', label: '경영체 1차 확정 메일', offset: -21, target: '모집된 경영체' },
  { id: 'co_each', audience: 'company', kind: 'confirm', template: 'co_confirm', label: '추가 경영체 확정 메일', after: ['co_c1'], target: '이후 모집된 경영체 (개별)' },
  { id: 'co_all', audience: 'company', kind: 'notice', template: 'co_notice', label: '행사 1주 전 전체 안내', offset: -7, target: '회차 경영체 전체' },
];
export const stepById = id => STEPS.find(step => step.id === id) || null;
const RECRUIT = STEPS.filter(step => step.kind === 'recruit').map(step => step.id);
// 자동 발송을 켤 수 있는 단계: AC/VC 1·2·3·4차 모집(확정 메일은 사람이 확인하고 보낸다).
export const AUTO_STEPS = RECRUIT;
const INVESTOR_CONFIRM = ['acvc_c1', 'acvc_c2'];
const COMPANY_CONFIRM = ['co_c1', 'co_each'];

export const PARTICIPANT_STATUS = { applied: '참여 회신', confirmed: '확정', declined: '불참' };

export const TOKENS = ['받는분', '기관', '경영체명', '회차', '사업연도', '행사명', '공식행사명', '일시', '날짜', '행사일', '월일', '월일점', '시간', '장소', '행사장', '행사장주소', '회신기한', '내용', '분야', '수당', '수당금액', '선정인원', '보내는사람', '보내는사람이름', '서명', '이미지', '응답버튼'];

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
  co_confirm: {
    subject: '[농금원] {{행사명}} 발표 확정 안내 ({{경영체명}})',
    body: `안녕하세요, {{경영체명}} {{받는분}}.
(주)인트윈 {{보내는사람}}입니다.

농업정책보험금융원 {{행사명}}에 {{경영체명}}의 IR 발표가 확정되어 안내드립니다.

[행사 안내]
- 일시 : {{날짜}} {{시간}}
- 장소 : {{장소}}

발표 순서, 발표 자료 제출 방법과 기한은 첨부 파일을 확인해 주세요.
궁금하신 점은 이 메일로 회신 주시면 안내드리겠습니다.

{{이미지}}

감사합니다.

{{서명}}`,
  },
  co_notice: {
    subject: '[농금원] {{행사명}} 행사 1주 전 안내',
    body: `안녕하세요, {{경영체명}} {{받는분}}.
(주)인트윈 {{보내는사람}}입니다.

{{행사명}}이 일주일 앞으로 다가와 다시 안내드립니다.

[행사 안내]
- 일시 : {{날짜}} {{시간}}
- 장소 : {{장소}}

준비하실 사항과 당일 진행 순서는 첨부 파일을 확인해 주세요.
발표 자료를 아직 제출하지 않으셨다면 이 메일로 회신해 주시기 바랍니다.

{{이미지}}

감사합니다.

{{서명}}`,
  },
};

export const eventDate = event => (event?.starts_at ? koreaDate(new Date(event.starts_at)) : '');
export const stepDate = (step, event) => (step.offset != null && eventDate(event) ? addDays(eventDate(event), step.offset) : '');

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
    quota: 10,
    sender: '',
    reply_to: '',
    signature: DEFAULT_SIGNATURE,
  };
}
export const campaignSettings = (campaign, event) => ({ ...defaultSettings(event), ...(campaign?.settings || {}) });

// 단계 문안: 캠페인에 저장한 것이 있으면 그것, 없으면 기본 문안.
export function stepTemplate(campaign, step) {
  const saved = campaign?.templates?.[step.id] || {};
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
  };
  vars.서명 = fillTokens(s.signature ?? DEFAULT_SIGNATURE, vars);
  // 응답 버튼은 보낼 때 서버가 받는 분마다 다른 링크로 바꾼다(미리보기에서는 모양만).
  vars.응답버튼 = '{{응답버튼}}';
  return vars;
}

// {{이미지}}는 남겨 둔다(HTML로 바꿀 때 본문 이미지 자리).
export function fillTokens(text, vars) {
  return String(text || '').replace(/\{\{\s*([가-힣a-zA-Z]+)\s*\}\}/g, (all, key) => (key === '이미지' ? all : key in vars ? vars[key] : all));
}
export function missingTokens(text, vars) {
  const out = new Set();
  for (const [, key] of String(text || '').matchAll(/\{\{\s*([가-힣a-zA-Z]+)\s*\}\}/g)) {
    if (key === '이미지' || key === '응답버튼') continue;
    if (!(key in vars) || !String(vars[key] ?? '').trim()) out.add(key);
  }
  return [...out];
}

export function renderMail(template, vars) {
  return { subject: fillTokens(template.subject, vars).replace(/\s+/g, ' ').trim(), body: fillTokens(template.body, vars).trim() };
}

const esc = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const IMAGE_LINE = /^[ \t]*\{\{\s*이미지\s*\}\}[ \t]*$/m;
const RESPONSE_LINE = /^[ \t]*\{\{\s*응답버튼\s*\}\}[ \t]*$/;
export const RESPONSE_TOKEN = /\{\{\s*응답버튼\s*\}\}/g;
// 메일 속 응답 버튼(받는 분마다 다른 링크). 링크가 없으면(미리보기) 모양만 보인다.
export function responseButtons(url) {
  const href = answer => (url ? esc(url + '?a=' + answer) : '#');
  const button = (answer, label, bg) => `<a href="${href(answer)}" style="display:inline-block;padding:11px 22px;margin:0 8px 8px 0;border-radius:8px;background:${bg};color:#fff;text-decoration:none;font-weight:700">${label}</a>`;
  return `<div style="margin:16px 0;padding:14px 16px;border:1px solid #d7e3dd;border-radius:10px;background:#f6faf8"><div style="margin-bottom:10px;font-weight:700">아래 버튼으로 바로 응답해 주세요</div>${button('yes', '참석 가능', '#0a7a5a')}${button('no', '참석 어려움', '#7a8580')}<div style="font-size:12px;color:#667">버튼을 누르면 응답 확인 화면이 열려요. 메일로 회신하셔도 됩니다.</div></div>`;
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
    return /^\s*\[[^\]]+\]\s*$/.test(line) ? `<b>${safe}</b><br>` : `${safe}<br>`;
  }).join('\n');
  // 응답 링크가 있는데 문안에 {{응답버튼}} 자리가 없으면 맨 끝에 넣는다.
  const tail = responseUrl && !buttons ? responseButtons(responseUrl) : '';
  return `<div style="font-family:'Malgun Gothic','Apple SD Gothic Neo',sans-serif;font-size:14px;line-height:1.7;color:#222">${html}${placed ? '' : images}${tail}</div>`;
}
export function mailText(body, responseUrl = null) {
  const links = responseUrl ? `[바로 응답하기]\n참석 가능: ${responseUrl}?a=yes\n참석 어려움: ${responseUrl}?a=no` : '';
  let used = false;
  const text = String(body || '').split('\n').filter(line => !IMAGE_LINE.test(line)).map(line => (RESPONSE_LINE.test(line) ? ((used = true), links) : line)).join('\n');
  return ((used || !links ? text : text + '\n\n' + links)).replace(/\n{3,}/g, '\n\n').trim();
}

const emailOk = value => /^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$/.test(String(value || '').trim());
export const companyEmail = company => [company?.contact_email, company?.representative_email].map(value => String(value || '').trim()).find(emailOk) || '';
export const roundCompanies = (companies, event) => (event?.round_number ? (companies || []).filter(company => company.ir_round === event.round_number && company.status !== '포기') : []);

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
export const normOrg = value => String(value || '').replace(/\(주\)|㈜|주식회사|유한회사|\s+/g, '').toLowerCase();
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
  const year = Number(eventDate(event).slice(0, 4)) || new Date().getFullYear();
  if (step.audience === 'investor') {
    // 운용사별 1인: 이미 확정(또는 참여 회신)된 분이 있는 운용사는 다음 차수 모집에서 뺀다. 정원이 차면 모집은 멈춘다.
    const { confirmedOrgs, repliedOrgs, full } = recruitState({ contacts, participants, quota });
    return (contacts || []).filter(contact => contact.active !== false).map(contact => {
      const key = 'contact:' + contact.id, got = sent.get(key) || new Set(), state = status.get(contact.id) || '';
      const invited = RECRUIT.some(id => got.has(id)), confirmMailed = INVESTOR_CONFIRM.some(id => got.has(id));
      let rule = false;
      const orgKey = normOrg(contact.org);
      const orgTaken = !state && orgKey && (confirmedOrgs.has(orgKey) || repliedOrgs.has(orgKey));
      if (step.id === 'acvc_r1') rule = !!contact.recent_participant && !invited && !state;
      else if (step.id === 'acvc_r2') rule = Number(contact.last_year) >= year - 1 && !invited && !state;
      else if (step.id === 'acvc_r3') rule = !invited && !state;
      else if (step.id === 'acvc_r4') rule = !state;
      else if (step.kind === 'confirm') rule = state === 'confirmed' && !confirmMailed;
      if (step.kind === 'recruit' && (orgTaken || full)) rule = false;
      const email = String(contact.email || '').trim();
      const badges = [
        ...RECRUIT.filter(id => got.has(id)).map(id => stepById(id).label.replace('AC/VC ', '') + ' 받음'),
        ...(state ? [PARTICIPANT_STATUS[state]] : []),
        ...(orgTaken ? [confirmedOrgs.has(orgKey) ? '같은 운용사 선정됨' : '같은 운용사 회신 있음'] : []),
        ...(confirmMailed ? ['확정 메일 보냄'] : []),
        ...(!emailOk(email) ? ['이메일 없음'] : []),
      ];
      const greeting = `${contact.name || ''}${contact.title ? ' ' + contact.title : ''}님`.trim();
      return { key, kind: 'investor', id: contact.id, name: contact.name || '', org: contact.org || '', email, greeting, state, badges, selected: rule && emailOk(email), sentThisStep: got.has(step.id) };
    }).sort((a, b) => Number(b.selected) - Number(a.selected) || (a.org || '').localeCompare(b.org || '', 'ko') || a.name.localeCompare(b.name, 'ko'));
  }
  return roundCompanies(companies, event).map(company => {
    const key = 'company:' + company.id, got = sent.get(key) || new Set();
    const confirmMailed = COMPANY_CONFIRM.some(id => got.has(id));
    const rule = step.kind === 'confirm' ? !confirmMailed : !got.has(step.id);
    const email = companyEmail(company);
    const who = String(company.contact_name || company.representative_name || '').trim();
    const badges = [...(confirmMailed ? ['확정 메일 보냄'] : []), ...(got.has('co_all') ? ['1주 전 안내 보냄'] : []), ...(!email ? ['이메일 없음'] : [])];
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
  const base = { step, sentCount, pending, marked, date: stepDate(step, event) };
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
    for (const step of STEPS) {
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
  if ('active' in body) out.active = body.active !== false;
  if ('last_year' in body) { const year = body.last_year === '' || body.last_year == null ? null : Number(body.last_year); if (year !== null && !(Number.isInteger(year) && year >= 2000 && year <= 2100)) throw new Error('참여 연도를 확인해 주세요.'); out.last_year = year; }
  if (create && (!out.name || !out.email)) throw new Error('이름과 이메일을 입력해 주세요.');
  if ('name' in out && !out.name) throw new Error('이름을 입력해 주세요.');
  return out;
}

// 저장할 캠페인 설정·문안 정리(받은 값 중 아는 칸만, 길이 제한).
export function campaignPayload(body) {
  const out = {};
  if (body.settings && typeof body.settings === 'object') {
    const s = {};
    for (const key of ['title', 'official_title', 'time', 'place', 'venue', 'address', 'content', 'field', 'fee', 'fee_amount', 'sender', 'reply_to']) if (key in body.settings) s[key] = String(body.settings[key] ?? '').slice(0, 300);
    if ('signature' in body.settings) s.signature = String(body.settings.signature ?? '').slice(0, 1000);
    if ('reply_by' in body.settings) s.reply_by = /^\d{4}-\d{2}-\d{2}$/.test(body.settings.reply_by) ? body.settings.reply_by : '';
    if ('quota' in body.settings) s.quota = Math.max(1, Math.min(100, Number(body.settings.quota) || 10));
    if ('auto_steps' in body.settings) s.auto_steps = (Array.isArray(body.settings.auto_steps) ? body.settings.auto_steps : []).filter(id => AUTO_STEPS.includes(id));
    if ('auto_confirm' in body.settings) s.auto_confirm = body.settings.auto_confirm === 'on' || body.settings.auto_confirm === true ? 'on' : 'off';
    out.settings = s;
  }
  if (body.templates && typeof body.templates === 'object') {
    const t = {};
    for (const step of STEPS) {
      const item = body.templates[step.id];
      if (!item || typeof item !== 'object') continue;
      t[step.id] = { subject: String(item.subject ?? '').slice(0, 300), body: String(item.body ?? '').slice(0, MAX_BODY_CHARS), attachments: cleanAttachments(item.attachments) };
    }
    out.templates = t;
  }
  if (body.done && typeof body.done === 'object') {
    const d = {};
    for (const step of STEPS) if (body.done[step.id]) d[step.id] = { at: String(body.done[step.id].at || new Date().toISOString()).slice(0, 40), note: String(body.done[step.id].note || '').slice(0, 100) };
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
    const name = (match ? match[1] : person).slice(0, 100), title = (pick('title') || (match ? match[2] : '')).slice(0, 100) || null;
    const rowYear = Number(String(pick('last_year')).match(/20\d\d/)?.[0]) || year;
    const item = { org: pick('org').slice(0, 200) || null, name, title, email: email.slice(0, 240), phone: (pick('mobile') || pick('phone')).slice(0, 40) || null,
      recent_participant: /^(y|yes|o|○|●|v|✓|1|true|예|최근|참여)/i.test(pick('recent')), last_year: rowYear || null, note: pick('note').slice(0, 1000) || null };
    const prev = byEmail.get(email);
    if (!prev || (item.last_year || 0) > (prev.last_year || 0)) byEmail.set(email, item);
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
    for (const step of STEPS) {
      if (step.offset == null) continue;
      const state = stepState(step, ctx, today);
      if (['done', 'full', 'ended'].includes(state.status)) continue;
      const send = stepDate(step, ctx.event);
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
    const confirm = ['acvc_c1', 'acvc_c2'].map(id => stepState(stepById(id), ctx, today)).find(state => state.status === 'action');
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
      const step = stepById(id);
      if (!step || !AUTO_STEPS.includes(id)) continue;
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
export function decideResponse({ answer, contact, current = '', contacts = [], participants = [], quota = 10, auto = false }) {
  if (answer === 'no') {
    if (current === 'declined') return { status: 'declined', changed: false };
    return current === 'confirmed' ? { status: 'declined', changed: true, review: true, reason: '확정됐던 분이 참석 어려움으로 바꿨어요', source: 'button' } : { status: 'declined', changed: true, review: false, reason: null, source: 'button' };
  }
  if (current === 'confirmed' || current === 'applied') return { status: current, changed: false };
  const byId = new Map(contacts.map(item => [item.id, item]));
  const org = normOrg(contact?.org);
  const others = participants.filter(item => item.contact_id !== contact?.id && ['confirmed', 'applied'].includes(item.status));
  const taken = org && others.map(item => ({ item, other: byId.get(item.contact_id) })).filter(({ other }) => other && normOrg(other.org) === org).sort((a, b) => Number(b.item.status === 'confirmed') - Number(a.item.status === 'confirmed'))[0];
  const confirmed = participants.filter(item => item.status === 'confirmed').length;
  const limit = Math.max(1, Number(quota) || 10);
  const wait = reason => ({ status: 'applied', changed: true, review: true, reason, source: 'button' });
  if (!auto) return { status: 'applied', changed: true, review: false, reason: null, source: 'button' };
  if (!org) return wait('운용사 정보가 없어 자동 확정하지 않았어요');
  if (taken) return wait(`같은 운용사에서 ${taken.other.name}님이 먼저 응답했어요`);
  if (confirmed >= limit) return wait(`정원(${limit}명)이 이미 찼어요`);
  if (current === 'declined') return wait('불참이라고 했다가 참석 가능으로 바꿨어요');
  return { status: 'confirmed', changed: true, review: false, reason: null, source: 'auto' };
}
