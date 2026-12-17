'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { STARTUP_STAGES, autoStartupStage, categoryOptions, suggestCategory } from '../modules/companyClass';
import ConsultantSelect from './roster/ConsultantSelect';
import { useContactReveal } from './ContactReveal';
import { companyReportLabel, REPORT_STATUSES } from '../modules/workflow';
import { EDIT_GROUPS, genderOptions, programYearOptions, themeOptions, yearOptions } from '../modules/companyForm';
import { maskPhone } from '../modules/contactReveal';
import { prependCallMemo } from '../modules/format';

// 기업 상세 오른쪽 정보 수정 패널. 유선 상담 중에도 상세 화면을 보면서 고칠 수 있게 모달 대신 옆에 연다.
export default function CompanyEditPanel({ form, setForm, company, companies, consultants, session, busy, statusOptions, onSubmit, onClose, onLookupAddress, onCopyAddress, onFillAddress, onContactsRevealed }) {
  const contacts = useContactReveal(company, session, true);
  const [memo, setMemo] = useState('');
  const firstRef = useRef(null);
  const abandoned = company?.status === '포기';
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }));
  const cats = useMemo(() => categoryOptions(companies || []), [companies]);
  const suggestion = useMemo(() => suggestCategory({ ...company, business_summary: form.business_summary, business_name: form.business_name }), [company, form.business_summary, form.business_name]);
  useEffect(() => { firstRef.current?.focus({ preventScroll: true }); }, []);
  // 목록에는 가린 번호만 온다. '연락처 보기'로 받은 실제 번호를 수정 칸에 채운다.
  useEffect(() => { if (contacts.values) onContactsRevealed?.(contacts.values); }, [contacts.values]); // eslint-disable-line react-hooks/exhaustive-deps
  function addMemo(event) {
    event?.preventDefault?.();
    if (!memo.trim()) return;
    setForm(current => ({ ...current, notes: prependCallMemo(current.notes, memo) }));
    setMemo('');
  }
  const phoneField = (key, label) => contacts.revealed
    ? <label>{label}<input maxLength={80} inputMode="tel" value={form[key] || ''} onChange={event => set(key, event.target.value)}/></label>
    : <label>{label}<input readOnly aria-readonly="true" className="masked-input" value={maskPhone(form[key]) || '번호 없음'} onFocus={event => event.target.select()}/></label>;
  const [basic, contactTitle, progress, notesTitle] = EDIT_GROUPS.map(([, title]) => title);
  return <aside className="edit-panel" role="dialog" aria-modal="false" aria-labelledby="company-edit-panel-title">
    <form onSubmit={onSubmit}>
      <header className="edit-panel-head">
        <div><span className="eyebrow">정보 수정</span><h2 id="company-edit-panel-title">{company?.business_name || form.business_name}</h2></div>
        <button type="button" className="icon-button" aria-label="정보 수정 닫기" disabled={busy} onClick={onClose}>×</button>
      </header>
      <div className="edit-panel-body">
        <fieldset className="edit-group"><legend>{basic}</legend><div className="form-grid">
          <label>경영체명 *<input ref={firstRef} required maxLength={200} value={form.business_name} onBlur={onFillAddress} onChange={event => set('business_name', event.target.value)}/></label>
          <label>사업자번호<input inputMode="numeric" maxLength={14} placeholder="000-00-00000" value={form.business_registration_number || ''} onBlur={onFillAddress} onChange={event => set('business_registration_number', event.target.value)}/></label>
          <label>설립연도<select value={form.founded_year || ''} onChange={event => set('founded_year', event.target.value)}><option value="">미기재</option>{yearOptions(form.founded_year).map(year => <option key={year} value={year}>{year}</option>)}</select></label>
          <label>테마<select value={form.theme || ''} onChange={event => set('theme', event.target.value)}><option value="">미기재</option>{themeOptions(companies, form.theme).map(theme => <option key={theme} value={theme}>{theme}</option>)}</select></label>
          <label>진행연도<select value={form.program_year || ''} onChange={event => set('program_year', event.target.value)}><option value="">미기재</option>{programYearOptions(form.program_year).map(year => <option key={year} value={year}>{year}년</option>)}</select></label>
          <label>발표 일정<input maxLength={100} value={form.presentation_date || ''} onChange={event => set('presentation_date', event.target.value)}/></label>
          <label>재도전<input maxLength={100} value={form.reapplicant || ''} onChange={event => set('reapplicant', event.target.value)}/></label>
          <label>주소 확인<select value={form.address_verification} onChange={event => set('address_verification', event.target.value)}><option>미확인</option><option>확인 필요</option><option>확인 완료</option><option>잠금</option></select></label>
          <div className="span-two address-form-row"><label>사업장 주소<input maxLength={500} value={form.address || ''} onChange={event => setForm(current => ({ ...current, address: event.target.value, address_verification: '확인 필요' }))}/></label><button type="button" onClick={onCopyAddress}>기존 주소 불러오기</button><button type="button" onClick={onLookupAddress}>주소 검색</button></div>
          <label className="span-two">경영체 업무 개요<textarea maxLength={4000} rows={3} value={form.business_summary || ''} onChange={event => set('business_summary', event.target.value)}/></label>
          <label>대구분<input list="edit-cat-major" maxLength={100} placeholder="고르거나 직접 입력" value={form.category_major || ''} onChange={event => set('category_major', event.target.value)}/><datalist id="edit-cat-major">{cats.majors.map(value => <option key={value} value={value}/>)}</datalist></label>
          <label>소구분<input list="edit-cat-minor" maxLength={100} placeholder="고르거나 직접 입력" value={form.category_minor || ''} onChange={event => set('category_minor', event.target.value)}/><datalist id="edit-cat-minor">{cats.minorsOf(form.category_major).map(value => <option key={value} value={value}/>)}</datalist></label>
          {suggestion && (suggestion.major !== form.category_major || suggestion.minor !== form.category_minor) && <p className="category-suggest span-two">추천 분류: <b>{suggestion.major} › {suggestion.minor}</b> <button type="button" className="ghost-button small" onClick={() => { set('category_major', suggestion.major); set('category_minor', suggestion.minor); }}>이걸로 넣기</button></p>}
          <div className="span-two"><span className="field-label">창업 연혁</span><span className="stage-tags" role="group" aria-label="창업 연혁">{STARTUP_STAGES.map(value => { const on = (form.startup_stage || autoStartupStage(form.founded_year)) === value; return <button key={value} type="button" aria-pressed={on} className={'stage-tag' + (on ? ' on' : '') + (on && !form.startup_stage ? ' auto' : '')} onClick={() => set('startup_stage', form.startup_stage === value ? '' : value)}>{value}</button>; })}<small className="fine-print">{form.startup_stage ? '직접 고름' : autoStartupStage(form.founded_year) ? '설립연도로 자동' : '설립연도를 넣거나 직접 고르세요'}</small></span></div>
          <label>매출<input maxLength={300} value={form.revenue || ''} onChange={event => set('revenue', event.target.value)}/></label>
          <label>IR 희망 시기<input maxLength={300} value={form.ir_hope_period || ''} onChange={event => set('ir_hope_period', event.target.value)}/></label>
          <label>기업진단 필요<select value={form.diagnosis_need || ''} onChange={event => set('diagnosis_need', event.target.value)}><option value="">미정(비움)</option><option>필요</option><option>불필요</option><option>미정</option></select></label>
        </div></fieldset>

        <fieldset className="edit-group"><legend>{contactTitle}</legend>
          <div className="edit-group-note">
            <small aria-live="polite">{contacts.revealed ? '번호를 보고 바로 고칠 수 있어요.' : contacts.busy ? '연락처 불러오는 중…' : ''}</small>
            {!contacts.revealed && !contacts.busy && contacts.error && <button type="button" className="contact-reveal-button" onClick={contacts.reveal}>다시 불러오기</button>}
          </div>
          {contacts.error && <p className="contact-reveal-error" role="alert">{contacts.error}</p>}
          <div className="form-grid">
            <label>대표자 이름<input maxLength={200} value={form.representative_name || ''} onChange={event => set('representative_name', event.target.value)}/></label>
            {phoneField('representative_phone', '대표자 연락처')}
            <label>대표자 이메일<input type="email" maxLength={240} value={form.representative_email || ''} onChange={event => set('representative_email', event.target.value)}/></label>
            <label>대표자 생년(연도)<select value={form.representative_birth_year || ''} onChange={event => set('representative_birth_year', event.target.value)}><option value="">미기재</option>{yearOptions(form.representative_birth_year, { from: 1930, to: new Date().getFullYear() - 15 }).map(year => <option key={year} value={year}>{year}</option>)}</select></label>
            <label>성별<select value={form.representative_gender || ''} onChange={event => set('representative_gender', event.target.value)}><option value="">미기재</option>{genderOptions(form.representative_gender).map(value => <option key={value} value={value}>{value}</option>)}</select></label>
            <label>담당자 이름<input maxLength={200} value={form.contact_name || ''} onChange={event => set('contact_name', event.target.value)}/></label>
            {phoneField('contact_phone', '담당자 연락처')}
            <label>담당자 이메일<input type="email" maxLength={240} value={form.contact_email || ''} onChange={event => set('contact_email', event.target.value)}/></label>
          </div>
        </fieldset>

        <fieldset className="edit-group"><legend>{progress}</legend><div className="form-grid">
          <label>진행 상태<select value={form.status} disabled={abandoned} onChange={event => set('status', event.target.value)}>{!statusOptions.includes(form.status) && <option>{form.status}</option>}{statusOptions.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>담당 컨설턴트<ConsultantSelect value={form.consultant_id} consultants={consultants} company={form} companies={companies} onChange={value => set('consultant_id', value || '')} label="담당 컨설턴트"/></label>
          <label>회사 보고 상태<select value={form.report_status} onChange={event => set('report_status', event.target.value)}>{!REPORT_STATUSES.includes(form.report_status) && <option value={form.report_status}>{companyReportLabel(form.report_status)}</option>}{REPORT_STATUSES.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>협조도<input maxLength={100} value={form.cooperation_level || ''} onChange={event => set('cooperation_level', event.target.value)}/></label>
          <label className="span-two">IR 예정 일시<input type="datetime-local" value={form.ir_scheduled_at || ''} disabled={abandoned} onChange={event => set('ir_scheduled_at', event.target.value)}/></label>
          <label className="checkbox-label span-two"><input type="checkbox" checked={!!form.ir_direct} disabled={abandoned} onChange={event => set('ir_direct', event.target.checked)}/>IR 직행 태그 (진행 상태와 별개)</label>
        </div></fieldset>

        <fieldset className="edit-group"><legend>{notesTitle}</legend>
          <div className="call-memo">
            <label htmlFor="call-memo-input">통화 메모 빠른 추가</label>
            <div><input id="call-memo-input" maxLength={500} placeholder="예: 대표 통화, 2차 방문 12/20 오후 가능" value={memo} onChange={event => setMemo(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) addMemo(event); }}/>
              <button type="button" disabled={!memo.trim()} onClick={addMemo}>추가</button></div>
            <small>지금 시각과 함께 특이사항 맨 위에 붙어요. 저장해야 반영돼요.</small>
          </div>
          <div className="form-grid">
            <label className="span-two">특이사항<textarea className="notes-large" maxLength={4000} rows={9} value={form.notes || ''} onChange={event => set('notes', event.target.value)}/></label>
            <label className="span-two">인트윈 확인사항<textarea maxLength={4000} rows={4} value={form.intween_notes || ''} onChange={event => set('intween_notes', event.target.value)}/></label>
          </div>
        </fieldset>
      </div>
      <footer className="edit-panel-foot">
        <button type="button" disabled={busy} onClick={onClose}>취소</button>
        <button className="primary" disabled={busy}>{busy ? '저장 중…' : '저장'}</button>
      </footer>
    </form>
  </aside>;
}
