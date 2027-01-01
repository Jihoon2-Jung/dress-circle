import { normalizePlayTitleKey, normalizeVenueKey } from '@/services/analytics/venueNormalizer';
import { hasReviewBody } from '@/types/reviewHelpers';
import type { TheaterEmbeddingIndex, TheaterReview } from '@/types/schema';
import { cosineSimilarity, dequantizeQ8B64ToFloat32 } from './vectorCodec';

const HANGUL_START = 0xac00;
const HANGUL_END = 0xd7a3;
const INITIAL_CONSONANTS = [
  'ㄱ',
  'ㄲ',
  'ㄴ',
  'ㄷ',
  'ㄸ',
  'ㄹ',
  'ㅁ',
  'ㅂ',
  'ㅃ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅉ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ',
] as const;

const CHOSEONG_SET = new Set<string>(INITIAL_CONSONANTS);

export type SearchFieldKey =
  | 'title'
  | 'selectionReason'
  | 'oneLiner'
  | 'internalThemes'
  | 'venue'
  | 'directionAndScript'
  | 'acting'
  | 'stagecraft'
  | 'recommendation'
  | 'postscripts'
  | 'rawMemo'
  | 'hashtags'
  | 'ticketMeta';

const FIELD_WEIGHTS: Record<SearchFieldKey, number> = {
  title: 1.0,
  selectionReason: 0.85,
  oneLiner: 0.75,
  internalThemes: 0.75,
  venue: 0.7,
  directionAndScript: 0.55,
  acting: 0.55,
  stagecraft: 0.55,
  recommendation: 0.5,
  ticketMeta: 0.5,
  rawMemo: 0.5,
  postscripts: 0.45,
  hashtags: 0.4,
};

const FIELD_REASON_LABELS: Record<SearchFieldKey, string> = {
  title: '제목 일치',
  selectionReason: '선택 이유 일치',
  oneLiner: '한줄평 일치',
  internalThemes: '테마 일치',
  venue: '공연장 일치',
  directionAndScript: '연출·희곡 비평 일치',
  acting: '연기 비평 일치',
  stagecraft: '무대·조명 비평 일치',
  recommendation: '추천 메모 일치',
  ticketMeta: '티켓 정보 일치',
  rawMemo: '자유 메모 일치',
  postscripts: '부록 일치',
  hashtags: '해시태그 일치',
};

export interface SearchSnippet {
  field: SearchFieldKey;
  text: string;
  matchedTerm: string;
}

export interface HybridSearchMatch {
  review: TheaterReview;
  score: number;
  lexicalScore: number;
  semanticScore: number | null;
  reasons: string[];
  snippet: SearchSnippet | null;
}

export interface HybridSearchOptions {
  queryEmbedding?: ArrayLike<number> | null;
  embeddingIndex?: TheaterEmbeddingIndex | null;
  /** 순수 의미 매칭(lexicalScore === 0) 시 결과에 포함할 최소 코사인 유사도 */
  minSemanticScore?: number;
}

/**
 * 한국어/영문 검색 정규화: NFC, 소문자, 특수문자 공백 치환, 다중 공백 압축
 */
