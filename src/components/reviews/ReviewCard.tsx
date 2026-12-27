import {
  CalendarClock,
  Camera,
  Check,
  ClipboardCopy,
  ImagePlus,
  Loader2,
  Lock,
  MapPin,
  PenSquare,
  Sparkles,
  Ticket,
  UserCheck,
} from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ReviewPhotoThumb } from '@/components/common/PhotoLightbox';
import { copyTextToClipboard } from '@/services/formatter/clipboard';
import {
  formatDisplayWatchMeta,
  formatReviewForInstagram,
} from '@/services/formatter/instagramFormatter';
import type { SearchSnippet } from '@/services/search/hybridSearch';
import {
  buildTicketSummaryParts,
  getReviewCoverPhoto,
  hasReviewBody,
  hasTicketData,
} from '@/types/reviewHelpers';
import type { TheaterReview } from '@/types/schema';

interface ReviewCardProps {
  review: TheaterReview;
  rewatchInfo?: { visitNumber: number; totalCount: number };
  maskPersonalCode: boolean;
  matchReasons?: string[];
  snippet?: SearchSnippet | null;
  uploadingPhotos?: boolean;
  onOpenDetail: (reviewId: string) => void;
  onWriteReview?: (reviewId: string) => void;
  onQuickAddPhotos?: (review: TheaterReview) => Promise<void> | void;
  onCopied?: (title: string) => void;
  onCopyFailed?: () => void;
}

