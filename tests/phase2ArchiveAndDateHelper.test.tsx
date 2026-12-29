import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchivePage } from '@/pages/ArchivePage';
import { ReviewsPage } from '@/pages/ReviewsPage';
import * as aiClient from '@/services/ai/dressCircleAiClient';
import { computeTicketAnalytics } from '@/services/analytics/ticketAnalytics';
import {
  buildExternalDateSearchLinks,
  findNearbyConfirmedReviews,
  inferShowTimeWeekdayHint,
  parsePerformancePeriodRange,
} from '@/services/analytics/uncertainDateHelper';
import {
  computeYearlyRecap,
  formatYearlyRecapText,
  selectArchiveQaCandidates,
  toArchiveQaContext,
} from '@/services/analytics/yearlyRecap';
import { runHybridSearch } from '@/services/search/hybridSearch';
import { useTheaterStore } from '@/store/useTheaterStore';
import { mergeTicketRecords } from '@/types/reviewHelpers';
import type { TheaterDatabase, TheaterReview } from '@/types/schema';
import { createEmptyTheaterDatabase, parseTheaterDatabase } from '@/types/validation';

function makeReview(overrides: Partial<TheaterReview> = {}): TheaterReview {
  return {
    id: 'rev-1',
    title: '벚꽃동산',
    watchedDate: '2026-11-12',
    personalCode: '5.0',
    showTime: '19:30',
    runtimeMin: 120,
    venue: 'LG아트센터 서울',
    selectionReason: '사이먼 스톤 연출, 전도연 배우',
    oneLiner: '사라지는 정원의 마지막 숨결을 붙잡은 무대',
    critique: {
      directionAndScript: '현대적 각색과 빠른 템포가 돋보였다.',
      acting: '전도연과 박해수의 호흡이 강렬했다.',
      stagecraft: '유리 벽면과 조명 대비가 계절감을 살렸다.',
    },
    recommendation: '고전의 현대적 해석을 좋아하는 관객에게 추천.',
    recommendationStatus: 'recommended',
    postscripts: ['프로그램북 추천'],
    hashtags: ['벚꽃동산', 'LG아트센터서울'],
    hideHashtagsOnCopy: false,
    internalThemes: ['상실', '조명연출', '가족'],
    photoFileIds: ['photo-1'],
    ticket: {
      photoFileIds: ['ticket-img-1'],
      seat: '1층 A구역 5열 11번',
      seatGrade: 'R석',
      price: 75000,
      discountType: '조기예매',
      bookingChannel: 'NOL티켓',
      cast: ['전도연', '박해수'],
      production: 'LG아트센터',
      seatNote: '1층 중앙 단차 매우 우수',
    },
    createdAt: '2026-11-12T12:00:00.000Z',
    updatedAt: '2026-11-12T12:00:00.000Z',
    ...overrides,
  };
}

function makeUncertainReview(overrides: Partial<TheaterReview> = {}): TheaterReview {
  return {
    id: 'rev-uncertain-1',
    title: '옛날 어느 극장에서',
    watchedDate: '',
    dateUncertain: true,
    performancePeriod: '2010.08.19 ~ 2010.09.12',
    dateHint: '인터파크 예매 메일 확인 필요 · 주말 낮공 기억',
    personalCode: '',
    showTime: '15:00',
    runtimeMin: 100,
    venue: '명동예술극장',
    selectionReason: '',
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
    photoFileIds: [],
    ticket: {
      photoFileIds: ['ticket-old-1'],
      seat: '1층 C열 7번',
      seatGrade: 'S석',
      price: 0,
      discountType: '초대권',
      bookingChannel: '국립극단',
      cast: ['김배우'],
      production: '국립극단',
    },
    createdAt: '2010-08-20T06:00:00.000Z',
    updatedAt: '2010-08-20T06:00:00.000Z',
    ...overrides,
  };
}

