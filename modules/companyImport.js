import { normalizeIntakeDate } from './intakeDate.js';
// Shared importer whitelist. PII columns are ingested only by the authenticated admin import API.
export const IMPORT_LIMITS = Object.freeze({ maxRows: 500, batchRows: 20, maxFileBytes: 5 * 1024 * 1024 });
export const IMPORT_FIELDS = Object.freeze([
  'business_name','business_registration_number','founded_year','theme','program_year','presentation_date','intake_date','status','ir_direct','reapplicant',
  'representative_name','representative_phone','representative_email','representative_birth_year','representative_gender',
  'contact_name','contact_phone','contact_email','address','business_summary','revenue_2024','notes','intween_notes','source_payload'
]);
export const FIELD_LABELS = Object.freeze({
  business_name:'경영체명',business_registration_number:'사업자번호',founded_year:'설립연도',theme:'테마',program_year:'진행연도',presentation_date:'발표 일정',intake_date:'접수일자',status:'진행상황',ir_direct:'IR 직행',reapplicant:'재도전',
  representative_name:'대표자 이름',representative_phone:'대표자 연락처',representative_email:'대표자 이메일',representative_birth_year:'생년',representative_gender:'성별',
  contact_name:'담당자 이름',contact_phone:'담당자 연락처',contact_email:'담당자 이메일',address:'주소',business_summary:'사업 개요',revenue_2024:'2024 매출액',notes:'특이사항',intween_notes:'인트윈 확인사항'
});
// 머리글 비교용: 전각·줄바꿈·BOM·폭 없는 공백·필수 표시(*, ※)·괄호 등을 걷어 낸다.
const norm = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s\u200b-\u200d\u2060\ufeff\-_.·•/:()[\]{}<>*※'"’‘“”,]/g, '');
const ALIASES = {
  business_name:['기업명','회사명','경영체명','업체명','상호','상호명','사업체명','법인명','경영체','기업','업체'],
  business_registration_number:['사업자번호','사업자등록번호','사업자등록no','사업자reg','사업자등록','사업자no','사업자'],
  founded_year:['설립연도','설립년도','창업연도','창업년도','설립','설립일','설립일자'],theme:['테마','분야'],
  program_year:['사업연도','진행연도','지원연도','연도'],presentation_date:['발표일정','발표일','발표'],intake_date:['접수주차','접수일','접수일자','접수'],
  status:['상태','진행상황','진행상태'],ir_direct:['컨설팅구분','지원구분','ir직행','ir직행여부','직행','지원유형','컨설팅유형','구분','ir'],reapplicant:['재도전','재신청'],
  representative_name:['대표이름','대표자명','대표명','대표자이름','대표자성명','대표성명','대표자'],
  representative_phone:['대표핸드폰','대표휴대전화','대표연락처','대표전화','대표자연락처','대표자핸드폰','대표자휴대전화','대표자전화','대표휴대폰','대표자휴대폰','대표핸드폰번호','대표자핸드폰번호','대표휴대폰번호','대표자휴대폰번호','대표전화번호','대표자전화번호','대표자연락처휴대폰','대표연락처휴대폰','대표자hp','대표hp','연락처','휴대폰','핸드폰','휴대전화','전화번호','전화'],
  representative_email:['대표이메일','대표e메일','대표메일','대표자메일','대표자이메일','대표자e메일','대표email','대표자email','대표메일주소','대표자메일주소','대표자이메일주소','이메일','e메일','메일','email'],
  representative_birth_year:['생년','생년월일','대표생년','대표생년월일','대표자생년','대표자생년월일'],representative_gender:['성별','대표성별','대표자성별'],
  contact_name:['담당자이름','담당자명','담당자명직책','담당자직책','담당자성명','담당자'],contact_phone:['담당자핸드폰','담당자휴대전화','담당자연락처','담당자휴대폰','담당자전화','담당자전화번호','담당자hp'],contact_email:['담당자이메일','담당자e메일','담당자메일','담당자email'],
  address:['주소','사업장주소','경영체주소','상세주소'],business_summary:['개념','사업개요','경영체개요','사업내용','사업내용주요제품등','주요제품'],revenue_2024:['24년매출액','2024년매출액','매출액'],
  notes:['특이사항','특이사항메모','비고'],intween_notes:['인트윈확인사항','인트윈메모','내부확인사항','초기사전진단유선상담','초기사전진단','유선상담','유선상담메모']
};
const ALIAS_LOOKUP = new Map(Object.entries(ALIASES).flatMap(([field,names])=>names.map(name=>[norm(name),field])));
// 머리글 → 항목. 그대로 못 찾으면 괄호 속 설명을 빼고 다시 찾는다(예: '대표자 연락처(휴대폰)').
const headerKey=label=>{const key=norm(label);if(ALIAS_LOOKUP.has(key))return key;const bare=norm(String(label??'').normalize('NFKC').replace(/\([^)]*\)|\[[^\]]*\]/g,''));return ALIAS_LOOKUP.has(bare)?bare:key;};
const fieldOfHeader=label=>ALIAS_LOOKUP.get(headerKey(label));
const SENSITIVE = /주민등록번호|주민번호|계좌|카드번호|전체생년월일|비밀번호|password|accountnumber|ssn/i;
// 같은 경영체 판단용 이름: (주)·㈜·주식회사·농업회사법인·영농조합법인 등 법인 표기와 띄어쓰기·기호를 뺀다.
export function normalizeName(value) { return String(value ?? '').normalize('NFKC').toLowerCase().replace(/\((주|유|사|농|영|합)\)|주식회사|유한회사|유한책임회사|합자회사|합명회사|사단법인|재단법인|농업회사법인|어업회사법인|영농조합법인|영어조합법인|농업법인/g,'').replace(/[\s\-_.,·/:()[\]'’‘”"“&]/g,''); }
// 숫자 칸으로 읽혀 '1018100001.0'이 된 값도 10자리로 본다.
export function normalizeBizNo(value) { const digits=String(value ?? '').normalize('NFKC').trim().replace(/\.0+$/,'').replace(/\D/g,''); return digits.length===10?digits:''; }
export const formatBizNo = digits => `${digits.slice(0,3)}-${digits.slice(3,5)}-${digits.slice(5)}`;
export function maskBizNo(value) { return String(value ?? '').trim(); }
// 같은 항목에 맞는 열이 여럿이면 별칭 목록에서 앞선(더 분명한) 이름을 고른다.
// 예: 실제 경영체목록의 '구분'은 순번이고 '컨설팅구분'이 컨설팅/IR 직행이다 → '컨설팅구분'을 쓴다.
const aliasRank=(field,label)=>ALIASES[field].map(norm).indexOf(headerKey(label));
export function mapHeaders(headers) {
  const fieldByColumn={},mapped=[],ignored=[],best={};
  headers.forEach((raw,index)=>{const label=String(raw ?? '').trim(); if(!label)return;
    if(SENSITIVE.test(label.normalize('NFKC'))){ignored.push({index,label,reason:'민감 식별 정보는 가져오지 않습니다'});return;}
    const field=fieldOfHeader(label); if(!field){ignored.push({index,label,reason:'사용하지 않는 열'});return;}
    const rank=aliasRank(field,label);
    if(best[field]&&best[field].rank<=rank){ignored.push({index,label,reason:`${best[field].label} 열을 씀`});return;}
    if(best[field])ignored.push({index:best[field].index,label:best[field].label,reason:`${label} 열을 씀`});
    best[field]={index,label,rank};
  });
  for(const [field,{index,label}] of Object.entries(best)){fieldByColumn[index]=field;mapped.push({index,label,field});}
  mapped.sort((a,b)=>a.index-b.index);ignored.sort((a,b)=>a.index-b.index);
  return {fieldByColumn,mapped,ignored};
}
// 설립연도는 엑셀마다 모양이 달라 느슨하게 읽는다. 읽지 못하면 null(행은 버리지 않고 빈칸 + 경고).
// 4자리 연도 · YYYY.MM.DD · YYYY-MM-DD · M/D/YY · M/D/YYYY · 엑셀 일련번호 · "18년" 을 연도로 바꾼다.
// 두 자리 연도(yy)는 올해 yy 이하면 20yy, 넘으면 19yy.
export function parseFoundedYear(value, now = new Date()) {
  const thisYear = now.getFullYear(), thisYY = thisYear % 100;
  const inRange = y => Number.isInteger(y) && y >= 1900 && y <= thisYear ? y : null;
  const fromTwo = yy => (yy <= thisYY ? 2000 + yy : 1900 + yy);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : inRange(value.getFullYear());
  const text = String(value ?? '').normalize('NFKC').trim();
  if (!text) return null;
  if (/^\d{4}(\.0+)?$/.test(text)) return inRange(Number(text.slice(0, 4)));
  // 엑셀 일련번호(1900 날짜 체계): 4자리 연도와 겹치지 않는 5자리 숫자만 날짜로 본다.
  if (/^\d{5,6}(\.\d+)?$/.test(text)) {
    const serial = Math.floor(Number(text));
    if (serial < 1 || serial > 80000) return null;
    return inRange(new Date(Date.UTC(1899, 11, 30) + serial * 86400000).getUTCFullYear());
  }
  let m = /^(\d{2})\s*년?$/.exec(text);
  if (m && /년/.test(text)) return inRange(fromTwo(Number(m[1])));
  m = /^(\d{4})\s*년/.exec(text);
  if (m) return inRange(Number(m[1]));
  const parts = text.replace(/[년월일]/g, ' ').split(/[\s./\-]+/).filter(Boolean);
  if (parts.length >= 2 && parts.every(part => /^\d{1,4}$/.test(part))) {
    if (parts[0].length === 4) return inRange(Number(parts[0]));
    const last = parts[parts.length - 1];
    if (last.length === 4) return inRange(Number(last));
    if (last.length === 2 && parts.length === 3) return inRange(fromTwo(Number(last)));
  }
  return null;
}
// 대표자 생년월일 → 연도만 남긴다(생년월일 전체는 저장하지 않음). 1/5/54 · 1954-01-05 · 540105 · 1954 · 엑셀 날짜.
export function parseBirthYear(value, now = new Date()) {
  const text = String(value ?? '').normalize('NFKC').trim();
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(text);
  if (m && +m[2] >= 1 && +m[2] <= 12) { const yy = +m[1]; return yy <= now.getFullYear() % 100 ? 2000 + yy : 1900 + yy; }
  return parseFoundedYear(value, now);
}
const yearOf=value=>{const m=/^\s*(\d{4})/.exec(String(value ?? ''));return m?Number(m[1]):NaN;};
const pad2=n=>String(n).padStart(2,'0');
// 엑셀에서 Date 객체로 읽힌 칸은 'YYYY-MM-DD'로 바꾼다(String(Date)는 'Tue Dec 01 …'이 되어 읽지 못한다).
const cellText=value=>value instanceof Date?(Number.isNaN(value.getTime())?'':`${value.getFullYear()}-${pad2(value.getMonth()+1)}-${pad2(value.getDate())}`):String(value ?? '');
// 한 줄 항목: 칸 안 줄바꿈(Alt+Enter)은 공백 하나로. 여러 줄 항목(사업 개요·비고·메모)은 줄바꿈을 살린다.
const MULTILINE_FIELDS=new Set(['business_summary','notes','intween_notes']);
const clean=(value,max,multiline=false)=>{let s=cellText(value).replace(/\u0000/g,'').replace(/\r\n?/g,'\n');s=multiline?s.replace(/[ \t]+\n/g,'\n').trim():s.replace(/\s*\n\s*/g,' ').replace(/[​﻿]/g,'').trim();return s.length>max?null:s;};
// 엑셀 '구분'·'컨설팅구분' 칸에서 컨설팅으로 읽는 값: 컨설팅, 현장코칭, 기업진단, 맞춤형, 코칭, X/N 등
export const isConsultingCategory = value => /컨설팅|현장\s*코칭|코칭|기업\s*진단|맞춤형|^(x|n|no|false|0|아니오|아니요|-|✕|✗|×)$/.test(String(value ?? '').normalize('NFKC').trim().toLowerCase());
const isIrDirectCategory = value => /ir|직행|^(o|y|yes|true|1|예|v|●|○|◯|✓|✔|√)$/.test(value);
export const CATEGORY_ERROR = "구분은 '컨설팅', '현장코칭' 또는 'IR 직행'이어야 합니다";
// 전화번호: 숫자 칸이라 앞의 0이 빠진 값(1012345678), +82, 공백·점 구분을 하이픈 형식으로 맞춘다. 모르는 모양은 그대로 둔다.
export function normalizePhone(value) {
  const text=String(value ?? '').normalize('NFKC').replace(/\s+/g,' ').trim();
  if(!text)return '';
  if(/[^\d\s\-.()+]/.test(text.replace(/^tel:/i,'')))return text; // '010-1234-5678(대표)'·번호 2개 등은 손대지 않는다
  let d=text.replace(/\D/g,'');
  if(/^\+?\s*82/.test(text)||(/^82(1[016789]|[2-6]\d|70)/.test(d)&&d.length>=11))d='0'+d.slice(2).replace(/^0/,'');
  if(/^1[016789]\d{7,8}$/.test(d)||/^2\d{7,8}$/.test(d)||/^[3-6][1-5]\d{7,8}$/.test(d)||/^70\d{8}$/.test(d))d='0'+d; // 숫자 칸에서 빠진 0
  let m;
  if((m=/^(02)(\d{3,4})(\d{4})$/.exec(d))||(m=/^(0[13-9]\d)(\d{3,4})(\d{4})$/.exec(d))||(m=/^(1[5-9]\d{2})(\d{4})$/.exec(d)))return m.slice(1).join('-');
  return text;
}
// 사업자번호 오류 문장(앞부분 '사업자번호는'으로 고치는 방법을 찾는다)
const bizNoError=raw=>{const digits=String(raw).normalize('NFKC').replace(/\.0+$/,'').replace(/\D/g,'');
  if(digits.length===13)return '사업자번호는 숫자 10자리여야 합니다 (13자리 법인등록번호가 아니라 000-00-00000 모양의 사업자등록번호를 적어 주세요)';
  if(/e\+?\d+$/i.test(String(raw).trim()))return '사업자번호는 숫자 10자리여야 합니다 (엑셀이 1.01E+09처럼 줄여 표시했어요. 칸 서식을 텍스트로 바꿔 주세요)';
  return `사업자번호는 숫자 10자리여야 합니다 (지금 ${digits.length}자리)`;};
// 접수일자: 엑셀 일련번호(소수점 포함), 26.12.01, 12/1(연도 없음 → 올해, 두 달 넘게 미래면 작년)까지 읽는다.
function intakeDateOf(value,programYear,now=new Date()){
  let s=String(value ?? '').normalize('NFKC').trim(),m;
  if((m=/^(\d{5})\.\d+$/.exec(s)))s=m[1];
  if((m=/^(\d{2})\s*[.\-]\s*(\d{1,2})\s*[.\-]\s*(\d{1,2})\.?$/.exec(s)))s=`20${m[1]}-${m[2]}-${m[3]}`;
  if(programYear)return normalizeIntakeDate(s,programYear);
  const thisYear=now.getFullYear(),out=normalizeIntakeDate(s,thisYear);
  if(/^\d{1,2}\s*[./월]\s*\d{1,2}\s*일?$/.test(s)&&/^\d{4}-\d{2}-\d{2}$/.test(out)&&Date.parse(out)-now.getTime()>62*86400000)return normalizeIntakeDate(s,thisYear-1);
  return out;
}
export function sanitizeImportRow(raw) {
  const errors=[],warnings=[],values={};
  const fields={business_name:300,business_registration_number:40,founded_year:10,theme:100,presentation_date:100,program_year:20,intake_date:100,status:100,reapplicant:100,
    representative_name:200,representative_phone:80,representative_email:240,representative_birth_year:10,representative_gender:30,
    contact_name:200,contact_phone:80,contact_email:240,address:500,business_summary:4000,revenue_2024:100,notes:4000,intween_notes:4000};
  for(const [key,max] of Object.entries(fields)){const v=clean(raw?.[key],max,MULTILINE_FIELDS.has(key));if(v===null){errors.push(`${FIELD_LABELS[key]||key} 값이 너무 깁니다`);continue;}if(v)values[key]=v;}
  if(!values.business_name)errors.push('경영체명이 비어 있습니다');
  if(values.business_registration_number){const d=normalizeBizNo(values.business_registration_number);if(d)values.business_registration_number=formatBizNo(d);else errors.push(bizNoError(values.business_registration_number));}
  for(const key of ['representative_phone','contact_phone'])if(values[key])values[key]=normalizePhone(values[key]);
  for(const key of ['representative_email','contact_email'])if(values[key])values[key]=values[key].replace(/^mailto:/i,'').replace(/\s+/g,'');
  if(values.program_year){const y=yearOf(values.program_year);if(y>=2000&&y<=2200)values.program_year=y;else errors.push('사업연도 형식 오류');}
  if(values.intake_date)values.intake_date=intakeDateOf(values.intake_date,typeof values.program_year==='number'?values.program_year:undefined);
  if(values.founded_year){const y=parseFoundedYear(values.founded_year);if(y)values.founded_year=String(y);else{delete values.founded_year;warnings.push('설립연도를 읽지 못해 비워 두었어요 (2018처럼 4자리로 적어 주세요)');}}
  if(values.representative_birth_year){const y=parseBirthYear(values.representative_birth_year);if(y)values.representative_birth_year=String(y);else errors.push('대표자 생년은 연도 4자리로 입력해 주세요');}
  const category=clean(raw?.ir_direct,200)?.normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase() ?? '';
  if(typeof raw?.ir_direct==='boolean')values.ir_direct=raw.ir_direct;
  else if(!category)values.ir_direct=false; // 빈칸은 컨설팅
  // 현장코칭(=기업진단)·맞춤형·코칭은 모두 '컨설팅'으로 본다. 'IR 직행'·O/Y 표시는 IR 직행.
  else if(isConsultingCategory(category)&&!/ir|직행/.test(category))values.ir_direct=false;
  else if(isIrDirectCategory(category))values.ir_direct=true;
  else errors.push(CATEGORY_ERROR);
  if(values.reapplicant&&!/재도전|예|yes|true|1|o|y/i.test(values.reapplicant))values.reapplicant='';
  return {values,errors,warnings};
}
// 머리글 행 찾기: 맨 위 10행 안에서 알려진 열 이름이 가장 많고 경영체명 열이 있는 행(제목 행·빈 행이 위에 있어도 된다).
const HEADER_SCAN_ROWS=10;
function findHeaderRow(rows){
  let best=-1,bestScore=0;
  rows.slice(0,HEADER_SCAN_ROWS).forEach(({cells},i)=>{const fields=new Set(cells.map(fieldOfHeader).filter(Boolean));if(!fields.has('business_name'))return;if(fields.size>bestScore){best=i;bestScore=fields.size;}});
  return best;
}
// 내용 항목: 이 칸들이 모두 비면 순번·접수일·구분만 남은 빈 줄로 보고 건너뛴다.
const FILLER_FIELDS=new Set(['ir_direct','intake_date','program_year','status','theme','reapplicant']);
const blank=value=>cellText(value).trim()==='';
export function buildImportPreview(matrix,existing=[]) {
  const rows=(Array.isArray(matrix)?matrix:[]).map((cells,index)=>({cells:Array.isArray(cells)?cells:[],line:index+1})).filter(({cells})=>cells.some(cell=>!blank(cell)));
  if(!rows.length)return {error:'비어 있는 파일입니다.'};
  const at=findHeaderRow(rows);
  if(at<0){const {mapped,ignored}=mapHeaders(rows[0].cells);return {error:'경영체명 열을 찾지 못했습니다. 머리글(경영체명·기업명 등)이 맨 위 10행 안에 있는지 확인하세요.',mapped,ignored};}
  const header=rows[at].cells;
  const {fieldByColumn,mapped,ignored}=mapHeaders(header);
  const all=rows.slice(at+1);
  // '구분'이 순번(숫자)뿐이면 컨설팅/IR 직행 열이 아니다.
  const irEntry=Object.entries(fieldByColumn).find(([,field])=>field==='ir_direct');
  if(irEntry){const [col]=irEntry,vals=all.map(r=>cellText(r.cells[col]).trim()).filter(Boolean);
    if(vals.length&&vals.every(v=>/^\d+(\.0+)?$/.test(v))&&(norm(header[col])==='구분'||vals.some(v=>!/^[01]$/.test(v)))){delete fieldByColumn[col];const i=mapped.findIndex(m=>String(m.index)===String(col));const [gone]=mapped.splice(i,1);ignored.push({index:gone.index,label:gone.label,reason:'순번으로 보여 쓰지 않음'});ignored.sort((a,b)=>a.index-b.index);}}
  const contentCols=Object.entries(fieldByColumn).filter(([,field])=>!FILLER_FIELDS.has(field)).map(([col])=>col);
  const body=all.filter(r=>contentCols.some(col=>!blank(r.cells[col])));
  const skipped=all.length-body.length;
  if(!body.length)return {error:'데이터 행이 없습니다.',mapped,ignored};
  if(body.length>IMPORT_LIMITS.maxRows)return {error:`한 번에 ${IMPORT_LIMITS.maxRows}행까지만 가져올 수 있습니다. (현재 ${body.length}행)`,mapped,ignored};
  const intakeCol=Object.entries(fieldByColumn).find(([,field])=>field==='intake_date')?.[0];
  let lastIntake='';
  const items=body.map(({cells,line})=>{const raw={},source={};for(const [index,field] of Object.entries(fieldByColumn))raw[field]=cells[index];
    // 병합 셀처럼 접수일자가 비면 위 행 값을 이어 받는다.
    if(intakeCol!==undefined){if(blank(raw.intake_date))raw.intake_date=lastIntake;else lastIntake=raw.intake_date;}
    header.forEach((h,index)=>{const label=String(h??'').replace(/\s+/g,' ').trim();if(label&&!SENSITIVE.test(label.normalize('NFKC')))source[label.slice(0,120)]=cellText(cells[index]).slice(0,400);});
    const {values,errors,warnings}=sanitizeImportRow(raw);values.source_payload=source;return {line,values,errors,warnings};});
  return {mapped,ignored,headerLine:rows[at].line,skipped,...settleImportItems(items,existing)};
}
// 행마다 신규·중복·오류를 정한다(위에서부터, 파일 안의 중복도 본다). duplicateOf: 'existing' 또는 먼저 나온 행 번호.
export function settleImportItems(items,existing=[]) {
  const names=new Map(),numbers=new Map();
  for(const x of existing){const n=normalizeName(x?.business_name),b=normalizeBizNo(x?.business_registration_number);if(n)names.set(n,'existing');if(b)numbers.set(b,'existing');}
  const out=items.map(item=>{const {duplicateOf:_drop,...rest}=item;const next={...rest,status:item.errors.length?'error':'new'};
    if(!item.errors.length){const n=normalizeName(item.values.business_name),b=normalizeBizNo(item.values.business_registration_number);const hit=(b&&numbers.get(b))||names.get(n);
      if(hit){next.status='duplicate';next.duplicateOf=hit;}else{if(n)names.set(n,item.line);if(b)numbers.set(b,item.line);}}
    return next;});
  return {items:out,counts:{total:out.length,new:out.filter(x=>x.status==='new').length,duplicate:out.filter(x=>x.status==='duplicate').length,error:out.filter(x=>x.status==='error').length}};
}
// 미리보기에서 한 행을 고친 뒤 다시 검사한다. patch: { business_name, business_registration_number, ir_direct(boolean), founded_year, representative_birth_year, ... }
export const EDITABLE_FIELDS = Object.freeze(IMPORT_FIELDS.filter(key => key !== 'source_payload'));
export function editImportItem(preview,line,patch,existing=[]) {
  const items=preview.items.map(item=>{
    if(item.line!==line)return item;
    const merged={...item.values};
    for(const key of EDITABLE_FIELDS)if(patch&&key in patch)merged[key]=patch[key];
    const {values,errors,warnings}=sanitizeImportRow(merged);
    values.source_payload=item.values.source_payload;
    return {...item,values,errors,warnings,edited:true};
  });
  return {...preview,...settleImportItems(items,existing)};
}
// 구분자 하나(쉼표·탭)로 나뉜 표 텍스트를 읽는다. 따옴표는 칸 맨 앞에서만 묶음으로 본다(엑셀 복사 규칙).
function parseDelimited(text,sep){
  const rows=[];let row=[],cell='',quoted=false,start=true;const source=String(text ?? '').replace(/^﻿/,'');
  for(let i=0;i<source.length;i++){const ch=source[i];
    if(quoted){if(ch==='"'){if(source[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=ch;continue;}
    if(ch==='"'&&start){quoted=true;start=false;continue;}
    if(ch===sep){row.push(cell);cell='';start=true;continue;}
    if(ch==='\n'||ch==='\r'){if(ch==='\r'&&source[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';start=true;continue;}
    cell+=ch;start=false;}
  if(cell!==''||row.length){row.push(cell);rows.push(row);}
  return rows;
}
export function parseCsv(text) { return parseDelimited(text,','); }
/** 엑셀·구글시트에서 복사해 붙여 넣은 표 → 2차원 배열(문자열). 탭이 있으면 TSV, 없으면 CSV로 읽는다.
 *  따옴표로 묶인 칸 안의 줄바꿈·탭·"" 를 살리고, CRLF를 처리하며, 끝의 빈 줄은 버린다. */
export function parsePastedTable(text) {
  const source=String(text ?? '').replace(/^﻿/,'');
  if(!source.trim())return [];
  const rows=parseDelimited(source,source.includes('\t')?'\t':',');
  while(rows.length&&rows[rows.length-1].every(cell=>cell.trim()===''))rows.pop();
  return rows;
}

// 오류 사유별 고치는 방법. 사유 문장의 앞부분으로 찾는다.
const ERROR_HINTS = [
  ['경영체명이 비어', '경영체명 칸을 채워 주세요'],
  ['사업자번호는', '사업자번호는 000-00-00000 또는 숫자 10자리로 적어 주세요'],
  ['대표자 생년', '생년은 1980처럼 4자리로 적어 주세요'],
  ['사업연도', '진행연도는 2026처럼 4자리로 적어 주세요'],
  ['구분은', "컨설팅구분 칸에 '컨설팅', '현장코칭' 또는 'IR 직행'(띄어쓰기 없어도 됨) 중 하나를 적거나, 아래 [고치기]에서 골라 주세요"],
  ['값이 너무 깁니다', '내용을 줄여 주세요']
];
export const errorHint = reason => ERROR_HINTS.find(([prefix]) => String(reason).includes(prefix))?.[1] || '';
// 오류 행만 모아 CSV로 내려받을 수 있게 만든다. 원본 열을 그대로 붙여 고쳐서 다시 올릴 수 있다.
export function errorRowsCsv(items) {
  const bad = items.filter(item => item.status === 'error');
  const columns = [...new Set(bad.flatMap(item => Object.keys(item.values?.source_payload || {})))];
  const quote = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = [['엑셀 행', '오류 사유', '고치는 방법', ...columns].map(quote).join(',')];
  for (const item of bad) lines.push([item.line, item.errors.join(' / '), item.errors.map(errorHint).filter(Boolean).join(' / '), ...columns.map(column => item.values?.source_payload?.[column] ?? '')].map(quote).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
// 인식한 열 표시: 엑셀 열 이름과 사이트 항목이 같으면 한 번만 보여 준다.
export const mappingLabel = item => (norm(item.label) === norm(FIELD_LABELS[item.field] || '') ? item.label : `${item.label} → ${FIELD_LABELS[item.field]}`);
