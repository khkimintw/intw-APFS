'use client';
import { useMemo, useState } from 'react';
import { AIRunInline, isActiveRun, estimateMs } from './AIProgress';
import { aiLabel, dashboardRows, dayGap, koreaDate, koreaTimestamp, reportingWeek, TASKS } from '../modules/operationsDashboard';
import { consultantText } from '../modules/team';
import { noConsultantLabel } from '../modules/phoneConsult';
import { PersonLink } from './people/PersonPanel';
import Link from 'next/link';
import { computeKpis } from '../modules/kpiSettings';

export function aiStatus(ops, id) {
  return aiLabel(ops.aiRuns.find(run => run.company_id === id));
}

export function OperationsDashboard({ companies, sessions, peopleById, ops, loading, sessionsError, onOpen, onNavigate, onMail, kpiSettings, irEvents }) {
  const [filter,setFilter] = useState('all');
  const [query,setQuery] = useState('');
  const [region,setRegion] = useState('');
  const [person,setPerson] = useState('');
  const [limit,setLimit] = useState(10);
  const today = koreaDate();
  const rows = useMemo(() => dashboardRows(companies,sessions,ops,today), [companies,sessions,ops,today]);
  const { friday } = reportingWeek(today);
  const eligible = new Map(companies.filter(c => c.status !== '포기' && (!c.program_year || String(c.program_year) === today.slice(0,4))).map(c=>[c.id,c]));
  // KPI 카드: 자동 집계(제출 완료 회차·IR 일정표의 지난 발표) + 관리자가 정한 목표·수기 보정(관리자 > KPI 목표·보정)
  const cards = useMemo(() => computeKpis({ companies, sessions, irEvents: irEvents || [], settings: kpiSettings, today }), [companies, sessions, irEvents, kpiSettings, today]);
  const dates = new Map();
  for (const row of rows) {
    if (eligible.has(row.company.id) && row.irDate) dates.set(row.irDate, dates.get(row.irDate) || Boolean(row.company.ir_confirmed));
  }
  const irDates = [...dates.keys()].sort();
  const deadlines = [...irDates.filter(date=>date>=today&&date<=friday).map(date=>({date,title:'사업설명회 (IR)',detail:dates.get(date)?'확정 발표 일정':'등록된 발표일 · 확정 여부 확인',section:'ir'})),
    {date:friday,title:'주간 관리일지',detail:'금요일 저녁 · 농금원 주간 보고',section:'settlement'}].sort((a,b)=>a.date.localeCompare(b.date));
  const visible = rows.filter(row => (!region || row.region === region) && (!person || row.company.consultant_id===person) &&
    (!query || `${row.company.business_name} ${row.region}`.toLowerCase().includes(query.trim().toLowerCase())) &&
    (filter==='all' || (filter==='week' ? row.thisWeek : row.tasks.includes(filter))));
  const openTask = id => {setFilter(id);setRegion('');setPerson('');setQuery('');setLimit(10);document.getElementById('operations-roster')?.scrollIntoView({block:'start',behavior:'smooth'});};
  return <div className="ops-dashboard">
    {(loading || sessionsError || ops.error) && <p className="alert info" role="status">{sessionsError || ops.error || '최신 업무 현황을 불러오는 중입니다.'}</p>}
    <div className="ops-kpis">{cards.map(item=>{
      const pace = item.pace, waiting = loading || (item.id!=='ir' && sessionsError);
      return <article key={item.id} className="ops-card"><header><span>{item.label}</span><b className={pace<0?'ops-amber':'ops-green'}>{loading ? <i className="skel" aria-label="불러오는 중" /> : waiting ? '—' : item.pct+'%'}</b></header>
        <strong>{loading ? <i className="skel wide" aria-label="불러오는 중" /> : waiting ? '—' : item.count}<small> / {item.target}{item.unit}</small></strong>
        <progress className={pace<0?'ops-amber':'ops-green'} max="100" value={Math.min(item.pct,100)} aria-label={item.label+' 목표 진행률'}/>
        <p>{item.id!=='ir' ? (item.goal!=null ? <>이번 달 목표 {item.goal}건 · <b className={pace<0?'ops-amber':'ops-green'}>{waiting?'집계 중':pace===0?'계획대로':pace>0?`+${pace}건 앞섬`:`${Math.abs(pace)}건 뒤처짐`}</b></> : '월 목표 없음') :
          <>{item.source==='events'?'IR 일정표의 지난 발표 기준':'경영체 발표일 기준'} · 다음 IR {item.next || '미정'}</>}
          {item.extra>0&&<><br/><small>자체 컨설턴트 {item.extra}곳 포함 (1곳 1건)</small></>}
          {item.manual&&!waiting&&<><br/><small className="kpi-manual" title={item.note || ''}>수기 보정 포함 · 자동 {item.auto}{item.setting.adjust_mode==='replace'?` → ${item.count}`:` ${item.delta>=0?'+':''}${item.delta}`}</small></>}
          {item.id==='ir'&&item.source==='events'&&!item.countUnnumbered&&item.unnumberedPast>0&&<><br/><small>회차 번호 없는 IR {item.unnumberedPast}회는 세지 않음</small></>}</p></article>;
    })}</div>
    <p className="ops-kpi-link"><Link className="text-button" href="/admin/kpi">KPI 목표·수기 보정 설정 →</Link></p>
    <div className="ops-columns">
      <section className="ops-card"><header><h2>지금 처리할 것</h2><small>보기를 눌러 해당 경영체 확인</small></header>
        {TASKS.map(task=>{const matches=rows.filter(r=>r.tasks.includes(task.id)).map(r=>r.company);return <div className="ops-task" key={task.id}>
          <span className={task.urgent?'ops-dot ops-red':'ops-dot ops-amber'}/><div><b>{task.label}</b><small>{task.hint}</small></div>
          {task.subject && <button type="button" className="ops-notice" disabled={!matches.length || loading || !ops.emailReady || (task.id==='report'&&!!sessionsError)} onClick={()=>onMail(task,matches)}>안내 발송</button>}
          <strong className={task.urgent?'ops-red':'ops-amber'}>{loading || (!ops.emailReady&&task.id==='survey') || (!ops.irReady&&task.id==='ir') ? <i className="skel" aria-label="불러오는 중" /> : (sessionsError && ['visit','report'].includes(task.id)) ? '—' : matches.length}</strong>
          <button type="button" className="text-button" onClick={()=>openTask(task.id)}>보기 →</button>
        </div>;})}
      </section>
      <section className="ops-card"><header><h2>이번 주 마감</h2><small>D-day 순</small></header>
        {deadlines.map(item=>{const d=dayGap(item.date,today);return <button type="button" className="ops-deadline" key={item.date+item.title} onClick={()=>onNavigate(item.section,item.date)}><span className={d<=2?'ops-date urgent':'ops-date'}>{d===0?'D-day':`D-${d}`}</span><div><b>{item.title}</b><small>{item.date} · {item.detail}</small></div></button>;})}
      </section>
    </div>
    <section className="ops-card ops-roster" id="operations-roster"><header><h2>경영체 현황</h2><div className="ops-roster-tools">
      <div className="seg" role="group" aria-label="경영체 필터">{[['all',`전체 ${rows.length}`],['week','이번 주 일정'],['unassigned','미배정']].map(([id,label])=><button type="button" className={filter===id?'selected':''} aria-pressed={filter===id} key={id} onClick={()=>{setFilter(id);setLimit(10);}}>{label}</button>)}</div>
      {filter!=='all' && filter!=='week' && filter!=='unassigned' && <span className="ops-filter-tag">{TASKS.find(t=>t.id===filter)?.label}<button type="button" aria-label="필터 해제" onClick={()=>setFilter('all')}>×</button></span>}
      <select aria-label="컨설턴트" value={person} onChange={e=>{setPerson(e.target.value);setLimit(10);}}><option value="">컨설턴트 전체</option>{Object.values(peopleById).filter(p=>p.user_kind==='consultant').map(p=><option value={p.id} key={p.id}>{p.display_name || '업무 계정'}</option>)}</select>
      <select aria-label="권역" value={region} onChange={e=>{setRegion(e.target.value);setLimit(10);}}><option value="">권역 전체</option>{[...new Set(rows.map(r=>r.region))].sort().map(name=><option key={name}>{name}</option>)}</select>
      <input type="search" aria-label="기업명 또는 권역 검색" placeholder="기업명 · 권역 검색" value={query} onChange={e=>{setQuery(e.target.value);setLimit(10);}}/>
    </div></header><div className="table-wrap"><table><thead><tr>{['기업명','권역','단계','담당 컨설턴트','다음 할 일','접수일 (경과일)','AI 보고서'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>
      {visible.slice(0,limit).map(({company,region,nextTask,elapsed})=><tr key={company.id}><td><button className="text-button" onClick={()=>onOpen(company)}>{company.business_name} ›</button></td><td>{region}</td><td>{company.status || '미기재'}</td><td>{company.consultant_id&&peopleById[company.consultant_id]?<PersonLink type="consultant" id={company.consultant_id}>{consultantText(company, peopleById[company.consultant_id].display_name)}</PersonLink>:consultantText(company, company.consultant_id?'배정됨':noConsultantLabel(company))}</td><td>{TASKS.find(t=>t.id===nextTask)?.label||'—'}</td><td>{company.intake_date||'—'}{elapsed>=0&&elapsed!=null?` · ${elapsed}일 경과`:''}</td><td>{(()=>{const run=ops.aiRuns.find(item=>item.company_id===company.id);return isActiveRun(run)?<button type="button" className="ai-inline-button" onClick={()=>onOpen(company)}><AIRunInline run={run} estimate={run.simulate_ms||estimateMs(ops.aiRuns)}/></button>:ops.aiReady?aiStatus(ops,company.id):'확인 중';})()}</td></tr>)}
      {!visible.length&&<tr><td colSpan="7" className="empty-state">해당 경영체가 없습니다.</td></tr>}</tbody></table></div>
      <footer><span>{Math.min(limit,visible.length)} / {visible.length}개</span>{visible.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+20)}>더 보기</button>}</footer></section>
  </div>;
}

