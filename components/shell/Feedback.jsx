'use client';
import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../modules/api';
import Icon from '../Icons';

const KINDS = [['idea', '아이디어'], ['bug', '불편·오류'], ['question', '질문'], ['praise', '좋았어요']];
export default function Feedback({ session }) {
  const [open, setOpen] = useState(false), [kind, setKind] = useState('idea'), [text, setText] = useState('');
  const [busy, setBusy] = useState(false), [note, setNote] = useState(null);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const esc = event => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', esc); box.current?.querySelector('textarea')?.focus();
    return () => window.removeEventListener('keydown', esc);
  }, [open]);
  async function send(event) {
    event.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true); setNote(null);
    try {
      await apiRequest(session, '/feedback', { method: 'POST', body: { kind, message: text.trim(), page: typeof window !== 'undefined' ? window.location.pathname : '' } });
      setText(''); setNote({ ok: true, text: '보내 주셔서 고맙습니다. 운영팀이 확인할게요.' });
      setTimeout(() => { setOpen(false); setNote(null); }, 1400);
    } catch (error) { setNote({ ok: false, text: error.message || '보내지 못했어요. 잠시 후 다시 시도해 주세요.' }); }
    finally { setBusy(false); }
  }
  return <div className="fb-wrap" ref={box}>
    {open && <form className="fb-panel" onSubmit={send} aria-label="의견 보내기">
      <div className="fb-head"><b>의견 보내기</b><button type="button" className="icon-plain" aria-label="닫기" onClick={() => setOpen(false)}><Icon name="close" size={16} /></button></div>
      <div className="seg" role="group" aria-label="의견 종류">{KINDS.map(([value, label]) => <button type="button" key={value} aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</button>)}</div>
      <textarea value={text} maxLength={2000} rows={4} placeholder="불편했던 점이나 바라는 점을 적어 주세요." onChange={event => setText(event.target.value)} />
      <div className="fb-foot">{note ? <span role="status" className={note.ok ? 'ok-text' : 'err-text'}>{note.text}</span> : <small>{text.length}/2000</small>}<button className="primary" disabled={busy || !text.trim()}>{busy ? '보내는 중…' : '보내기'}</button></div>
    </form>}
    <button type="button" className="fb-pill" aria-label="의견 보내기" title="의견 보내기" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chat" size={18} /><span>의견 보내기</span></button>
  </div>;
}
