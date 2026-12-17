'use client';
// 팀장·관리자용 '가능 일정' 한눈에 보기: 사람 × 날짜 표. 칸을 누르면 그 사람 가능 날짜를 바로 켜고 끈다(계정 없는 사람 대신 적기).
import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../modules/api';
import { addDays, addMonths, daysInMonth, indexAvailability, kstToday, lastRequestAt, mondayOf, monthOf, WEEKDAY, weekday } from '../../modules/availability';
import { formatDateTime } from '../../modules/format';
import { PersonLink } from '../people/PersonPanel';
import MyAvailability from './MyAvailability';
import './availability.css';

const RANGES = [['week', '이번 주'], ['next', '다음 주'], ['month', '이번 달'], ['nextMonth', '다음 달']];

export default function TeamAvailability({ session, teams = [], rows = [], loadCount = {}, onChanged, admin = false }) {
  const [mail, setMail] = useState(null);
  useEffect(() => { if (!admin) return; apiRequest(session, '/settings/site').then(out => setMail(out?.availability_mail === 'on')).catch(() => setMail(null)); }, [session, admin]);
  async function toggleMail(on) { try { const out = await apiRequest(session, '/settings/site', { method: 'PUT', body: { availability_mail: on ? 'on' : 'off' } }); setMail(out?.availability_mail === 'on'); } catch (problem) { setError(problem.message); } }
  const today = kstToday();
  const [range, setRange] = useState('week');
  const [teamId, setTeamId] = useState('all');
  const [editing, setEditing] = useState(null);
  const [busyCell, setBusyCell] = useState(''), [error, setError] = useState('');
  const { days, updated, notes } = useMemo(() => indexAvailability(rows), [rows]);
  const dates = useMemo(() => {
    if (range === 'week' || range === 'next') { const start = addDays(mondayOf(today), range === 'next' ? 7 : 0); return Array.from({ length: 7 }, (_, i) => addDays(start, i)); }
    return daysInMonth(range === 'month' ? today.slice(0, 7) : addMonths(today.slice(0, 7), 1));
  }, [range, today]);
  const shownTeams = teams.filter(team => teamId === 'all' || (team.head?.id || 'loose') === teamId);
  const members = shownTeams.flatMap(team => team.members.map(member => ({ member, team })));
  const requestAt = lastRequestAt();
  const fresh = id => (updated.get(id) || '') >= requestAt;
  const countOn = date => members.filter(({ member }) => days.get(member.id)?.has(date)).length;
  const best = dates.filter(date => date >= today).map(date => [date, countOn(date)]).sort((a, b) => b[1] - a[1])[0];
  const compact = dates.length > 7;

  async function toggle(member, date) {
    if (date < today || busyCell) return;
    const month = monthOf(date), set = new Set([...(days.get(member.id) || [])].filter(day => monthOf(day) === month));
    if (set.has(date)) set.delete(date); else set.add(date);
    setBusyCell(member.id + date); setError('');
    try { await apiRequest(session, '/availability', { method: 'PUT', body: { consultant_id: member.id, month, days: [...set].sort(), note: notes.get(member.id + ':' + month) || '' } }); await onChanged?.(); }
    catch (problem) { setError(problem.message || '바꾸지 못했어요.'); }
    finally { setBusyCell(''); }
  }

  return <div className="avail-team">
    <section className="surface avail-team-head">
      <div className="avail-team-top">
        <div>
          <h2>가능 일정</h2>
          <p className="fine-print">컨설턴트가 고른 ‘컨설팅 가능한 날’이에요. 매주 월요일 오전 9시에 갱신 알림이 가고, 갱신하면 팀장에게 알림이 와요. 칸을 누르면 대신 고칠 수 있어요(계정 없는 사람).</p>
        </div>
        <div className="avail-team-stats">
          <div><span>이번 주 갱신</span><b>{members.filter(({ member }) => fresh(member.id)).length}<small>/{members.length}명</small></b></div>
          <div><span>가장 많이 되는 날</span><b>{best && best[1] ? <>{Number(best[0].slice(5, 7))}/{Number(best[0].slice(8))}({WEEKDAY[weekday(best[0])]}) <small>{best[1]}명</small></> : <small>아직 없음</small>}</b></div>
        </div>
      </div>
      <div className="avail-team-controls">
        <div className="team-ov-chips" role="tablist" aria-label="기간">{RANGES.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={range === id} className={range === id ? 'on' : ''} onClick={() => setRange(id)}>{label}</button>)}</div>
        {admin && mail !== null && <label className="avail-mail-toggle"><input type="checkbox" checked={mail} onChange={event => toggleMail(event.target.checked)} />월요일 9시 알림을 <b>메일로도</b> 보내기 <small>(계정·이메일이 있는 컨설턴트만)</small></label>}
        {teams.length > 1 && <div className="team-ov-chips" role="tablist" aria-label="팀">{[['all', '전체'], ...teams.map(team => [team.head?.id || 'loose', team.head ? `${team.head.name} 팀` : '팀 미정'])].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={teamId === id} className={teamId === id ? 'on' : ''} onClick={() => setTeamId(id)}>{label}</button>)}</div>}
      </div>
    </section>
    {error && <p className="alert error" role="alert">{error}</p>}
    <section className="surface avail-table-wrap">
      {!members.length ? <p className="fine-print">보여 줄 컨설턴트가 없어요.</p> :
      <table className={`avail-table${compact ? ' compact' : ''}`}>
        <caption className="sr-only">컨설턴트별 가능 날짜</caption>
        <thead><tr><th scope="col" className="avail-who">컨설턴트</th>{dates.map(date => { const n = countOn(date), day = weekday(date);
          return <th key={date} scope="col" className={`${date === today ? 'today' : ''}${day === 0 || day === 6 ? ' weekend' : ''}${date < today ? ' past' : ''}`}>
            <span>{compact ? Number(date.slice(8)) : `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`}</span><small>{WEEKDAY[day]}</small>{n > 0 && <em title={`${n}명 가능`}>{n}</em>}</th>; })}</tr></thead>
        <tbody>{shownTeams.map(team => [
          teams.length > 1 && <tr key={'t' + (team.head?.id || 'loose')} className="avail-team-row"><th colSpan={dates.length + 1} scope="rowgroup">{team.head ? `${team.head.name} 팀` : '팀 미정'} · {team.members.length}명</th></tr>,
          ...team.members.map(member => { const set = days.get(member.id), up = updated.get(member.id);
            return <tr key={member.id}>
              <th scope="row" className="avail-who">
                <span className="avail-name"><PersonLink type="consultant" id={member.id}>{member.name}</PersonLink>{member.is_head && <span className="team-tag head">팀장</span>}</span>
                <small className={fresh(member.id) ? 'ok' : 'warn'}>{up ? (fresh(member.id) ? '이번 주 ✓ ' : '갱신 전 · ') + formatDateTime(up).slice(5, 11) : '아직 안 적음'}{loadCount[member.id] != null ? ` · 담당 ${loadCount[member.id]}곳` : ''}{!member.profile_id ? ' · 계정 없음' : ''}</small>
                <button type="button" className="text-button" onClick={() => setEditing(member)}>달력으로 고치기</button>
              </th>
              {dates.map(date => { const on = !!set?.has(date), past = date < today, day = weekday(date);
                return <td key={date} className={`${on ? 'on' : ''}${past ? ' past' : ''}${day === 0 || day === 6 ? ' weekend' : ''}${date === today ? ' today' : ''}`}>
                  <button type="button" disabled={past || busyCell === member.id + date} aria-pressed={on} aria-label={`${member.name} ${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일 ${on ? '가능(누르면 빼기)' : '안 됨(누르면 가능으로)'}`} onClick={() => toggle(member, date)}>{on ? '✓' : ''}</button>
                </td>; })}
            </tr>; }),
        ])}</tbody>
      </table>}
      {members.some(({ member }) => [...(notes.keys())].some(key => key.startsWith(member.id + ':'))) && <ul className="avail-notes">{members.flatMap(({ member }) => [...notes.entries()].filter(([key]) => key.startsWith(member.id + ':')).map(([key, note]) => <li key={key}><b>{member.name}</b> {Number(key.slice(-2))}월: {note}</li>))}</ul>}
    </section>
    {editing && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setEditing(null); }}>
      <div className="edit-modal avail-modal" role="dialog" aria-modal="true" aria-label={`${editing.name} 가능 날짜`}>
        <MyAvailability session={session} consultantId={editing.id} name={editing.name} compact onSaved={async () => { await onChanged?.(); }} onLater={() => setEditing(null)} />
      </div>
    </div>}
  </div>;
}
