'use client';
// 관리자 > 연동 키(API Key). 소유자·관리자만. 저장한 비밀 키는 다시 볼 수 없고(끝 4자리만), 바꾸거나 지우기만 할 수 있다.
// 입력값은 입력 칸에만 잠깐 있고, 보내자마자 화면 상태에서 지운다.
// 서버 설정(Vercel 환경변수)은 건드리지 않아도 된다: 저장한 키는 DB가 사이트 작업을 부를 때만 꺼내 쓴다.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../AppProvider';
import AdminShell from '../shell/AdminShell';
import { apiRequest } from '../../modules/api';
import { formatDateTime } from '../../modules/format';
import { API_KEYS, CLAUDE_MODELS, DEFAULT_CLAUDE_MODEL, DEFAULT_GITHUB_REPO, CLAUDE_MODE_LABEL, apiKeyProblem, keySetupSummary, checkBlockedReason } from '../../modules/apiKeys';

const when = value => formatDateTime(value, '—');
const ACTION = { set: '저장', clear: '지움', check_ok: '연결 확인 성공', check_fail: '연결 확인 실패' };
const LABEL = Object.fromEntries(API_KEYS.map(item => [item.name, item.label]));
const ORDERED = [...API_KEYS].sort((a, b) => a.step - b.step);
const STEP_TITLE = { 1: '① Claude — 긴급 의견 자동 개선', 2: '② GitHub 연결 (선택) — 수정안을 초안 PR로', 3: '③ OpenAI — AI 분석·검토 의견서 PDF 읽기' };
const POLL_MS = 1500, POLL_LIMIT_MS = 25000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function useApiKeyStatus(session) {
  const [data, setData] = useState(null), [error, setError] = useState('');
  const load = useCallback(async () => {
    try { const next = await apiRequest(session, '/admin-keys'); setData(next); setError(''); return next; }
    catch (problem) { setError(problem.message || '불러오지 못했어요.'); return null; }
  }, [session]);
  useEffect(() => { load(); }, [load]);
  return { data, error, reload: load };
}

// 받은 의견 화면 위에 보이는 '긴급 의견 자동 개선' 준비 상태(빨간색 없음: 아직 안 켠 것은 오류가 아니다).
export function ClaudeReadinessNote({ session }) {
  const { data } = useApiKeyStatus(session);
  if (!data?.claude) return null;
  return <p className={`alert ${data.claude.ready ? 'ok' : 'info'}`} role="status">
    <b>긴급 의견 자동 개선: {CLAUDE_MODE_LABEL[data.claude.mode] || '꺼짐'}</b> — {data.claude.text}{' '}
    DB 변경이 필요하면 마이그레이션 파일로만 제안하고, 운영 DB는 자동으로 바꾸지 않아요. <Link className="text-button" href="/admin/keys">연동 키 설정</Link>
  </p>;
}

function StatusPill({ item, row }) {
  if (item.kind === 'model') {
    if (row?.is_set) return <span className="pill green">{row.display}{row.set_by_name === '기본값' ? ' (기본값)' : ''}</span>;
    return <span className="pill">기본값 사용 중: {DEFAULT_CLAUDE_MODEL}</span>;
  }
  if (item.kind === 'repo') return row?.is_set ? <span className="pill green">{row.display}</span> : <span className="pill">아직 없음</span>;
  if (row?.is_set) return <span className="pill green">저장됨 ••••{row.last4 || ''}</span>;
  if (row?.source === 'env') return <span className="pill green">서버 환경변수 사용 중</span>;
  return <span className="pill">아직 없음</span>;
}

function CheckPill({ row }) {
  if (!row?.last_check_at) return null;
  return <span className={`pill ${row.last_check_ok ? 'green' : 'red'}`}>{row.last_check_ok ? '연결 확인됨' : '확인 실패'} · {when(row.last_check_at)}</span>;
}

function HowTo({ item }) {
  return <details className="key-help">
    <summary>어디서 받나요?</summary>
    <ol>{item.howTo.map((line, index) => <li key={index}>{line}</li>)}</ol>
    <p className="small"><a className="text-button" href={item.link.href} target="_blank" rel="noopener noreferrer">{item.link.text} ↗</a><span className="muted"> · 형식: {item.format}</span></p>
  </details>;
}

