'use client';
import { AnalysisBatch, AssignmentBatch } from './CompanyBatchActions';
import { readAnalysisRuns } from '../modules/api';
import { AIRunTracker, AIRunInline, isActiveRun, estimateMs } from './AIProgress';
import { OperationsDashboard, DeliveryHistory } from './OperationsDashboard';
import IRCalendarView,{IRScheduleDialog} from './IRCalendarView';
import { hasIR,inputInSeoul,timestampFromSeoul,KIND_FIELD } from '../modules/irCalendar';
import ProfileSettings from './ProfileSettings';
import ActivityLog from './ActivityLog';
import CompanyDetailOverview, { receivedSummary, useReceivedDocuments } from './CompanyDetailOverview';
import InvestorReview from './InvestorReview';
import CompanyQuickPreview from './CompanyQuickPreview';
import BulkNotice from './BulkNotice';
import { aiLabel, companyIRDate, companyRegion, koreaDate, reportingWeek, within } from '../modules/operationsDashboard';
import { listPseudoFiles, ensurePseudoSampleFiles } from '../modules/pseudoCompanyFiles';
import { pseudoSampleFiles, makePseudoSeed } from '../modules/pseudoSeed';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest, sendPseudoTestEmail } from '../modules/api';
import { uploadReportFile, removeReportFile } from '../modules/reportFiles';
import { filterCompanies, intakeLabel, intakeOptions } from '../modules/companyFilters';
import ImportPanel from './ImportPanel';
import CompanyDocuments from './CompanyDocuments';
import CompanyAIAnalysis from './CompanyAIAnalysis';
import NotificationBell from './NotificationBell';
import { AssignmentView, ASSIGN_NOTICE_SUBJECT, ReportsView, SettlementView, REPORT_TEMPLATES } from './WorkViews';
import { buildCompanyXlsx, downloadBlob, resolveRange } from '../modules/exportXlsx';
import { canEditSessions, companyReportLabel, isAdmin, REPORT_STATUSES, sessionError, sessionLabel } from '../modules/workflow';

const blank = { business_name: '', business_registration_number: '', founded_year: '', theme: '', presentation_date: '', program_year: String(new Date().getFullYear()), business_summary: '', assigned_consultant_id: '', status: '배정 대기', cooperation_level: '', report_status: '미제출', ir_direct: false, ir_confirmed: false, ir_scheduled_at:'', representative_name:'', representative_phone:'', representative_email:'', representative_birth_year:'', representative_gender:'', contact_name:'', contact_phone:'', contact_email:'', address:'', address_verification:'미확인', notes:'', intween_notes:'' };
const DETAIL_TABS=[['overview','개요'],['documents','받은 자료'],['sessions','진단·컨설팅'],['analysis','사수래 AI 보고서'],['history','이력']];
const DESTINATION_TABS={'company-documents-title':'documents','sasurae-ai-analysis':'analysis','company-contacts':'overview',sessions:'sessions',history:'history'};
const EMPTY_OPS = {emails:[],aiRuns:[],irFiles:{},emailReady:false,aiReady:false,irReady:false};
const roleLabels = { host: '소유자(host)', admin: '관리자', user: '사용자' };
const PAGE_SIZES = [10, 20, 30, 40, 50, 'all'];
const SORTS = { name: ['기업명', c => c.business_name], founded: ['설립연도', c => (c.founded_year ? Number(c.founded_year) : null)], status: ['진행 상태', c => c.status], intake: ['접수', c => c.intake_date] };
const statusOptions = ['등록 검토', '배정 대기', '진단 대기', '컨설팅 진행', '보고서 검토', '완료'];
const auditActions = { INSERT: '생성', UPDATE: '수정', DELETE: '삭제', insert: '생성', update: '수정', delete: '삭제' };
function Pill({ children, tone = '' }) { return <span className={`pill ${tone}`}>{children}</span>; }
function companyNote(company, field) {
  const direct = String(company?.[field] || '').trim();
  if (direct) return direct;
  const keys = field === 'notes' ? ['특이사항', '특이 사항'] : ['인트윈 확인사항', '인트윈 확인 사항'];
  for (const key of keys) {
    const value = String(company?.source_payload?.[key] || '').trim();
    if (value) return value;
  }
  return '';
}


