import { Sparkles } from 'lucide-react';
import { useMemo } from 'react';
import { findSimilarReviews } from '@/services/search/hybridSearch';
import type { TheaterEmbeddingIndex, TheaterReview } from '@/types/schema';

interface SimilarReviewsPanelProps {
  targetReview: TheaterReview;
  allReviews: TheaterReview[];
  embeddingIndex: TheaterEmbeddingIndex;
  onSelectReview: (reviewId: string) => void;
}

export function SimilarReviewsPanel({
  targetReview,
  allReviews,
  embeddingIndex,
  onSelectReview,
}: SimilarReviewsPanelProps) {
  const similar = useMemo(
    () => findSimilarReviews(targetReview, allReviews, embeddingIndex, 3),
    [targetReview, allReviews, embeddingIndex],
  );

  if (similar.length === 0) return null;

  return (
    <section className="space-y-2.5 rounded-2xl border border-subtle bg-elevated/50 p-4">
      <div className="flex items-center gap-1.5 text-xs font-bold text-primary">
        <Sparkles className="h-4 w-4 text-spotlight" />
        결이 비슷한 과거 관극 후기 Top {similar.length}
      </div>

      <div className="space-y-2">
        {similar.map(({ review, sharedReasons }) => (
          <button
            key={review.id}
            type="button"
            onClick={() => onSelectReview(review.id)}
            className="flex w-full items-start justify-between gap-3 rounded-xl border border-subtle bg-surface p-3 text-left transition-colors hover:border-velvet/40"
          >
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-primary">{review.title}</div>
              <div className="mt-0.5 text-[11px] text-secondary tabular-nums">
                {review.watchedDate} · {review.venue}
              </div>
              {sharedReasons.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {sharedReasons.map((reason) => (
                    <span
                      key={reason}
                      className="rounded-full bg-spotlight/15 px-2 py-0.5 text-[10px] font-semibold text-spotlight"
                    >
                      {reason}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <span className="shrink-0 text-[11px] font-semibold text-velvet">보기 →</span>
          </button>
        ))}
      </div>
    </section>
  );
}
