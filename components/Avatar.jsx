'use client';
import { useEffect, useState } from 'react';
import { apiRequest } from '../modules/api';
import { initials } from '../modules/people';

// 프로필 사진 주소는 서버가 1시간짜리 서명 주소로 내려 준다. 같은 경로는 한 번만 요청한다.
const cache = new Map();
const waiting = new Map();
export function resolveAvatarUrls(session, paths) {
  const need = [...new Set(paths.filter(path => path && !cache.has(path)))];
  if (!need.length) return Promise.resolve();
  const key = need.join('|');
  if (waiting.has(key)) return waiting.get(key);
  const job = apiRequest(session, '/avatar-urls', { method: 'POST', body: { paths: need } })
    .then(map => { for (const path of need) cache.set(path, map?.[path] || ''); })
    .catch(() => { for (const path of need) cache.set(path, ''); })
    .finally(() => waiting.delete(key));
  waiting.set(key, job);
  return job;
}
export function forgetAvatar(path) { if (path) cache.delete(path); }

export function useAvatarUrls(session, people) {
  const [, tick] = useState(0);
  const paths = (people || []).map(person => person?.avatar_path).filter(Boolean);
  const signature = paths.join('|');
  useEffect(() => {
    if (!session || !paths.length) return undefined;
    let alive = true;
    resolveAvatarUrls(session, paths).then(() => { if (alive) tick(n => n + 1); });
    return () => { alive = false; };
  }, [session, signature]); // eslint-disable-line react-hooks/exhaustive-deps
  return path => (path ? cache.get(path) || '' : '');
}

export default function Avatar({ person, session, size = 40, className = '', url }) {
  const lookup = useAvatarUrls(session, url ? [] : [person]);
  const src = url ?? lookup(person?.avatar_path);
  const name = person?.display_name || '';
  const style = { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.4)) };
  return <span className={`avatar ${className}`} style={style} aria-hidden={src ? undefined : true}>
    {src ? <img src={src} alt={name ? `${name} 프로필 사진` : ''} width={size} height={size} /> : initials(name)}
  </span>;
}
