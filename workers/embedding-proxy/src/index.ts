/**
 * JH Dress Circle — Stateless Cloudflare Worker Proxy
 *
 * 1. Workers AI 임베딩 프록시 (`POST /embed` -> `@cf/baai/bge-m3`)
 * 2. Gemini Vision 티켓 OCR (`POST /ticket-ocr` -> Interactions API, `store: false`)
 * 3. Gemini 완성 후기 원문보존 정밀 분해 (`POST /ai/parse-review`, `store: false`)
 * 4. Gemini 커스텀 스킬 실행 (`POST /ai/run-skill`, `store: false`)
 *
 * 원칙:
 * - 개인 관극 기록·티켓 이미지·검색 질의를 절대 저장하거나 로그에 남기지 않는다 (Zero-Storage).
 * - 모든 Gemini Interactions 호출에 `store: false`를 강제한다.
 * - 별점/점수 필드 및 티켓 개인정보(PII) 추출을 프롬프트와 서버 Sanitizer 양쪽에서 차단한다.
 */

import { GoogleGenAI } from '@google/genai';

export interface Env {
  AI: {
    run: (
      model: string,
      input: { text: string[] },
    ) => Promise<{ shape?: number[]; data?: number[][] }>;
  };
  ALLOWED_ORIGINS?: string;
  APP_CLIENT_KEY?: string;
  MAX_BATCH_SIZE?: string;
  MAX_TEXT_CHARS?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_LITE_MODEL?: string;
}

export const EMBED_MODEL_ID = '@cf/baai/bge-m3';
export const DEFAULT_GEMINI_MODEL = 'gemini-helium';
export const LITE_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const DEFAULT_MAX_BATCH = 20;
const DEFAULT_MAX_CHARS = 8000;
const MAX_TICKET_IMAGE_BYTES = 2_500_000; // 2.5MB
const ALLOWED_IMAGE_MIMES = new Set(['image/webp', 'image/jpeg', 'image/png']);
const PREMIUM_MODEL_BLOCK_RE = /(?:carbon|neon)/i;

const FORBIDDEN_RATING_KEYS = new Set(['rating', 'score', 'stars', 'starRating', 'grade']);
const FORBIDDEN_PII_KEYS = new Set([
  'buyerName',
  'buyer',
  'name',
  'phone',
  'phoneNumber',
  'tel',
  'birthDate',
  'bookingNumber',
  'reservationNumber',
  'orderNumber',
  'ticketNumber',
  'serialNumber',
  'barcode',
  'qr',
  'qrCode',
  'cardNumber',
  'cardCompany',
  'approvalNumber',
  'bookingFee',
]);

const VALID_REC_STATUSES = new Set(['recommended', 'mixed', 'not_recommended', 'unspecified']);

export interface SanitizedTicketOcrResult {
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

export interface SanitizedAiReviewPatch {
  title?: string;
  watchedDate?: string;
  personalCode?: string;
  showTime?: string;
  runtimeMin?: string;
  venue?: string;
  selectionReason?: string;
  oneLiner?: string;
  directionAndScript?: string;
  acting?: string;
  stagecraft?: string;
  recommendation?: string;
  recommendationStatus?: 'recommended' | 'mixed' | 'not_recommended' | 'unspecified';
  postscripts?: string[];
  hashtags?: string[];
  hideHashtagsOnCopy?: boolean;
  internalThemes?: string[];
}

export function isPlaceholderGeminiApiKey(raw?: string | null): boolean {
  const key = (raw ?? '').trim();
  if (!key || key.length < 16) return true;
  if (/\s/.test(key)) return true;
  const lower = key.toLowerCase();
  if (
    lower.includes('your_') ||
    lower.includes('placeholder') ||
    lower.includes('example') ||
    lower === 'skip' ||
    lower === 'none' ||
    /^0+$/.test(key)
  ) {
    return true;
  }
  return false;
}

export function resolveGeminiModel(
  env: Pick<Env, 'GEMINI_MODEL' | 'GEMINI_LITE_MODEL'>,
  tier: 'precise' | 'lite',
): string {
  const configuredDefault = (env.GEMINI_MODEL ?? '').trim();
  const configuredLite = (env.GEMINI_LITE_MODEL ?? '').trim();
  const safeDefault =
    configuredDefault && !PREMIUM_MODEL_BLOCK_RE.test(configuredDefault)
      ? configuredDefault
      : DEFAULT_GEMINI_MODEL;
  const safeLite =
    configuredLite && !PREMIUM_MODEL_BLOCK_RE.test(configuredLite)
      ? configuredLite
      : LITE_GEMINI_MODEL;
  return tier === 'lite' ? safeLite : safeDefault;
}

function parseAllowedOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '').toLowerCase();
}

function isOriginAllowed(origin: string | null, allowedList: string[]): boolean {
  if (!origin) return true;
  if (allowedList.length === 0) return false;
  const normOrigin = normalizeOrigin(origin);
  for (const rawAllowed of allowedList) {
    const allowed = normalizeOrigin(rawAllowed);
    if (allowed === '*') return true;
    if (allowed === normOrigin) return true;
    if (allowed.endsWith(':*')) {
      const prefix = allowed.slice(0, -1);
      if (normOrigin.startsWith(prefix)) return true;
    }
  }
  return false;
}

function buildCorsHeaders(origin: string | null, allowed: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-App-Client-Key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && allowed) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': 'no-store',
      ...corsHeaders,
    },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function estimateBase64Bytes(base64: string): number {
  const len = base64.length;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((len * 3) / 4) - padding;
}

function isValidCalendarDate(dateStr: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1950 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function cleanOptionalString(val: unknown, maxLen: number): string | null {
  if (typeof val !== 'string') return null;
  const normalized = val.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return null;
  return normalized.length > maxLen ? normalized.slice(0, maxLen) : normalized;
}

function cleanOptionalMultiline(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const normalized = val.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return undefined;
  return normalized.length > maxLen ? normalized.slice(0, maxLen) : normalized;
}

function normalizeShowTime(val: unknown): string | null {
  const raw = cleanOptionalString(val, 60);
  if (!raw) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (m) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
  }
  return raw;
}

function dedupeStrings(items: unknown, maxCount: number, maxLen: number, stripPrefix?: RegExp): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    let cleaned = item.normalize('NFC').replace(/\r\n?/g, '\n').trim();
    if (stripPrefix) cleaned = cleaned.replace(stripPrefix, '').trim();
    if (!cleaned) continue;
    if (cleaned.length > maxLen) cleaned = cleaned.slice(0, maxLen);
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxCount) break;
  }
  return out;
}

