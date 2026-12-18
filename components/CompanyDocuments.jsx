'use client';
import { downloadBlob } from '../modules/exportXlsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COMPANY_DOCUMENT_CATEGORIES, companyDocumentCategoryLabel, deleteCompanyDocument, removeCompanyDocumentFile, downloadCompanyDocument, listCompanyDocuments, moveCompanyDocument, uploadCompanyDocument, validateCompanyDocument } from '../modules/companyDocuments';
import { addPseudoSampleFiles, changePseudoFileCategory, listPseudoFiles, readPseudoFile, removePseudoFile, savePseudoFile } from '../modules/pseudoCompanyFiles';
import { OUTPUT_CATEGORIES, SHARE_GUIDE, addLink, deleteLink, groupVersions, listLinks, updateLink } from '../modules/fileLinks';
import { DragItem, DropZone, Grip } from './dnd';
import { ShrinkCheck, prepareUploads, savedText, useShrinkOption } from './UploadShrink';
import { readPseudoData, writePseudoData } from '../modules/pseudoApi';
import { pseudoNotifyUpload } from '../modules/pseudoAvailability';
import { isAdmin } from '../modules/workflow';
import { formatDateTime } from '../modules/format';
import './companyDocuments.css';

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
const ACCEPT = '.pdf,.hwp,.hwpx,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt';
const BIG_FILE = 20 * 1024 * 1024;

/** 파일(또는 링크) 행에 붙은 Drive 링크 버전. 최신만 칩으로, 이전 버전은 접어 둔다. */
function VersionChips({ versions, canDelete, onDelete, busy, showLatest = true }) {
  if (!versions?.length) return null;
  const [latest, ...older] = versions;
  return <span className="doc-versions">
    {showLatest && <a className="doc-drive-chip" href={latest.url} target="_blank" rel="noopener noreferrer" title={latest.url}>Drive V{latest.version || 1}</a>}
    {older.length > 0 && <details className="doc-older"><summary>이전 버전 {older.length}</summary><div>{older.map(link => <span key={link.id}>
      <a href={link.url} target="_blank" rel="noopener noreferrer">V{link.version || 1} · {formatDateTime(link.created_at, '')}</a>
      {canDelete(link) && <button type="button" className="text-button danger" disabled={busy} onClick={() => onDelete(link)}>지우기</button>}</span>)}</div></details>}
  </span>;
}

// 삭제는 묶음 전체가 아니라 항목별로: 파일만 / 링크 버전 하나만 / (관리자) 통째로.
function DeleteMenu({ options, busy, name }) {
  if (!options.length) return null;
  return <details className="cd-del">
    <summary className="ghost-button danger-button" aria-label={name + ' 삭제 메뉴'}>삭제 ▾</summary>
    <div className="cd-del-menu" role="menu">{options.map(option => <button key={option.key} type="button" role="menuitem" className={option.danger ? 'danger' : ''} disabled={busy}
      onClick={event => { event.currentTarget.closest('details').open = false; option.onClick(); }}><b>{option.label}</b><small>{option.hint}</small></button>)}</div>
  </details>;
}

