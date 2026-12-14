'use client';
import { useEffect,useMemo,useState } from 'react';
import { calendarEvents,hasIR,inputInSeoul,IR_FIELDS,irMaterialState,KIND_LABEL,koreanDay,monthGrid,shiftMonth,timestampFromSeoul } from '../modules/irCalendar';
import { companyIRDate,koreaDate,koreaTimestamp } from '../modules/operationsDashboard';

const WEEKDAYS=['일','월','화','수','목','금','토'];
const KINDS=[['presentation','IR 발표'],['deadline','IR 자료 마감'],['rehearsal','IR 리허설'],['meeting','투자사·기타 미팅']];
function Badge({tone,children}){return <span className={`ir-chip ${tone}`}>{children}</span>;}
function Flags({company}){
  return <div className="ir-flags">{company.ir_direct&&<Badge tone="direct">IR 직행</Badge>}
    <Badge tone={company.ir_confirmed?'confirmed':'pending'}>{company.ir_confirmed?'IR 확정':'미확정'}</Badge>
    {company.ir_round&&<Badge tone="round">{company.ir_round}회차</Badge>}</div>;
}
const monthTitle=month=>{const [y,m]=month.split('-').map(Number);return `${y}년 ${m}월`;};
const shortDate=date=>`${Number(date.slice(5,7))}/${date.slice(8,10)}`;

function EventDialog({initial,busy,onSave,onClose}){
  const [draft,setDraft]=useState(()=>({kind:'presentation',round_number:'',title:'',date:'',time:'14:00',note:'',...initial}));
  const set=(key,value)=>setDraft(old=>({...old,[key]:value}));
  const meeting=draft.kind==='meeting';
  const invalid=!draft.date||(meeting?!draft.title.trim():!draft.round_number);
  async function submit(event){
    event.preventDefault();if(invalid||busy)return;
    const ok=await onSave({kind:draft.kind,round_number:draft.round_number?Number(draft.round_number):null,title:draft.title.trim()||null,
      note:draft.note.trim()||null,starts_at:timestampFromSeoul(`${draft.date}T${draft.time||'00:00'}`)});
    if(ok)onClose();
  }
  return <div className="modal-backdrop"><form className="edit-modal irc-dialog" role="dialog" aria-modal="true" aria-labelledby="irc-dialog-title" onSubmit={submit}>
    <div className="section-head"><div><h2 id="irc-dialog-title">{initial?.id?'IR 일정 수정':'IR 일정 추가'}</h2><p>한국 시간 기준입니다.</p></div><button type="button" className="icon-button" aria-label="닫기" disabled={busy} onClick={onClose}>×</button></div>
    <div className="irc-kind-pick" role="radiogroup" aria-label="일정 유형">{KINDS.map(([id,label])=><button type="button" role="radio" key={id} aria-checked={draft.kind===id} className={id} onClick={()=>set('kind',id)}>{label}</button>)}</div>
    <div className="irc-form">
      {!meeting&&<label>IR 회차<span className="irc-round-input"><input type="number" min="1" max="999" required value={draft.round_number} onChange={e=>set('round_number',e.target.value)}/>회차</span></label>}
      <label className={meeting?'wide':''}>{meeting?'미팅 이름':'메모 제목 (선택)'}<input maxLength={120} required={meeting} value={draft.title} placeholder={meeting?'예: 투자사 미팅':'예: 농식품 분야'} onChange={e=>set('title',e.target.value)}/></label>
      <label>날짜<input type="date" required value={draft.date} onChange={e=>set('date',e.target.value)}/></label>
      <label>시간 (비우면 미정)<input type="time" value={draft.time} onChange={e=>set('time',e.target.value)}/></label>
      <label className="wide">메모<textarea rows={3} maxLength={2000} value={draft.note} onChange={e=>set('note',e.target.value)}/></label>
    </div>
    <p className="irc-preview">달력 표시 · <b>{meeting?(draft.title||'미팅'):`${draft.round_number||'N'}회차 ${KIND_LABEL[draft.kind]}`}</b></p>
    <div className="modal-actions"><button type="button" disabled={busy} onClick={onClose}>취소</button><button className="primary" disabled={busy||invalid}>{busy?'저장 중…':'저장'}</button></div>
  </form></div>;
}