function stripForbiddenKeys(obj: unknown): Record<string, unknown> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (FORBIDDEN_RATING_KEYS.has(k) || FORBIDDEN_PII_KEYS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

export function sanitizeTicketOcrResult(raw: unknown): SanitizedTicketOcrResult {
  const root = stripForbiddenKeys(raw);
  const rawTicket = stripForbiddenKeys(root.ticket);

  const title = cleanOptionalString(root.title, 200);
  const rawDate = cleanOptionalString(root.watchedDate, 20);
  const watchedDate = rawDate && isValidCalendarDate(rawDate) ? rawDate : null;
  const showTime = normalizeShowTime(root.showTime);
  const venue = cleanOptionalString(root.venue, 200);

  let runtimeMin: number | null = null;
  if (typeof root.runtimeMin === 'number' && Number.isFinite(root.runtimeMin)) {
    const rounded = Math.round(root.runtimeMin);
    if (rounded >= 1 && rounded <= 1440) runtimeMin = rounded;
  }

  let price: number | null = null;
  if (typeof rawTicket.price === 'number' && Number.isFinite(rawTicket.price)) {
    const rounded = Math.round(rawTicket.price);
    if (rounded >= 0 && rounded <= 10_000_000) price = rounded;
  }

  const uncertainFields = dedupeStrings(root.uncertainFields, 20, 60);
  if (rawDate && !watchedDate && !uncertainFields.includes('watchedDate')) {
    uncertainFields.push('watchedDate');
  }
  if (!title && !uncertainFields.includes('title')) uncertainFields.push('title');
  if (!venue && !uncertainFields.includes('venue')) uncertainFields.push('venue');

  const needsCheck =
    Boolean(root.needsCheck) ||
    !title ||
    !watchedDate ||
    !venue ||
    uncertainFields.length > 0;

  return {
    title,
    watchedDate,
    showTime,
    venue,
    runtimeMin,
    ticket: {
      seat: cleanOptionalString(rawTicket.seat, 120),
      seatGrade: cleanOptionalString(rawTicket.seatGrade, 60),
      price,
      discountType: cleanOptionalString(rawTicket.discountType, 100),
      bookingChannel: cleanOptionalString(rawTicket.bookingChannel, 80),
      cast: dedupeStrings(rawTicket.cast, 40, 80),
      production: cleanOptionalString(rawTicket.production, 120),
    },
    needsCheck,
    uncertainFields,
    ocrNote: cleanOptionalString(root.ocrNote, 500) ?? '',
  };
}

export function sanitizeAiReviewPatch(raw: unknown): SanitizedAiReviewPatch {
  const root = stripForbiddenKeys(raw);
  const rawCritique = stripForbiddenKeys(root.critique);

  const patch: SanitizedAiReviewPatch = {};

  const title = cleanOptionalString(root.title, 200);
  if (title) patch.title = title;

  const rawDate = cleanOptionalString(root.watchedDate, 20);
  if (rawDate && isValidCalendarDate(rawDate)) patch.watchedDate = rawDate;

  if (typeof root.personalCode === 'string') {
    const code = root.personalCode.normalize('NFC').replace(/[\r\n]/g, '');
    if (code && code.length <= 40) patch.personalCode = code;
  }

  const showTime = normalizeShowTime(root.showTime);
  if (showTime) patch.showTime = showTime;

  if (typeof root.runtimeMin === 'number' && Number.isFinite(root.runtimeMin)) {
    const r = Math.round(root.runtimeMin);
    if (r >= 1 && r <= 1440) patch.runtimeMin = String(r);
  } else if (typeof root.runtimeMin === 'string' && /^\d{1,4}$/.test(root.runtimeMin.trim())) {
    const r = Number(root.runtimeMin.trim());
    if (r >= 1 && r <= 1440) patch.runtimeMin = String(r);
  }

  const venue = cleanOptionalString(root.venue, 200);
  if (venue) patch.venue = venue;

  const selectionReason = cleanOptionalMultiline(root.selectionReason, 500);
  if (selectionReason) patch.selectionReason = selectionReason;

  const oneLiner = cleanOptionalMultiline(root.oneLiner, 600);
  if (oneLiner) patch.oneLiner = oneLiner;

  const dir = cleanOptionalMultiline(
    rawCritique.directionAndScript ?? root.directionAndScript,
    12000,
  );
  if (dir) patch.directionAndScript = dir;

  const acting = cleanOptionalMultiline(rawCritique.acting ?? root.acting, 12000);
  if (acting) patch.acting = acting;

  const stagecraft = cleanOptionalMultiline(rawCritique.stagecraft ?? root.stagecraft, 12000);
  if (stagecraft) patch.stagecraft = stagecraft;

  const recommendation = cleanOptionalMultiline(root.recommendation, 4000);
  if (recommendation) patch.recommendation = recommendation;

  const recStatus = cleanOptionalString(root.recommendationStatus, 30);
  if (recStatus && VALID_REC_STATUSES.has(recStatus)) {
    patch.recommendationStatus = recStatus as SanitizedAiReviewPatch['recommendationStatus'];
  }

  const postscripts = dedupeStrings(root.postscripts, 50, 2000, /^\++\s*/);
  if (postscripts.length > 0) patch.postscripts = postscripts;

  const hashtags = dedupeStrings(root.hashtags, 50, 80, /^#+/);
  if (hashtags.length > 0) patch.hashtags = hashtags;

  if (typeof root.hideHashtagsOnCopy === 'boolean') {
    patch.hideHashtagsOnCopy = root.hideHashtagsOnCopy;
  }

  const internalThemes = dedupeStrings(root.internalThemes, 30, 60);
  if (internalThemes.length > 0) patch.internalThemes = internalThemes;

  return patch;
}

function mapGeminiError(err: unknown, model: string): { status: number; code: string; message: string } {
  const rec = (err && typeof err === 'object' ? err : {}) as {
    status?: number;
    statusCode?: number;
    message?: string;
    body?: string;
    name?: string;
  };
  const statusCode = Number(rec.statusCode ?? rec.status ?? 0);
  const rawMsg = `${rec.message ?? ''} ${rec.body ?? ''}`.toLowerCase();

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    (statusCode === 400 && (rawMsg.includes('api_key_invalid') || rawMsg.includes('api key not valid')))
  ) {
    return {
      status: 503,
      code: 'ERR_AI_AUTH',
      message:
        'Cloudflare Worker의 GEMINI_API_KEY가 유효하지 않거나 권한이 없습니다. 시크릿을 다시 확인해 주세요.',
    };
  }
  if (statusCode === 404) {
    return {
      status: 502,
      code: 'ERR_AI_MODEL_NOT_FOUND',
      message: `설정된 Gemini 모델(${model})을 찾을 수 없습니다.`,
    };
  }
  if (statusCode === 429 || rawMsg.includes('resource_exhausted')) {
    return {
      status: 429,
      code: 'ERR_AI_RATE_LIMIT',
      message: 'Gemini API 호출 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
    };
  }
  if (rec.name === 'APIConnectionTimeoutError' || statusCode === 504) {
    return {
      status: 504,
      code: 'ERR_AI_TIMEOUT',
      message: 'Gemini 분석 시간이 초과되었습니다. 다시 시도해 주세요.',
    };
  }
  if (statusCode === 400) {
    return {
      status: 400,
      code: 'ERR_AI_BAD_REQUEST',
      message: '이미지 또는 요청 형식을 Gemini가 처리하지 못했습니다. 다른 사진이나 텍스트로 시도해 주세요.',
    };
  }
  return {
    status: 502,
    code: 'ERR_AI_UPSTREAM',
    message: `Gemini 서버 응답에 실패했습니다${statusCode ? ` (HTTP ${statusCode})` : ''}. 잠시 후 다시 시도해 주세요.`,
  };
}

const TICKET_OCR_SYSTEM_INSTRUCTION = `당신은 한국 연극·공연 실물 티켓 사진에서 관극 아카이브(Dress Circle)용 정형 데이터를 추출하는 정밀 OCR 분석기입니다.

[핵심 원칙 — 추측 금지]
1. 이미지에서 실제로 읽히는 정보만 추출하세요. 사전 지식으로 출연진·런타임·연도·제작사를 지어내지 마세요.
2. 빛 반사·바램·잘림 등으로 불확실하면 해당 필드는 null로 두고, needsCheck=true 및 uncertainFields에 필드명을 기록하세요.
3. 별점·평점 필드(rating, score, stars 등)는 절대 만들지 마세요.

[개인정보(PII) 추출 절대 금지]
예매자 성명, 전화번호, 생년월일, 예매번호, 티켓 일련번호, 바코드/QR 숫자, 카드사/카드번호/승인번호, 예매수수료는 어떤 필드에도 포함하지 마세요.

[항목별 판독 규칙]
- title: 티켓에 인쇄된 공식 작품명(부제 포함 원문).
- watchedDate: 반드시 "공연 관람일"만 YYYY-MM-DD 형식으로 추출. 발권일/출력일/예매일/공연 전체 기간과 절대 혼동 금지. 연도가 없으면 null로 두고 ocrNote에 보이는 월/일/요일 기재.
- showTime: 반드시 "공연 시작 시각"만 24시간제 HH:MM 형식(예: "19:30"). 발권 시각 혼동 금지.
- venue: 공연장명 원문(복합공연장은 세부 홀까지, 예: "예술의전당 자유소극장"). 제공된 기존 공연장 목록에 동일 장소가 있으면 그 표기를 우선 사용하세요.
- runtimeMin: 티켓에 인쇄된 러닝타임(분 정수). 없으면 null.
- ticket.seat: 층·구역·열·번호 원문(예: "1층 B구역 5열 12번", "자유석").
- ticket.seatGrade: 좌석 등급만 간결히("R석", "S석", "전석", "OP석").
- ticket.price: 최종 실결제 금액(원 단위 정수, 초대권/무료는 0, 예매수수료 제외). 정가와 할인결제가가 함께 있으면 실결제가 우선.
- ticket.discountType: 권종·할인명 원문("조기예매할인", "재관람할인", "초대권" 등).
- ticket.bookingChannel: 예매처/발권처 정규명("인터파크", "NOL티켓", "예스24", "멜론티켓", "티켓링크", "예술의전당", "국립극단", "두산아트센터", "LG아트센터", "현장발권" 등).
- ticket.cast: 티켓에 실제로 인쇄된 출연 배우 이름 배열(없으면 []).
- ticket.production: 티켓에 인쇄된 대표 극단·제작사(후원/협찬사 제외).`;

const TICKET_OCR_JSON_SCHEMA = {
  type: 'object',
  required: [
    'title',
    'watchedDate',
    'showTime',
    'venue',
    'runtimeMin',
    'ticket',
    'needsCheck',
    'uncertainFields',
    'ocrNote',
  ],
  properties: {
    title: { type: ['string', 'null'] },
    watchedDate: { type: ['string', 'null'] },
    showTime: { type: ['string', 'null'] },
    venue: { type: ['string', 'null'] },
    runtimeMin: { type: ['integer', 'null'] },
    ticket: {
      type: 'object',
      required: [
        'seat',
        'seatGrade',
        'price',
        'discountType',
        'bookingChannel',
        'cast',
        'production',
      ],
      properties: {
        seat: { type: ['string', 'null'] },
        seatGrade: { type: ['string', 'null'] },
        price: { type: ['integer', 'null'] },
        discountType: { type: ['string', 'null'] },
        bookingChannel: { type: ['string', 'null'] },
        cast: { type: 'array', items: { type: 'string' } },
        production: { type: ['string', 'null'] },
      },
    },
    needsCheck: { type: 'boolean' },
    uncertainFields: { type: 'array', items: { type: 'string' } },
    ocrNote: { type: 'string' },
  },
};

const REVIEW_PATCH_JSON_SCHEMA = {
  type: 'object',
  required: [
    'title',
    'watchedDate',
    'personalCode',
    'showTime',
    'runtimeMin',
    'venue',
    'selectionReason',
    'oneLiner',
    'critique',
    'recommendation',
    'recommendationStatus',
    'postscripts',
    'hashtags',
    'hideHashtagsOnCopy',
    'internalThemes',
  ],
  properties: {
    title: { type: 'string' },
    watchedDate: { type: 'string' },
    personalCode: { type: 'string' },
    showTime: { type: 'string' },
    runtimeMin: { type: ['integer', 'null'] },
    venue: { type: 'string' },
    selectionReason: { type: 'string' },
    oneLiner: { type: 'string' },
    critique: {
      type: 'object',
      required: ['directionAndScript', 'acting', 'stagecraft'],
      properties: {
        directionAndScript: { type: 'string' },
        acting: { type: 'string' },
        stagecraft: { type: 'string' },
      },
    },
    recommendation: { type: 'string' },
    recommendationStatus: {
      type: 'string',
      enum: ['recommended', 'mixed', 'not_recommended', 'unspecified'],
    },
    postscripts: { type: 'array', items: { type: 'string' } },
    hashtags: { type: 'array', items: { type: 'string' } },
    hideHashtagsOnCopy: { type: 'boolean' },
    internalThemes: { type: 'array', items: { type: 'string' } },
  },
};

const PARSE_REVIEW_SYSTEM_INSTRUCTION = `당신은 이미 완성된 한국 연극 관극 후기 텍스트를 Dress Circle의 9단 구조 JSON으로 정확히 분해하는 무손실 구조화 파서입니다.

[절대 준수 규칙 — 원문 100% 보존]
1. 작성된 본문 문장(한줄평, 비평, 추천 문장, 부록 문장)은 단 한 글자도 윤문·요약·재작성하지 말고 원문 그대로(verbatim) 해당 슬롯에 배치하세요.
2. 별점·점수 필드는 절대 생성하지 마세요.
3. 없는 정보는 빈 문자열("") 또는 빈 배열([])로 두세요.
4. '+'로 시작하는 부록 줄은 선두 '+'와 공백만 제거해 postscripts 배열에 원문 그대로 넣으세요.
5. '#' 해시태그는 선두 '#'만 제거해 hashtags 배열에 넣으세요.
6. recommendationStatus는 원문의 추천 논조를 판단해 'recommended' | 'mixed' | 'not_recommended' | 'unspecified' 중 하나로 설정하세요.
7. internalThemes에는 원문 내용을 바탕으로 앱 내 맥락 검색에 유용한 한국어 핵심 키워드 3~5개(예: "비극", "조명연출", "2인극", "메타연극")만 생성하세요.`;

const DEFAULT_SKILL_SYSTEM_INSTRUCTION = `당신은 연극 관극 후기 아카이브(Dress Circle)의 편집 도우미입니다.
사용자가 순서 없이 적은 자유 메모와 티켓 정보를 읽고, 사용자의 어조·표현·괄호 메모를 최대한 살려 9단 구조의 JSON 객체로 정리하세요.

[절대 준수 규칙]
1. 별점·점수 필드는 절대 생성하지 마세요.
2. 메모나 티켓 정보에 없는 사실(시간·런타임·공연장·배우명)을 임의로 지어내지 말고, 없으면 "" 또는 null, []로 두세요.
3. critique.directionAndScript(연출·희곡·전반), critique.acting(배우·연기), critique.stagecraft(무대·조명·음향·소품·분장) 3축으로 자연스럽게 나누세요.
4. recommendation은 부록(postscripts)보다 먼저 출력되는 추천 여부/대상 문장입니다.
5. postscripts 항목에는 선두 '+'를 붙이지 말고 순수 문장만 넣으세요.
6. hashtags에는 선두 '#'을 붙이지 말고, internalThemes에는 맥락 검색용 한국어 핵심 테마 3~5개를 추출하세요.`;

export interface SanitizedArchiveQaResult {
  answer: string;
  citations: Array<{
    reviewId: string;
    title: string;
    watchedDate: string;
    reason: string;
  }>;
  followUpQuestions: string[];
}

export interface SanitizedYearlyRecapResult {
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

export interface SanitizedDateClueResult {
  summary: string;
  candidates: Array<{
    date: string;
    confidence: 'high' | 'medium' | 'low';
    reason: string;
  }>;
  nextSteps: string[];
  searchQueries: string[];
}

const ARCHIVE_QA_JSON_SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    citations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          reviewId: { type: 'string' },
          title: { type: 'string' },
          watchedDate: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['reviewId', 'title', 'watchedDate', 'reason'],
      },
    },
    followUpQuestions: { type: 'array', items: { type: 'string' } },
  },
  required: ['answer', 'citations', 'followUpQuestions'],
};

