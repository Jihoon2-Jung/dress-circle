import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  ClipboardPaste,
  Eye,
  FileClock,
  FilePlus2,
  FileText,
  LayoutList,
  PenSquare,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FastPasteStudio } from '@/components/compose/FastPasteStudio';
import { FreeMemoStudio } from '@/components/compose/FreeMemoStudio';
import { InstagramPreviewPanel } from '@/components/compose/InstagramPreviewPanel';
import { ReviewEditor } from '@/components/compose/ReviewEditor';
import { SmartPasteModal } from '@/components/compose/SmartPasteModal';
import {
  TicketScanModal,
  type TicketScanApplyPayload,
} from '@/components/ticket/TicketScanModal';
import {
  collectAutocompleteCatalog,
  getRewatchHistory,
} from '@/services/analytics/archiveCalculator';
import {
  getPreferredComposeMode,
  type ComposeStudioMode,
} from '@/services/ai/aiPreferences';
import { fetchWorkerCapabilities } from '@/services/ai/dressCircleAiClient';
import { copyTextToClipboard } from '@/services/formatter/clipboard';
import {
  formatReviewForInstagram,
  type InstagramFormattableReview,
} from '@/services/formatter/instagramFormatter';
import { SINGLE_REVIEW_AI_PROMPT } from '@/services/formatter/reviewParser';
import { resolveEffectiveWorkerUrl } from '@/services/search/embeddingClient';
import {
  clearComposeDraft,
  loadComposeDraft,
  saveComposeDraft,
  type ComposeDraftPayload,
  type ComposeTicketDraftPayload,
} from '@/services/storage/localCache';
import { useTheaterStore, type DraftInput, type ReviewInput } from '@/store/useTheaterStore';
import {
  getAllReviewPhotoFileIds,
  hasStructuredReviewBody,
  hasReviewBody,
  mergeTicketRecords,
  normalizeTicketRecord,
} from '@/types/reviewHelpers';
import type { TheaterDraft, TheaterReview, TicketRecord } from '@/types/schema';
import { isValidCalendarDate } from '@/types/validation';

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createEmptyTicketDraft(): ComposeTicketDraftPayload {
  return {
    photoFileIds: [],
    seat: '',
    seatGrade: '',
    price: '',
    discountType: '',
    bookingChannel: '',
    cast: [],
    production: '',
    seatNote: '',
  };
}

function ticketRecordToDraft(ticket?: TicketRecord | null): ComposeTicketDraftPayload {
  if (!ticket) return createEmptyTicketDraft();
  return {
    photoFileIds: [...(ticket.photoFileIds ?? [])],
    seat: ticket.seat ?? '',
    seatGrade: ticket.seatGrade ?? '',
    price:
      typeof ticket.price === 'number' && Number.isFinite(ticket.price) ? String(ticket.price) : '',
    discountType: ticket.discountType ?? '',
    bookingChannel: ticket.bookingChannel ?? '',
    cast: [...(ticket.cast ?? [])],
    production: ticket.production ?? '',
    seatNote: ticket.seatNote ?? '',
  };
}

function hasAnyTicketDraftContent(ticket?: ComposeTicketDraftPayload): boolean {
  if (!ticket) return false;
  return Boolean(
    ticket.photoFileIds.length > 0 ||
      ticket.seat.trim() ||
      ticket.seatGrade.trim() ||
      ticket.price.trim() ||
      ticket.discountType.trim() ||
      ticket.bookingChannel.trim() ||
      ticket.cast.some((c) => c.trim()) ||
      ticket.production.trim() ||
      (ticket.seatNote ?? '').trim(),
  );
}

function createEmptyDraft(): ComposeDraftPayload {
  return {
    title: '',
    watchedDate: todayIsoDate(),
    dateUncertain: false,
    performancePeriod: '',
    dateHint: '',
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
    ticket: createEmptyTicketDraft(),
    rawMemo: '',
  };
}

function reviewToDraft(review: TheaterReview): ComposeDraftPayload {
  return {
    title: review.title,
    watchedDate: review.watchedDate,
    dateUncertain: Boolean(review.dateUncertain),
    performancePeriod: review.performancePeriod ?? '',
    dateHint: review.dateHint ?? '',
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
    ticket: ticketRecordToDraft(review.ticket),
    rawMemo: review.rawMemo ?? '',
  };
}

function cloudDraftToComposePayload(draft: TheaterDraft): ComposeDraftPayload {
  return {
    title: draft.title,
    watchedDate: draft.watchedDate,
    dateUncertain: Boolean(draft.dateUncertain),
    performancePeriod: draft.performancePeriod ?? '',
    dateHint: draft.dateHint ?? '',
    personalCode: draft.personalCode,
    showTime: draft.showTime,
    runtimeMin: draft.runtimeMin ? String(draft.runtimeMin) : '',
    venue: draft.venue,
    selectionReason: draft.selectionReason,
    oneLiner: draft.oneLiner ?? '',
    directionAndScript: draft.critique.directionAndScript,
    acting: draft.critique.acting,
    stagecraft: draft.critique.stagecraft,
    recommendation: draft.recommendation ?? '',
    recommendationStatus: draft.recommendationStatus ?? 'unspecified',
    postscripts: [...draft.postscripts],
    hashtags: [...draft.hashtags],
    hideHashtagsOnCopy: draft.hideHashtagsOnCopy,
    internalThemes: [...draft.internalThemes],
    photoFileIds: [...(draft.photoFileIds ?? [])],
    ticket: ticketRecordToDraft(draft.ticket),
    rawMemo: draft.rawMemo ?? '',
  };
}

