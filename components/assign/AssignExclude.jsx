'use client';
// '미배정에서 빼기'(관리자): IR 직행·배정 불필요 등인데 미배정으로 남은 경영체를 직접 뺀다. 빼기 전에 항상 확인한다.
import { useState } from 'react';
import { apiRequest } from '../../modules/api';
import { EXCLUDE_REASONS, exclusionInput } from '../../modules/assignExclusion';
import { awaitingConsultant, isAssignExcluded } from '../../modules/phoneConsult';
import { formatDate } from '../../modules/format';

export function AssignExcludeDialog({ company, busy, onConfirm, onClose }) {
  const [reason, setReason] = useState(company?.ir_direct || company?.status === 'IR 직행' ? 'IR 직행' : ''), [memo, setMemo] = useState(''), [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    const checked = exclusionInput({ reason, memo });
    if (checked.error) { setError(checked.error); return; }
    if (!window.confirm(`${company.business_name}을(를) 미배정 목록에서 뺄까요?\n이유: ${checked.reason}${checked.irDirect ? '\n(IR 직행으로도 표시해요)' : ''}\n\n'빠진 경영체'에서 언제든 다시 넣을 수 있어요.`)) return;
    const ok = await onConfirm({ reason, memo });
    if (ok !== false) onClose();
  }
  return <div className="modal-backdrop"><form className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="ax-title" onSubmit={submit} onKeyDown={event => { if (event.key === 'Escape' && !busy) onClose(); }}>
    <div className="section-head"><div><h2 id="ax-title">미배정에서 빼기</h2><p>{company.business_name} · 배정이 필요 없는 곳만 빼 주세요.</p></div><button type="button" className="icon-button" aria-label="닫기" disabled={busy} onClick={onClose}>×</button></div>
    <fieldset className="ax-reasons"><legend>이유</legend>{EXCLUDE_REASONS.map(item => <label key={item} className="check-row"><input type="radio" name="ax-reason" checked={reason === item} onChange={() => { setReason(item); setError(''); }} />{item}{item === 'IR 직행' && <small className="muted"> (IR 직행으로도 표시)</small>}</label>)}</fieldset>
    <label>메모{reason === '기타' ? ' (필수)' : ' (선택)'}<input maxLength={150} value={memo} onChange={event => setMemo(event.target.value)} placeholder="예: 중복 등록, 다른 연도 기록" /></label>
    {error && <p className="form-message" role="alert">{error}</p>}
    <div className="modal-actions"><button type="button" disabled={busy} onClick={onClose}>취소</button><button className="primary" disabled={busy || !reason}>{busy ? '처리 중…' : '빼기'}</button></div>
  </form></div>;
}

export const exclusionText = company => (isAssignExcluded(company) ? `미배정에서 뺌 · ${company.assign_excluded_reason || ''}${company.assign_excluded_at ? ` · ${formatDate(company.assign_excluded_at)}` : ''}` : '');

/** 기업 상세의 담당 컨설턴트 칸 아래: 미배정이면 '미배정에서 빼기', 뺀 곳이면 이유와 '다시 넣기' */
export function AssignExclusionControl({ company, session, onChanged, onToast }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  if (!company || company.consultant_id || company.status === '포기') return null;
  async function run(body) {
    setBusy(true);
    try {
      await apiRequest(session, `/companies/${company.id}/assign-exclusion`, body ? { method: 'POST', body } : { method: 'DELETE' });
      onToast?.(body ? `${company.business_name}을(를) 미배정에서 뺐어요.` : `${company.business_name}을(를) 미배정 목록에 다시 넣었어요.`);
      await onChanged?.();
      return true;
    } catch (error) { window.alert(error.message || '처리하지 못했어요.'); return false; }
    finally { setBusy(false); }
  }
  if (isAssignExcluded(company)) return <p className="fine-print">{exclusionText(company)} <button type="button" className="text-button" disabled={busy} onClick={() => { if (window.confirm(`${company.business_name}을(를) 미배정 목록에 다시 넣을까요?`)) run(null); }}>다시 넣기</button></p>;
  if (!awaitingConsultant(company)) return null;
  return <>
    <p className="fine-print">배정이 필요 없는 곳인가요? <button type="button" className="text-button" disabled={busy} onClick={() => setOpen(true)}>미배정에서 빼기…</button></p>
    {open && <AssignExcludeDialog company={company} busy={busy} onConfirm={run} onClose={() => setOpen(false)} />}
  </>;
}
