'use client';
import { useEffect, useRef, useState } from 'react';
import { companyRegion, dayGap, intakeDate, koreaDate, koreaTimestamp } from '../modules/operationsDashboard';
import { listCompanyDocumentLinks, listCompanyDocuments } from '../modules/companyDocuments';
import { listPseudoFiles } from '../modules/pseudoCompanyFiles';
import { aiStatus } from './OperationsDashboard';

const maskName = name => name ? name[0] + '**' : '—';
const maskPhone = phone => phone ? String(phone).replace(/\d(?=(?:\D*\d){4})/g,'*') : '—';

export default function CompanyQuickPreview({ company, session, people, peopleById, ops, admin, busy, onAssign, onClose, onOpen }) {
  const closeRef = useRef(null);
  const [files,setFiles]=useState(null);
  const [person,setPerson]=useState(company.assigned_consultant_id || '');
  const [assigning,setAssigning]=useState(false);
  const today=koreaDate();
  const due=intakeDate(company,today);
  const elapsed=due?dayGap(today,due):null;
  const categories = files && new Set(files.map(file=>file.category));
  const consultant=peopleById[company.assigned_consultant_id]?.display_name || (company.assigned_consultant_id?'배정됨':'미배정');
  const lastRun=ops.aiRuns.find(run=>run.company_id===company.id);
  useEffect(()=>{closeRef.current?.focus({preventScroll:true});},[]);
  useEffect(()=>{
    let active=true;
    const source=session.pseudoMode ? listPseudoFiles(session,company.id) : Promise.all([listCompanyDocuments(company.id),listCompanyDocumentLinks(company.id).catch(()=>[])]).then(([files,links])=>[...files,...links]);
    source.then(items=>{if(active)setFiles(items);}).catch(()=>{if(active)setFiles(false);});
    return ()=>{active=false;};
  },[company.id,session]);
  useEffect(()=>{
    const close=event=>{if(event.key==='Escape' && !event.defaultPrevented)onClose();};
    window.addEventListener('keydown',close);
    return ()=>window.removeEventListener('keydown',close);
  },[onClose]);
  const facts=[['권역',companyRegion(company)],['컨설팅 구분',company.theme],['설립연도',company.founded_year],
    ['접수일',company.intake_date ? company.intake_date+(elapsed!=null&&elapsed>=0?` (D+${elapsed})`:''):''],
    ['담당 컨설턴트',consultant],['비고 (특이사항)',company.notes],['상세주소',company.address],
    ['인트윈 확인사항',company.intween_notes],['등록자·시각',company.imported_at ? `${company.imported_by || '업무 계정'} · ${koreaTimestamp(company.imported_at)}` : '']];
  return <aside className="company-preview" aria-label="경영체 미리보기">
    <header><div><h2>{company.business_name}</h2><div className="preview-tags">{company.business_registration_number || '사업자번호 미기재'} {company.reapplicant&&<b>재도전</b>} {company.ir_direct&&<b>IR 직행</b>} <span>{company.status}</span></div></div>
      <button type="button" ref={closeRef} className="icon-button" onClick={onClose} aria-label="미리보기 닫기">×</button></header>
    <div className="preview-scroll">
      <section><h3>기본 정보</h3><dl>{facts.filter(([,value])=>value).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>
      {admin&&<section><h3>연락처 <small>가려서 표시</small></h3>{[['대표자',company.representative_name,company.representative_phone],['담당자',company.contact_name,company.contact_phone]].map(([label,name,phone])=><div className="preview-line" key={label}><span>{label}</span><b>{maskName(name)}</b><span>{maskPhone(phone)}</span><button className="text-button" onClick={()=>onOpen(company,'company-contacts')}>보기</button></div>)}</section>}
      <section><div className="preview-line"><h3>받은 자료</h3><button className="text-button" onClick={()=>onOpen(company,'company-documents-title')}>보기</button></div>
        {categories ? <div className="preview-pills">{[['ir_materials','IR'],['business_plan','계획서'],['report','보고서']].map(([id,label])=><span key={id} className={(id==='report' ? [...categories].some(key=>key.includes('report')) : categories.has(id))?'available':''}>{label}</span>)}</div> :
          <p>{files===false?'자료 목록을 확인할 수 없습니다.':'자료 확인 중…'}</p>}</section>
      <section className="preview-line"><h3>AI 보고서</h3><span>{ops.aiReady?aiStatus(ops,company.id):'확인 중'}</span><small>{lastRun?.finished_at?koreaTimestamp(lastRun.finished_at):''}</small><button className="text-button" onClick={()=>onOpen(company,'sasurae-ai-analysis')}>보기</button></section>
      <section><h3>최근 이력</h3>{lastRun?.finished_at&&<p>{koreaTimestamp(lastRun.finished_at)} · AI 보고서 {aiStatus(ops,company.id)}</p>}{company.updated_at&&<p>{koreaTimestamp(company.updated_at)} · 업무정보 수정</p>}{company.imported_at&&<p>{koreaTimestamp(company.imported_at)} · 등록</p>}</section>
    </div>
    <footer>
      {admin&&company.status!=='포기'&&(!assigning?<button type="button" onClick={()=>setAssigning(true)}>배정 변경</button>:<form onSubmit={async e=>{e.preventDefault();if(await onAssign(company,person))setAssigning(false);}}>
        <select aria-label="담당 컨설턴트 선택" value={person} onChange={e=>setPerson(e.target.value)}><option value="">미배정</option>{people.filter(p=>p.role==='user'&&p.user_kind==='consultant'&&p.approved&&p.active).map(p=><option key={p.id} value={p.id}>{p.display_name || '업무 계정'}</option>)}</select>
        <button type="submit" disabled={busy}>저장</button><button type="button" onClick={()=>setAssigning(false)}>취소</button></form>)}
      <button type="button" className="primary" onClick={()=>onOpen(company)}>상세 열기 ›</button>
    </footer>
  </aside>;
}
