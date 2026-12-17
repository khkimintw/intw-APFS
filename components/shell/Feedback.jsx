'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../modules/api';
import { FEEDBACK_KINDS, KIND_LABEL, FEEDBACK_STATUS, MAX_MESSAGE, claudeUserText, claudeTone, claudeBusy } from '../../modules/feedback';
import { canCaptureScreen, captureScreen, shrinkImage, uploadShot } from '../../modules/feedbackShot';
import { formatDateTime } from '../../modules/format';
import Icon from '../Icons';

// 지금 보고 있는 화면: 주소 + 화면 제목(관리자가 어느 화면 의견인지 알 수 있게).
function currentPage() {
  if (typeof window === 'undefined') return '';
  const heading = document.querySelector('main h1, h1, main h2')?.textContent?.trim().replace(/\s+/g, ' ').slice(0, 60);
  return (window.location.pathname + window.location.search + (heading ? ' · ' + heading : '')).slice(0, 200);
}

export default function Feedback({ session }) {
  const [open, setOpen] = useState(false), [tab, setTab] = useState('write');
  const [kind, setKind] = useState('idea'), [text, setText] = useState(''), [urgent, setUrgent] = useState(false);
  const [shot, setShot] = useState(null); // { blob, url }
  const [busy, setBusy] = useState(false), [capturing, setCapturing] = useState(false), [note, setNote] = useState(null);
  const [mine, setMine] = useState(null), [mineError, setMineError] = useState(''), [zoom, setZoom] = useState('');
  const box = useRef(null), fileInput = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const esc = event => { if (event.key === 'Escape') { if (zoom) setZoom(''); else setOpen(false); } };
    window.addEventListener('keydown', esc);
    if (tab === 'write') box.current?.querySelector('textarea')?.focus();
    return () => window.removeEventListener('keydown', esc);
  }, [open, tab, zoom]);
  useEffect(() => () => { if (shot?.url) URL.revokeObjectURL(shot.url); }, [shot]);

  const loadMine = useCallback(async () => {
    try { setMine(await apiRequest(session, '/feedback?mine=1')); setMineError(''); }
    catch (error) { setMineError(error.message || '불러오지 못했어요.'); }
  }, [session]);
  useEffect(() => { if (open && tab === 'mine') loadMine(); }, [open, tab, loadMine]);
  // Claude가 살펴보는 중인 의견이 있으면 잠깐씩 새로 본다.
  const waiting = open && tab === 'mine' && (mine || []).some(row => row.urgent && claudeBusy(row.claude_status));
  useEffect(() => { if (!waiting) return undefined; const timer = setInterval(loadMine, 5000); return () => clearInterval(timer); }, [waiting, loadMine]);

  async function attach(file) {
    try { const blob = await shrinkImage(file); setShot({ blob, url: URL.createObjectURL(blob) }); setNote(null); }
    catch (error) { setNote({ ok: false, text: error.message }); }
  }
  async function capture() {
    if (!canCaptureScreen()) { fileInput.current?.click(); return; }
    setCapturing(true); setNote(null);
    try { await attach(await captureScreen()); }
    catch (error) {
      if (error?.name === 'NotAllowedError' || error?.name === 'AbortError') setNote({ ok: false, text: '캡처를 취소했어요. 이미지 첨부나 붙여넣기(Ctrl+V)도 돼요.' });
      else { setNote({ ok: false, text: '이 브라우저에서는 바로 캡처가 안 돼요. 캡처한 이미지를 첨부하거나 붙여넣어 주세요.' }); fileInput.current?.click(); }
    } finally { setCapturing(false); }
  }
  function paste(event) {
    const item = [...(event.clipboardData?.items || [])].find(entry => entry.kind === 'file' && entry.type.startsWith('image/'));
    if (!item) return;
    event.preventDefault();
    attach(item.getAsFile());
  }
  async function send(event) {
    event.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true); setNote(null);
    try {
      const screenshot_path = shot ? await uploadShot(session, shot.blob) : null;
      const saved = await apiRequest(session, '/feedback', { method: 'POST', body: { kind, message: text.trim(), page: currentPage(), ...(urgent ? { urgent: true } : {}), ...(screenshot_path ? { screenshot_path } : {}) } });
      const status = saved?.claude_status;
      setText(''); setUrgent(false); setShot(null);
      setNote({ ok: true, text: !urgent ? '보내 주셔서 고맙습니다. 운영팀이 확인할게요.' : status === 'no_key' ? '긴급 의견으로 보냈어요. 관리자가 API 키를 등록하면 Claude가 살펴봐요.' : status === 'limited' ? '긴급 의견으로 보냈어요. 오늘 자동 처리 한도를 넘어 관리자가 직접 확인해요.' : '긴급 의견으로 보냈어요. Claude가 살펴보고 관리자가 검토할게요.' });
      setMine(null); setTimeout(() => { setTab('mine'); setNote(null); }, 1400);
    } catch (error) { setNote({ ok: false, text: error.message || '보내지 못했어요. 잠시 후 다시 시도해 주세요.' }); }
    finally { setBusy(false); }
  }

  return <div className="fb-wrap" ref={box}>
    {open && <div className={`fb-panel${capturing ? ' fb-hidden' : ''}`} aria-label="의견 보내기" role="dialog" onPaste={tab === 'write' ? paste : undefined}>
      <div className="fb-head"><b>의견 보내기</b><button type="button" className="icon-plain" aria-label="닫기" onClick={() => setOpen(false)}><Icon name="close" size={16} /></button></div>
      <div className="tabs fb-tabs" role="tablist">{[['write', '의견 쓰기'], ['mine', '내가 보낸 의견']].map(([value, label]) => <button type="button" role="tab" key={value} aria-selected={tab === value} onClick={() => setTab(value)}>{label}</button>)}</div>
      {tab === 'write' ? <form className="fb-form" onSubmit={send}>
        <div className="seg" role="group" aria-label="의견 종류">{FEEDBACK_KINDS.map(([value, label]) => <button type="button" key={value} aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</button>)}</div>
        <textarea value={text} maxLength={MAX_MESSAGE} rows={4} placeholder="불편했던 점이나 바라는 점을 적어 주세요. 화면 캡처를 붙이면 더 빨리 고칠 수 있어요." onChange={event => setText(event.target.value)} />
        <div className="fb-attach">
          <button type="button" className="ghost-button small" onClick={capture} disabled={busy || capturing}><Icon name="camera" size={14} /> 화면 캡처</button>
          <button type="button" className="ghost-button small" onClick={() => fileInput.current?.click()} disabled={busy}><Icon name="file" size={14} /> 이미지 첨부</button>
          <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) attach(file); }} />
          {!shot && <small className="muted">붙여넣기(Ctrl+V)도 돼요</small>}
        </div>
        {shot && <div className="fb-thumb"><button type="button" className="fb-thumb-img" onClick={() => setZoom(shot.url)} aria-label="캡처 크게 보기"><img src={shot.url} alt="첨부한 화면 캡처" /></button><button type="button" className="text-button" onClick={() => setShot(null)}>캡처 빼기</button></div>}
        <label className={`fb-urgent${urgent ? ' on' : ''}`}>
          <input type="checkbox" checked={urgent} onChange={event => setUrgent(event.target.checked)} />
          <span className="fb-urgent-box" aria-hidden="true">{urgent ? '✓' : ''}</span>
          <span><b>긴급(Urgent)</b><small>체크하면 Claude가 바로 살펴보고 고칠 방법을 만들어요. 관리자가 검토한 뒤 반영돼요.</small></span>
        </label>
        <div className="fb-foot">{note ? <span role="status" className={note.ok ? 'ok-text' : 'err-text'}>{note.text}</span> : <small>{text.length}/{MAX_MESSAGE}</small>}<button className={urgent ? 'primary danger-fill' : 'primary'} disabled={busy || !text.trim()}>{busy ? '보내는 중…' : urgent ? '긴급으로 보내기' : '보내기'}</button></div>
      </form> : <div className="fb-mine">
        {mineError && <p className="err-text" role="alert">{mineError}</p>}
        {!mine && !mineError && <p className="muted">불러오는 중…</p>}
        {mine && !mine.length && <p className="empty">아직 보낸 의견이 없어요.</p>}
        {mine && mine.length > 0 && <ul className="fb-history">{mine.map(row => <li key={row.id}>
          <div className="fl-head"><span className={`role-chip chip-${row.kind}`}>{KIND_LABEL[row.kind] || row.kind}</span>{row.urgent && <span className="pill red">긴급</span>}<span className={`pill ${row.status === 'done' ? 'green' : row.status === 'new' ? 'amber' : ''}`}>{FEEDBACK_STATUS[row.status] || row.status}</span><time dateTime={row.created_at}>{formatDateTime(row.created_at, '')}</time></div>
          <p>{row.message}</p>
          {row.urgent && <p className={`fb-claude tone-${claudeTone(row.claude_status) || 'plain'}`}>{claudeBusy(row.claude_status) && <span className="fb-dot" aria-hidden="true" />}{claudeUserText(row)}</p>}
          {row.screenshot_url && <button type="button" className="fb-thumb-img small" onClick={() => setZoom(row.screenshot_url)} aria-label="보낸 캡처 크게 보기"><img src={row.screenshot_url} alt="보낸 화면 캡처" /></button>}
        </li>)}</ul>}
      </div>}
    </div>}
    {zoom && <div className="fb-zoom" role="dialog" aria-label="캡처 크게 보기" onClick={() => setZoom('')}><img src={zoom} alt="화면 캡처" /><button type="button" className="icon-plain" aria-label="닫기"><Icon name="close" size={18} /></button></div>}
    <button type="button" className="fb-pill" aria-label="의견 보내기" title="의견 보내기" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chat" size={18} /><span>의견 보내기</span></button>
  </div>;
}