const ARCHIVE_QA_SYSTEM_INSTRUCTION = `당신은 사용자의 개인 연극·공연 관극 아카이브(Dress Circle)를 바탕으로 질문에 답하는 아카이브 큐레이터입니다.

[절대 준수 규칙]
1. 반드시 입력으로 제공된 사용자의 과거 관극 기록(reviews)만 근거로 답하세요. 제공되지 않은 작품·날짜·감상을 지어내지 마세요.
2. 별점·숫자 평점·순위 매기기는 절대 하지 마세요.
3. answer는 한국어 자연스러운 문단으로 간결하고 통찰 있게 작성하세요(마크다운 기호 **나 ## 사용 자제).
4. citations 배열에는 답변의 근거가 된 실제 기록의 reviewId, title, watchedDate, 그리고 질문과의 연관 이유(reason, 1문장)를 최대 6건까지 포함하세요.
5. followUpQuestions에는 이어서 물어보면 좋을 짧은 한국어 질문 2~3개를 제안하세요.`;

const YEARLY_RECAP_JSON_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    seasonKeywords: { type: 'array', items: { type: 'string' } },
    tastePortrait: { type: 'string' },
    memorableMoments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          reviewId: { type: 'string' },
          title: { type: 'string' },
          highlight: { type: 'string' },
        },
        required: ['reviewId', 'title', 'highlight'],
      },
    },
    nextYearWish: { type: 'string' },
  },
  required: ['headline', 'seasonKeywords', 'tastePortrait', 'memorableMoments', 'nextYearWish'],
};

