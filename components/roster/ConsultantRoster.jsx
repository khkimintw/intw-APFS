'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PersonName } from '../people/PersonName';
import Link from 'next/link';
import { useApp } from '../AppProvider';
import MemberShell from '../shell/MemberShell';
import AdminShell from '../shell/AdminShell';
import useRoster from './useRoster';
import RosterPaste from './RosterPaste';
import { apiRequest } from '../../modules/api';
import { isAdminRole } from '../../modules/people';
import { DEFAULT_CAPACITY } from '../../modules/consultants';
import ConsultantFitEditor from '../team/ConsultantFitEditor';
import { expertiseSuggestions } from '../../modules/consultantRecommend';
import { PersonLink } from '../people/PersonPanel';

// 한 칸을 바로 고치는 입력. 다른 곳을 누르거나 Enter를 치면 저장하고, Esc는 되돌린다.
function Cell({ value, onSave, label, type = 'text', width, placeholder }) {
  const [draft, setDraft] = useState(null);
  const cancelled = useRef(false);
  const shown = draft ?? value;
  const commit = async () => {
    if (cancelled.current) { cancelled.current = false; setDraft(null); return; }
    if (draft === null || draft === value) { setDraft(null); return; }
    const next = draft; setDraft(null);
    await onSave(next);
  };
  return <input className="cell-input" type={type} aria-label={label} value={shown} placeholder={placeholder} style={width ? { width } : undefined}
    onChange={event => setDraft(event.target.value)} onBlur={commit}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { cancelled.current = true; event.currentTarget.blur(); } }} />;
}

const BLANK = { name: '', team: '', email: '', region: '', expertise: '', capacity: String(DEFAULT_CAPACITY) };