export function DeliveryHistory({ messages, companies, onRefresh, error, onOpen }) {
  const byId = new Map(companies.map(c=>[c.id,c]));
  const [status,setStatus]=useState('all'), [query,setQuery]=useState(''), [limit,setLimit]=useState(30);
  const STATUS={sent:['발송 접수','green'],failed:['실패','red'],pending:['대기','amber']};
  const q=query.trim().toLowerCase();
  const rows=messages.filter(item=>(status==='all'||item.status===status)&&(!q||[byId.get(item.company_id)?.business_name,item.recipient,item.subject].some(v=>String(v||'').toLowerCase().includes(q))));
  const count=key=>messages.filter(item=>item.status===key).length;
  return <section className="ops-card delivery-card"><header><h2>발송 이력</h2><button type="button" className="ghost-button" onClick={onRefresh}>새로고침</button></header>
    {error && <p role="alert" className="alert error">{error}</p>}
    <div className="delivery-tools"><div className="seg" role="group" aria-label="처리 상태">{[['all','전체',messages.length],['sent','발송 접수',count('sent')],['failed','실패',count('failed')],['pending','대기',count('pending')]].map(([key,label,n])=><button type="button" key={key} aria-pressed={status===key} onClick={()=>{setStatus(key);setLimit(30);}}>{label} <b>{n}</b></button>)}</div>
      <input type="search" value={query} onChange={e=>{setQuery(e.target.value);setLimit(30);}} placeholder="경영체 · 받는 사람 · 제목 검색" aria-label="발송 이력 검색"/></div>
    <div className="table-wrap"><table className="view-table"><thead><tr>{['경영체','받는 사람','제목','처리 상태','발송 날짜·시간 (KST)'].map(t=><th scope="col" key={t}>{t}</th>)}</tr></thead><tbody>
    {rows.slice(0,limit).map(item=>{const company=byId.get(item.company_id);const [label,tone]=STATUS[item.status]||['확인 중',''];
      return <tr key={item.id}><td>{company&&onOpen?<button type="button" className="text-button" onClick={()=>onOpen(company)}>{company.business_name} ›</button>:company?.business_name||'경영체'}</td><td>{item.recipient}</td><td>{item.subject}{item.error_message&&<small className="error-text">{item.error_message}</small>}</td><td><span className={`delivery-badge ${tone}`}>{label}</span></td><td>{koreaTimestamp(item.sent_at||item.created_at)}</td></tr>;})}
    {!rows.length&&<tr><td colSpan="5" className="empty-state">{messages.length?'조건에 맞는 발송 기록이 없어요.':'발송 기록이 없습니다.'}</td></tr>}</tbody></table></div>
    {rows.length>limit&&<button type="button" className="ghost-button delivery-more" onClick={()=>setLimit(limit+30)}>더 보기 ({rows.length-limit}건 남음)</button>}
  </section>;
}
