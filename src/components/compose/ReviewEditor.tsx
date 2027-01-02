import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ImagePlus,
  Lock,
  Plus,
  ScanLine,
  Sparkles,
  Ticket,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PhotoLightbox } from '@/components/common/PhotoLightbox';
import { SortablePhotoGrid } from '@/components/common/SortablePhotoGrid';
import { AutoCompleteInput } from '@/components/compose/AutoCompleteInput';
import { RewatchBanner } from '@/components/compose/RewatchBanner';
import type { AutocompleteCatalog } from '@/services/analytics/archiveCalculator';
import { buildDefaultHashtags } from '@/services/formatter/instagramFormatter';
import { pickImageFilesFromBrowser } from '@/services/media/photoPicker';
import type {
  ComposeDraftPayload,
  ComposeTicketDraftPayload,
} from '@/services/storage/localCache';
import type { RecommendationStatus, TheaterReview } from '@/types/schema';

interface ReviewEditorProps {
  draft: ComposeDraftPayload;
  onChange: (updater: (prev: ComposeDraftPayload) => ComposeDraftPayload) => void;
  catalog: AutocompleteCatalog;
  previousReviews: TheaterReview[];
  onUploadPhoto: (file: File) => Promise<string>;
  onDeletePhoto: (fileId: string) => Promise<void>;
  onPhotoError?: (message: string) => void;
  onOpenTicketScanner?: () => void;
}

const RECOMMENDATION_OPTIONS: Array<{ value: RecommendationStatus; label: string }> = [
  { value: 'recommended', label: '추천' },
  { value: 'mixed', label: '호불호·조건부 추천' },
  { value: 'not_recommended', label: '비추천·아쉬움' },
  { value: 'unspecified', label: '미작성' },
];

const EMPTY_TICKET_DRAFT: ComposeTicketDraftPayload = {
  photoFileIds: [],
  seat: '',
  seatGrade: '',
  price: '',
  discountType: '',
  bookingChannel: '',
  cast: [],
  production: '',
};

function hasTicketDraftValue(t?: ComposeTicketDraftPayload): boolean {
  if (!t) return false;
  return Boolean(
    t.photoFileIds.length > 0 ||
      t.seat.trim() ||
      t.seatGrade.trim() ||
      t.price.trim() ||
      t.discountType.trim() ||
      t.bookingChannel.trim() ||
      t.cast.length > 0 ||
      t.production.trim(),
  );
}