export default function ConsultantRoster({ variant = 'member' }) {
  const { serviceSession, profile } = useApp();
  const admin = isAdminRole(profile);
  const roster = useRoster(serviceSession, admin);
  const [accounts, setAccounts] = useState([]);
  const [query, setQuery] = useState(''), [team, setTeam] = useState('전체'), [checked, setChecked] = useState([]);
  const [draft, setDraft] = useState(BLANK), [adding, setAdding] = useState(false), [pasting, setPasting] = useState(false);
  const [note, setNote] = useState(null), [busy, setBusy] = useState(false);
  const [fitting, setFitting] = useState(null), [suggestions, setSuggestions] = useState([]);
  useEffect(() => { if (!admin) return; apiRequest(serviceSession, '/companies').then(list => setSuggestions(expertiseSuggestions(list || []))).catch(() => setSuggestions([])); }, [serviceSession, admin]);
  useEffect(() => { if (!admin) return; apiRequest(serviceSession, '/profiles').then(list => setAccounts(list || [])).catch(() => setAccounts([])); }, [serviceSession, admin]);

  const rows = roster.rows;
  // 팀은 '팀장' 기준(컨설턴트 관리와 같은 기준). 팀장이 없는 예전 글자 팀은 '(팀장 없음)'으로만 보여 준다.
  const heads = useMemo(() => rows.filter(row => row.is_head && row.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko')), [rows]);
  const teamOf = row => { if (row.is_head) return `${row.name} 팀`; const head = heads.find(item => item.id === row.head_id); return head ? `${head.name} 팀` : row.team ? `${row.team} (팀장 없음)` : '팀 없음'; };
  const teams = useMemo(() => [...new Set(rows.map(teamOf))].sort((a, b) => a.localeCompare(b, 'ko')), [rows, heads]); // eslint-disable-line react-hooks/exhaustive-deps
  async function setTeamOf(row, value) {
    const body = value === 'head' ? { is_head: true, head_id: null } : value === 'unhead' ? { is_head: false } : { head_id: value || null };
    const head = heads.find(item => item.id === value);
    const text = value === 'head' ? `${row.name} 팀` : value === 'unhead' || !value ? '' : `${head?.name || ''} 팀`;
    await run(async () => { await apiRequest(serviceSession, `/team/consultants/${row.id}`, { method: 'PATCH', body }); await roster.update(row.id, { team: text }); },
      value === 'head' ? `${row.name}님을 팀장으로 세워 '${row.name} 팀'을 만들었어요.` : value === 'unhead' ? `${row.name}님의 팀장 지정을 풀었어요.` : value ? `${row.name}님을 ${head?.name} 팀에 넣었어요.` : `${row.name}님을 팀에서 뺐어요.`);
  }
  const q = query.trim().toLowerCase();
  const shown = rows.filter(row => (team === '전체' || teamOf(row) === team) && (!q || [row.name, row.team, row.email, ...(row.region || []), ...(row.expertise || [])].some(v => String(v || '').toLowerCase().includes(q))));
  const linkedIds = new Set(rows.map(row => row.profile_id).filter(Boolean));
  const candidates = accounts.filter(p => p.role === 'user' && p.user_kind === 'consultant' && p.approved && p.active && !linkedIds.has(p.id));
  const allOn = shown.length > 0 && shown.every(row => checked.includes(row.id));

  async function run(action, success) {
    if (busy) return false;
    setBusy(true); setNote(null);
    try { await action(); if (success) setNote({ tone: 'ok', text: success }); return true; }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); return false; }
    finally { setBusy(false); }
  }
  const save = (row, patch) => run(() => roster.update(row.id, patch), `${row.name} 정보를 저장했어요.`);
  async function add(event) {
    event.preventDefault();
    if (!draft.name.trim()) { setNote({ tone: 'error', text: '이름을 입력해 주세요.' }); return; }
    const head = heads.find(item => item.id === draft.team);
    const ok = await run(async () => {
      const row = await roster.create({ ...draft, team: draft.team === 'head' ? `${draft.name.trim()} 팀` : head ? `${head.name} 팀` : '', capacity: draft.capacity });
      const id = row?.id || row?.consultant?.id;
      if (id && (head || draft.team === 'head')) { await apiRequest(serviceSession, `/team/consultants/${id}`, { method: 'PATCH', body: draft.team === 'head' ? { is_head: true, head_id: null } : { head_id: head.id } }); await roster.reload(); }
    }, `${draft.name.trim()}을(를) 추가했어요.`);
    if (ok) { setDraft(BLANK); setAdding(false); }
  }
  function removeOne(row) {
    const note2 = row.total > 0 ? `\n\n담당 경영체 ${row.total}곳은 미배정으로 돌아가요.` : '';
    if (!window.confirm(`'${row.name}'을(를) 명단에서 삭제할까요?${note2}`)) return;
    run(() => roster.remove(row.id, { unassign: row.total > 0 }), '명단에서 삭제했어요.');
  }
  function removeChecked() {
    const targets = rows.filter(row => checked.includes(row.id));
    if (!targets.length) return;
    const total = targets.reduce((sum, row) => sum + (row.total || 0), 0);
    if (!window.confirm(`선택한 ${targets.length}명을 명단에서 삭제할까요?${total ? `\n\n담당 경영체 ${total}곳은 미배정으로 돌아가요.` : ''}`)) return;
    run(async () => { try { for (const row of targets) await roster.remove(row.id, { unassign: true }); } finally { setChecked([]); await roster.reload(); } }, `${targets.length}명을 삭제했어요.`);
  }
  function unlink(row) {
    if (!window.confirm(`${row.name}의 로그인 계정 연결을 해제할까요?\n\n해제하면 이 컨설턴트로 로그인해도 담당 경영체가 보이지 않아요.`)) return;
    save(row, { profile_id: null });
  }

  const body = !admin ? <section className="tile"><p className="muted">컨설턴트 명단은 관리자만 볼 수 있어요.</p></section> : <>
    {note && <div className={`alert ${note.tone === 'error' ? 'error' : 'ok'}`} role={note.tone === 'error' ? 'alert' : 'status'}>{note.text}<button type="button" onClick={() => setNote(null)}>닫기</button></div>}
    {roster.error && <div className="alert error" role="alert">명단을 불러오지 못했어요. {roster.error}</div>}
    {roster.loaded && !rows.length && !roster.error && <section className="tile roster-empty big" role="note">
      <h2>아직 등록된 컨설턴트가 없어요</h2>
      <p>컨설턴트를 등록하면 경영체를 배정하고 담당 수와 추천을 볼 수 있어요. 로그인 계정이 없어도 등록할 수 있고, 나중에 같은 이메일로 로그인하면 자동으로 연결돼요.</p>
      <div className="roster-empty-actions"><button type="button" className="primary" onClick={() => setAdding(true)}>컨설턴트 추가</button><button type="button" onClick={() => setPasting(true)}>엑셀에서 붙여넣기</button></div>
    </section>}
    <section className="tile roster-tile">
      <div className="tile-head"><div><h2>컨설턴트 {rows.length}명</h2><p>칸을 눌러 바로 고쳐요. 이메일이 로그인 이메일과 같으면 계정이 자동으로 연결돼요.</p></div>
        <div className="board-tools">
          <label className="search-box"><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="이름·팀·지역 찾기" aria-label="명단 검색" /></label>
          {teams.length > 0 && <select value={team} onChange={e => setTeam(e.target.value)} aria-label="팀 필터"><option value="전체">팀 전체</option>{teams.map(name => <option key={name}>{name}</option>)}</select>}
          <button type="button" onClick={() => setPasting(true)}>엑셀에서 붙여넣기</button>
          <button type="button" className="primary" onClick={() => setAdding(true)}>+ 컨설턴트</button>
        </div></div>
      {checked.length > 0 && <div className="bulk-bar" role="status"><span>{checked.length}명 선택</span><button type="button" className="danger" disabled={busy} onClick={removeChecked}>선택 삭제</button><button type="button" onClick={() => setChecked([])}>선택 해제</button></div>}
      <p className="hint roster-scroll-hint">표를 좌우로 밀어서 모든 칸을 볼 수 있어요.</p>
      <div className="table-wrap"><table className="view-table roster-table"><caption className="sr-only">컨설턴트 명단</caption>
        <thead><tr><th scope="col"><input type="checkbox" aria-label="모두 선택" checked={allOn} onChange={() => setChecked(allOn ? [] : shown.map(row => row.id))} /></th>
          <th scope="col">이름</th><th scope="col">팀</th><th scope="col">이메일</th><th scope="col">지역</th><th scope="col">전문분야</th><th scope="col">정원</th><th scope="col">담당</th><th scope="col">로그인 계정</th><th scope="col">사용</th><th scope="col"><span className="sr-only">삭제</span></th></tr></thead>
        <tbody>
          {adding && <tr className="add-row"><td />
            {['name', 'team', 'email', 'region', 'expertise'].map(key => <td key={key}>{key === 'team' ? <select className="cell-input roster-team" aria-label="새 팀" value={draft.team} onChange={event => setDraft({ ...draft, team: event.target.value })}><option value="">팀 없음</option>{heads.map(item => <option key={item.id} value={item.id}>{item.name} 팀</option>)}<option value="head">+ 이 사람이 팀장 (새 팀)</option></select> : <input className="cell-input" aria-label={{ name: '새 이름', team: '새 팀', email: '새 이메일', region: '새 지역', expertise: '새 전문분야' }[key]} value={draft[key]} placeholder={{ name: '이름 (필수)', team: '팀', email: '이메일', region: '경기, 충남', expertise: '스마트농업' }[key]} autoFocus={key === 'name'}
              onChange={event => setDraft({ ...draft, [key]: event.target.value })} onKeyDown={event => { if (event.key === 'Enter') add(event); if (event.key === 'Escape') { setAdding(false); setDraft(BLANK); } }} />}</td>)}
            <td><input className="cell-input" type="number" min="1" max="200" aria-label="새 정원" value={draft.capacity} onChange={event => setDraft({ ...draft, capacity: event.target.value })} style={{ width: 64 }} /></td>
            <td colSpan={3}><button type="button" className="primary" disabled={busy} onClick={add}>추가</button> <button type="button" onClick={() => { setAdding(false); setDraft(BLANK); }}>취소</button></td><td /></tr>}
          {shown.map(row => {
            const over = row.load > row.capacity;
            return <tr key={row.id} className={row.active ? '' : 'inactive'}>
              <td><input type="checkbox" aria-label={`${row.name} 선택`} checked={checked.includes(row.id)} onChange={() => setChecked(c => c.includes(row.id) ? c.filter(id => id !== row.id) : [...c, row.id])} /></td>
              <td><Cell label={`${row.name} 이름`} value={row.name} onSave={value => save(row, { name: value })} /> <PersonLink type="consultant" id={row.id} title={`${row.name} 상세 보기`}>상세</PersonLink></td>
              <td><select className="cell-input roster-team" aria-label={`${row.name} 팀`} disabled={busy || row.source === 'company'} value={row.is_head ? 'head' : heads.some(item => item.id === row.head_id) ? row.head_id : ''} onChange={event => setTeamOf(row, event.target.value)}>
                {row.is_head ? <><option value="head">팀장 · {row.name} 팀</option><option value="unhead">팀장 해제</option></> : <>
                  <option value="">{row.team ? `팀 없음 (예전 입력: ${row.team})` : '팀 없음'}</option>
                  {heads.map(item => <option key={item.id} value={item.id}>{item.name} 팀</option>)}
                  <option value="head">+ 이 사람을 팀장으로 (새 팀)</option></>}
              </select></td>
              <td><Cell label={`${row.name} 이메일`} value={row.email || ''} placeholder="이메일" onSave={value => save(row, { email: value })} width={190} /></td>
              <td><button type="button" className="cell-input fit-cell" aria-label={`${row.name} 지역 고르기`} onClick={() => setFitting(row)}>{(row.region || []).join(', ') || <span className="muted">지역 고르기</span>}</button></td>
              <td><button type="button" className="cell-input fit-cell" aria-label={`${row.name} 전문분야 고르기`} onClick={() => setFitting(row)}>{(row.expertise || []).join(', ') || <span className="muted">전문분야 고르기</span>}</button></td>
              <td><Cell label={`${row.name} 정원`} type="number" value={String(row.capacity)} onSave={value => save(row, { capacity: value })} width={64} /></td>
              <td><Link className={`load-link${over ? ' over' : ''}`} href={`/?s=companies&k=${row.id}`} title={`진행 중 ${row.load}곳 · 완료 포함 ${row.total}곳 — 경영체 보기`}>{row.load}/{row.capacity}곳</Link></td>
              <td className="account-cell">{row.profile_id
                ? <><span className="chip ok">연결됨</span><small><PersonName type="profile" id={row.profile_id} name={row.account?.display_name || row.account?.email} fallback="계정" /></small><button type="button" className="text-button" disabled={busy} onClick={() => unlink(row)}>해제</button></>
                : <><span className="chip warn" title={row.email ? '이 이메일로 로그인하면 자동으로 연결돼요' : '이메일을 적어 두면 로그인할 때 자동으로 연결돼요'}>초대 필요</span>
                  {candidates.length > 0 && <select aria-label={`${row.name} 계정 연결`} value="" disabled={busy} onChange={event => event.target.value && save(row, { profile_id: event.target.value })}><option value="">계정 연결…</option>{candidates.map(p => <option key={p.id} value={p.id}>{p.display_name}{p.email && row.email && p.email.toLowerCase() === row.email ? ' (이메일 일치)' : ''}</option>)}</select>}</>}</td>
              <td><label className="switch"><input type="checkbox" role="switch" aria-label={`${row.name} 사용`} checked={row.active} disabled={busy} onChange={() => save(row, { active: !row.active })} /><span>{row.active ? '사용' : '쉼'}</span></label></td>
              <td><button type="button" className="text-button danger" disabled={busy} onClick={() => removeOne(row)} aria-label={`${row.name} 삭제`}>삭제</button></td>
            </tr>;
          })}
          {!shown.length && rows.length > 0 && <tr><td colSpan={11} className="muted">조건에 맞는 컨설턴트가 없어요.</td></tr>}
        </tbody></table></div>
    </section>
    {fitting && <ConsultantFitEditor consultant={fitting} suggestions={suggestions} onClose={() => setFitting(null)} onSave={async patch => { await roster.update(fitting.id, patch); setNote({ tone: 'ok', text: `${fitting.name}의 지역·전문분야를 저장했어요.` }); }} />}
    {pasting && <RosterPaste existing={rows} onImport={async list => { const out = await roster.importRows(list); setNote({ tone: 'ok', text: `${out.inserted}명을 추가했어요.${out.duplicate ? ` 이미 있는 ${out.duplicate}명은 건너뛰었어요.` : ''}` }); return out; }} onClose={() => setPasting(false)} />}
  </>;

  if (variant === 'embed') return <div className="roster-embed">{body}</div>;
  if (variant === 'admin') return <AdminShell title="컨설턴트 명단" subtitle="배정 대상이 되는 컨설턴트를 등록하고 관리해요.">{body}</AdminShell>;
  return <MemberShell active="roster" title="컨설턴트 명단" crumbs={<span>수행</span>}>{body}</MemberShell>;
}
