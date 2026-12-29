import {
  AlertTriangle,
  CalendarCheck2,
  CalendarClock,
  ChevronDown,
  ExternalLink,
  Loader2,
  Search,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  fetchWorkerCapabilities,
  requestDateClue,
  type DateClueAiResult,
} from '@/services/ai/dressCircleAiClient';
import {
  buildExternalDateSearchLinks,
  findNearbyConfirmedReviews,
  inferShowTimeWeekdayHint,
  parsePerformancePeriodRange,
} from '@/services/analytics/uncertainDateHelper';
import { resolveEffectiveWorkerUrl } from '@/services/search/embeddingClient';
import { useTheaterStore } from '@/store/useTheaterStore';
import type { TheaterReview } from '@/types/schema';
import { isValidCalendarDate } from '@/types/validation';

interface UncertainDateHelperPanelProps {
  review: TheaterReview;
  allReviews: TheaterReview[];
  onSelectReview?: (reviewId: string) => void;
}

const CONFIDENCE_BADGE: Record<'high' | 'medium' | 'low', { label: string; className: string }> = {
  high: { label: '유력', className: 'bg-status-ok/15 text-status-ok' },
  medium: { label: '가능', className: 'bg-spotlight/15 text-spotlight' },
  low: { label: '참고', className: 'bg-elevated text-secondary' },
};

