import type { ComposeDraftPayload } from '@/services/storage/localCache';
import type { RecommendationStatus } from '@/types/schema';
import { FORBIDDEN_RATING_KEYS, isValidCalendarDate, normalizeMultilineText } from '@/types/validation';

export type SmartPasteMode = 'json' | 'labeled' | 'instagram_text';

export interface ParsedReviewImportResult {
  mode: SmartPasteMode;
  patch: Partial<ComposeDraftPayload>;
  filledFields: string[];
  warnings: string[];
}

export const SINGLE_REVIEW_AI_PROMPT = `당신은 연극 관극 후기 아카이브(Dress Circle)의 편집 도우미입니다.
아래 내가 순서 없이 적은 관극 메모/감상을 읽고, 내 어조와 괄호 메모는 살리되 문장을 매끄럽게 다듬어 아래 JSON 객체 1개로만 응답하세요.

[절대 준수 규칙]
1. 출력은 오직 유효한 단일 JSON 객체(\`{...}\`)만 작성하세요.
2. 별점·점수(\`rating\`, \`score\`, \`stars\` 등) 필드는 절대 만들지 마세요.
3. 문자열 내부의 큰따옴표(")는 반드시 \\" 로 이스케이프하세요.
4. 메모에 없는 사실(시간·런타임·공연장·인물)을 지어내지 말고, 비어 있는 항목은 "" 또는 []로 두세요.

[출력 JSON 스키마]
{
  "title": "연극 제목",
  "watchedDate": "YYYY-MM-DD",
  "personalCode": "관람코드 문자열 (없으면 \\"\\")",
  "showTime": "HH:MM (없으면 \\"\\")",
  "runtimeMin": null,
  "venue": "최대한 디테일한 공연장/홀명",
  "selectionReason": "배우, 연출, 극단 등 공연 선택 이유",
  "oneLiner": "도입부 한줄평 (선택, 없으면 \\"\\")",
  "critique": {
    "directionAndScript": "연출, 희곡, 서사, 구성, 템포 등 연극 전반 비평",
    "acting": "배우와 연기에 관한 비평",
    "stagecraft": "무대, 조명, 분장, 의상, 소품, 음향 등 무대 요소 비평"
  },
  "recommendation": "추천 여부 및 추천 대상 (항상 부록보다 먼저 배치, 없으면 \\"\\")",
  "recommendationStatus": "recommended | mixed | not_recommended | unspecified",
  "postscripts": ["'+' 기호 없이 순수 텍스트 부록 문장들"],
  "hashtags": ["'#' 기호 없이 태그 단어들 (예: 작품명, 극장명)"],
  "hideHashtagsOnCopy": false,
  "internalThemes": ["맥락 검색용 한국어 핵심 테마 3~5개"]
}

[내 관극 메모]
(여기에 순서 없이 적은 메모를 붙여넣으세요)`;

const VALID_REC_STATUSES = new Set<RecommendationStatus>([
  'recommended',
  'mixed',
  'not_recommended',
  'unspecified',
]);

const FIELD_LABELS: Record<keyof ComposeDraftPayload, string> = {
  title: '연극 제목',
  watchedDate: '관람일',
  dateUncertain: '관람일 미확정',
  performancePeriod: '공연기간 참고',
  dateHint: '날짜 추적 힌트',
  personalCode: '개인코드',
  showTime: '시작시간',
  runtimeMin: '런타임',
  venue: '공연장명',
  selectionReason: '선택 이유',
  oneLiner: '한줄평',
  directionAndScript: '연출·희곡',
  acting: '배우·연기',
  stagecraft: '무대·조명·음향',
  recommendation: '추천 여부',
  recommendationStatus: '추천 상태',
  postscripts: '부록(+)',
  hashtags: '해시태그',
  hideHashtagsOnCopy: '해시태그 생략',
  internalThemes: '내부 테마',
  photoFileIds: '사진',
  ticket: '티켓 정보',
  rawMemo: '자유 메모',
};

function repairUnescapedInnerQuotes(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const m = /^(\s*"[^"]+"\s*:\s*")(.*)(",?\s*)$/.exec(line);
      if (!m) return line;
      const [, prefix, val, suffix] = m;
      if (!/(?<!\\)"/.test(val)) return line;
      return prefix + val.replace(/(?<!\\)"/g, '\\"') + suffix;
    })
    .join('\n');
}

