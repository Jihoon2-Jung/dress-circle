import { hasReviewBody, hasStructuredReviewBody } from '@/types/reviewHelpers';
import type {
  ReviewEmbeddingRecord,
  TheaterEmbeddingIndex,
  TheaterReview,
} from '@/types/schema';
import { computeContentHash, quantizeVectorToQ8B64 } from './vectorCodec';

export const EMBEDDING_MODEL = '@cf/baai/bge-m3' as const;
export const EMBEDDING_BATCH_SIZE = 20;

const CLIENT_KEY_STORAGE_KEY = 'jh_dress_circle_worker_client_key';
const WORKER_DISABLED_STORAGE_KEY = 'jh_dress_circle_worker_disabled';

/**
 * 선택적 X-App-Client-Key는 theater_db.json(클라우드 백업)에 저장하지 않고
 * 기기별 localStorage에만 분리 보관한다.
 */
export function getStoredWorkerClientKey(): string {
  try {
    return localStorage.getItem(CLIENT_KEY_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function setStoredWorkerClientKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (trimmed) {
      localStorage.setItem(CLIENT_KEY_STORAGE_KEY, trimmed);
    } else {
      localStorage.removeItem(CLIENT_KEY_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function isDefaultWorkerDisabled(): boolean {
  try {
    return localStorage.getItem(WORKER_DISABLED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setDefaultWorkerDisabled(disabled: boolean): void {
  try {
    if (disabled) {
      localStorage.setItem(WORKER_DISABLED_STORAGE_KEY, '1');
    } else {
      localStorage.removeItem(WORKER_DISABLED_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getDefaultWorkerUrlFromEnv(): string | null {
  const raw = (import.meta.env.VITE_EMBEDDING_WORKER_URL as string | undefined)?.trim();
  return raw ? raw : null;
}

/**
 * DB에 저장된 URL > 환경변수 기본 URL 순으로 유효한 프록시 URL을 계산한다.
 * 사용자가 설정에서 URL을 비워 명시적으로 비활성화한 경우(opt-out) null을 반환한다.
 */
export function resolveEffectiveWorkerUrl(dbWorkerUrl?: string | null): string | null {
  const fromDb = dbWorkerUrl?.trim();
  if (fromDb) return fromDb;
  if (isDefaultWorkerDisabled()) return null;
  return getDefaultWorkerUrlFromEnv();
}

/**
 * 사용자가 'https://foo.workers.dev' 또는 'https://foo.workers.dev/embed' 중
 * 어느 형식으로 입력해도 일관된 엔드포인트 URL을 반환한다.
 */
export function resolveEmbedEndpointUrl(workerUrl: string): string {
  const trimmed = workerUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/embed')) {
    return trimmed;
  }
  return `${trimmed}/embed`;
}

/**
 * 후기 1건을 임베딩 입력 텍스트로 정규화 조합한다 (SPEC_2 §3.3).
 */
export function buildEmbeddingDocument(review: TheaterReview): string {
  const headerParts = [
    `제목: ${review.title.trim()}`,
    `공연장: ${review.venue.trim()}`,
  ];
  if (review.selectionReason.trim()) {
    headerParts.push(`선택이유: ${review.selectionReason.trim()}`);
  }
  if (review.internalThemes.length > 0) {
    headerParts.push(`테마: ${review.internalThemes.join(', ')}`);
  }

  const sections = [
    headerParts.join(' | '),
    review.oneLiner?.trim() ?? '',
    review.critique.directionAndScript.trim(),
    review.critique.acting.trim(),
    review.critique.stagecraft.trim(),
    review.recommendation?.trim() ?? '',
    review.postscripts.join('\n').trim(),
    !hasStructuredReviewBody(review) ? (review.rawMemo?.trim() ?? '') : '',
  ].filter((part) => part.length > 0);

  return sections.join('\n').normalize('NFC');
}

export async function computeReviewContentHash(review: TheaterReview): Promise<string> {
  return computeContentHash(buildEmbeddingDocument(review));
}

export interface FetchEmbeddingsOptions {
  clientKey?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface EmbedApiResponse {
  model: string;
  dims: number;
  embeddings: number[][];
}

export async function fetchEmbeddings(
  workerUrl: string,
  texts: string[],
  options: FetchEmbeddingsOptions = {},
): Promise<EmbedApiResponse> {
  if (texts.length === 0) {
    return { model: EMBEDDING_MODEL, dims: 1024, embeddings: [] };
  }
  const endpoint = resolveEmbedEndpointUrl(workerUrl);
  const fetchFn = options.fetchImpl ?? fetch;
  const clientKey = options.clientKey ?? getStoredWorkerClientKey();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (clientKey) {
    headers['X-App-Client-Key'] = clientKey;
  }

  const response = await fetchFn(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ texts }),
    signal: options.signal,
  });

  if (!response.ok) {
    let detail = response.statusText;
    try {
      const errJson = (await response.json()) as { error?: string };
      if (errJson.error) detail = errJson.error;
    } catch {
      // ignore json parse failure
    }
    throw new Error(`임베딩 프록시 오류 (${response.status}): ${detail}`);
  }

  const parsed = (await response.json()) as EmbedApiResponse;
  if (!Array.isArray(parsed.embeddings) || parsed.embeddings.length !== texts.length) {
    throw new Error('임베딩 프록시 응답 벡터 개수가 요청과 일치하지 않습니다.');
  }
  return parsed;
}

export interface WorkerConnectionTestResult {
  ok: boolean;
  model: string;
  dims: number;
  latencyMs: number;
  message?: string;
}

export async function testEmbeddingWorker(
  workerUrl: string,
  options: FetchEmbeddingsOptions = {},
): Promise<WorkerConnectionTestResult> {
  const started = Date.now();
  try {
    const result = await fetchEmbeddings(workerUrl, ['연극 조명과 무대 연출 테스트'], options);
    return {
      ok: true,
      model: result.model || EMBEDDING_MODEL,
      dims: result.dims || result.embeddings[0]?.length || 1024,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      model: EMBEDDING_MODEL,
      dims: 0,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : '임베딩 프록시 연결 실패',
    };
  }
}

export interface EmbeddingSyncStatus {
  total: number;
  synced: number;
  staleOrMissingIds: string[];
}

export async function computeEmbeddingSyncStatus(
  reviews: TheaterReview[],
  index: TheaterEmbeddingIndex,
): Promise<EmbeddingSyncStatus> {
  const eligibleReviews = reviews.filter(hasReviewBody);
  const staleOrMissingIds: string[] = [];
  for (const review of eligibleReviews) {
    const existing = index.records[review.id];
    if (!existing) {
      staleOrMissingIds.push(review.id);
      continue;
    }
    const hash = await computeReviewContentHash(review);
    if (existing.contentHash !== hash) {
      staleOrMissingIds.push(review.id);
    }
  }
  return {
    total: eligibleReviews.length,
    synced: eligibleReviews.length - staleOrMissingIds.length,
    staleOrMissingIds,
  };
}

export interface SyncEmbeddingsProgress {
  completed: number;
  total: number;
}

export interface SyncEmbeddingsResult {
  index: TheaterEmbeddingIndex;
  generatedCount: number;
  skippedCount: number;
  prunedCount: number;
}

/**
 * contentHash가 변경되었거나 미생성인 후기(본문 있는 기록 한정)만 증분 배치(20건 단위)로 임베딩 생성 후
 * Int8 양자화 인덱스를 갱신한다. 삭제되거나 본문이 없는 기록의 오래된 벡터도 자동 정리한다.
 */
export async function syncReviewEmbeddings(
  reviews: TheaterReview[],
  existingIndex: TheaterEmbeddingIndex,
  workerUrl: string,
  options: FetchEmbeddingsOptions & {
    onProgress?: (progress: SyncEmbeddingsProgress) => void;
    now?: Date;
  } = {},
): Promise<SyncEmbeddingsResult> {
  const nowIso = (options.now ?? new Date()).toISOString();
  const eligibleReviews = reviews.filter(hasReviewBody);
  const nextRecords: Record<string, ReviewEmbeddingRecord> = {};
  const activeIds = new Set(eligibleReviews.map((r) => r.id));

  let prunedCount = 0;
  for (const id of Object.keys(existingIndex.records)) {
    if (!activeIds.has(id)) {
      prunedCount += 1;
    }
  }

  const toEmbed: Array<{ review: TheaterReview; doc: string; hash: string }> = [];
  let skippedCount = 0;

  for (const review of eligibleReviews) {
    const doc = buildEmbeddingDocument(review);
    const hash = await computeContentHash(doc);
    const existing = existingIndex.records[review.id];
    if (existing && existing.contentHash === hash && existing.vectorQ8B64) {
      nextRecords[review.id] = existing;
      skippedCount += 1;
    } else {
      toEmbed.push({ review, doc, hash });
    }
  }

  let completed = 0;
  options.onProgress?.({ completed: 0, total: toEmbed.length });

  for (let i = 0; i < toEmbed.length; i += EMBEDDING_BATCH_SIZE) {
    const batch = toEmbed.slice(i, i + EMBEDDING_BATCH_SIZE);
    const response = await fetchEmbeddings(
      workerUrl,
      batch.map((item) => item.doc),
      options,
    );

    batch.forEach((item, idx) => {
      const vector = response.embeddings[idx];
      const quantized = quantizeVectorToQ8B64(vector);
      nextRecords[item.review.id] = {
        reviewId: item.review.id,
        contentHash: item.hash,
        dims: quantized.dims,
        vectorQ8B64: quantized.vectorQ8B64,
        scale: quantized.scale,
        updatedAt: nowIso,
      };
    });

    completed += batch.length;
    options.onProgress?.({ completed, total: toEmbed.length });
  }

  return {
    index: {
      schemaVersion: 1,
      model: EMBEDDING_MODEL,
      records: nextRecords,
    },
    generatedCount: toEmbed.length,
    skippedCount,
    prunedCount,
  };
}
