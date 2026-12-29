import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  Crop,
  Eye,
  Image as ImageIcon,
  Link2,
  Loader2,
  Maximize2,
  PenSquare,
  RotateCw,
  ScanLine,
  Sparkles,
  Ticket,
  Wand2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { BottomSheet } from '@/components/common/BottomSheet';
import { collectAutocompleteCatalog } from '@/services/analytics/archiveCalculator';
import {
  getPreferredOcrTier,
  setPreferredOcrTier,
  type GeminiModelTier,
} from '@/services/ai/aiPreferences';
import {
  fetchWorkerCapabilities,
  findMatchingReviewForTicketScan,
  requestTicketOcr,
  type WorkerCapabilities,
} from '@/services/ai/dressCircleAiClient';
import { pickTicketImage } from '@/services/media/photoPicker';
import {
  autoDetectQuadFromCanvas,
  clampPoint,
  DEFAULT_TICKET_QUAD,
  exportCroppedTicketImage,
  isConvexQuad,
  loadOrientedTicketCanvas,
  rotateCanvas90CW,
  rotateQuad90CW,
  warpTicketCanvas,
  type Point2D,
  type ProcessedTicketImage,
  type QuadPoints,
  type TicketAspectPreset,
  type TicketFilterMode,
} from '@/services/media/ticketCropper';
import { resolveEffectiveWorkerUrl } from '@/services/search/embeddingClient';
import { useTheaterStore } from '@/store/useTheaterStore';
import { hasReviewBody, normalizeTicketRecord } from '@/types/reviewHelpers';
import type { TheaterReview, TicketRecord } from '@/types/schema';
import { isValidCalendarDate } from '@/types/validation';

export interface TicketScanApplyPayload {
  croppedFile: File;
  title: string;
  watchedDate: string;
  dateUncertain: boolean;
  showTime: string;
  venue: string;
  runtimeMin: string;
  ticket: {
    seat: string;
    seatGrade: string;
    price: string;
    discountType: string;
    bookingChannel: string;
    cast: string[];
    production: string;
  };
}

interface TicketScanModalProps {
  open: boolean;
  onClose: () => void;
  /** 기존 특정 후기 상세에서 '티켓 스캔해서 연결'로 연 경우 */
  targetReview?: TheaterReview | null;
  /** ComposePage 내부에서 현재 작성 중인 글/메모에 직접 적용할 때 */
  onApplyToCompose?: (payload: TicketScanApplyPayload) => Promise<void> | void;
  /** 새 티켓 기록 저장 또는 기존 후기 연결 완료 후 후속 액션 */
  onCompleted?: (result: { review: TheaterReview; nextAction: 'done' | 'memo' }) => void;
}

type ModalStep = 'select' | 'crop' | 'review';

interface EditableOcrForm {
  title: string;
  watchedDate: string;
  dateUncertain: boolean;
  showTime: string;
  venue: string;
  runtimeMin: string;
  seat: string;
  seatGrade: string;
  price: string;
  discountType: string;
  bookingChannel: string;
  castText: string;
  production: string;
}

const EMPTY_OCR_FORM: EditableOcrForm = {
  title: '',
  watchedDate: '',
  dateUncertain: false,
  showTime: '',
  venue: '',
  runtimeMin: '',
  seat: '',
  seatGrade: '',
  price: '',
  discountType: '',
  bookingChannel: '',
  castText: '',
  production: '',
};

const ASPECT_OPTIONS: Array<{ value: TicketAspectPreset; label: string }> = [
  { value: 'auto', label: '자동 비율' },
  { value: 'landscape', label: '가로 티켓' },
  { value: 'portrait', label: '세로 티켓' },
  { value: 'photo_ticket', label: '포토티켓' },
];

const FILTER_OPTIONS: Array<{ value: TicketFilterMode; label: string }> = [
  { value: 'original', label: '원본' },
  { value: 'vivid', label: '선명하게' },
  { value: 'scan', label: '문서 스캔' },
];

const CORNER_LABELS = ['좌상', '우상', '우하', '좌하'] as const;

