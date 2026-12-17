'use client';
// 분기 정산: 분기별 마감일(잠금 → '정말 변경하시겠습니까?' 확인 후 변경), 관리자용 정산 대상 컨설턴트 표, 컨설턴트용 마감 안내.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PersonName } from '../people/PersonName';
import { koreaDate } from '../../modules/operationsDashboard';
import { loadSettlement, changeDueOn, setSubmission, requestReminders } from '../../modules/settlementApi';
import { REMIND_DAYS, dueState, findPeriod, pendingReminders, quarterKey, quarterLabel, settlementTargets, validDueOn, withDefaultPeriods } from '../../modules/settlementPeriods';

const won = value => value ? value.toLocaleString('ko-KR') + '원' : '—';
const shortDate = value => value ? String(value).slice(0, 10) : '';
const Tone = ({ tone, children }) => <span className={`pill ${tone || ''}`}>{children}</span>;
const STATUS_TONE = { 미제출: 'amber', 제출: 'blue', 확인: 'green' };

export function useSettlement(session, enabled = true) {
  const [state, setState] = useState({ loading: true, ready: false, periods: [], submissions: [], rosterId: null, error: '' });
  const reload = useCallback(async () => {
    if (!enabled || !session) return;
    try { const data = await loadSettlement(session); setState({ loading: false, error: '', ...data }); }
    catch (problem) { setState(current => ({ ...current, loading: false, error: problem.message || '정산 정보를 불러오지 못했습니다.' })); }
  }, [session, enabled]);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}

