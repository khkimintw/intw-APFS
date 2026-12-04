'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../modules/api';

// 컨설턴트 명단을 읽고 고치는 훅. 배정 보드와 명단 화면이 함께 쓴다.
// enabled가 false(경영체 계정 등)면 서버를 부르지 않는다.
export default function useRoster(session, enabled = true) {
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (!enabled) { setRows([]); setLoaded(true); return []; }
    const mine = ++seq.current;
    try {
      const next = await apiRequest(session, '/consultants');
      if (mine === seq.current) { setRows(next || []); setError(''); setLoaded(true); }
      return next || [];
    } catch (problem) {
      // 마이그레이션 전이거나 권한이 없으면 명단 없이 계속 쓴다.
      if (mine === seq.current) { setRows([]); setError(problem.message); setLoaded(true); }
      return [];
    }
  }, [session, enabled]);
  useEffect(() => { reload(); }, [reload]);

  const create = useCallback(async payload => { const row = await apiRequest(session, '/consultants', { method: 'POST', body: payload }); await reload(); return row; }, [session, reload]);
  const update = useCallback(async (id, payload) => { const row = await apiRequest(session, '/consultants/' + id, { method: 'PATCH', body: payload }); await reload(); return row; }, [session, reload]);
  const remove = useCallback(async (id, { unassign = false } = {}) => { const out = await apiRequest(session, '/consultants/' + id + (unassign ? '?unassign=1' : ''), { method: 'DELETE' }); await reload(); return out; }, [session, reload]);
  const importRows = useCallback(async list => { const out = await apiRequest(session, '/consultants/import', { method: 'POST', body: { rows: list } }); await reload(); return out; }, [session, reload]);
  return { rows, loaded, error, reload, create, update, remove, importRows };
}
