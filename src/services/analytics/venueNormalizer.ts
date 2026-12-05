import type { TheaterReview } from '@/types/schema';

export interface NormalizedVenueItem {
  label: string;
  venueKey: string;
  count: number;
  rawVariants: string[];
}

export interface VenueHallNode {
  hallLabel: string; // 예: 'U+스테이지', '시그니처홀', '세부 홀 미기재'
  canonicalVenue: string; // 예: 'LG아트센터 U+스테이지'
  venueKey: string;
  count: number;
  isUnspecified: boolean;
  rawVariants: string[];
}

export interface VenueComplexGroup {
  complexName: string; // 예: 'LG아트센터', '국립극장', '명동예술극장'
  complexKey: string;
  totalCount: number;
  /** 같은 복합 공연장 아래 2개 이상의 세부 홀(또는 미기재 포함)이 있을 때 트리 노출 */
  halls: VenueHallNode[];
  rawVariants: string[];
}

export interface VenueMergeCandidate {
  id: string;
  kind: 'spelling_duplicate' | 'complex_hierarchy';
  suggestedCanonical: string;
  variants: Array<{ rawVenue: string; count: number; isUnspecified: boolean }>;
  totalCount: number;
}

/**
 * 공연장 표기 비교용 정규화 키:
 * - NFC + 소문자 + 공백·중점·하이픈 제거
 * - 외래어 흔한 표기 흔들림 통일: '씨어터'|'쎄어터' -> '시어터'
 */
export function normalizeVenueKey(rawVenue: string): string {
  return rawVenue
    .normalize('NFC')
    .toLowerCase()
    .replace(/씨어터|쎄어터/g, '시어터')
    .replace(/[\s·•\-_/]+/g, '')
    .trim();
}

/**
 * 작품 제목 비교용 정규화 키 (N차 재관람 집계·필터 공용):
 * - 말미 괄호 부제 제거: '작품명 (부제)', '작품명 [2025]'
 * - 구분자 뒤 부제 분리: '회란기 - 고양', '작품명: 부제', '조씨고아, 복수의씨앗' -> 본제목 기준
 * - 단, 본제목(구두점·공백 제거 후)이 2글자 미만이면 원문 전체 유지
 */
export function normalizePlayTitleKey(rawTitle: string): string {
  const nfc = rawTitle.normalize('NFC').trim();
  if (!nfc) return '';

  const withoutTrailingBracket = nfc.replace(/\s*[([（【][^)\]）】]*[)\]）】]\s*$/, '').trim();
  const baseStage1 = withoutTrailingBracket.length >= 2 ? withoutTrailingBracket : nfc;

  const parts = baseStage1.split(/\s*[:：–—]\s*|\s+-\s+|,\s+/);
  const head = parts[0]?.trim() ?? baseStage1;
  const compactHead = head.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  if (compactHead.length >= 2) {
    return compactHead;
  }
  return baseStage1.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * 동일 작품 N차 그룹에서 대표 표시 제목 선택:
 * 1) 부제 구분자 없는 본제목 우선 ('회란기' > '회란기 - 고양')
 * 2) 등장 빈도 높은 표기 우선
 * 3) 같은 빈도·무부제라면 띄어쓰기가 자연스러운 표기 우선
 */
export function pickRepresentativeTitle(titles: string[]): string {
  const counts = new Map<string, number>();
  for (const raw of titles) {
    const t = raw.normalize('NFC').trim();
    if (!t) continue;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const hasSubtitleDelimiter = (t: string) =>
    /\s*[:：–—]\s*|\s+-\s+|,\s+|\s*[([（【][^)\]）】]*[)\]）】]\s*$/.test(t);

  const entries = Array.from(counts.entries());
  entries.sort((a, b) => {
    const subA = hasSubtitleDelimiter(a[0]) ? 1 : 0;
    const subB = hasSubtitleDelimiter(b[0]) ? 1 : 0;
    if (subA !== subB) return subA - subB;
    if (b[1] !== a[1]) return b[1] - a[1];
    const spacesA = (a[0].match(/\s/g) ?? []).length;
    const spacesB = (b[0].match(/\s/g) ?? []).length;
    if (spacesB !== spacesA) return spacesB - spacesA;
    return a[0].localeCompare(b[0], 'ko');
  });
  return entries[0]?.[0] ?? '';
}

function pickRepresentativeLabel(variantCounts: Map<string, number>): string {
  const entries = Array.from(variantCounts.entries());
  entries.sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    const spacesA = (a[0].match(/\s/g) ?? []).length;
    const spacesB = (b[0].match(/\s/g) ?? []).length;
    if (spacesB !== spacesA) return spacesB - spacesA;
    return a[0].localeCompare(b[0], 'ko');
  });
  return entries[0]?.[0] ?? '';
}

