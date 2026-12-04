'use client';
import { useState } from 'react';
import { DEFAULT_CAPACITY } from '../../modules/consultants';

// 컨설턴트 추가·수정 칸. 처음엔 이름만 받고, "자세히"를 누르면 나머지 칸이 나온다. 수정할 때는 처음부터 모두 보인다.
export default function ConsultantForm({ initial = null, onSubmit, onCancel, submitLabel = '추가', teams = [] }) {
  const [open, setOpen] = useState(!!initial);
  const [form, setForm] = useState(() => ({
    name: initial?.name || '', team: initial?.team || '', email: initial?.email || '', phone: initial?.phone || '',
    region: (initial?.region || []).join(', '), expertise: (initial?.expertise || []).join(', '),
    capacity: String(initial?.capacity || DEFAULT_CAPACITY), memo: initial?.memo || '',
  }));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const set = key => event => setForm(current => ({ ...current, [key]: event.target.value }));
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (!form.name.trim()) { setError('이름을 입력해 주세요.'); return; }
    setBusy(true); setError('');
    try {
      await onSubmit({
        name: form.name, team: form.team, email: form.email, phone: form.phone, region: form.region, expertise: form.expertise,
        capacity: form.capacity, memo: form.memo,
      });
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  return <form className="roster-form" onSubmit={submit} aria-label={initial ? '컨설턴트 수정' : '컨설턴트 추가'}>
    <label>이름<input autoFocus value={form.name} onChange={set('name')} maxLength={60} placeholder="예: 김하늘" required /></label>
    {open && <>
      <label>팀<input value={form.team} onChange={set('team')} maxLength={40} list="roster-teams" placeholder="예: 컨설팅 1팀" /></label>
      <datalist id="roster-teams">{teams.map(team => <option key={team} value={team} />)}</datalist>
      <label>이메일<input type="email" value={form.email} onChange={set('email')} maxLength={240} placeholder="로그인 이메일과 같으면 자동 연결" /></label>
      <label>연락처<input value={form.phone} onChange={set('phone')} maxLength={40} /></label>
      <label>담당 지역<input value={form.region} onChange={set('region')} placeholder="경기, 충남, 수도권" /></label>
      <label>전문분야<input value={form.expertise} onChange={set('expertise')} placeholder="스마트농업, 축산" /></label>
      <label>정원 (최대 담당 수)<input type="number" min="1" max="200" value={form.capacity} onChange={set('capacity')} /></label>
      <label>메모<input value={form.memo} onChange={set('memo')} maxLength={500} /></label>
    </>}
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className="roster-form-actions">
      {!initial && !open && <button type="button" className="text-button" onClick={() => setOpen(true)}>자세히</button>}
      <button type="button" onClick={onCancel}>취소</button>
      <button type="submit" className="primary" disabled={busy}>{busy ? '저장 중…' : submitLabel}</button>
    </div>
  </form>;
}
