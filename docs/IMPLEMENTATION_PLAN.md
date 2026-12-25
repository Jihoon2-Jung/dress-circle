# JH Dress Circle — 마스터 구현 계획 (`IMPLEMENTATION_PLAN`)

> **연관 작업지시서:**
> - **1부 (아키텍처 & UI/UX):** [SPEC_1_UI_ARCH.md](./SPEC_1_UI_ARCH.md)
> - **2부 (데이터·포맷터·검색·Workers AI·이관·마일스톤):** [SPEC_2_DATA_EXEC.md](./SPEC_2_DATA_EXEC.md)
> - **모바일 마스터 계획 (iOS 중심):** [MOBILE_IMPLEMENTATION_PLAN.md](./MOBILE_IMPLEMENTATION_PLAN.md)
> - **iOS 개발 작업지시서:** [SPEC_MOBILE_IOS.md](./SPEC_MOBILE_IOS.md)
> - **현재 상태:** **M1~M4 앱 전체 · M5 이관 완료 · M6 GitHub Pages 배포 완료 + UX/통계 고도화 · 웹앱 전수 감사 안정화 패치 15건 · 웹 GIS 1시간 단기 토큰 캐시 + 모바일 iOS 전환 Phase 1~4(M1~M3 전체) + 실기기 UI 피드백 반영(복사 버튼 줄바꿈 방지 및 `복사` 통일 · UI 내 `9단` 문구 제거 · 모바일 날짜 입력 7:5 겹침 수정 · 클라우드 동기화 `임시저장` 버튼 & 멀티 드래프트 임시저장함 · 스키마 업그레이드 캐시 자동 복구 · 관극 사진 순서 변경 및 대표 지정) + UX 1차 개선(필터 패널 토글/통합 활성 칩 · 사진 장수 배지 · 카드 본문 탭 열기 · 스크롤 초기화 · 복사 실패 경고 토스트 · 충돌 모달 로컬 시각/최신 비교 · 경고 토스트 노출 연장) + UX 2차 개선(다중 사진 라이트박스 탐색 · 모바일 작성 하단 고정 액션 바/오류 필드 자동 포커스/로컬 자동저장 즉시 플러시 및 상태 분리 · 리뷰 상단 배너 슬림화/다중 임시저장 선택 · AppShell 인증/미동기화 상단 액션 배너) + UX 3차 개선(월별 관극 막대 드릴다운 및 월 필터 칩 · BottomSheet 핸들/헤더 아래로 스와이프 닫기 · 부록 입력 안정 key 적용) 완료** (`npm run typecheck` 0오류, Vitest 10스위트 93건 + Python unittest 7건 = 총 100건 통과, 웹 PWA + Capacitor 듀얼 빌드 · `npx cap sync ios` · `plutil -lint` 검증 완료)

---

## 1. 확정된 핵심 의사결정 요약

| 항목 | 확정 결정 |
| :--- | :--- |
| **프로젝트 형태** | `JH_Wine_Forest`와 독립된 별도 웹앱 PWA(`JH_Dress_Circle`, GitHub Pages `base: '/dress-circle/'`, 추후 Capacitor `./` 빌드 호환) |
| **클라우드 DB** | **개인 Google Drive (`JH_Dress_Circle/`)** 무료 저장소 — `theater_db.json` + `theater_embeddings.json` + `photos/` + `backups/` |
| **맥락 추천 검색** | **Option A: Cloudflare Workers AI (`@cf/baai/bge-m3`) 얇은 무상태 프록시** + 로컬 키워드(초성·띄어쓰기 무시·필드 가중치) 하이브리드 융합 (`0.45 * lexical + 0.55 * semantic`). 선택적 `X-App-Client-Key`는 기기별 `localStorage`에만 분리 보관 |
| **후기 구조** | 사용자 확정 **9단 포맷**: ① 제목 ② `[관람일-개인코드 + 시작시간 + (런타임분)]` ③ 디테일 공연장명 ④ 선택이유(배우·연출·극단) ⑤ 옵션 한줄평 ⑥ 핵심 비평 3축(연출·희곡 / 배우·연기 / 무대·조명·소품·음향) ⑦ 옵션 추천여부(부록보다 선행) ⑧ `+ ` 부록 ⑨ 해시태그(마지막 줄 바로 다음 줄 `\n` 연결, 부정 후기 시 복사 생략 토글) |
| **별점 정책** | **별점·점수 절대 미사용** (Zod 검증에서 `rating`/`score`/`stars` 입력 차단, UI·출력 전 영역 배제) |
| **부정 후기 보호** | `hideHashtagsOnCopy` 토글 ON 시 인스타 복사 텍스트에서만 `#해시태그` 제거 (내부 DB 검색은 유지) |
| **기존 데이터 이관** | 보유 중인 인스타 JSON 내 순수 관극 후기 **151건** (`2021-11-26 ~ 2026-11-22`, 비관극/스태프 회고 제외) 및 첨부 사진(약 350장)을 Python 파서 + 외부 채팅 AI 정제 + 1024px WebP `photo_bundle/` 일괄 압축·업로드 파이프라인으로 이관 |

