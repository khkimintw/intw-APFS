// 화면 곳곳의 '사람 이름 → 상세 사이드바' 연결 규칙(순수 함수). 컴포넌트는 components/people/PersonName.jsx.
import { assignmentNames, COMPANY_LABEL } from './team.js';
import { noConsultantLabel } from './phoneConsult.js';

export const PERSON_TYPES = ['profile', 'consultant', 'contact'];
const isAdminViewer = viewer => ['host', 'admin'].includes(viewer?.role);

/**
 * 이 사람 이름을 눌러 사이드바를 열 수 있나? 열 수 없으면 글자로만 보인다.
 * AC/VC 심사역(contact)은 관리자만 볼 수 있다. 나머지는 서버가 권한을 다시 확인한다(팀 밖이면 사이드바가 안내를 띄운다).
 */
export function canOpenPerson(type, id, viewer) {
  if (!id || !PERSON_TYPES.includes(type)) return false;
  if (type === 'contact') return isAdminViewer(viewer);
  return true;
}

/**
 * 경영체의 담당 컨설턴트 문구를 조각으로 나눈다. modules/team.js consultantText와 같은 글자를 만들되,
 * 사람 이름 조각에는 명단 id를 붙여 누를 수 있게 한다. 예: [{text:'진단 '},{text:'이형제',id:'c1'},{text:' · 맞춤 '},…]
 * peopleById: 명단 id → { display_name } (Workspace의 peopleById). fallback: 배정이 없을 때 문구.
 */
export function consultantSegments(company, peopleById = {}, fallback) {
  if (!company) return [{ text: fallback ?? '—' }];
  const names = assignmentNames(company);
  if (!names || !names.any) {
    const id = company.consultant_id, name = id ? peopleById?.[id]?.display_name || peopleById?.[id]?.name : '';
    if (id && name) return [{ text: name, id }];
    const text = fallback ?? (id ? '배정됨' : noConsultantLabel(company));
    return [{ text: names ? text || '미배정' : text }];
  }
  const piece = items => items.flatMap((item, index) => [
    ...(index ? [{ text: '·' }] : []),
    item.id ? { text: item.name, id: item.id } : { text: item.name },
    ...(item.company ? [{ text: `(${COMPANY_LABEL})` }] : []),
  ]);
  const flat = items => items.map(item => item.company ? `${item.name}(${COMPANY_LABEL})` : item.name).join('·');
  const { diagnosis, custom } = company.assignments;
  const d = flat(diagnosis), c = flat(custom);
  if (d && d === c) return merge([...piece(diagnosis), { text: ' (진단·맞춤)' }]);
  const out = [];
  if (d) out.push({ text: '진단 ' }, ...piece(diagnosis));
  if (c) out.push({ text: (d ? ' · ' : '') + '맞춤 ' }, ...piece(custom));
  return merge(out);
}
// 이웃한 글자 조각은 하나로 합친다(렌더링·테스트가 단순해진다).
function merge(parts) {
  const out = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (!part.id && last && !last.id) last.text += part.text; else out.push({ ...part });
  }
  return out;
}
export const segmentsText = parts => parts.map(part => part.text).join('');
