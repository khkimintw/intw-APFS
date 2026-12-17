'use client';
// 관리자 페이지 > 단가 설정: 회차 종류 × 수도권/지방 × 외부용(농금원 청구)/내부용(인트윈 내부).
// 표 칸을 바로 고치고 한 번에 저장한다. 외부용 빈 칸은 청구 기본 단가, 내부용 빈 칸은 '미설정'.
import { useEffect, useMemo, useState } from 'react';
import { loadRates, saveRates } from '../../modules/settlementApi';
import { AUDIENCES, DEFAULT_EXTERNAL, RATE_KINDS, REGIONS, rateTable } from '../../modules/settlementRates';
import './internal.css';

const won = value => value === null || value === undefined || value === '' ? '—' : Number(value).toLocaleString('ko-KR') + '원';
const digits = value => String(value ?? '').replace(/[^\d]/g, '');
const pretty = value => { const raw = digits(value); return raw ? Number(raw).toLocaleString('ko-KR') : ''; };
const cellKey = (audience, kind, region) => `${audience}:${kind}:${region}`;

export default function RateTable({ session }) {
  const [rows, setRows] = useState([]), [ready, setReady] = useState(true), [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false), [note, setNote] = useState(null);
  const table = useMemo(() => rateTable(rows), [rows]);
  const stored = useMemo(() => new Map(rows.map(row => [cellKey(row.audience, row.kind, row.region), row])), [rows]);
  async function load() {
    try { const out = await loadRates(session); setRows(out.rows || []); setReady(out.ready !== false); }
    catch (problem) { setNote({ tone: 'error', text: problem.message || '단가를 불러오지 못했어요.' }); }
  }
  useEffect(() => { load(); }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => {
    const next = {};
    for (const audience of AUDIENCES) for (const kind of RATE_KINDS) for (const region of REGIONS) {
      const value = audience.id === 'internal' ? table.internal[kind.id][region.id] : table.external[kind.id][region.id];
      next[cellKey(audience.id, kind.id, region.id)] = value === undefined ? '' : pretty(value);
    }
    setDraft(next); setNote(null);
  };
  const set = (key, value) => setDraft(current => ({ ...current, [key]: pretty(value) }));
  // 수도권 값을 지방 칸에도(같은 단가일 때 편하게)
  const copyToLocal = audience => setDraft(current => { const next = { ...current }; for (const kind of RATE_KINDS) next[cellKey(audience, kind.id, 'local')] = current[cellKey(audience, kind.id, 'capital')]; return next; });
  const changed = draft ? Object.entries(draft).filter(([key, value]) => {
    const [audience, kind, region] = key.split(':');
    const now = audience === 'internal' ? table.internal[kind][region] : table.external[kind][region];
    return digits(value) !== (now === undefined ? '' : String(now));
  }) : [];
  async function save() {
    if (busy || !changed.length) { setDraft(null); return; }
    setBusy(true);
    try {
      const out = await saveRates(session, changed.map(([key, value]) => { const [audience, kind, region] = key.split(':'); return { audience, kind, region, amount: digits(value) || null }; }));
      setRows(out.rows || []); setDraft(null); setNote({ tone: 'ok', text: `단가 ${changed.length}칸을 저장했어요. 보고·정산 화면에 바로 반영돼요.` });
    } catch (problem) { setNote({ tone: 'error', text: problem.message || '저장하지 못했어요.' }); }
    finally { setBusy(false); }
  }
  async function resetExternal() {
    if (busy || !window.confirm('외부용 단가를 모두 청구 기본 단가로 되돌릴까요? (내부용은 그대로예요)')) return;
    setBusy(true);
    try {
      const out = await saveRates(session, RATE_KINDS.flatMap(kind => REGIONS.map(region => ({ audience: 'external', kind: kind.id, region: region.id, amount: DEFAULT_EXTERNAL[kind.id] }))));
      setRows(out.rows || []); setDraft(null); setNote({ tone: 'ok', text: '외부용 단가를 청구 기본 단가로 되돌렸어요.' });
    } catch (problem) { setNote({ tone: 'error', text: problem.message || '되돌리지 못했어요.' }); }
    finally { setBusy(false); }
  }
  const updatedAt = rows.map(row => row.updated_at).filter(Boolean).sort().pop();

  return <section className="tile rate-tile">
    <div className="tile-head"><h2>단가 표</h2>
      <div className="rate-actions">{draft
        ? <><button type="button" className="primary" disabled={busy} onClick={save}>{busy ? '저장 중…' : changed.length ? `${changed.length}칸 저장` : '닫기'}</button><button type="button" className="text-button" disabled={busy} onClick={() => setDraft(null)}>취소</button></>
        : <><button type="button" className="primary" disabled={!ready} onClick={start}>단가 고치기</button><button type="button" className="text-button" disabled={!ready || busy} onClick={resetExternal}>외부용 기본값으로</button></>}</div>
    </div>
    {!ready && <p className="alert error">단가 표는 DB 준비(마이그레이션) 후 쓸 수 있어요.</p>}
    <p className="fine-print">회차마다 경영체 주소로 수도권(서울·경기·인천)/지방을 나눠 이 표의 단가를 씁니다. 외부용은 농금원 청구 금액(청구내역 엑셀 단가), 내부용은 인트윈 내부에서만 보는 금액이에요. 내부용 빈 칸은 '미설정'으로 표시되고 합계에서 빠져요.{updatedAt ? ` 마지막 변경 ${String(updatedAt).slice(0, 16).replace('T', ' ')}` : ''}</p>
    <div className="table-wrap"><table className="data-table rate-table">
      <caption className="sr-only">회차 종류별 외부용·내부용 단가(수도권·지방)</caption>
      <thead>
        <tr><th scope="col" rowSpan={2}>종류</th>{AUDIENCES.map(audience => <th key={audience.id} scope="colgroup" colSpan={2} className={`rate-${audience.id}`}>{audience.label} <small>{audience.hint}</small>
          {draft && <button type="button" className="text-button rate-copy" onClick={() => copyToLocal(audience.id)}>수도권 값을 지방에도 →</button>}</th>)}<th scope="col" rowSpan={2}>차액 (수도권 / 지방)</th></tr>
        <tr>{AUDIENCES.flatMap(audience => REGIONS.map(region => <th key={audience.id + region.id} scope="col" className={`rate-${audience.id}`}>{region.label}</th>))}</tr>
      </thead>
      <tbody>{RATE_KINDS.map(kind => <tr key={kind.id}>
        <th scope="row">{kind.label}<small>{kind.hint}</small></th>
        {AUDIENCES.flatMap(audience => REGIONS.map(region => {
          const key = cellKey(audience.id, kind.id, region.id);
          const value = table[audience.id][kind.id][region.id];
          const isDefault = audience.id === 'external' && !stored.has(key);
          return <td key={key} className={`rate-${audience.id}`}>{draft
            ? <input inputMode="numeric" aria-label={`${kind.label} ${audience.label} ${region.label}`} value={draft[key] ?? ''} placeholder={audience.id === 'internal' ? '미설정' : pretty(DEFAULT_EXTERNAL[kind.id])} onChange={event => set(key, event.target.value)} />
            : value === undefined ? <span className="rate-unset">미설정</span> : <>{won(value)}{isDefault && <small className="rate-default">기본</small>}</>}</td>;
        }))}
        <td className="rate-margin">{REGIONS.map(region => { const ext = table.external[kind.id][region.id], int = table.internal[kind.id][region.id]; return int === undefined ? '—' : won(ext - int); }).join(' / ')}</td>
      </tr>)}</tbody>
    </table></div>
    {note && <p className={`alert ${note.tone === 'ok' ? 'ok' : 'error'}`} role="status">{note.text}</p>}
  </section>;
}
