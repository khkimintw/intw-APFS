'use client';
import { useEffect, useMemo, useState } from 'react';
import { PersonName } from '../people/PersonName';
import { apiRequest } from '../../modules/api';
import { KPI_IDS, ADJUST_MODES, PACING, computeKpis, adjustedCount, kpiInput } from '../../modules/kpiSettings';
import { formatDateTime } from '../../modules/format';

const FIELD = { year_target: '연간 목표', monthly_target: '월 목표', pacing: '월 목표 방식', adjust_mode: '수기 보정', adjust_value: '보정 숫자', adjust_note: '보정 메모', count_unnumbered_ir: '번호 없는 IR 세기' };
const MODE = Object.fromEntries(ADJUST_MODES), PACE = Object.fromEntries(PACING);
const show = (key, value) => value == null || value === '' ? '비어 있음' : key === 'adjust_mode' ? MODE[value] || value : key === 'pacing' ? PACE[value] || value : typeof value === 'boolean' ? (value ? '셈' : '안 셈') : String(value);
const draftOf = s => ({ year_target: String(s.year_target ?? ''), monthly_target: s.monthly_target == null ? '' : String(s.monthly_target), pacing: s.pacing || 'fixed',
  adjust_mode: s.adjust_mode || 'none', adjust_value: String(s.adjust_value ?? 0), adjust_note: s.adjust_note || '', count_unnumbered_ir: !!s.count_unnumbered_ir });

// 관리자 > KPI 목표·보정: 대시보드 카드(기업진단·맞춤형 컨설팅·사업설명회)의 목표와 수기 보정을 정한다.
// 자동 집계 숫자를 옆에 보여 줘서 무엇이 자동이고 무엇이 손으로 바꾼 것인지 바로 알 수 있게 한다.
export default function KpiSettingsCard({ session }) {
  const [settings, setSettings] = useState(null), [ready, setReady] = useState(true), [history, setHistory] = useState([]);
  const [source, setSource] = useState({ companies: [], sessions: [], irEvents: [] }), [sourceError, setSourceError] = useState('');
  const [error, setError] = useState('');
  async function load() {
    try { const data = await apiRequest(session, '/kpi-settings'); setSettings(data.settings); setReady(data.ready !== false); setError(''); }
    catch (problem) { setError(problem.message); }
    apiRequest(session, '/kpi-settings/history').then(rows => setHistory(rows || [])).catch(() => setHistory([]));
  }
  useEffect(() => { load(); }, [session]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    Promise.all([apiRequest(session, '/companies'), apiRequest(session, '/sessions'), apiRequest(session, '/ir-events')])
      .then(([companies, sessions, irEvents]) => { setSource({ companies: companies || [], sessions: sessions || [], irEvents: irEvents || [] }); setSourceError(''); })
      .catch(() => setSourceError('자동 집계를 불러오지 못했어요. 목표·보정 저장은 그대로 할 수 있어요.'));
  }, [session]);
  const cards = useMemo(() => settings ? computeKpis({ ...source, settings }) : [], [source, settings]);
  if (!settings) return <section className="tile">{error ? <p className="alert error" role="alert">{error}</p> : <p className="empty">불러오는 중…</p>}</section>;
  return <>
    {!ready && <p className="alert error" role="alert">KPI 설정 표가 아직 데이터베이스에 없어요(마이그레이션 적용 전). 기본값으로 보이고 저장은 되지 않아요.</p>}
    {sourceError && <p className="alert info">{sourceError}</p>}
    <div className="kpi-settings-grid">{KPI_IDS.map(id => <KpiForm key={id + (settings[id].updated_at || '')} id={id} setting={settings[id]} card={cards.find(c => c.id === id)} session={session} disabled={!ready}
      onSaved={saved => { setSettings(current => ({ ...current, [id]: saved })); load(); }} />)}</div>
    <section className="tile"><div className="tile-head"><div><h2>바꾼 기록</h2><p className="sub">누가 언제 무엇을 바꿨는지 남아요. 전체 기록은 ‘활동 기록’에서도 볼 수 있어요.</p></div></div>
      {history.length ? <ul className="log-list kpi-history">{history.map(row => <li key={row.id}><b>{settings[row.kpi]?.label || row.kpi}</b> · <PersonName type="profile" id={row.actor_id} name={row.actor_name} fallback="시스템" /> · <time>{formatDateTime(row.created_at)}</time>
        <small>{(row.changed_keys || []).filter(key => FIELD[key]).map(key => `${FIELD[key]} ${show(key, row.old_row?.[key])} → ${show(key, row.new_row?.[key])}`).join(' · ') || '처음 값 저장'}</small></li>)}</ul>
        : <p className="empty small">아직 바꾼 기록이 없어요.</p>}
    </section>
  </>;
}

