# JH Dress Circle — 마스터 구현 계획 (`IMPLEMENTATION_PLAN`)

> **연관 작업지시서:**
> - **1부 (아키텍처 & UI/UX):** [SPEC_1_UI_ARCH.md](./SPEC_1_UI_ARCH.md)
> - **2부 (데이터·포맷터·검색·Workers AI·이관·마일스톤):** [SPEC_2_DATA_EXEC.md](./SPEC_2_DATA_EXEC.md)
> - **모바일 마스터 계획 (iOS 중심):** [MOBILE_IMPLEMENTATION_PLAN.md](./MOBILE_IMPLEMENTATION_PLAN.md)
> - **iOS 개발 작업지시서:** [SPEC_MOBILE_IOS.md](./SPEC_MOBILE_IOS.md)
> - **앱 버전:** `v1.1.1` (2027-01-02 · `package.json` 단일 기준)
> - **현재 상태 (2027-01-02):** **M1~M6 + iOS 전환 Phase 1~4 + 실물 티켓 전수 통합 + 날짜 미확정 지원 + Phase 1(티켓 4꼭짓점 크롭·필터·Gemini OCR + 3모드 글쓰기 스튜디오 + B-1 대기 티켓 인박스 + Apple 단축어 URL Scheme) + Phase 2(B-2 티켓북·시야·지출 / B-3 아카이브 AI Q&A / B-4 연간 리캡 / B-5 날짜 도우미) + 상용 감성 4단계 UX 개편 + 자동 티켓 경계·원근 정렬 고도화 + 자유 메모(`rawMemo`) 정식 저장 유실 버그 수정 + 앱·iOS·`docs/` 단일 버전 동기화 + 한국어 2단계 메모 다듬기 전후 비교 스튜디오(`TextDiffViewer`) & 상세 비교 모달 + 작성 화면 단순화(`저장+복사` 제거·주 벨벳 `저장` 승격·`완성본 등록` 탭·미리보기 보관 요약 칩·내부 테마 접이식·줄바꿈 방지) 완료** (`npm run typecheck` 0오류, Vitest 15스위트 142건 + Worker node:test 7건 + Python unittest 10건 = 총 159건 통과, 웹 PWA + Capacitor + Cloudflare Worker 배포/빌드 검증 완료)

---

## 1. 확정된 핵심 의사결정 요약

