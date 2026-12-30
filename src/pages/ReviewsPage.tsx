import {
  CalendarClock,
  Camera,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  FileClock,
  FileText,
  Filter,
  ImagePlus,
  LayoutGrid,
  LayoutList,
  PenSquare,
  RotateCcw,
  ScanLine,
  SlidersHorizontal,
  Ticket,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { HybridSearchBar } from '@/components/reviews/HybridSearchBar';
import { ReviewCard, ReviewGridTile } from '@/components/reviews/ReviewCard';
import { ReviewDetailSheet } from '@/components/reviews/ReviewDetailSheet';
import { TicketScanModal } from '@/components/ticket/TicketScanModal';
import {
  buildRewatchIndex,
  splitSelectionReasonEntities,
} from '@/services/analytics/archiveCalculator';
import {
  buildNormalizedVenueList,
  matchesVenueFilter,
  normalizePlayTitleKey,
} from '@/services/analytics/venueNormalizer';
import { pickImageFilesFromBrowser } from '@/services/media/photoPicker';
import {
  fetchEmbeddings,
  resolveEffectiveWorkerUrl,
} from '@/services/search/embeddingClient';
import {
  compactText,
  isChoseongOnlyToken,
  runHybridSearch,
  type HybridSearchMatch,
} from '@/services/search/hybridSearch';
import {
  useTheaterStore,
  type RecommendationFilter,
  type RecordTypeFilter,
  type ReviewSortOrder,
} from '@/store/useTheaterStore';
import { getAllReviewPhotoFileIds, hasReviewBody } from '@/types/reviewHelpers';
import type { TheaterReview } from '@/types/schema';

const REVIEW_PAGE_SIZE = 40;
const VIEW_MODE_STORAGE_KEY = 'dress-circle:reviews-view-mode';
type ReviewsViewMode = 'list' | 'grid';

function loadSavedViewMode(): ReviewsViewMode {
  if (typeof window === 'undefined') return 'list';
  try {
    return window.localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'grid' ? 'grid' : 'list';
  } catch {
    return 'list';
  }
}

export function ReviewsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const db = useTheaterStore((s) => s.db);
  const embeddingIndex = useTheaterStore((s) => s.embeddingIndex);
  const maskPersonalCode = useTheaterStore((s) => s.maskPersonalCode);
  const searchFilter = useTheaterStore((s) => s.searchFilter);
  const setSearchFilter = useTheaterStore((s) => s.setSearchFilter);
  const resetSearchFilter = useTheaterStore((s) => s.resetSearchFilter);
  const deleteReview = useTheaterStore((s) => s.deleteReview);
  const attachPhotosToReview = useTheaterStore((s) => s.attachPhotosToReview);
  const attachTicketPhotosToReview = useTheaterStore((s) => s.attachTicketPhotosToReview);
  const reorderReviewPhotos = useTheaterStore((s) => s.reorderReviewPhotos);
  const showToast = useTheaterStore((s) => s.showToast);

  const reviews = db?.reviews ?? [];
  const cloudDrafts = useMemo(() => {
    const list = db?.drafts ?? [];
    return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [db?.drafts]);
  const workerUrl = resolveEffectiveWorkerUrl(db?.metadata.embeddingWorkerUrl) ?? '';
  const hasEmbeddings = Object.keys(embeddingIndex.records).length > 0;
  const semanticConfigured = Boolean(workerUrl && hasEmbeddings);

  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(
    () => searchParams.get('review'),
  );
  const [deleteTarget, setDeleteTarget] = useState<TheaterReview | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [draftBannerExpanded, setDraftBannerExpanded] = useState(false);
  const [waitingInboxExpanded, setWaitingInboxExpanded] = useState(false);
  const [ticketScanOpen, setTicketScanOpen] = useState(() => searchParams.get('scan') === '1');
  const [scanTargetReview, setScanTargetReview] = useState<TheaterReview | null>(null);
  const [photoNoticeDismissed, setPhotoNoticeDismissed] = useState(false);
  const [uploadingPhotoReviewId, setUploadingPhotoReviewId] = useState<string | null>(null);
  const [uploadingTicketPhotoReviewId, setUploadingTicketPhotoReviewId] = useState<string | null>(
    null,
  );
  const [visibleCount, setVisibleCount] = useState(REVIEW_PAGE_SIZE);
  const [viewMode, setViewMode] = useState<ReviewsViewMode>(loadSavedViewMode);

  const handleChangeViewMode = (mode: ReviewsViewMode) => {
    setViewMode(mode);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
      } catch {
        // private mode ignore
      }
    }
  };

  useEffect(() => {
    setVisibleCount(REVIEW_PAGE_SIZE);
  }, [searchFilter]);

  const homeRefreshNonce = (location.state as { homeRefreshNonce?: number } | null)
    ?.homeRefreshNonce;
  useEffect(() => {
    if (!homeRefreshNonce) return;
    setSelectedReviewId(null);
    setDeleteTarget(null);
    setFiltersExpanded(false);
    setDraftBannerExpanded(false);
    setWaitingInboxExpanded(false);
    setTicketScanOpen(false);
    setScanTargetReview(null);
    setVisibleCount(REVIEW_PAGE_SIZE);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    }
  }, [homeRefreshNonce]);

  const urlReviewParam = searchParams.get('review');
  useEffect(() => {
    if (urlReviewParam) {
      setSelectedReviewId(urlReviewParam);
    }
  }, [urlReviewParam]);

  const urlScanParam = searchParams.get('scan');
  useEffect(() => {
    if (urlScanParam === '1') {
      setScanTargetReview(null);
      setTicketScanOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('scan');
      setSearchParams(next, { replace: true });
    }
  }, [urlScanParam, searchParams, setSearchParams]);

  const handleCloseDetail = () => {
    setSelectedReviewId(null);
    if (searchParams.has('review')) {
      const next = new URLSearchParams(searchParams);
      next.delete('review');
      setSearchParams(next, { replace: true });
    }
  };

  // 맥락 검색 쿼리 임베딩 상태
  const [semanticState, setSemanticState] = useState<{
    query: string;
    vector: number[] | null;
    loading: boolean;
    error: string | null;
  }>({
    query: '',
    vector: null,
    loading: false,
    error: null,
  });
  const abortRef = useRef<AbortController | null>(null);

  const triggerSemanticFetch = useCallback(
    async (targetQuery: string) => {
      const trimmed = targetQuery.trim();
      const compact = compactText(trimmed);
      if (!semanticConfigured || trimmed.length < 2 || isChoseongOnlyToken(compact)) {
        setSemanticState({ query: '', vector: null, loading: false, error: null });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setSemanticState({ query: '', vector: null, loading: false, error: '오프라인 상태' });
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setSemanticState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const res = await fetchEmbeddings(workerUrl, [trimmed], {
          signal: controller.signal,
        });
        setSemanticState({
          query: trimmed,
          vector: res.embeddings[0] ?? null,
          loading: false,
          error: null,
        });
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setSemanticState({
          query: '',
          vector: null,
          loading: false,
          error: err instanceof Error ? err.message : '요청 실패',
        });
      }
    },
    [semanticConfigured, workerUrl],
  );

  // 2글자 이상 일반 단어/문장 입력 시 350ms 디바운스 자동 맥락 검색 (순수 초성은 로컬 0ms 처리)
  useEffect(() => {
    const trimmed = searchFilter.query.trim();
    const compact = compactText(trimmed);
    if (!semanticConfigured || trimmed.length < 2 || isChoseongOnlyToken(compact)) {
      abortRef.current?.abort();
      setSemanticState({ query: '', vector: null, loading: false, error: null });
      return;
    }
    const timer = window.setTimeout(() => {
      void triggerSemanticFetch(trimmed);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchFilter.query, semanticConfigured, triggerSemanticFetch]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const rewatchMap = useMemo(() => buildRewatchIndex(reviews), [reviews]);

  const recordCounts = useMemo(() => {
    let withReview = 0;
    for (const r of reviews) {
      if (hasReviewBody(r)) withReview += 1;
    }
    return {
      total: reviews.length,
      withReview,
      ticketOnly: reviews.length - withReview,
    };
  }, [reviews]);

  const waitingTickets = useMemo(() => {
    return reviews
      .filter((r) => !hasReviewBody(r))
      .sort((a, b) => {
        const d = (b.watchedDate || '').localeCompare(a.watchedDate || '');
        if (d !== 0) return d;
        return b.createdAt.localeCompare(a.createdAt);
      });
  }, [reviews]);

  const missingPhotoCount = useMemo(
    () => reviews.filter((r) => getAllReviewPhotoFileIds(r).length === 0).length,
    [reviews],
  );

  const dateUncertainCount = useMemo(
    () => reviews.filter((r) => Boolean(r.dateUncertain)).length,
    [reviews],
  );

  const filterOptions = useMemo(() => {
    const yearCounts: Record<string, number> = {};
    for (const r of reviews) {
      const y = r.watchedDate.slice(0, 4);
      if (/^\d{4}$/.test(y)) {
        yearCounts[y] = (yearCounts[y] ?? 0) + 1;
      }
    }
    const years = Object.keys(yearCounts).sort((a, b) => b.localeCompare(a));
    const venues = buildNormalizedVenueList(reviews).map((v) => v.label);
    const entityCounts = new Map<string, { label: string; count: number }>();
    for (const r of reviews) {
      for (const e of splitSelectionReasonEntities(r.selectionReason)) {
        const k = compactText(e);
        if (!k) continue;
        const cur = entityCounts.get(k);
        if (cur) {
          cur.count += 1;
        } else {
          entityCounts.set(k, { label: e, count: 1 });
        }
      }
    }
    const entities = Array.from(entityCounts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko'))
      .map((item) => item.label);

    return { years, yearCounts, venues, entities };
  }, [reviews]);

  const hasActiveFilters =
    searchFilter.year !== 'all' ||
    searchFilter.month !== 'all' ||
    searchFilter.venue !== 'all' ||
    searchFilter.entity !== 'all' ||
    searchFilter.theme !== 'all' ||
    searchFilter.recommendation !== 'all' ||
    searchFilter.recordType !== 'all' ||
    searchFilter.rewatchOnly ||
    searchFilter.missingPhotosOnly ||
    searchFilter.dateUncertainOnly ||
    Boolean(searchFilter.titleGroupKey);

  const filteredMatches = useMemo((): HybridSearchMatch[] => {
    const preFiltered = reviews.filter((r) => {
      if (searchFilter.recordType === 'with_review' && !hasReviewBody(r)) {
        return false;
      }
      if (searchFilter.recordType === 'ticket_only' && hasReviewBody(r)) {
        return false;
      }
      if (
        searchFilter.titleGroupKey &&
        normalizePlayTitleKey(r.title) !== searchFilter.titleGroupKey
      ) {
        return false;
      }
      if (searchFilter.year !== 'all' && r.watchedDate.slice(0, 4) !== searchFilter.year) {
        return false;
      }
      if (searchFilter.month !== 'all') {
        if (r.dateUncertain || r.watchedDate.slice(5, 7) !== searchFilter.month) {
          return false;
        }
      }
      if (!matchesVenueFilter(r.venue, searchFilter.venue)) {
        return false;
      }
      if (searchFilter.entity !== 'all') {
        const target = compactText(searchFilter.entity);
        if (!compactText(r.selectionReason).includes(target)) {
          return false;
        }
      }
      if (searchFilter.theme !== 'all') {
        const targetTheme = compactText(searchFilter.theme);
        if (!r.internalThemes.some((th) => compactText(th) === targetTheme)) {
          return false;
        }
      }
      if (searchFilter.recommendation === 'recommended' && r.recommendationStatus !== 'recommended') {
        return false;
      }
      if (searchFilter.recommendation === 'mixed' && r.recommendationStatus !== 'mixed') {
        return false;
      }
      if (searchFilter.recommendation === 'hidden_tags' && !r.hideHashtagsOnCopy) {
        return false;
      }
      if (
        searchFilter.recommendation === 'not_recommended' &&
        r.recommendationStatus !== 'not_recommended'
      ) {
        return false;
      }
      if (searchFilter.rewatchOnly) {
        const info = rewatchMap.get(r.id);
        if (!info || info.totalCount < 2) return false;
      }
      if (searchFilter.missingPhotosOnly && getAllReviewPhotoFileIds(r).length > 0) {
        return false;
      }
      if (searchFilter.dateUncertainOnly && !r.dateUncertain) {
        return false;
      }
      return true;
    });

    const trimmedQuery = searchFilter.query.trim();
    const activeVector =
      semanticState.vector && semanticState.query === trimmedQuery ? semanticState.vector : null;

    const results = runHybridSearch(preFiltered, trimmedQuery, {
      queryEmbedding: activeVector,
      embeddingIndex: activeVector ? embeddingIndex : null,
    });

    const effectiveSort: ReviewSortOrder =
      trimmedQuery.length > 0 && searchFilter.sortBy === 'date_desc'
        ? 'relevance'
        : searchFilter.sortBy;

    if (effectiveSort === 'relevance' && trimmedQuery.length > 0) {
      return results;
    }

    const sorted = [...results];
    sorted.sort((a, b) => {
      if (effectiveSort === 'date_asc') {
        const aKey = a.review.watchedDate || '9999-99-99';
        const bKey = b.review.watchedDate || '9999-99-99';
        const ascCmp = aKey.localeCompare(bKey);
        if (ascCmp !== 0) return ascCmp;
        return a.review.title.localeCompare(b.review.title, 'ko');
      }
      if (effectiveSort === 'title_asc') {
        return a.review.title.localeCompare(b.review.title, 'ko');
      }
      const dateCmp = b.review.watchedDate.localeCompare(a.review.watchedDate);
      if (dateCmp !== 0) return dateCmp;
      return b.review.createdAt.localeCompare(a.review.createdAt);
    });
    return sorted;
  }, [reviews, searchFilter, rewatchMap, semanticState, embeddingIndex]);

  const selectedReview = useMemo(
    () => reviews.find((r) => r.id === selectedReviewId) ?? null,
    [reviews, selectedReviewId],
  );

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteReview(deleteTarget.id);
      if (selectedReviewId === deleteTarget.id) {
        setSelectedReviewId(null);
      }
      showToast(`‘${deleteTarget.title}’ 기록을 삭제했습니다.`, 'info');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleQuickAddPhotos = async (review: TheaterReview) => {
    if (uploadingPhotoReviewId) return;
    const files = await pickImageFilesFromBrowser(true);
    if (files.length === 0) return;

    setUploadingPhotoReviewId(review.id);
    try {
      const res = await attachPhotosToReview(review.id, files);
      const failNote = res.failedCount > 0 ? ` (${res.failedCount}장 실패)` : '';
      showToast(
        `‘${review.title}’에 사진 ${res.addedCount}장을 추가했습니다.${failNote}`,
        res.failedCount > 0 ? 'warn' : 'ok',
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '사진 업로드 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setUploadingPhotoReviewId(null);
    }
  };

  const handleQuickAddTicketPhotos = async (review: TheaterReview) => {
    if (uploadingTicketPhotoReviewId) return;
    const files = await pickImageFilesFromBrowser(true);
    if (files.length === 0) return;

    setUploadingTicketPhotoReviewId(review.id);
    try {
      const res = await attachTicketPhotosToReview(review.id, files);
      const failNote = res.failedCount > 0 ? ` (${res.failedCount}장 실패)` : '';
      showToast(
        `‘${review.title}’에 티켓 사진 ${res.addedCount}장을 등록했습니다.${failNote}`,
        res.failedCount > 0 ? 'warn' : 'ok',
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '티켓 사진 업로드 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setUploadingTicketPhotoReviewId(null);
    }
  };

  const handleReorderPhotos = async (review: TheaterReview, nextPhotoFileIds: string[]) => {
    try {
      await reorderReviewPhotos(review.id, nextPhotoFileIds);
      showToast('관극 사진 순서를 저장했습니다.', 'ok');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '사진 순서 저장 중 오류가 발생했습니다.',
        'danger',
      );
      throw err;
    }
  };

  return (
    <div className="space-y-4">
      {/* 상단 고정 하이브리드 검색바 */}
      <section className="space-y-3">
        <HybridSearchBar
          query={searchFilter.query}
          onQueryChange={(val) => setSearchFilter({ query: val })}
          onTriggerSemantic={() => void triggerSemanticFetch(searchFilter.query)}
          semanticConfigured={semanticConfigured}
          semanticLoading={semanticState.loading}
          semanticActive={
            Boolean(semanticState.vector) && semanticState.query === searchFilter.query.trim()
          }
          semanticError={semanticState.error}
        />

        {/* 연도 빠른 칩(최대 2년 + 이전 연도 선택) + 상세 필터 토글 */}
        {(() => {
          const compactYears = filterOptions.years.length > 4;
          const quickYears = compactYears ? filterOptions.years.slice(0, 2) : filterOptions.years;
          const olderYears = compactYears ? filterOptions.years.slice(2) : [];
          const selectedOlderYear = olderYears.includes(searchFilter.year)
            ? searchFilter.year
            : '';

          return (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSearchFilter({ year: 'all' })}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition-colors ${
                    searchFilter.year === 'all'
                      ? 'bg-velvet text-white'
                      : 'border border-subtle bg-surface text-secondary hover:text-primary'
                  }`}
                >
                  전체
                </button>
                {quickYears.map((year) => (
                  <button
                    key={year}
                    type="button"
                    onClick={() => setSearchFilter({ year })}
                    className={`rounded-full px-2.5 py-1 text-xs font-bold tabular-nums transition-colors sm:px-3 ${
                      searchFilter.year === year
                        ? 'bg-velvet text-white'
                        : 'border border-subtle bg-surface text-secondary hover:text-primary'
                    }`}
                  >
                    {year}
                  </button>
                ))}
                {olderYears.length > 0 && (
                  <div className="relative inline-flex max-w-full items-center">
                    <select
                      aria-label="이전 연도 선택"
                      value={selectedOlderYear}
                      onChange={(e) => setSearchFilter({ year: e.target.value || 'all' })}
                      className={`max-w-full cursor-pointer appearance-none rounded-full border py-1 pl-2.5 pr-6 text-xs font-bold tabular-nums transition-colors focus:border-velvet focus:outline-none sm:pl-3 sm:pr-7 ${
                        selectedOlderYear
                          ? 'border-velvet bg-velvet text-white'
                          : 'border-subtle bg-surface text-secondary hover:text-primary'
                      }`}
                    >
                      <option value="" className="bg-surface text-primary">
                        이전 연도
                      </option>
                      {olderYears.map((year) => (
                        <option key={year} value={year} className="bg-surface text-primary">
                          {year}년 ({filterOptions.yearCounts[year] ?? 0}편)
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      aria-hidden="true"
                      className={`pointer-events-none absolute right-2 h-3.5 w-3.5 ${
                        selectedOlderYear ? 'text-white' : 'text-secondary'
                      }`}
                    />
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {(hasActiveFilters || searchFilter.query) && (
                  <button
                    type="button"
                    onClick={resetSearchFilter}
                    className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-2.5 py-1.5 text-xs font-semibold text-secondary hover:text-primary"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    초기화
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setFiltersExpanded((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${
                    filtersExpanded || hasActiveFilters
                      ? 'border-velvet/40 bg-velvet/10 text-velvet'
                      : 'border-subtle bg-surface text-secondary hover:text-primary'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  필터 · 정렬
                </button>
              </div>
            </div>
          );
        })()}

        {/* 기록 유형 3분할 칩 (티켓 기록 존재 시 컴팩트 1줄 노출) */}
        {(recordCounts.ticketOnly > 0 || searchFilter.recordType !== 'all') && (
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="기록 유형 필터"
              className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-subtle bg-surface p-1 shadow-card"
            >
              {(
                [
                  ['all', `전체 ${recordCounts.total}`],
                  ['with_review', `후기만 ${recordCounts.withReview}`],
                  ['ticket_only', `티켓 기록 ${recordCounts.ticketOnly}`],
                ] as Array<[RecordTypeFilter, string]>
              ).map(([val, label]) => {
                const active = searchFilter.recordType === val;
                return (
                  <button
                    key={val}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSearchFilter({ recordType: val })}
                    className={`inline-flex items-center gap-1 rounded-xl px-3 py-1 text-xs font-bold tabular-nums transition-colors ${
                      active
                        ? 'bg-velvet text-white'
                        : 'text-secondary hover:bg-elevated hover:text-primary'
                    }`}
                  >
                    {val === 'ticket_only' && <Ticket className="h-3 w-3" />}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 활성 필터 요약 칩 (패널이 접혀 있어도 적용 중인 필터를 한눈에 확인·해제) */}
        {(searchFilter.recordType !== 'all' ||
          searchFilter.month !== 'all' ||
          searchFilter.titleGroupKey ||
          searchFilter.venue !== 'all' ||
          searchFilter.entity !== 'all' ||
          searchFilter.theme !== 'all' ||
          searchFilter.recommendation !== 'all' ||
          searchFilter.rewatchOnly ||
          searchFilter.missingPhotosOnly ||
          searchFilter.dateUncertainOnly ||
          searchFilter.sortBy !== 'date_desc') && (
          <div className="flex flex-wrap items-center gap-1.5">
            {searchFilter.recordType !== 'all' && (
              <button
                type="button"
                onClick={() => setSearchFilter({ recordType: 'all' })}
                className="inline-flex items-center gap-1 rounded-full border border-spotlight/40 bg-spotlight/15 px-3 py-1 text-xs font-bold text-spotlight hover:bg-spotlight/25"
              >
                <Ticket className="h-3.5 w-3.5" />
                <span>
                  유형: {searchFilter.recordType === 'with_review' ? '후기만' : '티켓 기록만'}
                </span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {searchFilter.month !== 'all' && (
              <button
                type="button"
                onClick={() => setSearchFilter({ month: 'all' })}
                className="inline-flex items-center gap-1 rounded-full border border-spotlight/40 bg-spotlight/15 px-3 py-1 text-xs font-bold text-spotlight hover:bg-spotlight/25"
              >
                <span>월: {Number(searchFilter.month)}월</span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {searchFilter.titleGroupKey && (
              <button
                type="button"
                onClick={() => setSearchFilter({ titleGroupKey: null, titleGroupLabel: null })}
                className="inline-flex items-center gap-1 rounded-full border border-spotlight/40 bg-spotlight/15 px-3 py-1 text-xs font-bold text-spotlight hover:bg-spotlight/25"
              >
                <span>작품: {searchFilter.titleGroupLabel ?? searchFilter.titleGroupKey}</span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {searchFilter.venue !== 'all' && (
              <button
                type="button"
                onClick={() => setSearchFilter({ venue: 'all', venueLabel: null })}
                className="inline-flex items-center gap-1 rounded-full border border-velvet/35 bg-velvet/10 px-3 py-1 text-xs font-bold text-velvet hover:bg-velvet/20"
              >
                <span>공연장: {searchFilter.venueLabel ?? searchFilter.venue}</span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {searchFilter.entity !== 'all' && (
              <button
                type="button"
                onClick={() => setSearchFilter({ entity: 'all' })}
                className="inline-flex items-center gap-1 rounded-full border border-velvet/35 bg-velvet/10 px-3 py-1 text-xs font-bold text-velvet hover:bg-velvet/20"
              >
                <span>인물·극단: {searchFilter.entity}</span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {searchFilter.theme !== 'all' && (
              <button
                type="button"
                onClick={() => setSearchFilter({ theme: 'all' })}
                className="inline-flex items-center gap-1 rounded-full border border-velvet/35 bg-velvet/10 px-3 py-1 text-xs font-bold text-velvet hover:bg-velvet/20"
              >
                <span>테마: {searchFilter.theme}</span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {searchFilter.recommendation !== 'all' && (
              <button
                type="button"
                onClick={() => setSearchFilter({ recommendation: 'all' })}
                className="inline-flex items-center gap-1 rounded-full border border-velvet/35 bg-velvet/10 px-3 py-1 text-xs font-bold text-velvet hover:bg-velvet/20"
              >
                <span>
                  상태:{' '}
                  {
                    {
                      recommended: '추천',
                      mixed: '호불호·조건부',
                      hidden_tags: '태그 비공개',
                      not_recommended: '비추천·아쉬움',
                    }[searchFilter.recommendation]
                  }
                </span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {searchFilter.rewatchOnly && (
              <button
                type="button"
                onClick={() => setSearchFilter({ rewatchOnly: false })}
                className="inline-flex items-center gap-1 rounded-full border border-spotlight/40 bg-spotlight/15 px-3 py-1 text-xs font-bold text-spotlight hover:bg-spotlight/25"
              >
                <span>N차(2회 이상)만</span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {searchFilter.missingPhotosOnly && (
              <button
                type="button"
                onClick={() => setSearchFilter({ missingPhotosOnly: false })}
                className="inline-flex items-center gap-1 rounded-full border border-status-warn/40 bg-status-warn/15 px-3 py-1 text-xs font-bold text-status-warn hover:bg-status-warn/25"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>사진 없는 후기만 ({missingPhotoCount})</span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {searchFilter.dateUncertainOnly && (
              <button
                type="button"
                onClick={() => setSearchFilter({ dateUncertainOnly: false })}
                className="inline-flex items-center gap-1 rounded-full border border-status-warn/40 bg-status-warn/15 px-3 py-1 text-xs font-bold text-status-warn hover:bg-status-warn/25"
              >
                <CalendarClock className="h-3.5 w-3.5" />
                <span>날짜 미확정만 ({dateUncertainCount})</span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {searchFilter.sortBy !== 'date_desc' && (
              <button
                type="button"
                onClick={() => setSearchFilter({ sortBy: 'date_desc' })}
                className="inline-flex items-center gap-1 rounded-full border border-subtle bg-elevated px-3 py-1 text-xs font-bold text-primary hover:bg-canvas"
              >
                <span>
                  정렬:{' '}
                  {
                    {
                      relevance: '관련도순',
                      date_asc: '오래된 관극일순',
                      title_asc: '작품명 가나다순',
                    }[searchFilter.sortBy]
                  }
                </span>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {/* 상세 필터 바 (사용자가 '필터 · 정렬' 토글로 직접 열기/접기) */}
        {filtersExpanded && (
          <div className="grid grid-cols-1 gap-2.5 overflow-hidden rounded-2xl border border-subtle bg-surface p-3.5 shadow-card sm:grid-cols-2 lg:grid-cols-3">
            <select
              aria-label="기록 유형 필터 선택"
              value={searchFilter.recordType}
              onChange={(e) => setSearchFilter({ recordType: e.target.value as RecordTypeFilter })}
              className="w-full min-w-0 max-w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base font-medium text-primary focus:border-velvet focus:outline-none sm:text-xs"
            >
              <option value="all">모든 기록 유형</option>
              <option value="with_review">후기 작성본만</option>
              <option value="ticket_only">티켓 기록(후기 없음)만</option>
            </select>

            <select
              aria-label="공연장 필터"
              value={searchFilter.venue}
              onChange={(e) => setSearchFilter({ venue: e.target.value, venueLabel: null })}
              className="w-full min-w-0 max-w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base font-medium text-primary focus:border-velvet focus:outline-none sm:text-xs"
            >
              <option value="all">모든 공연장</option>
              {searchFilter.venue.startsWith('complex:') && (
                <option value={searchFilter.venue}>
                  {searchFilter.venueLabel ?? searchFilter.venue}
                </option>
              )}
              {filterOptions.venues.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>

            <select
              aria-label="극단·인물 필터"
              value={searchFilter.entity}
              onChange={(e) => setSearchFilter({ entity: e.target.value })}
              className="w-full min-w-0 max-w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base font-medium text-primary focus:border-velvet focus:outline-none sm:text-xs"
            >
              <option value="all">모든 극단 · 연출 · 배우</option>
              {filterOptions.entities.map((ent) => (
                <option key={ent} value={ent}>
                  {ent}
                </option>
              ))}
            </select>

            <select
              aria-label="추천 및 태그 상태 필터"
              value={searchFilter.recommendation}
              onChange={(e) =>
                setSearchFilter({ recommendation: e.target.value as RecommendationFilter })
              }
              className="w-full min-w-0 max-w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base font-medium text-primary focus:border-velvet focus:outline-none sm:text-xs"
            >
              <option value="all">모든 후기 상태</option>
              <option value="recommended">추천 명시 글</option>
              <option value="mixed">호불호·조건부 글</option>
              <option value="hidden_tags">태그 비공개(부정) 글</option>
              <option value="not_recommended">비추천·아쉬움 글</option>
            </select>

            <select
              aria-label="정렬 기준"
              value={searchFilter.sortBy}
              onChange={(e) => setSearchFilter({ sortBy: e.target.value as ReviewSortOrder })}
              className="w-full min-w-0 max-w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base font-medium text-primary focus:border-velvet focus:outline-none sm:text-xs"
            >
              <option value="date_desc">최신 관극일순 (검색 시 관련도순)</option>
              <option value="relevance">관련도순</option>
              <option value="date_asc">오래된 관극일순</option>
              <option value="title_asc">작품명 가나다순</option>
            </select>

            <label className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-xs font-semibold text-primary">
              <span className="truncate">N차(2회 이상)만</span>
              <input
                type="checkbox"
                checked={searchFilter.rewatchOnly}
                onChange={(e) => setSearchFilter({ rewatchOnly: e.target.checked })}
                className="h-4 w-4 shrink-0 accent-velvet"
              />
            </label>

            <label className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-xs font-semibold text-primary">
              <span className="truncate">사진 없는 후기만</span>
              <input
                type="checkbox"
                checked={searchFilter.missingPhotosOnly}
                onChange={(e) => setSearchFilter({ missingPhotosOnly: e.target.checked })}
                className="h-4 w-4 shrink-0 accent-velvet"
              />
            </label>

            <label className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-xs font-semibold text-primary">
              <span className="truncate tabular-nums">
                날짜 미확정만 보기{dateUncertainCount > 0 ? ` (${dateUncertainCount})` : ''}
              </span>
              <input
                type="checkbox"
                checked={searchFilter.dateUncertainOnly}
                onChange={(e) => setSearchFilter({ dateUncertainOnly: e.target.checked })}
                className="h-4 w-4 shrink-0 accent-velvet"
              />
            </label>
          </div>
        )}
      </section>

      {/* B-1 (B안): 후기 대기 티켓 인박스 — 기본 피드는 깔끔하게 유지하고 '티켓 기록' 탭 선택 시에만 노출 */}
      {waitingTickets.length > 0 && searchFilter.recordType === 'ticket_only' && (
        <div
          role="region"
          aria-label="후기 대기 티켓 인박스"
          className="rounded-2xl border border-velvet/25 bg-surface shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-velvet/10 text-velvet">
                <Ticket className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-primary">
                  후기 대기 티켓{' '}
                  <span className="tabular-nums text-velvet">{waitingTickets.length}편</span>
                </p>
                <p className="truncate text-[11px] text-secondary">
                  최근: {waitingTickets[0].title}
                  {waitingTickets[0].watchedDate ? ` · ${waitingTickets[0].watchedDate}` : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setScanTargetReview(null);
                  setTicketScanOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-velvet px-2.5 py-1.5 text-[11px] font-bold text-white transition-colors hover:bg-velvet-hover"
              >
                <ScanLine className="h-3 w-3" />
                티켓 스캔
              </button>
              <button
                type="button"
                onClick={() =>
                  navigate(`/compose?edit=${encodeURIComponent(waitingTickets[0].id)}&mode=memo`)
                }
                className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-2.5 py-1.5 text-[11px] font-bold text-primary hover:border-velvet/40 hover:text-velvet"
              >
                <FileText className="h-3 w-3" />
                자유 메모
              </button>
              <button
                type="button"
                onClick={() =>
                  navigate(`/compose?edit=${encodeURIComponent(waitingTickets[0].id)}&mode=paste`)
                }
                className="inline-flex items-center gap-1 rounded-xl border border-velvet/35 bg-velvet/10 px-2.5 py-1.5 text-[11px] font-bold text-velvet hover:bg-velvet hover:text-white"
              >
                <ClipboardPaste className="h-3 w-3" />
                완성본 연결
              </button>
              {waitingTickets.length >= 2 && (
                <button
                  type="button"
                  aria-expanded={waitingInboxExpanded}
                  onClick={() => setWaitingInboxExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-surface px-2 py-1.5 text-[11px] font-bold text-secondary hover:text-primary"
                >
                  <span>{waitingInboxExpanded ? '접기' : '목록'}</span>
                  {waitingInboxExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </div>
          </div>

          {waitingTickets.length >= 2 && waitingInboxExpanded && (
            <div className="divide-y divide-subtle border-t border-subtle px-3.5 py-1 sm:px-4">
              {waitingTickets.slice(0, 8).map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedReviewId(item.id)}
                    className="min-w-0 flex-1 text-left hover:opacity-80"
                  >
                    <p className="truncate text-xs font-bold text-primary">{item.title}</p>
                    <p className="truncate text-[11px] tabular-nums text-secondary">
                      {item.dateUncertain
                        ? item.performancePeriod || item.watchedDate || '날짜 미확정'
                        : item.watchedDate || '날짜 미정'}
                      {item.venue ? ` · ${item.venue}` : ''}
                    </p>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        navigate(`/compose?edit=${encodeURIComponent(item.id)}&mode=memo`)
                      }
                      className="rounded-lg border border-subtle bg-elevated px-2.5 py-1 text-[11px] font-bold text-primary hover:border-velvet/40"
                    >
                      자유 메모
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        navigate(`/compose?edit=${encodeURIComponent(item.id)}&mode=paste`)
                      }
                      className="rounded-lg bg-velvet/10 px-2.5 py-1 text-[11px] font-bold text-velvet hover:bg-velvet hover:text-white"
                    >
                      완성본 연결
                    </button>
                  </div>
                </div>
              ))}
              {waitingTickets.length > 8 && (
                <div className="py-2 text-center">
                  <button
                    type="button"
                    onClick={() => setSearchFilter({ recordType: 'ticket_only' })}
                    className="text-[11px] font-bold text-velvet hover:underline"
                  >
                    티켓 기록 전체 {waitingTickets.length}편 필터로 보기 →
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 작성 중인 임시저장 후기 이어쓰기 배너 (2편 이상일 때 선택 드롭다운 확장) */}
      {cloudDrafts.length > 0 && (
        <div
          role="status"
          className="rounded-2xl border border-spotlight/35 bg-spotlight/10"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:gap-3 sm:px-4 sm:py-3">
            <div className="flex min-w-0 items-center gap-2 sm:items-start sm:gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-spotlight/20 text-spotlight sm:mt-0.5 sm:h-8 sm:w-8">
                <FileClock className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-bold text-primary">
                  작성 중인 임시저장 후기{' '}
                  <span className="tabular-nums text-spotlight">{cloudDrafts.length}편</span>
                </p>
                <p className="hidden truncate text-[11px] text-secondary sm:block">
                  최근: {cloudDrafts[0].title.trim() || '(제목 미입력)'}
                  {cloudDrafts[0].watchedDate ? ` · ${cloudDrafts[0].watchedDate}` : ''}
                  {cloudDrafts.length > 1 ? ` 외 ${cloudDrafts.length - 1}편` : ''}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {cloudDrafts.length >= 2 && (
                <button
                  type="button"
                  aria-expanded={draftBannerExpanded}
                  onClick={() => setDraftBannerExpanded((v) => !v)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-spotlight/35 bg-surface/80 px-2.5 py-1.5 text-xs font-bold text-spotlight transition-colors hover:bg-spotlight/15"
                >
                  <span>{draftBannerExpanded ? '접기' : '목록 선택'}</span>
                  {draftBannerExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate(`/compose?draft=${encodeURIComponent(cloudDrafts[0].id)}`)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-spotlight/45 bg-surface px-3 py-1.5 text-xs font-bold text-spotlight transition-colors hover:bg-spotlight/15"
              >
                <PenSquare className="h-3.5 w-3.5" />
                이어서 작성하기
              </button>
            </div>
          </div>

          {cloudDrafts.length >= 2 && draftBannerExpanded && (
            <div className="divide-y divide-spotlight/20 border-t border-spotlight/25 px-3.5 py-1 sm:px-4">
              {cloudDrafts.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(`/compose?draft=${encodeURIComponent(item.id)}`)}
                  className="flex w-full items-center justify-between gap-2 py-2 text-left transition-colors hover:opacity-80"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-primary">
                      {item.title.trim() || '(제목 미입력)'}
                    </p>
                    <p className="truncate text-[11px] tabular-nums text-secondary">
                      {item.watchedDate || '관람일 미정'}
                      {item.venue.trim() ? ` · ${item.venue.trim()}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-[11px] font-bold text-spotlight">이어쓰기 →</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 사진 미첨부 후기 알림 배너 */}
      {missingPhotoCount > 0 && (!photoNoticeDismissed || searchFilter.missingPhotosOnly) && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-status-warn/35 bg-status-warn/10 px-3.5 py-2.5 sm:gap-3 sm:px-4 sm:py-3"
        >
          <div className="flex min-w-0 items-center gap-2 sm:items-start sm:gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-status-warn/20 text-status-warn sm:mt-0.5 sm:h-8 sm:w-8">
              <ImagePlus className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-bold text-primary">
                {searchFilter.missingPhotosOnly ? (
                  <>
                    사진이 없는 관극 후기{' '}
                    <span className="tabular-nums text-status-warn">{missingPhotoCount}편</span>만
                    모아보고 있습니다.
                  </>
                ) : (
                  <>
                    사진이 없는 관극 후기가{' '}
                    <span className="tabular-nums text-status-warn">{missingPhotoCount}편</span>{' '}
                    있습니다.
                  </>
                )}
              </p>
              <p className="hidden text-[11px] text-secondary sm:block">
                {searchFilter.missingPhotosOnly
                  ? '각 카드 오른쪽의 ‘사진 추가’ 버튼을 눌러 티켓·커튼콜 사진을 바로 등록해 보세요.'
                  : '티켓·커튼콜 사진을 카드에서 바로 올려 관극 기록을 완성해 보세요.'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setSearchFilter({ missingPhotosOnly: !searchFilter.missingPhotosOnly })
              }
              className={`rounded-xl px-2.5 py-1.5 text-xs font-bold transition-colors sm:px-3 ${
                searchFilter.missingPhotosOnly
                  ? 'border border-subtle bg-surface text-primary hover:bg-elevated'
                  : 'bg-velvet text-white hover:bg-velvet-hover'
              }`}
            >
              {searchFilter.missingPhotosOnly ? '전체 후기 보기' : '사진 없는 후기만 보기'}
            </button>

            {!searchFilter.missingPhotosOnly && (
              <button
                type="button"
                onClick={() => setPhotoNoticeDismissed(true)}
                aria-label="사진 미첨부 알림 닫기"
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-secondary transition-colors hover:bg-surface/60 hover:text-primary"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 결과 요약 헤더 + 목록/사진 그리드 보기 전환 */}
      <div className="flex items-center justify-between gap-2 px-1 text-xs text-secondary">
        <div className="flex items-center gap-1.5">
          <Filter className="h-3.5 w-3.5 text-muted" />
          <span className="tabular-nums">
            총 <strong className="text-primary">{filteredMatches.length}</strong>편
            {reviews.length !== filteredMatches.length ? ` (전체 ${reviews.length}편 중)` : ''}
          </span>
        </div>

        <div
          role="group"
          aria-label="보기 방식"
          className="inline-flex items-center gap-0.5 rounded-xl border border-subtle bg-surface p-0.5 shadow-card"
        >
          <button
            type="button"
            aria-label="목록 보기"
            aria-pressed={viewMode === 'list'}
            onClick={() => handleChangeViewMode('list')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition-colors ${
              viewMode === 'list'
                ? 'bg-velvet text-white'
                : 'text-secondary hover:bg-elevated hover:text-primary'
            }`}
          >
            <LayoutList className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">목록</span>
          </button>
          <button
            type="button"
            aria-label="사진 그리드 보기"
            aria-pressed={viewMode === 'grid'}
            onClick={() => handleChangeViewMode('grid')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition-colors ${
              viewMode === 'grid'
                ? 'bg-velvet text-white'
                : 'text-secondary hover:bg-elevated hover:text-primary'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">그리드</span>
          </button>
        </div>
      </div>

      {/* 후기 카드 리스트 또는 인스타형 사진 그리드 */}
      {filteredMatches.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-subtle bg-surface px-6 py-14 text-center">
          <p className="text-sm font-bold text-primary">
            {reviews.length === 0
              ? '아직 기록된 관극 후기가 없습니다'
              : searchFilter.missingPhotosOnly && missingPhotoCount === 0
                ? '모든 관극 후기에 사진이 등록되었습니다!'
                : '조건에 일치하는 관극 후기가 없습니다'}
          </p>
          <p className="mt-1 text-xs text-secondary">
            {reviews.length === 0
              ? '첫 관극 후기를 작성하거나 설정에서 백업 파일을 가져오세요.'
              : searchFilter.missingPhotosOnly && missingPhotoCount === 0
                ? '사진 미첨부 후기가 모두 정리되었습니다. 전체 후기 목록으로 돌아가세요.'
                : '검색어나 필터 조건을 완화해 다시 찾아보세요.'}
          </p>
          <div className="mt-4 flex gap-2">
            {reviews.length === 0 ? (
              <button
                type="button"
                onClick={() => navigate('/compose')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-4 py-2 text-xs font-bold text-white hover:bg-velvet-hover"
              >
                <PenSquare className="h-3.5 w-3.5" />첫 후기 작성하기
              </button>
            ) : (
              <button
                type="button"
                onClick={resetSearchFilter}
                className="rounded-xl border border-subtle bg-elevated px-4 py-2 text-xs font-bold text-primary"
              >
                {searchFilter.missingPhotosOnly && missingPhotoCount === 0
                  ? '전체 후기 보기'
                  : '필터 초기화'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {viewMode === 'grid' ? (
            <div
              role="list"
              aria-label="사진 그리드 피드"
              className="grid grid-cols-3 gap-1.5 sm:gap-2.5 md:grid-cols-4"
            >
              {filteredMatches.slice(0, visibleCount).map((match) => (
                <div key={match.review.id} role="listitem">
                  <ReviewGridTile
                    review={match.review}
                    rewatchInfo={rewatchMap.get(match.review.id)}
                    onOpenDetail={(id) => setSelectedReviewId(id)}
                  />
                </div>
              ))}
            </div>
          ) : (
            filteredMatches.slice(0, visibleCount).map((match) => (
              <ReviewCard
                key={match.review.id}
                review={match.review}
                rewatchInfo={rewatchMap.get(match.review.id)}
                maskPersonalCode={maskPersonalCode}
                matchReasons={match.reasons}
                snippet={match.snippet}
                showMissingPhotoBadge={searchFilter.missingPhotosOnly}
                uploadingPhotos={uploadingPhotoReviewId === match.review.id}
                onOpenDetail={(id) => setSelectedReviewId(id)}
                onWriteReview={(id) => navigate(`/compose?edit=${encodeURIComponent(id)}`)}
                onQuickAddPhotos={handleQuickAddPhotos}
                onCopied={(title) =>
                  showToast(`‘${title}’ 후기를 클립보드에 복사했습니다.`, 'ok')
                }
                onCopyFailed={() =>
                  showToast(
                    '클립보드 복사에 실패했습니다. 상세 화면에서 본문을 직접 복사해 주세요.',
                    'warn',
                  )
                }
              />
            ))
          )}

          {filteredMatches.length > visibleCount && (
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + REVIEW_PAGE_SIZE)}
                className="inline-flex items-center justify-center rounded-2xl border border-subtle bg-surface px-5 py-2.5 text-xs font-bold tabular-nums text-primary shadow-card transition-colors hover:border-velvet/40 hover:text-velvet"
              >
                {`더 보기 (남은 ${filteredMatches.length - visibleCount}편)`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* 후기 상세 시트 */}
      <ReviewDetailSheet
        review={selectedReview}
        allReviews={reviews}
        embeddingIndex={embeddingIndex}
        maskPersonalCode={maskPersonalCode}
        onClose={handleCloseDetail}
        onSelectReview={(id) => setSelectedReviewId(id)}
        onEdit={(id) => {
          handleCloseDetail();
          navigate(`/compose?edit=${encodeURIComponent(id)}`);
        }}
        onRequestDelete={(rev) => setDeleteTarget(rev)}
        uploadingPhotos={
          selectedReview ? uploadingPhotoReviewId === selectedReview.id : false
        }
        uploadingTicketPhotos={
          selectedReview ? uploadingTicketPhotoReviewId === selectedReview.id : false
        }
        onQuickAddPhotos={handleQuickAddPhotos}
        onQuickAddTicketPhotos={handleQuickAddTicketPhotos}
        onScanTicketForReview={(rev) => {
          setSelectedReviewId(null);
          setScanTargetReview(rev);
          setTicketScanOpen(true);
        }}
        onReorderPhotos={handleReorderPhotos}
        onCopied={(title) =>
          showToast(`‘${title}’ 후기를 클립보드에 복사했습니다.`, 'ok')
        }
        onCopyFailed={() =>
          showToast('클립보드 복사에 실패했습니다. 본문을 길게 눌러 직접 복사해 주세요.', 'warn')
        }
      />

      {/* 실물 티켓 촬영 · 4꼭짓점 크롭 · Gemini Vision OCR 모달 */}
      <TicketScanModal
        open={ticketScanOpen}
        targetReview={scanTargetReview}
        onClose={() => {
          setTicketScanOpen(false);
          setScanTargetReview(null);
        }}
        onCompleted={({ review, nextAction }) => {
          if (nextAction === 'memo') {
            navigate(`/compose?edit=${encodeURIComponent(review.id)}&mode=memo`);
          }
        }}
      />

      {/* 삭제 확인 다이얼로그 (window.confirm 금지) */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="관극 후기 삭제"
        message={
          deleteTarget
            ? `‘${deleteTarget.title}’ (${deleteTarget.dateUncertain ? deleteTarget.performancePeriod || deleteTarget.watchedDate || '날짜 미확정' : deleteTarget.watchedDate}) 후기를 삭제할까요?\n삭제된 기록은 최근 백업 스냅샷에서 복원할 수 있습니다.`
            : ''
        }
        confirmLabel="삭제하기"
        tone="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