function EventPanel({event,companies,received,today,busy,onClose,onPick,onEdit,onDelete,onMail,onSetRound,onEditCompany}){
  const round=event.source==='round'?event.record:null;
  const members=event.companies;
  const missing=members.filter(company=>received[company.id]===false);
  const candidates=round?.round_number?companies.filter(company=>company.status!=='포기'&&company.ir_round!==round.round_number&&hasIR(company,today)):[];
  const [adding,setAdding]=useState('');
  return <section className="irc-card irc-panel" aria-label="선택한 IR 일정">
    <header><span className={`irc-dot ${event.type}`} aria-hidden="true"/><div>
      <small>{event.round?`${event.round}회차 IR`:event.type==='meeting'?'미팅':'개별 일정'}</small>
      <h3>{event.source==='round'?event.label:`${event.label} · ${event.sub}`}</h3></div>
      <button type="button" className="icon-button" aria-label="선택 해제" onClick={onClose}>×</button></header>
    <dl className="irc-when"><div><dt>일시</dt><dd>{koreanDay(event.date)} {event.time||'시간 미정'}</dd></div>
      {round?.title&&round.kind!=='meeting'&&<div><dt>메모 제목</dt><dd>{round.title}</dd></div>}
      {round?.note&&<div><dt>메모</dt><dd className="irc-note">{round.note}</dd></div>}</dl>
    {round&&<div className="irc-panel-actions"><button type="button" disabled={busy} onClick={()=>onEdit(round)}>일정 수정</button><button type="button" className="danger-text" disabled={busy} onClick={()=>onDelete(round)}>삭제</button></div>}
    {event.source==='company'&&<div className="irc-panel-actions"><button type="button" onClick={()=>onPick(event.record)}>기업 상세 열기</button><button type="button" onClick={()=>onEditCompany(event.record)}>IR 일정 관리</button></div>}
    {(round?.round_number||event.source==='company')&&<div className="irc-members">
      <div className="irc-members-head"><b>{event.source==='round'?`참여 기업 ${members.length}곳`:'기업'}</b>
        {missing.length>0&&<button type="button" className="primary" onClick={()=>onMail(missing)}>미제출 {missing.length}곳 안내 메일</button>}</div>
      {members.map(company=>{const state=irMaterialState(received[company.id],company,today);return <div className="irc-member" key={company.id}>
        <button type="button" className="irc-member-name" onClick={()=>onPick(company)}>{company.business_name}</button>
        <Badge tone={state.tone}>{state.label}</Badge>
        {round&&<button type="button" className="irc-remove" aria-label={company.business_name+' 회차에서 빼기'} disabled={busy} onClick={()=>{if(window.confirm(`${company.business_name}을(를) 이 IR 회차에서 뺄까요?\n\n기업 정보는 그대로 남고 회차 연결만 해제됩니다.`))onSetRound(company,null);}}>×</button>}
      </div>;})}
      {round&&!members.length&&<p className="fine-print">아직 이 회차에 연결된 기업이 없습니다.</p>}
      {round&&candidates.length>0&&<div className="irc-add-member"><select aria-label="회차에 추가할 기업" value={adding} onChange={e=>setAdding(e.target.value)}>
        <option value="">IR 기업을 {round.round_number}회차에 추가</option>{candidates.map(company=><option key={company.id} value={company.id}>{company.business_name}{company.ir_round?` (현재 ${company.ir_round}회차)`:''}</option>)}</select>
        <button type="button" disabled={!adding||busy} onClick={async()=>{const company=companies.find(item=>item.id===adding);if(company&&await onSetRound(company,round.round_number))setAdding('');}}>추가</button></div>}
    </div>}
  </section>;
}