function seedPhase2Db(): TheaterDatabase {
  const db = createEmptyTheaterDatabase();
  db.reviews = [
    makeReview(),
    makeReview({
      id: 'rev-2',
      title: '벚꽃동산',
      watchedDate: '2026-11-28',
      personalCode: '5.5',
      showTime: '15:00',
      oneLiner: '두 번째 관람에서 더 또렷해진 유머와 씁쓸함',
      recommendationStatus: 'recommended',
      internalThemes: ['상실', '앙상블'],
      ticket: {
        photoFileIds: ['ticket-img-2'],
        seat: '2층 중앙 2열 8번',
        seatGrade: 'S석',
        price: 55000,
        discountType: '재관람할인',
        bookingChannel: 'NOL티켓',
      },
    }),
    makeReview({
      id: 'rev-3',
      title: '조씨 고아, 복수의 씨앗',
      watchedDate: '2025-10-05',
      venue: '명동예술극장',
      selectionReason: '고선웅 연출, 국립극단',
      oneLiner: '비극의 여백을 유머로 채운 무대',
      recommendationStatus: 'not_recommended',
      hideHashtagsOnCopy: true,
      internalThemes: ['비극', '복수'],
      ticket: {
        seat: '1층 B구역 3열 5번',
        seatGrade: 'R석',
        price: 50000,
        bookingChannel: '국립극단',
      },
    }),
    makeReview({
      id: 'rev-2010-confirmed',
      title: '같은 시기 대학로 연극',
      watchedDate: '2010-08-28',
      showTime: '15:00',
      venue: '아르코예술극장 소극장',
      oneLiner: '여름 끝자락 소극장 관람',
      ticket: undefined,
    }),
    makeUncertainReview(),
  ];
  return db;
}

describe('Phase 2-1 (B-2): 티켓북 갤러리 · 좌석 시야 메모 · 연간 티켓 지출 분석', () => {
  it('TicketRecord.seatNote가 Zod 검증·티켓 병합·하이브리드 검색(ticketMeta)에 안전하게 연동된다', () => {
    const db = seedPhase2Db();
    const parsed = parseTheaterDatabase(db);
    expect(parsed.reviews[0].ticket?.seatNote).toBe('1층 중앙 단차 매우 우수');

    const merged = mergeTicketRecords(parsed.reviews[0].ticket, {
      bookingChannel: '인터파크',
    });
    expect(merged?.seatNote).toBe('1층 중앙 단차 매우 우수');
    expect(merged?.bookingChannel).toBe('인터파크');

    // 시야 메모 텍스트('단차')로 로컬 하이브리드 검색 매칭
    const matches = runHybridSearch(parsed.reviews, '단차');
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].review.id).toBe('rev-1');
  });

  it('computeTicketAnalytics가 티켓북 사진·극장별 좌석 시야·유료 평균 단가·무료 초대권·연도 미상 지출을 정확히 집계한다', () => {
    const db = seedPhase2Db();
    const summary = computeTicketAnalytics(db.reviews);

    expect(summary.totalTicketsWithPhoto).toBe(3); // ticket-img-1, ticket-img-2, ticket-old-1
    expect(summary.totalSeatsRecorded).toBe(4);
    expect(summary.totalSeatNotes).toBe(1);

    // 총 실결제: 75000 + 55000 + 50000 + 0 = 180000 (유료 3회 평균 60000원, 무료 1회)
    expect(summary.spend.totalSpend).toBe(180000);
    expect(summary.spend.paidCount).toBe(3);
    expect(summary.spend.freeCount).toBe(1);
    expect(summary.spend.averagePaidPrice).toBe(60000);
    expect(summary.spend.maxPriceReview?.reviewId).toBe('rev-1');

    // 연도별 지출 버킷에 '2025', '2026', '연도 미상'(초대권 0원) 분리 확인
    expect(summary.spend.yearlySpend.map((y) => y.year)).toEqual(['2025', '2026', '연도 미상']);
    const y2026 = summary.spend.yearlySpend.find((y) => y.year === '2026')!;
    expect(y2026.totalSpend).toBe(130000);
    expect(y2026.averagePaidPrice).toBe(65000);

    // 공연장별 좌석 그룹 확인
    expect(summary.venueSeatGroups.length).toBe(2);
    expect(summary.spend.byBookingChannel[0].label).toBe('NOL티켓');
  });
});