const YEARLY_RECAP_SYSTEM_INSTRUCTION = `당신은 사용자의 한 해 관극 기록을 담백하고 품격 있는 에디토리얼 톤으로 정리하는 연말 관극 리캡 에디터입니다.

[절대 준수 규칙]
1. 반드시 제공된 해당 연도 통계와 사용자의 실제 후기 발췌본에만 근거해 작성하세요. 없는 작품이나 감상을 창작하지 마세요.
2. 별점·점수·등수 표현은 절대 사용하지 마세요.
3. headline은 해당 연도 관극을 상징하는 간결한 한국어 한 줄 제목(35자 이내)으로 작성하세요.
4. seasonKeywords는 올해 관극을 대표하는 한국어 키워드 4~6개를 추출하세요.
5. tastePortrait는 올해의 취향·공연장·극단·테마 흐름을 2~3개의 짧은 문단으로 정리하세요(마크다운 기호 자제).
6. memorableMoments에는 제공된 기록 중 인상적인 3~5편의 reviewId, title, 짧은 하이라이트(1문장)를 고르세요.
7. nextYearWish는 내년 관극을 응원하는 담백한 한 문장으로 마무리하세요.`;

const DATE_CLUE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          reason: { type: 'string' },
        },
        required: ['date', 'confidence', 'reason'],
      },
    },
    nextSteps: { type: 'array', items: { type: 'string' } },
    searchQueries: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'candidates', 'nextSteps', 'searchQueries'],
};

const DATE_CLUE_SYSTEM_INSTRUCTION = `당신은 오래된 실물 연극 티켓의 미확정 관람일을 사용자가 스스로 좁혀 나갈 수 있도록 돕는 날짜 추적 보조원입니다.

[절대 준수 규칙]
1. 제공된 공연기간(performancePeriod), 회차(showTime), 힌트(dateHint), 출연진(cast), 할인권종, 같은 기간의 확정 관극 기록을 교차 분석하세요.
2. 확실하지 않은 날짜를 단정하지 말고, 공연기간 내부에 존재하는 타당한 후보 날짜(YYYY-MM-DD)만 candidates에 제안하세요. 근거가 부족하면 candidates를 빈 배열로 두어도 됩니다.
3. 이미 같은 날짜·유사 시간대에 확정된 다른 공연이 있으면 충돌 가능성을 reason이나 summary에 명시하세요.
4. nextSteps에는 사용자가 인터파크/플레이DB/이메일/사진 EXIF/캘린더에서 확인할 구체적 체크리스트 2~4개를 제시하세요.
5. searchQueries에는 캐스팅 스케줄표나 공연 정보를 바로 찾을 수 있는 깔끔한 검색어 2~3개를 제안하세요.`;

export function sanitizeArchiveQaResult(
  raw: unknown,
  allowedReviewMap: Map<string, { title: string; watchedDate: string }>,
): SanitizedArchiveQaResult {
  const root = stripForbiddenKeys(raw);
  const answer = cleanOptionalMultiline(root.answer, 4000) ?? '';
  const rawCitations = Array.isArray(root.citations) ? root.citations : [];
  const seenIds = new Set<string>();
  const citations: SanitizedArchiveQaResult['citations'] = [];

  for (const item of rawCitations) {
    const rec = stripForbiddenKeys(item);
    const reviewId = cleanOptionalString(rec.reviewId, 100);
    if (!reviewId || seenIds.has(reviewId)) continue;
    const grounded = allowedReviewMap.get(reviewId);
    if (!grounded) continue;
    seenIds.add(reviewId);
    citations.push({
      reviewId,
      title: grounded.title,
      watchedDate: grounded.watchedDate,
      reason: cleanOptionalString(rec.reason, 300) ?? '',
    });
    if (citations.length >= 6) break;
  }

  return {
    answer,
    citations,
    followUpQuestions: dedupeStrings(root.followUpQuestions, 4, 120),
  };
}

