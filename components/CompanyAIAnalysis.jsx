'use client';
import { downloadBlob } from '../modules/exportXlsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addPseudoSampleFiles, listPseudoFiles, readPseudoFile, PSEUDO_ANALYSIS_MAX_BYTES } from '../modules/pseudoCompanyFiles';
import { downloadWordReport, downloadPdfReport, reportMarkdown, publicReport, reportSections } from '../modules/aiReportExport';
import { apiRequest, requestPseudoAnalysis, readAnalysisStatus } from '../modules/api';
import { COMPANY_DOCUMENT_CATEGORIES, listCompanyDocuments } from '../modules/companyDocuments';
import { OUTPUT_CATEGORIES, groupVersions, isDriveUrl, listLinks } from '../modules/fileLinks';
import { isAdmin } from '../modules/workflow';
import { sampleReport } from '../modules/pseudoSeed';
import { AIRunProgress, estimateMs, isActiveRun } from './AIProgress';
import { ASSESSMENT_RUBRIC, SURVEY_RESPONSE_COUNT, CRITICAL_AXES, EARLY_STAGE_COMPENSABLE_AXES } from '../modules/assessmentWeights';
import { formatDateTime } from '../modules/format';
import './aiAnalysis.css';

const SUPPORTED = new Set(['pdf','doc','docx','ppt','pptx','xls','xlsx','csv','txt','md','hwp','hwpx']);
const extOf = name => (String(name || '').match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
const label = file => String(file || '').replace(/^[0-9a-f-]{36}__/i, '');
const fmtDate = value => formatDateTime(value, '—');
function saveText(filename, text, type) {
  downloadBlob(new Blob([text], { type }), filename);
}
const LAST_FILES='apfs-ai-last-files:';
export const RETRY_EVENT='apfs-ai-retry';
const RETRY_KEY='apfs-ai-retry';
/** 다른 화면(알림)에서 '다시 시도'를 누르면 경영체 상세를 열고 이 표시를 남긴다. 상세의 분석 칸이 읽고 지운다. */
export function requestAnalysisRetry(companyId){try{sessionStorage.setItem(RETRY_KEY,companyId);}catch{}window.dispatchEvent(new CustomEvent(RETRY_EVENT,{detail:{companyId}}));}
function takeRetry(companyId){try{if(sessionStorage.getItem(RETRY_KEY)===companyId){sessionStorage.removeItem(RETRY_KEY);return true;}}catch{}return false;}
export default function CompanyAIAnalysis({ company, session, profile, onOpenDocuments, runs = [] }) {
  const pseudo=!!session?.pseudoMode;
  const permitted=pseudo||isAdmin(profile)||(profile?.role==='user'&&profile?.user_kind==='consultant');
  const [documents,setDocuments]=useState([]);
  const [driveLinks,setDriveLinks]=useState([]);
  const [selected,setSelected]=useState([]);
  const [loading,setLoading]=useState(true);
  const [submitting,setSubmitting]=useState(false);
  const [run,setRun]=useState(null);
  const [history,setHistory]=useState(null);
  const [historyError,setHistoryError]=useState('');
  const [chooser,setChooser]=useState(false);
  const [reportId,setReportId]=useState(null);
  const [busyReport,setBusyReport]=useState(null);
  const [cached,setCached]=useState({});
  const [allRuns,setAllRuns]=useState([]);
  const userAction=useRef(false);
  const runningRef=useRef(false);
  const version=useRef(0);
  // Drive 링크(전체공유)도 분석 자료로 고를 수 있다. 같은 대상의 링크는 최신 버전만.
  const linkChoices=useMemo(()=>[...groupVersions(driveLinks.filter(link=>!OUTPUT_CATEGORIES.includes(link.category)&&isDriveUrl(link.url))).values()].map(list=>list[0]).filter(link=>!(link.source_kind==='file'&&documents.some(doc=>(doc.path||doc.id)===link.source_ref))).map(link=>({id:'link:'+link.id,path:'link:'+link.id,name:link.title,category:link.category,created_at:link.created_at,link:true,url:link.url,version:link.version})),[driveLinks,documents]);
  const choices=useMemo(()=>[...documents,...linkChoices],[documents,linkChoices]);
  const readyFiles=choices.filter(file=>file.link||SUPPORTED.has(extOf(file.name)));
  const running=submitting||isActiveRun(run);
  runningRef.current=running;
  const estimate=run?.simulate_ms||estimateMs(runs.length?runs:[...(history||[]),...allRuns]);
  const [message,setMessage]=useState('');
  const [report,setReport]=useState(null);
  const categories=useMemo(()=>Object.fromEntries(COMPANY_DOCUMENT_CATEGORIES.map(item=>[item.id,item.label])),[]);
  const refresh=useCallback(async()=>{
    if(!company?.id)return;
    setLoading(true);try{const files=await (pseudo ? listPseudoFiles(session, company.id) : listCompanyDocuments(company.id));setDocuments(files);const links=await listLinks(session,{companyId:company.id}).catch(()=>[]);setDriveLinks(links);setSelected(items=>items.filter(id=>id.startsWith('link:')?links.some(link=>'link:'+link.id===id):files.some(file=>(file.path||file.id)===id)));}catch(e){setMessage(e.message);}finally{setLoading(false);}
  },[company?.id,pseudo,session?.user?.id]);
  useEffect(()=>{refresh();const onDocumentsUpdated=event=>{if(event.detail?.companyId===company?.id)refresh();};window.addEventListener('apfs-company-documents-updated',onDocumentsUpdated);return()=>window.removeEventListener('apfs-company-documents-updated',onDocumentsUpdated);},[refresh,company?.id]);
  useEffect(() => {
    if(!permitted)return;
    const controller=new AbortController();
    async function poll(){
      const requestVersion=version.current;
      try{
        const state=await readAnalysisStatus(session,company.id,controller.signal).catch(error=>{if(pseudo&&error?.name!=='AbortError')return {run:null,history:[],problem:error.message};throw error;});
        if(controller.signal.aborted||requestVersion!==version.current)return;
        const old=pseudo?await apiRequest(session,'/pseudo-ai-runs'):[];
        if(controller.signal.aborted||requestVersion!==version.current)return;
        setAllRuns(old);
        const local=old.filter(item=>item.company_id===company.id);
        const latestLocal=local.find(item=>item.simulated);
        setRun(latestLocal&&(!state.run||String(latestLocal.started_at)>String(state.run.started_at))?latestLocal:state.run);
        const entries=state.history||[];
        const previous=local.filter(item=>item.status==='completed'&&item.report);
        setHistory([...entries,...previous].sort((a,b)=>String(b.started_at).localeCompare(String(a.started_at))));
        setHistoryError(state.problem?`서버에 저장된 분석 결과를 읽지 못했어요: ${state.problem}`:'');
      }catch(error){if(!controller.signal.aborted)setHistoryError(error.message||'요청 이력을 불러오지 못했습니다.');}
    }
    poll();
    const timer=setInterval(poll,runningRef.current?2000:5000);
    return ()=>{controller.abort();clearInterval(timer);};
  },[company.id,permitted,pseudo,session,running]);
  // '다시 시도'(화면 아래 알림·실패 표시): 지난번 고른 파일로 바로 다시 분석한다.
  const [retryWanted,setRetryWanted]=useState(()=>takeRetry(company.id));
  useEffect(()=>{const on=event=>{if(event.detail?.companyId===company.id)setRetryWanted(true);};window.addEventListener(RETRY_EVENT,on);return()=>window.removeEventListener(RETRY_EVENT,on);},[company.id]);
  useEffect(()=>{
    if(!retryWanted||loading||running)return;
    setRetryWanted(false);takeRetry(company.id);
    let last=[];try{last=JSON.parse(localStorage.getItem(LAST_FILES+company.id)||'[]');}catch{}
    const keys=new Set(readyFiles.map(doc=>doc.path||doc.id));
    const ids=last.filter(id=>keys.has(id));
    if(!ids.length){setChooser(true);setMessage('지난번 분석 파일을 찾지 못했어요. 분석할 자료를 다시 골라 주세요.');return;}
    setSelected(ids);setMessage('지난번 고른 자료로 다시 분석해요.');analyze(ids);
  },[retryWanted,loading,running]); // eslint-disable-line react-hooks/exhaustive-deps
  function toggle(path){setSelected(items=>items.includes(path)?items.filter(item=>item!==path):items.concat(path).slice(-5));}
  async function analyze(chosen){
    // 버튼 onClick으로 이벤트가 들어와도 안전하게: 배열이 아니면 지금 고른 자료를 쓴다.
    const ids=Array.isArray(chosen)?chosen:selected;
    if(userAction.current||!permitted||!ids.length||running||company.status==='포기')return;
    userAction.current=true;version.current++;
    try{localStorage.setItem(LAST_FILES+company.id,JSON.stringify(ids));}catch{}
    setSubmitting(true);setMessage('');
    try{
      let job;
      if(pseudo){
        const linkIds=ids.filter(id=>id.startsWith('link:'));
        const files=await Promise.all(ids.filter(id=>!id.startsWith('link:')).map(id=>readPseudoFile(session,company.id,id)));
        if(files.reduce((total,file)=>total+file.size,0)>PSEUDO_ANALYSIS_MAX_BYTES)throw new Error('Pseudo 분석 자료는 합계 4MB 이하로 선택하세요.');
        const body=new FormData();
        files.forEach(file=>body.append('files',file));
        if(linkIds.length)body.set('link_urls',JSON.stringify(linkIds.map(id=>linkChoices.find(item=>item.id===id)).filter(Boolean).map(item=>({url:item.url,title:item.name}))));
        body.set('company_name',company.business_name||'');
        body.set('business_summary',company.business_summary||'');
        body.set('pseudo_company_key',company.id);
        job=await requestPseudoAnalysis(session,body);
      }else{
        job=await apiRequest(session,'/companies/'+encodeURIComponent(company.id)+'/ai-analysis',{
          method:'POST',body:{paths:ids,background:true},
        });
      }
      version.current++;setRun(job);
      setHistory(items=>[job,...(items||[]).filter(item=>item.id!==job.id)]);
      setChooser(false);
      window.dispatchEvent(new Event('apfs-analysis-changed'));
    }catch(error){setMessage(error.message||'분석을 접수하지 못했습니다.');}
    finally{setSubmitting(false);userAction.current=false;}
  }
  async function simulate(){
    if(userAction.current||running||company.status==='포기')return;
    userAction.current=true;setMessage('');
    try{
      const job={id:'p-sim-'+Date.now().toString(36),company_id:company.id,status:'queued',started_at:new Date().toISOString(),simulated:true,simulate_ms:15000,report:{...sampleReport(company.business_name),sources:documents.slice(0,3).map(file=>label(file.name))}};
      await apiRequest(session,'/pseudo-ai-runs',{method:'POST',body:job});
      version.current++;setRun(job);setChooser(false);
      window.dispatchEvent(new Event('apfs-analysis-changed'));
    }catch(error){setMessage(error.message||'체험을 시작하지 못했습니다.');}
    finally{userAction.current=false;}
  }
  const safeBase=String(company.business_name||'company').replace(/[\\/:*?"<>|]/g,'_').slice(0,60);
  async function rowReport(row, format) {
    if(userAction.current)return;
    userAction.current=true;setBusyReport(row.id);setMessage('');
    try{
      if(!format&&reportId===row.id){setReportId(null);setReport(null);return;}
      const data=row.report||cached[row.id]||(await readAnalysisStatus(session,company.id,undefined,row.id)).report;
      if(!data)throw new Error('보고서를 찾을 수 없습니다.');
      setCached(values=>({...values,[row.id]:data}));
      if(format==='pdf')await downloadPdfReport(data,safeBase+'_검토보고서');
      else if(format==='word')await downloadWordReport(data,safeBase+'_검토보고서');
      else if(format==='md')saveText(safeBase+'_검토보고서.md',reportMarkdown(data),'text/markdown;charset=utf-8');
      else if(format==='json')saveText(safeBase+'_검토보고서.json',JSON.stringify(publicReport(data),null,2),'application/json;charset=utf-8');
      else {setReport(data);setReportId(row.id);}
    }catch(error){setMessage(error.message||'보고서를 열지 못했습니다.');}
    finally{setBusyReport(null);userAction.current=false;}
  }
  return <section id="sasurae-ai-analysis" className="surface company-ai-analysis report-list" aria-labelledby="company-ai-title">
    <div className="section-head"><h2 id="company-ai-title">사수래 AI 보고서</h2>
      <button type="button" className="detail-button primary" disabled={loading||history===null||!permitted||running||!readyFiles.length||company.status==='포기'}
        aria-expanded={chooser} onClick={()=>{setChooser(open=>!open);if(!selected.length&&readyFiles.length===1)setSelected([readyFiles[0].path||readyFiles[0].id]);}}>{running?'분석 중…':history?.some(item=>item.status==='completed')?'사수래 AI로 다시 분석하기':'사수래 AI로 분석하기'}</button>
    </div>
    {run&&isActiveRun(run)&&<AIRunProgress run={run} estimate={estimate}/>}
    {pseudo&&permitted&&company.status!=='포기'&&<div className="ai-demo-row"><span>AI를 실제로 호출하지 않고 진행 표시와 예시 보고서를 15초 만에 체험할 수 있어요.</span><button type="button" className="ghost-button" disabled={running} onClick={simulate}>예시 분석 체험 (15초)</button></div>}
    {!loading&&!readyFiles.length&&permitted&&<div className="report-upload-prompt"><span>사업계획서나 IR 자료를 먼저 올려주세요.</span>{pseudo&&<button type="button" className="ghost-button small" title="가상 화면 전용: 이 경영체 이름·사업 내용으로 만든 연습용 예시 자료(IR 자료·사업계획서·진단·컨설팅 보고서 각 2개)를 넣어요." onClick={async()=>{try{await addPseudoSampleFiles(session,company);const files=await listPseudoFiles(session,company.id);setDocuments(files);setMessage('예시 자료를 넣었어요. [사수래 AI로 분석하기]를 눌러 보세요.');}catch(error){setMessage(error.message||'예시 자료를 넣지 못했어요.');}}}>예시 자료 넣기 (가상)</button>}{onOpenDocuments&&<button className="text-button" type="button" onClick={onOpenDocuments}>받은 자료 열기 ›</button>}</div>}
    {!permitted&&<p className="fine-print">관리자 또는 배정된 컨설턴트가 분석할 수 있습니다.</p>}
    {historyError&&<p role="alert" className="review-status failed">{historyError}</p>}
    <div className="table-wrap"><table className="report-history-table"><thead><tr><th scope="col">이름</th><th scope="col">요청일 (한국 시간)</th><th scope="col">상태</th><th scope="col"><span className="sr-only">작업</span></th></tr></thead>
      <tbody>{(history||[]).map(row=><tr key={row.id}>
        <td><b>분석 보고서</b>{row.status==='failed'&&row.id===run?.id&&run.error&&<small>{run.error}</small>}</td>
        <td><time dateTime={row.started_at}>{fmtDate(row.started_at)}</time></td>
        <td><span className={`report-state ${row.status}`}>{({queued:'분석 대기',running:'만드는 중',completed:'완료',failed:'실패'})[row.status]}</span></td>
        <td><div className="report-row-actions">{row.status==='completed'&&<>
          <button type="button" className="detail-button" disabled={!!busyReport} onClick={()=>rowReport(row)} aria-expanded={reportId===row.id}>{reportId===row.id?'접기':'보기'}</button>
          <details className="report-download"><summary className="detail-button">다운로드</summary><div>
            {[['pdf','PDF'],['word','Word'],['md','Markdown'],['json','JSON']].map(([id,name])=><button type="button" key={id} disabled={!!busyReport} onClick={e=>{e.currentTarget.closest('details').open=false;rowReport(row,id);}}>{name}</button>)}
          </div></details></>}</div></td>
      </tr>)}
      {!history?.length&&<tr><td colSpan="4" className="empty-state">{!permitted?'조회 권한이 없습니다.':history===null?'보고서 이력 확인 중…':'등록된 분석 보고서가 없습니다.'}</td></tr>}</tbody>
    </table></div>
    {chooser&&<div className="analysis-request-panel">
      <div className="section-head"><div><h3>분석할 자료 선택</h3><p>최대 {pseudo?4:15}MB · 파일 1~5개</p></div><button type="button" className="detail-button" disabled={submitting} onClick={()=>setChooser(false)}>닫기</button></div>
    <details className="ai-example-details">
      <summary>공개 IR 자료로 보는 분석 예시</summary>
      <div className="ai-example-body">
        <div className="ai-example-input"><span className="eyebrow">예시 입력 · IR 자료</span><b>GAIA-BT Series A 2026 NCD</b><p>공식 공개 투자자 덱 · PDF · 24장</p><a href="https://www.gaia-bt.com/investors/gaia-bt-series-a-2026-ncd.pdf" target="_blank" rel="noreferrer">공개 원문 보기 ↗</a></div>
        <div className="ai-example-output"><span className="eyebrow">예시 결과 · 실제 분석 실행 전 미리보기</span><h3>환자 유래 근거로 항암 신약 개발 의사결정을 돕는 플랫폼과 자체 후보물질을 함께 제시합니다.</h3>
          <div className="ai-example-columns"><article><b>자료에서 잡히는 강점</b><ul><li>유료 PoC, 공동연구, LOI 등 외부 검증 신호를 공개했습니다.</li><li>고객 업무 단계별 산출물과 투자금 사용 계획을 구분해 제시합니다.</li><li>팀 역할·제품·개발 단계가 덱 안에서 연결됩니다.</li></ul></article>
          <article><b>분석에서 나올 추가 확인</b><ul><li>유료 PoC 매출액, 재구매·반복 계약 여부, 고객별 매출을 확인할 필요가 있습니다.</li><li>시장 규모 산식·출처와 임상/환자 반응에 대한 독립 검증 범위를 확인해야 합니다.</li><li>계획 단계 마일스톤과 계약·완료된 성과를 구분해 검토합니다.</li></ul></article></div>
          <p className="ai-example-note">실제 분석을 실행하면 선택한 자료에서 근거 위치·가중 지표 점수·보완 질문을 생성합니다. 위 내용은 공개 덱을 바탕으로 화면 흐름을 보여주는 예시이며, 실시간 AI 응답은 아닙니다.</p>
        </div>
      </div>
    </details>
    <details className="ai-rubric-details"><summary>설문 가중치 기준 보기</summary><p>설문 응답 {SURVEY_RESPONSE_COUNT}명의 순위 응답을 Borda 점수로 환산했습니다. 상위 축과 축별 5개 지표의 가중치는 각각 100%가 되도록 정규화했습니다.</p><div className="ai-rubric-grid">{ASSESSMENT_RUBRIC.map(axis=><article key={axis.id}><b>{axis.label} · {axis.weight}%</b><ul>{axis.indicators.map(item=><li key={item.id}>{item.label} <strong>{item.weight}%</strong></li>)}</ul></article>)}</div><p>응답자가 특히 중요하다고 고른 축: {CRITICAL_AXES.map(item=>item.label+' '+item.respondents+'/10').join(' · ')}. 초기 단계에서 보완 가능하다고 본 축: {EARLY_STAGE_COMPENSABLE_AXES.map(item=>item.label+' '+item.respondents+'/10').join(' · ')}.</p></details>
    {pseudo&&<div className="alert pseudo-file-note">Pseudo에서도 선택한 파일의 내용으로 실제 분석을 실행합니다.</div>}
    {loading?<div className="progress-box compact-progress"><progress aria-label="분석할 자료 불러오는 중"/><span>자료 목록을 불러오는 중…</span></div>:<div className="ai-file-picker"><div className="ai-file-picker-head"><b>분석에 사용할 자료 ({selected.length}/5)</b><button type="button" className="detail-button" onClick={refresh}>목록 새로고침</button></div>{choices.length?COMPANY_DOCUMENT_CATEGORIES.map(cat=>{const items=choices.filter(doc=>doc.category===cat.id);if(!items.length)return null;const ids=items.filter(doc=>doc.link||SUPPORTED.has(extOf(doc.name))).map(doc=>doc.path||doc.id);return <div className="ai-file-group" key={cat.id}><div className="ai-file-group-head"><b>{cat.label}</b><span>{items.length}개</span>{ids.length>0&&<button type="button" className="text-button" disabled={!permitted||running} onClick={()=>setSelected(current=>{const all=ids.every(id=>current.includes(id));return all?current.filter(id=>!ids.includes(id)):[...new Set([...current,...ids])].slice(-5);})}>{ids.every(id=>selected.includes(id))?'이 구분 빼기':'이 구분 모두 고르기'}</button>}</div>{items.map(doc=>{const ext=doc.link?'drive':extOf(doc.name),supported=doc.link||SUPPORTED.has(ext),id=doc.path||doc.id;return <label className={'ai-file-choice'+(!supported?' unsupported':'')} key={id}><input type="checkbox" checked={selected.includes(id)} disabled={!permitted||!supported||running||(!selected.includes(id)&&selected.length>=5)} onChange={()=>toggle(id)}/><span><b>{label(doc.name)}</b><small>{doc.link?`Google Drive 링크 · V${doc.version||1}`:`${ext.toUpperCase()} · ${fmtDate(doc.created_at)}`}</small></span><em>{!supported?'형식 확인 필요':doc.link?'링크로 분석':ext==='hwp'||ext==='hwpx'?'한글 본문 분석':'분석 가능'}</em></label>;})}</div>;}) : <p className="empty-state">분석할 자료가 없습니다. ‘받은 자료’에 IR 자료·사업계획서·보고서 등을 먼저 올려 주세요(파일 또는 Drive 링크).</p>}<p className="fine-print ai-link-note">IR 자료뿐 아니라 사업계획서·진단/컨설팅 보고서·수행 확인서·기타 자료 모두 분석할 수 있어요. Drive 링크는 ‘전체공유’여야 AI가 열 수 있어요.</p></div>}
    <div className="ai-analysis-actions"><button type="button" className="detail-button primary" disabled={!permitted||running||!selected.length||company?.status==='포기'} onClick={() => analyze()}>{running?'분석 중…':'선택 자료 분석'}</button><span>PDF·Word·PowerPoint·Excel·CSV·TXT · 합계 최대 {pseudo ? 4 : 15}MB</span></div>
    </div>}
    {run&&!isActiveRun(run)&&<div className={`review-status ${run.status}`} role="status"><b>{({queued:'분석 대기',running:'만드는 중',completed:'검토 보고서 완료',failed:'분석 실패'})[run.status]}</b>
      <span>{run.status==='queued'||run.status==='running'?'다른 화면으로 이동해도 계속 처리합니다.':run.status==='failed'?(run.error||'다시 요청해 주세요.'):fmtDate(run.finished_at)}</span>
      {run.status==='failed'&&<button type="button" className="ghost-button small" disabled={running||submitting} onClick={()=>setRetryWanted(true)}>다시 시도</button>}</div>}
    {message&&<p className="form-message" role="status">{message}</p>}
    {report&&<article className="review-report" aria-label="사업계획서·IR 검토 보고서"><header><span>인트윈 · 농금원 투자 전 지원사업</span><h3>{report.company_name}</h3><time>{fmtDate(report.created_at)}</time></header>
      {reportSections(report).map(([title,items])=>title==='평가 항목과 근거'?
        <details key={title} className="review-evidence"><summary>{title} ({items.length})</summary>{items.map((item,index)=><p key={index}>{item}</p>)}</details>:
        <section key={title}><h4>{title}</h4>{items.length ? title==='핵심 요약'?<p>{items[0]}</p>:<ul>{items.map((item,index)=><li key={index}>{item}</li>)}</ul>:<p>확인된 내용 없음</p>}</section>)}
      {report.disclaimer&&<small>{report.disclaimer}</small>}
    </article>}

  </section>;
}
