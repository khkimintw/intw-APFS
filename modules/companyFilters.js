// Pure list filtering shared by the company table and the XLSX export (both use the same `visible` rows).
import { companyIntake } from './intakeDate.js';
import { phoneConsultDone, isSelfConsultant } from './phoneConsult.js';
export const ALL = '전체';

// IR 직행은 컨설턴트 배정 단계가 없다. 저장된 단계가 '배정 대기'·'등록 검토'(또는 빈칸)이면 목록에는 '—'로 보이고,
// '배정 대기' 거르기에도 들어가지 않는다. 진단·컨설팅 같은 다른 단계를 직접 고른 경우는 그대로 보인다.
const WAITING = new Set(['', '배정 대기', '등록 검토']);
export const companyStage = company => (company?.ir_direct && WAITING.has(String(company.status || '').trim()) ? '' : String(company?.status || ''));

/** Distinct, non-empty intake_date values; date-like values unified to YYYY-MM-DD (week labels kept as-is), newest first. */
export function intakeOptions(companies) {
  return [...new Set(companies.map(companyIntake).filter(Boolean))]
    .sort((a, b) => b.localeCompare(a, 'ko', { numeric: true }));
}

export function filterCompanies(companies, f) {
  const query = String(f.search || '').trim().toLowerCase();
  const digits = query.replace(/\D/g, '');
  const intake = f.intake ?? ALL;
  const category = f.directOnly ? 'ir' : (f.category ?? ALL);
  const abandoned = company => /포기/.test(String(company.status || ''));
  const reapplicant = company => /재도전|^(o|y|true|1|예)$/i.test(String(company.reapplicant || ''));
  const categoryMatch = company => category === ALL || (category === 'ir' && !!company.ir_direct) || (category === 'consult' && !company.ir_direct) || (category === 'exclude_abandoned' && !abandoned(company)) || (category === 'abandoned' && abandoned(company)) || (category === 'reapplicant' && reapplicant(company));
  return companies.filter(company =>
    (f.theme === ALL || !f.theme || company.theme === f.theme)
    && (f.status === ALL || !f.status || companyStage(company) === f.status)
    && (intake === ALL || companyIntake(company) === intake)
    && (f.consultant === ALL || !f.consultant || (f.consultant === 'none' ? !company.consultant_id && !isSelfConsultant(company) : f.consultant === 'self' ? isSelfConsultant(company) : company.consultant_id === f.consultant))
    && categoryMatch(company)
    && (!f.phone || f.phone === ALL || (f.phone === 'done' ? phoneConsultDone(company) : f.phone === 'todo' ? !phoneConsultDone(company) : true))
    && (!query || String(company.business_name || '').toLowerCase().includes(query)
      || (digits.length >= 3 && String(company.business_registration_number || '').replace(/\D/g, '').includes(digits))));
}

/** '접수 주차' only when an actual stored value mentions 주/주차; otherwise '접수일'. Values are never transformed. */
export function intakeLabel(companies) {
  return companies.some(company => String(company.intake_date ?? '').includes('주')) ? '접수 주차' : '접수일';
}
