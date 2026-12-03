'use client';
import { useEffect, useRef, useState } from 'react';
import { apiRequest, requestPseudoAnalysis } from '../modules/api';
import { listCompanyDocuments, listCompanyDocumentLinks } from '../modules/companyDocuments';
import { listPseudoFiles, readPseudoFile, PSEUDO_ANALYSIS_MAX_BYTES } from '../modules/pseudoCompanyFiles';
import { aiLabel, companyRegion, koreaTimestamp } from '../modules/operationsDashboard';

const supported = /\.(pdf|docx?|pptx?|xlsx?|csv|txt|md)$/i;
const fileId = file => file.path || file.id;
const availableFile = file => ['business_plan','ir_materials'].includes(file.category) && supported.test(file.name);
const nameFor = person => person.display_name || '업무 계정';

function BatchDialog({title,subtitle,children,action,onClose,busy}) {
  const close=useRef(null);
  useEffect(()=>{close.current?.focus();},[]);
  useEffect(()=>{
    const escape=e=>{if(e.key==='Escape'&&!busy)onClose();};
    window.addEventListener('keydown',escape);
    return ()=>window.removeEventListener('keydown',escape);
  },[busy,onClose]);
  return <div className="modal-backdrop"><section className="edit-modal batch-dialog" role="dialog" aria-modal="true" aria-labelledby="batch-title">
    <header><div><h2 id="batch-title">{title}</h2><p>{subtitle}</p></div><button ref={close} type="button" className="icon-button" disabled={busy} aria-label="닫기" onClick={onClose}>×</button></header>
    <div className="batch-dialog-body">{children}</div>
    <footer><button type="button" disabled={busy} onClick={onClose}>닫기</button>{action}</footer>
  </section></div>;
}

export function AnalysisBatch({companies,session,runs,onClose,onUpload,onAccepted}) {
  const [files,setFiles]=useState({});
  const [links,setLinks]=useState({});
  const [choice,setChoice]=useState({});
  const [results,setResults]=useState({});
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  useEffect(()=>{
    let active=true;
    for(const company of companies){
      const request=session.pseudoMode?listPseudoFiles(session,company.id):listCompanyDocuments(company.id);
      request.then(items=>{
        if(!active)return;
        const eligible=items.filter(availableFile).sort((a,b)=>Number(b.category==='business_plan')-Number(a.category==='business_plan') || String(b.created_at).localeCompare(String(a.created_at)));
        setFiles(old=>({...old,[company.id]:eligible}));
        setChoice(old=>({...old,[company.id]:eligible[0]?fileId(eligible[0]):''}));
      }).catch(()=>{if(active)setFiles(old=>({...old,[company.id]:false}));});
      if(!session.pseudoMode)listCompanyDocumentLinks(company.id).then(items=>{
        if(active)setLinks(old=>({...old,[company.id]:items.filter(link=>['business_plan','ir_materials'].includes(link.category)).length}));
      }).catch(()=>{});
    }
    return ()=>{active=false;};
  },[companies,session]);
  const latest=company=>runs.find(run=>run.company_id===company.id);
  const working=company=>['분석 대기','만드는 중'].includes(aiLabel(latest(company)));
  const pending=companies.filter(company=>choice[company.id]&&company.status!=='포기'&&!working(company)&&!results[company.id]);
  async function submit(){
    if(lock.current||!pending.length||pending.length>3)return;
    lock.current=true;setBusy(true);
    const collected={};
    try {
      if(session.pseudoMode){
        for(const company of pending){
          try{
            const file=await readPseudoFile(session,company.id,choice[company.id]);
            if(file.size>PSEUDO_ANALYSIS_MAX_BYTES)throw new Error('Pseudo에서는 4MB 이하 자료를 분석할 수 있습니다.');
            const body=new FormData();
            body.append('files',file);body.set('company_name',company.business_name);body.set('business_summary',company.business_summary||'');body.set('pseudo_company_key',company.id);
            collected[company.id]={run:await requestPseudoAnalysis(session,body)};
          }catch(error){collected[company.id]={error:error.message};}
        }
      }else{
        const response=await apiRequest(session,'/ai-analysis-batch',{method:'POST',body:{items:pending.map(company=>({companyId:company.id,paths:[choice[company.id]]}))}});
        for(const item of response)collected[item.companyId]=item;
      }
    }catch(error){for(const company of pending)collected[company.id]={error:error.message};}
    finally{setResults(old=>({...old,...collected}));setBusy(false);lock.current=false;onAccepted();}
  }
  return <BatchDialog title="사수래 AI 분석 요청" subtitle={`선택한 ${companies.length}곳의 자료를 확인하고 분석을 요청하세요.`} onClose={onClose} busy={busy}
    action={<button type="button" className="primary" disabled={busy||!pending.length||pending.length>3} onClick={submit}>{busy?'접수 중…':`${pending.length}곳 분석 요청`}</button>}>
    <div className="table-wrap"><table><thead><tr><th>경영체</th><th>분석할 파일</th><th>결과</th></tr></thead><tbody>
      {companies.map(company=>{const docs=files[company.id],result=results[company.id],old=latest(company);return <tr key={company.id}>
        <td><b>{company.business_name}</b><small>{company.business_registration_number||'—'}</small></td>
        <td>{docs===undefined?'확인 중…':docs===false?'파일 목록을 불러오지 못했습니다.':docs.length?
          <select aria-label={company.business_name+' 분석할 파일'} value={choice[company.id]||''} disabled={busy||working(company)||!!result} onChange={e=>setChoice(curr=>({...curr,[company.id]:e.target.value}))}>
            {docs.map(file=><option key={fileId(file)} value={fileId(file)}>{file.name} · {koreaTimestamp(file.created_at)}</option>)}</select>:
          <><b>{links[company.id]?`Drive 링크 ${links[company.id]}개 · 파일 업로드 필요`:'사업계획서·IR 자료 없음'}</b><button type="button" className="text-button" disabled={busy} onClick={()=>onUpload(company)}>받은 자료에서 올리기 ›</button></>}</td>
        <td><span className={`batch-pill ${result?.error?'failed':result?.run||choice[company.id]?'ready':''}`}>{result?.error|| (result?.run?'접수 완료':company.status==='포기'?'포기 · 제외':working(company)?aiLabel(old):docs===undefined?'확인 중':docs?.length?(old?.status==='completed'?'다시 분석':'요청 가능'):'제외')}</span></td>
      </tr>;})}
    </tbody></table></div>
    <div className="batch-summary"><b>요청 가능 {pending.length}곳</b><span>제외·확인 중·처리됨 {companies.length-pending.length}곳</span></div>
    <p className="fine-print">한 번에 최대 3곳 · 접수 후 화면을 떠나도 계속 처리됩니다. 기업 목록에서 상태를 확인할 수 있습니다.</p>
  </BatchDialog>;
}

