import { ChevronDown, ChevronUp, History } from 'lucide-react';
import { useState } from 'react';
import type { TheaterReview } from '@/types/schema';

interface RewatchBannerProps {
  previousReviews: TheaterReview[];
}

export function RewatchBanner({ previousReviews }: RewatchBannerProps) {
  const [expanded, setExpanded] = useState(false);

  if (previousReviews.length === 0) return null;

  const latest = previousReviews[0];

  return (
    <div className="rounded-2xl border border-spotlight/40 bg-spotlight/10 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-spotlight">
          <History className="h-4 w-4 shrink-0" />
          <span>
            N차 관람 감지 ({previousReviews.length + 1}회차) — 이전 관람:{' '}
            <span className="tabular-nums">
              {latest.dateUncertain
                ? latest.performancePeriod || latest.watchedDate || '날짜 미확정'
                : latest.watchedDate}
            </span>{' '}
            ({latest.venue})
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 rounded-lg bg-surface/90 px-2.5 py-1 text-[11px] font-bold text-primary hover:bg-surface"
        >
          {expanded ? '이전 후기 접기' : '이전 후기 옆에서 보기'}
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>

      {expanded && (
        <div className="mt-3 space-y-2.5 border-t border-spotlight/25 pt-3">
          {previousReviews.map((prev) => (
            <div
              key={prev.id}
              className="space-y-1.5 rounded-xl border border-subtle bg-surface p-3 text-xs leading-relaxed"
            >
              <div className="flex items-center justify-between gap-2 font-bold text-primary">
                <span className="tabular-nums">
                  {prev.dateUncertain
                    ? prev.performancePeriod || prev.watchedDate || '날짜 미확정'
                    : prev.watchedDate}{' '}
                  {prev.showTime}
                </span>
                <span className="text-secondary">{prev.venue}</span>
              </div>
              {prev.oneLiner && <p className="font-semibold text-spotlight">“{prev.oneLiner}”</p>}
              {prev.critique.directionAndScript && (
                <p className="whitespace-pre-line text-secondary">
                  {prev.critique.directionAndScript}
                </p>
              )}
              {prev.critique.acting && (
                <p className="whitespace-pre-line text-secondary">{prev.critique.acting}</p>
              )}
              {prev.critique.stagecraft && (
                <p className="whitespace-pre-line text-secondary">{prev.critique.stagecraft}</p>
              )}
              {prev.recommendation && (
                <p className="whitespace-pre-line font-medium text-primary">
                  {prev.recommendation}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
