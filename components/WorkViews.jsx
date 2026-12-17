'use client';
import AssignBoard from './AssignBoard';
import ConsultantNotices, { useConsultantNotices } from './assign/ConsultantNotices';
import { buildConsultantNotices } from '../modules/consultantNotice';
import { companyRegion, koreaDate } from '../modules/operationsDashboard';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { buildWeeklyConsultingXlsx, fridayReportPeriod, isValidReportPeriod, scheduledInPeriod } from '../modules/weeklyConsultingReport';
import { downloadBlob } from '../modules/exportXlsx';
import { sessionLabel } from '../modules/workflow';
import { buildReportRows, roundLabel, statusText } from '../modules/reportVersions';
import ReportUploadPanel from './consultant/ReportUploadPanel';
import { claimPrice, CLAIM_PRICES } from '../modules/settlementClaim';
import { downloadManagementLog, downloadSettlementClaim } from '../modules/reportDownloads';
import { SettlementPeriodList, SettlementTargets, useSettlement } from './settlement/SettlementSchedule';
import { InternalCell, InternalExtras, InternalRates, useInternal } from './settlement/InternalAmounts';
import { internalOf, internalTotals } from '../modules/settlementInternal';
import { findPeriod, settlementTargets, withDefaultPeriods } from '../modules/settlementPeriods';
import { ConsultantNames } from './people/PersonName';
import { awaitingConsultant, isSelfConsultant } from '../modules/phoneConsult';
import { areaOf, approxKm, distanceText } from '../modules/regionCentroids';
import { baseOf } from '../modules/visitRoute';
import { VisitRoutePanel } from './consultant/VisitRoute';

const tone = status => status === '제출 완료' ? 'green' : status === '미제출' ? 'amber' : status ? 'blue' : '';
const Badge = ({ children, tone: t }) => <span className={`pill ${t || ''}`}>{children}</span>;
function Frame({ title, desc, loading, error, children }) {
  return <section className="surface view-card" aria-busy={loading}><div className="section-head"><div><h2>{title}</h2><p>{desc}</p></div></div>
    {loading && <div className="progress-box" role="status"><progress aria-label="불러오는 중"/><span>자료를 불러오는 중입니다.</span></div>}
    {error && <div className="alert error" role="alert">{error}</div>}{!loading && children}</section>;
}
const Empty = ({ children }) => <div className="empty-state">{children}</div>;
function useJoin(companies, peopleById) {
  const byId = useMemo(() => Object.fromEntries(companies.map(company => [company.id, company])), [companies]);
  const consultant = company => company ? <ConsultantNames company={company} peopleById={peopleById} fallback={company.consultant_id ? '배정됨' : '미배정'} /> : '—';
  return { byId, consultant };
}

export const ASSIGN_NOTICE_SUBJECT='담당 컨설턴트 배정 안내';
export const assignNoticeSent=(emails,companyId)=>emails.find(item=>item.company_id===companyId&&item.status!=='failed'&&String(item.subject||'').includes(ASSIGN_NOTICE_SUBJECT));
const kstDate=value=>value?new Date(value).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric'}):'';

