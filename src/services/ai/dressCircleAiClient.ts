import { normalizePlayTitleKey } from '@/services/analytics/venueNormalizer';
import { getStoredWorkerClientKey } from '@/services/search/embeddingClient';
import type { ComposeDraftPayload } from '@/services/storage/localCache';
import { hasReviewBody } from '@/types/reviewHelpers';
import type { TheaterReview } from '@/types/schema';
import type { GeminiModelTier } from './aiPreferences';

export interface WorkerCapabilities {
  ok: boolean;
  embedModel: string;
  stateless: boolean;
  geminiConfigured: boolean;
  geminiDefaultModel: string;
  geminiLiteModel: string;
  capabilities: string[];
  error?: string;
}

export interface TicketOcrExtractedData {
  title: string | null;
  watchedDate: string | null;
  showTime: string | null;
  venue: string | null;
  runtimeMin: number | null;
  ticket: {
    seat: string | null;
    seatGrade: string | null;
    price: number | null;
    discountType: string | null;
    bookingChannel: string | null;
    cast: string[];
    production: string | null;
  };
  needsCheck: boolean;
  uncertainFields: string[];
  ocrNote: string;
}

export interface TicketOcrResponse {
  modelUsed: string;
  result: TicketOcrExtractedData;
}

export interface AiReviewPatchResponse {
  modelUsed: string;
  patch: Partial<ComposeDraftPayload>;
}

export interface WorkerRequestOptions {
  clientKey?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export function resolveWorkerBaseUrl(workerUrl: string): string {
  const trimmed = workerUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/embed')) {
    return trimmed.slice(0, -'/embed'.length);
  }
  return trimmed;
}

function buildWorkerHeaders(options: WorkerRequestOptions): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const key = options.clientKey ?? getStoredWorkerClientKey();
  if (key) {
    headers['X-App-Client-Key'] = key;
  }
  return headers;
}

async function parseErrorMessage(response: Response): Promise<string> {
  let detail = response.statusText || `HTTP ${response.status}`;
  try {
    const body = (await response.json()) as { error?: string; message?: string };
    if (body?.error) detail = body.error;
    else if (body?.message) detail = body.message;
  } catch {
    // ignore non-json error bodies
  }
  return detail;
}

/**
 * Worker `/health`를 조회해 임베딩 모델 및 Gemini API 설정 여부를 확인한다.
 */
