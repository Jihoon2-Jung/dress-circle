import { describe, expect, it, vi } from 'vitest';
import type { TheaterEmbeddingIndex, TheaterReview } from '@/types/schema';
import {
  buildEmbeddingDocument,
  computeEmbeddingSyncStatus,
  resolveEmbedEndpointUrl,
  syncReviewEmbeddings,
} from '@/services/search/embeddingClient';
import {
  extractInitialConsonants,
  findSimilarReviews,
  normalizeKoreanText,
  runHybridSearch,
} from '@/services/search/hybridSearch';
import {
  computeContentHash,
  cosineSimilarity,
  dequantizeQ8B64ToFloat32,
  quantizeVectorToQ8B64,
} from '@/services/search/vectorCodec';

function makeReview(id: string, overrides: Partial<TheaterReview> = {}): TheaterReview {
  return {
    id,
    title: '기본 작품',
    watchedDate: '2026-03-10',
    personalCode: '1',
    showTime: '19:30',
    runtimeMin: 100,
    venue: '대학로 예시극장 1관',
    selectionReason: '극단 샘플',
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
    createdAt: '2026-03-10T12:00:00.000Z',
    updatedAt: '2026-03-10T12:00:00.000Z',
    ...overrides,
  };
}

function makeMockIndex(vectors: Record<string, number[]>): TheaterEmbeddingIndex {
  const records: TheaterEmbeddingIndex['records'] = {};
  for (const [reviewId, vec] of Object.entries(vectors)) {
    const q = quantizeVectorToQ8B64(vec);
    records[reviewId] = {
      reviewId,
      contentHash: `hash-${reviewId}`,
      dims: q.dims,
      vectorQ8B64: q.vectorQ8B64,
      scale: q.scale,
      updatedAt: '2026-03-10T12:00:00.000Z',
    };
  }
  return {
    schemaVersion: 1,
    model: '@cf/baai/bge-m3',
    records,
  };
}

