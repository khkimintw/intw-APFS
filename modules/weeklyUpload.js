// 주간 엑셀 업로드 상태. 보고 주는 토요일~금요일(한국 시간)이고, 실제 화면은 DB 함수(weekly_upload_status)가 같은 규칙으로 계산한다.
import { reportingWeek, within, koreaDate } from './operationsDashboard.js';

export const SKIP_REASONS = ['기업 목록에서 직접 등록했어요', '이번 주는 새로 들어온 경영체가 없어요'];
const countsAsUpload = batch => !batch.undone_at && Number(batch.inserted_count || 0) + Number(batch.duplicate_count || 0) > 0 && batch.created_at;

// 가상 화면용: 업로드 이력·건너뛰기 기록·직접 등록 경영체로 이번 주 상태를 만든다.
export function weeklyUploadStatus({ batches = [], skips = [], companies = [], today = koreaDate() }) {
  const { saturday, friday } = reportingWeek(today);
  const inWeek = value => value && within(koreaDate(new Date(value)), saturday, friday);
  const uploads = batches.filter(batch => countsAsUpload(batch) && inWeek(batch.created_at));
  const skip = skips.find(item => item.week_start === saturday);
  return {
    week_start: saturday, week_end: friday,
    uploaded_at: uploads.map(batch => batch.created_at).sort().pop() || null,
    manual_count: companies.filter(company => company.source_row_number == null && !company.source_sheet && inWeek(company.created_at)).length,
    skipped: !!skip, skip_reason: skip?.reason || '', skipped_by: skip?.skipped_by || null, skipped_at: skip?.created_at || null,
  };
}
export const uploadPending = status => !!status && !status.uploaded_at && !status.skipped;
// 화면 문구: 이번 주 상태 한 줄
export function weeklyUploadLabel(status) {
  if (!status) return '';
  if (status.uploaded_at) return '이번 주 업로드 완료';
  if (status.skipped) return '이번 주는 건너뛰기로 했어요';
  return '이번 주 엑셀을 아직 안 올렸어요';
}
