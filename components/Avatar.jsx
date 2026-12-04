'use client';
import { useEffect, useState } from 'react';
import { apiRequest } from '../modules/api';
import { initials } from '../modules/people';

// 프로필 사진 주소는 서버가 1시간짜리 서명 주소로 내려 준다. 같은 경로는 한 번만 요청한다.
const cache = new Map(); // 경로 → { url, at }. 서명 주소는 1시간이라 50분이 지나면 다시 받는다.
const TTL = 50 * 60 * 1000;
const fresh = path => { const hit = cache.get(path); return hit && Date.now() - hit.at < TTL ? hit.url : undefined; };
const waiting = new Map();
export function resolveAvatarUrls(session, paths) {
  const need = [...new Set(paths.filter(path => path && fresh(path) === undefined))];
  if (!need.length) return Promise.resolve();
  const key = need.join('|');
  if (waiting.has(key)) return waiting.get(key);
  const job = apiRequest(session, '/avatar-urls', { method: 'POST', body: { paths: need } })
    .then(map => { for (const path of need) if (map?.[path]) cache.set(path, { url: map[path], at: Date.now() }); })
    .catch(() => { /* 실패는 기억하지 않는다. 다음에 다시 시도한다. */ })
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
  return path => (path ? fresh(path) || '' : '');
}

export default function Avatar({ person, session, size = 40, className = '', url }) {
  const lookup = useAvatarUrls(session, url ? [] : [person]);
  const src = url ?? lookup(person?.avatar_path);
  const name = person?.display_name || '';
  const style = { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.4)) };
  return <span className={`avatar ${className}`} style={style} aria-hidden={src ? undefined : true}>
    {src ? <img src={src} alt={name ? `${name} 프로필 사진` : ''} width={size} height={size} draggable={false} /> : initials(name)}
  </span>;
}
