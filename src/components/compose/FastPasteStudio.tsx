import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  ImagePlus,
  Link2,
  Loader2,
  Sparkles,
  Ticket,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PhotoLightbox } from '@/components/common/PhotoLightbox';
import { SortablePhotoGrid } from '@/components/common/SortablePhotoGrid';
import {
  findMatchingWaitingTicketForReview,
  requestAiParseReview,
} from '@/services/ai/dressCircleAiClient';
import { isNativeAuth } from '@/services/auth/googleAuth';
import { readTextFromClipboard } from '@/services/formatter/clipboard';
import {
  parsePastedReviewText,
  type SmartPasteMode,
} from '@/services/formatter/reviewParser';
import { pickImageFilesFromBrowser } from '@/services/media/photoPicker';
import type { ComposeDraftPayload } from '@/services/storage/localCache';
import type { TheaterReview } from '@/types/schema';

interface FastPasteStudioProps {
  draft: ComposeDraftPayload;
  reviews: TheaterReview[];
  isEditingExisting: boolean;
  initialRawText?: string;
  workerUrl: string;
  geminiReady: boolean;
  linkedWaitingTicketId: string | null;
  onChangeLinkedWaitingTicketId: (reviewId: string | null) => void;
  onApplyPatch: (patch: Partial<ComposeDraftPayload>, mode: 'overwrite' | 'fill_empty') => void;
  onChangePhotos: (nextPhotoIds: string[]) => void;
  onUploadPhoto: (file: File) => Promise<string>;
  onDeletePhoto: (fileId: string) => Promise<void>;
  onSwitchToStructured: () => void;
  onToast: (message: string, tone?: 'info' | 'ok' | 'warn' | 'danger') => void;
}

const MODE_LABELS: Record<SmartPasteMode, string> = {
  json: '구조화 JSON 인식 (100% 정밀)',
  labeled: '라벨 섹션 인식',
  instagram_text: '완성 후기 텍스트 분해',
};