describe('Phase 2-2 (B-3 & B-4): 아카이브 로컬 RAG 후보 선별 & 연간 리캡 계산', () => {
  it('selectArchiveQaCandidates가 연도·N차·비추천 의도를 반영해 근거 기록을 선별하고 toArchiveQaContext로 정규화한다', () => {
    const db = seedPhase2Db();

    const rewatchCands = selectArchiveQaCandidates(
      db.reviews,
      'N차 재관람 작품 감상 비교해줘',
      { currentYear: '2026' },
    );
    expect(rewatchCands.length).toBe(2);
    expect(rewatchCands.every((c) => c.review.title === '벚꽃동산')).toBe(true);

    const lightCands = selectArchiveQaCandidates(db.reviews, '2026년 조명 연출 인상적인 작품', {
      currentYear: '2026',
    });
    expect(lightCands[0].review.id).toBe('rev-1');

    const ctx = toArchiveQaContext(lightCands[0].review);
    expect(ctx.id).toBe('rev-1');
    expect(ctx.seatNote).toBe('1층 중앙 단차 매우 우수');
    expect(ctx.critiqueSummary).toContain('[무대·조명·음향]');
  });

  it('computeYearlyRecap & formatYearlyRecapText가 별점 없이 연간 통계·한줄평·AI 에세이를 깔끔하게 생성한다', () => {
    const db = seedPhase2Db();
    const recap = computeYearlyRecap(db.reviews, '2026');

    expect(recap.totalCount).toBe(2);
    expect(recap.uniqueTitles).toBe(1);
    expect(recap.busiestMonth).toEqual({ month: '11월', count: 2 });
    expect(recap.totalSpend).toBe(130000);
    expect(recap.rewatchedPlays).toHaveLength(1);

    const plainText = formatYearlyRecapText(recap);
    expect(plainText).toContain('[2026년 관극 리캡]');
    expect(plainText).toContain('총 2편');
    expect(plainText).toContain('130,000원');
    expect(plainText).not.toContain('★');

    const withAiText = formatYearlyRecapText(recap, {
      headline: '가을의 유리 벽면 너머로 남긴 기록',
      seasonKeywords: ['상실', '조명연출'],
      tastePortrait: '한 작품을 두 번 보며 결의 차이를 탐구한 해였습니다.',
      memorableMoments: [{ reviewId: 'rev-1', title: '벚꽃동산', highlight: '강렬한 첫인상' }],
      nextYearWish: '내년에도 좋은 무대를 만나길.',
    });
    expect(withAiText).toContain('가을의 유리 벽면 너머로 남긴 기록');
    expect(withAiText).toContain('#상실 #조명연출');
    expect(withAiText).toContain('내년에도 좋은 무대를 만나길.');
  });
});

