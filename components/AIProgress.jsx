'use client';
import { useEffect, useRef, useState } from 'react';

const ACTIVE_MS = 5 * 60000;
export const isActiveRun = run => ['queued', 'running'].includes(run?.status) && Date.now() - Date.parse(run.started_at) < ACTIVE_MS;

// 최근 완료된 분석들의 소요시간 중앙값으로 예상시간을 잡는다(20초~4분, 기록 없으면 60초).
export function estimateMs(runs = []) {
  const durations = runs.filter(run => run.status === 'completed' && run.finished_at && run.started_at)
    .map(run => Date.parse(run.finished_at) - Date.parse(run.started_at)).filter(ms => ms > 3000 && ms < 600000)
    .sort((a, b) => a - b).slice(-20);
  if (!durations.length) return 60000;
  const mid = durations[Math.floor(durations.length / 2)];
  return Math.min(240000, Math.max(20000, mid));
}
export const estimateFor = (run, runs) => run?.simulate_ms || estimateMs(runs);
export const clock = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export function stageOf(run, elapsed, estimate) {
  if (run?.status === 'queued') return '분석 순서를 기다리는 중';
  const f = elapsed / estimate;
  return f < 0.2 ? '자료를 읽는 중' : f < 0.75 ? '평가 기준에 맞춰 검토하는 중' : f < 1.1 ? '보고서를 정리하는 중' : '거의 끝났어요 · 조금만 더 기다려 주세요';
}
export function remainingText(elapsed, estimate) {
  const left = estimate - elapsed;
  if (left <= 5000) return '곧 완료';
  return left < 60000 ? `약 ${Math.ceil(left / 10000) * 10}초 남음` : `약 ${Math.round(left / 60000)}분 남음`;
}
// 진행률은 예상시간까지 90%로 천천히 차오르고, 넘어서면 97%까지 느리게 접근한다.
export const progressOf = (elapsed, estimate) => elapsed < estimate ? 90 * elapsed / estimate : 90 + 7 * (1 - Math.exp(-(elapsed - estimate) / estimate));

export function useNow(active, every = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!active) return; setNow(Date.now()); const id = setInterval(() => setNow(Date.now()), every); return () => clearInterval(id); }, [active, every]);
  return now;
}

// 표 안에 넣는 작은 상태: "● 만드는 중 0:42"
export function AIRunInline({ run, estimate }) {
  const active = isActiveRun(run);
  const now = useNow(active);
  if (!active) return null;
  const elapsed = now - Date.parse(run.started_at);
  return <span className="ai-inline" title={remainingText(elapsed, estimate)}><i className="ai-spinner" aria-hidden="true" />{run.status === 'queued' ? '대기' : '분석 중'} <b>{clock(elapsed)}</b>
    <span className="ai-inline-bar" aria-hidden="true"><span style={{ width: progressOf(elapsed, estimate) + '%' }} /></span></span>;
}

// 상세 화면의 큰 진행 카드
export function AIRunProgress({ run, estimate, note }) {
  const now = useNow(isActiveRun(run));
  const elapsed = now - Date.parse(run.started_at);
  const pct = progressOf(elapsed, estimate);
  return <div className="ai-progress-card" role="status" aria-live="polite">
    <div className="ai-progress-top"><i className="ai-spinner" aria-hidden="true" /><b>{stageOf(run, elapsed, estimate)}</b><span className="ai-progress-time">{clock(elapsed)} 경과 · {remainingText(elapsed, estimate)}</span></div>
    <div className="ai-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}><span style={{ width: pct + '%' }} /></div>
    <small>{note || `예상 소요 약 ${clock(estimate)} (최근 분석 기준) · 다른 화면으로 이동해도 계속 진행되고, 끝나면 알려드려요.`}</small>
  </div>;
}

// 모든 화면 상단에 뜨는 진행 바 + 완료 알림
export function AIRunTracker({ runs = [], companies = [], onOpen, onRetry }) {
  const active = runs.filter(isActiveRun);
  const now = useNow(active.length > 0);
  const seen = useRef(null);
  const [done, setDone] = useState([]);
  useEffect(() => {
    const ids = new Set(active.map(run => run.id));
    if (seen.current) {
      const finished = runs.filter(run => seen.current.has(run.id) && !ids.has(run.id) && ['completed', 'failed'].includes(run.status));
      if (finished.length) setDone(items => [...finished, ...items].slice(0, 3));
    }
    seen.current = ids;
  }, [runs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!done.length) return; const id = setTimeout(() => setDone(items => items.slice(0, -1)), 20000); return () => clearTimeout(id); }, [done]);
  const name = id => companies.find(company => company.id === id)?.business_name || '경영체';
  const open = id => { const company = companies.find(item => item.id === id); if (company) onOpen?.(company); };
  if (!active.length && !done.length) return null;
  const first = active[0];
  const elapsed = first ? now - Date.parse(first.started_at) : 0;
  const eta = estimateFor(first, runs);
  return <div className="ai-tracker" aria-live="polite">
    {first && <button type="button" className="ai-tracker-run" onClick={() => open(first.company_id)}>
      <i className="ai-spinner" aria-hidden="true" />
      <span className="ai-tracker-text"><b>사수래 AI 분석 중</b> · {name(first.company_id)}{active.length > 1 ? ` 외 ${active.length - 1}곳` : ''}</span>
      <span className="ai-tracker-time">{clock(elapsed)} 경과 · {remainingText(elapsed, eta)}</span>
      <span className="ai-tracker-bar" aria-hidden="true"><span style={{ width: progressOf(elapsed, eta) + '%' }} /></span>
      <span className="ai-tracker-go">보기 ›</span>
    </button>}
    {done.map(run => <div key={run.id} className={`ai-tracker-done ${run.status}`}>
      <span>{run.status === 'completed' ? '✓ 분석 완료' : '분석 실패'} · <b>{name(run.company_id)}</b></span>
      <button type="button" className="text-button" onClick={() => { if (run.status === 'failed') onRetry?.(run.company_id); open(run.company_id); setDone(items => items.filter(item => item.id !== run.id)); }}>{run.status === 'completed' ? '보고서 보기' : '다시 시도'}</button>
      <button type="button" className="ai-tracker-close" aria-label="닫기" onClick={() => setDone(items => items.filter(item => item.id !== run.id))}>×</button>
    </div>)}
  </div>;
}
