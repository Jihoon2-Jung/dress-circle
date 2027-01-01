import { z } from 'zod';
import type {
  TheaterDatabase,
  TheaterDraft,
  TheaterEmbeddingIndex,
  TheaterReview,
} from './schema';

export const FORBIDDEN_RATING_KEYS = [
  'rating',
  'score',
  'stars',
  'starRating',
  'grade',
] as const;

/**
 * Unicode NFC 정규화 및 CRLF/CR → LF 통일
 */
export function normalizeMultilineText(value: string): string {
  return value.normalize('NFC').replace(/\r\n?/g, '\n');
}

/**
 * 개인코드(personalCode)는 트림·정수 변환 등 어떤 변조도 하지 않고 NFC 원형만 유지한다.
 */
export function normalizeOpaquePersonalCode(value: string): string {
  return value.normalize('NFC');
}

/**
 * YYYY-MM-DD 형식 및 실제 달력 유효성 검증 (예: 2026-02-30 거부, 2024-02-29 허용)
 */
export function isValidCalendarDate(dateStr: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1950 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;

  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

const isoDateStringSchema = z
  .string()
  .min(1, '날짜 문자열이 비어 있습니다.')
  .refine((v) => !Number.isNaN(Date.parse(v)), '유효한 ISO 8601 타임스탬프가 아닙니다.');

const normalizedTextSchema = (maxLen: number) =>
  z
    .string()
    .transform((v) => normalizeMultilineText(v))
    .refine((v) => v.length <= maxLen, `최대 ${maxLen}자까지 입력할 수 있습니다.`);

const trimmedRequiredStringSchema = (label: string, maxLen: number) =>
  z
    .string()
    .transform((v) => normalizeMultilineText(v).trim())
    .refine((v) => v.length >= 1, `${label}은(는) 필수 입력입니다.`)
    .refine((v) => v.length <= maxLen, `${label}은(는) 최대 ${maxLen}자까지 입력할 수 있습니다.`);

const personalCodeSchema = z
  .string()
  .transform((v) => normalizeOpaquePersonalCode(v))
  .refine((v) => v.length <= 40, '개인코드는 40자 이하로 입력해 주세요.')
  .refine((v) => !/[\r\n]/.test(v), '개인코드에는 줄바꿈을 포함할 수 없습니다.');

const postscriptItemSchema = z
  .string()
  .transform((v) => normalizeMultilineText(v).replace(/^\s*\++\s*/, '').trim())
  .refine((v) => v.length <= 2000, '부록 항목은 최대 2,000자까지 입력할 수 있습니다.');

const hashtagItemSchema = z
  .string()
  .transform((v) => normalizeMultilineText(v).replace(/^#+/, '').trim())
  .refine((v) => v.length <= 80, '해시태그는 80자 이하로 입력해 주세요.');

const internalThemeItemSchema = z
  .string()
  .transform((v) => normalizeMultilineText(v).trim())
  .refine((v) => v.length <= 60, '내부 테마 키워드는 60자 이하로 입력해 주세요.');

function dedupeNonEmpty(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

export const critiqueBlocksSchema = z.object({
  directionAndScript: normalizedTextSchema(12000).default(''),
  acting: normalizedTextSchema(12000).default(''),
  stagecraft: normalizedTextSchema(12000).default(''),
});

export const recommendationStatusSchema = z.enum([
  'recommended',
  'mixed',
  'not_recommended',
  'unspecified',
]);

export const theaterReviewSourceMetaSchema = z
  .object({
    importedFrom: z.enum(['instagram', 'ticket']).optional(),
    postKey: z.string().max(200).optional(),
    originalCaptionHash: z.string().max(128).optional(),
  })
  .optional();

const optionalNullableShortString = (maxLen: number) =>
  z
    .string()
    .transform((v) => normalizeMultilineText(v).trim())
    .refine((v) => v.length <= maxLen, `최대 ${maxLen}자까지 입력할 수 있습니다.`)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined));

const ticketCastItemSchema = z
  .string()
  .transform((v) => normalizeMultilineText(v).trim())
  .refine((v) => v.length <= 80, '출연진 이름은 80자 이하로 입력해 주세요.');

const baseTicketRecordObjectSchema = z.object({
  photoFileIds: z
    .array(z.string().trim().min(1).max(300))
    .max(5, '티켓 사진은 최대 5장까지 첨부할 수 있습니다.')
    .optional()
    .transform((items) => {
      const cleaned = items ? dedupeNonEmpty(items) : [];
      return cleaned.length > 0 ? cleaned : undefined;
    }),
  seat: optionalNullableShortString(120),
  seatGrade: optionalNullableShortString(60),
  price: z
    .number()
    .int('티켓 금액은 정수(원)로 입력해 주세요.')
    .min(0, '티켓 금액은 0원 이상이어야 합니다.')
    .max(10_000_000, '티켓 금액은 1,000만원 이하로 입력해 주세요.')
    .nullable()
    .optional()
    .transform((v) => (v === null || v === undefined ? undefined : v)),
  discountType: optionalNullableShortString(100),
  bookingChannel: optionalNullableShortString(80),
  cast: z
    .array(ticketCastItemSchema)
    .max(40, '출연진은 최대 40명까지 입력할 수 있습니다.')
    .optional()
    .transform((items) => {
      const cleaned = items ? dedupeNonEmpty(items) : [];
      return cleaned.length > 0 ? cleaned : undefined;
    }),
  production: optionalNullableShortString(120),
  seatNote: optionalNullableShortString(400),
});

export const ticketRecordSchema = z
  .unknown()
  .superRefine((raw, ctx) => {
    const forbidden = hasForbiddenRatingField(raw);
    if (forbidden) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [forbidden],
        message: `별점·점수 필드('${forbidden}')는 Dress Circle 도메인 정책상 허용되지 않습니다.`,
      });
    }
  })
  .pipe(baseTicketRecordObjectSchema)
  .transform((ticket) => {
    const hasAny = Boolean(
      (ticket.photoFileIds && ticket.photoFileIds.length > 0) ||
        ticket.seat ||
        ticket.seatGrade ||
        ticket.price !== undefined ||
        ticket.discountType ||
        ticket.bookingChannel ||
        (ticket.cast && ticket.cast.length > 0) ||
        ticket.production ||
        ticket.seatNote,
    );
    return hasAny ? ticket : undefined;
  });