| 항목 | 확정 결정 |
| :--- | :--- |
| **프로젝트 형태** | `JH_Wine_Forest`와 독립된 별도 웹앱 PWA(`JH_Dress_Circle`, GitHub Pages `base: '/dress-circle/'`, Capacitor `./` iOS 빌드 공용) |
| **클라우드 DB** | **개인 Google Drive (`JH_Dress_Circle/`)** 무료 저장소 — `theater_db.json` + `theater_embeddings.json` + `photos/` + `backups/` |
| **무상태 AI 프록시 (`workers/embedding-proxy/`)** | **Cloudflare Worker 단일 게이트웨이 (Zero-Storage)**: ① Workers AI `@cf/baai/bge-m3` 하이브리드 맥락 검색 (`POST /embed`) ② Gemini Interactions API(`store: false`, 가성비 모델 `gemini-helium` / `gemini-3.5-flash-lite` 전용 · `carbon`/`neon` 차단) 기반 실물 티켓 Vision OCR (`POST /ticket-ocr`), 완성 후기 원문보존 정밀 분해 (`POST /ai/parse-review`), 커스텀 Gemini 스킬 실행 (`POST /ai/run-skill`), 아카이브 AI Q&A (`POST /ai/archive-qa`), 연간 관극 리캡 (`POST /ai/yearly-recap`), 날짜 미확정 힌트 분석 (`POST /ai/date-clue`). `GEMINI_API_KEY`는 Cloudflare Secret에만 보관 |
| **실물 티켓 스캔·크롭·OCR** | 앱 내 순수 Canvas 4꼭짓점 원근 보정(`ticketCropper.ts`, 8×8 호모그래피 + 2.5배 손가락 회피 루페 + 90도 회전 + 배경 색·밝기 분리·다매 통합·볼록껍질 사각형 자동 경계 추정 + `원본/선명하게/감열지 스캔` 3종 필터) → Gemini Vision OCR(또는 0원 크롭 전용) → 확정 시점에만 Drive `photos/` 업로드(취소 시 고아 파일 0건) 및 기존 후기 자동 매칭/연결 |
| **3모드 글쓰기 스튜디오 & 메모 다듬기 비교** | `자유 메모`(애플 메모장 백지 작성 + `[작성 \| 다듬기 비교]` 전환: 순수 TS 한국어 2단계 Diff 엔진 `textDiff.ts` 기반 좌우/통합 비교·변경만 보기·이전/다음 점프·원문 유지율/증감 통계·`+ ` 부록/수치/따옴표/괄호/고유명사 누락 경고·문단별 `[다듬은 글 채택]`/`[내 원문 유지]` 토글·실시간 직접 수정·외부 Gemini 클립보드 붙여넣기 및 앱 내 AI 선비교 후 반영, 상세 시트 `원본 ↔ 완성 비교` 모달 포함) · `완성본 등록`(클립보드 1탭 + 0원 로컬 파싱 + 후기 대기 티켓 자동 합체 + 선택적 AI 원문보존 정밀 분해) · `항목별 편집`(실시간 미리보기 + 앱 별도 보관 요약 칩 + 접이식 `검색 고급 옵션`). 상단/하단 액션 바는 주 벨벳 **`저장`** 단일 정식 저장 버튼으로 정리(`저장+복사` 제거, 필요한 위치에 독립 `복사` 제공). iOS `dresscircle://` URL Scheme으로 Apple 메모장/단축어 1탭 전달 지원 |
| **티켓북 · 아카이브 AI · 날짜 도우미 (Phase 2)** | `ArchivePage` 3탭(`관극 통계` · `티켓북 · 시야 · 지출` · `AI 질문 · 연간 리캡`)으로 티켓북 사진 갤러리, 극장별 좌석 시야 메모(`ticket.seatNote`) 도감, 연간 지출·예매처·등급·할인 분석, 클라이언트 RAG + Gemini 아카이브 Q&A, 0원/AI 연간 리캡 복사, 그리고 상세 시트 내 날짜 미확정 기간 파서·충돌 교차·AI 힌트·1클릭 즉시 확정 도우미를 제공 |
| **후기 구조** | 사용자 확정 **9단 포맷**: ① 제목 ② `[관람일-개인코드 + 시작시간 + (런타임분)]` ③ 디테일 공연장명 ④ 선택이유(배우·연출·극단) ⑤ 옵션 한줄평 ⑥ 핵심 비평 3축(연출·희곡 / 배우·연기 / 무대·조명·소품·음향) ⑦ 옵션 추천여부(부록보다 선행) ⑧ `+ ` 부록 ⑨ 해시태그(마지막 줄 바로 다음 줄 `\n` 연결, 부정 후기 시 복사 생략 토글) |
| **티켓 통합 정책** | **단일 `reviews[]` 저장 + 경량 UI 분리**: 모든 후기/티켓 기록에 선택적 `ticket?: TicketRecord`(티켓 사진 최대 5장, 좌석·등급·실결제금액·할인명·예매처·티켓 기재 출연진·제작사·시야 메모 `seatNote`)를 지원하되 인스타 복사본에는 절대 섞지 않는다. 기존 후기가 있는 작품은 `importDatabase('merge')`, `mergeTicketIntoReview`, 완성본 자동 합체로 기존 본문·사진을 보존한 채 티켓 슬롯만 안전 연결한다 |
| **별점 정책** | **별점·점수 절대 미사용** (Zod 검증 및 Worker AI Sanitizer에서 `rating`/`score`/`stars`/`starRating`/`grade` 입력 차단, UI·출력 전 영역 배제) |
| **부정 후기 보호** | `hideHashtagsOnCopy` 토글 ON 시 인스타 복사 텍스트에서만 `#해시태그` 제거 (내부 DB 검색은 유지) |
| **기존 데이터 이관** | ① 인스타 JSON 순수 관극 후기 **151건** + 사진 번들(`scripts/instagram_theater_importer.py`) ② 수백 장 규모 실물 티켓 전처리·Gemini 추출·검수 리포트·일괄 Import 파이프라인(`scripts/ticket_importer.py`) |

