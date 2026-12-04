import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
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
});