/** 연도별 분기 목록. 각 줄의 마감일은 잠겨 있고, 풀어서 바꾸면 한 번 더 확인한다. */
export function SettlementPeriodList({ session, settlement, years, onChanged, highlight }) {
  const today = koreaDate();
  const periods = useMemo(() => withDefaultPeriods(settlement.periods, years).filter(period => years.includes(period.year)), [settlement.periods, years]);
  const [editing, setEditing] = useState(null), [value, setValue] = useState(''), [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const start = period => { setEditing(quarterKey(period.year, period.quarter)); setValue(period.due_on); setConfirm(false); setMessage(''); };
  const cancel = () => { setEditing(null); setConfirm(false); };
  async function save(period) {
    if (busy) return; setBusy(true);
    try { await changeDueOn(session, period, value); setMessage(`${quarterLabel(period.year, period.quarter)} 정산 마감일을 ${value}로 바꿨습니다.`); cancel(); await settlement.reload(); onChanged?.(); }
    catch (problem) { setMessage(problem.message || '마감일을 바꾸지 못했습니다.'); }
    finally { setBusy(false); }
  }
  return <div className="settle-periods">
    <table className="view-table settle-period-table">
      <thead><tr><th scope="col">분기</th><th scope="col">정산 마감일</th><th scope="col">남은 기간</th><th scope="col"><span className="sr-only">변경</span></th></tr></thead>
      <tbody>{periods.map(period => {
        const key = quarterKey(period.year, period.quarter), open = editing === key, state = dueState(period.due_on, today);
        const problem = open ? validDueOn(value, period) : '';
        return <tr key={key} className={highlight === key ? 'settle-current' : ''}>
          <th scope="row">{quarterLabel(period.year, period.quarter)}{highlight === key && <small> · 조회 중</small>}</th>
          <td>{open ? <input type="date" value={value} aria-label={`${quarterLabel(period.year, period.quarter)} 정산 마감일`} onChange={event => { setValue(event.target.value); setConfirm(false); }} disabled={busy}/> : period.due_on}</td>
          <td><Tone tone={state.tone}>{state.label}</Tone></td>
          <td className="settle-lock-cell">{!open
            ? <button type="button" className="text-button" disabled={!settlement.ready || !period.id || busy} title={!settlement.ready ? 'DB 준비 후 바꿀 수 있습니다' : undefined} onClick={() => start(period)}>🔒 잠금 해제</button>
            : !confirm
              ? <span className="settle-actions"><button type="button" className="ghost-button" disabled={!!problem || value === period.due_on} onClick={() => setConfirm(true)}>변경</button><button type="button" className="text-button" onClick={cancel}>취소</button>{problem && <small className="settle-problem">{problem}</small>}</span>
              : <span className="settle-confirm" role="alertdialog" aria-label="마감일 변경 확인">
                  <b>정말 변경하시겠습니까?</b>
                  <small>{period.due_on} → {value}. 이 분기 정산 대상 모두의 마감일이 바뀌고, 누가 바꿨는지 활동 기록에 남습니다.</small>
                  <span className="settle-actions"><button type="button" className="danger-button" disabled={busy} onClick={() => save(period)}>{busy ? '바꾸는 중…' : '네, 변경합니다'}</button><button type="button" className="text-button" disabled={busy} onClick={cancel}>취소</button></span>
                </span>}
          </td>
        </tr>;
      })}</tbody>
    </table>
    {!settlement.ready && !settlement.loading && <p className="fine-print">지금은 분기 마지막 날을 기본 마감일로 보여 줍니다. 마감일 변경·정산 제출 기록은 DB 준비(마이그레이션) 뒤에 쓸 수 있습니다.</p>}
    {message && <p className="fine-print" role="status">{message}</p>}
  </div>;
}

/** 관리자: 조회 분기에 정산해야 하는 컨설턴트 전체 */
export function SettlementTargets({ session, settlement, quarter, companies, sessions, peopleById, moneyByConsultant = null, internalOn = false }) {
  const today = koreaDate();
  const [year, q] = [Number(quarter.slice(0, 4)), Number(quarter.slice(-1))];
  const periods = useMemo(() => withDefaultPeriods(settlement.periods, [year]), [settlement.periods, year]);
  const period = findPeriod(periods, quarter);
  const rows = useMemo(() => settlementTargets({ companies, sessions, peopleById, submissions: settlement.submissions, period }), [companies, sessions, peopleById, settlement.submissions, period]);
  const [busy, setBusy] = useState(''), [message, setMessage] = useState('');
  const state = dueState(period?.due_on, today);
  const counts = rows.reduce((sum, row) => ({ ...sum, [row.status]: (sum[row.status] || 0) + 1 }), {});
  async function mark(row, status) {
    if (busy || !period?.id) return; setBusy(row.consultantId); setMessage('');
    try { await setSubmission(session, { periodId: period.id, consultantId: row.consultantId, status }); await settlement.reload(); }
    catch (problem) { setMessage(problem.message || '상태를 바꾸지 못했습니다.'); }
    finally { setBusy(''); }
  }
  return <section className="surface settle-targets" aria-labelledby="settle-targets-title">
    <div className="section-head"><div>
      <h2 id="settle-targets-title">{quarterLabel(year, q)} 정산 대상 컨설턴트</h2>
      <p>마감 {period?.due_on || '—'} <Tone tone={state.tone}>{state.label}</Tone> · 대상 {rows.length}명 · 미제출 {counts.미제출 || 0} · 제출 {counts.제출 || 0} · 확인 {counts.확인 || 0}</p>
    </div></div>
    <p className="fine-print">이 분기에 맡은 경영체 회차가 있는 컨설턴트입니다. 컨설턴트에게는 마감 {REMIND_DAYS}일 전부터 앱 안 알림과 안내 띠가 보입니다(메일은 보내지 않습니다).</p>
    <div className="table-wrap"><table className="view-table">
      <thead><tr>{['컨설턴트', '경영체', '회차 (보고 제출)', '외부용 금액', '내부용 금액', '정산 상태', ''].map((label, index) => <th key={index} scope="col">{label || <span className="sr-only">처리</span>}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.consultantId}>
        <td><b><PersonName type="consultant" id={row.consultantId} name={row.name} /></b></td><td>{row.companies}곳</td><td>{row.sessions}회 ({row.reported})</td><td>{won(moneyByConsultant ? moneyByConsultant.get(row.consultantId)?.external || 0 : row.amount)}</td><td>{internalOn && moneyByConsultant ? won(moneyByConsultant.get(row.consultantId)?.internal || 0) : '—'}</td>
        <td><Tone tone={STATUS_TONE[row.status]}>{row.status}</Tone>{row.submission?.submitted_at && <small> {shortDate(row.submission.submitted_at)}</small>}</td>
        <td className="settle-actions">{!settlement.ready || !period?.id ? <small>DB 준비 후</small>
          : row.status === '확인' ? <button type="button" className="text-button" disabled={!!busy} onClick={() => mark(row, '제출')}>확인 취소</button>
          : <>{row.status === '미제출' && <button type="button" className="text-button" disabled={!!busy} onClick={() => mark(row, '제출')}>제출 받음</button>}
              <button type="button" className="ghost-button" disabled={!!busy} onClick={() => mark(row, '확인')}>{busy === row.consultantId ? '처리 중…' : '정산 확인'}</button></>}
        </td>
      </tr>)}
      {!rows.length && <tr><td colSpan={7}>이 분기에 정산할 회차가 없습니다.</td></tr>}</tbody>
    </table></div>
    {message && <p className="fine-print" role="alert">{message}</p>}
  </section>;
}

