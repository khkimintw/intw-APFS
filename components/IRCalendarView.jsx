'use client';
import { useMemo,useState } from 'react';
import { hasIR,inputInSeoul,IR_FIELDS,irEvents,irMaterialState,monthGrid,shiftMonth,timestampFromSeoul } from '../modules/irCalendar';
import { koreaDate,koreaTimestamp } from '../modules/operationsDashboard';

const types=[['all','일정 전체'],['presentation','발표'],['rehearsal','리허설'],['deadline','자료 마감']];
const weekdays=['일','월','화','수','목','금','토'];
const compare=(a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time)||a.company.business_name.localeCompare(b.company.business_name,'ko');
function Badge({tone,children}){return <span className={`ir-chip ${tone}`}>{children}</span>;}
function Flags({company}){
  return <div className="ir-flags">{company.ir_direct&&<Badge tone="direct">IR 직행</Badge>}
    <Badge tone={company.ir_confirmed?'confirmed':'pending'}>{company.ir_confirmed?'IR 확정':'미확정'}</Badge></div>;
}
function Rows({companies,byCompany,received,today,onPick,bulk,checked,onToggle}){
  return <div className="table-wrap"><table className="ir-roster-table">
    <thead><tr>{bulk&&<th><span className="sr-only">메일 대상 선택</span></th>}<th scope="col">경영체</th><th scope="col">구분</th><th scope="col">일정</th><th scope="col">발표자료</th></tr></thead>
    <tbody>{companies.map(company=>{
      const state=irMaterialState(received[company.id],company,today);
      return <tr key={company.id}>{bulk&&<td><input type="checkbox" checked={checked.includes(company.id)} aria-label={company.business_name+' 안내 대상'} onChange={()=>onToggle(company.id)}/></td>}
        <td><button type="button" className="text-button" onClick={()=>onPick(company)}>{company.business_name} ›</button></td>
        <td><Flags company={company}/></td><td>{(byCompany.get(company.id)||[]).map(event=><div key={event.id}><b>{event.label}</b> <time dateTime={event.date}>{event.date} {event.time}</time></div>)}
        {!byCompany.get(company.id)?.length&&'일정 미정'}</td><td><Badge tone={state.tone}>{state.label}</Badge></td></tr>;
    })}{!companies.length&&<tr><td colSpan={bulk?5:4} className="empty-state">조건에 맞는 경영체가 없습니다.</td></tr>}</tbody>
  </table></div>;
}
export default function IRCalendarView({companies,month,onMonthChange,onPick,ops,onMail,onRefresh}){
  const today=koreaDate();
  const [view,setView]=useState('month');
  const [category,setCategory]=useState('all');
  const [type,setType]=useState('all');
  const [materials,setMaterials]=useState('all');
  const [search,setSearch]=useState('');
  const [day,setDay]=useState(null);
  const [checked,setChecked]=useState([]);
  const byCompany=useMemo(()=>new Map(companies.map(company=>[company.id,irEvents(company,today).sort(compare)])),[companies,today]);
  const participants=companies.filter(company=>hasIR(company,today)
    &&(category==='all'||(category==='direct'?company.ir_direct:category==='confirmed'?company.ir_confirmed:!company.ir_confirmed))
    &&(!search.trim()||company.business_name.toLowerCase().includes(search.toLowerCase().trim()))
    &&(materials==='all'||(materials==='missing'?ops.irFiles[company.id]===false:ops.irFiles[company.id]===true)));
  const events=participants.flatMap(company=>byCompany.get(company.id)||[]).filter(event=>event.date.startsWith(month)&&(type==='all'||type===event.type)).sort(compare);
  const eventCompanies=new Set(events.map(event=>event.company.id));
  const monthCompanies=participants.filter(company=>eventCompanies.has(company.id)||(type==='all'&&!byCompany.get(company.id)?.length))
    .sort((a,b)=>Number(ops.irFiles[a.id]!==false)-Number(ops.irFiles[b.id]!==false)|| a.business_name.localeCompare(b.business_name,'ko'));
  const missing=monthCompanies.filter(company=>ops.irFiles[company.id]===false);
  const selected=missing.filter(company=>checked.includes(company.id));
  const sendTargets=selected.length?selected:checked.length?[]:missing;
  const byDay=new Map();
  events.forEach(event=>{if(!byDay.has(event.date))byDay.set(event.date,[]);byDay.get(event.date).push(event);});
  const move=value=>{if(!/^\d{4}-\d{2}$/.test(value))return;onMonthChange(value);setDay(null);setChecked([]);};
  const toggle=id=>setChecked(ids=>ids.includes(id)?ids.filter(item=>item!==id):[...ids,id]);
  return <section className="surface ir-board">
    <div className="section-head"><div><h2>IR 캘린더</h2><p>자료 제출 마감, 리허설, 발표 일정 · 한국 시간</p></div><button type="button" className="ghost-button" onClick={onRefresh}>제출 현황 새로고침</button></div>
    <div className="ir-calendar-controls">
      <div className="ir-toolbar-month"><button type="button" aria-label="지난 달" onClick={()=>move(shiftMonth(month,-1))}>‹</button>
        <input aria-label="조회 월" type="month" value={month} onChange={e=>move(e.target.value)}/>
        <button type="button" aria-label="다음 달" onClick={()=>move(shiftMonth(month,1))}>›</button><button type="button" onClick={()=>move(today.slice(0,7))}>오늘</button></div>
      <div className="ir-switch" role="group" aria-label="보기 형식">
        <button type="button" aria-pressed={view==='month'} onClick={()=>setView('month')}>달력 보기</button>
        <button type="button" aria-pressed={view==='list'} onClick={()=>setView('list')}>목록 보기</button>
      </div>
    </div>
    <div className="ir-filters">
      <input type="search" aria-label="IR 경영체 검색" placeholder="경영체 검색" value={search} onChange={e=>{setSearch(e.target.value);setChecked([]);}}/>
      <select aria-label="IR 구분 필터" value={category} onChange={e=>{setCategory(e.target.value);setChecked([]);}}>{[['all','IR 구분 전체'],['direct','IR 직행'],['confirmed','IR 확정'],['pending','미확정']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
      <select aria-label="일정 유형 필터" value={type} onChange={e=>{setType(e.target.value);setChecked([]);}}>{types.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
      <select aria-label="자료 제출 필터" value={materials} onChange={e=>{setMaterials(e.target.value);setChecked([]);}}>{[['all','자료 상태 전체'],['missing','미제출만'],['ready','제출됨']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
    </div>
    <div className="ir-summary-strip"><span>경영체 <b>{monthCompanies.length}곳</b> · 일정 <b>{events.length}건</b></span>
      <button type="button" className="ghost-button" disabled={!ops.irReady} onClick={()=>{setMaterials('missing');setView('list');setChecked([]);}}>미제출 {ops.irReady?missing.length+'곳':'확인 중'}</button>
      {ops.error&&<small role="status">제출 상태를 불러오지 못했습니다.</small>}</div>
    {view==='month'?<div className="ir-week-scroll"><table className="ir-month-table" aria-label={month+' IR 월간 달력'}><thead><tr>{weekdays.map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{Array.from({length:6},(_,week)=><tr key={week}>{monthGrid(month).slice(week*7,week*7+7).map(date=>{
        const items=byDay.get(date)||[];
        return <td key={date} className={`${date.startsWith(month)?'':'outside'} ${day===date?'picked':''}`}><button type="button" className={`ir-day ${date===today?'today':''}`} aria-label={date+' 일정 '+items.length+'건'} onClick={()=>setDay(date)}>{Number(date.slice(-2))}</button>
          {items.slice(0,2).map(event=><button type="button" className={`ir-event ${event.type}`} title={`${event.label} ${event.time} · ${event.company.business_name}`}
            key={event.id} onClick={()=>setDay(date)}><span>{event.time||event.label}</span><b>{event.company.business_name}</b></button>)}
          {items.length>2&&<button type="button" className="text-button ir-more" onClick={()=>setDay(date)}>+{items.length-2}건 더 보기</button>}</td>;
      })}</tr>)}</tbody></table></div>:<Rows companies={monthCompanies} byCompany={byCompany} received={ops.irFiles} today={today} onPick={onPick}/>}
    {view==='month'&&day&&<section className="ir-day-detail"><header><h3>{day} 일정 {byDay.get(day)?.length||0}건</h3><button type="button" onClick={()=>setDay(null)} aria-label="날짜 일정 닫기">×</button></header>
      {(byDay.get(day)||[]).map(event=><div key={event.id} className="ir-day-row"><span>{event.time||'시간 미정'} · {event.label}</span><button type="button" className="text-button" onClick={()=>onPick(event.company)}>{event.company.business_name} ›</button>
        <Flags company={event.company}/><Badge tone={irMaterialState(ops.irFiles[event.company.id],event.company,today).tone}>{irMaterialState(ops.irFiles[event.company.id],event.company,today).label}</Badge></div>)}
      {!byDay.get(day)?.length&&<p className="fine-print">이 날짜에는 표시할 일정이 없습니다.</p>}</section>}
    <section className="ir-missing-section"><div className="section-head"><div><h3>IR 발표자료 미제출</h3><p>현재 월·필터 기준입니다. 날짜가 없는 IR 직행·확정 기업도 포함합니다.</p></div>
      <button type="button" className="primary" disabled={!ops.irReady||!sendTargets.length} onClick={()=>onMail(sendTargets)}>{sendTargets.length}곳 안내 메일 검토</button></div>
      {ops.irReady?<Rows companies={missing} byCompany={byCompany} received={ops.irFiles} today={today} onPick={onPick} bulk checked={checked} onToggle={toggle}/>:<p role="status">자료 제출 여부를 확인하는 중입니다.</p>}</section>
  </section>;
}

export function IRScheduleDialog({company,busy,onSave,onClose}){
  const [draft,setDraft]=useState(()=>Object.fromEntries(IR_FIELDS.map(([key])=>[key,inputInSeoul(company[key])])));
  const [direct,setDirect]=useState(!!company.ir_direct);
  const [confirmed,setConfirmed]=useState(!!company.ir_confirmed);
  const [problem,setProblem]=useState('');
  const presentation=draft.ir_scheduled_at;
  const invalid=Boolean(presentation&&[draft.ir_material_due_at,draft.ir_rehearsal_at].some(date=>date&&date>presentation));
  async function save(event){
    event.preventDefault();
    if(invalid||busy)return;
    const payload=Object.fromEntries(IR_FIELDS.map(([key])=>[key,timestampFromSeoul(draft[key])]));
    setProblem('');
    const ok=await onSave({...payload,ir_direct:direct,ir_confirmed:confirmed,ir_confirmed_at:confirmed?(company.ir_confirmed_at||new Date().toISOString()):null});
    if(!ok)setProblem('저장하지 못했습니다. 화면 상단의 오류를 확인해 주세요.');
  }
  return <div className="modal-backdrop"><form className="edit-modal ir-edit" role="dialog" aria-modal="true" aria-labelledby="ir-edit-title" onSubmit={save}>
    <div className="section-head"><div><h2 id="ir-edit-title">IR 일정 관리</h2><p>{company.business_name} · 입력 시간은 한국 시간입니다.</p></div><button type="button" className="icon-button" aria-label="닫기" disabled={busy} onClick={onClose}>×</button></div>
    <div className="form-grid">{IR_FIELDS.map(([key,label])=><label key={key}>{label}<input type="datetime-local" value={draft[key]} onChange={e=>setDraft({...draft,[key]:e.target.value})}/></label>)}</div>
    {company.presentation_date&&<p className="fine-print">기존 발표일 기록 · {company.presentation_date}</p>}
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