export function normalizeKoreanText(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\sㄱ-ㅎㅏ-ㅣ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 띄어쓰기 무시 비교용 공백 제거 버전
 */
export function compactText(text: string): string {
  return normalizeKoreanText(text).replace(/\s+/g, '');
}

/**
 * 한글 음절에서 초성을 추출하고, 영숫자/호환 자모는 유지하며 공백은 제거한다.
 * 예: '조씨 고아' -> 'ㅈㅆㄱㅇ'
 */
export function extractInitialConsonants(text: string): string {
  const normalized = text.normalize('NFC').toLowerCase();
  let result = '';
  for (const ch of normalized) {
    const code = ch.charCodeAt(0);
    if (code >= HANGUL_START && code <= HANGUL_END) {
      const idx = Math.floor((code - HANGUL_START) / 588);
      result += INITIAL_CONSONANTS[idx];
    } else if (CHOSEONG_SET.has(ch) || /[a-z0-9]/.test(ch)) {
      result += ch;
    }
  }
  return result;
}

export function isChoseongOnlyToken(token: string): boolean {
  if (token.length === 0) return false;
  for (const ch of token) {
    if (!CHOSEONG_SET.has(ch)) return false;
  }
  return true;
}

interface FieldEntry {
  key: SearchFieldKey;
  raw: string;
  normalized: string;
  compact: string;
  choseong: string;
}

function getReviewFields(review: TheaterReview): FieldEntry[] {
  const ticketParts = [
    ...(review.ticket
      ? [
          review.ticket.seatGrade,
          review.ticket.seat,
          review.ticket.discountType,
          review.ticket.bookingChannel,
          review.ticket.production,
          review.ticket.seatNote,
          ...(review.ticket.cast ?? []),
        ]
      : []),
    review.performancePeriod,
    review.dateHint,
  ].filter((v): v is string => Boolean(v && v.trim()));

  const entries: Array<{ key: SearchFieldKey; raw: string }> = [
    { key: 'title', raw: review.title },
    { key: 'selectionReason', raw: review.selectionReason },
    { key: 'oneLiner', raw: review.oneLiner ?? '' },
    { key: 'internalThemes', raw: review.internalThemes.join(' ') },
    { key: 'venue', raw: review.venue },
    { key: 'directionAndScript', raw: review.critique.directionAndScript },
    { key: 'acting', raw: review.critique.acting },
    { key: 'stagecraft', raw: review.critique.stagecraft },
    { key: 'recommendation', raw: review.recommendation ?? '' },
    { key: 'ticketMeta', raw: ticketParts.join(' ') },
    { key: 'rawMemo', raw: review.rawMemo ?? '' },
    { key: 'postscripts', raw: review.postscripts.join('\n') },
    { key: 'hashtags', raw: review.hashtags.join(' ') },
  ];

  return entries
    .filter((entry) => entry.raw.trim().length > 0)
    .map((entry) => ({
      key: entry.key,
      raw: entry.raw,
      normalized: normalizeKoreanText(entry.raw),
      compact: compactText(entry.raw),
      choseong: extractInitialConsonants(entry.raw),
    }));
}

function buildSnippet(raw: string, term: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 120) return cleaned;
  const lower = cleaned.toLowerCase();
  const idx = lower.indexOf(term.toLowerCase());
  if (idx === -1) {
    return `${cleaned.slice(0, 118)}…`;
  }
  const start = Math.max(0, idx - 34);
  const end = Math.min(cleaned.length, idx + term.length + 66);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < cleaned.length ? '…' : '';
  return `${prefix}${cleaned.slice(start, end)}${suffix}`;
}

function scoreFieldForQuery(
  field: FieldEntry,
  normalizedQuery: string,
  compactQuery: string,
  tokens: string[],
): { score: number; matchedTerm: string | null; isExactFullMatch: boolean } {
  if (!field.normalized) {
    return { score: 0, matchedTerm: null, isExactFullMatch: false };
  }

  // 1. 완전 일치 (띄어쓰기 무시 포함)
  if (field.normalized === normalizedQuery || field.compact === compactQuery) {
    return { score: 1.0, matchedTerm: normalizedQuery, isExactFullMatch: true };
  }

  // 2. 전체 질의 부분 일치 (원문 / 공백 무시)
  if (field.normalized.includes(normalizedQuery)) {
    const startsBonus = field.normalized.startsWith(normalizedQuery) ? 0.96 : 0.9;
    return { score: startsBonus, matchedTerm: normalizedQuery, isExactFullMatch: false };
  }
  if (compactQuery.length >= 2 && field.compact.includes(compactQuery)) {
    return { score: 0.88, matchedTerm: normalizedQuery, isExactFullMatch: false };
  }

  // 3. 순수 초성 전체 질의 일치 (예: 'ㅈㅆㄱㅇ' -> '조씨 고아')
  if (isChoseongOnlyToken(compactQuery) && field.choseong.includes(compactQuery)) {
    const startsBonus = field.choseong.startsWith(compactQuery) ? 0.85 : 0.78;
    return { score: startsBonus, matchedTerm: compactQuery, isExactFullMatch: false };
  }

  // 4. 토큰별 부분/초성 일치 비율 집계
  if (tokens.length === 0) {
    return { score: 0, matchedTerm: null, isExactFullMatch: false };
  }

  let matchedSum = 0;
  let firstMatchedTerm: string | null = null;
  for (const token of tokens) {
    const compactTok = token.replace(/\s+/g, '');
    if (!compactTok) continue;
    if (field.normalized.includes(token) || field.compact.includes(compactTok)) {
      matchedSum += 1.0;
      if (!firstMatchedTerm) firstMatchedTerm = token;
    } else if (isChoseongOnlyToken(compactTok) && field.choseong.includes(compactTok)) {
      matchedSum += 0.85;
      if (!firstMatchedTerm) firstMatchedTerm = compactTok;
    }
  }

  if (matchedSum === 0) {
    return { score: 0, matchedTerm: null, isExactFullMatch: false };
  }

  const coverage = matchedSum / tokens.length;
  return {
    score: Math.min(0.84, coverage * 0.82),
    matchedTerm: firstMatchedTerm,
    isExactFullMatch: false,
  };
}

/**
 * 로컬 키워드(초성·띄어쓰기 무시·필드 가중치) + Workers AI 코사인 유사도 하이브리드 검색
 * - 임베딩 활성화 시: 0.45 * lexicalScore + 0.55 * semanticScore (+ 제목 정확 일치 최상단 부스트)
 * - 오프라인/미설정 시: lexicalScore 단독 즉시 정렬
 */