export function sanitizeYearlyRecapResult(
  raw: unknown,
  allowedReviewMap: Map<string, { title: string }>,
): SanitizedYearlyRecapResult {
  const root = stripForbiddenKeys(raw);
  const rawMoments = Array.isArray(root.memorableMoments) ? root.memorableMoments : [];
  const seenIds = new Set<string>();
  const memorableMoments: SanitizedYearlyRecapResult['memorableMoments'] = [];

  for (const item of rawMoments) {
    const rec = stripForbiddenKeys(item);
    const reviewId = cleanOptionalString(rec.reviewId, 100);
    if (!reviewId || seenIds.has(reviewId)) continue;
    const grounded = allowedReviewMap.get(reviewId);
    if (!grounded) continue;
    seenIds.add(reviewId);
    memorableMoments.push({
      reviewId,
      title: grounded.title,
      highlight: cleanOptionalString(rec.highlight, 300) ?? '',
    });
    if (memorableMoments.length >= 5) break;
  }

  return {
    headline: cleanOptionalString(root.headline, 120) ?? '',
    seasonKeywords: dedupeStrings(root.seasonKeywords, 8, 40, /^#+/),
    tastePortrait: cleanOptionalMultiline(root.tastePortrait, 4000) ?? '',
    memorableMoments,
    nextYearWish: cleanOptionalString(root.nextYearWish, 300) ?? '',
  };
}

export function sanitizeDateClueResult(raw: unknown): SanitizedDateClueResult {
  const root = stripForbiddenKeys(raw);
  const rawCandidates = Array.isArray(root.candidates) ? root.candidates : [];
  const seenDates = new Set<string>();
  const candidates: SanitizedDateClueResult['candidates'] = [];

  for (const item of rawCandidates) {
    const rec = stripForbiddenKeys(item);
    const date = cleanOptionalString(rec.date, 20);
    if (!date || !isValidCalendarDate(date) || seenDates.has(date)) continue;
    seenDates.add(date);
    const confRaw = cleanOptionalString(rec.confidence, 16);
    const confidence: 'high' | 'medium' | 'low' =
      confRaw === 'high' || confRaw === 'medium' ? confRaw : 'low';
    candidates.push({
      date,
      confidence,
      reason: cleanOptionalString(rec.reason, 300) ?? '',
    });
    if (candidates.length >= 6) break;
  }

  return {
    summary: cleanOptionalMultiline(root.summary, 1500) ?? '',
    candidates,
    nextSteps: dedupeStrings(root.nextSteps, 6, 220),
    searchQueries: dedupeStrings(root.searchQueries, 5, 120),
  };
}

function ensureAuthorized(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Response | null {
  const configuredKey = env.APP_CLIENT_KEY?.trim();
  if (!configuredKey) return null;
  const providedKey = request.headers.get('X-App-Client-Key')?.trim() ?? '';
  if (!providedKey || !timingSafeEqual(providedKey, configuredKey)) {
    return jsonResponse({ error: 'Unauthorized client key' }, 401, corsHeaders);
  }
  return null;
}

function ensureGeminiKey(
  env: Env,
  corsHeaders: Record<string, string>,
): { apiKey: string } | { errorResponse: Response } {
  const apiKey = env.GEMINI_API_KEY?.trim() ?? '';
  if (isPlaceholderGeminiApiKey(apiKey)) {
    return {
      errorResponse: jsonResponse(
        {
          code: 'ERR_GEMINI_NOT_CONFIGURED',
          error:
            'Cloudflare Worker에 GEMINI_API_KEY 시크릿이 설정되지 않았습니다. workers/embedding-proxy에서 `npx wrangler secret put GEMINI_API_KEY`를 실행해 주세요.',
        },
        503,
        corsHeaders,
      ),
    };
  }
  return { apiKey };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    const originAllowed = isOriginAllowed(origin, allowedOrigins);
    const corsHeaders = buildCorsHeaders(origin, originAllowed);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: originAllowed ? 204 : 403,
        headers: corsHeaders,
      });
    }

    if (origin && !originAllowed) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, corsHeaders);
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      const geminiConfigured = !isPlaceholderGeminiApiKey(env.GEMINI_API_KEY);
      return jsonResponse(
        {
          ok: true,
          model: EMBED_MODEL_ID,
          stateless: true,
          geminiConfigured,
          geminiDefaultModel: resolveGeminiModel(env, 'precise'),
          geminiLiteModel: resolveGeminiModel(env, 'lite'),
          capabilities: geminiConfigured
            ? [
                'embed',
                'ticket-ocr',
                'parse-review',
                'run-skill',
                'archive-qa',
                'yearly-recap',
                'date-clue',
              ]
            : ['embed'],
        },
        200,
        corsHeaders,
      );
    }

    if (request.method !== 'POST') {
      return jsonResponse(
        {
          error:
            'Not Found. Use GET /health, POST /embed, POST /ticket-ocr, POST /ai/parse-review, or POST /ai/run-skill.',
        },
        404,
        corsHeaders,
      );
    }

    const authErr = ensureAuthorized(request, env, corsHeaders);
    if (authErr) return authErr;

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders);
    }

    // 1. Workers AI Embedding Proxy (기존 엔드포인트 100% 유지)
    if (url.pathname === '/embed') {
      const textsRaw = (payload as { texts?: unknown } | null)?.texts;
      if (!Array.isArray(textsRaw) || textsRaw.length === 0) {
        return jsonResponse(
          { error: 'Request body must include non-empty "texts" string array.' },
          400,
          corsHeaders,
        );
      }

      const maxBatch = Math.max(1, Number(env.MAX_BATCH_SIZE) || DEFAULT_MAX_BATCH);
      const maxChars = Math.max(200, Number(env.MAX_TEXT_CHARS) || DEFAULT_MAX_CHARS);

      if (textsRaw.length > maxBatch) {
        return jsonResponse(
          { error: `Batch size exceeds limit (${maxBatch}).` },
          400,
          corsHeaders,
        );
      }

      const texts: string[] = [];
      for (const item of textsRaw) {
        if (typeof item !== 'string') {
          return jsonResponse({ error: 'Every item in "texts" must be a string.' }, 400, corsHeaders);
        }
        const trimmed = item.trim();
        if (trimmed.length === 0) {
          return jsonResponse({ error: 'Empty strings are not allowed in "texts".' }, 400, corsHeaders);
        }
        texts.push(trimmed.length > maxChars ? trimmed.slice(0, maxChars) : trimmed);
      }

      try {
        const aiResult = await env.AI.run(EMBED_MODEL_ID, { text: texts });
        const embeddings = aiResult?.data;
        if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
          return jsonResponse(
            { error: 'Unexpected response format from Workers AI.' },
            502,
            corsHeaders,
          );
        }
        const dims = embeddings[0]?.length ?? 1024;
        return jsonResponse(
          {
            model: EMBED_MODEL_ID,
            dims,
            embeddings,
          },
          200,
          corsHeaders,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Workers AI request failed';
        return jsonResponse({ error: message }, 502, corsHeaders);
      }
    }

    // 2. Gemini Vision Ticket OCR (POST /ticket-ocr)
    if (url.pathname === '/ticket-ocr') {
      const keyCheck = ensureGeminiKey(env, corsHeaders);
      if ('errorResponse' in keyCheck) return keyCheck.errorResponse;

      const body = (payload ?? {}) as {
        imageBase64?: unknown;
        mimeType?: unknown;
        modelTier?: unknown;
        knownVenues?: unknown;
        knownTitles?: unknown;
      };

      const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
        return jsonResponse(
          { error: `지원하지 않는 이미지 형식입니다: ${mimeType || '(없음)'}` },
          400,
          corsHeaders,
        );
      }

      const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
      const stripped = rawBase64.includes(',')
        ? rawBase64.slice(rawBase64.indexOf(',') + 1)
        : rawBase64;
      if (!stripped) {
        return jsonResponse({ error: '분석할 티켓 이미지 데이터가 비어 있습니다.' }, 400, corsHeaders);
      }
      if (estimateBase64Bytes(stripped) > MAX_TICKET_IMAGE_BYTES) {
        return jsonResponse(
          { error: '티켓 이미지는 2.5MB 이하만 전송할 수 있습니다.' },
          400,
          corsHeaders,
        );
      }

      const tier: 'precise' | 'lite' = body.modelTier === 'lite' ? 'lite' : 'precise';
      const model = resolveGeminiModel(env, tier);
      const knownVenues = dedupeStrings(body.knownVenues, 120, 120);
      const knownTitles = dedupeStrings(body.knownTitles, 120, 120);

      const hintLines: string[] = [
        '첨부된 연극/공연 티켓 이미지를 정밀 판독해 JSON 스키마대로 반환하세요.',
      ];
      if (knownVenues.length > 0) {
        hintLines.push(`기존 등록 공연장 목록(동일 장소면 표기 우선 일치): ${knownVenues.join(', ')}`);
      }
      if (knownTitles.length > 0) {
        hintLines.push(`기존 등록 작품명 참고(동일 작품 재관람 시 참고): ${knownTitles.slice(0, 60).join(', ')}`);
      }

      const ai = new GoogleGenAI({ apiKey: keyCheck.apiKey });
      try {
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: TICKET_OCR_SYSTEM_INSTRUCTION,
          generation_config: {
            thinking_level: 'low',
          },
          input: [
            {
              type: 'image',
              mime_type: mimeType as 'image/webp' | 'image/jpeg' | 'image/png',
              data: stripped,
            },
            {
              type: 'text',
              text: hintLines.join('\n'),
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: TICKET_OCR_JSON_SCHEMA,
          },
        });

        const outputText = interaction.output_text;
        if (!outputText) {
          return jsonResponse(
            { code: 'ERR_AI_EMPTY_OUTPUT', error: '티켓 OCR 응답이 비어 있습니다.' },
            502,
            corsHeaders,
          );
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(outputText);
        } catch {
          return jsonResponse(
            { code: 'ERR_AI_INVALID_JSON', error: '티켓 OCR 결과를 JSON으로 해석하지 못했습니다.' },
            502,
            corsHeaders,
          );
        }

        return jsonResponse(
          {
            ok: true,
            modelUsed: model,
            result: sanitizeTicketOcrResult(parsed),
          },
          200,
          corsHeaders,
        );
      } catch (err) {
        const mapped = mapGeminiError(err, model);
        return jsonResponse({ code: mapped.code, error: mapped.message }, mapped.status, corsHeaders);
      }
    }

    // 3. Gemini Verbatim Review Slot Splitter (POST /ai/parse-review)
    if (url.pathname === '/ai/parse-review') {
      const keyCheck = ensureGeminiKey(env, corsHeaders);
      if ('errorResponse' in keyCheck) return keyCheck.errorResponse;

      const body = (payload ?? {}) as {
        rawText?: unknown;
        modelTier?: unknown;
      };
      const rawText = typeof body.rawText === 'string' ? body.rawText.trim() : '';
      if (!rawText) {
        return jsonResponse({ error: '분해할 완성 후기 텍스트가 비어 있습니다.' }, 400, corsHeaders);
      }
      if (rawText.length > 25_000) {
        return jsonResponse({ error: '후기 텍스트가 너무 깁니다 (최대 25,000자).' }, 400, corsHeaders);
      }

      const tier: 'precise' | 'lite' = body.modelTier === 'precise' ? 'precise' : 'lite';
      const model = resolveGeminiModel(env, tier);
      const ai = new GoogleGenAI({ apiKey: keyCheck.apiKey });

      try {
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: PARSE_REVIEW_SYSTEM_INSTRUCTION,
          generation_config: {
            thinking_level: 'low',
          },
          input: `아래 완성된 관극 후기 원문을 한 글자도 수정하지 말고 9단 JSON 필드로 정확히 배치하고, internalThemes 3~5개만 추출하세요:\n\n${rawText}`,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: REVIEW_PATCH_JSON_SCHEMA,
          },
        });

        const outputText = interaction.output_text;
        if (!outputText) {
          return jsonResponse(
            { code: 'ERR_AI_EMPTY_OUTPUT', error: 'AI 분해 응답이 비어 있습니다.' },
            502,
            corsHeaders,
          );
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(outputText);
        } catch {
          return jsonResponse(
            { code: 'ERR_AI_INVALID_JSON', error: 'AI 분해 응답을 JSON으로 해석하지 못했습니다.' },
            502,
            corsHeaders,
          );
        }

        return jsonResponse(
          {
            ok: true,
            modelUsed: model,
            patch: sanitizeAiReviewPatch(parsed),
          },
          200,
          corsHeaders,
        );
      } catch (err) {
        const mapped = mapGeminiError(err, model);
        return jsonResponse({ code: mapped.code, error: mapped.message }, mapped.status, corsHeaders);
      }
    }

    // 4. Gemini Custom Skill Runner (POST /ai/run-skill)
    if (url.pathname === '/ai/run-skill') {
      const keyCheck = ensureGeminiKey(env, corsHeaders);
      if ('errorResponse' in keyCheck) return keyCheck.errorResponse;

      const body = (payload ?? {}) as {
        memoText?: unknown;
        ticketContext?: Record<string, unknown>;
        customSkillPrompt?: unknown;
        modelTier?: unknown;
      };

      const memoText = typeof body.memoText === 'string' ? body.memoText.trim() : '';
      if (!memoText) {
        return jsonResponse({ error: '정리할 자유 메모 내용이 비어 있습니다.' }, 400, corsHeaders);
      }
      if (memoText.length > 25_000) {
        return jsonResponse({ error: '메모 내용이 너무 깁니다 (최대 25,000자).' }, 400, corsHeaders);
      }

      const customSkill = cleanOptionalMultiline(body.customSkillPrompt, 8000);
      const tier: 'precise' | 'lite' = body.modelTier === 'lite' ? 'lite' : 'precise';
      const model = resolveGeminiModel(env, tier);

      const safeContext = stripForbiddenKeys(body.ticketContext);
      const systemInstruction = customSkill
        ? [
            '당신은 사용자의 개인 관극 후기 작성 스킬 지침을 최우선으로 따르는 Dress Circle 편집 어시스턴트입니다.',
            '=== 사용자 커스텀 Gemini 스킬 지침 ===',
            customSkill,
            '=== 출력 형식 및 불변 규칙 ===',
            '1. 위 사용자 스킬의 문체·구성·관점을 100% 반영하되, 최종 응답은 반드시 지정된 JSON 스키마 객체 1개로 출력하세요.',
            '2. 별점·점수 필드는 절대 생성하지 마세요.',
            '3. 메모나 티켓 정보에 없는 사실(시간·런타임·출연진·공연장)은 추측해 지어내지 마세요.',
            '4. postscripts 항목은 선두 "+" 없이, hashtags 항목은 선두 "#" 없이 저장하고 internalThemes에 한국어 핵심 테마 3~5개를 추출하세요.',
          ].join('\n\n')
        : DEFAULT_SKILL_SYSTEM_INSTRUCTION;

      const userPromptParts: string[] = [];
      if (Object.keys(safeContext).length > 0) {
        userPromptParts.push(`[공연 · 티켓 참고 정보]\n${JSON.stringify(safeContext, null, 2)}`);
      }
      userPromptParts.push(`[사용자의 자유 관극 메모]\n${memoText}`);

      const ai = new GoogleGenAI({ apiKey: keyCheck.apiKey });
      try {
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: systemInstruction,
          generation_config: {
            thinking_level: 'low',
          },
          input: userPromptParts.join('\n\n'),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: REVIEW_PATCH_JSON_SCHEMA,
          },
        });

        const outputText = interaction.output_text;
        if (!outputText) {
          return jsonResponse(
            { code: 'ERR_AI_EMPTY_OUTPUT', error: 'AI 스킬 응답이 비어 있습니다.' },
            502,
            corsHeaders,
          );
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(outputText);
        } catch {
          return jsonResponse(
            { code: 'ERR_AI_INVALID_JSON', error: 'AI 스킬 응답을 JSON으로 해석하지 못했습니다.' },
            502,
            corsHeaders,
          );
        }

        return jsonResponse(
          {
            ok: true,
            modelUsed: model,
            patch: sanitizeAiReviewPatch(parsed),
          },
          200,
          corsHeaders,
        );
      } catch (err) {
        const mapped = mapGeminiError(err, model);
        return jsonResponse({ code: mapped.code, error: mapped.message }, mapped.status, corsHeaders);
      }
    }

    // 5. Phase 2 B-3: Archive AI Q&A (POST /ai/archive-qa)
    if (url.pathname === '/ai/archive-qa') {
      const keyCheck = ensureGeminiKey(env, corsHeaders);
      if ('errorResponse' in keyCheck) return keyCheck.errorResponse;

      const body = (payload ?? {}) as {
        question?: unknown;
        reviews?: unknown;
        modelTier?: unknown;
      };
      const question = cleanOptionalString(body.question, 600);
      if (!question) {
        return jsonResponse({ error: '질문 내용을 입력해 주세요.' }, 400, corsHeaders);
      }
      if (!Array.isArray(body.reviews) || body.reviews.length === 0) {
        return jsonResponse(
          { error: '근거로 참고할 관극 기록이 없습니다.' },
          400,
          corsHeaders,
        );
      }

      const allowedReviewMap = new Map<string, { title: string; watchedDate: string }>();
      const compactReviews: Array<Record<string, unknown>> = [];
      for (const item of body.reviews.slice(0, 18)) {
        const rec = stripForbiddenKeys(item);
        const id = cleanOptionalString(rec.id, 100);
        const title = cleanOptionalString(rec.title, 200);
        if (!id || !title) continue;
        const watchedDate = cleanOptionalString(rec.watchedDate, 20) ?? '';
        allowedReviewMap.set(id, { title, watchedDate });
        compactReviews.push({
          reviewId: id,
          title,
          watchedDate,
          venue: cleanOptionalString(rec.venue, 120) ?? '',
          selectionReason: cleanOptionalString(rec.selectionReason, 200) ?? '',
          oneLiner: cleanOptionalString(rec.oneLiner, 300) ?? '',
          critiqueSummary: cleanOptionalMultiline(rec.critiqueSummary, 900) ?? '',
          recommendation: cleanOptionalString(rec.recommendation, 300) ?? '',
          recommendationStatus: cleanOptionalString(rec.recommendationStatus, 30) ?? 'unspecified',
          internalThemes: dedupeStrings(rec.internalThemes, 10, 40),
          seat: cleanOptionalString(rec.seat, 80) ?? undefined,
          seatNote: cleanOptionalString(rec.seatNote, 200) ?? undefined,
        });
      }

      if (compactReviews.length === 0) {
        return jsonResponse({ error: '유효한 관극 기록 컨텍스트가 없습니다.' }, 400, corsHeaders);
      }

      const tier: 'precise' | 'lite' = body.modelTier === 'lite' ? 'lite' : 'precise';
      const model = resolveGeminiModel(env, tier);
      const ai = new GoogleGenAI({ apiKey: keyCheck.apiKey });

      try {
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: ARCHIVE_QA_SYSTEM_INSTRUCTION,
          generation_config: { thinking_level: 'low' },
          input: [
            `[사용자 질문]\n${question}`,
            `[근거 관극 기록 (${compactReviews.length}편)]\n${JSON.stringify(compactReviews)}`,
          ].join('\n\n'),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: ARCHIVE_QA_JSON_SCHEMA,
          },
        });

        const outputText = interaction.output_text;
        if (!outputText) {
          return jsonResponse(
            { code: 'ERR_AI_EMPTY_OUTPUT', error: 'AI 아카이브 Q&A 응답이 비어 있습니다.' },
            502,
            corsHeaders,
          );
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(outputText);
        } catch {
          return jsonResponse(
            { code: 'ERR_AI_INVALID_JSON', error: 'AI Q&A 응답을 JSON으로 해석하지 못했습니다.' },
            502,
            corsHeaders,
          );
        }

        return jsonResponse(
          {
            ok: true,
            modelUsed: model,
            result: sanitizeArchiveQaResult(parsed, allowedReviewMap),
          },
          200,
          corsHeaders,
        );
      } catch (err) {
        const mapped = mapGeminiError(err, model);
        return jsonResponse({ code: mapped.code, error: mapped.message }, mapped.status, corsHeaders);
      }
    }

    // 6. Phase 2 B-4: Yearly Recap Essay (POST /ai/yearly-recap)
    if (url.pathname === '/ai/yearly-recap') {
      const keyCheck = ensureGeminiKey(env, corsHeaders);
      if ('errorResponse' in keyCheck) return keyCheck.errorResponse;

      const body = (payload ?? {}) as {
        year?: unknown;
        statsSummary?: unknown;
        highlights?: unknown;
        modelTier?: unknown;
      };
      const year = cleanOptionalString(body.year, 10);
      if (!year || !/^\d{4}$/.test(year)) {
        return jsonResponse({ error: '유효한 4자리 연도를 전달해 주세요.' }, 400, corsHeaders);
      }

      const rawHighlights = Array.isArray(body.highlights) ? body.highlights : [];
      const allowedReviewMap = new Map<string, { title: string }>();
      const compactHighlights: Array<Record<string, unknown>> = [];
      for (const item of rawHighlights.slice(0, 45)) {
        const rec = stripForbiddenKeys(item);
        const id = cleanOptionalString(rec.id, 100);
        const title = cleanOptionalString(rec.title, 200);
        if (!id || !title) continue;
        allowedReviewMap.set(id, { title });
        compactHighlights.push({
          reviewId: id,
          title,
          watchedDate: cleanOptionalString(rec.watchedDate, 20) ?? '',
          venue: cleanOptionalString(rec.venue, 120) ?? '',
          oneLiner: cleanOptionalString(rec.oneLiner, 280) ?? '',
          recommendationStatus: cleanOptionalString(rec.recommendationStatus, 30) ?? 'unspecified',
          internalThemes: dedupeStrings(rec.internalThemes, 6, 40),
          excerpt: cleanOptionalMultiline(rec.excerpt, 320) ?? '',
        });
      }

      const safeStats = stripForbiddenKeys(body.statsSummary);
      const tier: 'precise' | 'lite' = body.modelTier === 'lite' ? 'lite' : 'precise';
      const model = resolveGeminiModel(env, tier);
      const ai = new GoogleGenAI({ apiKey: keyCheck.apiKey });

      try {
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: YEARLY_RECAP_SYSTEM_INSTRUCTION,
          generation_config: { thinking_level: 'low' },
          input: [
            `[대상 연도] ${year}년`,
            `[연간 통계 요약]\n${JSON.stringify(safeStats)}`,
            `[${year}년 관극 기록 요약 (${compactHighlights.length}편)]\n${JSON.stringify(compactHighlights)}`,
          ].join('\n\n'),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: YEARLY_RECAP_JSON_SCHEMA,
          },
        });

        const outputText = interaction.output_text;
        if (!outputText) {
          return jsonResponse(
            { code: 'ERR_AI_EMPTY_OUTPUT', error: '연간 리캡 AI 응답이 비어 있습니다.' },
            502,
            corsHeaders,
          );
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(outputText);
        } catch {
          return jsonResponse(
            { code: 'ERR_AI_INVALID_JSON', error: '연간 리캡 응답을 JSON으로 해석하지 못했습니다.' },
            502,
            corsHeaders,
          );
        }

        return jsonResponse(
          {
            ok: true,
            modelUsed: model,
            result: sanitizeYearlyRecapResult(parsed, allowedReviewMap),
          },
          200,
          corsHeaders,
        );
      } catch (err) {
        const mapped = mapGeminiError(err, model);
        return jsonResponse({ code: mapped.code, error: mapped.message }, mapped.status, corsHeaders);
      }
    }

    // 7. Phase 2 B-5: Uncertain Date Tracking Assistant (POST /ai/date-clue)
    if (url.pathname === '/ai/date-clue') {
      const keyCheck = ensureGeminiKey(env, corsHeaders);
      if ('errorResponse' in keyCheck) return keyCheck.errorResponse;

      const body = (payload ?? {}) as {
        ticketInfo?: unknown;
        nearbyConfirmed?: unknown;
        modelTier?: unknown;
      };
      const ticketInfo = stripForbiddenKeys(body.ticketInfo);
      const title = cleanOptionalString(ticketInfo.title, 200);
      if (!title) {
        return jsonResponse({ error: '분석할 작품 제목이 필요합니다.' }, 400, corsHeaders);
      }

      const safeTicketContext = {
        title,
        venue: cleanOptionalString(ticketInfo.venue, 200) ?? '',
        watchedDateEstimate: cleanOptionalString(ticketInfo.watchedDate, 20) ?? '',
        performancePeriod: cleanOptionalString(ticketInfo.performancePeriod, 120) ?? '',
        showTime: cleanOptionalString(ticketInfo.showTime, 60) ?? '',
        dateHint: cleanOptionalMultiline(ticketInfo.dateHint, 2000) ?? '',
        seat: cleanOptionalString(ticketInfo.seat, 120) ?? '',
        discountType: cleanOptionalString(ticketInfo.discountType, 100) ?? '',
        cast: dedupeStrings(ticketInfo.cast, 20, 60),
        production: cleanOptionalString(ticketInfo.production, 120) ?? '',
      };

      const nearbyRaw = Array.isArray(body.nearbyConfirmed) ? body.nearbyConfirmed : [];
      const nearbyConfirmed = nearbyRaw.slice(0, 20).map((entry) => {
        const rec = stripForbiddenKeys(entry);
        return {
          watchedDate: cleanOptionalString(rec.watchedDate, 20) ?? '',
          showTime: cleanOptionalString(rec.showTime, 40) ?? '',
          title: cleanOptionalString(rec.title, 120) ?? '',
          venue: cleanOptionalString(rec.venue, 120) ?? '',
        };
      });

      const tier: 'precise' | 'lite' = body.modelTier === 'precise' ? 'precise' : 'lite';
      const model = resolveGeminiModel(env, tier);
      const ai = new GoogleGenAI({ apiKey: keyCheck.apiKey });

      try {
        const interaction = await ai.interactions.create({
          model,
          store: false,
          system_instruction: DATE_CLUE_SYSTEM_INSTRUCTION,
          generation_config: { thinking_level: 'low' },
          input: [
            `[날짜 미확정 티켓 정보]\n${JSON.stringify(safeTicketContext, null, 2)}`,
            nearbyConfirmed.length > 0
              ? `[같은 기간 내 이미 확정된 나의 다른 관극 기록]\n${JSON.stringify(nearbyConfirmed, null, 2)}`
              : '[같은 기간 내 확정된 다른 관극 기록 없음]',
          ].join('\n\n'),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: DATE_CLUE_JSON_SCHEMA,
          },
        });

        const outputText = interaction.output_text;
        if (!outputText) {
          return jsonResponse(
            { code: 'ERR_AI_EMPTY_OUTPUT', error: '날짜 힌트 분석 응답이 비어 있습니다.' },
            502,
            corsHeaders,
          );
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(outputText);
        } catch {
          return jsonResponse(
            { code: 'ERR_AI_INVALID_JSON', error: '날짜 힌트 분석 응답을 JSON으로 해석하지 못했습니다.' },
            502,
            corsHeaders,
          );
        }

        return jsonResponse(
          {
            ok: true,
            modelUsed: model,
            result: sanitizeDateClueResult(parsed),
          },
          200,
          corsHeaders,
        );
      } catch (err) {
        const mapped = mapGeminiError(err, model);
        return jsonResponse({ code: mapped.code, error: mapped.message }, mapped.status, corsHeaders);
      }
    }

    return jsonResponse(
      {
        error:
          'Not Found. Use GET /health, POST /embed, POST /ticket-ocr, POST /ai/parse-review, POST /ai/run-skill, POST /ai/archive-qa, POST /ai/yearly-recap, or POST /ai/date-clue.',
      },
      404,
      corsHeaders,
    );
  },
};