const optionalWatchedDateSchema = z
  .string()
  .transform((v) => v.normalize('NFC').trim())
  .refine(
    (v) => v === '' || isValidCalendarDate(v),
    '관람일은 비어 있거나 실제 달력에 존재하는 YYYY-MM-DD 형식이어야 합니다.',
  );

const optionalDateUncertainSchema = z
  .boolean()
  .optional()
  .transform((v) => (v ? true : undefined));

const baseTheaterReviewObjectSchema = z
  .object({
    id: z.string().trim().min(1, '후기 ID는 필수입니다.').max(100),
    title: trimmedRequiredStringSchema('연극 제목', 200),
    watchedDate: optionalWatchedDateSchema.default(''),
    dateUncertain: optionalDateUncertainSchema,
    performancePeriod: optionalNullableShortString(120),
    dateHint: optionalNullableShortString(2000),
    personalCode: personalCodeSchema.default(''),
    showTime: z
      .string()
      .transform((v) => normalizeMultilineText(v).trim())
      .refine((v) => v.length <= 60, '공연 시작 시간은 60자 이하로 입력해 주세요.')
      .default(''),
    runtimeMin: z
      .number()
      .int('런타임은 정수(분)로 입력해 주세요.')
      .min(1, '런타임은 1분 이상이어야 합니다.')
      .max(1440, '런타임은 1,440분 이하여야 합니다.')
      .nullable()
      .optional(),
    venue: trimmedRequiredStringSchema('공연장명', 200),
    selectionReason: normalizedTextSchema(500)
      .transform((v) => v.trim())
      .default(''),
    oneLiner: normalizedTextSchema(600)
      .transform((v) => v.trim())
      .optional(),
    critique: critiqueBlocksSchema,
    recommendation: normalizedTextSchema(4000)
      .transform((v) => v.trim())
      .optional(),
    recommendationStatus: recommendationStatusSchema.optional().default('unspecified'),
    postscripts: z
      .array(postscriptItemSchema)
      .max(50, '부록은 최대 50개까지 입력할 수 있습니다.')
      .default([])
      .transform((items) => items.filter((item) => item.length > 0)),
    hashtags: z
      .array(hashtagItemSchema)
      .max(50, '해시태그는 최대 50개까지 입력할 수 있습니다.')
      .default([])
      .transform(dedupeNonEmpty),
    hideHashtagsOnCopy: z.boolean().default(false),
    internalThemes: z
      .array(internalThemeItemSchema)
      .max(30, '내부 테마는 최대 30개까지 입력할 수 있습니다.')
      .default([])
      .transform(dedupeNonEmpty),
    photoFileIds: z
      .array(z.string().trim().min(1).max(300))
      .max(20, '사진은 최대 20장까지 첨부할 수 있습니다.')
      .optional(),
    ticket: ticketRecordSchema
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    rawMemo: normalizedTextSchema(25000)
      .nullable()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v : undefined)),
    sourceMeta: theaterReviewSourceMetaSchema,
    createdAt: isoDateStringSchema,
    updatedAt: isoDateStringSchema,
  })
  .superRefine((review, ctx) => {
    if (!review.dateUncertain && !isValidCalendarDate(review.watchedDate)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['watchedDate'],
        message: '관람일은 실제 달력에 존재하는 YYYY-MM-DD 형식이어야 합니다.',
      });
    }
  });