function tryExtractJsonObject(raw: string): Record<string, unknown> | null {
  let cleaned = raw.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  if (fence) {
    cleaned = fence[1].trim();
  }
  if (!cleaned.includes('{')) return null;

  const parseCandidate = (candidate: string): unknown => {
    try {
      return JSON.parse(candidate);
    } catch {
      const first = candidate.indexOf('{');
      const last = candidate.lastIndexOf('}');
      if (first !== -1 && last > first) {
        return JSON.parse(candidate.slice(first, last + 1));
      }
      throw new Error('not json');
    }
  };

  let parsed: unknown = null;
  try {
    parsed = parseCandidate(cleaned);
  } catch {
    try {
      parsed = parseCandidate(repairUnescapedInnerQuotes(cleaned));
    } catch {
      return null;
    }
  }

  if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && typeof parsed[0] === 'object') {
    return parsed[0] as Record<string, unknown>;
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return null;
}

function cleanStringArray(raw: unknown, stripPrefix?: RegExp): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => normalizeMultilineText(String(item ?? '')))
      .map((s) => (stripPrefix ? s.replace(stripPrefix, '') : s).trim())
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    return normalizeMultilineText(raw)
      .split(/[\n,]+/)
      .map((s) => (stripPrefix ? s.replace(stripPrefix, '') : s).trim())
      .filter(Boolean);
  }
  return [];
}

function collectFilledLabels(patch: Partial<ComposeDraftPayload>): string[] {
  const labels: string[] = [];
  for (const [key, value] of Object.entries(patch) as Array<
    [keyof ComposeDraftPayload, ComposeDraftPayload[keyof ComposeDraftPayload]]
  >) {
    if (value === undefined) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === 'boolean' && value === false) continue;
    labels.push(FIELD_LABELS[key] ?? key);
  }
  return labels;
}

