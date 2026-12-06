import {
  Bot,
  Check,
  ClipboardCopy,
  ClipboardPaste,
  Eye,
  PenSquare,
  RotateCcw,
  Save,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { InstagramPreviewPanel } from '@/components/compose/InstagramPreviewPanel';
import { ReviewEditor } from '@/components/compose/ReviewEditor';
import { SmartPasteModal } from '@/components/compose/SmartPasteModal';
import {
  collectAutocompleteCatalog,
  getRewatchHistory,
} from '@/services/analytics/archiveCalculator';
import { copyTextToClipboard } from '@/services/formatter/clipboard';
import {
  formatReviewForInstagram,
  type InstagramFormattableReview,
} from '@/services/formatter/instagramFormatter';
import { SINGLE_REVIEW_AI_PROMPT } from '@/services/formatter/reviewParser';
import {
  clearComposeDraft,
  loadComposeDraft,
  saveComposeDraft,
  type ComposeDraftPayload,
} from '@/services/storage/localCache';
import { useTheaterStore, type ReviewInput } from '@/store/useTheaterStore';
import type { TheaterReview } from '@/types/schema';
import { isValidCalendarDate } from '@/types/validation';

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createEmptyDraft(): ComposeDraftPayload {
  return {
    title: '',
    watchedDate: todayIsoDate(),
    personalCode: '',
    showTime: '19:30',
    runtimeMin: '',
    venue: '',
    selectionReason: '',
    oneLiner: '',
    directionAndScript: '',
    acting: '',
    stagecraft: '',
    recommendation: '',
    recommendationStatus: 'unspecified',
    postscripts: [],
    hashtags: [],
    hideHashtagsOnCopy: false,
    internalThemes: [],
    photoFileIds: [],
  };
}

function reviewToDraft(review: TheaterReview): ComposeDraftPayload {
  return {
    title: review.title,
    watchedDate: review.watchedDate,
    personalCode: review.personalCode,
    showTime: review.showTime,
    runtimeMin: review.runtimeMin ? String(review.runtimeMin) : '',
    venue: review.venue,
    selectionReason: review.selectionReason,
    oneLiner: review.oneLiner ?? '',
    directionAndScript: review.critique.directionAndScript,
    acting: review.critique.acting,
    stagecraft: review.critique.stagecraft,
    recommendation: review.recommendation ?? '',
    recommendationStatus: review.recommendationStatus ?? 'unspecified',
    postscripts: [...review.postscripts],
    hashtags: [...review.hashtags],
    hideHashtagsOnCopy: review.hideHashtagsOnCopy,
    internalThemes: [...review.internalThemes],
    photoFileIds: [...(review.photoFileIds ?? [])],
  };
}

function draftToFormattable(draft: ComposeDraftPayload): InstagramFormattableReview {
  const parsedRuntime = draft.runtimeMin.trim() ? Number(draft.runtimeMin.trim()) : null;
  return {
    title: draft.title,
    watchedDate: draft.watchedDate,
    personalCode: draft.personalCode,
    showTime: draft.showTime,
    runtimeMin:
      parsedRuntime !== null && Number.isFinite(parsedRuntime) && parsedRuntime > 0
        ? Math.round(parsedRuntime)
        : null,
    venue: draft.venue,
    selectionReason: draft.selectionReason,
    oneLiner: draft.oneLiner,
    critique: {
      directionAndScript: draft.directionAndScript,
      acting: draft.acting,
      stagecraft: draft.stagecraft,
    },
    recommendation: draft.recommendation,
    postscripts: draft.postscripts,
    hashtags: draft.hashtags,
    hideHashtagsOnCopy: draft.hideHashtagsOnCopy,
  };
}

export function ComposePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const editId = searchParams.get('edit');
  const draftKey = editId ? `edit:${editId}` : 'new';

  const reviews = useTheaterStore((s) => s.db?.reviews ?? []);
  const addReview = useTheaterStore((s) => s.addReview);
  const updateReview = useTheaterStore((s) => s.updateReview);
  const uploadReviewPhoto = useTheaterStore((s) => s.uploadReviewPhoto);
  const deleteReviewPhoto = useTheaterStore((s) => s.deleteReviewPhoto);
  const showToast = useTheaterStore((s) => s.showToast);

  const editingTarget = useMemo(
    () => (editId ? reviews.find((r) => r.id === editId) ?? null : null),
    [editId, reviews],
  );

  const [draft, setDraft] = useState<ComposeDraftPayload>(() =>
    editingTarget ? reviewToDraft(editingTarget) : createEmptyDraft(),
  );
  const [mobileTab, setMobileTab] = useState<'edit' | 'preview'>('edit');
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [smartPasteOpen, setSmartPasteOpen] = useState(false);

  // 백그라운드 Drive 동기화가 발생해도 현재 편집 중인 드래프트가 덮어씌워지지 않도록 useRef 가드 (SPEC_1 §5.3)
  const initializedKeyRef = useRef<string | null>(null);
  const draftDirtyRef = useRef(false);
  // 기존 저장 후기의 사진 삭제는 최종 [저장] 시점까지 지연(취소/초기화 시 Drive 원본 유실 방지)
  const pendingRemovedPhotoIdsRef = useRef<Set<string>>(new Set());
  // 이번 편집 세션에서 새로 올린 사진 추적 (초기화 시 고아 파일 정리)
  const sessionUploadedPhotoIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (initializedKeyRef.current === draftKey) return;
    initializedKeyRef.current = draftKey;
    draftDirtyRef.current = false;
    pendingRemovedPhotoIdsRef.current = new Set();
    sessionUploadedPhotoIdsRef.current = new Set();

    let cancelled = false;
    const baseDraft = editingTarget ? reviewToDraft(editingTarget) : createEmptyDraft();
    setDraft(baseDraft);

    void loadComposeDraft(draftKey).then((saved) => {
      if (cancelled || draftDirtyRef.current) return;
      if (!saved?.payload) return;

      // 수정 모드에서 저장된 리뷰가 드래프트보다 최신(예: 카드 사진 추가 / 원격 동기화)이면 오래된 드래프트 폐기
      if (editingTarget) {
        const draftMs = Date.parse(saved.updatedAt);
        const targetMs = Date.parse(editingTarget.updatedAt);
        if (!Number.isNaN(draftMs) && !Number.isNaN(targetMs) && draftMs < targetMs) {
          void clearComposeDraft(draftKey);
          return;
        }
      }
      setDraft(saved.payload);
    });

    return () => {
      cancelled = true;
    };
  }, [draftKey, editingTarget]);

  // IndexedDB 자동 임시저장 (400ms 디바운스)
  useEffect(() => {
    if (!draftDirtyRef.current) return;
    const timer = window.setTimeout(() => {
      void saveComposeDraft(draftKey, draft);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [draft, draftKey]);

  const handleDraftChange = (updater: (prev: ComposeDraftPayload) => ComposeDraftPayload) => {
    draftDirtyRef.current = true;
    setValidationError(null);
    setDraft(updater);
  };

  const catalog = useMemo(() => collectAutocompleteCatalog(reviews), [reviews]);

  const previousReviews = useMemo(
    () => getRewatchHistory(reviews, draft.title, editId ?? undefined),
    [reviews, draft.title, editId],
  );

  const formattable = useMemo(() => draftToFormattable(draft), [draft]);

  const buildReviewInput = (): ReviewInput | null => {
    if (!draft.title.trim()) {
      setValidationError('1. 연극 제목을 입력해 주세요.');
      return null;
    }
    if (!isValidCalendarDate(draft.watchedDate.trim())) {
      setValidationError('2-a. 관람일은 실제 달력에 존재하는 YYYY-MM-DD 형식이어야 합니다.');
      return null;
    }
    if (!draft.venue.trim()) {
      setValidationError('3. 공연장명을 입력해 주세요.');
      return null;
    }

    const runtimeTrimmed = draft.runtimeMin.trim();
    let runtimeMin: number | null = null;
    if (runtimeTrimmed) {
      const parsed = Number(runtimeTrimmed);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1440) {
        setValidationError('런타임은 1~1,440 사이의 정수(분)로 입력해 주세요.');
        return null;
      }
      runtimeMin = parsed;
    }

    return {
      title: draft.title,
      watchedDate: draft.watchedDate,
      personalCode: draft.personalCode,
      showTime: draft.showTime,
      runtimeMin,
      venue: draft.venue,
      selectionReason: draft.selectionReason,
      oneLiner: draft.oneLiner,
      critique: {
        directionAndScript: draft.directionAndScript,
        acting: draft.acting,
        stagecraft: draft.stagecraft,
      },
      recommendation: draft.recommendation,
      recommendationStatus: draft.recommendationStatus,
      postscripts: draft.postscripts,
      hashtags: draft.hashtags,
      hideHashtagsOnCopy: draft.hideHashtagsOnCopy,
      internalThemes: draft.internalThemes,
      photoFileIds: draft.photoFileIds,
    };
  };

  const handleSave = async (copyAfterSave: boolean) => {
    const input = buildReviewInput();
    if (!input) return;

    setSaving(true);
    setValidationError(null);
    try {
      const saved = editId
        ? await updateReview(editId, input)
        : await addReview(input);

      // 저장 성공 후에만 지연 삭제 대기 중인 기존 사진들을 Drive에서 정리
      const keptPhotoSet = new Set(saved.photoFileIds ?? []);
      const toDeleteFromDrive = Array.from(pendingRemovedPhotoIdsRef.current).filter(
        (fid) => !keptPhotoSet.has(fid),
      );
      pendingRemovedPhotoIdsRef.current.clear();
      sessionUploadedPhotoIdsRef.current.clear();
      if (toDeleteFromDrive.length > 0) {
        void Promise.all(
          toDeleteFromDrive.map((fid) => deleteReviewPhoto(fid).catch(() => undefined)),
        );
      }

      await clearComposeDraft(draftKey);
      draftDirtyRef.current = false;

      if (copyAfterSave) {
        const text = formatReviewForInstagram(saved);
        const copied = await copyTextToClipboard(text);
        if (copied) {
          showToast('후기를 저장하고 클립보드에 복사했습니다!', 'ok');
        } else {
          showToast(
            '후기는 저장되었으나 클립보드 복사에 실패했습니다. 상세 화면에서 다시 복사해 주세요.',
            'warn',
          );
        }
      } else {
        showToast(editId ? '관극 후기를 수정했습니다.' : '새 관극 후기를 저장했습니다.', 'ok');
      }

      navigate('/');
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : '후기 저장 중 오류가 발생했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmReset = async () => {
    const abandonedUploads = Array.from(sessionUploadedPhotoIdsRef.current);
    sessionUploadedPhotoIdsRef.current.clear();
    pendingRemovedPhotoIdsRef.current.clear();
    if (abandonedUploads.length > 0) {
      void Promise.all(
        abandonedUploads.map((fid) => deleteReviewPhoto(fid).catch(() => undefined)),
      );
    }

    await clearComposeDraft(draftKey);
    draftDirtyRef.current = false;
    setDraft(editingTarget ? reviewToDraft(editingTarget) : createEmptyDraft());
    setResetDialogOpen(false);
    showToast('작성 중인 내용을 초기화했습니다.', 'info');
  };

  const handleUploadDraftPhoto = async (file: File): Promise<string> => {
    const fid = await uploadReviewPhoto(file, file.name);
    sessionUploadedPhotoIdsRef.current.add(fid);
    return fid;
  };

  const handleDeleteDraftPhoto = async (fileId: string): Promise<void> => {
    if (sessionUploadedPhotoIdsRef.current.has(fileId)) {
      sessionUploadedPhotoIdsRef.current.delete(fileId);
      await deleteReviewPhoto(fileId).catch(() => undefined);
      return;
    }
    // 기존 저장본에 연결된 사진은 실제 [저장] 완료 시까지 Drive 원본을 유지
    pendingRemovedPhotoIdsRef.current.add(fileId);
  };

  const handleCopyAiPrompt = async () => {
    const ok = await copyTextToClipboard(SINGLE_REVIEW_AI_PROMPT);
    if (ok) {
      showToast(
        'AI 다듬기용 프롬프트를 복사했습니다. ChatGPT/Gemini에 메모와 함께 붙여넣어 주세요.',
        'ok',
      );
    }
  };

  const handleApplySmartPaste = (
    patch: Partial<ComposeDraftPayload>,
    mode: 'overwrite' | 'fill_empty',
  ) => {
    handleDraftChange((prev) => {
      if (mode === 'overwrite') {
        return { ...prev, ...patch };
      }
      const next = { ...prev };
      const nextMap = next as unknown as Record<string, unknown>;
      for (const [k, v] of Object.entries(patch) as Array<
        [keyof ComposeDraftPayload, ComposeDraftPayload[keyof ComposeDraftPayload]]
      >) {
        if (v === undefined) continue;
        const cur = prev[k];
        if (typeof cur === 'string' && cur.trim() === '' && typeof v === 'string') {
          nextMap[k] = v;
        } else if (Array.isArray(cur) && cur.length === 0 && Array.isArray(v)) {
          nextMap[k] = v;
        } else if (k === 'recommendationStatus' && cur === 'unspecified') {
          nextMap[k] = v;
        } else if (k === 'hideHashtagsOnCopy' && !cur && typeof v === 'boolean') {
          nextMap[k] = v;
        }
      }
      return next;
    });
    showToast('붙여넣은 내용을 후기 입력 폼에 자동 채움했습니다.', 'ok');
  };

  return (
    <div className="space-y-4">
      {/* 상단 제목 & 액션 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-primary sm:text-xl">
            {editId ? '관극 후기 수정' : '새 관극 후기 작성'}
          </h1>
          <p className="mt-0.5 text-xs text-secondary">
            항목별로 정리하면 실시간으로 복사본이 완성됩니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setResetDialogOpen(true)}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-subtle bg-surface px-3 py-2 text-xs font-semibold text-secondary hover:text-primary"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            초기화
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(false)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:bg-surface disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5 shrink-0" />
            {saving ? '저장 중...' : '저장'}
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(true)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-velvet px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-velvet-hover disabled:opacity-50"
          >
            {saving ? (
              <Check className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ClipboardCopy className="h-3.5 w-3.5 shrink-0" />
            )}
            저장 + 복사
          </button>
        </div>
      </div>

      {editId && !editingTarget && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/40 bg-status-warn/10 px-4 py-3 text-xs text-status-warn"
        >
          <span className="font-semibold">
            수정 대상 관극 후기를 찾을 수 없습니다. (삭제되었거나 동기화 전일 수 있습니다.)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/compose', { replace: true })}
              className="rounded-lg border border-status-warn/40 bg-surface px-2.5 py-1 font-bold text-primary hover:bg-elevated"
            >
              새 후기로 작성
            </button>
            <button
              type="button"
              onClick={() => navigate('/', { replace: true })}
              className="rounded-lg bg-velvet px-2.5 py-1 font-bold text-white hover:bg-velvet-hover"
            >
              목록으로 이동
            </button>
          </div>
        </div>
      )}

      {validationError && (
        <div
          role="alert"
          className="rounded-xl border border-status-danger/35 bg-status-danger/10 px-4 py-3 text-xs font-semibold text-status-danger"
        >
          {validationError}
        </div>
      )}

      {/* AI 다듬기 워크플로우 툴바 (2-B 프롬프트 복사 + 2-A/B 하이브리드 붙여넣기 자동 채움) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-subtle bg-surface px-4 py-2.5 shadow-card">
        <div className="text-xs text-secondary">
          <span className="font-bold text-primary">AI 글 다듬기 연동:</span>{' '}
          순서 없이 적은 메모를 AI로 다듬은 뒤 복사해 오면 후기 폼이 한 번에 채워집니다.
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopyAiPrompt()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3 py-1.5 text-xs font-bold text-primary transition-colors hover:border-spotlight/50 hover:text-spotlight"
          >
            <Bot className="h-3.5 w-3.5 text-spotlight" />
            AI 다듬기용 프롬프트 복사
          </button>
          <button
            type="button"
            onClick={() => setSmartPasteOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-velvet/35 bg-velvet/10 px-3 py-1.5 text-xs font-bold text-velvet transition-colors hover:bg-velvet hover:text-white"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            AI 글 붙여넣기 자동 채움
          </button>
        </div>
      </div>

      {/* 모바일 전용 작성/미리보기 세그먼트 토글 */}
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-subtle bg-surface p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab('edit')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition-colors ${
            mobileTab === 'edit' ? 'bg-velvet text-white' : 'text-secondary'
          }`}
        >
          <PenSquare className="h-3.5 w-3.5" />
          후기 작성
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('preview')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition-colors ${
            mobileTab === 'preview' ? 'bg-velvet text-white' : 'text-secondary'
          }`}
        >
          <Eye className="h-3.5 w-3.5" />
          미리보기
        </button>
      </div>

      {/* 데스크톱 분할 뷰 / 모바일 탭 전환 */}
      <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
        <div className={`lg:col-span-7 ${mobileTab === 'preview' ? 'hidden lg:block' : 'block'}`}>
          <ReviewEditor
            draft={draft}
            onChange={handleDraftChange}
            catalog={catalog}
            previousReviews={previousReviews}
            onUploadPhoto={handleUploadDraftPhoto}
            onDeletePhoto={handleDeleteDraftPhoto}
            onPhotoError={(msg) => showToast(msg, 'danger')}
          />
        </div>

        <div
          className={`lg:sticky lg:top-20 lg:col-span-5 ${
            mobileTab === 'edit' ? 'hidden lg:block' : 'block'
          }`}
        >
          <InstagramPreviewPanel
            review={formattable}
            onCopied={() => showToast('후기를 클립보드에 복사했습니다.', 'ok')}
          />
        </div>
      </div>

      <ConfirmDialog
        open={resetDialogOpen}
        title="작성 내용 초기화"
        message="현재 입력 중인 임시 저장 내용을 모두 초기화할까요?"
        confirmLabel="초기화"
        tone="danger"
        onConfirm={handleConfirmReset}
        onCancel={() => setResetDialogOpen(false)}
      />

      <SmartPasteModal
        open={smartPasteOpen}
        onClose={() => setSmartPasteOpen(false)}
        onApply={handleApplySmartPaste}
      />
    </div>
  );
}
