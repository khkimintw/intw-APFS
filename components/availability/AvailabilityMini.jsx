'use client';
// 사람 정보(프로필 패널)에 보이는 '컨설팅 가능 날짜' — 이번 달·다음 달 읽기 전용 달력.
import { useEffect, useState } from 'react';
import { useApp } from '../AppProvider';
import { apiRequest } from '../../modules/api';
import { addMonths, kstToday, lastRequestAt } from '../../modules/availability';
import { formatDateTime } from '../../modules/format';
import AvailabilityCalendar from './AvailabilityCalendar';
import './availability.css';

export default function AvailabilityMini({ consultantId }) {
  const session = useApp()?.serviceSession;
  const [rows, setRows] = useState(null);
  const today = kstToday(), months = [today.slice(0, 7), addMonths(today.slice(0, 7), 1)];
  useEffect(() => {
    let alive = true;
    apiRequest(session, `/availability?from=${months[0]}&to=${months[1]}`).then(list => { if (alive) setRows((list || []).filter(row => row.consultant_id === consultantId)); }).catch(() => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [session, consultantId, months[0]]); // eslint-disable-line react-hooks/exhaustive-deps
  if (rows === null) return null;
  const latest = rows.reduce((max, row) => (row.updated_at > max ? row.updated_at : max), '');
  const total = rows.reduce((n, row) => n + (row.days || []).filter(day => String(day) >= today).length, 0);
  return <section className="pp-section avail-mini"><h3>컨설팅 가능 날짜 <small className="fine-print">{latest ? `${latest >= lastRequestAt() ? '이번 주 갱신 ✓' : '이번 주 갱신 전'} · ${formatDateTime(latest)}` : '아직 적은 날짜가 없어요'}</small></h3>
    {latest && <><p className="pp-meta">앞으로 가능한 날 {total}일</p>
      <div className="avail-mini-months">{months.map(month => { const row = rows.find(item => item.month === month);
        return <div key={month}><h4>{Number(month.slice(5))}월</h4><AvailabilityCalendar month={month} selected={new Set((row?.days || []).map(day => String(day).slice(0, 10)))} today={today} readOnly />{row?.note && <p className="pp-meta">메모: {row.note}</p>}</div>; })}</div></>}
  </section>;
}