export function AssignmentView({ companies, peopleById, people = [], sessions = [], loading, error, onPick, admin = false, onAssign, onMove, onQuickAssign, rosterActions, onAutoAssign, onBatchAssign, onOpenBatch, onMail, emails = [], emailReady = false, mutationBusy = false, onApplyBatch, session, onBootstrapDone, onOpenDiagnosis }) {
  const { consultant } = useJoin(companies, peopleById);
  const [noticeFilter,setNoticeFilter]=useState('unsent');
  const [checked,setChecked]=useState([]);
  const assigned=useMemo(()=>companies.filter(item=>item.consultant_id&&item.status!=='포기'&&!isSelfConsultant(item))
    .sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||''))),[companies]);
  const unassignedCount=companies.filter(awaitingConsultant).length;
  const sentOf=company=>assignNoticeSent(emails,company.id);
  const unsent=assigned.filter(company=>!sentOf(company));
  const rows=noticeFilter==='unsent'&&emailReady?unsent:assigned;
  const picked=rows.filter(company=>checked.includes(company.id));
  const targets=picked.length?picked:(emailReady?unsent:[]);
  const toggle=id=>setChecked(ids=>ids.includes(id)?ids.filter(item=>item!==id):[...ids,id]);
  const allOn=rows.length>0&&rows.every(company=>checked.includes(company.id));
  const notice=useConsultantNotices(session,admin);
  const consultantNotices=useMemo(()=>buildConsultantNotices({consultants:people,companies,records:notice.records}),[people,companies,notice.records]);
  const consultantUnsent=notice.ready?consultantNotices.filter(item=>item.state!=='sent').length:0;
  return <Frame title="배정 관리" desc={admin?'미배정 기업을 지역 기준으로 배정하고, 배정 결과를 기업에 안내 메일로 알립니다.':'나에게 배정된 기업입니다.'} loading={loading} error={error}>
    {admin&&(()=>{
      const live=companies.filter(item=>item.status!=='포기'&&!isSelfConsultant(item)); // 자체 컨설턴트는 배정 절차 대상 아님
      const done1=live.length-unassignedCount;
      const done2=emailReady?assigned.length-unsent.length:0;
      const scheduled=new Set(sessions.filter(item=>item.kind==='diagnosis'&&(item.scheduled_on||item.appointment_confirmed)).map(item=>item.company_id));
      const done3=assigned.filter(item=>scheduled.has(item.id)).length;
      const current=unassignedCount>0?1:((emailReady&&unsent.length>0)||consultantUnsent>0?2:(done3<assigned.length?3:0));
      const go=()=>{
        if(current===1)document.getElementById('assign-board-title')?.scrollIntoView({behavior:'smooth',block:'start'});
        else if(current===2){setNoticeFilter('unsent');if(!(emailReady&&unsent.length>0)){document.getElementById('consultant-notices-title')?.scrollIntoView({behavior:'smooth',block:'start'});return;}setChecked([]);document.getElementById('assign-done-title')?.scrollIntoView({behavior:'smooth',block:'start'});}
        else if(current===3)onOpenDiagnosis?.();
      };
      const steps=[[1,'배정',done1,live.length,'곳 배정'],[2,'배정 안내 메일',done2,assigned.length,'곳 발송'],[3,'진단 일정 조율',done3,assigned.length,'곳 일정 잡음']];
      return <div className="assign-steps" aria-label="배정 절차">
        {steps.map(([n,label,done,total,unit])=><div key={n} className={`${current===n?'on':''}${total>0&&done>=total?' done':''}`} aria-current={current===n?'step':undefined}><span>{n}</span><b>{label}</b><small>{n===2&&!emailReady?'확인 중':`${done}/${total}${unit}`}{n===2&&notice.ready&&consultantNotices.length>0&&` · 컨설턴트 ${consultantNotices.length-consultantUnsent}/${consultantNotices.length}명`}</small></div>)}
        {current>0?<button type="button" className="primary next-step" onClick={go}>다음 단계로 · {steps[current-1][1]}</button>:<span className="pill green">모든 단계 완료</span>}
      </div>;
    })()}
    {admin&&onMove&&<AssignBoard companies={companies} consultants={people} onMove={onMove} onQuickAssign={onQuickAssign} onPick={onPick} busy={mutationBusy} roster={rosterActions} onAutoAssign={onAutoAssign} onApplyBatch={onApplyBatch} session={session} onBootstrapDone={onBootstrapDone}/>}
    {admin&&<RegionMatchingPanel companies={companies} people={people} sessions={sessions} onAssign={onAssign} onBatchAssign={onBatchAssign} onOpenBatch={onOpenBatch} onPick={onPick} loading={loading} mutationBusy={mutationBusy}/>}
    {admin&&!loading&&<VisitRoutePanel companies={companies} sessions={sessions} people={people} peopleById={peopleById} onPick={onPick}/>}
    <section className="assign-done" aria-labelledby="assign-done-title">
      <div className="section-head"><div><h3 id="assign-done-title">배정 완료 기업 <span className="pill">{assigned.length}곳</span></h3>
        {admin&&<p>경영체와 담당 컨설턴트에게 배정 안내 메일을 여기서 함께 보냅니다. 컨설턴트 안내는 아래에 있어요.</p>}</div>
        {admin&&<div className="assign-done-actions">
          <div className="batch-segment" role="group" aria-label="안내 메일 필터">{[['unsent','미발송만'],['all','전체']].map(([id,label])=><button type="button" key={id} aria-pressed={noticeFilter===id} onClick={()=>{setNoticeFilter(id);setChecked([]);}}>{label}</button>)}</div>
          <button type="button" className="primary" disabled={!emailReady||!targets.length} onClick={()=>onMail(targets)}>{picked.length?`선택 ${picked.length}곳`:`미발송 ${emailReady?unsent.length:0}곳`} 배정 안내 메일</button>
        </div>}
      </div>
      {!rows.length?<Empty>{noticeFilter==='unsent'&&admin&&emailReady&&assigned.length?'모든 배정 기업에 안내 메일을 보냈습니다.':'배정된 기업이 없습니다.'}</Empty>:
      <div className="table-wrap"><table className="view-table"><caption className="sr-only">배정 완료 기업</caption><thead><tr>
        {admin&&<th scope="col"><input type="checkbox" aria-label="모두 선택" checked={allOn} onChange={()=>setChecked(allOn?[]:rows.map(company=>company.id))}/></th>}
        <th scope="col">기업명</th><th scope="col">지역</th><th scope="col">담당 컨설턴트</th><th scope="col">단계</th>{admin&&<th scope="col">배정 안내</th>}<th scope="col"><span className="sr-only">상세</span></th></tr></thead>
        <tbody>{rows.map(company=>{const sent=sentOf(company);return <tr key={company.id}>
          {admin&&<td><input type="checkbox" aria-label={company.business_name+' 선택'} checked={checked.includes(company.id)} onChange={()=>toggle(company.id)}/></td>}
          <td><b>{company.business_name}</b></td><td>{areaParts(company.address)?.label||'주소 미확인'}</td><td>{consultant(company)}</td>
          <td><Badge tone={/대기/.test(company.status||'')?'amber':/완료/.test(company.status||'')?'green':'blue'}>{company.status||'—'}</Badge></td>
          {admin&&<td>{!emailReady?'확인 중':sent?<Badge tone="green">발송 {kstDate(sent.sent_at||sent.created_at)}</Badge>:<Badge tone="amber">미발송</Badge>}</td>}
          <td><button className="row-arrow" aria-label={`${company.business_name} 상세 보기`} onClick={() => onPick(company)}>→</button></td></tr>;})}</tbody></table></div>}
      {admin&&<ConsultantNotices notices={consultantNotices} ready={notice.ready} error={notice.error} session={session} onSent={notice.reload}/>}
    </section>
  </Frame>;
}

