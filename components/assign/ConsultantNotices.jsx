'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { apiRequest } from '../../modules/api';

// 초 없이 "2026-12-31 14:00" (한국 시간)
const stamp = value => {
  if (!value) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
};

/** 컨설턴트 안내 메일 발송 기록. 관리자 화면에서만 불러온다. */
export function useConsultantNotices(session, enabled) {
  const [records, setRecords] = useState([]), [ready, setReady] = useState(false), [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { setRecords(await apiRequest(session, '/consultant-notices') || []); setReady(true); setError(''); }
    catch (problem) { setReady(false); setError(problem.message || '컨설턴트 안내 기록을 불러오지 못했어요.'); }
  }, [session]);
  useEffect(() => { if (enabled) reload(); }, [enabled, reload]);
  return { records, ready, error, reload };
}

function StatusBadge({ notice }) {
  if (notice.state === 'sent') return <span className="pill green">발송 {stamp(notice.last.sent_at || notice.last.created_at)}</span>;
  if (notice.failed) return <span className="pill red" title={notice.failed.error_message || ''}>발송 실패</span>;
  if (notice.state === 'changed') return <span className="pill amber">추가 배정 {notice.added.length}곳 · 미발송</span>;
  return <span className="pill amber">미발송</span>;
}

// 2단계 "배정 안내 메일"의 컨설턴트 쪽. 컨설턴트마다 맡은 경영체(기업명 · 권역)를 메일 한 통으로 보낸다.
export default function ConsultantNotices({ notices, ready, error, session, onSent }) {
  const pending = notices.filter(item => item.state !== 'sent' && item.canSend);
  const [checked, setChecked] = useState(null); // null이면 "보낼 차례인 사람 전부"
  const [open, setOpen] = useState(null), [review, setReview] = useState(false), [busy, setBusy] = useState(false), [results, setResults] = useState({});
  const running = useRef(false);
  const picked = checked ? notices.filter(item => checked.includes(item.consultant.id) && item.canSend) : pending;
  const toggle = id => setChecked(current => { const base = current || pending.map(item => item.consultant.id); return base.includes(id) ? base.filter(item => item !== id) : [...base, id]; });
  const isOn = item => (checked ? checked.includes(item.consultant.id) : item.state !== 'sent') && item.canSend;
  const sentCount = notices.filter(item => item.state === 'sent').length;

  async function send() {
    if (running.current || !picked.length) return;
    if (!review) { setReview(true); return; }
    running.current = true; setBusy(true);
    try {
      for (const item of picked) {
        try { await apiRequest(session, '/consultant-notices', { method: 'POST', body: { consultant_id: item.consultant.id } }); setResults(old => ({ ...old, [item.consultant.id]: { sent: true } })); }
        catch (problem) { setResults(old => ({ ...old, [item.consultant.id]: { sent: false, error: problem.message } })); }
      }
    } finally { running.current = false; setBusy(false); setReview(false); setChecked(null); await onSent?.(); }
  }

  return <section className="consultant-notices" aria-labelledby="consultant-notices-title">
    <div className="section-head"><div><h3 id="consultant-notices-title">담당 컨설턴트 안내 <span className="pill">{ready ? `${sentCount}/${notices.length}명 발송` : '확인 중'}</span></h3>
      <p>컨설턴트마다 맡은 경영체(기업명 · 권역)를 메일 한 통으로 알려요. 명단의 이메일로 보내고, 문자는 보내지 않아요.</p></div>
      <div className="assign-done-actions">
        {review && <button type="button" disabled={busy} onClick={() => setReview(false)}>돌아가기</button>}
        <button type="button" className="primary" disabled={!ready || busy || !picked.length} onClick={send}>
          {busy ? '보내는 중…' : review ? `${picked.length}명에게 보내기` : !checked && !picked.length ? '모두 보냈어요' : `${checked ? '선택' : '미발송'} ${picked.length}명 안내 메일`}</button>
      </div></div>
    {session?.pseudoMode && <p className="alert info">가상 미리보기에서는 실제로 보내지 않고 발송 기록만 남겨요.</p>}
    {error && <p className="alert error" role="alert">{error}</p>}
    {review && <p className="alert warn" role="status">선택한 {picked.length}명에게 각각 메일을 보냅니다. 받는 주소와 내용을 확인해 주세요.</p>}
    {!notices.length ? <div className="empty-state">배정된 경영체가 있는 컨설턴트가 없어요.</div> :
      <ul className="cn-list">{notices.map(item => {
        const id = item.consultant.id, result = results[id];
        return <li key={id} className={isOn(item) ? 'on' : ''}>
          <div className="cn-row">
            <input type="checkbox" aria-label={`${item.consultant.display_name || item.consultant.name} 선택`} checked={isOn(item)} disabled={!item.canSend || busy || review} onChange={() => toggle(id)} />
            <div className="cn-who"><b>{item.consultant.display_name || item.consultant.name}</b>
              <small>{item.recipient || <>이메일 없음 · <Link href="/consultants">명단에서 입력</Link></>} · 담당 {item.items.length}곳</small>
              {result && <small role="status" className={result.sent ? 'ok' : 'bad'}>{result.sent ? (session?.pseudoMode ? '발송 기록됨 (가상)' : '발송 접수') : result.error}</small>}</div>
            <StatusBadge notice={item} />
            <button type="button" className="text-button" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>{open === id ? '접기' : '메일 보기'}</button>
          </div>
          {open === id && <div className="cn-preview"><b>{item.subject}</b><pre>{item.body}</pre></div>}
        </li>;
      })}</ul>}
  </section>;
}