export function UncertainDateHelperPanel({
  review,
  allReviews,
  onSelectReview,
}: UncertainDateHelperPanelProps) {
  const db = useTheaterStore((s) => s.db);
  const confirmUncertainReviewDate = useTheaterStore((s) => s.confirmUncertainReviewDate);
  const showToast = useTheaterStore((s) => s.showToast);

  const workerUrl = resolveEffectiveWorkerUrl(db?.metadata.embeddingWorkerUrl) ?? '';
  const [expanded, setExpanded] = useState(false);
  const [geminiReady, setGeminiReady] = useState(false);
  const [analyzingAi, setAnalyzingAi] = useState(false);
  const [aiResult, setAiResult] = useState<{ modelUsed: string; data: DateClueAiResult } | null>(
    null,
  );
  const [candidateDate, setCandidateDate] = useState<string>(() =>
    isValidCalendarDate(review.watchedDate) ? review.watchedDate : '',
  );
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    setCandidateDate(isValidCalendarDate(review.watchedDate) ? review.watchedDate : '');
    setAiResult(null);
  }, [review.id, review.watchedDate]);

  useEffect(() => {
    if (!expanded || !workerUrl) {
      setGeminiReady(false);
      return;
    }
    let cancelled = false;
    void fetchWorkerCapabilities(workerUrl).then((caps) => {
      if (!cancelled) setGeminiReady(caps.ok && caps.geminiConfigured);
    });
    return () => {
      cancelled = true;
    };
  }, [expanded, workerUrl]);

  const parsedRange = useMemo(
    () => parsePerformancePeriodRange(review.performancePeriod),
    [review.performancePeriod],
  );
  const weekdayHint = useMemo(() => inferShowTimeWeekdayHint(review.showTime), [review.showTime]);
  const nearbyConfirmed = useMemo(
    () => findNearbyConfirmedReviews(review, allReviews, parsedRange),
    [review, allReviews, parsedRange],
  );
  const externalLinks = useMemo(() => buildExternalDateSearchLinks(review), [review]);

  const handleAnalyzeWithAi = async () => {
    if (!workerUrl || !geminiReady || analyzingAi) return;
    setAnalyzingAi(true);
    try {
      const res = await requestDateClue(workerUrl, {
        ticketInfo: {
          title: review.title,
          venue: review.venue,
          watchedDate: review.watchedDate || undefined,
          performancePeriod: review.performancePeriod,
          showTime: review.showTime || undefined,
          dateHint: review.dateHint,
          seat: review.ticket?.seat,
          discountType: review.ticket?.discountType,
          cast: review.ticket?.cast,
          production: review.ticket?.production,
        },
        nearbyConfirmed: nearbyConfirmed.map((n) => ({
          watchedDate: n.watchedDate,
          showTime: n.showTime || undefined,
          title: n.title,
          venue: n.venue,
        })),
        modelTier: 'lite',
      });
      setAiResult({ modelUsed: res.modelUsed, data: res.result });
      if (!candidateDate && res.result.candidates[0]?.date) {
        setCandidateDate(res.result.candidates[0].date);
      }
      showToast(`날짜 추적 힌트 분석을 완료했습니다 (${res.modelUsed}).`, 'ok');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'AI 날짜 힌트 분석 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setAnalyzingAi(false);
    }
  };

  const handleConfirmDate = async () => {
    if (confirming) return;
    const trimmed = candidateDate.trim();
    if (!isValidCalendarDate(trimmed)) {
      showToast('실제 달력에 존재하는 관람일(YYYY-MM-DD)을 선택해 주세요.', 'warn');
      return;
    }
    setConfirming(true);
    try {
      await confirmUncertainReviewDate(review.id, trimmed);
      showToast(`‘${review.title}’ 관람일을 ${trimmed}로 확정했습니다.`, 'ok');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '관람일 확정 저장 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="mt-2.5 border-t border-status-warn/20 pt-2.5">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left text-xs font-bold text-status-warn hover:opacity-85"
      >
        <span className="inline-flex items-center gap-1.5">
          <Search className="h-3.5 w-3.5" />
          날짜 추적 도우미 · 이 화면에서 바로 확정
        </span>
        <ChevronDown
          className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      {expanded && (
        <div className="mt-3 space-y-3 rounded-xl border border-status-warn/25 bg-surface p-3.5 text-xs">
          {/* 1. 0원 로컬 기간·회차 분석 */}
          <div className="space-y-1.5">
            {parsedRange ? (
              <div className="inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-status-warn/10 px-2.5 py-1 text-[11px] font-bold text-status-warn tabular-nums">
                <CalendarClock className="h-3.5 w-3.5" />
                <span>
                  공연기간 {parsedRange.startDate} ~ {parsedRange.endDate} (총 {parsedRange.totalDays}일)
                </span>
              </div>
            ) : (
              <p className="text-[11px] text-secondary">
                공연기간 형식을 자동 인식하지 못했습니다. 수정 화면에서 ‘2010.08.19 ~ 2010.09.12’ 형식으로 넣으면 기간 교차 분석이 동작합니다.
              </p>
            )}
            {weekdayHint && <p className="text-[11px] text-secondary">{weekdayHint}</p>}
          </div>

          {/* 2. 같은 기간 내 확정된 나의 다른 관극 기록 교차 체크 */}
          {nearbyConfirmed.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-subtle bg-canvas/70 p-2.5">
              <p className="text-[11px] font-bold text-primary">
                같은 시기 이미 확정된 나의 관극 기록 ({nearbyConfirmed.length}건 · 충돌/종일반 참고)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {nearbyConfirmed.slice(0, 8).map((item) => (
                  <button
                    key={item.reviewId}
                    type="button"
                    onClick={() => onSelectReview?.(item.reviewId)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold tabular-nums transition-colors ${
                      item.isSameTimeSlot
                        ? 'border-status-danger/40 bg-status-danger/10 text-status-danger'
                        : 'border-subtle bg-surface text-secondary hover:text-primary'
                    }`}
                    title={`${item.title} · ${item.venue}`}
                  >
                    {item.isSameTimeSlot && <AlertTriangle className="h-3 w-3 shrink-0" />}
                    <span>
                      {item.watchedDate}
                      {item.showTime ? ` ${item.showTime}` : ''} · {item.title}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 3. 외부 캐스팅표·공연기간 1클릭 검색 */}
          <div className="flex flex-wrap items-center gap-1.5">
            {externalLinks.map((link) => (
              <a
                key={link.label}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-elevated px-2.5 py-1 text-[11px] font-bold text-primary hover:border-velvet/40 hover:text-velvet"
              >
                <ExternalLink className="h-3 w-3" />
                {link.label}
              </a>
            ))}

            {geminiReady && (
              <button
                type="button"
                disabled={analyzingAi}
                onClick={() => void handleAnalyzeWithAi()}
                className="inline-flex items-center gap-1 rounded-lg border border-spotlight/40 bg-spotlight/10 px-2.5 py-1 text-[11px] font-bold text-spotlight hover:bg-spotlight/20 disabled:opacity-50"
              >
                {analyzingAi ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                {analyzingAi ? '힌트 분석 중...' : 'AI 힌트 분석 (~5원)'}
              </button>
            )}
          </div>

          {/* 4. AI 힌트 분석 결과 */}
          {aiResult && (
            <div className="space-y-2 rounded-xl border border-spotlight/35 bg-spotlight/5 p-3">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-spotlight">AI 날짜 추정 · 확인 체크리스트</span>
                <span className="font-mono text-[10px] text-muted">{aiResult.modelUsed}</span>
              </div>
              {aiResult.data.summary && (
                <p className="whitespace-pre-line text-xs leading-relaxed text-primary">
                  {aiResult.data.summary}
                </p>
              )}
              {aiResult.data.candidates.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold text-secondary">
                    후보 날짜 (클릭 시 아래 확정 날짜 칸에 바로 채움)
                  </p>
                  <div className="space-y-1">
                    {aiResult.data.candidates.map((cand) => {
                      const badge = CONFIDENCE_BADGE[cand.confidence];
                      return (
                        <button
                          key={cand.date}
                          type="button"
                          onClick={() => setCandidateDate(cand.date)}
                          className="flex w-full items-start justify-between gap-2 rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-left hover:border-velvet/45"
                        >
                          <div className="min-w-0">
                            <span className="font-bold tabular-nums text-primary">{cand.date}</span>
                            {cand.reason && (
                              <p className="mt-0.5 text-[11px] text-secondary">{cand.reason}</p>
                            )}
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {aiResult.data.nextSteps.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-secondary">
                  {aiResult.data.nextSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* 5. 인라인 1클릭 관람일 확정 바 */}
          <div className="flex flex-wrap items-end gap-2 border-t border-subtle pt-3">
            <div className="min-w-[160px] flex-1 space-y-1">
              <label
                htmlFor={`confirm-date-${review.id}`}
                className="block text-[11px] font-bold text-primary"
              >
                확정할 관람일 선택
              </label>
              <input
                id={`confirm-date-${review.id}`}
                type="date"
                min={parsedRange?.startDate}
                max={parsedRange?.endDate}
                value={candidateDate}
                onChange={(e) => setCandidateDate(e.target.value)}
                className="block h-[40px] w-full min-w-0 appearance-none rounded-xl border border-subtle bg-elevated/60 px-3 py-1.5 text-base tabular-nums text-primary focus:border-velvet focus:bg-surface focus:outline-none sm:text-xs"
              />
            </div>
            <button
              type="button"
              disabled={confirming || !candidateDate.trim()}
              onClick={() => void handleConfirmDate()}
              className="inline-flex h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-velvet px-3.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-velvet-hover disabled:opacity-45"
            >
              {confirming ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CalendarCheck2 className="h-3.5 w-3.5" />
              )}
              {confirming ? '확정 중...' : '이 날짜로 바로 확정'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