export default function CompanyDocuments({ company, session, profile }) {
  const pseudo = !!session?.pseudoMode;
  const [files, setFiles] = useState([]);
  const [links, setLinks] = useState([]);
  const [filter, setFilter] = useState('all');
  const [category, setCategory] = useState(COMPANY_DOCUMENT_CATEGORIES[0].id);
  const [mode, setMode] = useState('file');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [linkForm, setLinkForm] = useState({ title: '', url: '', shared: false });
  const [replacing, setReplacing] = useState(null); // {key, doc, url, shared}
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef(null);
  const shrink = useShrinkOption(session);
  const admin = isAdmin(profile);
  const canEditLinks = pseudo || admin || profile?.user_kind === 'consultant';
  const canDeleteLink = link => pseudo || admin || (!!link.created_by && link.created_by === profile?.id);

  // 파일에 붙은 링크(source_kind=file)는 파일 행에 버전으로 붙이고, 파일이 지워졌으면 링크만 한 줄로 보인다.
  const { documents, fileVersions } = useMemo(() => {
    const groups = groupVersions(links);
    const paths = new Set(files.map(file => file.path || file.id));
    const attached = {};
    const rows = [];
    for (const list of groups.values()) {
      const latest = list[0];
      if (latest.source_kind === 'file' && paths.has(latest.source_ref)) { attached[latest.source_ref] = list; continue; }
      rows.push({ ...latest, link: true, name: latest.title, path: 'link:' + latest.id, versions: list });
    }
    return { documents: [...rows, ...files], fileVersions: attached };
  }, [files, links]);
  const categoryCounts = useMemo(() => Object.fromEntries(COMPANY_DOCUMENT_CATEGORIES.map(item => [item.id, documents.filter(doc => doc.category === item.id).length])), [documents]);
  const visible = useMemo(() => filter === 'all' ? documents : documents.filter(doc => doc.category === filter), [documents, filter]);
  const reviewCount = useMemo(() => documents.filter(doc => doc.link && doc.needs_review).length, [documents]);
  const totalBytes = useMemo(() => files.reduce((sum, file) => sum + Number(file.size || 0), 0), [files]);

  const refresh = useCallback(async () => {
    if (!company?.id) return;
    setLoading(true);
    try {
      const [fileRows, linkRows] = await Promise.all([
        pseudo ? listPseudoFiles(session, company.id) : listCompanyDocuments(company.id),
        listLinks(session, { companyId: company.id }).catch(error => { setMessage(error.message); return []; }),
      ]);
      setFiles(fileRows);
      setLinks(linkRows.filter(link => !OUTPUT_CATEGORIES.includes(link.category)));
    }
    catch (error) { setMessage(error.message); }
    finally { setLoading(false); }
  }, [company?.id, pseudo, session?.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { refresh(); }, [refresh]);

  function notifyDocumentsUpdated() {
    window.dispatchEvent(new CustomEvent('apfs-company-documents-updated', { detail: { companyId: company.id } }));
  }
  async function uploadFiles(list) {
    const chosen = Array.from(list || []);
    if (!chosen.length || busy) return;
    setBusy(true); setMessage('');
    let saved = [], big = [];
    try {
      const prepared = await prepareUploads(chosen, shrink.enabled, (index, file) => setProgress({ done: index, total: chosen.length, name: file.name, shrinking: true }));
      saved = prepared.saved;
      const ready = prepared.files;
      big = ready.filter(file => file.size > BIG_FILE);
      for (let index = 0; index < ready.length; index++) {
        const file = ready[index];
        validateCompanyDocument(file);
        setProgress({ done: index, total: chosen.length, name: file.name });
        if (pseudo) await savePseudoFile(session, company.id, category, file);
        else await uploadCompanyDocument(company.id, category, file);
      }
      setProgress({ done: chosen.length, total: chosen.length, name: '' });
      if (pseudo) { const data = readPseudoData(); pseudoNotifyUpload(data, { companyId: company.id, actorId: profile?.id, category, fileName: chosen.length > 1 ? `${chosen[0].name} 외 ${chosen.length - 1}개` : chosen[0].name, count: chosen.length }); writePseudoData(data); }
      await refresh();
      setMessage(`${companyDocumentCategoryLabel(category)}에 자료 ${chosen.length}개를 올렸어요.` + savedText(saved) + (big.length ? ` 큰 파일(${big.map(file => file.name).join(', ')})은 Drive에 올리고 'Drive 링크로'를 누르면 저장소가 가벼워져요.` : ''));
    } catch (error) {
      await refresh();
      setMessage(error.message);
    } finally {
      setBusy(false); setTimeout(() => setProgress(null), 900);
      notifyDocumentsUpdated();
    }
  }
  async function download(doc) {
    try {
      const blob = doc.pseudo ? await readPseudoFile(session, company.id, doc.id) : await downloadCompanyDocument(doc.path);
      downloadBlob(blob, displayFileName(doc.name));
    } catch (error) { setMessage(error.message); }
  }
  async function run(work, done) {
    setBusy(true); setMessage('');
    try { await work(); await refresh(); notifyDocumentsUpdated(); if (done) setMessage(done); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  const movable = doc => (doc.link ? canEditLinks : (pseudo || admin));
  async function moveDoc(doc, next) {
    if (!doc || doc.category === next || busy || !movable(doc)) return;
    const label = companyDocumentCategoryLabel(next), name = displayFileName(doc.name);
    if (!doc.link && !window.confirm('‘' + name + '’ 자료를 ‘' + label + '’(으)로 옮길까요?')) return;
    if (doc.link) { await run(() => Promise.all(doc.versions.map(link => updateLink(session, link.id, { category: next, needs_review: false, basis: 'manual' }))), '자료 구분을 바꿨어요.'); return; }
    await run(() => doc.pseudo ? changePseudoFileCategory(session, company.id, doc.id, next) : moveCompanyDocument(doc.path, next), '자료 구분을 ‘' + label + '’(으)로 바꿨어요.');
  }
  async function saveLink(event) {
    event.preventDefault();
    if (!linkForm.shared) { setMessage('Drive에서 전체공유로 바꿨는지 확인하고 체크해 주세요.'); return; }
    await run(async () => { await addLink(session, { companyId: company.id, category, title: linkForm.title, url: linkForm.url, userId: profile?.id }); setLinkForm({ title: '', url: '', shared: false }); }, `${companyDocumentCategoryLabel(category)}에 Drive 링크를 넣었어요.`);
  }
  async function saveReplacement(event) {
    event.preventDefault();
    const { doc, url, shared } = replacing;
    if (!shared) { setMessage('Drive에서 전체공유로 바꿨는지 확인하고 체크해 주세요.'); return; }
    await run(async () => {
      if (doc.link) await addLink(session, { companyId: company.id, category: doc.category, title: doc.title, url, sourceKind: doc.source_kind || 'file', sourceRef: doc.source_ref || doc.id, userId: profile?.id });
      else await addLink(session, { companyId: company.id, category: doc.category, title: displayFileName(doc.name), url, sourceKind: 'file', sourceRef: doc.path || doc.id, userId: profile?.id });
      setReplacing(null);
    }, admin ? 'Drive 링크를 새 버전으로 붙였어요. 저장소 파일은 관리자 › 자료·산출물 관리에서 정리할 수 있어요.' : 'Drive 링크를 새 버전으로 붙였어요.');
  }
  async function removeLinkVersion(link, rest) {
    if (!window.confirm(`Drive 링크 V${link.version || 1}만 지울까요?\n\nDrive 원본 파일은 그대로 남고, ${rest ? '이 자료의 다른 버전·파일도 그대로예요.' : '이 자료에 남는 버전이 없으면 목록에서 빠져요.'}`)) return;
    await run(() => deleteLink(session, link.id), `링크 V${link.version || 1}만 지웠어요.`);
  }
  // 파일만 삭제: Drive 링크 버전이 있는 파일을 저장소에서 아예 지운다(용량 줄이기). 링크는 남아 같은 자료로 계속 보인다.
  async function removeFileOnly(doc, versions) {
    const name = displayFileName(doc.name);
    if (!window.confirm(`‘${name}’ 파일만 저장소에서 지울까요?\n\nDrive 링크 ${versions.map(link => 'V' + (link.version || 1)).join('·')}는 그대로 남고 자료함에도 계속 보여요.\n지운 파일은 되돌릴 수 없어요(내용은 Drive에 있어요).`)) return;
    await run(() => doc.pseudo ? removePseudoFile(session, company.id, doc.id) : removeCompanyDocumentFile(doc.path), `파일만 지웠어요(${bytesLabel(doc.size)} 비움). Drive 링크는 그대로예요.`);
  }
  // 통째로 삭제(관리자): 파일과 모든 링크 버전
  async function removeAll(doc, versions) {
    const name = displayFileName(doc.name);
    if (!window.confirm(`‘${name}’ 자료를 통째로 지울까요?\n\n${doc.link ? '' : '파일(휴지통으로) + '}Drive 링크 ${versions.length}개가 모두 빠져요. Drive 원본은 그대로 남아요.`)) return;
    await run(async () => {
      await Promise.all(versions.map(link => deleteLink(session, link.id)));
      if (!doc.link) await (doc.pseudo ? removePseudoFile(session, company.id, doc.id) : deleteCompanyDocument(doc.path));
    }, '자료를 통째로 지웠어요.');
  }
  function deleteOptions(doc, versions = []) {
    const options = [], name = displayFileName(doc.name);
    if (!doc.link) {
      if (versions.length && (canEditLinks || profile?.user_kind === 'client')) options.push({ key: 'file', label: '파일만 삭제', hint: `저장소 파일만 지워 용량을 줄여요 · 링크 ${versions.length}개는 남아요`, onClick: () => removeFileOnly(doc, versions) });
      else if (!versions.length && (admin || doc.pseudo)) options.push({ key: 'file', label: '파일 삭제', hint: '휴지통으로 옮겨요(관리자가 되돌릴 수 있어요)', onClick: () => remove(doc) });
    }
    for (const link of versions) if (canDeleteLink(link)) options.push({ key: link.id, label: `링크 V${link.version || 1}만 삭제`, hint: `${formatDateTime(link.created_at, '')} · Drive 원본은 그대로`, onClick: () => removeLinkVersion(link, versions.length - 1 + (doc.link ? 0 : 1)) });
    const parts = versions.length + (doc.link ? 0 : 1);
    if (parts > 1 && (admin || pseudo)) options.push({ key: 'all', label: '통째로 삭제', hint: `${doc.link ? '' : '파일 + '}링크 ${versions.length}개 모두`, danger: true, onClick: () => removeAll(doc, versions) });
    return options.length ? options : [];
  }
  async function remove(doc) {
    if (doc.link) {
      if (!window.confirm('‘' + doc.title + '’ 링크를 목록에서 뺄까요?\n\nGoogle Drive 원본 파일은 그대로 남아요.')) return;
      await run(() => Promise.all(doc.versions.filter(canDeleteLink).map(link => deleteLink(session, link.id))), '링크를 뺐어요.');
      return;
    }
    if (doc.pseudo) {
      if (!window.confirm('‘' + displayFileName(doc.name) + '’ 자료를 뺄까요?\n\n가상 미리보기 자료는 이 브라우저에서 바로 지워지고 되돌릴 수 없어요.')) return;
      await run(() => removePseudoFile(session, company.id, doc.id));
      return;
    }
    if (!admin || !window.confirm('‘' + displayFileName(doc.name) + '’ 자료를 뺄까요?\n\n파일은 휴지통으로 옮겨지며, 실수로 뺐다면 관리자가 활동 기록에서 되돌릴 수 있어요.')) return;
    await run(() => deleteCompanyDocument(doc.path), '자료를 뺐어요. 휴지통에 보관돼요.');
  }

  return <section className="surface company-documents cd" aria-busy={loading || busy} aria-labelledby="company-documents-title">
    <header className="cd-head">
      <div><span className="cd-eyebrow">COMPANY FILES</span><h2 id="company-documents-title">경영체 자료</h2>
        <p>IR·사업계획서·회차별 보고서를 종류별로 보관해요. 파일로 올리거나, 무거운 파일은 Google Drive 링크로 넣을 수 있어요.{pseudo ? ' 가상 화면 파일은 이 브라우저에 저장돼요.' : ''}</p></div>
      <dl className="cd-stats"><div><dt>자료</dt><dd>{documents.length}</dd></div><div><dt>Drive 링크</dt><dd>{links.length}</dd></div><div><dt>저장소</dt><dd className="small">{bytesLabel(totalBytes)}</dd></div></dl>
    </header>

    {reviewCount > 0 && <div className="alert document-review-note">분류를 확인해야 할 링크 자료가 {reviewCount}개 있어요. 내용을 보고 자료 구분을 고르거나 ‘분류 맞음’을 눌러 주세요.</div>}
    {pseudo && <div className="cd-sample"><span>가상 화면은 시험용이라 <b>예시 자료</b>를 쓸 수 있어요. IR 자료·사업계획서·기업진단보고서·컨설팅 보고서를 2개씩 넣어 드려요(사수래 AI가 이 글로 실제 분석해요).</span>
      <button type="button" className="ghost-button small" disabled={loading} onClick={async () => { try { const added = await addPseudoSampleFiles(session, company); await refresh(); setMessage(added ? `예시 자료 ${added}개를 넣었어요.` : '예시 자료가 이미 다 있어요.'); } catch (error) { setMessage(error.message); } }}>예시 자료 넣기</button></div>}

    <div className="cd-uploader">
      <div className="cd-step"><span className="cd-step-no">01</span><b>어떤 자료인가요?</b></div>
      <div className="cd-cats" role="radiogroup" aria-label="올릴 자료 구분">
        {COMPANY_DOCUMENT_CATEGORIES.map(item => <button key={item.id} type="button" role="radio" aria-checked={category === item.id} className={'cd-cat' + (category === item.id ? ' on' : '')} onClick={() => setCategory(item.id)}>
          <span>{item.label}</span><b>{categoryCounts[item.id] || 0}</b></button>)}
      </div>
      <div className="cd-step"><span className="cd-step-no">02</span><b>어떻게 넣을까요?</b>
        <div className="cd-mode" role="tablist" aria-label="넣는 방법">
          <button type="button" role="tab" aria-selected={mode === 'file'} className={mode === 'file' ? 'on' : ''} onClick={() => setMode('file')}>파일 올리기</button>
          {canEditLinks && <button type="button" role="tab" aria-selected={mode === 'link'} className={mode === 'link' ? 'on' : ''} onClick={() => setMode('link')}>Google Drive 링크</button>}
        </div></div>
      {mode === 'file' ? <div className={'cd-drop' + (dragOver ? ' over' : '') + (busy ? ' busy' : '')} role="button" tabIndex={0} aria-label={`${companyDocumentCategoryLabel(category)}에 파일 올리기`}
        onClick={() => !busy && fileInput.current?.click()} onKeyDown={event => { if ((event.key === 'Enter' || event.key === ' ') && !busy) { event.preventDefault(); fileInput.current?.click(); } }}
        onDragOver={event => { if (event.dataTransfer?.types?.includes('Files')) { event.preventDefault(); setDragOver(true); } }}
        onDragLeave={() => setDragOver(false)}
        onDrop={event => { if (!event.dataTransfer?.files?.length) return; event.preventDefault(); setDragOver(false); uploadFiles(event.dataTransfer.files); }}>
        <input ref={fileInput} type="file" multiple accept={ACCEPT} hidden onChange={event => { const list = Array.from(event.target.files || []); event.target.value = ''; uploadFiles(list); }} disabled={busy}/>
        <span className="cd-drop-icon" aria-hidden="true">↑</span>
        <strong>{busy ? '올리는 중…' : '파일을 여기에 놓거나 눌러서 고르세요'}</strong>
        <span className="cd-drop-target">‘{companyDocumentCategoryLabel(category)}’(으)로 들어가요</span>
        <small>PDF · 한글(HWP/HWPX) · Word · PowerPoint · Excel · CSV · TXT · 파일당 50MB · 여러 개 한 번에</small>
        <ShrinkCheck option={shrink} disabled={busy}/>
        {progress && <span className="cd-progress" aria-live="polite"><i style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}/><em>{progress.shrinking ? '용량 줄이는 중 · ' : ''}{progress.done}/{progress.total}{progress.name ? ' · ' + progress.name : ''}</em></span>}
      </div> : <form className="cd-link" onSubmit={saveLink}>
        <div className="cd-share-guide" role="note"><b>꼭 확인해 주세요 · 전체공유</b><span>{SHARE_GUIDE}</span>
          <ol><li>Drive에서 파일 오른쪽 클릭 › <b>공유</b></li><li>일반 액세스를 <b>링크가 있는 모든 사용자</b>(뷰어)로</li><li><b>링크 복사</b> 후 아래에 붙여 넣기</li></ol></div>
        <label>자료 이름<input value={linkForm.title} onChange={event => setLinkForm({ ...linkForm, title: event.target.value })} placeholder="예: 2차 컨설팅 보고서" required/></label>
        <label className="wide">Drive 링크<input type="url" value={linkForm.url} onChange={event => setLinkForm({ ...linkForm, url: event.target.value })} placeholder="https://drive.google.com/file/d/…" required/></label>
        <label className="cd-check"><input type="checkbox" checked={linkForm.shared} onChange={event => setLinkForm({ ...linkForm, shared: event.target.checked })}/> 이 파일을 <b>전체공유(링크가 있는 모든 사용자)</b>로 바꿨어요</label>
        <div className="cd-link-actions"><span>‘{companyDocumentCategoryLabel(category)}’(으)로 들어가요</span><button type="submit" className="primary" disabled={busy || !linkForm.shared}>링크 넣기</button></div>
      </form>}
    </div>

    {message && <p className="form-message" role="status">{message}</p>}

    <div className="cd-list-head">
      <div className="cd-step"><span className="cd-step-no">03</span><b>자료함</b></div>
      {documents.length > 0 && <div className="cd-filter" role="group" aria-label="자료 구분 — 자료를 끌어서 다른 구분으로 옮길 수 있어요">
        <button type="button" className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>전체 <b>{documents.length}</b></button>
        {COMPANY_DOCUMENT_CATEGORIES.map(item => <DropZone key={item.id} className="cd-filter-drop" label={item.label + ' 구분'} accept={payload => payload.type === 'doc' && movable(payload.doc)} onDrop={payload => moveDoc(payload.doc, item.id)}>
          <button type="button" className={filter === item.id ? 'on' : ''} onClick={() => setFilter(item.id)}>{item.label} <b>{categoryCounts[item.id]}</b></button></DropZone>)}
      </div>}
    </div>
    {loading ? <div className="progress-box compact-progress" role="status"><progress aria-label="자료 목록을 불러오는 중"/><span>자료 목록 불러오는 중…</span></div> : visible.length ? <div className="company-document-list cd-list">{visible.map(doc => {
      const key = doc.path || doc.id, versions = doc.link ? doc.versions : fileVersions[key];
      const nextVersion = versions?.length ? (versions[0].version || 1) + 1 : 1;
      return <DragItem payload={{ type: 'doc', doc }} disabled={!movable(doc) || busy} label={displayFileName(doc.name) + ' 자료'} className={'company-document-row' + (doc.link && doc.needs_review ? ' needs-review' : '')} key={key}>
        {movable(doc) && <Grip />}
        <span className={'document-file-icon' + (doc.link ? ' is-link' : '')} aria-hidden="true">{doc.link ? 'DRIVE' : fileBadge(doc)}</span>
        <div className="company-document-meta"><b title={displayFileName(doc.name)}>{displayFileName(doc.name)}</b>
          <span>{movable(doc) ? <select className="document-category-select" aria-label={displayFileName(doc.name) + ' 자료 구분'} value={doc.category} disabled={busy} onChange={event => moveDoc(doc, event.target.value)}>{COMPANY_DOCUMENT_CATEGORIES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select> : <i>{companyDocumentCategoryLabel(doc.category)}</i>}
            {doc.link ? <><em className={'document-basis' + (doc.needs_review ? ' warn' : '')}>{doc.needs_review ? '분류 확인 필요' : BASIS_LABEL[doc.basis] || '링크'}</em>{doc.note && <em title={doc.note}>{doc.note}</em>}<em className="doc-drive-chip">Drive V{doc.version || 1}</em>
              <VersionChips versions={versions} canDelete={() => false} onDelete={removeLinkVersion} busy={busy} showLatest={false}/></>
              : <><time>{dateLabel(doc.created_at)}</time><em className={Number(doc.size) > BIG_FILE ? 'cd-big' : ''}>{bytesLabel(doc.size)}</em><VersionChips versions={versions} canDelete={() => false} onDelete={removeLinkVersion} busy={busy}/></>}</span>
          {replacing?.key === key && <form className="cd-replace" onSubmit={saveReplacement}>
            <input type="url" value={replacing.url} onChange={event => setReplacing({ ...replacing, url: event.target.value })} placeholder="https://drive.google.com/file/d/…" required autoFocus aria-label="Drive 링크"/>
            <label className="cd-check"><input type="checkbox" checked={replacing.shared} onChange={event => setReplacing({ ...replacing, shared: event.target.checked })}/> 전체공유로 바꿨어요</label>
            <button type="submit" className="primary small" disabled={busy || !replacing.shared}>{versions?.length ? `V${nextVersion}로 넣기` : '링크 붙이기'}</button>
            <button type="button" className="ghost-button small" onClick={() => setReplacing(null)}>취소</button></form>}
        </div>
        <div className="company-document-actions">
          {doc.link ? <><a className="ghost-button" href={doc.url} target="_blank" rel="noopener noreferrer">열기</a>{canEditLinks && doc.needs_review && <button type="button" className="ghost-button" disabled={busy} onClick={() => run(() => updateLink(session, doc.id, { needs_review: false }), '분류를 확인했어요.')}>분류 맞음</button>}</>
            : <button type="button" className="ghost-button" onClick={() => download(doc)}>보기·내려받기</button>}
          {canEditLinks && <button type="button" className="ghost-button" disabled={busy} title="Drive에 올린 새 파일 링크를 다음 버전으로 넣어요" onClick={() => setReplacing(replacing?.key === key ? null : { key, doc, url: '', shared: false })}>{versions?.length ? `V${nextVersion} 링크` : 'Drive 링크로'}</button>}
          <DeleteMenu options={deleteOptions(doc, versions || [])} busy={busy} name={displayFileName(doc.name)}/>
        </div></DragItem>;
    })}</div> : <div className="empty-state document-empty">{filter === 'all' ? '아직 등록된 자료가 없어요. 위에서 구분을 고르고 파일을 올려 주세요.' : companyDocumentCategoryLabel(filter) + ' 자료가 없어요.'}</div>}
  </section>;
}
