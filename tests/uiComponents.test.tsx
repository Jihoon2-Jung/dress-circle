import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promotePhotoToCover, reorderPhotoIds } from '@/components/common/SortablePhotoGrid';
import { ArchivePage } from '@/pages/ArchivePage';
import { ComposePage } from '@/pages/ComposePage';
import { ReviewsPage } from '@/pages/ReviewsPage';
import { SettingsPage } from '@/pages/SettingsPage';
import * as imageProcessor from '@/services/media/imageProcessor';
import * as photoPicker from '@/services/media/photoPicker';
import { LocalOnlyAdapter } from '@/services/storage/localOnlyAdapter';
import { setStorageAdaptersForTest, useTheaterStore } from '@/store/useTheaterStore';
import { createEmptyTheaterDatabase, parseTheaterReview } from '@/types/validation';

function seedSampleDb() {
  const db = createEmptyTheaterDatabase();
  db.reviews = [
    parseTheaterReview({
      id: 'ui-rev-1',
      title: '조씨 고아, 복수의 씨앗',
      watchedDate: '2026-04-10',
      personalCode: '2.9',
      showTime: '19:30',
      runtimeMin: 120,
      venue: '명동예술극장',
      selectionReason: '국립극단 고선웅 연출',
      oneLiner: '호쾌한 리듬과 비극의 균형',
      critique: {
        directionAndScript: '장면 전환과 템포가 매끄럽다.',
        acting: '배우들의 앙상블이 뛰어났다.',
        stagecraft: '붉은 천과 조명이 강렬하다.',
      },
      recommendation: '한국 연극 입문자에게도 추천한다.',
      recommendationStatus: 'recommended',
      postscripts: ['커튼콜 박수가 오래 이어졌다.'],
      hashtags: ['조씨고아', '명동예술극장'],
      hideHashtagsOnCopy: false,
      internalThemes: ['비극', '고전각색'],
      createdAt: '2026-04-10T12:00:00.000Z',
      updatedAt: '2026-04-10T12:00:00.000Z',
    }),
    parseTheaterReview({
      id: 'ui-rev-2',
      title: '어둠 속의 빛',
      watchedDate: '2026-03-12',
      personalCode: '11',
      showTime: '20:00',
      runtimeMin: null,
      venue: '대학로극장 쿼드',
      selectionReason: '신작 쇼케이스',
      oneLiner: '',
      critique: {
        directionAndScript: '중반 전개가 다소 아쉬웠다.',
        acting: '',
        stagecraft: '',
      },
      recommendation: '다듬어진 본공연을 기다려 본다.',
      recommendationStatus: 'not_recommended',
      postscripts: [],
      hashtags: ['어둠속의빛', '대학로극장쿼드'],
      hideHashtagsOnCopy: true,
      internalThemes: ['아쉬움', '쇼케이스'],
      createdAt: '2026-03-12T12:00:00.000Z',
      updatedAt: '2026-03-12T12:00:00.000Z',
    }),
  ];
  return db;
}

