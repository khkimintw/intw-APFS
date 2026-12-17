'use client';
// 관리자 › 자료·산출물 관리: 올라온 파일(받은 자료)·사수래 AI 보고서·검토의견서를 한 표로 모아
// 오늘/이번 주 것을 훑어보고, 내려받아(여러 개는 ZIP) 인트윈 Google Drive에 올린 뒤 링크로 바꾸고,
// 링크가 생긴 파일은 저장소에서 지워 Supabase를 가볍게 한다.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { downloadBlob } from '../../modules/exportXlsx';
import { downloadPdfReport, reportMarkdown } from '../../modules/aiReportExport';
import { companyDocumentCategoryLabel, downloadCompanyDocument } from '../../modules/companyDocuments';
import { listAllPseudoFiles, readPseudoFile, removePseudoFile } from '../../modules/pseudoCompanyFiles';
import { readPseudoData } from '../../modules/pseudoApi';
import { apiRequest, readAnalysisRuns } from '../../modules/api';
import { aiReport, reviewFile } from '../../modules/companyOutputs';
import { SHARE_GUIDE, addLink, deleteLink, groupVersions, listLinks } from '../../modules/fileLinks';
import { formatDateTime } from '../../modules/format';
import '../companyDocuments.css';
import './fileManager.css';
import { ShrinkSetting } from '../UploadShrink';

const KIND = { doc: '받은 자료', ai: 'AI 보고서', review: '검토의견서', link: 'Drive 링크' };
const PERIODS = [['today', '오늘'], ['7', '7일'], ['30', '30일'], ['all', '전체']];
const sizeText = bytes => (!bytes ? '—' : bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(bytes / 1024)) + 'KB');
const fileName = value => String(value || '').split('/').pop().replace(/^[0-9a-f-]{36}__/i, '').replace(/^\d{10,}-/, '');
const sinceOf = period => {
  if (period === 'all') return null;
  const date = new Date();
  if (period === 'today') date.setHours(0, 0, 0, 0); else date.setDate(date.getDate() - Number(period));
  return date.toISOString();
};

async function loadReal(session, since) {
  const [files, usage, runs, reviews, companies] = await Promise.all([
    supabase.rpc('admin_file_overview', { since }),
    supabase.rpc('admin_storage_usage'),
    (() => { let q = supabase.from('company_ai_report_runs').select('id,company_id,status,started_at,finished_at,actor_id').eq('status', 'completed').not('company_id', 'is', null).order('started_at', { ascending: false }).limit(500); if (since) q = q.gte('started_at', since); return q; })(),
    (() => { let q = supabase.from('review_opinion_runs').select('id,company_id,company_name,ppt_name,ppt_path,pdf_name,pdf_path,created_at,created_by').order('created_at', { ascending: false }).limit(500); if (since) q = q.gte('created_at', since); return q; })(),
    supabase.from('companies').select('id,business_name'),
  ]);
  for (const res of [files, usage, runs, reviews, companies]) if (res.error) throw new Error('목록을 읽지 못했어요. 관리자 권한과 연결을 확인해 주세요.');
  const names = Object.fromEntries((companies.data || []).map(row => [row.id, row.business_name]));
  const items = [];
  for (const row of files.data || []) {
    if (row.bucket !== 'company-documents') continue;
    items.push({ key: 'doc:' + row.path, kind: 'doc', companyId: row.company_id, companyName: row.company_name || names[row.company_id] || '(경영체 없음)', name: fileName(row.path), size: Number(row.size), created_at: row.created_at,
      owner: row.owner_name, category: row.category, sourceKind: 'file', sourceRef: row.path, path: row.path });
  }
  for (const run of runs.data || []) items.push({ key: 'ai:' + run.id, kind: 'ai', companyId: run.company_id, companyName: names[run.company_id] || '—', name: '사수래 AI 검토 보고서', size: 0, created_at: run.finished_at || run.started_at, category: 'ai_report', sourceKind: 'ai_report', sourceRef: run.id, run });
  const reviewSizes = Object.fromEntries((files.data || []).filter(row => row.bucket === 'review-opinions').map(row => [row.path, Number(row.size)]));
  for (const row of reviews.data || []) items.push({ key: 'review:' + row.id, kind: 'review', companyId: row.company_id, companyName: row.company_name || names[row.company_id] || '—', name: row.ppt_name || '검토의견서', size: (reviewSizes[row.ppt_path] || 0) + (reviewSizes[row.pdf_path] || 0), created_at: row.created_at, category: 'review_opinion', sourceKind: 'review_opinion', sourceRef: row.id, review: { ...row, has_ppt: !!row.ppt_path, has_pdf: !!row.pdf_path } });
  return { items, usage: usage.data || [] };
}

