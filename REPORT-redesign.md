# 전면 리디자인 + HotBoard 기능 이식 — 결과 보고

브랜치 `apfs/redesign` (기준: 운영 main `e432704`). 푸시·배포·운영 DB 변경은 하지 않았습니다.

## 1. 한눈에 보기

- **새 모양**: 연회색 바탕, 흰 타일(1px 테두리·작은 라운드), 얇은 상단 유틸리티 바, 선 아이콘 사이드바, 탭 밑줄·알약 토글. 대표색은 인트윈 초록 `#2c6856`, 보조색은 차분한 파랑 하나. 디자인 토큰은 `app/theme.css` 맨 위 `:root`에 모여 있습니다. 예전 화면 스타일(`globals.css`)은 그대로 두고 뒤에서 덮어씁니다.
- **공통 틀**: 왼쪽 사이드바(묶음 메뉴·아이콘·배지, 1024px 아래에서는 서랍) + 상단 헤더(검색 `Ctrl K` · 알림 · 내 프로필 · 관리자 페이지 · 로그아웃) + 모든 화면 하단 푸터(`© 2027 INTWEEN. All rights reserved.` / `Developed by Kyeonghun Kim` → https://khkim1729.github.io/, 새 탭·`noopener`). 로그인 화면에도 로고와 푸터가 있습니다.
- **관리자 사이트 `/admin/*`**: 별도 상단바·사이드바. 권한이 없으면 404 화면이 나옵니다(클라이언트 검사 + API/RLS).
- **사람**: `/people`(카드·부서별 보드), `/people/[id]`(프로필), `/settings/profile`(내 프로필 수정·사진).
- **끌어서 놓기(항상 선택창 대안 + 확인 창)**: 배정 보드, 사람 부서 보드, 받은 자료 구분.
- **Pseudo 모드**: 로그인 없이도 `로그인 없이 가상 화면 둘러보기`로 들어갈 수 있습니다(개발 서버 또는 `NEXT_PUBLIC_OFFLINE_PREVIEW=true`일 때만 노출). 관리자 / 사용자 / 기획실(구성원 관리자) 3가지 보기. 새 기능이 모두 로컬 저장소에서 동작하고 Supabase를 부르지 않습니다(기존 테스트 메일·AI 분석 엔드포인트 예외 그대로). `PSEUDO_SEED_VERSION` 6 → 7.

## 2. 기능 이동표 (예전 → 지금)

| 기능 | 예전 위치 | 지금 위치 | |
| --- | --- | --- | --- |
| 대시보드(운영 대시보드·지금 처리할 것) | 앱 내 `overview` | 같음(`/`) | ✔ |
| 엑셀 업로드(비교·반영·최근 등록 이력·취소) | `import` | 같음 + 이력 전체는 `/admin/data` | ✔ |
| 기업 목록(검색·필터·정렬·일괄 처리·XLSX·미리보기 패널·경영체 추가) | `companies` | 같음 | ✔ |
| 기업 상세 탭 5개(개요·받은 자료·진단·컨설팅·AI 보고서·이력) | `detail` | 같음 | ✔ |
| 받은 자료: 파일 + Drive 링크, 분류 확인, 구분 변경 | 상세 탭 | 같음 + **자료를 구분 칩으로 끌어서 이동** | ✔ |
| 배정 관리(추천·일괄 배정·안내 메일) | `assign` | 같음 + **배정 보드(끌어서 배정)** | ✔ |
| 검토 의견서(PDF→PPT) | `review` | 같음 | ✔ |
| 보고 현황 / 보고·정산(주간 보고 XLSX 포함) | `reports`·`settlement` | 같음 | ✔ |
| IR 캘린더 | `ir` | 같음 | ✔ |
| 발송 이력 | `delivery` | `/admin/delivery` (예전 주소는 자동 이동) | ✔ |
| 메일 발송(경영체 상세·일괄) | 상세·목록 | 같음 | ✔ |
| 계정 및 권한(이메일 표시, 역할·승인·활성) | `users` | `/admin/accounts` (+ 구성원 정보 관리 권한 토글, 소유자만) | ✔ |
| 활동 기록·되돌리기 | `activity` | `/admin/activity` (Pseudo에서도 동작) | ✔ |
| 내 프로필(이름) | `settings` | `/settings/profile` (직함·소속·연락처·소개·전문분야·지역·사진 추가) | ✔ |
| 알림 벨 | 상단바 | 상단 헤더 | ✔ |
| 제거·삭제 전 확인 창(`window.confirm`) | 곳곳 | 모두 유지, 새 동작(끌어 놓기·권한 토글 등)에도 적용 | ✔ |
| 화면 미리보기(Pseudo) | 사이드바 | 사이드바 + 로그인 없이 진입 | ✔ |
| 새로고침 | 상단바 | 각 화면 제목 줄 | ✔ |

예전 화면 이름(`users`, `activity`, `delivery`, `settings`)을 가리키는 주소나 저장된 상태는 새 주소로 자동 이동합니다. 발송 이력에서 경영체를 누르면 상세의 이력 탭이 열립니다(`/?c=<id>&t=history`).

## 3. 적용할 마이그레이션 (순서대로)

1. `supabase/migrations/20261204120000_p1_people_profiles.sql` — 하나뿐입니다. 이미 적용된 `20261203100000`(update_own_profile)·`20261203110000`(activity_log) 뒤에 적용하세요. 여러 번 실행해도 안전합니다.

내용:
- `profiles`에 `title, department, phone, bio, expertise text[], region, avatar_path, can_manage_people` 추가(길이·모양 제약 포함).
- **열 단위 권한**: 이 표는 열마다 권한을 줍니다. 일반 열(`title, department, avatar_path, can_manage_people`)만 API가 직접 읽고, 연락처·소개·지역·전문분야·이메일은 **`list_people()`** 로만 읽습니다(공개 범위를 서버에서 적용 — 화면 가림이 아니라 DB가 비워서 줍니다).
- `private.can_manage_people()`, `private.can_see_person_field()`, `public.list_people()`, `public.update_own_profile_details(jsonb)`, `public.manage_person_profile(uuid, jsonb)` (모두 `security definer`, `search_path=''`, anon 차단).
- **보호 트리거** `private.guard_profile_columns`: 관리자가 아니면 역할·유형·소속 경영체·승인·활성을 바꿀 수 없고, `can_manage_people`은 소유자만 바꿀 수 있습니다.
- **기존 보호 트리거 호환(확인 필요)**: 저장소의 `drafts/20261117_api_rls_hardening.sql`에 있는 `private.guard_profile_change()`가 운영에 적용돼 있으면, 관리자가 아닌 계정의 `update_own_profile`은 이미 막혀 있을 수 있습니다. 이 마이그레이션은 그 함수가 있을 때만 "프로필 저장 함수가 거는 임시 표시가 있고 역할·승인 등은 그대로인 경우"를 통과시키도록 다시 정의하고, `update_own_profile(text)`도 같은 모양으로 다시 만듭니다. 운영 DB의 실제 함수 본문과 다르면 이 부분만 먼저 확인해 주세요(저는 운영 DB를 보지 않았습니다).
- `privacy_settings`(전화·이메일·지역·소개·전문분야별 `members|managers|admins`, 읽기: 구성원 / 쓰기: 관리자), `feedback`(본인 입력, 관리자 열람·상태 변경).
- `avatars` 저장소 버킷(비공개, 1MB, jpg/png/webp). 경로 `{프로필id}/avatar-{시각}.{확장자}`. 쓰기는 본인 폴더 또는 구성원 관리 권한자, 읽기는 승인된 구성원.
- 활동 기록 트리거에 `privacy_settings` 추가, `revert_activity`가 이 표도 되돌리게 확장(공개 범위 되돌리기는 소유자만).

**배포 순서**: 마이그레이션 → 앱 배포. 순서가 바뀌어도 서버가 새 열을 확인해 없으면 기본 열로 읽으므로 로그인·기존 화면은 멈추지 않습니다(사람·프로필 화면만 비어 보임).

## 4. 검증

- `npm run build` 통과 (정적 13쪽 + `/people/[id]` 동적).
- `npm test` — 순수 규칙(`modules/people.js`), Pseudo API 경로, 필터. `npm run test:people` 에는 **빈 PostgreSQL(PGlite)에 마이그레이션을 실제 적용해 보는 권한 시험**(`tests/people-rls.test.mjs`)이 포함됩니다: 본인만 본인 칸 수정, 역할·승인 승급 차단, 구성원 관리자가 타인 수정 가능·소유자는 불가, `can_manage_people` 소유자만, 연락처 공개 범위별 가림, 승인 전 계정은 목록 불가, 의견·사진 저장소 권한, 활동 기록 연결. `npm run test:rls`(기존)도 통과.
- Playwright로 Pseudo 모드에서 확인: 배정 보드 끌기·선택창 이동, 사람 보드 끌기, 1MB 초과 사진 거절 메시지, 사진 자르기·저장, 프로필 저장, 공개 범위 저장 확인 창, `Ctrl K`, 의견 보내기→관리자 목록.
- 새 컨텍스트의 리뷰 에이전트로 diff 검토 후 지적 사항(활동 기록 이름표, 프로필 열 fallback, 새로고침 버튼 복구, "소속 없음" 이동 선택창, 사진 주소 만료, 상세 탭 이동, 미리보기 안내 문구, 저장소 정책 보강)을 반영했습니다.

## 5. 남은 일 · 알아 둘 점

- 사진·개인정보 흐름과 마이그레이션은 실제 Supabase에서는 확인하지 못했습니다(운영 DB 금지). 적용 후 ① 내 프로필 사진 올리기 ② 구성원 관리 권한 부여(소유자) ③ 공개 범위 바꿔 보기 ④ 일반 사용자 계정에서 `/admin` 404 를 한 번씩 확인해 주세요.
- `/admin` 404는 화면상 404입니다(HTTP 상태는 200). 데이터는 API·RLS가 막습니다.
- 푸터의 `© 2027`은 요청 문구 그대로입니다.
- "사이드바 밖 순서 바꾸기" 같은 추가 끌기 편집은 넣지 않았습니다(필요한 곳 세 군데만).
- 예전 CSS(`globals.css`, 114KB)는 남겨 두고 덮어쓰는 방식입니다. 안정화된 뒤 안 쓰는 규칙을 줄이면 좋습니다.
- 엑셀 업로드 화면의 "최근 등록 이력"은 업로드 직후 바로 취소할 수 있게 그대로 두었고, 전체 이력은 `/admin/data`에 있습니다.

## 6. 화면 캡처

`qa-redesign/` (git 제외). 이름 뒤 숫자는 가로 폭(1440 / 1024 / 375).

`dashboard`, `companies`, `detail-overview`, `detail-docs`, `detail-sessions`, `detail-ai`, `detail-history`, `assign`, `ir`, `reports`, `import`, `review`, `settlement`, `people`, `people-board`, `person`, `person-edit`, `my-profile`, `admin-home`, `admin-accounts`, `admin-people`, `admin-privacy`, `admin-activity`, `admin-delivery`, `admin-data`, `admin-feedback`, `user-dashboard`, `user-companies`, `admin-404`, 그리고 동작 확인용 `assign-board-dnd`, `people-board-dnd`, `avatar-crop`, `my-profile-avatar`, `palette`.
