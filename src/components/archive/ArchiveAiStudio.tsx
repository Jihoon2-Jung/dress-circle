import {
  BookOpen,
  Calendar,
  Check,
  ClipboardCopy,
  ExternalLink,
  Loader2,
  MessageSquareText,
  Send,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  computeYearlyRecap,
  formatYearlyRecapText,
  selectArchiveQaCandidates,
  toArchiveQaContext,
  type RetrievedArchiveCandidate,
} from '@/services/analytics/yearlyRecap';
import {
  fetchWorkerCapabilities,
  requestArchiveQa,
  requestYearlyRecap,
  type ArchiveQaResult,
  type YearlyRecapAiResult,
} from '@/services/ai/dressCircleAiClient';
import type { GeminiModelTier } from '@/services/ai/aiPreferences';
import { copyTextToClipboard } from '@/services/formatter/clipboard';
import { fetchEmbeddings, resolveEffectiveWorkerUrl } from '@/services/search/embeddingClient';
import { useTheaterStore } from '@/store/useTheaterStore';
import type { TheaterReview } from '@/types/schema';

interface ArchiveAiStudioProps {
  reviews: TheaterReview[];
  onOpenReview: (reviewId: string) => void;
}

const SAMPLE_QA_QUESTIONS = [
  '올해 본 작품 중 조명·무대 연출이 인상 깊었던 연극은?',
  'N차 관람 작품별로 다시 봤을 때 감상이 어떻게 달라졌는지 정리해줘',
  '내가 추천을 남긴 작품들의 공통된 특징은 무엇일까?',
  '아쉬웠던 작품들에서 반복적으로 언급한 이유가 있어?',
];