function hasForbiddenRatingField(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  for (const key of FORBIDDEN_RATING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined) {
      return key;
    }
  }
  return null;
}

export const theaterReviewSchema = z
  .unknown()
  .superRefine((raw, ctx) => {
    const forbidden = hasForbiddenRatingField(raw);
    if (forbidden) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [forbidden],
        message: `별점·점수 필드('${forbidden}')는 Dress Circle 도메인 정책상 허용되지 않습니다.`,
      });
    }
  })
  .pipe(baseTheaterReviewObjectSchema);

const baseTheaterDraftObjectSchema = z.object({
  id: z.string().trim().min(1, '임시저장 ID는 필수입니다.').max(100),
  title: normalizedTextSchema(200)
    .transform((v) => v.trim())
    .default(''),
  watchedDate: optionalWatchedDateSchema.default(''),
  dateUncertain: optionalDateUncertainSchema,
  performancePeriod: optionalNullableShortString(120),
  dateHint: optionalNullableShortString(2000),
  personalCode: personalCodeSchema.default(''),
  showTime: z
    .string()
    .transform((v) => normalizeMultilineText(v).trim())
    .refine((v) => v.length <= 60, '공연 시작 시간은 60자 이하로 입력해 주세요.')
    .default(''),
  runtimeMin: z
    .number()
    .int('런타임은 정수(분)로 입력해 주세요.')
    .min(1, '런타임은 1분 이상이어야 합니다.')
    .max(1440, '런타임은 1,440분 이하여야 합니다.')
    .nullable()
    .optional(),
  venue: normalizedTextSchema(200)
    .transform((v) => v.trim())
    .default(''),
  selectionReason: normalizedTextSchema(500)
    .transform((v) => v.trim())
    .default(''),
  oneLiner: normalizedTextSchema(600)
    .transform((v) => v.trim())
    .optional(),
  critique: critiqueBlocksSchema.default({
    directionAndScript: '',
    acting: '',
    stagecraft: '',
  }),
  recommendation: normalizedTextSchema(4000)
    .transform((v) => v.trim())
    .optional(),
  recommendationStatus: recommendationStatusSchema.optional().default('unspecified'),
  postscripts: z
    .array(postscriptItemSchema)
    .max(50, '부록은 최대 50개까지 입력할 수 있습니다.')
    .default([])
    .transform((items) => items.filter((item) => item.length > 0)),
  hashtags: z
    .array(hashtagItemSchema)
    .max(50, '해시태그는 최대 50개까지 입력할 수 있습니다.')
    .default([])
    .transform(dedupeNonEmpty),
  hideHashtagsOnCopy: z.boolean().default(false),
  internalThemes: z
    .array(internalThemeItemSchema)
    .max(30, '내부 테마는 최대 30개까지 입력할 수 있습니다.')
    .default([])
    .transform(dedupeNonEmpty),
  photoFileIds: z
    .array(z.string().trim().min(1).max(300))
    .max(20, '사진은 최대 20장까지 첨부할 수 있습니다.')
    .optional(),
  ticket: ticketRecordSchema
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  rawMemo: normalizedTextSchema(25000)
    .nullable()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v : undefined)),
  createdAt: isoDateStringSchema,
  updatedAt: isoDateStringSchema,
});

