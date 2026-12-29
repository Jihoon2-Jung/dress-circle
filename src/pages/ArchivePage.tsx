import {
  BarChart3,
  Building2,
  Calendar,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  History,
  Lock,
  Search,
  Sparkles,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArchiveAiStudio } from '@/components/archive/ArchiveAiStudio';
import { TicketbookSection } from '@/components/archive/TicketbookSection';
import {
  computeArchiveStats,
  type EntityCategory,
} from '@/services/analytics/archiveCalculator';
import type { VenueComplexGroup } from '@/services/analytics/venueNormalizer';
import { compactText, extractInitialConsonants } from '@/services/search/hybridSearch';
import { DEFAULT_SEARCH_FILTER, useTheaterStore } from '@/store/useTheaterStore';

const INITIAL_VENUES_COUNT = 10;

type ArchiveViewTab = 'stats' | 'ticketbook' | 'ai';
type VenueViewMode = 'tree' | 'hall';
type InsightTab = 'themes' | 'entities' | 'schedule';
type EntityRoleFilter = 'all' | EntityCategory;

function matchesQuickQuery(label: string, query: string): boolean {
  const qCompact = compactText(query);
  if (!qCompact) return true;
  const qCho = extractInitialConsonants(query);
  return (
    compactText(label).includes(qCompact) ||
    (qCho.length > 0 && extractInitialConsonants(label).includes(qCho))
  );
}

function matchesComplexGroup(group: VenueComplexGroup, query: string): boolean {
  if (matchesQuickQuery(group.complexName, query)) return true;
  return group.halls.some(
    (h) => matchesQuickQuery(h.hallLabel, query) || matchesQuickQuery(h.canonicalVenue, query),
  );
}