const PAGE=30,MONTH_LIST_MAX=8;
const PICK_SORTS={
  status:(a,b)=>a.rank-b.rank,
  round:(a,b)=>(a.company.ir_round||999)-(b.company.ir_round||999),
  date:(a,b)=>(a.date||'9999').localeCompare(b.date||'9999'),
  name:(a,b)=>a.company.business_name.localeCompare(b.company.business_name,'ko'),
};
// IR 선발 기업이 많아도(100곳 이상) 한눈에 보도록 달력 아래 표로 보여준다. 검색·회차·제출 상태로 거르고 30곳씩 넘긴다.
function PicksTable({picks,received,rounds,today,ready,onPick,onMail,onEditCompany}){
  const [query,setQuery]=useState('');
  const [status,setStatus]=useState('all');
  const [roundFilter,setRoundFilter]=useState('');
  const [sort,setSort]=useState('status');
  const [page,setPage]=useState(1);
  const roundDate=useMemo(()=>{const map=new Map();for(const event of rounds||[])if(event.kind==='presentation'&&event.round_number&&!map.has(event.round_number))map.set(event.round_number,koreaDate(new Date(event.starts_at)));return map;},[rounds]);
  const rows=useMemo(()=>picks.map(company=>{
    const state=irMaterialState(received[company.id],company,today);
    const date=(company.ir_round&&roundDate.get(company.ir_round))||companyIRDate(company,today)||'';
    return {company,state,date,due:company.ir_material_due_at?koreaDate(new Date(company.ir_material_due_at)):'',rank:{late:0,missing:1,unknown:2,ready:3}[state.tone]??2};
  }),[picks,received,today,roundDate]);
  const roundOptions=[...new Set(picks.map(company=>company.ir_round).filter(Boolean))].sort((a,b)=>a-b);
  const term=query.trim().toLowerCase();
  const shown=rows.filter(row=>(!term||row.company.business_name.toLowerCase().includes(term)||String(row.company.theme||'').toLowerCase().includes(term))
    &&(status==='all'||(status==='missing'?['missing','late'].includes(row.state.tone):status==='ready'?row.state.tone==='ready':row.company.ir_direct))
    &&(!roundFilter||(roundFilter==='none'?!row.company.ir_round:String(row.company.ir_round)===roundFilter)))
    .sort((a,b)=>PICK_SORTS[sort](a,b)||PICK_SORTS.round(a,b)||PICK_SORTS.name(a,b));
  const pages=Math.max(1,Math.ceil(shown.length/PAGE));
  const current=Math.min(page,pages);
  const visible=shown.slice((current-1)*PAGE,current*PAGE);
  const missing=shown.filter(row=>['missing','late'].includes(row.state.tone)).map(row=>row.company);
  const count=key=>rows.filter(row=>key==='missing'?['missing','late'].includes(row.state.tone):key==='ready'?row.state.tone==='ready':row.company.ir_direct).length;
  const reset=fn=>value=>{fn(value);setPage(1);};
  return <section className="irc-card irc-picks-table" id="irc-picks-table" aria-labelledby="irc-picks-title">
    <div className="irc-picks-head"><h3 id="irc-picks-title">IR 선발 기업 <span className="irc-count">{picks.length}곳</span></h3>
      {missing.length>0&&<button type="button" className="primary" onClick={()=>onMail(missing)}>미제출 {missing.length}곳 발표자료 안내 메일</button>}</div>
    <div className="irc-picks-tools">
      <div className="batch-segment" role="group" aria-label="발표자료 상태">{[['all','전체',rows.length],['missing','미제출',ready?count('missing'):'…'],['ready','제출',count('ready')],['direct','IR 직행',count('direct')]].map(([id,label,n])=>
        <button type="button" key={id} aria-pressed={status===id} onClick={()=>reset(setStatus)(id)}>{label} {n}</button>)}</div>
      <label>회차<select value={roundFilter} onChange={e=>reset(setRoundFilter)(e.target.value)}><option value="">전체 회차</option>{roundOptions.map(round=><option key={round} value={round}>{round}회차</option>)}<option value="none">회차 미정</option></select></label>
      <label>정렬<select value={sort} onChange={e=>setSort(e.target.value)}><option value="status">제출 상태순</option><option value="round">회차순</option><option value="date">발표일순</option><option value="name">이름순</option></select></label>
      <label className="irc-search">검색<input type="search" value={query} placeholder="기업명·테마" onChange={e=>reset(setQuery)(e.target.value)}/></label>
    </div>
    <div className="table-wrap"><table className="view-table irc-table">
      <thead><tr>{['기업명','구분','회차','IR 발표','자료 마감','테마','발표자료',''].map((label,index)=><th scope="col" key={index}>{label||<span className="sr-only">관리</span>}</th>)}</tr></thead>
      <tbody>{visible.map(({company,state,date,due})=><tr key={company.id}>
        <td><button type="button" className="text-button irc-member-name" onClick={()=>onPick(company)}>{company.business_name}</button></td>
        <td>{company.ir_direct?<Badge tone="direct">IR 직행</Badge>:company.ir_confirmed?<Badge tone="confirmed">IR 확정</Badge>:<Badge tone="pending">선발</Badge>}</td>
        <td>{company.ir_round?`${company.ir_round}회차`:<span className="muted">미정</span>}</td>
        <td>{date?shortDate(date):<span className="muted">—</span>}</td>
        <td className={state.tone==='late'?'irc-late-text':''}>{due?shortDate(due):<span className="muted">—</span>}</td>
        <td>{company.theme||<span className="muted">—</span>}</td>
        <td>{state.tone==='ready'?<button type="button" className="irc-status ready" onClick={()=>onPick(company,'company-documents-title')}>제출</button>
          :state.tone==='unknown'?<span className="irc-status">확인 중</span>
          :<button type="button" className={`irc-status missing${state.tone==='late'?' late':''}`} title="발표자료 제출 안내 메일 보내기" onClick={()=>onMail([company])}>{state.tone==='late'?'기한 지남':'미제출'}</button>}</td>
        <td><button type="button" className="text-button" onClick={()=>onEditCompany(company)}>일정 관리</button></td>
      </tr>)}
      {!visible.length&&<tr><td colSpan={8} className="empty-state">{picks.length?'조건에 맞는 기업이 없습니다.':'IR 직행·확정 기업이 없습니다.'}</td></tr>}</tbody>
    </table></div>
    {pages>1&&<nav className="irc-pager" aria-label="IR 선발 기업 페이지"><button type="button" disabled={current<=1} onClick={()=>setPage(current-1)}>‹ 이전</button>
      <span>{current} / {pages} 페이지 · {shown.length}곳</span><button type="button" disabled={current>=pages} onClick={()=>setPage(current+1)}>다음 ›</button></nav>}
  </section>;
}