function hasAnyDraftContent(draft: ComposeDraftPayload): boolean {
  return Boolean(
    draft.title.trim() ||
      draft.venue.trim() ||
      draft.dateUncertain ||
      (draft.performancePeriod ?? '').trim() ||
      (draft.dateHint ?? '').trim() ||
      draft.personalCode.trim() ||
      draft.runtimeMin.trim() ||
      draft.selectionReason.trim() ||
      draft.oneLiner.trim() ||
      draft.directionAndScript.trim() ||
      draft.acting.trim() ||
      draft.stagecraft.trim() ||
      draft.recommendation.trim() ||
      (draft.rawMemo ?? '').trim() ||
      draft.postscripts.some((p) => p.trim()) ||
      draft.hashtags.length > 0 ||
      draft.internalThemes.length > 0 ||
      draft.photoFileIds.length > 0 ||
      hasAnyTicketDraftContent(draft.ticket) ||
      draft.recommendationStatus !== 'unspecified' ||
      draft.hideHashtagsOnCopy,
  );
}

function formatTimeHm(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatShortDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${m}/${d} ${hh}:${mm}`;
}

function getDraftPreviewSnippet(draft: TheaterDraft): string {
  const candidates = [
    draft.rawMemo,
    draft.oneLiner,
    draft.critique.directionAndScript,
    draft.critique.acting,
    draft.critique.stagecraft,
    draft.recommendation,
    draft.selectionReason,
  ];
  for (const text of candidates) {
    const cleaned = (text ?? '').replace(/\s+/g, ' ').trim();
    if (cleaned) return cleaned;
  }
  return '';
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
    rawMemo: draft.rawMemo,
  };
}

function resolveInitialStudioMode(options: {
  urlMode: string | null;
  editingTarget: TheaterReview | null;
  editingCloudDraft: TheaterDraft | null;
}): ComposeStudioMode {
  if (
    options.urlMode === 'memo' ||
    options.urlMode === 'paste' ||
    options.urlMode === 'structured'
  ) {
    return options.urlMode;
  }
  if (options.editingTarget) {
    return hasStructuredReviewBody(options.editingTarget) ? 'structured' : 'memo';
  }
  if (options.editingCloudDraft) {
    if (
      options.editingCloudDraft.rawMemo?.trim() &&
      !hasStructuredReviewBody(options.editingCloudDraft)
    ) {
      return 'memo';
    }
    return 'structured';
  }
  return getPreferredComposeMode();
}

export function ComposePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const editId = searchParams.get('edit');
  const draftId = !editId ? searchParams.get('draft') : null;
  const urlMode = searchParams.get('mode');
  const urlImportText = searchParams.get('importText') ?? '';
  const stateImportText =
    (location.state as { importText?: string } | null)?.importText ?? '';
  const incomingImportText = (stateImportText || urlImportText).trim();
  const draftKey = editId ? `edit:${editId}` : draftId ? `draft:${draftId}` : 'new';

  const db = useTheaterStore((s) => s.db);
  const reviews = db?.reviews ?? [];
  const rawDrafts = db?.drafts;
  const storageMode = useTheaterStore((s) => s.storageMode);
  const addReview = useTheaterStore((s) => s.addReview);
  const updateReview = useTheaterStore((s) => s.updateReview);
  const saveDraft = useTheaterStore((s) => s.saveDraft);
  const deleteDraft = useTheaterStore((s) => s.deleteDraft);
  const publishDraftAsReview = useTheaterStore((s) => s.publishDraftAsReview);
  const pullFromRemote = useTheaterStore((s) => s.pullFromRemote);
  const uploadReviewPhoto = useTheaterStore((s) => s.uploadReviewPhoto);
  const deleteReviewPhoto = useTheaterStore((s) => s.deleteReviewPhoto);
  const showToast = useTheaterStore((s) => s.showToast);

  const workerUrl = resolveEffectiveWorkerUrl(db?.metadata.embeddingWorkerUrl) ?? '';
  const customSkillPrompt = db?.metadata.customSkillPrompt ?? null;

  const cloudDrafts = useMemo(() => {
    const list = rawDrafts ?? [];
    return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [rawDrafts]);

  const editingTarget = useMemo(
    () => (editId ? reviews.find((r) => r.id === editId) ?? null : null),
    [editId, reviews],
  );

  const editingCloudDraft = useMemo(
    () => (draftId ? cloudDrafts.find((d) => d.id === draftId) ?? null : null),
    [draftId, cloudDrafts],
  );

  const [draft, setDraft] = useState<ComposeDraftPayload>(() =>
    editingTarget
      ? reviewToDraft(editingTarget)
      : editingCloudDraft
        ? cloudDraftToComposePayload(editingCloudDraft)
        : createEmptyDraft(),
  );
  const [studioMode, setStudioMode] = useState<ComposeStudioMode>(() =>
    resolveInitialStudioMode({ urlMode, editingTarget, editingCloudDraft }),
  );
  const [geminiReady, setGeminiReady] = useState(false);
  const [ticketScanOpen, setTicketScanOpen] = useState(false);
  const [linkedWaitingTicketId, setLinkedWaitingTicketId] = useState<string | null>(null);
  const [pasteSeedText, setPasteSeedText] = useState<string>(() =>
    urlMode === 'paste' ? incomingImportText : '',
  );
  const [mobileTab, setMobileTab] = useState<'edit' | 'preview'>('edit');
  const [saving, setSaving] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [syncingDrafts, setSyncingDrafts] = useState(false);
  const [deletingDraft, setDeletingDraft] = useState(false);
  const [lastDraftSavedAt, setLastDraftSavedAt] = useState<string | null>(
    () => editingCloudDraft?.updatedAt ?? null,
  );
  const [localDraftSavedAt, setLocalDraftSavedAt] = useState<string | null>(null);
  const [draftBoxOpen, setDraftBoxOpen] = useState(false);
  const [deleteDraftTarget, setDeleteDraftTarget] = useState<TheaterDraft | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [smartPasteOpen, setSmartPasteOpen] = useState(false);
  const appliedImportTextRef = useRef<string>('');

  // Worker Gemini 기능 가용 여부 비동기 확인
  useEffect(() => {
    if (!workerUrl) {
      setGeminiReady(false);
      return;
    }
    let cancelled = false;
    void fetchWorkerCapabilities(workerUrl).then((cap) => {
      if (!cancelled) setGeminiReady(Boolean(cap.ok && cap.geminiConfigured));
    });
    return () => {
      cancelled = true;
    };
  }, [workerUrl]);

  // URL mode 파라미터 변경 반영
  useEffect(() => {
    if (urlMode === 'memo' || urlMode === 'paste' || urlMode === 'structured') {
      setStudioMode(urlMode);
    }
  }, [urlMode]);

  // Apple 단축어 / URL Scheme (dresscircle://import?mode=...&text=...) 텍스트 주입
  useEffect(() => {
    if (!incomingImportText || appliedImportTextRef.current === incomingImportText) return;
    appliedImportTextRef.current = incomingImportText;
    if (urlMode === 'paste') {
      setStudioMode('paste');
      setPasteSeedText(incomingImportText);
    } else {
      setStudioMode('memo');
      draftDirtyRef.current = true;
      setDraft((prev) => ({
        ...prev,
        rawMemo: prev.rawMemo?.trim()
          ? `${prev.rawMemo.trim()}\n\n${incomingImportText}`
          : incomingImportText,
      }));
    }
    if (searchParams.has('importText')) {
      const next = new URLSearchParams(searchParams);
      next.delete('importText');
      setSearchParams(next, { replace: true });
    }
  }, [incomingImportText, urlMode, searchParams, setSearchParams]);

  // 백그라운드 Drive 동기화가 발생해도 현재 편집 중인 드래프트가 덮어씌워지지 않도록 useRef 가드 (SPEC_1 §5.3)
  const initializedKeyRef = useRef<string | null>(null);
  const draftDirtyRef = useRef(false);
  const latestDraftRef = useRef<ComposeDraftPayload>(draft);
  latestDraftRef.current = draft;
  const draftKeyRef = useRef<string>(draftKey);
  draftKeyRef.current = draftKey;
  const autosaveTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  // 기존 저장 후기/임시저장본의 사진 삭제는 최종 저장 시점까지 지연(취소/초기화 시 Drive 원본 유실 방지)
  const pendingRemovedPhotoIdsRef = useRef<Set<string>>(new Set());
  // 이번 편집 세션에서 새로 올린 사진 추적 (초기화 시 고아 파일 정리)
  const sessionUploadedPhotoIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (initializedKeyRef.current === draftKey) return;
    initializedKeyRef.current = draftKey;
    draftDirtyRef.current = false;
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    pendingRemovedPhotoIdsRef.current = new Set();
    sessionUploadedPhotoIdsRef.current = new Set();
    setValidationError(null);
    setLocalDraftSavedAt(null);

    let cancelled = false;
    const baseDraft = editingTarget
      ? reviewToDraft(editingTarget)
      : editingCloudDraft
        ? cloudDraftToComposePayload(editingCloudDraft)
        : createEmptyDraft();
    setDraft(baseDraft);
    setLastDraftSavedAt(editingCloudDraft ? editingCloudDraft.updatedAt : null);

    void loadComposeDraft(draftKey).then((saved) => {
      if (cancelled || draftDirtyRef.current) return;
      if (!saved?.payload) return;

      // 수정/임시저장 모드에서 클라우드 저장본이 로컬 자동저장보다 최신이면 오래된 로컬 드래프트 폐기
      const remoteUpdatedAt = editingTarget?.updatedAt ?? editingCloudDraft?.updatedAt ?? null;
      if (remoteUpdatedAt) {
        const draftMs = Date.parse(saved.updatedAt);
        const targetMs = Date.parse(remoteUpdatedAt);
        if (!Number.isNaN(draftMs) && !Number.isNaN(targetMs) && draftMs < targetMs) {
          void clearComposeDraft(draftKey);
          return;
        }
      }
      setDraft({
        ...saved.payload,
        rawMemo: saved.payload.rawMemo ?? baseDraft.rawMemo ?? '',
        ticket: saved.payload.ticket ?? baseDraft.ticket ?? createEmptyTicketDraft(),
      });
      setLocalDraftSavedAt(saved.updatedAt);
    });

    return () => {
      cancelled = true;
    };
  }, [draftKey, editingTarget, editingCloudDraft]);

  // IndexedDB 자동 임시저장 (400ms 디바운스)
  useEffect(() => {
    if (!draftDirtyRef.current) return;
    const timer = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      const savedAt = new Date().toISOString();
      void saveComposeDraft(draftKey, draft).then(() => {
        if (mountedRef.current && draftDirtyRef.current) {
          setLocalDraftSavedAt(savedAt);
        }
      });
    }, 400);
    autosaveTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (autosaveTimerRef.current === timer) {
        autosaveTimerRef.current = null;
      }
    };
  }, [draft, draftKey]);

  // 언마운트 · 백그라운드 전환(visibilitychange) · pagehide 시 대기 중인 로컬 자동저장을 즉시 플러시
  useEffect(() => {
    mountedRef.current = true;
    const flushNow = () => {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      if (!draftDirtyRef.current) return;
      const savedAt = new Date().toISOString();
      void saveComposeDraft(draftKeyRef.current, latestDraftRef.current);
      if (mountedRef.current) {
        setLocalDraftSavedAt(savedAt);
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushNow();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushNow);
    return () => {
      mountedRef.current = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushNow);
      flushNow();
    };
  }, []);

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

  const reportValidationFailure = (message: string, fieldId?: string) => {
    setValidationError(message);
    setMobileTab('edit');
    if (fieldId && fieldId.startsWith('review-') && studioMode !== 'structured') {
      setStudioMode('structured');
    }
    showToast(message, 'danger');
    if (fieldId && typeof window !== 'undefined') {
      window.setTimeout(() => {
        const el = document.getElementById(fieldId);
        if (el) {
          el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          el.focus?.({ preventScroll: true });
        }
      }, 20);
    }
  };

  const parseTicketDraftForSave = (): { ok: true; ticket?: TicketRecord } | { ok: false } => {
    const t = draft.ticket;
    if (!t) return { ok: true, ticket: undefined };
    const priceTrimmed = t.price.trim();
    let parsedPrice: number | undefined;
    if (priceTrimmed) {
      const n = Number(priceTrimmed);
      if (!Number.isInteger(n) || n < 0 || n > 10_000_000) {
        reportValidationFailure(
          '티켓 결제 금액은 0 ~ 10,000,000 사이의 정수(원)로 입력해 주세요.',
          'review-ticket-price',
        );
        return { ok: false };
      }
      parsedPrice = n;
    }
    const normalized = normalizeTicketRecord({
      photoFileIds: t.photoFileIds,
      seat: t.seat,
      seatGrade: t.seatGrade,
      price: parsedPrice,
      discountType: t.discountType,
      bookingChannel: t.bookingChannel,
      cast: t.cast,
      production: t.production,
      seatNote: t.seatNote,
    });
    return { ok: true, ticket: normalized };
  };

  const buildReviewInput = (): ReviewInput | null => {
    if (!draft.title.trim()) {
      reportValidationFailure('1. 연극 제목을 입력해 주세요.', 'review-title');
      return null;
    }
    const watchedDateTrimmed = draft.watchedDate.trim();
    const isDateUncertain = Boolean(draft.dateUncertain);
    if (isDateUncertain) {
      if (watchedDateTrimmed && !isValidCalendarDate(watchedDateTrimmed)) {
        reportValidationFailure(
          '2-a. 관람일을 입력한 경우 실제 달력에 존재하는 YYYY-MM-DD 형식이어야 합니다.',
          'review-date',
        );
        return null;
      }
    } else if (!isValidCalendarDate(watchedDateTrimmed)) {
      reportValidationFailure(
        '2-a. 관람일은 실제 달력에 존재하는 YYYY-MM-DD 형식이어야 합니다.',
        'review-date',
      );
      return null;
    }
    if (!draft.venue.trim()) {
      reportValidationFailure('3. 공연장명을 입력해 주세요.', 'review-venue');
      return null;
    }

    const runtimeTrimmed = draft.runtimeMin.trim();
    let runtimeMin: number | null = null;
    if (runtimeTrimmed) {
      const parsed = Number(runtimeTrimmed);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1440) {
        reportValidationFailure(
          '런타임은 1~1,440 사이의 정수(분)로 입력해 주세요.',
          'review-runtime',
        );
        return null;
      }
      runtimeMin = parsed;
    }

    const parsedTicket = parseTicketDraftForSave();
    if (!parsedTicket.ok) return null;

    const performancePeriodTrimmed = (draft.performancePeriod ?? '').trim();
    const dateHintTrimmed = (draft.dateHint ?? '').trim();
    const rawMemoTrimmed = (draft.rawMemo ?? '').trim();

    return {
      title: draft.title,
      watchedDate: watchedDateTrimmed,
      dateUncertain: isDateUncertain ? true : undefined,
      performancePeriod: performancePeriodTrimmed || undefined,
      dateHint: dateHintTrimmed || undefined,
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
      ticket: parsedTicket.ticket,
      rawMemo: rawMemoTrimmed || undefined,
    };
  };

  const buildDraftInput = (): DraftInput | null => {
    const watchedDateTrimmed = draft.watchedDate.trim();
    if (watchedDateTrimmed && !isValidCalendarDate(watchedDateTrimmed)) {
      reportValidationFailure(
        '2-a. 관람일을 입력한 경우 실제 달력에 존재하는 YYYY-MM-DD 형식이어야 합니다.',
        'review-date',
      );
      return null;
    }

    const runtimeTrimmed = draft.runtimeMin.trim();
    let runtimeMin: number | null = null;
    if (runtimeTrimmed) {
      const parsed = Number(runtimeTrimmed);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1440) {
        reportValidationFailure(
          '런타임은 1~1,440 사이의 정수(분)로 입력해 주세요.',
          'review-runtime',
        );
        return null;
      }
      runtimeMin = parsed;
    }

    const parsedTicket = parseTicketDraftForSave();
    if (!parsedTicket.ok) return null;

    const performancePeriodTrimmed = (draft.performancePeriod ?? '').trim();
    const dateHintTrimmed = (draft.dateHint ?? '').trim();
    const rawMemoTrimmed = (draft.rawMemo ?? '').trim();

    return {
      title: draft.title,
      watchedDate: watchedDateTrimmed,
      dateUncertain: draft.dateUncertain ? true : undefined,
      performancePeriod: performancePeriodTrimmed || undefined,
      dateHint: dateHintTrimmed || undefined,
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
      ticket: parsedTicket.ticket,
      rawMemo: rawMemoTrimmed || undefined,
    };
  };

  const handleSaveDraft = async () => {
    if (editId || saving || savingDraft) return;
    if (!hasAnyDraftContent(draft)) {
      reportValidationFailure('임시저장할 내용을 한 항목 이상 입력해 주세요.', 'review-title');
      return;
    }

    const input = buildDraftInput();
    if (!input) return;

    setSavingDraft(true);
    setValidationError(null);
    try {
      const saved = await saveDraft(input, draftId ?? undefined);

      // 임시저장 성공 후에만 지연 삭제 대기 중인 이전 사진(일반 + 티켓 사진)을 정리
      const keptPhotoSet = new Set(getAllReviewPhotoFileIds(saved));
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

      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      const nextDraftKey = `draft:${saved.id}`;
      await clearComposeDraft(draftKey);
      draftDirtyRef.current = false;
      setLocalDraftSavedAt(null);
      setLastDraftSavedAt(saved.updatedAt);
      setDraft(cloudDraftToComposePayload(saved));

      if (draftId !== saved.id) {
        // URL을 ?draft=<id>로 전환하되 폼이 깜빡이거나 재초기화되지 않도록 ref를 먼저 동기화
        initializedKeyRef.current = nextDraftKey;
        setSearchParams({ draft: saved.id }, { replace: true });
      }

      const synced =
        storageMode === 'google_drive' && useTheaterStore.getState().syncStatus === 'synced';
      showToast(
        synced
          ? '임시저장함에 저장하고 Google Drive에 동기화했습니다.'
          : '임시저장함에 저장했습니다.',
        'ok',
      );
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : '임시저장 중 오류가 발생했습니다.',
      );
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSave = async (copyAfterSave: boolean) => {
    if (saving || savingDraft) return;
    const input = buildReviewInput();
    if (!input) return;

    setSaving(true);
    setValidationError(null);
    try {
      const matchedWaitingTicket =
        !editId && linkedWaitingTicketId
          ? reviews.find((r) => r.id === linkedWaitingTicketId && !hasReviewBody(r)) ?? null
          : null;

      let saved: TheaterReview;
      if (editId) {
        saved = await updateReview(editId, input);
      } else if (matchedWaitingTicket) {
        // 기존 '후기 대기' 티켓 기록에 티켓 사진·좌석·결제금액을 그대로 보존한 채 본문 합체!
        const mergedTicket = mergeTicketRecords(matchedWaitingTicket.ticket, input.ticket);
        saved = await updateReview(matchedWaitingTicket.id, {
          ...input,
          showTime: input.showTime.trim() || matchedWaitingTicket.showTime,
          runtimeMin: input.runtimeMin ?? matchedWaitingTicket.runtimeMin ?? null,
          ticket: mergedTicket,
        });
        if (draftId) {
          await deleteDraft(draftId, { keepPhotos: true });
        }
      } else if (draftId) {
        saved = await publishDraftAsReview(draftId, input);
      } else {
        saved = await addReview(input);
      }

      // 저장 성공 후에만 지연 삭제 대기 중인 기존 사진(일반 + 티켓 사진)을 Drive에서 정리
      const keptPhotoSet = new Set(getAllReviewPhotoFileIds(saved));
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

      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      await clearComposeDraft(draftKey);
      draftDirtyRef.current = false;
      setLocalDraftSavedAt(null);

      if (copyAfterSave) {
        const text = formatReviewForInstagram(saved);
        const copied = await copyTextToClipboard(text);
        if (copied) {
          showToast(
            matchedWaitingTicket
              ? '대기 중이던 티켓 기록에 후기를 합쳐 저장하고 클립보드에 복사했습니다!'
              : '후기를 저장하고 클립보드에 복사했습니다!',
            'ok',
          );
        } else {
          showToast(
            '후기는 저장되었으나 클립보드 복사에 실패했습니다. 상세 화면에서 다시 복사해 주세요.',
            'warn',
          );
        }
      } else {
        showToast(
          editId
            ? '관극 후기를 수정했습니다.'
            : matchedWaitingTicket
              ? '대기 중이던 티켓 기록에 후기를 연결해 저장했습니다.'
              : '새 관극 후기를 저장했습니다.',
          'ok',
        );
      }

      navigate('/');
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : '후기 저장 중 오류가 발생했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenCloudDraft = async (targetId: string) => {
    if (targetId === draftId) return;
    if (draftDirtyRef.current) {
      await saveComposeDraft(draftKey, draft);
    }
    setDraftBoxOpen(false);
    navigate(`/compose?draft=${encodeURIComponent(targetId)}`);
  };

  const handleStartFreshNew = async () => {
    if (draftDirtyRef.current) {
      await saveComposeDraft(draftKey, draft);
    }
    setDraftBoxOpen(false);
    navigate('/compose');
  };

  const handleConfirmDeleteCloudDraft = async () => {
    if (!deleteDraftTarget) return;
    setDeletingDraft(true);
    try {
      const targetId = deleteDraftTarget.id;
      await deleteDraft(targetId);
      await clearComposeDraft(`draft:${targetId}`);

      if (draftId === targetId) {
        const abandonedUploads = Array.from(sessionUploadedPhotoIdsRef.current);
        sessionUploadedPhotoIdsRef.current.clear();
        pendingRemovedPhotoIdsRef.current.clear();
        if (abandonedUploads.length > 0) {
          void Promise.all(
            abandonedUploads.map((fid) => deleteReviewPhoto(fid).catch(() => undefined)),
          );
        }
        draftDirtyRef.current = false;
        setLastDraftSavedAt(null);
        navigate('/compose', { replace: true });
      }

      setDeleteDraftTarget(null);
      showToast('임시저장 후기를 삭제했습니다.', 'info');
    } finally {
      setDeletingDraft(false);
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

    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    await clearComposeDraft(draftKey);
    draftDirtyRef.current = false;
    setLocalDraftSavedAt(null);
    setDraft(
      editingTarget
        ? reviewToDraft(editingTarget)
        : editingCloudDraft
          ? cloudDraftToComposePayload(editingCloudDraft)
          : createEmptyDraft(),
    );
    setResetDialogOpen(false);
    showToast(
      editingCloudDraft
        ? '마지막 임시저장 상태로 되돌렸습니다.'
        : '작성 중인 내용을 초기화했습니다.',
      'info',
    );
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
    // 기존 저장본에 연결된 사진은 실제 저장/임시저장 완료 시까지 Drive 원본을 유지
    pendingRemovedPhotoIdsRef.current.add(fileId);
  };

  const handleCopyAiPrompt = async () => {
    const ok = await copyTextToClipboard(SINGLE_REVIEW_AI_PROMPT);
    if (ok) {
      showToast(
        'AI 다듬기용 프롬프트를 복사했습니다. ChatGPT/Gemini에 메모와 함께 붙여넣어 주세요.',
        'ok',
      );
    } else {
      showToast('클립보드 복사에 실패했습니다. 다시 시도해 주세요.', 'warn');
    }
  };

  const applyDraftPatch = (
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
  };

  const handleApplySmartPaste = (
    patch: Partial<ComposeDraftPayload>,
    mode: 'overwrite' | 'fill_empty',
  ) => {
    applyDraftPatch(patch, mode);
    showToast('붙여넣은 내용을 후기 입력 폼에 자동 채움했습니다.', 'ok');
  };

  const handleApplyTicketScanToCompose = async (payload: TicketScanApplyPayload) => {
    const photoFileId = await handleUploadDraftPhoto(payload.croppedFile);
    handleDraftChange((prev) => {
      const curTicket = prev.ticket ?? createEmptyTicketDraft();
      const mergedTicketPhotos = Array.from(
        new Set([...curTicket.photoFileIds, photoFileId]),
      ).slice(0, 5);
      const mergedCast = Array.from(new Set([...curTicket.cast, ...payload.ticket.cast])).slice(
        0,
        40,
      );
      return {
        ...prev,
        title: payload.title || prev.title,
        watchedDate: payload.watchedDate || prev.watchedDate,
        dateUncertain: payload.dateUncertain ? true : prev.dateUncertain,
        showTime: payload.showTime || prev.showTime,
        venue: payload.venue || prev.venue,
        runtimeMin: payload.runtimeMin || prev.runtimeMin,
        ticket: {
          photoFileIds: mergedTicketPhotos,
          seat: payload.ticket.seat || curTicket.seat,
          seatGrade: payload.ticket.seatGrade || curTicket.seatGrade,
          price: payload.ticket.price !== '' ? payload.ticket.price : curTicket.price,
          discountType: payload.ticket.discountType || curTicket.discountType,
          bookingChannel: payload.ticket.bookingChannel || curTicket.bookingChannel,
          cast: mergedCast,
          production: payload.ticket.production || curTicket.production,
          seatNote: curTicket.seatNote ?? '',
        },
      };
    });
    showToast('크롭된 티켓 사진과 인식 정보를 작성 화면에 반영했습니다.', 'ok');
  };

  const savedTimeText = lastDraftSavedAt ? formatTimeHm(lastDraftSavedAt) : '';
  const localSavedTimeText = localDraftSavedAt ? formatTimeHm(localDraftSavedAt) : '';

  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      {/* 상단 제목 & 액션 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-primary sm:text-xl">
              {editId ? '관극 후기 수정' : '새 관극 후기 작성'}
            </h1>
            {!editId && editingCloudDraft && (
              <span className="inline-flex items-center gap-1 rounded-full border border-spotlight/35 bg-spotlight/10 px-2.5 py-0.5 text-[11px] font-bold text-spotlight">
                <FileClock className="h-3 w-3" />
                임시저장 이어쓰기
              </span>
            )}
            {!editId && cloudDrafts.length === 0 && (
              <button
                type="button"
                disabled={syncingDrafts || storageMode !== 'google_drive'}
                onClick={() => {
                  if (storageMode !== 'google_drive' || syncingDrafts) return;
                  setSyncingDrafts(true);
                  void pullFromRemote({ skipModifiedTimeCheck: true }).finally(() => {
                    setSyncingDrafts(false);
                  });
                }}
                title={
                  storageMode === 'google_drive'
                    ? '다른 기기에서 임시저장한 글이 있는지 Google Drive에서 다시 불러옵니다'
                    : '임시저장함이 비어 있습니다'
                }
                className="inline-flex items-center gap-1 rounded-full border border-subtle bg-elevated px-2.5 py-0.5 text-[11px] font-semibold text-secondary transition-colors hover:border-spotlight/40 hover:text-primary disabled:cursor-default disabled:opacity-80"
              >
                <FileClock className="h-3 w-3" />
                <span>임시저장함 0편</span>
                {storageMode === 'google_drive' && (
                  <RefreshCw className={`h-2.5 w-2.5 ${syncingDrafts ? 'animate-spin' : ''}`} />
                )}
              </button>
            )}
          </div>
          <p className="mt-0.5 text-xs text-secondary">
            항목별로 정리하면 실시간으로 복사본이 완성됩니다.
            {!editId && savedTimeText && (
              <span className="ml-1.5 font-semibold tabular-nums text-spotlight">
                · {savedTimeText} 임시저장됨
              </span>
            )}
            {localSavedTimeText && (
              <span className="ml-1.5 font-semibold tabular-nums text-secondary">
                · {localSavedTimeText} 기기 자동저장됨
              </span>
            )}
          </p>
        </div>

        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-20 flex items-center justify-end gap-1.5 border-t border-subtle bg-surface/95 px-3 py-2.5 shadow-card-hover backdrop-blur-md lg:static lg:flex-wrap lg:justify-start lg:gap-2 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:backdrop-blur-none">
          <button
            type="button"
            onClick={() => setResetDialogOpen(true)}
            className="mr-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-subtle bg-surface px-2.5 py-2 text-xs font-semibold text-secondary hover:text-primary sm:px-3 lg:mr-0"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            초기화
          </button>

          {!editId && (
            <button
              type="button"
              disabled={saving || savingDraft}
              onClick={() => void handleSaveDraft()}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-spotlight/40 bg-spotlight/10 px-2.5 py-2 text-xs font-bold text-spotlight transition-colors hover:bg-spotlight/20 disabled:opacity-50 sm:px-3"
            >
              <FileClock className="h-3.5 w-3.5 shrink-0" />
              {savingDraft ? '임시저장 중...' : '임시저장'}
            </button>
          )}

          <button
            type="button"
            disabled={saving || savingDraft}
            onClick={() => void handleSave(false)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-subtle bg-elevated px-2.5 py-2 text-xs font-bold text-primary hover:bg-surface disabled:opacity-50 sm:px-3.5"
          >
            <Save className="h-3.5 w-3.5 shrink-0" />
            {saving ? '저장 중...' : '저장'}
          </button>

          <button
            type="button"
            disabled={saving || savingDraft}
            onClick={() => void handleSave(true)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-velvet px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-velvet-hover disabled:opacity-50 sm:px-4"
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

      {/* 클라우드 동기화 임시저장함 패널 (새 후기/임시저장 편집 모드) */}
      {!editId && cloudDrafts.length > 0 && (
        <section
          aria-label="임시저장함"
          className="rounded-2xl border border-spotlight/35 bg-surface shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
            <button
              type="button"
              aria-expanded={draftBoxOpen}
              onClick={() => setDraftBoxOpen((v) => !v)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-spotlight/15 text-spotlight">
                <FileClock className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-bold text-primary">
                  <span>임시저장함</span>
                  <span className="rounded-full bg-spotlight/15 px-2 py-0.5 text-[11px] font-bold tabular-nums text-spotlight">
                    {cloudDrafts.length}편
                  </span>
                </div>
                <p className="truncate text-[11px] text-secondary">
                  {editingCloudDraft
                    ? `현재 ‘${editingCloudDraft.title.trim() || '제목 미입력'}’ 이어쓰기 중 · 정식 저장 시 목록에서 자동 정리`
                    : `최근: ${cloudDrafts[0].title.trim() || '(제목 미입력)'} · ${formatShortDateTime(cloudDrafts[0].updatedAt)}`}
                </p>
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              {draftId && (
                <button
                  type="button"
                  onClick={() => void handleStartFreshNew()}
                  className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-2.5 py-1.5 text-xs font-bold text-primary hover:bg-canvas"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  새 빈 후기
                </button>
              )}
              <button
                type="button"
                aria-expanded={draftBoxOpen}
                onClick={() => setDraftBoxOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-2.5 py-1.5 text-xs font-bold text-secondary hover:text-primary"
              >
                {draftBoxOpen ? '접기' : '목록 보기'}
                {draftBoxOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {draftBoxOpen && (
            <div className="divide-y divide-subtle border-t border-subtle px-4 py-1">
              {cloudDrafts.map((item) => {
                const isCurrent = item.id === draftId;
                const displayTitle = item.title.trim() || '(제목 미입력)';
                const snippet = getDraftPreviewSnippet(item);
                const photoCount = item.photoFileIds?.length ?? 0;

                return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-bold text-primary">
                          {displayTitle}
                        </span>
                        {isCurrent && (
                          <span className="rounded-full bg-velvet/10 px-2 py-0.5 text-[10px] font-bold text-velvet">
                            작성 중
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-secondary tabular-nums">
                        <span>{item.watchedDate || '관람일 미정'}</span>
                        {item.venue.trim() && <span>· {item.venue.trim()}</span>}
                        {photoCount > 0 && <span>· 사진 {photoCount}장</span>}
                        <span className="text-muted">· 수정 {formatShortDateTime(item.updatedAt)}</span>
                      </div>
                      {snippet && (
                        <p className="line-clamp-1 text-[11px] text-muted">{snippet}</p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {!isCurrent && (
                        <button
                          type="button"
                          onClick={() => void handleOpenCloudDraft(item.id)}
                          className="rounded-xl border border-spotlight/40 bg-spotlight/10 px-2.5 py-1.5 text-xs font-bold text-spotlight hover:bg-spotlight/20"
                        >
                          이어쓰기
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteDraftTarget(item)}
                        aria-label={`‘${displayTitle}’ 임시저장 삭제`}
                        className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-surface px-2.5 py-1.5 text-xs font-semibold text-status-danger hover:bg-status-danger/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        삭제
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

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

      {draftId && !editingCloudDraft && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/40 bg-status-warn/10 px-4 py-3 text-xs text-status-warn"
        >
          <span className="font-semibold">
            임시저장 후기를 찾을 수 없습니다. (이미 정식 등록되었거나 삭제·동기화 전일 수 있습니다.)
          </span>
          <button
            type="button"
            onClick={() => navigate('/compose', { replace: true })}
            className="rounded-lg border border-status-warn/40 bg-surface px-2.5 py-1 font-bold text-primary hover:bg-elevated"
          >
            새 후기로 작성
          </button>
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

      {/* 3모드 글쓰기 스튜디오 전환 바 (자유 메모 · 완성본 1초 등록 · 항목별 편집) */}
      <div
        role="tablist"
        aria-label="후기 작성 모드 선택"
        className="grid grid-cols-3 gap-1.5 rounded-2xl border border-subtle bg-surface p-1.5 shadow-card"
      >
        {(
          [
            {
              id: 'memo',
              label: '자유 메모',
              sub: '애플 메모장 모드',
              icon: FileText,
            },
            {
              id: 'paste',
              label: '완성본 1초 등록',
              sub: 'Gemini 스킬 결과',
              icon: ClipboardPaste,
            },
            {
              id: 'structured',
              label: '항목별 편집',
              sub: '세부 필드·옵션',
              icon: LayoutList,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = studioMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setStudioMode(tab.id);
                setMobileTab('edit');
              }}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-2 text-center transition-colors sm:flex-row sm:gap-2 sm:py-2.5 ${
                active
                  ? 'bg-velvet text-white shadow-sm'
                  : 'text-secondary hover:bg-elevated hover:text-primary'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="text-xs font-bold leading-tight">{tab.label}</span>
              <span
                className={`hidden text-[10px] font-medium xl:inline ${
                  active ? 'text-white/80' : 'text-muted'
                }`}
              >
                · {tab.sub}
              </span>
            </button>
          );
        })}
      </div>

      {/* 항목별 편집 모드에서만 보조 AI 프롬프트 툴바 노출 */}
      {studioMode === 'structured' && (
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
      )}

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
          {studioMode === 'memo' && (
            <FreeMemoStudio
              draft={draft}
              onChange={handleDraftChange}
              catalog={catalog}
              workerUrl={workerUrl}
              geminiReady={geminiReady}
              customSkillPrompt={customSkillPrompt}
              onOpenTicketScanner={() => setTicketScanOpen(true)}
              onApplySkillPatch={(patch) => {
                applyDraftPatch(patch, 'overwrite');
                setStudioMode('structured');
              }}
              onSwitchToPaste={() => setStudioMode('paste')}
              onToast={showToast}
            />
          )}

          {studioMode === 'paste' && (
            <FastPasteStudio
              draft={draft}
              reviews={reviews}
              isEditingExisting={Boolean(editId)}
              initialRawText={pasteSeedText}
              workerUrl={workerUrl}
              geminiReady={geminiReady}
              linkedWaitingTicketId={linkedWaitingTicketId}
              onChangeLinkedWaitingTicketId={setLinkedWaitingTicketId}
              onApplyPatch={applyDraftPatch}
              onChangePhotos={(nextIds) =>
                handleDraftChange((prev) => ({ ...prev, photoFileIds: nextIds }))
              }
              onUploadPhoto={handleUploadDraftPhoto}
              onDeletePhoto={handleDeleteDraftPhoto}
              onSwitchToStructured={() => setStudioMode('structured')}
              onToast={showToast}
            />
          )}

          {studioMode === 'structured' && (
            <ReviewEditor
              draft={draft}
              onChange={handleDraftChange}
              catalog={catalog}
              previousReviews={previousReviews}
              onUploadPhoto={handleUploadDraftPhoto}
              onDeletePhoto={handleDeleteDraftPhoto}
              onPhotoError={(msg) => showToast(msg, 'danger')}
              onOpenTicketScanner={() => setTicketScanOpen(true)}
            />
          )}
        </div>

        <div
          className={`lg:sticky lg:top-20 lg:col-span-5 ${
            mobileTab === 'edit' ? 'hidden lg:block' : 'block'
          }`}
        >
          <InstagramPreviewPanel
            review={formattable}
            onCopied={() => showToast('후기를 클립보드에 복사했습니다.', 'ok')}
            onCopyFailed={() =>
              showToast('클립보드 복사에 실패했습니다. 본문을 길게 눌러 직접 복사해 주세요.', 'warn')
            }
          />
        </div>
      </div>

      <ConfirmDialog
        open={resetDialogOpen}
        title={editingCloudDraft ? '임시저장 시점으로 되돌리기' : '작성 내용 초기화'}
        message={
          editingCloudDraft
            ? '마지막으로 임시저장한 이후 수정한 내용을 되돌릴까요? (임시저장함의 저장본은 유지됩니다.)'
            : '현재 입력 중인 작성 내용을 모두 초기화할까요?'
        }
        confirmLabel={editingCloudDraft ? '되돌리기' : '초기화'}
        tone="danger"
        onConfirm={handleConfirmReset}
        onCancel={() => setResetDialogOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(deleteDraftTarget)}
        title="임시저장 후기 삭제"
        message={
          deleteDraftTarget
            ? `‘${deleteDraftTarget.title.trim() || '제목 미입력'}’ 임시저장 후기를 삭제할까요?`
            : ''
        }
        confirmLabel="삭제하기"
        tone="danger"
        busy={deletingDraft}
        onConfirm={handleConfirmDeleteCloudDraft}
        onCancel={() => setDeleteDraftTarget(null)}
      />

      <SmartPasteModal
        open={smartPasteOpen}
        onClose={() => setSmartPasteOpen(false)}
        onApply={handleApplySmartPaste}
      />

      <TicketScanModal
        open={ticketScanOpen}
        onClose={() => setTicketScanOpen(false)}
        onApplyToCompose={handleApplyTicketScanToCompose}
      />
    </div>
  );
}
