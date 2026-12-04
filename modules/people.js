// 사람(구성원) 정보 규칙. 화면·서버 API·Pseudo가 같은 규칙을 쓰도록 한곳에 둔다.
export const AVATAR_MAX_BYTES = 1024 * 1024;
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const AVATAR_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const EXPERTISE_MAX = 8;

// 본인·구성원 관리자가 고칠 수 있는 칸. 역할·승인·활성·소속 경영체는 여기에 없다.
export const PROFILE_FIELDS = ['display_name', 'title', 'department', 'phone', 'bio', 'expertise', 'region'];
const LIMITS = { display_name: 100, title: 60, department: 60, phone: 40, bio: 600, region: 40 };
export const FIELD_LABELS = { display_name: '이름', title: '직함', department: '소속 부서', phone: '연락처', bio: '소개', expertise: '전문분야', region: '지역', email: '이메일' };

export const ROLE_LABEL = { host: '소유자', admin: '관리자', user: '사용자' };
export function roleChip(person) {
  if (!person) return '';
  if (person.role === 'host') return '소유자';
  if (person.role === 'admin') return '관리자';
  return person.user_kind === 'consultant' ? '컨설턴트' : '경영체';
}
export function initials(name) {
  const value = String(name || '').trim();
  if (!value) return '?';
  const words = value.split(/\s+/);
  if (/^[A-Za-z]/.test(value) && words.length > 1) return (words[0][0] + words[1][0]).toUpperCase();
  return Array.from(value)[0].toUpperCase();
}

export function normalizeExpertise(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[,\n，、]/);
  const seen = new Set(), out = [];
  for (const raw of list) {
    const tag = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase()); out.push(tag);
  }
  return out;
}

// 입력을 검사해 저장할 값만 돌려준다. 문제가 있으면 { error } 를 돌려준다.
export function profileFieldsPayload(input, { allowed = PROFILE_FIELDS, pseudo = false } = {}) {
  const payload = {};
  if (!input || typeof input !== 'object') return { error: '저장할 내용이 없습니다.' };
  for (const key of Object.keys(input)) {
    if (!PROFILE_FIELDS.includes(key) && key !== 'avatar_path') return { error: '바꿀 수 없는 항목이 포함되어 있습니다.' };
    if (key !== 'avatar_path' && !allowed.includes(key)) return { error: '바꿀 수 없는 항목이 포함되어 있습니다.' };
  }
  for (const key of PROFILE_FIELDS) {
    if (!(key in input) || !allowed.includes(key)) continue;
    if (key === 'expertise') {
      const tags = normalizeExpertise(input.expertise);
      if (tags.length > EXPERTISE_MAX) return { error: `전문분야는 ${EXPERTISE_MAX}개까지 입력할 수 있어요.` };
      payload.expertise = tags; continue;
    }
    if (typeof input[key] !== 'string' && input[key] !== null) return { error: FIELD_LABELS[key] + ' 형식을 확인해 주세요.' };
    const value = String(input[key] ?? '').trim();
    if (value.length > LIMITS[key]) return { error: `${FIELD_LABELS[key]}은(는) ${LIMITS[key]}자까지 입력할 수 있어요.` };
    if (key === 'display_name' && !value) return { error: '이름을 입력해 주세요.' };
    if (key === 'phone' && value && !/^[0-9+\-()\s]{5,40}$/.test(value)) return { error: '연락처는 숫자와 - 만 입력해 주세요.' };
    payload[key] = key === 'display_name' ? value : (value || null);
  }
  if ('avatar_path' in input) {
    const path = input.avatar_path;
    const shape = pseudo ? /^[A-Za-z0-9-]{1,40}\/[A-Za-z0-9._-]+$/ : /^[0-9a-f-]{36}\/[A-Za-z0-9._-]+$/;
    if (path !== null && (typeof path !== 'string' || path.length > 300 || !shape.test(path))) return { error: '프로필 사진 경로가 올바르지 않습니다.' };
    payload.avatar_path = path;
  }
  if (!Object.keys(payload).length) return { error: '저장할 내용이 없습니다.' };
  return { payload };
}