/** 컨설턴트: 마감이 다가온 미제출 분기 안내 띠. 열 때 앱 안 알림(종)도 만든다. */
export function ConsultantSettlementBanner({ session, sessions, showSchedule = false }) {
  const settlement = useSettlement(session);
  const today = koreaDate();
  const year = Number(today.slice(0, 4));
  const years = useMemo(() => [year - 1, year, year + 1], [year]);
  const periods = useMemo(() => withDefaultPeriods(settlement.periods, years), [settlement.periods, years]);
  const reminders = useMemo(() => pendingReminders({ periods, submissions: settlement.submissions, sessions, rosterId: settlement.rosterId, today }), [periods, settlement.submissions, sessions, settlement.rosterId, today]);
  const [busy, setBusy] = useState(''), [message, setMessage] = useState(''), [open, setOpen] = useState(false);
  useEffect(() => { requestReminders(session); }, [session]);
  async function submit(period) {
    if (busy || !period.id) return; setBusy(period.id); setMessage('');
    try { await setSubmission(session, { periodId: period.id, status: '제출' }); setMessage(`${quarterLabel(period.year, period.quarter)} 정산 제출로 표시했습니다. 관리자가 확인하면 끝납니다.`); await settlement.reload(); }
    catch (problem) { setMessage(problem.message || '정산 제출을 표시하지 못했습니다.'); }
    finally { setBusy(''); }
  }
  const mine = settlement.submissions || [];
  if (!reminders.length && !showSchedule && !message) return null;
  return <section className={`settle-banner${reminders.length ? ' due' : ''}`} aria-label="분기 정산 안내">
    {reminders.map(({ period, state }) => <div key={quarterKey(period.year, period.quarter)} className="settle-banner-row">
      <span aria-hidden="true">⏰</span>
      <div><b>{quarterLabel(period.year, period.quarter)} 정산 {state.days < 0 ? '마감이 지났습니다' : '마감이 다가옵니다'}</b>
        <small>마감일 {period.due_on} · <Tone tone={state.tone}>{state.label}</Tone> 보고 현황에서 이 분기 회차 보고서를 확인하고, 정산 서류를 보낸 뒤 제출로 표시해 주세요.</small></div>
      <button type="button" className="primary" disabled={!settlement.ready || !period.id || !!busy} title={!settlement.ready ? 'DB 준비 후 표시할 수 있습니다' : undefined} onClick={() => submit(period)}>{busy === period.id ? '표시 중…' : '정산 제출 완료로 표시'}</button>
    </div>)}
    {message && <p className="fine-print" role="status">{message}</p>}
    {showSchedule && <details className="settle-schedule" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>분기별 정산 마감일 {mine.length > 0 && `· 내 제출 ${mine.length}건`}</summary>
      <SettlementPeriodList session={session} settlement={settlement} years={years.slice(1)} highlight={`${year}-Q${Math.ceil(Number(today.slice(5, 7)) / 3)}`}/>
      {mine.length > 0 && <p className="fine-print">{mine.map(item => { const period = periods.find(p => p.id === item.period_id); return period ? `${quarterLabel(period.year, period.quarter)} ${item.status}` : null; }).filter(Boolean).join(' · ')}</p>}
    </details>}
  </section>;
}