function KpiForm({ id, setting, card, session, disabled, onSaved }) {
  const [draft, setDraft] = useState(() => draftOf(setting)), [busy, setBusy] = useState(false), [note, setNote] = useState(null);
  const set = (key, value) => { setDraft(current => ({ ...current, [key]: value })); setNote(null); };
  const ir = id === 'ir';
  const auto = card?.auto ?? null;
  const preview = auto == null ? null : adjustedCount(auto, { adjust_mode: draft.adjust_mode, adjust_value: Number(draft.adjust_value) || 0 });
  const body = () => {
    const out = { year_target: draft.year_target, pacing: draft.pacing, adjust_mode: draft.adjust_mode, adjust_value: draft.adjust_mode === 'none' ? 0 : draft.adjust_value, adjust_note: draft.adjust_note };
    if (!ir) out.monthly_target = draft.monthly_target;
    else out.count_unnumbered_ir = draft.count_unnumbered_ir;
    return out;
  };
  const checked = kpiInput(id, body());
  const changed = JSON.stringify(draftOf(setting)) !== JSON.stringify(draft);
  async function save(event) {
    event.preventDefault();
    if (checked.error) { setNote({ tone: 'error', text: checked.error }); return; }
    setBusy(true); setNote(null);
    try { onSaved(await apiRequest(session, '/kpi-settings/' + id, { method: 'PUT', body: checked.payload })); }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); setBusy(false); }
  }
  return <form className="tile kpi-form" onSubmit={save}>
    <div className="tile-head"><div><h2>{setting.label}</h2><p className="sub">{ir ? 'IR 일정표(발표)의 지난 날짜를 셉니다. 마감·리허설·미팅(로드쇼)은 세지 않아요.' : "보고서가 '제출 완료'된 회차를 셉니다." + (id === 'consulting' ? ' 자체 컨설턴트 경영체는 1곳 = 1건.' : '')}</p></div></div>
    <div className="kpi-numbers">
      <div><span>자동 집계</span><b>{auto == null ? '…' : auto}{setting.unit}</b></div>
      <div><span>대시보드 표시</span><b>{preview ? preview.count : '…'}{setting.unit}</b>{preview?.manual && <small className="kpi-manual">수기 보정 포함</small>}</div>
      <div><span>목표</span><b>{draft.year_target || '—'}{setting.unit}</b></div>
    </div>
    <div className="kpi-fields">
      <label className="field">연간 목표 ({setting.unit})<input type="number" min="1" required value={draft.year_target} onChange={e => set('year_target', e.target.value)} disabled={disabled} /></label>
      {!ir && <label className="field">월 목표 방식<select value={draft.pacing} onChange={e => set('pacing', e.target.value)} disabled={disabled}>{PACING.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
      {!ir && draft.pacing === 'fixed' && <label className="field">월 목표 (건)<input type="number" min="0" value={draft.monthly_target} onChange={e => set('monthly_target', e.target.value)} placeholder="비우면 월 목표 없음" disabled={disabled} /></label>}
      {!ir && draft.pacing === 'spread' && <p className="fine-print">이번 달 목표 = (연간 목표 − 지난달까지 실적) ÷ 남은 달 수{card?.goal != null ? ` · 지금 기준 ${card.goal}건` : ''}</p>}
      {ir && <label className="check-line"><input type="checkbox" checked={draft.count_unnumbered_ir} onChange={e => set('count_unnumbered_ir', e.target.checked)} disabled={disabled} /> 회차 번호 없는 IR(예: 수산 IR)도 셉니다{card?.unnumberedPast ? ` · 올해 지난 ${card.unnumberedPast}회` : ''}</label>}
      <label className="field">수기 보정<select value={draft.adjust_mode} onChange={e => set('adjust_mode', e.target.value)} disabled={disabled}>{ADJUST_MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      {draft.adjust_mode !== 'none' && <>
        <label className="field">{draft.adjust_mode === 'add' ? '더할 숫자 (빼려면 −)' : '대시보드에 보일 숫자'}<input type="number" value={draft.adjust_value} onChange={e => set('adjust_value', e.target.value)} disabled={disabled} /></label>
        <label className="field span-all">보정 이유 (필수)<input value={draft.adjust_note} maxLength={300} onChange={e => set('adjust_note', e.target.value)} placeholder="예: 시스템 도입 전 1~6차 IR 실적" disabled={disabled} /></label>
      </>}
    </div>
    {note && <p className={`alert ${note.tone === 'ok' ? 'ok' : 'error'}`} role="status">{note.text}</p>}
    <div className="form-actions">{setting.updated_at && <span className="hint">마지막 변경 {formatDateTime(setting.updated_at)}</span>}
      <button type="button" className="ghost-button" disabled={!changed || busy} onClick={() => { setDraft(draftOf(setting)); setNote(null); }}>되돌리기</button>
      <button className="primary" disabled={!changed || busy || disabled}>{busy ? '저장 중…' : '저장'}</button></div>
  </form>;
}