---

## 2. 형제 프로젝트(`../JH_Wine_Forest`) 재사용 레퍼런스 가이드

| 적용 영역 | 구현 파일 (`JH_Dress_Circle/`) | 적용 사항 |
| :--- | :--- | :--- |
| **Google Drive API & 백업** | `src/services/storage/googleDriveAdapter.ts`, `syncEngine.ts`, `localCache.ts` | `JH_Dress_Circle/` 폴더, `theater_db.json` + `theater_embeddings.json` 분리 저장, Drive 429/5xx 지수 백오프 재시도, Write Mutex, 주간 자동 백업, `pre_restore` / `conflict` 대피 백업, `composeDraft` 자동 임시저장 |
| **인증 어댑터 추상화** | `src/services/auth/*` | Web GIS `drive.file` 스코프 및 세분화 동의 검증, 1시간 유효기간 내 강제 리프레시·PWA 재실행 단기 토큰 복원(만료/401/로그아웃 즉시 파기), 추후 Capacitor 네이티브 어댑터 교체 호환 |
| **이미지 리사이징 & 라이트박스** | `src/services/media/*`, `src/components/common/PhotoLightbox.tsx` | 1024px WebP 압축, 캐시 에폭 가드, 동시 5건 제한 큐, `bundle:<filename>` 일반+티켓 사진 번들 일괄 업로드(24장 체크포인트 커밋 + IndexedDB 전용 지연 캐싱) |
| **모달/확인창/토스트** | `BottomSheet.tsx`, `ConfirmDialog.tsx`, `ConflictModal.tsx`, `ToastBar.tsx` | `window.confirm`/`alert` 완전 배제, ESC 모달 스택 및 body 스크롤 잠금 |
| **인스타 · 실물 티켓 이관** | `scripts/instagram_theater_importer.py`, `scripts/ticket_importer.py` | 인스타 151건 9단 파싱·검수 서버 + 수백 장 실물 티켓 1024px WebP 전처리·Gemini API/웹 추출·기존 DB 3단계 매칭·HTML 검수 리포트 |

---

## 3. 마일스톤 진행 현황