export default function IRCalendarView({companies,rounds,roundsError,month,onMonthChange,onPick,ops,onMail,onRefresh,onMoveEvent,onSaveRound,onDeleteRound,onSetCompanyRound,onEditCompany,busy}){
  const today=koreaDate();
  const [selectedId,setSelectedId]=useState(null);
  const [dialog,setDialog]=useState(null);
  const [dragId,setDragId]=useState(null);
  const [dropDate,setDropDate]=useState(null);
  const [undo,setUndo]=useState(null);
  const received=ops.irFiles||{};
  const events=useMemo(()=>calendarEvents(companies,rounds,today),[companies,rounds,today]);
  const monthEvents=events.filter(event=>event.date.startsWith(month));
  const byDay=useMemo(()=>{const map=new Map();monthEvents.forEach(event=>{if(!map.has(event.date))map.set(event.date,[]);map.get(event.date).push(event);});return map;},[monthEvents]);
  const selected=events.find(event=>event.id===selectedId)||null;
  const [showAllMonth,setShowAllMonth]=useState(false);
  // 회차 일정은 한 줄씩, 기업별 개별 일정은 같은 날·같은 종류끼리 한 줄로 묶는다(기업이 많아도 목록이 길어지지 않게).
  const monthList=useMemo(()=>{const out=[],groups=new Map();
    for(const item of monthEvents){
      if(item.source==='round'){out.push({key:item.id,ids:[item.id],date:item.date,type:item.type,text:item.label,extra:item.companies.length?`${item.companies.length}곳`:''});continue;}
      const key=item.date+':'+item.type;
      if(!groups.has(key)){const group={key,ids:[],names:[],date:item.date,type:item.type};groups.set(key,group);out.push(group);}
      const group=groups.get(key);group.ids.push(item.id);group.names.push(item.label);
    }
    for(const group of groups.values()){group.text=group.names.length>1?`${group.names[0]} 외 ${group.names.length-1}곳`:group.names[0];group.extra=KIND_LABEL[group.type];}
    return out;},[monthEvents]);
  const grid=monthGrid(month);
  const weeks=Array.from({length:6},(_,week)=>grid.slice(week*7,week*7+7)).filter(days=>days.some(date=>date.startsWith(month)));
  const picks=companies.filter(company=>company.status!=='포기'&&(company.ir_direct||company.ir_confirmed||company.ir_round))
    .sort((a,b)=>Number(received[a.id]!==false)-Number(received[b.id]!==false)||(a.ir_round||999)-(b.ir_round||999)||a.business_name.localeCompare(b.business_name,'ko'));
  const missingPicks=picks.filter(company=>received[company.id]===false);
  useEffect(()=>{if(!undo)return;const timer=setTimeout(()=>setUndo(null),8000);return ()=>clearTimeout(timer);},[undo]);
  useEffect(()=>{if(selectedId&&!selected)setSelectedId(null);},[selectedId,selected]);
  const move=value=>{if(/^\d{4}-\d{2}$/.test(value))onMonthChange(value);};
  async function drop(date){
    const event=events.find(item=>item.id===dragId);
    setDragId(null);setDropDate(null);
    if(!event||event.date===date)return;
    const ok=await onMoveEvent(event,date);
    if(ok){setUndo({event:{...event,date},from:event.date,to:date});setSelectedId(event.id);}
  }
  async function revert(){
    if(!undo)return;const {event,from}=undo;setUndo(null);await onMoveEvent(event,from);
  }
  return <div className="irc">
    <header className="irc-head"><div><h2>회차 일정 {roundsError&&<Badge tone="late">회차 일정 미연결</Badge>}</h2></div>
      <div className="irc-head-actions"><button type="button" onClick={onRefresh}>새로고침</button><button type="button" className="primary" disabled={!!roundsError} onClick={()=>setDialog({date:month===today.slice(0,7)?today:month+'-01'})}>+ IR 일정 추가</button></div></header>
    {roundsError&&<p className="alert info">{roundsError}</p>}
    <div className="irc-grid">
      <section className="irc-card irc-cal" aria-label={monthTitle(month)+' IR 달력'}>
        <div className="irc-cal-head"><h3>{monthTitle(month)}</h3>
          <div className="irc-nav"><button type="button" aria-label="지난 달" onClick={()=>move(shiftMonth(month,-1))}>‹</button>
            <button type="button" onClick={()=>move(today.slice(0,7))}>오늘</button>
            <button type="button" aria-label="다음 달" onClick={()=>move(shiftMonth(month,1))}>›</button></div></div>
        <div className="irc-legend">{KINDS.map(([id,label])=><span key={id}><i className={`irc-dot ${id}`}/>{label.replace('투자사·기타 ','')}</span>)}</div>
        <div className="irc-weekdays">{WEEKDAYS.map((label,index)=><span key={label} className={index===0?'sun':index===6?'sat':''}>{label}</span>)}</div>
        <div className="irc-days">{weeks.flat().map(date=>{
          if(!date.startsWith(month))return <div key={date} className="irc-day empty" aria-hidden="true"/>;
          const items=byDay.get(date)||[];
          return <div key={date} className={`irc-day${date===today?' today':''}${dropDate===date?' drop':''}`}
            onDragOver={event=>{if(dragId){event.preventDefault();event.dataTransfer.dropEffect='move';if(dropDate!==date)setDropDate(date);}}}
            onDragLeave={()=>setDropDate(old=>old===date?null:old)}
            onDrop={event=>{event.preventDefault();drop(date);}}
            onDoubleClick={event=>{if(event.target===event.currentTarget&&!roundsError)setDialog({date});}}>
            <span className="irc-date">{Number(date.slice(8))}</span>
            {items.slice(0,3).map(item=><button type="button" key={item.id} draggable={!busy}
              className={`irc-event ${item.type}${item.source==='company'?' single':''}${selectedId===item.id?' on':''}${dragId===item.id?' dragging':''}`}
              title={`${item.label}${item.sub?' · '+item.sub:''} · ${item.time||'시간 미정'} (끌어서 날짜 변경)`}
              onDragStart={event=>{event.dataTransfer.setData('text/plain',item.id);event.dataTransfer.effectAllowed='move';setDragId(item.id);}}
              onDragEnd={()=>{setDragId(null);setDropDate(null);}}
              onClick={()=>setSelectedId(item.id)}>
              {item.source==='round'?<b>{item.label}</b>:<><b>{item.label}</b><small>{item.sub}</small></>}</button>)}
            {items.length>3&&<button type="button" className="irc-more" onClick={()=>setSelectedId(items[3].id)}>+{items.length-3}건</button>}
          </div>;})}</div>
        <p className="irc-hint">빈 칸을 두 번 누르면 그 날짜로 일정을 추가합니다.</p>
      </section>
      <aside className="irc-side">
        {selected&&<EventPanel key={selected.id} event={selected} companies={companies} received={received} today={today} busy={busy}
          onClose={()=>setSelectedId(null)} onPick={onPick} onMail={onMail} onSetRound={onSetCompanyRound} onEditCompany={onEditCompany}
          onEdit={round=>setDialog({id:round.id,kind:round.kind,round_number:round.round_number||'',title:round.title||'',note:round.note||'',date:koreaDate(new Date(round.starts_at)),time:inputInSeoul(round.starts_at).slice(11)==='00:00'?'':inputInSeoul(round.starts_at).slice(11)})}
          onDelete={async round=>{if(window.confirm(`'${selected.label}' 일정을 삭제할까요? 기업의 회차 연결은 유지됩니다.`)&&await onDeleteRound(round))setSelectedId(null);}}/>}
        <section className="irc-card irc-month-list"><h3>이번 달 IR 일정</h3>
          {monthList.length?<ul>{(showAllMonth?monthList:monthList.slice(0,MONTH_LIST_MAX)).map(item=><li key={item.key}><button type="button" className={item.ids.includes(selectedId)?'on':''} onClick={()=>setSelectedId(item.ids[0])}>
            <i className={`irc-dot ${item.type}`}/><b>{shortDate(item.date)}</b><span>{item.text}{item.extra&&<small> · {item.extra}</small>}</span></button></li>)}</ul>
          :<p className="fine-print">이 달에는 등록된 IR 일정이 없습니다.</p>}
          {monthList.length>MONTH_LIST_MAX&&<button type="button" className="text-button irc-month-more" onClick={()=>setShowAllMonth(!showAllMonth)}>{showAllMonth?'접기':`${monthList.length-MONTH_LIST_MAX}건 더 보기`}</button>}</section>
        <section className="irc-card irc-picks-summary"><h3>IR 선발 <span className="irc-count">{picks.length}곳</span></h3>
          <p>발표자료 미제출 <b>{ops.irReady?missingPicks.length:'…'}곳</b> · 회차 미정 <b>{picks.filter(company=>!company.ir_round).length}곳</b></p>
          <button type="button" onClick={()=>document.getElementById('irc-picks-table')?.scrollIntoView({behavior:'smooth',block:'start'})}>아래 표에서 보기 ↓</button></section>
      </aside>
    </div>
    <PicksTable picks={picks} received={received} rounds={rounds} today={today} ready={!!ops.irReady} onPick={onPick} onMail={onMail} onEditCompany={onEditCompany}/>
    {undo&&<div className="assign-followup" role="status"><span>✓ <b>{undo.event.label}</b> · {shortDate(undo.from)} → {shortDate(undo.to)}로 옮겼습니다.</span><div><button type="button" onClick={revert}>되돌리기</button></div></div>}
    {dialog&&<EventDialog initial={dialog} busy={busy} onClose={()=>setDialog(null)} onSave={payload=>onSaveRound(dialog.id||null,payload)}/>}
  </div>;
}