export function TicketScanModal({
  open,
  onClose,
  targetReview = null,
  onApplyToCompose,
  onCompleted,
}: TicketScanModalProps) {
  const db = useTheaterStore((s) => s.db);
  const addReview = useTheaterStore((s) => s.addReview);
  const mergeTicketIntoReview = useTheaterStore((s) => s.mergeTicketIntoReview);
  const uploadReviewPhoto = useTheaterStore((s) => s.uploadReviewPhoto);
  const showToast = useTheaterStore((s) => s.showToast);

  const reviews = useMemo(() => db?.reviews ?? [], [db?.reviews]);
  const catalog = useMemo(() => collectAutocompleteCatalog(reviews), [reviews]);
  const workerUrl = resolveEffectiveWorkerUrl(db?.metadata.embeddingWorkerUrl) ?? '';

  const [step, setStep] = useState<ModalStep>('select');
  const [capabilities, setCapabilities] = useState<WorkerCapabilities | null>(null);
  const [checkingWorker, setCheckingWorker] = useState(false);

  // Crop 단계 상태
  const [loadingImage, setLoadingImage] = useState(false);
  const [sourceCanvas, setSourceCanvas] = useState<HTMLCanvasElement | null>(null);
  const [quad, setQuad] = useState<QuadPoints>(DEFAULT_TICKET_QUAD);
  const [aspectPreset, setAspectPreset] = useState<TicketAspectPreset>('auto');
  const [filterMode, setFilterMode] = useState<TicketFilterMode>('vivid');
  const [previewCropped, setPreviewCropped] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [draggingCorner, setDraggingCorner] = useState<number | null>(null);

  // OCR · 검수 단계 상태
  const [ocrTier, setOcrTier] = useState<GeminiModelTier>(() => getPreferredOcrTier());
  const [runningOcr, setRunningOcr] = useState(false);
  const [processedTicket, setProcessedTicket] = useState<ProcessedTicketImage | null>(null);
  const [ocrModelUsed, setOcrModelUsed] = useState<string | null>(null);
  const [ocrNote, setOcrNote] = useState('');
  const [uncertainFields, setUncertainFields] = useState<string[]>([]);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [form, setForm] = useState<EditableOcrForm>(EMPTY_OCR_FORM);
  const [linkMode, setLinkMode] = useState<'link' | 'new'>('link');
  const [saving, setSaving] = useState(false);

  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // 모달 열릴 때 상태 초기화 & Worker Gemini 지원 여부 확인
  useEffect(() => {
    if (!open) return;
    setStep('select');
    setSourceCanvas(null);
    setQuad(DEFAULT_TICKET_QUAD);
    setAspectPreset('auto');
    setFilterMode('vivid');
    setPreviewCropped(false);
    setPreviewDataUrl(null);
    setDraggingCorner(null);
    setProcessedTicket(null);
    setOcrModelUsed(null);
    setOcrNote('');
    setUncertainFields([]);
    setOcrError(null);
    setLinkMode('link');
    setForm(
      targetReview
        ? {
            ...EMPTY_OCR_FORM,
            title: targetReview.title,
            watchedDate: targetReview.watchedDate,
            dateUncertain: Boolean(targetReview.dateUncertain),
            showTime: targetReview.showTime,
            venue: targetReview.venue,
            runtimeMin: targetReview.runtimeMin ? String(targetReview.runtimeMin) : '',
            seat: targetReview.ticket?.seat ?? '',
            seatGrade: targetReview.ticket?.seatGrade ?? '',
            price:
              typeof targetReview.ticket?.price === 'number'
                ? String(targetReview.ticket.price)
                : '',
            discountType: targetReview.ticket?.discountType ?? '',
            bookingChannel: targetReview.ticket?.bookingChannel ?? '',
            castText: (targetReview.ticket?.cast ?? []).join(', '),
            production: targetReview.ticket?.production ?? '',
          }
        : EMPTY_OCR_FORM,
    );

    if (!workerUrl) {
      setCapabilities(null);
      return;
    }

    let cancelled = false;
    setCheckingWorker(true);
    void fetchWorkerCapabilities(workerUrl)
      .then((cap) => {
        if (!cancelled) setCapabilities(cap);
      })
      .finally(() => {
        if (!cancelled) setCheckingWorker(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, targetReview, workerUrl]);

  const geminiReady = Boolean(workerUrl && capabilities?.ok && capabilities?.geminiConfigured);

  // 4꼭짓점 편집 캔버스 렌더링
  const drawEditorCanvas = useCallback(() => {
    const canvas = displayCanvasRef.current;
    if (!canvas || !sourceCanvas) return;

    const maxDisplayW = 720;
    const maxDisplayH = 520;
    const scale = Math.min(maxDisplayW / sourceCanvas.width, maxDisplayH / sourceCanvas.height, 1);
    const w = Math.max(1, Math.round(sourceCanvas.width * scale));
    const h = Math.max(1, Math.round(sourceCanvas.height * scale));

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(sourceCanvas, 0, 0, w, h);

    const pts = quad.map((p) => ({ x: p.x * w, y: p.y * h }));

    // 바깥 영역 어둡게 마스킹 (even-odd rule)
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.closePath();
    ctx.fill('evenodd');
    ctx.restore();

    // 티켓 경계선 + 내부 3분할 가이드라인
    ctx.save();
    ctx.strokeStyle = '#EAB308';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.closePath();
    ctx.stroke();

    // 은은한 1/3 그리드선
    ctx.strokeStyle = 'rgba(234, 179, 8, 0.35)';
    ctx.lineWidth = 1;
    for (const t of [1 / 3, 2 / 3]) {
      const topX = pts[0].x + (pts[1].x - pts[0].x) * t;
      const topY = pts[0].y + (pts[1].y - pts[0].y) * t;
      const botX = pts[3].x + (pts[2].x - pts[3].x) * t;
      const botY = pts[3].y + (pts[2].y - pts[3].y) * t;
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.lineTo(botX, botY);
      ctx.stroke();

      const leftX = pts[0].x + (pts[3].x - pts[0].x) * t;
      const leftY = pts[0].y + (pts[3].y - pts[0].y) * t;
      const rightX = pts[1].x + (pts[2].x - pts[1].x) * t;
      const rightY = pts[1].y + (pts[2].y - pts[1].y) * t;
      ctx.beginPath();
      ctx.moveTo(leftX, leftY);
      ctx.lineTo(rightX, rightY);
      ctx.stroke();
    }

    // 4꼭짓점 핸들 원
    pts.forEach((pt, idx) => {
      const active = draggingCorner === idx;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, active ? 13 : 10, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#6B1D2F' : '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#EAB308';
      ctx.stroke();
    });
    ctx.restore();
  }, [sourceCanvas, quad, draggingCorner]);

  // 드래그 중 2.5x 손가락 가림 방지 확대 돋보기 렌더링
  const drawLoupe = useCallback(() => {
    const loupe = loupeCanvasRef.current;
    if (!loupe || !sourceCanvas || draggingCorner === null) return;
    const ctx = loupe.getContext('2d');
    if (!ctx) return;

    const size = loupe.width;
    const corner = quad[draggingCorner];
    const cx = corner.x * sourceCanvas.width;
    const cy = corner.y * sourceCanvas.height;
    const zoom = 2.5;
    const sampleSize = Math.max(40, Math.round(size / zoom));
    const half = sampleSize / 2;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#18181D';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(
      sourceCanvas,
      cx - half,
      cy - half,
      sampleSize,
      sampleSize,
      0,
      0,
      size,
      size,
    );

    // 십자 조준선
    ctx.strokeStyle = '#EAB308';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.stroke();
  }, [sourceCanvas, quad, draggingCorner]);

  useEffect(() => {
    if (step === 'crop' && !previewCropped) {
      drawEditorCanvas();
    }
  }, [step, previewCropped, drawEditorCanvas]);

  useEffect(() => {
    if (step === 'crop' && !previewCropped && draggingCorner !== null) {
      drawLoupe();
    }
  }, [step, previewCropped, draggingCorner, drawLoupe]);

  // 미리보기 토글 시 실시간 워프 갱신
  useEffect(() => {
    if (step !== 'crop' || !previewCropped || !sourceCanvas) {
      setPreviewDataUrl(null);
      return;
    }
    const warped = warpTicketCanvas(sourceCanvas, quad, {
      aspectPreset,
      filter: filterMode,
      maxDim: 900,
    });
    setPreviewDataUrl(warped.toDataURL('image/jpeg', 0.88));
  }, [step, previewCropped, sourceCanvas, quad, aspectPreset, filterMode]);

  const handleLoadFile = async (file: File) => {
    setLoadingImage(true);
    setOcrError(null);
    try {
      const canvas = await loadOrientedTicketCanvas(file, 1800);
      const detected = autoDetectQuadFromCanvas(canvas);
      setSourceCanvas(canvas);
      setQuad(detected);
      setPreviewCropped(false);
      setStep('crop');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '티켓 이미지를 불러오지 못했습니다.',
        'danger',
      );
    } finally {
      setLoadingImage(false);
    }
  };

  const handlePickSource = async (source: 'camera' | 'gallery') => {
    if (loadingImage) return;
    const file = await pickTicketImage(source);
    if (!file) return;
    await handleLoadFile(file);
  };

  const getNormalizedPointer = (e: ReactPointerEvent<HTMLCanvasElement>): Point2D | null => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return clampPoint({
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    });
  };

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const pt = getNormalizedPointer(e);
    if (!pt) return;

    let closestIdx = -1;
    let minDist = 0.14; // 터치 친화적 반경
    quad.forEach((corner, idx) => {
      const d = Math.hypot(corner.x - pt.x, corner.y - pt.y);
      if (d < minDist) {
        minDist = d;
        closestIdx = idx;
      }
    });

    if (closestIdx >= 0) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraggingCorner(closestIdx);
    }
  };

  const handleCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (draggingCorner === null) return;
    const pt = getNormalizedPointer(e);
    if (!pt) return;

    setQuad((prev) => {
      const next = prev.map((c, idx) => (idx === draggingCorner ? pt : c)) as QuadPoints;
      return isConvexQuad(next) ? next : prev;
    });
  };

  const handleCanvasPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (draggingCorner !== null) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setDraggingCorner(null);
    }
  };

  const handleRotate90 = () => {
    if (!sourceCanvas) return;
    const rotated = rotateCanvas90CW(sourceCanvas);
    setSourceCanvas(rotated);
    setQuad((prev) => rotateQuad90CW(prev));
  };

  const handleAutoDetectQuad = () => {
    if (!sourceCanvas) return;
    setQuad(autoDetectQuadFromCanvas(sourceCanvas));
  };

  const handleFullQuad = () => {
    setQuad([
      { x: 0.02, y: 0.02 },
      { x: 0.98, y: 0.02 },
      { x: 0.98, y: 0.98 },
      { x: 0.02, y: 0.98 },
    ]);
  };

  const handleChangeTier = (nextTier: GeminiModelTier) => {
    setOcrTier(nextTier);
    setPreferredOcrTier(nextTier);
  };

  const handleProceedFromCrop = async (runGeminiOcr: boolean) => {
    if (!sourceCanvas || runningOcr) return;
    setRunningOcr(true);
    setOcrError(null);
    try {
      const warped = warpTicketCanvas(sourceCanvas, quad, {
        aspectPreset,
        filter: filterMode,
      });
      const exported = await exportCroppedTicketImage(warped);
      setProcessedTicket(exported);

      if (!runGeminiOcr || !workerUrl) {
        setOcrModelUsed(null);
        setOcrNote(
          !runGeminiOcr
            ? 'OCR을 건너뛰고 크롭된 티켓 사진으로 진행합니다. 필요한 정보를 직접 확인·입력해 주세요.'
            : '설정에서 Worker URL 및 GEMINI_API_KEY가 연결되면 자동 OCR을 사용할 수 있습니다.',
        );
        setUncertainFields([]);
        setStep('review');
        return;
      }

      const ocrRes = await requestTicketOcr(workerUrl, {
        imageBase64: exported.base64Data,
        mimeType: exported.mimeType,
        modelTier: ocrTier,
        knownVenues: catalog.venues.slice(0, 120),
        knownTitles: catalog.titles.slice(0, 60),
      });

      const r = ocrRes.result;
      setOcrModelUsed(ocrRes.modelUsed);
      setOcrNote(r.ocrNote ?? '');
      setUncertainFields(r.uncertainFields ?? []);
      setForm((prev) => ({
        title: r.title ?? prev.title,
        watchedDate: r.watchedDate ?? prev.watchedDate,
        dateUncertain: !r.watchedDate && !prev.watchedDate,
        showTime: r.showTime ?? prev.showTime,
        venue: r.venue ?? prev.venue,
        runtimeMin: r.runtimeMin !== null ? String(r.runtimeMin) : prev.runtimeMin,
        seat: r.ticket.seat ?? prev.seat,
        seatGrade: r.ticket.seatGrade ?? prev.seatGrade,
        price: r.ticket.price !== null ? String(r.ticket.price) : prev.price,
        discountType: r.ticket.discountType ?? prev.discountType,
        bookingChannel: r.ticket.bookingChannel ?? prev.bookingChannel,
        castText: r.ticket.cast.length > 0 ? r.ticket.cast.join(', ') : prev.castText,
        production: r.ticket.production ?? prev.production,
      }));
      setStep('review');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '티켓 OCR 처리 중 오류가 발생했습니다.';
      setOcrError(msg);
      showToast(msg, 'danger');
      // 크롭 결과 자체는 보존해 수동 입력으로 바로 넘어갈 수 있게 함
      if (processedTicket) {
        setStep('review');
      }
    } finally {
      setRunningOcr(false);
    }
  };

  // 자동 매칭된 기존 기록 (targetReview 우선, 아니면 날짜+제목 매칭)
  const matchedExistingReview = useMemo(() => {
    if (targetReview) return targetReview;
    if (onApplyToCompose) return null;
    return findMatchingReviewForTicketScan(reviews, {
      title: form.title,
      watchedDate: form.dateUncertain ? '' : form.watchedDate,
      showTime: form.showTime,
    });
  }, [targetReview, onApplyToCompose, reviews, form.title, form.watchedDate, form.dateUncertain, form.showTime]);

  const buildTicketRecordFromForm = (photoFileId: string): TicketRecord | undefined => {
    const priceRaw = form.price.replace(/,/g, '').trim();
    let priceVal: number | undefined;
    if (priceRaw !== '') {
      const n = Number(priceRaw);
      if (Number.isFinite(n) && n >= 0) priceVal = Math.round(n);
    }
    const cast = form.castText
      .split(/[,/·\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    return normalizeTicketRecord({
      photoFileIds: [photoFileId],
      seat: form.seat.trim() || undefined,
      seatGrade: form.seatGrade.trim() || undefined,
      price: priceVal,
      discountType: form.discountType.trim() || undefined,
      bookingChannel: form.bookingChannel.trim() || undefined,
      cast,
      production: form.production.trim() || undefined,
    });
  };

  const handleConfirmSave = async (nextAction: 'done' | 'memo') => {
    if (!processedTicket || saving) return;

    const title = form.title.trim();
    const venue = form.venue.trim();
    const watchedDate = form.watchedDate.trim();
    const linkingExisting = Boolean(matchedExistingReview && linkMode === 'link');

    if (onApplyToCompose) {
      setSaving(true);
      try {
        const cast = form.castText
          .split(/[,/·\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        await onApplyToCompose({
          croppedFile: processedTicket.file,
          title,
          watchedDate,
          dateUncertain: form.dateUncertain,
          showTime: form.showTime.trim(),
          venue,
          runtimeMin: form.runtimeMin.trim(),
          ticket: {
            seat: form.seat.trim(),
            seatGrade: form.seatGrade.trim(),
            price: form.price.replace(/,/g, '').trim(),
            discountType: form.discountType.trim(),
            bookingChannel: form.bookingChannel.trim(),
            cast,
            production: form.production.trim(),
          },
        });
        onClose();
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '티켓 정보를 적용하는 중 오류가 발생했습니다.',
          'danger',
        );
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!linkingExisting) {
      if (!title) {
        showToast('연극 제목을 입력해 주세요.', 'warn');
        return;
      }
      if (!venue) {
        showToast('공연장명을 입력해 주세요.', 'warn');
        return;
      }
      if (!form.dateUncertain && !isValidCalendarDate(watchedDate)) {
        showToast('관람일(YYYY-MM-DD)을 입력하거나 ‘관람일 미확정’을 선택해 주세요.', 'warn');
        return;
      }
    }

    setSaving(true);
    try {
      // 확정 시점에만 Google Drive photos/에 업로드 -> 취소 시 고아 파일 0건 보장!
      const photoFileId = await uploadReviewPhoto(
        processedTicket.file,
        `ticket_${watchedDate || 'scan'}`,
      );
      const ticketPatch = buildTicketRecordFromForm(photoFileId);
      const runtimeNum = form.runtimeMin.trim() ? Number(form.runtimeMin.trim()) : null;
      const validRuntime =
        runtimeNum !== null && Number.isFinite(runtimeNum) && runtimeNum >= 1 && runtimeNum <= 1440
          ? Math.round(runtimeNum)
          : null;

      let savedReview: TheaterReview;
      if (linkingExisting && matchedExistingReview && ticketPatch) {
        savedReview = await mergeTicketIntoReview(matchedExistingReview.id, ticketPatch, {
          showTime: form.showTime.trim() || undefined,
          runtimeMin: validRuntime,
          venue: venue || undefined,
        });
        showToast(`‘${savedReview.title}’ 기록에 크롭된 티켓 정보를 연결했습니다.`, 'ok');
      } else {
        savedReview = await addReview({
          title,
          watchedDate: form.dateUncertain && !isValidCalendarDate(watchedDate) ? '' : watchedDate,
          dateUncertain: form.dateUncertain || undefined,
          personalCode: '',
          showTime: form.showTime.trim(),
          runtimeMin: validRuntime,
          venue,
          selectionReason: '',
          oneLiner: '',
          critique: {
            directionAndScript: '',
            acting: '',
            stagecraft: '',
          },
          recommendation: '',
          recommendationStatus: 'unspecified',
          postscripts: [],
          hashtags: [],
          hideHashtagsOnCopy: false,
          internalThemes: [],
          photoFileIds: [],
          ticket: ticketPatch,
        });
        showToast(
          nextAction === 'memo'
            ? `‘${savedReview.title}’ 티켓을 저장했습니다. 이어서 자유 메모를 작성해 보세요.`
            : `‘${savedReview.title}’ 티켓 기록을 저장했습니다.`,
          'ok',
        );
      }

      onClose();
      onCompleted?.({ review: savedReview, nextAction });
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '티켓 저장 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setSaving(false);
    }
  };

  const isUncertain = (field: string) => uncertainFields.includes(field);

  const modalTitle =
    step === 'select'
      ? '실물 티켓 스캔'
      : step === 'crop'
        ? '티켓 4꼭짓점 보정 · 크롭'
        : '티켓 OCR 확인 · 저장';

  const modalSubtitle =
    step === 'select'
      ? '티켓을 촬영하거나 선택하면 반듯하게 펴고 정보를 자동으로 읽어옵니다'
      : step === 'crop'
        ? '네 모서리를 티켓 꼭짓점에 맞추면 비스듬한 사진도 스캔본처럼 반듯하게 펴집니다'
        : '읽어 온 정보를 확인한 뒤 저장하거나 기존 후기에 연결하세요';

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={modalTitle}
      subtitle={modalSubtitle}
      maxWidthClass="md:max-w-2xl"
      scrollResetKey={step}
      footer={
        step === 'crop' ? (
          <div className="space-y-2.5">
            {geminiReady && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-secondary">Gemini Vision 모델</span>
                <div className="inline-flex rounded-xl border border-subtle bg-elevated p-0.5">
                  <button
                    type="button"
                    onClick={() => handleChangeTier('precise')}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      ocrTier === 'precise'
                        ? 'bg-velvet text-white'
                        : 'text-secondary hover:text-primary'
                    }`}
                  >
                    정밀 Helium (~20원)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChangeTier('lite')}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      ocrTier === 'lite'
                        ? 'bg-velvet text-white'
                        : 'text-secondary hover:text-primary'
                    }`}
                  >
                    절약 Flash-Lite (~5원)
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={runningOcr}
                onClick={() => void handleProceedFromCrop(false)}
                className="rounded-xl border border-subtle bg-elevated px-3 py-2 text-xs font-bold text-secondary hover:text-primary disabled:opacity-50"
              >
                크롭만 사용 (0원)
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={runningOcr}
                  onClick={() => setStep('select')}
                  className="rounded-xl border border-subtle bg-surface px-3 py-2 text-xs font-semibold text-secondary hover:text-primary disabled:opacity-50"
                >
                  다른 사진
                </button>
                <button
                  type="button"
                  disabled={runningOcr || !sourceCanvas}
                  onClick={() => void handleProceedFromCrop(geminiReady)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-velvet-hover disabled:opacity-50"
                >
                  {runningOcr ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      티켓 분석 중...
                    </>
                  ) : geminiReady ? (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      크롭 + Gemini OCR
                    </>
                  ) : (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      크롭 완료 · 입력하기
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        ) : step === 'review' ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => setStep('crop')}
              className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-3 py-2 text-xs font-semibold text-secondary hover:text-primary disabled:opacity-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              다시 크롭
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {onApplyToCompose ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleConfirmSave('done')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-4 py-2 text-xs font-bold text-white hover:bg-velvet-hover disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  작성 중인 글에 티켓 적용
                </button>
              ) : matchedExistingReview && linkMode === 'link' ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleConfirmSave('done')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-4 py-2 text-xs font-bold text-white hover:bg-velvet-hover disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" />
                  )}
                  기존 후기에 티켓 연결
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleConfirmSave('done')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:bg-surface disabled:opacity-50"
                  >
                    <Ticket className="h-3.5 w-3.5 text-spotlight" />
                    티켓만 저장 (후기 대기)
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleConfirmSave('memo')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-4 py-2 text-xs font-bold text-white hover:bg-velvet-hover disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <PenSquare className="h-3.5 w-3.5" />
                    )}
                    저장 후 자유 메모 쓰기
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null
      }
    >
      {/* STEP 1: 촬영 / 앨범 선택 */}
      {step === 'select' && (
        <div className="space-y-4">
          {targetReview && (
            <div className="flex items-center gap-2 rounded-2xl border border-spotlight/35 bg-spotlight/10 px-3.5 py-2.5 text-xs">
              <Link2 className="h-4 w-4 shrink-0 text-spotlight" />
              <span className="text-primary">
                <strong>‘{targetReview.title}’</strong> ({targetReview.watchedDate || '날짜 미정'})
                기록에 크롭된 티켓 사진과 좌석·금액 정보를 연결합니다.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={loadingImage}
              onClick={() => void handlePickSource('camera')}
              className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-velvet/35 bg-velvet/5 px-5 py-8 text-center transition-colors hover:border-velvet hover:bg-velvet/10 disabled:opacity-50"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-velvet text-white shadow-sm">
                {loadingImage ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : (
                  <Camera className="h-6 w-6" />
                )}
              </div>
              <div>
                <p className="text-sm font-bold text-primary">카메라로 티켓 찍기</p>
                <p className="mt-0.5 text-[11px] text-secondary">
                  비스듬하게 찍어도 4꼭짓점으로 반듯하게 펴집니다
                </p>
              </div>
            </button>

            <button
              type="button"
              disabled={loadingImage}
              onClick={() => void handlePickSource('gallery')}
              className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-subtle bg-elevated/50 px-5 py-8 text-center transition-colors hover:border-spotlight hover:bg-spotlight/5 disabled:opacity-50"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-spotlight/15 text-spotlight">
                <ImageIcon className="h-6 w-6" />
              </div>
              <div>
                <p className="text-sm font-bold text-primary">앨범에서 사진 선택</p>
                <p className="mt-0.5 text-[11px] text-secondary">
                  이미 찍어 둔 실물 티켓 사진을 불러와 크롭·인식합니다
                </p>
              </div>
            </button>
          </div>

          <div className="rounded-2xl border border-subtle bg-elevated/50 px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-primary">
                <ScanLine className="h-4 w-4 text-velvet" />
                <span>Gemini Vision OCR 상태</span>
              </div>
              {checkingWorker ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-secondary">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Worker 확인 중...
                </span>
              ) : geminiReady ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-status-ok/15 px-2.5 py-0.5 text-[11px] font-bold text-status-ok">
                  <CheckCircle2 className="h-3 w-3" />
                  연결됨 ({capabilities?.geminiDefaultModel})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-status-warn/15 px-2.5 py-0.5 text-[11px] font-bold text-status-warn">
                  <AlertTriangle className="h-3 w-3" />
                  {workerUrl ? 'Worker에 GEMINI_API_KEY 미설정' : 'Worker 미설정'}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-secondary">
              {geminiReady
                ? '크롭 완료 후 작품명·관람일·시작시각·공연장·좌석·금액·출연진을 자동 추출합니다. 개인정보(예매번호·성명·바코드)는 추출하지 않으며 서버에 저장되지 않습니다.'
                : 'Gemini OCR이 미설정되어도 4꼭짓점 원근 크롭과 화질 보정은 100% 무료로 동작하며, 크롭 후 정보를 직접 입력할 수 있습니다.'}
            </p>
          </div>
        </div>
      )}

      {/* STEP 2: 4꼭짓점 원근 크롭 & 보정 */}
      {step === 'crop' && sourceCanvas && (
        <div className="space-y-3.5">
          {ocrError && (
            <div className="flex items-start gap-2 rounded-xl border border-status-danger/35 bg-status-danger/10 px-3 py-2 text-xs text-status-danger">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{ocrError}</span>
            </div>
          )}

          {/* 캔버스 또는 보정 미리보기 */}
          <div className="relative flex min-h-[260px] items-center justify-center overflow-hidden rounded-2xl border border-subtle bg-[#111115] p-2">
            {previewCropped && previewDataUrl ? (
              <img
                src={previewDataUrl}
                alt="보정된 티켓 미리보기"
                className="max-h-[420px] w-auto max-w-full rounded-lg object-contain shadow-lg"
              />
            ) : (
              <>
                <canvas
                  ref={displayCanvasRef}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerCancel={handleCanvasPointerUp}
                  className="max-h-[420px] w-auto max-w-full touch-none select-none rounded-lg"
                  aria-label="티켓 4꼭짓점 크롭 영역"
                />
                {draggingCorner !== null && (
                  <div
                    className={`pointer-events-none absolute top-3 z-10 overflow-hidden rounded-full border-2 border-spotlight bg-black shadow-xl ${
                      quad[draggingCorner].x < 0.5 ? 'right-3' : 'left-3'
                    }`}
                  >
                    <canvas ref={loupeCanvasRef} width={104} height={104} className="block h-[104px] w-[104px]" />
                    <span className="absolute inset-x-0 bottom-1 text-center text-[10px] font-bold text-white drop-shadow">
                      {CORNER_LABELS[draggingCorner]}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* 도구 바: 회전 / 자동 / 전체 / 미리보기 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleRotate90}
                className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-2.5 py-1.5 text-xs font-bold text-primary hover:bg-surface"
              >
                <RotateCw className="h-3.5 w-3.5" />
                90° 회전
              </button>
              <button
                type="button"
                onClick={handleAutoDetectQuad}
                className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-2.5 py-1.5 text-xs font-bold text-primary hover:bg-surface"
              >
                <Wand2 className="h-3.5 w-3.5 text-spotlight" />
                자동 테두리
              </button>
              <button
                type="button"
                onClick={handleFullQuad}
                className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-2.5 py-1.5 text-xs font-semibold text-secondary hover:text-primary"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                전체
              </button>
            </div>

            <button
              type="button"
              onClick={() => setPreviewCropped((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${
                previewCropped
                  ? 'border-velvet bg-velvet text-white'
                  : 'border-spotlight/40 bg-spotlight/10 text-spotlight hover:bg-spotlight/20'
              }`}
            >
              {previewCropped ? <Crop className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {previewCropped ? '꼭짓점 다시 조정' : '펴진 미리보기'}
            </button>
          </div>

          {/* 비율 프리셋 & 화질 보정 필터 */}
          <div className="grid gap-2.5 rounded-2xl border border-subtle bg-elevated/40 p-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-secondary">티켓 비율</p>
              <div className="flex flex-wrap gap-1.5">
                {ASPECT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setAspectPreset(opt.value)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      aspectPreset === opt.value
                        ? 'bg-velvet text-white'
                        : 'border border-subtle bg-surface text-secondary hover:text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-secondary">화질 · 조명 보정</p>
              <div className="flex flex-wrap gap-1.5">
                {FILTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setFilterMode(opt.value)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      filterMode === opt.value
                        ? 'bg-spotlight text-white'
                        : 'border border-subtle bg-surface text-secondary hover:text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: OCR 검수 & 저장 / 연결 */}
      {step === 'review' && processedTicket && (
        <div className="space-y-4">
          {/* 크롭 결과 미리보기 + OCR 상태 */}
          <div className="flex flex-col gap-3 rounded-2xl border border-subtle bg-elevated/40 p-3 sm:flex-row sm:items-center">
            <img
              src={processedTicket.dataUrl}
              alt="크롭 완료 티켓"
              className="max-h-36 w-auto max-w-full shrink-0 self-center rounded-xl border border-subtle object-contain shadow-sm sm:max-w-[180px]"
            />
            <div className="min-w-0 flex-1 space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-status-ok/15 px-2.5 py-0.5 text-[11px] font-bold text-status-ok">
                  <CheckCircle2 className="h-3 w-3" />
                  원근 크롭 완료 ({processedTicket.width}×{processedTicket.height})
                </span>
                {ocrModelUsed && (
                  <span className="rounded-full bg-velvet/10 px-2.5 py-0.5 text-[11px] font-bold text-velvet">
                    {ocrModelUsed}
                  </span>
                )}
              </div>
              {ocrNote && (
                <p className="text-[11px] leading-relaxed text-secondary">{ocrNote}</p>
              )}
              {uncertainFields.length > 0 && (
                <p className="flex items-center gap-1 text-[11px] font-semibold text-status-warn">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  노란색 표시된 항목을 한 번 더 확인해 주세요.
                </p>
              )}
            </div>
          </div>

          {/* 기존 기록 자동 매칭 배너 */}
          {matchedExistingReview && !onApplyToCompose && (
            <div className="space-y-2 rounded-2xl border border-spotlight/40 bg-spotlight/10 p-3.5 text-xs">
              <div className="flex items-start gap-2">
                <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-spotlight" />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-primary">
                    기존 기록 ‘{matchedExistingReview.title}’ ({matchedExistingReview.watchedDate || '날짜 미정'})을 찾았습니다.
                  </p>
                  <p className="mt-0.5 text-[11px] text-secondary">
                    {hasReviewBody(matchedExistingReview)
                      ? '기존 후기 본문과 커튼콜 사진은 그대로 두고, 크롭된 티켓 사진과 좌석·금액 정보만 안전하게 연결합니다.'
                      : '기존 티켓 기록에 이번 스캔 사진과 누락된 티켓 정보를 병합합니다.'}
                  </p>
                </div>
              </div>
              {!targetReview && (
                <div className="flex flex-wrap gap-2 pl-6">
                  <button
                    type="button"
                    onClick={() => setLinkMode('link')}
                    className={`rounded-xl px-3 py-1 text-[11px] font-bold ${
                      linkMode === 'link'
                        ? 'bg-spotlight text-white'
                        : 'border border-subtle bg-surface text-secondary'
                    }`}
                  >
                    기존 기록에 연결 (추천)
                  </button>
                  <button
                    type="button"
                    onClick={() => setLinkMode('new')}
                    className={`rounded-xl px-3 py-1 text-[11px] font-bold ${
                      linkMode === 'new'
                        ? 'bg-velvet text-white'
                        : 'border border-subtle bg-surface text-secondary'
                    }`}
                  >
                    별도 새 티켓 기록으로 저장
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 기본 공연 정보 입력 */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="ocr-title" className="mb-1 block text-xs font-bold text-primary">
                연극 제목 <span className="text-velvet">*</span>
              </label>
              <input
                id="ocr-title"
                type="text"
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="작품명"
                className={`w-full rounded-xl border px-3 py-2 text-base text-primary focus:border-velvet focus:outline-none sm:text-sm ${
                  isUncertain('title')
                    ? 'border-status-warn bg-status-warn/10'
                    : 'border-subtle bg-elevated/60'
                }`}
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="ocr-date" className="text-xs font-bold text-primary">
                  관람일 {!form.dateUncertain && <span className="text-velvet">*</span>}
                </label>
                <label className="flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-secondary">
                  <input
                    type="checkbox"
                    checked={form.dateUncertain}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, dateUncertain: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 accent-velvet"
                  />
                  미확정
                </label>
              </div>
              <input
                id="ocr-date"
                type="date"
                value={form.watchedDate}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    watchedDate: e.target.value,
                    dateUncertain: e.target.value ? false : prev.dateUncertain,
                  }))
                }
                className={`w-full rounded-xl border px-3 py-2 text-base tabular-nums text-primary focus:border-velvet focus:outline-none sm:text-sm ${
                  isUncertain('watchedDate')
                    ? 'border-status-warn bg-status-warn/10'
                    : 'border-subtle bg-elevated/60'
                }`}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="ocr-time" className="mb-1 block text-xs font-bold text-primary">
                  시작시각
                </label>
                <input
                  id="ocr-time"
                  type="text"
                  value={form.showTime}
                  onChange={(e) => setForm((prev) => ({ ...prev, showTime: e.target.value }))}
                  placeholder="19:30"
                  className={`w-full rounded-xl border px-3 py-2 text-base tabular-nums text-primary focus:border-velvet focus:outline-none sm:text-sm ${
                    isUncertain('showTime')
                      ? 'border-status-warn bg-status-warn/10'
                      : 'border-subtle bg-elevated/60'
                  }`}
                />
              </div>
              <div>
                <label htmlFor="ocr-runtime" className="mb-1 block text-xs font-bold text-primary">
                  런타임(분)
                </label>
                <input
                  id="ocr-runtime"
                  type="number"
                  inputMode="numeric"
                  value={form.runtimeMin}
                  onChange={(e) => setForm((prev) => ({ ...prev, runtimeMin: e.target.value }))}
                  placeholder="110"
                  className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base tabular-nums text-primary focus:border-velvet focus:outline-none sm:text-sm"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ocr-venue" className="mb-1 block text-xs font-bold text-primary">
                공연장명 <span className="text-velvet">*</span>
              </label>
              <input
                id="ocr-venue"
                type="text"
                list="dress-circle-venue-suggestions"
                value={form.venue}
                onChange={(e) => setForm((prev) => ({ ...prev, venue: e.target.value }))}
                placeholder="예: 예술의전당 자유소극장"
                className={`w-full rounded-xl border px-3 py-2 text-base text-primary focus:border-velvet focus:outline-none sm:text-sm ${
                  isUncertain('venue')
                    ? 'border-status-warn bg-status-warn/10'
                    : 'border-subtle bg-elevated/60'
                }`}
              />
              <datalist id="dress-circle-venue-suggestions">
                {catalog.venues.slice(0, 80).map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            </div>
          </div>

          {/* 티켓 상세 메타데이터 */}
          <div className="grid gap-3 border-t border-subtle pt-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="ocr-seat-grade" className="mb-1 block text-xs font-bold text-primary">
                좌석 등급
              </label>
              <input
                id="ocr-seat-grade"
                type="text"
                value={form.seatGrade}
                onChange={(e) => setForm((prev) => ({ ...prev, seatGrade: e.target.value }))}
                placeholder="예: R석, S석, 전석"
                className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary focus:border-velvet focus:outline-none sm:text-sm"
              />
            </div>

            <div>
              <label htmlFor="ocr-seat" className="mb-1 block text-xs font-bold text-primary">
                좌석
              </label>
              <input
                id="ocr-seat"
                type="text"
                value={form.seat}
                onChange={(e) => setForm((prev) => ({ ...prev, seat: e.target.value }))}
                placeholder="예: 1층 B구역 5열 12번"
                className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary focus:border-velvet focus:outline-none sm:text-sm"
              />
            </div>

            <div>
              <label htmlFor="ocr-price" className="mb-1 block text-xs font-bold text-primary">
                실결제 금액 (원)
              </label>
              <input
                id="ocr-price"
                type="number"
                inputMode="numeric"
                min={0}
                value={form.price}
                onChange={(e) => setForm((prev) => ({ ...prev, price: e.target.value }))}
                placeholder="예: 45000 (무료·초대권은 0)"
                className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base tabular-nums text-primary focus:border-velvet focus:outline-none sm:text-sm"
              />
            </div>

            <div>
              <label htmlFor="ocr-discount" className="mb-1 block text-xs font-bold text-primary">
                권종 · 할인명
              </label>
              <input
                id="ocr-discount"
                type="text"
                value={form.discountType}
                onChange={(e) => setForm((prev) => ({ ...prev, discountType: e.target.value }))}
                placeholder="예: 조기예매할인, 재관람할인"
                className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary focus:border-velvet focus:outline-none sm:text-sm"
              />
            </div>

            <div>
              <label htmlFor="ocr-channel" className="mb-1 block text-xs font-bold text-primary">
                예매처 · 발권처
              </label>
              <input
                id="ocr-channel"
                type="text"
                value={form.bookingChannel}
                onChange={(e) => setForm((prev) => ({ ...prev, bookingChannel: e.target.value }))}
                placeholder="예: 인터파크, 예스24, 국립극단"
                className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary focus:border-velvet focus:outline-none sm:text-sm"
              />
            </div>

            <div>
              <label htmlFor="ocr-production" className="mb-1 block text-xs font-bold text-primary">
                극단 · 제작사
              </label>
              <input
                id="ocr-production"
                type="text"
                value={form.production}
                onChange={(e) => setForm((prev) => ({ ...prev, production: e.target.value }))}
                placeholder="예: 국립극단"
                className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary focus:border-velvet focus:outline-none sm:text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ocr-cast" className="mb-1 block text-xs font-bold text-primary">
                티켓 기재 출연진 (쉼표 구분)
              </label>
              <input
                id="ocr-cast"
                type="text"
                value={form.castText}
                onChange={(e) => setForm((prev) => ({ ...prev, castText: e.target.value }))}
                placeholder="예: 홍길동, 김철수"
                className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary focus:border-velvet focus:outline-none sm:text-sm"
              />
            </div>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