- [x] **M1:** 프로젝트 스캐폴딩(`base: '/dress-circle/'`), 시어터 디자인 토큰, Zod 스키마(`TheaterReview` · `TheaterDraft` · `TicketRecord`, `reviewHelpers.ts`), 9단 인스타 포맷터 + 단위 테스트 (`instagramFormatter.test.ts` 11건, `schemaValidation.test.ts` 12건)
- [x] **M2:** Cloudflare Workers AI (`@cf/baai/bge-m3`) 무상태 프록시(`workers/embedding-proxy/`) + 하이브리드(어휘·티켓메타+코사인) 검색 엔진 + 후기 없는 티켓 기록 임베딩/유사추천 제외 + 단위 테스트 (`hybridSearch.test.ts` 9건)
- [x] **M3:** Google Drive (`JH_Dress_Circle/`) 어댑터(429/5xx 지수 백오프 재시도 포함), Write Mutex, IndexedDB 캐시, `useTheaterStore` (`saveDraft`/`deleteDraft`/`publishDraftAsReview`/`attachTicketPhotosToReview` · 티켓 업서트-병합 · 24장 체크포인트 `uploadPhotoBundle`) + 단위 테스트 (`syncConflict.test.ts` 4건, `theaterStore.test.ts` 2건)
- [x] **M4:** `OnboardingView`, `AppShell` (`Dress Circle` 브랜드 클릭 메인 리프레시 포함), `ReviewsPage` (3분할 `전체/후기만/티켓 기록` 필터·전용 `titleGroupKey` 필터·`?review=` 직통 열람·임시저장 이어쓰기 배너·사진 미첨부 배너/필터·카드/상세 1클릭 사진/티켓 사진 바로 올리기·순수 초성 AI 호출 제외·40편 점진 렌더링), `ComposePage` (실시간 미리보기·접이식 `실물 티켓 정보·티켓 사진` 슬롯·명시적 `임시저장` 버튼 & 접이식 `임시저장함`·모바일 날짜 7:5 레이아웃·`AI 다듬기용 프롬프트 복사`·`SmartPasteModal`·N차 비교·사진 지연 삭제), `ArchivePage` (다수 연도 가로 스크롤 + 12개월 반응형 차트 · 복합 공연장 트리 + 3탭 인사이트 + 후기 있는 기록 기준 추천 비율 보정 + N차 부제/띄어쓰기 통합 및 날짜 칩 바로 열람), `SettingsPage` (Drive·백업·JSON 병합/티켓 패치·사진번들 24장 체크포인트/부분 실패 복구·공연장 일괄 병합·사진 미첨부 점검·Workers AI 관리) + 단위/UI/감사 테스트 (`venueAndParser.test.ts` 6건, `uiComponents.test.tsx` 18건, `auditFixes.test.tsx` 12건, `mobileNative.test.ts` 15건, `photoLightbox.test.tsx` 6건, `ticketRecords.test.tsx` 12건)
- [x] **M5:** `scripts/instagram_theater_importer.py` (`--existing-db` 증분 중복 제외 지원 포함, `tests/test_instagram_theater_importer.py` 7건) + `scripts/ticket_importer.py` (수백 장 티켓 전처리·Gemini API/Gem 추출·3단계 기존 DB 매칭·HTML 검수 리포트, `tests/test_ticket_importer.py` 3건) 검증 완료
- [x] **M6:** `.github/workflows/deploy.yml` (Node 24 대응 공식 액션 `v5`~`v7` 업그레이드 · Python 티켓 임포터 CI용 `Pillow` 설치 포함) 및 GitHub Pages(`/dress-circle/`) 배포·Google Drive 연동 완료
- [x] **Phase 1 (티켓 스캔·크롭·OCR + 3모드 글쓰기 스튜디오 + B-1 대기 티켓 인박스 + Apple 단축어 연동):** Cloudflare Worker Gemini Interactions API 확장(`/ticket-ocr`, `/ai/parse-review`, `/ai/run-skill`), 순수 Canvas 4꼭짓점 호모그래피 크롭·2.5배 루페·3종 필터(`ticketCropper.ts`, `TicketScanModal.tsx`, 배경 색 분리·다매 통합·볼록껍질 사각형 자동 경계 추정 포함), `FreeMemoStudio` / `FastPasteStudio` / `ReviewEditor` 3모드 전환 및 대기 티켓 자동 합체(`TheaterReview.rawMemo` 저장 보관 포함), `ReviewsPage` 후기 대기 티켓 인박스, iOS `dresscircle://` URL Scheme + `SettingsPage` 커스텀 Gemini 스킬/단축어 패널 완료 (`tests/phase1TicketAndStudio.test.tsx` 14건)
- [x] **Phase 2 (B-2 티켓북·좌석 시야·지출 통계 / B-3 아카이브 AI Q&A / B-4 연간 관극 리캡 / B-5 날짜 미확정 티켓 추적 도우미):** `TicketRecord.seatNote` 스키마·검색·편집 연동, `ticketAnalytics.ts` & `TicketbookSection.tsx`, `yearlyRecap.ts` & `ArchiveAiStudio.tsx`, `ArchivePage` 3탭 통합, `uncertainDateHelper.ts` & `UncertainDateHelperPanel.tsx` + 상세 시트 즉시 날짜 확정/시야 메모 인라인 편집, Cloudflare Worker `/ai/archive-qa` · `/ai/yearly-recap` · `/ai/date-clue` 추가 완료 (`tests/phase2ArchiveAndDateHelper.test.tsx` 9건 + `workers/embedding-proxy/test/worker.test.mts` 7건)