function parseJsonObjectToPatch(
  obj: Record<string, unknown>,
  warnings: string[],
): Partial<ComposeDraftPayload> {
  for (const forbidden of FORBIDDEN_RATING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(obj, forbidden)) {
      warnings.push(`도메인 원칙에 따라 금지된 별점/점수 필드('${forbidden}')는 제외했습니다.`);
    }
  }

  const patch: Partial<ComposeDraftPayload> = {};
  const str = (key: string): string | undefined => {
    const v = obj[key];
    return typeof v === 'string' ? normalizeMultilineText(v).trim() : undefined;
  };

  const title = str('title');
  if (title) patch.title = title;

  const dateRaw = str('watchedDate');
  if (dateRaw) {
    const normalizedDate = /^20\d{6}$/.test(dateRaw)
      ? `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}`
      : dateRaw;
    if (isValidCalendarDate(normalizedDate)) {
      patch.watchedDate = normalizedDate;
    } else {
      warnings.push(`관람일('${dateRaw}') 형식이 올바르지 않아 기존 값을 유지합니다.`);
    }
  }

  if (typeof obj.dateUncertain === 'boolean') {
    patch.dateUncertain = obj.dateUncertain;
  }
  const performancePeriod = str('performancePeriod');
  if (performancePeriod !== undefined) {
    patch.performancePeriod = performancePeriod;
  }
  const dateHint = str('dateHint');
  if (dateHint !== undefined) {
    patch.dateHint = dateHint;
  }

  if (typeof obj.personalCode === 'string' || typeof obj.personalCode === 'number') {
    patch.personalCode = String(obj.personalCode).normalize('NFC');
  }
  const showTime = str('showTime');
  if (showTime !== undefined) patch.showTime = showTime;

  if (typeof obj.runtimeMin === 'number' && Number.isFinite(obj.runtimeMin) && obj.runtimeMin > 0) {
    patch.runtimeMin = String(Math.round(obj.runtimeMin));
  } else if (typeof obj.runtimeMin === 'string' && /^\d+$/.test(obj.runtimeMin.trim())) {
    patch.runtimeMin = obj.runtimeMin.trim();
  }

  const venue = str('venue');
  if (venue) patch.venue = venue;

  const selectionReason = str('selectionReason');
  if (selectionReason !== undefined) patch.selectionReason = selectionReason;

  const oneLiner = str('oneLiner');
  if (oneLiner !== undefined) patch.oneLiner = oneLiner;

  const critObj =
    obj.critique && typeof obj.critique === 'object' && !Array.isArray(obj.critique)
      ? (obj.critique as Record<string, unknown>)
      : obj;

  const dir =
    typeof critObj.directionAndScript === 'string'
      ? normalizeMultilineText(critObj.directionAndScript).trim()
      : undefined;
  const act =
    typeof critObj.acting === 'string' ? normalizeMultilineText(critObj.acting).trim() : undefined;
  const stage =
    typeof critObj.stagecraft === 'string'
      ? normalizeMultilineText(critObj.stagecraft).trim()
      : undefined;

  if (dir !== undefined) patch.directionAndScript = dir;
  if (act !== undefined) patch.acting = act;
  if (stage !== undefined) patch.stagecraft = stage;

  const recommendation = str('recommendation');
  if (recommendation !== undefined) patch.recommendation = recommendation;

  const recStatus = str('recommendationStatus') as RecommendationStatus | undefined;
  if (recStatus && VALID_REC_STATUSES.has(recStatus)) {
    patch.recommendationStatus = recStatus;
  }

  if (obj.postscripts !== undefined) {
    patch.postscripts = cleanStringArray(obj.postscripts, /^\s*\++\s*/);
  }
  if (obj.hashtags !== undefined) {
    const rawTags = Array.isArray(obj.hashtags)
      ? obj.hashtags.map((t) => String(t ?? ''))
      : String(obj.hashtags ?? '').split(/[\s,]+/);
    patch.hashtags = Array.from(
      new Set(rawTags.map((t) => t.replace(/^#+/, '').trim()).filter(Boolean)),
    );
  }
  if (typeof obj.hideHashtagsOnCopy === 'boolean') {
    patch.hideHashtagsOnCopy = obj.hideHashtagsOnCopy;
  }
  if (obj.internalThemes !== undefined) {
    patch.internalThemes = Array.from(new Set(cleanStringArray(obj.internalThemes)));
  }

  return patch;
}

const LABELED_SECTION_MAP: Array<{ re: RegExp; field: keyof ComposeDraftPayload }> = [
  { re: /^(?:\[?\s*(?:1\.?\s*)?(?:연극\s*)?제목\s*\]?)\s*[:：]?\s*(.*)$/i, field: 'title' },
  { re: /^(?:\[?\s*(?:2\.?\s*)?관람일\s*\]?)\s*[:：]?\s*(.*)$/i, field: 'watchedDate' },
  { re: /^(?:\[?\s*개인코드\s*\]?)\s*[:：]?\s*(.*)$/i, field: 'personalCode' },
  { re: /^(?:\[?\s*(?:공연\s*)?시작시간\s*\]?)\s*[:：]?\s*(.*)$/i, field: 'showTime' },
  { re: /^(?:\[?\s*런타임\s*\]?)\s*[:：]?\s*(.*)$/i, field: 'runtimeMin' },
  { re: /^(?:\[?\s*(?:3\.?\s*)?공연장명?\s*\]?)\s*[:：]?\s*(.*)$/i, field: 'venue' },
  {
    re: /^(?:\[?\s*(?:4\.?\s*)?(?:공연\s*)?선택\s*이유\s*\]?)\s*[:：]?\s*(.*)$/i,
    field: 'selectionReason',
  },
  { re: /^(?:\[?\s*(?:5\.?\s*)?한줄평\s*\]?)\s*[:：]?\s*(.*)$/i, field: 'oneLiner' },
  {
    re: /^(?:\[?\s*(?:6-?1\.?\s*)?연출(?:\s*[·•,/]\s*희곡(?:\s*전반)?)?\s*\]?)\s*[:：]?\s*(.*)$/i,
    field: 'directionAndScript',
  },
  {
    re: /^(?:\[?\s*(?:6-?2\.?\s*)?배우(?:\s*[·•,/]\s*연기)?\s*\]?)\s*[:：]?\s*(.*)$/i,
    field: 'acting',
  },
  {
    re: /^(?:\[?\s*(?:6-?3\.?\s*)?무대(?:\s*[·•,/]\s*조명[^\]\n:]*)?\s*\]?)\s*[:：]?\s*(.*)$/i,
    field: 'stagecraft',
  },
  {
    re: /^(?:\[?\s*(?:7\.?\s*)?추천(?:\s*여부(?:\s*[&및]\s*대상)?)?\s*\]?)\s*[:：]?\s*(.*)$/i,
    field: 'recommendation',
  },
  { re: /^(?:\[?\s*(?:8\.?\s*)?부록\s*\]?)\s*[:：]?\s*(.*)$/i, field: 'postscripts' },
  { re: /^(?:\[?\s*(?:9\.?\s*)?해시태그\s*\]?)\s*[:：]?\s*(.*)$/i, field: 'hashtags' },
  {
    re: /^(?:\[?\s*(?:내부\s*)?테마\s*\]?)\s*[:：]?\s*(.*)$/i,
    field: 'internalThemes',
  },
];

function tryParseLabeledText(
  normalized: string,
  warnings: string[],
): Partial<ComposeDraftPayload> | null {
  const lines = normalized.split('\n');
  const buckets = new Map<keyof ComposeDraftPayload, string[]>();
  let currentField: keyof ComposeDraftPayload | null = null;
  let matchedHeadingCount = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    // '[제목] 내용' 또는 '제목: 내용' 형태만 라벨로 인식 (일반 본문 문장은 제외)
    const isExplicitBracketOrColon = /^\[[^\]]+\]/.test(trimmed) || /^[^:\n]{2,16}\s*[:：]/.test(trimmed);
    let matchedHeading = false;

    if (isExplicitBracketOrColon) {
      for (const spec of LABELED_SECTION_MAP) {
        const m = spec.re.exec(trimmed);
        if (m) {
          matchedHeading = true;
          matchedHeadingCount += 1;
          currentField = spec.field;
          const inlineVal = m[1]?.trim() ?? '';
          const arr = buckets.get(currentField) ?? [];
          if (inlineVal) arr.push(inlineVal);
          buckets.set(currentField, arr);
          break;
        }
      }
    }

    if (!matchedHeading && currentField) {
      const arr = buckets.get(currentField) ?? [];
      arr.push(line);
      buckets.set(currentField, arr);
    }
  }

  if (matchedHeadingCount < 2) return null;

  const patch: Partial<ComposeDraftPayload> = {};
  for (const [field, rawLines] of buckets.entries()) {
    const joined = rawLines.join('\n').trim();
    if (!joined) continue;
    if (field === 'postscripts') {
      patch.postscripts = joined
        .split('\n')
        .map((s) => s.replace(/^\s*\++\s*/, '').trim())
        .filter(Boolean);
    } else if (field === 'hashtags') {
      patch.hashtags = Array.from(
        new Set(
          joined
            .split(/[\s,]+/)
            .map((t) => t.replace(/^#+/, '').trim())
            .filter(Boolean),
        ),
      );
    } else if (field === 'internalThemes') {
      patch.internalThemes = Array.from(
        new Set(
          joined
            .split(/[\n,]+/)
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      );
    } else if (field === 'runtimeMin') {
      const numMatch = /\d+/.exec(joined);
      if (numMatch) patch.runtimeMin = numMatch[0];
    } else if (field === 'watchedDate') {
      const compact = joined.replace(/\D/g, '');
      const iso = /^20\d{6}$/.test(compact)
        ? `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`
        : joined;
      if (isValidCalendarDate(iso)) {
        patch.watchedDate = iso;
      } else {
        warnings.push(`관람일('${joined}') 형식을 해석하지 못했습니다.`);
      }
    } else {
      (patch as Record<string, unknown>)[field] = joined;
    }
  }

  return patch;
}

const SCHEDULE_LINE_RE =
  /^(20\d{2})(\d{2})(\d{2})(?:-([^\s]+))?(?:\s+(\d{1,2}:\d{2}(?:\s*[,/~·]\s*\d{1,2}:\d{2})*))?(?:\s*\((\d{1,4})\s*분?\))?\s*$/;

const ISO_SCHEDULE_LINE_RE =
  /^(20\d{2})-(\d{2})-(\d{2})(?:\s+\(([^)]+)\)|\s*-([^\s]+))?(?:\s+(\d{1,2}:\d{2}(?:\s*[,/~·]\s*\d{1,2}:\d{2})*))?(?:\s*\((\d{1,4})\s*분?\))?\s*$/;

function parseScheduleHeaderLine(line: string): {
  watchedDate: string;
  personalCode: string;
  showTime: string;
  runtimeMin: string;
} | null {
  const trimmed = line.trim();
  const m1 = SCHEDULE_LINE_RE.exec(trimmed);
  if (m1) {
    const [, y, mo, d, code, showTime, runtimeRaw] = m1;
    const dateStr = `${y}-${mo}-${d}`;
    if (!isValidCalendarDate(dateStr)) return null;
    return {
      watchedDate: dateStr,
      personalCode: code ?? '',
      showTime: showTime?.trim() ?? '',
      runtimeMin: runtimeRaw ?? '',
    };
  }
  const m2 = ISO_SCHEDULE_LINE_RE.exec(trimmed);
  if (m2) {
    const [, y, mo, d, parenCode, dashCode, showTime, runtimeRaw] = m2;
    const dateStr = `${y}-${mo}-${d}`;
    if (!isValidCalendarDate(dateStr)) return null;
    return {
      watchedDate: dateStr,
      personalCode: parenCode ?? dashCode ?? '',
      showTime: showTime?.trim() ?? '',
      runtimeMin: runtimeRaw ?? '',
    };
  }
  return null;
}

function isHashtagOnlyLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith('#')) return false;
  const tokens = trimmed.split(/\s+/);
  return tokens.length > 0 && tokens.every((tok) => tok.startsWith('#') && tok.length > 1);
}