---

## 2. 형제 프로젝트(`../JH_Wine_Forest`) 재사용 레퍼런스 가이드

| 적용 영역 | 구현 파일 (`JH_Dress_Circle/`) | 적용 사항 |
| :--- | :--- | :--- |
| **Google Drive API & 백업** | `src/services/storage/googleDriveAdapter.ts`, `syncEngine.ts`, `localCache.ts` | `JH_Dress_Circle/` 폴더, `theater_db.json` + `theater_embeddings.json` 분리 저장, Write Mutex, 주간 자동 백업, `pre_restore` / `conflict` 대피 백업, `composeDraft` 자동 임시저장 |
| **인증 어댑터 추상화** | `src/services/auth/*` | Web GIS `drive.file` 스코프 및 세분화 동의 검증, 1시간 유효기간 내 강제 리프레시·PWA 재실행 단기 토큰 복원(만료/401/로그아웃 즉시 파기), 추후 Capacitor 네이티브 어댑터 교체 호환 |
| **이미지 리사이징 & 라이트박스** | `src/services/media/*`, `src/components/common/PhotoLightbox.tsx` | 1024px WebP 압축, 캐시 에폭 가드, 동시 5건 제한 큐, `bundle:<filename>` 사진 번들 일괄 업로드 |
| **모달/확인창/토스트** | `BottomSheet.tsx`, `ConfirmDialog.tsx`, `ConflictModal.tsx`, `ToastBar.tsx` | `window.confirm`/`alert` 완전 배제, ESC 모달 스택 및 body 스크롤 잠금 |
| **인스타 Export 파싱·AI 프롬프트** | `scripts/instagram_theater_importer.py` | Mojibake 복구·9단 파서·외부 AI 배치 프롬프트·1024px WebP `photo_bundle/` 생성·`127.0.0.1:8767` 검수 UI |

---

## 3. 마일스톤 진행 현황

