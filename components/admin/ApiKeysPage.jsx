'use client';
// 관리자 > 연동 키(API Key). 소유자·관리자만. 저장한 값은 다시 볼 수 없고(마지막 4자리만), 바꾸거나 지우기만 할 수 있다.
// 입력값은 비밀번호 칸에만 잠깐 있고, 보내자마자 화면 상태에서 지운다.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../AppProvider';
import AdminShell from '../shell/AdminShell';
import { apiRequest } from '../../modules/api';
import { formatDateTime } from '../../modules/format';
import { API_KEYS, apiKeyProblem } from '../../modules/apiKeys';

const when = value => formatDateTime(value, '—');
const ACTION = { set: '저장', clear: '지움', check_ok: '연결 확인 성공', check_fail: '연결 확인 실패' };
const LABEL = Object.fromEntries(API_KEYS.map(item => [item.name, item.label]));

export function useApiKeyStatus(session) {
  const [data, setData] = useState(null), [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setData(await apiRequest(session, '/admin-keys')); setError(''); } catch (problem) { setError(problem.message || '불러오지 못했어요.'); }
  }, [session]);
  useEffect(() => { load(); }, [load]);
  return { data, error, reload: load };
}

// 받은 의견 화면 위에 보이는 '긴급 의견 자동 개선' 준비 상태.
export function ClaudeReadinessNote({ session }) {
  const { data } = useApiKeyStatus(session);
  if (!data?.claude) return null;
  const tone = data.claude.mode === 'pr' ? 'ok' : data.claude.mode === 'proposal' ? 'info' : 'error';
  return <p className={`alert ${tone}`} role="status">
    <b>긴급 의견 자동 개선: {data.claude.mode === 'pr' ? '켜짐 · 초안 PR' : data.claude.mode === 'proposal' ? '켜짐 · 수정안만 작성' : '꺼짐'}</b> — {data.claude.text}{' '}
    DB 변경이 필요하면 마이그레이션 파일로만 제안하고, 운영 DB(Supabase)는 자동으로 바꾸지 않아요. <Link className="text-button" href="/admin/keys">연동 키 관리</Link>
  </p>;
}

function KeyRow({ item, row, session, onChanged, pseudo }) {
  const [value, setValue] = useState(''), [busy, setBusy] = useState(''), [note, setNote] = useState(null), [open, setOpen] = useState(false);
  const set = !!row?.is_set;
  async function save(event) {
    event.preventDefault();
    const typed = value;
    setValue(''); // 보내기 전에 화면 상태에서 먼저 지운다
    const problem = apiKeyProblem(item.name, typed);
    if (problem) { setNote({ tone: 'error', text: problem }); return; }
    setBusy('save'); setNote(null);
    try {
      await apiRequest(session, '/admin-keys/' + item.name, { method: 'PUT', body: { value: typed.trim() } });
      setOpen(false);
      setNote({ tone: 'ok', text: pseudo ? '(가상) 저장한 것처럼 보여 줘요. 실제로는 아무것도 저장하지 않았어요.' : '저장했어요. 이 값은 다시 볼 수 없어요. 아래 ‘연결 확인’으로 동작을 확인해 보세요.' });
      await onChanged();
    } catch (error) { setNote({ tone: 'error', text: error.message }); }
    finally { setBusy(''); }
  }
  async function check() {
    setBusy('check'); setNote(null);
    try { const out = await apiRequest(session, '/admin-keys/' + item.name + '/check', { method: 'POST' }); setNote({ tone: out.ok ? 'ok' : 'error', text: out.message }); await onChanged(); }
    catch (error) { setNote({ tone: 'error', text: error.message }); }
    finally { setBusy(''); }
  }
  async function clear() {
    if (!window.confirm(`${item.label}을(를) 지울까요?\n지우면 ${item.usedFor.join(', ')}이(가) 서버 환경변수 값으로 돌아가거나 멈춰요. 되돌리려면 키를 다시 붙여 넣어야 해요.`)) return;
    setBusy('clear'); setNote(null);
    try { await apiRequest(session, '/admin-keys/' + item.name, { method: 'DELETE' }); setNote({ tone: 'ok', text: '지웠어요.' }); await onChanged(); }
    catch (error) { setNote({ tone: 'error', text: error.message }); }
    finally { setBusy(''); }
  }
  const chip = set ? <span className="pill green">설정됨 {item.secret ? `••••${row.last4 || ''}` : row.display}</span>
    : row?.source === 'env' ? <span className="pill">서버 환경변수 사용 중</span> : <span className="pill amber">없음</span>;
  return <li className="key-row">
    <div className="key-head"><b>{item.label}</b>{chip}{row?.last_check_at && <span className={`pill ${row.last_check_ok ? 'green' : 'red'}`}>{row.last_check_ok ? '연결 확인됨' : '연결 확인 실패'} · {when(row.last_check_at)}</span>}</div>
    <p className="muted small">{item.help}</p>
    <p className="small">쓰는 곳: {item.usedFor.join(' · ')}</p>
    {set && <p className="small muted">저장: {row.set_by_name || '관리자'} · {when(row.set_at)}{row.last_used_at ? ` · 마지막 사용 ${when(row.last_used_at)}` : ' · 아직 사용 기록 없음'}</p>}
    {row?.last_error && <p className="err-text small">마지막 오류({when(row.last_error_at)}): {row.last_error}</p>}
    {open ? <form className="key-form" onSubmit={save} autoComplete="off">
      <label className="sr-only" htmlFor={'key-' + item.name}>{item.label} 새 값</label>
      <input id={'key-' + item.name} name={'apfs-key-' + item.name} type={item.secret ? 'password' : 'text'} autoComplete={item.secret ? 'new-password' : 'off'}
        spellCheck={false} autoCapitalize="off" autoCorrect="off" data-1p-ignore data-lpignore="true" placeholder={item.placeholder} value={value} onChange={event => setValue(event.target.value)} />
      <button className="primary" disabled={!value || !!busy}>{busy === 'save' ? '저장 중…' : '저장'}</button>
      <button type="button" className="ghost-button" onClick={() => { setValue(''); setOpen(false); }}>취소</button>
    </form> : <div className="key-actions">
      <button type="button" className="ghost-button" onClick={() => { setOpen(true); setNote(null); }} disabled={!!busy}>{set ? '새 키로 바꾸기' : '새 키 입력'}</button>
      <button type="button" className="ghost-button" onClick={check} disabled={!!busy || (!set && row?.source !== 'env')}>{busy === 'check' ? '확인 중…' : '연결 확인'}</button>
      {set && <button type="button" className="ghost-button danger" onClick={clear} disabled={!!busy}>{busy === 'clear' ? '지우는 중…' : '지우기'}</button>}
    </div>}
    {note && <p className={`alert ${note.tone === 'ok' ? 'ok' : 'error'}`} role="status">{note.text}</p>}
  </li>;
}

