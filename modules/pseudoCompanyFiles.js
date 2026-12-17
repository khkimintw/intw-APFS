export const PSEUDO_ANALYSIS_MAX_BYTES = 4 * 1024 * 1024;

async function withFiles(mode, action) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('apfs-pseudo-files', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('files', { keyPath: 'id' }).createIndex('scope', 'scope');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('files', mode);
      const request = action(transaction.objectStore('files'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error || new Error('브라우저 자료 저장소를 사용할 수 없습니다.'));
    });
  } finally {
    db.close();
  }
}

function fileScope(session, companyId) {
  if (!session?.user?.id) throw new Error('다시 로그인해 주세요.');
  return session.user.id + '/' + companyId;
}

export async function listPseudoFiles(session, companyId) {
  const rows = await withFiles('readonly', store => store.index('scope').getAll(fileScope(session, companyId)));
  return rows.map(({ file, scope, ...metadata }) => metadata).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function savePseudoFile(session, companyId, category, file) {
  const row = { id: crypto.randomUUID(), scope: fileScope(session, companyId), name: file.name,
    size: file.size, category, created_at: new Date().toISOString(), pseudo: true, file };
  await withFiles('readwrite', store => store.add(row));
}

export async function readPseudoFile(session, companyId, id) {
  const row = await withFiles('readonly', store => store.get(id));
  if (!row?.file || row.scope !== fileScope(session, companyId)) throw new Error('자료를 다시 올려 주세요.');
  return row.file;
}

export async function changePseudoFileCategory(session, companyId, id, category) {
  const row = await withFiles('readonly', store => store.get(id));
  if (!row || row.scope !== fileScope(session, companyId)) throw new Error('자료를 찾을 수 없습니다.');
  await withFiles('readwrite', store => store.put({ ...row, category }));
}

export async function removePseudoFile(session, companyId, id) {
  await readPseudoFile(session, companyId, id);
  await withFiles('readwrite', store => store.delete(id));
}

// 처음 Pseudo 모드에 들어오면 예시 IR 자료·사업계획서·보고서를 자료함에 한 번만 넣어 둔다.
export async function ensurePseudoSampleFiles(session, files) {
  if (!session?.user?.id || typeof indexedDB === 'undefined') return false;
  const flag = 'apfs-pseudo-files-seed-v3-' + session.user.id;
  if (localStorage.getItem(flag)) return false;
  localStorage.setItem(flag, '1');
  for (const item of files) {
    const existing = await listPseudoFiles(session, item.companyId);
    if (existing.some(file => file.name === item.name)) continue;
    const type = item.name.endsWith('.md') ? 'text/markdown' : 'text/plain';
    await savePseudoFile(session, item.companyId, item.category, new File([item.text], item.name, { type }));
  }
  return true;
}

// 가상 화면 시험용: 경영체마다 IR 자료·사업계획서·기업진단보고서·컨설팅 보고서(1회차) 예시를 2개씩 넣는다.
// 실제 회사 자료가 아니라 이름·사업 내용으로 만든 연습용 글(Markdown)이다. 사수래 AI가 이 글로 실제 분석한다.
export const PSEUDO_SAMPLE_KINDS = [
  { category: 'ir_materials', label: 'IR 자료' },
  { category: 'business_plan', label: '사업계획서' },
  { category: 'diagnosis_report', label: '기업진단보고서' },
  { category: 'consulting_report_1', label: '컨설팅보고서_1회차' },
];
export function pseudoSampleText(company, kind, version) {
  const name = company?.business_name || '예시경영체';
  const what = String(company?.business_summary || '농식품 생산·가공').slice(0, 300);
  const year = company?.founded_year || '2020';
  const v = version === 1 ? '초안' : '수정본';
  const head = `# [가상 예시] ${name} ${kind.label} (${v})\n\n> 가상 화면 시험용으로 자동 생성한 예시 자료입니다. 실제 자료가 아닙니다.\n\n`;
  const body = {
    ir_materials: `## 1. 문제\n- 산지 농가는 판로가 좁고 가격 변동이 큽니다.\n## 2. 해결\n- ${what}\n## 3. 시장\n- 국내 관련 시장 약 ${version === 1 ? '3,200' : '3,500'}억 원, 연 8% 성장 가정.\n## 4. 실적\n- 2025년 매출 ${version === 1 ? '6.2' : '7.1'}억 원, 재구매율 41%.\n## 5. 팀\n- 대표: 설립 ${year}년, 업력 기반 생산 노하우. 마케팅 1명, 생산 4명.\n## 6. 투자 요청\n- ${version === 1 ? '5' : '7'}억 원: 설비 60%, 유통 채널 30%, 인력 10%.\n`,
    business_plan: `## 사업 개요\n${what}\n## 목표(3년)\n- 매출 ${version === 1 ? '20' : '25'}억 원, 온라인 비중 40%.\n## 실행 계획\n1. 생산 설비 자동화\n2. 대형 유통사 납품 계약\n3. 수출 시범(동남아)\n## 위험과 대응\n- 기상 위험: 계약 재배 분산\n- 인력 부족: 지역 청년 채용\n`,
    diagnosis_report: `## 진단 요약\n- 강점: 품질·생산 안정성\n- 약점: 재무 관리, 마케팅 인력\n## 항목별 점수(5점)\n- 사업성 ${version === 1 ? 3 : 4} / 기술성 3 / 시장성 ${version === 1 ? 3 : 4} / 재무 2 / 조직 3\n## 권고\n- 원가 관리 체계, IR 자료의 시장 근거 보강\n`,
    consulting_report_1: `## 컨설팅 1회차\n- 일시: 2026-12-${version === 1 ? '08' : '15'} / 방식: 방문\n## 다룬 내용\n- IR 장표 구조 점검, 투자 포인트 3가지 정리\n## 다음 할 일\n- 매출 근거 자료 정리, 시장 규모 출처 표기\n`,
  }[kind.category];
  return head + body;
}
export async function addPseudoSampleFiles(session, company) {
  const existing = new Set((await listPseudoFiles(session, company.id)).map(file => file.name));
  const safe = String(company?.business_name || '예시').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
  let added = 0;
  for (const kind of PSEUDO_SAMPLE_KINDS) for (const version of [1, 2]) {
    const name = `예시_${safe}_${kind.label}_${version === 1 ? '초안' : '수정본'}.md`;
    if (existing.has(name)) continue;
    await savePseudoFile(session, company.id, kind.category, new File([pseudoSampleText(company, kind, version)], name, { type: 'text/markdown' }));
    added += 1;
  }
  return added;
}

/** 관리자 '자료·산출물 관리' 화면용: 이 가상 화면 사용자가 올린 모든 경영체 파일(메타데이터만). */
export async function listAllPseudoFiles(session) {
  if (!session?.user?.id) return [];
  const prefix = session.user.id + '/';
  const rows = await withFiles('readonly', store => store.getAll());
  return rows.filter(row => String(row.scope || '').startsWith(prefix))
    .map(({ file, scope, ...metadata }) => ({ ...metadata, company_id: scope.slice(prefix.length), size: metadata.size || file?.size || 0 }))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}