---

## 4. 다음 실행 가이드 (로컬 이관 & 대량 티켓 등록 · 배포)

1. **로컬 인스타 151건 + 사진 1024px WebP 번들 이관 (프로젝트 밖 `~/Documents` 경로 사용):**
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
2. **수백 장 실물 티켓 사진 일괄 추출 · 기존 후기 연결 · Import (`scripts/ticket_importer.py`):**
   ```bash
   # 1) 원본 티켓 사진 -> 1024px WebP 정규화 · 중복 사진 제외 · manifest 생성
   #    (Gemini 웹/Gem 수동 배치 모드 사용 시 --make-numbered-copies --batch-size 12 추가)
   python3 scripts/ticket_importer.py prepare \
     --raw-dir ~/Documents/raw_tickets \
     --work-dir ~/Documents/ticket_work

   # 2-A) [권장] Gemini API 1장 1호출 자동 추출 (중단 시 동일 명령으로 JSONL 이어하기)
   export GEMINI_API_KEY="<개인 API 키>"
   python3 scripts/ticket_importer.py extract-api \
     --work-dir ~/Documents/ticket_work \
     --model gemini-2.5-flash \
     --retry-pro-model gemini-2.5-pro

   # 2-B) [대안] Gemini 웹/Gem 복사용 프롬프트 출력 (응답 JSON들을 gemini_json/에 저장)
   python3 scripts/ticket_importer.py prompt

   # 3) 추출 결과 검증 · 기존 theater_db.json 매칭 · review_report.html + tickets_import.json 생성
   python3 scripts/ticket_importer.py build \
     --work-dir ~/Documents/ticket_work \
     --existing-db ~/Documents/theater_db_backup.json
   ```
   - `review_report.html`에서 오독/누락(`needs_manual_check.json`)을 확인·보정한 뒤 `--manual-fixes`로 재빌드할 수 있다.
3. **앱에 데이터 및 사진 일괄 반영:**
   - 앱 `설정 → JSON 가져오기 (병합)`으로 `theater_db.json` 또는 `tickets_import.json` 업로드 (기존 후기는 본문/사진을 유지한 채 `ticket`만 패치, 신규 티켓은 후기 없는 티켓 기록으로 추가)
   - 이어서 `설정 → 사진 번들 일괄 업로드`로 `photo_bundle/` WebP 파일들을 한 번에 선택해 Google Drive `photos/` 업로드·자동 연결 (24장마다 자동 체크포인트 커밋, 실패 시 재선택 이어하기)
4. **Cloudflare Workers AI + Gemini 무상태 프록시 배포 (`workers/embedding-proxy/`):**
   - `wrangler.toml`의 `ALLOWED_ORIGINS`에 본인 GitHub Pages 출처 설정
   - `cd workers/embedding-proxy && npm ci && npx wrangler secret put GEMINI_API_KEY && npx wrangler deploy` 실행 (기존 `APP_CLIENT_KEY` Secret 유지)
   - 발급된 URL을 앱 `설정 → 맥락 추천 검색`에 등록 후 연결 테스트(`Gemini API 활성` 배지 확인) 및 `미생성/변경분 임베딩 일괄 갱신` 실행
5. **GitHub Pages · iOS `.ipa` 배포 (`dress-circle` 저장소):**
   - 웹 PWA: GitHub 저장소 `Settings → Secrets and variables → Actions`에 `VITE_GOOGLE_CLIENT_ID` (및 선택 `VITE_EMBEDDING_WORKER_URL`) 등록 후 `main` 브랜치 푸시
   - iOS 앱: `ios/App/App/Info.plist`에 `dresscircle` URL Scheme이 반영되었으므로 GitHub Actions `ios-ipa.yml` 실행(또는 로컬 `npm run cap:sync:ios`)으로 새 `.ipa` 패키징 후 기기 반영
