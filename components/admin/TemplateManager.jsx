'use client';
// 양식 관리: 관리일지(기준 파일)·세부 청구내역·검토의견서 PPT 양식을 종류별 카드로. 올리기 전 검사, 버전 이력, 사용 중 바꾸기, 미리보기·내려받기, 기본 양식으로.
import { useCallback, useEffect, useState } from 'react';
import { TEMPLATE_KINDS, checkTemplate, deleteTemplate, listTemplates, setActiveTemplate, templateBytes, uploadTemplate } from '../../modules/templates';
import { downloadBlob } from '../../modules/exportXlsx';
import { formatDateTime } from '../../modules/format';
import './templates.css';

const MIME = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
const sizeText = bytes => (!bytes ? '' : bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(bytes / 1024)) + 'KB');

function KindCard({ kind, rows, session, busy, run }) {
  const active = rows.find(row => row.active);
  const [file, setFile] = useState(null), [note, setNote] = useState(''), [warnings, setWarnings] = useState(null);
  async function pick(next) { setFile(next); setWarnings(next ? await checkTemplate(kind.key, next) : null); }
  async function open(row) {
    const bytes = row ? await templateBytes(session, kind.key, row.id) : await fetch(kind.fallback).then(r => r.arrayBuffer());
    if (!bytes) throw new Error('파일을 읽지 못했어요.');
    downloadBlob(new Blob([bytes], { type: MIME[kind.ext] }), row ? row.file_name : `${kind.label}_기본양식.${kind.ext}`);
  }
  const blocking = warnings?.some(text => /\.(xlsx|pptx) 파일이어야|20MB|열지 못했어요|골라 주세요/.test(text));
  return <section className="tile tpl-card">
    <header><div><h3>{kind.label}</h3><p>{kind.hint}</p></div>
      <span className={'tpl-state' + (active ? ' own' : '')}>{active ? '올린 양식 사용 중' : '기본 양식 사용 중'}</span></header>
    <div className="tpl-current">
      <div><b>{active ? active.file_name : `기본 ${kind.label} 양식`}</b>
        <small>{active ? `${formatDateTime(active.created_at)} 올림${active.file_size ? ' · ' + sizeText(active.file_size) : ''}${active.note ? ' · ' + active.note : ''}` : '프로그램에 들어 있는 양식'}</small></div>
      <button type="button" className="ghost-button small" disabled={busy} onClick={() => run(() => open(active || null))}>미리보기·내려받기</button>
      {active && <button type="button" className="text-button" disabled={busy} onClick={() => run(() => setActiveTemplate(session, active, false), '기본 양식으로 되돌렸어요. 올린 파일은 이력에 남아 있어요.')}>기본 양식으로</button>}
    </div>
    <div className="tpl-upload">
      <label className="tpl-drop">{file ? <><b>{file.name}</b><small>{sizeText(file.size)}</small></> : <><b>새 양식 고르기</b><small>.{kind.ext} · 올리면 바로 이 양식을 써요</small></>}
        <input type="file" accept={'.' + kind.ext} hidden onChange={event => { pick(event.target.files[0] || null); event.target.value = ''; }} /></label>
      <input className="tpl-note" placeholder="메모 (예: 26년 4분기 양식, 12/11 제출본)" value={note} maxLength={200} onChange={event => setNote(event.target.value)} />
      <button type="button" className="primary" disabled={busy || !file || blocking}
        onClick={() => run(async () => { await uploadTemplate(session, kind.key, file, note); setFile(null); setNote(''); setWarnings(null); }, `${kind.label} 양식을 올리고 사용 중으로 바꿨어요.`)}>올리고 사용하기</button>
    </div>
    {warnings?.length > 0 && <ul className={'tpl-warn' + (blocking ? ' block' : '')}>{warnings.map(text => <li key={text}>{text}</li>)}</ul>}
    {warnings && !warnings.length && file && <p className="tpl-ok">양식 검사 통과 · 필요한 시트/칸이 모두 있어요.</p>}
    {rows.length > 0 && <details className="tpl-history"><summary>버전 이력 {rows.length}개</summary>
      <ol>{rows.map((row, index) => <li key={row.id} className={row.active ? 'on' : ''}>
        <span className="tpl-ver">v{rows.length - index}</span>
        <div><b>{row.file_name}</b><small>{formatDateTime(row.created_at)}{row.file_size ? ' · ' + sizeText(row.file_size) : ''}{row.note ? ' · ' + row.note : ''}</small></div>
        {row.active ? <span className="pill">사용 중</span> : <button type="button" className="text-button" disabled={busy} onClick={() => run(() => setActiveTemplate(session, row, true), `v${rows.length - index}을(를) 사용 중으로 바꿨어요.`)}>이 버전 쓰기</button>}
        <button type="button" className="text-button" disabled={busy} onClick={() => run(() => open(row))}>보기</button>
        <button type="button" className="text-button danger" disabled={busy} onClick={() => { if (window.confirm(`${row.file_name}을(를) 지울까요? 되돌릴 수 없어요.${row.active ? ' 지우면 기본 양식을 써요.' : ''}`)) run(() => deleteTemplate(session, row), '양식을 지웠어요.'); }}>삭제</button>
      </li>)}</ol></details>}
  </section>;
}

export default function TemplateManager({ session }) {
  const [rows, setRows] = useState([]), [busy, setBusy] = useState(false), [message, setMessage] = useState(null);
  const reload = useCallback(async () => { try { setRows(await listTemplates(session)); } catch (problem) { setMessage({ tone: 'error', text: problem.message }); } }, [session]);
  useEffect(() => { reload(); }, [reload]);
  async function run(task, done) {
    setBusy(true); setMessage(null);
    try { await task(); if (done) { setMessage({ tone: 'ok', text: done }); await reload(); } }
    catch (problem) { setMessage({ tone: 'error', text: problem.message || '처리하지 못했어요.' }); }
    finally { setBusy(false); }
  }
  return <div className="tpl-grid">
    {message && <p className={`alert ${message.tone}`} role="status">{message.text}</p>}
    {TEMPLATE_KINDS.map(kind => <KindCard key={kind.key} kind={kind} rows={rows.filter(row => row.key === kind.key)} session={session} busy={busy} run={run} />)}
  </div>;
}
