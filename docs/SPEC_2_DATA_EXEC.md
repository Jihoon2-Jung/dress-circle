# JH Dress Circle — 데이터 · 검색 · 프록시 · 이관 작업지시서 2부 (`SPEC_2_DATA_EXEC`)

> **문서 안내:** 본 문서는 [SPEC_1_UI_ARCH.md](./SPEC_1_UI_ARCH.md)와 짝을 이루는 2부 작업지시서(데이터 스키마·인스타 포맷터·하이브리드 검색·Cloudflare Workers AI 프록시·기존 151건 후기 이관·구현 마일스톤)입니다.

---

## 1. 데이터 스키마 (`src/types/schema.ts` & `validation.ts`)

전체 데이터베이스는 단일 JSON 파일(`theater_db.json`)과 분리된 벡터 인덱스 파일(`theater_embeddings.json`)로 Google Drive `JH_Dress_Circle/` 폴더에 저장한다. 벡터 파일을 분리함으로써 본문 로딩·저장 속도(151건 기준 ~250 KB)를 극대화한다.

### 1.1 `theater_db.json` TypeScript 스키마

```typescript
export interface CritiqueBlocks {
  /** 연출과 희곡을 포함한 연극 전반 (문단 구분 허용) */
  directionAndScript: string;
  /** 배우와 연기에 관한 내용 */
  acting: string;
  /** 무대, 조명, 분장, 소품, 음향 등 기타 무대 요소 */
  stagecraft: string;
}

export interface TheaterReview {
  id: string; // UUID v4
  title: string; // 1. 연극 제목 (필수)
  watchedDate: string; // 2-a. 관람일 'YYYY-MM-DD' (실달력 검증)
  personalCode: string; // 2-b. 개인코드 (불투명 문자열: '1', '12', '2.9', '2-1' 등 원형 보존)
  showTime: string; // 2-c. 공연 시작 시간 (예: '19:00', '15:00, 19:00')
  runtimeMin?: number | null; // 선택: 런타임(분)
  venue: string; // 3. 디테일한 공연장명 (필수)
  selectionReason: string; // 4. 공연 선택 이유 (배우, 연출, 극단 등)
  oneLiner?: string; // 5. 옵션: 도입부 한줄평
  critique: CritiqueBlocks; // 6. 핵심 비평 3축 (공백 줄바꿈 구분)
  recommendation?: string; // 7. 옵션: 추천 여부 및 추천 대상 (반드시 부록보다 먼저 출력, 별점 없음)
  recommendationStatus?: 'recommended' | 'mixed' | 'not_recommended' | 'unspecified';
  postscripts: string[]; // 8. '+'로 시작되는 부록 목록 (선두 '+' 없이 순수 텍스트 저장, 출력 시 '+ ' 자동 부착)
  hashtags: string[]; // 9-a. 해시태그 배열 (선두 '#' 없이 저장)
  hideHashtagsOnCopy: boolean; // 9-b. 부정적 후기 등 인스타 복사 시 해시태그 생략 여부
  internalThemes: string[]; // 맥락 검색 보조 키워드 (예: ['비극', '2막전환', '메타연극', '조명연출'])
  photoFileIds?: string[]; // Google Drive photos/ 내 WebP 파일 ID
  sourceMeta?: {
    importedFrom?: 'instagram';
    postKey?: string;
    originalCaptionHash?: string;
  };
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

export interface TheaterDraft {
  id: string; // UUID v4
  title: string; // 미완성 임시저장 허용 (빈 문자열 가능)
  watchedDate: string; // '' 또는 실달력 'YYYY-MM-DD'
  personalCode: string; // 불투명 문자열 원형 보존
  showTime: string;
  runtimeMin?: number | null;
  venue: string; // 미완성 임시저장 허용 (빈 문자열 가능)
  selectionReason: string;
  oneLiner?: string;
  critique: CritiqueBlocks;
  recommendation?: string;
  recommendationStatus?: 'recommended' | 'mixed' | 'not_recommended' | 'unspecified';
  postscripts: string[];
  hashtags: string[];
  hideHashtagsOnCopy: boolean;
  internalThemes: string[];
  photoFileIds?: string[];
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

export interface TheaterAppMetadata {
  schemaVersion: 1;
  appName: 'JH Dress Circle';
  lastModifiedAt: string;
  lastBackupAt: string | null;
  deviceLabel?: string;
  embeddingWorkerUrl?: string | null; // 설정에 저장되는 Cloudflare Workers AI 프록시 URL
}

export interface TheaterDatabase {
  metadata: TheaterAppMetadata;
  reviews: TheaterReview[];
  /** 명시적 임시저장(멀티 드래프트) 목록 — 기존 theater_db.json과 하위 호환되는 선택 필드 */
  drafts?: TheaterDraft[];
}
```