- [x] **M1:** 프로젝트 스캐폴딩(`base: '/dress-circle/'`), 시어터 디자인 토큰, Zod 스키마(`TheaterReview` & 선택적 `TheaterDraft`), 9단 인스타 포맷터 + 단위 테스트 (`instagramFormatter.test.ts` 11건, `schemaValidation.test.ts` 12건)
- [x] **M2:** Cloudflare Workers AI (`@cf/baai/bge-m3`) 무상태 프록시(`workers/embedding-proxy/`) + 하이브리드(어휘+코사인) 검색 엔진 + 단위 테스트 (`hybridSearch.test.ts` 9건)
- [x] **M3:** Google Drive (`JH_Dress_Circle/`) 어댑터, Write Mutex, IndexedDB 캐시, `useTheaterStore` (`saveDraft`/`deleteDraft`/`publishDraftAsReview` 포함) + 단위 테스트 (`syncConflict.test.ts` 4건, `theaterStore.test.ts` 2건)
- [x] **M4:** `OnboardingView`, `AppShell`, `ReviewsPage` (전용 `titleGroupKey` 필터·`?review=` 직통 열람·임시저장 이어쓰기 배너·사진 미첨부 상단 알림 배너/필터·카드/상세 1클릭 사진 바로 올리기 유도·순수 초성 AI 호출 제외·40편 점진 렌더링), `ComposePage` (실시간 미리보기·명시적 `임시저장` 버튼 & 접이식 `임시저장함`·모바일 날짜 7:5 겹침 방지 레이아웃·`AI 다듬기용 프롬프트 복사`·`SmartPasteModal` JSON/인스타글 자동 채움·N차 비교·사진 지연 삭제·만료 드래프트 방어), `ArchivePage` (복합 공연장 트리 + 3탭 인사이트 + N차 부제/띄어쓰기 통합 및 날짜 칩 바로 열람), `SettingsPage` (Drive·백업·JSON·사진번들 부분 실패 복구·공연장 일괄 병합·사진 미첨부 점검·Workers AI 관리 및 비활성화) + 단위/UI/감사 테스트 (`venueAndParser.test.ts` 6건, `uiComponents.test.tsx` 16건, `auditFixes.test.tsx` 12건, `mobileNative.test.ts` 15건, `photoLightbox.test.tsx` 6건)
- [x] **M5:** `scripts/instagram_theater_importer.py` (`--existing-db` 증분 중복 제외 지원 포함) 및 `tests/test_instagram_theater_importer.py` (7건) 검증 + 기존 151건·357장 WebP 번들 이관 완료
- [x] **M6:** `.github/workflows/deploy.yml` (Node 24 대응 공식 액션 `v5`~`v7` 업그레이드) 및 GitHub Pages(`/dress-circle/`) 배포·Google Drive 연동 완료

---

## 4. 다음 실행 가이드 (사용자 로컬 151건 이관 & 배포)

1. **로컬 151건 + 사진 1024px WebP 번들 이관 실행 (프로젝트 밖 `~/Documents` 경로 사용):**
   ```bash
   # 1) 1차 결정적 파싱 + 외부 채팅 AI 배치 프롬프트 생성
   python3 scripts/instagram_theater_importer.py \
     --export-dir ~/Documents/Wine_Tasting \
     --work-dir ~/Documents/insta_theater_work

   # 2) (선택) 외부 채팅 AI에 ai_prompts/ai_prompt_batch_*.txt 붙여넣기 후 받은 JSON 적용
   python3 scripts/instagram_theater_importer.py \
     --work-dir ~/Documents/insta_theater_work \
     --apply-ai-json ~/Documents/insta_theater_work/ai_responses/

   # 3) 로컬 검수 서버(127.0.0.1:8767)에서 Diff 확인 후 theater_db.json + photo_bundle/ 내보내기
   python3 scripts/instagram_theater_importer.py \
     --work-dir ~/Documents/insta_theater_work \
     --serve
   ```
2. **앱에 데이터 및 사진 일괄 반영:**
   - 앱 `설정 → theater_db.json 가져오기`로 151건 업로드
   - 이어서 `설정 → photo_bundle WebP 파일 일괄 선택`으로 압축된 사진들을 한 번에 선택해 Google Drive `photos/` 업로드·자동 연결
3. **Cloudflare Workers AI 프록시 배포 (`workers/embedding-proxy/`):**
   - `wrangler.toml`의 `ALLOWED_ORIGINS`에 본인 GitHub Pages 출처 설정 → `npx wrangler login && npx wrangler deploy` → 발급된 URL을 앱 `설정 → 맥락 추천 검색`에 등록 후 `미생성/변경분 임베딩 일괄 갱신` 실행
4. **GitHub Pages 배포 (`dress-circle` 저장소):**
   - GitHub 저장소 `Settings → Secrets and variables → Actions`에 `VITE_GOOGLE_CLIENT_ID` (및 선택 `VITE_EMBEDDING_WORKER_URL`) 등록 후 `main` 브랜치 푸시
