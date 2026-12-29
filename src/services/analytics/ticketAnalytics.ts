import { formatTicketPrice, hasReviewBody } from '@/types/reviewHelpers';
import type { TheaterReview } from '@/types/schema';
import { normalizeVenueKey } from './venueNormalizer';

export interface TicketGalleryItem {
  review: TheaterReview;
  coverPhotoId: string;
  ticketPhotoIds: string[];
  year: string | null;
  seatSummary: string;
  priceLabel: string | null;
  seatNote: string;
  hasReview: boolean;
}

export interface SeatLogEntry {
  reviewId: string;
  title: string;
  watchedDate: string;
  dateUncertain: boolean;
  venue: string;
  seat: string;
  seatGrade: string;
  seatNote: string;
  price: number | null;
  ticketPhotoId: string | null;
}

export interface VenueSeatGroup {
  venueKey: string;
  venueLabel: string;
  count: number;
  notedCount: number;
  entries: SeatLogEntry[];
}

export interface YearlySpendBucket {
  year: string;
  totalSpend: number;
  paidCount: number;
  freeCount: number;
  averagePaidPrice: number;
}

export interface SpendBreakdownItem {
  label: string;
  count: number;
  totalSpend: number;
  averagePrice: number;
}

export interface TicketSpendStats {
  totalSpend: number;
  pricedCount: number;
  paidCount: number;
  freeCount: number;
  averagePaidPrice: number;
  maxPriceReview: {
    reviewId: string;
    title: string;
    watchedDate: string;
    venue: string;
    price: number;
  } | null;
  yearlySpend: YearlySpendBucket[];
  byBookingChannel: SpendBreakdownItem[];
  bySeatGrade: SpendBreakdownItem[];
  byDiscountType: SpendBreakdownItem[];
}

export interface TicketAnalyticsSummary {
  totalTicketsWithPhoto: number;
  totalSeatsRecorded: number;
  totalSeatNotes: number;
  availableYears: string[];
  galleryItems: TicketGalleryItem[];
  venueSeatGroups: VenueSeatGroup[];
  spend: TicketSpendStats;
}

function extractYear(review: TheaterReview): string | null {
  const m = /^(\d{4})-/.exec(review.watchedDate);
  return m ? m[1] : null;
}

function sortByWatchedDateDesc(a: TheaterReview, b: TheaterReview): number {
  const aDate = a.watchedDate || '';
  const bDate = b.watchedDate || '';
  if (aDate && bDate) {
    const cmp = bDate.localeCompare(aDate);
    if (cmp !== 0) return cmp;
  } else if (aDate && !bDate) {
    return -1;
  } else if (!aDate && bDate) {
    return 1;
  }
  return b.createdAt.localeCompare(a.createdAt);
}

function buildBreakdown(
  map: Map<string, { count: number; totalSpend: number; pricedCount: number }>,
): SpendBreakdownItem[] {
  return Array.from(map.entries())
    .map(([label, b]) => ({
      label,
      count: b.count,
      totalSpend: b.totalSpend,
      averagePrice: b.pricedCount > 0 ? Math.round(b.totalSpend / b.pricedCount) : 0,
    }))
    .sort((a, b) => b.totalSpend - a.totalSpend || b.count - a.count || a.label.localeCompare(b.label, 'ko'));
}

/**
 * Phase 2 B-2: 티켓북 갤러리 · 극장별 좌석 시야 도감 · 연간 티켓 지출 집계 순수 함수
 */
