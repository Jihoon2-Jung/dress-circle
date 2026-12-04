import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { ArchivePage } from '@/pages/ArchivePage';
import { ComposePage } from '@/pages/ComposePage';
import { ReviewsPage } from '@/pages/ReviewsPage';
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
    const hideSwitch = screen.getByRole('switch', { name: /인스타 복사 시 해시태그 생략/ });
    await user.click(hideSwitch);

    expect(preview.textContent).not.toContain('#무대위의침묵');
    expect(preview.textContent).toContain('+ 프로그램북 추천.');

    // 별점·점수 입력 UI가 전혀 존재하지 않는지 확인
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

  it('ArchivePage에서 기본 상위 목록 외 1회 방문 공연장 및 1회 언급 극단·인물을 더보기와 필터로 탐색·드릴다운할 수 있다', async () => {
    const db = createEmptyTheaterDatabase();
    // 14개의 서로 다른 공연장/선택이유 생성 (상위 10/12 이후 1회 항목 검증)
    db.reviews = Array.from({ length: 14 }, (_, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      return parseTheaterReview({
        id: `arc-rev-${num}`,
        title: `테스트 작품 ${num}`,
        watchedDate: `2026-01-${num}`,
        personalCode: String(idx + 1),
        showTime: '19:30',
        venue: `공연장 ${num}관`,
        selectionReason: `극단_${num}`,
        critique: { directionAndScript: '메모', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        createdAt: `2026-01-${num}T10:00:00.000Z`,
        updatedAt: `2026-01-${num}T10:00:00.000Z`,
      });
    });

    await useTheaterStore.getState().startLocalTestMode(db);
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/archive']}>
        <ArchivePage />
      </MemoryRouter>,
    );

    // 기본 상태에서는 Top 10 공연장 / 상위 12건 극단만 노출
    expect(screen.getByText('공연장 01관')).toBeInTheDocument();
    expect(screen.queryByText('공연장 14관')).not.toBeInTheDocument();
    expect(screen.queryByText('극단_14')).not.toBeInTheDocument();

    // 공연장 더보기 클릭 → 1회 방문 공연장 14관 표시 + 빠른 필터
    await user.click(screen.getByRole('button', { name: /더보기 \(1회 방문 포함 나머지 4곳 보기\)/ }));
    expect(screen.getByText('공연장 14관')).toBeInTheDocument();
    await user.type(screen.getByLabelText('공연장 목록 필터'), '14관');
    expect(screen.getByText('공연장 14관')).toBeInTheDocument();
    expect(screen.queryByText('공연장 01관')).not.toBeInTheDocument();

    // 극단·연출·배우 더보기 클릭 → 1회 언급 항목 표시 및 드릴다운
    await user.click(screen.getByRole('button', { name: /더보기 \(1회 언급 포함 나머지 2건 보기\)/ }));
    const rareEntityBtn = screen.getByRole('button', { name: /극단_14/ });
    expect(rareEntityBtn).toBeInTheDocument();
    await user.click(rareEntityBtn);
    expect(useTheaterStore.getState().searchFilter.entity).toBe('극단_14');
  });
});
