import {
  Building2,
  Calendar,
  ChevronDown,
  ChevronUp,
  History,
  Search,
  Sparkles,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { computeArchiveStats, type CountItem } from '@/services/analytics/archiveCalculator';
import { compactText, extractInitialConsonants } from '@/services/search/hybridSearch';
import { DEFAULT_SEARCH_FILTER, useTheaterStore } from '@/store/useTheaterStore';

const INITIAL_VENUES_COUNT = 10;
const INITIAL_ENTITIES_COUNT = 12;

function filterCountItems(items: CountItem[], query: string): CountItem[] {
  const qCompact = compactText(query);
  const qCho = extractInitialConsonants(query);
  if (!qCompact) return items;
  return items.filter((item) => {
    const labelCompact = compactText(item.label);
    return (
      labelCompact.includes(qCompact) ||
      (qCho.length > 0 && extractInitialConsonants(item.label).includes(qCho))
    );
  });
}

export function ArchivePage() {
  const navigate = useNavigate();
  const reviews = useTheaterStore((s) => s.db?.reviews ?? []);
  const setSearchFilter = useTheaterStore((s) => s.setSearchFilter);

  const [monthlyYearScope, setMonthlyYearScope] = useState<string>('all');
  const [showAllVenues, setShowAllVenues] = useState(false);
  const [venueQuery, setVenueQuery] = useState('');
  const [showAllEntities, setShowAllEntities] = useState(false);
  const [entityQuery, setEntityQuery] = useState('');

  const venuesSectionRef = useRef<HTMLElement | null>(null);

  const stats = useMemo(
    () =>
      computeArchiveStats(reviews, {
        selectedYear: monthlyYearScope === 'all' ? null : monthlyYearScope,
      }),
    [reviews, monthlyYearScope],
  );

  const visibleVenues = useMemo(() => {
    if (!showAllVenues) return stats.allVenues.slice(0, INITIAL_VENUES_COUNT);
    return filterCountItems(stats.allVenues, venueQuery);
  }, [stats.allVenues, showAllVenues, venueQuery]);

  const visibleEntities = useMemo(() => {
    if (!showAllEntities) return stats.allPeopleAndTroupes.slice(0, INITIAL_ENTITIES_COUNT);
    return filterCountItems(stats.allPeopleAndTroupes, entityQuery);
  }, [stats.allPeopleAndTroupes, showAllEntities, entityQuery]);

  const drillToReviews = (patch: Partial<typeof DEFAULT_SEARCH_FILTER>) => {
    setSearchFilter({
      ...DEFAULT_SEARCH_FILTER,
      ...patch,
    });
    navigate('/');
  };

  const maxYearCount = Math.max(1, ...stats.yearlyCounts.map((y) => y.count));
  const maxMonthCount = Math.max(1, ...stats.monthlyCounts.map((m) => m.count));
  const maxVenueCount = Math.max(1, ...stats.allVenues.map((v) => v.count));

  const remainingVenuesCount = Math.max(0, stats.allVenues.length - INITIAL_VENUES_COUNT);
  const remainingEntitiesCount = Math.max(
    0,
    stats.allPeopleAndTroupes.length - INITIAL_ENTITIES_COUNT,
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold tracking-tight text-primary sm:text-xl">관극 아카이브</h1>
        <p className="mt-0.5 text-xs text-secondary">
          각 연도·공연장·극단·N차 항목을 클릭하면 해당 후기 목록으로 즉시 이동합니다.
        </p>
      </div>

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
          <p className="mt-1 text-[11px] text-muted">클릭해 전체 공연장 펼치기</p>
        </button>
      </section>

      {/* 연도별 & 월별 추이 */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-primary">연도별 관극 추이</h2>
            <span className="text-[11px] text-muted">막대 클릭 → 연도 필터</span>
          </div>

          {stats.yearlyCounts.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted">데이터가 아직 없습니다.</p>
          ) : (
            <div className="mt-5 flex h-44 items-end gap-3">
              {stats.yearlyCounts.map((item) => {
                const heightPct = Math.max(8, Math.round((item.count / maxYearCount) * 100));
                return (
                  <button
                    key={item.year}
                    type="button"
                    onClick={() => drillToReviews({ year: item.year })}
                    className="group flex flex-1 flex-col items-center gap-1.5"
                    title={`${item.year}년 ${item.count}편 보기`}
                  >
                    <span className="text-xs font-bold tabular-nums text-primary">
                      {item.count}
                    </span>
                    <div className="flex h-32 w-full items-end justify-center">
                      <div
                        style={{ height: `${heightPct}%` }}
                        className="w-full max-w-[44px] rounded-t-xl bg-velvet/80 transition-all group-hover:bg-velvet"
                      />
                    </div>
                    <span className="text-[11px] font-semibold tabular-nums text-secondary">
                      {item.year}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-primary">월별 관극 분포</h2>
            <select
              aria-label="월별 추이 연도 선택"
              value={monthlyYearScope}
              onChange={(e) => setMonthlyYearScope(e.target.value)}
              className="rounded-lg border border-subtle bg-elevated px-2.5 py-1 text-xs font-semibold text-primary focus:outline-none"
            >
              <option value="all">전체 연도 합산</option>
              {[...stats.yearlyCounts].reverse().map((y) => (
                <option key={y.year} value={y.year}>
                  {y.year}년
                </option>
              ))}
            </select>
          </div>

          <div className="mt-5 flex h-44 items-end gap-1.5">
            {stats.monthlyCounts.map((item) => {
              const heightPct =
                item.count === 0 ? 3 : Math.max(10, Math.round((item.count / maxMonthCount) * 100));
              return (
                <div key={item.month} className="flex flex-1 flex-col items-center gap-1.5">
                  <span className="text-[10px] font-bold tabular-nums text-secondary">
                    {item.count > 0 ? item.count : ''}
                  </span>
                  <div className="flex h-32 w-full items-end justify-center">
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full rounded-t-lg transition-all ${
                        item.count > 0 ? 'bg-spotlight/80' : 'bg-elevated'
                      }`}
                    />
                  </div>
                  <span className="text-[10px] font-medium text-muted">
                    {item.month.replace('월', '')}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* 최다 방문 공연장 (Top 10 기본 + 1회 포함 전체 더보기) & 최다 언급 극단/인물 (상위 12 기본 + 전체 더보기) */}
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <section
          ref={venuesSectionRef}
          className="rounded-2xl border border-subtle bg-surface p-5 shadow-card"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-bold text-primary">
              <Building2 className="h-4 w-4 text-velvet" />
              <h2>{showAllVenues ? '방문 공연장 전체' : '최다 방문 공연장 Top 10'}</h2>
            </div>
            <span className="rounded-full bg-elevated px-2 py-0.5 text-[11px] font-bold tabular-nums text-secondary">
              총 {stats.allVenues.length}곳
            </span>
          </div>

          {showAllVenues && stats.allVenues.length > INITIAL_VENUES_COUNT && (
            <div className="relative mt-3 flex items-center rounded-xl border border-subtle bg-elevated/60 px-3 py-1.5 focus-within:border-velvet/60">
              <Search className="mr-2 h-3.5 w-3.5 shrink-0 text-muted" />
              <input
                type="search"
                value={venueQuery}
                onChange={(e) => setVenueQuery(e.target.value)}
                placeholder="공연장 이름·초성 빠른 필터..."
                aria-label="공연장 목록 필터"
                className="w-full bg-transparent text-xs text-primary placeholder:text-muted focus:outline-none"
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

          {stats.allVenues.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted">공연장 기록이 없습니다.</p>
          ) : visibleVenues.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted">일치하는 공연장이 없습니다.</p>
          ) : (
            <div
              className={`mt-4 space-y-2.5 ${
                showAllVenues ? 'max-h-[420px] overflow-y-auto pr-1' : ''
              }`}
            >
              {visibleVenues.map((venue) => {
                const rankIdx = stats.allVenues.findIndex((v) => v.label === venue.label);
                const widthPct = Math.max(8, Math.round((venue.count / maxVenueCount) * 100));
                return (
                  <button
                    key={venue.label}
                    type="button"
                    onClick={() => drillToReviews({ venue: venue.label })}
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
                    접기 (Top {INITIAL_VENUES_COUNT}만 보기)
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

        <section className="rounded-2xl border border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-bold text-primary">
              <Users className="h-4 w-4 text-velvet" />
              <h2>
                {showAllEntities
                  ? '언급된 극단 · 연출 · 배우 전체'
                  : '최다 언급 극단 · 연출 · 배우'}
              </h2>
            </div>
            <span className="rounded-full bg-elevated px-2 py-0.5 text-[11px] font-bold tabular-nums text-secondary">
              총 {stats.allPeopleAndTroupes.length}건
            </span>
          </div>

          {showAllEntities && stats.allPeopleAndTroupes.length > INITIAL_ENTITIES_COUNT && (
            <div className="relative mt-3 flex items-center rounded-xl border border-subtle bg-elevated/60 px-3 py-1.5 focus-within:border-velvet/60">
              <Search className="mr-2 h-3.5 w-3.5 shrink-0 text-muted" />
              <input
                type="search"
                value={entityQuery}
                onChange={(e) => setEntityQuery(e.target.value)}
                placeholder="극단·연출·배우 빠른 필터..."
                aria-label="극단·연출·배우 목록 필터"
                className="w-full bg-transparent text-xs text-primary placeholder:text-muted focus:outline-none"
              />
              {entityQuery && (
                <button
                  type="button"
                  onClick={() => setEntityQuery('')}
                  aria-label="극단·연출·배우 필터 지우기"
                  className="rounded-full p-0.5 text-muted hover:text-primary"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {stats.allPeopleAndTroupes.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted">선택 이유 기록이 없습니다.</p>
          ) : visibleEntities.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted">일치하는 항목이 없습니다.</p>
          ) : (
            <div
              className={`mt-4 flex flex-wrap gap-2 ${
                showAllEntities ? 'max-h-[420px] overflow-y-auto pr-1' : ''
              }`}
            >
              {visibleEntities.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => drillToReviews({ entity: item.label })}
                  className="inline-flex items-center gap-1.5 rounded-full border border-subtle bg-elevated/70 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-velvet/50 hover:bg-velvet/10 hover:text-velvet"
                >
                  <span>{item.label}</span>
                  <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-secondary">
                    {item.count}
                  </span>
                </button>
              ))}
            </div>
          )}

          {remainingEntitiesCount > 0 && (
            <div className="mt-4 border-t border-subtle/80 pt-3">
              <button
                type="button"
                onClick={() => {
                  setShowAllEntities((prev) => {
                    if (prev) setEntityQuery('');
                    return !prev;
                  });
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-subtle bg-elevated/70 py-2 text-xs font-bold text-primary transition-colors hover:border-velvet/40 hover:bg-velvet/10 hover:text-velvet"
              >
                {showAllEntities ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    접기 (상위 {INITIAL_ENTITIES_COUNT}건만 보기)
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    더보기 (1회 언급 포함 나머지 {remainingEntitiesCount}건 보기)
                  </>
                )}
              </button>
            </div>
          )}
        </section>
      </div>

      {/* N차 재관람 작품 모아보기 */}
      <section className="rounded-2xl border border-subtle bg-surface p-5 shadow-card">
        <div className="flex items-center gap-1.5 text-sm font-bold text-primary">
          <Sparkles className="h-4 w-4 text-spotlight" />
          N차 재관람 작품 연대기
        </div>
        {stats.rewatchedPlays.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted">
            아직 2회 이상 관람한 작품이 없습니다.
          </p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {stats.rewatchedPlays.map((group) => (
              <button
                key={group.compactTitle}
                type="button"
                onClick={() => drillToReviews({ query: group.title })}
                className="flex flex-col justify-between rounded-2xl border border-subtle bg-canvas/60 p-4 text-left transition-colors hover:border-spotlight/60"
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-bold text-primary">{group.title}</h3>
                  <span className="shrink-0 rounded-full bg-spotlight/15 px-2 py-0.5 text-[11px] font-bold tabular-nums text-spotlight">
                    {group.count}회
                  </span>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1">
                  {group.reviews.map((rev) => (
                    <span
                      key={rev.id}
                      className="rounded-md bg-elevated px-2 py-0.5 text-[10px] tabular-nums text-secondary"
                    >
                      {rev.watchedDate}
                    </span>
                  ))}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
