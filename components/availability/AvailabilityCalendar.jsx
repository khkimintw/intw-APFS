'use client';
// 한 달 달력에서 날짜를 눌러 고르는 칸. 지난 날은 못 고른다. 요일 머리를 누르면 그 요일(남은 날)을 한꺼번에 켜고 끈다.
import { monthGrid, WEEKDAY, weekday } from '../../modules/availability';

const HEAD = [1, 2, 3, 4, 5, 6, 0];
export default function AvailabilityCalendar({ month, selected, today, onToggle, onToggleMany, readOnly = false, marks = {}, label = '' }) {
  const cells = monthGrid(month);
  const open = date => !readOnly && date >= today;
  const columnDays = day => cells.filter(date => date && weekday(date) === day && open(date));
  return <div className={`avail-cal${readOnly ? ' readonly' : ''}`} role="grid" aria-label={label || `${Number(month.slice(5))}월 가능 날짜`}>
    <div className="avail-cal-head" role="row">{HEAD.map(day => {
      const days = columnDays(day), all = days.length > 0 && days.every(date => selected.has(date));
      return readOnly || !days.length
        ? <span key={day} role="columnheader" className={day === 0 || day === 6 ? 'weekend' : ''}>{WEEKDAY[day]}</span>
        : <button key={day} type="button" role="columnheader" className={`${day === 0 || day === 6 ? 'weekend' : ''}${all ? ' on' : ''}`} title={`남은 ${WEEKDAY[day]}요일 ${all ? '모두 빼기' : '모두 고르기'}`} onClick={() => onToggleMany?.(days, !all)}>{WEEKDAY[day]}</button>;
    })}</div>
    <div className="avail-cal-body">{cells.map((date, index) => {
      if (!date) return <span key={'x' + index} className="avail-day empty" aria-hidden="true" />;
      const on = selected.has(date), past = date < today, day = weekday(date), mark = marks[date];
      const cls = `avail-day${on ? ' on' : ''}${past ? ' past' : ''}${date === today ? ' today' : ''}${day === 0 || day === 6 ? ' weekend' : ''}`;
      const body = <><b>{Number(date.slice(8))}</b>{on && <i aria-hidden="true">✓</i>}{mark && <small>{mark}</small>}</>;
      return open(date)
        ? <button key={date} type="button" role="gridcell" aria-pressed={on} aria-label={`${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일 ${WEEKDAY[day]}요일${on ? ' 가능' : ''}${mark ? ' · ' + mark : ''}`} className={cls} onClick={() => onToggle?.(date)}>{body}</button>
        : <span key={date} role="gridcell" aria-label={`${Number(date.slice(8))}일${on ? ' 가능' : ''}`} className={cls}>{body}</span>;
    })}</div>
  </div>;
}
