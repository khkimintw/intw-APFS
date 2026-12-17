'use client';
import { useState } from 'react';
import { apiRequest } from '../../modules/api';
import { CONFIRM_WORD, REASON_MAX, RETAIN_YEARS, withdrawBlock, rejoinSummary, canRejoin } from '../../modules/accountWithdraw';
import { formatDate } from '../../modules/format';

const day = value => (value ? formatDate(value) : '—');

// 내 프로필 > 회원 탈퇴. 무엇이 바뀌는지 먼저 알려 주고, 확인 단어를 적어야 탈퇴된다.
export function WithdrawTile({ session, profile, pseudoMode, onWithdrawn }) {
  const [open, setOpen] = useState(false);
  const blocked = withdrawBlock(profile);
  return <section className="tile withdraw-tile">
    <div className="tile-head"><h2>회원 탈퇴</h2></div>
    <p className="sub">탈퇴하면 바로 로그인할 수 없어요. 정보는 {RETAIN_YEARS}년 보관돼서 같은 계정으로 다시 가입하면 그대로 되살아나요.</p>
    {blocked ? <p className="alert info">{blocked}</p> : <button type="button" className="danger-button" onClick={() => setOpen(true)}>회원 탈퇴하기</button>}
    {open && <WithdrawDialog session={session} profile={profile} pseudoMode={pseudoMode} onClose={() => setOpen(false)} onDone={result => { setOpen(false); onWithdrawn?.(result); }} />}
  </section>;
}

function WithdrawDialog({ session, profile, pseudoMode, onClose, onDone }) {
  const [reason, setReason] = useState(''), [word, setWord] = useState(''), [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const until = new Date(); until.setFullYear(until.getFullYear() + RETAIN_YEARS);
  const ready = agree && word.trim() === CONFIRM_WORD && !busy;
  async function submit(event) {
    event.preventDefault(); if (!ready) return;
    setBusy(true); setError('');
    try { onDone(await apiRequest(session, '/me/withdraw', { method: 'POST', body: { confirm: word.trim(), reason } })); }
    catch (problem) { setError(problem.message || '탈퇴하지 못했어요. 잠시 후 다시 시도해 주세요.'); setBusy(false); }
  }
  return <div className="modal-back" role="presentation" onClick={onClose} onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
    <form className="modal withdraw-modal" role="alertdialog" aria-modal="true" aria-labelledby="withdraw-title" onClick={e => e.stopPropagation()} onSubmit={submit}>
      <h2 id="withdraw-title">정말 탈퇴할까요?</h2>
      {pseudoMode && <p className="alert info">가상 미리보기라서 이 브라우저에만 반영돼요.</p>}
      <ul className="withdraw-facts">
        <li><b>로그인이 바로 멈춰요.</b> 업무 화면·알림·자료에 더는 들어올 수 없어요.</li>
        <li><b>정보는 {RETAIN_YEARS}년 보관돼요.</b> {formatDate(until.toISOString())}까지 이름·연락처·소속 등을 보관한 뒤 자동으로 지워요.</li>
        <li><b>다시 가입은 쉬워요.</b> 같은 이메일·Google·아이디로 로그인하면 “이전 정보로 다시 시작”을 누르기만 하면 돼요(관리자 승인 후 사용).</li>
        <li><b>업무 기록은 남아요.</b> 담당 배정, 진단·컨설팅 회차, 보고서, 정산 기록은 사업 기록이라 지우지 않아요. 담당 경영체는 관리자가 다시 배정해요.</li>
      </ul>
      <label className="field">탈퇴 이유 (선택)<textarea rows={2} maxLength={REASON_MAX} value={reason} onChange={e => setReason(e.target.value)} placeholder="예: 사업 참여 종료" /></label>
      <label className="check-line"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} /> 위 내용을 확인했어요.</label>
      <label className="field"><span>확인을 위해 ‘{CONFIRM_WORD}’라고 적어 주세요</span><input value={word} onChange={e => setWord(e.target.value)} autoComplete="off" aria-describedby="withdraw-title" placeholder={CONFIRM_WORD} /></label>
      {error && <p className="alert error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" onClick={onClose} autoFocus>취소</button><button type="submit" className="danger-button" disabled={!ready}>{busy ? '탈퇴 중…' : `${profile.display_name || '내'} 계정 탈퇴`}</button></div>
    </form>
  </div>;
}

// 탈퇴한 계정으로 다시 로그인했을 때: 이전 정보로 다시 시작(승인 대기) 또는 로그아웃.
export function RejoinCard({ session, profile, pseudoMode, onRejoined, onSignOut, onLeavePseudo }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const allowed = canRejoin(profile);
  async function rejoin() {
    setBusy(true); setError('');
    try { const out = await apiRequest(session, '/me/rejoin', { method: 'POST' }); await onRejoined?.(out); }
    catch (problem) { setError(problem.message || '다시 가입하지 못했어요.'); }
    finally { setBusy(false); }
  }
  return <div className="rejoin-card">
    <h1>{allowed ? '이전 정보로 다시 시작할까요?' : '보관 기간이 끝난 계정이에요'}</h1>
    <p className="muted">{day(profile.withdrawn_at)}에 탈퇴한 계정이에요.{allowed ? ` 정보는 ${day(profile.retain_until)}까지 보관돼 있어요.` : ' 이전 정보가 지워져서 새로 가입해야 해요.'}</p>
    {pseudoMode && <p className="alert info">가상 미리보기: 이 브라우저에만 반영돼요.</p>}
    {allowed && <dl className="kv-list rejoin-summary">{rejoinSummary(profile).map(([k, v]) => <div className="kv" key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    {allowed && <p className="fine-print">다시 시작하면 위 정보가 그대로 돌아오고, 관리자가 승인하면 바로 업무 화면을 쓸 수 있어요. 관리자에게 알림이 가요.</p>}
    {error && <p className="alert error" role="alert">{error}</p>}
    <div className="rejoin-actions">
      {allowed && <button type="button" className="primary" disabled={busy} onClick={rejoin}>{busy ? '처리 중…' : '이전 정보로 다시 가입하기'}</button>}
      {onLeavePseudo ? <button type="button" className="ghost-button" onClick={onLeavePseudo}>가상 소유자로 보기</button> : <button type="button" className="ghost-button" onClick={onSignOut}>로그아웃</button>}
    </div>
  </div>;
}