describe('Phase 2-3 (B-5): 날짜 미확정 티켓 기간 파서 · 인접 기록 교차 체크', () => {
  it('parsePerformancePeriodRange가 다양한 한국어 공연기간 표기와 연도 넘어감을 정확히 파싱한다', () => {
    expect(parsePerformancePeriodRange('2010.08.19 ~ 2010.09.12')).toEqual({
      startDate: '2010-08-19',
      endDate: '2010-09-12',
      totalDays: 25,
    });
    expect(parsePerformancePeriodRange('2015.05.10 - 06.07')).toEqual({
      startDate: '2015-05-10',
      endDate: '2015-06-07',
      totalDays: 29,
    });
    expect(parsePerformancePeriodRange('2025.12.20 ~ 01.10')).toEqual({
      startDate: '2025-12-20',
      endDate: '2026-01-10',
      totalDays: 22,
    });
    expect(parsePerformancePeriodRange('2019-04-12~15')).toEqual({
      startDate: '2019-04-12',
      endDate: '2019-04-15',
      totalDays: 4,
    });
    expect(parsePerformancePeriodRange('2009년 오픈런')).toBeNull();
  });

  it('findNearbyConfirmedReviews가 같은 공연기간 확정 기록과 동일 시간대 충돌을 감지하고 검색 링크를 만든다', () => {
    const db = seedPhase2Db();
    const target = db.reviews.find((r) => r.id === 'rev-uncertain-1')!;
    const range = parsePerformancePeriodRange(target.performancePeriod);
    const nearby = findNearbyConfirmedReviews(target, db.reviews, range);

    expect(nearby).toHaveLength(1);
    expect(nearby[0].reviewId).toBe('rev-2010-confirmed');
    expect(nearby[0].isInsideRun).toBe(true);
    expect(nearby[0].isSameTimeSlot).toBe(true);

    expect(inferShowTimeWeekdayHint('15:00')).toContain('낮공');
    expect(inferShowTimeWeekdayHint('19:30')).toContain('저녁공');

    const links = buildExternalDateSearchLinks(target);
    expect(links).toHaveLength(3);
    expect(links.every((l) => l.url.startsWith('https://'))).toBe(true);
  });
});