export function ArchivePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const reviews = useTheaterStore((s) => s.db?.reviews ?? []);
  const setSearchFilter = useTheaterStore((s) => s.setSearchFilter);
  const resetSearchFilter = useTheaterStore((s) => s.resetSearchFilter);

  const rawTab = searchParams.get('tab');
  const activeTab: ArchiveViewTab =
    rawTab === 'ticketbook' || rawTab === 'ai' ? rawTab : 'stats';

  const handleSelectArchiveTab = (nextTab: ArchiveViewTab) => {
    const next = new URLSearchParams(searchParams);
    if (nextTab === 'stats') {
      next.delete('tab');
    } else {
      next.set('tab', nextTab);
    }
    setSearchParams(next, { replace: true });
  };

  const [monthlyYearScope, setMonthlyYearScope] = useState<string>('all');

  // 1. 공연장 카드 상태 (1-B 트리 vs 세부 홀 + 더보기, 복합 공연장 세부 홀은 기본 접힘)
  const [venueViewMode, setVenueViewMode] = useState<VenueViewMode>('tree');
  const [showAllVenues, setShowAllVenues] = useState(false);
  const [venueQuery, setVenueQuery] = useState('');
  const [expandedComplexKeys, setExpandedComplexKeys] = useState<Set<string>>(() => new Set());
  const venuesSectionRef = useRef<HTMLElement | null>(null);
  const yearlyChartRef = useRef<HTMLDivElement | null>(null);

  // 3. 우측 3-D 인사이트 카드 상태
  const [insightTab, setInsightTab] = useState<InsightTab>('themes');
  const [includeRareThemes, setIncludeRareThemes] = useState(false);
  const [entityRole, setEntityRole] = useState<EntityRoleFilter>('all');
  const [includeRareEntities, setIncludeRareEntities] = useState(false);

  const stats = useMemo(
    () =>
      computeArchiveStats(reviews, {
        selectedYear: monthlyYearScope === 'all' ? null : monthlyYearScope,
      }),
    [reviews, monthlyYearScope],
  );

  // 연도 막대가 많아 가로 스크롤이 생길 때 최근 연도(우측 끝)가 먼저 보이도록 정렬
  useEffect(() => {
    const el = yearlyChartRef.current;
    if (!el) return;
    if (el.scrollWidth > el.clientWidth) {
      el.scrollLeft = el.scrollWidth - el.clientWidth;
    }
  }, [stats.yearlyCounts.length]);

  // 복합 공연장 트리에서 기본 펼침/접힘 제어 (검색 중이면 자동 모두 펼침)
  const visibleComplexGroups = useMemo(() => {
    const filtered = showAllVenues
      ? stats.venueTree.filter((g) => matchesComplexGroup(g, venueQuery))
      : stats.venueTree.slice(0, INITIAL_VENUES_COUNT);
    return filtered;
  }, [stats.venueTree, showAllVenues, venueQuery]);

  const visibleNormalizedHalls = useMemo(() => {
    if (!showAllVenues) return stats.normalizedVenues.slice(0, INITIAL_VENUES_COUNT);
    return stats.normalizedVenues.filter((v) => matchesQuickQuery(v.label, venueQuery));
  }, [stats.normalizedVenues, showAllVenues, venueQuery]);

  const visibleThemes = useMemo(() => {
    const base = includeRareThemes
      ? stats.allThemes
      : stats.allThemes.filter((t) => t.count >= 2);
    return (base.length > 0 ? base : stats.allThemes).slice(0, 24);
  }, [stats.allThemes, includeRareThemes]);

  const visibleEntities = useMemo(() => {
    const byRole =
      entityRole === 'all'
        ? stats.frequentEntities
        : stats.frequentEntities.filter((e) => e.category === entityRole);
    const frequentOnly = byRole.filter((e) => e.count >= 2);
    if (includeRareEntities) return byRole.slice(0, 24);
    return (frequentOnly.length > 0 ? frequentOnly : byRole).slice(0, 12);
  }, [stats.frequentEntities, entityRole, includeRareEntities]);

  const drillToReviews = (patch: Partial<typeof DEFAULT_SEARCH_FILTER>) => {
    setSearchFilter({
      ...DEFAULT_SEARCH_FILTER,
      ...patch,
    });
    navigate('/');
  };

  const openSpecificReview = (reviewId: string) => {
    resetSearchFilter();
    navigate(`/?review=${encodeURIComponent(reviewId)}`);
  };

  const toggleComplexExpanded = (complexKey: string) => {
    setExpandedComplexKeys((prev) => {
      const next = new Set(prev);
      if (next.has(complexKey)) {
        next.delete(complexKey);
      } else {
        next.add(complexKey);
      }
      return next;
    });
  };

  const maxYearCount = Math.max(1, ...stats.yearlyCounts.map((y) => y.count));
  const maxMonthCount = Math.max(1, ...stats.monthlyCounts.map((m) => m.count));
  const maxTreeCount = Math.max(1, ...stats.venueTree.map((g) => g.totalCount));
  const maxHallCount = Math.max(1, ...stats.normalizedVenues.map((v) => v.count));
  const maxWeekdayCount = Math.max(1, ...stats.weekdayCounts.map((w) => w.count));

  const totalVenueCountForMode =
    venueViewMode === 'tree' ? stats.venueTree.length : stats.normalizedVenues.length;
  const remainingVenuesCount = Math.max(0, totalVenueCountForMode - INITIAL_VENUES_COUNT);

  const recBaseCount =
    stats.reviewWithBodyCount > 0 ? stats.reviewWithBodyCount : stats.totalReviews;
  const recTotal = Math.max(1, recBaseCount);
  const recPct = {
    recommended: Math.round((stats.recommendationBreakdown.recommended / recTotal) * 100),
    mixed: Math.round((stats.recommendationBreakdown.mixed / recTotal) * 100),
    not_recommended: Math.round((stats.recommendationBreakdown.not_recommended / recTotal) * 100),
  };

  const slotTotal = Math.max(
    1,
    stats.timeSlotCounts.matinee + stats.timeSlotCounts.evening + stats.timeSlotCounts.other,
  );
  const rareThemeCount = stats.allThemes.filter((t) => t.count === 1).length;
  const rareEntityCount = stats.frequentEntities.filter(
    (e) => (entityRole === 'all' || e.category === entityRole) && e.count === 1,
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-primary sm:text-xl">관극 아카이브</h1>
          <p className="mt-0.5 text-xs text-secondary">
            관극 통계, 티켓북·좌석 시야·지출 분석, 내 아카이브 AI Q&amp;A와 연간 리캡을 한곳에서 탐색합니다.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="아카이브 보기 모드"
          className="inline-flex flex-wrap gap-1 rounded-2xl border border-subtle bg-surface p-1 shadow-card"
        >
          {(
            [
              ['stats', '관극 통계', BarChart3],
              ['ticketbook', '티켓북 · 시야 · 지출', Ticket],
              ['ai', 'AI 질문 · 연간 리캡', Sparkles],
            ] as Array<[ArchiveViewTab, string, typeof BarChart3]>
          ).map(([id, label, Icon]) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectArchiveTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                  active
                    ? 'bg-velvet text-white shadow-sm'
                    : 'text-secondary hover:bg-elevated hover:text-primary'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'ticketbook' && (
        <TicketbookSection reviews={reviews} onOpenReview={openSpecificReview} />
      )}

      {activeTab === 'ai' && (
        <ArchiveAiStudio reviews={reviews} onOpenReview={openSpecificReview} />
      )}

      {activeTab === 'stats' && (
        <>
      {/* 상단 4 KPI */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => drillToReviews({})}
          className="rounded-2xl border border-subtle bg-surface p-4 text-left shadow-card transition-colors hover:border-velvet/40"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-secondary">
            <span>총 관극 편수</span>
            <Ticket className="h-4 w-4 text-velvet" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-primary">
            {stats.totalReviews}
            <span className="ml-1 text-xs font-medium text-muted">편</span>
          </div>
          <p className="mt-1 text-[11px] text-muted tabular-nums">
            고유 작품 {stats.uniqueTitles}편
            {stats.ticketOnlyCount > 0
              ? ` · 후기 ${stats.reviewWithBodyCount} · 티켓 ${stats.ticketOnlyCount}`
              : ''}
          </p>
        </button>

        <button
          type="button"
          onClick={() => drillToReviews({ year: stats.currentYear })}
          className="rounded-2xl border border-subtle bg-surface p-4 text-left shadow-card transition-colors hover:border-velvet/40"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-secondary">
            <span>{stats.currentYear}년 관극</span>
            <Calendar className="h-4 w-4 text-velvet" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-primary">
            {stats.thisYearReviews}
            <span className="ml-1 text-xs font-medium text-muted">편</span>
          </div>
          <p className="mt-1 text-[11px] text-muted">클릭해 올해 기록 보기</p>
        </button>

        <button
          type="button"
          onClick={() => drillToReviews({ rewatchOnly: true })}
          className="rounded-2xl border border-subtle bg-surface p-4 text-left shadow-card transition-colors hover:border-spotlight/50"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-secondary">
            <span>N차 재관람 작품</span>
            <History className="h-4 w-4 text-spotlight" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-primary">
            {stats.rewatchedTitleCount}
            <span className="ml-1 text-xs font-medium text-muted">작품</span>
          </div>
          <p className="mt-1 text-[11px] text-muted">2회 이상 관람 작품</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setShowAllVenues(true);
            venuesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          className="rounded-2xl border border-subtle bg-surface p-4 text-left shadow-card transition-colors hover:border-velvet/40"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-secondary">
            <span>방문 공연장</span>
            <Building2 className="h-4 w-4 text-velvet" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-primary">
            {stats.uniqueVenues}
            <span className="ml-1 text-xs font-medium text-muted">곳</span>
          </div>
          <p className="mt-1 text-[11px] text-muted tabular-nums">
            복합 공연장 {stats.venueTree.length}개 묶음
          </p>
        </button>
      </section>

      {/* 연도별 & 월별 추이 */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="min-w-0 rounded-2xl border border-subtle bg-surface p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-primary">연도별 관극 추이</h2>
            <span className="text-[11px] text-muted">
              {stats.yearlyCounts.length > 7
                ? '좌우 스크롤 · 막대 클릭 → 연도 필터'
                : '막대 클릭 → 연도 필터'}
            </span>
          </div>

          {stats.yearlyCounts.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted">데이터가 아직 없습니다.</p>
          ) : (
            <div
              ref={yearlyChartRef}
              data-testid="yearly-chart-scroll"
              className="mt-5 overflow-x-auto pb-1.5"
            >
              <div className="flex h-44 w-max min-w-full items-end gap-2 sm:gap-2.5">
                {stats.yearlyCounts.map((item) => {
                  const heightPct = Math.max(8, Math.round((item.count / maxYearCount) * 100));
                  return (
                    <button
                      key={item.year}
                      type="button"
                      onClick={() => drillToReviews({ year: item.year })}
                      className="group flex min-w-[38px] flex-1 shrink-0 flex-col items-center gap-1.5"
                      title={`${item.year}년 ${item.count}편 보기`}
                    >
                      <span className="text-xs font-bold tabular-nums text-primary">
                        {item.count}
                      </span>
                      <div className="flex h-32 w-full items-end justify-center">
                        <div
                          style={{ height: `${heightPct}%` }}
                          className="w-full max-w-[36px] rounded-t-xl bg-velvet/80 transition-all group-hover:bg-velvet"
                        />
                      </div>
                      <span className="text-[11px] font-semibold tabular-nums text-secondary">
                        {item.year}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <section className="min-w-0 rounded-2xl border border-subtle bg-surface p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-primary">월별 관극 분포</h2>
            <select
              aria-label="월별 추이 연도 선택"
              value={monthlyYearScope}
              onChange={(e) => setMonthlyYearScope(e.target.value)}
              className="min-w-0 max-w-full rounded-lg border border-subtle bg-elevated px-2.5 py-1 text-base font-semibold text-primary focus:outline-none sm:text-xs"
            >
              <option value="all">전체 연도 합산</option>
              {[...stats.yearlyCounts].reverse().map((y) => (
                <option key={y.year} value={y.year}>
                  {y.year}년
                </option>
              ))}
            </select>
          </div>

          <div
            data-testid="monthly-chart-bars"
            className="mt-5 flex h-44 items-end gap-1 sm:gap-1.5"
          >
            {stats.monthlyCounts.map((item, idx) => {
              const monthCode = String(idx + 1).padStart(2, '0');
              const heightPct =
                item.count === 0 ? 3 : Math.max(10, Math.round((item.count / maxMonthCount) * 100));
              const scopeLabel = monthlyYearScope === 'all' ? '전체 연도 ' : `${monthlyYearScope}년 `;
              return (
                <button
                  key={item.month}
                  type="button"
                  disabled={item.count === 0}
                  onClick={() =>
                    drillToReviews({
                      year: monthlyYearScope,
                      month: monthCode,
                    })
                  }
                  title={
                    item.count > 0 ? `${scopeLabel}${item.month} ${item.count}편 보기` : undefined
                  }
                  aria-label={`${scopeLabel}${item.month} ${item.count}편 보기`}
                  className="group flex min-w-0 flex-1 flex-col items-center gap-1.5 disabled:cursor-default"
                >
                  <span className="text-[10px] font-bold tabular-nums text-secondary">
                    {item.count > 0 ? item.count : ''}
                  </span>
                  <div className="flex h-32 w-full items-end justify-center">
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full rounded-t-lg transition-all ${
                        item.count > 0
                          ? 'bg-spotlight/80 group-hover:bg-spotlight'
                          : 'bg-elevated'
                      }`}
                    />
                  </div>
                  <span className="text-[10px] font-medium tabular-nums text-muted">
                    {item.month.replace('월', '')}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* 공연장 트리 카드 (1-B) & 3탭 관극 인사이트 카드 (3-D) */}
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        {/* 좌측: 방문 공연장 (복합 공연장 트리 vs 세부 홀별 보기 + 더보기) */}
        <section
          ref={venuesSectionRef}
          className="min-w-0 rounded-2xl border border-subtle bg-surface p-5 shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-bold text-primary">
              <Building2 className="h-4 w-4 text-velvet" />
              <h2>{venueViewMode === 'tree' ? '복합 공연장 현황' : '세부 홀별 현황'}</h2>
            </div>

            <div className="inline-flex rounded-xl border border-subtle bg-elevated p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setVenueViewMode('tree')}
                className={`rounded-lg px-2.5 py-1 transition-colors ${
                  venueViewMode === 'tree' ? 'bg-velvet text-white' : 'text-secondary hover:text-primary'
                }`}
              >
                복합 공연장 트리
              </button>
              <button
                type="button"
                onClick={() => setVenueViewMode('hall')}
                className={`rounded-lg px-2.5 py-1 transition-colors ${
                  venueViewMode === 'hall' ? 'bg-velvet text-white' : 'text-secondary hover:text-primary'
                }`}
              >
                세부 홀별 보기
              </button>
            </div>
          </div>

          {showAllVenues && totalVenueCountForMode > INITIAL_VENUES_COUNT && (
            <div className="relative mt-3 flex items-center rounded-xl border border-subtle bg-elevated/60 px-3 py-1.5 focus-within:border-velvet/60">
              <Search className="mr-2 h-3.5 w-3.5 shrink-0 text-muted" />
              <input
                type="search"
                value={venueQuery}
                onChange={(e) => setVenueQuery(e.target.value)}
                placeholder="공연장·홀 이름 또는 초성 필터..."
                aria-label="공연장 목록 필터"
                className="w-full bg-transparent text-base text-primary placeholder:text-muted focus:outline-none sm:text-xs"
              />
              {venueQuery && (
                <button
                  type="button"
                  onClick={() => setVenueQuery('')}
                  aria-label="공연장 필터 지우기"
                  className="rounded-full p-0.5 text-muted hover:text-primary"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {totalVenueCountForMode === 0 ? (
            <p className="py-8 text-center text-xs text-muted">공연장 기록이 없습니다.</p>
          ) : venueViewMode === 'tree' ? (
            visibleComplexGroups.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted">일치하는 공연장이 없습니다.</p>
            ) : (
              <div
                className={`mt-4 space-y-2.5 ${
                  showAllVenues ? 'max-h-[430px] overflow-y-auto pr-1' : ''
                }`}
              >
                {visibleComplexGroups.map((group) => {
                  const rankIdx = stats.venueTree.findIndex(
                    (g) => g.complexKey === group.complexKey,
                  );
                  const hasChildren = group.halls.length >= 2;
                  const isExpanded =
                    hasChildren &&
                    (Boolean(venueQuery.trim()) || expandedComplexKeys.has(group.complexKey));
                  const widthPct = Math.max(
                    8,
                    Math.round((group.totalCount / maxTreeCount) * 100),
                  );

                  return (
                    <div key={group.complexKey} className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        {hasChildren ? (
                          <button
                            type="button"
                            onClick={() => toggleComplexExpanded(group.complexKey)}
                            aria-label={`${group.complexName} 세부 홀 ${isExpanded ? '접기' : '펼치기'}`}
                            className="mt-0.5 shrink-0 rounded-md p-0.5 text-secondary hover:bg-elevated hover:text-primary"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                        ) : (
                          <span className="w-4.5 shrink-0" />
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            drillToReviews(
                              hasChildren
                                ? {
                                    venue: `complex:${group.complexKey}`,
                                    venueLabel: `${group.complexName} 전체`,
                                  }
                                : {
                                    venue: group.complexName,
                                    venueLabel: group.complexName,
                                  },
                            )
                          }
                          className="group min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="truncate font-semibold text-primary group-hover:text-velvet">
                              <span className="mr-1.5 tabular-nums text-muted">
                                {rankIdx + 1}.
                              </span>
                              {group.complexName}
                              {hasChildren && (
                                <span className="ml-1.5 text-[10px] font-medium text-muted">
                                  ({group.halls.length}개 분류)
                                </span>
                              )}
                            </span>
                            <span className="shrink-0 font-bold tabular-nums text-secondary">
                              {group.totalCount}회
                            </span>
                          </div>
                          <div className="mt-1 h-2 overflow-hidden rounded-full bg-elevated">
                            <div
                              style={{ width: `${widthPct}%` }}
                              className="h-full rounded-full bg-velvet/75 transition-all group-hover:bg-velvet"
                            />
                          </div>
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="ml-5 space-y-1 border-l border-subtle pl-3">
                          {group.halls.map((hall) => (
                            <button
                              key={hall.venueKey}
                              type="button"
                              onClick={() =>
                                drillToReviews({
                                  venue: hall.canonicalVenue,
                                  venueLabel: hall.canonicalVenue,
                                })
                              }
                              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[11px] transition-colors hover:bg-elevated"
                            >
                              <span
                                className={`truncate font-medium ${
                                  hall.isUnspecified ? 'text-status-warn' : 'text-secondary'
                                }`}
                              >
                                ↳ {hall.hallLabel}
                              </span>
                              <span className="shrink-0 font-bold tabular-nums text-secondary">
                                {hall.count}회
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : visibleNormalizedHalls.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted">일치하는 공연장이 없습니다.</p>
          ) : (
            <div
              className={`mt-4 space-y-2.5 ${
                showAllVenues ? 'max-h-[430px] overflow-y-auto pr-1' : ''
              }`}
            >
              {visibleNormalizedHalls.map((venue) => {
                const rankIdx = stats.normalizedVenues.findIndex(
                  (v) => v.venueKey === venue.venueKey,
                );
                const widthPct = Math.max(8, Math.round((venue.count / maxHallCount) * 100));
                return (
                  <button
                    key={venue.venueKey}
                    type="button"
                    onClick={() =>
                      drillToReviews({ venue: venue.label, venueLabel: venue.label })
                    }
                    className="group block w-full text-left"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold text-primary group-hover:text-velvet">
                        <span className="mr-1.5 tabular-nums text-muted">{rankIdx + 1}.</span>
                        {venue.label}
                      </span>
                      <span className="shrink-0 font-bold tabular-nums text-secondary">
                        {venue.count}회
                      </span>
                    </div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-elevated">
                      <div
                        style={{ width: `${widthPct}%` }}
                        className="h-full rounded-full bg-velvet/75 transition-all group-hover:bg-velvet"
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {remainingVenuesCount > 0 && (
            <div className="mt-4 border-t border-subtle/80 pt-3">
              <button
                type="button"
                onClick={() => {
                  setShowAllVenues((prev) => {
                    if (prev) setVenueQuery('');
                    return !prev;
                  });
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-subtle bg-elevated/70 py-2 text-xs font-bold text-primary transition-colors hover:border-velvet/40 hover:bg-velvet/10 hover:text-velvet"
              >
                {showAllVenues ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    접기 (상위 {INITIAL_VENUES_COUNT}곳만 보기)
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    더보기 (1회 방문 포함 나머지 {remainingVenuesCount}곳 보기)
                  </>
                )}
              </button>
            </div>
          )}
        </section>

        {/* 우측: 3-D 자리 절약형 3탭 관극 인사이트 카드 */}
        <section className="min-w-0 rounded-2xl border border-subtle bg-surface p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-bold text-primary">
              <Sparkles className="h-4 w-4 text-spotlight" />
              <h2>관극 취향 · 인사이트</h2>
            </div>

            <div className="inline-flex rounded-xl border border-subtle bg-elevated p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setInsightTab('themes')}
                className={`rounded-lg px-2.5 py-1 transition-colors ${
                  insightTab === 'themes'
                    ? 'bg-velvet text-white'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                추천·테마
              </button>
              <button
                type="button"
                onClick={() => setInsightTab('entities')}
                className={`rounded-lg px-2.5 py-1 transition-colors ${
                  insightTab === 'entities'
                    ? 'bg-velvet text-white'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                단골 극단·창작진
              </button>
              <button
                type="button"
                onClick={() => setInsightTab('schedule')}
                className={`rounded-lg px-2.5 py-1 transition-colors ${
                  insightTab === 'schedule'
                    ? 'bg-velvet text-white'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                요일·시간
              </button>
            </div>
          </div>

          {insightTab === 'themes' && (
            <div className="mt-4 space-y-4">
              {/* 추천 성향 분포 바 + 클릭 드릴다운 */}
              <div className="space-y-2 rounded-xl border border-subtle bg-canvas/60 p-3.5">
                <div className="flex items-center justify-between text-xs font-bold text-primary">
                  <span>추천 성향 분포</span>
                  <span className="tabular-nums text-[11px] text-secondary">
                    {stats.ticketOnlyCount > 0
                      ? `후기 ${stats.reviewWithBodyCount}편 기준`
                      : `총 ${stats.totalReviews}편`}
                  </span>
                </div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-elevated">
                  {recPct.recommended > 0 && (
                    <div
                      style={{ width: `${recPct.recommended}%` }}
                      className="bg-status-ok"
                      title={`추천 ${stats.recommendationBreakdown.recommended}편`}
                    />
                  )}
                  {recPct.mixed > 0 && (
                    <div
                      style={{ width: `${recPct.mixed}%` }}
                      className="bg-spotlight"
                      title={`호불호·조건부 ${stats.recommendationBreakdown.mixed}편`}
                    />
                  )}
                  {recPct.not_recommended > 0 && (
                    <div
                      style={{ width: `${recPct.not_recommended}%` }}
                      className="bg-status-warn"
                      title={`비추천·아쉬움 ${stats.recommendationBreakdown.not_recommended}편`}
                    />
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => drillToReviews({ recommendation: 'recommended' })}
                    className="rounded-full bg-status-ok/15 px-2.5 py-1 font-bold text-status-ok hover:bg-status-ok/25 tabular-nums"
                  >
                    추천 {stats.recommendationBreakdown.recommended}편 ({recPct.recommended}%)
                  </button>
                  <button
                    type="button"
                    onClick={() => drillToReviews({ recommendation: 'mixed' })}
                    className="rounded-full bg-spotlight/15 px-2.5 py-1 font-bold text-spotlight hover:bg-spotlight/25 tabular-nums"
                  >
                    호불호·조건부 {stats.recommendationBreakdown.mixed}편 ({recPct.mixed}%)
                  </button>
                  <button
                    type="button"
                    onClick={() => drillToReviews({ recommendation: 'not_recommended' })}
                    className="rounded-full bg-status-warn/15 px-2.5 py-1 font-bold text-status-warn hover:bg-status-warn/25 tabular-nums"
                  >
                    아쉬움 {stats.recommendationBreakdown.not_recommended}편 (
                    {recPct.not_recommended}%)
                  </button>
                  <button
                    type="button"
                    onClick={() => drillToReviews({ recommendation: 'hidden_tags' })}
                    className="inline-flex items-center gap-1 rounded-full border border-subtle bg-surface px-2.5 py-1 font-semibold text-secondary hover:text-primary tabular-nums"
                  >
                    <Lock className="h-3 w-3" />
                    태그 비공개 {stats.recommendationBreakdown.hiddenHashtags}편
                  </button>
                </div>
              </div>

              {/* 핵심 테마 Top */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-primary">핵심 테마 키워드</span>
                  {rareThemeCount > 0 && (
                    <label className="flex cursor-pointer items-center gap-1 text-[11px] text-secondary">
                      <input
                        type="checkbox"
                        checked={includeRareThemes}
                        onChange={(e) => setIncludeRareThemes(e.target.checked)}
                        className="h-3.5 w-3.5 accent-velvet"
                      />
                      1회 테마 포함
                    </label>
                  )}
                </div>

                {visibleThemes.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted">
                    등록된 내부 테마가 없습니다.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {visibleThemes.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => drillToReviews({ theme: item.label })}
                        className="inline-flex items-center gap-1.5 rounded-full border border-subtle bg-elevated/70 px-3 py-1 text-xs font-semibold text-primary transition-colors hover:border-velvet/50 hover:bg-velvet/10 hover:text-velvet"
                      >
                        <span>{item.label}</span>
                        <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-secondary">
                          {item.count}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {insightTab === 'entities' && (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1 text-[11px] font-bold">
                  {(
                    [
                      ['all', '전체'],
                      ['troupe', '극단'],
                      ['director', '연출·작가'],
                      ['actor', '배우'],
                    ] as const
                  ).map(([roleKey, roleLabel]) => (
                    <button
                      key={roleKey}
                      type="button"
                      onClick={() => setEntityRole(roleKey)}
                      className={`rounded-full px-2.5 py-1 transition-colors ${
                        entityRole === roleKey
                          ? 'bg-velvet text-white'
                          : 'border border-subtle bg-elevated text-secondary hover:text-primary'
                      }`}
                    >
                      {roleLabel}
                    </button>
                  ))}
                </div>

                {rareEntityCount > 0 && (
                  <label className="flex cursor-pointer items-center gap-1 text-[11px] text-secondary">
                    <input
                      type="checkbox"
                      checked={includeRareEntities}
                      onChange={(e) => setIncludeRareEntities(e.target.checked)}
                      className="h-3.5 w-3.5 accent-velvet"
                    />
                    1회 언급 포함
                  </label>
                )}
              </div>

              {visibleEntities.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted">
                  해당 분류의 선택 이유 기록이 없습니다.
                </p>
              ) : (
                <div className="space-y-2">
                  {visibleEntities.map((item, idx) => {
                    const maxEntity = Math.max(1, visibleEntities[0]?.count ?? 1);
                    const widthPct = Math.max(8, Math.round((item.count / maxEntity) * 100));
                    return (
                      <button
                        key={item.normalizedKey}
                        type="button"
                        onClick={() => drillToReviews({ entity: item.label })}
                        className="group block w-full text-left"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-semibold text-primary group-hover:text-velvet">
                            <span className="mr-1.5 tabular-nums text-muted">{idx + 1}.</span>
                            {item.label}
                          </span>
                          <span className="shrink-0 font-bold tabular-nums text-secondary">
                            {item.count}회
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-elevated">
                          <div
                            style={{ width: `${widthPct}%` }}
                            className="h-full rounded-full bg-spotlight/80 transition-all group-hover:bg-velvet"
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <p className="text-[11px] text-muted">
                <Users className="mr-1 inline h-3 w-3" />
                띄어쓰기 중복을 자동 합산하고 24자 초과 서술형 메모는 제외했습니다.
              </p>
            </div>
          )}

          {insightTab === 'schedule' && (
            <div className="mt-4 space-y-5">
              {/* 요일 분포 (월~일) */}
              <div>
                <div className="flex items-center justify-between text-xs font-bold text-primary">
                  <span>요일별 관극 분포</span>
                  <span className="text-[11px] font-medium text-secondary">월~일 기준</span>
                </div>
                <div className="mt-3 flex h-36 items-end gap-2">
                  {stats.weekdayCounts.map((wd) => {
                    const heightPct =
                      wd.count === 0
                        ? 4
                        : Math.max(12, Math.round((wd.count / maxWeekdayCount) * 100));
                    const isWeekend = wd.dayIndex >= 5;
                    return (
                      <div key={wd.label} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                        <span className="text-[11px] font-bold tabular-nums text-primary">
                          {wd.count}
                        </span>
                        <div className="flex h-24 w-full items-end justify-center">
                          <div
                            style={{ height: `${heightPct}%` }}
                            className={`w-full max-w-[32px] rounded-t-lg ${
                              wd.count === 0
                                ? 'bg-elevated'
                                : isWeekend
                                  ? 'bg-velvet/85'
                                  : 'bg-spotlight/75'
                            }`}
                          />
                        </div>
                        <span
                          className={`text-[11px] font-bold ${
                            isWeekend ? 'text-velvet' : 'text-secondary'
                          }`}
                        >
                          {wd.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 시간대 (낮공 vs 밤공) */}
              <div className="space-y-2 rounded-xl border border-subtle bg-canvas/60 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-primary">
                  <Clock className="h-3.5 w-3.5 text-spotlight" />
                  공연 시간대 비율
                </div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-elevated">
                  <div
                    style={{
                      width: `${Math.round((stats.timeSlotCounts.matinee / slotTotal) * 100)}%`,
                    }}
                    className="bg-spotlight"
                  />
                  <div
                    style={{
                      width: `${Math.round((stats.timeSlotCounts.evening / slotTotal) * 100)}%`,
                    }}
                    className="bg-velvet"
                  />
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] font-semibold tabular-nums text-secondary">
                  <span className="text-spotlight">
                    낮공(~16:59): {stats.timeSlotCounts.matinee}편 (
                    {Math.round((stats.timeSlotCounts.matinee / slotTotal) * 100)}%)
                  </span>
                  <span className="text-velvet">
                    저녁공(17:00~): {stats.timeSlotCounts.evening}편 (
                    {Math.round((stats.timeSlotCounts.evening / slotTotal) * 100)}%)
                  </span>
                  {stats.timeSlotCounts.other > 0 && (
                    <span>시간 미기재: {stats.timeSlotCounts.other}편</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* N차 재관람 작품 (4. 부제/띄어쓰기 정규화 + 전용 제목 필터 + 날짜 칩 즉시 상세 열람) */}
      <section className="rounded-2xl border border-subtle bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-bold text-primary">
            <Sparkles className="h-4 w-4 text-spotlight" />
            <h2>N차 재관람 작품</h2>
          </div>
          <span className="text-[11px] text-muted">
            작품 클릭 → 전체 회차 모아보기 · 날짜 클릭 → 해당 후기 바로 열기
          </span>
        </div>
        {stats.rewatchedPlays.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted">
            아직 2회 이상 관람한 작품이 없습니다.
          </p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {stats.rewatchedPlays.map((group) => (
              <div
                key={group.titleKey}
                role="button"
                tabIndex={0}
                onClick={() =>
                  drillToReviews({
                    titleGroupKey: group.titleKey,
                    titleGroupLabel: group.title,
                  })
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    drillToReviews({
                      titleGroupKey: group.titleKey,
                      titleGroupLabel: group.title,
                    });
                  }
                }}
                className="flex min-w-0 cursor-pointer flex-col justify-between rounded-2xl border border-subtle bg-canvas/60 p-4 text-left transition-colors hover:border-spotlight/60 focus:outline-none focus:ring-2 focus:ring-spotlight/40"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-primary">{group.title}</h3>
                    <span className="shrink-0 rounded-full bg-spotlight/15 px-2 py-0.5 text-[11px] font-bold tabular-nums text-spotlight">
                      {group.count}회
                    </span>
                  </div>
                  {group.variantTitles.length > 1 && (
                    <p className="mt-1 truncate text-[10px] text-muted" title={group.variantTitles.join(' · ')}>
                      표기 통합: {group.variantTitles.join(' · ')}
                    </p>
                  )}
                </div>

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {group.reviews.map((rev) => (
                    <button
                      key={rev.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openSpecificReview(rev.id);
                      }}
                      title={`${rev.title} (${rev.dateUncertain ? rev.performancePeriod || rev.watchedDate || '날짜 미정' : rev.watchedDate}) 상세 바로 열기`}
                      className="rounded-md border border-subtle bg-elevated px-2 py-0.5 text-[10px] font-semibold tabular-nums text-secondary transition-colors hover:border-velvet/50 hover:bg-velvet/10 hover:text-velvet"
                    >
                      {rev.dateUncertain
                        ? rev.watchedDate
                          ? `${rev.watchedDate.slice(0, 4)} (미정)`
                          : '날짜 미정'
                        : rev.watchedDate}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
        </>
      )}
    </div>
  );
}