function KeyRow({ item, row, rows, data, session, onChanged, pseudo }) {
  const set = !!row?.is_set, fromEnv = row?.source === 'env';
  const initial = item.kind === 'model' ? (row?.display || DEFAULT_CLAUDE_MODEL) : item.kind === 'repo' ? (row?.display || DEFAULT_GITHUB_REPO) : '';
  const [value, setValue] = useState(initial), [busy, setBusy] = useState(''), [note, setNote] = useState(null);
  const [open, setOpen] = useState(item.kind !== 'secret' || (!set && !fromEnv));
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (item.kind !== 'secret') setValue(initial); }, [initial, item.kind]);
  useEffect(() => { if (item.kind === 'secret') setOpen(!set && !fromEnv); }, [set, fromEnv, item.kind]);

  async function save(event) {
    event.preventDefault();
    const typed = String(value || '').trim();
    if (item.kind === 'secret') setValue(''); // 보내기 전에 화면 상태에서 먼저 지운다
    const problem = apiKeyProblem(item.name, typed);
    if (problem) { setNote({ tone: 'error', text: problem }); return; }
    setBusy('save'); setNote(null);
    let saved = false;
    try {
      await apiRequest(session, '/admin-keys/' + item.name, { method: 'PUT', body: { value: typed } });
      saved = true;
      setNote({ tone: 'ok', text: pseudo ? '(가상) 저장한 것처럼 보여 줘요. 실제로는 아무것도 저장하지 않았어요.'
        : item.secret ? '저장했어요. 바로 연결을 확인할게요.' : '저장했어요.' });
      await onChanged();
    } catch (error) { setNote({ tone: 'error', text: error.message }); }
    finally { if (alive.current) setBusy(''); }
    // 비밀 키는 저장하자마자 연결 확인까지 자동으로 한다(따로 [연결 확인]을 누르지 않아도 됨).
    if (saved && item.secret && !pseudo && alive.current) await check();
  }

  async function check() {
    setBusy('check'); setNote(null);
    try {
      const out = await apiRequest(session, '/admin-keys/' + item.name + '/check', { method: 'POST' });
      if (!out.pending) { setNote({ tone: out.ok ? 'ok' : 'error', text: out.message }); await onChanged(); return; }
      // DB에 맡긴 확인: 결과가 상태에 기록될 때까지 잠깐 다시 불러 본다.
      setNote({ tone: 'info', text: '확인하고 있어요… (몇 초 걸려요)' });
      const since = Date.parse(out.requested_at || '') || Date.now() - 5000;
      const started = Date.now();
      while (alive.current && Date.now() - started < POLL_LIMIT_MS) {
        await sleep(POLL_MS);
        const next = await onChanged();
        const latest = next?.keys?.find(entry => entry.name === item.name);
        if (latest?.last_check_at && Date.parse(latest.last_check_at) >= since - 1000) {
          setNote(latest.last_check_ok ? { tone: 'ok', text: '연결됐어요.' } : { tone: 'error', text: latest.last_error || '확인에 실패했어요. 키를 다시 확인해 주세요.' });
          return;
        }
      }
      if (alive.current) setNote({ tone: 'info', text: '확인 결과가 아직 오지 않았어요. 잠시 뒤 화면을 새로 고쳐 보세요.' });
    } catch (error) { setNote({ tone: 'error', text: error.message }); }
    finally { if (alive.current) setBusy(''); }
  }

  async function clear() {
    const after = item.kind === 'secret' ? `지우면 ${item.usedFor.join(', ')}이(가) 서버 환경변수 키로 돌아가거나 멈춰요. 되돌리려면 키를 다시 붙여 넣어야 해요.` : '지우면 기본값으로 돌아가요.';
    if (!window.confirm(`${item.label}을(를) 지울까요?\n${after}`)) return;
    setBusy('clear'); setNote(null);
    try { await apiRequest(session, '/admin-keys/' + item.name, { method: 'DELETE' }); setNote({ tone: 'ok', text: '지웠어요.' }); await onChanged(); }
    catch (error) { setNote({ tone: 'error', text: error.message }); }
    finally { if (alive.current) setBusy(''); }
  }

  const blocked = checkBlockedReason(item, row, rows);
  const checkFailed = !!row?.last_check_at && !row.last_check_ok;
  const inputId = 'key-' + item.name;
  const unchanged = item.kind !== 'secret' && set && value === row?.display;
  const saveLabel = item.kind === 'repo' ? '저장소 저장' : item.kind === 'model' ? '모델 저장' : '저장';

  let control = null;
  if (open && item.kind === 'model') {
    const options = CLAUDE_MODELS.some(model => model.id === value) ? CLAUDE_MODELS : [...CLAUDE_MODELS, { id: value, label: value + ' (직접 넣은 값)' }];
    control = <form className="key-form" onSubmit={save}>
      <label className="sr-only" htmlFor={inputId}>{item.label}</label>
      <select id={inputId} value={value} onChange={event => setValue(event.target.value)}>{options.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}</select>
      <button className="primary" disabled={!!busy || unchanged}>{busy === 'save' ? '저장 중…' : saveLabel}</button>
    </form>;
  } else if (open) {
    control = <form className="key-form" onSubmit={save} autoComplete="off">
      <label className="sr-only" htmlFor={inputId}>{item.label}</label>
      <input id={inputId} name={'apfs-key-' + item.name} type="text" className={item.secret ? 'key-masked' : undefined} autoComplete="off" data-form-type="other"
        spellCheck={false} autoCapitalize="off" autoCorrect="off" data-1p-ignore data-lpignore="true" placeholder={item.placeholder} value={value} onChange={event => setValue(event.target.value)} />
      <button className="primary" disabled={!String(value || '').trim() || !!busy || unchanged}>{busy === 'save' ? '저장 중…' : saveLabel}</button>
      {item.kind === 'secret' && (set || fromEnv) && <button type="button" className="ghost-button" onClick={() => { setValue(''); setOpen(false); }}>취소</button>}
    </form>;
  }
  const model = item.kind === 'model' ? CLAUDE_MODELS.find(entry => entry.id === value) : null;

  return <li className={`key-row${checkFailed ? ' key-row-fail' : ''}`}>
    <div className="key-head">
      <b>{item.label}</b>
      <span className={`key-badge${item.required ? ' need' : ''}`}>{item.required ? '필수' : '선택'}</span>
      <StatusPill item={item} row={row} /><CheckPill row={row} />
    </div>
    <p className="small">{item.purpose}</p>
    {set && <p className="small muted key-meta">
      {item.secret && row.last4 ? `끝 4자리 ${row.last4} · ` : ''}저장: {row.set_by_name || '관리자'} · {when(row.set_at)}
      {' · '}마지막 확인: {row.last_check_at ? `${row.last_check_ok ? '성공' : '실패'} (${when(row.last_check_at)})` : '아직 안 함'}
      {row.last_used_at ? ` · 마지막 사용 ${when(row.last_used_at)}` : ''}
    </p>}
    {fromEnv && !set && <p className="small muted key-meta">서버에 이미 넣어 둔 키를 쓰고 있어요. 그대로 두면 돼요. 다른 키로 바꾸고 싶을 때만 [여기서 바꾸기]를 눌러요.</p>}
    {item.name === 'openai_api_key' && set && !data?.site_reads_db && !data?.pseudo && <p className="small muted key-meta">
      {row?.env_set ? 'AI 분석·PDF 읽기는 지금 서버 환경변수 키로 돌아가요. 여기 저장한 키는 연결 확인에 쓰여요.' : 'AI 분석·PDF 읽기는 아직 서버 환경변수 키로만 돌아가요. 여기 저장한 키는 연결 확인에 쓰여요.'}
    </p>}
    {model && <p className="small muted">{model.note}</p>}
    {checkFailed && row?.last_error && <p className="err-text small">마지막 확인 실패({when(row.last_check_at)}): {row.last_error}</p>}
    <HowTo item={item} />
    {control}
    <div className="key-actions">
      {item.kind === 'secret' && !open && <button type="button" className="ghost-button" onClick={() => { setOpen(true); setNote(null); }} disabled={!!busy}>{set ? '새 키로 바꾸기' : '여기서 바꾸기'}</button>}
      <span title={blocked || ''}><button type="button" className="ghost-button" onClick={check} disabled={!!busy || !!blocked}>{busy === 'check' ? '확인 중…' : '연결 확인'}</button></span>
      {blocked && <span className="small muted">{blocked}</span>}
      {set && <button type="button" className="ghost-button danger" onClick={clear} disabled={!!busy}>{busy === 'clear' ? '지우는 중…' : item.kind === 'secret' ? '지우기' : '기본값으로'}</button>}
    </div>
    {note && <p className={`alert ${note.tone}`} role="status">{note.text}</p>}
  </li>;
}