export function ReviewEditor({
  draft,
  onChange,
  catalog,
  previousReviews,
  onUploadPhoto,
  onDeletePhoto,
  onPhotoError,
  onOpenTicketScanner,
}: ReviewEditorProps) {
  const [hashtagInput, setHashtagInput] = useState('');
  const [themeInput, setThemeInput] = useState('');
  const [castInput, setCastInput] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadingTicketPhoto, setUploadingTicketPhoto] = useState(false);
  const [ticketSectionExpanded, setTicketSectionExpanded] = useState(() =>
    hasTicketDraftValue(draft.ticket),
  );
  const [advancedSearchOpen, setAdvancedSearchOpen] = useState(false);
  const [lightboxFileId, setLightboxFileId] = useState<string | null>(null);
  const nextPostscriptIdRef = useRef(0);
  const postscriptIdsRef = useRef<string[]>([]);

  const ticketDraft = draft.ticket ?? EMPTY_TICKET_DRAFT;
  const ticketPhotoIds = ticketDraft.photoFileIds;
  const hasTicketValue = hasTicketDraftValue(draft.ticket);
  const combinedEditorPhotos = Array.from(new Set([...draft.photoFileIds, ...ticketPhotoIds]));

  useEffect(() => {
    if (hasTicketValue) {
      setTicketSectionExpanded(true);
    }
  }, [hasTicketValue]);

  // 편집 중 이동/삭제 시 모바일 키보드 포커스가 튀지 않도록 안정 로컬 ID 유지
  const makePostscriptId = () => `ps-${++nextPostscriptIdRef.current}`;
  if (postscriptIdsRef.current.length !== draft.postscripts.length) {
    if (postscriptIdsRef.current.length > draft.postscripts.length) {
      postscriptIdsRef.current = postscriptIdsRef.current.slice(0, draft.postscripts.length);
    } else {
      while (postscriptIdsRef.current.length < draft.postscripts.length) {
        postscriptIdsRef.current.push(makePostscriptId());
      }
    }
  }
  const postscriptIds = postscriptIdsRef.current;

  const setField = <K extends keyof ComposeDraftPayload>(
    key: K,
    value: ComposeDraftPayload[K],
  ) => {
    onChange((prev) => ({ ...prev, [key]: value }));
  };

  const updateTicketField = <K extends keyof ComposeTicketDraftPayload>(
    key: K,
    value: ComposeTicketDraftPayload[K],
  ) => {
    onChange((prev) => ({
      ...prev,
      ticket: {
        ...(prev.ticket ?? EMPTY_TICKET_DRAFT),
        [key]: value,
      },
    }));
  };

  const handleAppendSelectionReason = (chip: string) => {
    onChange((prev) => {
      const current = prev.selectionReason.trim();
      if (!current) return { ...prev, selectionReason: chip };
      if (current.includes(chip)) return prev;
      return { ...prev, selectionReason: `${current}, ${chip}` };
    });
  };

  const handlePostscriptChange = (index: number, value: string) => {
    onChange((prev) => {
      const next = [...prev.postscripts];
      next[index] = value;
      return { ...prev, postscripts: next };
    });
  };

  const handleAddPostscript = () => {
    postscriptIdsRef.current = [...postscriptIdsRef.current, makePostscriptId()];
    onChange((prev) => ({ ...prev, postscripts: [...prev.postscripts, ''] }));
  };

  const handleRemovePostscript = (index: number) => {
    postscriptIdsRef.current = postscriptIdsRef.current.filter((_, i) => i !== index);
    onChange((prev) => ({
      ...prev,
      postscripts: prev.postscripts.filter((_, i) => i !== index),
    }));
  };

  const handleMovePostscript = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.postscripts.length) return;
    const nextIds = [...postscriptIdsRef.current];
    [nextIds[index], nextIds[target]] = [nextIds[target], nextIds[index]];
    postscriptIdsRef.current = nextIds;
    onChange((prev) => {
      if (target < 0 || target >= prev.postscripts.length) return prev;
      const next = [...prev.postscripts];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, postscripts: next };
    });
  };

  const handleAddHashtag = (rawTag?: string) => {
    const source = rawTag ?? hashtagInput;
    const pieces = source
      .split(/[\s,]+/)
      .map((t) => t.replace(/^#+/, '').trim())
      .filter(Boolean);
    if (pieces.length === 0) return;
    onChange((prev) => {
      const merged = Array.from(new Set([...prev.hashtags, ...pieces]));
      return { ...prev, hashtags: merged };
    });
    if (!rawTag) setHashtagInput('');
  };

  const handleAutoFillDefaultHashtags = () => {
    const suggested = buildDefaultHashtags(draft.title, draft.venue);
    if (suggested.length === 0) return;
    onChange((prev) => ({
      ...prev,
      hashtags: Array.from(new Set([...suggested, ...prev.hashtags])),
    }));
  };

  const handleAddTheme = (rawTheme?: string) => {
    const source = rawTheme ?? themeInput;
    const pieces = source
      .split(/[,]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (pieces.length === 0) return;
    onChange((prev) => ({
      ...prev,
      internalThemes: Array.from(new Set([...prev.internalThemes, ...pieces])),
    }));
    if (!rawTheme) setThemeInput('');
  };

  const handleAddCast = () => {
    const pieces = castInput
      .split(/[,]+/)
      .map((c) => c.trim())
      .filter(Boolean);
    if (pieces.length === 0) return;
    onChange((prev) => {
      const curTicket = prev.ticket ?? EMPTY_TICKET_DRAFT;
      return {
        ...prev,
        ticket: {
          ...curTicket,
          cast: Array.from(new Set([...curTicket.cast, ...pieces])).slice(0, 40),
        },
      };
    });
    setCastInput('');
  };

  const handlePickPhotos = async () => {
    if (uploadingPhoto) return;
    const files = await pickImageFilesFromBrowser(true);
    if (files.length === 0) return;
    setUploadingPhoto(true);
    try {
      const uploadedIds: string[] = [];
      let failedCount = 0;
      let lastErrorMessage = '';

      for (const file of files) {
        try {
          const fid = await onUploadPhoto(file);
          uploadedIds.push(fid);
        } catch (err) {
          failedCount += 1;
          lastErrorMessage =
            err instanceof Error ? err.message : '사진 압축 또는 업로드에 실패했습니다.';
        }
      }

      if (uploadedIds.length > 0) {
        onChange((prev) => ({
          ...prev,
          photoFileIds: [...prev.photoFileIds, ...uploadedIds],
        }));
      }
      if (failedCount > 0) {
        const message =
          uploadedIds.length > 0
            ? `사진 ${uploadedIds.length}장은 추가되었으나 ${failedCount}장 업로드에 실패했습니다. (${lastErrorMessage})`
            : lastErrorMessage || '사진 업로드 중 오류가 발생했습니다.';
        onPhotoError?.(message);
      }
    } catch (err) {
      onPhotoError?.(
        err instanceof Error ? err.message : '사진을 불러오는 중 오류가 발생했습니다.',
      );
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemovePhoto = async (fileId: string) => {
    onChange((prev) => ({
      ...prev,
      photoFileIds: prev.photoFileIds.filter((id) => id !== fileId),
    }));
    await onDeletePhoto(fileId).catch(() => undefined);
  };

  const handlePickTicketPhotos = async () => {
    if (uploadingTicketPhoto) return;
    const remaining = Math.max(0, 5 - ticketPhotoIds.length);
    if (remaining === 0) return;
    const files = await pickImageFilesFromBrowser(true);
    if (files.length === 0) return;
    setUploadingTicketPhoto(true);
    try {
      const uploadedIds: string[] = [];
      let failedCount = 0;
      let lastErrorMessage = '';

      for (const file of files.slice(0, remaining)) {
        try {
          const fid = await onUploadPhoto(file);
          uploadedIds.push(fid);
        } catch (err) {
          failedCount += 1;
          lastErrorMessage =
            err instanceof Error ? err.message : '티켓 사진 업로드에 실패했습니다.';
        }
      }

      if (uploadedIds.length > 0) {
        onChange((prev) => {
          const curTicket = prev.ticket ?? EMPTY_TICKET_DRAFT;
          return {
            ...prev,
            ticket: {
              ...curTicket,
              photoFileIds: Array.from(new Set([...curTicket.photoFileIds, ...uploadedIds])).slice(
                0,
                5,
              ),
            },
          };
        });
      }
      if (failedCount > 0) {
        const message =
          uploadedIds.length > 0
            ? `티켓 사진 ${uploadedIds.length}장은 추가되었으나 ${failedCount}장 업로드에 실패했습니다. (${lastErrorMessage})`
            : lastErrorMessage || '티켓 사진 업로드 중 오류가 발생했습니다.';
        onPhotoError?.(message);
      }
    } catch (err) {
      onPhotoError?.(
        err instanceof Error ? err.message : '티켓 사진을 불러오는 중 오류가 발생했습니다.',
      );
    } finally {
      setUploadingTicketPhoto(false);
    }
  };

  const handleRemoveTicketPhoto = async (fileId: string) => {
    onChange((prev) => {
      const curTicket = prev.ticket ?? EMPTY_TICKET_DRAFT;
      return {
        ...prev,
        ticket: {
          ...curTicket,
          photoFileIds: curTicket.photoFileIds.filter((id) => id !== fileId),
        },
      };
    });
    await onDeletePhoto(fileId).catch(() => undefined);
  };

  return (
    <div className="space-y-6">
      {/* 1~4: 상단 헤더 블록 */}
      <section className="space-y-4 rounded-2xl border border-subtle bg-surface p-4 shadow-card sm:p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-velvet">
            1~4. 공연 기본 정보 (상단 헤더)
          </h2>
          <span className="text-[11px] text-muted">별점·점수 미사용</span>
        </div>

        {/* 1. 연극 제목 */}
        <AutoCompleteInput
          id="review-title"
          label="1. 연극 제목"
          required
          value={draft.title}
          onChange={(val) => setField('title', val)}
          suggestions={catalog.titles}
          placeholder="예: 조씨 고아, 복수의 씨앗"
        />

        <RewatchBanner previousReviews={previousReviews} />

        {/* 2. 관람일 · 개인코드 · 시작시간 · 선택 런타임 */}
        <div className="grid grid-cols-12 gap-3 sm:grid-cols-4">
          <div className="col-span-7 min-w-0 space-y-1.5 sm:col-span-1">
            <label htmlFor="review-date" className="block text-xs font-bold text-primary">
              2-a. 관람일{!draft.dateUncertain && <span className="ml-0.5 text-velvet">*</span>}
            </label>
            <input
              id="review-date"
              type="date"
              value={draft.watchedDate}
              onChange={(e) => setField('watchedDate', e.target.value)}
              className="block h-[46px] w-full min-w-0 max-w-full appearance-none box-border rounded-xl border border-subtle bg-elevated/60 px-2.5 py-2.5 text-base tabular-nums text-primary focus:border-velvet focus:bg-surface focus:outline-none sm:h-[42px] sm:text-sm"
            />
          </div>

          <div className="col-span-5 min-w-0 space-y-1.5 sm:col-span-1">
            <label htmlFor="review-personal-code" className="block text-xs font-bold text-primary">
              2-b. 개인코드
            </label>
            <input
              id="review-personal-code"
              type="text"
              value={draft.personalCode}
              onChange={(e) => setField('personalCode', e.target.value)}
              placeholder="예: 12, 2.9, 2-1"
              className="h-[46px] w-full min-w-0 rounded-xl border border-subtle bg-elevated/60 px-3 py-2.5 text-base tabular-nums text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:h-[42px] sm:text-sm"
            />
          </div>

          <div className="col-span-6 min-w-0 space-y-1.5 sm:col-span-1">
            <label htmlFor="review-showtime" className="block text-xs font-bold text-primary">
              2-c. 시작시간
            </label>
            <input
              id="review-showtime"
              type="text"
              value={draft.showTime}
              onChange={(e) => setField('showTime', e.target.value)}
              placeholder="예: 19:30"
              className="h-[46px] w-full min-w-0 rounded-xl border border-subtle bg-elevated/60 px-3 py-2.5 text-base tabular-nums text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:h-[42px] sm:text-sm"
            />
          </div>

          <div className="col-span-6 min-w-0 space-y-1.5 sm:col-span-1">
            <label htmlFor="review-runtime" className="block text-xs font-bold text-primary">
              런타임(분·선택)
            </label>
            <input
              id="review-runtime"
              type="number"
              min={1}
              max={1440}
              inputMode="numeric"
              value={draft.runtimeMin}
              onChange={(e) => setField('runtimeMin', e.target.value)}
              placeholder="예: 110"
              className="h-[46px] w-full min-w-0 rounded-xl border border-subtle bg-elevated/60 px-3 py-2.5 text-base tabular-nums text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:h-[42px] sm:text-sm"
            />
          </div>
        </div>

        {/* 관람일 미확정 토글 & 공연기간 참고 입력 */}
        <div className="rounded-xl border border-subtle bg-elevated/40 px-3.5 py-2.5 space-y-2">
          <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-primary">
            <span className="flex flex-col gap-0.5">
              <span>관람일 미확정 (공연기간 기준 임시 보관)</span>
              <span className="text-[11px] font-normal text-secondary">
                {draft.dateUncertain
                  ? '정확한 날짜를 알게 되면 위 관람일을 입력하고 이 체크를 해제해 확정하세요.'
                  : '월별·요일별 통계 왜곡 없이 티켓 기록을 먼저 저장할 때 켜세요.'}
              </span>
            </span>
            <input
              id="review-date-uncertain"
              type="checkbox"
              checked={Boolean(draft.dateUncertain)}
              onChange={(e) => setField('dateUncertain', e.target.checked)}
              className="h-4 w-4 shrink-0 accent-velvet"
            />
          </label>

          {(draft.dateUncertain ||
            (draft.performancePeriod ?? '').trim().length > 0 ||
            (draft.dateHint ?? '').trim().length > 0) && (
            <div className="space-y-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="review-performance-period"
                  className="block text-[11px] font-bold text-secondary"
                >
                  공연기간 참고 (선택 · 카드/상세 표시용)
                </label>
                <input
                  id="review-performance-period"
                  type="text"
                  value={draft.performancePeriod ?? ''}
                  onChange={(e) => setField('performancePeriod', e.target.value)}
                  placeholder="예: 2010.08.19 ~ 2010.09.12, 2009년 오픈런"
                  className="w-full rounded-xl border border-subtle bg-surface px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:outline-none sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="review-date-hint"
                  className="block text-[11px] font-bold text-secondary"
                >
                  날짜 추적 힌트 (참고 메모 · 복사 미포함)
                </label>
                <textarea
                  id="review-date-hint"
                  rows={4}
                  value={draft.dateHint ?? ''}
                  onChange={(e) => setField('dateHint', e.target.value)}
                  placeholder="예: 공연 시간표(평일 8시 / 토 4·7시), 캘린더·메일 추정 후보, 참고 출처 등"
                  className="w-full resize-y rounded-xl border border-subtle bg-surface px-3 py-2 text-base leading-relaxed text-primary placeholder:text-muted focus:border-velvet focus:outline-none sm:text-xs"
                />
              </div>
            </div>
          )}
        </div>

        {/* 3. 공연장명 */}
        <AutoCompleteInput
          id="review-venue"
          label="3. 공연장명 (홀/관 단위 디테일)"
          required
          value={draft.venue}
          onChange={(val) => setField('venue', val)}
          suggestions={catalog.venues}
          placeholder="예: 대학로극장 쿼드, 마포아트센터 아트홀맥"
        />

        {/* 4. 공연 선택 이유 */}
        <div className="space-y-2">
          <label htmlFor="review-reason" className="block text-xs font-bold text-primary">
            4. 공연 선택 이유 (배우·연출·극단 등)
          </label>
          <input
            id="review-reason"
            type="text"
            value={draft.selectionReason}
            onChange={(e) => setField('selectionReason', e.target.value)}
            placeholder="예: 극단 예시, 홍길동 연출, 김배우 출연"
            className="w-full rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
          />
          {catalog.selectionReasons.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {catalog.selectionReasons.slice(0, 8).map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => handleAppendSelectionReason(chip)}
                  className="rounded-full border border-subtle bg-elevated px-2.5 py-0.5 text-[11px] font-medium text-secondary hover:border-velvet/40 hover:text-primary"
                >
                  + {chip}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 5~6: 한줄평 & 핵심 비평 3축 */}
      <section className="space-y-4 rounded-2xl border border-subtle bg-surface p-4 shadow-card sm:p-5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-velvet">
          5~6. 도입 한줄평 & 핵심 비평 3축
        </h2>

        <div className="space-y-1.5">
          <label htmlFor="review-oneliner" className="block text-xs font-bold text-primary">
            5. 한줄평 (선택 · 비우면 생략)
          </label>
          <input
            id="review-oneliner"
            type="text"
            value={draft.oneLiner}
            onChange={(e) => setField('oneLiner', e.target.value)}
            placeholder="본문 최상단 도입부에 놓일 한 문장"
            className="w-full rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="review-direction" className="block text-xs font-bold text-primary">
            6-① 연출 · 희곡 · 연극 전반
          </label>
          <textarea
            id="review-direction"
            rows={5}
            value={draft.directionAndScript}
            onChange={(e) => setField('directionAndScript', e.target.value)}
            placeholder="서사, 대본, 메시지, 장면 전환, 템포, 연출 의도 등 (내부 문단 줄바꿈 자유)"
            className="w-full rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-base leading-relaxed text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="review-acting" className="block text-xs font-bold text-primary">
            6-② 배우 · 연기
          </label>
          <textarea
            id="review-acting"
            rows={4}
            value={draft.acting}
            onChange={(e) => setField('acting', e.target.value)}
            placeholder="배우별 발성, 톤, 표정, 앙상블 디테일 등"
            className="w-full rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-base leading-relaxed text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="review-stagecraft" className="block text-xs font-bold text-primary">
            6-③ 무대 · 조명 · 분장 · 소품 · 음향 등 기타
          </label>
          <textarea
            id="review-stagecraft"
            rows={4}
            value={draft.stagecraft}
            onChange={(e) => setField('stagecraft', e.target.value)}
            placeholder="무대 배치, 조명 디자인, 의상/분장, 음향 및 소품 활용 등"
            className="w-full rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-base leading-relaxed text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
          />
        </div>
      </section>

      {/* 7~8: 추천 여부(선행) & '+' 부록 */}
      <section className="space-y-5 rounded-2xl border border-subtle bg-surface p-4 shadow-card sm:p-5">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-velvet">
              7. 추천 여부 & 추천 대상 (선택 · 항상 부록보다 먼저 출력)
            </h2>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {RECOMMENDATION_OPTIONS.map((opt) => {
              const active = draft.recommendationStatus === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setField('recommendationStatus', opt.value)}
                  className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold transition-colors ${
                    active
                      ? 'bg-velvet text-white'
                      : 'border border-subtle bg-elevated text-secondary hover:text-primary'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <textarea
            id="review-recommendation"
            aria-label="추천 여부 및 추천 대상"
            rows={2}
            value={draft.recommendation}
            onChange={(e) => setField('recommendation', e.target.value)}
            placeholder="추천 여부와 어떤 관객에게 맞을지 자유롭게 서술 (비우면 생략)"
            className="w-full rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-base leading-relaxed text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
          />
        </div>

        <div className="space-y-3 border-t border-subtle pt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-velvet">
              8. ‘+ ’ 부록 목록
            </h2>
            <button
              type="button"
              onClick={handleAddPostscript}
              className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-2.5 py-1 text-xs font-bold text-primary hover:bg-canvas"
            >
              <Plus className="h-3.5 w-3.5" />
              부록 줄 추가
            </button>
          </div>

          {draft.postscripts.length === 0 ? (
            <p className="text-xs text-muted">
              추가 메모(커튼콜, 프로그램북, 극장 시야, 동선 등)가 있다면 부록 줄을 추가해 주세요.
            </p>
          ) : (
            <div className="space-y-2">
              {draft.postscripts.map((item, idx) => (
                <div key={postscriptIds[idx]} className="flex items-start gap-2">
                  <span className="mt-2.5 select-none font-bold text-velvet">+</span>
                  <input
                    type="text"
                    value={item}
                    aria-label={`부록 ${idx + 1}`}
                    onChange={(e) => handlePostscriptChange(idx, e.target.value)}
                    placeholder="선두 '+' 없이 입력하면 복사 시 '+ '가 자동 부착됩니다"
                    className="flex-1 rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
                  />
                  <div className="flex shrink-0 items-center gap-0.5 pt-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMovePostscript(idx, -1)}
                      className="rounded-lg p-1.5 text-secondary hover:bg-elevated disabled:opacity-30"
                      aria-label="위로 이동"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === draft.postscripts.length - 1}
                      onClick={() => handleMovePostscript(idx, 1)}
                      className="rounded-lg p-1.5 text-secondary hover:bg-elevated disabled:opacity-30"
                      aria-label="아래로 이동"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemovePostscript(idx)}
                      className="rounded-lg p-1.5 text-status-danger hover:bg-status-danger/10"
                      aria-label="부록 삭제"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 9~10: 해시태그 · 비공개 토글 · 내부 테마 · 사진 */}
      <section className="space-y-5 rounded-2xl border border-subtle bg-surface p-4 shadow-card sm:p-5">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-velvet">
              9. 해시태그 & 비공개/생략 옵션
            </h2>
            <button
              type="button"
              onClick={handleAutoFillDefaultHashtags}
              className="inline-flex items-center gap-1 rounded-xl bg-elevated px-2.5 py-1 text-[11px] font-bold text-primary hover:bg-velvet hover:text-white"
            >
              <Sparkles className="h-3 w-3" />
              #작품명 #극장명 자동 채움
            </button>
          </div>

          {/* 부정적 후기 해시태그 생략 스위치 */}
          <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-status-warn/35 bg-status-warn/10 p-3.5">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-primary">
                <Lock className="h-3.5 w-3.5 text-status-warn" />
                부정적 후기 — 복사 시 해시태그 생략
              </div>
              <p className="text-[11px] text-secondary">
                켜면 복사본에서 #해시태그를 완전히 제거해 노출을 피합니다. DB 내부 검색용 태그는 유지됩니다.
              </p>
            </div>
            <input
              type="checkbox"
              role="switch"
              aria-label="복사 시 해시태그 생략"
              checked={draft.hideHashtagsOnCopy}
              onChange={(e) => setField('hideHashtagsOnCopy', e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-velvet"
            />
          </label>

          {/* 해시태그 입력 */}
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="해시태그 추가"
              value={hashtagInput}
              onChange={(e) => setHashtagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  handleAddHashtag();
                }
              }}
              placeholder="태그 입력 후 Enter (공백/쉼표 구분, # 생략 가능)"
              className="flex-1 rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
            />
            <button
              type="button"
              onClick={() => handleAddHashtag()}
              className="rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:bg-canvas"
            >
              추가
            </button>
          </div>

          {draft.hashtags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {draft.hashtags.map((tag) => (
                <span
                  key={tag}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                    draft.hideHashtagsOnCopy
                      ? 'bg-elevated text-muted line-through'
                      : 'bg-velvet/10 text-velvet'
                  }`}
                >
                  #{tag}
                  <button
                    type="button"
                    onClick={() =>
                      setField(
                        'hashtags',
                        draft.hashtags.filter((t) => t !== tag),
                      )
                    }
                    aria-label={`${tag} 해시태그 제거`}
                    className="rounded-full p-0.5 hover:bg-black/10"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* 검색 고급 옵션 (내부 맥락 검색용 테마 · 기본 접힘) */}
          <div className="border-t border-subtle pt-3">
            <button
              type="button"
              aria-expanded={advancedSearchOpen}
              onClick={() => setAdvancedSearchOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 rounded-xl px-1 py-1 text-left transition-colors hover:text-primary"
            >
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-bold text-secondary">검색 고급 옵션</span>
                <span className="text-[11px] text-muted">· 내부 맥락 테마 (복사 미포함)</span>
                {draft.internalThemes.length > 0 && (
                  <span className="whitespace-nowrap rounded-full bg-elevated px-2 py-0.5 text-[10px] font-bold tabular-nums text-primary">
                    {draft.internalThemes.length}개
                  </span>
                )}
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-secondary transition-transform ${
                  advancedSearchOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {advancedSearchOpen && (
              <div className="mt-2.5 space-y-2 rounded-xl border border-subtle/70 bg-canvas/50 p-3">
                <label
                  htmlFor="review-theme-input"
                  className="block text-[11px] font-semibold text-secondary"
                >
                  내부 맥락 검색용 테마 (AI 임베딩 검색 보조 · 유사작품 추천용)
                </label>
                <div className="flex gap-2">
                  <input
                    id="review-theme-input"
                    type="text"
                    value={themeInput}
                    onChange={(e) => setThemeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        handleAddTheme();
                      }
                    }}
                    placeholder="예: 비극, 2막전환, 조명연출, 메타연극"
                    className="flex-1 rounded-xl border border-subtle bg-surface px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:outline-none sm:text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddTheme()}
                    className="whitespace-nowrap rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:bg-canvas"
                  >
                    추가
                  </button>
                </div>

                {draft.internalThemes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {draft.internalThemes.map((theme) => (
                      <span
                        key={theme}
                        className="inline-flex items-center gap-1 rounded-md bg-elevated px-2.5 py-1 text-xs font-medium text-secondary"
                      >
                        {theme}
                        <button
                          type="button"
                          onClick={() =>
                            setField(
                              'internalThemes',
                              draft.internalThemes.filter((t) => t !== theme),
                            )
                          }
                          aria-label={`${theme} 테마 제거`}
                          className="rounded-full p-0.5 hover:bg-black/10"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 10. 사진 첨부 */}
        <div className="space-y-3 border-t border-subtle pt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-velvet">
              10. 관극 사진 첨부 (1024px WebP 자동 압축)
            </h2>
            <button
              type="button"
              disabled={uploadingPhoto}
              onClick={() => void handlePickPhotos()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3 py-1.5 text-xs font-bold text-primary hover:bg-canvas disabled:opacity-50"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              {uploadingPhoto ? '압축·업로드 중...' : '사진 추가'}
            </button>
          </div>

          {draft.photoFileIds.length > 0 && (
            <SortablePhotoGrid
              photoFileIds={draft.photoFileIds}
              altPrefix="첨부 사진"
              onReorder={(nextIds) => setField('photoFileIds', nextIds)}
              onOpenLightbox={(fid) => setLightboxFileId(fid)}
              onRemove={(fid) => void handleRemovePhoto(fid)}
            />
          )}
        </div>
      </section>

      {/* 11. 실물 티켓 정보 & 티켓 사진 (전체 후기 공통 · 인스타 복사 미포함) */}
      <section className="overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card">
        <button
          type="button"
          aria-expanded={ticketSectionExpanded}
          onClick={() => setTicketSectionExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-2 p-4 text-left transition-colors hover:bg-elevated/40 sm:px-5"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Ticket className="h-4 w-4 shrink-0 text-spotlight" />
            <span className="text-xs font-bold uppercase tracking-wider text-primary">
              실물 티켓 정보 · 티켓 사진 (복사 미포함)
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {ticketPhotoIds.length > 0 && (
              <span className="rounded-full bg-spotlight/15 px-2 py-0.5 text-[11px] font-bold tabular-nums text-spotlight">
                티켓 {ticketPhotoIds.length}장
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 text-secondary transition-transform duration-200 ${
                ticketSectionExpanded ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {ticketSectionExpanded && (
          <div className="space-y-4 border-t border-subtle px-4 pb-5 pt-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-secondary">
                좌석·결제 금액·예매처 등 티켓 정보는 앱 내부 기록 전용이며 복사 텍스트에는 포함되지 않습니다.
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {onOpenTicketScanner && ticketPhotoIds.length < 5 && (
                  <button
                    type="button"
                    disabled={uploadingTicketPhoto}
                    onClick={onOpenTicketScanner}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-velvet px-3 py-1.5 text-xs font-bold text-white hover:bg-velvet-hover disabled:opacity-50"
                  >
                    <ScanLine className="h-3.5 w-3.5" />
                    티켓 스캔 · OCR
                  </button>
                )}
                <button
                  type="button"
                  disabled={uploadingTicketPhoto || ticketPhotoIds.length >= 5}
                  onClick={() => void handlePickTicketPhotos()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-spotlight/40 bg-spotlight/10 px-3 py-1.5 text-xs font-bold text-spotlight hover:bg-spotlight/20 disabled:opacity-50"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  {uploadingTicketPhoto
                    ? '업로드 중...'
                    : ticketPhotoIds.length >= 5
                      ? '티켓 사진 최대 5장'
                      : '티켓 사진 추가'}
                </button>
              </div>
            </div>

            {ticketPhotoIds.length > 0 && (
              <SortablePhotoGrid
                photoFileIds={ticketPhotoIds}
                altPrefix="티켓 사진"
                onReorder={(nextIds) => updateTicketField('photoFileIds', nextIds)}
                onOpenLightbox={(fid) => setLightboxFileId(fid)}
                onRemove={(fid) => void handleRemoveTicketPhoto(fid)}
              />
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="review-ticket-seat-grade"
                  className="mb-1 block text-xs font-semibold text-secondary"
                >
                  좌석 등급
                </label>
                <input
                  id="review-ticket-seat-grade"
                  type="text"
                  value={ticketDraft.seatGrade}
                  onChange={(e) => updateTicketField('seatGrade', e.target.value)}
                  placeholder="예: R석, S석, 전석"
                  className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="review-ticket-seat"
                  className="mb-1 block text-xs font-semibold text-secondary"
                >
                  좌석
                </label>
                <input
                  id="review-ticket-seat"
                  type="text"
                  value={ticketDraft.seat}
                  onChange={(e) => updateTicketField('seat', e.target.value)}
                  placeholder="예: 1층 B구역 5열 12번, 자유석"
                  className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="review-ticket-price"
                  className="mb-1 block text-xs font-semibold text-secondary"
                >
                  실결제 금액 (원, 무료·초대권은 0)
                </label>
                <input
                  id="review-ticket-price"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={10000000}
                  value={ticketDraft.price}
                  onChange={(e) => updateTicketField('price', e.target.value)}
                  placeholder="예: 45000"
                  className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base tabular-nums text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="review-ticket-discount"
                  className="mb-1 block text-xs font-semibold text-secondary"
                >
                  권종 · 할인명
                </label>
                <input
                  id="review-ticket-discount"
                  type="text"
                  value={ticketDraft.discountType}
                  onChange={(e) => updateTicketField('discountType', e.target.value)}
                  placeholder="예: 조기예매할인, 재관람할인, 초대권"
                  className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="review-ticket-channel"
                  className="mb-1 block text-xs font-semibold text-secondary"
                >
                  예매처 · 발권처
                </label>
                <input
                  id="review-ticket-channel"
                  type="text"
                  value={ticketDraft.bookingChannel}
                  onChange={(e) => updateTicketField('bookingChannel', e.target.value)}
                  placeholder="예: 인터파크, 예스24, 예술의전당"
                  className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="review-ticket-production"
                  className="mb-1 block text-xs font-semibold text-secondary"
                >
                  극단 · 제작사
                </label>
                <input
                  id="review-ticket-production"
                  type="text"
                  value={ticketDraft.production}
                  onChange={(e) => updateTicketField('production', e.target.value)}
                  placeholder="예: 국립극단, 두산아트센터"
                  className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="review-ticket-cast-input"
                className="block text-xs font-semibold text-secondary"
              >
                티켓 기재 출연진
              </label>
              <div className="flex gap-2">
                <input
                  id="review-ticket-cast-input"
                  type="text"
                  value={castInput}
                  onChange={(e) => setCastInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      handleAddCast();
                    }
                  }}
                  placeholder="쉼표(,) 또는 Enter로 배우 이름 추가"
                  className="flex-1 rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
                />
                <button
                  type="button"
                  onClick={() => handleAddCast()}
                  className="rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:bg-canvas"
                >
                  추가
                </button>
              </div>
              {ticketDraft.cast.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {ticketDraft.cast.map((actor) => (
                    <span
                      key={actor}
                      className="inline-flex items-center gap-1 rounded-md bg-elevated px-2.5 py-1 text-xs font-medium text-secondary"
                    >
                      {actor}
                      <button
                        type="button"
                        onClick={() =>
                          updateTicketField(
                            'cast',
                            ticketDraft.cast.filter((a) => a !== actor),
                          )
                        }
                        aria-label={`${actor} 출연진 제거`}
                        className="rounded-full p-0.5 hover:bg-black/10"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5 border-t border-subtle pt-3">
              <label
                htmlFor="review-ticket-seat-note"
                className="block text-xs font-semibold text-secondary"
              >
                좌석 시야 · 단차 메모 (티켓북 도감용 · 복사 미포함)
              </label>
              <textarea
                id="review-ticket-seat-note"
                rows={2}
                maxLength={400}
                value={ticketDraft.seatNote ?? ''}
                onChange={(e) => updateTicketField('seatNote', e.target.value)}
                placeholder="예: 1층 B구역 5열 단차 우수, 무대 중앙 직관 · 오페라글라스 불필요"
                className="w-full rounded-xl border border-subtle bg-elevated/60 px-3 py-2 text-base leading-relaxed text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-sm"
              />
            </div>
          </div>
        )}
      </section>

      <PhotoLightbox
        fileId={lightboxFileId}
        fileIds={combinedEditorPhotos}
        initialIndex={
          lightboxFileId ? Math.max(0, combinedEditorPhotos.indexOf(lightboxFileId)) : 0
        }
        alt="첨부 관극 사진"
        onClose={() => setLightboxFileId(null)}
      />
    </div>
  );
}