export default function ApiKeysPage() {
  const { serviceSession, pseudoMode } = useApp();
  const status = useApiKeyStatus(serviceSession);
  const rows = Object.fromEntries((status.data?.keys || []).map(row => [row.name, row]));
  return <AdminShell title="연동 키 (API Key)" subtitle="Claude·GitHub·OpenAI 연결 키를 여기서 넣어요. Vercel 환경변수를 고치지 않아도 돼요.">
    <section className="tile">
      {pseudoMode && <p className="alert info">가상 화면이에요. 여기서 넣은 값은 형식만 확인하고 버려요. 실제로 저장하거나 외부로 보내지 않아요.</p>}
      <p className="alert info" role="note">
        <b>안전하게 보관해요.</b> 키는 암호화된 저장소(Supabase Vault)에만 들어가고, 저장한 뒤에는 관리자도 다시 볼 수 없어요(끝 4자리만 보여요). 바꾸려면 새 키를 붙여 넣으면 돼요.
        키는 사이트 서버만 꺼내 쓰고, 브라우저·주소·기록에는 남지 않아요. 소유자·관리자만 이 화면을 볼 수 있어요.
      </p>
      {status.error && <p className="alert error" role="alert">{status.error}</p>}
      {status.data?.claude && <p className={`alert ${status.data.claude.ready ? 'ok' : 'error'}`} role="status"><b>긴급 의견 자동 개선</b> — {status.data.claude.text}</p>}
      {status.data && !status.data.job_secret_ok && !status.data.pseudo && <p className="alert error" role="alert">
        서버 연결 비밀값이 아직 맞지 않아 서버가 저장된 키를 꺼낼 수 없어요. 처음 한 번만 Vercel 환경변수 <code>FEEDBACK_JOB_SECRET</code>에 DB 비밀값(Supabase SQL 편집기: <code>select value from private.app_secrets where name = 'feedback_claude';</code>)을 넣고 다시 배포해 주세요. 그 뒤로는 모든 키를 이 화면에서 관리해요.
      </p>}
      <ul className="key-list">{API_KEYS.map(item => <KeyRow key={item.name} item={item} row={rows[item.name]} session={serviceSession} onChanged={status.reload} pseudo={!!pseudoMode} />)}</ul>
      <p className="fine-print">Claude는 수정안만 만들어요. GitHub 키가 있으면 초안 PR로 올리고, 병합·배포는 사람이 해요. DB(Supabase) 변경이 필요하면 PR에 마이그레이션 파일로만 넣고, 운영 DB는 자동으로 바꾸지 않아요. 사람이 검토한 뒤 직접 적용해 주세요.</p>
    </section>
    {!!status.data?.events?.length && <section className="tile"><div className="tile-head"><h2>최근 기록</h2></div>
      <ul className="log-list">{status.data.events.map((entry, index) => <li key={index}><b>{LABEL[entry.name] || entry.name} {ACTION[entry.action] || entry.action}</b><span className="muted"> · {entry.actor_name || '—'}{entry.fingerprint ? ` · 지문 ${entry.fingerprint}` : ''}</span><time>{when(entry.created_at)}</time></li>)}</ul>
    </section>}
  </AdminShell>;
}
