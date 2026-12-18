// Shared, deterministic API validation. No secrets, DB access or user content logging.
import { normalizeBizNo, formatBizNo, maskBizNo } from '../../modules/companyImport.js';
import { normalizeIntakeDate } from '../../modules/intakeDate.js';
export { maskBizNo };
export const SESSION_LIST_COLUMNS = ['id','company_id','kind','round_number','scheduled_on','remote','scheduled_time','appointment_confirmed','departure_base','confirmed_by','confirmed_at','report_status','report_file_name','report_file_size','report_file_uploaded_at','created_at','updated_at'];
export const COMPANY_COLUMNS = ['id','business_name','theme','program_year','presentation_date','assigned_consultant_id','consultant_id','status','cooperation_level','report_status','intake_date','reapplicant','ir_direct','ir_confirmed','ir_confirmed_at','ir_scheduled_at','ir_material_due_at','ir_rehearsal_at','ir_round','business_summary','business_registration_number','founded_year','phone_consult_done_at','phone_consult_by','self_consultant','self_consultant_note','revenue','ir_hope_period','diagnosis_need','category_major','category_minor','startup_stage','ir_deck_on','created_at','updated_at'];
export const COMPANY_EDIT = ['business_registration_number','founded_year','business_name','theme','program_year','presentation_date','assigned_consultant_id','consultant_id','status','cooperation_level','report_status','intake_date','reapplicant','ir_direct','ir_confirmed','ir_confirmed_at','ir_scheduled_at','ir_material_due_at','ir_rehearsal_at','ir_round','business_summary','self_consultant','self_consultant_note','revenue','ir_hope_period','diagnosis_need','phone_consult_done_at','category_major','category_minor','startup_stage'];
// 마이그레이션 적용 전에도 로그인이 되도록, 새 열 없이 읽는 기본 열 목록을 따로 둔다.
export const PROFILE_BASE_COLUMNS = ['id','display_name','role','user_kind','company_id','approved','active','created_at','updated_at'];
export const PROFILE_COLUMNS = ['id','display_name','role','user_kind','company_id','approved','active','created_at','updated_at','title','department','avatar_path','can_manage_people','username','must_change_password'];
export const SESSION_COLUMNS = ['id','company_id','kind','round_number','scheduled_on','remote','scheduled_time','appointment_confirmed','departure_base','confirmed_by','confirmed_at','report_status','report_note','report_file_path','report_file_name','report_file_size','report_file_uploaded_at','report_file_uploaded_by','updated_by','created_at','updated_at'];
export const AUDIT_COLUMNS = ['id','actor_id','entity_type','entity_id','action','created_at'];
export const CAPABILITIES = { departureBase: true, reportFiles: true, serverAuthorization: true, rlsMigrationApplied: false };
export class ApiError extends Error {
  constructor(status,code,message) { super(message); this.status=status; this.code=code; }
}
export function assertId(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw new ApiError(400,'INVALID_ID','올바른 대상 ID가 필요합니다.');
  return id;
}
export function isAdmin(profile) { return ['host','admin'].includes(profile?.role); }
export function assertActive(profile) {
  if (!profile?.active || !profile.approved) throw new ApiError(403,'ACCOUNT_PENDING','관리자 승인과 계정 활성화가 필요합니다.');
}
export function assertAdmin(profile) {
  if (!isAdmin(profile)) throw new ApiError(403,'FORBIDDEN','관리자 권한이 필요합니다.');
}
export function canReadCompany(profile,company) {
  if (isAdmin(profile)) return true;
  if (profile.role !== 'user') return false;
  // 컨설턴트: 경영체 조회 자체가 RLS(private.can_see_company: 본인·본인 팀 배정)로 걸러지므로, 받은 경영체는 볼 수 있다.
  return profile.user_kind === 'consultant' ? Boolean(company?.id) : profile.user_kind === 'client' && profile.company_id === company.id;
}
export function assertCompanyWrite(profile,company) {
  if (isAdmin(profile) || (profile.role==='user' && profile.user_kind==='consultant' && company?.id)) return;
  throw new ApiError(403,'FORBIDDEN','배정된 컨설턴트 또는 관리자만 회차를 수정할 수 있습니다.');
}
function objectPayload(value,allowed) {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw new ApiError(400,'INVALID_BODY','JSON 객체가 필요합니다.');
  const keys=Object.keys(value);
  if (!keys.length || keys.some(k=>!allowed.includes(k))) throw new ApiError(400,'INVALID_FIELDS','허용되지 않은 필드가 포함되어 있거나 변경 항목이 없습니다.');
  return {...value};
}
function text(value,max=300,nullable=true) {
  if (value===null && nullable) return null;
  if (typeof value!=='string' || value.length>max || /\u0000/.test(value)) throw new ApiError(400,'INVALID_VALUE','텍스트 형식 또는 길이를 확인하세요.');
  return value.trim();
}
function bool(value) { if(typeof value!=='boolean')throw new ApiError(400,'INVALID_VALUE','참/거짓 값이 필요합니다.'); return value; }
// 정수 또는 숫자만 있는 문자열(전각 숫자 포함). 그 밖은 NaN.
function intLike(value) {
  if (Number.isInteger(value)) return value;
  if (typeof value==='string') { const s=value.normalize('NFKC').trim(); if (/^\d{1,9}$/.test(s)) return Number(s); }
  return NaN;
}
// 실제 달력에 있는 날짜인지(DB date/timestamptz가 받는 범위 안에서).
function calendarDate(y,m,d) {
  if (y<1900||y>2200) return false;
  const date=new Date(Date.UTC(y,m-1,d));
  return date.getUTCFullYear()===y&&date.getUTCMonth()===m-1&&date.getUTCDate()===d;
}
// ISO 모양 일시만 받는다: YYYY-MM-DD[(T| )HH:MM[:SS[.ffffff]][Z|±HH:MM]]. Date.parse가 느슨하게 받는 '1'·'Dec 1' 같은 값은 DB가 거절한다.
const ISO_TIMESTAMP=/^(\d{4})-(\d{2})-(\d{2})(?:[T ]([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/i;
function timestamp(value,message) {
  if (value===null||value==='') return null;
  if (typeof value!=='string') throw new ApiError(400,'INVALID_VALUE',message);
  const s=value.trim();
  if (!s) return null;
  const m=ISO_TIMESTAMP.exec(s);
  if (!m||!calendarDate(+m[1],+m[2],+m[3])||Number.isNaN(Date.parse(s))) throw new ApiError(400,'INVALID_VALUE',message);
  return s;
}
export function companyPayload(body,create=false) {
  const payload=objectPayload(body,COMPANY_EDIT);
  for(const key of Object.keys(payload)) {
    const value=payload[key];
    if (key==='assigned_consultant_id'||key==='consultant_id') payload[key]=value===null||value===''?null:assertId(value);
    else if (key==='program_year') { if(value===null||value==='')payload[key]=null; else{const year=intLike(value);if(!Number.isInteger(year)||year<2000||year>2200)throw new ApiError(400,'INVALID_VALUE','사업 연도는 2000~2200 사이의 정수여야 합니다.');payload[key]=year;} }
    else if(key==='ir_direct'||key==='ir_confirmed')payload[key]=bool(value);
    else if(key==='ir_round'){if(value===null||value==='')payload[key]=null;else{const round=intLike(value);if(!Number.isInteger(round)||round<1||round>999)throw new ApiError(400,'INVALID_VALUE','IR 회차는 1~999 사이의 정수여야 합니다.');payload[key]=round;}}
    else if(['ir_confirmed_at','ir_scheduled_at','ir_material_due_at','ir_rehearsal_at'].includes(key))payload[key]=timestamp(value,'IR 일정 또는 확정 일시를 확인하세요.');
    else if(key==='intake_date'){
      if(value!==null&&typeof value!=='string'&&!(typeof value==='number'&&Number.isFinite(value)))throw new ApiError(400,'INVALID_VALUE','접수일자를 확인하세요.');
      if(typeof value==='string'&&value.includes('\u0000'))throw new ApiError(400,'INVALID_VALUE','접수일자를 확인하세요.');
      const v=normalizeIntakeDate(typeof value==='string'?value.slice(0,100):value,body?.program_year);payload[key]=v||null;
    }
    else if(key==='business_registration_number'){
      if(value===null||value==='')payload[key]=null;
      else{const raw=typeof value==='number'&&Number.isFinite(value)?String(value):value;const digits=normalizeBizNo(text(raw,40,false));if(!digits)throw new ApiError(400,'INVALID_VALUE','사업자번호는 숫자 10자리여야 합니다.');payload[key]=formatBizNo(digits);}
    }
    else if(key==='founded_year'){
      const s=typeof value==='string'?value.normalize('NFKC').trim():value;
      if(s===null||s==='')payload[key]=null;
      else{const year=Number.isInteger(s)?s:typeof s==='string'&&/^\d{4}(\.0+)?$/.test(s)?Number(s.slice(0,4)):NaN;if(!Number.isInteger(year)||year<1900||year>2200)throw new ApiError(400,'INVALID_VALUE','설립연도는 1900~2200 사이의 4자리 연도여야 합니다.');payload[key]=String(year);}
    }
    else if(key==='self_consultant')payload[key]=bool(value);
    else if(key==='diagnosis_need'){const v=typeof value==='string'?value.trim():value;if(v===null||v==='')payload[key]=null;else if(!['필요','불필요','미정'].includes(v))throw new ApiError(400,'INVALID_VALUE','기업진단 필요 여부는 필요·불필요·미정 중에서 고르세요.');else payload[key]=v;}
    // 유선상담 완료는 이력 저장(/call-logs)에서만 켠다. 여기서는 완료 취소(null)만 받는다.
    else if(key==='phone_consult_done_at'){if(value!==null&&value!=='')throw new ApiError(400,'INVALID_VALUE','유선상담 완료는 상담 이력 저장으로 표시합니다.');payload[key]=null;payload.phone_consult_by=null;}
    else if(key==='startup_stage'){
      const v=typeof value==='string'?value.normalize('NFKC').replace(/[∼〜]/g,'~').replace(/\s+/g,' ').trim():value;
      if(v===null||v==='')payload[key]=null;else if(!['1~3년 미만','4~7년 이내','7년 이상'].includes(v))throw new ApiError(400,'INVALID_VALUE','창업 연혁은 1~3년 미만·4~7년 이내·7년 이상 중에서 고르세요.');else payload[key]=v;
    }
    else if(key==='category_major'||key==='category_minor'){
      if(value===null||value==='')payload[key]=null;
      else{if(typeof value!=='string'&&!(typeof value==='number'&&Number.isFinite(value)))throw new ApiError(400,'INVALID_VALUE','분류는 100자 이내 텍스트여야 합니다.');payload[key]=text(String(value).replace(/\s+/g,' ').trim(),100)||null;}
    }
    // 진행 상태는 DB에서 NOT NULL. 빈 값은 '바꾸지 않음'으로 본다(새로 만들 때는 DB 기본값 '배정 대기').
    else if(key==='status'){const v=text(value,300);if(!v)delete payload[key];else payload[key]=v;}
    else if(['self_consultant_note','revenue','ir_hope_period'].includes(key)){if(value===null||value==='')payload[key]=null;else payload[key]=text(value,300)||null;}
    else payload[key]=text(value,key==='business_summary'?4000:300);
  }
  if((create||'business_name' in payload)&&!payload.business_name)throw new ApiError(400,'INVALID_VALUE','경영체명이 필요합니다.');
  return payload;
}
export function sessionPayload(body,{create=false,current=null}={}) {
  const payload=objectPayload(body,['kind','round_number','scheduled_on','remote','scheduled_time','appointment_confirmed','departure_base','confirmed_by','confirmed_at','report_status','report_note']);
  if('kind' in payload && !['diagnosis','consulting'].includes(payload.kind))throw new ApiError(400,'INVALID_VALUE','상담 유형을 확인하세요.');
  if('round_number' in payload && !Number.isInteger(payload.round_number))throw new ApiError(400,'INVALID_VALUE','회차는 정수여야 합니다.');
  const kind=payload.kind??current?.kind;
  const round=payload.round_number??current?.round_number;
  const changesIdentity=create||'kind' in payload||'round_number' in payload;
  if(changesIdentity&&(!kind||!round||round<1||round>(kind==='diagnosis'?1:3)))throw new ApiError(400,'INVALID_ROUND','진단은 1회, 컨설팅은 최대 3회까지 새로 등록할 수 있습니다.');
  if('scheduled_on' in payload) {
    if(payload.scheduled_on==='')payload.scheduled_on=null;
    if(payload.scheduled_on!==null) {
      const value=payload.scheduled_on;
      const m=typeof value==='string'?/^(\d{4})-(\d{2})-(\d{2})$/.exec(value):null;
      if(!m||!calendarDate(+m[1],+m[2],+m[3]))throw new ApiError(400,'INVALID_DATE','방문일은 유효한 날짜여야 합니다.');
    }
  }
  if('remote' in payload)payload.remote=bool(payload.remote);
  if('appointment_confirmed' in payload)payload.appointment_confirmed=bool(payload.appointment_confirmed);
  if('scheduled_time' in payload){if(payload.scheduled_time==='')payload.scheduled_time=null;if(payload.scheduled_time!==null&&(typeof payload.scheduled_time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(payload.scheduled_time)))throw new ApiError(400,'INVALID_TIME','방문 시간을 확인하세요.');}
  if('departure_base' in payload)payload.departure_base=text(payload.departure_base,300);
  if('report_status' in payload&&!['미제출','작성 중','검토 중','제출 완료'].includes(payload.report_status))throw new ApiError(400,'INVALID_VALUE','보고 상태를 확인하세요.');
  if('report_note' in payload)payload.report_note=text(payload.report_note,4000);
  // 약속 확정자·시각은 서버가 appointment_confirmed로만 정한다(다른 사람 이름으로 확정하거나 형식이 틀린 값이 DB까지 가지 않게).
  delete payload.confirmed_by;delete payload.confirmed_at;
  return payload;
}
export function profilePayload(body,actor,target) {
  assertAdmin(actor);
  const payload=objectPayload(body,['display_name','role','user_kind','company_id','approved','active','can_manage_people']);
  if('can_manage_people' in payload){if(actor.role!=='host')throw new ApiError(403,'HOST_REQUIRED','구성원 정보 관리 권한은 소유자(host)만 줄 수 있습니다.');payload.can_manage_people=bool(payload.can_manage_people);}
  if(actor.role!=='host'&&(target.role==='host'||payload.role==='host'))throw new ApiError(403,'HOST_REQUIRED','소유자 권한 변경은 host만 할 수 있습니다.');
  if('role' in payload&&!['host','admin','user'].includes(payload.role))throw new ApiError(400,'INVALID_VALUE','역할을 확인하세요.');
  if('user_kind' in payload&&!['consultant','client'].includes(payload.user_kind))throw new ApiError(400,'INVALID_VALUE','사용자 유형을 확인하세요.');
  if('company_id' in payload)payload.company_id=payload.company_id===null||payload.company_id===''?null:assertId(payload.company_id);
  if('approved' in payload)payload.approved=bool(payload.approved);
  if('active' in payload)payload.active=bool(payload.active);
  if('display_name' in payload)payload.display_name=text(payload.display_name,100,false);
  if(actor.id===target.id&&actor.role==='host'&&((payload.role&&payload.role!=='host')||payload.active===false||payload.approved===false))throw new ApiError(409,'HOST_SELF_PROTECTION','현재 host 자신의 승인·활성·소유자 권한은 해제할 수 없습니다.');
  return payload;
}

export const IR_EVENT_COLUMNS='id,round_number,kind,title,starts_at,note,created_at,updated_at';
export function irEventPayload(body,create=false){
  if(!body||typeof body!=='object'||Array.isArray(body))throw new ApiError(400,'INVALID_BODY','JSON 객체가 필요합니다.');
  const out={};
  if(create||'kind' in body){if(!['presentation','deadline','rehearsal','meeting'].includes(body.kind))throw new ApiError(400,'INVALID_VALUE','일정 유형을 확인하세요.');out.kind=body.kind;}
  if(create||'starts_at' in body){if(typeof body.starts_at!=='string'||Number.isNaN(Date.parse(body.starts_at)))throw new ApiError(400,'INVALID_VALUE','일정 일시를 확인하세요.');out.starts_at=new Date(body.starts_at).toISOString();}
  if('round_number' in body){const v=body.round_number;if(v===null||v==='')out.round_number=null;else if(!Number.isInteger(v)||v<1||v>999)throw new ApiError(400,'INVALID_VALUE','IR 회차는 1~999 사이의 정수여야 합니다.');else out.round_number=v;}
  if('title' in body)out.title=body.title==null||body.title===''?null:String(body.title).trim().slice(0,120);
  if('note' in body)out.note=body.note==null||body.note===''?null:String(body.note).slice(0,2000);
  if(create&&out.kind!=='meeting'&&!out.round_number)throw new ApiError(400,'INVALID_VALUE','IR 발표·마감·리허설은 회차를 입력하세요.');
  if(create&&out.kind==='meeting'&&!out.title)throw new ApiError(400,'INVALID_VALUE','미팅 이름을 입력하세요.');
  if(!create)out.updated_at=new Date().toISOString();
  return out;
}
