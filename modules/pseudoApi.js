const KEY='apfs-pseudo-v1';
import { validateVersionInput } from './reportVersions.js';
import { stageAfterAssign, stageFromReports } from './stageFlow.js';
import { handlePseudoAvailability, pseudoNotificationsFor, pseudoWeeklyRequest, pseudoIrMoved } from './pseudoAvailability.js';
import { normalizeIntakeDate } from './intakeDate.js';
import { makePseudoSeed, PSEUDO_SEED_VERSION } from './pseudoSeed.js';
import { handlePseudoPeople, logActivity, diffKeys } from './pseudoPeople.js';
import { handlePseudoConsultants, applyAssignment } from './pseudoConsultants.js';
import { simulateConsultantNotice } from './consultantNotice.js';
import { maskCompanyContacts, dropMaskedContacts } from './contactReveal.js';
import { handlePseudoOutreach } from './pseudoOutreach.js';
import { SITE_DEFAULTS, validTime } from './outreach.js';
import { weeklyUploadStatus } from './weeklyUpload.js';
import { handlePseudoTeam, withPseudoAssignments } from './pseudoTeam.js';
import { pseudoViewer } from './pseudoPeople.js';
import { consultantScope, scrubCompanyAssignments } from './teamScope.js';
import { callLogInput } from './phoneConsult.js';
import { planBulkAccess } from './accessBulk.js';
import { handlePseudoAccount } from './pseudoAccount.js';
import { upgradeSeed, withSeedHashes, notifyPseudoWrite, seedIdSet, countUserRecords } from './pseudoSync.js';
import { handlePseudoPersonPanel } from './pseudoPersonPanel.js'; // 사람 상세·IR 회차 고치기·미배정에서 빼기
import { handlePseudoApiKeys } from './pseudoApiKeys.js'; // 관리자 > 연동 키(가상: 값은 저장하지 않음)
import { purgeLegacyDemo } from './pseudoLegacyDemo.js'; // 버전 15: 예전 예시 기록 지우기(사람이 만든 기록은 남김)
import { IMPORT_FIELDS, sanitizeImportRow } from './companyImport.js';
// 엑셀 업로드 중복 기준: 서버(import_company_batch)와 같게. 이름은 소문자·공백·기호(-_.·/:()[]) 무시, 사업자번호는 숫자 10자리일 때만.
const importNameKey=v=>String(v??'').trim().toLowerCase().replace(/[\s\-_.·/:()[\]]/g,'');
const importBizKey=v=>{const x=String(v??'').replace(/\D/g,'');return x.length===10?x:''};
// 상담 회차 검사: 서버(lib/server/contracts.js sessionPayload)와 같은 규칙. 진단 1회, 컨설팅 1~3회, 같은 유형·회차는 경영체마다 하나.
function pseudoSessionInput(body,{current=null,siblings=[]}={}){
 const out={...body};delete out.id;delete out.company_id;delete out.created_at;
 if('round_number' in out&&typeof out.round_number==='string'&&/^\d+$/.test(out.round_number.trim()))out.round_number=Number(out.round_number);
 const create=!current,changes=create||'kind' in out||'round_number' in out;
 if('kind' in out&&!['diagnosis','consulting'].includes(out.kind))throw Error('상담 유형을 확인하세요.');
 if('round_number' in out&&!Number.isInteger(out.round_number))throw Error('회차는 정수여야 합니다.');
 const kind=out.kind??current?.kind,round=out.round_number??current?.round_number;
 if(changes){
  if(!kind||!Number.isInteger(round)||round<1||round>(kind==='diagnosis'?1:3))throw Error('진단은 1회, 컨설팅은 최대 3회까지 새로 등록할 수 있습니다.');
  if(siblings.some(s=>s.id!==current?.id&&s.kind===kind&&Number(s.round_number)===round))throw Error('같은 유형·회차가 이미 있습니다. 기존 기록을 확인하세요. 덮어쓰지 않았습니다.');
 }
 if('scheduled_on' in out){if(out.scheduled_on==='')out.scheduled_on=null;const v=out.scheduled_on;if(v!==null&&(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||Number.isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v))throw Error('방문일은 유효한 날짜여야 합니다.');}
 if('scheduled_time' in out){if(out.scheduled_time==='')out.scheduled_time=null;if(out.scheduled_time!==null&&(typeof out.scheduled_time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(out.scheduled_time)))throw Error('방문 시간을 확인하세요.');}
 return out;
}
// 경영체 고치기: 대구분·소구분·창업 연혁은 서버(companyPayload)와 같은 규칙
const STARTUP_STAGES=['1~3년 미만','4~7년 이내','7년 이상'];
function pseudoCompanyPatch(body){
 const out={...body};delete out.id;delete out.created_at;delete out.import_batch_id;
 if('startup_stage' in out){const v=out.startup_stage;if(v===null||v==='')out.startup_stage=null;else if(!STARTUP_STAGES.includes(v))throw Error('창업 연혁은 1~3년 미만·4~7년 이내·7년 이상 중에서 고르세요.');}
 for(const key of ['category_major','category_minor'])if(key in out){const v=out[key];if(v===null||v==='')out[key]=null;else{if(typeof v!=='string'&&typeof v!=='number')throw Error('텍스트 형식 또는 길이를 확인하세요.');const t=String(v).replace(/\s+/g,' ');if(t.length>100)throw Error('텍스트 형식 또는 길이를 확인하세요.');out[key]=t.trim()||null;}}
 return out;
}
const makeSeed=makePseudoSeed;
// 가상 데이터 읽기. 처음이면 빈 시작 데이터(가상 계정만). 예전(14 이하) 데이터면 예시 기록을 먼저 지운다. 예시 버전이 바뀌면 통째로 바꾸지 않고, 새 예시 기록만 더하고 손대지 않은 예시만 새 것으로(사람이 만든 기록은 남김).
function read(){let d;try{d=JSON.parse(localStorage.getItem(KEY)||'null')}catch{d=null}
 let grown=false;
 if(!d||!Array.isArray(d.companies)){d=freshSeed();grown=true}
 else if(d.seedVersion!==PSEUDO_SEED_VERSION){const seed=makeSeed();if((Number(d.seedVersion)||0)<15)d=purgeLegacyDemo(d,seed).data;d=upgradeSeed(d,seed,PSEUDO_SEED_VERSION);grown=true}
 if(!Array.isArray(d.emails))d.emails=[];if(!Array.isArray(d.consultants))d.consultants=[];if(!Array.isArray(d.reportVersions))d.reportVersions=[];if(!Array.isArray(d.consultantNotices))d.consultantNotices=[];if(!d.privacy)d.privacy={phone:'managers',email:'managers',region:'members',bio:'members',expertise:'members'};if(!Array.isArray(d.activity))d.activity=[];
 try{localStorage.setItem(KEY,JSON.stringify(d))}catch{/* 저장소 가득 */}if(grown)notifyPseudoWrite();return d}
