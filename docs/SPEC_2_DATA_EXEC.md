# JH Dress Circle — 데이터 · 검색 · 프록시 · 이관 작업지시서 2부 (`SPEC_2_DATA_EXEC`)

> **앱 버전:** `v1.1.1` (2027-01-02 · `package.json` 단일 기준)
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

export interface TicketRecord {
  /** Google Drive photos/ 내 티켓 사진 WebP 파일 ID (또는 'bundle:<filename>' 마커, 최대 5장) */
  photoFileIds?: string[];
  /** 층·구역·열·번호 원문 (예: '1층 B구역 5열 12번', '자유석') */
  seat?: string;
  /** 좌석 등급 (예: 'R석', 'S석', '전석', 'OP석') */
  seatGrade?: string;
  /** 최종 실결제 티켓 금액(원 단위 정수, 초대권·무료는 0, 예매수수료 제외) */
  price?: number;
  /** 권종·할인명 원문 (예: '조기예매할인 20%', '재관람할인', '초대권') */
  discountType?: string;
  /** 예매처·발권처 정규명 (예: '인터파크', 'NOL티켓', '예스24', '예술의전당') */
  bookingChannel?: string;
  /** 티켓에 실제로 인쇄된 출연진 배열 (추측 기재 금지, 최대 40명) */
  cast?: string[];
  /** 티켓에 실제로 인쇄된 극단·제작사 */
  production?: string;
  /** 좌석 시야·단차·객석 체감 메모 (인스타 복사 미포함 · 최대 400자) */
  seatNote?: string;
}