export async function fetchWorkerCapabilities(
  workerUrl: string,
  options: WorkerRequestOptions = {},
): Promise<WorkerCapabilities> {
  const base = resolveWorkerBaseUrl(workerUrl);
  const fetchFn = options.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${base}/health`, {
      method: 'GET',
      signal: options.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        embedModel: '@cf/baai/bge-m3',
        stateless: true,
        geminiConfigured: false,
        geminiDefaultModel: 'gemini-helium',
        geminiLiteModel: 'gemini-3.5-flash-lite',
        capabilities: [],
        error: await parseErrorMessage(res),
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      model?: string;
      stateless?: boolean;
      geminiConfigured?: boolean;
      geminiDefaultModel?: string;
      geminiLiteModel?: string;
      capabilities?: string[];
    };
    return {
      ok: Boolean(data.ok),
      embedModel: data.model ?? '@cf/baai/bge-m3',
      stateless: Boolean(data.stateless ?? true),
      geminiConfigured: Boolean(data.geminiConfigured),
      geminiDefaultModel: data.geminiDefaultModel ?? 'gemini-helium',
      geminiLiteModel: data.geminiLiteModel ?? 'gemini-3.5-flash-lite',
      capabilities: Array.isArray(data.capabilities) ? data.capabilities : ['embed'],
    };
  } catch (err) {
    return {
      ok: false,
      embedModel: '@cf/baai/bge-m3',
      stateless: true,
      geminiConfigured: false,
      geminiDefaultModel: 'gemini-helium',
      geminiLiteModel: 'gemini-3.5-flash-lite',
      capabilities: [],
      error: err instanceof Error ? err.message : 'Worker 연결 실패',
    };
  }
}

/**
 * 크롭된 실물 티켓 이미지를 Cloudflare Worker `POST /ticket-ocr`로 보내 Gemini Vision OCR을 수행한다.
 */
export async function requestTicketOcr(
  workerUrl: string,
  payload: {
    imageBase64: string;
    mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
    modelTier?: GeminiModelTier;
    knownVenues?: string[];
    knownTitles?: string[];
  },
  options: WorkerRequestOptions = {},
): Promise<TicketOcrResponse> {
  const base = resolveWorkerBaseUrl(workerUrl);
  const fetchFn = options.fetchImpl ?? fetch;

  const res = await fetchFn(`${base}/ticket-ocr`, {
    method: 'POST',
    headers: buildWorkerHeaders(options),
    body: JSON.stringify(payload),
    signal: options.signal,
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  const data = (await res.json()) as {
    ok?: boolean;
    modelUsed?: string;
    result?: TicketOcrExtractedData;
  };
  if (!data?.result) {
    throw new Error('티켓 OCR 응답 형식이 올바르지 않습니다.');
  }
  return {
    modelUsed: data.modelUsed ?? 'gemini-helium',
    result: data.result,
  };
}

/**
 * 이미 완성된 Gemini 스킬 후기 텍스트를 원문 1글자 수정 없이 구조화 필드로 정밀 분해한다.
 */
export async function requestAiParseReview(
  workerUrl: string,
  rawText: string,
  modelTier: GeminiModelTier = 'lite',
  options: WorkerRequestOptions = {},
): Promise<AiReviewPatchResponse> {
  const base = resolveWorkerBaseUrl(workerUrl);
  const fetchFn = options.fetchImpl ?? fetch;

  const res = await fetchFn(`${base}/ai/parse-review`, {
    method: 'POST',
    headers: buildWorkerHeaders(options),
    body: JSON.stringify({ rawText, modelTier }),
    signal: options.signal,
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  const data = (await res.json()) as {
    ok?: boolean;
    modelUsed?: string;
    patch?: Partial<ComposeDraftPayload>;
  };
  if (!data?.patch) {
    throw new Error('AI 분해 응답 형식이 올바르지 않습니다.');
  }
  return {
    modelUsed: data.modelUsed ?? 'gemini-3.5-flash-lite',
    patch: data.patch,
  };
}

/**
 * 자유 메모 + 티켓 컨텍스트에 사용자의 커스텀 Gemini 스킬 지침(또는 기본 지침)을 적용한다.
 */
export async function requestAiRunSkill(
  workerUrl: string,
  payload: {
    memoText: string;
    ticketContext?: {
      title?: string;
      watchedDate?: string;
      showTime?: string;
      runtimeMin?: string;
      venue?: string;
      seat?: string;
      seatGrade?: string;
      cast?: string[];
      production?: string;
    };
    customSkillPrompt?: string | null;
    modelTier?: GeminiModelTier;
  },
  options: WorkerRequestOptions = {},
): Promise<AiReviewPatchResponse> {
  const base = resolveWorkerBaseUrl(workerUrl);
  const fetchFn = options.fetchImpl ?? fetch;

  const res = await fetchFn(`${base}/ai/run-skill`, {
    method: 'POST',
    headers: buildWorkerHeaders(options),
    body: JSON.stringify(payload),
    signal: options.signal,
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  const data = (await res.json()) as {
    ok?: boolean;
    modelUsed?: string;
    patch?: Partial<ComposeDraftPayload>;
  };
  if (!data?.patch) {
    throw new Error('AI 스킬 실행 응답 형식이 올바르지 않습니다.');
  }
  return {
    modelUsed: data.modelUsed ?? 'gemini-helium',
    patch: data.patch,
  };
}

export interface ArchiveQaReviewContext {
  id: string;
  title: string;
  watchedDate: string;
  venue: string;
  selectionReason?: string;
  oneLiner?: string;
  critiqueSummary?: string;
  recommendation?: string;
  recommendationStatus?: string;
  internalThemes?: string[];
  seat?: string;
  seatNote?: string;
}

export interface ArchiveQaResult {
  answer: string;
  citations: Array<{
    reviewId: string;
    title: string;
    watchedDate: string;
    reason: string;
  }>;
  followUpQuestions: string[];
}

export interface ArchiveQaResponse {
  modelUsed: string;
  result: ArchiveQaResult;
}

export interface YearlyRecapHighlightInput {
  id: string;
  title: string;
  watchedDate: string;
  venue: string;
  oneLiner?: string;
  recommendationStatus?: string;
  internalThemes?: string[];
  excerpt?: string;
}

export interface YearlyRecapAiResult {
  headline: string;
  seasonKeywords: string[];
  tastePortrait: string;
  memorableMoments: Array<{
    reviewId: string;
    title: string;
    highlight: string;
  }>;
  nextYearWish: string;
}

export interface YearlyRecapAiResponse {
  modelUsed: string;
  result: YearlyRecapAiResult;
}

export interface DateClueAiResult {
  summary: string;
  candidates: Array<{
    date: string;
    confidence: 'high' | 'medium' | 'low';
    reason: string;
  }>;
  nextSteps: string[];
  searchQueries: string[];
}

export interface DateClueAiResponse {
  modelUsed: string;
  result: DateClueAiResult;
}

/**
 * Phase 2 B-3: 클라이언트 RAG로 선별된 내 기록을 바탕으로 Gemini 아카이브 Q&A를 수행한다.
 */
export async function requestArchiveQa(
  workerUrl: string,
  payload: {
    question: string;
    reviews: ArchiveQaReviewContext[];
    modelTier?: GeminiModelTier;
  },
  options: WorkerRequestOptions = {},
): Promise<ArchiveQaResponse> {
  const base = resolveWorkerBaseUrl(workerUrl);
  const fetchFn = options.fetchImpl ?? fetch;

  const res = await fetchFn(`${base}/ai/archive-qa`, {
    method: 'POST',
    headers: buildWorkerHeaders(options),
    body: JSON.stringify(payload),
    signal: options.signal,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const data = (await res.json()) as {
    ok?: boolean;
    modelUsed?: string;
    result?: ArchiveQaResult;
  };
  if (!data?.result) {
    throw new Error('아카이브 Q&A 응답 형식이 올바르지 않습니다.');
  }
  return {
    modelUsed: data.modelUsed ?? 'gemini-helium',
    result: data.result,
  };
}

/**
 * Phase 2 B-4: 연간 관극 통계와 기록 발췌를 바탕으로 Gemini 연간 리캡 에세이를 생성한다.
 */
export async function requestYearlyRecap(
  workerUrl: string,
  payload: {
    year: string;
    statsSummary: Record<string, unknown>;
    highlights: YearlyRecapHighlightInput[];
    modelTier?: GeminiModelTier;
  },
  options: WorkerRequestOptions = {},
): Promise<YearlyRecapAiResponse> {
  const base = resolveWorkerBaseUrl(workerUrl);
  const fetchFn = options.fetchImpl ?? fetch;

  const res = await fetchFn(`${base}/ai/yearly-recap`, {
    method: 'POST',
    headers: buildWorkerHeaders(options),
    body: JSON.stringify(payload),
    signal: options.signal,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const data = (await res.json()) as {
    ok?: boolean;
    modelUsed?: string;
    result?: YearlyRecapAiResult;
  };
  if (!data?.result) {
    throw new Error('연간 리캡 응답 형식이 올바르지 않습니다.');
  }
  return {
    modelUsed: data.modelUsed ?? 'gemini-helium',
    result: data.result,
  };
}

/**
 * Phase 2 B-5: 날짜 미확정 티켓의 기간·회차·힌트·인접 확정 기록을 바탕으로 후보 날짜와 조사 체크리스트를 정리한다.
 */
export async function requestDateClue(
  workerUrl: string,
  payload: {
    ticketInfo: {
      title: string;
      venue?: string;
      watchedDate?: string;
      performancePeriod?: string;
      showTime?: string;
      dateHint?: string;
      seat?: string;
      discountType?: string;
      cast?: string[];
      production?: string;
    };
    nearbyConfirmed: Array<{
      watchedDate: string;
      showTime?: string;
      title: string;
      venue: string;
    }>;
    modelTier?: GeminiModelTier;
  },
  options: WorkerRequestOptions = {},
): Promise<DateClueAiResponse> {
  const base = resolveWorkerBaseUrl(workerUrl);
  const fetchFn = options.fetchImpl ?? fetch;

  const res = await fetchFn(`${base}/ai/date-clue`, {
    method: 'POST',
    headers: buildWorkerHeaders(options),
    body: JSON.stringify(payload),
    signal: options.signal,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const data = (await res.json()) as {
    ok?: boolean;
    modelUsed?: string;
    result?: DateClueAiResult;
  };
  if (!data?.result) {
    throw new Error('날짜 힌트 분석 응답 형식이 올바르지 않습니다.');
  }
  return {
    modelUsed: data.modelUsed ?? 'gemini-3.5-flash-lite',
    result: data.result,
  };
}

function extractPrimaryTime(raw?: string | null): string | null {
  if (!raw) return null;
  const m = /(\d{1,2}):(\d{2})/.exec(raw);
  if (!m) return null;
  return `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`;
}

/**
 * 티켓 OCR 결과와 매칭되는 기존 기록(후기 또는 티켓 기록)을 찾는다.
 */
export function findMatchingReviewForTicketScan(
  reviews: TheaterReview[],
  candidate: { title?: string | null; watchedDate?: string | null; showTime?: string | null },
): TheaterReview | null {
  const targetTitleKey = normalizePlayTitleKey(candidate.title ?? '');
  const targetDate = (candidate.watchedDate ?? '').trim();
  if (!targetTitleKey || !targetDate) return null;

  const sameDateAndTitle = reviews.filter(
    (r) =>
      !r.dateUncertain &&
      r.watchedDate === targetDate &&
      normalizePlayTitleKey(r.title) === targetTitleKey,
  );
  if (sameDateAndTitle.length === 0) return null;

  const targetTime = extractPrimaryTime(candidate.showTime);
  if (targetTime) {
    const exactTime = sameDateAndTitle.find((r) => extractPrimaryTime(r.showTime) === targetTime);
    if (exactTime) return exactTime;
  }

  if (sameDateAndTitle.length === 1) {
    const only = sameDateAndTitle[0];
    const onlyTime = extractPrimaryTime(only.showTime);
    if (!targetTime || !onlyTime || targetTime === onlyTime) {
      return only;
    }
  }
  return null;
}

/**
 * 완성 후기를 붙여넣을 때, 이미 스캔해 둔 '후기 대기' 티켓 기록을 자동으로 찾는다.
 * 1순위: (관람일 + 정규화 작품명) 정확 일치하는 티켓 대기 기록
 * 2순위: 관람일이 비었거나 미확정이더라도 정규화 작품명이 유일하게 일치하는 최근 티켓 대기 기록
 */
export function findMatchingWaitingTicketForReview(
  reviews: TheaterReview[],
  candidate: { title?: string | null; watchedDate?: string | null; showTime?: string | null },
): TheaterReview | null {
  const waitingTickets = reviews.filter((r) => !hasReviewBody(r));
  if (waitingTickets.length === 0) return null;

  const exact = findMatchingReviewForTicketScan(waitingTickets, candidate);
  if (exact) return exact;

  const targetTitleKey = normalizePlayTitleKey(candidate.title ?? '');
  if (!targetTitleKey) return null;

  const byTitle = waitingTickets.filter((r) => normalizePlayTitleKey(r.title) === targetTitleKey);
  if (byTitle.length === 1 && !candidate.watchedDate) {
    return byTitle[0];
  }
  return null;
}

/**
 * 외부 Gemini 스킬(또는 ChatGPT/Claude)에 그대로 붙여넣기 좋도록
 * 티켓 메타데이터 + 자유 메모를 깔끔하게 묶어 포맷한다.
 */
export function formatMemoBundleForExternalSkill(draft: ComposeDraftPayload): string {
  const metaLines: string[] = [];
  if (draft.title.trim()) metaLines.push(`작품명: ${draft.title.trim()}`);
  if (draft.watchedDate.trim()) {
    const timePart = draft.showTime.trim() ? ` ${draft.showTime.trim()}` : '';
    const rtPart = draft.runtimeMin.trim() ? ` (${draft.runtimeMin.trim()}분)` : '';
    metaLines.push(`관람일시: ${draft.watchedDate.trim()}${timePart}${rtPart}`);
  }
  if (draft.venue.trim()) metaLines.push(`공연장: ${draft.venue.trim()}`);
  if (draft.selectionReason.trim()) metaLines.push(`선택 이유: ${draft.selectionReason.trim()}`);

  const t = draft.ticket;
  if (t) {
    const seatParts = [t.seatGrade.trim(), t.seat.trim()].filter(Boolean).join(' ');
    if (seatParts) metaLines.push(`좌석: ${seatParts}`);
    if (t.cast.length > 0) metaLines.push(`출연진: ${t.cast.join(', ')}`);
    if (t.production.trim()) metaLines.push(`극단·제작사: ${t.production.trim()}`);
  }

  const memoBody = (draft.rawMemo ?? '').trim();
  const blocks: string[] = [];
  if (metaLines.length > 0) {
    blocks.push(`[공연 · 티켓 정보]\n${metaLines.join('\n')}`);
  }
  if (memoBody) {
    blocks.push(`[관극 메모]\n${memoBody}`);
  }
  return blocks.join('\n\n');
}