### 1.2 Zod 검증 불변식 (`src/types/validation.ts`)
* `title`, `venue`는 정식 후기(`TheaterReview`)에서 공백 제외 1자 이상 필수. 임시저장(`TheaterDraft`)에서는 미완성 빈 문자열을 허용해 `reviews[]`(검색·아카이브 통계·N차·임베딩·사진 누락 집계)와 완전히 격리한다.
* `watchedDate`는 `YYYY-MM-DD` 형식 및 실제 달력 유효성(`2026-02-30` 거부) 검증 (`TheaterDraft`에서는 빈 문자열 `''`도 허용하되 입력 시 동일하게 실달력 검증).
* `personalCode`는 절대 정수 변환/트림 변조하지 않으며 빈 문자열도 허용하되 문자열 원형 보존.
* **별점 필드 금지:** `rating`/`score`/`stars` 필드를 스키마에 정의하지 않으며 `TheaterReview` 및 `TheaterDraft` 모두에서 차단한다.
* `reviews[].id` 및 `drafts[].id` 중복 금지.
* 크기 상한 및 문자열 정규화(Unicode NFC, 불필요한 `\r\n` → `\n` 통일).

---

## 2. 인스타그램 포맷 직렬화기 (`src/services/formatter/instagramFormatter.ts`)

구조화된 `TheaterReview`를 **단 1개의 순수 함수 `formatReviewForInstagram(review)`** 로 변환해, 편집기 실시간 미리보기와 실제 복사 결과가 100% 일치하도록 보장한다.

### 2.1 출력 규칙 (정확한 9단 순서)

1. **상단 헤더 블록 (빈 줄 없이 연속 줄바꿈 `\n`):**
   * `1줄`: `{review.title.trim()}`
   * `2줄`: `{YYYYMMDD}{personalCode ? '-' + personalCode : ''} {showTime}{runtimeMin ? ` (${runtimeMin}분)` : ''}`
   * `3줄`: `{review.venue.trim()}`
   * `4줄`: `{review.selectionReason.trim()}` *(비어 있으면 생략)*
2. **구분 빈 줄 (`\n\n`)** 후 본문 블록들을 순서대로 비어 있지 않은 것만 모아 `\n\n`으로 연결:
   * `5`: `oneLiner.trim()` *(옵션 — 있을 때만)*
   * `6-a`: `critique.directionAndScript.trim()`
   * `6-b`: `critique.acting.trim()`
   * `6-c`: `critique.stagecraft.trim()`
   * `7`: `recommendation.trim()` *(옵션 — 반드시 `8`번 부록보다 먼저 배치!)*
   * `8`: `postscripts` 중 비어 있지 않은 항목 각각 앞에 `'+ '`를 붙여 줄바꿈(`\n`)으로 결합 *(이미 `+`로 시작하는 오입력 방어: 선두 `+` 및 공백 제거 후 `+ ` 정규화)*
3. **해시태그 블록 (`9`):**
   * **`review.hideHashtagsOnCopy === true` 이거나 `hashtags.length === 0` 이면 해시태그 블록을 완전히 생략한다.**
   * 그렇지 않으면 각 태그 앞에 `#`를 붙여 공백으로 나열 (`#연극제목 #극장명 ...`), 마지막 줄 바로 다음 줄(`\n`, 빈 줄 없음)로 연결한다.

### 2.2 보조 도우미
* `buildDefaultHashtags(title, venue)`: 제목과 공연장에서 공백/특수문자를 정리해 기본 해시태그 2개 제안.
* `getInstagramLengthStatus(text)`: 인스타그램 캡션 최대 2,200자 기준 잔여 글자수 계산.

---

## 3. 하이브리드 검색 + Cloudflare Workers AI (`bge-m3`) 설계

