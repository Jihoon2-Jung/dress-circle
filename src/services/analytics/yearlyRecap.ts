import type {
  ArchiveQaReviewContext,
  YearlyRecapAiResult,
  YearlyRecapHighlightInput,
} from '@/services/ai/dressCircleAiClient';
import { runHybridSearch } from '@/services/search/hybridSearch';
import { hasReviewBody } from '@/types/reviewHelpers';
import type { TheaterEmbeddingIndex, TheaterReview } from '@/types/schema';
import { computeArchiveStats, type CountItem, type EntityInsightItem } from './archiveCalculator';
import { computeTicketAnalytics } from './ticketAnalytics';

export interface YearlyRecapSummary {
  year: string;
  totalCount: number;
  reviewCount: number;
  ticketOnlyCount: number;
  uniqueTitles: number;
  uniqueVenues: number;
  rewatchedPlays: Array<{ title: string; count: number; reviewIds: string[] }>;
  busiestMonth: { month: string; count: number } | null;
  topVenues: CountItem[];
  topThemes: CountItem[];
  topEntities: EntityInsightItem[];
  recommendationBreakdown: {
    recommended: number;
    mixed: number;
    not_recommended: number;
    hiddenHashtags: number;
  };
  totalSpend: number;
  paidCount: number;
  freeCount: number;
  averagePaidPrice: number;
  featuredOneLiners: Array<{
    reviewId: string;
    title: string;
    watchedDate: string;
    venue: string;
    oneLiner: string;
  }>;
  aiHighlightsInput: YearlyRecapHighlightInput[];
}

function getReviewYear(review: TheaterReview): string | null {
  const m = /^(\d{4})-/.exec(review.watchedDate);
  return m ? m[1] : null;
}

/**
 * 선택한 연도의 0원 로컬 연간 관극 리캡 통계를 계산한다. (별점/점수 절대 미사용)
 */
export function computeYearlyRecap(reviews: TheaterReview[], year: string): YearlyRecapSummary {
  const scoped = reviews
    .filter((r) => getReviewYear(r) === year)
    .sort((a, b) => b.watchedDate.localeCompare(a.watchedDate));

  const archiveStats = computeArchiveStats(scoped, { selectedYear: year });
  const ticketStats = computeTicketAnalytics(scoped, { year });

  let busiestMonth: { month: string; count: number } | null = null;
  for (const m of archiveStats.monthlyCounts) {
    if (m.count > 0 && (!busiestMonth || m.count > busiestMonth.count)) {
      busiestMonth = { month: m.month, count: m.count };
    }
  }

  const featuredOneLiners = scoped
    .filter((r) => Boolean(r.oneLiner?.trim()))
    .slice(0, 8)
    .map((r) => ({
      reviewId: r.id,
      title: r.title,
      watchedDate: r.watchedDate,
      venue: r.venue,
      oneLiner: r.oneLiner!.trim(),
    }));

  const aiHighlightsInput: YearlyRecapHighlightInput[] = scoped.slice(0, 45).map((r) => {
    const excerptParts = [
      r.critique.directionAndScript.trim(),
      r.critique.acting.trim(),
      r.critique.stagecraft.trim(),
      r.recommendation?.trim() ?? '',
    ].filter(Boolean);
    return {
      id: r.id,
      title: r.title,
      watchedDate: r.watchedDate,
      venue: r.venue,
      oneLiner: r.oneLiner?.trim() || undefined,
      recommendationStatus: r.recommendationStatus ?? 'unspecified',
      internalThemes: r.internalThemes.slice(0, 6),
      excerpt: excerptParts.join(' / ').slice(0, 320) || undefined,
    };
  });

  return {
    year,
    totalCount: archiveStats.totalReviews,
    reviewCount: archiveStats.reviewWithBodyCount,
    ticketOnlyCount: archiveStats.ticketOnlyCount,
    uniqueTitles: archiveStats.uniqueTitles,
    uniqueVenues: archiveStats.uniqueVenues,
    rewatchedPlays: archiveStats.rewatchedPlays.slice(0, 6).map((g) => ({
      title: g.title,
      count: g.count,
      reviewIds: g.reviews.map((r) => r.id),
    })),
    busiestMonth,
    topVenues: archiveStats.normalizedVenues.slice(0, 5).map((v) => ({
      label: v.label,
      count: v.count,
    })),
    topThemes: archiveStats.allThemes.slice(0, 8),
    topEntities: archiveStats.frequentEntities.slice(0, 6),
    recommendationBreakdown: {
      recommended: archiveStats.recommendationBreakdown.recommended,
      mixed: archiveStats.recommendationBreakdown.mixed,
      not_recommended: archiveStats.recommendationBreakdown.not_recommended,
      hiddenHashtags: archiveStats.recommendationBreakdown.hiddenHashtags,
    },
    totalSpend: ticketStats.spend.totalSpend,
    paidCount: ticketStats.spend.paidCount,
    freeCount: ticketStats.spend.freeCount,
    averagePaidPrice: ticketStats.spend.averagePaidPrice,
    featuredOneLiners,
    aiHighlightsInput,
  };
}