export default function Workspace({ session, profile: actualProfile, onSignOut, onProfile, capabilities = {} }) {
  const pseudoStorageKey = `apfs-pseudo-mode-${actualProfile.id}`;
  const [pseudoMode, setPseudoMode] = useState(() => {
    try { const saved = sessionStorage.getItem(pseudoStorageKey); return saved === 'admin' || saved === 'user' ? saved : null; }
    catch { return null; }
  });
  useEffect(() => {
    try { if (pseudoMode) sessionStorage.setItem(pseudoStorageKey, pseudoMode); else sessionStorage.removeItem(pseudoStorageKey); }
    catch { /* private browsing storage may be unavailable */ }
  }, [pseudoStorageKey, pseudoMode]);
  const profile = pseudoMode ? { ...actualProfile, id: pseudoMode === 'admin' ? 'p-admin' : 'p-user', role: pseudoMode, user_kind: 'consultant', display_name: pseudoMode === 'admin' ? '가상 관리자' : '가상 컨설턴트' } : actualProfile;
  const serviceSession = useMemo(() => pseudoMode ? { ...session, pseudoMode } : session, [session, pseudoMode]);
  const admin = isAdmin(profile), host = actualProfile.role === 'host';
  const canAddCompany = admin || (profile.role === 'user' && profile.user_kind === 'consultant');
  const [uiSeed] = useState(() => { try { return typeof window !== 'undefined' ? JSON.parse(sessionStorage.getItem(`apfs-ui-${profile.id}`) || '{}') : {}; } catch { return {}; } });
  const [section, setSection] = useState(uiSeed.section || 'overview');
  const [returnTo,setReturnTo]=useState(uiSeed.returnTo||'companies');
  const [companies, setCompanies] = useState([]), [people, setPeople] = useState([]), [selectedId, setSelectedId] = useState(uiSeed.selectedId || '');
  const [sessions, setSessions] = useState([]), [audits, setAudits] = useState([]), [loadedCompany, setLoadedCompany] = useState('');
  const [search, setSearch] = useState(uiSeed.search || ''), [searchDraft, setSearchDraft] = useState(uiSeed.search || ''), [categoryFilter, setCategoryFilter] = useState(uiSeed.categoryFilter || '전체');
  const [regionFilter,setRegionFilter]=useState(uiSeed.regionFilter || '');
  const directOnly = categoryFilter === 'ir';
  const [allSessions, setAllSessions] = useState([]), [sessionsBusy, setSessionsBusy] = useState(false), [sessionsError, setSessionsError] = useState('');
  const [statusFilter, setStatusFilter] = useState(uiSeed.statusFilter || '전체'), [consultantFilter, setConsultantFilter] = useState(uiSeed.consultantFilter || '전체'), [intakeFilter, setIntakeFilter] = useState(uiSeed.intakeFilter || '전체');
  const [busy, setBusy] = useState(true), [mutationBusy, setMutationBusy] = useState(false), [detailBusy, setDetailBusy] = useState(false);
  const [previewId,setPreviewId]=useState(null);
  const [irEditingId,setIrEditingId]=useState(null);
  const [irRounds,setIrRounds]=useState([]),[roundsError,setRoundsError]=useState('');
  const [detailTab,setDetailTab]=useState('overview');
  const lastDetailTabs=useRef({});
  function selectDetailTab(tab,companyId=selected?.id){
    if(companyId)lastDetailTabs.current[profile.id+':'+companyId]=tab;
    setDetailTab(tab);
  }
  const [checkedIds,setCheckedIds]=useState([]);
  const [batchAction,setBatchAction]=useState(null);
  const [analysisState,setAnalysisState]=useState({profileId:null,runs:[]});
  const batchCompanies=useMemo(()=>companies.filter(company=>checkedIds.includes(company.id)),[companies,checkedIds]);
  const dialogCompanies=useMemo(()=>batchAction?.ids.map(id=>companies.find(company=>company.id===id)).filter(Boolean)||[],[batchAction,companies]);
  const [bulk,setBulk]=useState(null);
  const [justAssigned,setJustAssigned]=useState([]);
  const [ops,setOps]=useState(EMPTY_OPS);
  const [batches,setBatches]=useState(null);
  const operationRequest=useRef(0);
  const [error, setError] = useState(''), [toast, setToast] = useState(''), [auditMessage, setAuditMessage] = useState('');
  const [editing, setEditing] = useState(null), [form, setForm] = useState(blank);
  const [emailMessages,setEmailMessages]=useState([]),[emailComposeOpen,setEmailComposeOpen]=useState(false),[emailSending,setEmailSending]=useState(false),[notifyKey,setNotifyKey]=useState(0),[emailDraft,setEmailDraft]=useState({recipient:'',subject:'',body:'',replyToPrevious:true});
  const [sessionForm, setSessionForm] = useState({ kind: 'consulting', round_number: 1, scheduled_on: '', scheduled_time:'' });
  const [pageSize, setPageSize] = useState(uiSeed.pageSize === 'all' ? 'all' : [10,20,30,40,50].includes(Number(uiSeed.pageSize)) ? Number(uiSeed.pageSize) : 10), [page, setPage] = useState(uiSeed.page || 1), [sortKey, setSortKey] = useState(['name','founded','status','intake'].includes(uiSeed.sortKey) ? uiSeed.sortKey : 'name'), [sortDir, setSortDir] = useState(uiSeed.sortDir === 'desc' ? 'desc' : 'asc');
  useEffect(() => { try { sessionStorage.setItem(`apfs-ui-${profile.id}`, JSON.stringify({section,selectedId,returnTo,search,regionFilter,categoryFilter,statusFilter,consultantFilter,intakeFilter,pageSize,page,sortKey,sortDir})); } catch {} }, [profile.id,section,returnTo,search,regionFilter,categoryFilter,statusFilter,consultantFilter,intakeFilter,pageSize,page,sortKey,sortDir]);
  // 화면 전환을 브라우저 히스토리에 기록해 뒤로가기/앞으로가기가 직전 화면(필터·스크롤 포함)으로 돌아가게 한다.
  useEffect(()=>{
    const onPop=event=>{
      const state=event.state;
      if(!state?.apfs)return;
      setSection(state.section);
      if(state.selectedId)setSelectedId(state.selectedId);
      if(state.returnTo)setReturnTo(state.returnTo);
      setPreviewId(null);
      const y=Number(state.scrollY)||0;
      requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo({top:y})));
    };
    window.addEventListener('popstate',onPop);
    return ()=>window.removeEventListener('popstate',onPop);
  },[]);
  useEffect(()=>{
    const target={apfs:true,section,selectedId:section==='detail'?selectedId:null,returnTo};
    const current=window.history.state;
    if(!current?.apfs){window.history.replaceState({...target,depth:0},'');return;}
    if(current.section===target.section&&current.selectedId===target.selectedId)return;
    window.history.replaceState({...current,scrollY:window.scrollY},'');
    window.history.pushState({...target,depth:(current.depth||0)+1},'');
  },[section,selectedId,returnTo]);
  function goBack(){
    if(window.history.state?.apfs&&window.history.state.depth>0)window.history.back();
    else setSection(returnTo);
  }
  const [rangeStart, setRangeStart] = useState(''), [rangeEnd, setRangeEnd] = useState('');
  const [irMonth,setIrMonth]=useState(()=>koreaDate().slice(0,7));
  const [exportState, setExportState] = useState(null), [exportError, setExportError] = useState('');
  const detailSequence = useRef(0), mutationLock = useRef(false);
  const peopleById = useMemo(() => ({ ...(isAdmin(profile) ? {} : { [profile.id]: profile }), ...Object.fromEntries(people.map(person => [person.id, person])) }), [people, profile.id, profile.display_name]); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = companies.find(company => company.id === selectedId) || companies[0];
  const received=useReceivedDocuments(selected?.id,serviceSession,section==='detail');
  const editor = canEditSessions(profile) && selected?.status !== '포기';
  const visible = useMemo(() => filterCompanies(companies, { search, status: statusFilter, consultant: consultantFilter, intake: intakeFilter, category: categoryFilter }).filter(company=>!regionFilter||companyRegion(company)===regionFilter), [companies, search, statusFilter, consultantFilter, intakeFilter, categoryFilter,regionFilter]);
  const sorted = useMemo(() => {
    const pick = SORTS[sortKey][1], direction = sortDir === 'asc' ? 1 : -1;
    return [...visible].sort((a, b) => {
      const x = pick(a), y = pick(b);
      if (x == null || x === '') return y == null || y === '' ? 0 : 1; // 빈 값은 항상 마지막
      if (y == null || y === '') return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko', { numeric: true })) * direction;
    });
  }, [visible, sortKey, sortDir]);
  const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = pageSize === 'all' ? sorted : sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const pageFrom = sorted.length ? (pageSize === 'all' ? 1 : (currentPage - 1) * pageSize + 1) : 0, pageTo = pageSize === 'all' ? sorted.length : Math.min(sorted.length, currentPage * pageSize);
  const filtersMounted = useRef(false);
  useEffect(() => { if (!filtersMounted.current) { filtersMounted.current = true; return; } setPage(1); }, [search, statusFilter, consultantFilter, intakeFilter, categoryFilter, regionFilter, sortKey, sortDir, pageSize]);
  const statuses = useMemo(() => ['전체', ...new Set(companies.map(company => company.status).filter(Boolean))], [companies]);
  const intakeName = useMemo(() => intakeLabel(companies), [companies]);
  const intakes = useMemo(() => ['전체', ...intakeOptions(companies)], [companies]);
  const consultants = useMemo(() => admin ? [...new Set(companies.map(company => company.assigned_consultant_id).filter(Boolean))].filter(id => peopleById[id]).map(id => ({ id, name: peopleById[id].display_name || '업무 담당자' })) : [], [companies, peopleById, admin]);
  const hasUnassigned = useMemo(() => admin && companies.some(company => !company.assigned_consultant_id), [companies, admin]);
  const filtersActive = !!(search || regionFilter || statusFilter !== '전체' || consultantFilter !== '전체' || intakeFilter !== '전체' || categoryFilter !== '전체');
  useEffect(() => { const id = setTimeout(() => setSearch(searchDraft.trim()), 250); return () => clearTimeout(id); }, [searchDraft]);
  useEffect(() => {
    const onKey = event => { if (event.key !== '/' || event.metaKey || event.ctrlKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return; const box = document.querySelector('.filter-search'); if (box) { event.preventDefault(); box.focus(); } };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
  function resetFilters() { setRegionFilter(''); setSearch(''); setSearchDraft(''); setStatusFilter('전체'); setConsultantFilter('전체'); setIntakeFilter('전체'); setCategoryFilter('전체'); }
  const currentSessions = loadedCompany === selected?.id ? sessions : [];
  const missingReports = currentSessions.filter(item => item.report_status !== '제출 완료');


  const refresh = useCallback(async () => {
    setBusy(true); setError('');
    // 같은 탭에서 다시 열 때는 직전 목록을 먼저 보여주고(즉시 표시) 뒤에서 최신 데이터로 교체한다.
    const cacheKey='apfs-cache-'+profile.id+'-'+(pseudoMode||'live');
    try{const cached=JSON.parse(sessionStorage.getItem(cacheKey)||'null');if(cached?.companies&&Date.now()-cached.at<30*60000){setCompanies(current=>current.length?current:cached.companies);setPeople(current=>current.length?current:cached.people||[]);}}catch{}
    try {
      const [nextCompanies, nextPeople] = await Promise.all([apiRequest(serviceSession, '/companies'), admin ? apiRequest(serviceSession, '/profiles') : Promise.resolve([])]);
      setCompanies(nextCompanies || []); setPeople(nextPeople || []);
      try{sessionStorage.setItem(cacheKey,JSON.stringify({at:Date.now(),companies:nextCompanies||[],people:nextPeople||[]}));}catch{}
      setSelectedId(id => nextCompanies?.some(company => company.id === id) ? id : nextCompanies?.[0]?.id || '');
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }, [serviceSession, admin, profile.id, pseudoMode]);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { if (!admin && ['assign','users','delivery','ir','activity'].includes(section)) setSection('overview'); }, [admin, section]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 4500); return () => clearTimeout(timer); }, [toast]);

  const refreshDetail = useCallback(async (companyId, signal) => {
    const sequence = ++detailSequence.current;
    setDetailBusy(true); setAudits([]); setAuditMessage('');
    try {
      const nextSessions = await apiRequest(serviceSession, `/companies/${companyId}/sessions`, { signal });
      if (sequence !== detailSequence.current || signal?.aborted) return;
      setSessions(nextSessions || []); setLoadedCompany(companyId);
      if (admin && capabilities.audit !== false) {
        try {
          const nextAudits = await apiRequest(serviceSession, `/audit?company_id=${encodeURIComponent(companyId)}`, { signal });
          if (sequence === detailSequence.current && !signal?.aborted) setAudits(nextAudits || []);
        } catch (problem) { if (problem.name !== 'AbortError' && sequence === detailSequence.current) setAuditMessage(problem.message); }
      }
    } catch (problem) { if (problem.name !== 'AbortError' && sequence === detailSequence.current) { setSessions([]); setLoadedCompany(''); setError(problem.message); } }
    finally { if (sequence === detailSequence.current) setDetailBusy(false); }
  }, [serviceSession, admin, capabilities.audit]);
  useEffect(() => {
    if (!selected?.id) { setSessions([]); setLoadedCompany(''); return; }
    const controller = new AbortController();
    refreshDetail(selected.id, controller.signal);
    return () => { controller.abort(); ++detailSequence.current; };
  }, [selected?.id, refreshDetail]);
  const refreshEmails=useCallback(async(companyId)=>{
    if((!admin&&!pseudoMode)||!companyId){setEmailMessages([]);return;}
    try{const messages=await apiRequest(serviceSession,`/companies/${companyId}/emails`);setEmailMessages(messages||[]);}catch{setEmailMessages([]);}
  },[serviceSession,admin,pseudoMode]);
  useEffect(()=>{if(selected?.id)refreshEmails(selected.id);else setEmailMessages([]);},[selected?.id,refreshEmails]);

  async function mutate(action, success) {
    if (mutationLock.current) return false;
    mutationLock.current = true; setMutationBusy(true); setError('');
    try { await action(); setToast(success); return true; }
    catch (problem) { setError(problem.message); return false; }
    finally { mutationLock.current = false; setMutationBusy(false); }
  }
  function pick(company, target) {
    selectDetailTab(DESTINATION_TABS[target] || lastDetailTabs.current[profile.id+':'+company.id] || 'overview',company.id);
    if(section!=='detail')setReturnTo(section);
    setSelectedId(company.id); setSection('detail'); setError('');
    window.scrollTo({top:0});
  }
  async function assignFromPreview(company, consultantId) {
    return mutate(async()=>{
      await apiRequest(serviceSession,'/companies/'+company.id,{method:'PATCH',body:{assigned_consultant_id:consultantId || null}});
      await refresh();
    },'담당 컨설턴트 배정을 저장했습니다.');
  }
  function lookupAddress(){
    if(typeof window==='undefined')return;
    const open=()=>new window.daum.Postcode({oncomplete:data=>{const address=data.roadAddress||data.jibunAddress||'';setForm(current=>({...current,address:address?`${address}${data.zonecode?` (${data.zonecode})`:''}`:current.address,address_verification:'확인 필요'}));}}).open();
    if(window.daum?.Postcode){open();return;}
    const existing=document.querySelector('script[data-daum-postcode]');
    if(existing){existing.addEventListener('load',open,{once:true});return;}
    const script=document.createElement('script');script.src='https://t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';script.async=true;script.dataset.daumPostcode='true';script.onload=open;script.onerror=()=>setError('주소 검색 서비스를 불러오지 못했습니다. 주소를 직접 입력해 주세요.');document.head.appendChild(script);
  }
  function copyKnownAddress(){
    const normalized=value=>String(value||'').replace(/[^0-9]/g,'');
    const businessNo=normalized(form.business_registration_number);
    const match=companies.find(company=>businessNo&&normalized(company.business_registration_number)===businessNo&&company.address)
      ||companies.find(company=>form.business_name.trim()&&company.business_name.trim()===form.business_name.trim()&&company.address);
    if(!match){setToast('기존 등록 자료에서 일치하는 주소를 찾지 못했습니다. 주소 검색을 이용해 주세요.');return;}
    setForm(current=>({...current,address:match.address,address_verification:'확인 필요'}));
    setToast('기존 등록 자료의 주소를 복사했습니다. 기업에 확인한 뒤 주소 확인 상태를 갱신하세요.');
  }
  function fillKnownAddressOnBlur(){
    if(form.address)return;
    const normalized=value=>String(value||'').replace(/[^0-9]/g,'');
    const businessNo=normalized(form.business_registration_number);
    const match=companies.find(company=>businessNo&&normalized(company.business_registration_number)===businessNo&&company.address)
      ||companies.find(company=>form.business_name.trim()&&company.business_name.trim()===form.business_name.trim()&&company.address);
    if(match)setForm(current=>({...current,address:match.address,address_verification:'확인 필요'}));
  }
  function openEmailComposer(requestTitle){
    if(!selected||(!admin&&!pseudoMode)||selected.status==='포기')return;
    const latest=emailMessages.find(message=>message.status==='sent');
    setEmailDraft({recipient:selected.contact_email||selected.representative_email||'',subject:`[농금원] ${selected.business_name} 자료 요청`,body:`안녕하세요. ${selected.business_name} 담당자님.\n\n농금원 지원사업 관련하여 아래 내용을 확인 부탁드립니다.\n\n요청 사항: \n회신 기한: \n\n감사합니다.`,replyToPrevious:!!latest?.provider_message_id});
    if(typeof requestTitle==='string')setEmailDraft(draft=>({...draft,subject:`[농금원] ${requestTitle}`,
      body:`안녕하세요. ${selected.business_name} 담당자님.\n\n농금원 지원사업 관련 ${requestTitle}드립니다. 확인 후 회신해 주세요.\n\n감사합니다.`,replyToPrevious:false}));
    setEmailComposeOpen(true);
  }
  async function sendCompanyEmail(event){
    event.preventDefault();if(!selected||(!admin&&!pseudoMode)||emailSending)return;
    if(serviceSession.pseudoMode&&!window.confirm(`Pseudo 테스트 메일을 실제로 전송합니다.\n받는 사람: ${emailDraft.recipient}\n\n허용된 테스트 주소로만 발송됩니다. 계속할까요?`))return;
    setEmailSending(true);setError('');
    try{
      let sent;
      if(serviceSession.pseudoMode){
        const liveSent=await sendPseudoTestEmail(session,{mode:'pseudo',recipient:emailDraft.recipient,subject:emailDraft.subject,body:emailDraft.body,send_number:emailMessages.filter(item=>item.status==='sent').length+1});
        sent=await apiRequest(serviceSession,`/companies/${selected.id}/emails`,{method:'POST',body:{...emailDraft,...liveSent}});
      }else sent=await apiRequest(serviceSession,`/companies/${selected.id}/emails`,{method:'POST',body:emailDraft});
      await refreshEmails(selected.id);setNotifyKey(key=>key+1);setEmailComposeOpen(false);setToast(serviceSession.pseudoMode?`Pseudo 테스트 메일을 ${sent.recipient}로 실제 발송했습니다.`:`${sent.send_number}회차 메일을 발송했습니다.${sent.threaded?' 기존 메일 대화에 연결했습니다.':''}`);
    }catch(problem){setError(problem.message);}
    finally{setEmailSending(false);}
  }
  const formOrigin = useRef('');
  function openEditor(values, id) { formOrigin.current = JSON.stringify(values); setForm(values); setEditing(id); }
  function closeEditor() { if (mutationBusy) return; if (JSON.stringify(form) !== formOrigin.current && !window.confirm('입력한 내용이 저장되지 않았어요. 닫을까요?')) return; setEditing(null); }
  const emailOrigin = useRef('');
  useEffect(() => { if (emailComposeOpen) emailOrigin.current = JSON.stringify(emailDraft); }, [emailComposeOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  function closeEmail() { if (emailSending) return; if (JSON.stringify(emailDraft) !== emailOrigin.current && !window.confirm('작성 중인 메일이 사라져요. 닫을까요?')) return; setEmailComposeOpen(false); }
  useEffect(() => {
    if (!editing && !emailComposeOpen) return;
    const onKey = event => { if (event.key !== 'Escape') return; if (editing) closeEditor(); else closeEmail(); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  });
  function startCreate() { if (!canAddCompany) return; openEditor({ ...blank, assigned_consultant_id: admin ? '' : profile.id, status: admin ? '배정 대기' : '등록 검토' }, 'new'); }
  function startEdit(company) { if (!admin) return; const values=Object.fromEntries(Object.keys(blank).map(key => [key, key === 'ir_scheduled_at' ? inputInSeoul(company[key]) : company[key] ?? blank[key]])); if(company.status==='포기'){values.ir_confirmed=false;values.ir_scheduled_at='';} openEditor(values, company.id); }
  async function exportXlsx() {
    if (exportState) return;
    setExportError('');
    const range = resolveRange(sorted.length, rangeStart, rangeEnd);
    if (range.error) { setExportError(range.error); return; }
    setExportState({ phase: '준비 중', done: 0, total: range.to - range.from + 1 });
    try {
      const blob = await buildCompanyXlsx(sorted, { ...range, intakeName, resolveConsultant: company => peopleById[company.assigned_consultant_id]?.display_name || (company.assigned_consultant_id ? '배정됨' : '미배정'), onProgress: setExportState });
      downloadBlob(blob, `경영체목록_${new Date().toISOString().slice(0, 10)}_${range.from}-${range.to}.xlsx`);
      setToast(`${(range.to - range.from + 1).toLocaleString()}행을 XLSX로 내보냈습니다.`);
    } catch { setExportError('XLSX 파일을 만들지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    finally { setExportState(null); }
  }
  async function toggleIrConfirmed(company) {
    if (!admin || company.status==='포기') return;
    const confirmed=!company.ir_confirmed;
    await mutate(async()=>{await apiRequest(serviceSession,`/companies/${company.id}`,{method:'PATCH',body:{ir_confirmed:confirmed,ir_confirmed_at:confirmed?new Date().toISOString():null}});await refresh();},confirmed?'IR 확정으로 기록했습니다.':'IR 확정을 해제했습니다.');
  }
  async function saveCompany(event) {
    event.preventDefault();
    const creating = editing === 'new';
    if (!canAddCompany || (!admin && !creating)) return;
    const payload = admin ? {
      ...form,
      business_name: form.business_name.trim(),
      program_year: form.program_year ? Number(form.program_year) : null,
      assigned_consultant_id: form.assigned_consultant_id || null,
      ir_scheduled_at: timestampFromSeoul(form.ir_scheduled_at)
    } : {
      business_name: form.business_name.trim(),
      business_registration_number: form.business_registration_number || null,
      founded_year: form.founded_year || null,
      theme: form.theme || null,
      program_year: form.program_year ? Number(form.program_year) : null,
      presentation_date: form.presentation_date || null,
      business_summary: form.business_summary || null,
      assigned_consultant_id: profile.id,
      status: '등록 검토',
      ir_direct: false,
      ir_confirmed: false,
      ir_confirmed_at: null,
      ir_scheduled_at: null,
      address: form.address || null,
      address_verification: form.address ? '확인 필요' : '미확인'
    };
    if (!payload.business_name) { setError('경영체명을 입력하세요.'); return; }
    const ok = await mutate(async () => {
      const data = await apiRequest(serviceSession, creating ? '/companies' : `/companies/${editing}`, { method: creating ? 'POST' : 'PATCH', body: payload });
      setEditing(null); setSelectedId(data.id); await refresh();
    }, admin ? '경영체 업무정보를 저장했습니다.' : '등록 요청을 저장했습니다. 관리자 검토 전까지 내 경영체 목록에서 확인할 수 있습니다.');
    if (ok) setSection('detail');
  }
  async function quickAssignRegion(company, consultantId) {
    if (!admin || !consultantId || company.status === '포기') return;
    const consultant = peopleById[consultantId];
    if (!window.confirm(company.business_name+'을(를) '+(consultant?.display_name || '선택한 컨설턴트')+'에게 배정할까요? 주소·기존 지역·담당량 기준 추천이며, 이동 거리를 보장하지 않습니다.')) return;
    await mutate(async () => {
      await assignBatchCompany(company, consultantId);
      await refresh();
      setJustAssigned([company.id]);
    }, (consultant?.display_name || '컨설턴트')+'에게 배정했습니다.');
  }
  async function abandonCompany(company) {
    if (!admin) return;
    const restoring=company.status==='포기';
    const prompt=restoring?`${company.business_name}을(를) 포기 상태에서 해제할까요? 배정 대기 상태로 돌아갑니다.`:`${company.business_name}을(를) 포기 처리할까요? 기업과 기존 회차·보고서 기록은 보존되며, IR 확정·일정과 신규 업무는 중단됩니다.`;
    if (!window.confirm(prompt)) return;
    const patch=restoring?{status:'배정 대기'}:{status:'포기',ir_confirmed:false,ir_confirmed_at:null,ir_scheduled_at:null};
    await mutate(async () => { await apiRequest(serviceSession, `/companies/${company.id}`, { method: 'PATCH', body: patch }); await refresh(); }, restoring?'포기 상태를 해제해 배정 대기로 돌렸습니다.':'경영체를 포기 처리했습니다. 기존 기록은 유지됩니다.');
  }
  async function removeCompany(company) {
    if (!admin || !window.confirm('경영체 업무정보를 삭제할까요? 연결된 회차가 있으면 서버에서 삭제를 차단합니다.')) return;
    await mutate(async () => { await apiRequest(serviceSession, `/companies/${company.id}`, { method: 'DELETE' }); await refresh(); setSection('companies'); }, '경영체 업무정보를 삭제했습니다.');
  }
  async function addSession(event) {
    event.preventDefault(); if (!selected || !editor || loadedCompany !== selected.id) return;
    const problem = sessionError(sessionForm, currentSessions);
    if (problem) { setError(problem); return; }
    await mutate(async () => {
      await apiRequest(serviceSession, `/companies/${selected.id}/sessions`, { method: 'POST', body: { kind: sessionForm.kind, round_number: Number(sessionForm.round_number), scheduled_on: sessionForm.scheduled_on || null, scheduled_time: sessionForm.scheduled_time || null } });
      setSessionForm({ kind: 'consulting', round_number: 1, scheduled_on: '', scheduled_time:'' }); await refreshDetail(selected.id);
    }, '새 상담 회차를 등록했습니다. 기존 회차는 덮어쓰지 않았습니다.');
  }
  async function uploadSessionReport(item, file) {
    if (!editor || !file || !selected) return;
    if (file.size > 20 * 1024 * 1024) { setError('보고서 파일은 20MB 이하로 선택하세요.'); return; }
    await mutate(async () => {
      let metadata;
      if (serviceSession.pseudoMode) metadata={path:'pseudo/'+item.id+'/'+file.name,name:file.name,file_size:file.size};
      else metadata=await uploadReportFile(session,selected.id,item.id,file);
      try { await apiRequest(serviceSession, '/sessions/' + item.id + '/report', { method: 'POST', body: metadata }); }
      catch(error) { if (!serviceSession.pseudoMode) await removeReportFile(session, metadata.path); throw error; }
      await refreshDetail(selected.id);
    }, '회차 보고서를 업로드했습니다.');
  }
  async function downloadSessionReport(item) {
    if (serviceSession.pseudoMode) { setToast('Pseudo 미리보기는 파일 이름과 크기만 가상으로 기록하며, 파일 내용은 저장하지 않습니다.'); return; }
    try { const report = await apiRequest(serviceSession, '/sessions/' + item.id + '/report'); if (!report?.url) throw new Error('등록된 보고서가 없습니다.'); const link=document.createElement('a'); link.href=report.url; link.target='_blank'; link.rel='noreferrer'; document.body.appendChild(link); link.click(); link.remove(); }
    catch(problem) { setError(problem.message); }
  }
  async function updateSession(item, patch) {
    if (!editor || !selected || loadedCompany !== selected.id) return;
    return mutate(async () => {
      await apiRequest(serviceSession, `/sessions/${item.id}`, { method: 'PATCH', body: patch });
      await refreshDetail(selected.id);
    }, '방문 일정과 보고 상태를 저장했습니다.');
  }
  async function removeSession(item) {
    if (!admin || !window.confirm('이 상담 회차를 삭제할까요? 되돌리려면 관리자의 데이터 복원이 필요합니다.')) return;
    await mutate(async () => { await apiRequest(serviceSession, `/sessions/${item.id}`, { method: 'DELETE' }); await refreshDetail(selected.id); }, '상담 회차를 삭제했습니다.');
  }
  async function updatePerson(person, patch) {
    if (!admin || (person.role === 'host' && !host)) return;
    const name = person.display_name || '이 계정';
    const roleName = value => ({ host: '소유자', admin: '관리자', user: '사용자' })[value] || value;
    const risky = 'role' in patch ? `${name}의 역할을 ${roleName(person.role)} → ${roleName(patch.role)}(으)로 바꿀까요?`
      : patch.approved === false ? `${name}의 승인을 취소할까요? 바로 업무 화면에 접근할 수 없게 됩니다.`
      : patch.active === false ? `${name} 계정을 중지할까요? 로그인해도 업무를 할 수 없게 됩니다.`
      : patch.approved === true ? `${name} 계정을 승인할까요?` : '';
    if (risky && !window.confirm(risky)) return;
    await mutate(async () => {
      await apiRequest(serviceSession, `/profiles/${person.id}`, { method: 'PATCH', body: patch });
      setPeople(await apiRequest(serviceSession, '/profiles') || []);
    }, '계정의 승인·권한 설정을 저장했습니다.');
  }
  const SESSION_SECTIONS = ['overview','assign', 'reports', 'settlement'];
  const loadAllSessions = useCallback(async () => {
    setSessionsBusy(true); setSessionsError('');
    try { setAllSessions(await apiRequest(serviceSession, '/sessions') || []); }
    catch (problem) { setSessionsError(problem.message); }
    finally { setSessionsBusy(false); }
  }, [serviceSession]);
  useEffect(() => { if (SESSION_SECTIONS.includes(section)) loadAllSessions(); }, [section, loadAllSessions]);
  const loadOperations=useCallback(async ()=>{
    if(!admin)return;
    const request=++operationRequest.current;
    const jobs=[apiRequest(serviceSession,'/companies/import-history')];
    if(!pseudoMode) jobs.push(apiRequest(serviceSession,'/operations-dashboard'));
    else jobs.push((async()=>{
      const confirmed=companies.filter(company=>hasIR(company,koreaDate()));
      const checks=await Promise.all(confirmed.map(async company=>[company.id,(await listPseudoFiles(serviceSession,company.id)).some(file=>file.category==='ir_materials')]));
      const emails=await apiRequest(serviceSession,'/delivery-history');
      return {...EMPTY_OPS,emails,irFiles:Object.fromEntries(checks),emailReady:true,irReady:true,aiReady:true,
        aiRuns:[]};
    })());
    const [history,operations]=await Promise.allSettled(jobs);
    if(request!==operationRequest.current)return;
    setBatches(history.status==='fulfilled' ? history.value : null);
    setOps(operations.status==='fulfilled' ? operations.value : {...EMPTY_OPS,error:'발송·자료·AI 보고서 현황을 불러오지 못했습니다.'});
  },[admin,pseudoMode,serviceSession,companies]);
  useEffect(()=>{
    if(!admin || !['overview','delivery','companies','ir','assign'].includes(section))return;
    loadOperations();
    const timer=setInterval(loadOperations,30000);
    const onDocs=()=>loadOperations();
    window.addEventListener('apfs-company-documents-updated',onDocs);
    return ()=>{operationRequest.current++;clearInterval(timer);window.removeEventListener('apfs-company-documents-updated',onDocs);};
  },[admin,section,loadOperations]);
  useEffect(()=>{setPreviewId(null);setIrEditingId(null);setOps(EMPTY_OPS);setBatches(null);},[profile.id]);
  useEffect(()=>{setCheckedIds([]);setBatchAction(null);},[profile.id]);
  const activeAnalysis=useRef(false);
  const reloadAnalysis=useCallback(async(signal)=>{
    try{
      const [remote,local]=await Promise.all([readAnalysisRuns(serviceSession,signal).catch(error=>{if(!serviceSession.pseudoMode)throw error;return [];}),serviceSession.pseudoMode?apiRequest(serviceSession,'/pseudo-ai-runs'):[]]);
      const runs=[...local,...remote.filter(run=>!local.some(item=>item.id===run.id))].sort((a,b)=>String(b.started_at).localeCompare(String(a.started_at)));
      activeAnalysis.current=runs.some(isActiveRun);
      if(!signal?.aborted)setAnalysisState({profileId:profile.id,runs});
    }catch{}
  },[serviceSession,profile.id]);
  useEffect(()=>{
    const controller=new AbortController();
    const sync=()=>reloadAnalysis(controller.signal);
    const onChanged=()=>{activeAnalysis.current=true;sync();};
    sync();
    // 분석이 돌고 있으면 2.5초, 아니면 15초마다 확인한다.
    let last=Date.now();const timer=setInterval(()=>{if(activeAnalysis.current||Date.now()-last>15000){last=Date.now();sync();}},2500);
    window.addEventListener('apfs-analysis-changed',onChanged);
    return ()=>{clearInterval(timer);controller.abort();window.removeEventListener('apfs-analysis-changed',onChanged);};
  },[reloadAnalysis]);
  useEffect(()=>{
    if(!pseudoMode)return;
    ensurePseudoSampleFiles(serviceSession,pseudoSampleFiles(makePseudoSeed().companies)).then(added=>{if(added){window.dispatchEvent(new CustomEvent('apfs-company-documents-updated',{detail:{}}));loadOperations?.();}}).catch(()=>{});
  },[pseudoMode,serviceSession]);
  const analysisRuns=analysisState.profileId===profile.id?analysisState.runs:[];
  const dashboardOps=useMemo(()=>({...ops,aiRuns:analysisState.profileId===profile.id?analysisState.runs:[],aiReady:analysisState.profileId===profile.id}),[ops,analysisState,profile.id]);
  function toggleCompany(id){
    setCheckedIds(ids=>ids.includes(id)?ids.filter(value=>value!==id):[...ids,id]);
  }
  function chooseBatch(kind){
    if(!batchCompanies.length)return;
    if(kind==='mail'){
      setBulk({task:{id:'manual',subject:'자료 제출 안내',body:''},targets:batchCompanies.filter(c=>c.status!=='포기')});
    }else setBatchAction({kind,ids:batchCompanies.map(company=>company.id)});
  }
  function assignBatchCompany(company,consultantId){
    const status=['배정 대기','등록 검토'].includes(company.status)?'진단 대기':undefined;
    return apiRequest(serviceSession,'/companies/'+company.id,{method:'PATCH',body:{assigned_consultant_id:consultantId,...(status?{status}:{})}});
  }
  async function batchAssign(items){
    if(!admin||!items.length)return false;
    const lines=items.slice(0,12).map(({company,consultantId})=>`· ${company.business_name} → ${peopleById[consultantId]?.display_name||'컨설턴트'}`).join('\n');
    if(!window.confirm(`추천 후보로 ${items.length}곳을 일괄 배정할까요?\n\n${lines}${items.length>12?`\n외 ${items.length-12}곳`:''}`))return false;
    const done=[],failed=[];
    const ok=await mutate(async()=>{
      for(const {company,consultantId} of items){
        try{await assignBatchCompany(company,consultantId);done.push(company.id);}
        catch{failed.push(company.business_name);}
      }
      await refresh();
      if(done.length)setJustAssigned(done);
      if(failed.length)throw new Error(`${done.length}곳 배정 완료 · 실패 ${failed.join(', ')}`);
    },`${items.length}곳을 일괄 배정했습니다.`);
    return ok;
  }
  function openAssignNotice(targets){
    const list=targets.map(target=>companies.find(company=>company.id===(target.id||target))).filter(company=>company&&company.assigned_consultant_id&&company.status!=='포기');
    if(!list.length)return;
    setBulk({task:{id:'assign',subject:ASSIGN_NOTICE_SUBJECT,body:'농금원 투자 전 지원사업의 담당 컨설턴트가 배정되었습니다.\n담당 컨설턴트가 기업진단 일정 조율을 위해 곧 연락드릴 예정입니다.'},targets:list});
    setJustAssigned([]);
  }
  const loadRounds=useCallback(async()=>{
    if(!admin)return;
    try{setIrRounds(await apiRequest(serviceSession,'/ir-events')||[]);setRoundsError('');}
    catch{setIrRounds([]);setRoundsError('IR 회차 일정을 불러오지 못했습니다. 기업별 일정만 표시합니다.');}
  },[admin,serviceSession]);
  useEffect(()=>{if(section==='ir')loadRounds();},[section,loadRounds]);
  async function moveIrEvent(event,date){
    const at=timestampFromSeoul(`${date}T${event.time||(event.source==='round'?'00:00':'10:00')}`);
    if(event.source==='round'){
      const id=event.record.id;
      setIrRounds(list=>list.map(item=>item.id===id?{...item,starts_at:at}:item));
      const ok=await mutate(async()=>{await apiRequest(serviceSession,'/ir-events/'+id,{method:'PATCH',body:{starts_at:at}});},`${event.label} 일정을 옮겼습니다.`);
      if(!ok)loadRounds();
      return ok;
    }
    const company=event.record,field=KIND_FIELD[event.type];
    setCompanies(list=>list.map(item=>item.id===company.id?{...item,[field]:at}:item));
    const ok=await mutate(async()=>{await apiRequest(serviceSession,'/companies/'+company.id,{method:'PATCH',body:{[field]:at}});},`${company.business_name} 일정을 옮겼습니다.`);
    if(!ok)refresh();
    return ok;
  }
  async function saveIrRound(id,payload){
    const ok=await mutate(async()=>{await apiRequest(serviceSession,id?'/ir-events/'+id:'/ir-events',{method:id?'PATCH':'POST',body:payload});await loadRounds();},id?'IR 일정을 수정했습니다.':'IR 일정을 추가했습니다.');
    return ok;
  }
  async function deleteIrRound(round){
    return mutate(async()=>{await apiRequest(serviceSession,'/ir-events/'+round.id,{method:'DELETE'});await loadRounds();},'IR 일정을 삭제했습니다.');
  }
  async function setCompanyRound(company,round){
    setCompanies(list=>list.map(item=>item.id===company.id?{...item,ir_round:round}:item));
    const ok=await mutate(async()=>{await apiRequest(serviceSession,'/companies/'+company.id,{method:'PATCH',body:{ir_round:round}});},round?`${company.business_name}을(를) ${round}회차에 연결했습니다.`:`${company.business_name}을(를) 회차에서 뺐습니다.`);
    if(!ok)refresh();
    return ok;
  }
  // 여러 곳을 5개씩 병렬로 처리해 일괄 작업 시간을 줄인다.
  async function patchMany(targets,body){
    const succeeded=[],failed=[];
    for(let i=0;i<targets.length;i+=5){
      const chunk=targets.slice(i,i+5);
      const results=await Promise.allSettled(chunk.map(company=>apiRequest(serviceSession,'/companies/'+company.id,{method:'PATCH',body})));
      results.forEach((outcome,index)=>outcome.status==='fulfilled'?succeeded.push(chunk[index].id):failed.push(chunk[index].business_name));
    }
    return {succeeded,failed};
  }
  async function statusBatch(status){
    const targets=batchCompanies.filter(c=>c.status!=='포기'&&c.status!==status);
    if(!status||!targets.length){if(status)setToast('바꿀 경영체가 없습니다. (이미 같은 단계이거나 포기 상태)');return;}
    if(!window.confirm(`선택한 ${targets.length}곳의 단계를 '${status}'(으)로 바꿀까요?`))return;
    await mutate(async()=>{
      const {succeeded,failed}=await patchMany(targets,{status});
      setCheckedIds(ids=>ids.filter(id=>!succeeded.includes(id)));
      await refresh();
      if(failed.length)throw new Error(`${succeeded.length}곳 완료 · 처리 실패 ${failed.join(', ')}`);
    },`${targets.length}곳의 단계를 '${status}'(으)로 바꿨습니다.`);
  }
  async function abandonBatch(){
    const targets=batchCompanies.filter(c=>c.status!=='포기');
    if(!targets.length||!window.confirm(`선택한 ${targets.length}곳을 포기 처리할까요? IR 일정과 확정 상태도 해제됩니다.`))return;
    await mutate(async()=>{
      const {succeeded,failed}=await patchMany(targets,{status:'포기',ir_confirmed:false,ir_confirmed_at:null,ir_scheduled_at:null});
      setCheckedIds(ids=>ids.filter(id=>!succeeded.includes(id)));
      await refresh();
      if(failed.length)throw new Error(`${succeeded.length}곳 완료 · 처리 실패 ${failed.join(', ')}`);
    },'선택한 경영체를 포기 처리했습니다.');
  }
  const {saturday,friday}=reportingWeek(koreaDate());
  const pendingUpload=Array.isArray(batches)&&!batches.some(batch=>!batch.undone_at&&Number(batch.inserted_count||0)+Number(batch.duplicate_count||0)>0&&batch.created_at&&within(koreaDate(new Date(batch.created_at)),saturday,friday));
  const preview=section==='companies'?companies.find(company=>company.id===previewId):null;
  async function sendNotice(company,draft){
    if(pseudoMode){
      const sent=await sendPseudoTestEmail(session,{mode:'pseudo',...draft});
      return apiRequest(serviceSession,`/companies/${company.id}/emails`,{method:'POST',body:{...draft,...sent}});
    }
    return apiRequest(serviceSession,`/companies/${company.id}/emails`,{method:'POST',body:draft});
  }
  const SUBTITLES = { activity:'사용자들의 변경·삭제 내역을 보고 필요하면 되돌립니다.', settings:'내 이름과 로그인 계정 정보를 확인하고 바꿉니다.', import:'주간 엑셀을 올리면 새 경영체와 변경 사항을 비교해 반영합니다.', companies: admin?'전체 경영체를 검색하고, 여러 곳을 골라 한 번에 처리하세요.':'배정된 경영체의 단계와 다음 할 일을 확인하세요.', assign:'권역별 추천으로 담당 컨설턴트를 한 번에 배정하고 안내 메일까지 보냅니다.', ir:'IR 회차와 자료 마감을 한눈에 보고, 일정은 끌어서 옮기세요.', reports:'회차별 보고서 제출 상태를 모아 봅니다.', review:'농금원 검토 의견서 PDF를 기존 PPT 양식으로 정리합니다.', settlement:'분기별 방문 실적과 정산 확인 상태를 정리하고 농금원 보고 엑셀로 내보냅니다.', users:'계정 권한과 승인 상태를 관리합니다.', delivery:'보낸 안내 메일과 처리 상태를 확인합니다.' };
  const TITLES = { overview: admin ? '대시보드' : '내 배정 업무', import: '엑셀 업로드', companies: '기업 목록', ir: 'IR 캘린더', assign: '배정 관리', reports: '보고 현황', review: '검토 의견서', settlement: '보고·정산', users: '계정 및 권한', activity: '활동 기록', settings: '설정', delivery:'발송 이력', detail: '기업 상세' };
  const title = TITLES[section] || '기업 목록';

  return <div className={`app-shell${pseudoMode ? " pseudo-mode" : ""}${admin&&["overview","companies"].includes(section)?" ops-screen":""}`}><a className="skip-link" href="#workspace-content">본문으로 이동</a><aside className="sidebar"><a className="logo" href="#overview" onClick={event => { event.preventDefault(); setSection('overview'); }}><img className="logo-image" src="/brand/intween-logo.png" alt="인트윈(INTWEEN)" width="40" height="40"/><span className="logo-text"><strong>투자 전 지원사업</strong><small>운영관리 · 농금원 × 인트윈</small></span></a><div className="sidebar-scroll"><div className="side-caption">WORKSPACE</div><Navigation section={section} setSection={setSection} admin={admin} pseudoImport={pseudoMode === 'user'} pendingUpload={pendingUpload} canAddCompany={canAddCompany} />{actualProfile.role !== 'user' && <div className="pseudo-switch"><small>{pseudoMode ? '가상 화면 전환' : '화면 미리보기'}</small>{pseudoMode ? <><button type="button" className="pseudo-mode-button" onClick={() => { setPseudoMode(pseudoMode === 'admin' ? 'user' : 'admin'); setSection('overview'); }}><span className="pseudo-mode-avatar">{pseudoMode === 'admin' ? 'U' : 'A'}</span><span><strong>Pseudo {pseudoMode === 'admin' ? 'User' : 'Admin'} 보기</strong><em>다른 역할 화면으로 전환</em></span><b aria-hidden="true">→</b></button><button type="button" className="pseudo-mode-button pseudo-return" onClick={() => { setPseudoMode(null); setSection('overview'); }}><span className="pseudo-mode-avatar">↩</span><span><strong>운영 화면으로 돌아가기</strong><em>실제 계정으로 전환</em></span></button></> : <><button type="button" className="pseudo-mode-button pseudo-user-button" onClick={() => { setPseudoMode('user'); setSection('overview'); }}><span className="pseudo-mode-avatar">U</span><span><strong>사용자 화면 미리보기</strong><em>Pseudo User로 열기</em></span><b aria-hidden="true">→</b></button><button type="button" className="pseudo-mode-button pseudo-admin-button" onClick={() => { setPseudoMode('admin'); setSection('overview'); }}><span className="pseudo-mode-avatar">A</span><span><strong>관리자 화면 미리보기</strong><em>Pseudo Admin으로 열기</em></span><b aria-hidden="true">→</b></button></>}</div>}</div><div className="sidebar-bottom"><span className="user-avatar">U</span><button type="button" className="user-meta user-meta-link" title="내 프로필 설정" onClick={() => setSection('settings')}><b>{profile.display_name || '업무 계정'}</b><small>{roleLabels[profile.role]}{profile.role === 'user' ? ` · ${profile.user_kind === 'consultant' ? '컨설턴트' : '경영체'}` : ''}</small></button><button className="icon-button" aria-label="로그아웃" title="로그아웃" onClick={onSignOut}>↗</button></div></aside>
    <main className="workspace-main" id="workspace-content">{pseudoMode && <div className="pseudo-mode-banner" role="status"><span className="pseudo-mode-icon" aria-hidden="true">◇</span><div className="pseudo-mode-copy"><strong>가상 미리보기 · Pseudo {pseudoMode === 'admin' ? 'Admin' : 'User'}</strong><span>실제 운영 화면과 분리된 테스트 모드입니다. 가상 데이터 변경은 이 브라우저에만 저장되며, 이메일은 허용된 GIA·IIA 테스트 주소로 실제 발송됩니다.</span></div><div className="pseudo-mode-actions"><button type="button" onClick={() => { setPseudoMode(pseudoMode === 'admin' ? 'user' : 'admin'); setSection('overview'); }}>Pseudo {pseudoMode === 'admin' ? 'User' : 'Admin'}로 전환</button><button type="button" className="pseudo-exit" onClick={() => { setPseudoMode(null); setSection('overview'); }}>운영 화면으로 돌아가기</button></div></div>}<header className="topbar"><div className="crumb">업무공간 <span>/</span> {title}</div><div className="top-actions"><NotificationBell session={session} disabled={!!pseudoMode} refreshKey={notifyKey}/><button className="text-button" onClick={refresh} disabled={busy || mutationBusy}>새로고침</button><Pill>{roleLabels[profile.role]}</Pill><button className="text-button mobile-signout" onClick={onSignOut}>로그아웃</button></div></header><div className="mobile-nav"><Navigation section={section} setSection={setSection} admin={admin} pseudoImport={pseudoMode === 'user'} pendingUpload={pendingUpload} canAddCompany={canAddCompany}/></div><AIRunTracker runs={analysisRuns} companies={companies} onOpen={company=>pick(company,'sasurae-ai-analysis')}/><div className="page-content"><div className="page-heading" hidden={section==='detail'}><div><span className="eyebrow">농금원 투자 전 지원사업</span><h1>{title}</h1><p>{section==='overview'&&admin ? `${koreaDate()} · ${koreaDate().slice(0,4)} 투자 전 지원사업 · 농업정책보험금융원` : (SUBTITLES[section] || (admin ? '사업 진행과 회차별 제출 현황을 확인하세요.' : '배정 기업과 회차를 확인하세요.'))}</p></div><div className="ops-heading-actions">{admin&&section==='overview'&&<button className="primary" onClick={()=>setSection('import')}>엑셀 업로드</button>}{canAddCompany && ['companies','overview'].includes(section) && <button className={admin&&section==='overview'?'ghost-button':'primary'} disabled={mutationBusy} onClick={startCreate}>＋ {admin ? '경영체 추가' : '경영체 등록'}</button>}</div></div>
      {error && <div className="alert error" role="alert">{error}<button onClick={() => setError('')}>닫기</button></div>}{toast && <div className="toast" role="status">✓ {toast}</div>}
      {section==='overview' && (admin ? <OperationsDashboard companies={companies} sessions={allSessions} peopleById={peopleById} ops={dashboardOps}
        loading={busy||sessionsBusy} sessionsError={sessionsError} onOpen={company=>{setPreviewId(company.id);setSection('companies');}} onNavigate={(section,date)=>{if(section==='ir'&&date)setIrMonth(date.slice(0,7));setSection(section);}} onMail={(task,targets)=>setBulk({task,targets})}/> :
        <section className="surface"><div className="section-head"><h2>내 배정 기업</h2><button className="text-button" onClick={()=>setSection('companies')}>전체 보기 →</button></div><CompanyTable rows={companies.slice(0,7)} peopleById={peopleById} onPick={pick} empty={!busy} ops={dashboardOps}/></section>)}
      {section==='delivery'&&admin&&<DeliveryHistory messages={ops.emails} companies={companies} error={ops.error} onRefresh={loadOperations} onOpen={company=>pick(company,'history')}/>}
      {section==='companies'&&batchCompanies.length>0&&<div className="batch-toolbar" role="region" aria-label="선택한 경영체 작업">
        <strong>{batchCompanies.length}곳 선택됨</strong>
        {admin&&<button type="button" onClick={()=>chooseBatch('assign')}>컨설턴트 배정</button>}
        {(admin||profile.user_kind==='consultant')&&<button type="button" onClick={()=>chooseBatch('analysis')}>AI 분석 요청</button>}
        {admin&&<button type="button" onClick={()=>chooseBatch('mail')}>안내 발송</button>}
        {admin&&<select aria-label="단계 일괄 변경" className="batch-select" value="" disabled={mutationBusy} onChange={event=>statusBatch(event.target.value)}><option value="">단계 변경…</option>{['배정 대기','진단 대기','컨설팅 진행','보고서 검토','완료'].map(value=><option key={value} value={value}>{value}</option>)}</select>}
        {admin&&<button type="button" disabled={mutationBusy} onClick={abandonBatch}>포기 처리</button>}
        <button type="button" aria-label="선택 모두 해제" onClick={()=>setCheckedIds([])}>×</button>
      </div>}
      {batchAction?.kind==='analysis'&&<AnalysisBatch companies={dialogCompanies} session={serviceSession} runs={analysisRuns}
        onAccepted={()=>reloadAnalysis()} onClose={()=>setBatchAction(null)} onUpload={company=>{setBatchAction(null);pick(company,'company-documents-title');}}/>}
      {batchAction?.kind==='assign'&&admin&&<AssignmentBatch companies={dialogCompanies} allCompanies={companies} people={people}
        onAssign={assignBatchCompany} onSaved={refresh} onClose={()=>setBatchAction(null)}
        onNotify={ids=>{setBatchAction(null);openAssignNotice(ids);}}/>}
      {bulk&&admin&&<BulkNotice task={bulk.task} companies={bulk.targets} pseudo={!!pseudoMode} onSend={sendNotice} onClose={()=>{setBulk(null);loadOperations();}}
        extra={bulk.task.id==='assign'?company=>`담당 컨설턴트 · ${peopleById[company.assigned_consultant_id]?.display_name||'배정 완료'}`:undefined}/>}
      {admin&&justAssigned.length>0&&!bulk&&<div className="assign-followup" role="status"><span>✓ <b>{justAssigned.length}곳 배정 완료.</b> 기업에 배정 안내 메일을 보낼까요?</span>
        <div><button type="button" onClick={()=>setJustAssigned([])}>나중에</button><button type="button" className="primary" onClick={()=>openAssignNotice(justAssigned)}>배정 안내 메일 보내기</button></div></div>}
      {section === 'companies' && <div className={`company-layout${preview?' has-company-preview':''}`}><section className="surface list-card" aria-busy={busy}><div className="section-head"><div><h2>{admin ? '기업 목록' : '내 배정 기업'}</h2><p>전체 {companies.length.toLocaleString()}개 · 조회 결과 <b>{sorted.length.toLocaleString()}</b>개</p></div></div>
        <nav className="company-stage-tabs" aria-label="경영체 상태">
          {['전체',...['배정 대기','진단 대기','컨설팅 진행','보고서 검토','완료','포기'].filter(value=>statuses.includes(value))].map(value=><button type="button" key={value} aria-pressed={statusFilter===value} onClick={()=>{setStatusFilter(value);if(value==='포기')setCategoryFilter('전체');}}>
            {value} <b>{value==='전체'?companies.length:companies.filter(company=>company.status===value).length}</b></button>)}
        </nav>
        <form className="filter-bar" role="search" aria-label="기업 조회" onSubmit={event => { event.preventDefault(); setSearch(searchDraft); }}>
          <input type="search" className="filter-search" value={searchDraft} onChange={event => setSearchDraft(event.target.value)} placeholder="기업명 / 사업자번호  ( / 키로 바로 검색)" aria-label="기업명 또는 사업자번호 검색"/>
          <select value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)} aria-label="구분 필터"><option value="전체">구분 전체</option><option value="consult">컨설팅</option><option value="ir">IR 직행</option><option value="exclude_abandoned">포기 제외</option><option value="abandoned">포기만 보기</option><option value="reapplicant">재도전만 보기</option></select>
          {admin && <select value={consultantFilter} onChange={event => setConsultantFilter(event.target.value)} aria-label="담당 필터"><option value="전체">담당 전체</option>{hasUnassigned && <option value="none">미배정</option>}{consultants.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select>}
          {intakes.length > 1 && <select value={intakeFilter} onChange={event => setIntakeFilter(event.target.value)} aria-label={`${intakeName} 필터`}>{intakes.map(value => <option key={value} value={value}>{value === '전체' ? `${intakeName} 전체` : value}</option>)}</select>}
          {admin&&<select value={regionFilter} onChange={e=>setRegionFilter(e.target.value)} aria-label="권역 필터"><option value="">권역 전체</option>{[...new Set(companies.map(companyRegion))].sort().map(region=><option key={region}>{region}</option>)}</select>}
          <button type="button" className="ghost-button" onClick={resetFilters} disabled={!filtersActive && !searchDraft}>필터 초기화</button>
        </form>
        <div className="list-tools">
          <details className="export-tool"><summary>내보내기 (XLSX)</summary>
            <form className="export-box" onSubmit={event => { event.preventDefault(); exportXlsx(); }}><p>현재 검색·필터·정렬{directOnly ? '·IR 직행' : ''}이 적용된 {sorted.length.toLocaleString()}행이 대상입니다. 행 범위를 비워 두면 전체를 내보냅니다. 연락처·주소·개인이메일·주민번호·생년월일은 포함되지 않습니다.</p><div className="export-fields"><label>시작 행<input type="number" inputMode="numeric" min="1" max={sorted.length || undefined} value={rangeStart} onChange={event => setRangeStart(event.target.value)} placeholder="1" disabled={!!exportState}/></label><label>끝 행<input type="number" inputMode="numeric" min="1" max={sorted.length || undefined} value={rangeEnd} onChange={event => setRangeEnd(event.target.value)} placeholder={sorted.length ? String(sorted.length) : ''} disabled={!!exportState}/></label><button className="primary" disabled={busy || !sorted.length || !!exportState}>{exportState ? '생성 중…' : 'XLSX 내보내기'}</button></div>
              {exportState && <div className="progress-box" role="status"><progress max={exportState.total || 1} value={exportState.done} aria-label="XLSX 생성 진행률"/><span>{exportState.phase} · {exportState.done.toLocaleString()} / {exportState.total.toLocaleString()}행</span></div>}
              {exportError && <div className="alert error" role="alert">{exportError}</div>}</form></details>
          <div className="list-controls"><label>정렬<select value={sortKey} onChange={event => setSortKey(event.target.value)}>{Object.entries(SORTS).map(([key, [label]]) => <option key={key} value={key}>{key === 'intake' ? intakeName : label}</option>)}</select></label><label>순서<select value={sortDir} onChange={event => setSortDir(event.target.value)}><option value="asc">오름차순</option><option value="desc">내림차순</option></select></label><label>페이지당<select value={pageSize} onChange={event => setPageSize(event.target.value === 'all' ? 'all' : Number(event.target.value))}>{PAGE_SIZES.map(value => <option key={value} value={value}>{value === 'all' ? '전체' : `${value}개`}</option>)}</select></label></div></div>
        {busy && <div className="progress-box" role="status"><progress aria-label="경영체 목록 불러오는 중"/><span>경영체 목록을 불러오는 중입니다. 데이터가 많으면 시간이 걸릴 수 있습니다.</span></div>}
        <CompanyTable rows={pageRows} peopleById={peopleById} onPick={company=>setPreviewId(company.id)} selectedId={previewId} empty={!busy} intakeName={intakeName} ops={dashboardOps} admin={admin} startIndex={pageFrom} checkedIds={checkedIds} onToggle={toggleCompany} onToggleAll={(ids,on)=>setCheckedIds(current=>on?[...new Set([...current,...ids])]:current.filter(id=>!ids.includes(id)))} onAnalysis={company=>pick(company,'sasurae-ai-analysis')} sort={{key:sortKey,dir:sortDir}} onSort={key=>{if(key===sortKey)setSortDir(sortDir==='asc'?'desc':'asc');else{setSortKey(key);setSortDir('asc');}}} onReset={filtersActive?resetFilters:undefined}/>
        <nav className="pager" aria-label="경영체 목록 페이지"><span aria-live="polite">{sorted.length ? `${pageFrom.toLocaleString()}–${pageTo.toLocaleString()} / ${sorted.length.toLocaleString()}행` : '표시할 행 없음'}</span>{pageSize !== 'all' && <div className="pager-buttons"><button disabled={currentPage <= 1} onClick={() => setPage(1)} aria-label="첫 페이지">«</button><button disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>이전</button><span>{currentPage} / {totalPages}</span><button disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>다음</button><button disabled={currentPage >= totalPages} onClick={() => setPage(totalPages)} aria-label="마지막 페이지">»</button></div>}</nav>
</section>{preview&&<CompanyQuickPreview key={preview.id} company={preview} session={serviceSession} people={people} peopleById={peopleById}
        ops={dashboardOps} admin={admin} busy={mutationBusy} onAssign={assignFromPreview} onClose={()=>setPreviewId(null)} onOpen={pick}/>}</div>}
      {section==='detail'&&selected&&(()=>{
        const materials=receivedSummary(received,currentSessions);
        const count=materials?Object.values(materials).filter(item=>item.received).length:null;
        const consultant=peopleById[selected.assigned_consultant_id]?.display_name || (selected.assigned_consultant_id?'배정됨':'미배정');
        const run=analysisRuns.find(item=>item.company_id===selected.id);
        const tabs=DETAIL_TABS.filter(([id])=>id!=='history'||admin||pseudoMode);
        const activeTab=tabs.some(([id])=>id===detailTab)?detailTab:'overview';
        const key=(pseudoMode||'live')+':'+selected.id;
        function moveTab(event,index){
          const next=event.key==='ArrowRight'?(index+1)%tabs.length:event.key==='ArrowLeft'?(index+tabs.length-1)%tabs.length:event.key==='Home'?0:event.key==='End'?tabs.length-1:null;
          if(next===null)return;
          event.preventDefault();const id=tabs[next][0];
          selectDetailTab(id);document.getElementById('detail-tab-'+id)?.focus();
        }
        return <div className="company-detail-tabs">
          <div className="company-detail-heading">
            <div><button type="button" className="back-link" onClick={goBack}>‹ {TITLES[returnTo]||'기업 목록'}</button>
              <div className="detail-title-line"><h1>{selected.business_name}</h1>
                {/재도전|^(o|y|true|1|예)$/i.test(selected.reapplicant||'')&&<Pill tone="lilac">재도전</Pill>}
                {selected.ir_direct&&<Pill tone="blue">IR 직행</Pill>}<Pill tone={statusTone(selected.status)}>{selected.status||'상태 미기재'}</Pill></div>
              <p>{[selected.business_registration_number,companyRegion(selected),selected.theme,selected.intake_date?`접수 ${selected.intake_date}`:'',selected.program_year?`${selected.program_year}년 사업`:''].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="detail-heading-actions">
              {admin&&<button type="button" disabled={selected.status==='포기'} onClick={()=>setBatchAction({kind:'assign',ids:[selected.id]})}>컨설턴트 변경</button>}
              {(admin||profile.user_kind==='consultant')&&<button type="button" onClick={()=>selectDetailTab('analysis')}>AI 분석 요청</button>}
              {(admin||pseudoMode)&&<button type="button" className="detail-notice-button" disabled={selected.status==='포기'} onClick={openEmailComposer}>안내 발송</button>}
              {admin&&<details className="detail-actions-menu"><summary aria-label="다른 경영체 작업">⋯</summary><div>
                <button type="button" disabled={mutationBusy} onClick={()=>startEdit(selected)}>정보 수정</button>
                <button type="button" disabled={mutationBusy||selected.status==='포기'} onClick={()=>setIrEditingId(selected.id)}>IR 일정 관리</button>
                <button type="button" disabled={mutationBusy||selected.status==='포기'} onClick={()=>toggleIrConfirmed(selected)}>{selected.ir_confirmed?'IR 확정 해제':'IR 확정'}</button>
                <button type="button" disabled={mutationBusy} onClick={()=>abandonCompany(selected)}>{selected.status==='포기'?'포기 해제':'포기 처리'}</button>
                <button type="button" className="danger-button" disabled={mutationBusy} onClick={()=>removeCompany(selected)}>삭제</button>
              </div></details>}
            </div>
          </div>
          <div role="tablist" aria-label="경영체 상세" className="detail-tablist">{tabs.map(([id,label],index)=><button key={id} type="button" role="tab" id={'detail-tab-'+id}
            aria-selected={activeTab===id} aria-controls={'detail-pane-'+id} tabIndex={activeTab===id?0:-1}
            onClick={()=>selectDetailTab(id)} onKeyDown={event=>moveTab(event,index)}>{label}
              {id==='documents'&&count!==null&&<small>{count}/3</small>}
              {id==='analysis'&&run&&<small className={`detail-ai-chip ${run.status}`}>{aiLabel(run)}</small>}
            </button>)}</div>
          <div role="tabpanel" className="detail-tabpanel" id={'detail-pane-'+activeTab} aria-labelledby={'detail-tab-'+activeTab} tabIndex={0}>
            {activeTab==='overview'&&<CompanyDetailOverview key={key} company={selected} notes={companyNote(selected,'notes')}
              internalNotes={companyNote(selected,'intween_notes')} consultant={consultant} admin={admin} canMail={admin||!!pseudoMode}
              busy={mutationBusy} materials={materials} emails={emailMessages} onAssign={()=>setBatchAction({kind:'assign',ids:[selected.id]})}
              onEdit={()=>startEdit(selected)} onAbandon={()=>abandonCompany(selected)} onFiles={()=>selectDetailTab('documents')} onEditIR={()=>setIrEditingId(selected.id)} onMail={openEmailComposer}/>}
            {activeTab==='documents'&&<CompanyDocuments key={key} company={selected} session={serviceSession} profile={profile}/>}
            {activeTab==='analysis'&&<CompanyAIAnalysis runs={analysisRuns} key={key} company={selected} session={serviceSession} profile={profile} onOpenDocuments={()=>selectDetailTab('documents')}/>}
            {activeTab==='sessions'&&<section className="surface detail-rounds">
        <div className="section-head compact"><div><h3>상담·방문 회차</h3><p>진단 1회 · 컨설팅 최대 3회. 기존 4회차 기록은 보존하며 조회·수정할 수 있습니다.</p></div><button className="text-button" disabled={detailBusy || mutationBusy} onClick={() => refreshDetail(selected.id)}>회차 새로고침</button></div>
        {editor && <form className="session-form" onSubmit={addSession}><label className="sr-only" htmlFor="new-session-kind">상담 유형</label><select id="new-session-kind" value={sessionForm.kind} onChange={event => setSessionForm({ ...sessionForm, kind: event.target.value, round_number: 1 })}><option value="diagnosis">기업 진단</option><option value="consulting">맞춤형 컨설팅</option></select><label className="sr-only" htmlFor="new-session-round">등록 회차</label><select id="new-session-round" value={sessionForm.round_number} onChange={event => setSessionForm({ ...sessionForm, round_number: Number(event.target.value) })}>{(sessionForm.kind === 'diagnosis' ? [1] : [1, 2, 3]).map(value => <option key={value} value={value}>{value}회</option>)}</select><label className="sr-only" htmlFor="new-session-date">방문 가능일</label><input id="new-session-date" type="date" value={sessionForm.scheduled_on} onChange={event => setSessionForm({ ...sessionForm, scheduled_on: event.target.value })}/><label className="sr-only" htmlFor="new-session-time">방문 시간</label><input id="new-session-time" type="time" value={sessionForm.scheduled_time} onChange={event => setSessionForm({ ...sessionForm, scheduled_time: event.target.value })}/><button className="primary" disabled={mutationBusy || detailBusy || loadedCompany !== selected.id}>새 회차 등록</button></form>}
        {detailBusy && <p role="status">회차와 변경 이력을 불러오는 중입니다.</p>}<div className="session-list">{currentSessions.map(item => <SessionCard key={item.id} item={item} editor={editor} admin={admin&&selected.status!=='포기'} address={selected.address||''} busy={mutationBusy || detailBusy} departureBase={!!capabilities.departureBase} onSave={patch => updateSession(item, patch)} onUpload={file => uploadSessionReport(item,file)} onDownload={() => downloadSessionReport(item)} onRemove={() => removeSession(item)}/>)}{!detailBusy && !currentSessions.length && <div className="empty-state">등록된 회차가 없습니다.</div>}</div>
            </section>}
            {activeTab==='history'&&<div className="company-history-tabs"><section className="surface"><section className="email-history"><div className="section-head"><div><h3>메일 발송 내역</h3><p>발송 완료 {emailMessages.filter(item=>item.status==='sent').length}회 · 실패/대기 {emailMessages.filter(item=>item.status!=='sent').length}건</p></div><button type="button" onClick={()=>refreshEmails(selected.id)}>새로고침</button></div>{emailMessages.length?emailMessages.map(item=><details className="email-history-item" key={item.id}><summary><span>{item.send_number}회차 {item.is_resend?'· 재발송':''}</span><b>{item.subject}</b><Pill tone={item.status==='sent'?'green':item.status==='failed'?'red':'amber'}>{item.status==='sent'?'발송 접수':item.status==='failed'?'실패':'발송 중'}</Pill><time>{new Date(item.sent_at||item.created_at).toLocaleString('ko-KR')}</time></summary><div><p>받는 사람: {item.recipient}</p><pre>{item.body}</pre>{item.error_message&&<p className="error-text">{item.error_message}</p>}</div></details>):<p className="fine-print">아직 발송 내역이 없습니다.</p>}</section></section>{admin && <section className="surface"><h3>서버 감사 이력</h3><p className="fine-print">이벤트 종류·시각만 표시합니다. 회사·회차 원문과 개인 식별정보를 표시하지 않습니다.</p>{auditMessage && <p className="alert info">{auditMessage}</p>}{audits.length ? <ol className="audit-list">{audits.map(item => <li key={item.id}><b>{auditActions[item.action] || '업무 변경'}</b><span>{item.entity_type === 'consultation_sessions' ? '상담 회차' : item.entity_type === 'companies' ? '경영체 업무정보' : '업무 기록'}</span><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('ko-KR')}</time></li>)}</ol> : !detailBusy && <p className="empty-state">조회된 감사 이벤트가 없습니다. DB 감사 트리거 적용 여부는 관리자가 확인해야 합니다.</p>}</section>}</div>}
          </div>
        </div>;
      })()}
      {section === 'detail' && !selected && <section className="surface empty-state">조회 가능한 경영체가 없습니다.</section>}
      {section === 'import' && (admin || pseudoMode === 'user') && <ImportPanel session={serviceSession} companies={companies} onDone={refresh}/>}
      {section==='ir'&&admin&&<IRCalendarView companies={companies} rounds={irRounds} roundsError={roundsError} month={irMonth} onMonthChange={setIrMonth} onPick={pick}
        ops={dashboardOps} busy={mutationBusy} onRefresh={()=>{loadOperations();loadRounds();refresh();}}
        onMoveEvent={moveIrEvent} onSaveRound={saveIrRound} onDeleteRound={deleteIrRound} onSetCompanyRound={setCompanyRound} onEditCompany={company=>setIrEditingId(company.id)}
        onMail={targets=>setBulk({task:{id:'ir',subject:'IR 발표자료 제출 안내',body:'IR 발표에 사용할 자료를 준비해 회신 부탁드립니다.'},targets})}/>}
      {admin&&irEditingId&&(()=>{const company=companies.find(item=>item.id===irEditingId);if(!company)return null;
        return <IRScheduleDialog key={irEditingId} company={company} busy={mutationBusy} onClose={()=>setIrEditingId(null)}
          onSave={async patch=>{const ok=await mutate(async()=>{await apiRequest(serviceSession,'/companies/'+company.id,{method:'PATCH',body:patch});await refresh();},'IR 일정을 저장했습니다.');if(ok){setIrEditingId(null);loadOperations();}return ok;}}/>;})()}
      {section === 'assign' && admin && <AssignmentView sessions={allSessions} companies={companies} peopleById={peopleById} people={people} admin={admin} onAssign={quickAssignRegion}
        onBatchAssign={batchAssign} onOpenBatch={ids=>setBatchAction({kind:'assign',ids})} onMail={openAssignNotice} emails={ops.emails||[]} emailReady={!!ops.emailReady}
        mutationBusy={mutationBusy} loading={sessionsBusy || busy} error={sessionsError} onPick={pick}/>}
      {section === 'reports' && <ReportsView sessions={allSessions} companies={companies} peopleById={peopleById} loading={sessionsBusy || busy} error={sessionsError} onPick={pick} onMail={admin?targets=>setBulk({task:{id:'report',subject:'컨설팅 보고서 제출 안내',body:'지난 회차 컨설팅 보고서가 아직 제출되지 않았습니다.\n작성하신 보고서를 담당 컨설턴트에게 전달해 주시면 제출 처리하겠습니다.'},targets}):undefined}/>}
      {section === 'review' && admin && <InvestorReview key={profile.id} account={profile.id} companies={companies} session={serviceSession} peopleById={peopleById}/>}
      {section === 'settlement' && admin && <SettlementView sessions={allSessions} companies={companies} peopleById={peopleById} admin={admin} loading={sessionsBusy || busy} error={sessionsError} onPick={pick}/>}
      {section === 'settings' && <ProfileSettings session={session} profile={pseudoMode ? profile : actualProfile} pseudo={!!pseudoMode} onSaved={next => { onProfile?.(next); if (admin && !pseudoMode) apiRequest(serviceSession, '/profiles').then(list => setPeople(list || [])).catch(() => {}); }} />}
      {section === 'activity' && admin && (pseudoMode ? <section className="surface empty-state">가상 미리보기에는 활동 기록이 없습니다. 운영 화면으로 돌아가서 확인해 주세요.</section> : <ActivityLog session={session} people={people} companies={companies} host={actualProfile.role === 'host'} />)}
      {section === 'users' && admin && <section className="surface"><div className="section-head"><div><h2>계정 승인·권한</h2><p>승인과 활성 상태를 확인한 뒤 역할·유형·업무 범위를 지정하세요. 로그인 이메일은 누가 어떤 계정으로 들어왔는지 확인하는 용도로만 표시합니다.</p></div></div><div className="alert info">소유자(host) 권한은 host만 지정할 수 있습니다. 관리자 자신과 소유자 계정의 권한 보호는 서버에서도 검사합니다.</div><div className="table-wrap"><table><caption className="sr-only">업무 계정별 승인·역할·배정 범위</caption><thead><tr><th scope="col">업무 계정</th><th scope="col">역할·유형</th><th scope="col">소속 경영체</th><th scope="col">승인·활성</th></tr></thead><tbody>{people.map((person, index) => { const protectedAccount = (!host && person.role === 'host') || (person.id === profile.id); return <tr key={person.id}><td><b>{person.display_name || `업무 계정 ${index + 1}`}{person.id === actualProfile.id && <em className="me-tag">나</em>}</b>{person.email && <span className="account-email">{person.email}</span>}<small>{person.user_kind === 'consultant' ? '컨설턴트' : '경영체'} · {person.approved ? (person.active ? '사용 중' : '중지됨') : '승인 대기'}</small></td><td><select aria-label={`업무 계정 ${index + 1} 역할`} value={person.role} disabled={protectedAccount || mutationBusy} onChange={event => updatePerson(person, { role: event.target.value })}>{host && <option value="host">소유자(host)</option>}<option value="admin">관리자</option><option value="user">사용자</option>{!host && person.role === 'host' && <option value="host">소유자(host)</option>}</select><select aria-label={`업무 계정 ${index + 1} 유형`} value={person.user_kind || 'client'} disabled={protectedAccount || mutationBusy} onChange={event => updatePerson(person, { user_kind: event.target.value })}><option value="consultant">컨설턴트</option><option value="client">경영체</option></select></td><td><select aria-label={`업무 계정 ${index + 1} 경영체`} value={person.company_id || ''} disabled={protectedAccount || mutationBusy} onChange={event => updatePerson(person, { company_id: event.target.value || null })}><option value="">미배정</option>{companies.map(company => <option key={company.id} value={company.id}>{company.business_name}</option>)}</select></td><td><div className="user-status-actions"><button className={`toggle ${person.approved ? 'on' : ''}`} disabled={protectedAccount || mutationBusy} onClick={() => updatePerson(person, { approved: !person.approved })}>{person.approved ? '승인됨' : '승인 대기'}</button><button className={`toggle ${person.active ? 'on' : ''}`} disabled={protectedAccount || mutationBusy} onClick={() => updatePerson(person, { active: !person.active })}>{person.active ? '활성' : '중지'}</button></div></td></tr>; })}</tbody></table>{!people.length && <div className="empty-state">조회할 업무 계정이 없습니다.</div>}</div></section>}
      {editing && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeEditor(); }}>
        <form className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="company-edit-title" onSubmit={saveCompany}>
          <div className="section-head"><div><span className="eyebrow">COMPANY WORKFLOW</span><h2 id="company-edit-title">{!admin && editing === 'new' ? '경영체 등록 요청' : editing === 'new' ? '경영체 추가' : '업무정보 수정'}</h2></div><button type="button" className="icon-button" aria-label="편집 닫기" disabled={mutationBusy} onClick={closeEditor}>×</button></div>
          <p className="fine-print">{admin ? '업로드 내역의 담당자·대표자 연락처, 주소, 특이사항을 저장합니다. 생년은 연도만 입력하며 주민등록번호는 저장하지 않습니다.' : '등록 요청은 관리자 검토 전까지 본인 목록에서만 확인됩니다. 사업장 주소는 지역 매칭에 사용하며, 연락처와 내부 메모는 관리자 검토 후 등록합니다.'}</p>
          <div className="form-grid">
            <label>경영체명 *<input required maxLength={200} value={form.business_name} onBlur={fillKnownAddressOnBlur} onChange={event => setForm({ ...form, business_name: event.target.value })}/></label>
            <label>사업자번호<input inputMode="numeric" maxLength={14} placeholder="000-00-00000" value={form.business_registration_number} onBlur={fillKnownAddressOnBlur} onChange={event => setForm({ ...form, business_registration_number: event.target.value })}/></label>
            <label>설립연도<input inputMode="numeric" maxLength={4} placeholder="예: 2018" value={form.founded_year} onChange={event => setForm({ ...form, founded_year: event.target.value })}/></label>
            <label>테마<input maxLength={100} value={form.theme} onChange={event => setForm({ ...form, theme: event.target.value })}/></label>
            <label>진행연도<input type="number" min="2000" max="2100" value={form.program_year} onChange={event => setForm({ ...form, program_year: event.target.value })}/></label>
            <label>발표 일정<input maxLength={100} value={form.presentation_date} onChange={event => setForm({ ...form, presentation_date: event.target.value })}/></label>
            {admin && <>
              <label>IR 예정 일시 <small>예정 날짜와 시간을 등록하면 IR 캘린더에 표시됩니다.</small><input type="datetime-local" value={form.ir_scheduled_at||''} disabled={editing!=='new'&&selected?.status==='포기'} onChange={event => setForm({ ...form, ir_scheduled_at: event.target.value })}/></label>
              <label>진행 상태<select value={form.status} disabled={editing!=='new'&&selected?.status==='포기'} onChange={event => setForm({ ...form, status: event.target.value })}>{!statusOptions.includes(form.status) && <option>{form.status}</option>}{statusOptions.map(value => <option key={value}>{value}</option>)}</select></label>
              <label>담당 컨설턴트<select value={form.assigned_consultant_id} onChange={event => setForm({ ...form, assigned_consultant_id: event.target.value })}><option value="">미배정</option>{people.filter(person => person.role === 'user' && person.user_kind === 'consultant' && person.approved && person.active).map((person, index) => <option value={person.id} key={person.id}>{person.display_name || `컨설턴트 ${index + 1}`}</option>)}</select></label>
              <label>협조도<input maxLength={100} value={form.cooperation_level} onChange={event => setForm({ ...form, cooperation_level: event.target.value })}/></label>
              <label>회사 보고 상태<select value={form.report_status} onChange={event => setForm({ ...form, report_status: event.target.value })}>{!REPORT_STATUSES.includes(form.report_status) && <option value={form.report_status}>{companyReportLabel(form.report_status)}</option>}{REPORT_STATUSES.map(value => <option key={value}>{value}</option>)}</select></label>
              <label className="checkbox-label"><input type="checkbox" checked={form.ir_direct} disabled={editing!=='new'&&selected?.status==='포기'} onChange={event => setForm({ ...form, ir_direct: event.target.checked })}/>IR 직행 태그 (진행 상태와 별개)</label>
              <label>대표자 이름<input maxLength={200} value={form.representative_name} onChange={event => setForm({ ...form, representative_name: event.target.value })}/></label>
              <label>대표자 연락처<input maxLength={80} value={form.representative_phone} onChange={event => setForm({ ...form, representative_phone: event.target.value })}/></label>
              <label>대표자 이메일<input type="email" maxLength={240} value={form.representative_email} onChange={event => setForm({ ...form, representative_email: event.target.value })}/></label>
              <label>대표자 생년(연도)<input inputMode="numeric" maxLength={4} value={form.representative_birth_year} onChange={event => setForm({ ...form, representative_birth_year: event.target.value })}/></label>
              <label>성별<input maxLength={30} value={form.representative_gender} onChange={event => setForm({ ...form, representative_gender: event.target.value })}/></label>
              <label>담당자 이름<input maxLength={200} value={form.contact_name} onChange={event => setForm({ ...form, contact_name: event.target.value })}/></label>
              <label>담당자 연락처<input maxLength={80} value={form.contact_phone} onChange={event => setForm({ ...form, contact_phone: event.target.value })}/></label>
              <label>담당자 이메일<input type="email" maxLength={240} value={form.contact_email} onChange={event => setForm({ ...form, contact_email: event.target.value })}/></label>
            </>}
            {(admin || editing === 'new') && <div className="span-two address-form-row"><label>사업장 주소<input maxLength={500} value={form.address} onChange={event => setForm({ ...form, address: event.target.value, address_verification: '확인 필요' })}/></label><button type="button" onClick={copyKnownAddress}>기존 주소 불러오기</button><button type="button" onClick={lookupAddress}>주소 검색</button></div>}
            {admin && <>
              <label>주소 확인<select value={form.address_verification} onChange={event => setForm({ ...form, address_verification: event.target.value })}><option>미확인</option><option>확인 필요</option><option>확인 완료</option><option>잠금</option></select></label>
              <label>재도전<input maxLength={100} value={form.reapplicant || ''} onChange={event => setForm({ ...form, reapplicant: event.target.value })}/></label>
              <label>특이사항<textarea maxLength={4000} rows={2} value={form.notes || ''} onChange={event => setForm({ ...form, notes: event.target.value })}/></label>
              <label>인트윈 확인사항<textarea maxLength={4000} rows={2} value={form.intween_notes || ''} onChange={event => setForm({ ...form, intween_notes: event.target.value })}/></label>
            </>}
            <label className="span-two">경영체 업무 개요<textarea maxLength={4000} rows={3} value={form.business_summary} onChange={event => setForm({ ...form, business_summary: event.target.value })}/></label>
          </div>
          <div className="modal-actions"><button type="button" disabled={mutationBusy} onClick={closeEditor}>취소</button><button className="primary" disabled={mutationBusy}>{mutationBusy ? '저장 중…' : admin ? '저장' : '관리자 검토 요청'}</button></div>
        </form>
      </div>}
      {emailComposeOpen && <div className="modal-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)closeEmail();}}><form className="edit-modal email-compose" role="dialog" aria-modal="true" aria-labelledby="email-compose-title" onSubmit={sendCompanyEmail}><div className="section-head"><div><span className="eyebrow">COMPANY COMMUNICATION</span><h2 id="email-compose-title">{selected?.business_name} 메일 보내기</h2></div><button type="button" className="icon-button" aria-label="메일 창 닫기" disabled={emailSending} onClick={closeEmail}>×</button></div><p className="fine-print">메일은 플랫폼에서 발송되고 시간·횟수·본문이 발송 내역에 저장됩니다. 두 번째 발송부터 제목과 본문에 재발송 표시가 붙습니다.</p>{serviceSession.pseudoMode&&<div className="alert pseudo-email-warning" role="status"><b>Pseudo 실제 메일 테스트</b><br/>전송 버튼을 누르면 실제 이메일이 발송됩니다. GIA·IIA 테스트 주소만 허용되며, 이 내역은 현재 브라우저의 Pseudo 기록에 남습니다.</div>}<div className="form-grid"><label className="span-two">받는 사람<input required type="email" maxLength={240} value={emailDraft.recipient} onChange={event=>setEmailDraft({...emailDraft,recipient:event.target.value})}/></label><label className="span-two">제목<input required maxLength={300} value={emailDraft.subject} onChange={event=>setEmailDraft({...emailDraft,subject:event.target.value})}/></label><label className="span-two">본문<textarea required rows={9} maxLength={8000} value={emailDraft.body} onChange={event=>setEmailDraft({...emailDraft,body:event.target.value})}/></label><label className="checkbox-label span-two"><input type="checkbox" checked={emailDraft.replyToPrevious} onChange={event=>setEmailDraft({...emailDraft,replyToPrevious:event.target.checked})}/> 가능하면 이전 메일 대화에 이어 보내기</label></div><div className="modal-actions"><button type="button" disabled={emailSending} onClick={closeEmail}>취소</button><button className="primary" disabled={emailSending}>{emailSending?'발송 중…':'메일 보내기'}</button></div></form></div>}
      <footer className="app-footer">인트윈 · 농금원 투자 전 지원사업 <span>서버 인증·역할/배정 검사와 Supabase RLS를 함께 사용합니다.</span></footer>
    </div></main></div>;
}
const NAV = [
  ['', [['overview','◫','대시보드',false]]], ['접수', [['import','⇪','엑셀 업로드',true],['companies','▦','기업 목록',false]]],
  ['수행', [['assign','☰','배정 관리',true],['review','✎','검토 의견서',true]]],
  ['보고·정산', [['reports','✓','보고 현황',false],['settlement','₩','보고·정산',true]]],
  ['IR', [['ir','◷','IR 캘린더',true]]], ['안내', [['delivery','✉','발송 이력',true]]], ['관리', [['users','♙','계정 및 권한',true],['activity','⟲','활동 기록',true]]], ['설정', [['settings','⚙','내 프로필',false]]],
];
function Navigation({section,setSection,admin,pseudoImport=false,canAddCompany=false,pendingUpload=false}) {
  return NAV.map(([group,items])=>{
    const visible=items.filter(([id,,,adminOnly])=>admin||!adminOnly||(pseudoImport&&id==='import'));
    if(!visible.length)return null;
    return <div className="ops-nav-group" key={group}>{group&&<small>{group}</small>}{visible.map(([id,icon,label])=>{
      const current=section===id||(id==='companies'&&section==='detail');
      return <button type="button" key={id} className={`side-link ${current?'selected':''}`} aria-current={current?'page':undefined} onClick={()=>setSection(id)}><span>{icon}</span>
        {!admin&&id==='overview'?'내 업무':!admin&&id==='companies'?(canAddCompany?'내 경영체':'내 배정 기업'):label}
        {id==='import'&&pendingUpload&&<small className="upload-due" title="이번 주 엑셀을 아직 올리지 않았어요">이번 주</small>}</button>;
    })}</div>;
  });
}
function Fact({ label, value }) { return <div className="fact"><span>{label}</span><b>{value || '미기재'}</b></div>; }
const statusTone = status => /완료|제출/.test(status || '') ? 'green' : /대기|미배정|미기재/.test(status || '') ? 'amber' : /진행|검토|작성/.test(status || '') ? 'blue' : '';
const reportTone = status => status === '제출 완료' ? 'green' : status === '미제출' ? 'amber' : status ? 'blue' : '';
function CompanyTable({rows,peopleById,onPick,empty,intakeName='접수일',admin=false,startIndex=1,selectedId,ops,checkedIds=[],onToggle,onToggleAll,onAnalysis,sort,onSort,onReset}) {
  const SORTABLE={'경영체 · 사업자번호':'name','단계':'status',[intakeName]:'intake'};
  const head=label=>{const key=SORTABLE[label];if(!key||!onSort)return <th scope="col" key={label}>{label}</th>;const on=sort?.key===key;
    return <th scope="col" key={label} aria-sort={on?(sort.dir==='asc'?'ascending':'descending'):'none'}><button type="button" className={'th-sort'+(on?' on':'')} onClick={()=>onSort(key)}>{label}<span aria-hidden="true">{on?(sort.dir==='asc'?' ▲':' ▼'):' ↕'}</span></button></th>;};
  return <div className="table-wrap"><table className="company-table"><caption className="sr-only">기업별 진행 상태와 배정 현황</caption>
    <thead><tr>{onToggle&&<th scope="col">{onToggleAll?<input type="checkbox" aria-label="이 페이지 전체 선택" checked={rows.length>0&&rows.every(company=>checkedIds.includes(company.id))} ref={node=>{if(node)node.indeterminate=rows.some(company=>checkedIds.includes(company.id))&&!rows.every(company=>checkedIds.includes(company.id));}} onChange={event=>onToggleAll(rows.map(company=>company.id),event.target.checked)}/>:<span className="sr-only">선택</span>}</th>}{['순번','경영체 · 사업자번호','권역','구분','단계','담당',intakeName,'AI 보고서','보기'].map(head)}</tr></thead>
    <tbody>{rows.map((company,index)=>{
      const newer=company.created_at&&Date.now()-Date.parse(company.created_at)<86400000;
      const run=ops?.aiRuns.find(item=>item.company_id===company.id);
      const ai=aiLabel(run);
      return <tr key={company.id} className={selectedId===company.id?'company-selected':''} onClick={()=>onPick(company)}>
        {onToggle&&<td onClick={event=>event.stopPropagation()}><input type="checkbox" aria-label={company.business_name+' 선택'} checked={checkedIds.includes(company.id)} onChange={()=>onToggle(company.id)}/></td>}
        <td className="num">{startIndex+index}</td>
        <td><button type="button" className="company-name-button" onClick={event=>{event.stopPropagation();onPick(company);}} aria-label={`${company.business_name} ${admin?'미리보기':'보기'}`}><b>{company.business_name}</b></button>
          <small>{company.business_registration_number||'—'}</small>{newer&&<Pill tone="red">신규</Pill>}</td>
        <td>{companyRegion(company)}</td><td>{company.ir_direct&&<Pill tone="blue">IR 직행</Pill>}{/재도전|^(o|y|true|1|예)$/i.test(company.reapplicant||'')&&<Pill tone="blue">재도전</Pill>}</td>
        <td><Pill tone={statusTone(company.status)}>{company.status||'상태 미기재'}</Pill></td>
        <td>{peopleById[company.assigned_consultant_id]?.display_name||(company.assigned_consultant_id?'배정됨':'미배정')}</td>
        <td>{company.intake_date||'—'}</td><td>{isActiveRun(run)?<button type="button" className="ai-inline-button" onClick={event=>{event.stopPropagation();onAnalysis?.(company);}}><AIRunInline run={run} estimate={run.simulate_ms||estimateMs(ops.aiRuns)}/></button>:run&&onAnalysis?<button className={`text-button status-${run.status}`} onClick={event=>{event.stopPropagation();onAnalysis(company);}}>{ai}</button>:run?ai:'—'}</td><td><button type="button" className="row-arrow" aria-label={`${company.business_name} ${admin?'미리보기':'보기'}`} onClick={event=>{event.stopPropagation();onPick(company);}}>›</button></td>
      </tr>;
    })}</tbody></table>{empty&&!rows.length&&<div className="empty-state">{onReset?<>조건에 맞는 기업이 없어요. <button type="button" className="text-button" onClick={onReset}>필터 초기화</button></>:'기업이 없습니다. 검색어와 필터를 확인하세요.'}</div>}</div>;
}
function SessionCard({ item, editor, admin, address='', busy, departureBase, onSave, onUpload, onDownload, onRemove }) {
  const [draft, setDraft] = useState({ scheduled_on: item.scheduled_on || '', scheduled_time:item.scheduled_time||'', appointment_confirmed:!!item.appointment_confirmed, remote: !!item.remote, report_status: item.report_status || '미제출', report_note: item.report_note || '', departure_base: item.departure_base || '' });
  useEffect(() => { setDraft({ scheduled_on: item.scheduled_on || '', scheduled_time:item.scheduled_time||'', appointment_confirmed:!!item.appointment_confirmed, remote: !!item.remote, report_status: item.report_status || '미제출', report_note: item.report_note || '', departure_base: item.departure_base || '' }); }, [item]);
  const label = sessionLabel(item);
  const dirty = ['scheduled_on', 'scheduled_time', 'appointment_confirmed', 'report_status', 'report_note'].some(key => draft[key] !== (item[key] || (key === 'report_status' ? '미제출' : ''))) || draft.remote !== !!item.remote || (departureBase && draft.departure_base !== (item.departure_base || ''));
  async function save(event) {
    event.preventDefault();
    const patch = { scheduled_on: draft.scheduled_on || null, scheduled_time:draft.scheduled_time||null, appointment_confirmed:draft.appointment_confirmed, remote: draft.remote, report_status: draft.report_status, report_note: draft.report_note };
    if (departureBase) patch.departure_base = draft.departure_base;
    await onSave(patch);
  }
  return <form className="session-card" onSubmit={save}><div className="session-card-head"><strong>{label}</strong><Pill tone={draft.report_status === '제출 완료' ? 'green' : 'amber'}>{draft.report_status}</Pill>{Number(item.round_number) > 3 && <small>기존 회차 보존</small>}</div><div className="session-edit-grid"><label>방문 가능일<input aria-label={`${label} 방문 가능일`} type="date" value={draft.scheduled_on} disabled={!editor || busy} onChange={event => setDraft({ ...draft, scheduled_on: event.target.value })}/></label><label>방문 시간<input aria-label={`${label} 방문 시간`} type="time" value={draft.scheduled_time} disabled={!editor||busy} onChange={event=>setDraft({...draft,scheduled_time:event.target.value})}/></label><label className="checkbox-label"><input type="checkbox" checked={draft.appointment_confirmed} disabled={!editor||busy} onChange={event=>setDraft({...draft,appointment_confirmed:event.target.checked})}/>방문 일정 확정 (관리자에게 공유)</label><label>보고 상태<select aria-label={`${label} 보고 상태`} value={draft.report_status} disabled={!editor || busy} onChange={event => setDraft({ ...draft, report_status: event.target.value })}>{!REPORT_STATUSES.includes(draft.report_status) && <option>{draft.report_status}</option>}{REPORT_STATUSES.map(value => <option key={value}>{value}</option>)}</select></label><label className="checkbox-label"><input type="checkbox" checked={draft.remote} disabled={!editor || busy} onChange={event => setDraft({ ...draft, remote: event.target.checked })}/>비대면 상담</label><label>출발 거점 코드<input maxLength={80} value={draft.departure_base} disabled={!editor || busy || !departureBase} placeholder={departureBase ? '개인 주소 대신 업무 거점 코드' : '추가 스키마 승인·적용 대기'} onChange={event => setDraft({ ...draft, departure_base: event.target.value })}/></label>{address&&<div className="span-two map-link-row"><a href={`https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(draft.departure_base||'')}&destination=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer">Google 지도 경로 열기 ↗</a><small>현재 출발 거점 또는 저장된 주소를 사용합니다. 경로 최적화는 하지 않습니다.</small></div>}<label>회차 보고서<input type="file" accept=".pdf,.hwp,.hwpx,.doc,.docx,.xls,.xlsx" disabled={!editor||busy} onChange={event=>{const file=event.target.files?.[0];if(file)onUpload(file);event.target.value="";}}/></label><div className="span-two session-template-help"><div><strong>보고서 양식이 없으신가요?</strong><span>{label} 보고서를 작성한 뒤 이 회차에 업로드하세요.</span></div><div className="session-template-links">{REPORT_TEMPLATES.filter(template => item.kind === 'diagnosis' ? template.type === 'diagnosis' : ['consulting','confirmation'].includes(template.type)).map(template=><a key={template.path} className="session-template-link" href={template.path} download={template.filename}>{template.title} 양식 다운로드 <span aria-hidden="true">↓</span></a>)}</div></div>{item.report_file_name&&<div className="report-file-row"><span>{item.report_file_name} · {item.report_file_size?Math.round(item.report_file_size/1024/1024*10)/10+"MB":""} · {item.report_file_uploaded_at?new Date(item.report_file_uploaded_at).toLocaleString("ko-KR"):""}</span><button type="button" className="text-button" onClick={onDownload}>다운로드</button></div>}<label className="span-two">업무 보고 메모<textarea maxLength={4000} rows={2} value={draft.report_note} disabled={!editor || busy} placeholder="회차 진행 내용만 입력. 개인정보 금지" onChange={event => setDraft({ ...draft, report_note: event.target.value })}/></label></div><div className="session-card-actions">{editor && <button className="primary" disabled={busy || !dirty}>변경 저장</button>}{admin && <button type="button" className="danger-button" disabled={busy} onClick={onRemove}>회차 삭제</button>}</div></form>;
}
