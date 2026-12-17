'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiRequest } from '../../modules/api';
import Icon from '../Icons';
import { usePersonPanel } from '../people/PersonPanel';

// Ctrl/⌘+K. 화면 이동을 한곳에서 한다. 사람 찾기는 사람 관리 권한이 있을 때만.
export default function CommandPalette({ open, onClose, items, session, canFindPeople = false }) {
  const router = useRouter();
  const panel = usePersonPanel();
  const [query, setQuery] = useState(''), [people, setPeople] = useState([]), [index, setIndex] = useState(0);
  const input = useRef(null);
  useEffect(() => {
    if (!open) return;
    setQuery(''); setIndex(0); setTimeout(() => input.current?.focus(), 0);
    if (!canFindPeople) { setPeople([]); return; }
    apiRequest(session, '/people').then(list => setPeople(list || [])).catch(() => setPeople([]));
  }, [open, session, canFindPeople]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pages = items.filter(item => !q || item.label.toLowerCase().includes(q));
    const folks = q ? people.filter(p => [p.display_name, p.title, p.department].some(v => String(v || '').toLowerCase().includes(q))).slice(0, 6).map(p => ({ label: p.display_name, hint: [p.title, p.department].filter(Boolean).join(' · '), icon: 'user', ...(panel ? { run: () => panel.openPerson({ type: 'profile', id: p.id }) } : { href: '/admin/people/' + p.id }) })) : [];
    return [...pages, ...folks];
  }, [query, items, people, panel]);
  useEffect(() => setIndex(0), [query]);
  if (!open) return null;
  const run = item => { onClose(); if (item.href) router.push(item.href); else item.run?.(); };
  function onKey(event) {
    if (event.key === 'Escape') onClose();
    else if (event.key === 'ArrowDown') { event.preventDefault(); setIndex(i => Math.min(results.length - 1, i + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setIndex(i => Math.max(0, i - 1)); }
    else if (event.key === 'Enter' && results[index]) { event.preventDefault(); run(results[index]); }
  }
  return <div className="cmd-back" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="cmd" role="dialog" aria-modal="true" aria-label="빠른 이동" onKeyDown={onKey}>
      <div className="cmd-input"><Icon name="search" size={18} /><input ref={input} value={query} onChange={event => setQuery(event.target.value)} placeholder="화면 이름이나 사람 이름을 입력하세요" aria-label="검색" /><kbd>Esc</kbd></div>
      <ul role="listbox">{results.map((item, i) => <li key={item.label + (item.href || i)} role="option" aria-selected={i === index}><button type="button" className={i === index ? 'on' : ''} onMouseEnter={() => setIndex(i)} onClick={() => run(item)}><Icon name={item.icon || 'chevron'} size={18} /><span>{item.label}</span>{item.hint && <small>{item.hint}</small>}</button></li>)}
        {!results.length && <li className="cmd-empty">찾는 화면이나 사람이 없어요.</li>}</ul>
    </div>
  </div>;
}
