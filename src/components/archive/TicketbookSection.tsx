import {
  Armchair,
  Check,
  Coins,
  ExternalLink,
  Image as ImageIcon,
  Pencil,
  Search,
  Ticket,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { PhotoLightbox, ReviewPhotoThumb } from '@/components/common/PhotoLightbox';
import { computeTicketAnalytics } from '@/services/analytics/ticketAnalytics';
import { compactText, extractInitialConsonants } from '@/services/search/hybridSearch';
import { useTheaterStore } from '@/store/useTheaterStore';
import { formatTicketPrice } from '@/types/reviewHelpers';
import type { TheaterReview } from '@/types/schema';

type TicketbookSubTab = 'gallery' | 'seats' | 'spend';

interface TicketbookSectionProps {
  reviews: TheaterReview[];
  onOpenReview: (reviewId: string) => void;
}

function matchesSearch(target: string, query: string): boolean {
  const qCompact = compactText(query);
  if (!qCompact) return true;
  const qCho = extractInitialConsonants(query);
  return (
    compactText(target).includes(qCompact) ||
    (qCho.length > 0 && extractInitialConsonants(target).includes(qCho))
  );
}

export function TicketbookSection({ reviews, onOpenReview }: TicketbookSectionProps) {
  const updateReviewSeatNote = useTheaterStore((s) => s.updateReviewSeatNote);
  const showToast = useTheaterStore((s) => s.showToast);

  const [subTab, setSubTab] = useState<TicketbookSubTab>('gallery');
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [onlyNotedSeats, setOnlyNotedSeats] = useState(false);

  // 라이트박스 상태 (티켓북 갤러리에서 스캔본 확대 감상)
  const [lightboxIds, setLightboxIds] = useState<string[]>([]);
  const [lightboxFileId, setLightboxFileId] = useState<string | null>(null);

  // 인라인 좌석 시야 메모 편집 상태
  const [editingSeatReviewId, setEditingSeatReviewId] = useState<string | null>(null);
  const [seatNoteDraft, setSeatNoteDraft] = useState('');
  const [savingSeatNote, setSavingSeatNote] = useState(false);

  const analytics = useMemo(
    () =>
      computeTicketAnalytics(reviews, {
        year: selectedYear === 'all' ? null : selectedYear,
      }),
    [reviews, selectedYear],
  );

  const filteredGallery = useMemo(() => {
    if (!query.trim()) return analytics.galleryItems;
    return analytics.galleryItems.filter((item) =>
      matchesSearch(
        `${item.review.title} ${item.review.venue} ${item.seatSummary} ${item.seatNote}`,
        query,
      ),
    );
  }, [analytics.galleryItems, query]);

  const filteredVenueSeats = useMemo(() => {
    return analytics.venueSeatGroups
      .map((group) => {
        const groupMatched = matchesSearch(group.venueLabel, query);
        const entries = group.entries.filter((entry) => {
          if (onlyNotedSeats && !entry.seatNote) return false;
          if (!query.trim()) return true;
          return (
            groupMatched ||
            matchesSearch(`${entry.title} ${entry.seat} ${entry.seatGrade} ${entry.seatNote}`, query)
          );
        });
        return { ...group, entries };
      })
      .filter((group) => group.entries.length > 0);
  }, [analytics.venueSeatGroups, query, onlyNotedSeats]);

  const maxYearSpend = Math.max(1, ...analytics.spend.yearlySpend.map((y) => y.totalSpend));

  const startEditingSeatNote = (reviewId: string, currentNote: string) => {
    setEditingSeatReviewId(reviewId);
    setSeatNoteDraft(currentNote);
  };

  const handleSaveSeatNote = async (reviewId: string) => {
    if (savingSeatNote) return;
    setSavingSeatNote(true);
    try {
      await updateReviewSeatNote(reviewId, seatNoteDraft);
      setEditingSeatReviewId(null);
      showToast('좌석 시야 메모를 저장했습니다.', 'ok');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '좌석 시야 메모 저장 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setSavingSeatNote(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 상단 요약 KPI 3종 */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-subtle bg-surface p-4 shadow-card">
          <div className="flex items-center justify-between text-xs font-semibold text-secondary">
            <span>티켓북 스캔 사진</span>
            <Ticket className="h-4 w-4 text-velvet" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-primary">
            {analytics.totalTicketsWithPhoto}
            <span className="ml-1 text-xs font-medium text-muted">장(기록)</span>
          </div>
          <p className="mt-1 text-[11px] text-muted">
            {selectedYear === 'all' ? '전체 기간 기준' : `${selectedYear}년 기준`}
          </p>
        </div>

        <div className="rounded-2xl border border-subtle bg-surface p-4 shadow-card">
          <div className="flex items-center justify-between text-xs font-semibold text-secondary">
            <span>기록된 좌석 · 시야 메모</span>
            <Armchair className="h-4 w-4 text-spotlight" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-primary">
            {analytics.totalSeatsRecorded}
            <span className="ml-1 text-xs font-medium text-muted">석</span>
          </div>
          <p className="mt-1 text-[11px] tabular-nums text-muted">
            공연장 {analytics.venueSeatGroups.length}곳 · 시야 메모 {analytics.totalSeatNotes}건
          </p>
        </div>

        <div className="rounded-2xl border border-subtle bg-surface p-4 shadow-card">
          <div className="flex items-center justify-between text-xs font-semibold text-secondary">
            <span>티켓 실결제 합계</span>
            <Coins className="h-4 w-4 text-velvet" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-primary">
            {analytics.spend.totalSpend.toLocaleString('ko-KR')}
            <span className="ml-0.5 text-xs font-medium text-muted">원</span>
          </div>
          <p className="mt-1 text-[11px] tabular-nums text-muted">
            유료 {analytics.spend.paidCount}회 평균{' '}
            {analytics.spend.averagePaidPrice.toLocaleString('ko-KR')}원
            {analytics.spend.freeCount > 0 ? ` · 무료/초대 ${analytics.spend.freeCount}회` : ''}
          </p>
        </div>
      </section>

      {/* 서브 탭 & 연도·검색 필터 바 */}
      <section className="space-y-3 rounded-2xl border border-subtle bg-surface p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="티켓북 세부 보기"
            className="inline-flex flex-wrap gap-1 rounded-xl border border-subtle bg-elevated p-1"
          >
            {(
              [
                ['gallery', '티켓북 갤러리', ImageIcon],
                ['seats', '극장별 좌석 시야', Armchair],
                ['spend', '연간 티켓 지출', Coins],
              ] as Array<[TicketbookSubTab, string, typeof ImageIcon]>
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={subTab === id}
                onClick={() => setSubTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                  subTab === id
                    ? 'bg-velvet text-white shadow-sm'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {analytics.availableYears.length > 0 && (
            <select
              aria-label="티켓북 연도 선택"
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="rounded-xl border border-subtle bg-elevated px-3 py-1.5 text-base font-bold tabular-nums text-primary focus:border-velvet focus:outline-none sm:text-xs"
            >
              <option value="all">전체 연도</option>
              {analytics.availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}년
                </option>
              ))}
            </select>
          )}
        </div>

        {subTab !== 'spend' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-subtle bg-elevated/60 px-3 py-1.5 focus-within:border-velvet">
              <Search className="h-3.5 w-3.5 shrink-0 text-secondary" />
              <input
                type="search"
                aria-label={subTab === 'gallery' ? '티켓북 검색' : '공연장 · 좌석 검색'}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  subTab === 'gallery'
                    ? '작품명·공연장·좌석·초성으로 티켓 찾기...'
                    : '공연장명(예: 명동예술극장)·열·구역·시야 키워드 검색...'
                }
                className="w-full min-w-0 bg-transparent text-base text-primary placeholder:text-muted focus:outline-none sm:text-xs"
              />
              {query && (
                <button
                  type="button"
                  aria-label="검색어 지우기"
                  onClick={() => setQuery('')}
                  className="text-muted hover:text-primary"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {subTab === 'seats' && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-subtle bg-elevated/60 px-3 py-1.5 text-xs font-semibold text-primary">
                <input
                  type="checkbox"
                  checked={onlyNotedSeats}
                  onChange={(e) => setOnlyNotedSeats(e.target.checked)}
                  className="h-3.5 w-3.5 accent-velvet"
                />
                시야 메모 있는 좌석만
              </label>
            )}
          </div>
        )}
      </section>

      {/* 1) 티켓북 갤러리 */}
      {subTab === 'gallery' && (
        <section aria-label="티켓북 갤러리" className="space-y-3">
          {filteredGallery.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-subtle bg-surface p-10 text-center">
              <Ticket className="mx-auto h-7 w-7 text-muted" />
              <p className="mt-2 text-xs font-semibold text-secondary">
                {query.trim()
                  ? '검색 조건과 일치하는 티켓 사진이 없습니다.'
                  : '등록된 실물 티켓 사진이 아직 없습니다. 상단 티켓 스캔 버튼으로 첫 티켓을 크롭해 보세요.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {filteredGallery.map((item) => (
                <article
                  key={item.review.id}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card transition-colors hover:border-velvet/40"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setLightboxIds(item.ticketPhotoIds);
                      setLightboxFileId(item.coverPhotoId);
                    }}
                    className="relative aspect-[4/3] w-full overflow-hidden bg-elevated/80"
                    aria-label={`${item.review.title} 티켓 크게 보기`}
                  >
                    <ReviewPhotoThumb
                      fileId={item.coverPhotoId}
                      alt={`${item.review.title} 실물 티켓`}
                      sizeClass="h-full w-full rounded-none border-0"
                    />
                    {item.ticketPhotoIds.length > 1 && (
                      <span className="absolute right-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-bold text-white tabular-nums">
                        {item.ticketPhotoIds.length}장
                      </span>
                    )}
                    {!item.hasReview && (
                      <span className="absolute left-2 top-2 rounded-full bg-velvet/90 px-2 py-0.5 text-[10px] font-bold text-white">
                        후기 대기
                      </span>
                    )}
                  </button>

                  <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                    <div className="min-w-0 space-y-1">
                      <h3 className="line-clamp-1 text-xs font-bold text-primary">
                        {item.review.title}
                      </h3>
                      <p className="truncate text-[11px] tabular-nums text-secondary">
                        {item.review.dateUncertain
                          ? item.review.performancePeriod || item.review.watchedDate || '날짜 미정'
                          : item.review.watchedDate}{' '}
                        · {item.review.venue}
                      </p>
                      {(item.seatSummary || item.priceLabel) && (
                        <p className="truncate text-[11px] text-muted">
                          {[item.seatSummary, item.priceLabel].filter(Boolean).join(' · ')}
                        </p>
                      )}
                      {item.seatNote && (
                        <p className="line-clamp-2 rounded-lg bg-spotlight/10 px-2 py-1 text-[10px] font-medium text-spotlight">
                          시야: {item.seatNote}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenReview(item.review.id)}
                      className="inline-flex w-full items-center justify-center gap-1 rounded-xl border border-subtle bg-elevated px-2.5 py-1.5 text-[11px] font-bold text-primary transition-colors hover:border-velvet/40 hover:text-velvet"
                    >
                      <ExternalLink className="h-3 w-3" />
                      상세 보기
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 2) 극장별 좌석 시야 도감 */}
      {subTab === 'seats' && (
        <section aria-label="극장별 좌석 시야 도감" className="space-y-3">
          {filteredVenueSeats.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-subtle bg-surface p-10 text-center">
              <Armchair className="mx-auto h-7 w-7 text-muted" />
              <p className="mt-2 text-xs font-semibold text-secondary">
                {onlyNotedSeats
                  ? '시야 메모가 입력된 좌석이 아직 없습니다. 아래 필터를 해제하고 좌석에 시야 메모를 남겨 보세요.'
                  : '기록된 좌석 정보가 아직 없습니다.'}
              </p>
            </div>
          ) : (
            filteredVenueSeats.map((group) => (
              <div
                key={group.venueKey}
                className="overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-canvas/60 px-4 py-3">
                  <h3 className="text-sm font-bold text-primary">{group.venueLabel}</h3>
                  <span className="rounded-full bg-elevated px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-secondary">
                    좌석 {group.entries.length}건
                    {group.notedCount > 0 ? ` · 시야 메모 ${group.notedCount}건` : ''}
                  </span>
                </div>

                <div className="divide-y divide-subtle px-4">
                  {group.entries.map((entry) => {
                    const isEditing = editingSeatReviewId === entry.reviewId;
                    const priceText = formatTicketPrice(entry.price);

                    return (
                      <div key={entry.reviewId} className="space-y-2 py-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {entry.seatGrade && (
                                <span className="rounded-md bg-velvet/10 px-2 py-0.5 text-[11px] font-bold text-velvet">
                                  {entry.seatGrade}
                                </span>
                              )}
                              <span className="text-xs font-bold text-primary">
                                {entry.seat || '(좌석 미기재)'}
                              </span>
                              {priceText && (
                                <span className="text-[11px] tabular-nums text-muted">
                                  · {priceText}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-secondary tabular-nums">
                              {entry.title} ·{' '}
                              {entry.dateUncertain
                                ? entry.watchedDate
                                  ? `${entry.watchedDate.slice(0, 4)} (미정)`
                                  : '날짜 미정'
                                : entry.watchedDate}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {!isEditing && (
                              <button
                                type="button"
                                onClick={() => startEditingSeatNote(entry.reviewId, entry.seatNote)}
                                className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-elevated px-2.5 py-1 text-[11px] font-bold text-secondary hover:border-spotlight/40 hover:text-primary"
                              >
                                <Pencil className="h-3 w-3" />
                                {entry.seatNote ? '시야 수정' : '시야 메모'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenReview(entry.reviewId)}
                              className="rounded-lg border border-subtle bg-surface px-2.5 py-1 text-[11px] font-bold text-secondary hover:text-velvet"
                            >
                              상세
                            </button>
                          </div>
                        </div>

                        {isEditing ? (
                          <div className="space-y-2 rounded-xl border border-spotlight/40 bg-spotlight/5 p-3">
                            <textarea
                              aria-label={`${entry.title} 좌석 시야 메모`}
                              rows={2}
                              maxLength={400}
                              value={seatNoteDraft}
                              onChange={(e) => setSeatNoteDraft(e.target.value)}
                              placeholder="예: 단차 양호, 중앙 시야 쾌적 / 앞사람 머리 간섭 약간"
                              className="w-full rounded-xl border border-subtle bg-surface px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:outline-none sm:text-xs"
                            />
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingSeatReviewId(null)}
                                className="rounded-lg border border-subtle bg-surface px-3 py-1 text-xs font-semibold text-secondary"
                              >
                                취소
                              </button>
                              <button
                                type="button"
                                disabled={savingSeatNote}
                                onClick={() => void handleSaveSeatNote(entry.reviewId)}
                                className="inline-flex items-center gap-1 rounded-lg bg-velvet px-3 py-1 text-xs font-bold text-white hover:bg-velvet-hover disabled:opacity-50"
                              >
                                <Check className="h-3.5 w-3.5" />
                                {savingSeatNote ? '저장 중...' : '저장'}
                              </button>
                            </div>
                          </div>
                        ) : entry.seatNote ? (
                          <p className="rounded-xl bg-spotlight/10 px-3 py-2 text-xs leading-relaxed text-primary">
                            {entry.seatNote}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {/* 3) 연간 티켓 지출 분석 */}
      {subTab === 'spend' && (
        <section aria-label="연간 티켓 지출 분석" className="space-y-4">
          {analytics.spend.pricedCount === 0 ? (
            <div className="rounded-2xl border border-dashed border-subtle bg-surface p-10 text-center">
              <Coins className="mx-auto h-7 w-7 text-muted" />
              <p className="mt-2 text-xs font-semibold text-secondary">
                결제 금액이 입력된 티켓 기록이 아직 없습니다.
              </p>
            </div>
          ) : (
            <>
              {/* 연도별 지출 막대 차트 */}
              <div className="rounded-2xl border border-subtle bg-surface p-5 shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-primary">연도별 티켓 실결제 추이</h3>
                  {analytics.spend.maxPriceReview && (
                    <button
                      type="button"
                      onClick={() => onOpenReview(analytics.spend.maxPriceReview!.reviewId)}
                      className="text-[11px] font-semibold text-secondary hover:text-velvet tabular-nums"
                    >
                      최고가: {analytics.spend.maxPriceReview.title} (
                      {analytics.spend.maxPriceReview.price.toLocaleString('ko-KR')}원)
                    </button>
                  )}
                </div>

                <div className="mt-4 space-y-2.5">
                  {analytics.spend.yearlySpend.map((bucket) => {
                    const pct = Math.max(4, Math.round((bucket.totalSpend / maxYearSpend) * 100));
                    return (
                      <div key={bucket.year} className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                          <span className="font-bold text-primary">
                            {bucket.year === '연도 미상' ? bucket.year : `${bucket.year}년`}
                          </span>
                          <span className="text-secondary">
                            <strong className="text-primary">
                              {bucket.totalSpend.toLocaleString('ko-KR')}원
                            </strong>{' '}
                            · 유료 {bucket.paidCount}회 (평균{' '}
                            {bucket.averagePaidPrice.toLocaleString('ko-KR')}원)
                            {bucket.freeCount > 0 ? ` · 무료 ${bucket.freeCount}회` : ''}
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-elevated">
                          <div
                            style={{ width: `${pct}%` }}
                            className="h-full rounded-full bg-velvet/85 transition-all"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 예매처 / 좌석 등급 / 권종·할인 분포 */}
              <div className="grid gap-4 lg:grid-cols-3">
                {[
                  {
                    title: '예매처별 지출',
                    items: analytics.spend.byBookingChannel,
                    emptyText: '예매처 정보 없음',
                  },
                  {
                    title: '좌석 등급별 평균가',
                    items: analytics.spend.bySeatGrade,
                    emptyText: '좌석 등급 정보 없음',
                  },
                  {
                    title: '권종 · 할인별 활용',
                    items: analytics.spend.byDiscountType,
                    emptyText: '할인·권종 정보 없음',
                  },
                ].map((panel) => (
                  <div
                    key={panel.title}
                    className="rounded-2xl border border-subtle bg-surface p-4 shadow-card"
                  >
                    <h4 className="text-xs font-bold text-primary">{panel.title}</h4>
                    {panel.items.length === 0 ? (
                      <p className="mt-4 text-center text-[11px] text-muted">{panel.emptyText}</p>
                    ) : (
                      <ul className="mt-3 divide-y divide-subtle text-xs">
                        {panel.items.map((item) => (
                          <li
                            key={item.label}
                            className="flex items-center justify-between gap-2 py-2 tabular-nums"
                          >
                            <span className="truncate font-semibold text-primary">
                              {item.label}
                            </span>
                            <span className="shrink-0 text-[11px] text-secondary">
                              {item.count}회 · {item.totalSpend.toLocaleString('ko-KR')}원
                              {item.averagePrice > 0
                                ? ` (평균 ${item.averagePrice.toLocaleString('ko-KR')}원)`
                                : ''}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      <PhotoLightbox
        fileId={lightboxFileId}
        fileIds={lightboxIds}
        initialIndex={lightboxFileId ? Math.max(0, lightboxIds.indexOf(lightboxFileId)) : 0}
        alt="실물 티켓 사진"
        onClose={() => setLightboxFileId(null)}
      />
    </div>
  );
}
