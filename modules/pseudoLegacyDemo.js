// 예전(시작 데이터 버전 14까지) 가상 화면 예시 기록을 한 번 지운다. 사람이 가상 화면에서 직접 만든 기록은 남긴다.
// 지우는 것: 예전 예시 id(아래 목록 · seedHashes에 남은 예시 지문), pseudo_seed 표시가 붙은 예시 메일·AI 분석,
// 예전에 처음 열 때 넣던 AC/VC 예시 명단(p-inv-1~10)·17회차 예시 캠페인(p-camp-17)·연동 키 예시 상태,
// 그리고 지운 예시 경영체·IR 일정·사람에 딸린 기록(회차·보고서·메일·알림 등: 대상이 없어져 화면에 보이지 않는 기록).
// 지운 기록의 지문(seedHashes)은 남겨 둔다: 아직 예전 화면을 연 브라우저가 예시를 다시 더하지 않게(upgradeSeed는 지문이 있는데 없는 기록을 '지운 예시'로 본다).

const ids = (prefix, list) => list.map(item => prefix + item);
const range = (prefix, from, to) => Array.from({ length: to - from + 1 }, (_, index) => prefix + (from + index));

/** 예전 예시 id(묶음별). 버전 1~14의 pseudoSeed.js에 있던 id 모음. */
export const LEGACY_DEMO_IDS = {
  companies: ids('p-company-', ['1', '2', '3', 'u3', 'u4', 'u5', 'u6', 'gia-email', 'iia-email', 'o2', 'o3', 'o4', 'o5', 'h1a', 'h1b', 'a6', 'a8', 'h2a', 'h2b', 's1', 'n1', 'n2', 'n3', 'n4', 'n5']),
  sessions: [...range('p-session-', 1, 16), ...range('p-session-', 21, 26), ...range('p-session-', 31, 37), ...range('p-session-', 41, 44)],
  consultants: ['p-con-h1', 'p-con-h2', ...range('p-con-', 1, 10)],
  profiles: ['p-owner', 'p-admin', 'p-planner', 'p-hr', 'p-head1', 'p-head2', 'p-c3', 'p-c4', 'p-c5', 'p-c8', 'p-user', 'p-other', 'p-left', 'p-new', 'p-client1', 'p-client2'],
  reportVersions: range('p-rv-', 1, 4),
  emails: range('p-email-', 1, 6),
  irEvents: ids('p-ir-', ['sea', 'road', '16', '17d', '17r', '17', 'net', '18d', '18']),
  aiRuns: ['p-run-u3', 'p-run-u5', 'p-run-o2'],
  investorContacts: range('p-inv-', 1, 10),
  outreachCampaigns: ['p-camp-17'],
};

const COMPANY_LINKED = ['sessions', 'reportVersions', 'emails', 'aiRuns', 'callLogs', 'contactReveals', 'teamAssignments', 'activity', 'notifications', 'outreachMessages'];

/**
 * data: 지금 가상 데이터, keep: 새 시작 데이터(makePseudoSeed()) — 새 시작 데이터에 있는 id(가상 계정)는 지우지 않는다(upgradeSeed가 새 모양으로 바꾼다).
 * 돌려줌: { data, removed: { 묶음: 지운 수 } }
 */
export function purgeLegacyDemo(data, keep = {}) {
  if (!data || typeof data !== 'object') return { data, removed: {} };
  const d = { ...data }, removed = {};
  const kept = new Set();
  for (const [name, list] of Object.entries(keep)) if (Array.isArray(list)) for (const row of list) if (row && row.id != null) kept.add(name + ':' + row.id);
  // 예전 예시 id + seedHashes에 남은 예시 지문(묶음\u0001id)
  const legacy = new Set();
  for (const [name, list] of Object.entries(LEGACY_DEMO_IDS)) for (const id of list) legacy.add(name + ':' + id);
  for (const key of Object.keys(d.seedHashes || {})) { const at = key.indexOf('\u0001'); if (at > 0) legacy.add(key.slice(0, at) + ':' + key.slice(at + 1)); }
  const gone = {};
  const drop = (name, test) => {
    if (!Array.isArray(d[name])) return;
    const before = d[name].length, out = [];
    for (const row of d[name]) {
      if (row && typeof row === 'object' && test(row)) { (gone[name] ||= new Set()).add(String(row.id)); continue; }
      out.push(row);
    }
    d[name] = out;
    if (before !== out.length) removed[name] = (removed[name] || 0) + before - out.length;
  };
  const isLegacy = name => row => row.id != null && legacy.has(name + ':' + row.id) && !kept.has(name + ':' + row.id);
  for (const name of new Set([...Object.keys(LEGACY_DEMO_IDS), ...[...legacy].map(key => key.slice(0, key.indexOf(':')))])) {
    if (name === '_meta' || name === '_order' || name === 'seedHashes' || name === 'avatars' || name === 'feedbackShots') continue;
    drop(name, isLegacy(name));
  }
  // 예시 표시가 붙은 기록(예시 메일·AI 분석·AC/VC 예시 발송 기록)
  for (const name of ['emails', 'aiRuns', 'outreachMessages']) drop(name, row => row.pseudo_seed === true);
  const has = (name, id) => id != null && !!gone[name]?.has(String(id));
  // 지운 예시 경영체·IR 일정·캠페인·AC/VC 연락처에 딸린 기록
  for (const name of COMPANY_LINKED) drop(name, row => has('companies', row.company_id));
  drop('notifications', row => has('irEvents', row.event_id));
  drop('outreachCampaigns', row => has('irEvents', row.ir_event_id));
  drop('outreachMessages', row => has('outreachCampaigns', row.campaign_id) || (row.contact_id && has('investorContacts', row.contact_id)));
  drop('outreachParticipants', row => has('outreachCampaigns', row.campaign_id) || has('investorContacts', row.contact_id));
  drop('consultantNotices', row => has('consultants', row.consultant_id));
  drop('teamAssignments', row => has('consultants', row.consultant_id));
  drop('profiles', row => has('companies', row.company_id) && !kept.has('profiles:' + row.id));
  // 남는(사람이 만든) 기록이 지운 예시 사람·팀장을 가리키면 비운다.
  const clearRefs = (name, fields) => {
    if (!Array.isArray(d[name])) return;
    d[name] = d[name].map(row => {
      if (!row || typeof row !== 'object') return row;
      let next = row;
      for (const [field, from] of fields) if (has(from, row[field])) next = { ...next, [field]: null };
      return next;
    });
  };
  clearRefs('companies', [['consultant_id', 'consultants'], ['assigned_consultant_id', 'profiles']]);
  clearRefs('consultants', [['head_id', 'consultants'], ['profile_id', 'profiles']]);
  if (d.avatars && typeof d.avatars === 'object') d.avatars = Object.fromEntries(Object.entries(d.avatars).filter(([id]) => !has('profiles', id)));
  // 연동 키 예시 상태: 사람이 직접 설정한 기록(set 이벤트)이 없는 키는 예시였으므로 지운다.
  if (d.pseudoApiKeys && typeof d.pseudoApiKeys === 'object') {
    const setByPerson = new Set((d.pseudoApiKeyEvents || []).filter(item => item?.action === 'set').map(item => item.name));
    const next = Object.fromEntries(Object.entries(d.pseudoApiKeys).filter(([name]) => setByPerson.has(name)));
    const dropped = Object.keys(d.pseudoApiKeys).length - Object.keys(next).length;
    if (dropped) { d.pseudoApiKeys = next; removed.pseudoApiKeys = dropped; }
  }
  return { data: d, removed };
}
