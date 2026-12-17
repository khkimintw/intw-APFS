'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { COMPANY_DOCUMENT_CATEGORIES, addCompanyDocumentLink, companyDocumentCategoryLabel, deleteCompanyDocument, deleteCompanyDocumentLink, downloadCompanyDocument, listCompanyDocumentLinks, listCompanyDocuments, moveCompanyDocument, updateCompanyDocumentLink, uploadCompanyDocument, validateCompanyDocument } from '../modules/companyDocuments';
import { addPseudoSampleFiles, changePseudoFileCategory, listPseudoFiles, readPseudoFile, removePseudoFile, savePseudoFile } from '../modules/pseudoCompanyFiles';
import { DragItem, DropZone, Grip } from './dnd';
import { isAdmin } from '../modules/workflow';
import { formatDateTime } from '../modules/format';

const bytesLabel = size => {
  const bytes = Number(size || 0);
  if (!bytes) return '크기 정보 없음';
  return bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + 'KB' : (bytes / 1024 / 1024).toFixed(1) + 'MB';
};
const dateLabel = value => formatDateTime(value, '시각 정보 없음');
const displayFileName = name => String(name || '').replace(/^[0-9a-f-]{36}__/i, '');
const fileBadge = doc => {
  const ext = (displayFileName(doc.name).match(/\.([a-z0-9]{2,4})$/i) || [])[1];
  if (ext) return ext.toUpperCase();
  return doc.link ? 'LINK' : 'FILE';
};
const BASIS_LABEL = { content: '내용 확인 후 분류', filename: '파일명 기준 분류', unverified: '분류 확인 필요', manual: '직접 지정' };

