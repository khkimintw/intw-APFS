'use client';
// 안내 메일 쓰기 창의 '참조(CC) — 관리자' 줄. 관리자 칩(이름·이메일) + 나 / 모두 / 비우기 + 추가 주소(최대 5개) + '참조 대신 요약 1통' 선택.
// 고른 값은 회차 설정(cc_admins · cc_extra · cc_summary)으로 저장되어 다음 보내기·자동 발송·새 회차가 이어받는다. 규칙: modules/outreachCc.js
import { useState } from 'react';
import { validCcEmail, ccSummaryOn, ccNotice, CC_MAX_EXTRA, CC_MAX_TOTAL, CC_SUMMARY_THRESHOLD } from '../../modules/outreachCc';

export default function CcPicker({ admins, ids, extra, mode, ownEmail, recipients, pseudo, allowed, disabled, onChange }) {
  const [input, setInput] = useState(''), [problem, setProblem] = useState('');
  const list = admins || [];
  const total = ids.length + extra.length;
  const summary = ccSummaryOn(mode, recipients);
  const set = patch => { setProblem(''); onChange({ cc_admins: ids, cc_extra: extra, cc_summary: mode, ...patch }); };
  const toggle = id => set({ cc_admins: ids.includes(id) ? ids.filter(item => item !== id) : total >= CC_MAX_TOTAL ? ids : [...ids, id] });
  const me = list.find(item => item.email === ownEmail);
  function pickMe() {
    if (me) { if (!ids.includes(me.id)) toggle(me.id); return; }
    if (ownEmail && validCcEmail(ownEmail) && !extra.includes(ownEmail)) addExtra(ownEmail);
  }
  function addExtra(raw) {
    const values = String(raw || '').split(/[,;\s]+/).map(item => item.trim().toLowerCase()).filter(Boolean);
    if (!values.length) return;
    const bad = values.find(item => !validCcEmail(item));
    if (bad) { setProblem(`이메일 주소 모양을 확인해 주세요: ${bad}`); return; }
    const next = [...new Set([...extra, ...values.filter(item => !list.some(admin => admin.email === item))])];
    if (next.length > CC_MAX_EXTRA) { setProblem(`추가 주소는 ${CC_MAX_EXTRA}개까지예요.`); return; }
    if (ids.length + next.length > CC_MAX_TOTAL) { setProblem(`참조는 합쳐 ${CC_MAX_TOTAL}명까지예요.`); return; }
    // 관리자 주소를 적었으면 칩으로 고른다(주소는 서버가 다시 읽음)
    const adminIds = values.map(item => list.find(admin => admin.email === item)?.id).filter(Boolean);
    set({ cc_extra: next, cc_admins: [...new Set([...ids, ...adminIds])] });
    setInput('');
  }
  const people = list.filter(item => ids.includes(item.id)).map(item => item.email).concat(extra);
  const simulated = pseudo ? people.filter(email => !allowed(email)) : [];
  return <div className="ob-cc" aria-label="참조(CC) 관리자">
    <div className="ob-row ob-between"><h3>참조(CC) — 관리자 <small>{total ? `${total}명` : '없음'}</small></h3>
      <span><button type="button" className="text-button" disabled={disabled} onClick={pickMe}>나</button><button type="button" className="text-button" disabled={disabled || !list.length} onClick={() => set({ cc_admins: list.slice(0, Math.max(0, CC_MAX_TOTAL - extra.length)).map(item => item.id) })}>모두</button><button type="button" className="text-button" disabled={disabled || !total} onClick={() => set({ cc_admins: [], cc_extra: [] })}>비우기</button></span></div>
    {list.length ? <div className="ob-cc-chips">{list.map(item => <button type="button" key={item.id} disabled={disabled} aria-pressed={ids.includes(item.id)} className={'ob-cc-chip' + (ids.includes(item.id) ? ' on' : '')} title={item.email} onClick={() => toggle(item.id)}>{ids.includes(item.id) ? '✓ ' : ''}{item.name}<small>{item.email}</small></button>)}</div>
      : <p className="fine-print">{admins ? '이메일이 등록된 관리자 계정이 없어요. 아래에 주소를 직접 넣을 수 있어요.' : '관리자 목록을 불러오는 중…'}</p>}
    {extra.length > 0 && <div className="ob-cc-chips">{extra.map(email => <span key={email} className="ob-cc-chip on extra">{email}<button type="button" aria-label={`${email} 빼기`} disabled={disabled} onClick={() => set({ cc_extra: extra.filter(item => item !== email) })}>×</button></span>)}</div>}
    <div className="ob-row"><input type="email" aria-label="추가 참조 주소" placeholder={`추가 주소 (최대 ${CC_MAX_EXTRA}개, 쉼표로 여러 개)`} value={input} disabled={disabled || extra.length >= CC_MAX_EXTRA} onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addExtra(input); } }} /><button type="button" className="ghost-button" disabled={disabled || !input.trim()} onClick={() => addExtra(input)}>추가</button></div>
    {extra.length > 0 && <p className="fine-print">추가 주소는 이 회차에서 보내는 메일을 모두 받아요(자동 발송 포함).</p>}
    {problem && <p className="field-error" role="alert">{problem}</p>}
    {total > 0 && <>
      <label className="ob-check"><input type="checkbox" checked={summary} disabled={disabled} onChange={event => set({ cc_summary: event.target.checked ? 'on' : 'off' })} />참조 대신 요약 1통만 받기 {mode === 'auto' ? <small>(자동: 받는 분 {CC_SUMMARY_THRESHOLD}명 넘으면 켜짐)</small> : <button type="button" className="text-button" disabled={disabled} onClick={() => set({ cc_summary: 'auto' })}>자동으로</button>}</label>
      <p className={summary || recipients <= 1 ? 'fine-print' : 'fine-print ob-cc-warn'} role="status">{ccNotice({ adminCount: ids.length, extraCount: extra.length, recipients, summary })}</p>
      {pseudo && simulated.length > 0 && <p className="fine-print">가상 화면: 테스트 주소가 아닌 참조 {simulated.length}명({simulated.join(', ')})은 실제로 받지 않고 가상 처리돼요.</p>}
    </>}
  </div>;
}