const EXPLICIT_HALL_SUFFIX_RE =
  /^(.+?)\s+((?:CJ|LG|U\+|[A-Z0-9]+)?(?:대극장|소극장|중극장|자유소극장|토월극장|오페라극장|하늘극장|해오름극장|달오름극장|극장|연강홀|아트홀맥|플레이맥|시그니처홀|벅스홀|스테이지|스튜디오|씨어터|시어터|홀|관|Space\s*\d+|\d+관).*)$/i;

const COMPACT_HALL_SUFFIX_RE =
  /^(.{2,}?(?:아트센터|문화회관|예술극장|아트홀|씨어터|시어터|극장|티오엠|TOM))(자유소극장|대극장|소극장|중극장|\d+관)$/i;

const GENERIC_DISTRICT_ONLY_RE =
  /^(대학로|혜화|신촌|홍대|강남|명동|성수|충무로|서초|마포|종로)$/;

export interface VenueSplitResult {
  complexDisplay: string;
  complexKey: string;
  hallDisplay: string | null;
}

export function splitVenueHeuristic(venue: string): VenueSplitResult {
  const cleaned = venue.normalize('NFC').replace(/\s+/g, ' ').trim();

  const spaceMatch = EXPLICIT_HALL_SUFFIX_RE.exec(cleaned);
  if (spaceMatch) {
    const base = spaceMatch[1].trim();
    const hall = spaceMatch[2].trim();
    if (base.length >= 2 && !GENERIC_DISTRICT_ONLY_RE.test(base)) {
      return {
        complexDisplay: base,
        complexKey: normalizeVenueKey(base),
        hallDisplay: hall,
      };
    }
  }

  const compactMatch = COMPACT_HALL_SUFFIX_RE.exec(cleaned);
  if (compactMatch) {
    const base = compactMatch[1].trim();
    const hall = compactMatch[2].trim();
    return {
      complexDisplay: base,
      complexKey: normalizeVenueKey(base),
      hallDisplay: hall,
    };
  }

  return {
    complexDisplay: cleaned,
    complexKey: normalizeVenueKey(cleaned),
    hallDisplay: null,
  };
}

/**
 * 세부 홀 단위 정규화 목록 (띄어쓰기·'씨어터/시어터' 중복 자동 합산)
 */
