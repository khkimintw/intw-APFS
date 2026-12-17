'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PersonName } from './people/PersonName';
import { apiRequest } from '../modules/api';
import { formatDateTime } from '../modules/format';
import SessionPlanner from './SessionPlanner';
import { STARTUP_STAGES, autoStartupStage, categoryOptions, suggestCategory } from '../modules/companyClass';
import { PHONE_FIELDS, PHONE_FIELD_LABEL, blankFieldKeys, filledFieldKeys, isBlankValue, isMaskedValue, phoneChanges, phoneConsultState, phoneDraft } from '../modules/phoneConsult';

// 유선상담: 전화하면서 빈칸을 채우고, 완료 표시와 통화 이력을 남긴다(관리자 전용).
// '경영체에서 컨설턴트 구함'도 여기서 체크한다(배정·일정·컨설턴트 정산에서 빠지고 KPI에는 1건으로 센다).
export default function PhoneConsultPanel({ company, companies = [], session, onChanged, onToast }) {
  const [draft, setDraft] = useState(() => phoneDraft(company));
  const [self, setSelf] = useState(() => ({ on: company.self_consultant === true, note: company.self_consultant_note || '' }));
  const [memo, setMemo] = useState('');
  const [logs, setLogs] = useState(null), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const state = phoneConsultState(company);
  const blanks = useMemo(() => new Set(blankFieldKeys(company)), [company]);
  const cats = useMemo(() => categoryOptions(companies), [companies]);
  const suggestion = useMemo(() => suggestCategory({ ...company, business_summary: draft.business_summary || company.business_summary }), [company, draft.business_summary]);
  const autoStage = autoStartupStage(company.founded_year);
  const [showAll, setShowAll] = useState(true); // 처음부터 전체 항목을 보여 준다(빈칸은 색으로 표시)
  // 저장 뒤 새로 읽어 온 경영체 값으로 입력 칸을 다시 맞춘다(가려진 연락처는 빈 칸으로).
  const resync = useRef(false);
  useEffect(() => {
    if (!resync.current) return;
    resync.current = false;
    setDraft(phoneDraft(company));
    setSelf({ on: company.self_consultant === true, note: company.self_consultant_note || '' });
  }, [company]);

  useEffect(() => {
    let cancelled = false;
    apiRequest(session, `/companies/${company.id}/call-logs`).then(rows => { if (!cancelled) setLogs(rows || []); }).catch(() => { if (!cancelled) setLogs([]); });
    return () => { cancelled = true; };
  }, [session, company.id]);

  function body() {
    const out = phoneChanges(company, draft);
    if (self.on !== (company.self_consultant === true)) out.self_consultant = self.on;
    const note = self.on ? self.note.trim() : '';
    if (note !== (company.self_consultant_note || '')) out.self_consultant_note = note || null;
    return out;
  }
  async function save(mode) {
    if (busy) return;
    setBusy(mode); setError('');
    try {
      const changes = body();
      const filled = filledFieldKeys(company, changes);
      if (Object.keys(changes).length) await apiRequest(session, '/companies/' + company.id, { method: 'PATCH', body: changes });
      if (mode !== 'temp') {
        const saved = await apiRequest(session, `/companies/${company.id}/call-logs`, { method: 'POST', body: { note: memo, filled_fields: filled, mark_done: mode === 'done' } });
        if (saved?.log) setLogs(current => [saved.log, ...(current || [])]);
        setMemo('');
      }
      if (mode === 'temp' && typeof window !== 'undefined') window.alert('저장했어요. 바뀐 내용이 DB에 들어갔어요.');
      onToast?.(mode === 'temp' ? '입력한 내용을 저장했어요.' : mode === 'done' ? '유선상담 완료로 체크했어요.' : '유선상담 1회를 더 기록했어요.');
      resync.current = true;
      await onChanged?.();
    } catch (problem) { setError(problem.message || '저장하지 못했습니다.'); }
    finally { setBusy(''); }
  }
  async function removeLog(item, no) {
    if (busy || !window.confirm(`유선상담 ${no}회 기록을 지울까요?${logs?.length === 1 ? ' 마지막 기록이라 완료 체크도 함께 풀려요.' : ''}`)) return;
    setBusy('remove'); setError('');
    try {
      await apiRequest(session, `/companies/${company.id}/call-logs/${item.id}`, { method: 'DELETE' });
      setLogs(current => (current || []).filter(log => log.id !== item.id));
      onToast?.(`유선상담 ${no}회 기록을 지웠어요.`);
      await onChanged?.();
    } catch (problem) { setError(problem.message || '지우지 못했습니다.'); }
    finally { setBusy(''); }
  }
  async function undoDone() {
    if (busy || !window.confirm('유선상담 완료 체크를 취소할까요? 횟수 기록은 그대로 남아요.')) return;
    setBusy('undo'); setError('');
    try { await apiRequest(session, '/companies/' + company.id, { method: 'PATCH', body: { phone_consult_done_at: null } }); await onChanged?.(); }
    catch (problem) { setError(problem.message || '취소하지 못했습니다.'); }
    finally { setBusy(''); }
  }

  const fields = PHONE_FIELDS.filter(item => showAll || blanks.has(item.key) || !isBlankValue(draft[item.key]) && draft[item.key] !== String(company[item.key] ?? ''));
  const dirty = Object.keys(body()).length > 0;
  const doneBy = logs?.find(item => item.marked_done), by = doneBy?.actor_name;
  return <section className="overview-card phone-consult" aria-labelledby="phone-consult-title">
    <header><h2 id="phone-consult-title">유선상담</h2>
      {state.done ? <span className="pill green">완료{state.at ? ' · ' + formatDateTime(state.at) : ' (엑셀 기록)'}{by ? <> · <PersonName type="profile" id={doneBy.actor_id} name={by} /></> : ''}</span> : <span className="pill amber">미진행</span>}
    </header>
    <p className="fine-print">빈칸 {blanks.size}개 · 통화하면서 채우고 저장하세요. 색이 칠해진 칸이 비어 있는 항목이에요. 엑셀에 있던 메모·비고도 여기 바로 보여요.</p>
    <div className="form-grid">
      {fields.map(item => {
        const masked = isMaskedValue(company[item.key]);
        const set = value => setDraft(current => ({ ...current, [item.key]: value }));
        const cls = `${item.wide ? 'span-two ' : ''}${blanks.has(item.key) ? 'phone-blank' : ''}`.trim() || undefined;
        return <label key={item.key} className={cls}>{item.label}{blanks.has(item.key) && <small> · 비어 있음</small>}
          {item.type === 'category-major' ? <><input type="text" list={`cat-major-${company.id}`} maxLength={100} value={draft[item.key]} placeholder="고르거나 직접 입력" onChange={e => set(e.target.value)}/><datalist id={`cat-major-${company.id}`}>{cats.majors.map(value => <option key={value} value={value}/>)}</datalist></>
            : item.type === 'category-minor' ? <><input type="text" list={`cat-minor-${company.id}`} maxLength={100} value={draft[item.key]} placeholder="고르거나 직접 입력" onChange={e => set(e.target.value)}/><datalist id={`cat-minor-${company.id}`}>{cats.minorsOf(draft.category_major).map(value => <option key={value} value={value}/>)}</datalist></>
            : item.type === 'stage' ? <span className="stage-tags" role="group" aria-label="창업 연혁">{STARTUP_STAGES.map(value => {
                const on = (draft[item.key] || autoStage) === value;
                return <button key={value} type="button" aria-pressed={on} className={'stage-tag' + (on ? ' on' : '') + (on && !draft[item.key] ? ' auto' : '')} onClick={() => set(draft[item.key] === value ? '' : value)}>{value}</button>;
              })}<small className="fine-print">{draft[item.key] ? '직접 고름 · 한 번 더 누르면 자동으로' : autoStage ? `설립연도 ${String(company.founded_year).replace(/년\s*$/, '')}년 기준 자동` : '설립연도가 없어 직접 골라 주세요'}</small></span>
            : item.type === 'select' ? <select value={draft[item.key]} onChange={e => set(e.target.value)}><option value="">선택 안 함</option>{draft[item.key] && !(item.options || []).includes(draft[item.key]) && <option value={draft[item.key]}>{draft[item.key]} (엑셀 값)</option>}{(item.options || []).map(value => <option key={value}>{value}</option>)}</select>
            : item.type === 'textarea' ? <textarea rows={item.rows || 3} maxLength={4000} value={draft[item.key]} placeholder={item.placeholder || ''} onChange={e => set(e.target.value)}/>
            : <input type={item.type === 'email' ? 'email' : item.type === 'tel' ? 'tel' : 'text'} inputMode={item.type === 'year' ? 'numeric' : undefined} maxLength={item.key === 'address' ? 500 : 240}
              value={draft[item.key]} placeholder={masked ? `${company[item.key]} (등록됨 · 새로 입력하면 바뀜)` : ''} onChange={e => set(e.target.value)}/>}
        </label>;
      })}
      {suggestion && (suggestion.major !== draft.category_major || suggestion.minor !== draft.category_minor) && <p className="category-suggest span-two">추천 분류: <b>{suggestion.major} › {suggestion.minor}</b> <small>(사업 내용의 ‘{suggestion.words.slice(0, 3).join('·')}’)</small> <button type="button" className="ghost-button small" onClick={() => setDraft(current => ({ ...current, category_major: suggestion.major, category_minor: suggestion.minor }))}>이걸로 넣기</button></p>}
      {!fields.length && <p className="fine-print span-two">빈칸이 없어요.</p>}
      <div className="span-two"><SessionPlanner company={company} session={session} onToast={onToast} onChanged={onChanged}/></div>
      <label className="span-two check-row"><input type="checkbox" checked={self.on} onChange={e => setSelf(current => ({ ...current, on: e.target.checked }))}/> 경영체에서 컨설턴트 구함</label>
      {self.on && <label className="span-two">누구인지 (선택)<input type="text" maxLength={300} value={self.note} onChange={e => setSelf(current => ({ ...current, note: e.target.value }))} placeholder="예: OO컨설팅 홍길동"/></label>}
      {self.on && <p className="fine-print span-two">배정·일정 조율·컨설턴트 정산에서 빠지고, KPI에는 1곳당 맞춤형 컨설팅 1건으로 셉니다.</p>}
    </div>
    <button type="button" className="text-button" onClick={() => setShowAll(value => !value)}>{showAll ? '빈칸만 보기' : '전체 항목 보기'}</button>
    {error && <p className="alert error" role="alert">{error}</p>}
    <div className={'overview-buttons phone-save-bar' + (dirty ? ' dirty' : '')}>
      <span className="save-state">{dirty ? `저장 안 한 변경 ${Object.keys(body()).length}개` : '모두 저장됨'}</span>
      <button type="button" className={dirty ? 'primary' : undefined} disabled={!!busy || !dirty} onClick={() => save('temp')}>{busy === 'temp' ? '저장 중…' : '저장'}</button>
      {state.done ? <button type="button" className="phone-check-more" disabled={!!busy} onClick={() => save('log')}>{busy === 'log' ? '저장 중…' : '+ 유선상담 1회 더'}</button>
        : <button type="button" className="primary phone-check" disabled={!!busy} onClick={() => save('done')}>{busy === 'done' ? '저장 중…' : '☑ 유선상담 완료 체크'}</button>}
      {state.done && !state.legacy && <button type="button" className="text-button" disabled={!!busy} onClick={undoDone}>완료 취소</button>}
    </div>
    {logs === null ? null : logs.length > 0 && <p className="phone-count"><b>유선상담 {logs.length}회</b>{[...logs].reverse().map((item, index) => <span key={item.id} className="phone-count-chip">{index + 1}회 {formatDateTime(item.called_at)} · <PersonName type="profile" id={item.actor_id} name={item.actor_name} fallback="업무 계정" /><button type="button" className="chip-delete" disabled={!!busy} aria-label={`유선상담 ${index + 1}회 기록 삭제`} title="이 기록 삭제" onClick={() => removeLog(item, index + 1)}>×</button></span>)}</p>}
  </section>;
}
