import type { TheaterDraft, TheaterReview, TicketRecord } from './schema';

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = raw.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

/**
 * 구조화된 후기 항목(한줄평·비평 3축·추천·부록·추천 상태)이 1항목 이상 작성되었는지 판별한다.
 */
export function hasStructuredReviewBody(
  review: Pick<
    TheaterReview,
    'oneLiner' | 'critique' | 'recommendation' | 'recommendationStatus' | 'postscripts'
  >,
): boolean {
  return Boolean(
    review.oneLiner?.trim() ||
      review.critique.directionAndScript.trim() ||
      review.critique.acting.trim() ||
      review.critique.stagecraft.trim() ||
      review.recommendation?.trim() ||
      review.postscripts.some((p) => p.trim().length > 0) ||
      (review.recommendationStatus && review.recommendationStatus !== 'unspecified'),
  );
}

/**
 * 후기 본문(구조화된 항목 또는 자유 메모 원문)이 1항목 이상 작성되었는지 판별한다.
 * false이면 티켓으로만 등록된 '후기 없는 관람 기록(티켓 기록)'으로 취급한다.
 */
export function hasReviewBody(
  review: Pick<
    TheaterReview,
    'oneLiner' | 'critique' | 'recommendation' | 'recommendationStatus' | 'postscripts' | 'rawMemo'
  >,
): boolean {
  return hasStructuredReviewBody(review) || Boolean(review.rawMemo?.trim());
}

/**
 * 티켓 객체에 의미 있는 사진 또는 메타데이터가 1개 이상 있는지 확인한다.
 */
export function hasTicketData(ticket?: TicketRecord | null): boolean {
  if (!ticket) return false;
  return Boolean(
    (ticket.photoFileIds && ticket.photoFileIds.length > 0) ||
      ticket.seat?.trim() ||
      ticket.seatGrade?.trim() ||
      (typeof ticket.price === 'number' && Number.isFinite(ticket.price)) ||
      ticket.discountType?.trim() ||
      ticket.bookingChannel?.trim() ||
      (ticket.cast && ticket.cast.some((c) => c.trim().length > 0)) ||
      ticket.production?.trim() ||
      ticket.seatNote?.trim(),
  );
}

/**
 * 빈 문자열·빈 배열을 정리하고, 모든 항목이 비어 있으면 undefined를 반환한다.
 * price === 0(초대권·무료)은 유효 값으로 보존한다.
 */
export function normalizeTicketRecord(ticket?: TicketRecord | null): TicketRecord | undefined {
  if (!ticket) return undefined;

  const photoFileIds = dedupeStrings(ticket.photoFileIds ?? []).slice(0, 5);
  const seat = ticket.seat?.trim() || undefined;
  const seatGrade = ticket.seatGrade?.trim() || undefined;
  const price =
    typeof ticket.price === 'number' && Number.isFinite(ticket.price) && ticket.price >= 0
      ? Math.round(ticket.price)
      : undefined;
  const discountType = ticket.discountType?.trim() || undefined;
  const bookingChannel = ticket.bookingChannel?.trim() || undefined;
  const cast = dedupeStrings(ticket.cast ?? []).slice(0, 40);
  const production = ticket.production?.trim() || undefined;
  const seatNote = ticket.seatNote?.trim() || undefined;

  const cleaned: TicketRecord = {};
  if (photoFileIds.length > 0) cleaned.photoFileIds = photoFileIds;
  if (seat) cleaned.seat = seat;
  if (seatGrade) cleaned.seatGrade = seatGrade;
  if (price !== undefined) cleaned.price = price;
  if (discountType) cleaned.discountType = discountType;
  if (bookingChannel) cleaned.bookingChannel = bookingChannel;
  if (cast.length > 0) cleaned.cast = cast;
  if (production) cleaned.production = production;
  if (seatNote) cleaned.seatNote = seatNote;

  return hasTicketData(cleaned) ? cleaned : undefined;
}

/**
 * 기존 후기의 티켓 정보와 새로 들어온 티켓 정보를 안전하게 병합한다.
 * incoming에 비어 있는(null/undefined/'') 필드는 기존 값을 보존한다.
 */
export function mergeTicketRecords(
  existing?: TicketRecord | null,
  incoming?: TicketRecord | null,
): TicketRecord | undefined {
  const base = normalizeTicketRecord(existing);
  const patch = normalizeTicketRecord(incoming);
  if (!base) return patch;
  if (!patch) return base;

  const mergedPhotos = dedupeStrings([
    ...(base.photoFileIds ?? []),
    ...(patch.photoFileIds ?? []),
  ]).slice(0, 5);

  const mergedCast = dedupeStrings([...(base.cast ?? []), ...(patch.cast ?? [])]).slice(0, 40);

  return normalizeTicketRecord({
    photoFileIds: mergedPhotos,
    seat: patch.seat ?? base.seat,
    seatGrade: patch.seatGrade ?? base.seatGrade,
    price: patch.price !== undefined ? patch.price : base.price,
    discountType: patch.discountType ?? base.discountType,
    bookingChannel: patch.bookingChannel ?? base.bookingChannel,
    cast: mergedCast,
    production: patch.production ?? base.production,
    seatNote: patch.seatNote ?? base.seatNote,
  });
}

/**
 * 후기 일반 사진과 티켓 전용 사진의 모든 fileId를 중복 없이 반환한다.
 */
export function getAllReviewPhotoFileIds(
  item: Pick<TheaterReview | TheaterDraft, 'photoFileIds' | 'ticket'>,
): string[] {
  return dedupeStrings([...(item.photoFileIds ?? []), ...(item.ticket?.photoFileIds ?? [])]);
}

/**
 * 카드 썸네일용 대표 사진 정보를 반환한다.
 * 일반 관극 사진(photoFileIds[0])을 우선하고, 없으면 티켓 사진(ticket.photoFileIds[0])으로 폴백한다.
 */
export function getReviewCoverPhoto(
  review: Pick<TheaterReview, 'photoFileIds' | 'ticket'>,
): { fileId: string; totalCount: number; isTicketFallback: boolean } | null {
  const reviewPhotos = review.photoFileIds ?? [];
  const ticketPhotos = review.ticket?.photoFileIds ?? [];
  const totalCount = getAllReviewPhotoFileIds(review).length;
  if (reviewPhotos.length > 0) {
    return {
      fileId: reviewPhotos[0],
      totalCount,
      isTicketFallback: false,
    };
  }
  if (ticketPhotos.length > 0) {
    return {
      fileId: ticketPhotos[0],
      totalCount,
      isTicketFallback: true,
    };
  }
  return null;
}

export function formatTicketPrice(price?: number | null): string | null {
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return null;
  if (price === 0) return '무료(초대)';
  return `${Math.round(price).toLocaleString('ko-KR')}원`;
}

export function buildTicketSummaryParts(ticket?: TicketRecord | null): string[] {
  if (!ticket) return [];
  const parts: string[] = [];
  if (ticket.seatGrade?.trim()) parts.push(ticket.seatGrade.trim());
  if (ticket.seat?.trim()) parts.push(ticket.seat.trim());
  const priceLabel = formatTicketPrice(ticket.price);
  if (priceLabel) parts.push(priceLabel);
  if (ticket.discountType?.trim()) parts.push(ticket.discountType.trim());
  if (ticket.bookingChannel?.trim()) parts.push(ticket.bookingChannel.trim());
  return parts;
}
