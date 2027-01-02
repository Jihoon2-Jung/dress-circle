import type { ComposeDraftPayload } from '@/services/storage/localCache';
import type { TheaterReview } from '@/types/schema';

export type DiffSegmentOp = 'equal' | 'delete' | 'insert';

export interface DiffSegment {
  op: DiffSegmentOp;
  text: string;
}

export type DiffHunkKind = 'equal' | 'modified' | 'added' | 'removed';

export interface DiffHunk {
  id: string;
  kind: DiffHunkKind;
  before: string;
  after: string;
  beforeIndex: number | null;
  afterIndex: number | null;
  segments: DiffSegment[];
}

export type MissingItemCategory = 'postscript' | 'quote' | 'number' | 'keyword';

export interface MissingDetailItem {
  id: string;
  category: MissingItemCategory;
  label: string;
  snippet: string;
}

export interface TextDiffStats {
  beforeChars: number;
  afterChars: number;
  equalChars: number;
  addedChars: number;
  removedChars: number;
  retentionRate: number;
  changedHunkCount: number;
  totalHunkCount: number;
}

export interface TextDiffResult {
  hunks: DiffHunk[];
  stats: TextDiffStats;
  missingItems: MissingDetailItem[];
  isIdentical: boolean;
}

export type HunkDecision = 'after' | 'before';

export interface ComputeTextDiffOptions {
  /** 티켓 출연진·공연장 등 원본 메모에 적혀 있다가 빠졌는지 우선 점검할 고유 키워드 */
  contextKeywords?: string[];
}

const MAX_DP_CELLS = 40_000;
const MAX_INLINE_TOKENS = 600;

export function normalizeDiffText(text: string): string {
  return text.normalize('NFC').replace(/\r\n?/g, '\n').trim();
}

function countChars(text: string): number {
  return Array.from(text).length;
}

function countNonSpaceChars(text: string): number {
  return Array.from(text.replace(/\s+/g, '')).length;
}

function splitNonEmptyBlocks(text: string): string[] {
  const normalized = normalizeDiffText(text);
  if (!normalized) return [];
  return normalized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function splitIntoKoreanSentences(paragraph: string): string[] {
  const parts = paragraph
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return parts.length >= 2 ? parts : [paragraph];
}

function buildBigrams(text: string): Map<string, number> {
  const compact = text.replace(/\s+/g, '');
  const chars = Array.from(compact);
  const map = new Map<string, number>();
  if (chars.length === 0) return map;
  if (chars.length === 1) {
    map.set(chars[0], 1);
    return map;
  }
  for (let i = 0; i < chars.length - 1; i += 1) {
    const bg = chars[i] + chars[i + 1];
    map.set(bg, (map.get(bg) ?? 0) + 1);
  }
  return map;
}

/**
 * 한국어 어절 변화(조사·어미 교체)에 강건한 문자 바이그램 Dice 유사도 (0..1)
 */
export function computeTextSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const na = a.replace(/\s+/g, '');
  const nb = b.replace(/\s+/g, '');
  if (!na || !nb) return 0;
  if (na === nb) return 0.99;

  const mapA = buildBigrams(na);
  const mapB = buildBigrams(nb);
  let totalA = 0;
  let totalB = 0;
  let overlap = 0;

  for (const count of mapA.values()) totalA += count;
  for (const count of mapB.values()) totalB += count;
  for (const [bg, countA] of mapA.entries()) {
    const countB = mapB.get(bg);
    if (countB) {
      overlap += Math.min(countA, countB);
    }
  }
  return totalA + totalB === 0 ? 0 : (2 * overlap) / (totalA + totalB);
}

function coalesceSegments(segments: DiffSegment[]): DiffSegment[] {
  const out: DiffSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.op === seg.op) {
      prev.text += seg.text;
    } else {
      out.push({ op: seg.op, text: seg.text });
    }
  }
  return out;
}