### 3.1 왜 하이브리드 검색인가?
* 순수 키워드 검색은 `"조명이 예뻤던 작품"`이라고 검색했을 때 본문에 `"빛이 좌우로 쏟아진다"`라고 적힌 글을 놓칠 수 있다.
* 반대로 순수 벡터 검색만 쓰면 극단명·공연장명·배우 이름 같은 고유명사 정확 매칭에서 순위가 밀릴 수 있다.
* 두 점수를 결합한 **하이브리드 랭킹**으로 0ms 키워드 정확도와 0.2초 문맥 추천을 동시에 얻는다.

### 3.2 Option A: Cloudflare Workers AI 얇은 임베딩 프록시 (`workers/embedding-proxy/`)

> **개인정보 zero-storage 원칙:** Cloudflare Worker는 **어떤 관극 기록도 저장하지 않는 무상태(Stateless) 게이트웨이**로, 입력 텍스트의 임베딩 벡터 숫자 배열만 반환한다.

* **모델:** `@cf/baai/bge-m3` (1024차원, 다국어/한국어 의미 검색 최상급 성능, 최대 8192 토큰 지원으로 2,000자 장문 후기도 1회 통과)
* **엔드포인트:** `POST /embed`
  * 요청: `{ "texts": ["검색어 또는 후기 텍스트", ...] }` (배치 최대 20건)
  * 응답: `{ "model": "@cf/baai/bge-m3", "dims": 1024, "embeddings": [[...], ...] }`
* **보안:**
  * `wrangler.toml` / Cloudflare 환경변수 `ALLOWED_ORIGINS`로 본인 GitHub Pages 도메인 + `http://localhost:*` / `http://127.0.0.1:*` + Capacitor 모바일 출처(`capacitor://localhost`, `https://localhost`)만 CORS 허용.
  * 선택적 `X-App-Client-Key` (Cloudflare Secret `APP_CLIENT_KEY` 설정 시 상수 시간 비교 검증 — 앱에서는 `theater_db.json` 백업에 섞지 않고 기기별 `localStorage`에만 분리 보관) 및 요청 길이/배치 상한 방어로 무료 Neurons 할당량(일 10,000 Neurons) 보호.
* **무료 할당량 여유:** 151건 전체 초기 임베딩 ≈ 수십 Neurons 수준. 일상적인 검색·신규 추가는 하루 수십~수백 건도 무료 한도 내에서 여유 있게 동작.

### 3.3 벡터 저장소 (`theater_embeddings.json`) — Google Drive 분리 저장

```typescript
export interface ReviewEmbeddingRecord {
  reviewId: string;
  contentHash: string; // SHA-256(검색대상 텍스트) — 본문이 바뀐 글만 증분 재계산!
  dims: number; // 1024
  /** Int8 양자화 + Base64: 151건 기준 ~150KB */
  vectorQ8B64: string;
  scale: number; // 복원 스케일 계수
  updatedAt: string;
}

export interface TheaterEmbeddingIndex {
  schemaVersion: 1;
  model: '@cf/baai/bge-m3';
  records: Record<string, ReviewEmbeddingRecord>;
}
```

* **임베딩 생성 입력 텍스트 (`buildEmbeddingDocument(review)`):**
  * `제목: {title} | 공연장: {venue} | 선택이유: {selectionReason} | 테마: {internalThemes.join(', ')}\n{oneLiner}\n{directionAndScript}\n{acting}\n{stagecraft}\n{recommendation}\n{postscripts.join('\n')}`
* **증분 동기화:** 후기를 저장할 때 `contentHash`가 바뀐 항목만 `/embed` 호출. 프록시가 미설정이거나 오프라인이면 저장을 막지 않고 **키워드 검색으로 즉시 폴백**, 추후 온라인 시 `미임베딩 N건`을 백그라운드/버튼으로 보충.

### 3.4 하이브리드 점수 계산 (`src/services/search/hybridSearch.ts`)

1. **로컬 어휘 점수 (`lexicalScore`, `0 ~ 1`):**
   * 텍스트 정규화(`normalizeKoreanText`: 소문자, 특수문자 제거, NFC, 공백 압축 버전 + 원문 버전 + 한글 초성 추출 버전 `extractInitialConsonants`).
   * **필드별 가중치:**
     * `title` (`1.0`) > `selectionReason` (`0.85`) > `oneLiner` / `internalThemes` (`0.75`) > `venue` (`0.7`) > `critique.*` (`0.55`) > `recommendation` (`0.5`) > `postscripts` (`0.45`) > `hashtags` (`0.4`).
   * 질의 토큰 분리 후 부분 일치, 공백 무시 일치, 초성 일치, 근사 토큰 일치까지 합산 정규화.
