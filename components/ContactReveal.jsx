'use client';
import { PersonName } from './people/PersonName';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../modules/api';
import { contactRows, maskName, maskPhone, revealExpired, revealRemaining, telHref } from '../modules/contactReveal';
import { formatDateTime } from '../modules/format';

// 연락처 보기 상태. 회사가 바뀌거나 5분이 지나면 다시 가린다. 열 때마다 서버가 열람 기록을 남긴다.
export function useContactReveal(company, session, admin) {
  const [state, setState] = useState({ id: null, values: null, at: null, unlogged: false });
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [now, setNow] = useState(() => Date.now());
  const companyId = company?.id;
  const current = state.id === companyId && state.values && !revealExpired(state.at, now) ? state : null;
  useEffect(() => { setState({ id: null, values: null, at: null, unlogged: false }); setError(''); }, [companyId]);
  useEffect(() => {
    if (!current) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [current]);
  const reveal = useCallback(async () => {
    if (!companyId || busy) return null;
    setBusy(true); setError('');
    try {
      const values = await apiRequest(session, `/companies/${companyId}/contact-reveal`, { method: 'POST', body: {} });
      const at = Date.now();
      setState({ id: companyId, values, at, unlogged: false }); setNow(at);
      return values;
    } catch (problem) {
      // 기록 함수가 아직 적용되지 않은 서버: 관리자는 이미 받은 값으로 보여 주되 기록이 없다고 알린다.
      if (admin && problem.code === 'CONTACT_REVEAL_NOT_READY') {
        const at = Date.now();
        const values = { representative_name: company.representative_name || '', representative_phone: company.representative_phone || '', contact_name: company.contact_name || '', contact_phone: company.contact_phone || '' };
        setState({ id: companyId, values, at, unlogged: true }); setNow(at);
        return values;
      }
      setError(problem.message || '연락처를 불러오지 못했습니다.');
      return null;
    } finally { setBusy(false); }
  }, [admin, busy, company, companyId, session]);
  const hide = useCallback(() => setState({ id: null, values: null, at: null, unlogged: false }), []);
  return { revealed: !!current, values: current?.values || null, at: current?.at || null, unlogged: !!current?.unlogged, remaining: current ? revealRemaining(current.at, now) : '', busy, error, reveal, hide };
}

function CopyButton({ text, label }) {
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return undefined; const timer = setTimeout(() => setDone(false), 1500); return () => clearTimeout(timer); }, [done]);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setDone(true); }
    catch { window.prompt('번호를 복사하세요.', text); }
  }
  return <button type="button" className="text-button" onClick={copy} aria-label={`${label} 번호 복사`}>{done ? '복사됨' : '복사'}</button>;
}

/** 대표자·담당자 연락처 묶음. 기업 상세·목록 미리보기에서 함께 쓴다. */
export default function ContactReveal({ company, session, admin, reveal: shared, title = '연락처', showLog = false }) {
  const own = useContactReveal(company, session, admin);
  const r = shared || own;
  const rows = contactRows(r.values || company);
  const hasAny = rows.some(row => row.name || row.phone);
  return <div className="contact-reveal">
    <div className="contact-reveal-head">
      <b>{title}</b>
      <small aria-live="polite">{r.revealed ? `${r.remaining} 뒤 다시 가림` : '가려서 표시'}</small>
      {r.revealed
        ? <button type="button" className="text-button" onClick={r.hide}>가리기</button>
        : <button type="button" className="contact-reveal-button" disabled={r.busy} onClick={r.reveal}>{r.busy ? '여는 중…' : '연락처 보기'}</button>}
    </div>
    <ul className="contact-reveal-list">{rows.map(row => {
      const tel = r.revealed ? telHref(row.phone) : '';
      return <li key={row.label}>
        <span className="contact-reveal-label">{row.label}</span>
        <b>{r.revealed ? (row.name || '—') : (admin ? maskName(row.name) || '—' : '***')}</b>
        <span className="contact-reveal-phone">{r.revealed ? (row.phone || '번호 없음') : (admin ? maskPhone(row.phone) || '번호 없음' : '***-****-****')}</span>
        {r.revealed && row.phone && <span className="contact-reveal-actions"><CopyButton text={row.phone} label={row.label}/>{tel && <a className="text-button" href={tel}>전화</a>}</span>}
      </li>;
    })}</ul>
    {r.error && <p className="contact-reveal-error" role="alert">{r.error}</p>}
    {r.revealed && r.unlogged && <p className="fine-print">열람 기록 기능이 아직 적용되지 않아 기록 없이 표시했어요.</p>}
    {!r.revealed && admin && !hasAny && <p className="fine-print">등록된 연락처가 없어요.</p>}
    {showLog && admin && <RevealLog company={company} session={session} refreshKey={r.at}/>}
  </div>;
}

function RevealLog({ company, session, refreshKey }) {
  const [open, setOpen] = useState(false), [rows, setRows] = useState(null);
  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    apiRequest(session, `/companies/${company.id}/contact-reveals`).then(items => { if (active) setRows(items || []); }).catch(() => { if (active) setRows(false); });
    return () => { active = false; };
  }, [open, company.id, session, refreshKey]);
  return <details className="contact-reveal-log" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>열람 기록</summary>
    {rows === null ? <p>불러오는 중…</p> : rows === false ? <p>열람 기록을 불러오지 못했어요.</p> : rows.length
      ? <ol>{rows.map(item => <li key={item.id}><b><PersonName type="profile" id={item.actor_id} name={item.actor_name} fallback="업무 계정" /></b><time dateTime={item.created_at}>{formatDateTime(item.created_at)}</time></li>)}</ol>
      : <p>아직 열람 기록이 없어요.</p>}
  </details>;
}
