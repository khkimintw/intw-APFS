'use client';
// PPTX 미리보기: 슬라이드를 작은 WebP 썸네일로 보여 주고, 누르면 크게 넘겨 본다(←/→, Esc).
// 브라우저 안에서 modules/pptxRender.js로 그린다(서버 변환 없음). 실제 PowerPoint와 글꼴·줄바꿈이 조금 다를 수 있다.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pptxThumbnails, renderPptx } from '../../modules/pptxRender';
import './pptxPreview.css';

function SlideView({ deck, index }) {
  const frame = useRef(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return undefined;
    const fit = () => setScale(Math.min(el.clientWidth / deck.width, el.clientHeight / deck.height) || 0);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [deck]);
  useEffect(() => {
    const host = frame.current?.querySelector('.pptxp-stage');
    if (!host) return;
    host.replaceChildren(deck.slides[index]());
  }, [deck, index, scale]);
  return <div className="pptxp-frame" ref={frame}>
    <div className="pptxp-scaler" style={{ width: deck.width * scale, height: deck.height * scale }}>
      <div className="pptxp-stage" style={{ width: deck.width, height: deck.height, transform: `scale(${scale})` }} />
    </div>
  </div>;
}

/** @param {{ blob?: Blob, file?: Blob|ArrayBuffer, title?: string }} props */
export default function PptxPreview({ blob, file, title = '' }) {
  const source = blob || file;
  const [deck, setDeck] = useState(null);
  const [thumbs, setThumbs] = useState([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(-1);

  useEffect(() => {
    if (!source) return undefined;
    let alive = true, rendered = null;
    setDeck(null); setThumbs([]); setError(''); setOpen(-1);
    (async () => {
      try {
        rendered = await renderPptx(source);
        if (!alive) { rendered.dispose(); return; }
        setDeck(rendered);
        setThumbs(Array(rendered.slides.length).fill(undefined));
        await pptxThumbnails(null, { rendered, width: 320, onProgress: (done, _total, url) => { if (alive) setThumbs(list => { const next = [...list]; next[done - 1] = url ?? null; return next; }); } });
      } catch (err) {
        if (alive) setError(err?.message || '슬라이드를 그리지 못했어요.');
      }
    })();
    return () => { alive = false; rendered?.dispose(); };
  }, [source]);

  const close = useCallback(() => setOpen(-1), []);
  useEffect(() => {
    if (open < 0 || !deck) return undefined;
    const onKey = event => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
      else if (event.key === 'ArrowRight') setOpen(i => Math.min(deck.slides.length - 1, i + 1));
      else if (event.key === 'ArrowLeft') setOpen(i => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, deck, close]);

  if (error) return <p className="pptxp-error" role="alert">슬라이드 미리보기를 만들지 못했어요 · {error}</p>;
  const count = deck?.slides.length || 0;
  return <div className="pptxp">
    <div className="pptxp-head"><b>{title || '슬라이드 미리보기'}</b><span>{deck ? `${count}장 · 눌러서 크게 보기` : '슬라이드를 그리는 중…'}</span></div>
    <ol className="pptxp-grid" aria-label="슬라이드 썸네일">
      {(deck ? thumbs : [undefined, undefined, undefined, undefined]).map((url, i) => <li key={i}>
        <button type="button" className="pptxp-thumb" disabled={!deck} onClick={() => setOpen(i)} aria-label={`${i + 1}번 슬라이드 크게 보기`}
          style={deck ? { aspectRatio: `${deck.width} / ${deck.height}` } : undefined}>
          {url ? <img src={url} alt="" loading="lazy" /> : url === null && deck ? <MiniSlide deck={deck} index={i} /> : <span className="pptxp-skeleton" />}
        </button>
        <small>{i + 1}</small>
      </li>)}
    </ol>
    <p className="pptxp-note">브라우저에서 그린 미리보기라 글꼴·줄바꿈이 PowerPoint와 조금 다를 수 있어요.</p>
    {open >= 0 && deck && <div className="pptxp-modal" role="dialog" aria-modal="true" aria-label={`슬라이드 ${open + 1} / ${count}`} onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="pptxp-modal-box">
        <div className="pptxp-modal-head">
          <b>{open + 1} / {count}</b>
          <div>
            <button type="button" onClick={() => setOpen(i => Math.max(0, i - 1))} disabled={open === 0} aria-label="이전 슬라이드">‹</button>
            <button type="button" onClick={() => setOpen(i => Math.min(count - 1, i + 1))} disabled={open === count - 1} aria-label="다음 슬라이드">›</button>
            <button type="button" onClick={close} aria-label="닫기">✕</button>
          </div>
        </div>
        <SlideView deck={deck} index={open} />
        <ol className="pptxp-strip">{thumbs.map((url, i) => <li key={i}><button type="button" aria-current={i === open} onClick={() => setOpen(i)} aria-label={`${i + 1}번 슬라이드`}>{url ? <img src={url} alt="" /> : <span>{i + 1}</span>}</button></li>)}</ol>
      </div>
    </div>}
  </div>;
}

// 썸네일 이미지를 못 만든 장은 HTML을 작게 줄여 보여 준다.
function MiniSlide({ deck, index }) {
  const host = useRef(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const scale = el.clientWidth / deck.width || 0.25;
    const slide = deck.slides[index]();
    slide.style.transform = `scale(${scale})`; slide.style.transformOrigin = '0 0';
    el.replaceChildren(slide);
  }, [deck, index]);
  return <span className="pptxp-mini" ref={host} />;
}
