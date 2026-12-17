'use client';
// 사람 이름을 그리는 곳은 이 도우미를 쓴다: 누르면 사람 상세 사이드바(PersonPanel)가 열리고, id가 없거나 볼 권한이 없으면 글자만 보인다.
import { Fragment } from 'react';
import { PersonLink, usePersonPanel } from './PersonPanel';
import { consultantSegments } from '../../modules/personLink';

/** <PersonName type="profile" id={row.actor_id} name={row.actor_name} fallback="업무 계정" /> */
export function PersonName({ type = 'profile', id, name, fallback = '—', className = '', title }) {
  const text = name || fallback;
  if (!id || !name) return <>{text}</>;
  return <PersonLink type={type} id={id} className={className} title={title || `${name} 상세 보기`}>{text}</PersonLink>;
}

/** 경영체 담당 컨설턴트 문구(consultantText와 같은 글자)에서 이름마다 사이드바를 연다. */
export function ConsultantNames({ company, peopleById, fallback }) {
  return <>{consultantSegments(company, peopleById, fallback).map((part, index) => part.id
    ? <PersonLink key={index} type="consultant" id={part.id} title={`${part.text} 상세 보기`}>{part.text}</PersonLink>
    : <Fragment key={index}>{part.text}</Fragment>)}</>;
}

/**
 * 사람 카드처럼 통째로 링크(<a href>)인 곳: 그냥 누르면 사이드바를 열고, Ctrl/⌘·가운데 클릭(새 탭)은 원래 페이지로 간다.
 * 사용: <Link href=… onClick={openOnClick}>
 */
export function usePersonClick(type, id) {
  return personClick(usePersonPanel(), type, id);
}
/** 훅을 못 쓰는 목록 안에서: const panel = usePersonPanel(); <Link onClick={personClick(panel, 'profile', id)}> */
export function personClick(panel, type, id) {
  return event => {
    if (!panel || !id || panel.canOpen?.(type, id) === false) return;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    panel.openPerson({ type, id });
  };
}