describe('vectorCodec', () => {
  it('Int8 양자화/복원 라운드트립 후 코사인 유사도가 0.999 이상 유지된다', () => {
    const original = [0.42, -0.81, 0.13, 0.67, -0.22, 0.05, -0.54, 0.91];
    const quantized = quantizeVectorToQ8B64(original);
    const restored = dequantizeQ8B64ToFloat32(quantized.vectorQ8B64, quantized.scale, quantized.dims);

    expect(restored.length).toBe(original.length);
    expect(cosineSimilarity(original, restored)).toBeGreaterThan(0.999);
  });

  it('동일 텍스트에 대해 일관된 64자리 SHA-256 hex 해시를 생성한다', async () => {
    const h1 = await computeContentHash('연극 무대 조명');
    const h2 = await computeContentHash('연극 무대 조명'.normalize('NFD'));
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('hybridSearch', () => {
  const reviews: TheaterReview[] = [
    makeReview('r1', {
      title: '조씨 고아, 복수의 씨앗',
      watchedDate: '2026-02-10',
      venue: '명동예술극장',
      selectionReason: '국립극단 고선웅 연출',
      oneLiner: '호쾌한 리듬과 비극적 정서의 절묘한 공존',
      critique: {
        directionAndScript: '장면 전환의 속도와 여백의 미학이 뛰어나다.',
        acting: '묵객과 정영의 앙상블 연기가 객석을 압도한다.',
        stagecraft: '붉은 천과 미니멀한 무대가 강렬하다.',
      },
      internalThemes: ['비극', '고전각색', '앙상블'],
      hashtags: ['조씨고아', '명동예술극장'],
    }),
    makeReview('r2', {
      title: '어둠 속의 빛',
      watchedDate: '2026-04-02',
      venue: '대학로극장 쿼드',
      selectionReason: '신진 연출가 쇼케이스',
      critique: {
        directionAndScript: '2막에서 시점이 완전히 전복되는 구조다.',
        acting: '절제된 독백이 인상적이다.',
        stagecraft: '천장에서 쏟아지는 사광과 그림자 연출이 극 전체를 지배한다.',
      },
      internalThemes: ['조명연출', '2막전환', '독백'],
      hashtags: ['어둠속의빛', '대학로극장쿼드'],
      hideHashtagsOnCopy: true,
    }),
    makeReview('r3', {
      title: '겨울의 찻집',
      watchedDate: '2025-11-20',
      venue: '아르코예술극장 소극장',
      selectionReason: '극단 온기',
      critique: {
        directionAndScript: '잔잔한 일상 대화가 이어지는 소품극이다.',
        acting: '생활 연기가 자연스럽다.',
        stagecraft: '따뜻한 웜톤 조명과 나무 테이블 소품.',
      },
      internalThemes: ['일상극', '힐링', '소극장'],
      hashtags: ['겨울의찻집'],
    }),
  ];

  it('초성 추출 및 띄어쓰기 무시 키워드 검색을 지원한다', () => {
    expect(extractInitialConsonants('조씨 고아')).toBe('ㅈㅆㄱㅇ');
    expect(normalizeKoreanText('조씨 고아, 복수의 씨앗')).toBe('조씨 고아 복수의 씨앗');

    // 띄어쓰기 무시
    const noSpace = runHybridSearch(reviews, '조씨고아');
    expect(noSpace[0].review.id).toBe('r1');
    expect(noSpace[0].reasons).toContain('제목 일치');

    // 한글 초성 검색
    const choseong = runHybridSearch(reviews, 'ㅈㅆㄱㅇ');
    expect(choseong.length).toBeGreaterThan(0);
    expect(choseong[0].review.id).toBe('r1');
  });

  it('hideHashtagsOnCopy가 true인 글도 내부 해시태그·테마로 앱 내 검색이 유지된다', () => {
    const res = runHybridSearch(reviews, '대학로극장쿼드');
    expect(res.some((m) => m.review.id === 'r2')).toBe(true);
  });

  it('모의 의미 벡터와 키워드 점수를 결합해 문장형 맥락 검색에서 관련 작품을 상단에 추천한다', () => {
    const mockIndex = makeMockIndex({
      r1: [0.1, 0.9, 0.0],
      r2: [0.95, 0.05, 0.0], // 조명·빛 연출에 가장 가까운 벡터
      r3: [0.2, 0.1, 0.9],
    });
    // 본문에 '예뻤던' 단어가 없어도 벡터 유사도로 r2를 최상단 추천
    const queryVec = [0.98, 0.02, 0.0];
    const results = runHybridSearch(reviews, '빛과 그림자가 돋보인 작품', {
      queryEmbedding: queryVec,
      embeddingIndex: mockIndex,
    });

    expect(results[0].review.id).toBe('r2');
    expect(results[0].semanticScore).toBeGreaterThan(0.95);
    expect(results[0].reasons.some((r) => r.startsWith('맥락 유사도'))).toBe(true);
  });

  it('오프라인(임베딩 없음) 상태에서도 로컬 키워드 검색으로 정상 폴백한다', () => {
    const results = runHybridSearch(reviews, '고선웅');
    expect(results.length).toBe(1);
    expect(results[0].review.id).toBe('r1');
    expect(results[0].semanticScore).toBeNull();
    expect(results[0].reasons).toContain('선택 이유 일치');
  });

  it('findSimilarReviews가 임베딩/테마 기반으로 유사 과거 작품 Top 3를 추천한다', () => {
    const extra = makeReview('r4', {
      title: '붉은 무대의 그림자',
      watchedDate: '2026-01-15',
      internalThemes: ['조명연출', '독백'],
    });
    const all = [...reviews, extra];
    const mockIndex = makeMockIndex({
      r1: [0.1, 0.95, 0.0],
      r2: [0.95, 0.05, 0.0],
      r3: [0.05, 0.1, 0.95],
      r4: [0.92, 0.12, 0.0],
    });

    const similar = findSimilarReviews(reviews[1], all, mockIndex, 3);
    expect(similar.length).toBeGreaterThan(0);
    expect(similar[0].review.id).toBe('r4');
    expect(similar[0].sharedReasons.some((r) => r.includes('공통 테마'))).toBe(true);
    expect(similar.every((s) => s.review.id !== 'r2')).toBe(true);
  });
});

describe('embeddingClient', () => {
  it('Worker URL 끝에 /embed 유무와 무관하게 엔드포인트를 정규화한다', () => {
    expect(resolveEmbedEndpointUrl('https://demo.workers.dev')).toBe(
      'https://demo.workers.dev/embed',
    );
    expect(resolveEmbedEndpointUrl('https://demo.workers.dev/embed/')).toBe(
      'https://demo.workers.dev/embed',
    );
  });

  it('syncReviewEmbeddings가 contentHash 변경분만 증분 요청하고 삭제된 항목을 정리한다', async () => {
    const r1 = makeReview('r1', { title: '작품 A', critique: { directionAndScript: '초기', acting: '', stagecraft: '' } });
    const r2 = makeReview('r2', { title: '작품 B', critique: { directionAndScript: '신규', acting: '', stagecraft: '' } });
    const r1Hash = await computeContentHash(buildEmbeddingDocument(r1));
    const q = quantizeVectorToQ8B64([0.5, 0.5, 0.5, 0.5]);

    const existing: TheaterEmbeddingIndex = {
      schemaVersion: 1,
      model: '@cf/baai/bge-m3',
      records: {
        r1: {
          reviewId: 'r1',
          contentHash: r1Hash,
          dims: 4,
          vectorQ8B64: q.vectorQ8B64,
          scale: q.scale,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        deleted_id: {
          reviewId: 'deleted_id',
          contentHash: 'old-hash',
          dims: 4,
          vectorQ8B64: q.vectorQ8B64,
          scale: q.scale,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      },
    };

    const statusBefore = await computeEmbeddingSyncStatus([r1, r2], existing);
    expect(statusBefore.total).toBe(2);
    expect(statusBefore.synced).toBe(1);
    expect(statusBefore.staleOrMissingIds).toEqual(['r2']);

    const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { texts: string[] };
      return new Response(
        JSON.stringify({
          model: '@cf/baai/bge-m3',
          dims: 4,
          embeddings: body.texts.map(() => [0.2, 0.4, 0.6, 0.8]),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const synced = await syncReviewEmbeddings([r1, r2], existing, 'https://demo.workers.dev', {
      fetchImpl: mockFetch,
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(synced.generatedCount).toBe(1);
    expect(synced.skippedCount).toBe(1);
    expect(synced.prunedCount).toBe(1);
    expect(synced.index.records.deleted_id).toBeUndefined();
    expect(synced.index.records.r2).toBeDefined();

    const statusAfter = await computeEmbeddingSyncStatus([r1, r2], synced.index);
    expect(statusAfter.synced).toBe(2);
    expect(statusAfter.staleOrMissingIds).toEqual([]);
  });
});