export function buildNormalizedVenueList(reviews: TheaterReview[]): NormalizedVenueItem[] {
  const byKey = new Map<string, { count: number; variants: Map<string, number> }>();

  for (const r of reviews) {
    const raw = r.venue.trim();
    if (!raw) continue;
    const key = normalizeVenueKey(raw);
    const entry = byKey.get(key) ?? { count: 0, variants: new Map<string, number>() };
    entry.count += 1;
    entry.variants.set(raw, (entry.variants.get(raw) ?? 0) + 1);
    byKey.set(key, entry);
  }

  return Array.from(byKey.entries())
    .map(([venueKey, data]) => ({
      label: pickRepresentativeLabel(data.variants),
      venueKey,
      count: data.count,
      rawVariants: Array.from(data.variants.keys()),
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko'));
}

/**
 * 복합 공연장 트리 구조 생성 (예: LG아트센터 -> [U+스테이지, 시그니처홀, 세부 홀 미기재])
 */
export function buildVenueComplexTree(reviews: TheaterReview[]): VenueComplexGroup[] {
  const normalizedHalls = buildNormalizedVenueList(reviews);
  const splits = normalizedHalls.map((item) => ({
    item,
    split: splitVenueHeuristic(item.label),
  }));

  const complexCandidates = new Map<
    string,
    {
      displayCounts: Map<string, number>;
      entries: Array<{ item: NormalizedVenueItem; hallDisplay: string | null }>;
    }
  >();

  for (const { item, split } of splits) {
    const bucket = complexCandidates.get(split.complexKey) ?? {
      displayCounts: new Map<string, number>(),
      entries: [],
    };
    bucket.displayCounts.set(
      split.complexDisplay,
      (bucket.displayCounts.get(split.complexDisplay) ?? 0) + item.count,
    );
    bucket.entries.push({ item, hallDisplay: split.hallDisplay });
    complexCandidates.set(split.complexKey, bucket);
  }

  const groups: VenueComplexGroup[] = [];

  for (const [complexKey, bucket] of complexCandidates.entries()) {
    const totalCount = bucket.entries.reduce((sum, e) => sum + e.item.count, 0);
    const allRawVariants = Array.from(
      new Set(bucket.entries.flatMap((e) => e.item.rawVariants)),
    );

    if (bucket.entries.length === 1) {
      const only = bucket.entries[0].item;
      groups.push({
        complexName: only.label,
        complexKey: only.venueKey,
        totalCount: only.count,
        halls: [],
        rawVariants: only.rawVariants,
      });
      continue;
    }

    const complexName = pickRepresentativeLabel(bucket.displayCounts);
    const hallNodes: VenueHallNode[] = bucket.entries
      .map(({ item, hallDisplay }) => ({
        hallLabel: hallDisplay ?? '세부 홀 미기재',
        canonicalVenue: item.label,
        venueKey: item.venueKey,
        count: item.count,
        isUnspecified: hallDisplay === null,
        rawVariants: item.rawVariants,
      }))
      .sort((a, b) => {
        if (a.isUnspecified !== b.isUnspecified) return a.isUnspecified ? 1 : -1;
        if (b.count !== a.count) return b.count - a.count;
        return a.hallLabel.localeCompare(b.hallLabel, 'ko');
      });

    groups.push({
      complexName,
      complexKey,
      totalCount,
      halls: hallNodes,
      rawVariants: allRawVariants,
    });
  }

  return groups.sort(
    (a, b) => b.totalCount - a.totalCount || a.complexName.localeCompare(b.complexName, 'ko'),
  );
}

/**
 * 설정 탭용: 표기 통일/병합 후보 자동 탐지
 */
export function detectVenueMergeCandidates(reviews: TheaterReview[]): VenueMergeCandidate[] {
  const rawCounts = new Map<string, number>();
  for (const r of reviews) {
    const v = r.venue.trim();
    if (!v) continue;
    rawCounts.set(v, (rawCounts.get(v) ?? 0) + 1);
  }

  const candidates: VenueMergeCandidate[] = [];

  // 1) 띄어쓰기 또는 씨어터/시어터 차이만 있는 완전 동일 홀
  const byNormKey = new Map<string, Map<string, number>>();
  for (const [raw, count] of rawCounts.entries()) {
    const key = normalizeVenueKey(raw);
    const m = byNormKey.get(key) ?? new Map<string, number>();
    m.set(raw, count);
    byNormKey.set(key, m);
  }

  for (const [key, variantMap] of byNormKey.entries()) {
    if (variantMap.size < 2) continue;
    const suggested = pickRepresentativeLabel(variantMap);
    const variants = Array.from(variantMap.entries())
      .map(([rawVenue, count]) => ({ rawVenue, count, isUnspecified: false }))
      .sort((a, b) => b.count - a.count || a.rawVenue.localeCompare(b.rawVenue, 'ko'));
    candidates.push({
      id: `dup:${key}`,
      kind: 'spelling_duplicate',
      suggestedCanonical: suggested,
      variants,
      totalCount: variants.reduce((s, v) => s + v.count, 0),
    });
  }

  // 2) 상위 복합 공연장명만 입력된 기록과 세부 홀 기록이 혼재된 그룹
  const tree = buildVenueComplexTree(reviews);
  for (const group of tree) {
    if (group.halls.length < 2) continue;
    const unspecifiedHall = group.halls.find((h) => h.isUnspecified);
    if (!unspecifiedHall) continue;

    const unspecifiedRawSet = new Set(unspecifiedHall.rawVariants);
    const variants = group.rawVariants
      .map((rawVenue) => ({
        rawVenue,
        count: rawCounts.get(rawVenue) ?? 0,
        isUnspecified: unspecifiedRawSet.has(rawVenue),
      }))
      .filter((v) => v.count > 0)
      .sort((a, b) => {
        if (a.isUnspecified !== b.isUnspecified) return a.isUnspecified ? -1 : 1;
        return b.count - a.count || a.rawVenue.localeCompare(b.rawVenue, 'ko');
      });

    const topSpecific = group.halls.find((h) => !h.isUnspecified);
    candidates.push({
      id: `hier:${group.complexKey}`,
      kind: 'complex_hierarchy',
      suggestedCanonical: topSpecific?.canonicalVenue ?? group.complexName,
      variants,
      totalCount: group.totalCount,
    });
  }

  return candidates.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'spelling_duplicate' ? -1 : 1;
    return b.totalCount - a.totalCount;
  });
}

/**
 * ReviewsPage 공연장 필터 매칭:
 * - 'all': 전체 통과
 * - 'complex:<complexKey>': 해당 복합 공연장 산하 모든 홀(미기재 포함) 매칭
 * - 일반 문자열: normalizeVenueKey 기준으로 띄어쓰기/씨어터·시어터 무관하게 동일 홀 매칭
 */
export function matchesVenueFilter(reviewVenue: string, filterValue: string): boolean {
  if (!filterValue || filterValue === 'all') return true;
  if (filterValue.startsWith('complex:')) {
    const targetComplexKey = filterValue.slice('complex:'.length);
    const split = splitVenueHeuristic(reviewVenue);
    return (
      split.complexKey === targetComplexKey ||
      normalizeVenueKey(reviewVenue) === targetComplexKey
    );
  }
  return normalizeVenueKey(reviewVenue) === normalizeVenueKey(filterValue);
}