/**
 * 연간 관극 리캡(0원 통계 + 선택적 Gemini AI 에세이)을 공유/메모장용 깔끔한 텍스트로 직렬화한다.
 */
export function formatYearlyRecapText(
  summary: YearlyRecapSummary,
  aiRecap?: YearlyRecapAiResult | null,
): string {
  const lines: string[] = [];
  lines.push(
    aiRecap?.headline
      ? `[${summary.year}년 관극 리캡] ${aiRecap.headline}`
      : `[${summary.year}년 관극 리캡]`,
  );
  lines.push(
    `총 ${summary.totalCount}편 (고유 작품 ${summary.uniqueTitles}편 · 방문 공연장 ${summary.uniqueVenues}곳)`,
  );
  if (summary.busiestMonth) {
    lines.push(`가장 자주 극장을 찾은 달: ${summary.busiestMonth.month} (${summary.busiestMonth.count}편)`);
  }
  if (summary.topVenues.length > 0) {
    lines.push(
      `단골 공연장: ${summary.topVenues
        .slice(0, 3)
        .map((v) => `${v.label}(${v.count}회)`)
        .join(', ')}`,
    );
  }
  if (summary.rewatchedPlays.length > 0) {
    lines.push(
      `N차 관람 작품: ${summary.rewatchedPlays
        .slice(0, 4)
        .map((p) => `${p.title}(${p.count}회)`)
        .join(', ')}`,
    );
  }
  if (summary.totalSpend > 0) {
    lines.push(
      `연간 티켓 실결제: ${summary.totalSpend.toLocaleString('ko-KR')}원 (유료 ${summary.paidCount}회 · 평균 ${summary.averagePaidPrice.toLocaleString('ko-KR')}원)`,
    );
  }

  if (aiRecap) {
    if (aiRecap.seasonKeywords.length > 0) {
      lines.push('');
      lines.push(`올해의 키워드: ${aiRecap.seasonKeywords.map((k) => `#${k}`).join(' ')}`);
    }
    if (aiRecap.tastePortrait) {
      lines.push('');
      lines.push(aiRecap.tastePortrait);
    }
    if (aiRecap.memorableMoments.length > 0) {
      lines.push('');
      lines.push('[기억에 남는 순간들]');
      for (const m of aiRecap.memorableMoments) {
        lines.push(`- ${m.title}: ${m.highlight}`);
      }
    }
    if (aiRecap.nextYearWish) {
      lines.push('');
      lines.push(aiRecap.nextYearWish);
    }
  } else if (summary.featuredOneLiners.length > 0) {
    lines.push('');
    lines.push('[올해의 한줄평]');
    for (const item of summary.featuredOneLiners.slice(0, 5)) {
      lines.push(`- ${item.title}: ${item.oneLiner}`);
    }
  }

  return lines.join('\n');
}

export interface RetrievedArchiveCandidate {
  review: TheaterReview;
  score: number;
  reasons: string[];
  snippet: string;
}

/**
 * Phase 2 B-3 클라이언트 로컬 RAG 후보 선별기:
 * 질문에서 연도/추천/아쉬움/N차 의도를 감지하고 하이브리드 검색(어휘 + bge-m3 임베딩)으로
 * Gemini Q&A에 전달할 상위 근거 기록(최대 15편)을 추려낸다.
 */
export function selectArchiveQaCandidates(
  reviews: TheaterReview[],
  question: string,
  options: {
    queryEmbedding?: number[] | null;
    embeddingIndex?: TheaterEmbeddingIndex | null;
    maxCandidates?: number;
    currentYear?: string;
  } = {},
): RetrievedArchiveCandidate[] {
  const maxCandidates = options.maxCandidates ?? 15;
  const currentYear = options.currentYear ?? String(new Date().getFullYear());
  const trimmedQ = question.trim();
  if (!trimmedQ || reviews.length === 0) return [];

  // 1. 질문 내 연도 힌트 추출 ('2025년', '올해', '작년')
  let yearFilter: string | null = null;
  const explicitYear = /(20\d{2})\s*년?/.exec(trimmedQ);
  if (explicitYear) {
    yearFilter = explicitYear[1];
  } else if (/올해|금년/.test(trimmedQ)) {
    yearFilter = currentYear;
  } else if (/작년|지난해/.test(trimmedQ)) {
    yearFilter = String(Number(currentYear) - 1);
  }

  let pool = reviews;
  if (yearFilter) {
    const inYear = reviews.filter((r) => r.watchedDate.startsWith(`${yearFilter}-`));
    if (inYear.length > 0) pool = inYear;
  }

  // 2. 의도별 우선 필터 보정 (추천/비추천/N차)
  const wantsNegative = /아쉬웠|비추천|별로|불호|실망|태그\s*비공개/.test(trimmedQ);
  const wantsRecommended = !wantsNegative && /추천|좋았던|인상적|베스트|최고/.test(trimmedQ);
  const wantsRewatch = /N차|n차|재관람|여러\s*번|두\s*번|다시\s*본/.test(trimmedQ);

  if (wantsRewatch) {
    const stats = computeArchiveStats(pool);
    const rewatchIds = new Set(stats.rewatchedPlays.flatMap((g) => g.reviews.map((r) => r.id)));
    const onlyRewatch = pool.filter((r) => rewatchIds.has(r.id));
    if (onlyRewatch.length > 0) pool = onlyRewatch;
  }

  // 3. 하이브리드 검색으로 1차 랭킹
  const hybridMatches = runHybridSearch(pool, trimmedQ, {
    queryEmbedding: options.queryEmbedding ?? null,
    embeddingIndex: options.embeddingIndex ?? null,
    minSemanticScore: 0.25,
  });

  const picked = new Map<string, RetrievedArchiveCandidate>();
  for (const m of hybridMatches) {
    let adjustedScore = m.score;
    if (wantsNegative && (m.review.recommendationStatus === 'not_recommended' || m.review.hideHashtagsOnCopy)) {
      adjustedScore += 0.35;
    }
    if (wantsRecommended && m.review.recommendationStatus === 'recommended') {
      adjustedScore += 0.2;
    }
    if (hasReviewBody(m.review)) {
      adjustedScore += 0.1;
    }
    picked.set(m.review.id, {
      review: m.review,
      score: adjustedScore,
      reasons: m.reasons,
      snippet: m.snippet?.text || m.review.oneLiner || m.review.critique.directionAndScript.slice(0, 120),
    });
  }

  // 4. 질문이 추상적(예: "올해 취향 정리해줘")이라 어휘 매칭이 적으면 의도 일치 + 최근 본문 후기로 안전 보강
  if (picked.size < Math.min(maxCandidates, pool.length)) {
    const sortedFallback = [...pool].sort((a, b) => {
      const aNeg = a.recommendationStatus === 'not_recommended' || a.hideHashtagsOnCopy ? 1 : 0;
      const bNeg = b.recommendationStatus === 'not_recommended' || b.hideHashtagsOnCopy ? 1 : 0;
      if (wantsNegative && aNeg !== bNeg) return bNeg - aNeg;

      const aRec = a.recommendationStatus === 'recommended' ? 1 : 0;
      const bRec = b.recommendationStatus === 'recommended' ? 1 : 0;
      if (wantsRecommended && aRec !== bRec) return bRec - aRec;

      const aBody = hasReviewBody(a) ? 1 : 0;
      const bBody = hasReviewBody(b) ? 1 : 0;
      if (aBody !== bBody) return bBody - aBody;

      return b.watchedDate.localeCompare(a.watchedDate);
    });

    for (const r of sortedFallback) {
      if (picked.size >= maxCandidates) break;
      if (picked.has(r.id)) continue;
      picked.set(r.id, {
        review: r,
        score: 0.15,
        reasons: yearFilter ? [`${yearFilter}년 기록`] : ['최근 관극 기록'],
        snippet: r.oneLiner || r.critique.directionAndScript.slice(0, 120) || r.venue,
      });
    }
  }

  return Array.from(picked.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, maxCandidates);
}

export function toArchiveQaContext(review: TheaterReview): ArchiveQaReviewContext {
  const critiqueSummary = [
    review.critique.directionAndScript.trim()
      ? `[연출·희곡] ${review.critique.directionAndScript.trim()}`
      : '',
    review.critique.acting.trim() ? `[배우·연기] ${review.critique.acting.trim()}` : '',
    review.critique.stagecraft.trim() ? `[무대·조명·음향] ${review.critique.stagecraft.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 880);

  return {
    id: review.id,
    title: review.title,
    watchedDate: review.watchedDate || (review.dateUncertain ? review.performancePeriod ?? '' : ''),
    venue: review.venue,
    selectionReason: review.selectionReason || undefined,
    oneLiner: review.oneLiner || undefined,
    critiqueSummary: critiqueSummary || undefined,
    recommendation: review.recommendation || undefined,
    recommendationStatus: review.recommendationStatus,
    internalThemes: review.internalThemes.slice(0, 10),
    seat: review.ticket?.seat,
    seatNote: review.ticket?.seatNote,
  };
}