function areaParts(address) {
  const tokens=String(address||'').replace(/\([^)]*\)/g,' ').split(/\s+/).filter(Boolean);
  if(!tokens.length)return null;
  const province=tokens[0];
  const admin=tokens.slice(1).filter(token=>/(시|군|구)$/.test(token)).slice(0,2);
  const exact=[province,...admin].join(' ');
  const parent=admin.length>1?[province,admin[0]].join(' '):province;
  const label=admin.length?admin.join(' '):province;
  return {province,exact,parent,label};
}
function regionCandidates(company,companies,people,sessions) {
  const target=areaParts(company.address);
  const spot=areaOf(company.address); // 시·군·구 중심 좌표(대략)
  const activeByConsultant={}, visitsByConsultant={};
  const companyById=Object.fromEntries(companies.map(item=>[item.id,item]));
  for(const item of companies) {
    const id=item.consultant_id;
    if(!id||item.status==='포기'||/완료/.test(item.status||''))continue;
    activeByConsultant[id]=(activeByConsultant[id]||0)+1;
  }
  const today=new Date().toISOString().slice(0,10);
  const nearDate=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
  for(const item of sessions) {
    const assigned=companyById[item.company_id]?.consultant_id;
    if(assigned&&!item.remote&&item.scheduled_on>=today&&item.scheduled_on<=nearDate)
      visitsByConsultant[assigned]=(visitsByConsultant[assigned]||0)+1;
  }
  return people.filter(person=>person.role==='user'&&person.user_kind==='consultant'&&person.approved&&person.active)
    .map(person=>{
      const history=companies.filter(item=>item.consultant_id===person.id&&item.address&&item.status!=='포기').map(item=>areaParts(item.address)).filter(Boolean);
      let proximity=0;
      if(target)for(const old of history) {
        const level=old.exact===target.exact?3:old.parent===target.parent?2:old.province===target.province?1:0;
        proximity=Math.max(proximity,level);
      }
      const active=activeByConsultant[person.id]||0, visits=visitsByConsultant[person.id]||0;
      // 대략 거리: 출발 기준점(등록 지역 또는 담당 경영체가 많은 곳)과 진행 중인 담당 경영체 중 가장 가까운 곳
      let km=null, from='';
      if(spot?.level==='city'){
        const base=baseOf(person,companies);
        if(base?.level==='city'){km=approxKm(base,spot);from=base.label;}
        for(const item of companies){
          if(item.consultant_id!==person.id||item.id===company.id||item.status==='포기'||/완료/.test(item.status||''))continue;
          const area=areaOf(item.address);
          if(area?.level!=='city')continue;
          const d=approxKm(area,spot);
          if(km===null||d<km){km=d;from=item.business_name;}
        }
      }
      const distance=km===null?'':distanceText(km);
      const fit=proximity===3?'같은 시·군·구':proximity===2?'같은 시·군 권역':proximity===1?'같은 시·도':target?'기존 지역 이력 없음':'주소 미확인';
      const load='담당 '+active+'개 · 30일 내 방문 '+visits+'건';
      return {person,proximity,active,visits,fit,load,km,from,distance};
    }).sort((a,b)=>(a.km??999)-(b.km??999)||b.proximity-a.proximity||(a.active+a.visits*2)-(b.active+b.visits*2)||String(a.person.display_name).localeCompare(String(b.person.display_name),'ko'));
}