export function validateAvatarFile(file) {
  if (!file) return '사진을 선택해 주세요.';
  if (!AVATAR_TYPES.includes(file.type)) return 'JPG, PNG, WEBP 사진만 올릴 수 있어요.';
  return '';
}
// 올리기 직전 크기 검사(리사이즈 후 결과 기준). 1MB를 넘으면 안내 문구를 돌려준다.
export function avatarSizeError(size) {
  if (!size) return '사진을 읽지 못했어요. 다른 사진을 선택해 주세요.';
  if (size > AVATAR_MAX_BYTES) return `사진이 너무 커요 (${(size / 1024 / 1024).toFixed(1)}MB). 1MB 이하로 줄여서 올려 주세요.`;
  return '';
}
// 원본 파일이 1MB를 넘으면 바로 거절한다(요구사항). 작게 줄이는 처리는 그 뒤의 리사이즈가 맡는다.
export function avatarOriginalError(file) {
  const type = validateAvatarFile(file);
  if (type) return type;
  if (file.size > AVATAR_MAX_BYTES) return `사진이 너무 커요 (${(file.size / 1024 / 1024).toFixed(1)}MB). 1MB 이하 파일을 선택해 주세요.`;
  return '';
}
export function avatarStoragePath(profileId, type, stamp = Date.now()) {
  return `${profileId}/avatar-${stamp}.${AVATAR_EXT[type] || 'jpg'}`;
}

// ── 권한 ──
export const isAdminRole = person => ['host', 'admin'].includes(person?.role);
export const canManagePeople = person => isAdminRole(person) || !!person?.can_manage_people;
export function canEditPerson(viewer, target) {
  if (!viewer || !target) return false;
  if (viewer.id === target.id) return true;
  if (!canManagePeople(viewer)) return false;
  if (target.role === 'host' && viewer.role !== 'host') return false;
  return true;
}
export const canEditRoles = (viewer, target) => isAdminRole(viewer) && viewer.id !== target?.id && (target?.role !== 'host' || viewer.role === 'host');
export const canGrantPeopleManager = viewer => viewer?.role === 'host';
export const canSeeAdminSite = viewer => isAdminRole(viewer) || !!viewer?.can_manage_people;

// ── 개인정보 공개 범위 ──
// members: 승인된 구성원 모두, managers: 관리자·구성원 관리자, admins: 관리자만. 본인은 항상 본다.
export const PRIVACY_LEVELS = [['members', '구성원 모두'], ['managers', '관리자·구성원 관리자'], ['admins', '관리자만']];
export const PRIVACY_FIELDS = ['phone', 'email', 'region', 'bio', 'expertise'];
export const DEFAULT_PRIVACY = { phone: 'managers', email: 'managers', region: 'members', bio: 'members', expertise: 'members' };
export function canSeeField(viewer, ownerId, field, settings = DEFAULT_PRIVACY) {
  if (!viewer) return false;
  if (viewer.id === ownerId || isAdminRole(viewer)) return true;
  const level = settings[field] || DEFAULT_PRIVACY[field] || 'admins';
  if (level === 'members') return true;
  if (level === 'managers') return !!viewer.can_manage_people;
  return false;
}
export function maskPhone(value) {
  const digits = String(value || '');
  if (!digits) return '';
  return digits.replace(/\d(?=(?:\D*\d){4})/g, '•');
}
// 보는 사람에게 공개되지 않는 칸은 비우고 어떤 칸이 가려졌는지 함께 알려 준다.
export function applyPrivacy(viewer, person, settings = DEFAULT_PRIVACY) {
  const masked = [], out = { ...person };
  for (const field of PRIVACY_FIELDS) {
    if (!(field in person)) continue;
    if (!canSeeField(viewer, person.id, field, settings)) { masked.push(field); out[field] = field === 'expertise' ? [] : null; }
  }
  out.masked = masked;
  return out;
}

export function matchesPerson(person, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  return [person.display_name, person.title, person.department, person.region, ...(person.expertise || [])].some(v => String(v || '').toLowerCase().includes(q));
}
export function groupByDepartment(people) {
  const map = new Map();
  for (const person of people) {
    const key = person.department || '';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(person);
  }
  return map;
}
