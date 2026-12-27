import type { TheaterReview } from '@/types/schema';
import { hasReviewBody, hasTicketData } from '@/types/reviewHelpers';
import { compactText } from '@/services/search/hybridSearch';
import {
  buildNormalizedVenueList,
  buildVenueComplexTree,
  normalizePlayTitleKey,
  pickRepresentativeTitle,
  type NormalizedVenueItem,
  type VenueComplexGroup,
} from './venueNormalizer';

export interface CountItem {
  label: string;
  count: number;
}

export type EntityCategory = 'troupe' | 'director' | 'actor' | 'other';

export interface EntityInsightItem {
  label: string;
  normalizedKey: string;
  count: number;
  category: EntityCategory;
}

export interface RewatchedPlayGroup {
  title: string;
  titleKey: string;
  /** 하위 호환용 별칭 (titleKey와 동일) */
  compactTitle: string;
  variantTitles: string[];
  count: number;
  latestDate: string;
  reviews: TheaterReview[];
}

export interface RecommendationBreakdown {
  recommended: number;
  mixed: number;
  not_recommended: number;
  unspecified: number;
  hiddenHashtags: number;
}

export interface WeekdayCountItem {
  dayIndex: number; // 0=월 .. 6=일
  label: string;
  count: number;
}

export interface TimeSlotCounts {
  matinee: number; // < 17:00
  evening: number; // >= 17:00
  other: number;
}

export interface ArchiveStats {
  totalReviews: number;
  reviewWithBodyCount: number;
  ticketOnlyCount: number;
  ticketAttachedCount: number;
  thisYearReviews: number;
  currentYear: string;
  uniqueTitles: number;
  rewatchedTitleCount: number;
  uniqueVenues: number;
  yearlyCounts: Array<{ year: string; count: number }>;
  monthlyCounts: Array<{ month: string; count: number }>;
  topVenues: CountItem[];
  normalizedVenues: NormalizedVenueItem[];
  venueTree: VenueComplexGroup[];
  topPeopleAndTroupes: CountItem[];
  frequentEntities: EntityInsightItem[];
  allThemes: CountItem[];
  recommendationBreakdown: RecommendationBreakdown;
  weekdayCounts: WeekdayCountItem[];
  timeSlotCounts: TimeSlotCounts;
  rewatchedPlays: RewatchedPlayGroup[];
}

export interface AutocompleteCatalog {
  titles: string[];
  venues: string[];
  selectionReasons: string[];
  themes: string[];
  hashtags: string[];
}

/**
 * 동일 작품(띄어쓰기·부제 구분자 변형 포함)의 과거 관람 기록 목록을 최신순으로 반환한다.
 */
export function getRewatchHistory(
  reviews: TheaterReview[],
  title: string,
  excludeReviewId?: string,
): TheaterReview[] {
  const target = normalizePlayTitleKey(title);
  if (!target) return [];
  return reviews
    .filter((r) => r.id !== excludeReviewId && normalizePlayTitleKey(r.title) === target)
    .sort((a, b) => b.watchedDate.localeCompare(a.watchedDate));
}

/**
 * 작품별 회차 맵(reviewId -> 1-based 회차, totalCount)을 계산한다.
 */
export function buildRewatchIndex(
  reviews: TheaterReview[],
): Map<string, { visitNumber: number; totalCount: number }> {
  const byTitle = new Map<string, TheaterReview[]>();
  for (const r of reviews) {
    const key = normalizePlayTitleKey(r.title);
    const list = byTitle.get(key) ?? [];
    list.push(r);
    byTitle.set(key, list);
  }

  const map = new Map<string, { visitNumber: number; totalCount: number }>();
  for (const list of byTitle.values()) {
    list.sort((a, b) => {
      const d = a.watchedDate.localeCompare(b.watchedDate);
      if (d !== 0) return d;
      return a.createdAt.localeCompare(b.createdAt);
    });
    const totalCount = list.length;
    list.forEach((review, idx) => {
      map.set(review.id, { visitNumber: idx + 1, totalCount });
    });
  }
  return map;
}

/**
 * 선택 이유 문자열에서 극단/연출/배우 등 주요 엔티티 토큰을 분리한다.
 */
export function splitSelectionReasonEntities(raw: string): string[] {
  return raw
    .split(/[,/·\n+]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2);
}