function diffCharArrays(aChars: string[], bChars: string[]): DiffSegment[] {
  const m = aChars.length;
  const n = bChars.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (aChars[i] === bChars[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const out: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aChars[i] === bChars[j]) {
      out.push({ op: 'equal', text: aChars[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ op: 'delete', text: aChars[i] });
      i += 1;
    } else {
      out.push({ op: 'insert', text: bChars[j] });
      j += 1;
    }
  }
  while (i < m) {
    out.push({ op: 'delete', text: aChars[i] });
    i += 1;
  }
  while (j < n) {
    out.push({ op: 'insert', text: bChars[j] });
    j += 1;
  }
  return coalesceSegments(out);
}

/**
 * 인접한 단일 단어 교체(예: '조명이' -> '조명은', '연기가' -> '연기의')에 한해
 * 공통 어간이 충분할 때만 글자 단위 미세 하이라이트를 수행해 한국어 가독성을 높인다.
 */
function refineAdjacentWordReplacement(segments: DiffSegment[]): DiffSegment[] {
  const refined: DiffSegment[] = [];
  let idx = 0;
  while (idx < segments.length) {
    const cur = segments[idx];
    const next = segments[idx + 1];
    if (
      cur.op === 'delete' &&
      next &&
      next.op === 'insert' &&
      !/\s/.test(cur.text) &&
      !/\s/.test(next.text)
    ) {
      const aChars = Array.from(cur.text);
      const bChars = Array.from(next.text);
      if (aChars.length <= 24 && bChars.length <= 24 && aChars.length >= 2 && bChars.length >= 2) {
        const sub = diffCharArrays(aChars, bChars);
        const equalLen = sub
          .filter((s) => s.op === 'equal')
          .reduce((acc, s) => acc + Array.from(s.text).length, 0);
        const minLen = Math.min(aChars.length, bChars.length);
        if (equalLen >= 2 && equalLen / minLen >= 0.45) {
          refined.push(...sub);
          idx += 2;
          continue;
        }
      }
    }
    refined.push(cur);
    idx += 1;
  }
  return coalesceSegments(refined);
}

/**
 * 2단계: 문단 내부 단어·공백·문장부호 단위 인라인 Diff
 */
export function diffInlineTokens(before: string, after: string): DiffSegment[] {
  if (before === after) {
    return before ? [{ op: 'equal', text: before }] : [];
  }
  if (!before) {
    return after ? [{ op: 'insert', text: after }] : [];
  }
  if (!after) {
    return [{ op: 'delete', text: before }];
  }

  const tokenRegex = /(\s+|[.,!?;:()[\]{}"'“”‘’·…~+/#-])/g;
  const aTokens = before.split(tokenRegex).filter((t) => t.length > 0);
  const bTokens = after.split(tokenRegex).filter((t) => t.length > 0);

  if (aTokens.length > MAX_INLINE_TOKENS || bTokens.length > MAX_INLINE_TOKENS) {
    return [
      { op: 'delete', text: before },
      { op: 'insert', text: after },
    ];
  }

  const m = aTokens.length;
  const n = bTokens.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (aTokens[i] === bTokens[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const raw: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aTokens[i] === bTokens[j]) {
      raw.push({ op: 'equal', text: aTokens[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ op: 'delete', text: aTokens[i] });
      i += 1;
    } else {
      raw.push({ op: 'insert', text: bTokens[j] });
      j += 1;
    }
  }
  while (i < m) {
    raw.push({ op: 'delete', text: aTokens[i] });
    i += 1;
  }
  while (j < n) {
    raw.push({ op: 'insert', text: bTokens[j] });
    j += 1;
  }

  return refineAdjacentWordReplacement(coalesceSegments(raw));
}

interface AlignedPair {
  beforeIdx: number | null;
  afterIdx: number | null;
}

/**
 * 1단계: 유사도 기반 Needleman-Wunsch 시퀀스 정렬로 문단/문장 블록을 짝짓는다.
 */
function alignParagraphBlocks(beforeBlocks: string[], afterBlocks: string[]): AlignedPair[] {
  const m = beforeBlocks.length;
  const n = afterBlocks.length;
  if (m === 0) {
    return afterBlocks.map((_, j) => ({ beforeIdx: null, afterIdx: j }));
  }
  if (n === 0) {
    return beforeBlocks.map((_, i) => ({ beforeIdx: i, afterIdx: null }));
  }
  if (m === 1 && n === 1) {
    return [{ beforeIdx: 0, afterIdx: 0 }];
  }

  if (m * n > MAX_DP_CELLS) {
    const pairs: AlignedPair[] = [];
    const maxLen = Math.max(m, n);
    for (let k = 0; k < maxLen; k += 1) {
      pairs.push({
        beforeIdx: k < m ? k : null,
        afterIdx: k < n ? k : null,
      });
    }
    return pairs;
  }

  const GAP_PENALTY = -0.18;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  // 0 = diag, 1 = up (delete before), 2 = left (insert after)
  const dir: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = 1; i <= m; i += 1) {
    dp[i][0] = i * GAP_PENALTY;
    dir[i][0] = 1;
  }
  for (let j = 1; j <= n; j += 1) {
    dp[0][j] = j * GAP_PENALTY;
    dir[0][j] = 2;
  }

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const a = beforeBlocks[i - 1];
      const b = afterBlocks[j - 1];
      const sim = computeTextSimilarity(a, b);
      const matchScore = sim === 1 ? 2.0 : sim >= 0.18 ? sim * 1.6 : -0.55;

      const diagScore = dp[i - 1][j - 1] + matchScore;
      const upScore = dp[i - 1][j] + GAP_PENALTY;
      const leftScore = dp[i][j - 1] + GAP_PENALTY;

      if (diagScore >= upScore && diagScore >= leftScore) {
        dp[i][j] = diagScore;
        dir[i][j] = 0;
      } else if (upScore >= leftScore) {
        dp[i][j] = upScore;
        dir[i][j] = 1;
      } else {
        dp[i][j] = leftScore;
        dir[i][j] = 2;
      }
    }
  }

  const reversed: AlignedPair[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    const move = dir[i][j];
    if (i > 0 && j > 0 && move === 0) {
      reversed.push({ beforeIdx: i - 1, afterIdx: j - 1 });
      i -= 1;
      j -= 1;
    } else if (i > 0 && (j === 0 || move === 1)) {
      reversed.push({ beforeIdx: i - 1, afterIdx: null });
      i -= 1;
    } else {
      reversed.push({ beforeIdx: null, afterIdx: j - 1 });
      j -= 1;
    }
  }

  return reversed.reverse();
}

function extractCoreKoreanTokens(text: string): string[] {
  const matches = text.match(/[가-힣A-Za-z0-9]{2,}/g) ?? [];
  return Array.from(new Set(matches));
}

function isPhrasePresentInAfter(phrase: string, normalizedAfter: string, compactAfter: string): boolean {
  const clean = phrase.trim();
  if (!clean) return true;
  if (normalizedAfter.includes(clean)) return true;
  const compact = clean.replace(/\s+/g, '');
  if (compact.length >= 2 && compactAfter.includes(compact)) return true;
  return false;
}

/**
 * 원본 메모(before)에는 있었는데 다듬은 글(after)에서 사라진 구체 디테일 감지:
 * - '+' 부록 문장
 * - 따옴표("...", '...', ‘...’, 「...」) 대사/핵심 표현
 * - 숫자·막·층·열·시간·분·회차 표현
 * - 괄호 메모(...) 및 티켓 컨텍스트 고유 키워드(출연진·공연장 등)
 */
export function detectMissingMemoDetails(
  beforeRaw: string,
  afterRaw: string,
  contextKeywords: string[] = [],
): MissingDetailItem[] {
  const before = normalizeDiffText(beforeRaw);
  const after = normalizeDiffText(afterRaw);
  if (!before || !after) return [];

  const compactAfter = after.replace(/\s+/g, '');
  const items: MissingDetailItem[] = [];
  const seenKey = new Set<string>();

  const pushItem = (category: MissingItemCategory, label: string, snippet: string) => {
    const trimmed = snippet.trim();
    const key = `${category}:${trimmed.replace(/\s+/g, '').toLowerCase()}`;
    if (!trimmed || seenKey.has(key)) return;
    seenKey.add(key);
    items.push({
      id: `miss-${items.length + 1}`,
      category,
      label,
      snippet: trimmed.length > 36 ? `${trimmed.slice(0, 35)}…` : trimmed,
    });
  };

  // 1) '+' 부록 문장 누락 점검
  for (const line of before.split('\n')) {
    const m = /^\s*\+\s+(.+)$/.exec(line);
    if (!m) continue;
    const body = m[1].trim();
    const coreTokens = extractCoreKoreanTokens(body);
    if (coreTokens.length === 0) continue;
    const matched = coreTokens.filter((tok) => after.includes(tok)).length;
    if (matched / coreTokens.length < 0.45) {
      pushItem('postscript', '부록(+) 누락', `+ ${body}`);
    }
  }

  // 2) 따옴표 안 대사·표현 누락 점검
  const quoteRegex = /["'“‘「『]([^"'”’」』\n]{2,30})["'”’」』]/g;
  let qm: RegExpExecArray | null = quoteRegex.exec(before);
  while (qm !== null) {
    const quoted = qm[1].trim();
    if (quoted.length >= 2 && !isPhrasePresentInAfter(quoted, after, compactAfter)) {
      pushItem('quote', '인용·표현 누락', `“${quoted}”`);
    }
    qm = quoteRegex.exec(before);
  }

  // 3) 숫자·막·층·열·시간·런타임 표현 누락 점검
  const numberRegex =
    /\b\d+(?:[:.,]\d+)?(?:막|장|층|열|번|석|구역|분|시간|회|년|월|일|원|명|%|차)\b|\d+(?:막|장|층|열|번|석|구역|분|시간|회|년|월|일|원|명|%|차)/g;
  let nm: RegExpExecArray | null = numberRegex.exec(before);
  while (nm !== null) {
    const token = nm[0].trim();
    if (!after.includes(token) && !compactAfter.includes(token)) {
      pushItem('number', '수치·시점 누락', token);
    }
    nm = numberRegex.exec(before);
  }

  // 4) 티켓 컨텍스트 키워드(출연진·공연장 등) 중 원본 메모에 언급되었다가 사라진 항목
  for (const rawKw of contextKeywords) {
    const kw = rawKw.normalize('NFC').trim();
    if (kw.length < 2) continue;
    if (before.includes(kw) && !after.includes(kw) && !compactAfter.includes(kw.replace(/\s+/g, ''))) {
      pushItem('keyword', '고유명사 누락', kw);
    }
  }

  // 5) 괄호 메모(...) 누락 점검 (단순 런타임/연도 표기 제외)
  const parenRegex = /\(([^()\n]{3,28})\)/g;
  let pm: RegExpExecArray | null = parenRegex.exec(before);
  while (pm !== null) {
    const inner = pm[1].trim();
    if (!/^\d+\s*(?:분|원|년)$/.test(inner)) {
      const tokens = extractCoreKoreanTokens(inner);
      if (tokens.length > 0) {
        const hit = tokens.filter((t) => after.includes(t)).length;
        if (hit / tokens.length < 0.4) {
          pushItem('keyword', '괄호 메모 누락', `(${inner})`);
        }
      }
    }
    pm = parenRegex.exec(before);
  }

  return items.slice(0, 8);
}

/**
 * 한국어 연극 메모/후기 전용 2단계 Diff 엔진 (문단·문장 정렬 + 단어·조사 미세 Diff + 누락 감지)
 */
export function computeTextDiff(
  beforeRaw: string,
  afterRaw: string,
  options: ComputeTextDiffOptions = {},
): TextDiffResult {
  const beforeNorm = normalizeDiffText(beforeRaw);
  const afterNorm = normalizeDiffText(afterRaw);

  let beforeBlocks = splitNonEmptyBlocks(beforeNorm);
  let afterBlocks = splitNonEmptyBlocks(afterNorm);

  // 한쪽은 통문단(줄바꿈 없이 여러 문장)이고 반대쪽은 여러 문단으로 나뉜 경우 문장 단위로 정렬해 대응 품질 향상
  if (beforeBlocks.length === 1 && afterBlocks.length >= 2) {
    beforeBlocks = splitIntoKoreanSentences(beforeBlocks[0]);
  } else if (afterBlocks.length === 1 && beforeBlocks.length >= 2) {
    afterBlocks = splitIntoKoreanSentences(afterBlocks[0]);
  }

  const aligned = alignParagraphBlocks(beforeBlocks, afterBlocks);

  const hunks: DiffHunk[] = aligned.map((pair, idx) => {
    const before = pair.beforeIdx !== null ? beforeBlocks[pair.beforeIdx] : '';
    const after = pair.afterIdx !== null ? afterBlocks[pair.afterIdx] : '';
    const beforeIndex = pair.beforeIdx !== null ? pair.beforeIdx + 1 : null;
    const afterIndex = pair.afterIdx !== null ? pair.afterIdx + 1 : null;

    let kind: DiffHunkKind;
    let segments: DiffSegment[];
    if (pair.beforeIdx !== null && pair.afterIdx !== null) {
      if (before === after) {
        kind = 'equal';
        segments = [{ op: 'equal', text: before }];
      } else {
        kind = 'modified';
        segments = diffInlineTokens(before, after);
      }
    } else if (pair.beforeIdx === null) {
      kind = 'added';
      segments = [{ op: 'insert', text: after }];
    } else {
      kind = 'removed';
      segments = [{ op: 'delete', text: before }];
    }

    return {
      id: `hunk-${idx + 1}`,
      kind,
      before,
      after,
      beforeIndex,
      afterIndex,
      segments,
    };
  });

  let equalChars = 0;
  let equalNonSpace = 0;
  let addedChars = 0;
  let removedChars = 0;
  let changedHunkCount = 0;

  for (const hunk of hunks) {
    if (hunk.kind !== 'equal') {
      changedHunkCount += 1;
    }
    for (const seg of hunk.segments) {
      if (seg.op === 'equal') {
        equalChars += countChars(seg.text);
        equalNonSpace += countNonSpaceChars(seg.text);
      } else if (seg.op === 'insert') {
        addedChars += countChars(seg.text);
      } else {
        removedChars += countChars(seg.text);
      }
    }
  }

  const beforeChars = countChars(beforeNorm);
  const afterChars = countChars(afterNorm);
  const beforeNonSpace = countNonSpaceChars(beforeNorm);
  const afterNonSpace = countNonSpaceChars(afterNorm);

  const retentionRate =
    beforeNonSpace === 0
      ? afterNonSpace === 0
        ? 100
        : 0
      : Math.min(100, Math.max(0, Math.round((equalNonSpace / beforeNonSpace) * 100)));

  const missingItems = detectMissingMemoDetails(
    beforeNorm,
    afterNorm,
    options.contextKeywords ?? [],
  );

  return {
    hunks,
    stats: {
      beforeChars,
      afterChars,
      equalChars,
      addedChars,
      removedChars,
      retentionRate,
      changedHunkCount,
      totalHunkCount: hunks.length,
    },
    missingItems,
    isIdentical: changedHunkCount === 0 && beforeNorm === afterNorm,
  };
}

/**
 * 문단(Hunk)별 채택('after') / 원문 유지('before') 선택을 반영해 최종 합본 텍스트를 생성한다.
 * '+' 부록 및 '#' 해시태그 줄은 빈 줄 없이('\n') 이어 붙이고, 일반 문단은 '\n\n'으로 구분한다.
 */
export function composeMergedTextFromHunks(
  hunks: DiffHunk[],
  decisions: Record<string, HunkDecision>,
): string {
  const chosenBlocks: string[] = [];
  for (const hunk of hunks) {
    const decision: HunkDecision = decisions[hunk.id] ?? 'after';
    if (hunk.kind === 'equal') {
      if (hunk.after.trim()) chosenBlocks.push(hunk.after.trim());
    } else if (decision === 'before') {
      if (hunk.before.trim()) chosenBlocks.push(hunk.before.trim());
    } else if (hunk.after.trim()) {
      chosenBlocks.push(hunk.after.trim());
    }
  }

  if (chosenBlocks.length === 0) return '';

  let result = chosenBlocks[0];
  for (let i = 1; i < chosenBlocks.length; i += 1) {
    const prev = chosenBlocks[i - 1];
    const cur = chosenBlocks[i];
    const isPrevPostscript = prev.startsWith('+');
    const isCurPostscript = cur.startsWith('+');
    const isCurHashtag = cur.startsWith('#');
    const separator = (isPrevPostscript && isCurPostscript) || isCurHashtag ? '\n' : '\n\n';
    result += separator + cur;
  }
  return result;
}

/**
 * 구조화된 후기(또는 AI 패치)의 본문 영역만 인스타 순서대로 직렬화한다.
 * (자유 메모 rawMemo와 비교할 때 헤더·해시태그 노이즈 없이 본문 변화에 집중하기 위함)
 */
export function buildComparableReviewBody(
  source:
    | Pick<TheaterReview, 'oneLiner' | 'critique' | 'recommendation' | 'postscripts'>
    | Partial<ComposeDraftPayload>,
): string {
  const blocks: string[] = [];
  const push = (val?: string) => {
    const t = val ? normalizeDiffText(val) : '';
    if (t) blocks.push(t);
  };

  push(source.oneLiner);

  if ('critique' in source && source.critique) {
    push(source.critique.directionAndScript);
    push(source.critique.acting);
    push(source.critique.stagecraft);
  } else {
    const draftSource = source as Partial<ComposeDraftPayload>;
    push(draftSource.directionAndScript);
    push(draftSource.acting);
    push(draftSource.stagecraft);
  }

  push(source.recommendation);

  const postscripts = (source.postscripts ?? [])
    .map((p) => normalizeDiffText(p).replace(/^\s*\++\s*/, '').trim())
    .filter(Boolean)
    .map((p) => `+ ${p}`);
  if (postscripts.length > 0) {
    blocks.push(postscripts.join('\n'));
  }

  return blocks.join('\n\n');
}
