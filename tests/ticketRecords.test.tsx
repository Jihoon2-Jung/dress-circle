import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchivePage } from '@/pages/ArchivePage';
import { ComposePage } from '@/pages/ComposePage';
import { ReviewsPage } from '@/pages/ReviewsPage';
import { computeArchiveStats } from '@/services/analytics/archiveCalculator';
import { resetAuthAdapter, setAuthAdapter } from '@/services/auth/googleAuth';
import type { AuthAdapter } from '@/services/auth/types';
import { formatReviewForInstagram } from '@/services/formatter/instagramFormatter';
import {
  computeEmbeddingSyncStatus,
  syncReviewEmbeddings,
} from '@/services/search/embeddingClient';
import { findSimilarReviews, runHybridSearch } from '@/services/search/hybridSearch';
import { GoogleDriveAdapter } from '@/services/storage/googleDriveAdapter';
import { LocalOnlyAdapter } from '@/services/storage/localOnlyAdapter';
import {
  DEFAULT_SEARCH_FILTER,
  setStorageAdaptersForTest,
  useTheaterStore,
} from '@/store/useTheaterStore';
import {
  getAllReviewPhotoFileIds,
  getReviewCoverPhoto,
  hasReviewBody,
  hasTicketData,
  mergeTicketRecords,
} from '@/types/reviewHelpers';
import type { TheaterReview } from '@/types/schema';
import {
  createEmptyEmbeddingIndex,
  createEmptyTheaterDatabase,
  parseTheaterReview,
} from '@/types/validation';

function makeReview(overrides: Partial<TheaterReview> = {}): TheaterReview {
  return parseTheaterReview({
    id: overrides.id ?? 'rev-1',
    title: overrides.title ?? '조씨 고아, 복수의 씨앗',
    watchedDate: overrides.watchedDate ?? '2025-04-12',
    dateUncertain: overrides.dateUncertain,
    performancePeriod: overrides.performancePeriod,
    dateHint: overrides.dateHint,
    personalCode: overrides.personalCode ?? '12',
    showTime: overrides.showTime ?? '19:30',
    runtimeMin: overrides.runtimeMin ?? null,
    venue: overrides.venue ?? '국립극단 명동예술극장',
    selectionReason: overrides.selectionReason ?? '고선웅 연출',
    oneLiner: overrides.oneLiner ?? '비극과 해학이 교차하는 무대',
    critique: overrides.critique ?? {
      directionAndScript: '군더더기 없는 서사 전개',
      acting: '배우 앙상블이 탄탄하다',
      stagecraft: '절제된 여백의 무대',
    },
    recommendation: overrides.recommendation ?? '정통 희곡 팬에게 추천',
    recommendationStatus: overrides.recommendationStatus ?? 'recommended',
    postscripts: overrides.postscripts ?? [],
    hashtags: overrides.hashtags ?? ['조씨고아'],
    hideHashtagsOnCopy: overrides.hideHashtagsOnCopy ?? false,
    internalThemes: overrides.internalThemes ?? ['비극'],
    photoFileIds: overrides.photoFileIds,
    ticket: overrides.ticket,
    sourceMeta: overrides.sourceMeta,
    createdAt: overrides.createdAt ?? '2025-04-12T12:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2025-04-12T12:00:00.000Z',
  });
}

function makeTicketOnlyReview(overrides: Partial<TheaterReview> = {}): TheaterReview {
  return parseTheaterReview({
    id: overrides.id ?? 'ticket-rev-1',
    title: overrides.title ?? '햄릿',
    watchedDate: overrides.watchedDate ?? '2023-05-10',
    dateUncertain: overrides.dateUncertain,
    performancePeriod: overrides.performancePeriod,
    dateHint: overrides.dateHint,
    personalCode: overrides.personalCode ?? '',
    showTime: overrides.showTime ?? '19:30',
    runtimeMin: overrides.runtimeMin ?? null,
    venue: overrides.venue ?? '예술의전당 자유소극장',
    selectionReason: overrides.selectionReason ?? '',
    oneLiner: overrides.oneLiner ?? '',
    critique: overrides.critique ?? {
      directionAndScript: '',
      acting: '',
      stagecraft: '',
    },
    recommendation: overrides.recommendation ?? '',
    recommendationStatus: overrides.recommendationStatus ?? 'unspecified',
    postscripts: overrides.postscripts ?? [],
    hashtags: overrides.hashtags ?? [],
    hideHashtagsOnCopy: overrides.hideHashtagsOnCopy ?? false,
    internalThemes: overrides.internalThemes ?? [],
    photoFileIds: overrides.photoFileIds,
    ticket: overrides.ticket ?? {
      photoFileIds: ['drive-ticket-1'],
      seat: '1층 B구역 5열 12번',
      seatGrade: 'R석',
      price: 45000,
      discountType: '조기예매할인',
      bookingChannel: '인터파크',
      cast: ['김배우', '이배우'],
      production: '극단 테스트',
    },
    sourceMeta: overrides.sourceMeta ?? {
      importedFrom: 'ticket',
      postKey: 'ticket:20230510_19:30_햄릿',
    },
    createdAt: overrides.createdAt ?? '2023-05-10T12:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2023-05-10T12:00:00.000Z',
  });
}