function classifyEntityCategory(label: string): EntityCategory {
  if (/(?:극단|극공작소|국립극단|서울시극단|컴퍼니|프로젝트|창작집단|공연배달서비스)/.test(label)) {
    return 'troupe';
  }
  if (/(?:연출|작가|극작)/.test(label)) {
    return 'director';
  }
  if (/(?:배우|출연)/.test(label)) {
    return 'actor';
  }
  return 'other';
}

const WEEKDAY_LABELS = ['월', '화', '수', '목', '금', '토', '일'] as const;

function getUtcWeekdayIndex(isoDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(dt.getTime())) return null;
  // JS getUTCDay(): 0=Sun..6=Sat -> 0=Mon..6=Sun
  return (dt.getUTCDay() + 6) % 7;
}

function classifyShowTimeSlot(showTime: string): keyof TimeSlotCounts {
  const match = /(\d{1,2}):\d{2}/.exec(showTime);
  if (!match) return 'other';
  const hour = Number(match[1]);
  if (!Number.isFinite(hour) || hour < 0 || hour > 24) return 'other';
  return hour < 17 ? 'matinee' : 'evening';
}

/**
 * 관극 아카이브 탭용 통계 및 드릴다운 집계 순수 함수
 */
export function computeArchiveStats(
  reviews: TheaterReview[],
  options: { selectedYear?: string | null; now?: Date } = {},
): ArchiveStats {
  const now = options.now ?? new Date();
  const currentYear = String(now.getFullYear());

  const yearMap = new Map<string, number>();
  const entityBuckets = new Map<string, { count: number; variants: Map<string, number> }>();
  const themeMap = new Map<string, number>();
  const titleGroups = new Map<string, TheaterReview[]>();

  const recommendationBreakdown: RecommendationBreakdown = {
    recommended: 0,
    mixed: 0,
    not_recommended: 0,
    unspecified: 0,
    hiddenHashtags: 0,
  };

  const weekdayBuckets = WEEKDAY_LABELS.map((label, dayIndex) => ({
    dayIndex,
    label,
    count: 0,
  }));
  const timeSlotCounts: TimeSlotCounts = { matinee: 0, evening: 0, other: 0 };

  let thisYearReviews = 0;
  let reviewWithBodyCount = 0;
  let ticketAttachedCount = 0;

  for (const review of reviews) {
    const yearMatch = /^(\d{4})-/.exec(review.watchedDate);
    if (yearMatch) {
      const year = yearMatch[1];
      yearMap.set(year, (yearMap.get(year) ?? 0) + 1);
      if (year === currentYear) thisYearReviews += 1;
    }
    if (hasReviewBody(review)) reviewWithBodyCount += 1;
    if (hasTicketData(review.ticket)) ticketAttachedCount += 1;

    // 추천 성향 & 비공개 태그 통계
    const status = review.recommendationStatus ?? 'unspecified';
    recommendationBreakdown[status] += 1;
    if (review.hideHashtagsOnCopy) {
      recommendationBreakdown.hiddenHashtags += 1;
    }

    // 요일 & 시간대 통계 (날짜 미확정 기록은 개막일 쏠림 방지를 위해 제외)
    if (!review.dateUncertain) {
      const wdIdx = getUtcWeekdayIndex(review.watchedDate);
      if (wdIdx !== null) {
        weekdayBuckets[wdIdx].count += 1;
      }
      const slot = classifyShowTimeSlot(review.showTime);
      timeSlotCounts[slot] += 1;
    }

    // 내부 테마 집계
    for (const rawTheme of review.internalThemes) {
      const theme = rawTheme.trim();
      if (!theme) continue;
      themeMap.set(theme, (themeMap.get(theme) ?? 0) + 1);
    }

    // 정제된 극단/창작진 집계 (24자 초과 문장형 메모 제외, 공백 차이 통합)
    for (const entity of splitSelectionReasonEntities(review.selectionReason)) {
      if (entity.length > 24) continue;
      const key = compactText(entity);
      if (!key) continue;
      const bucket = entityBuckets.get(key) ?? { count: 0, variants: new Map<string, number>() };
      bucket.count += 1;
      bucket.variants.set(entity, (bucket.variants.get(entity) ?? 0) + 1);
      entityBuckets.set(key, bucket);
    }

    // N차 작품 그룹핑 (부제/띄어쓰기 변형 통합)
    const titleKey = normalizePlayTitleKey(review.title);
    const group = titleGroups.get(titleKey) ?? [];
    group.push(review);
    titleGroups.set(titleKey, group);
  }

  const yearlyCounts = Array.from(yearMap.entries())
    .map(([year, count]) => ({ year, count }))
    .sort((a, b) => a.year.localeCompare(b.year));

  const monthBuckets = Array.from({ length: 12 }, (_, i) => ({
    month: `${i + 1}월`,
    count: 0,
  }));
  for (const review of reviews) {
    if (review.dateUncertain) continue;
    if (options.selectedYear && review.watchedDate.slice(0, 4) !== options.selectedYear) {
      continue;
    }
    const monthNum = Number(review.watchedDate.slice(5, 7));
    if (monthNum >= 1 && monthNum <= 12) {
      monthBuckets[monthNum - 1].count += 1;
    }
  }

  const normalizedVenues = buildNormalizedVenueList(reviews);
  const venueTree = buildVenueComplexTree(reviews);
  const topVenues: CountItem[] = normalizedVenues
    .slice(0, 10)
    .map(({ label, count }) => ({ label, count }));

  const frequentEntities: EntityInsightItem[] = Array.from(entityBuckets.entries())
    .map(([normalizedKey, bucket]) => {
      const sortedVariants = Array.from(bucket.variants.entries()).sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        const spA = (a[0].match(/\s/g) ?? []).length;
        const spB = (b[0].match(/\s/g) ?? []).length;
        if (spB !== spA) return spB - spA;
        return a[0].localeCompare(b[0], 'ko');
      });
      const label = sortedVariants[0]?.[0] ?? normalizedKey;
      return {
        label,
        normalizedKey,
        count: bucket.count,
        category: classifyEntityCategory(label),
      };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko'));

  const topPeopleAndTroupes: CountItem[] = frequentEntities
    .slice(0, 12)
    .map(({ label, count }) => ({ label, count }));

  const allThemes: CountItem[] = Array.from(themeMap.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko'));

  const rewatchedPlays: RewatchedPlayGroup[] = [];
  for (const [titleKey, list] of titleGroups.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => b.watchedDate.localeCompare(a.watchedDate));
    const repTitle = pickRepresentativeTitle(sorted.map((r) => r.title));
    const variantTitles = Array.from(new Set(sorted.map((r) => r.title.trim()).filter(Boolean)));
    rewatchedPlays.push({
      title: repTitle,
      titleKey,
      compactTitle: titleKey,
      variantTitles,
      count: sorted.length,
      latestDate: sorted[0].watchedDate,
      reviews: sorted,
    });
  }
  rewatchedPlays.sort(
    (a, b) => b.count - a.count || b.latestDate.localeCompare(a.latestDate),
  );

  return {
    totalReviews: reviews.length,
    reviewWithBodyCount,
    ticketOnlyCount: reviews.length - reviewWithBodyCount,
    ticketAttachedCount,
    thisYearReviews,
    currentYear,
    uniqueTitles: titleGroups.size,
    rewatchedTitleCount: rewatchedPlays.length,
    uniqueVenues: normalizedVenues.length,
    yearlyCounts,
    monthlyCounts: monthBuckets,
    topVenues,
    normalizedVenues,
    venueTree,
    topPeopleAndTroupes,
    frequentEntities,
    allThemes,
    recommendationBreakdown,
    weekdayCounts: weekdayBuckets,
    timeSlotCounts,
    rewatchedPlays,
  };
}

/**
 * 작성기 자동완성 및 추천 칩을 위한 빈도순 카탈로그 추출
 */
export function collectAutocompleteCatalog(reviews: TheaterReview[]): AutocompleteCatalog {
  const rankMap = (items: string[]): string[] => {
    const counts = new Map<string, number>();
    for (const item of items) {
      const cleaned = item.trim();
      if (!cleaned) continue;
      counts.set(cleaned, (counts.get(cleaned) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
      .map(([val]) => val);
  };

  return {
    titles: rankMap(reviews.map((r) => r.title)),
    venues: buildNormalizedVenueList(reviews).map((v) => v.label),
    selectionReasons: rankMap(reviews.flatMap((r) => splitSelectionReasonEntities(r.selectionReason))),
    themes: rankMap(reviews.flatMap((r) => r.internalThemes)),
    hashtags: rankMap(reviews.flatMap((r) => r.hashtags)),
  };
}
