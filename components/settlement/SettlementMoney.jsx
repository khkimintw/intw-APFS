'use client';
// 보고·정산 금액 요약: 카드 4장(외부용·내부용·차액·정산 확인) + 월별·종류별 막대(외부용 vs 내부용).
import Link from 'next/link';
import { RATE_KINDS } from '../../modules/settlementRates';
import './internal.css';

const won = value => (Number(value) || 0).toLocaleString('ko-KR') + '원';
const short = value => { const n = Number(value) || 0, abs = Math.abs(n); return abs >= 1e8 ? (n / 1e8).toFixed(abs >= 1e9 ? 0 : 1) + '억' : abs >= 1e4 ? Math.round(n / 1e4).toLocaleString('ko-KR') + '만' : n.toLocaleString('ko-KR'); };
const KIND_LABEL = { ...Object.fromEntries(RATE_KINDS.map(kind => [kind.id, kind.label])), extra: '추가·조정 항목' };

function Bars({ rows, showInternal }) {
  const max = Math.max(1, ...rows.flatMap(row => [row.external, showInternal ? Math.abs(row.internal) : 0]));
  return <ul className="money-bars">{rows.map(row => <li key={row.key}>
    <span className="money-bar-label">{row.label}{row.count ? <small>{row.count}{row.unit || '건'}</small> : null}</span>
    <span className="money-bar-track">
      <span className="money-bar ext" style={{ width: `${(row.external / max) * 100}%` }} title={`외부용 ${won(row.external)}`} />
      {showInternal && <span className="money-bar int" style={{ width: `${(Math.abs(row.internal) / max) * 100}%` }} title={`내부용 ${won(row.internal)}`} />}
    </span>
    <span className="money-bar-values"><b>{short(row.external)}</b>{showInternal && <em>{short(row.internal)}</em>}</span>
  </li>)}</ul>;
}

export default function SettlementMoney({ summary, quarter, ready, internalOn, count, presentations, targets }) {
  const [year, q] = [Number(quarter.slice(0, 4)), Number(quarter.slice(-1))];
  const months = [0, 1, 2].map(i => `${year}-${String((q - 1) * 3 + 1 + i).padStart(2, '0')}`);
  const monthRows = months.map(month => ({ key: month, label: `${Number(month.slice(5))}월`, ...(summary.byMonth.get(month) || { external: 0, internal: 0, count: 0 }) }));
  const kindRows = [...RATE_KINDS.map(kind => kind.id), 'extra'].filter(id => summary.byKind.has(id)).map(id => ({ key: id, label: KIND_LABEL[id], unit: id === 'presentation' ? '회' : '건', ...summary.byKind.get(id) }));
  const rate = summary.external ? Math.round((summary.margin / summary.external) * 1000) / 10 : 0;
  const confirmed = targets.filter(row => row.status === '확인').length, submitted = targets.filter(row => row.status === '제출').length;
  return <section className="money-summary" aria-label={`${year}년 ${q}분기 금액 요약`}>
    <div className="money-cards">
      <div className="money-card ext"><span>외부용 · 농금원 청구</span><strong>{won(summary.external)}</strong><small>진단·컨설팅 {count}회 · 사업설명회 {presentations}회</small></div>
      <div className="money-card int"><span>내부용 · 인트윈 내부</span><strong>{internalOn ? won(summary.internal) : '미설정'}</strong>
        <small>{!ready ? 'DB 준비 후' : !internalOn ? <Link href="/admin/rates">관리자 페이지에서 내부용 단가 정하기 ›</Link> : summary.missing ? <span className="money-warn">단가 없는 회차 {summary.missing}회 (합계에서 빠짐)</span> : `추가·조정 ${summary.extras.length}건 포함`}</small></div>
      <div className="money-card margin"><span>차액 (외부 − 내부)</span><strong className={summary.margin < 0 ? 'neg' : ''}>{internalOn ? won(summary.margin) : '—'}</strong><small>{internalOn ? `외부용 대비 ${rate}%` : '내부용 단가를 정하면 보여요'}</small></div>
      <div className="money-card check"><span>정산 확인</span><strong>{confirmed}<small> / {targets.length}명</small></strong>
        <span className="money-progress" aria-hidden="true"><i style={{ width: `${targets.length ? (confirmed / targets.length) * 100 : 0}%` }} /><i className="sub" style={{ width: `${targets.length ? (submitted / targets.length) * 100 : 0}%` }} /></span>
        <small>제출 {submitted} · 미제출 {targets.length - confirmed - submitted}</small></div>
    </div>
    <div className="money-charts">
      <div className="money-chart"><h3>월별 금액</h3><Bars rows={monthRows} showInternal={internalOn} /></div>
      <div className="money-chart"><h3>종류별 금액</h3>{kindRows.length ? <Bars rows={kindRows} showInternal={internalOn} /> : <p className="fine-print">이 분기 회차가 없어요.</p>}</div>
    </div>
    <p className="money-legend"><span className="ext" />외부용(농금원 청구){internalOn && <><span className="int" />내부용(인트윈 내부)</>}
      {summary.unknownRegion > 0 && <em className="money-warn"> · 주소로 권역을 못 찾은 회차 {summary.unknownRegion}회는 수도권 단가로 계산</em>}
      <Link className="text-button" href="/admin/rates">단가 표 고치기 ›</Link></p>
  </section>;
}
