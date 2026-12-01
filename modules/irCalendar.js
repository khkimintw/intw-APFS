import { companyIRDate, koreaDate, dayGap } from './operationsDashboard';

export const IR_FIELDS=[
  ['ir_material_due_at','자료 제출 마감','deadline'],
  ['ir_rehearsal_at','리허설','rehearsal'],
  ['ir_scheduled_at','IR 발표','presentation'],
];
export const timeInSeoul=value=>value?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value)):'';
export const inputInSeoul=value=>value?`${koreaDate(new Date(value))}T${timeInSeoul(value)}`:'';
export const timestampFromSeoul=value=>value?new Date(value+'+09:00').toISOString():null;

export function irEvents(company,today){
  return IR_FIELDS.flatMap(([key,label,type])=>{
    const utc=company[key];
    const date=type==='presentation'?companyIRDate(company,today):utc?koreaDate(new Date(utc)):'';
    return date?[{id:company.id+':'+type,company,date,label,type,time:timeInSeoul(utc)}]:[];
  });
}
export function hasIR(company,today){
  return company.status!=='포기'&&(Boolean(company.ir_direct||company.ir_confirmed)||irEvents(company,today).length>0);
}
export function irMaterialState(received,company,today){
  if(received!==true&&received!==false)return {label:'확인 중',tone:'unknown'};
  if(received)return {label:'제출됨',tone:'ready'};
  const days=company.ir_material_due_at?dayGap(koreaDate(new Date(company.ir_material_due_at)),today):null;
  if(days!==null&&(days<0||Date.parse(company.ir_material_due_at)<Date.now()))return {label:'미제출 · 기한 지남',tone:'late'};
  return {label:'미제출',tone:'missing'};
}
export function shiftMonth(month, offset){
  const [year,number]=month.split('-').map(Number);
  return new Date(Date.UTC(year, number-1+offset,1)).toISOString().slice(0,7);
}
export function monthGrid(month){
  const first=new Date(month+'-01T00:00:00Z');
  const offset=first.getUTCDay();
  return Array.from({length:42},(_,index)=>new Date(first.getTime()+(index-offset)*86400000).toISOString().slice(0,10));
}

export const KIND_LABEL={presentation:'IR 발표',deadline:'IR 자료 마감',rehearsal:'IR 리허설',meeting:'미팅'};
const FIELD_KIND={ir_scheduled_at:'presentation',ir_material_due_at:'deadline',ir_rehearsal_at:'rehearsal'};
export const KIND_FIELD=Object.fromEntries(Object.entries(FIELD_KIND).map(([field,kind])=>[kind,field]));
export function roundLabel(event){
  if(event.kind==='meeting')return event.title||'미팅';
  return (event.round_number?`${event.round_number}회차 `:'')+KIND_LABEL[event.kind];
}
// 회차 일정 + (회차 일정으로 대표되지 않는) 기업별 일정을 하나의 달력 이벤트 목록으로 만든다.
export function calendarEvents(companies,rounds,today){
  const active=companies.filter(company=>company.status!=='포기');
  const roundKinds=new Set((rounds||[]).filter(event=>event.round_number).map(event=>event.round_number+':'+event.kind));
  const fromRounds=(rounds||[]).map(event=>({id:'round:'+event.id,source:'round',record:event,type:event.kind,
    date:koreaDate(new Date(event.starts_at)),time:timeInSeoul(event.starts_at)==='00:00'?'':timeInSeoul(event.starts_at),label:roundLabel(event),
    sub:event.kind==='meeting'?'':event.title||'',round:event.round_number,
    companies:event.round_number?active.filter(company=>company.ir_round===event.round_number):[]}));
  const fromCompanies=active.flatMap(company=>irEvents(company,today)
    .filter(event=>!(company.ir_round&&roundKinds.has(company.ir_round+':'+event.type)))
    .map(event=>({...event,id:'company:'+event.id,source:'company',record:company,round:company.ir_round||null,
      label:company.business_name,sub:(company.ir_round?company.ir_round+'회차 ':'')+KIND_LABEL[event.type],companies:[company]})));
  return [...fromRounds,...fromCompanies].sort((a,b)=>a.date.localeCompare(b.date)||(a.time||'99').localeCompare(b.time||'99')||a.label.localeCompare(b.label,'ko'));
}
export function koreanDay(date){
  const [y,m,d]=date.split('-').map(Number);
  const day=['일','월','화','수','목','금','토'][new Date(Date.UTC(y,m-1,d)).getUTCDay()];
  return `${y}년 ${m}월 ${d}일 (${day})`;
}
