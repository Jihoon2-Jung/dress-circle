import {
  ArrowLeftRight,
  Check,
  ClipboardCopy,
  History,
  ImagePlus,
  Loader2,
  Lock,
  Pencil,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BottomSheet } from '@/components/common/BottomSheet';
import { PhotoLightbox, ReviewPhotoThumb } from '@/components/common/PhotoLightbox';
import { SortablePhotoGrid } from '@/components/common/SortablePhotoGrid';
import { SimilarReviewsPanel } from '@/components/reviews/SimilarReviewsPanel';
import { getRewatchHistory } from '@/services/analytics/archiveCalculator';
import { copyTextToClipboard } from '@/services/formatter/clipboard';
import {
  formatDisplayWatchMeta,
  formatReviewForInstagram,
} from '@/services/formatter/instagramFormatter';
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
  onQuickAddPhotos?: (review: TheaterReview) => Promise<void> | void;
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
  onQuickAddPhotos,
  onReorderPhotos,
  onCopied,
  onCopyFailed,
}: ReviewDetailSheetProps) {
  const [lightboxFileId, setLightboxFileId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [reorderingPhotos, setReorderingPhotos] = useState(false);
  const [draftPhotoOrder, setDraftPhotoOrder] = useState<string[]>([]);
  const [savingPhotoOrder, setSavingPhotoOrder] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  const reviewPhotoIdsKey = (review?.photoFileIds ?? []).join(',');

  useEffect(() => {
    setCopied(false);
    setReorderingPhotos(false);
    setDraftPhotoOrder(review?.photoFileIds ?? []);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [review?.id, reviewPhotoIdsKey]);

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
            </div>
          </div>
        }
      >
        <div className="space-y-5">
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
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => onSelectReview(entry.id)}
                      className={`rounded-xl px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors ${
                        isCurrent
                          ? 'bg-velvet text-white'
                          : 'border border-subtle bg-surface text-primary hover:border-velvet/40'
                      }`}
                    >
                      {idx + 1}회차 · {entry.watchedDate}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 선택 이유 */}
          {review.selectionReason && (
            <div className="rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-xs text-secondary">
              <span className="font-bold text-primary">선택 이유: </span>
              {review.selectionReason}
            </div>
          )}

          {/* 사진 갤러리 또는 사진 업로드 유도 */}
          {reviewPhotos.length > 0 ? (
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
          ) : (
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
          )}

          {/* 5. 한줄평 */}
          {review.oneLiner && (
            <blockquote className="rounded-2xl border-l-4 border-spotlight bg-elevated/60 px-4 py-3 text-sm font-semibold leading-relaxed text-primary">
              “{review.oneLiner}”
            </blockquote>
          )}

          {/* 6. 핵심 비평 3축 */}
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

          {/* 7. 추천 여부 (부록보다 먼저 표시) */}
          {(review.recommendation || recBadge) && (
            <section className="rounded-2xl border border-subtle bg-surface p-4">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold text-primary">추천 여부 & 대상</h3>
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

          {/* 결이 비슷한 과거 관극 후기 Top 3 */}
          <SimilarReviewsPanel
            targetReview={review}
            allReviews={allReviews}
            embeddingIndex={embeddingIndex}
            onSelectReview={onSelectReview}
          />
        </div>
      </BottomSheet>

      <PhotoLightbox
        fileId={lightboxFileId}
        fileIds={reorderingPhotos ? draftPhotoOrder : reviewPhotos}
        initialIndex={
          lightboxFileId
            ? Math.max(
                0,
                (reorderingPhotos ? draftPhotoOrder : reviewPhotos).indexOf(lightboxFileId),
              )
            : 0
        }
        alt={`${review.title} 관극 사진`}
        onClose={() => setLightboxFileId(null)}
      />
    </>
  );
}
