'use client';
import { useEffect, useMemo, useState } from 'react';
import { pseudoSeedInfo } from '../../modules/pseudoApi';
import { startPseudoSync, subscribePseudoSync, updatePseudoSyncSession, syncPseudoNow } from '../../modules/pseudoSync';

// 가상 화면 공유 저장소 켜기: 실제 관리자(host/admin) 로그인으로 가상 화면을 켜면 관리자끼리 같은 가상 데이터를 쓴다.
// 로그인 없는 미리보기는 이 브라우저에만 둔다. 다른 사람이 바꾼 내용이 들어오면 입력 중이거나 창이 열려 있지 않을 때 화면을 새로 그린다.
export function usePseudoShare({ pseudoMode, previewOnly, session, profile, onRefresh }) {
  const [status, setStatus] = useState({ state: 'local' }), [gen, setGen] = useState(0), [incoming, setIncoming] = useState(0);
  const shared = !!pseudoMode && !previewOnly && !!session?.access_token && ['host', 'admin'].includes(profile?.role);
  useEffect(() => subscribePseudoSync(setStatus), []);
  useEffect(() => { updatePseudoSyncSession(session); }, [session]);
  useEffect(() => {
    if (!shared) return undefined;
    const busyNow = () => !!document.querySelector('[aria-modal="true"],[role="alertdialog"],.company-preview,.import-review-table,.phone-save-bar') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    const refresh = () => { setGen(n => n + 1); setIncoming(0); onRefresh?.(); };
    const onRemote = (count, initial) => { if (initial || !busyNow()) refresh(); else setIncoming(n => n + count); };
    return startPseudoSync(session, { onRemote, seedInfo: pseudoSeedInfo });
  }, [shared]); // eslint-disable-line react-hooks/exhaustive-deps
  const share = useMemo(() => ({ ...status, shared, incoming, refresh: () => { setGen(n => n + 1); setIncoming(0); onRefresh?.(); }, syncNow: syncPseudoNow }), [status, shared, incoming]); // eslint-disable-line react-hooks/exhaustive-deps
  return { share, gen };
}
