'use client';
import { useState } from 'react';
import { PROVINCE_NAMES, REGION_SHORTCUTS, GROUPS, norm } from '../../modules/consultantRecommend';

// 자동 배정에 쓰는 지역·전문분야·정원 편집. 팀 화면(팀장·관리자)과 관리자 명단에서 같이 쓴다.
// 지역: 시·도 칩 + 묶음 바로가기, 전문분야: 칩 + 경영체 업종에서 뽑은 제안 + 직접 입력, 정원: 숫자.
export function FitSummary({ consultant }) {
  const region = consultant.region || [], expertise = consultant.expertise || [];
  return <span className="fit-summary" title="자동 배정에 쓰는 지역 · 전문분야 · 정원">
    {region.length ? region.slice(0, 3).join('·') + (region.length > 3 ? ` 외 ${region.length - 3}` : '') : '지역 미정'}
    {' · '}{expertise.length ? expertise.slice(0, 2).join('·') + (expertise.length > 2 ? ` 외 ${expertise.length - 2}` : '') : '분야 미정'}
    {' · 정원 '}{consultant.capacity || 10}
  </span>;
}

export default function ConsultantFitEditor({ consultant, suggestions = [], onSave, onClose }) {
  const [region, setRegion] = useState(() => [...new Set(consultant.region || [])]);
  const [expertise, setExpertise] = useState(() => [...new Set(consultant.expertise || [])]);
  const [capacity, setCapacity] = useState(String(consultant.capacity || 10));
  const [draft, setDraft] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const toggle = (list, set, value) => set(list.includes(value) ? list.filter(item => item !== value) : [...list, value]);
  const shortcut = name => { const all = GROUPS[name] || []; const on = all.every(item => region.includes(item)); setRegion(on ? region.filter(item => !all.includes(item)) : [...new Set([...region, ...all])]); };
  const addTag = value => { const tag = String(value || '').trim().slice(0, 30); if (!tag || expertise.some(item => norm(item) === norm(tag))) return; if (expertise.length >= 20) { setError('전문분야는 20개까지 넣을 수 있어요.'); return; } setExpertise([...expertise, tag]); setDraft(''); };
  const freeRegions = region.filter(item => !PROVINCE_NAMES.includes(item));
  async function save(event) {
    event.preventDefault(); setError('');
    const n = Number(capacity);
    if (!Number.isInteger(n) || n < 1 || n > 200) { setError('정원은 1~200 사이의 숫자로 넣어 주세요.'); return; }
    setBusy(true);
    try { await onSave({ region, expertise, capacity: n }); onClose(); } catch (problem) { setError(problem.message); } finally { setBusy(false); }
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <form className="edit-modal fit-editor" role="dialog" aria-modal="true" aria-labelledby="fit-title" onSubmit={save}>
      <h2 id="fit-title">{consultant.name} · 지역·전문분야</h2>
      <p className="muted">자동 배정이 이 값을 봐요. 경영체 주소의 시·도가 지역에 있으면, 업종(테마·대구분·소구분)에 전문분야 글자가 있으면 우선 추천해요.</p>
      <fieldset className="fit-group"><legend>지역</legend>
        <div className="fit-chips">{REGION_SHORTCUTS.map(name => <button type="button" key={name} className="chip" aria-pressed={(GROUPS[name] || []).every(item => region.includes(item))} onClick={() => shortcut(name)}>{name}</button>)}</div>
        <div className="fit-chips">{PROVINCE_NAMES.map(name => <button type="button" key={name} className="chip" aria-pressed={region.includes(name)} onClick={() => toggle(region, setRegion, name)}>{name}</button>)}
          {freeRegions.map(name => <button type="button" key={name} className="chip" aria-pressed="true" title="눌러서 빼기" onClick={() => toggle(region, setRegion, name)}>{name}</button>)}</div>
      </fieldset>
      <fieldset className="fit-group"><legend>전문분야</legend>
        <div className="fit-chips">{expertise.map(tag => <button type="button" key={tag} className="chip" aria-pressed="true" title="눌러서 빼기" onClick={() => setExpertise(expertise.filter(item => item !== tag))}>{tag} ×</button>)}
          {!expertise.length && <span className="fine-print">아직 없어요. 아래에서 고르거나 적어 주세요.</span>}</div>
        <div className="fit-add"><input value={draft} maxLength={30} placeholder="예: 스마트농업, 축산" aria-label="전문분야 직접 입력" onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); addTag(draft); } }} />
          <button type="button" className="ghost-button" onClick={() => addTag(draft)} disabled={!draft.trim()}>추가</button></div>
        {suggestions.length > 0 && <div className="fit-chips fit-suggest"><small>경영체 업종에서</small>{suggestions.filter(tag => !expertise.some(item => norm(item) === norm(tag))).slice(0, 18).map(tag => <button type="button" key={tag} className="chip" onClick={() => addTag(tag)}>+ {tag}</button>)}</div>}
      </fieldset>
      <label className="fit-capacity">정원(최대 담당 경영체 수)<input type="number" min="1" max="200" value={capacity} onChange={event => setCapacity(event.target.value)} /></label>
      {error && <p className="alert error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" onClick={onClose} disabled={busy}>닫기</button><button className="primary" disabled={busy}>{busy ? '저장 중…' : '저장'}</button></div>
    </form>
  </div>;
}