async function loadPseudo(session, since) {
  const data = readPseudoData();
  const names = Object.fromEntries((data.companies || []).map(row => [row.id, row.business_name]));
  const [files, runs] = await Promise.all([listAllPseudoFiles(session).catch(() => []), readAnalysisRuns(session).catch(() => [])]);
  const local = await apiRequest(session, '/pseudo-ai-runs').catch(() => []);
  const after = value => !since || String(value) >= since;
  const items = [];
  for (const row of files) if (after(row.created_at)) items.push({ key: 'doc:' + row.id, kind: 'doc', companyId: row.company_id, companyName: names[row.company_id] || '(가상 경영체)', name: row.name, size: row.size, created_at: row.created_at, owner: '나(가상)', category: row.category, sourceKind: 'file', sourceRef: row.id, pseudoFile: row });
  for (const run of [...(Array.isArray(runs) ? runs : []), ...(Array.isArray(local) ? local : [])]) {
    if (run.status !== 'completed' || !after(run.finished_at || run.started_at)) continue;
    items.push({ key: 'ai:' + run.id, kind: 'ai', companyId: run.company_id, companyName: names[run.company_id] || '(가상 경영체)', name: '사수래 AI 검토 보고서' + (run.simulated ? ' (체험)' : ''), size: 0, created_at: run.finished_at || run.started_at, category: 'ai_report', sourceKind: 'ai_report', sourceRef: run.id, run });
  }
  const bytes = files.reduce((sum, row) => sum + Number(row.size || 0), 0);
  return { items, usage: [{ bucket: '이 브라우저(가상 화면)', files: files.length, bytes }] };
}