2. **의미 유사도 점수 (`semanticScore`, `0 ~ 1`):**
   * 질의 벡터와 각 후기 벡터 간 코사인 유사도를 `[0, 1]` 범위로 정규화 스케일링.
3. **최종 결합 점수 & 추천 근거 생성:**
   * 임베딩이 활성화된 검색: `0.45 * lexicalScore + 0.55 * semanticScore` *(단, 제목 정확 일치 시 최상단 부스트)*.
   * 오프라인/임베딩 미사용 시: `lexicalScore`만으로 즉시 정렬.
   * **유사 후기 추천 (`findSimilarReviews(targetId, topK = 3)`):** 대상 리뷰의 벡터와 나머지 리뷰 벡터의 코사인 유사도 + `internalThemes`/극단/연출 겹침으로 유사 관극 Top 3 계산.

---

## 4. 클라우드 동기화 · 캐시 · 백업 (`src/services/storage/`)

형제 프로젝트 `../JH_Wine_Forest` 의 검증된 무결성 패턴을 그대로 이식한다:
* **Drive 폴더:** `JH_Dress_Circle/` (내부: `theater_db.json`, `theater_embeddings.json`, `backups/theater_db_YYYY-MM-DD.json`, `photos/`)
* **Write Mutex 직렬화 (`SyncEngine`):** `mutationRevision` 기반 지연 스냅샷 플러시, 단건 `getFileModifiedTime` 사전 충돌 검사, 7일 주간 자동 백업 선행 업로드, 복원 전 `pre_restore` 대피 백업.
* **오프라인 캐시 (`localCache.ts`):** IndexedDB에 `appState`(`CACHE_SCHEMA_REVISION` 스키마 캐시 버전 포함), `embeddings`, `localBackups`, `photoCache`, `composeDraft` 저장. `hasUnsyncedChanges` 상태일 때 자동 Pull 덮어쓰기 차단. 구 스키마 캐시에서 업그레이드될 때(예: 구 버전 PWA가 `drafts`를 제외한 채 `modifiedTime`만 기록한 경우)는 `modifiedTime`이 같더라도 1회 자동 전체 재조회하며, 상단 `동기화됨` 배지 및 설정 수동 동기화 클릭 시에도 `skipModifiedTimeCheck`로 원격 최신본을 즉시 불러온다.

---

## 5. 기존 151건 인스타 관극 후기 이관 파이프라인 (`scripts/instagram_theater_importer.py`)

와인 후기 이식기(`../JH_Wine_Forest/scripts/instagram_review_importer.py`)와 동일한 **API 비용 0원 오프라인 + 외부 채팅 AI 라운드트립** 파이프라인을 구축한다.

### 5.1 필터링 및 추출 범위
* **소스 폴더:** 사용자 로컬 Instagram Export 폴더 (예: `~/Documents/Wine_Tasting` 내 개인 계정 `posts_1.json` + `archived_posts.json`)
* **Mojibake 한글 복구:** Meta Export Latin-1 깨짐 자동 복구.
* **정확한 대상 선별 & 증분 이관 (`--existing-db`):**
  * `2021-11-26` 이후 정식 관극 포맷으로 작성된 후기를 대상으로 하되, **비관극·스태프 참여 회고 예외 2건**을 제외해 **정확히 151건**을 추출했다.
  * 추후 신규 인스타 Export에서 추가 후기만 선별할 때는 `--existing-db <기존 theater_db.json>` 옵션으로 이미 등록된 `originalCaptionHash`/`postKey`/`(watchedDate, title)` 일치 항목을 자동 제외하고 신규 항목만 추출·AI 프롬프트 생성·사진 번들링한다.

### 5.2 3단계 구조화 파이프라인
1. **1단계 — Python 오프라인 결정적 파싱:**
   * 헤더 4줄 파싱: `1줄 title` / `2줄 watchedDate + personalCode + showTime + runtimeMin` (시간 생략 `YYYYMMDD-code`, 7자리 날짜 오타 자동 보정, 2021.11~2022.01 초기 컴팩트 포맷 포함) / `3줄 venue` / `4줄 selectionReason` (초기 글 등 4줄이 본문인 경우 자동 판별).
   * 본문 하단의 `+ ` 시작 줄들을 모두 `postscripts[]`로, 마지막 `#...` 줄을 `hashtags[]`로 분리.
   * 해시태그가 의도적으로 빠져 있으면 `hideHashtagsOnCopy = true` 후보 플래그 부여.
   * 첨부 미디어 경로(`mediaPaths`) 매핑.
