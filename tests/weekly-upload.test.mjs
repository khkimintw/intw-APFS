import test from 'node:test';
import assert from 'node:assert/strict';
import { weeklyUploadStatus, uploadPending } from '../modules/weeklyUpload.js';

const today = '2026-12-16'; // 수요일 → 이번 주는 12/12(토)~12/18(금)
test('이번 주 업로드가 없으면 대기, 올리면 완료', () => {
  const empty = weeklyUploadStatus({ today });
  assert.equal(empty.week_start, '2026-12-12'); assert.equal(empty.week_end, '2026-12-18');
  assert.equal(uploadPending(empty), true);
  const done = weeklyUploadStatus({ today, batches: [{ inserted_count: 3, duplicate_count: 0, created_at: '2026-12-14T02:00:00Z' }] });
  assert.equal(uploadPending(done), false); assert.ok(done.uploaded_at);
});
test('지난주 업로드·되돌린 업로드·등록 0건은 이번 주 업로드로 치지 않는다', () => {
  const status = weeklyUploadStatus({ today, batches: [
    { inserted_count: 5, created_at: '2026-12-11T02:00:00Z' },
    { inserted_count: 5, created_at: '2026-12-14T02:00:00Z', undone_at: '2026-12-14T03:00:00Z' },
    { inserted_count: 0, duplicate_count: 0, created_at: '2026-12-15T02:00:00Z' },
  ] });
  assert.equal(uploadPending(status), true);
});
test('건너뛰기를 하면 대기가 아니고, 직접 등록 경영체 수를 센다', () => {
  const status = weeklyUploadStatus({ today, skips: [{ week_start: '2026-12-12', reason: '기업 목록에서 직접 등록했어요' }],
    companies: [{ created_at: '2026-12-15T01:00:00Z' }, { created_at: '2026-12-15T01:00:00Z', source_row_number: 4 }, { created_at: '2026-12-01T01:00:00Z' }] });
  assert.equal(uploadPending(status), false); assert.equal(status.skipped, true); assert.equal(status.manual_count, 1);
});
