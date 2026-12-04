import { Building2, Calendar, History, Sparkles, Ticket, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { computeArchiveStats } from '@/services/analytics/archiveCalculator';
import { DEFAULT_SEARCH_FILTER, useTheaterStore } from '@/store/useTheaterStore';

export function ArchivePage() {
  const navigate = useNavigate();
  const reviews = useTheaterStore((s) => s.db?.reviews ?? []);
  const setSearchFilter = useTheaterStore((s) => s.setSearchFilter);

  const [monthlyYearScope, setMonthlyYearScope] = useState<string>('all');

  const stats = useMemo(
    () =>
      computeArchiveStats(reviews, {
        selectedYear: monthlyYearScope === 'all' ? null : monthlyYearScope,
      }),
    [reviews, monthlyYearScope],
  );

  const drillToReviews = (patch: Partial<typeof DEFAULT_SEARCH_FILTER>) => {
    setSearchFilter({
      ...DEFAULT_SEARCH_FILTER,
      ...patch,
    });
    navigate('/');
  };

  const maxYearCount = Math.max(1, ...stats.yearlyCounts.map((y) => y.count));
  const maxMonthCount = Math.max(1, ...stats.monthlyCounts.map((m) => m.count));
  const maxVenueCount = Math.max(1, ...stats.topVenues.map((v) => v.count));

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

        <div className="rounded-2xl border border-subtle bg-surface p-4 shadow-card">
          <div className="flex items-center justify-between text-xs font-semibold text-secondary">
            <span>방문 공연장</span>
            <Building2 className="h-4 w-4 text-velvet" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-primary">
            {stats.uniqueVenues}
            <span className="ml-1 text-xs font-medium text-muted">곳</span>
          </div>
          <p className="mt-1 text-[11px] text-muted">홀·관 단위 집계</p>
        </div>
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

      {/* 최다 방문 공연장 Top 10 & 최다 언급 극단/인물 */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center gap-1.5 text-sm font-bold text-primary">
            <Building2 className="h-4 w-4 text-velvet" />
            최다 방문 공연장 Top 10
          </div>
          {stats.topVenues.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted">공연장 기록이 없습니다.</p>
          ) : (
            <div className="mt-4 space-y-2.5">
              {stats.topVenues.map((venue, idx) => {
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
                        <span className="mr-1.5 tabular-nums text-muted">{idx + 1}.</span>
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
        </section>

        <section className="rounded-2xl border border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center gap-1.5 text-sm font-bold text-primary">
            <Users className="h-4 w-4 text-velvet" />
            최다 언급 극단 · 연출 · 배우
          </div>
          {stats.topPeopleAndTroupes.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted">선택 이유 기록이 없습니다.</p>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2">
              {stats.topPeopleAndTroupes.map((item) => (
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
