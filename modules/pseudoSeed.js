// Pseudo(가상 화면) 시작 데이터. 실제 DB와 무관하며 브라우저 localStorage(관리자 공유 시 public.pseudo_records)에만 저장된다.
// 전사원 테스트를 위해 예시 업무 데이터(경영체·회차·보고서·IR 일정·메일·AC/VC 명단 등)는 넣지 않는다. 빈 화면에서 직접 추가해 본다.
// 남기는 것: 역할을 바꿔 보는 데 꼭 필요한 가상 계정(소유자·관리자·팀장·컨설턴트)과 그 명단 줄, 공개 범위 기본값.
// 예전(버전 14까지) 예시 기록은 modules/pseudoLegacyDemo.js가 버전이 바뀔 때 한 번 지운다(사람이 만든 기록은 남김).
// 테스트용 예전 예시 데이터: tests/fixtures/pseudoDemo.js
import { ASSESSMENT_RUBRIC } from './assessmentWeights.js';

export const PSEUDO_SEED_VERSION = 15;
const DAY = 86400000;

export function makePseudoSeed() {
  return {
    seedVersion: PSEUDO_SEED_VERSION, consultants: pseudoRoster(), profiles: pseudoProfiles(),
    companies: [], sessions: [], reportVersions: [], emails: [], irEvents: [], aiRuns: [], batches: [], audits: [],
    privacy: { phone: 'managers', email: 'managers', region: 'members', bio: 'members', expertise: 'members' },
    feedback: [], avatars: {}, activity: [],
  };
}

// 'AI 분석 돌려 보기'(가상)에서 쓰는 예시 보고서 모양. 저장된 예시 데이터가 아니라 버튼을 눌렀을 때 만드는 결과다.
export function sampleReport(name) {
  const scores = [3, 2, 3, 2, 4, 3, 2, 3, 3, 2];
  let i = 0;
  const metrics = ASSESSMENT_RUBRIC.flatMap(axis => {
    const total = axis.indicators.reduce((sum, item) => sum + item.weight, 0);
    return axis.indicators.map(indicator => {
      const score = scores[i++ % scores.length];
      return { code: indicator.id, axis: axis.label, axisWeight: axis.weight, name: indicator.label, indicatorWeight: indicator.weight,
        combinedWeight: Number((axis.weight * indicator.weight / total).toFixed(2)), score,
        evidence: score >= 3 ? 'IR 자료 3~5쪽에 관련 수치와 실행 계획이 제시됨' : '자료에서 직접 근거를 확인하지 못함',
        note: score >= 3 ? '' : '추가 자료 요청 권장' };
    });
  });
  const weightTotal = metrics.reduce((sum, item) => sum + item.combinedWeight, 0);
  return {
    company_name: name, created_at: new Date().toISOString(), model: 'pseudo-sample',
    summary: `${name}은(는) 확보한 판로와 생산 역량을 바탕으로 매출을 키우고 있으나, 투자 유치를 위해서는 단위 경제성과 자금 사용 계획을 더 구체화할 필요가 있습니다. (Pseudo 예시 보고서)`,
    overallScore: Math.round(metrics.reduce((sum, item) => sum + item.score * item.combinedWeight, 0) / weightTotal / 4 * 100),
    strengths: ['최근 2년 매출이 연 30% 이상 성장했고 주요 거래처가 반복 구매 중입니다.', '대표와 핵심 인력이 해당 품목 생산 경험 5년 이상을 보유했습니다.', '생산 설비 일부를 이미 확보해 초기 투자 부담이 낮습니다.'],
    risks: ['상위 거래처 2곳 매출 의존도가 60% 이상입니다.', '원재료 가격 변동에 대한 대응 계획이 자료에 없습니다.'],
    recommendations: ['거래처별 매출·마진 표를 추가해 단위 경제성을 보여주세요.', '투자금 사용 계획을 설비·인력·마케팅으로 나눠 월별로 제시하세요.', '향후 3년 손익 추정의 가정(단가·물량)을 명시하세요.'],
    missingEvidence: ['최근 결산 재무제표', '주요 거래처 계약서 또는 발주 내역', '인증·특허 등록증 사본'],
    metrics, sources: ['IR_발표자료.txt', '사업계획서_요약.txt'],
    disclaimer: 'Pseudo 미리보기용 예시 보고서입니다. 실제 AI 분석 결과가 아닙니다.',
  };
}

// 예전에는 처음 들어올 때 예시 경영체 자료함에 예시 파일을 넣었다. 이제 예시 경영체가 없으니 넣을 파일도 없다.
export function pseudoSampleFiles() {
  return [];
}

// 가상 계정에 붙은 컨설턴트 명단 줄(팀장 1 · 팀원 1). 팀장·컨설턴트 화면으로 바꿔 보려면 명단 줄이 있어야 한다.
function pseudoRoster() {
  const R = (id, name, extra) => ({ id, name, email: null, phone: null, team: '가상 팀', region: [], expertise: [], capacity: 10, memo: '가상 화면 역할 바꾸기용 계정', active: true, profile_id: null, created_at: new Date(Date.now() - 60 * DAY).toISOString(), ...extra });
  return [
    R('p-con-h1', '가상 팀장', { is_head: true, head_id: null, profile_id: 'p-head1' }),
    R('p-con-1', '가상 컨설턴트', { is_head: false, head_id: 'p-con-h1', profile_id: 'p-user' }),
  ];
}

// 역할 바꾸기용 가상 계정. 이름·연락처는 모두 가상 값이다.
function pseudoProfiles() {
  const P = (id, role, user_kind, display_name, extra) => ({
    id, role, user_kind, display_name, approved: true, active: true, company_id: null, can_manage_people: false,
    title: null, department: null, phone: null, email: id.replace(/^p-/, '') + '@example.invalid', bio: null, expertise: [], region: null, avatar_path: null,
    created_at: new Date(Date.now() - 90 * DAY).toISOString(), ...extra,
  });
  return [
    P('p-owner', 'host', 'client', '가상 소유자', { title: '소유자', department: '운영팀' }),
    P('p-admin', 'admin', 'client', '가상 관리자', { title: '관리자', department: '운영팀' }),
    P('p-head1', 'user', 'consultant', '가상 팀장', { title: '팀장', department: '가상 팀' }),
    P('p-user', 'user', 'consultant', '가상 컨설턴트', { title: '컨설턴트', department: '가상 팀' }),
  ];
}