2. **2단계 — 외부 채팅 AI(ChatGPT/Gemini/Claude 웹) 정제 질문 생성 & 반영:**
   * 본문(도입 + 비평 + 추천)을 1개 또는 2~3개 배치 프롬프트 텍스트(`ai_prompts/`)로 생성해 외부 AI에게 아래 필드 JSON으로 정제 요청:
     * `selectionReason` (본문 앞줄에 극단/연출/배우가 섞인 경우 분리 보완)
     * `oneLiner` (짧은 도입 한줄평이 있으면 분리, 없으면 `""`)
     * `critique.directionAndScript` / `critique.acting` / `critique.stagecraft` (문단 문맥에 따라 3축 정확 분류 — **원문 문장·어조·괄호 메모 손실 없이 보존!**)
     * `recommendation` (부록 앞 또는 마지막 총평 문단 분리)
     * `hideHashtagsOnCopy` (부정적 어조이거나 원글에 태그가 없는 경우 추천)
     * `internalThemes` (맥락 검색용 주제 태그 3~5개 생성)
   * AI가 돌려준 JSON을 `postKey` 기준으로 검증 반영 (`--apply-ai-json` 또는 로컬 UI 업로드).
3. **3단계 — `127.0.0.1:8767` 로컬 검수 UI & `theater_db.json` + 사진 WebP 번들 생성:**
   * 왼쪽에 인스타 원문 & 사진, 오른쪽에 9단 구조화 필드 + **원문과 비교한 인스타 복사 재조립 Diff 뷰** 및 비관극 단건 제외 버튼을 띄워 누락/오분류 확인 후 `theater_db.json`으로 내보낸다.
   * **확정 정책(1024px WebP 일괄 이관):** 내보내기 시 모든 첨부 사진(`mediaPaths`, 약 350장)을 `photo_bundle/` 폴더에 긴 변 1024px 이하 WebP(Pillow/cwebp 우선, macOS `sips` JPEG 폴백)로 일괄 압축하고, 각 후기의 `photoFileIds`에 `bundle:<filename>` 마커를 기록한다. 이후 앱 `설정 → photo_bundle 일괄 업로드`에서 파일들을 한 번에 선택하면 Google Drive `photos/`로 자동 업로드·치환된다.

---

## 6. 디렉터리 구조

