'use client';
import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../modules/api';
import { EXPERTISE_MAX, FIELD_LABELS, normalizeExpertise, profileFieldsPayload } from '../../modules/people';
import Icon from '../Icons';

const FIELDS = ['display_name', 'title', 'department', 'phone', 'region', 'bio', 'expertise'];
const toDraft = person => ({ display_name: person.display_name || '', title: person.title || '', department: person.department || '', phone: person.phone || '', region: person.region || '', bio: person.bio || '', expertise: person.expertise || [] });

// 내 프로필·구성원 프로필 공용 입력 폼. 바꾼 칸만 보낸다. 공개 범위 때문에 보이지 않는 칸은 잠가 둔다.
export default function ProfileForm({ person, session, isSelf, onSaved, departments = [] }) {
  const [draft, setDraft] = useState(() => toDraft(person)), [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(null);
  useEffect(() => { setDraft(toDraft(person)); }, [person.id, person.display_name, person.title, person.department, person.phone, person.region, person.bio, (person.expertise || []).join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const masked = person.masked || [];
  const original = useMemo(() => toDraft(person), [person]);
  const dirty = FIELDS.filter(key => JSON.stringify(draft[key]) !== JSON.stringify(original[key]) && !masked.includes(key));
  const set = (key, value) => { setDraft(current => ({ ...current, [key]: value })); setMessage(null); };
  function addTag(raw = tag) {
    const next = normalizeExpertise([...draft.expertise, ...normalizeExpertise(raw)]);
    if (next.length > EXPERTISE_MAX) { setMessage({ tone: 'error', text: `전문분야는 ${EXPERTISE_MAX}개까지 넣을 수 있어요.` }); return; }
    set('expertise', next); setTag('');
  }
  async function save(event) {
    event.preventDefault();
    if (!dirty.length || busy) return;
    const body = Object.fromEntries(dirty.map(key => [key, draft[key]]));
    const checked = profileFieldsPayload(body);
    if (checked.error) { setMessage({ tone: 'error', text: checked.error }); return; }
    setBusy(true); setMessage(null);
    try {
      const result = await apiRequest(session, isSelf ? '/me' : '/people/' + person.id, { method: 'PATCH', body: checked.payload });
      setMessage({ tone: 'ok', text: '저장했습니다.' });
      onSaved?.(checked.payload, result);
    } catch (error) { setMessage({ tone: 'error', text: error?.message || '저장하지 못했어요. 잠시 후 다시 시도해 주세요.' }); }
    finally { setBusy(false); }
  }
  const lock = key => masked.includes(key);
  const field = (key, input) => <label className={`field${lock(key) ? ' locked' : ''}`}><span>{FIELD_LABELS[key]}{lock(key) && <em title="공개 범위 설정 때문에 이 칸은 볼 수도 고칠 수도 없어요."><Icon name="lock" size={13} /> 비공개</em>}</span>{input}</label>;
  return <form className="profile-form" onSubmit={save}>
    <div className="form-grid">
      {field('display_name', <input value={draft.display_name} maxLength={100} onChange={e => set('display_name', e.target.value)} required />)}
      {field('title', <input value={draft.title} maxLength={60} placeholder="예: 수석 컨설턴트" onChange={e => set('title', e.target.value)} />)}
      {field('department', <><input list="dept-list" value={draft.department} maxLength={60} placeholder="예: 컨설팅 1팀" onChange={e => set('department', e.target.value)} /><datalist id="dept-list">{departments.map(name => <option key={name} value={name} />)}</datalist></>)}
      {field('phone', <input value={lock('phone') ? '' : draft.phone} disabled={lock('phone')} maxLength={40} inputMode="tel" placeholder={lock('phone') ? '볼 수 없음' : '010-0000-0000'} onChange={e => set('phone', e.target.value)} />)}
      {field('region', <input value={lock('region') ? '' : draft.region} disabled={lock('region')} maxLength={40} placeholder="예: 충청, 서울" onChange={e => set('region', e.target.value)} />)}
      <label className="field"><span>로그인 이메일</span><input value={person.email || (isSelf ? session?.user?.email || '' : '') || ''} disabled readOnly placeholder="—" /><small>로그인에 쓰는 주소라 여기서는 바꿀 수 없어요.</small></label>
    </div>
    {field('bio', <><textarea rows={4} value={lock('bio') ? '' : draft.bio} disabled={lock('bio')} maxLength={600} placeholder="하는 일, 잘하는 일을 짧게 적어 주세요." onChange={e => set('bio', e.target.value)} /><small>{(draft.bio || '').length}/600</small></>)}
    <div className={`field${lock('expertise') ? ' locked' : ''}`}><span>{FIELD_LABELS.expertise}{lock('expertise') && <em><Icon name="lock" size={13} /> 비공개</em>}</span>
      <div className="tag-input">
        {draft.expertise.map(item => <span className="tag" key={item}>{item}{!lock('expertise') && <button type="button" aria-label={`${item} 삭제`} onClick={() => set('expertise', draft.expertise.filter(x => x !== item))}><Icon name="close" size={12} /></button>}</span>)}
        {!lock('expertise') && <input value={tag} placeholder={draft.expertise.length ? '' : '입력 후 Enter 또는 쉼표'} onChange={e => { if (/[,，]$/.test(e.target.value)) addTag(e.target.value); else setTag(e.target.value); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (tag.trim()) addTag(); } else if (e.key === 'Backspace' && !tag && draft.expertise.length) set('expertise', draft.expertise.slice(0, -1)); }} onBlur={() => tag.trim() && addTag()} aria-label="전문분야 추가" />}
      </div><small>{draft.expertise.length}/{EXPERTISE_MAX}개</small></div>
    <div className="form-actions">
      {message && <span role="status" className={message.tone === 'error' ? 'err-text' : 'ok-text'}>{message.text}</span>}
      <button type="button" className="ghost-button" disabled={busy || !dirty.length} onClick={() => { setDraft(original); setMessage(null); }}>되돌리기</button>
      <button type="submit" className="primary" disabled={busy || !dirty.length}>{busy ? '저장 중…' : '저장'}</button>
    </div>
  </form>;
}
