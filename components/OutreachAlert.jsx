'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../modules/api';
import { koreaDate } from '../modules/operationsDashboard';
import Icon from './Icons';

// 1분마다: 이때 서버가 '보낼 날 전날·당일 알림 시각'이 지났는지 보고 관리자 전원에게 알림을 만든다.
const POLL_MS = 60000;
export const OUTREACH_OPEN = 'apfs-outreach-open';

// 관리자 상단 알림: 오늘 보낼 안내 메일(AC/VC 모집·확정, 경영체 안내). 자동 발송은 없고, 눌러서 들어가 직접 보낸다.
// 하루에 한 번은 화면 오른쪽 아래에 알림 카드도 띄운다.
export default function OutreachAlert({ session, onOpen }) {
  const [items, setItems] = useState([]), [open, setOpen] = useState(false), [popup, setPopup] = useState(false);
  const rootRef = useRef(null);
  const load = useCallback(async () => {
    if (!session) return;
    try {
      const list = await apiRequest(session, '/outreach/reminders');
      const rows = Array.isArray(list) ? list : [];
      setItems(rows);
      window.dispatchEvent(new Event('apfs-notifications-changed'));
      const key = 'apfs-outreach-popup-' + koreaDate() + (session.pseudoMode ? '-pseudo' : '');
      if (rows.length) { try { if (!localStorage.getItem(key)) { localStorage.setItem(key, '1'); setPopup(true); } } catch { /* 저장소를 못 써도 알림 버튼은 보인다 */ } }
    } catch { setItems([]); }
  }, [session]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, POLL_MS);
    const refresh = () => load();
    window.addEventListener('apfs-outreach-changed', refresh);
    return () => { clearInterval(timer); window.removeEventListener('apfs-outreach-changed', refresh); };
  }, [load]);
  useEffect(() => {
    if (!open) return undefined;
    const close = event => { if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false); };
    const esc = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const go = item => { setOpen(false); setPopup(false); onOpen(item?.eventId || '', item?.step || ''); };
  if (!items.length) return null;
  return <div className="bell-wrap ob-alert" ref={rootRef}>
    <button type="button" className="util-link ob-alert-button" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name="mail" size={16} /><span className="hide-narrow">안내 메일</span><b className="bell-badge">{items.length}</b>
    </button>
    {open && <div className="bell-panel" role="region" aria-label="보낼 안내 메일">
      <div className="bell-head"><b>보낼 안내 메일</b><button type="button" className="text-button" onClick={() => go(null)}>전체 보기</button></div>
      <ul className="bell-list">{items.map(item => <li key={item.id} className="unread"><button type="button" onClick={() => go(item)}>
        <b>{item.round} · {item.label}</b><span>{item.message}</span></button></li>)}</ul>
    </div>}
    {popup && <div className="ob-popup" role="alertdialog" aria-labelledby="ob-popup-title">
      <b id="ob-popup-title">오늘 보낼 안내 메일 {items.length}건</b>
      <ul>{items.slice(0, 3).map(item => <li key={item.id}>{item.round} {item.label} · {item.message}</li>)}</ul>
      <div><button type="button" className="primary" onClick={() => go(items[0])}>바로가기</button><button type="button" className="ghost-button" onClick={() => setPopup(false)}>나중에</button></div>
    </div>}
  </div>;
}
