'use client';
// 컨설턴트 화면: 내 업무(오늘 할 일)와 내 일정(월·주 달력)
import { useMemo, useState } from 'react';
import { EVENT_TYPES, EVENT_LABEL, nextEventByCompany, scheduleEvents, todaySummary, unscheduledCompanies, weekDays, weekOf, addDays, REPORT_DUE_DAYS } from '../../modules/consultantSchedule';
import { monthGrid, shiftMonth } from '../../modules/irCalendar';
import { koreaDate } from '../../modules/operationsDashboard';
import './consultant.css';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const dayName = date => WEEKDAYS[new Date(date + 'T00:00:00Z').getUTCDay()];
const shortDay = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} (${dayName(date)})`;
const monthTitle = month => `${month.slice(0, 4)}년 ${Number(month.slice(5, 7))}월`;

// 경영체·회차·보고서 버전·IR 회차를 받아 일정과 일정 미정 목록을 만든다.
export function useConsultantSchedule({ companies, sessions, versions, rounds }) {
  const today = koreaDate();
  return useMemo(() => {
    const events = scheduleEvents({ companies, sessions, versions, rounds, today });
    const unscheduled = unscheduledCompanies({ companies, sessions, today });
    return { today, events, unscheduled, unscheduledIds: new Set(unscheduled.map(item => item.company.id)), next: nextEventByCompany(events, today) };
  }, [companies, sessions, versions, rounds, today]);
}

export function nextEventText(event, today = koreaDate()) {
  if (!event) return '';
  const when = event.date === today ? '오늘' : event.date === addDays(today, 1) ? '내일' : shortDay(event.date);
  return `${when}${event.time ? ' ' + event.time : ''} · ${event.label}`;
}

export function EventDot({ type }) { return <i className={`cw-dot ${type}`} aria-hidden="true" />; }

function EventRow({ event, onPick, showDate = false, today }) {
  return <li><button type="button" className={`cw-event-row ${event.type}${event.overdue ? ' overdue' : ''}`} onClick={() => onPick(event.company, event.tab)}>
    <EventDot type={event.type} />
    <span className="cw-when">{showDate && <b>{shortDay(event.date)}</b>}{event.time || (event.type === 'report' || event.type === 'deadline' ? '기한' : '시간 미정')}</span>
    <span className="cw-what"><b>{event.company.business_name}</b><small>{event.label}{event.type === 'visit' && !event.confirmed ? ' · 약속 미확정' : ''}{event.overdue ? ' · 기한 지남' : ''}</small></span>
    <span className="cw-kind">{EVENT_LABEL[event.type]}</span>
    <span className="cw-go" aria-hidden="true">›</span>
  </button></li>;
}

function Legend({ hidden, onToggle }) {
  return <div className="cw-legend" role="group" aria-label="일정 종류 표시">
    {EVENT_TYPES.map(([type, label]) => <button type="button" key={type} aria-pressed={!hidden.includes(type)} onClick={() => onToggle?.(type)} disabled={!onToggle}>
      <EventDot type={type} />{label}</button>)}
  </div>;
}

function Loading({ loading, error }) {
  return <>{loading && <div className="progress-box" role="status"><progress aria-label="불러오는 중" /><span>일정을 불러오는 중입니다.</span></div>}
    {error && <div className="alert error" role="alert">{error}</div>}</>;
}

function UnscheduledList({ list, onPick, compact = false }) {
  if (!list.length) return <p className="cw-empty">일정을 잡아야 할 경영체가 없어요.</p>;
  return <ul className={`cw-unscheduled${compact ? ' compact' : ''}`}>{list.map(({ company, reason }) => <li key={company.id}>
    <button type="button" className="cw-company" onClick={() => onPick(company)}><b>{company.business_name}</b><small>{reason}</small></button>
    <button type="button" className="cw-set" onClick={() => onPick(company, 'sessions')}>일정 잡기</button>
  </li>)}</ul>;
}

// 내 업무 = 오늘 할 일
export function ConsultantToday({ companies, schedule, loading, error, onPick, onOpenSchedule, onOpenCompanies }) {
  const { today, events, unscheduled } = schedule;
  const summary = useMemo(() => todaySummary({ events, unscheduled, today }), [events, unscheduled, today]);
  const active = companies.filter(company => company.status !== '포기' && company.status !== '완료').length;
  const days = weekDays(summary.week.start);
  const byDay = new Map(days.map(date => [date, summary.weekEvents.filter(event => event.date === date)]));
  const jump = id => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return <div className="cw">
    <Loading loading={loading} error={error} />
    <div className="cw-cards">
      <button type="button" className="cw-card" onClick={() => jump('cw-week')}><span>오늘 일정</span><strong>{summary.today.length}<small>건</small></strong><em>{summary.today[0] ? nextEventText(summary.today[0], today) : '오늘은 일정이 없어요'}</em></button>
      <button type="button" className={`cw-card${summary.overdue.length ? ' warn' : ''}`} onClick={() => jump(summary.overdue.length ? 'cw-overdue' : 'cw-week')}><span>이번 주 마감</span><strong>{summary.weekDue.length}<small>건</small></strong><em>{summary.overdue.length ? `지난 보고서 기한 ${summary.overdue.length}건` : 'IR 자료 마감 · 보고서 기한'}</em></button>
      <button type="button" className={`cw-card${unscheduled.length ? ' warn' : ''}`} onClick={() => jump('cw-unscheduled')}><span>일정 미정</span><strong>{unscheduled.length}<small>곳</small></strong><em>방문·상담 날짜를 잡아 주세요</em></button>
    </div>
    <p className="cw-count">담당 경영체 <b>{companies.length}곳</b> (진행 중 {active}곳 · 완료·포기 포함 전체) <button type="button" className="text-button" onClick={onOpenCompanies}>내 경영체 전체 보기 →</button></p>
    {summary.overdue.length > 0 && <section className="surface cw-section" id="cw-overdue" aria-labelledby="cw-overdue-title">
      <div className="section-head"><div><h2 id="cw-overdue-title">지난 보고서 기한 <span className="pill red">{summary.overdue.length}건</span></h2><p>방문 후 {REPORT_DUE_DAYS}일이 지났는데 보고서가 아직 없어요. 보고 현황에서 바로 올릴 수 있어요.</p></div></div>
      <ul className="cw-events">{summary.overdue.map(event => <EventRow key={event.id} event={event} onPick={onPick} showDate today={today} />)}</ul>
    </section>}
    <section className="surface cw-section" id="cw-week" aria-labelledby="cw-week-title">
      <div className="section-head"><div><h2 id="cw-week-title">이번 주 일정</h2><p>{shortDay(summary.week.start)} – {shortDay(summary.week.end)}</p></div><button type="button" className="text-button" onClick={onOpenSchedule}>내 일정에서 보기 →</button></div>
      <Legend hidden={[]} />
      <div className="cw-week">{days.map(date => {
        const list = byDay.get(date);
        if (!list.length && date !== today) return null;
        return <div key={date} className={`cw-day${date === today ? ' today' : ''}${date < today ? ' past' : ''}`}>
          <h3>{shortDay(date)}{date === today && <span className="pill green">오늘</span>}</h3>
          {list.length ? <ul className="cw-events">{list.map(event => <EventRow key={event.id} event={event} onPick={onPick} today={today} />)}</ul> : <p className="cw-empty">오늘은 일정이 없어요.</p>}
        </div>;
      })}</div>
    </section>
    <section className="surface cw-section" id="cw-unscheduled" aria-labelledby="cw-unscheduled-title">
      <div className="section-head"><div><h2 id="cw-unscheduled-title">일정 미정 <span className="pill amber">{unscheduled.length}곳</span></h2><p>날짜가 없는 회차가 있거나, 다가오는 방문·상담이 없는 경영체예요. [일정 잡기]를 누르면 기업 상세의 회차 화면이 열려요.</p></div></div>
      <UnscheduledList list={unscheduled} onPick={onPick} />
    </section>
  </div>;
}

// 내 일정: 월·주 달력
export function ConsultantSchedule({ schedule, loading, error, onPick }) {
  const { today, events, unscheduled } = schedule;
  const [mode, setMode] = useState('month');
  const [month, setMonth] = useState(today.slice(0, 7));
  const [weekStart, setWeekStart] = useState(weekOf(today).start);
  const [picked, setPicked] = useState(today);
  const [hidden, setHidden] = useState([]);
  const shown = useMemo(() => events.filter(event => !hidden.includes(event.type)), [events, hidden]);
  const byDay = useMemo(() => { const map = new Map(); for (const event of shown) { if (!map.has(event.date)) map.set(event.date, []); map.get(event.date).push(event); } return map; }, [shown]);
  const toggle = type => setHidden(list => list.includes(type) ? list.filter(item => item !== type) : [...list, type]);
  const grid = monthGrid(month);
  const weeks = Array.from({ length: 6 }, (_, index) => grid.slice(index * 7, index * 7 + 7)).filter(days => days.some(date => date.startsWith(month)));
  const move = offset => {
    if (mode === 'month') { const next = shiftMonth(month, offset); setMonth(next); setPicked(next === today.slice(0, 7) ? today : next + '-01'); }
    else { const next = addDays(weekStart, offset * 7); setWeekStart(next); setPicked(next); }
  };
  const goToday = () => { setMonth(today.slice(0, 7)); setWeekStart(weekOf(today).start); setPicked(today); };
  const title = mode === 'month' ? monthTitle(month) : `${shortDay(weekStart)} – ${shortDay(addDays(weekStart, 6))}`;
  const pickedList = byDay.get(picked) || [];
  return <div className="cw cw-schedule">
    <Loading loading={loading} error={error} />
    <div className="cw-layout">
      <section className="surface cw-cal" aria-label={title + ' 일정'}>
        <div className="cw-cal-head">
          <h2>{title}</h2>
          <div className="cw-nav"><button type="button" aria-label={mode === 'month' ? '지난 달' : '지난 주'} onClick={() => move(-1)}>‹</button><button type="button" onClick={goToday}>오늘</button><button type="button" aria-label={mode === 'month' ? '다음 달' : '다음 주'} onClick={() => move(1)}>›</button></div>
          <div className="batch-segment" role="group" aria-label="보기 방식">{[['month', '월'], ['week', '주']].map(([id, label]) => <button type="button" key={id} aria-pressed={mode === id} onClick={() => { setMode(id); if (id === 'week') setWeekStart(weekOf(picked).start); else setMonth(picked.slice(0, 7)); }}>{label}</button>)}</div>
        </div>
        <Legend hidden={hidden} onToggle={toggle} />
        {mode === 'month' ? <>
          <div className="cw-weekdays">{WEEKDAYS.map((label, index) => <span key={label} className={index === 0 ? 'sun' : index === 6 ? 'sat' : ''}>{label}</span>)}</div>
          <div className="cw-days">{weeks.flat().map(date => {
            if (!date.startsWith(month)) return <div key={date} className="cw-cell empty" aria-hidden="true" />;
            const list = byDay.get(date) || [];
            return <div key={date} role="button" tabIndex={0} aria-label={`${shortDay(date)} 일정 ${list.length}건`} aria-pressed={picked === date}
              className={`cw-cell${date === today ? ' today' : ''}${picked === date ? ' on' : ''}`} onClick={() => setPicked(date)}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setPicked(date); } }}>
              <span className="cw-date">{Number(date.slice(8))}</span>
              <div className="cw-chips">{list.slice(0, 3).map(item => <button type="button" key={item.id} className={`cw-chip ${item.type}${item.overdue ? ' overdue' : ''}`} title={`${item.company.business_name} · ${item.label}${item.time ? ' · ' + item.time : ''}`}
                onClick={event => { event.stopPropagation(); onPick(item.company, item.tab); }}>{item.company.business_name}</button>)}
                {list.length > 3 && <small className="cw-more">+{list.length - 3}</small>}</div>
              <div className="cw-dots" aria-hidden="true">{list.slice(0, 4).map(item => <EventDot key={item.id} type={item.type} />)}</div>
            </div>;
          })}</div>
          <div className="cw-picked"><h3>{shortDay(picked)}{picked === today && <span className="pill green">오늘</span>}</h3>
            {pickedList.length ? <ul className="cw-events">{pickedList.map(event => <EventRow key={event.id} event={event} onPick={onPick} today={today} />)}</ul> : <p className="cw-empty">이 날은 일정이 없어요.</p>}</div>
        </> : <div className="cw-week">{weekDays(weekStart).map(date => {
          const list = byDay.get(date) || [];
          return <div key={date} className={`cw-day${date === today ? ' today' : ''}${date < today ? ' past' : ''}`}>
            <h3>{shortDay(date)}{date === today && <span className="pill green">오늘</span>}</h3>
            {list.length ? <ul className="cw-events">{list.map(event => <EventRow key={event.id} event={event} onPick={onPick} today={today} />)}</ul> : <p className="cw-empty">일정 없음</p>}
          </div>;
        })}</div>}
        <p className="fine-print">일정을 누르면 기업 상세가 열려요. 보고서 기한은 방문일로부터 {REPORT_DUE_DAYS}일 뒤로 계산해요. IR 일정은 관리자가 정한 회차 일정을 따라요.</p>
      </section>
      <aside className="surface cw-side" aria-labelledby="cw-side-title">
        <h3 id="cw-side-title">일정 미정 <span className="pill amber">{unscheduled.length}곳</span></h3>
        <UnscheduledList list={unscheduled} onPick={onPick} compact />
      </aside>
    </div>
  </div>;
}
