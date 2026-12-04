import type { TheaterReview } from '@/types/schema';
import { compactText } from '@/services/search/hybridSearch';

export interface CountItem {
  label: string;
  count: number;
}

export interface RewatchedPlayGroup {
  title: string;
  compactTitle: string;
  count: number;
  latestDate: string;
  reviews: TheaterReview[];
}

export interface ArchiveStats {
  totalReviews: number;
  thisYearReviews: number;
  currentYear: string;
  uniqueTitles: number;
  rewatchedTitleCount: number;
  uniqueVenues: number;
  uniquePeopleAndTroupes: number;
  yearlyCounts: Array<{ year: string; count: number }>;
  monthlyCounts: Array<{ month: string; count: number }>;
  topVenues: CountItem[];
  allVenues: CountItem[];
  topPeopleAndTroupes: CountItem[];
  allPeopleAndTroupes: CountItem[];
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
 * 동일 작품(공백/대소문자 무시)의 과거 관람 기록 목록을 최신순으로 반환한다.
 */
export function getRewatchHistory(
  reviews: TheaterReview[],
  title: string,
  excludeReviewId?: string,
): TheaterReview[] {
  const target = compactText(title);
  if (!target) return [];
  return reviews
    .filter((r) => r.id !== excludeReviewId && compactText(r.title) === target)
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
    const key = compactText(r.title);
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
  const venueMap = new Map<string, number>();
  const entityMap = new Map<string, number>();
  const titleGroups = new Map<string, TheaterReview[]>();

  let thisYearReviews = 0;

  for (const review of reviews) {
    const year = review.watchedDate.slice(0, 4);
    yearMap.set(year, (yearMap.get(year) ?? 0) + 1);
    if (year === currentYear) thisYearReviews += 1;

    const venue = review.venue.trim();
    if (venue) {
      venueMap.set(venue, (venueMap.get(venue) ?? 0) + 1);
    }

    for (const entity of splitSelectionReasonEntities(review.selectionReason)) {
      entityMap.set(entity, (entityMap.get(entity) ?? 0) + 1);
    }

    const titleKey = compactText(review.title);
    const group = titleGroups.get(titleKey) ?? [];
    group.push(review);
    titleGroups.set(titleKey, group);
  }

  const yearlyCounts = Array.from(yearMap.entries())
    .map(([year, count]) => ({ year, count }))
    .sort((a, b) => a.year.localeCompare(b.year));

  // 월별 집계 (특정 연도 선택 시 해당 연도, 아니면 전체 합산)
  const monthBuckets = Array.from({ length: 12 }, (_, i) => ({
    month: `${i + 1}월`,
    count: 0,
  }));
  for (const review of reviews) {
    if (options.selectedYear && review.watchedDate.slice(0, 4) !== options.selectedYear) {
      continue;
    }
    const monthNum = Number(review.watchedDate.slice(5, 7));
    if (monthNum >= 1 && monthNum <= 12) {
      monthBuckets[monthNum - 1].count += 1;
    }
  }

  const allVenues: CountItem[] = Array.from(venueMap.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko'));

  const topVenues: CountItem[] = allVenues.slice(0, 10);

  const allPeopleAndTroupes: CountItem[] = Array.from(entityMap.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko'));

  const topPeopleAndTroupes: CountItem[] = allPeopleAndTroupes.slice(0, 12);

  const rewatchedPlays: RewatchedPlayGroup[] = [];
  for (const [compactTitle, list] of titleGroups.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => b.watchedDate.localeCompare(a.watchedDate));
    rewatchedPlays.push({
      title: sorted[0].title,
      compactTitle,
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
    thisYearReviews,
    currentYear,
    uniqueTitles: titleGroups.size,
    rewatchedTitleCount: rewatchedPlays.length,
    uniqueVenues: venueMap.size,
    uniquePeopleAndTroupes: entityMap.size,
    yearlyCounts,
    monthlyCounts: monthBuckets,
    topVenues,
    allVenues,
    topPeopleAndTroupes,
    allPeopleAndTroupes,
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
    venues: rankMap(reviews.map((r) => r.venue)),
    selectionReasons: rankMap(reviews.flatMap((r) => splitSelectionReasonEntities(r.selectionReason))),
    themes: rankMap(reviews.flatMap((r) => r.internalThemes)),
    hashtags: rankMap(reviews.flatMap((r) => r.hashtags)),
  };
}
