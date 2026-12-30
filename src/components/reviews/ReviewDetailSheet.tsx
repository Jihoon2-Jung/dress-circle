import {
  ArrowLeftRight,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  History,
  ImagePlus,
  Loader2,
  Lock,
  PenSquare,
  Pencil,
  ScanLine,
  Ticket,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BottomSheet } from '@/components/common/BottomSheet';
import { PhotoLightbox, ReviewPhotoThumb } from '@/components/common/PhotoLightbox';
import { SortablePhotoGrid } from '@/components/common/SortablePhotoGrid';
import { SimilarReviewsPanel } from '@/components/reviews/SimilarReviewsPanel';
import { UncertainDateHelperPanel } from '@/components/reviews/UncertainDateHelperPanel';
import { getRewatchHistory } from '@/services/analytics/archiveCalculator';
import { copyTextToClipboard } from '@/services/formatter/clipboard';
import {
  formatDisplayWatchMeta,
  formatReviewForInstagram,
} from '@/services/formatter/instagramFormatter';
import { useTheaterStore } from '@/store/useTheaterStore';
import {
  formatTicketPrice,
  hasReviewBody,
  hasTicketData,
} from '@/types/reviewHelpers';
import type { TheaterEmbeddingIndex, TheaterReview } from '@/types/schema';

interface ReviewDetailSheetProps {
  review: TheaterReview | null;
  allReviews: TheaterReview[];
  embeddingIndex: TheaterEmbeddingIndex;
  maskPersonalCode: boolean;
  onClose: () => void;
  onSelectReview: (reviewId: string) => void;
  onEdit: (reviewId: string) => void;
  onRequestDelete: (review: TheaterReview) => void;
  uploadingPhotos?: boolean;
  uploadingTicketPhotos?: boolean;
  onQuickAddPhotos?: (review: TheaterReview) => Promise<void> | void;
  onQuickAddTicketPhotos?: (review: TheaterReview) => Promise<void> | void;
  onScanTicketForReview?: (review: TheaterReview) => void;
  onReorderPhotos?: (review: TheaterReview, nextPhotoFileIds: string[]) => Promise<void> | void;
  onCopied?: (title: string) => void;
  onCopyFailed?: () => void;
}

const RECOMMENDATION_BADGE: Record<
  NonNullable<TheaterReview['recommendationStatus']>,
  { label: string; className: string } | null
> = {
  recommended: { label: '추천', className: 'bg-status-ok/15 text-status-ok' },
  mixed: { label: '호불호·조건부', className: 'bg-spotlight/15 text-spotlight' },
  not_recommended: { label: '비추천·아쉬움', className: 'bg-status-warn/15 text-status-warn' },
  unspecified: null,
};

