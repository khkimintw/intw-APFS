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
