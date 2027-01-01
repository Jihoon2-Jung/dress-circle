import type { TheaterReview } from '@/types/schema';

export const INSTAGRAM_CAPTION_LIMIT = 2200;

export type InstagramFormattableReview = Pick<
  TheaterReview,
  | 'title'
  | 'watchedDate'
  | 'personalCode'
  | 'showTime'
  | 'runtimeMin'
  | 'venue'
  | 'selectionReason'
  | 'oneLiner'
  | 'critique'
  | 'recommendation'
  | 'postscripts'
  | 'hashtags'
  | 'hideHashtagsOnCopy'
  | 'rawMemo'
>;

export interface InstagramLengthStatus {
  length: number;
  limit: number;
  remaining: number;
  isOverLimit: boolean;
  ratio: number;
}

function normalizeLineEndings(text: string): string {
  return text.normalize('NFC').replace(/\r\n?/g, '\n');
}

function cleanPostscriptItem(raw: string): string {
  return normalizeLineEndings(raw).replace(/^\s*\++\s*/, '').trim();
}

function cleanHashtagItem(raw: string): string {
  return normalizeLineEndings(raw).replace(/^#+/, '').trim();
}

/**
 * 구조화된 관극 후기를 확정된 9단 인스타그램 텍스트로 직렬화하는 순수 함수.
 *
 * 1) 헤더 (빈 줄 없이 \n 연결):
 *    - 연극 제목
 *    - YYYYMMDD[-개인코드] [공연시작시간] [(런타임분)]
 *    - 공연장명
 *    - 공연 선택 이유 (있을 때만)
 * 2) 본문 (\n\n 구분, 헤더와도 \n\n 구분):
 *    - 한줄평 (옵션)
 *    - 핵심 비평 3축 (연출·희곡 / 배우·연기 / 무대·조명·소품·음향)
 *    - 추천 여부 & 대상 (옵션 — 반드시 '+' 부록보다 먼저 배치)
 *    - '+' 부록 목록 (각 항목 앞 '+ ' 자동 정규화, \n 연결)
 * 3) 해시태그:
 *    - hideHashtagsOnCopy === true 이거나 태그가 없으면 완전 생략
 *    - 그렇지 않으면 본문(또는 헤더) 바로 다음 줄(\n, 빈 줄 없음)에 `#태그1 #태그2` 배치
 */
export function formatReviewForInstagram(review: InstagramFormattableReview): string {
  const title = normalizeLineEndings(review.title).trim();
  const compactDate = review.watchedDate.normalize('NFC').trim().replace(/-/g, '');
  // 개인코드는 트림·형변환 없이 원형 보존
  const personalCode = review.personalCode.normalize('NFC');
  const showTime = normalizeLineEndings(review.showTime).trim();
  const runtimeSuffix =
    typeof review.runtimeMin === 'number' &&
    Number.isFinite(review.runtimeMin) &&
    review.runtimeMin > 0
      ? ` (${Math.round(review.runtimeMin)}분)`
      : '';

  const dateCodePart =
    compactDate.length > 0
      ? personalCode.length > 0
        ? `${compactDate}-${personalCode}`
        : compactDate
      : personalCode;
  const timePart = showTime.length > 0 ? ` ${showTime}` : '';
  const scheduleLine = `${dateCodePart}${timePart}${runtimeSuffix}`.trim();

  const venue = normalizeLineEndings(review.venue).trim();
  const selectionReason = normalizeLineEndings(review.selectionReason).trim();

  const headerLines = [title, scheduleLine, venue];
  if (selectionReason.length > 0) {
    headerLines.push(selectionReason);
  }
  const headerBlock = headerLines.filter((line) => line.length > 0).join('\n');

  const bodyBlocks: string[] = [];

  const oneLiner = review.oneLiner ? normalizeLineEndings(review.oneLiner).trim() : '';
  if (oneLiner.length > 0) {
    bodyBlocks.push(oneLiner);
  }

  const directionAndScript = normalizeLineEndings(review.critique.directionAndScript).trim();
  if (directionAndScript.length > 0) {
    bodyBlocks.push(directionAndScript);
  }

  const acting = normalizeLineEndings(review.critique.acting).trim();
  if (acting.length > 0) {
    bodyBlocks.push(acting);
  }

  const stagecraft = normalizeLineEndings(review.critique.stagecraft).trim();
  if (stagecraft.length > 0) {
    bodyBlocks.push(stagecraft);
  }

  // 7번 추천 여부는 반드시 8번 '+' 부록보다 먼저 배치
  const recommendation = review.recommendation
    ? normalizeLineEndings(review.recommendation).trim()
    : '';
  if (recommendation.length > 0) {
    bodyBlocks.push(recommendation);
  }

  const cleanedPostscripts = review.postscripts
    .map(cleanPostscriptItem)
    .filter((item) => item.length > 0)
    .map((item) => `+ ${item}`);
  if (cleanedPostscripts.length > 0) {
    bodyBlocks.push(cleanedPostscripts.join('\n'));
  }

  // 정형 비평 항목이 비어 있고 자유 메모 원문만 저장된 기록은 복사 시 메모 본문을 그대로 포함
  if (bodyBlocks.length === 0 && review.rawMemo) {
    const memoBody = normalizeLineEndings(review.rawMemo).trim();
    if (memoBody.length > 0) {
      bodyBlocks.push(memoBody);
    }
  }

  const mainText =
    bodyBlocks.length > 0 ? `${headerBlock}\n\n${bodyBlocks.join('\n\n')}` : headerBlock;

  if (review.hideHashtagsOnCopy) {
    return mainText;
  }

  const cleanedTags = review.hashtags
    .map(cleanHashtagItem)
    .filter((tag) => tag.length > 0)
    .map((tag) => `#${tag}`);

  if (cleanedTags.length === 0) {
    return mainText;
  }

  // 확정 규칙: 해시태그는 마지막 줄 바로 다음 줄(\n, 빈 줄 없음)에 연결
  return `${mainText}\n${cleanedTags.join(' ')}`;
}

/**
 * 작품 제목과 공연장명에서 공백·특수문자를 제거해 기본 해시태그(선두 '#' 제외) 제안
 */
export function buildDefaultHashtags(title: string, venue: string): string[] {
  const sanitize = (raw: string): string =>
    raw
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}_]+/gu, '')
      .trim();

  const seen = new Set<string>();
  const tags: string[] = [];
  for (const candidate of [sanitize(title), sanitize(venue)]) {
    if (candidate.length > 0 && !seen.has(candidate)) {
      seen.add(candidate);
      tags.push(candidate);
    }
  }
  return tags;
}