export function AssignmentBatch({companies,allCompanies,people,onAssign,onClose,onSaved,onNotify}) {
  const [mode,setMode]=useState('each');
  const [shared,setShared]=useState('');
  const [choices,setChoices]=useState({});
  const [results,setResults]=useState({});
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const consultants=people.filter(p=>p.role==='user'&&p.user_kind==='consultant'&&p.approved&&p.active).map(person=>{
    const assigned=allCompanies.filter(c=>c.assigned_consultant_id===person.id);
    const regions=[...new Set(assigned.map(companyRegion).filter(region=>region!=='미확인'))];
    return {person,regions,active:assigned.filter(c=>!['포기','완료'].includes(c.status)).length};
  });
  const forCompany=company=>mode==='all'?shared:choices[company.id]||'';
  const writable=companies.filter(c=>c.status!=='포기'&&!results[c.id]?.success);
  const valid=writable.length>0&&writable.every(forCompany);
  const doneIds=companies.filter(c=>results[c.id]?.success).map(c=>c.id);
  function options(region){
    const ranked=[...consultants].sort((a,b)=>Number(b.regions.includes(region))-Number(a.regions.includes(region))||a.active-b.active);
    return <><option value="">담당 컨설턴트 선택</option>{ranked.map(({person,regions,active})=><option key={person.id} value={person.id}>
      {nameFor(person)} · {regions.join(', ')||'권역 미확인'} · 진행 {active}곳</option>)}</>;
  }
  async function save(){
    if(lock.current||!valid)return;
    lock.current=true;setBusy(true);
    try{
      for(const company of writable){
        try{await onAssign(company,forCompany(company));setResults(old=>({...old,[company.id]:{success:true}}));}
        catch(error){setResults(old=>({...old,[company.id]:{error:error.message}}));}
      }
      onSaved();
    } finally {setBusy(false);lock.current=false;}
  }
  return <BatchDialog title="컨설턴트 배정" subtitle={`선택한 ${companies.length}곳의 담당 컨설턴트를 정하세요.`} onClose={onClose} busy={busy}
    action={<>{onNotify&&!busy&&doneIds.length>0&&<button type="button" onClick={()=>onNotify(doneIds)}>{doneIds.length}곳 배정 안내 메일</button>}
      {(writable.length>0||!doneIds.length)&&<button className="primary" type="button" disabled={busy||!valid} onClick={save}>{busy?'저장 중…':`${writable.length}곳 배정`}</button>}</>}>
    <div className="batch-segment" role="group" aria-label="배정 방법">{[['all','한 명에게 모두'],['each','곳마다 따로']].map(([id,label])=><button type="button" key={id} disabled={busy} aria-pressed={mode===id} onClick={()=>setMode(id)}>{label}</button>)}</div>
    {mode==='all'&&<label className="batch-shared">담당 컨설턴트<select value={shared} disabled={busy} onChange={e=>setShared(e.target.value)}>{options('')}</select></label>}
    <div className="table-wrap"><table><thead><tr><th>경영체</th><th>권역 · 구분</th><th>담당 컨설턴트</th></tr></thead><tbody>
      {companies.map(company=>{const region=companyRegion(company),value=forCompany(company),entry=consultants.find(c=>c.person.id===value);return <tr key={company.id}>
        <td><b>{company.business_name}</b><small>{company.business_registration_number||'—'}</small></td><td>{region}<small>{company.theme||'—'}</small></td>
        <td>{company.status==='포기'?'포기 · 제외':results[company.id]?.success?'배정 완료':mode==='all'?(entry?nameFor(entry.person):'선택 대기'):
          <select aria-label={company.business_name+' 담당 컨설턴트'} value={value} disabled={busy} onChange={e=>setChoices(old=>({...old,[company.id]:e.target.value}))}>{options(region)}</select>}
          {entry?.regions.includes(region)&&<small className="ops-green">같은 권역</small>}{results[company.id]?.error&&<small className="ops-red">{results[company.id].error}</small>}</td>
      </tr>;})}</tbody></table></div>
    <h3>컨설턴트 현황</h3><div className="table-wrap"><table><thead><tr><th>이름</th><th>기존 배정 권역</th><th>진행 중</th></tr></thead><tbody>
      {consultants.map(({person,regions,active})=><tr key={person.id}><td>{nameFor(person)}</td><td>{regions.join(', ')||'—'}</td><td>{active}곳</td></tr>)}</tbody></table></div>
    <p className="fine-print">배정 대기·등록 검토 기업은 배정 후 진단 대기로 변경됩니다. 진행 중인 단계는 현재 상태를 유지합니다.</p>
  </BatchDialog>;
}