export function runHybridSearch(
  reviews: TheaterReview[],
  query: string,
  options: HybridSearchOptions = {},
): HybridSearchMatch[] {
  const normalizedQuery = normalizeKoreanText(query);
  const compactQuery = compactText(query);
  if (!normalizedQuery && !compactQuery) {
    return reviews.map((review) => ({
      review,
      score: 1,
      lexicalScore: 1,
      semanticScore: null,
      reasons: [],
      snippet: null,
    }));
  }

  const tokens = normalizedQuery.split(' ').filter((t) => t.length > 0);
  const queryEmbedding = options.queryEmbedding ?? null;
  const embeddingIndex = options.embeddingIndex ?? null;
  const minSemanticScore = options.minSemanticScore ?? 0.34;
  const hasSemantic = Boolean(queryEmbedding && queryEmbedding.length > 0 && embeddingIndex);

  const matches: HybridSearchMatch[] = [];

  for (const review of reviews) {
    const fields = getReviewFields(review);
    let bestWeighted = 0;
    let secondaryBonus = 0;
    let titleExactMatch = false;
    const matchedFields: Array<{
      key: SearchFieldKey;
      weighted: number;
      raw: string;
      matchedTerm: string;
    }> = [];

    for (const field of fields) {
      const { score, matchedTerm, isExactFullMatch } = scoreFieldForQuery(
        field,
        normalizedQuery,
        compactQuery,
        tokens,
      );
      if (score <= 0 || !matchedTerm) continue;

      const weighted = score * FIELD_WEIGHTS[field.key];
      if (field.key === 'title' && isExactFullMatch) {
        titleExactMatch = true;
      }
      matchedFields.push({
        key: field.key,
        weighted,
        raw: field.raw,
        matchedTerm,
      });

      if (weighted > bestWeighted) {
        secondaryBonus += bestWeighted * 0.15;
        bestWeighted = weighted;
      } else {
        secondaryBonus += weighted * 0.15;
      }
    }

    const lexicalScore = Math.min(1, bestWeighted + Math.min(0.18, secondaryBonus));

    let semanticScore: number | null = null;
    if (hasSemantic && queryEmbedding && embeddingIndex) {
      const rec = embeddingIndex.records[review.id];
      if (rec && rec.vectorQ8B64) {
        const vec = dequantizeQ8B64ToFloat32(rec.vectorQ8B64, rec.scale, rec.dims);
        const cos = cosineSimilarity(queryEmbedding, vec);
        semanticScore = Math.max(0, Math.min(1, cos));
      }
    }

    const passesLexical = lexicalScore > 0;
    const passesSemantic = semanticScore !== null && semanticScore >= minSemanticScore;

    if (!passesLexical && !passesSemantic) {
      continue;
    }

    let finalScore: number;
    if (semanticScore !== null) {
      finalScore = 0.45 * lexicalScore + 0.55 * semanticScore;
    } else {
      finalScore = lexicalScore;
    }

    if (titleExactMatch) {
      finalScore += 0.35;
    }

    matchedFields.sort((a, b) => b.weighted - a.weighted);
    const reasons: string[] = [];
    for (const mf of matchedFields.slice(0, 2)) {
      reasons.push(FIELD_REASON_LABELS[mf.key]);
    }
    if (semanticScore !== null && semanticScore >= minSemanticScore) {
      reasons.push(`맥락 유사도 ${Math.round(semanticScore * 100)}%`);
    }

    // 본문 계열 스니펫 우선, 없으면 최상위 매칭 필드
    const bodySnippetCandidate =
      matchedFields.find(
        (m) =>
          m.key === 'directionAndScript' ||
          m.key === 'acting' ||
          m.key === 'stagecraft' ||
          m.key === 'oneLiner' ||
          m.key === 'recommendation' ||
          m.key === 'postscripts',
      ) ?? matchedFields[0];

    const snippet: SearchSnippet | null = bodySnippetCandidate
      ? {
          field: bodySnippetCandidate.key,
          text: buildSnippet(bodySnippetCandidate.raw, bodySnippetCandidate.matchedTerm),
          matchedTerm: bodySnippetCandidate.matchedTerm,
        }
      : null;

    matches.push({
      review,
      score: Number(finalScore.toFixed(4)),
      lexicalScore: Number(lexicalScore.toFixed(4)),
      semanticScore: semanticScore !== null ? Number(semanticScore.toFixed(4)) : null,
      reasons,
      snippet,
    });
  }

  matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.review.watchedDate.localeCompare(a.review.watchedDate);
  });

  return matches;
}

export interface SimilarReviewMatch {
  review: TheaterReview;
  similarity: number; // 0 ~ 1
  sharedReasons: string[];
}

