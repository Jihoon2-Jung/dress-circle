export interface CritiqueBlocks {
  /** 연출과 희곡을 포함한 연극 전반 (문단 구분 허용) */
  directionAndScript: string;
  /** 배우와 연기에 관한 내용 */
  acting: string;
  /** 무대, 조명, 분장, 소품, 음향 등 기타 무대 요소 */
  stagecraft: string;
}

export type RecommendationStatus =
  | 'recommended'
  | 'mixed'
  | 'not_recommended'
  | 'unspecified';

export interface TheaterReviewSourceMeta {
  importedFrom?: 'instagram' | 'ticket';
  postKey?: string;
  originalCaptionHash?: string;
}

export interface TicketRecord {
  /** 티켓 전용 사진 (Google Drive photos/ 내 WebP 파일 ID 또는 'bundle:<파일명>', 최대 5장) */
  photoFileIds?: string[];
  /** 좌석 원문 (예: '1층 B구역 5열 12번', '자유석') */
  seat?: string;
  /** 좌석 등급 (예: 'R석', 'S석', '전석', 'OP석') */
  seatGrade?: string;
  /** 최종 실결제 티켓 금액 (원 단위 정수, 초대권/무료는 0, 미표기 시 null) */
  price?: number | null;
  /** 티켓에 표기된 권종·할인명 원문 (예: '조기예매할인', '재관람할인', '초대권') */
  discountType?: string;
  /** 예매처·발권처 (예: '인터파크', '예스24', '국립극단', '예술의전당') */
  bookingChannel?: string;
  /** 티켓에 실제 인쇄된 출연진 배열 */
  cast?: string[];
  /** 티켓에 명시된 대표 극단·제작사 */
  production?: string;
  /** 좌석 시야·단차·객석 체감 메모 (인스타 복사 미포함 · 최대 400자) */
  seatNote?: string;
}

export interface TheaterReview {
  id: string; // UUID v4
  title: string; // 1. 연극 제목 (필수)
  watchedDate: string; // 2-a. 관람일 'YYYY-MM-DD' (실달력 검증; dateUncertain === true일 때 '' 허용)
  dateUncertain?: boolean; // 관람일 미확정 플래그 (true일 때 월/요일/시간대 통계 제외 및 미확정 배지·필터 표시)
  performancePeriod?: string; // 파악된 공연기간 참고 원문 (예: '2010.08.19 ~ 2010.09.12', '2009년 오픈런')
  dateHint?: string; // 날짜 미확정 티켓의 관람일 추적 힌트 메모 (공연 시간표·캘린더 후보·출처 등, 인스타 복사 미포함)
  personalCode: string; // 2-b. 개인코드 (불투명 문자열: '1', '12', '2.9', '2-1' 등 원형 보존)
  showTime: string; // 2-c. 공연 시작 시간 (예: '19:00', '15:00, 19:00')
  runtimeMin?: number | null; // 선택: 런타임(분)
  venue: string; // 3. 디테일한 공연장명 (필수)
  selectionReason: string; // 4. 공연 선택 이유 (배우, 연출, 극단 등)
  oneLiner?: string; // 5. 옵션: 도입부 한줄평
  critique: CritiqueBlocks; // 6. 핵심 비평 3축 (공백 줄바꿈 구분)
  recommendation?: string; // 7. 옵션: 추천 여부 및 추천 대상 (반드시 부록보다 먼저 출력, 별점 없음)
  recommendationStatus?: RecommendationStatus;
  postscripts: string[]; // 8. '+'로 시작되는 부록 목록 (선두 '+' 없이 순수 텍스트 저장, 출력 시 '+ ' 자동 부착)
  hashtags: string[]; // 9-a. 해시태그 배열 (선두 '#' 없이 저장)
  hideHashtagsOnCopy: boolean; // 9-b. 부정적 후기 등 인스타 복사 시 해시태그 생략 여부
  internalThemes: string[]; // 맥락 검색 보조 키워드 (예: ['비극', '2막전환', '메타연극', '조명연출'])
  photoFileIds?: string[]; // Google Drive photos/ 내 WebP 파일 ID
  ticket?: TicketRecord; // 전체 후기 공통 실물 티켓 정보 및 티켓 사진 (인스타 복사 미포함)
  /** 애플 메모장 스타일 자유 메모 원문 (저장 후에도 유실 없이 보관 · 정형 본문 없을 때 본문/복사에 사용) */
  rawMemo?: string;
  sourceMeta?: TheaterReviewSourceMeta;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

export interface TheaterAppMetadata {
  schemaVersion: 1;
  appName: 'JH Dress Circle';
  lastModifiedAt: string;
  lastBackupAt: string | null;
  deviceLabel?: string;
  embeddingWorkerUrl?: string | null;
  /** 사용자 본인 Gemini 스킬 지침(프롬프트, 개인 Google Drive에만 저장 · 선택) */
  customSkillPrompt?: string | null;
}

export interface TheaterDraft {
  id: string; // UUID v4
  title: string; // 미입력 허용 ('')
  watchedDate: string; // '' 또는 'YYYY-MM-DD'
  dateUncertain?: boolean;
  performancePeriod?: string;
  dateHint?: string;
  personalCode: string; // 불투명 문자열 원형 보존
  showTime: string;
  runtimeMin?: number | null;
  venue: string; // 미입력 허용 ('')
  selectionReason: string;
  oneLiner?: string;
  critique: CritiqueBlocks;
  recommendation?: string;
  recommendationStatus?: RecommendationStatus;
  postscripts: string[];
  hashtags: string[];
  hideHashtagsOnCopy: boolean;
  internalThemes: string[];
  photoFileIds?: string[];
  ticket?: TicketRecord;
  /** 애플 메모장 스타일 자유 메모 원문 (저장/임시저장 모두 보관) */
  rawMemo?: string;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

export interface TheaterDatabase {
  metadata: TheaterAppMetadata;
  reviews: TheaterReview[];
  /** Google Drive로 동기화되는 작성 중 임시저장 초안 목록 (선택 · 하위호환) */
  drafts?: TheaterDraft[];
}

export interface ReviewEmbeddingRecord {
  reviewId: string;
  contentHash: string; // SHA-256(검색대상 텍스트) — 본문이 바뀐 글만 증분 재계산
  dims: number; // 1024
  /** Int8 양자화 + Base64 */
  vectorQ8B64: string;
  scale: number; // 복원 스케일 계수
  updatedAt: string;
}

export interface TheaterEmbeddingIndex {
  schemaVersion: 1;
  model: '@cf/baai/bge-m3';
  records: Record<string, ReviewEmbeddingRecord>;
}

export type ThemeMode = 'light' | 'dark';
