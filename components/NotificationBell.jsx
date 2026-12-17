'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../modules/api';
import Icon from './Icons';
import { formatDateTime } from '../modules/format';

const POLL_MS = 60000;
export const NOTIFY_CHANGED = 'apfs-notifications-changed';

export default function NotificationBell({ session, disabled = false, refreshKey = 0 }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const rootRef = useRef(null);

  const load = useCallback(async () => {
    if (disabled || !(session?.access_token || session?.pseudoMode)) { setItems([]); setUnread(0); return; }
    setLoading(true);
    try {
      const data = await apiRequest(session, '/notifications');
      setItems(data?.items || []); setUnread(data?.unread || 0); setError('');
    } catch (problem) { setError(problem.message || '알림을 불러오지 못했습니다.'); }
    finally { setLoading(false); }
  }, [session, disabled]);

  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => {
    if (disabled) return undefined;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, POLL_MS);
    // 안내 메일 알림이 새로 만들어지면(OutreachAlert가 1분마다 확인) 바로 다시 읽는다.
    const refresh = () => load();
    window.addEventListener(NOTIFY_CHANGED, refresh);
    return () => { clearInterval(timer); window.removeEventListener(NOTIFY_CHANGED, refresh); };
  }, [load, disabled]);
  useEffect(() => {
    if (!open) return undefined;
    const close = event => { if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false); };
    const esc = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  async function markRead(body) {
    try { await apiRequest(session, '/notifications/read', { method: 'POST', body }); await load(); }
    catch (problem) { setError(problem.message || '읽음 처리하지 못했습니다.'); }
  }

  if (disabled) return null;
  return <div className="bell-wrap" ref={rootRef}>
    <button type="button" className="bell-button" aria-label={unread ? `알림 ${unread}건 읽지 않음` : '알림'} aria-haspopup="true" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) load(); }}>
      <Icon name="bell" size={18} />{unread > 0 && <b className="bell-badge">{unread > 99 ? '99+' : unread}</b>}
    </button>
    {open && <div className="bell-panel" role="region" aria-label="알림 목록">
      <div className="bell-head"><b>알림</b><button type="button" className="text-button" disabled={!unread} onClick={() => markRead({ all: true })}>모두 읽음</button></div>
      {error && <p className="bell-error" role="alert">{error}</p>}
      {loading && !items.length ? <p className="bell-empty" role="status">알림을 불러오는 중…</p>
        : items.length ? <ul className="bell-list">{items.map(item => <li key={item.id} className={item.read_at ? '' : 'unread'}>
          <button type="button" onClick={() => { if (!item.read_at) markRead({ ids: [item.id] }); if (item.kind === 'availability_request') { setOpen(false); window.location.assign('/?s=availability'); } else if (item.kind === 'availability_updated') { setOpen(false); window.location.assign('/?s=team&tab=availability'); } else if (item.kind === 'file_uploaded') { setOpen(false); window.location.assign('/?s=companies' + (item.company_id ? '&c=' + encodeURIComponent(item.company_id) + '&t=' + (String(item.dedupe_key || '').startsWith('out:') ? 'outputs' : 'documents') : '')); } else if (item.kind === 'assignment_new' || item.kind === 'ir_changed') { setOpen(false); window.location.assign('/?s=companies' + (item.company_id ? '&c=' + encodeURIComponent(item.company_id) : '')); } else if (String(item.kind).startsWith('weekly_upload')) { setOpen(false); window.location.assign('/?s=import'); } else if (String(item.kind).startsWith('account_')) { setOpen(false); window.location.assign('/admin/accounts?filter=' + (item.kind === 'account_rejoined' ? 'pending' : 'withdrawn')); } else if (String(item.kind).startsWith('outreach')) { setOpen(false); window.location.assign('/?s=outreach' + (item.event_id ? '&e=' + encodeURIComponent(item.event_id) : '') + (item.step ? '&st=' + encodeURIComponent(item.step) : '')); } }}>
            <b>{item.title}</b><span>{item.body}</span><time>{formatDateTime(item.created_at)}</time>
          </button></li>)}</ul>
        : !error && <p className="bell-empty">새 알림이 없습니다.</p>}
    </div>}
  </div>;
}