function renderHighlightedText(text: string, term: string): ReactNode {
  if (!term || term.length < 1) return text;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    part.toLowerCase() === term.toLowerCase() ? (
      <mark key={idx} className="rounded bg-spotlight/25 px-0.5 text-primary">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

export function ReviewCard({
  review,
  rewatchInfo,
  maskPersonalCode,
  matchReasons = [],
  snippet = null,
  uploadingPhotos = false,
  onOpenDetail,
  onWriteReview,
  onQuickAddPhotos,
  onCopied,
  onCopyFailed,
}: ReviewCardProps) {
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const isReview = hasReviewBody(review);
  const hasTicket = hasTicketData(review.ticket);
  const coverPhoto = getReviewCoverPhoto(review);
  const hasNoPhotos = !coverPhoto;
  const ticketSummaryParts = buildTicketSummaryParts(review.ticket);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const previewBody =
    review.critique.directionAndScript ||
    review.critique.acting ||
    review.critique.stagecraft ||
    review.recommendation ||
    '';

  const handleCopy = async () => {
    const formatted = formatReviewForInstagram(review);
    const ok = await copyTextToClipboard(formatted);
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

  const handleCardClick = (e: MouseEvent<HTMLElement>) => {
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('button, a, input, select, textarea, label')) return;
    const selectedText =
      typeof window !== 'undefined' && typeof window.getSelection === 'function'
        ? (window.getSelection()?.toString() ?? '')
        : '';
    if (selectedText.trim().length > 0) return;
    onOpenDetail(review.id);
  };

  return (
    <article
      onClick={handleCardClick}
      className={`group cursor-pointer rounded-2xl border border-subtle bg-surface shadow-card transition-all hover:border-velvet/35 hover:shadow-card-hover ${
        isReview ? 'p-4 sm:p-5' : 'p-3.5 sm:p-4'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          {/* 1행: 작품명 + N차 배지 + 티켓 기록/티켓 배지 + 태그 비공개 배지 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenDetail(review.id)}
              className="text-left text-base font-bold tracking-tight text-primary transition-colors group-hover:text-velvet sm:text-lg"
            >
              {review.title}
            </button>

            {rewatchInfo && rewatchInfo.totalCount >= 2 && (
              <span className="inline-flex items-center rounded-full bg-spotlight/15 px-2 py-0.5 text-[11px] font-bold text-spotlight tabular-nums">
                {rewatchInfo.visitNumber}/{rewatchInfo.totalCount}회차
              </span>
            )}

            {!isReview && (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-subtle bg-elevated px-2 py-0.5 text-[11px] font-semibold text-secondary"
                title="후기 본문 없이 티켓으로 등록된 관람 기록입니다"
              >
                <Ticket className="h-3 w-3 text-spotlight" />
                티켓 기록
              </span>
            )}

            {isReview && hasTicket && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-spotlight/15 px-2 py-0.5 text-[11px] font-semibold text-spotlight"
                title="실물 티켓이 연결된 후기입니다"
              >
                <Ticket className="h-3 w-3" />
                티켓
              </span>
            )}

            {review.dateUncertain && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-status-warn/15 px-2 py-0.5 text-[11px] font-semibold text-status-warn"
                title={
                  review.performancePeriod
                    ? `관람일 미확정 (공연기간: ${review.performancePeriod})`
                    : '정확한 관람일이 아직 확정되지 않은 기록입니다'
                }
              >
                <CalendarClock className="h-3 w-3" />
                날짜 미확정
              </span>
            )}

            {review.hideHashtagsOnCopy && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-status-warn/15 px-2 py-0.5 text-[11px] font-semibold text-status-warn"
                title="복사 시 해시태그 생략 설정됨 (앱 내부 검색 유지)"
              >
                <Lock className="h-3 w-3" />
                태그 비공개
              </span>
            )}

            {review.recommendationStatus === 'recommended' && (
              <span className="inline-flex items-center rounded-full bg-status-ok/15 px-2 py-0.5 text-[11px] font-semibold text-status-ok">
                추천
              </span>
            )}

            {hasNoPhotos && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-status-warn/15 px-2 py-0.5 text-[11px] font-semibold text-status-warn"
                title="아직 등록된 관극 사진이 없습니다"
              >
                <Camera className="h-3 w-3" />
                사진 없음
              </span>
            )}
          </div>

          {/* 2행: 관람일(코드) 시각 · 공연장 · 선택 이유 */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-secondary">
            <span className="font-medium tabular-nums">
              {formatDisplayWatchMeta(review, maskPersonalCode)}
            </span>
            <span className="text-subtle">·</span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-muted" />
              {review.venue}
            </span>
            {review.selectionReason && (
              <>
                <span className="text-subtle">·</span>
                <span className="inline-flex items-center gap-1 text-secondary">
                  <UserCheck className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <span className="line-clamp-1">{review.selectionReason}</span>
                </span>
              </>
            )}
          </div>

          {/* 후기 없는 티켓 기록용 1줄 요약 (좌석·등급·금액·예매처) */}
          {!isReview && ticketSummaryParts.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted tabular-nums">
              <Ticket className="h-3 w-3 shrink-0 text-spotlight" />
              <span className="line-clamp-1">{ticketSummaryParts.join(' · ')}</span>
            </div>
          )}
        </div>

        {coverPhoto ? (
          <ReviewPhotoThumb
            fileId={coverPhoto.fileId}
            alt={`${review.title} 사진`}
            sizeClass="h-14 w-14 sm:h-16 sm:w-16"
            badge={coverPhoto.totalCount >= 2 ? `${coverPhoto.totalCount}장` : undefined}
            badgeTone="neutral"
            onClick={() => onOpenDetail(review.id)}
          />
        ) : (
          <button
            type="button"
            disabled={uploadingPhotos}
            onClick={() => {
              if (onQuickAddPhotos) {
                void onQuickAddPhotos(review);
              } else {
                onOpenDetail(review.id);
              }
            }}
            aria-label={`${review.title} 사진 바로 추가`}
            title="티켓·커튼콜 사진 바로 올리기"
            className="flex h-14 w-14 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-status-warn/60 bg-status-warn/5 text-status-warn transition-colors hover:border-velvet hover:bg-velvet/10 hover:text-velvet disabled:opacity-50 sm:h-16 sm:w-16"
          >
            {uploadingPhotos ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ImagePlus className="h-4 w-4" />
            )}
            <span className="text-[10px] font-bold leading-none">
              {uploadingPhotos ? '업로드' : '사진 추가'}
            </span>
          </button>
        )}
      </div>

      {/* 검색 매칭 이유 칩 + 하이라이트 스니펫 */}
      {matchReasons.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {matchReasons.map((reason) => {
            const isSemantic = reason.startsWith('맥락 유사도');
            return (
              <span
                key={reason}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  isSemantic
                    ? 'bg-spotlight/15 text-spotlight'
                    : 'bg-velvet/10 text-velvet'
                }`}
              >
                {isSemantic && <Sparkles className="h-3 w-3" />}
                {reason}
              </span>
            );
          })}
        </div>
      )}

      {/* 3행: 한줄평(스포트라이트 인용) 또는 비평 미리보기 (후기 없는 티켓 기록은 검색 스니펫이 있을 때만 표시) */}
      {(isReview || (snippet && snippet.field !== 'title')) && (
        <div className="mt-3 space-y-2">
          {review.oneLiner ? (
            <blockquote className="border-l-2 border-spotlight pl-3 text-sm font-medium leading-relaxed text-primary">
              “{review.oneLiner}”
            </blockquote>
          ) : null}

          {snippet && snippet.field !== 'title' && snippet.field !== 'oneLiner' ? (
            <p className="line-clamp-2 text-xs leading-relaxed text-secondary">
              {renderHighlightedText(snippet.text, snippet.matchedTerm)}
            </p>
          ) : previewBody ? (
            <p className="line-clamp-2 text-sm leading-relaxed text-secondary">{previewBody}</p>
          ) : null}
        </div>
      )}

      {/* 하단 액션 바 */}
      <div
        className={`flex items-center justify-between gap-2 border-t border-subtle/80 ${
          isReview ? 'mt-4 pt-3' : 'mt-3 pt-2.5'
        }`}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {review.internalThemes.slice(0, 3).map((theme) => (
            <span
              key={theme}
              className="rounded-md bg-elevated px-2 py-0.5 text-[11px] text-secondary"
            >
              {theme}
            </span>
          ))}
          {!isReview && review.internalThemes.length === 0 && review.ticket?.production && (
            <span className="truncate rounded-md bg-elevated px-2 py-0.5 text-[11px] text-secondary">
              {review.ticket.production}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isReview ? (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className={`inline-flex min-w-[82px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                copied
                  ? 'bg-status-ok text-white'
                  : 'bg-velvet text-white hover:bg-velvet-hover'
              }`}
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ClipboardCopy className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{copied ? '복사됨' : '복사'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (onWriteReview) {
                  onWriteReview(review.id);
                } else {
                  onOpenDetail(review.id);
                }
              }}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-velvet/35 bg-velvet/10 px-3 py-1.5 text-xs font-bold text-velvet transition-colors hover:bg-velvet hover:text-white"
            >
              <PenSquare className="h-3.5 w-3.5 shrink-0" />
              <span>후기 쓰기</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onOpenDetail(review.id)}
            className="shrink-0 whitespace-nowrap rounded-xl border border-subtle bg-elevated px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-canvas"
          >
            상세 보기
          </button>
        </div>
      </div>
    </article>
  );
}
