'use client';
import { useEffect, useRef, useState } from 'react';
import Avatar, { forgetAvatar } from '../Avatar';
import Icon from '../Icons';
import { apiRequest } from '../../modules/api';
import { avatarOriginalError } from '../../modules/people';
import { CROP_SIZE, cropToBlob, drawCrop, loadImage, removeAvatarObject, uploadAvatarBlob } from '../../modules/avatarUpload';

// 사진 바꾸기: 파일 고르기 → 자르기(확대·위치) → 저장. 1MB가 넘는 원본은 바로 거절한다.
export default function AvatarEditor({ person, session, isSelf, onChanged, size = 96 }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [crop, setCrop] = useState(null);
  const input = useRef(null);
  const endpoint = isSelf ? '/me' : '/people/' + person.id;
  async function choose(event) {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    const problem = avatarOriginalError(file);
    if (problem) { setError(problem); return; }
    setError('');
    try { setCrop(await loadImage(file)); } catch (e) { setError(e.message); }
  }
  async function save(blob) {
    setBusy(true); setError('');
    try {
      const old = person.avatar_path;
      const path = await uploadAvatarBlob(session, person.id, blob);
      await apiRequest(session, endpoint, { method: 'PATCH', body: { avatar_path: path } });
      forgetAvatar(old); removeAvatarObject(session, old);
      setCrop(null); onChanged?.({ avatar_path: path });
    } catch (e) { setError(e.message || '사진을 저장하지 못했어요.'); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!person.avatar_path || !window.confirm('프로필 사진을 지울까요? 이름 첫 글자가 대신 표시돼요.')) return;
    setBusy(true); setError('');
    try {
      await apiRequest(session, endpoint, { method: 'PATCH', body: { avatar_path: null } });
      removeAvatarObject(session, person.avatar_path); forgetAvatar(person.avatar_path);
      onChanged?.({ avatar_path: null });
    } catch (e) { setError(e.message || '사진을 지우지 못했어요.'); }
    finally { setBusy(false); }
  }
  return <div className="avatar-editor">
    <Avatar person={person} session={session} size={size} />
    <div className="avatar-actions">
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={choose} />
      <button type="button" className="ghost-button" disabled={busy} onClick={() => input.current?.click()}><Icon name="camera" size={16} /> 사진 바꾸기</button>
      {person.avatar_path && <button type="button" className="text-button" disabled={busy} onClick={remove}>사진 지우기</button>}
      <small>JPG·PNG·WEBP, 1MB 이하</small>
      {error && <p className="err-text" role="alert">{error}</p>}
    </div>
    {crop && <CropDialog image={crop} busy={busy} onCancel={() => { URL.revokeObjectURL(crop.url); setCrop(null); }} onSave={save} />}
  </div>;
}

function CropDialog({ image, busy, onCancel, onSave }) {
  const canvas = useRef(null), drag = useRef(null);
  const [crop, setCrop] = useState({ zoom: 1, offsetX: 0, offsetY: 0 }), [error, setError] = useState('');
  useEffect(() => { if (canvas.current) drawCrop(canvas.current, image.img, crop, 280); }, [crop, image]);
  useEffect(() => { const esc = event => { if (event.key === 'Escape' && !busy) onCancel(); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [busy, onCancel]);
  const set = patch => setCrop(current => ({ ...current, ...patch }));
  const clamp = value => Math.max(-1, Math.min(1, value));
  async function submit() {
    setError('');
    try { await onSave(await cropToBlob(image.img, crop)); } catch (e) { setError(e.message); }
  }
  return <div className="modal-back" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
    <div className="modal crop-modal" role="dialog" aria-modal="true" aria-labelledby="crop-title">
      <h2 id="crop-title">사진 자르기</h2>
      <p className="sub">끌어서 위치를 맞추고, 아래 막대로 크기를 조절하세요.</p>
      <div className="crop-stage">
        <canvas ref={canvas} width={280} height={280} aria-label="잘린 사진 미리보기"
          onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, y: event.clientY, ...crop }; }}
          onPointerMove={event => { if (!drag.current) return; const dx = (event.clientX - drag.current.x) / 140, dy = (event.clientY - drag.current.y) / 140; set({ offsetX: clamp(drag.current.offsetX - dx), offsetY: clamp(drag.current.offsetY - dy) }); }}
          onPointerUp={() => { drag.current = null; }} />
        <span className="crop-ring" aria-hidden="true" />
      </div>
      <div className="crop-controls">
        <label>크기<input type="range" min="1" max="3" step="0.05" value={crop.zoom} onChange={event => set({ zoom: Number(event.target.value) })} /></label>
        <label>좌우<input type="range" min="-1" max="1" step="0.05" value={crop.offsetX} onChange={event => set({ offsetX: Number(event.target.value) })} /></label>
        <label>상하<input type="range" min="-1" max="1" step="0.05" value={crop.offsetY} onChange={event => set({ offsetY: Number(event.target.value) })} /></label>
      </div>
      {error && <p className="err-text" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="ghost-button" disabled={busy} onClick={onCancel}>취소</button><button type="button" className="primary" disabled={busy} onClick={submit}>{busy ? '저장 중…' : '이 사진으로 저장'}</button></div>
      <small className="sub">저장하면 {CROP_SIZE}px 정사각형으로 줄여서 올려요.</small>
    </div>
  </div>;
}
