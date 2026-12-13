import { describe, expect, it } from 'vitest';
import {
  createEmptyEmbeddingIndex,
  createEmptyTheaterDatabase,
  isValidCalendarDate,
  parseTheaterDatabase,
  parseTheaterDraft,
  parseTheaterEmbeddingIndex,
  parseTheaterReview,
} from '@/types/validation';

function makeValidReview(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rev-001',
    title: '샘플 연극',
    watchedDate: '2026-05-01',
    personalCode: '2.9',
    showTime: '19:30',
    runtimeMin: 100,
    venue: '대학로 샘플극장 소극장',
    selectionReason: '극단 예시',
    oneLiner: '짧은 도입부',
    critique: {
      directionAndScript: '연출 비평',
      acting: '배우 비평',
      stagecraft: '무대 조명 비평',
    },
    recommendation: '추천 대상 메모',
    recommendationStatus: 'recommended',
    postscripts: ['+ 부록 1', '부록 2'],
    hashtags: ['#샘플연극', '대학로샘플극장소극장'],
    hideHashtagsOnCopy: false,
    internalThemes: ['비극', '조명연출'],
    createdAt: '2026-05-01T12:00:00.000Z',
    updatedAt: '2026-05-01T12:00:00.000Z',
    ...overrides,
  };
}