const freshSeed=()=>withSeedHashes(makeSeed());
// 가상 데이터 저장(이 브라우저 사본)
// 저장: 이 브라우저 사본에 쓰고, 관리자 공유 가상 저장소에 바뀐 기록만 올린다(modules/pseudoSync.js · 공유를 켠 경우만).
function save(d){localStorage.setItem(KEY,JSON.stringify(d));notifyPseudoWrite()}
function pseudoSite(d){return {reply_to:d.mailReplyTo||SITE_DEFAULTS.reply_to,notify_time:validTime(d.notifyTime)?d.notifyTime:SITE_DEFAULTS.notify_time,notify_day_before:d.notifyDayBefore==='off'?'off':'on',availability_mail:d.availabilityMail==='on'?'on':'off',upload_compress:['auto','ask','off'].includes(d.uploadCompress)?d.uploadCompress:'auto',defaults:SITE_DEFAULTS,updated_at:null};}
function uid(k){return'p-'+k+'-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7)}
export function pseudoRequest(session,path,options={}){
 if(typeof window==='undefined')throw Error('시뮬레이션은 브라우저에서만 사용할 수 있습니다.');
 if(options.signal?.aborted)throw new DOMException('Aborted','AbortError');
 const d=read(),method=options.method||'GET',admin=session.pseudoMode==='admin';
 // 보는 사람(가상 프로필) 기준 범위: 관리자 전체, 팀장은 팀, 컨설턴트는 본인, 경영체 계정은 자기 경영체.
 const viewer=pseudoViewer(d,session),scope=admin?null:consultantScope(d.consultants||[],viewer),assigned=admin||!Array.isArray(d.teamAssignments)?[]:d.teamAssignments;
 const own=c=>!!c&&(viewer?.user_kind==='consultant'?!!scope&&(scope.has(c.consultant_id)||assigned.some(row=>row.company_id===c.id&&scope.has(row.consultant_id))):!!viewer?.company_id&&viewer.company_id===c.id);
 const body=dropMaskedContacts(options.body&&typeof options.body==='object'&&'intake_date' in options.body&&/^\/companies(\/[^/]+)?$/.test(path)?{...options.body,intake_date:normalizeIntakeDate(options.body.intake_date,options.body.program_year)||null}:(options.body||{}));
 let out;const cp=path.match(/^\/companies\/([^/?]+)(?:\/(sessions|emails))?/);
 const handled=handlePseudoApiKeys(d,session,path,method,body)||handlePseudoPersonPanel(d,session,path,method,body)||handlePseudoAccount(d,session,path,method,body)||handlePseudoPeople(d,session,path,method,body)||handlePseudoConsultants(d,session,path,method,body)||handlePseudoOutreach(d,session,path,method,body)||handlePseudoTeam(d,session,path,method,body);
 const snap=method!=='GET'?{companies:Object.fromEntries(d.companies.map(c=>[c.id,JSON.stringify(c)])),sessions:Object.fromEntries(d.sessions.map(c=>[c.id,JSON.stringify(c)]))}:null;
 if(handled){out=handled.out;if(handled.changed)save(d)}
 else if(path==='/companies'&&method==='GET')out=withPseudoAssignments(d,d.companies.filter(c=>!c.archived_at&&(admin||own(c))).map(maskCompanyContacts)).map(c=>scrubCompanyAssignments(c,scope,viewer?.id));
 else if(path==='/report-versions'&&method==='GET')out=d.reportVersions.filter(v=>admin||own(d.companies.find(c=>c.id===v.company_id))).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
 else if(/^\/companies\/[^/]+\/report-versions$/.test(path)){
  const cid=path.split('/')[2],company=d.companies.find(c=>c.id===cid);
  if(!company||!(admin||own(company)))throw Error('항목을 찾을 수 없거나 접근할 수 없습니다.');
  if(method==='GET')out=d.reportVersions.filter(v=>v.company_id===cid).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
  else if(method==='POST'){
   if(company.status==='포기')throw Error('포기 처리된 기업에는 보고서를 추가할 수 없습니다.');
   const problem=validateVersionInput(body,cid);if(problem)throw Error(problem);
   out={id:uid('rv'),company_id:cid,kind:body.kind,round_completed:body.kind==='consulting'?Number(body.round_completed):null,file_name:String(body.file_name).slice(0,240),file_size:Number(body.file_size)||0,uploaded_by:admin?'p-admin':'p-user',uploaded_by_name:admin?'가상 관리자':'가상 컨설턴트',created_at:new Date().toISOString()};
   d.reportVersions.unshift(out);{const c=d.companies.find(x=>x.id===cid);if(c){const next=stageFromReports(c.status,d.reportVersions.filter(v=>v.company_id===cid));if(next!==c.status){c.status=next;c.updated_at=new Date().toISOString();}}}save(d);
  }
 }
 else if(/^\/companies\/[^/]+\/contact-reveal$/.test(path)&&method==='POST'){
  const cid=path.split('/')[2],company=d.companies.find(c=>c.id===cid);
  if(!company||!(admin||own(company)))throw Error('연락처를 볼 권한이 없습니다.');
  const at=new Date().toISOString();
  if(!Array.isArray(d.contactReveals))d.contactReveals=[];
  d.contactReveals=[{id:uid('reveal'),company_id:cid,actor_id:admin?'p-admin':'p-user',actor_name:admin?'가상 관리자':'가상 컨설턴트',created_at:at},...d.contactReveals].slice(0,500);
  save(d);
  out={representative_name:company.representative_name||'',representative_phone:company.representative_phone||'',contact_name:company.contact_name||'',contact_phone:company.contact_phone||'',revealed_at:at};
 }
 else if(/^\/companies\/[^/]+\/contact-reveals$/.test(path)&&method==='GET'){
  if(!admin)throw Error('관리자만 열람 기록을 볼 수 있습니다.');
  const cid=path.split('/')[2];out=(d.contactReveals||[]).filter(item=>item.company_id===cid).slice(0,20);
 }
 else if(/^\/report-versions\/[^/]+\/download$/.test(path))out=null;
 else if(/^\/report-versions\/[^/]+$/.test(path)&&method==='DELETE'){if(!admin)throw Error('관리자만 보고서를 지울 수 있습니다.');const vid=path.split('/')[2];if(!d.reportVersions.some(v=>v.id===vid))throw Error('보고서를 찾을 수 없습니다.');d.reportVersions=d.reportVersions.filter(v=>v.id!==vid);save(d);out={id:vid,deleted:true};}
 else if(path==='/consultant-notices'&&method==='GET')out=admin?[...d.consultantNotices]:[];
 // 컨설턴트 안내 메일: Pseudo에서는 실제로 보내지 않고 발송 기록만 남긴다.
 else if(path==='/consultant-notices'&&method==='POST'){if(!admin)throw Error('가상 관리자만 안내 메일을 보낼 수 있습니다.');out=simulateConsultantNotice(d,body.consultant_id,{id:uid('cn')});save(d)}
 else if(path==='/delivery-history'&&method==='GET')out=admin?[...d.emails].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))):[];
 else if(path==='/pseudo-ai-runs'&&method==='GET'){let changed=false;for(const run of d.aiRuns||[]){if(run.simulated&&['queued','running'].includes(run.status)&&Date.now()>=Date.parse(run.started_at)+run.simulate_ms){run.status='completed';run.finished_at=new Date(Date.parse(run.started_at)+run.simulate_ms).toISOString();changed=true;}else if(run.simulated&&run.status==='queued'&&Date.now()>=Date.parse(run.started_at)+2500){run.status='running';changed=true;}}if(changed)save(d);out=(d.aiRuns||[]).filter(run=>admin||own(d.companies.find(c=>c.id===run.company_id)));}
 else if(path.startsWith('/pseudo-ai-runs/')&&method==='DELETE'){const runId=decodeURIComponent(path.split('/')[2]||'');d.aiRuns=(d.aiRuns||[]).filter(run=>run.id!==runId);save(d);out={ok:true};}
 else if(path==='/pseudo-ai-runs'&&method==='POST'){d.aiRuns=[body,...(d.aiRuns||[]).filter(run=>run.id!==body.id)].sort((a,b)=>b.started_at.localeCompare(a.started_at));save(d);out=body;}
 else if(path==='/settings/site'&&method==='GET')out=pseudoSite(d);
 else if(path==='/settings/site'&&method==='PUT'){if(!admin)throw Error('관리자만 바꿀 수 있습니다.');if(body?.upload_compress!==undefined){if(!['auto','ask','off'].includes(body.upload_compress))throw Error('용량 줄이기 설정을 확인해 주세요.');d.uploadCompress=body.upload_compress;}if(body?.availability_mail!==undefined)d.availabilityMail=body.availability_mail==='on'||body.availability_mail===true?'on':'off';if(body?.reply_to!==undefined){const v=String(body.reply_to||'').trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))throw Error('회신 받을 이메일 주소를 확인해 주세요.');d.mailReplyTo=v;}if(body?.notify_time!==undefined){if(!validTime(body.notify_time))throw Error('알림 시각을 00:00~23:59로 적어 주세요.');d.notifyTime=body.notify_time;}if(body?.notify_day_before!==undefined)d.notifyDayBefore=body.notify_day_before==='off'?'off':'on';save(d);out=pseudoSite(d);}
 else if(path==='/settings/site/reset'&&method==='POST'){if(!admin)throw Error('관리자만 바꿀 수 있습니다.');delete d.mailReplyTo;delete d.notifyTime;delete d.notifyDayBefore;save(d);out=pseudoSite(d);}
 else if(path==='/notifications'&&method==='GET'){if(!admin&&pseudoWeeklyRequest(d,viewer))save(d);const mine=pseudoNotificationsFor(d,viewer,admin);const items=[...mine].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))).slice(0,30);out={items,unread:mine.filter(n=>!n.read_at).length};}
 else if(path.split('?')[0]==='/availability'){const r=handlePseudoAvailability(d,viewer,admin,method,new URLSearchParams(path.split('?')[1]||''),body);out=r.out;if(r.changed)save(d);}
 else if(path==='/notifications/read'&&method==='POST'){const at=new Date().toISOString();const mine=new Set(pseudoNotificationsFor(d,viewer,admin).map(n=>n.id));for(const n of d.notifications||[])if(mine.has(n.id)&&!n.read_at&&(body?.all||(body?.ids||[]).includes(n.id)))n.read_at=at;save(d);out={ok:true};}
 else if(path==='/settings/mail'&&method==='GET')out={reply_to:d.mailReplyTo||'sasurae@intw.co.kr',updated_at:null};
 else if(path==='/settings/mail'&&method==='PUT'){if(!admin)throw Error('관리자만 바꿀 수 있습니다.');const v=String(body?.reply_to||'').trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))throw Error('회신 받을 이메일 주소를 확인해 주세요.');d.mailReplyTo=v;save(d);out={reply_to:v};}
 else if(path==='/profiles'&&method==='GET')out=admin?d.profiles:[];
 else if(path==='/sessions'&&method==='GET')out=d.sessions.filter(s=>admin||own(d.companies.find(c=>c.id===s.company_id)));
 else if(path==='/companies/import-history'&&method==='GET')out=admin?d.batches:[];
 else if(path==='/weekly-upload'&&method==='GET'){if(!admin)throw Error('관리자만 확인할 수 있습니다.');out=weeklyUploadStatus({batches:d.batches,skips:d.weeklySkips||[],companies:d.companies});}
 else if(path==='/weekly-upload/skip'&&method==='POST'){if(!admin)throw Error('관리자만 건너뛸 수 있습니다.');const now=weeklyUploadStatus({batches:d.batches,companies:d.companies});d.weeklySkips=[{week_start:now.week_start,reason:String(body?.reason||'').trim().slice(0,200),skipped_by:'가상 관리자',created_at:new Date().toISOString()},...(d.weeklySkips||[]).filter(item=>item.week_start!==now.week_start)];save(d);out=weeklyUploadStatus({batches:d.batches,skips:d.weeklySkips,companies:d.companies});}
 else if(path==='/weekly-upload/skip'&&method==='DELETE'){if(!admin)throw Error('관리자만 되돌릴 수 있습니다.');const now=weeklyUploadStatus({batches:d.batches,companies:d.companies});d.weeklySkips=(d.weeklySkips||[]).filter(item=>item.week_start!==now.week_start);save(d);out=weeklyUploadStatus({batches:d.batches,skips:d.weeklySkips,companies:d.companies});}
 else if(path.startsWith('/audit'))out=admin?d.audits:[];
 else if(path==='/companies/import'&&method==='POST'){
  if(!admin)throw Error('엑셀 업로드는 관리자만 할 수 있습니다.');
  if(!Array.isArray(body.rows)||!body.rows.length)throw Error('올릴 엑셀 행을 읽지 못했습니다. 파일을 다시 선택해 주세요.');
  let inserted=0,duplicate=0,invalid=0;
  // batch_id가 없어도 경영체와 이력이 같은 id로 묶여야 되돌리기가 된다. 행은 서버처럼 허용된 칸만 받고 다시 검사한다(id 등 덮어쓰기 막기).
  const bid=body.batch_id||uid('batch');
  const names=new Set(d.companies.map(c=>importNameKey(c.business_name)).filter(Boolean)),bizs=new Set(d.companies.map(c=>importBizKey(c.business_registration_number)).filter(Boolean));
  for(const raw of body.rows){
   if(!raw||typeof raw!=='object'||Array.isArray(raw)||raw._invalid){invalid++;continue}
   const picked={};for(const key of IMPORT_FIELDS)if(key in raw&&key!=='source_payload')picked[key]=raw[key];
   const {values,errors}=sanitizeImportRow(picked);
   if(errors.length||!values.business_name){invalid++;continue}
   if(raw.source_payload&&typeof raw.source_payload==='object'&&!Array.isArray(raw.source_payload))values.source_payload=Object.fromEntries(Object.entries(raw.source_payload).slice(0,60).map(([k,v])=>[String(k).slice(0,120),String(v??'').slice(0,400)]));
   const name=importNameKey(values.business_name),biz=importBizKey(values.business_registration_number);
   if(names.has(name)||(biz&&bizs.has(biz))){duplicate++;continue}
   names.add(name);if(biz)bizs.add(biz);
   const at=new Date().toISOString();
   d.companies.unshift({id:uid('company'),...values,ir_direct:values.ir_direct===true,assigned_consultant_id:null,consultant_id:null,status:values.status||'배정 대기',import_batch_id:bid,created_at:at,updated_at:at});inserted++}
  const old=d.batches.find(x=>x.id===bid);if(old){old.inserted_count+=inserted;old.duplicate_count+=duplicate;old.invalid_count+=invalid}else d.batches.unshift({id:bid,source_filename:body.filename||'시뮬레이션 파일',uploaded_by:admin?'가상 관리자':'가상 사용자',created_at:new Date().toISOString(),received_count:body.received_count||body.rows?.length||0,inserted_count:inserted,duplicate_count:duplicate,invalid_count:invalid,undone_at:null});save(d);out={inserted,skipped_duplicate:duplicate,invalid,received:(body.rows||[]).length}
 }
 else if(path==='/companies/import-undo'&&method==='POST'){
  // 서버(undo_company_import_batch)와 같게: 관리자만, 한 번만, 업로드 5분 뒤에 고친 경영체(직후의 IR 회차 지정 등은 업로드의 일부)나 회차가 연결된 경영체가 있으면 막는다.
  if(!admin)throw Error('업로드 되돌리기는 관리자만 할 수 있습니다.');
  const b=d.batches.find(x=>x.id===body.batch_id);if(!b)throw Error('시뮬레이션 업로드를 찾을 수 없습니다.');
  if(b.undone_at)throw Error('이미 되돌린 업로드입니다.');
  const rows=d.companies.filter(c=>c.import_batch_id===b.id);
  if(rows.some(c=>(c.updated_at&&c.created_at&&Date.parse(c.updated_at)-Date.parse(c.created_at)>5*60000)||d.sessions.some(s=>s.company_id===c.id)))throw Error('이 업로드에 이미 수정되었거나 회차가 연결된 경영체가 있어 안전하게 취소할 수 없습니다.');
  const at=new Date().toISOString();d.companies=d.companies.filter(c=>c.import_batch_id!==b.id);b.undone_at=at;save(d);out={batch_id:b.id,deleted:rows.length,undone_at:at,undone:true}}
 else if(path==='/companies'&&method==='POST'){if(!admin)throw Error('경영체 등록은 관리자만 할 수 있습니다.');out={id:uid('company'),assigned_consultant_id:null,consultant_id:null,...applyAssignment(d,admin?body:{...body,consultant_id:undefined,assigned_consultant_id:'p-user'}),status:admin?body.status:'등록 검토',created_at:new Date().toISOString(),pseudo_pending:!admin};d.companies.unshift(out);save(d)}
 else if(cp&&cp[2]==='emails'&&method==='GET'){if(!session.pseudoMode)throw Error('Pseudo 미리보기에서만 테스트 발송 내역을 확인할 수 있습니다.');out=d.emails.filter(item=>item.company_id===cp[1]).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))}
 else if(/^\/companies\/[^/]+\/call-logs\/[^/]+$/.test(path)&&method==='DELETE'){
  if(!admin)throw Error('관리자만 유선상담 기록을 지울 수 있습니다.');
  const [,,cid,,logId]=path.split('/');const company=d.companies.find(c=>c.id===cid);if(!company)throw Error('경영체를 찾을 수 없습니다.');
  d.callLogs=(d.callLogs||[]).filter(x=>!(x.id===logId&&x.company_id===cid));
  const remaining=d.callLogs.filter(x=>x.company_id===cid).length;if(!remaining){company.phone_consult_done_at=null;company.phone_consult_by=null;}
  save(d);out={id:logId,deleted:true,remaining,company:remaining?null:company};
 }
 else if(/^\/companies\/[^/]+\/call-logs$/.test(path)){
  if(!admin)throw Error('관리자만 유선상담 이력을 볼 수 있습니다.');
  const cid=path.split('/')[2],company=d.companies.find(c=>c.id===cid);if(!company)throw Error('경영체를 찾을 수 없습니다.');
  if(!Array.isArray(d.callLogs))d.callLogs=[];
  if(method==='GET')out=d.callLogs.filter(x=>x.company_id===cid).sort((a,b)=>String(b.called_at).localeCompare(String(a.called_at)));
  else if(method==='POST'){const input=callLogInput(options.body||{}),now=new Date().toISOString();const log={id:uid('call'),company_id:cid,called_at:now,actor_id:'p-admin',actor_name:'가상 관리자',note:input.note,filled_fields:input.filled_fields,marked_done:input.mark_done,created_at:now};d.callLogs.unshift(log);if(input.mark_done){company.phone_consult_done_at=now;company.phone_consult_by='p-admin';}save(d);out={log,company:input.mark_done?company:null};}
  else throw Error('지원하지 않는 요청입니다.');
 }
 else if(cp&&cp[2]==='emails'&&method==='POST'){if(!session.pseudoMode)throw Error('Pseudo 미리보기에서만 테스트 메일을 보낼 수 있습니다.');if(d.companies.find(c=>c.id===cp[1])?.status==='포기')throw Error('포기 처리된 기업에는 메일을 보낼 수 없습니다.');const sendNumber=d.emails.filter(item=>item.company_id===cp[1]&&item.status==='sent').length+1;out={id:uid('email'),company_id:cp[1],actor_id:'p-admin',recipient:body.recipient,subject:body.subject,body:body.body,send_number:sendNumber,is_resend:sendNumber>1,status:'sent',sent_at:body.sent_at||new Date().toISOString(),created_at:new Date().toISOString(),provider_email_id:body.provider_email_id||null,error_message:null,pseudo_test:true};d.emails.unshift(out);save(d)}
 else if(cp&&cp[2]==='sessions'&&method==='GET'){if(!admin&&!own(d.companies.find(c=>c.id===cp[1])))throw Error('가상 계정에 배정되지 않은 경영체입니다.');out=d.sessions.filter(s=>s.company_id===cp[1])}
 else if(cp&&cp[2]&&method==='POST'){const company=d.companies.find(c=>c.id===cp[1]);if(!company||!(admin||own(company)))throw Error('경영체를 찾을 수 없거나 회차를 등록할 권한이 없습니다.');if(company.status==='포기')throw Error('포기 처리된 기업에는 새 회차를 등록할 수 없습니다.');const input=pseudoSessionInput(body,{siblings:d.sessions.filter(s=>s.company_id===cp[1])});out={...input,id:uid('session'),company_id:cp[1],created_at:new Date().toISOString()};d.sessions.push(out);save(d)}
 else if(cp&&!cp[2]&&method==='GET'){out=d.companies.find(c=>c.id===cp[1]);if(!out||(!admin&&!own(out)))throw Error('경영체를 찾을 수 없습니다.');out=scrubCompanyAssignments(out,scope,viewer?.id)}
 else if(cp&&!cp[2]&&method==='PATCH'){if(!admin)throw Error('Pseudo User는 관리자 정보 수정 권한이 없습니다.');const current=d.companies.find(c=>c.id===cp[1]);if(current&&body&&body.ir_round&&body.ir_round!==current.ir_round&&body.ir_scheduled_at===undefined){const ev=(d.irEvents||[]).find(x=>x.kind==='presentation'&&Number(x.round_number)===Number(body.ir_round)&&x.starts_at);if(ev)body.ir_scheduled_at=ev.starts_at;}if(current?.status==='포기'&&body.status&&body.status!=='포기'&&body.status!=='배정 대기')throw Error('포기 기업은 포기 해제 후 배정 대기로만 복귀할 수 있습니다.');if(current?.status==='포기'&&(body.ir_confirmed===true||body.ir_scheduled_at))throw Error('포기 처리된 기업에는 IR 확정이나 일정을 등록할 수 없습니다.');if(body.status==='포기'){body.ir_confirmed=false;body.ir_confirmed_at=null;body.ir_scheduled_at=null;}const i=d.companies.findIndex(c=>c.id===cp[1]);if(i<0)throw Error('경영체를 찾을 수 없습니다.');{const before=d.companies[i];const merged={...before,...applyAssignment(d,pseudoCompanyPatch(body),before)};if(!('status' in body))merged.status=stageAfterAssign(before,merged);d.companies[i]=merged;}out=d.companies[i];save(d)}
 else if(cp&&!cp[2]&&method==='DELETE'){if(!admin)throw Error('Pseudo User는 삭제 권한이 없습니다.');if(d.sessions.some(s=>s.company_id===cp[1]))throw Error('연결된 상담 회차가 있어 경영체 삭제를 차단했습니다. 기존 기록을 먼저 검토하세요.');d.companies=d.companies.filter(c=>c.id!==cp[1]);save(d);out={id:cp[1],deleted:true}}
 else if(/^\/sessions\/[^/]+\/report$/.test(path)&&method==='GET'){const item=d.sessions.find(x=>x.id===path.split('/')[2]);out=item?.report_file_name?{name:item.report_file_name,size:item.report_file_size,uploaded_at:item.report_file_uploaded_at,url:'#pseudo-download'}:null}
 else if(/^\/sessions\/[^/]+\/report$/.test(path)&&method==='POST'){const item=d.sessions.find(x=>x.id===path.split('/')[2]);if(d.companies.find(c=>c.id===item?.company_id)?.status==='포기')throw Error('포기 처리된 기업에는 보고서를 추가할 수 없습니다.');if(!item||!body.name)throw Error('가상 보고서 파일을 찾을 수 없습니다.');item.report_file_name=body.name;item.report_file_size=body.file_size;item.report_file_uploaded_at=new Date().toISOString();save(d);out={name:item.report_file_name,size:item.report_file_size,uploaded_at:item.report_file_uploaded_at}}
 else if(path.startsWith('/sessions/')&&method==='PATCH'){const session=d.sessions.find(s=>s.id===path.split('/')[2]);if(d.companies.find(c=>c.id===session?.company_id)?.status==='포기')throw Error('포기 처리된 기업의 회차는 수정할 수 없습니다.');const i=d.sessions.findIndex(s=>s.id===path.split('/')[2]);if(i<0)throw Error('회차를 찾을 수 없습니다.');d.sessions[i]={...d.sessions[i],...pseudoSessionInput(body,{current:d.sessions[i],siblings:d.sessions.filter(s=>s.company_id===d.sessions[i].company_id)})};out=d.sessions[i];save(d)}
 else if(path.startsWith('/sessions/')&&method==='DELETE'){if(!admin)throw Error('Pseudo User는 삭제 권한이 없습니다.');d.sessions=d.sessions.filter(s=>s.id!==path.split('/')[2]);save(d);out={deleted:true}}
 else if(path==='/profiles/bulk'&&method==='POST'){if(!admin)throw Error('가상 관리자만 권한을 바꿀 수 있습니다.');const targets=d.profiles.filter(p=>(body.ids||[]).includes(p.id));const plan=planBulkAccess(viewer,targets,body.patch);if(plan.error)throw Error(plan.error);for(const item of plan.apply){const p=d.profiles.find(x=>x.id===item.id);const before={...p};Object.assign(p,item.payload);if(item.payload.approved===true)p.email_unconfirmed=false;logActivity(d,session,{table_name:'profiles',row_id:p.id,action:'UPDATE',old_row:before,new_row:{...p},changed_keys:diffKeys(before,p)});}save(d);out={done:plan.apply.map(x=>x.id),failed:plan.skipped}}
 else if(path.startsWith('/profiles/')&&method==='PATCH'){if(!admin)throw Error('가상 관리자만 계정 설정을 바꿀 수 있습니다.');const p=d.profiles.find(x=>x.id===path.split('/')[2]);if(!p)throw Error('가상 계정을 찾을 수 없습니다.');const before={...p};Object.assign(p,body);if(body.approved===true)p.email_unconfirmed=false;logActivity(d,session,{table_name:'profiles',row_id:p.id,action:'UPDATE',old_row:before,new_row:{...p},changed_keys:diffKeys(before,p)});save(d);out=p}
 else if(path.startsWith('/ir-events')){
  if(!admin&&!(path==='/ir-events'&&method==='GET'))throw Error('가상 관리자만 IR 일정을 관리할 수 있습니다.');
  if(!Array.isArray(d.irEvents))d.irEvents=[];
  const eid=path.split('/')[2];
  if(!eid&&method==='GET')out=[...d.irEvents].sort((a,b)=>a.starts_at.localeCompare(b.starts_at));
  else if(!eid&&method==='POST'){out={id:uid('ir'),round_number:null,title:null,note:null,...body,created_at:new Date().toISOString()};d.irEvents.push(out);}
  else{const e=d.irEvents.find(x=>x.id===eid);if(!e)throw Error('IR 일정을 찾을 수 없습니다.');
   if(method==='DELETE'){d.irEvents=d.irEvents.filter(x=>x.id!==eid);out={id:eid};}else{const before=e.starts_at;Object.assign(e,body,{updated_at:new Date().toISOString()});out=e;pseudoIrMoved(d,e,before);}}
  if(method!=='GET')save(d);
 }
 else out=[];
 if(snap){let n=0;for(const [key,table] of [['companies','companies'],['sessions','consultation_sessions']]){const now=Object.fromEntries(d[key].map(c=>[c.id,c]));for(const id of Object.keys(now)){const row=now[id];const before=snap[key][id]?JSON.parse(snap[key][id]):null;if(!before){logActivity(d,session,{table_name:table,row_id:id,company_id:key==='companies'?id:row.company_id,action:'INSERT',old_row:null,new_row:row});n++}else if(JSON.stringify(row)!==snap[key][id]){if(row.updated_at===before.updated_at)row.updated_at=new Date().toISOString();logActivity(d,session,{table_name:table,row_id:id,company_id:key==='companies'?id:row.company_id,action:'UPDATE',old_row:before,new_row:row,changed_keys:diffKeys(before,row).filter(k=>k!=='updated_at')});n++}}for(const id of Object.keys(snap[key]))if(!now[id]){const before=JSON.parse(snap[key][id]);logActivity(d,session,{table_name:table,row_id:id,company_id:key==='companies'?id:before.company_id,action:'DELETE',old_row:before,new_row:null});n++}}if(n)save(d)}
 return options.includeMeta?{data:out,capabilities:{audit:true}}:out
}
// 로그인 없는 미리보기(공유 안 함)에서만 쓰는 이 브라우저 사본 되돌리기. 공유 가상 데이터는 pseudoSync.resetSharedPseudo(관리자, 서버 백업 뒤).
export function resetPseudoData(){localStorage.removeItem(KEY)}
// 공유 저장소용: 새 예시 데이터(손대지 않은 예시 지문 포함), 예시 id 모음, 사람이 추가한 기록 수
export function pseudoSeedData(){return freshSeed()}
export function pseudoSeedInfo(){let d=null;try{d=JSON.parse(localStorage.getItem(KEY)||'null')}catch{/* 없음 */}return {seedIds:seedIdSet(makeSeed()),seedHashes:d?.seedHashes||{}}}
export function pseudoUserRecordCount(){return countUserRecords(read(),makeSeed())}
// 실제 명단 구조 복사(관리자, modules/pseudoRealRoster)와 '보는 사람' 목록에 쓰는 읽기·쓰기
export function readPseudoData(){return read()}
export function writePseudoData(next){localStorage.setItem(KEY,JSON.stringify({...next,seedVersion:PSEUDO_SEED_VERSION}));notifyPseudoWrite()}
