// 안내 메일 쓰기 창의 '보내기' 버튼 글자·상태와 보낸 뒤 안내 문구(화면과 테스트가 같이 쓴다).

// selected: 지금 고른 사람 수 · running/done/total: 보내는 중 진행 · retry: 지난번 실패한 분만 고른 상태면 그 수
// missing: 비어 있는 칸 수 · oversize: 첨부가 너무 큰 사람 수 · busy: 다른 작업 중
export function sendButtonState({ selected = 0, running = false, done = 0, total = 0, retry = 0, missing = 0, oversize = 0, busy = false } = {}) {
  if (running) return { label: `보내는 중… ${done}/${total}`, disabled: true, tone: 'primary' };
  if (!selected) return { label: '받는 사람을 골라 주세요', disabled: true, tone: 'primary' };
  if (oversize) return { label: '첨부가 너무 커요 (25MB)', disabled: true, tone: 'primary' };
  if (missing) return { label: `빈 칸 ${missing}개를 채워 주세요`, disabled: true, tone: 'primary' };
  if (retry && retry === selected) return { label: `실패한 ${retry}명 다시 보내기`, disabled: busy, tone: 'primary', retry: true };
  return { label: `선택한 ${selected}명에게 보내기`, disabled: busy, tone: 'primary' };
}

// 보내기가 끝난 뒤 안내. rows: [{ state: 'sent'|'failed', real?: true }] · pseudo: 가상 화면
export function sendSummary({ label = '', rows = [], pseudo = false } = {}) {
  const sent = rows.filter(row => row.state === 'sent'), failed = rows.filter(row => row.state === 'failed').length;
  const name = String(label).replace(/^AC\/VC /, '');
  let text;
  if (pseudo) {
    const real = sent.filter(row => row.real).length, simulated = sent.length - real;
    text = `${name} · 가상으로 ${simulated}명 처리${real ? ` · 실제로 테스트 주소 ${real}명에게 보냄` : ''}`;
  } else text = `${name} 메일 ${sent.length}명에게 보냈어요`;
  return { text: failed ? `${text} · 실패 ${failed}명` : text, sent: sent.length, failed, close: !failed && sent.length > 0 };
}
