import {
  Check,
  ChevronDown,
  ClipboardCopy,
  Loader2,
  Plus,
  ScanLine,
  Sparkles,
  Ticket,
  Wand2,
} from 'lucide-react';
import { useState } from 'react';
import { ReviewPhotoThumb } from '@/components/common/PhotoLightbox';
import { AutoCompleteInput } from '@/components/compose/AutoCompleteInput';
import type { AutocompleteCatalog } from '@/services/analytics/archiveCalculator';
import {
  formatMemoBundleForExternalSkill,
  requestAiRunSkill,
} from '@/services/ai/dressCircleAiClient';
import { copyTextToClipboard } from '@/services/formatter/clipboard';
import type { ComposeDraftPayload } from '@/services/storage/localCache';
import { buildTicketSummaryParts } from '@/types/reviewHelpers';
import type { TicketRecord } from '@/types/schema';

interface FreeMemoStudioProps {
  draft: ComposeDraftPayload;
  onChange: (updater: (prev: ComposeDraftPayload) => ComposeDraftPayload) => void;
  catalog: AutocompleteCatalog;
  workerUrl: string;
  geminiReady: boolean;
  customSkillPrompt: string | null;
  onOpenTicketScanner: () => void;
  onApplySkillPatch: (patch: Partial<ComposeDraftPayload>) => void;
  onSwitchToPaste: () => void;
  onToast: (message: string, tone?: 'info' | 'ok' | 'warn' | 'danger') => void;
}