/**
 * 인스타그램 캡션 2,200자 상한 기준 글자수 상태 계산
 */
export function getInstagramLengthStatus(text: string): InstagramLengthStatus {
  const length = Array.from(text).length;
  const remaining = INSTAGRAM_CAPTION_LIMIT - length;
  return {
    length,
    limit: INSTAGRAM_CAPTION_LIMIT,
    remaining,
    isOverLimit: length > INSTAGRAM_CAPTION_LIMIT,
    ratio: Math.min(1, length / INSTAGRAM_CAPTION_LIMIT),
  };
}

/**
 * UI 표시용 날짜/개인코드/시간 포맷터 (화면 마스킹 토글 지원, DB/인스타 복사 원문은 변경하지 않음)
 */
export function formatDisplayWatchMeta(
  review: Pick<
    TheaterReview,
    'watchedDate' | 'dateUncertain' | 'performancePeriod' | 'personalCode' | 'showTime' | 'runtimeMin'
  >,
  maskPersonalCode: boolean,
): string {
  const datePart = review.dateUncertain
    ? review.performancePeriod?.trim() ||
      (review.watchedDate ? `${review.watchedDate} (추정)` : '관람일 미확정')
    : review.watchedDate;
  const parts: string[] = [];
  if (datePart) {
    parts.push(datePart);
  }
  if (review.personalCode.length > 0) {
    parts.push(`(${maskPersonalCode ? '••' : review.personalCode})`);
  }
  if (review.showTime.trim().length > 0) {
    parts.push(review.showTime.trim());
  }
  if (typeof review.runtimeMin === 'number' && review.runtimeMin > 0) {
    parts.push(`${review.runtimeMin}분`);
  }
  return parts.join(' ');
}