```text
JH_Dress_Circle/
├── AGENTS.md
├── HANDOFF_PROMPT.md
├── docs/
│   ├── SPEC_1_UI_ARCH.md
│   ├── SPEC_2_DATA_EXEC.md
│   ├── IMPLEMENTATION_PLAN.md
│   ├── MOBILE_IMPLEMENTATION_PLAN.md
│   └── SPEC_MOBILE_IOS.md
├── workers/
│   └── embedding-proxy/            # Cloudflare Workers AI (@cf/baai/bge-m3) 무상태 프록시
│       ├── src/index.ts
│       ├── wrangler.toml
│       └── package.json
├── scripts/
│   └── instagram_theater_importer.py  # 151건 인스타 관극 후기 9단 구조화 이관 · 검수 서버
├── src/
│   ├── components/
│   │   ├── common/                 # ConfirmDialog, SyncBadge, ToastBar, BottomSheet, PhotoLightbox, ConflictModal
│   │   ├── layout/                 # AppShell.tsx (데스크톱 사이드바 · 상단 헤더 · 모바일 4탭 통합)
│   │   ├── reviews/                # ReviewCard, ReviewDetailSheet, HybridSearchBar, SimilarReviewsPanel
│   │   └── compose/                # ReviewEditor (9단), InstagramPreviewPanel, SmartPasteModal, AutoCompleteInput, RewatchBanner
│   ├── pages/
│   │   ├── ReviewsPage.tsx         # 탭 1: 하이브리드 검색 · 탐색
│   │   ├── ComposePage.tsx         # 탭 2: 9단 구조화 작성 · AI 붙여넣기 · 실시간 복사 미리보기
│   │   ├── ArchivePage.tsx         # 탭 3: 복합 공연장 트리 · 3탭 인사이트 · N차 아카이브
│   │   ├── SettingsPage.tsx        # 탭 4: Google Drive · 백업 · 공연장 일괄 정리 · Workers AI 관리
│   │   └── OnboardingView.tsx      # 초기 실행 / Google 로그인 / JSON Import
│   ├── plugins/
│   │   └── googleDriveAuth.ts      # Capacitor GoogleDriveAuth 네이티브 플러그인 브릿지
│   ├── services/
│   │   ├── auth/                   # Google Auth 파사드 (Web GIS + Capacitor NativeGoogleAuthAdapter)
│   │   ├── formatter/              # instagramFormatter.ts (9단 포맷터) + reviewParser.ts + clipboard.ts (네이티브/웹 분기)
│   │   ├── search/                 # hybridSearch.ts + embeddingClient.ts + vectorCodec.ts
│   │   ├── analytics/              # archiveCalculator.ts + venueNormalizer.ts (공연장 트리·일괄 병합·제목 정규화)
│   │   ├── media/                  # imageProcessor.ts + photoPicker.ts (네이티브 다중 앨범/웹 분기) + photoLoader.ts
│   │   ├── native/                 # nativeBridge.ts (상태바·JSON 공유·포그라운드 생명주기·Android 뒤로가기)
│   │   └── storage/                # googleDriveAdapter.ts + localOnlyAdapter.ts + syncEngine.ts + localCache.ts
│   ├── store/useTheaterStore.ts
│   ├── styles/tokens.css
│   └── types/                      # schema.ts + validation.ts
├── tests/
│   ├── instagramFormatter.test.ts  # 9단 포맷, personalCode 원형보존, 추천→부록 순서, 태그 생략
│   ├── hybridSearch.test.ts        # 초성/띄어쓰기 무시, 가중치, 모의 벡터 융합, 유사작품 Top 3
│   ├── schemaValidation.test.ts    # Zod 실달력, 별점 부재, PK 유일성, TheaterDraft 하위호환·검증
│   ├── syncConflict.test.ts        # 충돌 감지, 백업, 복원
│   ├── theaterStore.test.ts        # CRUD, N차 감지, 임베딩 해시 증분 플래그
│   ├── venueAndParser.test.ts      # 공연장 정규화/트리/병합후보, 부제 제목 정규화, AI JSON/인스타 스마트 파서
│   ├── uiComponents.test.tsx       # ComposePage(9단/스마트붙여넣기/모바일 날짜 7:5·하단 고정 액션 바·오류 포커스·자동저장 플러시/클라우드 임시저장·이어쓰기·삭제/사진 순서 변경/부록 안정 key), ReviewsPage(월 필터 칩·다중 임시저장 배너·상세 사진 순서 변경), ArchivePage(월별 막대 드릴다운), SettingsPage(일괄병합), AppShell(인증/미동기화 배너), BottomSheet(스와이프 닫기)
│   ├── auditFixes.test.tsx         # 사진 지연 삭제, ConflictModal 실패 토스트, 키 정리, 만료 드래프트, 사진 상태, 초성 가드, 번들 부분 복구, 웹 GIS 1시간 토큰 캐시 복원·파기
│   ├── mobileNative.test.ts        # Capacitor 네이티브 인증(TTL/Single-Flight/오프라인 NETWORK_ERROR/sessionGeneration), Drive 401 재시도, 클립보드, 다중 앨범 피커, 브릿지, 비블로킹 hydrate/photoLoader/보조 Drive 액션/UI 분기
│   ├── photoLightbox.test.tsx      # PhotoLightbox 핀치·팬·더블탭 줌, 다중 사진 탐색(카운터/버튼/방향키/1x 스와이프), 1x 배경 터치 Ghost-Click 차단, 상태 안내 카드, BottomSheet html+body 3중 잠금
│   └── test_instagram_theater_importer.py # 151건 파서, Mojibake, AI JSON 반영, theater_db 내보내기
├── ios/                            # Capacitor 8 iOS 네이티브 프로젝트 (SPM 전용, GoogleSignIn-iOS · GoogleDriveAuthPlugin · DressCircleViewController)
└── .github/workflows/
    ├── deploy.yml                  # GitHub Pages 자동 빌드/테스트/배포
    └── ios-ipa.yml                 # Xcode 27 무서명 iOS IPA 빌드 및 Info.plist 검증 워크플로우
```