export function FreeMemoStudio({
  draft,
  onChange,
  catalog,
  workerUrl,
  geminiReady,
  customSkillPrompt,
  onOpenTicketScanner,
  onApplySkillPatch,
  onSwitchToPaste,
  onToast,
}: FreeMemoStudioProps) {
  const [ticketExpanded, setTicketExpanded] = useState(false);
  const [copiedBundle, setCopiedBundle] = useState(false);
  const [runningSkill, setRunningSkill] = useState(false);

  const rawMemo = draft.rawMemo ?? '';
  const ticketDraft = draft.ticket;
  const ticketPhotoIds = ticketDraft?.photoFileIds ?? [];
  const ticketRecordForSummary: TicketRecord | null = ticketDraft
    ? {
        photoFileIds: ticketPhotoIds,
        seat: ticketDraft.seat.trim() || undefined,
        seatGrade: ticketDraft.seatGrade.trim() || undefined,
        price:
          ticketDraft.price.trim() !== '' && Number.isFinite(Number(ticketDraft.price))
            ? Number(ticketDraft.price)
            : undefined,
        discountType: ticketDraft.discountType.trim() || undefined,
        bookingChannel: ticketDraft.bookingChannel.trim() || undefined,
        cast: ticketDraft.cast,
        production: ticketDraft.production.trim() || undefined,
      }
    : null;
  const ticketSummaryParts = buildTicketSummaryParts(ticketRecordForSummary);
  const hasTicketInfo =
    ticketPhotoIds.length > 0 ||
    ticketSummaryParts.length > 0 ||
    (ticketDraft?.cast.length ?? 0) > 0 ||
    Boolean(ticketDraft?.production.trim());

  const handleAppendPostscriptMarker = () => {
    onChange((prev) => {
      const cur = prev.rawMemo ?? '';
      const prefix = cur.length === 0 || cur.endsWith('\n') ? '' : '\n';
      return { ...prev, rawMemo: `${cur}${prefix}+ ` };
    });
  };

  const handleCopyForExternalSkill = async () => {
    const bundle = formatMemoBundleForExternalSkill(draft);
    if (!bundle.trim()) {
      onToast('복사할 메모나 공연 정보를 먼저 입력해 주세요.', 'warn');
      return;
    }
    const ok = await copyTextToClipboard(bundle);
    if (ok) {
      setCopiedBundle(true);
      onToast(
        '티켓 정보와 자유 메모를 복사했습니다. 기존 Gemini 스킬에 붙여넣은 뒤 완성본을 가져오세요.',
        'ok',
      );
      window.setTimeout(() => setCopiedBundle(false), 2000);
    } else {
      onToast('클립보드 복사에 실패했습니다. 메모 텍스트를 직접 선택해 복사해 주세요.', 'warn');
    }
  };

  const handleRunInAppSkill = async () => {
    if (!workerUrl || !geminiReady || runningSkill) return;
    if (!rawMemo.trim()) {
      onToast('정리할 자유 메모를 먼저 작성해 주세요.', 'warn');
      return;
    }

    setRunningSkill(true);
    try {
      const res = await requestAiRunSkill(workerUrl, {
        memoText: rawMemo,
        ticketContext: {
          title: draft.title.trim() || undefined,
          watchedDate: draft.watchedDate.trim() || undefined,
          showTime: draft.showTime.trim() || undefined,
          runtimeMin: draft.runtimeMin.trim() || undefined,
          venue: draft.venue.trim() || undefined,
          seat: ticketDraft?.seat.trim() || undefined,
          seatGrade: ticketDraft?.seatGrade.trim() || undefined,
          cast: ticketDraft?.cast.length ? ticketDraft.cast : undefined,
          production: ticketDraft?.production.trim() || undefined,
        },
        customSkillPrompt,
        modelTier: 'precise',
      });
      onApplySkillPatch(res.patch);
      onToast(
        `${customSkillPrompt ? '내 Gemini 스킬 지침' : '기본 정리 지침'}(${res.modelUsed})으로 후기 초안을 채웠습니다.`,
        'ok',
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'AI 스킬 실행 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setRunningSkill(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 상단 1줄 공연 헤더 + 티켓 스캔/요약 */}
      <section className="space-y-3 rounded-2xl border border-subtle bg-surface p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-primary">공연 기본 정보 · 티켓 참고</p>
          <button
            type="button"
            onClick={onOpenTicketScanner}
            className="inline-flex items-center gap-1.5 rounded-xl border border-spotlight/40 bg-spotlight/10 px-3 py-1.5 text-xs font-bold text-spotlight transition-colors hover:bg-spotlight/20"
          >
            <ScanLine className="h-3.5 w-3.5" />
            티켓 스캔 · 크롭
          </button>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-12">
          <div className="sm:col-span-5">
            <AutoCompleteInput
              id="memo-title"
              label="연극 제목"
              value={draft.title}
              onChange={(val) => onChange((prev) => ({ ...prev, title: val }))}
              suggestions={catalog.titles}
              placeholder="작품명 (나중에 채워도 됩니다)"
            />
          </div>
          <div className="sm:col-span-3 space-y-1.5">
            <label htmlFor="memo-date" className="block text-xs font-bold text-primary">
              관람일
            </label>
            <input
              id="memo-date"
              type="date"
              value={draft.watchedDate}
              onChange={(e) => onChange((prev) => ({ ...prev, watchedDate: e.target.value }))}
              className="block h-[42px] w-full min-w-0 max-w-full appearance-none rounded-xl border border-subtle bg-elevated/60 px-2.5 py-2 text-base tabular-nums text-primary focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
            />
          </div>
          <div className="sm:col-span-4">
            <AutoCompleteInput
              id="memo-venue"
              label="공연장명"
              value={draft.venue}
              onChange={(val) => onChange((prev) => ({ ...prev, venue: val }))}
              suggestions={catalog.venues}
              placeholder="공연장 / 홀명"
            />
          </div>
        </div>

        {/* 스캔/등록된 티켓 참고 칩 (글 쓰면서 출연진·좌석 바로 확인) */}
        {hasTicketInfo && (
          <div className="overflow-hidden rounded-xl border border-spotlight/30 bg-spotlight/5">
            <button
              type="button"
              onClick={() => setTicketExpanded((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Ticket className="h-3.5 w-3.5 shrink-0 text-spotlight" />
                <span className="truncate font-semibold text-primary">
                  {ticketSummaryParts.length > 0
                    ? ticketSummaryParts.join(' · ')
                    : `등록된 티켓 사진 ${ticketPhotoIds.length}장`}
                </span>
              </div>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-secondary transition-transform ${
                  ticketExpanded ? 'rotate-180' : ''
                }`}
              />
            </button>

            {ticketExpanded && (
              <div className="flex flex-wrap items-start gap-3 border-t border-spotlight/20 px-3 py-2.5 text-xs">
                {ticketPhotoIds[0] && (
                  <ReviewPhotoThumb
                    fileId={ticketPhotoIds[0]}
                    alt="스캔된 티켓"
                    sizeClass="h-20 w-20 shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1 text-[11px] text-secondary">
                  {draft.showTime && (
                    <p>
                      <strong className="text-primary">회차:</strong> {draft.showTime}
                      {draft.runtimeMin ? ` (${draft.runtimeMin}분)` : ''}
                    </p>
                  )}
                  {ticketDraft?.production && (
                    <p>
                      <strong className="text-primary">극단·제작사:</strong> {ticketDraft.production}
                    </p>
                  )}
                  {ticketDraft && ticketDraft.cast.length > 0 && (
                    <p>
                      <strong className="text-primary">출연진:</strong> {ticketDraft.cast.join(', ')}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 애플 메모장 스타일 백지 자유 글쓰기 캔버스 */}
      <section className="overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-canvas/50 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className="font-bold text-primary">자유 메모장</span>
            <span className="text-[11px] text-secondary">
              그대로 저장해도 메모 원문이 안전하게 보관됩니다
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAppendPostscriptMarker}
              className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-2 py-1 text-[11px] font-bold text-secondary hover:border-velvet/40 hover:text-primary"
            >
              <Plus className="h-3 w-3 text-velvet" />
              부록(+)
            </button>
            <span className="tabular-nums text-[11px] font-medium text-muted">
              {rawMemo.length.toLocaleString('ko-KR')}자
            </span>
          </div>
        </div>

        <textarea
          id="review-free-memo"
          aria-label="자유 관극 메모"
          rows={13}
          value={rawMemo}
          onChange={(e) => onChange((prev) => ({ ...prev, rawMemo: e.target.value }))}
          placeholder={`공연 직후 떠오른 생각, 인상 깊었던 대사, 배우 연기, 조명·무대 디테일, 시야 메모를 애플 메모장처럼 자유롭게 적어 보세요.\n\n다 적은 뒤 아래 '메모+티켓 복사'를 눌러 기존 Gemini 스킬에 넘기거나, 앱 안에서 바로 정리할 수 있습니다.`}
          className="min-h-[300px] w-full resize-y border-0 bg-surface px-4 py-4 text-base leading-[1.8] text-primary placeholder:text-muted/80 focus:outline-none sm:px-5 sm:py-5"
        />

        {/* 하단 워크플로우 연결 액션 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-subtle bg-canvas/50 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyForExternalSkill()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-velvet/35 bg-velvet/10 px-3.5 py-2 text-xs font-bold text-velvet transition-colors hover:bg-velvet hover:text-white"
            >
              {copiedBundle ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <ClipboardCopy className="h-3.5 w-3.5" />
              )}
              {copiedBundle ? '복사됨! Gemini 스킬로 이동하세요' : '메모+티켓 복사 (내 Gemini 스킬용)'}
            </button>

            {geminiReady && (
              <button
                type="button"
                disabled={runningSkill || !rawMemo.trim()}
                onClick={() => void handleRunInAppSkill()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-spotlight/40 bg-spotlight/10 px-3.5 py-2 text-xs font-bold text-spotlight transition-colors hover:bg-spotlight/20 disabled:opacity-45"
              >
                {runningSkill ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" />
                )}
                {runningSkill
                  ? '스킬 정리 중...'
                  : customSkillPrompt
                    ? '내 스킬로 앱 내 바로 완성'
                    : 'AI로 앱 내 바로 완성'}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onSwitchToPaste}
            className="inline-flex items-center gap-1 text-xs font-bold text-secondary hover:text-velvet"
          >
            <Sparkles className="h-3.5 w-3.5" />
            이미 완성한 글이 있나요? 완성본 붙여넣기 →
          </button>
        </div>
      </section>
    </div>
  );
}