export function ArchiveAiStudio({ reviews, onOpenReview }: ArchiveAiStudioProps) {
  const db = useTheaterStore((s) => s.db);
  const embeddingIndex = useTheaterStore((s) => s.embeddingIndex);
  const showToast = useTheaterStore((s) => s.showToast);

  const workerUrl = resolveEffectiveWorkerUrl(db?.metadata.embeddingWorkerUrl) ?? '';
  const [geminiReady, setGeminiReady] = useState(false);
  const [modelTier, setModelTier] = useState<GeminiModelTier>('precise');

  // B-3: Archive AI Q&A state
  const [question, setQuestion] = useState('');
  const [askingQa, setAskingQa] = useState(false);
  const [qaCandidates, setQaCandidates] = useState<RetrievedArchiveCandidate[]>([]);
  const [qaResult, setQaResult] = useState<{ modelUsed: string; data: ArchiveQaResult } | null>(
    null,
  );
  const [qaError, setQaError] = useState<string | null>(null);

  // B-4: Yearly Recap state
  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const r of reviews) {
      const m = /^(\d{4})-/.exec(r.watchedDate);
      if (m) years.add(m[1]);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [reviews]);

  const [recapYear, setRecapYear] = useState<string>(
    () => availableYears[0] ?? String(new Date().getFullYear()),
  );
  const [generatingRecap, setGeneratingRecap] = useState(false);
  const [aiRecapByYear, setAiRecapByYear] = useState<
    Record<string, { modelUsed: string; data: YearlyRecapAiResult }>
  >({});
  const [copiedRecap, setCopiedRecap] = useState(false);

  useEffect(() => {
    if (availableYears.length > 0 && !availableYears.includes(recapYear)) {
      setRecapYear(availableYears[0]);
    }
  }, [availableYears, recapYear]);

  useEffect(() => {
    if (!workerUrl) {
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
  }, [workerUrl]);

  const yearlyRecap = useMemo(
    () => computeYearlyRecap(reviews, recapYear),
    [reviews, recapYear],
  );
  const currentAiRecap = aiRecapByYear[recapYear] ?? null;

  const handleAskArchive = async (rawQuestion?: string) => {
    const q = (rawQuestion ?? question).trim();
    if (!q || askingQa) return;
    if (rawQuestion !== undefined) setQuestion(rawQuestion);

    setAskingQa(true);
    setQaError(null);

    try {
      // 1. 가능하면 bge-m3 질의 임베딩을 결합해 로컬 RAG 정밀도 극대화
      let queryEmbedding: number[] | null = null;
      if (workerUrl && embeddingIndex && Object.keys(embeddingIndex.records).length > 0) {
        try {
          const embRes = await fetchEmbeddings(workerUrl, [q]);
          queryEmbedding = embRes.embeddings[0] ?? null;
        } catch {
          queryEmbedding = null;
        }
      }

      const candidates = selectArchiveQaCandidates(reviews, q, {
        queryEmbedding,
        embeddingIndex,
        maxCandidates: 15,
      });
      setQaCandidates(candidates);

      if (candidates.length === 0) {
        setQaResult(null);
        setQaError('아카이브에 분석할 관극 기록이 아직 없습니다.');
        return;
      }

      if (!workerUrl || !geminiReady) {
        setQaResult(null);
        return;
      }

      const res = await requestArchiveQa(workerUrl, {
        question: q,
        reviews: candidates.map((c) => toArchiveQaContext(c.review)),
        modelTier,
      });
      setQaResult({ modelUsed: res.modelUsed, data: res.result });
    } catch (err) {
      setQaError(err instanceof Error ? err.message : '아카이브 질문 처리 중 오류가 발생했습니다.');
    } finally {
      setAskingQa(false);
    }
  };

  const handleGenerateAiRecap = async () => {
    if (!workerUrl || !geminiReady || generatingRecap || yearlyRecap.totalCount === 0) return;
    setGeneratingRecap(true);
    try {
      const res = await requestYearlyRecap(workerUrl, {
        year: yearlyRecap.year,
        statsSummary: {
          totalCount: yearlyRecap.totalCount,
          reviewCount: yearlyRecap.reviewCount,
          ticketOnlyCount: yearlyRecap.ticketOnlyCount,
          uniqueTitles: yearlyRecap.uniqueTitles,
          uniqueVenues: yearlyRecap.uniqueVenues,
          busiestMonth: yearlyRecap.busiestMonth,
          topVenues: yearlyRecap.topVenues,
          topThemes: yearlyRecap.topThemes,
          topEntities: yearlyRecap.topEntities.map((e) => ({ label: e.label, count: e.count })),
          rewatchedPlays: yearlyRecap.rewatchedPlays.map((p) => ({
            title: p.title,
            count: p.count,
          })),
          recommendationBreakdown: yearlyRecap.recommendationBreakdown,
          totalSpend: yearlyRecap.totalSpend,
          averagePaidPrice: yearlyRecap.averagePaidPrice,
        },
        highlights: yearlyRecap.aiHighlightsInput,
        modelTier,
      });
      setAiRecapByYear((prev) => ({
        ...prev,
        [yearlyRecap.year]: { modelUsed: res.modelUsed, data: res.result },
      }));
      showToast(`${yearlyRecap.year}년 관극 리캡 에세이를 생성했습니다 (${res.modelUsed}).`, 'ok');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '연간 리캡 생성 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setGeneratingRecap(false);
    }
  };

  const handleCopyRecapText = async () => {
    const text = formatYearlyRecapText(yearlyRecap, currentAiRecap?.data ?? null);
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedRecap(true);
      showToast(`${yearlyRecap.year}년 관극 리캡 텍스트를 복사했습니다.`, 'ok');
      window.setTimeout(() => setCopiedRecap(false), 1800);
    } else {
      showToast('클립보드 복사에 실패했습니다.', 'warn');
    }
  };

  return (
    <div className="space-y-6">
      {/* 모델 티어 & Gemini 연결 상태 안내 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-subtle bg-surface px-4 py-3 shadow-card">
        <div className="flex items-center gap-2 text-xs">
          <Sparkles className="h-4 w-4 shrink-0 text-spotlight" />
          <span className="font-semibold text-primary">
            {geminiReady
              ? 'Worker Gemini 활성 · 내 아카이브 근거 기반 Q&A 및 연간 에세이 생성 가능'
              : '0원 로컬 모드 · 설정에서 Worker에 GEMINI_API_KEY를 연결하면 AI 요약·에세이가 활성화됩니다'}
          </span>
        </div>

        {geminiReady && (
          <div className="inline-flex rounded-xl border border-subtle bg-elevated p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setModelTier('precise')}
              className={`rounded-lg px-2.5 py-1 font-bold transition-colors ${
                modelTier === 'precise'
                  ? 'bg-velvet text-white'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              정밀 Helium
            </button>
            <button
              type="button"
              onClick={() => setModelTier('lite')}
              className={`rounded-lg px-2.5 py-1 font-bold transition-colors ${
                modelTier === 'lite'
                  ? 'bg-velvet text-white'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              절약 Flash-Lite
            </button>
          </div>
        )}
      </div>

      {/* B-3: 내 아카이브 AI Q&A */}
      <section
        aria-label="내 아카이브 AI Q&A"
        className="space-y-4 rounded-2xl border border-subtle bg-surface p-5 shadow-card"
      >
        <div>
          <div className="flex items-center gap-2">
            <MessageSquareText className="h-4 w-4 text-velvet" />
            <h2 className="text-sm font-bold text-primary">내 아카이브에게 질문하기</h2>
          </div>
          <p className="mt-0.5 text-xs text-secondary">
            지금까지 쌓은 내 관극 후기와 티켓 기록을 근거로 답합니다. 모든 답변에는 실제 기록 출처 링크가 함께 표시됩니다.
          </p>
        </div>

        {/* 추천 질문 칩 */}
        <div className="flex flex-wrap gap-1.5">
          {SAMPLE_QA_QUESTIONS.map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => void handleAskArchive(sample)}
              className="rounded-full border border-subtle bg-elevated/70 px-3 py-1 text-left text-[11px] font-semibold text-secondary transition-colors hover:border-velvet/40 hover:text-primary"
            >
              {sample}
            </button>
          ))}
        </div>

        {/* 질문 입력 폼 */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleAskArchive();
          }}
          className="flex flex-wrap gap-2"
        >
          <input
            type="text"
            aria-label="내 관극 아카이브 질문 입력"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="예: 올해 본 소극장 연극 중 연기 호평을 남긴 작품 모아줘"
            className="min-w-[220px] flex-1 rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
          />
          <button
            type="submit"
            disabled={askingQa || !question.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-velvet-hover disabled:opacity-45"
          >
            {askingQa ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            {askingQa ? '검색·답변 중...' : geminiReady ? 'AI에게 묻기' : '관련 기록 찾기'}
          </button>
        </form>

        {qaError && (
          <div className="rounded-xl border border-status-danger/35 bg-status-danger/10 px-3.5 py-2.5 text-xs text-status-danger">
            {qaError}
          </div>
        )}

        {/* AI 합성 답변 */}
        {qaResult && (
          <div className="space-y-3 rounded-2xl border border-velvet/25 bg-canvas/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-bold text-velvet">아카이브 AI 답변</span>
              <span className="rounded-full bg-elevated px-2 py-0.5 font-mono text-[10px] text-muted">
                {qaResult.modelUsed} · 근거 {qaCandidates.length}편 검토
              </span>
            </div>

            <p className="whitespace-pre-line text-sm leading-relaxed text-primary">
              {qaResult.data.answer}
            </p>

            {qaResult.data.citations.length > 0 && (
              <div className="space-y-2 border-t border-subtle pt-3">
                <p className="text-[11px] font-bold text-secondary">근거가 된 내 관극 기록</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {qaResult.data.citations.map((cit) => (
                    <button
                      key={cit.reviewId}
                      type="button"
                      onClick={() => onOpenReview(cit.reviewId)}
                      className="flex flex-col rounded-xl border border-subtle bg-surface p-2.5 text-left transition-colors hover:border-velvet/45"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-bold text-primary">{cit.title}</span>
                        <span className="shrink-0 text-[10px] tabular-nums text-muted">
                          {cit.watchedDate}
                        </span>
                      </div>
                      {cit.reason && (
                        <p className="mt-1 line-clamp-2 text-[11px] text-secondary">{cit.reason}</p>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {qaResult.data.followUpQuestions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-subtle pt-3">
                <span className="text-[11px] font-semibold text-muted">이어서 묻기:</span>
                {qaResult.data.followUpQuestions.map((fq) => (
                  <button
                    key={fq}
                    type="button"
                    onClick={() => void handleAskArchive(fq)}
                    className="rounded-full border border-spotlight/35 bg-spotlight/10 px-2.5 py-1 text-[11px] font-semibold text-spotlight hover:bg-spotlight/20"
                  >
                    {fq}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 0원 로컬 근거 검색 폴백 표시 (Gemini 미연결 또는 AI 답변 하단 근거 목록) */}
        {!qaResult && qaCandidates.length > 0 && (
          <div className="space-y-2 rounded-2xl border border-subtle bg-canvas/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-primary">
                로컬 검색으로 찾은 관련 관극 기록 ({qaCandidates.length}편)
              </span>
              {!geminiReady && (
                <span className="text-[11px] text-muted">
                  Worker Gemini 연결 시 종합 답변이 자동 생성됩니다
                </span>
              )}
            </div>
            <div className="divide-y divide-subtle">
              {qaCandidates.slice(0, 6).map((c) => (
                <button
                  key={c.review.id}
                  type="button"
                  onClick={() => onOpenReview(c.review.id)}
                  className="flex w-full items-start justify-between gap-3 py-2.5 text-left transition-colors hover:opacity-80"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-primary">{c.review.title}</span>
                      <span className="text-[11px] tabular-nums text-muted">
                        {c.review.watchedDate || '날짜 미정'} · {c.review.venue}
                      </span>
                    </div>
                    {c.snippet && (
                      <p className="line-clamp-2 text-[11px] text-secondary">{c.snippet}</p>
                    )}
                  </div>
                  <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* B-4: 연간 관극 리캡 */}
      <section
        aria-label="연간 관극 리캡"
        className="space-y-4 rounded-2xl border border-subtle bg-surface p-5 shadow-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-spotlight" />
              <h2 className="text-sm font-bold text-primary">연간 관극 리캡</h2>
            </div>
            <p className="mt-0.5 text-xs text-secondary">
              한 해의 관람 기록·단골 극장·N차 작품·티켓 지출을 한 장으로 요약하고, 원하면 AI 회고 에세이를 덧붙입니다.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {availableYears.length > 0 && (
              <div className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-secondary" />
                <select
                  aria-label="리캡 대상 연도 선택"
                  value={recapYear}
                  onChange={(e) => setRecapYear(e.target.value)}
                  className="rounded-xl border border-subtle bg-elevated px-3 py-1.5 text-base font-bold tabular-nums text-primary focus:border-velvet focus:outline-none sm:text-xs"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>
                      {y}년
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              disabled={yearlyRecap.totalCount === 0}
              onClick={() => void handleCopyRecapText()}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors disabled:opacity-45 ${
                copiedRecap
                  ? 'border-status-ok bg-status-ok text-white'
                  : 'border-subtle bg-elevated text-primary hover:bg-canvas'
              }`}
            >
              {copiedRecap ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <ClipboardCopy className="h-3.5 w-3.5" />
              )}
              {copiedRecap ? '리캡 복사됨' : '리캡 텍스트 복사'}
            </button>

            {geminiReady && (
              <button
                type="button"
                disabled={generatingRecap || yearlyRecap.totalCount === 0}
                onClick={() => void handleGenerateAiRecap()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-velvet-hover disabled:opacity-45"
              >
                {generatingRecap ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" />
                )}
                {generatingRecap
                  ? '에세이 생성 중...'
                  : currentAiRecap
                    ? 'AI 리캡 다시 쓰기'
                    : 'AI 연간 회고 에세이 생성'}
              </button>
            )}
          </div>
        </div>

        {yearlyRecap.totalCount === 0 ? (
          <p className="py-8 text-center text-xs text-muted">
            {recapYear}년에 등록된 관극 기록이 없습니다.
          </p>
        ) : (
          <div className="space-y-4">
            {/* 0원 로컬 요약 카드 */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-xl border border-subtle bg-canvas/60 p-3.5">
                <p className="text-[11px] font-semibold text-secondary">{yearlyRecap.year}년 총 관람</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-primary">
                  {yearlyRecap.totalCount}편
                </p>
                <p className="mt-0.5 text-[10px] text-muted tabular-nums">
                  고유 {yearlyRecap.uniqueTitles}편 · 극장 {yearlyRecap.uniqueVenues}곳
                </p>
              </div>

              <div className="rounded-xl border border-subtle bg-canvas/60 p-3.5">
                <p className="text-[11px] font-semibold text-secondary">최다 관람 월</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-primary">
                  {yearlyRecap.busiestMonth ? yearlyRecap.busiestMonth.month : '-'}
                </p>
                <p className="mt-0.5 text-[10px] text-muted tabular-nums">
                  {yearlyRecap.busiestMonth ? `${yearlyRecap.busiestMonth.count}편 관람` : '집계 없음'}
                </p>
              </div>

              <div className="rounded-xl border border-subtle bg-canvas/60 p-3.5">
                <p className="text-[11px] font-semibold text-secondary">단골 공연장 1위</p>
                <p className="mt-1 truncate text-sm font-bold text-primary">
                  {yearlyRecap.topVenues[0]?.label ?? '-'}
                </p>
                <p className="mt-0.5 text-[10px] text-muted tabular-nums">
                  {yearlyRecap.topVenues[0] ? `${yearlyRecap.topVenues[0].count}회 방문` : '-'}
                </p>
              </div>

              <div className="rounded-xl border border-subtle bg-canvas/60 p-3.5">
                <p className="text-[11px] font-semibold text-secondary">연간 티켓 실결제</p>
                <p className="mt-1 text-lg font-bold tabular-nums text-primary">
                  {yearlyRecap.totalSpend > 0
                    ? `${yearlyRecap.totalSpend.toLocaleString('ko-KR')}원`
                    : '미기재'}
                </p>
                <p className="mt-0.5 text-[10px] text-muted tabular-nums">
                  {yearlyRecap.paidCount > 0
                    ? `평균 ${yearlyRecap.averagePaidPrice.toLocaleString('ko-KR')}원`
                    : '금액 입력 시 집계'}
                </p>
              </div>
            </div>

            {/* AI 연간 에세이 카드 (생성 시 노출) */}
            {currentAiRecap && (
              <div className="space-y-3 rounded-2xl border border-spotlight/40 bg-spotlight/5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-primary">
                    {currentAiRecap.data.headline || `${yearlyRecap.year}년 관극 회고`}
                  </h3>
                  <span className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-[10px] text-muted">
                    {currentAiRecap.modelUsed}
                  </span>
                </div>

                {currentAiRecap.data.seasonKeywords.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {currentAiRecap.data.seasonKeywords.map((kw) => (
                      <span
                        key={kw}
                        className="rounded-full bg-velvet/10 px-2.5 py-0.5 text-[11px] font-bold text-velvet"
                      >
                        #{kw}
                      </span>
                    ))}
                  </div>
                )}

                <p className="whitespace-pre-line text-sm leading-relaxed text-primary">
                  {currentAiRecap.data.tastePortrait}
                </p>

                {currentAiRecap.data.memorableMoments.length > 0 && (
                  <div className="space-y-1.5 border-t border-spotlight/20 pt-3">
                    <p className="text-[11px] font-bold text-spotlight">기억에 남는 순간들</p>
                    <div className="space-y-1.5">
                      {currentAiRecap.data.memorableMoments.map((m) => (
                        <button
                          key={m.reviewId}
                          type="button"
                          onClick={() => onOpenReview(m.reviewId)}
                          className="flex w-full items-start justify-between gap-2 rounded-xl bg-surface px-3 py-2 text-left text-xs transition-colors hover:border-velvet/40 hover:bg-elevated/60"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-primary">{m.title}</span>
                            <span className="mx-1.5 text-muted">·</span>
                            <span className="text-secondary">{m.highlight}</span>
                          </div>
                          <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {currentAiRecap.data.nextYearWish && (
                  <p className="border-t border-spotlight/20 pt-2.5 text-xs font-semibold italic text-secondary">
                    “{currentAiRecap.data.nextYearWish}”
                  </p>
                )}
              </div>
            )}

            {/* 로컬 핵심 테마 & 올해의 한줄평 하이라이트 */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-subtle bg-canvas/50 p-4">
                <p className="text-xs font-bold text-primary">
                  {yearlyRecap.year}년 핵심 테마 &amp; N차 작품
                </p>
                {yearlyRecap.topThemes.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {yearlyRecap.topThemes.map((t) => (
                      <span
                        key={t.label}
                        className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-semibold text-primary shadow-sm"
                      >
                        #{t.label} <span className="tabular-nums text-muted">{t.count}</span>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted">등록된 내부 테마가 없습니다.</p>
                )}

                {yearlyRecap.rewatchedPlays.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 border-t border-subtle pt-2.5">
                    {yearlyRecap.rewatchedPlays.map((p) => (
                      <button
                        key={p.title}
                        type="button"
                        onClick={() => p.reviewIds[0] && onOpenReview(p.reviewIds[0])}
                        className="rounded-lg bg-spotlight/15 px-2.5 py-1 text-[11px] font-bold text-spotlight hover:bg-spotlight/25"
                      >
                        {p.title} · {p.count}회
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-subtle bg-canvas/50 p-4">
                <p className="text-xs font-bold text-primary">{yearlyRecap.year}년 한줄평 하이라이트</p>
                {yearlyRecap.featuredOneLiners.length === 0 ? (
                  <p className="text-[11px] text-muted">한줄평이 작성된 기록이 아직 없습니다.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {yearlyRecap.featuredOneLiners.slice(0, 5).map((item) => (
                      <li key={item.reviewId}>
                        <button
                          type="button"
                          onClick={() => onOpenReview(item.reviewId)}
                          className="w-full rounded-lg bg-surface px-3 py-2 text-left text-xs transition-colors hover:bg-elevated/70"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-bold text-primary">{item.title}</span>
                            <span className="shrink-0 text-[10px] tabular-nums text-muted">
                              {item.watchedDate}
                            </span>
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-secondary">
                            “{item.oneLiner}”
                          </p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
