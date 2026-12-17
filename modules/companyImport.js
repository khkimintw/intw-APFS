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
const norm = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s\-_.·/:()[\]]/g, '');
const ALIASES = {
  business_name:['기업명','회사명','경영체명','업체명','상호','상호명','사업체명','법인명','기업'],
  business_registration_number:['사업자번호','사업자등록번호','사업자등록no','사업자reg','사업자등록'],
  founded_year:['설립연도','설립년도','창업연도','창업년도','설립','설립일','설립일자'],theme:['테마','분야'],
  program_year:['사업연도','진행연도','지원연도','연도'],presentation_date:['발표일정','발표일','발표'],intake_date:['접수주차','접수일','접수일자','접수'],
  status:['상태','진행상황','진행상태'],ir_direct:['컨설팅구분','지원구분','ir직행','구분','ir'],reapplicant:['재도전','재신청'],
  representative_name:['대표이름','대표자명','대표명','대표자이름'],representative_phone:['대표핸드폰','대표휴대전화','대표연락처','대표전화','대표자연락처','대표자핸드폰','대표자휴대전화','대표자전화'],representative_email:['대표이메일','대표e메일','대표메일','대표자메일','대표자이메일','대표자e메일'],
  representative_birth_year:['생년','생년월일','대표생년','대표생년월일','대표자생년','대표자생년월일'],representative_gender:['성별','대표성별','대표자성별'],
  contact_name:['담당자이름','담당자명','담당자명직책','담당자직책'],contact_phone:['담당자핸드폰','담당자휴대전화','담당자연락처'],contact_email:['담당자이메일','담당자e메일','담당자메일'],
  address:['주소','사업장주소','경영체주소','상세주소'],business_summary:['개념','사업개요','경영체개요','사업내용','사업내용주요제품등','주요제품'],revenue_2024:['24년매출액','2024년매출액','매출액'],
  notes:['특이사항','특이사항메모','비고'],intween_notes:['인트윈확인사항','인트윈메모','내부확인사항']
};
const ALIAS_LOOKUP = new Map(Object.entries(ALIASES).flatMap(([field,names])=>names.map(name=>[norm(name),field])));
const SENSITIVE = /주민등록번호|주민번호|계좌|카드번호|전체생년월일|비밀번호|password|accountnumber|ssn/i;
export function normalizeName(value) { return String(value ?? '').normalize('NFKC').toLowerCase().replace(/\(주\)|\(유\)|\(사\)|주식회사|유한회사|유한책임회사|사단법인|재단법인/g,'').replace(/[\s\-_.,·/:()[\]'”"“]/g,''); }
export function normalizeBizNo(value) { const digits=String(value ?? '').replace(/\D/g,''); return digits.length===10?digits:''; }
export const formatBizNo = digits => `${digits.slice(0,3)}-${digits.slice(3,5)}-${digits.slice(5)}`;
export function maskBizNo(value) { return String(value ?? '').trim(); }
// 같은 항목에 맞는 열이 여럿이면 별칭 목록에서 앞선(더 분명한) 이름을 고른다.
// 예: 실제 경영체목록의 '구분'은 순번이고 '컨설팅구분'이 컨설팅/IR 직행이다 → '컨설팅구분'을 쓴다.
const aliasRank=(field,label)=>ALIASES[field].map(norm).indexOf(norm(label));
export function mapHeaders(headers) {
  const fieldByColumn={},mapped=[],ignored=[],best={};
  headers.forEach((raw,index)=>{const label=String(raw ?? '').trim(); if(!label)return;
    if(SENSITIVE.test(label.normalize('NFKC'))){ignored.push({index,label,reason:'민감 식별 정보는 가져오지 않습니다'});return;}
    const field=ALIAS_LOOKUP.get(norm(label)); if(!field){ignored.push({index,label,reason:'사용하지 않는 열'});return;}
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
const clean=(value,max)=>{const s=String(value ?? '').replace(/\u0000/g,'').trim();return s.length>max?null:s;};
// 엑셀 '구분'·'컨설팅구분' 칸에서 컨설팅으로 읽는 값: 컨설팅, 현장코칭, 기업진단, 맞춤형, 코칭, X/N 등
export const isConsultingCategory = value => /컨설팅|현장\s*코칭|코칭|기업\s*진단|맞춤형|^(x|n|false|0|아니오)$/.test(String(value ?? '').trim().toLowerCase());
export const CATEGORY_ERROR = "구분은 '컨설팅', '현장코칭' 또는 'IR 직행'이어야 합니다";
export function sanitizeImportRow(raw) {
  const errors=[],warnings=[],values={};
  const fields={business_name:300,business_registration_number:40,founded_year:10,theme:100,presentation_date:100,intake_date:100,status:100,reapplicant:100,
    representative_name:200,representative_phone:80,representative_email:240,representative_birth_year:10,representative_gender:30,
    contact_name:200,contact_phone:80,contact_email:240,address:500,business_summary:4000,revenue_2024:100,notes:4000,intween_notes:4000};
  for(const [key,max] of Object.entries(fields)){const v=clean(raw?.[key],max);if(v===null){errors.push(`${FIELD_LABELS[key]||key} 값이 너무 깁니다`);continue;}if(v)values[key]=v;}
  if(!values.business_name)errors.push('경영체명이 비어 있습니다');
  if(values.business_registration_number){const d=normalizeBizNo(values.business_registration_number);if(d)values.business_registration_number=formatBizNo(d);else errors.push('사업자번호는 숫자 10자리여야 합니다');}
  if(values.intake_date)values.intake_date=normalizeIntakeDate(values.intake_date,yearOf(values.program_year)||undefined);
  if(values.founded_year){const y=parseFoundedYear(values.founded_year);if(y)values.founded_year=String(y);else{delete values.founded_year;warnings.push('설립연도를 읽지 못해 비워 두었어요 (2018처럼 4자리로 적어 주세요)');}}
  if(values.representative_birth_year){const y=parseBirthYear(values.representative_birth_year);if(y)values.representative_birth_year=String(y);else errors.push('대표자 생년은 연도 4자리로 입력해 주세요');}
  if(values.program_year){const y=yearOf(values.program_year);if(y>=2000&&y<=2200)values.program_year=y;else errors.push('사업연도 형식 오류');}
  const category=String(raw?.ir_direct ?? '').normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
  if(typeof raw?.ir_direct==='boolean')values.ir_direct=raw.ir_direct;
  else if(!category)values.ir_direct=false;
  else if(/ir|직행|^(o|y|true|1|예)$/.test(category))values.ir_direct=true;
  // 현장코칭(=기업진단)·맞춤형·코칭은 모두 '컨설팅'으로 본다
  else if(isConsultingCategory(category))values.ir_direct=false;
  else errors.push(CATEGORY_ERROR);
  if(values.reapplicant&&!/재도전|예|yes|true|1|o|y/i.test(values.reapplicant))values.reapplicant='';
  return {values,errors,warnings};
}
export function buildImportPreview(matrix,existing=[]) {
  const rows=matrix.filter(row=>row.some(cell=>String(cell ?? '').trim()!==''));
  if(!rows.length)return {error:'비어 있는 파일입니다.'};
  const {fieldByColumn,mapped,ignored}=mapHeaders(rows[0]);
  if(!mapped.some(item=>item.field==='business_name'))return {error:'경영체명 열을 찾지 못했습니다. 머리글을 확인하세요.',mapped,ignored};
  const body=rows.slice(1);if(!body.length)return {error:'데이터 행이 없습니다.',mapped,ignored};
  if(body.length>IMPORT_LIMITS.maxRows)return {error:`한 번에 ${IMPORT_LIMITS.maxRows}행까지만 가져올 수 있습니다. (현재 ${body.length}행)`,mapped,ignored};
  const items=body.map((cells,i)=>{const raw={},source={};for(const [index,field] of Object.entries(fieldByColumn))raw[field]=cells[index];rows[0].forEach((header,index)=>{const label=String(header??'').trim();if(label&&!SENSITIVE.test(label.normalize('NFKC')))source[label.slice(0,120)]=String(cells[index]??'').slice(0,400);});
    const {values,errors,warnings}=sanitizeImportRow(raw);values.source_payload=source;return {line:i+2,values,errors,warnings};});
  return {mapped,ignored,...settleImportItems(items,existing)};
}
// 행마다 신규·중복·오류를 정한다(위에서부터, 파일 안의 중복도 본다).
export function settleImportItems(items,existing=[]) {
  const names=new Set(existing.map(x=>normalizeName(x.business_name)).filter(Boolean)),numbers=new Set(existing.map(x=>normalizeBizNo(x.business_registration_number)).filter(Boolean));
  const out=items.map(item=>{const next={...item,status:item.errors.length?'error':'new'};
    if(!item.errors.length){const n=normalizeName(item.values.business_name),b=normalizeBizNo(item.values.business_registration_number);if(names.has(n)||(b&&numbers.has(b)))next.status='duplicate';else{names.add(n);if(b)numbers.add(b);}}
    return next;});
  return {items:out,counts:{total:out.length,new:out.filter(x=>x.status==='new').length,duplicate:out.filter(x=>x.status==='duplicate').length,error:out.filter(x=>x.status==='error').length}};
}
// 미리보기에서 한 행을 고친 뒤 다시 검사한다. patch: { business_name, business_registration_number, ir_direct(boolean), founded_year, representative_birth_year, ... }
export const EDITABLE_FIELDS = Object.freeze(['business_name','business_registration_number','ir_direct','founded_year','representative_birth_year','intake_date']);
export function editImportItem(preview,line,patch,existing=[]) {
  const items=preview.items.map(item=>{
    if(item.line!==line)return item;
    const merged={...item.values};
    for(const key of EDITABLE_FIELDS)if(key in patch)merged[key]=patch[key];
    const {values,errors,warnings}=sanitizeImportRow(merged);
    values.source_payload=item.values.source_payload;
    return {...item,values,errors,warnings,edited:true};
  });
  return {...preview,...settleImportItems(items,existing)};
}
export function parseCsv(text) {
  const rows=[];let row=[],cell='',quoted=false;const source=String(text).replace(/^﻿/,'');
  for(let i=0;i<source.length;i++){const ch=source[i];if(quoted){if(ch==='"'){if(source[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=ch;}else if(ch==='"')quoted=true;else if(ch===','){row.push(cell);cell='';}else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&source[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';}else cell+=ch;}
  if(cell!==''||row.length){row.push(cell);rows.push(row);}return rows;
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