export function RegionMatchingPanel({companies,people,sessions,onAssign,onBatchAssign,onOpenBatch,onPick,loading,mutationBusy}) {
  const [areaFilter,setAreaFilter]=useState('전체');
  const [chosen,setChosen]=useState({});
  const [checked,setChecked]=useState([]);
  const unassigned=useMemo(()=>companies.filter(awaitingConsultant),[companies]);
  const areas=useMemo(()=>['전체',...Array.from(new Set(unassigned.map(item=>areaParts(item.address)?.label||'행정구역 미확인'))).sort((a,b)=>a.localeCompare(b,'ko'))],[unassigned]);
  const rows=useMemo(()=>unassigned.filter(item=>areaFilter==='전체'||(areaParts(item.address)?.label||'행정구역 미확인')===areaFilter),[unassigned,areaFilter]);
  const missingAddress=unassigned.filter(item=>!areaParts(item.address)).length;
  const candidatesById=useMemo(()=>Object.fromEntries(rows.map(company=>[company.id,regionCandidates(company,companies,people,sessions)])),[rows,companies,people,sessions]);
  const pickFor=company=>chosen[company.id]||candidatesById[company.id]?.[0]?.person.id||'';
  const selectedRows=rows.filter(company=>checked.includes(company.id));
  const allOn=rows.length>0&&rows.every(company=>checked.includes(company.id));
  const toggle=id=>setChecked(ids=>ids.includes(id)?ids.filter(item=>item!==id):[...ids,id]);
  async function assignSelected(){
    const items=selectedRows.map(company=>({company,consultantId:pickFor(company)})).filter(item=>item.consultantId);
    if(!items.length)return;
    const ok=await onBatchAssign(items);
    if(ok)setChecked([]);
  }
  return <section className="region-match-panel" aria-label="지역 기반 담당자 추천">
    <div className="region-match-heading"><div><span className="eyebrow">컨설턴트 이동 부담을 고려한 배정</span><h3>미배정 경영체 지역 매칭 <span className="pill">{unassigned.length}건</span></h3><p>같은 시·군·구의 기존 담당 이력을 우선 찾고, 같은 권역과 담당량을 함께 비교합니다.</p></div><label>지역 필터<select value={areaFilter} onChange={event=>setAreaFilter(event.target.value)}>{areas.map(area=><option key={area}>{area}</option>)}</select></label></div>
    <div className="region-match-note"><span aria-hidden="true">ⓘ</span><span>추천은 가까운 순입니다. 거리는 시·군·구 중심 좌표의 직선거리 × 1.3으로 낸 대략값(차로 시간은 평균 60km/h + 10분)이며, 컨설턴트의 등록 지역 또는 진행 중인 담당 경영체 중 가장 가까운 곳에서 잽니다. 실제 경로는 지도에서 확인해 주세요. 주소 미입력 {missingAddress}건</span></div>
    {!loading&&rows.length>0&&<div className="region-bulk-bar">
      <label className="region-check-all"><input type="checkbox" checked={allOn} disabled={mutationBusy} onChange={()=>setChecked(allOn?[]:rows.map(company=>company.id))}/> 전체 선택 <small>{selectedRows.length}/{rows.length}곳</small></label>
      <div><button type="button" disabled={!selectedRows.length||mutationBusy} onClick={()=>onOpenBatch(selectedRows.map(company=>company.id))}>직접 골라 배정</button>
        <button type="button" className="primary" disabled={!selectedRows.length||mutationBusy} onClick={assignSelected}>{selectedRows.length?`추천 후보로 ${selectedRows.length}곳 일괄 배정`:'일괄 배정할 기업을 선택하세요'}</button></div>
    </div>}
    {loading?<div className="progress-box compact-progress"><progress aria-label="지역 매칭 후보 계산 중"/><span>지역과 담당량을 비교하고 있습니다.</span></div>:rows.length?<div className="region-match-list">{rows.map(company=>{
      const candidates=candidatesById[company.id]||[];
      const picked=pickFor(company);
      const selected=candidates.find(item=>item.person.id===picked)||candidates[0];
      const area=areaParts(company.address);
      return <article className={`region-match-card${checked.includes(company.id)?' checked':''}`} key={company.id}>
        <input type="checkbox" className="region-check" aria-label={company.business_name+' 일괄 배정 선택'} checked={checked.includes(company.id)} disabled={mutationBusy} onChange={()=>toggle(company.id)}/>
        <div className="region-company"><button type="button" className="company-name-button" onClick={()=>onPick(company)}><b>{company.business_name}</b></button><span title={company.address || ''}>{area?.label || '주소 미확인'}{company.address ? ' · '+company.address : ''}</span><a href={company.address?'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(company.address):undefined} target="_blank" rel="noreferrer" aria-disabled={!company.address} onClick={event=>{if(!company.address)event.preventDefault();}}>위치 확인 ↗</a></div>
        {candidates.length?<div className="region-recommendation"><label>배정 후보<select value={picked} disabled={mutationBusy} onChange={event=>setChosen(current=>({...current,[company.id]:event.target.value}))}>{candidates.map(item=><option key={item.person.id} value={item.person.id}>{item.person.display_name||'업무 담당자'} · {item.distance?item.distance+' · ':''}{item.fit} · {item.load}</option>)}</select></label><div className="region-fit"><b>{selected?.fit}{selected?.distance?' · '+selected.distance:''}</b><span>{selected?.load}</span>{selected?.distance&&<small>{selected.from}에서 잰 대략 거리</small>}<small>{selected?.proximity>=2?'기존 담당 경영체의 같은 생활권 이력을 확인했습니다.':selected?.proximity===1?'같은 시·도 안의 기존 담당 이력을 참고했습니다.':'지역 이력이 없어 담당량이 적은 컨설턴트를 우선 제안합니다.'}</small></div><button type="button" className="primary" disabled={!picked||mutationBusy} onClick={()=>onAssign(company,picked)}>배정</button></div>:<div className="region-fit empty">승인·활성된 컨설턴트 계정이 없습니다.</div>}
      </article>;
    })}</div>:<div className="empty-state">현재 배정 대기 중인 경영체가 없습니다.</div>}
  </section>;
}

export const REPORT_TEMPLATES = [
 {type:'diagnosis',path:'/report-templates/diagnosis_2026.hwp',filename:'1. 기업진단보고서 (2026 ver.).hwp',title:'기업진단 보고서',detail:'기업 현황과 진단 의견, 요약 의견 및 현장 사진을 정리합니다.'},
 {type:'consulting',path:'/report-templates/consulting_2026.hwp',filename:'2. 컨설팅 보고서 (2026 ver.).hwp',title:'컨설팅 보고서',detail:'기업·제품·인력 현황과 회차별 컨설팅 내용 및 성과를 기록합니다.'},
 {type:'confirmation',path:'/report-templates/performance_confirmation_2026.hwp',filename:'3. 2026 투자 전 지원사업_수행 확인서 (2026 ver.).hwp',title:'수행 확인서',detail:'최종 컨설팅 회차 후 기업 서명을 받는 확인서입니다.'},
];
const REPORT_UI_KEY='apfs-ui-reports';
const readReportUi=()=>{try{return JSON.parse(sessionStorage.getItem(REPORT_UI_KEY))||{};}catch{return {};}};
export function ReportsView({sessions,companies,peopleById,versions=[],loading,error,onPick,canUpload=false,session,rawSession,onUploaded,onToast,admin=false}) {
 const {consultant}=useJoin(companies,peopleById);
 const [filter,setFilter]=useState(()=>readReportUi().filter||'missing'), [search,setSearch]=useState(()=>readReportUi().search||''), [person,setPerson]=useState(()=>readReportUi().person||'');
 const [openRows,setOpenRows]=useState([]);
 const [uploadId,setUploadId]=useState(null);
 useEffect(()=>{try{sessionStorage.setItem(REPORT_UI_KEY,JSON.stringify({filter,search,person}));}catch{}},[filter,search,person]);
 const today=koreaDate();
 // 사업체(사업자번호) 한 줄. 같은 사업자번호의 이전 연도 기록은 "재도전" 칩으로 펼쳐 본다.
 const allRows=useMemo(()=>buildReportRows({companies,sessions,versions,today}),[companies,sessions,versions,today]);
 const rows=allRows.filter(({company})=>(!person||company.consultant_id===person)&&company.business_name.toLowerCase().includes(search.trim().toLowerCase()));
 const missingCount=rows.filter(row=>row.state.missing.length).length;
 const visible=filter==='missing'?rows.filter(row=>row.state.missing.length):rows;
 const toggle=key=>setOpenRows(list=>list.includes(key)?list.filter(item=>item!==key):[...list,key]);
 const cells=(state)=>[
   state.diagnosisDone?<Badge tone="green">제출{state.diagnosis?` · ${kstDate(state.diagnosis.created_at)}`:''}</Badge>:<Badge tone={state.started?'amber':''}>{state.started?'미제출':'—'}</Badge>,
   state.consultingRound?<><Badge tone="green">{roundLabel(state.consultingRound)}</Badge>{state.consulting&&<small className="report-brn">최근 {kstDate(state.consulting.created_at)}</small>}</>:<Badge tone={state.started?'amber':''}>{state.started?'미제출':'—'}</Badge>,
 ];
 return <Frame title="보고 현황" desc="기업별 기업진단 보고서와 컨설팅 보고서(몇 차까지 완료)를 한눈에 확인하세요." loading={loading} error={error}>
 {admin&&<ManagementLogDownload session={session} disabled={!!error}/>}
 <div className="report-status-tabs" aria-label="제출 상태"><button type="button" aria-pressed={filter==='missing'} onClick={()=>setFilter('missing')}>누락 {missingCount}</button><button type="button" aria-pressed={filter==='all'} onClick={()=>setFilter('all')}>전체 {rows.length}</button></div>
 <p className="fine-print">같은 사업자번호는 한 곳으로 묶어 가장 최근 연도 기록을 보여줘요. 누락은 진단 보고서가 없거나, 방문을 마친 컨설팅 회차가 보고서의 진행 차수보다 클 때예요.</p>
 <div className="form-grid"><label>기업명<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="기업명 검색"/></label><label>담당<select value={person} onChange={e=>setPerson(e.target.value)}><option value="">전체</option>{Object.entries(peopleById).filter(([id])=>companies.some(company=>company.consultant_id===id)).map(([id,profile])=><option key={id} value={id}>{profile.display_name}</option>)}</select></label></div>
 <div className="table-wrap"><table className="view-table"><thead><tr>{['기업','담당','진단 보고서','컨설팅 보고서','상태'].map(label=><th scope="col" key={label}>{label}</th>)}{canUpload&&<th scope="col"><span className="sr-only">보고서 올리기</span></th>}</tr></thead><tbody>
 {visible.map(({key,company,state,earlier})=>{const [diag,cons]=cells(state);return <Fragment key={key}><tr>
   <td><button type="button" className="text-button report-company" onClick={()=>onPick(company,'sessions')}><b>{company.business_name}</b> ›</button><small className="report-brn">{company.business_registration_number}{company.program_year?` · ${company.program_year}년`:''}</small>
     {earlier.length>0&&<button type="button" className="chip-button" aria-expanded={openRows.includes(key)} onClick={()=>toggle(key)}>재도전 ({earlier.map(item=>item.company.program_year||'이전').join('·')} 이력){openRows.includes(key)?' ▲':' ▼'}</button>}</td>
   <td>{consultant(company)}</td><td>{diag}</td><td>{cons}</td>
   <td><Badge tone={state.missing.length?'amber':state.tone==='ok'?'green':''}>{statusText(state)}</Badge></td>
   {canUpload&&<td><button type="button" className="report-upload-button" disabled={company.status==='포기'} aria-label={company.business_name+' 보고서 업로드'} onClick={()=>setUploadId(company.id)}>업로드</button></td>}</tr>
   {openRows.includes(key)&&earlier.map(({company:old,state:oldState})=>{const [d,c]=cells(oldState);return <tr key={old.id} className="earlier-row"><td><button type="button" className="text-button report-company" onClick={()=>onPick(old,'sessions')}>{old.program_year||'이전'}년 기록 · {old.business_name} ›</button><small className="report-brn">{old.status}</small></td><td>{consultant(old)}</td><td>{d}</td><td>{c}</td><td><Badge tone={oldState.tone==='ok'?'green':''}>{statusText(oldState)}</Badge></td>{canUpload&&<td/>}</tr>;})}
 </Fragment>;})}
 {!visible.length&&<tr><td colSpan={canUpload?6:5} className="empty-state">{filter==='missing'&&rows.length?<>누락된 보고서가 없어요. <button type="button" className="text-button" onClick={()=>setFilter('all')}>전체 보기</button></>:'조건에 맞는 기업이 없습니다.'}</td></tr>}</tbody></table></div>
 {uploadId&&(()=>{const company=companies.find(item=>item.id===uploadId);return company?<ReportUploadPanel key={company.id} company={company} session={session} rawSession={rawSession} onClose={()=>setUploadId(null)} onUploaded={onUploaded} onToast={onToast}/>:null;})()}
 <section className="report-template-section" aria-labelledby="report-template-heading">
 <div className="report-template-heading"><div><h3 id="report-template-heading">보고 양식</h3><p>업무 단계에 맞는 2026년 양식을 내려받아 작성하세요.</p></div></div>
 <div className="report-template-grid">{REPORT_TEMPLATES.map(item=><article className="report-template-card" key={item.path}><div className="report-template-icon" aria-hidden="true">HWP</div><div className="report-template-copy"><h4>{item.title}</h4><p>{item.detail}</p><small>2026년 양식 · HWP</small></div><div className="report-template-actions"><a className="template-download" href={item.path} download={item.filename}>양식 다운로드</a></div></article>)}</div>
 </section>
 </Frame>;
}

function WeeklyConsultingExport({ sessions, companies, peopleById, disabled }) {
  const [period, setPeriod] = useState(fridayReportPeriod);
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState('');
  const eligible = companies;
  const ids = new Set(eligible.map(company => company.id));
  const valid = isValidReportPeriod(period.start, period.end);
  const weeklyCount = scheduledInPeriod(sessions, period.start, period.end).filter(session => ids.has(session.company_id)).length;

  async function exportReport() {
    if (!valid || disabled || exporting) return;
    setExporting(true);
    setMessage('');
    try {
      const blob = await buildWeeklyConsultingXlsx({ ...period, companies: eligible, sessions, peopleById });
      downloadBlob(blob, `농금원_주간보고_${period.start}_${period.end}.xlsx`);
      setMessage('주간 보고 파일을 만들었습니다.');
    } catch {
      setMessage('주간 보고 파일을 만들지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setExporting(false);
    }
  }

  return <section className="surface weekly-export">
    <div className="section-head"><div><h3>농금원 주간 보고</h3><p>기본 기간은 한국 시간 기준 토요일부터 금요일까지입니다. 누적 관리일지와 기간 내 일정이 한 파일에 들어갑니다.</p></div></div>
    <div className="form-grid">
      <label>시작일<input type="date" value={period.start} max={period.end || undefined} onChange={event => setPeriod({ ...period, start: event.target.value })}/></label>
      <label>마감일<input type="date" value={period.end} min={period.start || undefined} onChange={event => setPeriod({ ...period, end: event.target.value })}/></label>
    </div>
    <p role="status">{message || (valid ? `누적 경영체 ${eligible.length}개 · 기간 내 회차 ${weeklyCount}건` : '보고 기간을 확인하세요.')}</p>
    <button type="button" className="primary" disabled={!valid || disabled || !eligible.length || exporting} onClick={exportReport}>{exporting ? '파일 만드는 중…' : '주간 보고 XLSX 내려받기'}</button>
  </section>;
}

const reportQuarter = date => date?.match(/^\d{4}-\d{2}-\d{2}$/)
  ? date.slice(0,4)+'-Q'+Math.ceil(Number(date.slice(5,7))/3) : '';

const won = value => value ? value.toLocaleString('ko-KR') + '원' : '—';

export function SettlementView({ sessions, companies, peopleById = {}, rounds = [], session, loading, error, onPick }) {
  const [quarter,setQuarter]=useState(()=>reportQuarter(koreaDate()));
  const [expanded,setExpanded]=useState(null);
  // 경영체에서 컨설턴트를 직접 구한 곳은 컨설턴트 정산에서 빼고 아래에 따로 보여 준다(경영체 별도 정산).
  const selfCompanies=useMemo(()=>companies.filter(item=>isSelfConsultant(item)&&item.status!=='포기').sort((a,b)=>String(a.business_name).localeCompare(String(b.business_name),'ko')),[companies]);
  const settleCompanies=useMemo(()=>companies.filter(item=>!isSelfConsultant(item)),[companies]);
  const {byId,consultant}=useJoin(settleCompanies,peopleById);
  const settlement=useSettlement(session);
  const quarters=[...new Set([reportQuarter(koreaDate()),...sessions.map(item=>reportQuarter(item.scheduled_on)).filter(Boolean)])].sort().reverse();
  const groups=new Map();
  for(const item of sessions){
    if(!byId[item.company_id]||reportQuarter(item.scheduled_on)!==quarter)continue;
    if(!groups.has(item.company_id))groups.set(item.company_id,[]);
    groups.get(item.company_id).push(item);
  }
  const rows=[...groups].sort(([a],[b])=>byId[a].business_name.localeCompare(byId[b].business_name,'ko'));
  const count=rows.reduce((sum,[,items])=>sum+items.length,0);
  const visits=rows.reduce((sum,[,items])=>sum+items.reduce((s,item)=>s+claimPrice(item),0),0);
  const presentations=rounds.filter(event=>event.kind==='presentation'&&event.starts_at&&reportQuarter(koreaDate(new Date(event.starts_at)))===quarter).length;
  const total=visits+presentations*CLAIM_PRICES.presentation;
  const internal=useInternal(session,quarter);
  const [internalMessage,setInternalMessage]=useState('');
  const quarterSessions=rows.flatMap(([,items])=>items);
  const inside=internalTotals({sessions:quarterSessions,rates:internal.rates,items:internal.items,consultantOf:item=>byId[item.company_id]?.consultant_id});
  const period=findPeriod(withDefaultPeriods(settlement.periods,[Number(quarter.slice(0,4))]),quarter);
  const targets=settlementTargets({companies:settleCompanies,sessions,peopleById,submissions:settlement.submissions,period});
  const statusOf=id=>targets.find(row=>row.consultantId===id)?.status||'';
  const confirmed=targets.filter(row=>row.status==='확인').length;
  const consultantChoices=Object.entries(peopleById).filter(([,person])=>person?.display_name).map(([id,person])=>({id,name:person.display_name})).sort((a,b)=>a.name.localeCompare(b.name,'ko'));
  const internalCell=item=>internal.ready?<InternalCell session={session} internal={internal} quarter={quarter} item={item} value={internalOf(item,internal.rates,inside.overrides)} onMessage={setInternalMessage}/>:'—';
  const companyInternal=items=>{const values=items.map(item=>internalOf(item,internal.rates,inside.overrides).amount);return values.some(value=>value!==null)?won(values.reduce((sum,value)=>sum+(value||0),0)):'—';};
  const STATUS_TONE={미제출:'amber',제출:'blue',확인:'green'};
  return <Frame title="보고·정산" desc="분기를 선택해 경영체별 방문 회차와 청구 금액을 확인하고, 농금원 보고 파일을 내려받으세요." loading={loading} error={error}>
    <div className="settlement-toolbar"><Badge tone="amber">관리자 전용</Badge><label>조회 분기<select value={quarter} onChange={e=>{setQuarter(e.target.value);setExpanded(null);}}>
      {quarters.map(value=><option key={value} value={value}>{value.slice(0,4)}년 {value.slice(-1)}분기</option>)}
    </select></label></div>
    <div className="stat-grid view-stats settlement-totals">
      <div className="stat-card"><span>외부용 (농금원 청구) 합계</span><strong>{won(total)}</strong><small>진단·컨설팅 {count}건 {won(visits)} · 사업설명회 {presentations}회</small></div>
      <div className="stat-card"><span>내부용 (컨설턴트 지급) 합계</span><strong>{internal.ready&&(Object.keys(internal.rates).length||internal.items.length)?won(inside.total):'—'}</strong><small>{!internal.ready?'DB 준비 후':inside.missing?`단가 미설정 ${inside.missing}회 · `:''}{internal.ready&&`추가 항목 ${inside.extras.length}건`}{internal.ready&&(Object.keys(internal.rates).length>0)&&` · 차액 ${won(total-inside.total)}`}</small></div>
      <div className="stat-card"><span>정산 확인</span><strong>{confirmed}<small> / {targets.length}명</small></strong><small>제출 {targets.filter(row=>row.status==='제출').length} · 미제출 {targets.filter(row=>row.status==='미제출').length}</small></div>
    </div>
    <p className="settlement-note">외부용 금액은 청구내역 단가 기준입니다: 기업진단·대면 컨설팅 {won(CLAIM_PRICES.diagnosis)}, 비대면 컨설팅 {won(CLAIM_PRICES.consultingRemote)}, 사업설명회 1회 {won(CLAIM_PRICES.presentation)}. 내부용은 아래 기본 단가로 계산하고, 회차마다 '수정'으로 금액을 고칠 수 있어요.</p>
    <section className="surface internal-box" aria-label="내부용 금액">
      <InternalRates session={session} internal={internal} onMessage={setInternalMessage}/>
      <InternalExtras session={session} internal={internal} quarter={quarter} consultants={consultantChoices} onMessage={setInternalMessage}/>
      {(internalMessage||internal.error)&&<p className="fine-print" role="status">{internalMessage||internal.error}</p>}
    </section>
    <SettlementTargets session={session} settlement={settlement} quarter={quarter} companies={settleCompanies} sessions={sessions} peopleById={peopleById} internalByConsultant={internal.ready&&(Object.keys(internal.rates).length||internal.items.length)?inside.byConsultant:null}/>
    <details className="settle-schedule surface"><summary>분기별 정산 마감일 (2027년 1분기, 2분기 …)</summary>
      <SettlementPeriodList session={session} settlement={settlement} years={[Number(quarter.slice(0,4)),Number(quarter.slice(0,4))+1]} highlight={quarter}/>
    </details>
    <ReportDownloads quarter={quarter} sessions={sessions} companies={companies} peopleById={peopleById} rounds={rounds} session={session} disabled={!!error}/>
    <div className="table-wrap"><table className="view-table settlement-table">
      <thead><tr>{['경영체·회차','방문지','권역','담당 컨설턴트','외부용 (청구)','내부용','정산 확인'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(([id,items])=>{
        const company=byId[id];
        const open=expanded===id;
        return <Fragment key={id}>
          <tr><td><button type="button" className="text-button" aria-expanded={open} onClick={()=>setExpanded(open?null:id)}>{open?'⌄':'›'} <b>{company.business_name}</b> <small>{items.length}건</small></button></td>
          <td>—</td><td>—</td><td>{consultant(company)}</td><td>{won(items.reduce((s,item)=>s+claimPrice(item),0))}</td><td>{companyInternal(items)}</td><td>{statusOf(company.consultant_id)?<span className={`pill ${STATUS_TONE[statusOf(company.consultant_id)]}`}>{statusOf(company.consultant_id)}</span>:'—'}</td></tr>
          {open&&[...items].sort((a,b)=>a.scheduled_on.localeCompare(b.scheduled_on)).map(item=><tr className="settlement-round" key={item.id}>
            <td>{sessionLabel(item)} <small>{item.scheduled_on}</small></td><td>{item.remote?'비대면':company.address||'—'}</td><td>{item.remote?'—':companyRegion(company)}</td><td>{consultant(company)}</td><td>{won(claimPrice(item))}</td><td>{internalCell(item)}</td><td>{item.report_status==='제출 완료'?<small>보고 제출</small>:<small>—</small>}</td>
          </tr>)}
        </Fragment>;
      })}
      {!rows.length&&<tr><td colSpan={7}>이 분기에 등록된 방문 회차가 없습니다.</td></tr>}</tbody>
    </table></div>
    <details className="settle-schedule surface self-consultant-list"><summary>경영체 자체 진행 (정산 별도) · {selfCompanies.length}곳</summary>
      <p className="fine-print">경영체에서 컨설턴트를 직접 구한 곳이에요. 컨설턴트 정산·청구 금액에는 들어가지 않고, KPI에는 1곳당 맞춤형 컨설팅 1건으로 셉니다.</p>
      {selfCompanies.length?<ul className="overview-checklist">{selfCompanies.map(company=><li key={company.id}><span>{onPick?<button type="button" className="text-button" onClick={()=>onPick(company)}>{company.business_name} ›</button>:company.business_name}</span><b>{company.self_consultant_note||'메모 없음'}</b></li>)}</ul>:<p className="fine-print">해당 경영체가 없습니다.</p>}
    </details>
    <details className="legacy-export"><summary>업무 기록 상세 XLSX (예전 형식)</summary>
      <WeeklyConsultingExport sessions={sessions} companies={companies} peopleById={peopleById} disabled={!!error}/>
    </details>
  </Frame>;
}

// 농금원 관리일지(주간 보고, 암호 2026) — 보고 현황 위쪽에 둔다(관리자만).
function ManagementLogDownload({ session, disabled }) {
  const [asOf,setAsOf]=useState(()=>fridayReportPeriod().end);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const validDay=/^\d{4}-\d{2}-\d{2}$/.test(asOf);
  async function downloadLog(){
    if(busy||!validDay)return;setBusy(true);setMessage('');
    try{const {counts}=await downloadManagementLog(session,asOf);
      setMessage(counts?.length===4?`내려받았습니다. 경영체 ${counts[0]}곳 · 현장코칭 ${counts[1]}건 · 맞춤형 컨설팅 ${counts[2]}곳 · 사업설명회 ${counts[3]}곳`:'내려받았습니다.');}
    catch(problem){setMessage(problem.message||'관리일지를 만들지 못했습니다.');}
    finally{setBusy(false);}
  }
  return <div className="report-downloads">
    <section className="surface report-download-card">
      <div><h3>농금원 관리일지 <small>주간 보고</small></h3>
        <p>접수 경영체(Raw Data)·현장코칭·맞춤형 컨설팅·사업설명회 탭을 플랫폼 기록으로 채운 관리일지 양식입니다. 실적요약은 엑셀에서 자동 계산되고, 파일 암호는 <b>2026</b>입니다.</p></div>
      <label>기준일<input type="date" value={asOf} onChange={event=>setAsOf(event.target.value)}/></label>
      <button type="button" className="primary" disabled={disabled||busy||!validDay} onClick={downloadLog}>{busy?'파일 만드는 중…':'관리일지 XLSX 내려받기'}</button>
      <p className="fine-print" role="status">{message||'기준일까지 접수·진행된 기록이 들어갑니다. 투자상담 건수와 투자 후 지원사업 탭은 플랫폼에 기록이 없어 비워 둡니다.'}</p>
    </section>
  </div>;
}

// 분기 세부 청구내역 — 보고·정산 화면에 남긴다.
function ReportDownloads({ quarter, sessions, companies, peopleById, rounds, disabled }) {
  const [onlyReported,setOnlyReported]=useState(false);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  async function downloadClaim(){
    if(busy)return;setBusy(true);setMessage('');
    try{const out=await downloadSettlementClaim({companies,sessions,rounds,peopleById,quarter,onlyReported});
      setMessage(`내려받았습니다. 기업진단 ${out.diagnosis}건 · 컨설팅 ${out.consulting}곳 · 사업설명회 ${out.presentations}회`);}
    catch(problem){setMessage(problem.message||'청구내역을 만들지 못했습니다.');}
    finally{setBusy(false);}
  }
  return <div className="report-downloads">
    <section className="surface report-download-card">
      <div><h3>세부 청구내역 <small>{quarter.slice(0,4)}년 {quarter.slice(-1)}분기</small></h3>
        <p>기업진단·맞춤형 컨설팅·사업설명회 청구내역 3개 탭에 위 분기의 회차를 채웁니다. 합계와 청구금액은 엑셀 수식으로 계산됩니다.</p></div>
      <label className="check-line"><input type="checkbox" checked={onlyReported} onChange={event=>setOnlyReported(event.target.checked)}/>보고서 제출 완료 회차만</label>
      <button type="button" className="primary" disabled={disabled||busy} onClick={downloadClaim}>{busy?'파일 만드는 중…':'청구내역 XLSX 내려받기'}</button>
      <p className="fine-print" role="status">{message||'IR-DECK(디자인)과 사업설명회 비고(참여 VC 수)는 직접 적어 주세요.'}</p>
    </section>
  </div>;
}