export function IRScheduleDialog({company,busy,onSave,onClose}){
  const [draft,setDraft]=useState(()=>Object.fromEntries(IR_FIELDS.map(([key])=>[key,inputInSeoul(company[key])])));
  const [direct,setDirect]=useState(!!company.ir_direct);
  const [confirmed,setConfirmed]=useState(!!company.ir_confirmed);
  const [round,setRound]=useState(company.ir_round||'');
  const [problem,setProblem]=useState('');
  const presentation=draft.ir_scheduled_at;
  const invalid=Boolean(presentation&&[draft.ir_material_due_at,draft.ir_rehearsal_at].some(date=>date&&date>presentation));
  async function save(event){
    event.preventDefault();
    if(invalid||busy)return;
    const payload=Object.fromEntries(IR_FIELDS.map(([key])=>[key,timestampFromSeoul(draft[key])]));
    setProblem('');
    const ok=await onSave({...payload,ir_direct:direct,ir_confirmed:confirmed,ir_round:round?Number(round):null,ir_confirmed_at:confirmed?(company.ir_confirmed_at||new Date().toISOString()):null});
    if(!ok)setProblem('저장하지 못했습니다. 화면 상단의 오류를 확인해 주세요.');
  }
  return <div className="modal-backdrop"><form className="edit-modal ir-edit" role="dialog" aria-modal="true" aria-labelledby="ir-edit-title" onSubmit={save}>
    <div className="section-head"><div><h2 id="ir-edit-title">IR 일정 관리</h2><p>{company.business_name} · 입력 시간은 한국 시간입니다.</p></div><button type="button" className="icon-button" aria-label="닫기" disabled={busy} onClick={onClose}>×</button></div>
    <div className="form-grid">{IR_FIELDS.map(([key,label])=><label key={key}>{label}<input type="datetime-local" value={draft[key]} onChange={e=>setDraft({...draft,[key]:e.target.value})}/></label>)}</div>
    {company.presentation_date&&<p className="fine-print">기존 발표일 기록 · {company.presentation_date}</p>}
    <label className="ir-round-field">IR 회차<span className="irc-round-input"><input type="number" min="1" max="999" value={round} placeholder="미정" onChange={e=>setRound(e.target.value)}/>회차</span></label>
    <div className="ir-edit-checks"><label><input type="checkbox" checked={direct} onChange={e=>setDirect(e.target.checked)}/> IR 직행</label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> IR 확정</label></div>
    {problem&&<p role="alert" className="error-text">{problem}</p>}
    {invalid&&<p role="alert" className="error-text">자료 제출 마감과 리허설은 발표 일시보다 늦을 수 없습니다.</p>}
    <div className="modal-actions"><button type="button" disabled={busy} onClick={onClose}>취소</button><button className="primary" disabled={busy||invalid}>{busy?'저장 중…':'일정 저장'}</button></div>
  </form></div>;
}

export function IRDetailCard({company,received,onEdit,onFiles,admin}){
  const today=koreaDate();
  const state=received===false&&!hasIR(company,today)?{label:'IR 일정 미등록',tone:'unknown'}:irMaterialState(received,company,today);
  return <section className="overview-card"><header><h2>IR 일정·발표자료</h2>{admin&&<button type="button" disabled={company.status==='포기'} onClick={onEdit}>일정 관리</button>}</header>
    <Flags company={company}/>
    <ul className="overview-checklist">{IR_FIELDS.map(([key,label])=><li key={key}><span>{label}</span><b>{company[key]?koreaTimestamp(company[key]):key==='ir_scheduled_at'?company.presentation_date||'미정':'미정'}</b></li>)}</ul>
    <div className="ir-detail-status"><span>발표자료</span><Badge tone={state.tone}>{state.label}</Badge>
      <button type="button" className="text-button" onClick={onFiles}>{received===true?'자료 보기':'자료함 열기'} ›</button></div>
  </section>;
}