---

## 7. 단계별 실행 계획 (Milestones) & 검증 기준

* **M1 — 프로젝트 스캐폴딩, 디자인 토큰, 스키마 & 인스타 포맷터**
  * Vite + React + TS + Tailwind + PWA 세팅, `.gitignore`(개인 export·`theater_db*.json`·`.env*`·`.wrangler/` 차단).
  * `schema.ts`, `validation.ts`, `instagramFormatter.ts`, `tokens.css` 구현.
  * **검증:** `npm run typecheck` 에러 0건, `instagramFormatter.test.ts` & `schemaValidation.test.ts` 통과.
* **M2 — 하이브리드 검색 엔진 & Cloudflare Workers AI 프록시**
  * `workers/embedding-proxy` 작성 (`@cf/baai/bge-m3`, CORS, 배치 상한) 및 로컬/배포 가이드 정리.
  * `hybridSearch.ts`, `embeddingClient.ts`, `vectorCodec.ts` 구현.
  * **검증:** `hybridSearch.test.ts` 통과 (초성·띄어쓰기·모의 코사인 융합·오프라인 폴백).
* **M3 — Google Drive 동기화, IndexedDB 캐시 & Zustand 스토어**
  * `../JH_Wine_Forest` 패턴을 기반으로 `JH_Dress_Circle/` Drive 어댑터, Write Mutex, 백업/복원, `useTheaterStore` 구현.
  * **검증:** `syncConflict.test.ts` & `theaterStore.test.ts` 통과.
* **M4 — 4대 화면 UI/UX 완성**
  * `AppShell`, `ReviewsPage`, `ReviewDetailSheet`, `ComposePage` (실시간 인스타 미리보기 + 1클릭 복사 + N차 비교 + 자동완성), `ArchivePage`, `SettingsPage`, `OnboardingView`.
  * **검증:** `uiComponents.test.tsx` 통과 및 모바일(`390×844`)·데스크톱(`1440×900`) 라이트/다크 수동 확인.
* **M5 — 기존 151건 인스타 관극 후기 마이그레이션**
  * `scripts/instagram_theater_importer.py` 및 단위 테스트 작성.
  * 사용자 로컬 export에서 151건 파싱 → 외부 AI 정제 JSON 반영 → 검수 후 `~/Documents/theater_db.json` 생성 → 앱 Import + Cloudflare Workers AI 초기 임베딩 151건 일괄 생성.
  * **검증:** `test_instagram_theater_importer.py` 전원 통과, 임포트된 151건 원문 복원(round-trip) 검증.
* **M6 — GitHub Pages CI/CD 배포 & 실기기 테스트**
  * `.github/workflows/deploy.yml` (`typecheck` → `test` → `build` → `deploy`), `npm run build` PWA 서비스워커 검증.

---

## 8. 최종 완료 기준 (Definition of Done)

- [x] `npm run typecheck`, `npm run test` (10 스위트 93건), `npm run build` (PWA `dist/sw.js` 포함) 및 `npm run build:mobile` (Capacitor 번들), Python 단위 테스트 (7건) 100% 통과
- [x] **9단 작성기 → 인스타 복사** 시 별점 없이 `제목 / 날짜-개인코드 시각 (런타임분) / 극장 / 선택이유 / 한줄평 / 비평 3축 / 추천여부 / + 부록 / 해시태그(빈 줄 없이 다음 줄, 숨김 옵션 반영)` 순서로 정확히 출력
- [x] 부정적 후기 `해시태그 생략` ON 시 DB 검색은 유지하면서 복사본에서만 `#태그` 완벽 제거
- [x] 정확한 키워드뿐 아니라 문장형·맥락 질의 시 Cloudflare Workers AI(`bge-m3`) 하이브리드 검색이 관련 후기를 상단에 추천하고, 오프라인에서도 키워드 검색으로 정상 동작
- [x] 기존 151건 관극 후기 + 사진 WebP 번들을 로컬에서 실행해 `theater_db.json`으로 무손실 이관 후 Google Drive 동기화 및 Workers AI 초기 임베딩 생성 완료
- [x] Public 저장소에 개인 후기 데이터·OAuth Client ID·Cloudflare secret·절대 경로 미노출