describe('UI 컴포넌트 통합 테스트 (ComposePage & ReviewsPage)', () => {
  beforeEach(async () => {
    setStorageAdaptersForTest({ local: new LocalOnlyAdapter() });
    await useTheaterStore.getState().signOutAndReset();
    await useTheaterStore.getState().startLocalTestMode(seedSampleDb());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ComposePage에서 9단 구조 입력 및 해시태그 생략 토글이 실시간 인스타 미리보기에 즉시 반영된다', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/compose']}>
        <ComposePage />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText(/1\. 연극 제목/), '무대 위의 침묵');
    const dateInput = screen.getByLabelText(/2-a\. 관람일/);
    await user.clear(dateInput);
    await user.type(dateInput, '2026-05-20');
    await user.type(screen.getByLabelText(/2-b\. 개인코드/), '3.5');
    await user.type(screen.getByLabelText(/런타임/), '105');
    await user.type(screen.getByLabelText(/3\. 공연장명/), '대학로 예시홀');
    await user.type(screen.getByLabelText(/6-① 연출/), '단단한 서사 구조.');
    await user.type(screen.getByLabelText(/추천 여부 및 추천 대상/), '대화극 팬에게 추천.');

    await user.click(screen.getByRole('button', { name: /부록 줄 추가/ }));
    await user.type(screen.getByLabelText('부록 1'), '프로그램북 추천.');

    await user.click(screen.getByRole('button', { name: /#작품명 #극장명 자동 채움/ }));

    const preview = screen.getByTestId('instagram-preview-text');
    expect(preview.textContent).toContain('20260520-3.5 19:30 (105분)');
    // 추천이 부록보다 먼저 배치되는지 검증
    const textBeforeToggle = preview.textContent ?? '';
    expect(textBeforeToggle.indexOf('대화극 팬에게 추천.')).toBeLessThan(
      textBeforeToggle.indexOf('+ 프로그램북 추천.'),
    );
    expect(textBeforeToggle).toContain('+ 프로그램북 추천.\n#무대위의침묵 #대학로예시홀');

    // 부정적 후기 해시태그 생략 스위치 ON
    const hideSwitch = screen.getByRole('switch', { name: /복사 시 해시태그 생략/ });
    await user.click(hideSwitch);

    expect(preview.textContent).not.toContain('#무대위의침묵');
    expect(preview.textContent).toContain('+ 프로그램북 추천.');

    // UI에 '9단' 문구 및 별점·점수 입력 UI가 노출되지 않는지 확인
    expect(screen.queryByText(/9단/)).not.toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/별점|평점|점수/)).not.toBeInTheDocument();
    expect(preview.textContent).not.toContain('★');
  });

  it('ReviewsPage에서 초성 검색(ㅈㅆㄱㅇ) 및 상세 시트 열람·삭제 모달이 동작한다', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <ReviewsPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('조씨 고아, 복수의 씨앗')).toBeInTheDocument();
    expect(screen.getByText('어둠 속의 빛')).toBeInTheDocument();

    // 초성 검색
    const searchInput = screen.getByLabelText('관극 후기 검색');
    await user.type(searchInput, 'ㅈㅆㄱㅇ');

    await waitFor(() => {
      expect(screen.getByText('조씨 고아, 복수의 씨앗')).toBeInTheDocument();
      expect(screen.queryByText('어둠 속의 빛')).not.toBeInTheDocument();
    });

    // 카드 하단 '복사' 버튼: '인스타 복사' 대신 '복사' 표시, 줄바꿈 방지(whitespace-nowrap · shrink-0 · 고정 min-w)
    const copyBtn = screen.getByRole('button', { name: '복사' });
    expect(copyBtn.className).toContain('whitespace-nowrap');
    expect(copyBtn.className).toContain('shrink-0');
    expect(copyBtn.className).toContain('min-w-[82px]');
    expect(screen.queryByRole('button', { name: /인스타 복사/ })).not.toBeInTheDocument();

    // 상세 시트 열기
    await user.click(screen.getByRole('button', { name: '상세 보기' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('연출 · 희곡 · 연극 전반')).toBeInTheDocument();
    expect(screen.getByText('커튼콜 박수가 오래 이어졌다.')).toBeInTheDocument();

    // 삭제 버튼 클릭 시 앱 내 ConfirmDialog 호출
    await user.click(screen.getByRole('button', { name: '삭제' }));
    expect(screen.getByText('관극 후기 삭제')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '삭제하기' }));

    await waitFor(() => {
      expect(useTheaterStore.getState().db?.reviews).toHaveLength(1);
    });
  });

  it('ArchivePage에서 복합 공연장 트리, 3탭 인사이트, N차 제목 정밀 필터 및 날짜 칩 바로 열람이 동작한다', async () => {
    const db = createEmptyTheaterDatabase();
    const baseReviews = Array.from({ length: 12 }, (_, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      return parseTheaterReview({
        id: `arc-rev-${num}`,
        title: `테스트 작품 ${num}`,
        watchedDate: `2026-01-${num}`,
        personalCode: String(idx + 1),
        showTime: '19:30',
        venue: `독립극장_${num}`,
        selectionReason: '극단 시범',
        critique: { directionAndScript: '메모', acting: '', stagecraft: '' },
        recommendationStatus: 'recommended',
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: ['조명연출'],
        createdAt: `2026-01-${num}T10:00:00.000Z`,
        updatedAt: `2026-01-${num}T10:00:00.000Z`,
      });
    });

    // 복합 공연장 트리 (LG아트센터 U+스테이지 / 시그니처홀) + N차 부제 변형('태양' vs 전혀 다른 '한밤의 태양빛')
    db.reviews = [
      ...baseReviews,
      parseTheaterReview({
        id: 'rev-sun-1',
        title: '태양',
        watchedDate: '2026-02-01',
        personalCode: '13',
        showTime: '15:00',
        venue: 'LG아트센터 U+스테이지',
        selectionReason: '극단 시범',
        critique: { directionAndScript: '1회차 관람', acting: '', stagecraft: '' },
        recommendationStatus: 'mixed',
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: ['비극'],
        createdAt: '2026-02-01T10:00:00.000Z',
        updatedAt: '2026-02-01T10:00:00.000Z',
      }),
      parseTheaterReview({
        id: 'rev-sun-2',
        title: '태양 - 고양',
        watchedDate: '2026-03-01',
        personalCode: '14',
        showTime: '19:30',
        venue: 'LG아트센터 시그니처홀',
        selectionReason: '극단 여행자',
        critique: { directionAndScript: '2회차 관람', acting: '', stagecraft: '' },
        recommendationStatus: 'recommended',
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: ['비극'],
        createdAt: '2026-03-01T10:00:00.000Z',
        updatedAt: '2026-03-01T10:00:00.000Z',
      }),
      parseTheaterReview({
        id: 'rev-other-sun',
        title: '다른 연극',
        watchedDate: '2026-03-10',
        personalCode: '15',
        showTime: '19:30',
        venue: '대학로극장 쿼드',
        selectionReason: '극단 다른곳',
        critique: { directionAndScript: '본문에 태양이라는 단어가 들어가지만 다른 작품이다.', acting: '', stagecraft: '' },
        recommendationStatus: 'recommended',
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: ['코미디'],
        createdAt: '2026-03-10T10:00:00.000Z',
        updatedAt: '2026-03-10T10:00:00.000Z',
      }),
    ];

    await useTheaterStore.getState().startLocalTestMode(db);
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/archive']}>
        <ArchivePage />
      </MemoryRouter>,
    );

    // 1. 복합 공연장 트리 확인 (기본은 세부 홀 접힘 -> 펼치기 클릭 시 U+스테이지 / 시그니처홀 노출)
    expect(screen.getByText('LG아트센터')).toBeInTheDocument();
    expect(screen.queryByText(/↳ U\+스테이지/)).not.toBeInTheDocument();
    expect(screen.queryByText(/↳ 시그니처홀/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'LG아트센터 세부 홀 펼치기' }));
    expect(screen.getByText(/↳ U\+스테이지/)).toBeInTheDocument();
    expect(screen.getByText(/↳ 시그니처홀/)).toBeInTheDocument();

    // 더보기로 1회 방문 공연장까지 펼치기
    await user.click(screen.getByRole('button', { name: /더보기 \(1회 방문 포함 나머지/ }));
    expect(screen.getByText('대학로극장 쿼드')).toBeInTheDocument();

    // 2. 3-D 관극 인사이트 3탭 전환 (추천·테마 -> 단골 극단·창작진 -> 요일·시간)
    await user.click(screen.getByRole('button', { name: '단골 극단·창작진' }));
    expect(screen.getByText('극단 시범')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '요일·시간' }));
    expect(screen.getByText('요일별 관극 분포')).toBeInTheDocument();

    // 3. 'N차 재관람 작품'(연대기 문구 없음) 확인 & 클릭 시 titleGroupKey 정밀 필터 검증
    expect(screen.getByRole('heading', { name: 'N차 재관람 작품' })).toBeInTheDocument();
    expect(screen.queryByText(/연대기/)).not.toBeInTheDocument();

    await user.click(screen.getByText('태양'));
    expect(useTheaterStore.getState().searchFilter.titleGroupKey).toBe('태양');
    expect(useTheaterStore.getState().searchFilter.query).toBe('');
  });

  it('ReviewsPage에서 titleGroupKey 필터가 다른 연극을 제외하고, ?review= 파라미터로 상세 시트를 바로 연다', async () => {
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      parseTheaterReview({
        id: 'sun-1',
        title: '태양',
        watchedDate: '2026-02-01',
        personalCode: '1',
        showTime: '15:00',
        venue: 'LG아트센터 U+스테이지',
        selectionReason: '극단 시범',
        critique: { directionAndScript: '태양 1회차', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        createdAt: '2026-02-01T10:00:00.000Z',
        updatedAt: '2026-02-01T10:00:00.000Z',
      }),
      parseTheaterReview({
        id: 'sun-2',
        title: '태양 - 수원',
        watchedDate: '2026-03-01',
        personalCode: '2',
        showTime: '19:30',
        venue: '경기아트센터 소극장',
        selectionReason: '극단 시범',
        critique: { directionAndScript: '태양 2회차', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        createdAt: '2026-03-01T10:00:00.000Z',
        updatedAt: '2026-03-01T10:00:00.000Z',
      }),
      parseTheaterReview({
        id: 'unrelated',
        title: '완전 다른 작품',
        watchedDate: '2026-03-10',
        personalCode: '3',
        showTime: '19:30',
        venue: '대학로극장 쿼드',
        selectionReason: '극단 다른곳',
        critique: { directionAndScript: '본문에 태양이라는 단어가 들어가지만 다른 연극이다.', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        createdAt: '2026-03-10T10:00:00.000Z',
        updatedAt: '2026-03-10T10:00:00.000Z',
      }),
    ];

    await useTheaterStore.getState().startLocalTestMode(db);
    useTheaterStore.getState().setSearchFilter({
      titleGroupKey: '태양',
      titleGroupLabel: '태양',
    });

    render(
      <MemoryRouter initialEntries={['/?review=sun-2']}>
        <ReviewsPage />
      </MemoryRouter>,
    );

    expect(screen.getAllByText('태양').length).toBeGreaterThan(0);
    expect(screen.getAllByText('태양 - 수원').length).toBeGreaterThan(0);
    expect(screen.queryByText('완전 다른 작품')).not.toBeInTheDocument();
    // ?review=sun-2 로 상세 시트 자동 오픈
    const detailDialog = screen.getByRole('dialog');
    expect(detailDialog).toBeInTheDocument();
    expect(within(detailDialog).getByText('태양 2회차')).toBeInTheDocument();
  });

  it('ComposePage에서 AI 글 붙여넣기 자동 채움 모달이 JSON을 읽어 9단 폼과 미리보기를 채운다', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/compose']}>
        <ComposePage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /AI 글 붙여넣기 자동 채움/ }));
    const pasteArea = screen.getByLabelText('붙여넣기 입력 영역');
    await user.click(pasteArea);
    await user.paste(
      JSON.stringify({
        title: 'AI 정제 연극',
        watchedDate: '2026-06-15',
        personalCode: '7.2',
        showTime: '19:30',
        runtimeMin: 95,
        venue: '대학로극장 쿼드',
        selectionReason: '극단 시범',
        oneLiner: '간결하고 날카로운 무대',
        critique: {
          directionAndScript: '구성이 치밀했다.',
          acting: '배우 발성이 또렷했다.',
          stagecraft: '조명 전환이 돋보였다.',
        },
        recommendation: '소극장 밀도극 팬에게 추천.',
        recommendationStatus: 'recommended',
        postscripts: ['프로그램북 구매 가능'],
        hashtags: ['AI정제연극', '대학로극장쿼드'],
        hideHashtagsOnCopy: false,
        internalThemes: ['조명연출'],
      }),
    );

    await user.click(screen.getByRole('button', { name: /폼에 자동 채우기/ }));

    const preview = screen.getByTestId('instagram-preview-text');
    expect(preview.textContent).toContain('AI 정제 연극');
    expect(preview.textContent).toContain('20260615-7.2 19:30 (95분)');
    expect(preview.textContent).toContain('+ 프로그램북 구매 가능\n#AI정제연극 #대학로극장쿼드');
  });

  it('SettingsPage에서 공연장 띄어쓰기 중복을 1클릭으로 일괄 병합한다', async () => {
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      parseTheaterReview({
        id: 'v1',
        title: '작품 1',
        watchedDate: '2026-01-01',
        personalCode: '1',
        showTime: '19:30',
        venue: '경기아트센터 소극장',
        selectionReason: '',
        critique: { directionAndScript: '메모', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
      }),
      parseTheaterReview({
        id: 'v2',
        title: '작품 2',
        watchedDate: '2026-01-02',
        personalCode: '2',
        showTime: '19:30',
        venue: '경기아트센터 소극장',
        selectionReason: '',
        critique: { directionAndScript: '메모', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        createdAt: '2026-01-02T10:00:00.000Z',
        updatedAt: '2026-01-02T10:00:00.000Z',
      }),
      parseTheaterReview({
        id: 'v3',
        title: '작품 3',
        watchedDate: '2026-01-03',
        personalCode: '3',
        showTime: '19:30',
        venue: '경기아트센터소극장',
        selectionReason: '',
        critique: { directionAndScript: '메모', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        createdAt: '2026-01-03T10:00:00.000Z',
        updatedAt: '2026-01-03T10:00:00.000Z',
      }),
    ];

    await useTheaterStore.getState().startLocalTestMode(db);
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage />
      </MemoryRouter>,
    );

    // 4개 설정 섹션이 기본 접힘 상태인지 확인
    const dataTransferToggle = screen.getByRole('button', {
      name: /데이터 가져오기 · 내보내기/,
    });
    const semanticToggle = screen.getByRole('button', {
      name: /맥락 추천 검색 설정/,
    });
    const venueMergeToggle = screen.getByRole('button', {
      name: /공연장 표기 일괄 정리 · 병합/,
    });
    const integrityToggle = screen.getByRole('button', {
      name: /중복 · 정합성 점검/,
    });
    expect(dataTransferToggle).toHaveAttribute('aria-expanded', 'false');
    expect(semanticToggle).toHaveAttribute('aria-expanded', 'false');
    expect(venueMergeToggle).toHaveAttribute('aria-expanded', 'false');
    expect(integrityToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('띄어쓰기·표기 중복')).not.toBeInTheDocument();

    // 공연장 표기 정리·병합 섹션을 펼친 뒤 1클릭 일괄 병합 실행
    await user.click(venueMergeToggle);
    expect(venueMergeToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('띄어쓰기·표기 중복')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '표기 통일 실행' }));
    const confirmDialog = screen.getByRole('dialog');
    await user.click(within(confirmDialog).getByRole('button', { name: '일괄 변경' }));

    await waitFor(() => {
      const venues = useTheaterStore.getState().db?.reviews.map((r) => r.venue) ?? [];
      expect(venues.every((v) => v === '경기아트센터 소극장')).toBe(true);
    });

    // 다시 접으면 본문이 숨겨지는지 확인
    await user.click(venueMergeToggle);
    expect(venueMergeToggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('사진 없는 후기 알림 배너·필터·카드/상세 바로 올리기 유도가 동작하고 업로드 후 배너가 사라진다', async () => {
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      parseTheaterReview({
        id: 'photo-has-1',
        title: '사진 있는 연극',
        watchedDate: '2026-04-02',
        personalCode: '1',
        showTime: '19:30',
        venue: '명동예술극장',
        selectionReason: '극단 시범',
        critique: { directionAndScript: '사진이 등록된 후기', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        photoFileIds: ['existing-photo-1'],
        createdAt: '2026-04-02T10:00:00.000Z',
        updatedAt: '2026-04-02T10:00:00.000Z',
      }),
      parseTheaterReview({
        id: 'photo-missing-1',
        title: '사진 없는 연극',
        watchedDate: '2026-04-05',
        personalCode: '2',
        showTime: '19:30',
        venue: '대학로극장 쿼드',
        selectionReason: '극단 시범',
        critique: { directionAndScript: '사진을 아직 못 올린 후기', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        photoFileIds: [],
        createdAt: '2026-04-05T10:00:00.000Z',
        updatedAt: '2026-04-05T10:00:00.000Z',
      }),
    ];

    await useTheaterStore.getState().startLocalTestMode(db);
    const fakeFile = new File(['dummy-webp'], 'ticket.webp', { type: 'image/webp' });
    vi.spyOn(photoPicker, 'pickImageFilesFromBrowser').mockResolvedValue([fakeFile]);
    vi.spyOn(imageProcessor, 'compressReviewPhoto').mockResolvedValue({
      blob: new Blob(['compressed'], { type: 'image/webp' }),
      mimeType: 'image/webp',
      extension: 'webp',
      width: 800,
      height: 600,
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <ReviewsPage />
      </MemoryRouter>,
    );

    // 1. 상단 알림 배너에 정확한 누락 편수(1편)가 표시된다
    const banner = screen.getByRole('status');
    expect(within(banner).getByText(/사진이 없는 관극 후기가/)).toBeInTheDocument();
    expect(within(banner).getByText('1편')).toBeInTheDocument();

    // 2. '사진 없는 후기만 보기' 클릭 시 사진이 있는 후기는 제외되고 사진 없는 카드만 남는다
    await user.click(within(banner).getByRole('button', { name: '사진 없는 후기만 보기' }));
    expect(screen.getByText('사진 없는 연극')).toBeInTheDocument();
    expect(screen.queryByText('사진 있는 연극')).not.toBeInTheDocument();
    expect(screen.getByText('사진 없음')).toBeInTheDocument();

    // 3. 상세 시트에서도 사진 업로드 유도 박스가 노출된다
    await user.click(screen.getByRole('button', { name: '상세 보기' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('아직 등록된 관극 사진이 없습니다')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '사진 바로 올리기' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '닫기' }));

    // 4. 카드의 '사진 바로 추가' 버튼으로 업로드하면 photoFileIds가 채워지고 알림 배너가 사라진다
    await user.click(screen.getByRole('button', { name: '사진 없는 연극 사진 바로 추가' }));

    await waitFor(() => {
      const updated = useTheaterStore
        .getState()
        .db?.reviews.find((r) => r.id === 'photo-missing-1');
      expect(updated?.photoFileIds?.length).toBe(1);
    });

    await waitFor(() => {
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(screen.getByText('모든 관극 후기에 사진이 등록되었습니다!')).toBeInTheDocument();
    });
  });

  it('1-A: 모바일 날짜 입력 겹침 방지를 위해 12컬럼 비대칭(7:5 / 6:6) · min-w-0 · 통일 높이 클래스를 적용한다', () => {
    render(
      <MemoryRouter initialEntries={['/compose']}>
        <ComposePage />
      </MemoryRouter>,
    );

    const dateInput = screen.getByLabelText(/2-a\. 관람일/);
    const codeInput = screen.getByLabelText(/2-b\. 개인코드/);
    const timeInput = screen.getByLabelText(/2-c\. 시작시간/);
    const runtimeInput = screen.getByLabelText(/런타임/);

    const dateWrapper = dateInput.parentElement;
    const codeWrapper = codeInput.parentElement;
    const timeWrapper = timeInput.parentElement;
    const runtimeWrapper = runtimeInput.parentElement;
    const gridContainer = dateWrapper?.parentElement;

    expect(gridContainer?.className).toContain('grid-cols-12');
    expect(gridContainer?.className).toContain('sm:grid-cols-4');

    expect(dateWrapper?.className).toContain('col-span-7');
    expect(dateWrapper?.className).toContain('min-w-0');
    expect(codeWrapper?.className).toContain('col-span-5');
    expect(codeWrapper?.className).toContain('min-w-0');
    expect(timeWrapper?.className).toContain('col-span-6');
    expect(timeWrapper?.className).toContain('min-w-0');
    expect(runtimeWrapper?.className).toContain('col-span-6');
    expect(runtimeWrapper?.className).toContain('min-w-0');

    expect(dateInput.className).toContain('appearance-none');
    expect(dateInput.className).toContain('max-w-full');
    expect(dateInput.className).toContain('h-[46px]');
    expect(codeInput.className).toContain('h-[46px]');
    expect(timeInput.className).toContain('h-[46px]');
    expect(runtimeInput.className).toContain('h-[46px]');
  });

  it('2-C: 제목·공연장 없이 임시저장 후 ReviewsPage 이어쓰기 배너 확인 및 정식 저장 시 원자적으로 이동한다', async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter initialEntries={['/compose']}>
        <ComposePage />
      </MemoryRouter>,
    );

    // 제목·공연장을 비운 채 메모만 적고 [임시저장] 클릭
    await user.type(screen.getByLabelText(/6-① 연출/), '1막 조명 전환이 매우 인상적이었다.');
    await user.click(screen.getByRole('button', { name: '임시저장' }));

    await waitFor(() => {
      const state = useTheaterStore.getState();
      expect(state.db?.drafts).toHaveLength(1);
      expect(state.db?.reviews).toHaveLength(2);
      expect(state.db?.drafts?.[0].title).toBe('');
      expect(state.db?.drafts?.[0].venue).toBe('');
      expect(state.db?.drafts?.[0].critique.directionAndScript).toBe(
        '1막 조명 전환이 매우 인상적이었다.',
      );
    });

    const savedDraftId = useTheaterStore.getState().db!.drafts![0].id;
    expect(screen.getByLabelText('임시저장함')).toBeInTheDocument();
    expect(screen.getByText('임시저장 이어쓰기')).toBeInTheDocument();
    unmount();

    // ReviewsPage에서 '작성 중인 임시저장 후기 1편' 배너와 '이어서 작성하기' 버튼 노출 확인
    const reviewsRender = render(
      <MemoryRouter initialEntries={['/']}>
        <ReviewsPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/작성 중인 임시저장 후기/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /이어서 작성하기/ })).toBeInTheDocument();
    reviewsRender.unmount();

    // /compose?draft=<id>로 다시 열어 이어쓰고 필수 항목을 채운 뒤 [저장] 클릭
    render(
      <MemoryRouter initialEntries={[`/compose?draft=${savedDraftId}`]}>
        <ComposePage />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText(/6-① 연출/)).toHaveValue('1막 조명 전환이 매우 인상적이었다.');
    await user.type(screen.getByLabelText(/1\. 연극 제목/), '완성된 연극 후기');
    await user.type(screen.getByLabelText(/3\. 공연장명/), '명동예술극장');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      const state = useTheaterStore.getState();
      expect(state.db?.drafts ?? []).toHaveLength(0);
      expect(state.db?.reviews).toHaveLength(3);
      expect(state.db?.reviews[0].title).toBe('완성된 연극 후기');
      expect(state.db?.reviews[0].critique.directionAndScript).toBe(
        '1막 조명 전환이 매우 인상적이었다.',
      );
    });
  });

  it('2-C: 임시저장함 목록 펼치기·ConfirmDialog 삭제가 동작하고 수정(?edit=) 모드에서는 임시저장 UI를 숨긴다', async () => {
    await useTheaterStore.getState().saveDraft({
      title: '초안 작품 A',
      watchedDate: '2026-06-01',
      personalCode: '5',
      showTime: '19:30',
      runtimeMin: null,
      venue: '',
      selectionReason: '',
      oneLiner: '초안 한줄평',
      critique: { directionAndScript: '초안 본문', acting: '', stagecraft: '' },
      recommendation: '',
      recommendationStatus: 'unspecified',
      postscripts: [],
      hashtags: [],
      hideHashtagsOnCopy: false,
      internalThemes: [],
      photoFileIds: [],
    });
    await useTheaterStore.getState().saveDraft({
      title: '초안 작품 B',
      watchedDate: '2026-06-02',
      personalCode: '',
      showTime: '15:00',
      runtimeMin: null,
      venue: '대학로극장 쿼드',
      selectionReason: '',
      oneLiner: '',
      critique: { directionAndScript: '', acting: '배우 메모', stagecraft: '' },
      recommendation: '',
      recommendationStatus: 'unspecified',
      postscripts: [],
      hashtags: [],
      hideHashtagsOnCopy: false,
      internalThemes: [],
      photoFileIds: [],
    });

    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter initialEntries={['/compose']}>
        <ComposePage />
      </MemoryRouter>,
    );

    const draftBox = screen.getByLabelText('임시저장함');
    expect(within(draftBox).getByText('2편')).toBeInTheDocument();

    // 목록 펼치기
    await user.click(within(draftBox).getByRole('button', { name: '목록 보기' }));
    expect(within(draftBox).getByText('초안 작품 A')).toBeInTheDocument();
    expect(within(draftBox).getByText('초안 작품 B')).toBeInTheDocument();

    // 초안 작품 A 삭제 (ConfirmDialog 확인)
    await user.click(within(draftBox).getByRole('button', { name: '‘초안 작품 A’ 임시저장 삭제' }));
    const confirmDialog = screen.getByRole('dialog');
    expect(within(confirmDialog).getByText('임시저장 후기 삭제')).toBeInTheDocument();
    await user.click(within(confirmDialog).getByRole('button', { name: '삭제하기' }));

    await waitFor(() => {
      expect(useTheaterStore.getState().db?.drafts).toHaveLength(1);
      expect(useTheaterStore.getState().db?.drafts?.[0].title).toBe('초안 작품 B');
    });
    unmount();

    // 수정 모드에서는 [임시저장] 버튼과 임시저장함이 숨겨져야 한다
    render(
      <MemoryRouter initialEntries={['/compose?edit=ui-rev-1']}>
        <ComposePage />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: '임시저장' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('임시저장함')).not.toBeInTheDocument();
  });

  it('관극 사진 순서 변경: 작성/수정 화면(화살표·대표·드래그)과 상세 시트(순서 변경→저장) 모두 반영된다', async () => {
    expect(reorderPhotoIds(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(promotePhotoToCover(['a', 'b', 'c'], 2)).toEqual(['c', 'a', 'b']);

    const db = createEmptyTheaterDatabase();
    db.reviews = [
      parseTheaterReview({
        id: 'photo-order-rev',
        title: '사진 순서 테스트 연극',
        watchedDate: '2026-06-10',
        personalCode: '9',
        showTime: '19:30',
        venue: '대학로극장 쿼드',
        selectionReason: '극단 시범',
        critique: { directionAndScript: '사진 여러 장 테스트', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        photoFileIds: ['p-1', 'p-2', 'p-3'],
        createdAt: '2026-06-10T10:00:00.000Z',
        updatedAt: '2026-06-10T10:00:00.000Z',
      }),
    ];
    await useTheaterStore.getState().startLocalTestMode(db);
    const user = userEvent.setup();

    // 1. ComposePage 수정 모드에서 화살표·대표·드래그로 순서 변경 후 저장
    const composeRender = render(
      <MemoryRouter initialEntries={['/compose?edit=photo-order-rev']}>
        <ComposePage />
      </MemoryRouter>,
    );

    const grid = screen.getByTestId('sortable-photo-grid');
    expect(within(grid).getByTestId('sortable-photo-item-0')).toHaveAttribute('data-file-id', 'p-1');
    expect(within(grid).getByTestId('sortable-photo-item-2')).toHaveAttribute('data-file-id', 'p-3');

    // 사진 3을 대표(1번)로 승격 -> ['p-3', 'p-1', 'p-2']
    await user.click(within(grid).getByRole('button', { name: '사진 3 대표로 설정' }));
    expect(within(grid).getByTestId('sortable-photo-item-0')).toHaveAttribute('data-file-id', 'p-3');

    // 사진 1(p-3)을 다음으로 이동 -> ['p-1', 'p-3', 'p-2']
    await user.click(within(grid).getByRole('button', { name: '사진 1 다음으로 이동' }));
    expect(within(grid).getByTestId('sortable-photo-item-0')).toHaveAttribute('data-file-id', 'p-1');
    expect(within(grid).getByTestId('sortable-photo-item-1')).toHaveAttribute('data-file-id', 'p-3');

    // 드래그 앤 드롭으로 2번(p-2)을 0번 위치로 이동 -> ['p-2', 'p-1', 'p-3']
    const item2 = within(grid).getByTestId('sortable-photo-item-2');
    const item0 = within(grid).getByTestId('sortable-photo-item-0');
    const dt = {
      effectAllowed: 'move',
      dropEffect: 'move',
      setData: vi.fn(),
      getData: vi.fn().mockReturnValue('2'),
    };
    fireEvent.dragStart(item2, { dataTransfer: dt });
    fireEvent.dragOver(item0, { dataTransfer: dt });
    fireEvent.drop(item0, { dataTransfer: dt });

    expect(within(grid).getByTestId('sortable-photo-item-0')).toHaveAttribute('data-file-id', 'p-2');
    expect(within(grid).getByTestId('sortable-photo-item-1')).toHaveAttribute('data-file-id', 'p-1');
    expect(within(grid).getByTestId('sortable-photo-item-2')).toHaveAttribute('data-file-id', 'p-3');

    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      const saved = useTheaterStore.getState().db?.reviews.find((r) => r.id === 'photo-order-rev');
      expect(saved?.photoFileIds).toEqual(['p-2', 'p-1', 'p-3']);
    });
    composeRender.unmount();

    // 2. ReviewsPage 상세 시트에서 '순서 변경' -> 사진 3(p-3) 대표 설정 -> '순서 저장'
    render(
      <MemoryRouter initialEntries={['/?review=photo-order-rev']}>
        <ReviewsPage />
      </MemoryRouter>,
    );

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /순서 변경/ }));
    await user.click(within(dialog).getByRole('button', { name: '사진 3 대표로 설정' }));
    await user.click(within(dialog).getByRole('button', { name: '순서 저장' }));

    await waitFor(() => {
      const updated = useTheaterStore
        .getState()
        .db?.reviews.find((r) => r.id === 'photo-order-rev');
      expect(updated?.photoFileIds).toEqual(['p-3', 'p-2', 'p-1']);
    });
  });
});
