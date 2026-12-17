'use client';
import { useApp } from '../AppProvider';

const STATE = { saving: '공유 저장 중…', saved: '공유 저장됨', offline: '오프라인 · 다시 연결되면 올려요', error: '공유 저장 못 함', local: '' };
// 가상 화면 안내 줄: 관리자끼리 함께 쓰는 공유 가상 데이터인지, 저장 상태, 다른 사람이 바꾼 새 내용.
export default function PseudoStrip() {
  const { pseudoMode, pseudoShare } = useApp();
  if (!pseudoMode) return null;
  const share = pseudoShare || {};
  return <div className="pseudo-strip" role="status"><b>가상 미리보기</b>
    {share.shared
      ? <span>관리자끼리 함께 쓰는 연습 화면이에요. 여기서 추가·수정한 내용은 다른 관리자 가상 화면에도 보여요(실제 데이터와는 따로). 메일 발송 테스트는 내 계정·@intw.co.kr·등록된 테스트 주소로만 실제 발송돼요.</span>
      : <span>이 브라우저에만 저장되는 연습 화면이에요. 실제 데이터는 바뀌지 않지만, 메일 발송 테스트는 허용된 테스트 주소로 실제 발송돼요.</span>}
    {share.shared && <em className={'pseudo-sync ' + (share.state || '')} title={share.message || ''}>{STATE[share.state] || ''}{share.state === 'error' || share.state === 'offline' ? <button type="button" className="text-button" onClick={() => share.syncNow?.()}>다시 시도</button> : null}</em>}
    {share.shared && share.incoming > 0 && <button type="button" className="text-button pseudo-incoming" onClick={() => share.refresh?.()}>다른 관리자가 바꾼 내용 {share.incoming}건 · 새로 보기</button>}
  </div>;
}
