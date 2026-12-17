'use client';
// 보고·정산의 내부용(컨설턴트 지급) 금액: 기본 단가, 회차별 금액 고치기, 컨설턴트별 추가 항목(추가·수정·삭제). 관리자만.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PersonName } from '../people/PersonName';
import { loadInternal, saveInternalRates, addInternalItem, updateInternalItem, removeInternalItem } from '../../modules/settlementApi';
import { INTERNAL_KINDS, rateMap } from '../../modules/settlementInternal';
import './internal.css';

const won = value => value === null || value === undefined ? '—' : Number(value).toLocaleString('ko-KR') + '원';
const digits = value => String(value ?? '').replace(/[^\d-]/g, '');
const pretty = value => { const raw = digits(value); if (!raw || raw === '-') return raw; return (raw.startsWith('-') ? '-' : '') + Number(raw.replace('-', '')).toLocaleString('ko-KR'); };

export function useInternal(session, quarter) {
  const [state, setState] = useState({ loading: true, ready: false, rates: {}, rateRows: [], items: [], error: '' });
  const reload = useCallback(async () => {
    if (!session) return;
    try { const data = await loadInternal(session, quarter); setState({ loading: false, error: '', ready: data.ready !== false, rates: rateMap(data.rates), rateRows: data.rates || [], items: data.items || [] }); }
    catch (problem) { setState(current => ({ ...current, loading: false, error: problem.message || '내부용 금액을 불러오지 못했습니다.' })); }
  }, [session, quarter]);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}

/** 기본 단가 3개. 비워 두고 저장하면 그 단가를 지운다. */
export function InternalRates({ session, internal, onMessage }) {
  const [editing, setEditing] = useState(false), [values, setValues] = useState({}), [busy, setBusy] = useState(false);
  const start = () => { setValues(Object.fromEntries(INTERNAL_KINDS.map(kind => [kind.id, internal.rates[kind.id] === undefined ? '' : pretty(internal.rates[kind.id])]))); setEditing(true); };
  async function save() {
    if (busy) return; setBusy(true);
    try { await saveInternalRates(session, Object.fromEntries(Object.entries(values).map(([kind, value]) => [kind, digits(value) || null]))); await internal.reload(); setEditing(false); onMessage?.('내부용 기본 단가를 저장했어요. 고친 회차 금액은 그대로 둡니다.'); }
    catch (problem) { onMessage?.(problem.message || '단가를 저장하지 못했습니다.'); }
    finally { setBusy(false); }
  }
  const unset = INTERNAL_KINDS.filter(kind => internal.rates[kind.id] === undefined);
  return <div className="internal-rates">
    <b>내부용 기본 단가</b>
    {editing ? <>
      {INTERNAL_KINDS.map(kind => <label key={kind.id}>{kind.label}<input inputMode="numeric" value={values[kind.id] ?? ''} placeholder="예: 300,000" onChange={event => setValues(current => ({ ...current, [kind.id]: pretty(event.target.value) }))} />원</label>)}
      <button type="button" className="primary-button" disabled={busy} onClick={save}>{busy ? '저장 중…' : '저장'}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(false)}>취소</button>
    </> : <>
      {INTERNAL_KINDS.map(kind => <span key={kind.id}>{kind.label} <strong>{internal.rates[kind.id] === undefined ? '미설정' : won(internal.rates[kind.id])}</strong></span>)}
      <button type="button" className="ghost-button" disabled={!internal.ready} onClick={start}>{unset.length === INTERNAL_KINDS.length ? '단가 정하기' : '단가 고치기'}</button>
    </>}
  </div>;
}

/** 회차 한 줄의 내부용 칸: 금액 + 고치기 / 기본 단가로 */
export function InternalCell({ session, internal, quarter, item, value, onMessage }) {
  const [editing, setEditing] = useState(false), [amount, setAmount] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const start = () => { setAmount(pretty(value.amount ?? '')); setNote(value.item?.note || ''); setEditing(true); };
  async function save() {
    if (busy) return; setBusy(true);
    try { await addInternalItem(session, { quarter, session_id: item.id, amount: digits(amount), note }); await internal.reload(); setEditing(false); }
    catch (problem) { onMessage?.(problem.message || '금액을 저장하지 못했습니다.'); }
    finally { setBusy(false); }
  }
  async function reset() {
    if (busy || !value.item) return; setBusy(true);
    try { await removeInternalItem(session, value.item.id); await internal.reload(); }
    catch (problem) { onMessage?.(problem.message || '되돌리지 못했습니다.'); }
    finally { setBusy(false); }
  }
  if (editing) return <span className="internal-edit">
    <input inputMode="numeric" aria-label="내부용 금액" value={amount} autoFocus onChange={event => setAmount(pretty(event.target.value))} onKeyDown={event => { if (event.key === 'Enter') save(); if (event.key === 'Escape') setEditing(false); }} />
    <input aria-label="메모" placeholder="메모(선택)" value={note} onChange={event => setNote(event.target.value)} />
    <button type="button" className="text-button" disabled={busy} onClick={save}>저장</button>
    <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(false)}>취소</button>
  </span>;
  return <span className="internal-cell">
    <span title={value.item?.note || ''}>{won(value.amount)}{value.source === 'override' && <em className="internal-tag">고침</em>}</span>
    {internal.ready && <button type="button" className="text-button" onClick={start}>{value.amount === null ? '금액 넣기' : '수정'}</button>}
    {value.source === 'override' && <button type="button" className="text-button" disabled={busy} onClick={reset} title="이 회차를 기본 단가로 되돌려요">기본 단가로</button>}
  </span>;
}

