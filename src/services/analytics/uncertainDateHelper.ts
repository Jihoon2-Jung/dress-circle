import type { TheaterReview } from '@/types/schema';
import { isValidCalendarDate } from '@/types/validation';

export interface ParsedPeriodRange {
  startDate: string;
  endDate: string;
  totalDays: number;
}

export interface NearbyConfirmedShow {
  reviewId: string;
  title: string;
  watchedDate: string;
  showTime: string;
  venue: string;
  isInsideRun: boolean;
  isSameTimeSlot: boolean;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toUtcMs(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const dt = new Date(toUtcMs(isoDate) + deltaDays * 86_400_000);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function extractHourBucket(showTime?: string): 'matinee' | 'evening' | null {
  if (!showTime) return null;
  const m = /(\d{1,2}):\d{2}/.exec(showTime);
  if (!m) return null;
  const h = Number(m[1]);
  if (!Number.isFinite(h) || h < 0 || h > 23) return null;
  return h < 17 ? 'matinee' : 'evening';
}

/**
 * 공연기간 원문 문자열(예: '2010.08.19 ~ 2010.09.12', '2015.05.10 - 06.07', '2019-04-12~15')에서
 * 시작일·종료일과 총 공연 일수를 파싱한다.
 */
export function parsePerformancePeriodRange(period?: string | null): ParsedPeriodRange | null {
  const raw = (period ?? '').trim();
  if (!raw) return null;

  // 1) 완전한 2개 날짜 (YYYY.MM.DD ~ YYYY.MM.DD)
  const fullPair =
    /(20\d{2}|19\d{2})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})일?\s*[~\-–—]\s*(20\d{2}|19\d{2})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})/.exec(
      raw,
    );
  if (fullPair) {
    const start = `${fullPair[1]}-${pad2(Number(fullPair[2]))}-${pad2(Number(fullPair[3]))}`;
    const end = `${fullPair[4]}-${pad2(Number(fullPair[5]))}-${pad2(Number(fullPair[6]))}`;
    if (isValidCalendarDate(start) && isValidCalendarDate(end) && start <= end) {
      const totalDays = Math.round((toUtcMs(end) - toUtcMs(start)) / 86_400_000) + 1;
      return { startDate: start, endDate: end, totalDays };
    }
  }

  // 2) 종료 연도 생략 (YYYY.MM.DD ~ MM.DD)
  const monthDayEnd =
    /(20\d{2}|19\d{2})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})일?\s*[~\-–—]\s*(\d{1,2})[.\-/월\s]+(\d{1,2})/.exec(
      raw,
    );
  if (monthDayEnd) {
    const startY = Number(monthDayEnd[1]);
    const startM = Number(monthDayEnd[2]);
    const startD = Number(monthDayEnd[3]);
    const endM = Number(monthDayEnd[4]);
    const endD = Number(monthDayEnd[5]);
    const endY = endM < startM ? startY + 1 : startY;
    const start = `${startY}-${pad2(startM)}-${pad2(startD)}`;
    const end = `${endY}-${pad2(endM)}-${pad2(endD)}`;
    if (isValidCalendarDate(start) && isValidCalendarDate(end) && start <= end) {
      const totalDays = Math.round((toUtcMs(end) - toUtcMs(start)) / 86_400_000) + 1;
      return { startDate: start, endDate: end, totalDays };
    }
  }

  // 3) 종료 일자만 기재 (YYYY.MM.DD ~ DD)
  const dayOnlyEnd =
    /(20\d{2}|19\d{2})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})일?\s*[~\-–—]\s*(\d{1,2})(?!\d)/.exec(
      raw,
    );
  if (dayOnlyEnd) {
    const start = `${dayOnlyEnd[1]}-${pad2(Number(dayOnlyEnd[2]))}-${pad2(Number(dayOnlyEnd[3]))}`;
    const end = `${dayOnlyEnd[1]}-${pad2(Number(dayOnlyEnd[2]))}-${pad2(Number(dayOnlyEnd[4]))}`;
    if (isValidCalendarDate(start) && isValidCalendarDate(end) && start <= end) {
      const totalDays = Math.round((toUtcMs(end) - toUtcMs(start)) / 86_400_000) + 1;
      return { startDate: start, endDate: end, totalDays };
    }
  }

  return null;
}