export interface TheaterReview {
  id: string; // UUID v4
  title: string; // 1. 연극 제목 (필수)
  watchedDate: string; // 2-a. 관람일 'YYYY-MM-DD' (실달력 검증; dateUncertain === true일 때 '' 허용)
  dateUncertain?: boolean; // 관람일 미확정 플래그 (true 시 월/요일/시간대 통계 제외 · 전용 배지/필터 지원)
  performancePeriod?: string; // 파악된 공연기간 참고 원문 (예: '2010.08.19 ~ 2010.09.12', '2009년 오픈런')
  dateHint?: string; // 날짜 미확정 티켓의 관람일 추적 힌트 메모 (공연 시간표·캘린더 후보·출처 등, 최대 2,000자, 인스타 복사 미포함)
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
  photoFileIds?: string[]; // Google Drive photos/ 내 관극(커튼콜·현장) WebP 파일 ID
  /** 실물 티켓 사진 및 메타데이터 (모든 후기·티켓 기록 공통 선택 슬롯, 인스타 복사본 미포함) */
  ticket?: TicketRecord;
  /** 애플 메모장 스타일 자유 메모 원문 (저장/임시저장 모두 보관) */
  rawMemo?: string;
  sourceMeta?: {
    importedFrom?: 'instagram' | 'ticket';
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
  dateUncertain?: boolean;
  performancePeriod?: string;
  dateHint?: string;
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
  ticket?: TicketRecord;
  /** 자유 메모(애플 메모장 모드) 원문 초안 — 최대 25,000자, 기존 schemaVersion: 1과 완전 하위 호환 */
  rawMemo?: string;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

export interface TheaterAppMetadata {
  schemaVersion: 1;
  appName: 'JH Dress Circle';
  lastModifiedAt: string;
  lastBackupAt: string | null;
  deviceLabel?: string;
  embeddingWorkerUrl?: string | null; // 설정에 저장되는 Cloudflare Workers AI + Gemini 무상태 프록시 URL
  /** 사용자가 외부 Gemini에서 쓰는 커스텀 후기 작성 스킬 지침 (최대 8,000자, 개인 Google Drive 자동 동기화) */
  customSkillPrompt?: string | null;
}

export interface TheaterDatabase {
  metadata: TheaterAppMetadata;
  reviews: TheaterReview[];
  /** 명시적 임시저장(멀티 드래프트) 목록 — 기존 theater_db.json과 하위 호환되는 선택 필드 */
  drafts?: TheaterDraft[];
}
```

### 1.2 Zod 검증 불변식 (`src/types/validation.ts`) & 도메인 헬퍼 (`src/types/reviewHelpers.ts`)
* `title`, `venue`는 정식 후기(`TheaterReview`)에서 공백 제외 1자 이상 필수. `rawMemo?: string`(최대 25,000자)은 **임시저장(`TheaterDraft`)과 정식 후기(`TheaterReview`) 모두**에서 허용해, 티켓 기록에 자유 메모를 작성하고 `[저장]`해도 원문이 유실되지 않도록 보관한다.
* `metadata.customSkillPrompt`는 최대 8,000자의 선택 문자열(또는 `null`/`undefined`)로 기존 `schemaVersion: 1` DB와 100% 하위 호환된다.
* `watchedDate`는 `YYYY-MM-DD` 형식 및 실제 달력 유효성(`2026-02-30` 거부) 검증 (`dateUncertain === true`인 미확정 티켓 기록 및 `TheaterDraft`에서는 빈 문자열 `''`도 허용하되, 입력 시 동일하게 실달력 검증). `dateUncertain === true` 기록은 월별·요일별·시간대 통계 및 중복 날짜+작품 자동 병합·경고에서 자동 제외되며, 연도가 확인된 `watchedDate` 보유 건만 연도별 추이에 집계된다.
* `personalCode`는 절대 정수 변환/트림 변조하지 않으며 빈 문자열도 허용하되 문자열 원형 보존.
* **별점 필드 금지:** `rating`/`score`/`stars`/`starRating`/`grade` 필드를 스키마에 정의하지 않으며 `TheaterReview`, `TheaterDraft`, `TicketRecord` 및 Cloudflare Worker AI Sanitizer 모두에서 차단한다.
* **`ticket` 검증 및 정규화:** `ticket.price`는 `0 ~ 10,000,000` 정수(무료·초대권 `0` 허용), `ticket.photoFileIds`는 최대 5장, `ticket.cast`는 최대 40명(중복 제거), 모든 하위 필드가 비어 있는 `ticket` 객체는 자동으로 `undefined`로 축약된다. `ticket: null` 입력도 안전하게 `undefined`로 수용한다.
* **동적 후기 본문 판별 (`src/types/reviewHelpers.ts`):** 별도 boolean 플래그를 DB에 중복 저장하지 않고 `hasStructuredReviewBody(review)`(`oneLiner`/`critique.*`/`recommendation`/`recommendationStatus`/`postscripts`)와 `hasReviewBody(review)`(`hasStructuredReviewBody(review) || Boolean(review.rawMemo?.trim())`)로 동적 판정한다. 정형 본문이 비어 있고 `rawMemo`만 저장된 기록은 복사·하이브리드 검색·임베딩에 `rawMemo`를 포함하되, 정형 본문이 있으면 기존 9단 복사 포맷과 임베딩 해시를 변경하지 않는다. `getAllReviewPhotoFileIds`, `getReviewCoverPhoto`, `mergeTicketRecords` 등으로 일반 사진과 티켓 사진을 통합 관리하되 기존 관극 사진을 덮어쓰지 않는다.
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
4. **티켓 메타데이터 분리 원칙:** `review.ticket`(좌석·가격·할인·예매처·출연진·제작사·티켓 사진)은 앱 내부 아카이브·검색 전용이며 `formatReviewForInstagram` 출력본에는 절대 포함하지 않는다.

### 2.2 보조 도우미
* `buildDefaultHashtags(title, venue)`: 제목과 공연장에서 공백/특수문자를 정리해 기본 해시태그 2개 제안.
* `getInstagramLengthStatus(text)`: 인스타그램 캡션 최대 2,200자 기준 잔여 글자수 계산.

---

## 3. 하이브리드 검색 + Cloudflare Workers AI (`bge-m3`) 설계

### 3.1 왜 하이브리드 검색인가?
* 순수 키워드 검색은 `"조명이 예뻤던 작품"`이라고 검색했을 때 본문에 `"빛이 좌우로 쏟아진다"`라고 적힌 글을 놓칠 수 있다.
* 반대로 순수 벡터 검색만 쓰면 극단명·공연장명·배우 이름 같은 고유명사 정확 매칭에서 순위가 밀릴 수 있다.
* 두 점수를 결합한 **하이브리드 랭킹**으로 0ms 키워드 정확도와 0.2초 문맥 추천을 동시에 얻는다.

### 3.2 Option A: Cloudflare Workers AI + Gemini 무상태 프록시 (`workers/embedding-proxy/`)

> **개인정보 zero-storage 원칙:** Cloudflare Worker는 **어떤 관극 기록·티켓 이미지·메모도 저장하거나 로깅하지 않는 무상태(Stateless) 게이트웨이**이며, 모든 Gemini Interactions API 호출에 `store: false`를 강제한다.

* **임베딩 모델 (`POST /embed`):** `@cf/baai/bge-m3` (1024차원, 최대 8192 토큰)
  * 요청: `{ "texts": ["검색어 또는 후기 텍스트", ...] }` (배치 최대 20건)
  * 응답: `{ "model": "@cf/baai/bge-m3", "dims": 1024, "embeddings": [[...], ...] }`
* **Gemini API 확장 엔드포인트 (`@google/genai` Interactions API, `store: false`, `thinking_level: 'low'`):**
  * **비용 가드레일:** 기본 정밀 모델 `gemini-helium` (`GEMINI_MODEL`) 및 절약 모델 `gemini-3.5-flash-lite` (`GEMINI_LITE_MODEL`)만 허용하며, 환경변수로 `carbon`/`neon` 계열 고가 모델이 지정되더라도 `resolveGeminiModel`이 안전 기본값으로 강제 폴백한다.
  * **`GET /health`:** 임베딩 모델 정보와 함께 `geminiConfigured`, `geminiDefaultModel`, `geminiLiteModel`, `capabilities` (`['embed', 'ticket-ocr', 'parse-review', 'run-skill', 'archive-qa', 'yearly-recap', 'date-clue']`)를 반환한다.
  * **`POST /ticket-ocr`:** 크롭된 티켓 이미지(WebP/JPEG/PNG, 최대 2.5MB)에서 작품명·관람일·시간·공연장·좌석·등급·실결제금액·할인명·예매처·출연진·제작사만 구조화 JSON으로 추출하고, 서버 측 `sanitizeTicketOcrResult`가 개인정보(예매자명·전화번호·예매번호·바코드·카드번호)와 별점 필드를 이중 제거한다.
  * **`POST /ai/parse-review`:** 이미 완성된 외부 Gemini 스킬 출력문을 **원문 1글자도 수정·요약하지 않고** 구조화 슬롯(`title`, `oneLiner`, `critique.*`, `recommendation`, `postscripts`, `hashtags`, `internalThemes`)으로 정밀 분해한다(`sanitizeAiReviewPatch`).
  * **`POST /ai/run-skill`:** 자유 메모 + 티켓 컨텍스트에 사용자의 `customSkillPrompt`(또는 기본 9단 정리 지침)를 적용해 구조화 초안 패치를 반환한다.
  * **`POST /ai/archive-qa` (Phase 2 B-3):** 클라이언트 하이브리드 RAG(`selectArchiveQaCandidates`)가 선별한 상위 근거 기록만 바탕으로 답변·출처(`citations`)·후속 질문을 반환하며, `sanitizeArchiveQaResult`가 입력 `reviewId`에 없는 환각 출처와 별점 필드를 제거한다.
  * **`POST /ai/yearly-recap` (Phase 2 B-4):** 연간 통계와 기록 요약을 바탕으로 에디토리얼 헤드라인·키워드·취향 회고·기억에 남는 순간(`memorableMoments`, 입력 `reviewId` 검증)·내년 한마디를 생성한다(`sanitizeYearlyRecapResult`).
  * **`POST /ai/date-clue` (Phase 2 B-5):** 날짜 미확정 티켓의 공연기간·회차·힌트·인접 확정 기록을 분석해 유효 달력 후보 날짜(`candidates`)·조사 체크리스트·검색어를 정리한다(`sanitizeDateClueResult`).
* **보안:**
  * `GEMINI_API_KEY`는 Cloudflare Worker Secret(`npx wrangler secret put GEMINI_API_KEY`)에만 보관하며 Git·클라이언트 번들에 절대 포함하지 않는다. 미설정·플레이스홀더 키 입력 시 `503 ERR_GEMINI_NOT_CONFIGURED`를 반환하고 앱은 0원 로컬 기능으로 정상 폴백한다.
  * `wrangler.toml` / Cloudflare 환경변수 `ALLOWED_ORIGINS`로 본인 GitHub Pages 도메인 + `http://localhost:*` / `http://127.0.0.1:*` + Capacitor 모바일 출처(`capacitor://localhost`, `https://localhost`)만 CORS 허용.
  * 선택적 `X-App-Client-Key` (Cloudflare Secret `APP_CLIENT_KEY` 설정 시 상수 시간 비교 검증 — 앱에서는 `theater_db.json` 백업에 섞지 않고 기기별 `localStorage`에만 분리 보관) 및 요청 길이/이미지 용량/배치 상한 방어.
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
* **후기 없는 티켓 기록 제외 & 증분 동기화:** `hasReviewBody(review) === false`인 티켓 전용 기록은 Workers AI 임베딩 생성·동기화 대상에서 자동 제외해 벡터 공간 노이즈와 불필요한 Neurons 소비를 차단한다(기존 후기 본문이 비워진 경우 stale 벡터도 자동 제거). 후기를 저장할 때 `contentHash`가 바뀐 항목만 `/embed` 호출하며, 프록시 미설정/오프라인 시 **키워드 검색으로 즉시 폴백**한다.

### 3.4 하이브리드 점수 계산 (`src/services/search/hybridSearch.ts`)

1. **로컬 어휘 점수 (`lexicalScore`, `0 ~ 1`):**
   * 텍스트 정규화(`normalizeKoreanText`: 소문자, 특수문자 제거, NFC, 공백 압축 버전 + 원문 버전 + 한글 초성 추출 버전 `extractInitialConsonants`).
   * **필드별 가중치:**
     * `title` (`1.0`) > `selectionReason` (`0.85`) > `oneLiner` / `internalThemes` (`0.75`) > `venue` (`0.7`) > `critique.*` (`0.55`) > `recommendation` (`0.5`) / `ticketMeta` (`0.5`, 좌석·좌석등급·권종·예매처·제작사·티켓 기재 출연진·**좌석 시야 메모 `seatNote`**) > `postscripts` (`0.45`) > `hashtags` (`0.4`).
   * 질의 토큰 분리 후 부분 일치, 공백 무시 일치, 초성 일치, 근사 토큰 일치까지 합산 정규화.
2. **의미 유사도 점수 (`semanticScore`, `0 ~ 1`):**
   * 질의 벡터와 각 후기 벡터 간 코사인 유사도를 `[0, 1]` 범위로 정규화 스케일링.
3. **최종 결합 점수 & 추천 근거 생성:**
   * 임베딩이 활성화된 검색: `0.45 * lexicalScore + 0.55 * semanticScore` *(단, 제목 정확 일치 시 최상단 부스트)*.
   * 오프라인/임베딩 미사용 시: `lexicalScore`만으로 즉시 정렬.
   * **유사 후기 추천 (`findSimilarReviews(targetId, topK = 3)`):** 대상 리뷰의 벡터와 나머지 리뷰 벡터의 코사인 유사도 + `internalThemes`/극단/연출 겹침으로 유사 관극 Top 3 계산. 본문·내부 테마·임베딩이 모두 없는 순수 티켓 기록은 유사 후기 추천 후보에서 제외한다.

---

## 4. 클라우드 동기화 · 캐시 · 백업 · 대량 Import (`src/services/storage/`, `src/store/useTheaterStore.ts`)

형제 프로젝트 `../JH_Wine_Forest` 의 검증된 무결성 패턴을 그대로 이식하고, 수백 장 실물 티켓 일괄 등록을 견딜 수 있도록 내구성을 강화했다:
* **Drive 폴더:** `JH_Dress_Circle/` (내부: `theater_db.json`, `theater_embeddings.json`, `backups/theater_db_YYYY-MM-DD.json`, `photos/`)
* **Drive 429/5xx 지수 백오프 재시도 (`googleDriveAdapter.ts`):** `fetchDrive`에서 일시적 과부하(`429`, `500`, `502`, `503`, `504` 및 rate-limit `403`) 응답 시 최대 3회 지수 백오프 재시도를 수행한다(`401` 인증 만료 처리 흐름은 기존과 동일).
* **Write Mutex 직렬화 (`SyncEngine`):** `mutationRevision` 기반 지연 스냅샷 플러시, 단건 `getFileModifiedTime` 사전 충돌 검사, 7일 주간 자동 백업 선행 업로드, 복원 전 `pre_restore` 대피 백업.
* **오프라인 캐시 (`localCache.ts`):** IndexedDB에 `appState`(`CACHE_SCHEMA_REVISION` 스키마 캐시 버전 포함), `embeddings`, `localBackups`, `photoCache`, `composeDraft`(티켓 초안 및 `rawMemo` 포함) 저장. `hasUnsyncedChanges` 상태일 때 자동 Pull 덮어쓰기 차단. 구 스키마 캐시 업그레이드 시 1회 자동 전체 재조회, 수동 동기화 클릭 시 `skipModifiedTimeCheck` 적용.
* **Phase 1·2 스토어 액션 (`useTheaterStore.ts`):** `mergeTicketIntoReview(reviewId, ticketPatch, metaPatch?)`로 기존 후기 본문과 커튼콜 사진을 보존한 채 스캔된 티켓 정보를 병합하고, `setCustomSkillPrompt(prompt)`로 사용자 Gemini 스킬 지침을 Google Drive에 동기화하며, `updateReviewSeatNote(reviewId, seatNote)`로 좌석 시야 메모를 인라인 저장하고 `confirmUncertainReviewDate(reviewId, watchedDate, options?)`로 미확정 기록을 상세 시트에서 즉시 확정 전환한다.
* **병합 가져오기(`importDatabase('merge')`) 티켓 업서트-패치:** 기존 DB와 병합 시 ① 정확 `id` 일치 ② `sourceMeta.postKey` 일치 ③ 티켓 Import(`sourceMeta.importedFrom === 'ticket'` 또는 `ticket` 보유)인 경우 `watchedDate + normalizePlayTitleKey(title)` + 호환 가능한 `showTime`(종일반 낮/밤 공연 충돌 방지)으로 기존 후기를 찾아, **기존 본문·관극 사진(`photoFileIds`)을 전혀 덮어쓰지 않고 `ticket` 슬롯 및 비어 있는 `showTime`/`runtimeMin`만 안전 패치**한다(`patchedCount` 집계). 매칭되는 후기가 없으면 새 티켓 기록으로 추가한다.
* **대량 사진 번들 업로드(`uploadPhotoBundle`) 체크포인트 & 지연 캐싱:** 일반 사진(`photoFileIds`)과 티켓 사진(`ticket.photoFileIds`) 양쪽의 `bundle:<filename>` 마커를 수집·치환한다. 동시 4건(`CONCURRENCY = 4`) 업로드 중 비-WebP 또는 350KB 초과 파일은 자동 압축 폴백을 적용하고, 업로드된 Blob은 메모리 Object URL을 즉시 할당하지 않고 `cacheUploadedPhotoBlobOnly`로 IndexedDB에만 지연 캐싱한다. 또한 **24장마다 중간 체크포인트 커밋**(`BUNDLE_CHECKPOINT_INTERVAL = 24`)을 수행해, 수백 장 업로드 중 토큰 만료·네트워크 끊김이 발생해도 이미 완료된 사진들은 DB에 보존되어 실패분만 이어서 재업로드할 수 있다.

---

## 5. 데이터 이관 파이프라인 (`scripts/`)

와인 후기 이식기(`../JH_Wine_Forest/scripts/instagram_review_importer.py`)와 동일한 로컬 선처리 + AI 구조화 + WebP 번들 파이프라인을 인스타 후기와 실물 티켓 양쪽으로 확장했다.

### 5.1 인스타 151건 후기 필터링 및 추출 범위 (`scripts/instagram_theater_importer.py`)
* **소스 폴더:** 사용자 로컬 Instagram Export 폴더 (예: `~/Documents/Wine_Tasting` 내 개인 계정 `posts_1.json` + `archived_posts.json`)
* **Mojibake 한글 복구:** Meta Export Latin-1 깨짐 자동 복구.
* **정확한 대상 선별 & 증분 이관 (`--existing-db`):**
  * `2021-11-26` 이후 정식 관극 포맷으로 작성된 후기를 대상으로 하되, **비관극·스태프 참여 회고 예외 2건**을 제외해 **정확히 151건**을 추출했다.
  * 추후 신규 인스타 Export에서 추가 후기만 선별할 때는 `--existing-db <기존 theater_db.json>` 옵션으로 이미 등록된 `originalCaptionHash`/`postKey`/`(watchedDate, title)` 일치 항목을 자동 제외하고 신규 항목만 추출·AI 프롬프트 생성·사진 번들링한다.

### 5.2 인스타 3단계 구조화 파이프라인
1. **1단계 — Python 오프라인 결정적 파싱:**
   * 헤더 4줄 파싱: `1줄 title` / `2줄 watchedDate + personalCode + showTime + runtimeMin` (시간 생략 `YYYYMMDD-code`, 7자리 날짜 오타 자동 보정, 2021.11~2022.01 초기 컴팩트 포맷 포함) / `3줄 venue` / `4줄 selectionReason` (초기 글 등 4줄이 본문인 경우 자동 판별).
   * 본문 하단의 `+ ` 시작 줄들을 모두 `postscripts[]`로, 마지막 `#...` 줄을 `hashtags[]`로 분리.
   * 해시태그가 의도적으로 빠져 있으면 `hideHashtagsOnCopy = true` 후보 플래그 부여.
   * 첨부 미디어 경로(`mediaPaths`) 매핑.
2. **2단계 — 외부 채팅 AI(ChatGPT/Gemini/Claude 웹) 정제 질문 생성 & 반영:**
   * 본문(도입 + 비평 + 추천)을 1개 또는 2~3개 배치 프롬프트 텍스트(`ai_prompts/`)로 생성해 외부 AI에게 9단 정제 JSON을 요청하고, `postKey` 기준으로 검증 반영(`--apply-ai-json` 또는 로컬 UI 업로드).
3. **3단계 — `127.0.0.1:8767` 로컬 검수 UI & `theater_db.json` + 사진 WebP 번들 생성:**
   * 왼쪽에 인스타 원문 & 사진, 오른쪽에 9단 구조화 필드 + **원문과 비교한 인스타 복사 재조립 Diff 뷰** 및 비관극 단건 제외 버튼을 띄워 확인 후 `theater_db.json` + `photo_bundle/`(1024px WebP)으로 내보낸다.

### 5.3 수백 장 실물 티켓 전처리 · Gemini 추출 · Import 파이프라인 (`scripts/ticket_importer.py`)
수백 장 규모의 실물 티켓 사진을 노트북에서 안전하게 일괄 처리해 Dress Circle에 가져오는 4-서브커맨드 CLI 도구(표준 라이브러리 + Pillow만 사용, 프로젝트 밖 `~/Documents/ticket_work` 작업 권장):

1. **`prepare` — 이미지 전처리 & 중복 사진 제거:**
   * 원본 티켓 사진(`jpg`/`jpeg`/`png`/`webp`/`heic` 등)의 EXIF 회전 보정 후 긴 변 1024px 이하 WebP로 변환해 `photo_bundle/ticket_0001.webp` 형식으로 저장.
   * SHA-256 해시 비교로 동일 사진 중복을 자동 제외하고 `manifest.json` 생성.
   * `--make-numbered-copies` 옵션 시 Gemini 웹/Gem 다중 첨부에서 순서 꼬임을 방지하는 `[#01]` 빨간 번호 표식 사본(`gemini_batches/batch_01/...`)을 함께 생성.
2. **`extract-api` — Gemini REST API 1장 1호출 자동 추출 (수백 장 권장):**
   * `GEMINI_API_KEY` 환경변수(코드/git 미저장)로 `gemini-2.5-flash` `responseSchema` 강제 JSON 호출을 티켓 1장당 1회씩 수행해 다중 이미지 혼동(다른 티켓 날짜·좌석 섞임)을 구조적으로 차단.
   * 결과를 `extracted_api.jsonl`에 1건씩 즉시 기록(중단 후 재실행 시 완료분 자동 건너뛰기)하고, `429`/`5xx` 지수 백오프 재시도를 내장.
   * `--retry-pro-model gemini-2.5-pro` 지정 시 `needsCheck === true` 또는 필수값 누락 항목만 2차 정밀 재판독.
3. **`prompt` — 외부 Gemini 웹/Gem 복사용 프롬프트 출력:**
   * 추측 금지, 발권일·공연기간과 관람일 혼동 금지, 개인정보(예매자명·전화번호·예매번호·바코드·카드번호·수수료) 및 별점 필드 절대 금지 규칙이 포함된 복사용 프롬프트를 출력(`gemini_json/` 폴더에 배치 응답 JSON 저장 후 `build` 단계와 동일하게 합류).
4. **`build` — 스키마 검증 · 기존 DB 3단계 매칭 · HTML 검수 리포트 생성:**
   * 모든 항목에서 PII/별점 키를 차단·정규화하고 실달력·필수 필드(`title`, `watchedDate`, `venue`)를 검증.
   * `--existing-db <기존 theater_db.json>` 지정 시 기존 후기와 **3단계 매칭**(① 정확 `watchedDate + normalize_title + 호환 showTime` ② 동일 날짜·유사 제목 후보 ③ 미매칭 신규 티켓)을 수행해, 정확 매칭된 기존 후기는 해당 `id`를 유지한 패치 레코드로 출력한다.
   * 필수값 누락·`needsCheck`·모호 매칭 항목은 `tickets_import.json`에 섞지 않고 `needs_manual_check.json`으로 격리하며, 썸네일+추출값+매칭상태를 한눈에 검수하는 오프라인 `review_report.html`을 생성한다. 수동 보정본은 `--manual-fixes`로 재병합 가능.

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
│   ├── instagram_theater_importer.py  # 151건 인스타 관극 후기 9단 구조화 이관 · 검수 서버
│   └── ticket_importer.py             # 수백 장 실물 티켓 전처리 · Gemini API/Gem 추출 · 검증 · 검수 리포트 CLI
├── src/
│   ├── components/
│   │   ├── common/                 # ConfirmDialog, SyncBadge, ToastBar, BottomSheet, PhotoLightbox, ConflictModal
│   │   ├── layout/                 # AppShell.tsx (데스크톱 사이드바 · 상단 헤더 · 모바일 4탭 통합)
│   │   ├── reviews/                # ReviewCard, ReviewDetailSheet, HybridSearchBar, SimilarReviewsPanel
│   │   └── compose/                # ReviewEditor (9단 + 실물 티켓 슬롯), InstagramPreviewPanel, SmartPasteModal, AutoCompleteInput, RewatchBanner
│   ├── pages/
│   │   ├── ReviewsPage.tsx         # 탭 1: 하이브리드 검색 · 3분할 기록 유형 필터 · 탐색
│   │   ├── ComposePage.tsx         # 탭 2: 구조화 작성 · 티켓 정보/사진 · AI 붙여넣기 · 실시간 복사 미리보기
│   │   ├── ArchivePage.tsx         # 탭 3: 복합 공연장 트리 · 3탭 인사이트 · N차 아카이브
│   │   ├── SettingsPage.tsx        # 탭 4: Google Drive · 백업 · JSON 병합/티켓 패치 · 사진 번들 체크포인트 · 공연장 일괄 정리 · Workers AI 관리
│   │   └── OnboardingView.tsx      # 초기 실행 / Google 로그인 / JSON Import
│   ├── plugins/
│   │   └── googleDriveAuth.ts      # Capacitor GoogleDriveAuth 네이티브 플러그인 브릿지
│   ├── services/
│   │   ├── auth/                   # Google Auth 파사드 (Web GIS + Capacitor NativeGoogleAuthAdapter)
│   │   ├── formatter/              # instagramFormatter.ts (9단 포맷터) + reviewParser.ts + clipboard.ts (네이티브/웹 분기)
│   │   ├── search/                 # hybridSearch.ts + embeddingClient.ts + vectorCodec.ts
│   │   ├── analytics/              # archiveCalculator.ts + venueNormalizer.ts (공연장 트리·일괄 병합·제목 정규화)
│   │   ├── diff/                   # textDiff.ts (순수 TS 한국어 2단계 문단·단어/조사 Diff, 누락 디테일 감지, 문단 합본 조합)
│   │   ├── media/                  # imageProcessor.ts + photoPicker.ts (네이티브 다중 앨범/웹 분기) + photoLoader.ts
│   │   ├── native/                 # nativeBridge.ts (상태바·JSON 공유·포그라운드 생명주기·Android 뒤로가기)
│   │   └── storage/                # googleDriveAdapter.ts + localOnlyAdapter.ts + syncEngine.ts + localCache.ts
│   ├── store/useTheaterStore.ts
│   ├── styles/tokens.css
│   └── types/                      # schema.ts + validation.ts + reviewHelpers.ts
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
│   ├── ticketRecords.test.tsx      # TicketRecord Zod/별점·가격0 검증, importDatabase('merge') 티켓 업서트-패치/종일반 분리, 26장 체크포인트 번들 업로드, Drive 429/503 재시도, 티켓 검색·임베딩 제외, ReviewsPage 3분할 필터/상세 티켓/ComposePage 보존/ArchivePage 분모 보정
│   ├── phase1TicketAndStudio.test.tsx # 티켓 4꼭짓점 호모그래피·자동 경계 추정·3모드 스튜디오·대기 티켓 인박스·rawMemo 저장 보존
│   ├── phase2ArchiveAndDateHelper.test.tsx # 티켓북·좌석 시야·지출 통계·AI Q&A·연간 리캡·날짜 추적 도우미
│   ├── appVersionSync.test.tsx     # package.json ↔ docs/ 5종 단일 버전 표기 및 SettingsPage 버전 푸터 동기화 검증
│   ├── textDiffAndCompare.test.tsx # 한국어 2단계 Diff 엔진, 누락 디테일 감지, FreeMemoStudio [다듬기 비교], 상세 비교 모달, SortablePhotoGrid 대표 배지 줄바꿈 방지
│   ├── test_instagram_theater_importer.py # 151건 파서, Mojibake, AI JSON 반영, theater_db 내보내기
│   └── test_ticket_importer.py            # 티켓 WebP 전처리·중복 제거·번호 사본, 3단계 기존 DB 매칭·PII/별점 차단·수동 보정 재빌드, API JSONL 이어하기·Pro 2차 판독
├── ios/                            # Capacitor 8 iOS 네이티브 프로젝트 (SPM 전용, GoogleSignIn-iOS · GoogleDriveAuthPlugin · DressCircleViewController)
└── .github/workflows/
    ├── deploy.yml                  # GitHub Pages 자동 빌드/테스트/배포
    └── ios-ipa.yml                 # macOS(Xcode 26.6 기본 / Xcode 27 옵션) 무서명 iOS IPA 빌드 및 Info.plist 버전 검증 워크플로우
```

---

## 7. 단계별 실행 계획 (Milestones) & 검증 기준

* **M1 — 프로젝트 스캐폴딩, 디자인 토큰, 스키마 & 인스타 포맷터**
  * Vite + React + TS + Tailwind + PWA 세팅, `.gitignore`(개인 export·`theater_db*.json`·`tickets_import*.json`·`ticket_work/`·`.env*`·`.wrangler/` 차단).
  * `schema.ts`, `validation.ts`, `reviewHelpers.ts`, `instagramFormatter.ts`, `tokens.css` 구현.
  * **검증:** `npm run typecheck` 에러 0건, `instagramFormatter.test.ts`, `schemaValidation.test.ts`, `ticketRecords.test.tsx` 통과.
* **M2 — 하이브리드 검색 엔진 & Cloudflare Workers AI 프록시**
  * `workers/embedding-proxy` 작성 (`@cf/baai/bge-m3`, CORS, 배치 상한) 및 로컬/배포 가이드 정리.
  * `hybridSearch.ts`, `embeddingClient.ts`, `vectorCodec.ts` 구현 (후기 없는 티켓 기록 임베딩 제외 및 티켓 메타 키워드 검색 포함).
  * **검증:** `hybridSearch.test.ts` & `ticketRecords.test.tsx` 통과.
* **M3 — Google Drive 동기화, IndexedDB 캐시 & Zustand 스토어**
  * `../JH_Wine_Forest` 패턴을 기반으로 `JH_Dress_Circle/` Drive 어댑터(429/5xx 재시도 포함), Write Mutex, 백업/복원, `useTheaterStore`(티켓 업서트-병합, 24장 체크포인트 번들 업로드 포함) 구현.
  * **검증:** `syncConflict.test.ts`, `theaterStore.test.ts`, `ticketRecords.test.tsx` 통과.
* **M4 — 4대 화면 UI/UX 완성**
  * `AppShell`, `ReviewsPage`, `ReviewDetailSheet`, `ComposePage` (실시간 인스타 미리보기 + 1클릭 복사 + N차 비교 + 자동완성 + 실물 티켓 슬롯 + 자유 메모 다듬기 비교 스튜디오), `ArchivePage`, `SettingsPage`, `OnboardingView`.
  * **검증:** `uiComponents.test.tsx`, `ticketRecords.test.tsx`, `textDiffAndCompare.test.tsx` 통과 및 모바일(`390×844`)·데스크톱(`1440×900`) 라이트/다크 확인.
* **M5 — 기존 151건 인스타 관극 후기 & 수백 장 실물 티켓 마이그레이션**
  * `scripts/instagram_theater_importer.py` + `scripts/ticket_importer.py` 및 Python 단위 테스트 작성.
  * 인스타 151건 이관 완료 + 수백 장 실물 티켓 전처리·Gemini 추출·기존 후기 연결·검수 HTML 리포트·일괄 Import 파이프라인 구축 완료.
  * **검증:** `test_instagram_theater_importer.py` (7건) & `test_ticket_importer.py` (3건) 전원 통과.
* **M6 — GitHub Pages CI/CD 배포 & 실기기 테스트**
  * `.github/workflows/deploy.yml` (`typecheck` → `test` → `build` → `deploy`), `npm run build` PWA 서비스워커 검증.

---

## 8. 최종 완료 기준 (Definition of Done)

- [x] `npm run typecheck`, `npm run test` (15 스위트 142건), Worker 테스트 (7건), `npm run build` (PWA `dist/sw.js` 포함) 및 `npm run build:mobile` (Capacitor 번들), Python 단위 테스트 (10건) 100% 통과
- [x] **9단 작성기 → 인스타 복사** 시 별점·티켓 메타데이터 없이 `제목 / 날짜-개인코드 시각 (런타임분) / 극장 / 선택이유 / 한줄평 / 비평 3축 / 추천여부 / + 부록 / 해시태그(빈 줄 없이 다음 줄, 숨김 옵션 반영)` 순서로 정확히 출력
- [x] 모든 후기·티켓 기록에 선택적 `ticket?: TicketRecord`(티켓 사진 최대 5장 + 좌석/금액/할인/예매처 등)를 통합 저장하고, 기존 후기 병합 시 본문·관극 사진을 보존한 채 티켓 슬롯만 안전 패치하며, 후기 없는 티켓 기록은 3분할 필터·컴팩트 카드·임베딩 제외·아카이브 추천 비율 분모 보정으로 일관되게 처리
- [x] 부정적 후기 `해시태그 생략` ON 시 DB 검색은 유지하면서 복사본에서만 `#태그` 완벽 제거
- [x] 정확한 키워드뿐 아니라 문장형·맥락 질의 시 Cloudflare Workers AI(`bge-m3`) 하이브리드 검색이 관련 후기를 상단에 추천하고, 오프라인에서도 키워드 검색으로 정상 동작
- [x] 기존 151건 관극 후기 이관 완료 및 수백 장 실물 티켓 전처리·Gemini 추출·검수 리포트·24장 체크포인트 사진 번들 업로드 파이프라인 검증 완료
- [x] Public 저장소에 개인 후기·티켓 데이터·OAuth Client ID·Gemini/Cloudflare secret·절대 경로 미노출