/** 컨설턴트별 추가 항목(교통비·조정 등). 음수도 된다. */
export function InternalExtras({ session, internal, quarter, consultants = [], onMessage }) {
  const empty = { consultant_id: '', label: '', amount: '', note: '' };
  const [draft, setDraft] = useState(empty), [editId, setEditId] = useState(null), [edit, setEdit] = useState(empty), [busy, setBusy] = useState(false);
  const extras = useMemo(() => internal.items.filter(item => !item.session_id), [internal.items]);
  const nameOf = id => consultants.find(item => item.id === id)?.name || '';
  async function run(work, done) {
    if (busy) return; setBusy(true);
    try { await work(); await internal.reload(); done?.(); }
    catch (problem) { onMessage?.(problem.message || '저장하지 못했습니다.'); }
    finally { setBusy(false); }
  }
  const add = () => run(() => addInternalItem(session, { quarter, ...draft, amount: digits(draft.amount) }), () => setDraft(empty));
  const save = id => run(() => updateInternalItem(session, id, { ...edit, amount: digits(edit.amount) }), () => setEditId(null));
  const remove = item => { if (window.confirm(`'${item.label}' ${won(item.amount)} 항목을 지울까요?`)) run(() => removeInternalItem(session, item.id)); };
  const select = (value, onChange) => <select value={value} onChange={event => onChange(event.target.value)} aria-label="컨설턴트">
    <option value="">컨설턴트 고르기</option>{consultants.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
  </select>;
  return <div className="internal-extras">
    <b>추가 지급·조정 항목 <small>{extras.length}건 · 교통비, 보고서 보완비, 공제(-) 등</small></b>
    <div className="table-wrap"><table className="view-table">
      <thead><tr>{['컨설턴트', '항목', '금액', '메모', ''].map((label, index) => <th key={index} scope="col">{label || <span className="sr-only">처리</span>}</th>)}</tr></thead>
      <tbody>
        {extras.map(item => editId === item.id ? <tr key={item.id}>
          <td>{select(edit.consultant_id, value => setEdit(current => ({ ...current, consultant_id: value })))}</td>
          <td><input value={edit.label} onChange={event => setEdit(current => ({ ...current, label: event.target.value }))} /></td>
          <td><input inputMode="numeric" value={edit.amount} onChange={event => setEdit(current => ({ ...current, amount: pretty(event.target.value) }))} /></td>
          <td><input value={edit.note} onChange={event => setEdit(current => ({ ...current, note: event.target.value }))} /></td>
          <td className="settle-actions"><button type="button" className="ghost-button" disabled={busy} onClick={() => save(item.id)}>저장</button><button type="button" className="text-button" onClick={() => setEditId(null)}>취소</button></td>
        </tr> : <tr key={item.id}>
          <td>{item.consultant_id ? <PersonName type="consultant" id={item.consultant_id} name={nameOf(item.consultant_id)} fallback="(명단에 없음)" /> : '—'}</td>
          <td>{item.label}</td><td className={Number(item.amount) < 0 ? 'internal-minus' : ''}>{won(item.amount)}</td><td><small>{item.note || ''}</small></td>
          <td className="settle-actions"><button type="button" className="text-button" onClick={() => { setEditId(item.id); setEdit({ consultant_id: item.consultant_id || '', label: item.label, amount: pretty(item.amount), note: item.note || '' }); }}>수정</button><button type="button" className="text-button danger-text" disabled={busy} onClick={() => remove(item)}>삭제</button></td>
        </tr>)}
        <tr className="internal-add-row">
          <td>{select(draft.consultant_id, value => setDraft(current => ({ ...current, consultant_id: value })))}</td>
          <td><input placeholder="항목 이름 (예: 교통비)" value={draft.label} onChange={event => setDraft(current => ({ ...current, label: event.target.value }))} /></td>
          <td><input inputMode="numeric" placeholder="금액 (빼려면 -)" value={draft.amount} onChange={event => setDraft(current => ({ ...current, amount: pretty(event.target.value) }))} onKeyDown={event => { if (event.key === 'Enter') add(); }} /></td>
          <td><input placeholder="메모(선택)" value={draft.note} onChange={event => setDraft(current => ({ ...current, note: event.target.value }))} /></td>
          <td className="settle-actions"><button type="button" className="ghost-button" disabled={busy || !internal.ready || !draft.consultant_id || !draft.label.trim() || !digits(draft.amount)} onClick={add}>+ 추가</button></td>
        </tr>
      </tbody>
    </table></div>
  </div>;
}