function classifyParagraphAxis(paragraph: string): 'acting' | 'stagecraft' | 'recommendation' | 'directionAndScript' {
  const actingHits = (
    paragraph.match(/배우|연기|발성|대사\s*전달|호흡|표정|앙상블|캐스트|독백|딕션|목소리/g) ?? []
  ).length;
  const stageHits = (
    paragraph.match(/무대|조명|음향|사운드|음악|소품|의상|분장|객석|시야|동선|전환|암전|세트|영상/g) ?? []
  ).length;
  const recHits = (
    paragraph.match(/추천|권한다|권하고|호불호|비추천|아쉬웠|아쉽다|보길|관객에게|총평|취향/g) ?? []
  ).length;

  // 순수 문장 길이가 짧고 추천/총평 키워드가 명확할 때 우선 분류
  if (recHits >= 1 && paragraph.length <= 180 && actingHits === 0 && stageHits === 0) {
    return 'recommendation';
  }
  if (actingHits > stageHits && actingHits >= 1) {
    return 'acting';
  }
  if (stageHits > actingHits && stageHits >= 1) {
    return 'stagecraft';
  }
  if (recHits >= 2) {
    return 'recommendation';
  }
  return 'directionAndScript';
}

function parsePlainInstagramText(
  normalized: string,
  warnings: string[],
): Partial<ComposeDraftPayload> {
  const lines = normalized.split('\n');
  const patch: Partial<ComposeDraftPayload> = {};

  // 1) 상단 5줄 이내에서 관람일 헤더 줄 탐색
  let schedIdx = -1;
  let sched: ReturnType<typeof parseScheduleHeaderLine> = null;
  for (let i = 0; i < Math.min(5, lines.length); i += 1) {
    const parsed = parseScheduleHeaderLine(lines[i]);
    if (parsed) {
      schedIdx = i;
      sched = parsed;
      break;
    }
  }

  let cursor = 0;
  if (sched && schedIdx >= 1) {
    patch.title = lines
      .slice(0, schedIdx)
      .map((l) => l.trim())
      .filter(Boolean)
      .join(' ');
    patch.watchedDate = sched.watchedDate;
    patch.personalCode = sched.personalCode;
    if (sched.showTime) patch.showTime = sched.showTime;
    if (sched.runtimeMin) patch.runtimeMin = sched.runtimeMin;
    cursor = schedIdx + 1;

    if (cursor < lines.length && lines[cursor].trim() && !isHashtagOnlyLine(lines[cursor])) {
      const candVenue = lines[cursor].trim();
      if (candVenue.length <= 60 && !/(?:다\.|요\.|했다|였다|이었다)\s*$/.test(candVenue)) {
        patch.venue = candVenue;
        cursor += 1;
      }
    }

    if (cursor < lines.length && lines[cursor].trim() && !isHashtagOnlyLine(lines[cursor])) {
      const candReason = lines[cursor].trim();
      const looksLikeSentence =
        /(?:다\.|요\.|했다|였다|이었다|같다|싶다)\s*$/.test(candReason) && candReason.length > 35;
      if (!candReason.startsWith('+') && candReason.length <= 100 && !looksLikeSentence) {
        patch.selectionReason = candReason;
        cursor += 1;
      }
    }
  } else {
    warnings.push(
      '상단 날짜 헤더(YYYYMMDD-코드 HH:MM)를 찾지 못해 본문 위주로 분류했습니다. 제목·공연장을 확인해 주세요.',
    );
  }

  // 2) 하단 해시태그 & '+' 부록 분리
  const restLines = lines.slice(cursor);
  while (restLines.length > 0 && !restLines[0].trim()) restLines.shift();
  while (restLines.length > 0 && !restLines[restLines.length - 1].trim()) restLines.pop();

  const hashtags: string[] = [];
  while (restLines.length > 0 && isHashtagOnlyLine(restLines[restLines.length - 1])) {
    const tagLine = restLines.pop()!;
    const extracted = tagLine
      .trim()
      .split(/\s+/)
      .filter((t) => t.startsWith('#'))
      .map((t) => t.replace(/^#+/, '').trim())
      .filter(Boolean);
    hashtags.unshift(...extracted);
    while (restLines.length > 0 && !restLines[restLines.length - 1].trim()) restLines.pop();
  }
  if (hashtags.length > 0) {
    patch.hashtags = Array.from(new Set(hashtags));
  }

  const postscripts: string[] = [];
  const bodyLines: string[] = [];
  for (const ln of restLines) {
    const trimmed = ln.trim();
    if (/^\+\s*\S/.test(trimmed)) {
      const cleanedPs = trimmed.replace(/^\++\s*/, '').trim();
      if (cleanedPs) postscripts.push(cleanedPs);
    } else {
      bodyLines.push(ln);
    }
  }
  if (postscripts.length > 0) {
    patch.postscripts = postscripts;
  }

  // 3) 본문 문단들을 5·6·7 단으로 무손실 배분
  const bodyText = bodyLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const paragraphs = bodyText
    ? bodyText
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean)
    : [];

  if (paragraphs.length > 0) {
    const remaining = [...paragraphs];

    // 짧은 도입부(<= 75자, 문단이 3개 이상일 때)는 한줄평으로 분리
    if (
      remaining.length >= 3 &&
      remaining[0].length <= 75 &&
      !remaining[0].includes('\n')
    ) {
      patch.oneLiner = remaining.shift()!;
    }

    const dirChunks: string[] = [];
    const actChunks: string[] = [];
    const stageChunks: string[] = [];
    const recChunks: string[] = [];

    remaining.forEach((p, idx) => {
      const axis = classifyParagraphAxis(p);
      if (axis === 'recommendation' && idx >= remaining.length - 1) {
        recChunks.push(p);
      } else if (axis === 'acting') {
        actChunks.push(p);
      } else if (axis === 'stagecraft') {
        stageChunks.push(p);
      } else {
        dirChunks.push(p);
      }
    });

    if (dirChunks.length > 0) patch.directionAndScript = dirChunks.join('\n\n');
    if (actChunks.length > 0) patch.acting = actChunks.join('\n\n');
    if (stageChunks.length > 0) patch.stagecraft = stageChunks.join('\n\n');
    if (recChunks.length > 0) patch.recommendation = recChunks.join('\n\n');
  }

  return patch;
}

/**
 * 붙여넣은 텍스트(AI JSON 응답 / 라벨 형식 / 일반 인스타 9단 텍스트)를 자동 판별해
 * ComposeDraftPayload 패치로 변환한다.
 */
export function parsePastedReviewText(rawText: string): ParsedReviewImportResult {
  const normalized = normalizeMultilineText(rawText).trim();
  const warnings: string[] = [];

  if (!normalized) {
    return {
      mode: 'instagram_text',
      patch: {},
      filledFields: [],
      warnings: ['붙여넣을 텍스트를 입력해 주세요.'],
    };
  }

  const jsonObj = tryExtractJsonObject(normalized);
  if (jsonObj) {
    const patch = parseJsonObjectToPatch(jsonObj, warnings);
    return {
      mode: 'json',
      patch,
      filledFields: collectFilledLabels(patch),
      warnings,
    };
  }

  const labeledPatch = tryParseLabeledText(normalized, warnings);
  if (labeledPatch) {
    return {
      mode: 'labeled',
      patch: labeledPatch,
      filledFields: collectFilledLabels(labeledPatch),
      warnings,
    };
  }

  const igPatch = parsePlainInstagramText(normalized, warnings);
  return {
    mode: 'instagram_text',
    patch: igPatch,
    filledFields: collectFilledLabels(igPatch),
    warnings,
  };
}