function SetupSummary({ data }) {
  const { steps, headline } = keySetupSummary(data);
  return <div className="key-summary">
    <ol className="key-steps">{steps.map(step => <li key={step.n} className={`key-step ${step.state}`}>
      <span className="key-step-dot" aria-hidden="true">{step.state === 'done' ? '✓' : step.state === 'fail' ? '!' : step.n}</span>
      <span><b>{step.label}{step.optional ? ' (선택)' : ''}</b><small>{step.state === 'fail' ? '마지막 확인 실패' : step.text}</small></span>
    </li>)}</ol>
    <p className={`key-headline ${headline.tone}`} role="status">{headline.text}</p>
  </div>;
}

export default function ApiKeysPage() {
  const { serviceSession, pseudoMode } = useApp();
  const status = useApiKeyStatus(serviceSession);
  const rows = Object.fromEntries((status.data?.keys || []).map(row => [row.name, row]));
  const items = [];
  let lastStep = 0;
  for (const item of ORDERED) {
    if (item.step !== lastStep) items.push(<li key={'h' + item.step} className="key-group">{STEP_TITLE[item.step]}</li>);
    lastStep = item.step;
    items.push(<KeyRow key={item.name} item={item} row={rows[item.name]} rows={rows} data={status.data} session={serviceSession} onChanged={status.reload} pseudo={!!pseudoMode} />);
  }
  return <AdminShell title="연동 키" subtitle="Claude·GitHub·OpenAI 연결을 여기서 설정해요. 서버(Vercel) 설정은 건드리지 않아도 돼요.">
    <section className="tile">
      {pseudoMode && <p className="alert info">가상 화면이에요. 여기서 넣은 값은 형식만 확인하고 버려요. 실제로 저장하거나 외부로 보내지 않아요.</p>}
      {status.error && <p className="alert error" role="alert">{status.error}</p>}
      {status.data ? <SetupSummary data={status.data} /> : !status.error && <p className="muted">불러오는 중…</p>}
      <p className="small muted key-safe">키는 암호화 저장소에만 들어가고, 저장한 뒤에는 관리자도 다시 볼 수 없어요(끝 4자리만 보여요). 바꾸려면 새 키를 붙여 넣으면 돼요.</p>
      <ul className="key-list">{items}</ul>
      <p className="fine-print">Claude는 수정안만 만들어요. GitHub 토큰이 있으면 초안 PR로 올리고, 병합·배포는 사람이 해요. DB 변경이 필요하면 PR에 마이그레이션 파일로만 넣고, 운영 DB는 자동으로 바꾸지 않아요.</p>
    </section>
    {!!status.data?.events?.length && <section className="tile"><div className="tile-head"><h2>최근 기록</h2></div>
      <ul className="log-list">{status.data.events.map((entry, index) => <li key={index}><b>{LABEL[entry.name] || entry.name} {ACTION[entry.action] || entry.action}</b><span className="muted"> · {entry.actor_name || '—'}{entry.fingerprint ? ` · 지문 ${entry.fingerprint}` : ''}</span><time>{when(entry.created_at)}</time></li>)}</ul>
    </section>}
  </AdminShell>;
}
