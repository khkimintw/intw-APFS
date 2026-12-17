'use client';
import { useEffect, useState } from 'react';
import { IRDetailCard } from './IRCalendarView';
import { listCompanyDocuments, listCompanyDocumentLinks } from '../modules/companyDocuments';
import { listPseudoFiles } from '../modules/pseudoCompanyFiles';
import { companyRegion } from '../modules/operationsDashboard';
import { formatDate, formatDateTime } from '../modules/format';
import ContactReveal from './ContactReveal';
import AddConsultantDialog from './team/AddConsultantDialog';
import { apiRequest } from '../modules/api';
import { PersonLink } from './people/PersonPanel';
import { AssignExclusionControl } from './assign/AssignExclude';
import { COMPANY_LABEL } from '../modules/team';
import PhoneConsultPanel from './PhoneConsultPanel';

const categories=[
  ['ir_materials','IR 자료','IR 발표 자료 제출 요청'],
  ['business_plan','사업계획서','사업계획서 제출 요청'],
  ['report','보고서','진단·컨설팅 보고서 제출 요청'],
];
const stages=['배정 대기','진단 중','컨설팅 중','보고서 검수','완료'];
export function detailStage(status) {
  if(/^(?!.*포기).*완료/.test(status||''))return 4;
  if(/보고서/.test(status||''))return 3;
  if(/컨설팅/.test(status||''))return 2;
  if(/진단/.test(status||''))return 1;
  return 0;
}

export function useReceivedDocuments(companyId,session,active) {
  const [state,setState]=useState({id:null,files:[],error:false});
  useEffect(()=>{
    if(!companyId||!active)return;
    let cancelled=false, sequence=0;
    async function refresh(event){
      if(event?.detail?.companyId&&event.detail.companyId!==companyId)return;
      const current=++sequence;
      try{
        const files=session.pseudoMode?await listPseudoFiles(session,companyId):(await Promise.all([
          listCompanyDocuments(companyId),
          listCompanyDocumentLinks(companyId).catch(()=>[]),
        ])).flat();
        if(!cancelled&&sequence===current)setState({id:companyId,files,error:false});
      }catch{if(!cancelled&&sequence===current)setState({id:companyId,files:[],error:true});}
    }
    refresh();
    window.addEventListener('apfs-company-documents-updated',refresh);
    return ()=>{cancelled=true;window.removeEventListener('apfs-company-documents-updated',refresh);};
  },[companyId,session,active]);
  return state.id===companyId?state:null;
}
export function receivedSummary(received,sessions){
  if(!received||received.error)return null;
  return Object.fromEntries(categories.map(([category])=>{
    const files=received.files.filter(file=>category==='report'?file.category.includes('report'):file.category===category);
    const times=files.map(file=>file.created_at);
    if(category==='report')times.push(...sessions.filter(item=>item.report_file_name).map(item=>item.report_file_uploaded_at));
    return [category,{received:files.length>0||(category==='report'&&sessions.some(item=>item.report_file_name)),date:times.filter(Boolean).sort().at(-1)}];
  }));
}

function Field({label,value,wide}){
  return <div className={wide?'overview-wide':''}><dt>{label}</dt><dd>{value||'—'}</dd></div>;
}