export function FastPasteStudio({
  draft,
  reviews,
  isEditingExisting,
  initialRawText = '',
  workerUrl,
  geminiReady,
  linkedWaitingTicketId,
  onChangeLinkedWaitingTicketId,
  onApplyPatch,
  onChangePhotos,
  onUploadPhoto,
  onDeletePhoto,
  onSwitchToStructured,
  onToast,
}: FastPasteStudioProps) {
  const [rawText, setRawText] = useState(initialRawText);
  const [applyMode, setApplyMode] = useState<'overwrite' | 'fill_empty'>('overwrite');
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const [runningAiSplit, setRunningAiSplit] = useState(false);
  const [aiSplitDoneModel, setAiSplitDoneModel] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [lightboxFileId, setLightboxFileId] = useState<string | null>(null);
  const [userDeclinedAutoLink, setUserDeclinedAutoLink] = useState(false);

  // 외부 URL Scheme / 단축어로 넘어온 initialRawText 반영
  useEffect(() => {
    if (!initialRawText.trim()) return;
    setRawText(initialRawText);
    const parsed = parsePastedReviewText(initialRawText);
    if (parsed.filledFields.length > 0) {
      onApplyPatch(parsed.patch, 'overwrite');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRawText]);

  const parsed = useMemo(() => {
    if (!rawText.trim()) return null;
    return parsePastedReviewText(rawText);
  }, [rawText]);

  // 붙여넣기 직후 대기 중인 티켓 자동 감지
  const detectedWaitingTicket = useMemo(() => {
    if (isEditingExisting) return null;
    const candidateTitle = parsed?.patch.title ?? draft.title;
    const candidateDate = parsed?.patch.watchedDate ?? draft.watchedDate;
    const candidateTime = parsed?.patch.showTime ?? draft.showTime;
    return findMatchingWaitingTicketForReview(reviews, {
      title: candidateTitle,
      watchedDate: candidateDate,
      showTime: candidateTime,
    });
  }, [isEditingExisting, parsed, draft.title, draft.watchedDate, draft.showTime, reviews]);

  useEffect(() => {
    if (isEditingExisting) return;
    if (detectedWaitingTicket && !userDeclinedAutoLink) {
      if (linkedWaitingTicketId !== detectedWaitingTicket.id) {
        onChangeLinkedWaitingTicketId(detectedWaitingTicket.id);
      }
    } else if (!detectedWaitingTicket && linkedWaitingTicketId !== null) {
      onChangeLinkedWaitingTicketId(null);
    }
  }, [
    isEditingExisting,
    detectedWaitingTicket,
    userDeclinedAutoLink,
    linkedWaitingTicketId,
    onChangeLinkedWaitingTicketId,
  ]);

  const handleTextChange = (nextText: string) => {
    setRawText(nextText);
    setAiSplitDoneModel(null);
    setClipboardError(null);
    setUserDeclinedAutoLink(false);
    if (!nextText.trim()) return;
    const res = parsePastedReviewText(nextText);
    if (res.filledFields.length > 0) {
      onApplyPatch(res.patch, applyMode);
    }
  };

  const handleReadClipboard = async () => {
    setClipboardError(null);
    const res = await readTextFromClipboard();
    if (res.ok) {
      handleTextChange(res.text);
      onToast('클립보드의 완성 후기를 바로 반영했습니다. 오른쪽 미리보기를 확인 후 저장하세요.', 'ok');
      return;
    }
    if (res.reason === 'unsupported') {
      setClipboardError(
        '이 환경에서는 클립보드 직접 읽기를 지원하지 않습니다. 아래 입력칸에 붙여넣어 주세요.',
      );
      return;
    }
    if (res.reason === 'empty') {
      setClipboardError('클립보드가 비어 있습니다.');
      return;
    }
    setClipboardError(
      isNativeAuth()
        ? '클립보드 읽기 권한이 차단되었습니다. iOS 붙여넣기 팝업에서 허용을 누르거나 아래 칸을 길게 눌러 붙여넣기해 주세요.'
        : '클립보드 읽기 권한이 차단되었습니다. 아래 칸에 직접 붙여넣기(Cmd+V)해 주세요.',
    );
  };

  const handleAiVerbatimParse = async () => {
    if (!workerUrl || !geminiReady || !rawText.trim() || runningAiSplit) return;
    setRunningAiSplit(true);
    try {
      const res = await requestAiParseReview(workerUrl, rawText, 'lite');
      onApplyPatch(res.patch, applyMode);
      setAiSplitDoneModel(res.modelUsed);
      onToast(
        `원문을 1글자도 변경하지 않고 정밀 분해 및 검색 테마를 추출했습니다 (${res.modelUsed}).`,
        'ok',
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'AI 정밀 분해 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setRunningAiSplit(false);
    }
  };

  const handlePickPhotos = async () => {
    if (uploadingPhoto) return;
    const files = await pickImageFilesFromBrowser(true);
    if (files.length === 0) return;
    setUploadingPhoto(true);
    try {
      const uploadedIds: string[] = [];
      let failed = 0;
      for (const file of files) {
        try {
          const fid = await onUploadPhoto(file);
          uploadedIds.push(fid);
        } catch {
          failed += 1;
        }
      }
      if (uploadedIds.length > 0) {
        onChangePhotos([...draft.photoFileIds, ...uploadedIds]);
      }
      if (failed > 0) {
        onToast(`사진 ${failed}장 업로드에 실패했습니다.`, 'warn');
      }
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemovePhoto = async (fid: string) => {
    onChangePhotos(draft.photoFileIds.filter((id) => id !== fid));
    await onDeletePhoto(fid).catch(() => undefined);
  };

  return (
    <div className="space-y-4">
      <section className="space-y-3.5 rounded-2xl border border-subtle bg-surface p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-primary">완성본 1초 등록</h2>
            <p className="mt-0.5 text-xs text-secondary">
              기존 Gemini 스킬이나 애플 메모장에서 완성한 후기를 붙여넣으면 즉시 구조화·미리보기됩니다.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleReadClipboard()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-velvet-hover"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              클립보드에서 바로 읽기
            </button>
            {rawText && (
              <button
                type="button"
                onClick={() => {
                  setRawText('');
                  setAiSplitDoneModel(null);
                }}
                aria-label="붙여넣기 텍스트 지우기"
                className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-2.5 py-2 text-xs font-semibold text-secondary hover:text-primary"
              >
                <Trash2 className="h-3.5 w-3.5" />
                지우기
              </button>
            )}
          </div>
        </div>

        {clipboardError && (
          <p className="rounded-xl border border-status-warn/30 bg-status-warn/10 px-3 py-2 text-xs text-status-warn">
            {clipboardError}
          </p>
        )}

        {/* 대기 중인 티켓 자동 매칭 배너 */}
        {detectedWaitingTicket && (
          <div className="space-y-2 rounded-2xl border border-spotlight/40 bg-spotlight/10 p-3.5 text-xs">
            <div className="flex items-start gap-2">
              <Ticket className="mt-0.5 h-4 w-4 shrink-0 text-spotlight" />
              <div className="min-w-0 flex-1">
                <p className="font-bold text-primary">
                  후기 대기 중인 ‘{detectedWaitingTicket.title}’ (
                  {detectedWaitingTicket.watchedDate || '날짜 미정'}) 티켓을 찾았습니다!
                </p>
                <p className="mt-0.5 text-[11px] text-secondary">
                  중복 기록을 만들지 않고, 스캔해 둔 티켓 사진·좌석·결제금액을 그대로 품은 채 이번 후기 본문을 합쳐 저장합니다.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pl-6">
              <button
                type="button"
                onClick={() => {
                  setUserDeclinedAutoLink(false);
                  onChangeLinkedWaitingTicketId(detectedWaitingTicket.id);
                }}
                className={`inline-flex items-center gap-1 rounded-xl px-3 py-1 text-[11px] font-bold ${
                  linkedWaitingTicketId === detectedWaitingTicket.id
                    ? 'bg-spotlight text-white'
                    : 'border border-subtle bg-surface text-secondary'
                }`}
              >
                <Link2 className="h-3 w-3" />
                이 티켓에 합쳐서 저장 (추천)
              </button>
              <button
                type="button"
                onClick={() => {
                  setUserDeclinedAutoLink(true);
                  onChangeLinkedWaitingTicketId(null);
                }}
                className={`rounded-xl px-3 py-1 text-[11px] font-bold ${
                  linkedWaitingTicketId === null
                    ? 'bg-velvet text-white'
                    : 'border border-subtle bg-surface text-secondary'
                }`}
              >
                별도 새 후기로 저장
              </button>
            </div>
          </div>
        )}

        <textarea
          id="fast-paste-textarea"
          aria-label="완성 후기 붙여넣기 영역"
          rows={11}
          value={rawText}
          onChange={(e) => handleTextChange(e.target.value)}
          placeholder={`여기에 Gemini 스킬로 완성한 후기 텍스트(또는 JSON)를 그대로 붙여넣으세요.\n\n붙여넣는 즉시 0원으로 자동 분해되며, 이미 찍어 둔 티켓이 있으면 자동으로 연결됩니다.`}
          className="w-full rounded-2xl border border-subtle bg-elevated/50 p-3.5 text-base leading-relaxed text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
        />

        {/* 적용 방식 & AI 원문보존 정밀 분해 */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex cursor-pointer items-center gap-1.5 font-medium text-primary">
              <input
                type="radio"
                name="fastPasteApplyMode"
                checked={applyMode === 'overwrite'}
                onChange={() => setApplyMode('overwrite')}
                className="accent-velvet"
              />
              감지된 항목 덮어쓰기
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 font-medium text-secondary">
              <input
                type="radio"
                name="fastPasteApplyMode"
                checked={applyMode === 'fill_empty'}
                onChange={() => setApplyMode('fill_empty')}
                className="accent-velvet"
              />
              빈 칸만 채우기
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {geminiReady && (
              <button
                type="button"
                disabled={runningAiSplit || !rawText.trim()}
                onClick={() => void handleAiVerbatimParse()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-spotlight/40 bg-spotlight/10 px-3 py-1.5 text-xs font-bold text-spotlight transition-colors hover:bg-spotlight/20 disabled:opacity-45"
              >
                {runningAiSplit ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {runningAiSplit ? '정밀 분해 중...' : 'AI 원문보존 정밀 분해 (~5원)'}
              </button>
            )}
            <button
              type="button"
              onClick={onSwitchToStructured}
              className="text-xs font-bold text-secondary hover:text-velvet"
            >
              세부 항목 수정 →
            </button>
          </div>
        </div>

        {/* 인식 결과 요약 칩 */}
        {parsed && (
          <div className="space-y-2 rounded-2xl border border-subtle bg-canvas/70 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-status-ok">
                <CheckCircle2 className="h-4 w-4" />
                {aiSplitDoneModel
                  ? `AI 원문보존 정밀 분해 완료 (${aiSplitDoneModel})`
                  : MODE_LABELS[parsed.mode]}
              </span>
              <span className="tabular-nums text-[11px] font-semibold text-secondary">
                감지된 항목 {parsed.filledFields.length}개
              </span>
            </div>

            {parsed.filledFields.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {parsed.filledFields.map((label) => (
                  <span
                    key={label}
                    className="rounded-full bg-velvet/10 px-2.5 py-0.5 text-[11px] font-semibold text-velvet"
                  >
                    {label}
                  </span>
                ))}
              </div>
            )}

            {parsed.warnings.length > 0 && (
              <div className="space-y-1 pt-1">
                {parsed.warnings.map((w, i) => (
                  <p key={i} className="flex items-start gap-1.5 text-[11px] text-status-warn">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 커튼콜·현장 사진 바로 추가 (16칸 폼 이동 없이 바로 끝내기) */}
      <section className="space-y-3 rounded-2xl border border-subtle bg-surface p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-primary">커튼콜 · 관극 사진 추가 (선택)</h3>
            <p className="text-[11px] text-secondary">
              사진만 얹고 위 ‘저장’ 또는 ‘저장 + 복사’를 누르면 바로 끝납니다.
            </p>
          </div>
          <button
            type="button"
            disabled={uploadingPhoto}
            onClick={() => void handlePickPhotos()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3 py-1.5 text-xs font-bold text-primary hover:bg-canvas disabled:opacity-50"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            {uploadingPhoto ? '업로드 중...' : '사진 추가'}
          </button>
        </div>

        {draft.photoFileIds.length > 0 && (
          <SortablePhotoGrid
            photoFileIds={draft.photoFileIds}
            altPrefix="첨부 사진"
            onReorder={onChangePhotos}
            onOpenLightbox={(fid) => setLightboxFileId(fid)}
            onRemove={(fid) => void handleRemovePhoto(fid)}
          />
        )}
      </section>

      <PhotoLightbox
        fileId={lightboxFileId}
        fileIds={draft.photoFileIds}
        initialIndex={
          lightboxFileId ? Math.max(0, draft.photoFileIds.indexOf(lightboxFileId)) : 0
        }
        alt="첨부 관극 사진"
        onClose={() => setLightboxFileId(null)}
      />
    </div>
  );
}