describe('Phase 2-4: UI 통합 테스트 (ArchivePage B-2/B-3/B-4 & ReviewDetailSheet B-5)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await useTheaterStore.getState().signOutAndReset();
    await useTheaterStore.getState().startLocalTestMode(seedPhase2Db());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ArchivePage 티켓북 탭에서 극장별 좌석 시야 메모를 인라인 저장하고 연간 티켓 지출 통계를 확인한다', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/archive']}>
        <ArchivePage />
      </MemoryRouter>,
    );

    // 기본은 '관극 통계' 탭 -> '티켓북 · 시야 · 지출' 탭 전환
    await user.click(screen.getByRole('tab', { name: /티켓북 · 시야 · 지출/ }));
    expect(screen.getByText('180,000')).toBeInTheDocument();

    // '극장별 좌석 시야' 서브 탭에서 rev-2('2층 중앙 2열 8번') 시야 메모 인라인 저장
    await user.click(screen.getByRole('tab', { name: /극장별 좌석 시야/ }));
    const targetSeatRow = screen.getByText('2층 중앙 2열 8번').closest('.py-3') as HTMLElement;
    await user.click(within(targetSeatRow).getByRole('button', { name: '시야 메모' }));

    const seatNoteBox = screen.getByRole('textbox', { name: /좌석 시야 메모/ });
    await user.type(seatNoteBox, '2층 난간 시야 살짝 있음');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      const updated = useTheaterStore.getState().db?.reviews.find((r) => r.id === 'rev-2');
      expect(updated?.ticket?.seatNote).toBe('2층 난간 시야 살짝 있음');
    });

    // '연간 티켓 지출' 서브 탭 확인
    await user.click(screen.getByRole('tab', { name: /연간 티켓 지출/ }));
    expect(screen.getByText('연도별 티켓 실결제 추이')).toBeInTheDocument();
    expect(screen.getByText('예매처별 지출')).toBeInTheDocument();
    expect(screen.queryByText(/9단/)).not.toBeInTheDocument();
  });

  it('ArchivePage AI 질문 · 연간 리캡 탭에서 Gemini Q&A 출처 답변과 연간 리캡 복사/AI 에세이가 동작한다', async () => {
    const db = seedPhase2Db();
    db.metadata.embeddingWorkerUrl = 'https://proxy.example.workers.dev';
    await useTheaterStore.getState().startLocalTestMode(db);

    vi.spyOn(aiClient, 'fetchWorkerCapabilities').mockResolvedValue({
      ok: true,
      embedModel: '@cf/baai/bge-m3',
      stateless: true,
      geminiConfigured: true,
      geminiDefaultModel: 'gemini-helium',
      geminiLiteModel: 'gemini-3.5-flash-lite',
      capabilities: ['embed', 'ticket-ocr', 'archive-qa', 'yearly-recap', 'date-clue'],
    });
    vi.spyOn(aiClient, 'requestArchiveQa').mockResolvedValue({
      modelUsed: 'gemini-helium',
      result: {
        answer: '2026년 벚꽃동산에서 유리 벽면과 조명 대비를 높이 평가하셨습니다.',
        citations: [
          {
            reviewId: 'rev-1',
            title: '벚꽃동산',
            watchedDate: '2026-11-12',
            reason: '조명 대비로 계절감을 살렸다는 비평 기록',
          },
        ],
        followUpQuestions: ['재관람 때 달라진 점은?'],
      },
    });
    vi.spyOn(aiClient, 'requestYearlyRecap').mockResolvedValue({
      modelUsed: 'gemini-helium',
      result: {
        headline: '가을 극장에서 마주한 변화의 숨결',
        seasonKeywords: ['상실', '조명연출'],
        tastePortrait: '한 작품을 깊이 되짚어 본 밀도 높은 한 해였습니다.',
        memorableMoments: [{ reviewId: 'rev-1', title: '벚꽃동산', highlight: '유리 벽면의 인상' }],
        nextYearWish: '내년에도 좋은 무대가 이어지길.',
      },
    });

    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(
      <MemoryRouter initialEntries={['/archive?tab=ai']}>
        <ArchivePage />
      </MemoryRouter>,
    );

    // Worker capabilities 비동기 확인 대기
    expect(await screen.findByRole('button', { name: 'AI에게 묻기' })).toBeInTheDocument();

    // B-3 AI Q&A 실행
    await user.type(
      screen.getByLabelText('내 관극 아카이브 질문 입력'),
      '2026년 조명 연출 좋은 작품은?',
    );
    await user.click(screen.getByRole('button', { name: 'AI에게 묻기' }));

    expect(
      await screen.findByText(/유리 벽면과 조명 대비를 높이 평가하셨습니다/),
    ).toBeInTheDocument();
    expect(screen.getByText('조명 대비로 계절감을 살렸다는 비평 기록')).toBeInTheDocument();

    // B-4 AI 연간 리캡 생성 및 텍스트 복사
    await user.click(screen.getByRole('button', { name: 'AI 연간 회고 에세이 생성' }));
    expect(await screen.findByText('가을 극장에서 마주한 변화의 숨결')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '리캡 텍스트 복사' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(writeText.mock.calls[0][0]).toContain('가을 극장에서 마주한 변화의 숨결');
    expect(screen.queryByText(/9단/)).not.toBeInTheDocument();
  });

  it('ReviewsPage 상세 시트에서 B-5 날짜 추적 도우미를 열어 인접 충돌 기록을 확인하고 1클릭으로 관람일을 확정한다', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/?review=rev-uncertain-1']}>
        <Routes>
          <Route path="/" element={<ReviewsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('관람일 미확정 기록')).toBeInTheDocument();

    // 날짜 추적 도우미 펼치기
    await user.click(within(dialog).getByRole('button', { name: /날짜 추적 도우미/ }));
    expect(within(dialog).getByText(/공연기간 2010-08-19 ~ 2010-09-12 \(총 25일\)/)).toBeInTheDocument();
    expect(within(dialog).getByText(/2010-08-28 15:00 · 같은 시기 대학로 연극/)).toBeInTheDocument();

    // 인라인 날짜 선택 후 '이 날짜로 바로 확정' 클릭
    const dateInput = within(dialog).getByLabelText('확정할 관람일 선택');
    await user.type(dateInput, '2010-09-04');
    await user.click(within(dialog).getByRole('button', { name: '이 날짜로 바로 확정' }));

    await waitFor(() => {
      const updated = useTheaterStore
        .getState()
        .db?.reviews.find((r) => r.id === 'rev-uncertain-1')!;
      expect(updated.watchedDate).toBe('2010-09-04');
      expect(updated.dateUncertain).toBeUndefined();
    });
  });
});