export default function CompanyDetailOverview({company,companies=[],otherYears=[],onOpenRecord,notes,internalNotes,consultant,consultantNode,admin,canMail,session,canReveal=admin,materials,emails,busy,onAssign,onEdit,onAbandon,onFiles,onMail,onEditIR,onDesignated,onCompanyChanged,onToast,onStatus}){
  const [stagePick,setStagePick]=useState(false);
  const [designate,setDesignate]=useState(null); // 경영체 지정 컨설턴트 창: 이미 등록된 지정 컨설턴트 목록
  const openDesignate=async()=>{let list=[];try{const team=await apiRequest(session,'/team');list=(team.consultants||[]).filter(item=>item.source==='company');}catch{/* 목록을 못 읽어도 새로 등록은 된다 */}setDesignate(list);};
  const [notice,setNotice]=useState(categories[0][0]);
  const request=categories.find(([id])=>id===notice)?.[2]||categories[0][2];
  const active=company.status==='포기'?-1:detailStage(company.status);
  const lastEmail=emails[0];
  const survey=emails.find(item=>item.status==='sent' && /만족도 조사/.test(item.subject));
  return <div className="company-overview">
    {otherYears.length>0&&<p className="alert info same-brn" role="note">재도전 기업이에요. 같은 사업자번호의 {otherYears.map(item=><button key={item.id} type="button" className="text-button" onClick={()=>onOpenRecord?.(item)}>{item.program_year||'이전'}년 기록 보기</button>)}</p>}
    <div className="overview-stack">
      <section className="overview-card" id="company-contacts"><header><h2>기본 정보</h2>{admin&&<button className="text-button" type="button" onClick={onEdit}>정보 수정</button>}</header>
        <dl className="overview-fields">
          <Field label="기업명" value={company.business_name}/><Field label="사업자번호" value={company.business_registration_number}/>
          <Field label="설립연도" value={company.founded_year}/><Field label="권역" value={companyRegion(company)}/>
          <Field label="컨설팅 구분" value={company.theme}/><Field label="사업연도" value={company.program_year?`${company.program_year}년 사업`:''}/>
          <Field label="접수일" value={company.intake_date}/><Field label="등록일시" value={formatDateTime(company.created_at)}/>
          <Field label="IR 발표일" value={company.ir_scheduled_at?formatDateTime(company.ir_scheduled_at):company.presentation_date}/><Field label="IR 확정" value={company.ir_confirmed?'확정':'미확정'}/>
          {(company.ir_hope_period||company.diagnosis_need||company.revenue)&&<><Field label="IR 희망 시기" value={company.ir_hope_period}/><Field label="기업진단 필요" value={company.diagnosis_need}/><Field label="매출" value={company.revenue}/><Field label="배정 프로그램" value={company.source_payload?.['배정 프로그램']}/></>}
          {admin&&<Field label="상세주소" value={company.address} wide/>}
          {company.business_summary&&<Field label="사업 개요" value={company.business_summary} wide/>}
        </dl>
        {admin&&company.address&&<a className="text-button" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(company.address)}`} target="_blank" rel="noreferrer">지도에서 보기 ↗</a>}
        {canReveal&&session&&<ContactReveal company={company} session={session} admin={admin} showLog/>}
        {admin&&<details className="overview-contact-values"><summary>이메일·대표자 정보</summary><dl className="overview-fields">
          <Field label="대표 이메일" value={company.representative_email}/><Field label="담당자 이메일" value={company.contact_email}/>
          <Field label="대표자 생년" value={company.representative_birth_year}/><Field label="대표자 성별" value={company.representative_gender}/>
        </dl></details>}
      </section>
      {admin&&session&&<PhoneConsultPanel company={company} companies={companies} session={session} onChanged={onCompanyChanged} onToast={onToast}/>}
      <section className="overview-card"><header><h2>진행 단계</h2>{admin&&<div className="overview-buttons"><button type="button" className={stagePick?'primary':undefined} onClick={()=>onStatus?setStagePick(v=>!v):onEdit()} disabled={busy||active<0}>{stagePick?'다 바꿨어요':'단계 변경'}</button><button type="button" className="abandon-button" disabled={busy} onClick={onAbandon}>{active<0?'포기 해제':'포기 처리'}</button></div>}</header>
        {active<0?<p>포기 처리됨</p>:<ol className="detail-stepper" aria-label="진행 단계">{stages.map((stage,index)=><li key={stage} className={(index<active?'done':index===active?'current':'')+(stagePick?' pickable':'')} aria-current={index===active?'step':undefined}>{stagePick&&index!==active?<button type="button" className="stage-pick" disabled={busy} onClick={async()=>{if(!window.confirm(`단계를 '${stage}'(으)로 바꿀까요?`))return;await onStatus(stage);setStagePick(false);}} aria-label={`'${stage}'(으)로 바꾸기`}><span>{index<active?'✓':''}</span><b>{stage}</b></button>:<><span>{index<active?'✓':''}</span><b>{stage}</b></>}</li>)}</ol>}
        {stagePick?<small className="fine-print stage-pick-hint">바꿀 단계를 눌러 주세요. 배정·보고서 업로드·월간 보고서 처리 때는 자동으로 바뀌어요.</small>:company.status&&<small className="fine-print">현재 상태 · {company.status} · 배정하면 진단 중, 진단 보고서가 오면 컨설팅 중, 3회차 보고서가 오면 보고서 검수로 자동으로 바뀌어요.</small>}
      </section>
      {admin&&<section className="overview-card"><header><h2>유선상담 메모 · 비고</h2></header>
        <h3>유선상담 메모 (초기 사전 진단)</h3><p className="overview-note">{internalNotes||'아직 없어요. 위 유선상담 칸에서 적을 수 있어요.'}</p>
        <h3>비고·특이사항</h3><p className="overview-note">{notes||'등록된 특이사항이 없습니다.'}</p>
        {Object.keys(company.source_payload||{}).length>0&&<details className="source-data"><summary>원본 항목 보기</summary><dl>{Object.entries(company.source_payload).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{String(value??'')||'—'}</dd></div>)}</dl></details>}
      </section>}
    </div>
    <div className="overview-stack">
      <section className="overview-card"><header><h2>담당 컨설턴트</h2>{admin&&<button type="button" disabled={busy||active<0} onClick={onAssign}>{company.consultant_id?'변경':'배정'}</button>}{admin&&<button type="button" disabled={busy} onClick={openDesignate} title="경영체가 직접 데려온 컨설턴트를 등록·배정">{COMPANY_LABEL}</button>}</header>
        {company.assignments&&(company.assignments.diagnosis.length||company.assignments.custom.length)
          ?[['diagnosis','기업진단'],['custom','맞춤형 컨설팅']].map(([kind,label])=>{const list=company.assignments[kind],names=list.map(item=>item.name).join(', ');return <div key={kind} className="overview-consultant"><span aria-hidden="true">{names?.[0]||'–'}</span><div><b>{list.length?list.map((item,index)=><span key={item.id}>{index?', ':''}<PersonLink type="consultant" id={item.id}>{item.name}</PersonLink></span>):'아직 없음'}</b>{list.some(item=>item.company)&&<span className="consultant-company-badge">경영체에서 직접 지정한 컨설턴트</span>}<small>{label}</small></div></div>;})
          :<div className="overview-consultant"><span aria-hidden="true">{consultant?.[0]||'–'}</span><div><b>{consultant?(consultantNode||consultant):'미배정'}</b></div></div>}
        {admin&&session&&<AssignExclusionControl company={company} session={session} onChanged={onCompanyChanged} onToast={onToast}/>}
        {company.self_consultant===true&&<p className="fine-print">경영체에서 컨설턴트 구함{company.self_consultant_note?` · ${company.self_consultant_note}`:''} · 배정·일정 조율·컨설턴트 정산 제외</p>}
      </section>
      {designate&&<AddConsultantDialog session={session} mode="company" company={company} existing={designate} onClose={()=>setDesignate(null)} onDone={onDesignated}/>}
      <IRDetailCard company={company} received={materials?.ir_materials?.received} admin={admin} onEdit={onEditIR} onFiles={onFiles}/>
      <section className="overview-card"><header><h2>받은 자료</h2><button type="button" className="text-button" onClick={onFiles}>탭 열기 ›</button></header>
        <ul className="overview-checklist">{categories.map(([id,label])=><li key={id}><span>{label}</span>
          <b className={materials?.[id]?.received?'ops-green':''}>{materials?materials[id].received?`✓ 받음${materials[id].date?' · '+formatDate(materials[id].date):''}`:'미등록':'확인 중'}</b></li>)}
          {canMail&&<li><span>만족도 조사</span><b className={survey?'ops-green':''}>{survey?'발송 접수':'발송 전'}</b></li>}</ul>
      </section>
      {canMail&&<section className="overview-card"><header><h2>안내 발송</h2></header>
        <select aria-label="안내 종류" value={notice} onChange={e=>setNotice(e.target.value)}>{categories.map(([id,,label])=><option key={id} value={id}>{label}</option>)}</select>
        <p className="overview-notice-preview">{company.business_name} 담당자님, 안녕하세요.<br/>{request}드립니다.</p>
        <div className="overview-buttons"><button type="button" className="primary" disabled={active<0} onClick={()=>onMail(request)}>내용 확인</button></div>
        {lastEmail&&<div className="overview-email-last"><small>최근 발송 이력</small><b>{lastEmail.subject}</b><span>{formatDateTime(lastEmail.sent_at||lastEmail.created_at)} · {({sent:'발송 접수',failed:'실패',pending:'처리 중'})[lastEmail.status]}</span></div>}
      </section>}
    </div>
  </div>;
}