export const theaterDraftSchema = z
  .unknown()
  .superRefine((raw, ctx) => {
    const forbidden = hasForbiddenRatingField(raw);
    if (forbidden) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [forbidden],
        message: `별점·점수 필드('${forbidden}')는 Dress Circle 도메인 정책상 허용되지 않습니다.`,
      });
    }
  })
  .pipe(baseTheaterDraftObjectSchema);

export const theaterAppMetadataSchema = z.object({
  schemaVersion: z.literal(1),
  appName: z.literal('JH Dress Circle'),
  lastModifiedAt: isoDateStringSchema,
  lastBackupAt: isoDateStringSchema.nullable(),
  deviceLabel: z.string().max(100).optional(),
  embeddingWorkerUrl: z
    .string()
    .trim()
    .url('임베딩 프록시 URL 형식이 올바르지 않습니다.')
    .or(z.literal(''))
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  customSkillPrompt: normalizedTextSchema(8000)
    .nullable()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
});

export const theaterDatabaseSchema = z
  .object({
    metadata: theaterAppMetadataSchema,
    reviews: z.array(theaterReviewSchema).max(20000),
    drafts: z.array(theaterDraftSchema).max(200).optional(),
  })
  .superRefine((db, ctx) => {
    const seenIds = new Set<string>();
    db.reviews.forEach((review, idx) => {
      if (seenIds.has(review.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['reviews', idx, 'id'],
          message: `중복된 후기 ID가 감지되었습니다: ${review.id}`,
        });
      } else {
        seenIds.add(review.id);
      }
    });

    const seenDraftIds = new Set<string>();
    (db.drafts ?? []).forEach((draft, idx) => {
      if (seenDraftIds.has(draft.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['drafts', idx, 'id'],
          message: `중복된 임시저장 ID가 감지되었습니다: ${draft.id}`,
        });
      } else {
        seenDraftIds.add(draft.id);
      }
    });
  });

export const reviewEmbeddingRecordSchema = z.object({
  reviewId: z.string().min(1).max(100),
  contentHash: z.string().min(8).max(128),
  dims: z.number().int().min(1).max(4096),
  vectorQ8B64: z.string().min(1),
  scale: z.number().finite().nonnegative(),
  updatedAt: isoDateStringSchema,
});

export const theaterEmbeddingIndexSchema = z.object({
  schemaVersion: z.literal(1),
  model: z.literal('@cf/baai/bge-m3'),
  records: z.record(z.string(), reviewEmbeddingRecordSchema),
});

export function parseTheaterReview(raw: unknown): TheaterReview {
  return theaterReviewSchema.parse(raw) as TheaterReview;
}

export function parseTheaterDraft(raw: unknown): TheaterDraft {
  return theaterDraftSchema.parse(raw) as TheaterDraft;
}

export function parseTheaterDatabase(raw: unknown): TheaterDatabase {
  return theaterDatabaseSchema.parse(raw) as TheaterDatabase;
}

export function parseTheaterEmbeddingIndex(raw: unknown): TheaterEmbeddingIndex {
  return theaterEmbeddingIndexSchema.parse(raw) as TheaterEmbeddingIndex;
}

export function createEmptyTheaterDatabase(now: Date = new Date()): TheaterDatabase {
  return {
    metadata: {
      schemaVersion: 1,
      appName: 'JH Dress Circle',
      lastModifiedAt: now.toISOString(),
      lastBackupAt: null,
      embeddingWorkerUrl: null,
    },
    reviews: [],
  };
}

export function createEmptyEmbeddingIndex(): TheaterEmbeddingIndex {
  return {
    schemaVersion: 1,
    model: '@cf/baai/bge-m3',
    records: {},
  };
}