export function computeTicketAnalytics(
  reviews: TheaterReview[],
  options: { year?: string | null } = {},
): TicketAnalyticsSummary {
  const yearSet = new Set<string>();
  for (const r of reviews) {
    const y = extractYear(r);
    if (y && r.ticket) yearSet.add(y);
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b.localeCompare(a));

  const yearFilter = options.year && options.year !== 'all' ? options.year : null;
  const scoped = yearFilter
    ? reviews.filter((r) => extractYear(r) === yearFilter)
    : reviews;

  const sortedScoped = [...scoped].sort(sortByWatchedDateDesc);

  const galleryItems: TicketGalleryItem[] = [];
  const venueSeatBuckets = new Map<
    string,
    { labelVariants: Map<string, number>; entries: SeatLogEntry[] }
  >();

  let totalSeatsRecorded = 0;
  let totalSeatNotes = 0;

  // 지출 통계 집계
  let totalSpend = 0;
  let pricedCount = 0;
  let paidCount = 0;
  let freeCount = 0;
  let maxPriceReview: TicketSpendStats['maxPriceReview'] = null;

  const yearlySpendMap = new Map<
    string,
    { totalSpend: number; paidCount: number; freeCount: number }
  >();
  const channelMap = new Map<string, { count: number; totalSpend: number; pricedCount: number }>();
  const gradeMap = new Map<string, { count: number; totalSpend: number; pricedCount: number }>();
  const discountMap = new Map<string, { count: number; totalSpend: number; pricedCount: number }>();

  for (const review of sortedScoped) {
    const t = review.ticket;
    if (!t) continue;

    const year = extractYear(review);
    const ticketPhotos = t.photoFileIds ?? [];
    const seatSummary = [t.seatGrade?.trim(), t.seat?.trim()].filter(Boolean).join(' · ');
    const seatNote = t.seatNote?.trim() ?? '';
    const priceLabel = formatTicketPrice(t.price);

    // 1. 티켓북 갤러리
    if (ticketPhotos.length > 0) {
      galleryItems.push({
        review,
        coverPhotoId: ticketPhotos[0],
        ticketPhotoIds: ticketPhotos,
        year,
        seatSummary,
        priceLabel,
        seatNote,
        hasReview: hasReviewBody(review),
      });
    }

    // 2. 극장별 좌석 시야 도감
    const hasSeatOrNote = Boolean(t.seat?.trim() || seatNote);
    if (hasSeatOrNote) {
      if (t.seat?.trim()) totalSeatsRecorded += 1;
      if (seatNote) totalSeatNotes += 1;

      const vKey = normalizeVenueKey(review.venue) || 'unknown';
      const bucket = venueSeatBuckets.get(vKey) ?? {
        labelVariants: new Map<string, number>(),
        entries: [],
      };
      const cleanVenue = review.venue.trim() || '공연장 미기재';
      bucket.labelVariants.set(cleanVenue, (bucket.labelVariants.get(cleanVenue) ?? 0) + 1);
      bucket.entries.push({
        reviewId: review.id,
        title: review.title,
        watchedDate: review.watchedDate,
        dateUncertain: Boolean(review.dateUncertain),
        venue: cleanVenue,
        seat: t.seat?.trim() ?? '',
        seatGrade: t.seatGrade?.trim() ?? '',
        seatNote,
        price: typeof t.price === 'number' && Number.isFinite(t.price) ? t.price : null,
        ticketPhotoId: ticketPhotos[0] ?? null,
      });
      venueSeatBuckets.set(vKey, bucket);
    }

    // 3. 티켓 지출 통계
    if (typeof t.price === 'number' && Number.isFinite(t.price) && t.price >= 0) {
      const price = Math.round(t.price);
      pricedCount += 1;
      totalSpend += price;
      if (price === 0) {
        freeCount += 1;
      } else {
        paidCount += 1;
        if (!maxPriceReview || price > maxPriceReview.price) {
          maxPriceReview = {
            reviewId: review.id,
            title: review.title,
            watchedDate: review.watchedDate,
            venue: review.venue,
            price,
          };
        }
      }

      const spendYearKey = year ?? '연도 미상';
      const yBucket = yearlySpendMap.get(spendYearKey) ?? {
        totalSpend: 0,
        paidCount: 0,
        freeCount: 0,
      };
      yBucket.totalSpend += price;
      if (price === 0) yBucket.freeCount += 1;
      else yBucket.paidCount += 1;
      yearlySpendMap.set(spendYearKey, yBucket);

      if (t.bookingChannel?.trim()) {
        const ch = t.bookingChannel.trim();
        const cur = channelMap.get(ch) ?? { count: 0, totalSpend: 0, pricedCount: 0 };
        cur.count += 1;
        cur.totalSpend += price;
        if (price > 0) cur.pricedCount += 1;
        channelMap.set(ch, cur);
      }

      if (t.seatGrade?.trim()) {
        const gr = t.seatGrade.trim();
        const cur = gradeMap.get(gr) ?? { count: 0, totalSpend: 0, pricedCount: 0 };
        cur.count += 1;
        cur.totalSpend += price;
        if (price > 0) cur.pricedCount += 1;
        gradeMap.set(gr, cur);
      }

      if (t.discountType?.trim()) {
        const dc = t.discountType.trim();
        const cur = discountMap.get(dc) ?? { count: 0, totalSpend: 0, pricedCount: 0 };
        cur.count += 1;
        cur.totalSpend += price;
        if (price > 0) cur.pricedCount += 1;
        discountMap.set(dc, cur);
      }
    }
  }

  const venueSeatGroups: VenueSeatGroup[] = Array.from(venueSeatBuckets.entries())
    .map(([venueKey, bucket]) => {
      let bestLabel = '공연장 미기재';
      let bestCount = -1;
      for (const [label, cnt] of bucket.labelVariants.entries()) {
        if (cnt > bestCount) {
          bestCount = cnt;
          bestLabel = label;
        }
      }
      const notedCount = bucket.entries.filter((e) => e.seatNote.length > 0).length;
      return {
        venueKey,
        venueLabel: bestLabel,
        count: bucket.entries.length,
        notedCount,
        entries: bucket.entries,
      };
    })
    .sort((a, b) => b.count - a.count || a.venueLabel.localeCompare(b.venueLabel, 'ko'));

  const yearlySpend: YearlySpendBucket[] = Array.from(yearlySpendMap.entries())
    .map(([year, b]) => ({
      year,
      totalSpend: b.totalSpend,
      paidCount: b.paidCount,
      freeCount: b.freeCount,
      averagePaidPrice: b.paidCount > 0 ? Math.round(b.totalSpend / b.paidCount) : 0,
    }))
    .sort((a, b) => {
      if (a.year === '연도 미상') return 1;
      if (b.year === '연도 미상') return -1;
      return a.year.localeCompare(b.year);
    });

  return {
    totalTicketsWithPhoto: galleryItems.length,
    totalSeatsRecorded,
    totalSeatNotes,
    availableYears,
    galleryItems,
    venueSeatGroups,
    spend: {
      totalSpend,
      pricedCount,
      paidCount,
      freeCount,
      averagePaidPrice: paidCount > 0 ? Math.round(totalSpend / paidCount) : 0,
      maxPriceReview,
      yearlySpend,
      byBookingChannel: buildBreakdown(channelMap).slice(0, 10),
      bySeatGrade: buildBreakdown(gradeMap).slice(0, 10),
      byDiscountType: buildBreakdown(discountMap).slice(0, 10),
    },
  };
}