describe('티켓 기록 스키마 · 병합 · 번들 체크포인트 · 검색 · UI 통합 검증', () => {
  let localAdapter: LocalOnlyAdapter;

  beforeEach(async () => {
    localStorage.clear();
    localAdapter = new LocalOnlyAdapter();
    setStorageAdaptersForTest({ local: localAdapter });
    useTheaterStore.setState({
      searchFilter: { ...DEFAULT_SEARCH_FILTER },
      embeddingIndex: createEmptyEmbeddingIndex(),
      toast: null,
    });
    await useTheaterStore.getState().startLocalTestMode(createEmptyTheaterDatabase());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetAuthAdapter();
  });

  it('TicketRecord Zod 스키마는 무료(0원)를 보존하고 빈 티켓은 정리하며 별점 필드를 차단한다', () => {
    const freeTicket = makeTicketOnlyReview({
      ticket: {
        seat: '자유석',
        price: 0,
        discountType: '초대권',
      },
    });
    expect(freeTicket.ticket?.price).toBe(0);
    expect(hasReviewBody(freeTicket)).toBe(false);
    expect(hasTicketData(freeTicket.ticket)).toBe(true);

    const emptyTicket = makeReview({
      ticket: { seat: '   ', price: null, cast: [] },
    });
    expect(emptyTicket.ticket).toBeUndefined();

    expect(() =>
      parseTheaterReview({
        ...makeTicketOnlyReview(),
        ticket: { seat: 'A열 1번', rating: 5 },
      }),
    ).toThrow(/별점/);

    const merged = mergeTicketRecords(
      { seat: '1열 1번', photoFileIds: ['p1'], cast: ['배우A'] },
      { seatGrade: 'R석', price: 30000, photoFileIds: ['p1', 'p2'], cast: ['배우A', '배우B'] },
    );
    expect(merged).toEqual({
      photoFileIds: ['p1', 'p2'],
      seat: '1열 1번',
      seatGrade: 'R석',
      price: 30000,
      cast: ['배우A', '배우B'],
    });
  });

  it('importDatabase(merge)는 기존 후기에 티켓만 안전 병합하고 종일반(다른 시작 시각)은 별도 기록으로 추가한다', async () => {
    const existing = makeReview({
      id: 'ig-rev-1',
      title: '조씨 고아, 복수의 씨앗',
      watchedDate: '2025-04-12',
      showTime: '19:30',
      personalCode: '2.9',
      photoFileIds: ['curtain-call-1'],
      sourceMeta: { importedFrom: 'instagram', postKey: 'ig-post-1' },
    });
    const baseDb = createEmptyTheaterDatabase();
    baseDb.reviews = [existing];
    await useTheaterStore.getState().startLocalTestMode(baseDb);

    // 1) 기존 후기와 같은 날+작품+시각 티켓(id가 달라도 매칭) -> 기존 후기에 ticket만 패치
    // 2) 같은 날+작품이지만 14:00 낮공 종일반 -> 신규 티켓 기록으로 추가
    // 3) 완전히 새로운 과거 티켓 -> 신규 티켓 기록으로 추가
    const importDb = createEmptyTheaterDatabase();
    importDb.reviews = [
      makeTicketOnlyReview({
        id: 'ticket-match-by-meta',
        title: '조씨고아',
        watchedDate: '2025-04-12',
        showTime: '19:30',
        runtimeMin: 150,
        venue: '명동예술극장',
        ticket: {
          photoFileIds: ['bundle:ticket_0001.webp'],
          seat: '1층 C열 7번',
          seatGrade: 'R석',
          price: 50000,
          bookingChannel: '예스24',
        },
        sourceMeta: { importedFrom: 'ticket', postKey: 'ticket:20250412_19:30_조씨고아' },
      }),
      makeTicketOnlyReview({
        id: 'ticket-matinee',
        title: '조씨 고아, 복수의 씨앗',
        watchedDate: '2025-04-12',
        showTime: '14:00',
        venue: '명동예술극장',
        ticket: {
          photoFileIds: ['bundle:ticket_0002.webp'],
          seat: '2층 A열 3번',
          price: 35000,
        },
        sourceMeta: { importedFrom: 'ticket', postKey: 'ticket:20250412_14:00_조씨고아' },
      }),
      makeTicketOnlyReview({
        id: 'ticket-old',
        title: '갈매기',
        watchedDate: '2022-11-03',
        showTime: '19:30',
        venue: '두산아트센터 Space111',
        ticket: {
          photoFileIds: ['bundle:ticket_0003.webp'],
          seat: 'B구역 4열 8번',
        },
        sourceMeta: { importedFrom: 'ticket', postKey: 'ticket:20221103_19:30_갈매기' },
      }),
    ];

    const res = await useTheaterStore.getState().importDatabase(importDb, 'merge');
    expect(res).toEqual({ addedCount: 2, patchedCount: 1, totalCount: 3 });

    const reviews = useTheaterStore.getState().db!.reviews;
    const patched = reviews.find((r) => r.id === 'ig-rev-1')!;
    // 기존 본문·커튼콜 사진·개인코드 100% 보존 + 티켓 병합 + 빈 runtimeMin 보충
    expect(patched.personalCode).toBe('2.9');
    expect(patched.photoFileIds).toEqual(['curtain-call-1']);
    expect(patched.critique.directionAndScript).toBe('군더더기 없는 서사 전개');
    expect(patched.runtimeMin).toBe(150);
    expect(patched.ticket?.seat).toBe('1층 C열 7번');
    expect(patched.ticket?.photoFileIds).toEqual(['bundle:ticket_0001.webp']);

    // 인스타 복사 포맷에 티켓 좌석·가격·예매처가 섞이지 않음
    const instaText = formatReviewForInstagram(patched);
    expect(instaText).not.toContain('1층 C열 7번');
    expect(instaText).not.toContain('50000');
    expect(instaText).not.toContain('예스24');

    // 대표 썸네일: 기존 후기는 커튼콜 우선, 티켓 전용 기록은 티켓 사진 폴백
    expect(getReviewCoverPhoto(patched)).toEqual({
      fileId: 'curtain-call-1',
      totalCount: 2,
      isTicketFallback: false,
    });
    const oldTicket = reviews.find((r) => r.id === 'ticket-old')!;
    expect(getReviewCoverPhoto(oldTicket)).toEqual({
      fileId: 'bundle:ticket_0003.webp',
      totalCount: 1,
      isTicketFallback: true,
    });
    expect(getAllReviewPhotoFileIds(patched)).toEqual(['curtain-call-1', 'bundle:ticket_0001.webp']);
  });

  it('uploadPhotoBundle은 ticket.photoFileIds의 bundle 마커도 치환하고 24장 초과 시 중간 체크포인트 커밋을 수행한다', async () => {
    const db = createEmptyTheaterDatabase();
    const files: File[] = [];
    for (let i = 1; i <= 26; i += 1) {
      const fname = `ticket_${String(i).padStart(4, '0')}.webp`;
      files.push(new File([`img-${i}`], fname, { type: 'image/webp' }));
      db.reviews.push(
        makeTicketOnlyReview({
          id: `t-${i}`,
          title: `연극 ${i}`,
          watchedDate: `2024-01-${String((i % 28) + 1).padStart(2, '0')}`,
          ticket: {
            photoFileIds: [`bundle:${fname}`],
            seat: `A열 ${i}번`,
          },
          sourceMeta: { importedFrom: 'ticket', postKey: `ticket:test_${i}` },
        }),
      );
    }

    await useTheaterStore.getState().startLocalTestMode(db);
    const saveDbSpy = vi.spyOn(localAdapter, 'saveDb');

    const res = await useTheaterStore.getState().uploadPhotoBundle(files);
    expect(res.uploadedCount).toBe(26);
    expect(res.linkedReviewCount).toBe(26);
    expect(res.failedFiles).toEqual([]);
    // 24장 체크포인트 1회 + 잔여 2장 최종 커밋 1회 = 최소 2회 저장
    expect(saveDbSpy.mock.calls.length).toBeGreaterThanOrEqual(2);

    const remainingBundleMarkers = useTheaterStore
      .getState()
      .db!.reviews.flatMap((r) => getAllReviewPhotoFileIds(r))
      .filter((fid) => fid.startsWith('bundle:'));
    expect(remainingBundleMarkers).toEqual([]);
  });

  it('GoogleDriveAdapter는 일시적 429/503 응답 시 지수 백오프로 재시도해 복구한다', async () => {
    const mockAuth: AuthAdapter = {
      isNative: false,
      isConfigured: () => true,
      hasValidToken: () => true,
      getAccessToken: () => 'tok',
      getTokenExpiresAt: () => Date.now() + 3600_000,
      getUserEmail: () => 'user@example.com',
      ensureAccessToken: async () => 'tok',
      signIn: async () => ({
        accessToken: 'tok',
        expiresAt: Date.now() + 3600_000,
        email: 'user@example.com',
      }),
      restoreSession: async () => null,
      invalidateToken: () => undefined,
      signOut: async () => undefined,
    };
    setAuthAdapter(mockAuth);

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('rate limit', { status: 429 }))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ modifiedTime: '2026-01-01T00:00:00.000Z', trashed: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const drive = new GoogleDriveAdapter({ retryBaseDelayMs: 0 });
    const mod = await drive.getFileModifiedTime('file-1');
    expect(mod).toBe('2026-01-01T00:00:00.000Z');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('임베딩/유사작품은 본문 없는 티켓 기록을 제외하고 로컬 하이브리드 검색은 티켓 메타(좌석·출연진·제작사)를 매칭한다', async () => {
    const fullRev = makeReview({ id: 'rev-full', title: '작품 A' });
    const ticketRev = makeTicketOnlyReview({
      id: 'rev-ticket',
      title: '작품 B',
      venue: '두산아트센터 Space111',
      ticket: {
        seat: '1층 B구역 5열 12번',
        cast: ['홍길동배우'],
        production: '창작집단 테스트',
        bookingChannel: '예스24',
      },
    });

    const status = await computeEmbeddingSyncStatus(
      [fullRev, ticketRev],
      createEmptyEmbeddingIndex(),
    );
    expect(status.total).toBe(1);
    expect(status.staleOrMissingIds).toEqual(['rev-full']);

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          model: '@cf/baai/bge-m3',
          dims: 4,
          embeddings: [[0.5, 0.5, 0.5, 0.5]],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const synced = await syncReviewEmbeddings(
      [fullRev, ticketRev],
      createEmptyEmbeddingIndex(),
      'https://demo.workers.dev',
      { fetchImpl: mockFetch },
    );
    expect(synced.generatedCount).toBe(1);
    expect(Object.keys(synced.index.records)).toEqual(['rev-full']);

    // 로컬 검색은 티켓 출연진/좌석/제작사 매칭
    const matches = runHybridSearch([fullRev, ticketRev], '홍길동배우');
    expect(matches).toHaveLength(1);
    expect(matches[0].review.id).toBe('rev-ticket');
    expect(matches[0].reasons).toContain('티켓 정보 일치');

    // 유사 작품 추천은 본문 없는 티켓 기록 제외
    const sameVenueTicket = makeTicketOnlyReview({
      id: 'rev-ticket-same-venue',
      title: '다른 작품 C',
      venue: fullRev.venue,
    });
    const similar = findSimilarReviews(fullRev, [fullRev, sameVenueTicket], synced.index, 3);
    expect(similar).toEqual([]);
  });

  it('ReviewsPage 3분할 필터, 컴팩트 티켓 카드, 상세 티켓 섹션, ComposePage 티켓 보존 및 ArchivePage 분모 보정이 동작한다', async () => {
    const fullRev = makeReview({
      id: 'rev-full',
      title: '조씨 고아, 복수의 씨앗',
      watchedDate: '2025-04-12',
      recommendationStatus: 'recommended',
      photoFileIds: ['https://example.com/curtain.webp'],
      ticket: {
        photoFileIds: ['https://example.com/ticket-full.webp'],
        seat: '1층 A열 2번',
        seatGrade: 'R석',
        price: 55000,
        bookingChannel: '국립극단',
      },
    });
    const ticketRev = makeTicketOnlyReview({
      id: 'rev-ticket-only',
      title: '오이디푸스',
      watchedDate: '2024-06-01',
      venue: '예술의전당 CJ토월극장',
      ticket: {
        photoFileIds: ['https://example.com/ticket-only.webp'],
        seat: '1층 B구역 4열 9번',
        seatGrade: 'S석',
        price: 40000,
        discountType: '재관람할인',
        bookingChannel: '인터파크',
        production: '테스트극단',
      },
    });

    const db = createEmptyTheaterDatabase();
    db.reviews = [fullRev, ticketRev];
    await useTheaterStore.getState().startLocalTestMode(db);

    // 1) 아카이브 통계 검증
    const stats = computeArchiveStats(db.reviews, { now: new Date('2025-07-01T00:00:00Z') });
    expect(stats.totalReviews).toBe(2);
    expect(stats.reviewWithBodyCount).toBe(1);
    expect(stats.ticketOnlyCount).toBe(1);
    expect(stats.ticketAttachedCount).toBe(2);

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ReviewsPage />} />
          <Route path="/compose" element={<ComposePage />} />
          <Route path="/archive" element={<ArchivePage />} />
        </Routes>
      </MemoryRouter>,
    );

    // 2) 3분할 필터 칩 노출 및 티켓 기록 필터링
    const filterGroup = screen.getByRole('group', { name: '기록 유형 필터' });
    expect(within(filterGroup).getByRole('button', { name: /전체 2/ })).toBeInTheDocument();
    expect(within(filterGroup).getByRole('button', { name: /후기만 1/ })).toBeInTheDocument();
    expect(within(filterGroup).getByRole('button', { name: /티켓 기록 1/ })).toBeInTheDocument();

    await user.click(within(filterGroup).getByRole('button', { name: /티켓 기록 1/ }));
    expect(screen.getByText('오이디푸스')).toBeInTheDocument();
    expect(screen.queryByText('조씨 고아, 복수의 씨앗')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '후기 쓰기' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '복사' })).not.toBeInTheDocument();

    // 3) 티켓 기록 상세 시트 열기 -> 티켓 사진만 노출(상세 정보 접힘) → 옆 영역 클릭 시 기타 티켓 정보 펼침 확인
    await user.click(screen.getByRole('button', { name: '오이디푸스' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('등록된 티켓')).toBeInTheDocument();
    expect(within(dialog).getByAltText('오이디푸스 티켓 사진 1')).toBeInTheDocument();
    expect(within(dialog).queryByText(/S석 · 1층 B구역 4열 9번/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText('40,000원')).not.toBeInTheDocument();
    expect(within(dialog).getByText('티켓으로 등록된 관람 기록입니다')).toBeInTheDocument();

    const ticketToggle = within(dialog).getByRole('button', { name: /등록된 티켓/ });
    expect(ticketToggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(ticketToggle);
    expect(ticketToggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByText(/S석 · 1층 B구역 4열 9번/)).toBeInTheDocument();
    expect(within(dialog).getByText('40,000원')).toBeInTheDocument();

    // 4) 상세 시트에서 '후기 작성하기' 클릭 -> ComposePage 편집 진입 후 한줄평 추가 저장 시 티켓 보존 확인
    const writeButtons = within(dialog).getAllByRole('button', { name: '후기 작성하기' });
    await user.click(writeButtons[0]);

    await waitFor(() => {
      expect(screen.getByDisplayValue('오이디푸스')).toBeInTheDocument();
    });
    // 티켓 전용 기록에서 진입 시 자유 메모 모드에서 티켓 참조 스트립 확인 후 항목별 편집 탭으로 전환
    expect(screen.getByText(/1층 B구역 4열 9번/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /항목별 편집/ }));

    // 티켓 섹션 자동 확장 및 기존 좌석 보존 확인
    expect(screen.getByDisplayValue('1층 B구역 4열 9번')).toBeInTheDocument();

    const oneLinerInput = screen.getByLabelText(/5\. 한줄평/);
    await user.type(oneLinerInput, '뒤늦게 덧붙이는 강렬한 한줄평');
    await user.click(screen.getByRole('button', { name: /^저장$/ }));

    await waitFor(() => {
      const updated = useTheaterStore.getState().db!.reviews.find((r) => r.id === 'rev-ticket-only')!;
      expect(updated.oneLiner).toBe('뒤늦게 덧붙이는 강렬한 한줄평');
      expect(updated.ticket?.seat).toBe('1층 B구역 4열 9번');
      expect(updated.ticket?.price).toBe(40000);
      expect(hasReviewBody(updated)).toBe(true);
    });
  });

  it('ArchivePage는 추천 성향 분포 비율을 후기 작성본 분모로 계산해 티켓 기록으로 인한 왜곡을 방지한다', async () => {
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      makeReview({ id: 'r1', recommendationStatus: 'recommended' }),
      makeTicketOnlyReview({ id: 't1', title: '티켓1' }),
      makeTicketOnlyReview({ id: 't2', title: '티켓2' }),
      makeTicketOnlyReview({ id: 't3', title: '티켓3' }),
    ];
    await useTheaterStore.getState().startLocalTestMode(db);

    render(
      <MemoryRouter initialEntries={['/archive']}>
        <ArchivePage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/후기 1 · 티켓 3/)).toBeInTheDocument();
    expect(screen.getByText('후기 1편 기준')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /추천 1편 \(100%\)/ })).toBeInTheDocument();
  });

  it('ReviewsPage 상세 필터 패널은 긴 옵션이 있어도 모바일에서 가로로 넘치지 않도록 grid-cols-1 및 w-full min-w-0 max-w-full 제약을 유지한다', async () => {
    const user = userEvent.setup();
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      makeReview({
        id: 'long-venue-rev',
        venue: '매우 긴 복합 공연장 이름 테스트 아주 긴 소극장 제3관 별관 스튜디오',
        selectionReason: '극단 아주 긴 이름의 연극 제작사 · 연출가 홍길동 · 배우 다수 출연',
      }),
    ];
    await useTheaterStore.getState().startLocalTestMode(db);

    render(
      <MemoryRouter initialEntries={['/']}>
        <ReviewsPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /필터 · 정렬/ }));
    const venueSelect = screen.getByLabelText('공연장 필터');
    const gridPanel = venueSelect.parentElement!;
    expect(gridPanel.className).toContain('grid-cols-1');
    expect(gridPanel.className).toContain('overflow-hidden');

    for (const sel of Array.from(gridPanel.querySelectorAll('select'))) {
      expect(sel.className).toContain('w-full');
      expect(sel.className).toContain('min-w-0');
      expect(sel.className).toContain('max-w-full');
    }
  });

  it('Plan A: dateUncertain 기록은 빈 watchedDate를 허용하고 월/요일/시간대 통계를 왜곡하지 않는다', () => {
    // 1. 일반 기록은 빈 watchedDate 거부
    expect(() =>
      parseTheaterReview({
        ...makeReview({ id: 'strict-empty-date' }),
        watchedDate: '',
        dateUncertain: false,
      }),
    ).toThrow(/관람일/);

    // 2. dateUncertain: true 기록은 공연 시작일 또는 빈 watchedDate 모두 허용
    const withRunStart = makeReview({
      id: 'uncertain-run',
      title: '2010 야메의사',
      watchedDate: '2010-08-19',
      dateUncertain: true,
      performancePeriod: '2010.08.19 ~ 2010.09.12',
      showTime: '',
      venue: '선돌극장',
      critique: { directionAndScript: '', acting: '', stagecraft: '' },
      recommendationStatus: 'unspecified',
    });
    const yearUnknown = makeReview({
      id: 'uncertain-nodate',
      title: '더라인',
      watchedDate: '',
      dateUncertain: true,
      performancePeriod: '기간 미상',
      showTime: '',
      venue: '설치극장 정미소',
      critique: { directionAndScript: '', acting: '', stagecraft: '' },
      recommendationStatus: 'unspecified',
    });
    const confirmed = makeReview({
      id: 'confirmed-normal',
      title: '확정 공연',
      watchedDate: '2026-04-10', // 금요일
      showTime: '19:30',
      venue: '선돌극장',
    });

    const stats = computeArchiveStats([confirmed, withRunStart, yearUnknown]);
    expect(stats.totalReviews).toBe(3);
    expect(stats.uniqueTitles).toBe(3);
    // 연도 추이에는 연도가 확인된 2건만 집계 (빈 연도 막대 미생성)
    expect(stats.yearlyCounts).toEqual([
      { year: '2010', count: 1 },
      { year: '2026', count: 1 },
    ]);
    // 월별·요일별·시간대 통계는 확정 기록 1건만 집계 (dateUncertain 2건 제외)
    expect(stats.monthlyCounts.reduce((acc, m) => acc + m.count, 0)).toBe(1);
    expect(stats.monthlyCounts[3].count).toBe(1); // 4월
    expect(stats.weekdayCounts.reduce((acc, w) => acc + w.count, 0)).toBe(1);
    expect(stats.timeSlotCounts).toEqual({ matinee: 0, evening: 1, other: 0 });
  });

  it('Plan A: ReviewsPage 날짜 미확정 필터·배지·공연기간 표시 및 ComposePage에서 날짜 확정 전환이 동작한다', async () => {
    const user = userEvent.setup();
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      makeReview({
        id: 'confirmed-1',
        title: '확정 연극',
        watchedDate: '2026-04-10',
        venue: '명동예술극장',
      }),
      makeReview({
        id: 'uncertain-1',
        title: '기간만 아는 연극',
        watchedDate: '2010-08-19',
        dateUncertain: true,
        performancePeriod: '2010.08.19 ~ 2010.09.12',
        dateHint: '시간표: 평일 8시 / 토 3·6시\n참고 출처: https://example.com/play',
        personalCode: '',
        showTime: '',
        venue: '선돌극장',
        critique: { directionAndScript: '', acting: '', stagecraft: '' },
        recommendationStatus: 'unspecified',
        ticket: { seat: 'B-05' },
      }),
    ];
    // dateHint는 인스타 복사 텍스트에 포함되지 않는다
    expect(formatReviewForInstagram(db.reviews[1])).not.toContain('시간표: 평일 8시');
    await useTheaterStore.getState().startLocalTestMode(db);

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ReviewsPage />} />
          <Route path="/compose" element={<ComposePage />} />
        </Routes>
      </MemoryRouter>,
    );

    // 카드에 공연기간이 표시되고, 정리용 '날짜 미확정만 보기'는 '필터 · 정렬' 패널 안에서 필터링
    expect(screen.getByText('2010.08.19 ~ 2010.09.12')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /날짜 미확정 1/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /필터 · 정렬/ }));
    await user.click(screen.getByLabelText(/날짜 미확정만 보기 \(1\)/));
    expect(screen.getByText('기간만 아는 연극')).toBeInTheDocument();
    expect(screen.queryByText('확정 연극')).not.toBeInTheDocument();

    // 상세 시트에서 날짜 추적 힌트 및 클릭 가능한 링크 확인 후 '날짜 입력하기' CTA로 편집 진입
    await user.click(screen.getByRole('button', { name: '기간만 아는 연극' }));
    expect(screen.getByText('날짜 추적 힌트')).toBeInTheDocument();
    expect(screen.getByText(/시간표: 평일 8시/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'https://example.com/play' })).toHaveAttribute(
      'href',
      'https://example.com/play',
    );
    await user.click(screen.getByRole('button', { name: '날짜 입력하기' }));

    await waitFor(() => {
      expect(screen.getByLabelText(/관람일 미확정/)).toBeChecked();
    });
    expect(screen.getByLabelText(/공연기간 참고/)).toHaveValue('2010.08.19 ~ 2010.09.12');
    expect(screen.getByLabelText(/날짜 추적 힌트/)).toHaveValue(
      '시간표: 평일 8시 / 토 3·6시\n참고 출처: https://example.com/play',
    );

    const dateInput = screen.getByLabelText(/2-a\. 관람일/);
    await user.clear(dateInput);
    await user.type(dateInput, '2010-08-25');
    await user.click(screen.getByLabelText(/관람일 미확정/));
    await user.click(screen.getAllByRole('button', { name: /^저장$/ })[0]);

    await waitFor(() => {
      const updated = useTheaterStore.getState().db?.reviews.find((r) => r.id === 'uncertain-1');
      expect(updated?.watchedDate).toBe('2010-08-25');
      expect(updated?.dateUncertain).toBeUndefined();
      expect(updated?.dateHint).toContain('시간표: 평일 8시');
    });
  });

  it('연도가 5개 이상이면 최근 2년만 빠른 칩으로 두고 이전 연도는 드롭다운(편수 포함)으로 압축한다', async () => {
    const user = userEvent.setup();
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      makeReview({ id: 'y-2026', title: '2026년 공연', watchedDate: '2026-03-01' }),
      makeReview({ id: 'y-2025', title: '2025년 공연', watchedDate: '2025-05-01' }),
      makeReview({ id: 'y-2024', title: '2024년 공연', watchedDate: '2024-06-01' }),
      makeReview({ id: 'y-2015', title: '2015년 공연', watchedDate: '2015-07-01' }),
      makeReview({ id: 'y-2010-a', title: '2010년 공연 A', watchedDate: '2010-08-01' }),
      makeReview({ id: 'y-2010-b', title: '2010년 공연 B', watchedDate: '2010-09-01' }),
    ];
    await useTheaterStore.getState().startLocalTestMode(db);

    render(
      <MemoryRouter initialEntries={['/']}>
        <ReviewsPage />
      </MemoryRouter>,
    );

    // 최근 2년(2026, 2025)만 빠른 칩으로 노출되고, 2010은 칩 대신 이전 연도 드롭다운에 위치
    expect(screen.getByRole('button', { name: '2026' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2025' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '2010' })).not.toBeInTheDocument();

    const olderSelect = screen.getByLabelText('이전 연도 선택');
    expect(within(olderSelect).getByRole('option', { name: '2010년 (2편)' })).toBeInTheDocument();
    expect(within(olderSelect).getByRole('option', { name: '2024년 (1편)' })).toBeInTheDocument();

    await user.selectOptions(olderSelect, '2010');
    expect(screen.getByText('2010년 공연 A')).toBeInTheDocument();
    expect(screen.getByText('2010년 공연 B')).toBeInTheDocument();
    expect(screen.queryByText('2026년 공연')).not.toBeInTheDocument();
  });

  it('상세 시트에서 티켓 섹션은 후기 본문 뒤쪽에 배치되며, 사진 그리드 전환·큰 사진 캐러셀·티켓 사진 확대·옆 영역 토글이 동작한다', async () => {
    const user = userEvent.setup();
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      makeReview({
        id: 'rev-ticket-after-body',
        title: '조씨 고아, 복수의 씨앗',
        watchedDate: '2025-04-12',
        oneLiner: '가슴을 울리는 비극의 무게',
        critique: {
          directionAndScript: '고선웅 연출의 절제된 리듬이 인상 깊었다.',
          acting: '하성광의 호흡이 끝까지 무대를 지탱했다.',
          stagecraft: '여백을 살린 무대 구성이 돋보였다.',
        },
        hashtags: ['조씨고아', '명동예술극장'],
        photoFileIds: ['https://example.com/curtain-1.webp', 'https://example.com/curtain-2.webp'],
        ticket: {
          photoFileIds: ['https://example.com/ticket-main.webp'],
          seat: '1층 A구역 2열 5번',
          seatGrade: 'R석',
          price: 55000,
          discountType: '조기예매',
          bookingChannel: '국립극단',
          production: '국립극단',
          cast: ['하성광', '정진각'],
          seatNote: '1층 앞열이라 표정이 생생함',
        },
      }),
    ];
    await useTheaterStore.getState().startLocalTestMode(db);

    render(
      <MemoryRouter initialEntries={['/']}>
        <ReviewsPage />
      </MemoryRouter>,
    );

    // 0) 홈 피드 '사진 그리드 보기' 전환 -> 인스타형 타일 클릭으로 상세 시트 열기
    await user.click(screen.getByRole('button', { name: '사진 그리드 보기' }));
    const gridList = screen.getByRole('list', { name: '사진 그리드 피드' });
    await user.click(within(gridList).getByRole('button', { name: '조씨 고아, 복수의 씨앗 상세 열기' }));
    const detailDialog = screen.getByRole('dialog');

    // 1) 상세 시트 상단 큰 사진 캐러셀(1 / 2) 노출 확인 + 티켓 섹션은 후기 본문 뒤쪽에 배치
    const carousel = within(detailDialog).getByLabelText('관극 사진 캐러셀');
    expect(within(carousel).getByAltText('조씨 고아, 복수의 씨앗 사진 1')).toBeInTheDocument();
    expect(within(detailDialog).getByText('1 / 2')).toBeInTheDocument();

    const oneLinerEl = within(detailDialog).getByText(/가슴을 울리는 비극의 무게/);
    const hashtagEl = within(detailDialog).getByText('#조씨고아');
    const ticketSection = within(detailDialog).getByRole('region', { name: '등록된 티켓' });
    expect(
      Boolean(oneLinerEl.compareDocumentPosition(ticketSection) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
    expect(
      Boolean(hashtagEl.compareDocumentPosition(ticketSection) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // 2) 기본 접힘 상태: 티켓 사진만 노출되고 기타 티켓 정보(좌석·결제 금액·예매처·출연·시야 메모)는 숨김
    const ticketImg = within(ticketSection).getByAltText('조씨 고아, 복수의 씨앗 티켓 사진 1');
    expect(ticketImg).toBeInTheDocument();
    expect(within(ticketSection).queryByText(/R석 · 1층 A구역 2열 5번/)).not.toBeInTheDocument();
    expect(within(ticketSection).queryByText('55,000원')).not.toBeInTheDocument();
    expect(within(ticketSection).queryByText('1층 앞열이라 표정이 생생함')).not.toBeInTheDocument();

    // 3) 티켓 사진 클릭 -> PhotoLightbox 확대 열림 (상세 정보는 계속 접힘 유지)
    await user.click(ticketImg);
    const closeLightboxBtn = await screen.findByRole('button', { name: '사진 닫기' });
    expect(closeLightboxBtn).toBeInTheDocument();
    expect(within(ticketSection).queryByText('55,000원')).not.toBeInTheDocument();

    await user.click(closeLightboxBtn);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '사진 닫기' })).not.toBeInTheDocument();
    });

    // 4) 사진 옆 영역 클릭 -> 기타 티켓 정보 및 좌석 시야 메모 펼침 / 재클릭 시 접힘
    const toggleBtn = within(ticketSection).getByRole('button', { name: /기타 티켓 정보 보기/ });
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(within(ticketSection).getByText(/R석 · 1층 A구역 2열 5번/)).toBeInTheDocument();
    expect(within(ticketSection).getByText('55,000원')).toBeInTheDocument();
    expect(within(ticketSection).getByText('조기예매')).toBeInTheDocument();
    expect(within(ticketSection).getByText('하성광, 정진각')).toBeInTheDocument();
    expect(within(ticketSection).getByText('1층 앞열이라 표정이 생생함')).toBeInTheDocument();

    await user.click(within(ticketSection).getByRole('button', { name: /기타 티켓 정보 접기/ }));
    expect(within(ticketSection).queryByText('55,000원')).not.toBeInTheDocument();
  });
});