/**
 * 티켓의 시작 시각(showTime)에서 요일·회차 추정 힌트를 생성한다.
 */
export function inferShowTimeWeekdayHint(showTime?: string | null): string | null {
  const raw = (showTime ?? '').trim();
  if (!raw) return null;
  const m = /(\d{1,2}):(\d{2})/.exec(raw);
  if (!m) return null;
  const h = Number(m[1]);
  if (!Number.isFinite(h)) return null;
  if (h >= 12 && h <= 16) {
    return `${raw} 낮공 회차 — 주말(토·일)·공휴일 또는 수요일 마티네 공연 위주로 확인해 보세요.`;
  }
  if (h >= 18 && h <= 21) {
    return `${raw} 저녁공 회차 — 화~토 저녁 회차(월요일 휴관 다수) 중심으로 확인해 보세요.`;
  }
  return null;
}

/**
 * 날짜 미확정 티켓의 공연기간 전후(±3일)에 이미 확정된 나의 다른 관극 기록을 교차 탐색한다.
 */
export function findNearbyConfirmedReviews(
  target: TheaterReview,
  allReviews: TheaterReview[],
  range: ParsedPeriodRange | null,
): NearbyConfirmedShow[] {
  const targetSlot = extractHourBucket(target.showTime);

  const windowStart = range ? addDaysIso(range.startDate, -3) : null;
  const windowEnd = range ? addDaysIso(range.endDate, 3) : null;
  const fallbackYear =
    !range && /^\d{4}/.test(target.watchedDate)
      ? target.watchedDate.slice(0, 4)
      : !range && target.performancePeriod
        ? (/(20\d{2}|19\d{2})/.exec(target.performancePeriod)?.[1] ?? null)
        : null;

  const matched: NearbyConfirmedShow[] = [];
  for (const r of allReviews) {
    if (r.id === target.id) continue;
    if (r.dateUncertain || !isValidCalendarDate(r.watchedDate)) continue;

    if (windowStart && windowEnd) {
      if (r.watchedDate < windowStart || r.watchedDate > windowEnd) continue;
    } else if (fallbackYear) {
      if (!r.watchedDate.startsWith(`${fallbackYear}-`)) continue;
    } else {
      continue;
    }

    const isInsideRun = Boolean(range && r.watchedDate >= range.startDate && r.watchedDate <= range.endDate);
    const otherSlot = extractHourBucket(r.showTime);
    const isSameTimeSlot = Boolean(isInsideRun && targetSlot && otherSlot && targetSlot === otherSlot);

    matched.push({
      reviewId: r.id,
      title: r.title,
      watchedDate: r.watchedDate,
      showTime: r.showTime,
      venue: r.venue,
      isInsideRun,
      isSameTimeSlot,
    });
  }

  return matched
    .sort((a, b) => a.watchedDate.localeCompare(b.watchedDate))
    .slice(0, 20);
}

/**
 * 캐스팅 스케줄표·공연기간 확인용 안전 외부 검색 링크를 생성한다.
 */
export function buildExternalDateSearchLinks(
  review: Pick<TheaterReview, 'title' | 'venue' | 'watchedDate' | 'performancePeriod' | 'ticket'>,
): Array<{ label: string; url: string }> {
  const yearMatch =
    /(20\d{2}|19\d{2})/.exec(review.performancePeriod ?? '') ??
    /(20\d{2}|19\d{2})/.exec(review.watchedDate ?? '');
  const yearToken = yearMatch ? yearMatch[1] : '';
  const castToken = review.ticket?.cast?.[0] ?? '';

  const baseTerms = ['연극', review.title, review.venue, yearToken].filter(Boolean).join(' ');
  const castTerms = [review.title, yearToken, castToken, '캐스팅 일정'].filter(Boolean).join(' ');

  return [
    {
      label: '네이버 공연 · 기간 검색',
      url: `https://search.naver.com/search.naver?query=${encodeURIComponent(baseTerms)}`,
    },
    {
      label: 'PlayDB 검색',
      url: `https://search.naver.com/search.naver?query=${encodeURIComponent(`플레이DB ${review.title} ${yearToken}`.trim())}`,
    },
    {
      label: '캐스팅 스케줄표 검색',
      url: `https://www.google.com/search?q=${encodeURIComponent(castTerms)}`,
    },
  ];
}
