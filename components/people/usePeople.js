'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../modules/api';

// 사람 목록을 불러오고 다시 읽는 훅. 공개 범위는 서버(또는 Pseudo)가 이미 적용해서 준다.
export default function usePeople(session) {
  const [people, setPeople] = useState(null), [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { setPeople(await apiRequest(session, '/people') || []); setError(''); }
    catch (problem) { setError(problem.message || '사람 목록을 불러오지 못했어요.'); setPeople(current => current || []); }
  }, [session]);
  useEffect(() => { setPeople(null); reload(); }, [reload]);
  return { people, error, reload, setPeople };
}
