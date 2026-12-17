'use client';
// 받은 분과 실제 참석자(대리 참석 등)가 다를 때, 그리고 받은 분이 응답 화면에서 본인 정보를 고쳤을 때 관리자 화면에 함께 보여 준다.
// 모집 현황 · AC/VC 명단·회신 · 확정 메일 받는 사람 · 보낸 메일 · 사람 상세에서 같이 쓴다.
import { attendeeOf, reportedOf, PERSON_FIELDS, PERSON_LABEL } from '../../modules/outreachResponse';

const join = list => list.filter(Boolean).join(' · ');

// 실참여자 다름: 빨간 점 + 배지 + '받은 분 → 실제 참석' 한 줄(클릭 없이 바로 보이게).
export function AttendeeLine({ contact, participant, attendee: given }) {
  const attendee = given || attendeeOf(participant, contact);
  if (!attendee) return null;
  return <span className="ob-differs" role="note">
    <span className="ob-differs-head"><span className="ob-red-dot" aria-hidden="true" /><span className="ob-differs-badge">실참여자 다름</span><span>받은 분 {contact?.name || ''}님과 다른 분이 참석해요</span></span>
    <span className="ob-differs-to">→ 실제 참석: <b>{attendee.name}</b>{attendee.org || attendee.title ? ' · ' + join([attendee.org, attendee.title]) : ''}{attendee.email ? ' · ' + attendee.email : ''}{attendee.phone ? ' · ' + attendee.phone : ''}</span>
  </span>;
}

// 정보 수정 요청: 받은 분이 고친 칸(전 → 후)과 '받은 정보로 고치기' / '무시'.
export function ReportedNote({ participant, onApply, onDismiss, busy = false }) {
  const reported = reportedOf(participant);
  if (!reported) return null;
  const keys = PERSON_FIELDS.filter(key => reported[key]);
  return <span className="ob-reported" role="note">
    <span className="ob-reported-badge">정보 수정 요청</span>받은 분이 응답 화면에서 본인 정보를 고쳤어요
    <ul>{keys.map(key => <li key={key}>{PERSON_LABEL[key]}: <s>{reported[key].from || '없음'}</s> → <b>{reported[key].to}</b></li>)}</ul>
    {(onApply || onDismiss) && <span className="ob-row">
      {onApply && <button type="button" className="text-button" disabled={busy} onClick={onApply}>받은 정보로 고치기</button>}
      {onDismiss && <button type="button" className="text-button" disabled={busy} onClick={onDismiss}>무시</button>}
    </span>}
  </span>;
}

// 사람 상세: 받은 분 | 실제 참석자 나란히(다른 칸은 빨갛게).
export function AttendeeCompare({ contact, attendee }) {
  if (!attendee) return null;
  const differs = key => String(attendee[key] || '').replace(/\s+/g, '').toLowerCase() !== String(contact?.[key] || '').replace(/\s+/g, '').toLowerCase();
  return <div className="ob-compare" role="table" aria-label="받은 분과 실제 참석자 비교">
    <span /><span className="h">받은 분</span><span className="h">실제 참석자</span>
    {PERSON_FIELDS.map(key => <span key={key} style={{ display: 'contents' }}><span className="k">{PERSON_LABEL[key]}</span><span>{contact?.[key] || '—'}</span><span className={differs(key) ? 'diff' : ''}>{attendee[key] || '—'}</span></span>)}
  </div>;
}
