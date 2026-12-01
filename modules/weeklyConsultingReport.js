export const CONSULTING_SOURCE = '농금원 업무 시스템 경영체·회차 기록';

export function isLegacyCompany(company) {
  return /^1\s*\.\s*경영체\s*리스트/.test(company.source_sheet || '') && company.source_row_number != null;
}

export function fridayReportPeriod(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const day = new Date(`${date.year}-${date.month}-${date.day}T00:00:00Z`);
  // Saturday starts the next reporting period. All dates are Seoul calendar dates.
  const end = new Date(day);
  end.setUTCDate(end.getUTCDate() + (5 - day.getUTCDay() + 7) % 7);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 6);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

export function isValidReportPeriod(start, end) {
  const valid = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  return valid(start) && valid(end) && start <= end;
}

export function scheduledInPeriod(sessions, start, end) {
  return sessions.filter(session => session.scheduled_on && session.scheduled_on >= start && session.scheduled_on <= end);
}

export async function buildWeeklyConsultingXlsx({ companies, sessions, start, end, peopleById }) {
  if (!isValidReportPeriod(start, end)) throw new Error('보고 기간을 확인하세요.');
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '인트윈';
  const info = workbook.addWorksheet('보고 기준');
  info.columns = [{ width: 25 }, { width: 88 }];
  info.addRows([
    ['보고 시작일 (KST)', start], ['보고 마감일 (KST)', end],
    ['기준 자료', CONSULTING_SOURCE], ['내보낸 시각 (KST)', new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })],
    ['기간 내 회차', '회차의 등록 일정 기준. 실제 수행 여부는 보고 상태와 별도로 확인하세요.'],
    ['누적 관리일지', '내보낸 시점의 경영체와 회차 상태. 과거 마감일의 상태를 복원한 자료가 아닙니다.'],
  ]);
  info.getColumn(1).font = { bold: true };
  const addTable = (name, headers, widths) => {
    const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = headers.map((header, index) => ({ header, width: widths[index] }));
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2C6856' } };
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
    return sheet;
  };
  const consultant = company => peopleById[company.assigned_consultant_id]?.display_name ||
    (company.assigned_consultant_id ? '배정됨' : '미배정');
  const roster = addTable('누적 컨설팅관리일지', ['경영체명', '테마', '접수일자', '발표일정', '진행 상태', '담당 컨설턴트',
    'IR 구분', 'IR 회차', '기업진단', '컨설팅 1차', '컨설팅 2차', '컨설팅 3차', '컨설팅 4차', '제출 완료 회차', '경영체 보고 상태'],
    [32, 18, 14, 16, 16, 20, 12, 10, 23, 23, 23, 23, 23, 18, 20]);
  const byId = new Map(companies.map(company => [company.id, company]));
  const byCompany = new Map();
  for (const session of sessions) {
    if (!byId.has(session.company_id)) continue;
    if (!byCompany.has(session.company_id)) byCompany.set(session.company_id, []);
    byCompany.get(session.company_id).push(session);
  }
  for (const company of byId.values()) {
    const own = byCompany.get(company.id) || [];
    const cell = (kind, round) => {
      const session = own.find(item => item.kind === kind && item.round_number === round);
      return session ? [session.scheduled_on, session.remote ? '비대면' : '', session.report_status].filter(Boolean).join(' · ') : '';
    };
    roster.addRow([company.business_name, company.theme, company.intake_date, company.presentation_date, company.status,
      consultant(company), company.ir_direct ? 'IR 직행' : company.ir_confirmed ? 'IR 확정' : '', company.ir_round ? `${company.ir_round}회차` : '', cell('diagnosis', 1),
      ...[1, 2, 3, 4].map(round => cell('consulting', round)),
      own.filter(item => item.report_status === '제출 완료').length, company.report_status]);
  }
  const weekly = addTable('기간 내 회차', ['일정', '경영체명', '회차', '방식', '담당 컨설턴트', '일정 확정', '보고 상태', '파일 등록일 (KST)'],
    [14, 35, 18, 12, 20, 14, 18, 26]);
  for (const session of scheduledInPeriod(sessions, start, end)) {
    const company = byId.get(session.company_id);
    if (!company) continue;
    weekly.addRow([session.scheduled_on, company.business_name,
      session.kind === 'diagnosis' ? '기업진단' : `컨설팅 ${session.round_number}차`,
      session.remote ? '비대면' : '대면', consultant(company), session.appointment_confirmed ? '확정' : '미확정',
      session.report_status, session.report_file_uploaded_at ? new Date(session.report_file_uploaded_at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' }) : '']);
  }
  return new Blob([await workbook.xlsx.writeBuffer()], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