const META_STOPWORDS = new Set(['극단', '연출', '배우', '출연', '작품', '작가', '공연', '재관람']);

function tokenizeMeta(value: string): Set<string> {
  return new Set(
    normalizeKoreanText(value)
      .split(' ')
      .filter((t) => t.length >= 2 && !META_STOPWORDS.has(t)),
  );
}

/**
 * 현재 작품과 분위기와 비평 결이 비슷한 과거 관극 후기 Top K 추천
 * - 임베딩 벡터 코사인 유사도 우선 + internalThemes / 선택이유(극단·연출·배우) / 공연장 겹침 보강
 */
export function findSimilarReviews(
  targetReview: TheaterReview,
  allReviews: TheaterReview[],
  embeddingIndex?: TheaterEmbeddingIndex | null,
  topK = 3,
): SimilarReviewMatch[] {
  const targetRecord = embeddingIndex?.records[targetReview.id];
  const targetVec = targetRecord?.vectorQ8B64
    ? dequantizeQ8B64ToFloat32(targetRecord.vectorQ8B64, targetRecord.scale, targetRecord.dims)
    : null;

  const targetThemes = new Set(targetReview.internalThemes.map((t) => compactText(t)));
  const targetReasonTokens = tokenizeMeta(targetReview.selectionReason);
  const targetVenueKey = normalizeVenueKey(targetReview.venue);
  const targetTitleKey = normalizePlayTitleKey(targetReview.title);

  const candidates: SimilarReviewMatch[] = [];

  for (const candidate of allReviews) {
    if (candidate.id === targetReview.id) continue;
    // 본문·내부테마·임베딩이 모두 없는 순수 티켓 기록은 비평 결 추천에서 제외
    if (
      !hasReviewBody(candidate) &&
      candidate.internalThemes.length === 0 &&
      !embeddingIndex?.records[candidate.id]?.vectorQ8B64
    ) {
      continue;
    }
    // 동일 작품(부제/띄어쓰기 변형 포함) N차 재관람은 별도 N차 타임라인에서 보여주므로 유사 작품 추천에서는 제외
    if (normalizePlayTitleKey(candidate.title) === targetTitleKey) continue;

    let vectorSim: number | null = null;
    if (targetVec && embeddingIndex) {
      const candRec = embeddingIndex.records[candidate.id];
      if (candRec?.vectorQ8B64) {
        const candVec = dequantizeQ8B64ToFloat32(candRec.vectorQ8B64, candRec.scale, candRec.dims);
        vectorSim = Math.max(0, Math.min(1, cosineSimilarity(targetVec, candVec)));
      }
    }

    const sharedThemes: string[] = [];
    for (const theme of candidate.internalThemes) {
      if (targetThemes.has(compactText(theme))) {
        sharedThemes.push(theme);
      }
    }

    const candReasonTokens = tokenizeMeta(candidate.selectionReason);
    let sharedReasonCount = 0;
    for (const tok of candReasonTokens) {
      if (targetReasonTokens.has(tok)) sharedReasonCount += 1;
    }

    const sameVenue =
      targetVenueKey.length > 0 && normalizeVenueKey(candidate.venue) === targetVenueKey;

    const themeOverlap =
      targetThemes.size > 0
        ? Math.min(1, sharedThemes.length / Math.max(1, Math.min(targetThemes.size, 3)))
        : 0;
    const reasonOverlap =
      targetReasonTokens.size > 0 ? Math.min(1, sharedReasonCount / 2) : 0;
    const metadataScore = Math.min(
      1,
      themeOverlap * 0.65 + reasonOverlap * 0.25 + (sameVenue ? 0.1 : 0),
    );

    const combined =
      vectorSim !== null ? vectorSim * 0.78 + metadataScore * 0.22 : metadataScore;

    if (combined <= 0.05) continue;

    const sharedReasons: string[] = [];
    if (vectorSim !== null && vectorSim >= 0.4) {
      sharedReasons.push(`비평 결 ${Math.round(vectorSim * 100)}%`);
    }
    if (sharedThemes.length > 0) {
      sharedReasons.push(`공통 테마: ${sharedThemes.slice(0, 2).join(', ')}`);
    }
    if (sharedReasonCount > 0) {
      sharedReasons.push('유사 극단·창작진');
    }
    if (sameVenue && sharedReasons.length < 2) {
      sharedReasons.push('같은 공연장');
    }

    candidates.push({
      review: candidate,
      similarity: Number(combined.toFixed(4)),
      sharedReasons,
    });
  }

  candidates.sort((a, b) => {
    if (b.similarity !== a.similarity) return b.similarity - a.similarity;
    return b.review.watchedDate.localeCompare(a.review.watchedDate);
  });

  return candidates.slice(0, topK);
}