export function ReviewDetailSheet({
  review,
  allReviews,
  embeddingIndex,
  maskPersonalCode,
  onClose,
  onSelectReview,
  onEdit,
  onRequestDelete,
  uploadingPhotos = false,
  uploadingTicketPhotos = false,
  onQuickAddPhotos,
  onQuickAddTicketPhotos,
  onScanTicketForReview,
  onReorderPhotos,
  onCopied,
  onCopyFailed,
}: ReviewDetailSheetProps) {
  const updateReviewSeatNote = useTheaterStore((s) => s.updateReviewSeatNote);
  const showToast = useTheaterStore((s) => s.showToast);

  const [lightboxFileId, setLightboxFileId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [reorderingPhotos, setReorderingPhotos] = useState(false);
  const [draftPhotoOrder, setDraftPhotoOrder] = useState<string[]>([]);
  const [savingPhotoOrder, setSavingPhotoOrder] = useState(false);
  const [ticketDetailsOpen, setTicketDetailsOpen] = useState(false);
  const [editingSeatNote, setEditingSeatNote] = useState(false);
  const [seatNoteInput, setSeatNoteInput] = useState('');
  const [savingSeatNote, setSavingSeatNote] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  const reviewPhotoIdsKey = (review?.photoFileIds ?? []).join(',');

  useEffect(() => {
    setTicketDetailsOpen(false);
  }, [review?.id]);

  useEffect(() => {
    setCopied(false);
    setReorderingPhotos(false);
    setDraftPhotoOrder(review?.photoFileIds ?? []);
    setEditingSeatNote(false);
    setSeatNoteInput(review?.ticket?.seatNote ?? '');
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [review?.id, reviewPhotoIdsKey, review?.ticket?.seatNote]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const rewatchTimeline = useMemo(() => {
    if (!review) return [];
    const others = getRewatchHistory(allReviews, review.title, review.id);
    if (others.length === 0) return [];
    return [review, ...others].sort((a, b) => a.watchedDate.localeCompare(b.watchedDate));
  }, [review, allReviews]);

  if (!review) return null;

  const isReview = hasReviewBody(review);
  const hasTicket = hasTicketData(review.ticket);
  const ticket = review.ticket;
  const ticketPhotos = ticket?.photoFileIds ?? [];
  const visibleCollapsedTicketPhotos = ticketPhotos.slice(0, 2);
  const extraTicketPhotos = ticketPhotos.slice(2);
  const ticketPriceLabel = formatTicketPrice(ticket?.price);
  const hasTicketMeta = Boolean(
    ticket &&
      (ticket.seat ||
        ticket.seatGrade ||
        ticketPriceLabel ||
        ticket.discountType ||
        ticket.bookingChannel ||
        ticket.production ||
        (ticket.cast && ticket.cast.length > 0)),
  );
  const hasTicketExtraInfo = Boolean(hasTicketMeta || ticket?.seatNote);

  const recBadge = review.recommendationStatus
    ? RECOMMENDATION_BADGE[review.recommendationStatus]
    : null;

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(formatReviewForInstagram(review));
    if (ok) {
      setCopied(true);
      onCopied?.(review.title);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 1800);
    } else {
      onCopyFailed?.();
    }
  };

  const reviewPhotos = review.photoFileIds ?? [];
  const combinedLightboxPhotos = Array.from(
    new Set([...(reorderingPhotos ? draftPhotoOrder : reviewPhotos), ...ticketPhotos]),
  );
  const photoOrderChanged =
    reorderingPhotos &&
    draftPhotoOrder.length === reviewPhotos.length &&
    draftPhotoOrder.some((id, idx) => id !== reviewPhotos[idx]);

  const handleSavePhotoOrder = async () => {
    if (!onReorderPhotos || savingPhotoOrder) return;
    if (!photoOrderChanged) {
      setReorderingPhotos(false);
      return;
    }
    setSavingPhotoOrder(true);
    try {
      await onReorderPhotos(review, draftPhotoOrder);
      setReorderingPhotos(false);
    } catch {
      // 에러 토스트는 호출 측에서 표시 — 사용자가 정한 순서는 유지
    } finally {
      setSavingPhotoOrder(false);
    }
  };

  return (
    <>
      <BottomSheet
        open={Boolean(review)}
        onClose={onClose}
        title={review.title}
        subtitle={`${formatDisplayWatchMeta(review, maskPersonalCode)} · ${review.venue}`}
        maxWidthClass="md:max-w-2xl"
        scrollResetKey={review.id}
        footer={
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onRequestDelete(review)}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-status-danger/30 bg-status-danger/10 px-3 py-2 text-xs font-bold text-status-danger hover:bg-status-danger/20"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              삭제
            </button>

            <div className="flex shrink-0 items-center gap-2">
              {isReview ? (
                <>
                  <button
                    type="button"
                    onClick={() => onEdit(review.id)}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:bg-canvas"
                  >
                    <Pencil className="h-3.5 w-3.5 shrink-0" />
                    수정
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className={`inline-flex min-w-[92px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-bold text-white transition-colors ${
                      copied ? 'bg-status-ok' : 'bg-velvet hover:bg-velvet-hover'
                    }`}
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ClipboardCopy className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{copied ? '복사됨' : '복사'}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => onEdit(review.id)}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-velvet px-4 py-2 text-xs font-bold text-white hover:bg-velvet-hover"
                >
                  <PenSquare className="h-3.5 w-3.5 shrink-0" />
                  후기 작성하기
                </button>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-5">
          {/* 관람일 미확정 안내 · 날짜 추적 힌트 & 1클릭 날짜 입력 CTA */}
          {review.dateUncertain && (
            <div className="rounded-2xl border border-status-warn/35 bg-status-warn/10 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0 space-y-0.5 text-xs">
                  <div className="inline-flex items-center gap-1.5 font-bold text-status-warn">
                    <CalendarClock className="h-4 w-4 shrink-0" />
                    관람일 미확정 기록
                  </div>
                  <p className="text-[11px] text-secondary">
                    {review.performancePeriod
                      ? `파악된 공연기간: ${review.performancePeriod}`
                      : '파악된 공연기간 정보가 아직 없습니다.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onEdit(review.id)}
                  className="shrink-0 rounded-xl bg-status-warn px-3 py-1.5 text-xs font-bold text-white transition-opacity hover:opacity-90"
                >
                  날짜 입력하기
                </button>
              </div>
              {review.dateHint && (
                <div className="mt-2.5 border-t border-status-warn/20 pt-2.5">
                  <div className="mb-1 text-[11px] font-bold text-status-warn">날짜 추적 힌트</div>
                  <p className="whitespace-pre-line break-words text-xs leading-relaxed text-primary/90">
                    {review.dateHint.split(/(https?:\/\/[^\s,)]+)/g).map((part, idx): ReactNode =>
                      /^https?:\/\//.test(part) ? (
                        <a
                          key={idx}
                          href={part}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="break-all font-medium text-velvet underline decoration-velvet/40 underline-offset-2 hover:decoration-velvet"
                        >
                          {part}
                        </a>
                      ) : (
                        <span key={idx}>{part}</span>
                      ),
                    )}
                  </p>
                </div>
              )}
              <UncertainDateHelperPanel
                review={review}
                allReviews={allReviews}
                onSelectReview={onSelectReview}
              />
            </div>
          )}

          {/* N차 재관람 타임라인 */}
          {rewatchTimeline.length >= 2 && (
            <div className="rounded-2xl border border-spotlight/30 bg-spotlight/10 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-spotlight">
                <History className="h-4 w-4" />
                이 작품 N차 관람 기록 ({rewatchTimeline.length}회)
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {rewatchTimeline.map((entry, idx) => {
                  const isCurrent = entry.id === review.id;
                  const entryHasReview = hasReviewBody(entry);
                  const dateLabel = entry.dateUncertain
                    ? entry.watchedDate
                      ? `${entry.watchedDate.slice(0, 4)} (미정)`
                      : '날짜 미정'
                    : entry.watchedDate;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => onSelectReview(entry.id)}
                      className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors ${
                        isCurrent
                          ? 'bg-velvet text-white'
                          : 'border border-subtle bg-surface text-primary hover:border-velvet/40'
                      }`}
                    >
                      <span>
                        {idx + 1}회차 · {dateLabel}
                      </span>
                      {!entryHasReview && (
                        <Ticket
                          className={`h-3 w-3 ${isCurrent ? 'text-white/90' : 'text-spotlight'}`}
                          aria-label="티켓 기록"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 일반 관극 사진 갤러리 (첨부 사진이 있을 때만 후기 상단에 노출) */}
          {reviewPhotos.length > 0 && (
            <div className="space-y-2.5">
              {reviewPhotos.length >= 2 && onReorderPhotos && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold tabular-nums text-secondary">
                    첨부 사진 {reviewPhotos.length}장
                  </span>
                  {reorderingPhotos ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingPhotoOrder}
                        onClick={() => {
                          setDraftPhotoOrder(reviewPhotos);
                          setReorderingPhotos(false);
                        }}
                        className="rounded-lg border border-subtle bg-surface px-2.5 py-1 text-[11px] font-semibold text-secondary hover:text-primary disabled:opacity-50"
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        disabled={savingPhotoOrder || !photoOrderChanged}
                        onClick={() => void handleSavePhotoOrder()}
                        className="rounded-lg bg-velvet px-2.5 py-1 text-[11px] font-bold text-white hover:bg-velvet-hover disabled:opacity-50"
                      >
                        {savingPhotoOrder ? '저장 중...' : '순서 저장'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftPhotoOrder(reviewPhotos);
                        setReorderingPhotos(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-elevated px-2.5 py-1 text-[11px] font-bold text-primary transition-colors hover:border-velvet/40 hover:text-velvet"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      순서 변경
                    </button>
                  )}
                </div>
              )}

              {reorderingPhotos ? (
                <SortablePhotoGrid
                  photoFileIds={draftPhotoOrder}
                  altPrefix={`${review.title} 사진`}
                  disabled={savingPhotoOrder}
                  onReorder={setDraftPhotoOrder}
                  onOpenLightbox={(fid) => setLightboxFileId(fid)}
                />
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {reviewPhotos.map((fid, idx) => (
                    <ReviewPhotoThumb
                      key={fid}
                      fileId={fid}
                      alt={`${review.title} 사진 ${idx + 1}`}
                      sizeClass="h-20 w-20"
                      badge={reviewPhotos.length >= 2 && idx === 0 ? '대표' : undefined}
                      badgeTone="velvet"
                      onClick={() => setLightboxFileId(fid)}
                    />
                  ))}
                  {onQuickAddPhotos && (
                    <button
                      type="button"
                      disabled={uploadingPhotos}
                      onClick={() => void onQuickAddPhotos(review)}
                      className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-subtle bg-elevated/50 text-secondary transition-colors hover:border-velvet/50 hover:bg-velvet/5 hover:text-velvet disabled:opacity-50"
                      aria-label="사진 더 추가하기"
                    >
                      {uploadingPhotos ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ImagePlus className="h-4 w-4" />
                      )}
                      <span className="text-[11px] font-bold">
                        {uploadingPhotos ? '업로드' : '사진 추가'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 선택 이유 */}
          {review.selectionReason && (
            <div className="rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-xs text-secondary">
              <span className="font-bold text-primary">선택 이유: </span>
              {review.selectionReason}
            </div>
          )}

          {/* 후기 본문 없는 티켓 기록 안내 박스 */}
          {!isReview && (
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-subtle bg-elevated/40 px-4 py-4">
              <div className="space-y-0.5">
                <p className="text-xs font-bold text-primary">
                  티켓으로 등록된 관람 기록입니다
                </p>
                <p className="text-[11px] text-secondary">
                  아직 작성된 관극 후기가 없습니다. 기억나는 한줄평이나 감상을 나중에 자유롭게 덧붙일 수 있어요.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onEdit(review.id)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-velvet/40 bg-velvet/10 px-3.5 py-2 text-xs font-bold text-velvet transition-colors hover:bg-velvet hover:text-white"
              >
                <PenSquare className="h-3.5 w-3.5" />
                후기 작성하기
              </button>
            </section>
          )}

          {/* 5. 한줄평 */}
          {review.oneLiner && (
            <blockquote className="rounded-2xl border-l-4 border-spotlight bg-elevated/60 px-4 py-3 text-sm font-semibold leading-relaxed text-primary">
              “{review.oneLiner}”
            </blockquote>
          )}

          {/* 6. 핵심 비평 3축 */}
          {(review.critique.directionAndScript ||
            review.critique.acting ||
            review.critique.stagecraft) && (
            <div className="space-y-3.5">
              {review.critique.directionAndScript && (
                <section className="rounded-2xl border border-subtle bg-canvas/70 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-velvet">
                    연출 · 희곡 · 연극 전반
                  </h3>
                  <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-primary">
                    {review.critique.directionAndScript}
                  </p>
                </section>
              )}

              {review.critique.acting && (
                <section className="rounded-2xl border border-subtle bg-canvas/70 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-velvet">
                    배우 · 연기
                  </h3>
                  <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-primary">
                    {review.critique.acting}
                  </p>
                </section>
              )}

              {review.critique.stagecraft && (
                <section className="rounded-2xl border border-subtle bg-canvas/70 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-velvet">
                    무대 · 조명 · 분장 · 소품 · 음향
                  </h3>
                  <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-primary">
                    {review.critique.stagecraft}
                  </p>
                </section>
              )}
            </div>
          )}

          {/* 7. 추천 여부 (부록보다 먼저 표시) */}
          {(review.recommendation || recBadge) && (
            <section className="rounded-2xl border border-subtle bg-surface p-4">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold text-primary">추천 여부 &amp; 대상</h3>
                {recBadge && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${recBadge.className}`}
                  >
                    {recBadge.label}
                  </span>
                )}
              </div>
              {review.recommendation && (
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-primary">
                  {review.recommendation}
                </p>
              )}
            </section>
          )}

          {/* 8. '+' 부록 */}
          {review.postscripts.length > 0 && (
            <section className="rounded-2xl border border-subtle bg-elevated/40 p-4">
              <h3 className="text-xs font-bold text-secondary">부록 (+)</h3>
              <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-primary">
                {review.postscripts.map((item, idx) => (
                  <li key={idx} className="whitespace-pre-line">
                    <span className="mr-1.5 font-bold text-velvet">+</span>
                    {item}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* 9. 해시태그 & 내부 검색 테마 */}
          {(review.hashtags.length > 0 || review.internalThemes.length > 0) && (
            <section className="space-y-2.5 rounded-2xl border border-subtle bg-surface p-4">
              {review.hideHashtagsOnCopy && (
                <div className="flex items-center gap-1.5 rounded-xl bg-status-warn/10 px-3 py-2 text-xs font-semibold text-status-warn">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  복사 시 해시태그 생략 ON (아래 태그는 앱 내부 검색용으로만 유지)
                </div>
              )}

              {review.hashtags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {review.hashtags.map((tag) => (
                    <span
                      key={tag}
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        review.hideHashtagsOnCopy
                          ? 'bg-elevated text-muted line-through'
                          : 'bg-velvet/10 text-velvet'
                      }`}
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              {review.internalThemes.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-semibold text-muted">내부 테마:</span>
                  {review.internalThemes.map((theme) => (
                    <span
                      key={theme}
                      className="rounded-md bg-elevated px-2 py-0.5 text-[11px] text-secondary"
                    >
                      {theme}
                    </span>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 전체 후기 공통: 실물 티켓 섹션 (후기 뒤쪽 배치 · 기본은 사진만 노출, 옆 영역 클릭 시 기타 티켓 정보 펼침) */}
          {hasTicket && ticket ? (
            <section
              aria-label="등록된 티켓"
              className="rounded-2xl border border-spotlight/30 bg-spotlight/5 p-3"
            >
              <div className="flex items-stretch gap-3">
                {ticketPhotos.length > 0 ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    {visibleCollapsedTicketPhotos.map((fid, idx) => (
                      <ReviewPhotoThumb
                        key={fid}
                        fileId={fid}
                        alt={`${review.title} 티켓 사진 ${idx + 1}`}
                        sizeClass={ticketPhotos.length === 1 ? 'h-20 w-20' : 'h-[72px] w-[72px]'}
                        badge={
                          idx === 0
                            ? '티켓'
                            : idx === 1 && extraTicketPhotos.length > 0
                              ? `+${extraTicketPhotos.length}`
                              : undefined
                        }
                        badgeTone="neutral"
                        onClick={() => setLightboxFileId(fid)}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-spotlight/40 bg-surface/80 text-spotlight">
                    <Ticket className="h-5 w-5" />
                    <span className="text-[10px] font-bold">티켓</span>
                  </div>
                )}

                <button
                  type="button"
                  aria-expanded={ticketDetailsOpen}
                  aria-controls={`ticket-details-${review.id}`}
                  onClick={() => setTicketDetailsOpen((prev) => !prev)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-spotlight/10 active:bg-spotlight/15"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-primary">
                      <Ticket className="h-3.5 w-3.5 shrink-0 text-spotlight" />
                      <span>등록된 티켓</span>
                      {ticketPhotos.length >= 2 && (
                        <span className="rounded-full bg-surface/90 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-secondary">
                          {ticketPhotos.length}장
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-secondary">
                      {ticketDetailsOpen
                        ? '기타 티켓 정보 접기'
                        : hasTicketExtraInfo
                          ? '기타 티켓 정보 보기'
                          : '시야 메모 · 티켓 사진 관리'}
                    </p>
                  </div>
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-spotlight/20 bg-surface/80 text-secondary">
                    {ticketDetailsOpen ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </span>
                </button>
              </div>

              {ticketDetailsOpen && (
                <div
                  id={`ticket-details-${review.id}`}
                  className="mt-3 space-y-3 border-t border-spotlight/20 pt-3"
                >
                  {extraTicketPhotos.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {extraTicketPhotos.map((fid, idx) => (
                        <ReviewPhotoThumb
                          key={fid}
                          fileId={fid}
                          alt={`${review.title} 티켓 사진 ${idx + 3}`}
                          sizeClass="h-16 w-16"
                          badgeTone="neutral"
                          onClick={() => setLightboxFileId(fid)}
                        />
                      ))}
                    </div>
                  )}

                  {hasTicketMeta ? (
                    <dl className="grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-2">
                      {(ticket.seatGrade || ticket.seat) && (
                        <div className="flex gap-1.5">
                          <dt className="shrink-0 font-semibold text-muted">좌석</dt>
                          <dd className="min-w-0 font-medium text-primary">
                            {[ticket.seatGrade, ticket.seat].filter(Boolean).join(' · ')}
                          </dd>
                        </div>
                      )}
                      {ticketPriceLabel && (
                        <div className="flex gap-1.5">
                          <dt className="shrink-0 font-semibold text-muted">결제 금액</dt>
                          <dd className="min-w-0 font-medium tabular-nums text-primary">
                            {ticketPriceLabel}
                          </dd>
                        </div>
                      )}
                      {ticket.discountType && (
                        <div className="flex gap-1.5">
                          <dt className="shrink-0 font-semibold text-muted">권종·할인</dt>
                          <dd className="min-w-0 text-primary">{ticket.discountType}</dd>
                        </div>
                      )}
                      {ticket.bookingChannel && (
                        <div className="flex gap-1.5">
                          <dt className="shrink-0 font-semibold text-muted">예매처</dt>
                          <dd className="min-w-0 text-primary">{ticket.bookingChannel}</dd>
                        </div>
                      )}
                      {ticket.production && (
                        <div className="flex gap-1.5">
                          <dt className="shrink-0 font-semibold text-muted">극단·제작</dt>
                          <dd className="min-w-0 text-primary">{ticket.production}</dd>
                        </div>
                      )}
                      {ticket.cast && ticket.cast.length > 0 && (
                        <div className="flex gap-1.5 sm:col-span-2">
                          <dt className="shrink-0 font-semibold text-muted">출연</dt>
                          <dd className="min-w-0 text-primary">{ticket.cast.join(', ')}</dd>
                        </div>
                      )}
                    </dl>
                  ) : (
                    <p className="text-[11px] text-muted">
                      등록된 추가 티켓 정보(좌석·결제 금액 등)가 없습니다.
                    </p>
                  )}

                  {/* 좌석 시야 메모 (인라인 빠른 기록 · 티켓북 도감 연동) */}
                  <div className="border-t border-spotlight/20 pt-2.5">
                    {editingSeatNote ? (
                      <div className="space-y-2">
                        <textarea
                          aria-label="좌석 시야 메모 편집"
                          rows={2}
                          maxLength={400}
                          value={seatNoteInput}
                          onChange={(e) => setSeatNoteInput(e.target.value)}
                          placeholder="예: 1층 B구역 5열 단차 우수, 무대 중앙 직관"
                          className="w-full rounded-xl border border-subtle bg-surface px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:outline-none sm:text-xs"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSeatNote(false);
                              setSeatNoteInput(ticket.seatNote ?? '');
                            }}
                            className="rounded-lg border border-subtle bg-surface px-2.5 py-1 text-[11px] font-semibold text-secondary"
                          >
                            취소
                          </button>
                          <button
                            type="button"
                            disabled={savingSeatNote}
                            onClick={async () => {
                              if (savingSeatNote) return;
                              setSavingSeatNote(true);
                              try {
                                await updateReviewSeatNote(review.id, seatNoteInput);
                                setEditingSeatNote(false);
                                showToast('좌석 시야 메모를 저장했습니다.', 'ok');
                              } catch (err) {
                                showToast(
                                  err instanceof Error
                                    ? err.message
                                    : '시야 메모 저장 중 오류가 발생했습니다.',
                                  'danger',
                                );
                              } finally {
                                setSavingSeatNote(false);
                              }
                            }}
                            className="rounded-lg bg-velvet px-3 py-1 text-[11px] font-bold text-white hover:bg-velvet-hover disabled:opacity-50"
                          >
                            {savingSeatNote ? '저장 중...' : '시야 메모 저장'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-muted">좌석 시야 메모</span>
                          {ticket.seatNote ? (
                            <p className="mt-0.5 whitespace-pre-line text-primary">
                              {ticket.seatNote}
                            </p>
                          ) : (
                            <p className="mt-0.5 text-[11px] text-muted">
                              아직 기록된 시야 메모가 없습니다.
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSeatNoteInput(ticket.seatNote ?? '');
                            setEditingSeatNote(true);
                          }}
                          className="shrink-0 rounded-lg border border-subtle bg-surface px-2.5 py-1 text-[11px] font-bold text-secondary hover:border-spotlight/40 hover:text-primary"
                        >
                          {ticket.seatNote ? '시야 수정' : '시야 메모 남기기'}
                        </button>
                      </div>
                    )}
                  </div>

                  {(onScanTicketForReview || onQuickAddTicketPhotos) &&
                    ticketPhotos.length < 5 && (
                      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-spotlight/20 pt-2.5">
                        {onScanTicketForReview && (
                          <button
                            type="button"
                            onClick={() => onScanTicketForReview(review)}
                            className="inline-flex items-center gap-1 rounded-lg bg-velvet px-2.5 py-1 text-[11px] font-bold text-white transition-colors hover:bg-velvet-hover"
                          >
                            <ScanLine className="h-3 w-3" />
                            스캔·크롭
                          </button>
                        )}
                        {onQuickAddTicketPhotos && (
                          <button
                            type="button"
                            disabled={uploadingTicketPhotos}
                            onClick={() => void onQuickAddTicketPhotos(review)}
                            className="inline-flex items-center gap-1 rounded-lg border border-spotlight/35 bg-surface px-2.5 py-1 text-[11px] font-bold text-spotlight transition-colors hover:bg-spotlight/15 disabled:opacity-50"
                          >
                            {uploadingTicketPhotos ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <ImagePlus className="h-3 w-3" />
                            )}
                            {uploadingTicketPhotos ? '업로드 중...' : '티켓 사진 추가'}
                          </button>
                        )}
                      </div>
                    )}
                </div>
              )}
            </section>
          ) : (
            (onQuickAddTicketPhotos || onScanTicketForReview) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-subtle bg-elevated/40 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs text-secondary">
                  <Ticket className="h-4 w-4 shrink-0 text-muted" />
                  <span>등록된 실물 티켓이 없습니다</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {onScanTicketForReview && (
                    <button
                      type="button"
                      onClick={() => onScanTicketForReview(review)}
                      className="inline-flex items-center gap-1 rounded-xl bg-velvet px-3 py-1.5 text-[11px] font-bold text-white transition-colors hover:bg-velvet-hover"
                    >
                      <ScanLine className="h-3.5 w-3.5" />
                      스캔해서 연결
                    </button>
                  )}
                  {onQuickAddTicketPhotos && (
                    <button
                      type="button"
                      disabled={uploadingTicketPhotos}
                      onClick={() => void onQuickAddTicketPhotos(review)}
                      className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-surface px-3 py-1.5 text-[11px] font-bold text-primary transition-colors hover:border-spotlight/50 hover:text-spotlight disabled:opacity-50"
                    >
                      {uploadingTicketPhotos ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ImagePlus className="h-3.5 w-3.5" />
                      )}
                      {uploadingTicketPhotos ? '업로드 중...' : '티켓 사진 등록'}
                    </button>
                  )}
                </div>
              </div>
            )
          )}

          {/* 일반 관극 사진이 없을 때의 업로드 유도 (후기·티켓 뒤쪽 배치) */}
          {reviewPhotos.length === 0 &&
            (ticketPhotos.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-status-warn/50 bg-status-warn/5 px-4 py-3.5">
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-status-warn/15 text-status-warn">
                    <ImagePlus className="h-4 w-4" />
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-primary">
                      아직 등록된 관극 사진이 없습니다
                    </p>
                    <p className="text-[11px] text-secondary">
                      티켓·커튼콜·극장 외관 사진을 올려 기록을 완성해 보세요. (1024px WebP 자동 압축)
                    </p>
                  </div>
                </div>
                {onQuickAddPhotos && (
                  <button
                    type="button"
                    disabled={uploadingPhotos}
                    onClick={() => void onQuickAddPhotos(review)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-velvet-hover disabled:opacity-50"
                  >
                    {uploadingPhotos ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="h-3.5 w-3.5" />
                    )}
                    {uploadingPhotos ? '업로드 중...' : '사진 바로 올리기'}
                  </button>
                )}
              </div>
            ) : (
              onQuickAddPhotos && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={uploadingPhotos}
                    onClick={() => void onQuickAddPhotos(review)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated/60 px-3 py-1.5 text-[11px] font-semibold text-secondary transition-colors hover:border-velvet/40 hover:text-velvet disabled:opacity-50"
                  >
                    {uploadingPhotos ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="h-3.5 w-3.5" />
                    )}
                    {uploadingPhotos ? '업로드 중...' : '커튼콜·극장 사진 추가'}
                  </button>
                </div>
              )
            ))}

          {/* 결이 비슷한 과거 관극 후기 Top 3 (본문이 있는 후기일 때만 의미 있는 결 추천 표시) */}
          {isReview && (
            <SimilarReviewsPanel
              targetReview={review}
              allReviews={allReviews}
              embeddingIndex={embeddingIndex}
              onSelectReview={onSelectReview}
            />
          )}
        </div>
      </BottomSheet>

      <PhotoLightbox
        fileId={lightboxFileId}
        fileIds={combinedLightboxPhotos}
        initialIndex={
          lightboxFileId ? Math.max(0, combinedLightboxPhotos.indexOf(lightboxFileId)) : 0
        }
        alt={`${review.title} 관극 사진`}
        onClose={() => setLightboxFileId(null)}
      />
    </>
  );
}
