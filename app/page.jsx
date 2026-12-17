'use client';
import { Suspense } from 'react';
import Workspace from '../components/Workspace';
import { useApp } from '../components/AppProvider';
// 운영 화면 ↔ 가상 화면(보는 사람)을 바꾸면 업무 화면을 새로 그린다. 이전 화면의 선택(id)이 섞이지 않게 한다.
function KeyedWorkspace() {
  const { pseudoMode, pseudoAs } = useApp();
  return <Workspace key={`${pseudoMode || 'live'}:${pseudoAs || ''}`} />;
}
export default function Page() { return <Suspense fallback={null}><KeyedWorkspace /></Suspense>; }
