'use client';
import { useEffect, useState } from 'react';
import { useApp } from '../AppProvider';
import { pseudoSeedData } from '../../modules/pseudoApi';
import { resetSharedPseudo, restoreSharedPseudo, listPseudoBackups, setPseudoAdminSession, sharedPseudoCounts } from '../../modules/pseudoSync';
import { formatDateTime } from '../../modules/format';

// 관리자 > 가상 화면 관리: 관리자끼리 함께 쓰는 가상 화면(연습용) 데이터를 비우거나 더미(예시)를 다시 넣는다.
// 실제 업무 데이터에는 아무것도 쓰지 않는다. 바꾸기 전에 서버가 지금 상태를 백업하고(7일 보관), 백업으로 언제든 되살린다.
const SHOWN = [['companies', '경영체'], ['sessions', '회차 일정'], ['irEvents', 'IR 일정'], ['reportVersions', '보고서'], ['outreachCampaigns', '안내 메일'], ['investorContacts', 'AC/VC'], ['aiRuns', 'AI 분석'], ['consultants', '컨설턴트 명단']];
const ACTIONS = {
  empty: { label: '더미 데이터 모두 지우기', reason: '더미 데이터 비우기', confirm: '가상 화면의 경영체·회차·보고서·메일 등 기록을 모두 지우고 빈 상태로 만들어요. 역할 바꿔 보기용 가상 계정(관리자·팀장·컨설턴트)만 남아요.', done: '더미 데이터를 모두 지웠어요. 이제 가상 화면에서 실제 데이터를 넣어 테스트할 수 있어요.' },
  demo: { label: '더미 데이터 다시 넣기', reason: '더미 데이터 다시 넣기', confirm: '지금 가상 화면 기록을 지우고 예시 경영체·회차·IR 일정·보고서·안내 메일이 들어 있는 더미 버전으로 되돌려요.', done: '더미(예시) 데이터를 다시 넣었어요.' },
};

export default function PseudoAdmin() {
  const { liveSession, actualProfile, previewOnly, pseudoMode, refreshPseudoProfile } = useApp();
  const realAdmin = !previewOnly && ['host', 'admin'].includes(actualProfile?.role) && !!liveSession?.access_token;
  const [counts, setCounts] = useState(null), [backups, setBackups] = useState(null);
  const [ask, setAsk] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState(null);
  async function load() {
    try { const [c, b] = await Promise.all([sharedPseudoCounts(), listPseudoBackups()]); setCounts(c); setBackups(b || []); }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); }
  }
  useEffect(() => { if (!realAdmin) return; setPseudoAdminSession(liveSession); load(); }, [realAdmin, liveSession?.access_token]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!realAdmin) return <section className="tile"><p className="empty">실제 관리자 계정으로 로그인했을 때만 가상 화면 데이터를 바꿀 수 있어요.</p></section>;

  async function run(key) {
    setBusy(true); setNote(null); setAsk('');
    try {
      let seed = pseudoSeedData();
      if (key === 'demo') { const { demoData } = await import('../../modules/pseudoDemo'); seed = demoData({ outreach: true }); }
      await resetSharedPseudo(seed, ACTIONS[key].reason);
      if (pseudoMode) refreshPseudoProfile?.();
      setNote({ tone: 'ok', text: ACTIONS[key].done }); await load();
    } catch (problem) { setNote({ tone: 'error', text: problem.message }); } finally { setBusy(false); }
  }
  async function restore(row) {
    setBusy(true); setNote(null); setAsk('');
    try { const out = await restoreSharedPseudo(row.id); if (pseudoMode) refreshPseudoProfile?.(); setNote({ tone: 'ok', text: `백업(${formatDateTime(row.created_at)})으로 되살렸어요: ${out?.restored ?? row.record_count}건.` }); await load(); }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); } finally { setBusy(false); }
  }
  const recent = (backups || []).filter(row => Date.now() - Date.parse(row.created_at) < 7 * 86400000).slice(0, 8);
  return <>
    {note && <p className={`alert ${note.tone === 'ok' ? 'ok' : 'error'}`} role="status">{note.text}</p>}
    <section className="tile pseudo-admin">
      <div className="tile-head"><h2>지금 가상 화면 데이터</h2><button type="button" className="text-button" disabled={busy} onClick={load}>새로고침</button></div>
      <p className="muted small">관리자끼리 함께 쓰는 연습용 데이터예요. 실제 업무 데이터와는 완전히 따로라서, 여기서 지우거나 넣어도 실제 경영체·일정·메일에는 아무 영향이 없어요.</p>
      <ul className="pseudo-counts">{SHOWN.map(([key, label]) => <li key={key}><span>{label}</span><b>{counts ? (counts[key] || 0) : '–'}</b></li>)}</ul>
    </section>
    <section className="tile pseudo-admin">
      <div className="tile-head"><h2>가상 화면 세팅</h2></div>
      <p className="muted small">바꾸면 모든 관리자의 가상 화면이 함께 바뀌어요. 바꾸기 전 상태는 서버에 자동으로 백업돼서, 아래 '백업'에서 7일 안에 언제든 되살릴 수 있어요.</p>
      <div className="pseudo-actions">{Object.entries(ACTIONS).map(([key, action]) => <div key={key} className="pseudo-action">
        <div><b>{action.label}</b><small>{action.confirm}</small></div>
        {ask === key
          ? <span className="pseudo-confirm"><button type="button" className={key === 'empty' ? 'primary danger-fill' : 'primary'} disabled={busy} onClick={() => run(key)}>{busy ? '바꾸는 중…' : '네, 진행할게요'}</button><button type="button" className="ghost-button" disabled={busy} onClick={() => setAsk('')}>취소</button></span>
          : <button type="button" className={key === 'empty' ? 'ghost-button danger' : 'ghost-button'} disabled={busy} onClick={() => setAsk(key)}>{action.label}</button>}
      </div>)}</div>
    </section>
    <section className="tile pseudo-admin">
      <div className="tile-head"><h2>백업 (최근 7일)</h2></div>
      {!backups ? <p className="muted small">불러오는 중…</p> : !recent.length ? <p className="empty small">아직 백업이 없어요. 비우거나 더미를 넣을 때 자동으로 생겨요.</p>
        : <ul className="pseudo-backup-list">{recent.map(row => <li key={row.id}><span><b>{formatDateTime(row.created_at)}</b><small>{row.reason} 직전 상태 · {row.record_count}건</small></span>
          {ask === row.id ? <span className="pseudo-confirm"><button type="button" className="primary" disabled={busy} onClick={() => restore(row)}>되살리기</button><button type="button" className="ghost-button" disabled={busy} onClick={() => setAsk('')}>취소</button></span>
            : <button type="button" className="ghost-button" disabled={busy} onClick={() => setAsk(row.id)}>이 상태로 되살리기</button>}</li>)}</ul>}
    </section>
  </>;
}
