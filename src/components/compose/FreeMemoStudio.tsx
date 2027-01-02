import {
  Check,
  ChevronDown,
  ClipboardCopy,
  ClipboardPaste,
  FileDiff,
  FileText,
  Loader2,
  Plus,
  ScanLine,
  Sparkles,
  Ticket,
  Trash2,
  Undo2,
  Wand2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { ReviewPhotoThumb } from '@/components/common/PhotoLightbox';
import { AutoCompleteInput } from '@/components/compose/AutoCompleteInput';
import { TextDiffViewer } from '@/components/compose/TextDiffViewer';
import type { AutocompleteCatalog } from '@/services/analytics/archiveCalculator';
import {
  formatMemoBundleForExternalSkill,
  requestAiRunSkill,
} from '@/services/ai/dressCircleAiClient';
import {
  buildComparableReviewBody,
  composeMergedTextFromHunks,
  computeTextDiff,
  type HunkDecision,
} from '@/services/diff/textDiff';
import { copyTextToClipboard, readTextFromClipboard } from '@/services/formatter/clipboard';
import { parsePastedReviewText } from '@/services/formatter/reviewParser';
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

function sanitizePreservingDraftMeta(
  draft: ComposeDraftPayload,
  patch: Partial<ComposeDraftPayload>,
): Partial<ComposeDraftPayload> {
  const next: Partial<ComposeDraftPayload> = { ...patch };
  const preserveIfBlankKeys: Array<
    'title' | 'watchedDate' | 'venue' | 'showTime' | 'runtimeMin' | 'personalCode'
  > = ['title', 'watchedDate', 'venue', 'showTime', 'runtimeMin', 'personalCode'];

  for (const key of preserveIfBlankKeys) {
    const incoming = next[key];
    if (typeof incoming === 'string' && !incoming.trim() && draft[key].trim()) {
      delete next[key];
    }
  }
  // 원본 자유 메모는 다듬기 반영 후에도 반드시 보존
  next.rawMemo = draft.rawMemo;
  return next;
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

  // [작성 | 다듬기 비교] 상태
  const [memoView, setMemoView] = useState<'write' | 'compare'>('write');
  const [polishedText, setPolishedText] = useState('');
  const [polishedSourceLabel, setPolishedSourceLabel] = useState('다듬은 글');
  const [pendingAiPatch, setPendingAiPatch] = useState<Partial<ComposeDraftPayload> | null>(null);
  const [editedAfterAi, setEditedAfterAi] = useState(false);
  const [hunkDecisions, setHunkDecisions] = useState<Record<string, HunkDecision>>({});
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);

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

  const contextKeywords = useMemo(() => {
    const kws: string[] = [];
    if (draft.venue.trim()) kws.push(draft.venue.trim());
    if (ticketDraft?.production.trim()) kws.push(ticketDraft.production.trim());
    if (ticketDraft?.cast.length) kws.push(...ticketDraft.cast);
    return kws;
  }, [draft.venue, ticketDraft?.production, ticketDraft?.cast]);

  const existingStructuredBody = useMemo(() => buildComparableReviewBody(draft), [draft]);

  const diffResult = useMemo(
    () =>
      computeTextDiff(rawMemo, polishedText, {
        contextKeywords,
      }),
    [rawMemo, polishedText, contextKeywords],
  );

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
        '티켓 정보와 자유 메모를 복사했습니다. Gemini에서 다듬은 뒤 [다듬기 비교] 탭에 붙여넣어 비교해 보세요.',
        'ok',
      );
      window.setTimeout(() => setCopiedBundle(false), 2000);
    } else {
      onToast('클립보드 복사에 실패했습니다. 메모 텍스트를 직접 선택해 복사해 주세요.', 'warn');
    }
  };

  const loadPolishedInput = (incoming: string, sourceLabel: string) => {
    setClipboardNotice(null);
    const trimmed = incoming.trim();
    if (!trimmed) {
      setPolishedText('');
      setPendingAiPatch(null);
      setEditedAfterAi(false);
      setHunkDecisions({});
      return;
    }
    const parsed = parsePastedReviewText(trimmed);
    if (parsed.mode === 'json') {
      const body = buildComparableReviewBody(parsed.patch);
      if (body) {
        setPendingAiPatch(parsed.patch);
        setPolishedText(body);
        setPolishedSourceLabel(`${sourceLabel} (JSON)`);
        setEditedAfterAi(false);
        setHunkDecisions({});
        return;
      }
    }
    setPendingAiPatch(null);
    setPolishedText(incoming);
    setPolishedSourceLabel(sourceLabel);
    setEditedAfterAi(false);
    setHunkDecisions({});
  };

  const handlePastePolishedFromClipboard = async () => {
    setClipboardNotice(null);
    const res = await readTextFromClipboard();
    if (!res.ok) {
      if (res.reason === 'empty') {
        setClipboardNotice('클립보드가 비어 있습니다. Gemini에서 다듬은 글을 먼저 복사해 주세요.');
      } else {
        setClipboardNotice(
          '클립보드 읽기 권한이 차단되었습니다. 아래 입력란에 길게 눌러 직접 붙여넣어 주세요.',
        );
      }
      return;
    }
    loadPolishedInput(res.text, '붙여넣은 다듬은 글');
    onToast('클립보드의 다듬은 글을 불러와 원본 메모와 비교했습니다.', 'ok');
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

      const comparableBody = buildComparableReviewBody(res.patch);
      const sourceTitle = `${customSkillPrompt ? '내 Gemini 스킬' : '앱 내 AI'} (${res.modelUsed})`;
      if (comparableBody) {
        setPendingAiPatch(res.patch);
        setPolishedText(comparableBody);
        setPolishedSourceLabel(sourceTitle);
        setEditedAfterAi(false);
        setHunkDecisions({});
        setMemoView('compare');
        onToast(
          `${sourceTitle} 결과를 비교 화면에 띄웠습니다. 바뀐 부분을 확인한 뒤 반영해 주세요.`,
          'ok',
        );
      } else {
        onApplySkillPatch(sanitizePreservingDraftMeta(draft, res.patch));
        onToast(`${sourceTitle}으로 후기 초안을 채웠습니다.`, 'ok');
      }
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'AI 스킬 실행 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setRunningSkill(false);
    }
  };

  const handleApplyComparedResult = () => {
    if (!polishedText.trim()) {
      onToast('반영할 다듬은 글이 비어 있습니다.', 'warn');
      return;
    }

    const keptOriginalCount = diffResult.hunks.filter(
      (h) => h.kind !== 'equal' && (hunkDecisions[h.id] ?? 'after') === 'before',
    ).length;

    // 1) AI 패치를 손대지 않고 전체 채택한 경우: AI의 정밀 항목 분리·내부 테마까지 그대로 반영
    if (pendingAiPatch && !editedAfterAi && keptOriginalCount === 0) {
      onApplySkillPatch(sanitizePreservingDraftMeta(draft, pendingAiPatch));
      setPendingAiPatch(null);
      setHunkDecisions({});
      onToast('다듬은 글을 후기 항목에 반영했습니다. 원본 자유 메모도 함께 보관됩니다.', 'ok');
      return;
    }

    // 2) 문단별 원문 유지 선택·직접 수정·외부 Gemini 텍스트 붙여넣기: 선택 합본 생성 후 파싱 반영
    const mergedText = composeMergedTextFromHunks(diffResult.hunks, hunkDecisions);
    if (!mergedText.trim()) {
      onToast('반영할 본문이 비어 있습니다. 문단 선택을 확인해 주세요.', 'warn');
      return;
    }

    const parsed = parsePastedReviewText(mergedText);
    const metaBase: Partial<ComposeDraftPayload> = {};
    if (pendingAiPatch) {
      if (pendingAiPatch.title) metaBase.title = pendingAiPatch.title;
      if (pendingAiPatch.watchedDate) metaBase.watchedDate = pendingAiPatch.watchedDate;
      if (pendingAiPatch.venue) metaBase.venue = pendingAiPatch.venue;
      if (pendingAiPatch.showTime) metaBase.showTime = pendingAiPatch.showTime;
      if (pendingAiPatch.runtimeMin) metaBase.runtimeMin = pendingAiPatch.runtimeMin;
      if (pendingAiPatch.selectionReason) metaBase.selectionReason = pendingAiPatch.selectionReason;
      if (pendingAiPatch.recommendationStatus) {
        metaBase.recommendationStatus = pendingAiPatch.recommendationStatus;
      }
      if (pendingAiPatch.hashtags && pendingAiPatch.hashtags.length > 0) {
        metaBase.hashtags = pendingAiPatch.hashtags;
      }
      if (pendingAiPatch.internalThemes && pendingAiPatch.internalThemes.length > 0) {
        metaBase.internalThemes = pendingAiPatch.internalThemes;
      }
    }

    const hasParsedBody = Boolean(
      parsed.patch.oneLiner ||
        parsed.patch.directionAndScript ||
        parsed.patch.acting ||
        parsed.patch.stagecraft ||
        parsed.patch.recommendation ||
        (parsed.patch.postscripts && parsed.patch.postscripts.length > 0),
    );

    const finalPatch: Partial<ComposeDraftPayload> = {
      ...metaBase,
      ...parsed.patch,
      oneLiner: parsed.patch.oneLiner ?? '',
      directionAndScript: hasParsedBody
        ? (parsed.patch.directionAndScript ?? '')
        : mergedText.trim(),
      acting: parsed.patch.acting ?? '',
      stagecraft: parsed.patch.stagecraft ?? '',
      recommendation: parsed.patch.recommendation ?? '',
      postscripts: parsed.patch.postscripts ?? [],
    };

    onApplySkillPatch(sanitizePreservingDraftMeta(draft, finalPatch));
    setPendingAiPatch(null);
    setHunkDecisions({});
    onToast(
      keptOriginalCount > 0
        ? `원문 유지 ${keptOriginalCount}곳을 반영한 합본을 후기 항목에 채웠습니다.`
        : '비교 확정한 글을 후기 항목에 반영했습니다. 원본 자유 메모도 함께 보관됩니다.',
      'ok',
    );
  };

  const handleKeepOriginalMemo = () => {
    setMemoView('write');
    onToast('원본 자유 메모를 그대로 유지합니다.', 'info');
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
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-spotlight/40 bg-spotlight/10 px-3 py-1.5 text-xs font-bold text-spotlight transition-colors hover:bg-spotlight/20"
          >
            <ScanLine className="h-3.5 w-3.5 shrink-0" />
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

      {/* 자유 메모장 + [작성 | 다듬기 비교] 스튜디오 */}
      <section className="overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-canvas/50 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* 작성 / 다듬기 비교 전환 */}
            <div
              role="group"
              aria-label="자유 메모장 보기 전환"
              className="inline-flex rounded-xl border border-subtle bg-surface p-0.5"
            >
              <button
                type="button"
                aria-pressed={memoView === 'write'}
                onClick={() => setMemoView('write')}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                  memoView === 'write'
                    ? 'bg-velvet text-white'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <FileText className="h-3 w-3 shrink-0" />
                작성
              </button>
              <button
                type="button"
                aria-pressed={memoView === 'compare'}
                onClick={() => setMemoView('compare')}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                  memoView === 'compare'
                    ? 'bg-velvet text-white'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <FileDiff className="h-3 w-3 shrink-0" />
                다듬기 비교
                {polishedText.trim().length > 0 && (
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      memoView === 'compare' ? 'bg-white' : 'bg-spotlight'
                    }`}
                  />
                )}
              </button>
            </div>

            <span className="hidden text-[11px] text-secondary sm:inline">
              {memoView === 'write'
                ? '그대로 저장해도 메모 원문이 안전하게 보관됩니다'
                : '원본 메모와 다듬은 글의 바뀐 부분을 문단별로 비교·채택합니다'}
            </span>
          </div>

          {memoView === 'write' ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleAppendPostscriptMarker}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-subtle bg-surface px-2 py-1 text-[11px] font-bold text-secondary hover:border-velvet/40 hover:text-primary"
              >
                <Plus className="h-3 w-3 shrink-0 text-velvet" />
                부록(+)
              </button>
              <span className="tabular-nums text-[11px] font-medium text-muted">
                {rawMemo.length.toLocaleString('ko-KR')}자
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handlePastePolishedFromClipboard()}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-velvet/35 bg-velvet/10 px-2.5 py-1 text-[11px] font-bold text-velvet transition-colors hover:bg-velvet hover:text-white"
              >
                <ClipboardPaste className="h-3 w-3 shrink-0" />
                클립보드 붙여넣기
              </button>
              {polishedText.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPolishedText('');
                    setPendingAiPatch(null);
                    setEditedAfterAi(false);
                    setHunkDecisions({});
                  }}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-subtle bg-surface px-2 py-1 text-[11px] font-semibold text-secondary hover:text-status-danger"
                >
                  <Trash2 className="h-3 w-3 shrink-0" />
                  비우기
                </button>
              )}
            </div>
          )}
        </div>

        {memoView === 'write' ? (
          <>
            <textarea
              id="review-free-memo"
              aria-label="자유 관극 메모"
              rows={13}
              value={rawMemo}
              onChange={(e) => onChange((prev) => ({ ...prev, rawMemo: e.target.value }))}
              placeholder={`공연 직후 떠오른 생각, 인상 깊었던 대사, 배우 연기, 조명·무대 디테일, 시야 메모를 애플 메모장처럼 자유롭게 적어 보세요.\n\n다 적은 뒤 아래 '메모+티켓 복사'를 눌러 외부 Gemini 스킬에서 다듬은 글을 [다듬기 비교] 탭에 붙여넣거나, 앱 안에서 바로 다듬어 전후 차이를 비교할 수 있습니다.`}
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
                    <Check className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ClipboardCopy className="h-3.5 w-3.5 shrink-0" />
                  )}
                  {copiedBundle
                    ? '복사됨! Gemini 스킬로 이동하세요'
                    : '메모+티켓 복사 (내 Gemini 스킬용)'}
                </button>

                {geminiReady && (
                  <button
                    type="button"
                    disabled={runningSkill || !rawMemo.trim()}
                    onClick={() => void handleRunInAppSkill()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-spotlight/40 bg-spotlight/10 px-3.5 py-2 text-xs font-bold text-spotlight transition-colors hover:bg-spotlight/20 disabled:opacity-45"
                  >
                    {runningSkill ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : (
                      <Wand2 className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {runningSkill
                      ? '스킬 다듬는 중...'
                      : customSkillPrompt
                        ? '내 스킬로 앱 내 다듬기 · 비교'
                        : 'AI로 앱 내 다듬기 · 비교'}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={onSwitchToPaste}
                className="inline-flex items-center gap-1 text-xs font-bold text-secondary hover:text-velvet"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                이미 완성한 글이 있나요? 완성본 붙여넣기 →
              </button>
            </div>
          </>
        ) : (
          <div className="space-y-4 p-4">
            {clipboardNotice && (
              <p className="rounded-xl border border-status-warn/35 bg-status-warn/10 px-3 py-2 text-xs font-medium text-status-warn">
                {clipboardNotice}
              </p>
            )}

            {/* 다듬은 글이 아직 없을 때: 빠른 붙여넣기 입력 칸 + 기존 본문 불러오기 */}
            {!polishedText.trim() && (
              <div className="space-y-2.5 rounded-xl border border-dashed border-subtle bg-canvas/50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="memo-compare-paste"
                    className="text-xs font-bold text-primary"
                  >
                    외부 Gemini에서 다듬어 온 글 붙여넣기
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {existingStructuredBody && (
                      <button
                        type="button"
                        onClick={() =>
                          loadPolishedInput(existingStructuredBody, '현재 항목별 후기 본문')
                        }
                        className="whitespace-nowrap rounded-lg border border-subtle bg-surface px-2.5 py-1 text-[11px] font-bold text-secondary hover:border-velvet/40 hover:text-primary"
                      >
                        현재 작성된 본문과 비교
                      </button>
                    )}
                    {geminiReady && rawMemo.trim().length > 0 && (
                      <button
                        type="button"
                        disabled={runningSkill}
                        onClick={() => void handleRunInAppSkill()}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-spotlight/40 bg-spotlight/10 px-2.5 py-1 text-[11px] font-bold text-spotlight hover:bg-spotlight/20 disabled:opacity-50"
                      >
                        {runningSkill ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Wand2 className="h-3 w-3" />
                        )}
                        {runningSkill ? '다듬는 중...' : '앱 내 AI로 바로 다듬기'}
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  id="memo-compare-paste"
                  aria-label="다듬은 글 붙여넣기"
                  rows={5}
                  value={polishedText}
                  onChange={(e) => loadPolishedInput(e.target.value, '붙여넣은 다듬은 글')}
                  placeholder="외부 Gemini 스킬로 다듬은 텍스트(또는 JSON)를 여기에 붙여넣으면, 원본 메모와 바뀐 부분이 즉시 하이라이트됩니다."
                  className="w-full resize-y rounded-xl border border-subtle bg-surface px-3 py-2.5 text-sm leading-[1.7] text-primary placeholder:text-muted focus:border-velvet focus:outline-none"
                />
              </div>
            )}

            {/* 2단계 한국어 Diff 뷰어 (문단별 채택/원문 유지 + 누락 감지 + 실시간 직접 수정) */}
            <TextDiffViewer
              beforeText={rawMemo}
              afterText={polishedText}
              beforeLabel="내 원본 메모"
              afterLabel={polishedSourceLabel}
              contextKeywords={contextKeywords}
              interactiveHunks
              hunkDecisions={hunkDecisions}
              onChangeHunkDecision={(hunkId, decision) =>
                setHunkDecisions((prev) => ({ ...prev, [hunkId]: decision }))
              }
              onResetHunkDecisions={() => setHunkDecisions({})}
              editableAfter
              onChangeAfterText={(next) => {
                setPolishedText(next);
                setEditedAfterAi(true);
              }}
              precomputedDiff={diffResult}
            />

            {/* 하단 확정 액션 바 */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-subtle pt-3">
              <button
                type="button"
                onClick={handleKeepOriginalMemo}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-subtle bg-surface px-3 py-2 text-xs font-bold text-secondary hover:text-primary"
              >
                <Undo2 className="h-3.5 w-3.5 shrink-0" />
                원본 메모 유지
              </button>

              <button
                type="button"
                disabled={!polishedText.trim()}
                onClick={handleApplyComparedResult}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-velvet px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-velvet-hover disabled:opacity-45"
              >
                <Check className="h-3.5 w-3.5 shrink-0" />
                이대로 후기 항목에 반영하기
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
