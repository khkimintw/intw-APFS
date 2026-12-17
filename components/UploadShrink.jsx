'use client';

// 올릴 때 용량 줄이기: 관리자 설정(자동/올리는 사람이 고르기/끄기)을 읽고, 올리는 화면의 체크와 실제 줄이기를 묶는다.
import { useEffect, useState } from 'react';
import { apiRequest } from '../modules/api';
import { DEFAULT_SHRINK_MODE, SHRINK_MODES, cleanShrinkMode, mb, shrinkUpload, shrinkable } from '../modules/uploadShrink';
import './uploadShrink.css';

/** 사이트 설정의 용량 줄이기 방식과, 이번 올리기에 줄일지(체크) */
export function useShrinkOption(session) {
  const [mode, setMode] = useState(DEFAULT_SHRINK_MODE);
  const [checked, setChecked] = useState(true);
  useEffect(() => {
    let alive = true;
    apiRequest(session, '/settings/site').then(out => { if (alive) setMode(cleanShrinkMode(out?.upload_compress)); }).catch(() => {});
    return () => { alive = false; };
  }, [session]);
  return { mode, checked, setChecked, enabled: mode === 'auto' || (mode === 'ask' && checked) };
}

/** 올리는 화면에 보이는 체크(관리자가 '올리는 사람이 고르기'로 둔 경우만) */
export function ShrinkCheck({ option, disabled }) {
  if (option.mode !== 'ask') return option.mode === 'auto' ? <small className="shrink-note">1MB 넘는 PDF·PPT·Word·HWPX는 사진을 줄여 가볍게 올려요(글자·표는 그대로).</small> : null;
  return <label className="shrink-check" onClick={event => event.stopPropagation()}>
    <input type="checkbox" checked={option.checked} disabled={disabled} onChange={event => option.setChecked(event.target.checked)}/>
    용량 줄여서 올리기 <small>(PDF·PPT·Word·HWPX 안 사진만 줄이고 글자·표는 그대로)</small>
  </label>;
}

/**
 * 올리기 전에 파일들을 줄인다. onStep(index, file)로 진행을 알린다.
 * @returns {Promise<{files: File[], saved: {name:string,before:number,after:number}[]}>}
 */
export async function prepareUploads(list, enabled, onStep) {
  const files = [], saved = [];
  for (const [index, file] of list.entries()) {
    if (!enabled || !shrinkable(file)) { files.push(file); continue; }
    onStep?.(index, file);
    const out = await shrinkUpload(file);
    if (out) { files.push(out.file); saved.push({ name: file.name, before: out.before, after: out.after }); }
    else files.push(file);
  }
  return { files, saved };
}

export function savedText(saved) {
  if (!saved.length) return '';
  const before = saved.reduce((sum, item) => sum + item.before, 0), after = saved.reduce((sum, item) => sum + item.after, 0);
  return ` 용량을 줄였어요: ${saved.length === 1 ? saved[0].name + ' ' : saved.length + '개 '}${mb(before)} → ${mb(after)}.`;
}

/** 관리자 설정 카드 */
export function ShrinkSetting({ session }) {
  const [mode, setMode] = useState(null), [busy, setBusy] = useState(false), [note, setNote] = useState('');
  useEffect(() => { apiRequest(session, '/settings/site').then(out => setMode(cleanShrinkMode(out?.upload_compress))).catch(error => setNote(error.message)); }, [session]);
  async function choose(next) {
    if (busy || next === mode) return;
    setBusy(true); setNote('');
    try { const out = await apiRequest(session, '/settings/site', { method: 'PUT', body: { upload_compress: next } }); setMode(cleanShrinkMode(out?.upload_compress)); setNote('바꿨어요. 다음에 올리는 파일부터 적용돼요.'); }
    catch (error) { setNote(error.message); }
    finally { setBusy(false); }
  }
  return <section className="shrink-setting" aria-labelledby="shrink-setting-title">
    <div><b id="shrink-setting-title">올릴 때 용량 줄이기</b><span>컨설턴트·헤드·관리자가 경영체 자료나 보고서를 올릴 때 적용돼요. 한글 옛 형식(HWP)·엑셀은 그대로 올라가요.</span></div>
    <div className="shrink-modes" role="radiogroup" aria-label="올릴 때 용량 줄이기">
      {SHRINK_MODES.map(([id, label, help]) => <button key={id} type="button" role="radio" aria-checked={mode === id} className={mode === id ? 'on' : ''} disabled={busy || !mode} onClick={() => choose(id)}>
        <b>{label}{id === DEFAULT_SHRINK_MODE ? ' · 기본' : ''}</b><small>{help}</small></button>)}
    </div>
    {note && <p className="form-message" role="status">{note}</p>}
  </section>;
}