describe('schemaValidation', () => {
  it('실달력 유효성 검증: 윤년 허용, 존재하지 않는 날짜 거부', () => {
    expect(isValidCalendarDate('2024-02-29')).toBe(true);
    expect(isValidCalendarDate('2025-02-29')).toBe(false);
    expect(isValidCalendarDate('2026-02-30')).toBe(false);
    expect(isValidCalendarDate('2026-04-31')).toBe(false);
    expect(isValidCalendarDate('2026-13-01')).toBe(false);
    expect(isValidCalendarDate('20260401')).toBe(false);
  });

  it('유효한 후기를 파싱하면서 postscripts(+)와 hashtags(#) 선두 기호를 정규화한다', () => {
    const parsed = parseTheaterReview(makeValidReview());
    expect(parsed.personalCode).toBe('2.9');
    expect(parsed.postscripts).toEqual(['부록 1', '부록 2']);
    expect(parsed.hashtags).toEqual(['샘플연극', '대학로샘플극장소극장']);
  });

  it('personalCode 문자열 원형(소수점, 하이픈, 선행 0, 공백 포함)을 변조하지 않는다', () => {
    for (const code of ['', '01', '2.9', '2-1', '12 ']) {
      const parsed = parseTheaterReview(makeValidReview({ personalCode: code }));
      expect(parsed.personalCode).toBe(code);
    }
  });

  it('title이나 venue가 공백뿐이면 검증에 실패한다', () => {
    expect(() => parseTheaterReview(makeValidReview({ title: '   ' }))).toThrow();
    expect(() => parseTheaterReview(makeValidReview({ venue: '' }))).toThrow();
  });

  it('실달력에 없는 watchedDate(2026-02-30)를 거부한다', () => {
    expect(() =>
      parseTheaterReview(makeValidReview({ watchedDate: '2026-02-30' })),
    ).toThrow();
  });

  it('별점·점수 금지 정책: rating/score/stars 필드가 들어오면 스키마 검증에서 차단한다', () => {
    expect(() => parseTheaterReview(makeValidReview({ rating: 5 }))).toThrow();
    expect(() => parseTheaterReview(makeValidReview({ score: 90 }))).toThrow();
    expect(() => parseTheaterReview(makeValidReview({ stars: '★★★★' }))).toThrow();
  });

  it('CRLF 줄바꿈과 NFD 한글을 LF + NFC로 정규화한다', () => {
    const nfdTitle = '연극'.normalize('NFD');
    const parsed = parseTheaterReview(
      makeValidReview({
        title: nfdTitle,
        critique: {
          directionAndScript: '첫 줄\r\n둘째 줄\r셋째 줄',
          acting: '',
          stagecraft: '',
        },
      }),
    );
    expect(parsed.title).toBe('연극'.normalize('NFC'));
    expect(parsed.critique.directionAndScript).toBe('첫 줄\n둘째 줄\n셋째 줄');
  });

  it('TheaterDatabase에서 중복된 review ID를 거부한다', () => {
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      parseTheaterReview(makeValidReview({ id: 'dup-id' })),
      parseTheaterReview(makeValidReview({ id: 'dup-id', title: '다른 작품' })),
    ];
    expect(() => parseTheaterDatabase(db)).toThrow(/중복된 후기 ID/);
  });

  it('TheaterEmbeddingIndex 스키마를 올바르게 검증한다', () => {
    const index = createEmptyEmbeddingIndex();
    index.records['rev-001'] = {
      reviewId: 'rev-001',
      contentHash: 'abcd1234efgh5678',
      dims: 1024,
      vectorQ8B64: 'AAAA',
      scale: 0.0123,
      updatedAt: '2026-05-01T12:00:00.000Z',
    };
    const parsed = parseTheaterEmbeddingIndex(index);
    expect(parsed.model).toBe('@cf/baai/bge-m3');
    expect(parsed.records['rev-001'].dims).toBe(1024);
  });

  it('TheaterDraft는 제목·공연장·관람일이 비어 있는 미완성 메모를 허용하고 personalCode 원형을 유지한다', () => {
    const parsed = parseTheaterDraft({
      id: 'draft-001',
      title: '',
      watchedDate: '',
      personalCode: '02-1 ',
      showTime: '19:30',
      runtimeMin: null,
      venue: '',
      selectionReason: '',
      oneLiner: '',
      critique: {
        directionAndScript: '인터미션 중 급히 적은 메모',
        acting: '',
        stagecraft: '',
      },
      recommendation: '',
      recommendationStatus: 'unspecified',
      postscripts: ['+ 커튼콜 촬영 가능'],
      hashtags: ['#임시태그'],
      hideHashtagsOnCopy: false,
      internalThemes: [],
      createdAt: '2026-05-01T12:00:00.000Z',
      updatedAt: '2026-05-01T12:00:00.000Z',
    });
    expect(parsed.title).toBe('');
    expect(parsed.venue).toBe('');
    expect(parsed.watchedDate).toBe('');
    expect(parsed.personalCode).toBe('02-1 ');
    expect(parsed.postscripts).toEqual(['커튼콜 촬영 가능']);
    expect(parsed.hashtags).toEqual(['임시태그']);

    // 날짜를 입력한 경우 실달력 검증은 그대로 적용된다
    expect(() =>
      parseTheaterDraft({
        id: 'draft-bad-date',
        watchedDate: '2026-02-30',
        createdAt: '2026-05-01T12:00:00.000Z',
        updatedAt: '2026-05-01T12:00:00.000Z',
      }),
    ).toThrow();
  });

  it('별점·점수 금지 정책: TheaterDraft에도 rating/score/stars 필드가 들어오면 차단한다', () => {
    expect(() =>
      parseTheaterDraft({
        id: 'draft-rating',
        title: '메모',
        rating: 4,
        createdAt: '2026-05-01T12:00:00.000Z',
        updatedAt: '2026-05-01T12:00:00.000Z',
      }),
    ).toThrow();
  });

  it('TheaterDatabase는 drafts 필드가 없는 기존 JSON을 하위 호환 파싱하고 중복 draft ID를 거부한다', () => {
    const legacyDb = createEmptyTheaterDatabase();
    delete (legacyDb as { drafts?: unknown }).drafts;
    const parsedLegacy = parseTheaterDatabase(legacyDb);
    expect(parsedLegacy.drafts).toBeUndefined();

    const dupDraftDb = {
      ...createEmptyTheaterDatabase(),
      drafts: [
        parseTheaterDraft({
          id: 'dup-draft',
          title: '초안 1',
          createdAt: '2026-05-01T12:00:00.000Z',
          updatedAt: '2026-05-01T12:00:00.000Z',
        }),
        parseTheaterDraft({
          id: 'dup-draft',
          title: '초안 2',
          createdAt: '2026-05-01T12:05:00.000Z',
          updatedAt: '2026-05-01T12:05:00.000Z',
        }),
      ],
    };
    expect(() => parseTheaterDatabase(dupDraftDb)).toThrow(/중복된 임시저장 ID/);
  });
});