export default function CompanyDocuments({ company, session, profile }) {
  const pseudo = !!session?.pseudoMode;
  const [documents, setDocuments] = useState([]);
  const [filter, setFilter] = useState('all');
  const [category, setCategory] = useState(COMPANY_DOCUMENT_CATEGORIES[0].id);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const categoryCounts = useMemo(() => Object.fromEntries(COMPANY_DOCUMENT_CATEGORIES.map(item => [item.id, documents.filter(doc => doc.category === item.id).length])), [documents]);
  const visible = useMemo(() => filter === 'all' ? documents : documents.filter(doc => doc.category === filter), [documents, filter]);
  const admin = isAdmin(profile);
  const canEditLinks = !pseudo && (admin || profile?.user_kind === 'consultant');
  const [linkForm, setLinkForm] = useState(null);
  const reviewCount = useMemo(() => documents.filter(doc => doc.link && doc.needs_review).length, [documents]);

  const refresh = useCallback(async () => {
    if (!company?.id) return;
    setLoading(true);
    try {
      if (pseudo) setDocuments(await listPseudoFiles(session, company.id));
      else {
        const [files, links] = await Promise.all([listCompanyDocuments(company.id), listCompanyDocumentLinks(company.id).catch(error => { setMessage(error.message); return []; })]);
        setDocuments([...links, ...files]);
      }
    }
    catch (error) { setMessage(error.message); }
    finally { setLoading(false); }
  }, [company?.id, pseudo, session?.user?.id]);
  useEffect(() => { refresh(); }, [refresh]);

  async function chooseFiles(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length || busy) return;
    setBusy(true); setMessage('');
    try {
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        validateCompanyDocument(file);
        if (pseudo) await savePseudoFile(session, company.id, category, file);
        else await uploadCompanyDocument(company.id, category, file);
        setMessage('자료 ' + (index + 1) + '/' + files.length + '개 저장 중…');
      }
      await refresh();
      setMessage('자료 ' + files.length + '개를 저장했습니다.');
    } catch (error) {
      await refresh();
      setMessage(error.message);
    }
    finally {
      setBusy(false);
      notifyDocumentsUpdated();
    }
  }
  function notifyDocumentsUpdated() {
    window.dispatchEvent(new CustomEvent('apfs-company-documents-updated', { detail: { companyId: company.id } }));
  }
  async function download(doc) {
    try {
      const blob = doc.pseudo ? await readPseudoFile(session, company.id, doc.id) : await downloadCompanyDocument(doc.path);
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = displayFileName(doc.name); document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setMessage(error.message); }
  }
  async function changeLink(doc, patch, done) {
    setBusy(true); setMessage('');
    try { await updateCompanyDocumentLink(doc.id, patch); await refresh(); notifyDocumentsUpdated(); if (done) setMessage(done); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  const movable = doc => (doc.link ? canEditLinks : (pseudo || admin));
  async function moveDoc(doc, next) {
    if (!doc || doc.category === next || busy || !movable(doc)) return;
    const label = companyDocumentCategoryLabel(next), name = displayFileName(doc.name);
    if (!doc.link && !window.confirm('‘' + name + '’ 자료를 ‘' + label + '’(으)로 옮길까요?')) return;
    if (doc.link) { await changeLink(doc, { category: next, needs_review: false, basis: 'manual' }, '자료 구분을 바꿨습니다.'); return; }
    setBusy(true); setMessage('');
    try {
      if (doc.pseudo) await changePseudoFileCategory(session, company.id, doc.id, next); else await moveCompanyDocument(doc.path, next);
      await refresh(); notifyDocumentsUpdated(); setMessage('자료 구분을 ‘' + label + '’(으)로 바꿨습니다.');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  async function saveLink(event) {
    event.preventDefault();
    setBusy(true); setMessage('');
    try { await addCompanyDocumentLink(company.id, linkForm); setLinkForm(null); await refresh(); notifyDocumentsUpdated(); setMessage('링크를 추가했습니다.'); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  async function remove(doc) {
    if (doc.link) {
      if (!admin || !window.confirm('‘' + doc.title + '’ 링크를 목록에서 뺄까요?\n\nGoogle Drive 원본 파일은 그대로 남고, 실수로 뺐다면 관리자가 활동 기록에서 되돌릴 수 있습니다.')) return;
      setBusy(true); setMessage('');
      try { await deleteCompanyDocumentLink(doc.id); await refresh(); notifyDocumentsUpdated(); setMessage('링크를 뺐습니다.'); }
      catch (error) { setMessage(error.message); }
      finally { setBusy(false); }
      return;
    }
    if (doc.pseudo) {
      if (!window.confirm('‘' + displayFileName(doc.name) + '’ 자료를 뺄까요?\n\n가상 미리보기 자료는 이 브라우저에서 바로 지워지고 되돌릴 수 없습니다.')) return;
      try {
        await removePseudoFile(session, company.id, doc.id);
        await refresh();
        notifyDocumentsUpdated();
      } catch (error) { setMessage(error.message); }
      return;
    }
    if (!admin || !window.confirm('‘' + displayFileName(doc.name) + '’ 자료를 뺄까요?\n\n파일은 휴지통으로 옮겨지며, 실수로 뺐다면 관리자가 활동 기록에서 되돌릴 수 있습니다.')) return;
    setBusy(true); setMessage('');
    try { await deleteCompanyDocument(doc.path); await refresh(); notifyDocumentsUpdated(); setMessage('자료를 뺐습니다. 휴지통에 보관됩니다.'); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  return <section className="surface company-documents" aria-busy={loading || busy} aria-labelledby="company-documents-title">
    <div className="section-head"><div><span className="eyebrow">COMPANY FILES</span><h2 id="company-documents-title">경영체 자료</h2><p>IR·사업계획서·회차별 보고서를 종류별로 보관하고 내려받습니다. {pseudo ? '파일은 이 브라우저에 저장됩니다.' : '파일은 비공개 저장소에 저장됩니다.'}</p></div><span className="pill status">{documents.length}개</span></div>
    {reviewCount > 0 && <div className="alert document-review-note">분류를 확인해야 할 링크 자료가 {reviewCount}개 있습니다. 내용을 보고 자료 구분을 고르거나 ‘분류 맞음’을 눌러 주세요.</div>}
    {pseudo && <div className="alert pseudo-file-note pseudo-sample-row"><span>가상 화면은 시험용이라 <b>예시 자료</b>를 쓸 수 있어요. IR 자료·사업계획서·기업진단보고서·컨설팅 보고서를 2개씩 넣어 드려요(사수래 AI가 이 글로 실제 분석해요). <abbr title="가상 화면 전용. 이 경영체 이름과 사업 내용으로 만든 연습용 글(.md)이며 실제 자료가 아니에요. 이 브라우저에만 저장돼요.">?</abbr></span>
      <button type="button" className="ghost-button small" disabled={loading} onClick={async () => { try { const added = await addPseudoSampleFiles(session, company); await refresh(); setMessage(added ? `예시 자료 ${added}개를 넣었어요.` : '예시 자료가 이미 다 있어요.'); } catch (error) { setMessage(error.message); } }}>예시 자료 넣기</button></div>}
    <div className="company-documents-tools">
      <label>자료 구분<select value={filter} onChange={event => setFilter(event.target.value)}><option value="all">전체 구분 ({documents.length})</option>{COMPANY_DOCUMENT_CATEGORIES.map(item => <option key={item.id} value={item.id}>{item.label} ({categoryCounts[item.id]})</option>)}</select></label>
      <label>업로드 위치<select value={category} onChange={event => setCategory(event.target.value)}>{COMPANY_DOCUMENT_CATEGORIES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      {canEditLinks && <button type="button" className="ghost-button document-link-toggle" disabled={busy} onClick={() => setLinkForm(form => form ? null : { category, title: '', url: '' })} aria-expanded={!!linkForm}>링크 추가</button>}
      <label className="company-document-upload"><input type="file" multiple accept=".pdf,.hwp,.hwpx,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt" onChange={chooseFiles} disabled={busy}/><span>{busy ? '처리 중…' : '자료 올리기'}</span></label>
    </div>
    {documents.length > 0 && <div className="category-drop" role="group" aria-label="자료 구분 — 자료를 끌어서 옮길 수 있어요">
      <button type="button" className={'cat-chip' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>전체 <b>{documents.length}</b></button>
      {COMPANY_DOCUMENT_CATEGORIES.map(item => <DropZone key={item.id} className={'cat-chip' + (filter === item.id ? ' on' : '')} label={item.label + ' 구분'} accept={payload => payload.type === 'doc' && movable(payload.doc)} onDrop={payload => moveDoc(payload.doc, item.id)}>
        <button type="button" onClick={() => setFilter(item.id)}>{item.label} <b>{categoryCounts[item.id]}</b></button></DropZone>)}
    </div>}
    <p className="fine-print company-documents-hint">PDF, HWP/HWPX, Word, PowerPoint, Excel, CSV, TXT · 파일당 50MB 이하 · 여러 파일을 한 번에 올릴 수 있습니다.</p>
    {linkForm && <form className="document-link-form" onSubmit={saveLink}>
      <label>자료 구분<select value={linkForm.category} onChange={event => setLinkForm({ ...linkForm, category: event.target.value })}>{COMPANY_DOCUMENT_CATEGORIES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <label>자료 이름<input value={linkForm.title} onChange={event => setLinkForm({ ...linkForm, title: event.target.value })} placeholder="예: 2차 컨설팅 보고서" autoFocus/></label>
      <label className="wide">링크<input type="url" value={linkForm.url} onChange={event => setLinkForm({ ...linkForm, url: event.target.value })} placeholder="https://drive.google.com/…"/></label>
      <div className="document-link-form-actions"><button type="button" className="ghost-button" onClick={() => setLinkForm(null)}>취소</button><button type="submit" className="primary" disabled={busy}>저장</button></div>
    </form>}
    {message && <p className="form-message" role="status">{message}</p>}
    {loading ? <div className="progress-box compact-progress" role="status"><progress aria-label="자료 목록을 불러오는 중"/><span>자료 목록 불러오는 중…</span></div> : visible.length ? <div className="company-document-list">{visible.map(doc => <DragItem payload={{ type: 'doc', doc }} disabled={!movable(doc) || busy} label={displayFileName(doc.name) + ' 자료'} className={'company-document-row' + (doc.link && doc.needs_review ? ' needs-review' : '')} key={doc.path || doc.id}>{movable(doc) && <Grip />}<span className={'document-file-icon' + (doc.link ? ' is-link' : '')} aria-hidden="true">{fileBadge(doc)}</span><div className="company-document-meta"><b title={displayFileName(doc.name)}>{displayFileName(doc.name)}</b><span>{movable(doc) ? <select className="document-category-select" aria-label={displayFileName(doc.name) + ' 자료 구분'} value={doc.category} disabled={busy} onChange={event => moveDoc(doc, event.target.value)}>{COMPANY_DOCUMENT_CATEGORIES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select> : <i>{companyDocumentCategoryLabel(doc.category)}</i>}{doc.link ? <><em className={'document-basis' + (doc.needs_review ? ' warn' : '')}>{doc.needs_review ? '분류 확인 필요' : BASIS_LABEL[doc.basis] || '링크'}</em>{doc.note && <em title={doc.note}>{doc.note}</em>}<em>Google Drive 링크</em></> : <><time>{dateLabel(doc.created_at)}</time><em>{bytesLabel(doc.size)}</em></>}</span></div><div className="company-document-actions">{doc.link ? <><a className="ghost-button" href={doc.url} target="_blank" rel="noopener noreferrer">열기</a>{canEditLinks && doc.needs_review && <button type="button" className="ghost-button" disabled={busy} onClick={() => changeLink(doc, { needs_review: false }, '분류를 확인했습니다.')}>분류 맞음</button>}</> : <button type="button" className="ghost-button" onClick={() => download(doc)}>내려받기</button>}{(admin || doc.pseudo) && <button type="button" className="ghost-button danger-button" disabled={busy} onClick={() => remove(doc)}>{doc.link ? '빼기' : '삭제'}</button>}</div></DragItem>)}</div> : <div className="empty-state document-empty">{filter === 'all' ? '아직 등록된 자료가 없습니다.' : companyDocumentCategoryLabel(filter) + ' 자료가 없습니다.'}</div>}
  </section>;
}