export default function FileManager({ session, profile }) {
  const pseudo = !!session?.pseudoMode;
  const [period, setPeriod] = useState('7');
  const [kind, setKind] = useState('all');
  const [linkState, setLinkState] = useState('all');
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [links, setLinks] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [editing, setEditing] = useState(null); // {key, url, shared}

  const refresh = useCallback(async () => {
    setMessage('');
    try {
      const since = sinceOf(period);
      const [loaded, linkRows] = await Promise.all([pseudo ? loadPseudo(session, since) : loadReal(session, since), listLinks(session).catch(() => [])]);
      setData(loaded); setLinks(linkRows); setPicked(new Set());
    } catch (error) { setMessage(error.message); setData({ items: [], usage: [] }); }
  }, [period, pseudo, session?.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { refresh(); }, [refresh]);

  const versionsBy = useMemo(() => {
    const map = {};
    for (const list of groupVersions(links).values()) if (list[0].source_kind && list[0].source_ref) map[`${list[0].source_kind}:${list[0].source_ref}`] = list;
    return map;
  }, [links]);
  const rows = useMemo(() => {
    const text = query.trim().toLowerCase();
    return (data?.items || []).map(item => ({ ...item, versions: versionsBy[`${item.sourceKind}:${item.sourceRef}`] || [] }))
      .filter(item => kind === 'all' || item.kind === kind)
      .filter(item => linkState === 'all' || (linkState === 'none' ? !item.versions.length : item.versions.length))
      .filter(item => !text || `${item.companyName} ${item.name} ${item.owner || ''}`.toLowerCase().includes(text))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }, [data, versionsBy, kind, linkState, query]);
  const summary = useMemo(() => {
    const items = data?.items || [];
    const today = sinceOf('today');
    return { today: items.filter(item => String(item.created_at) >= today).length, noLink: items.filter(item => !versionsBy[`${item.sourceKind}:${item.sourceRef}`]?.length).length,
      bigNoLink: items.filter(item => item.kind === 'doc' && item.size > 5 * 1048576 && !versionsBy[`file:${item.sourceRef}`]?.length).length };
  }, [data, versionsBy]);

  async function act(work, done) {
    if (busy) return;
    setBusy(true); setMessage('');
    try { await work(); if (done) setMessage(done); }
    catch (error) { setMessage(error.message || '처리하지 못했어요.'); }
    finally { setBusy(false); }
  }
  async function blobOf(item) {
    if (item.kind === 'doc') return { blob: item.pseudoFile ? await readPseudoFile(session, item.companyId, item.pseudoFile.id) : await downloadCompanyDocument(item.path), name: item.name };
    if (item.kind === 'review') return reviewFile(session, { id: item.companyId }, item.review, 'ppt', profile);
    const report = await aiReport(session, { id: item.companyId }, item.run);
    return { blob: new Blob([reportMarkdown(report)], { type: 'text/markdown;charset=utf-8' }), name: `${item.companyName}_사수래AI.md` };
  }
  const download = item => act(async () => {
    if (item.kind === 'ai') { await downloadPdfReport(await aiReport(session, { id: item.companyId }, item.run), `${item.companyName}_사수래AI`); return; }
    const { blob, name } = await blobOf(item);
    downloadBlob(blob, name);
  });
  const downloadPicked = () => act(async () => {
    const chosen = rows.filter(item => picked.has(item.key)).slice(0, 40);
    if (!chosen.length) throw new Error('내려받을 항목을 골라 주세요.');
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    const used = new Set();
    for (const item of chosen) {
      const { blob, name } = await blobOf(item);
      let path = `${String(item.companyName).replace(/[\\/:*?"<>|]/g, '_')}/${KIND[item.kind]}/${String(name).replace(/[\\/:*?"<>|]/g, '_')}`;
      for (let n = 2; used.has(path); n++) path = path.replace(/(\.[^.]+)?$/, `_${n}$1`);
      used.add(path); zip.file(path, blob);
    }
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    downloadBlob(await zip.generateAsync({ type: 'blob' }), `자료모음_${stamp}.zip`, { note: `${chosen.length}개를 경영체/종류별 폴더로 묶었어요. 이대로 인트윈 Drive에 올린 뒤 각 행의 ‘Drive 링크’로 바꿔 주세요.` });
  });
  const saveLink = item => act(async () => {
    if (!editing.shared) throw new Error('Drive에서 전체공유로 바꿨는지 확인하고 체크해 주세요.');
    await addLink(session, { companyId: item.companyId, category: item.kind === 'doc' ? item.category : item.category, title: item.kind === 'doc' ? item.name : `${item.companyName}_${KIND[item.kind]}`, url: editing.url, sourceKind: item.sourceKind, sourceRef: item.sourceRef, userId: profile?.id });
    setEditing(null); await refresh();
  }, 'Drive 링크를 새 버전으로 넣었어요.');
  const removeVersion = link => { if (!window.confirm(`링크 V${link.version || 1}을(를) 지울까요? Drive 원본은 그대로 남아요.`)) return; act(async () => { await deleteLink(session, link.id); await refresh(); }, '링크를 지웠어요.'); };
  const purge = item => {
    if (!item.versions.length) return;
    if (!window.confirm(`‘${item.name}’ 파일을 저장소에서 지울까요?\n\nDrive 링크 V${item.versions[0].version || 1}만 남고, 파일은 되돌릴 수 없어요. 링크가 전체공유로 잘 열리는지 먼저 확인해 주세요.`)) return;
    act(async () => {
      if (item.pseudoFile) await removePseudoFile(session, item.companyId, item.pseudoFile.id);
      else { const { error } = await supabase.storage.from('company-documents').remove([item.path]); if (error) throw new Error('저장소에서 지우지 못했어요.'); }
      await refresh();
    }, '저장소 파일을 지웠어요. 이제 링크로만 열려요.');
  };
  const togglePick = key => setPicked(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const allPicked = rows.length > 0 && rows.every(item => picked.has(item.key));

  return <div className="fm">
    <ShrinkSetting session={session}/>
    <section className="fm-top">
      <dl className="cd-stats fm-stats">
        <div><dt>{PERIODS.find(([id]) => id === period)[1]} 올라온 것</dt><dd>{data?.items.length ?? '…'}</dd></div>
        <div><dt>오늘</dt><dd>{data ? summary.today : '…'}</dd></div>
        <div><dt>링크 없음</dt><dd>{data ? summary.noLink : '…'}</dd></div>
        <div><dt>5MB 넘는 파일(링크 없음)</dt><dd className={summary.bigNoLink ? 'warn' : ''}>{data ? summary.bigNoLink : '…'}</dd></div>
      </dl>
      <div className="fm-usage">{(data?.usage || []).map(row => <span key={row.bucket}><b>{row.bucket}</b> {Number(row.files)}개 · {sizeText(Number(row.bytes))}</span>)}</div>
    </section>
    <details className="co-guide"><summary>가볍게 쓰는 순서 · 전체공유 필수</summary><p>① 기간을 고르고 링크 없는 것만 본다 → ② 골라서 ‘ZIP으로 내려받기’ → ③ 인트윈 Google Drive에 올리고 공유를 ‘링크가 있는 모든 사용자’로 → ④ 각 행 ‘Drive 링크’에 붙여 넣기(V1, V2 …) → ⑤ 링크가 잘 열리면 ‘저장소에서 지우기’. 사수래 AI는 링크(전체공유)로도 파일을 읽어요. {SHARE_GUIDE}</p></details>

    <div className="fm-filters">
      <div className="cd-mode" role="tablist" aria-label="기간">{PERIODS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={period === id} className={period === id ? 'on' : ''} onClick={() => setPeriod(id)}>{label}</button>)}</div>
      <select value={kind} onChange={event => setKind(event.target.value)} aria-label="종류"><option value="all">모든 종류</option><option value="doc">받은 자료</option><option value="ai">AI 보고서</option><option value="review">검토의견서</option></select>
      <select value={linkState} onChange={event => setLinkState(event.target.value)} aria-label="링크"><option value="all">링크 전체</option><option value="none">링크 없음</option><option value="has">링크 있음</option></select>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="경영체·파일·올린 사람 찾기" aria-label="찾기"/>
      <button type="button" className="ghost-button" disabled={busy} onClick={refresh}>새로고침</button>
      <button type="button" className="primary" disabled={busy || !picked.size} onClick={downloadPicked}>{picked.size ? `${picked.size}개 ZIP으로 내려받기` : 'ZIP으로 내려받기'}</button>
    </div>
    {message && <p className="form-message" role="status">{message}</p>}

    {!data ? <div className="progress-box compact-progress" role="status"><progress aria-label="목록 불러오는 중"/><span>목록 불러오는 중…</span></div>
      : rows.length ? <div className="table-wrap"><table className="fm-table">
        <thead><tr><th scope="col"><input type="checkbox" aria-label="모두 고르기" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map(item => item.key)))}/></th><th scope="col">올린 때</th><th scope="col">경영체</th><th scope="col">종류</th><th scope="col">이름</th><th scope="col">크기</th><th scope="col">Drive 링크</th><th scope="col"><span className="sr-only">작업</span></th></tr></thead>
        <tbody>{rows.map(item => <tr key={item.key} className={item.versions.length ? 'linked' : ''}>
          <td><input type="checkbox" aria-label={item.name + ' 고르기'} checked={picked.has(item.key)} onChange={() => togglePick(item.key)}/></td>
          <td className="fm-date">{formatDateTime(item.created_at, '—')}{item.owner && <small>{item.owner}</small>}</td>
          <td className="fm-company">{item.companyName}</td>
          <td><span className={'fm-kind ' + item.kind}>{KIND[item.kind]}</span>{item.kind === 'doc' && <small className="fm-cat">{companyDocumentCategoryLabel(item.category)}</small>}</td>
          <td className="fm-name" title={item.name}>{item.name}</td>
          <td className={'fm-size' + (item.size > 5 * 1048576 ? ' big' : '')}>{sizeText(item.size)}</td>
          <td className="fm-link">
            {item.versions[0] ? <a className="doc-drive-chip" href={item.versions[0].url} target="_blank" rel="noopener noreferrer">Drive V{item.versions[0].version || 1}</a> : <span className="co-nolink">없음</span>}
            {item.versions.length > 1 && <details className="doc-older"><summary>이전 {item.versions.length - 1}</summary><div>{item.versions.slice(1).map(link => <span key={link.id}><a href={link.url} target="_blank" rel="noopener noreferrer">V{link.version || 1}</a><button type="button" className="text-button danger" disabled={busy} onClick={() => removeVersion(link)}>지우기</button></span>)}</div></details>}
            {editing?.key === item.key && <form className="cd-replace" onSubmit={event => { event.preventDefault(); saveLink(item); }}>
              <input type="url" value={editing.url} onChange={event => setEditing({ ...editing, url: event.target.value })} placeholder="https://drive.google.com/file/d/…" required autoFocus aria-label="Drive 링크"/>
              <label className="cd-check"><input type="checkbox" checked={editing.shared} onChange={event => setEditing({ ...editing, shared: event.target.checked })}/> 전체공유</label>
              <button type="submit" className="primary small" disabled={busy || !editing.shared}>V{(item.versions[0]?.version || 0) + 1}로 넣기</button>
              {item.versions[0] && <button type="button" className="ghost-button small danger-button" disabled={busy} onClick={() => removeVersion(item.versions[0])}>V{item.versions[0].version || 1} 지우기</button>}
              <button type="button" className="ghost-button small" onClick={() => setEditing(null)}>잠그기</button></form>}
          </td>
          <td className="fm-actions">
            <button type="button" className="ghost-button small" disabled={busy} onClick={() => download(item)}>{item.kind === 'ai' ? '미리보기·PDF' : '보기·내려받기'}</button>
            <button type="button" className="ghost-button small" disabled={busy} onClick={() => setEditing(editing?.key === item.key ? null : { key: item.key, url: '', shared: false })}>{item.versions.length ? '🔒 링크 고치기' : 'Drive 링크'}</button>
            {item.kind === 'doc' && item.versions.length > 0 && <button type="button" className="ghost-button small danger-button" disabled={busy} onClick={() => purge(item)}>저장소에서 지우기</button>}
          </td>
        </tr>)}</tbody></table></div>
        : <p className="empty-state">이 조건에 맞는 자료가 없어요.</p>}
  </div>;
}
