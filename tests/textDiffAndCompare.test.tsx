import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SortablePhotoGrid } from '@/components/common/SortablePhotoGrid';
import { ComposePage } from '@/pages/ComposePage';
import { ReviewsPage } from '@/pages/ReviewsPage';
import * as aiClient from '@/services/ai/dressCircleAiClient';
import {
  buildComparableReviewBody,
  composeMergedTextFromHunks,
  computeTextDiff,
  detectMissingMemoDetails,
  diffInlineTokens,
} from '@/services/diff/textDiff';
import { useTheaterStore } from '@/store/useTheaterStore';
import type { TheaterReview } from '@/types/schema';
import { createEmptyTheaterDatabase } from '@/types/validation';

function makeReviewWithRawMemo(overrides: Partial<TheaterReview> = {}): TheaterReview {
  return {
    id: 'rev-diff-1',
    title: '갈매기',
    watchedDate: '2026-12-10',
    personalCode: '4.5',
    showTime: '19:30',
    runtimeMin: 150,
    venue: '명동예술극장',
    selectionReason: '체호프 대표작',
    oneLiner: '호숫가 정적 속에 균열이 번지는 순간',
    critique: {
      directionAndScript: '1막의 느린 호흡이 후반부 폭발력을 정교하게 준비한다.',
      acting: '니나 역 배우의 독백이 객석 끝까지 또렷하게 닿았다.',
      stagecraft: '은은한 안개 조명이 계절의 변화를 선명하게 드러냈다.',
    },
    recommendation: '고전 희곡의 밀도를 즐기는 관객에게 추천.',
    recommendationStatus: 'recommended',
    postscripts: ['1층 C구역 시야 쾌적'],
    hashtags: ['갈매기', '명동예술극장'],
    hideHashtagsOnCopy: false,
    internalThemes: ['체호프', '예술과 사랑'],
    photoFileIds: [],
    rawMemo: [
      '1막은 조금 느렸는데 후반부 폭발력을 잘 준비했다.',
      '니나 역 배우 독백이 객석 끝까지 닿았다.',
      '2막 안개 조명이 정말 좋았다 (객석 우측에서도 잘 보임).',
      '+ 커튼콜 촬영 가능했음',
    ].join('\n\n'),
    createdAt: '2026-12-10T14:00:00.000Z',
    updatedAt: '2026-12-10T14:00:00.000Z',
    ...overrides,
  };
}

describe('한국어 2단계 Diff 엔진 (src/services/diff/textDiff.ts)', () => {
  it('유사한 한국어 문단을 1:1로 정렬하고 조사·단어 단위 인라인 차이를 정확히 계산한다', () => {
    const before = [
      '2막 조명이 무대를 천천히 삼켰다.',
      '배우의 호흡이 객석까지 전해졌다.',
    ].join('\n\n');
    const after = [
      '2막 조명은 무대를 천천히 삼켰다.',
      '배우의 섬세한 호흡이 객석 끝까지 전해졌다.',
    ].join('\n\n');

    const diff = computeTextDiff(before, after);
    expect(diff.isIdentical).toBe(false);
    expect(diff.hunks).toHaveLength(2);
    expect(diff.hunks[0].kind).toBe('modified');
    expect(diff.hunks[1].kind).toBe('modified');

    // 조사 교체('조명이' -> '조명은') 시 어간 '조명'은 equal로 유지
    const firstInline = diffInlineTokens('2막 조명이 무대를', '2막 조명은 무대를');
    expect(firstInline.some((s) => s.op === 'equal' && s.text.includes('조명'))).toBe(true);
    expect(firstInline.some((s) => s.op === 'delete' && s.text === '이')).toBe(true);
    expect(firstInline.some((s) => s.op === 'insert' && s.text === '은')).toBe(true);

    expect(diff.stats.retentionRate).toBeGreaterThan(60);
    expect(diff.stats.changedHunkCount).toBe(2);
    expect(diff.stats.addedChars).toBeGreaterThan(0);
    expect(diff.stats.removedChars).toBeGreaterThan(0);
  });

  it('원본 메모의 부록(+), 수치/막, 따옴표 대사, 괄호 메모, 티켓 고유명사 누락을 감지한다', () => {
    const before = [
      '2막 초반 "나는 갈매기야" 대사에서 울컥했다 (우측 블럭 시야 괜찮음).',
      '김배우의 목소리가 1층 5열까지 울렸다.',
      '+ 커튼콜 촬영 가능',
    ].join('\n');
    const after = '후반부 대사에서 큰 울림이 있었고 배우의 발성이 매우 안정적이었다.';

    const missing = detectMissingMemoDetails(before, after, ['김배우', '명동예술극장']);
    const categories = new Set(missing.map((m) => m.category));
    expect(categories.has('postscript')).toBe(true);
    expect(categories.has('quote')).toBe(true);
    expect(categories.has('number')).toBe(true);
    expect(categories.has('keyword')).toBe(true);
    expect(missing.some((m) => m.snippet.includes('커튼콜'))).toBe(true);
    expect(missing.some((m) => m.snippet.includes('2막'))).toBe(true);
    expect(missing.some((m) => m.snippet.includes('김배우'))).toBe(true);
  });

  it('문단별 채택(after) / 원문 유지(before) 선택을 합본 텍스트로 정확히 조합한다', () => {
    const before = ['원본 1문단', '원본 2문단', '+ 원본 부록'].join('\n\n');
    const after = ['다듬은 1문단', '다듬은 2문단', '+ 다듬은 부록'].join('\n\n');
    const diff = computeTextDiff(before, after);

    const merged = composeMergedTextFromHunks(diff.hunks, {
      [diff.hunks[0].id]: 'after',
      [diff.hunks[1].id]: 'before',
      [diff.hunks[2].id]: 'after',
    });

    expect(merged).toBe('다듬은 1문단\n\n원본 2문단\n\n+ 다듬은 부록');
  });

  it('통문단 원본 메모가 여러 문단으로 나뉜 경우에도 문장 단위 정렬로 깔끔하게 대응한다', () => {
    const before = '연출이 매우 촘촘했다. 배우 연기도 압도적이었다. 조명 색감이 아름다웠다.';
    const after = [
      '연출의 호흡이 매우 촘촘했다.',
      '배우들의 연기가 압도적이었다.',
      '조명 색감이 아름다웠다.',
    ].join('\n\n');

    const diff = computeTextDiff(before, after);
    expect(diff.hunks).toHaveLength(3);
    expect(diff.hunks[2].kind).toBe('equal');
    expect(diff.stats.retentionRate).toBeGreaterThan(65);
  });

  it('buildComparableReviewBody는 헤더·해시태그를 제외하고 추천을 부록보다 먼저 배치한다', () => {
    const rev = makeReviewWithRawMemo();
    const body = buildComparableReviewBody(rev);
    expect(body).not.toContain('#갈매기');
    expect(body).not.toContain('20261210');
    expect(body.indexOf(rev.recommendation ?? '')).toBeLessThan(body.indexOf('+ 1층 C구역'));
  });
});

describe('메모장 [다듬기 비교] 스튜디오 & 상세 비교 모달 & 대표 배지 줄바꿈 회귀 검증', () => {
  beforeEach(async () => {
    localStorage.clear();
    await useTheaterStore.getState().signOutAndReset();
    const db = createEmptyTheaterDatabase();
    db.reviews = [makeReviewWithRawMemo()];
    db.metadata.embeddingWorkerUrl = 'https://worker.example.com';
    await useTheaterStore.getState().startLocalTestMode(db);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('FreeMemoStudio [다듬기 비교]에서 외부 다듬은 글 붙여넣기, 문단별 원문 유지 선택, 직접 수정 후 반영 시 rawMemo를 보존한다', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/compose']}>
        <ComposePage />
      </MemoryRouter>,
    );

    const memoBox = screen.getByLabelText('자유 관극 메모');
    await user.type(
      memoBox,
      '연출 호흡이 참 좋았다.\n\n배우 연기가 묵직하게 남았다.\n\n+ 1층 3열 시야 쾌적',
    );

    // [다듬기 비교] 전환
    await user.click(screen.getByRole('button', { name: /다듬기 비교/ }));
    const pasteArea = screen.getByLabelText('다듬은 글 붙여넣기');
    await user.click(pasteArea);
    await user.paste(
      '연출의 정교한 리듬이 돋보였다.\n\n배우의 연기가 묵직한 여운을 남겼다.',
    );

    // 통계 및 누락 부록 경고 배너 노출 확인
    expect(await screen.findByText(/원문 유지율/)).toBeInTheDocument();
    expect(screen.getByText(/부록\(\+\) 누락/)).toBeInTheDocument();

    // 두 번째 변경 문단에서 [내 원문 유지] 선택
    const keepButtons = screen.getAllByRole('button', { name: '내 원문 유지' });
    expect(keepButtons.length).toBeGreaterThanOrEqual(2);
    await user.click(keepButtons[1]);
    expect(screen.getByText(/원문 유지 1곳/)).toBeInTheDocument();

    // [직접 수정] 토글 열기 확인
    await user.click(screen.getByRole('button', { name: /직접 수정/ }));
    expect(screen.getByLabelText('다듬은 글 직접 수정')).toBeInTheDocument();

    // [이대로 후기 항목에 반영하기] 클릭 -> 항목별 편집 전환 + 원문 유지 문장 반영 + rawMemo 보존
    await user.click(screen.getByRole('button', { name: /이대로 후기 항목에 반영하기/ }));

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /항목별 편집/ })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });

    // 항목별 편집에 반영된 본문 확인 (원문 유지한 2문단 '배우 연기가 묵직하게 남았다.' 포함)
    expect(screen.getByLabelText(/배우 · 연기/)).toHaveValue('배우 연기가 묵직하게 남았다.');

    // 다시 [자유 메모] 탭으로 돌아가도 원본 rawMemo가 그대로 보존되어 있어야 한다
    await user.click(screen.getByRole('tab', { name: /자유 메모/ }));
    expect(screen.getByLabelText('자유 관극 메모')).toHaveValue(
      '연출 호흡이 참 좋았다.\n\n배우 연기가 묵직하게 남았다.\n\n+ 1층 3열 시야 쾌적',
    );
  });

  it('앱 내 AI 다듬기 실행 시 바로 덮어쓰지 않고 [다듬기 비교] 화면을 열어 확인 후 반영하게 한다', async () => {
    const user = userEvent.setup();
    vi.spyOn(aiClient, 'fetchWorkerCapabilities').mockResolvedValue({
      ok: true,
      embedModel: '@cf/baai/bge-m3',
      stateless: true,
      geminiConfigured: true,
      geminiDefaultModel: 'gemini-helium',
      geminiLiteModel: 'gemini-3.5-flash-lite',
      capabilities: ['embed', 'run-skill'],
    });
    vi.spyOn(aiClient, 'requestAiRunSkill').mockResolvedValue({
      modelUsed: 'gemini-helium',
      patch: {
        oneLiner: '무대 위 정적이 오래 남는 작품',
        directionAndScript: '연출의 절제된 리듬이 인상적이었다.',
        acting: '배우의 눈빛이 강렬했다.',
        stagecraft: '',
        recommendation: '잔잔한 여운을 좋아하는 관객에게 추천.',
        postscripts: ['커튼콜 촬영 가능'],
        internalThemes: ['여운', '절제'],
      },
    });

    render(
      <MemoryRouter initialEntries={['/compose']}>
        <ComposePage />
      </MemoryRouter>,
    );

    await user.type(
      screen.getByLabelText('자유 관극 메모'),
      '연출 리듬이 좋았다.\n\n배우 눈빛이 강렬했다.\n+ 커튼콜 촬영 가능',
    );

    const runBtn = await screen.findByRole('button', { name: /AI로 앱 내 다듬기 · 비교/ });
    await user.click(runBtn);

    // 바로 structured로 넘어가지 않고 자유 메모 탭 안의 비교 화면이 열려야 함
    expect(await screen.findByTestId('text-diff-viewer')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /자유 메모/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByText(/무대 위 정적이 오래 남는 작품/)).toBeInTheDocument();

    // [이대로 후기 항목에 반영하기] 클릭 시 AI 패치 반영
    await user.click(screen.getByRole('button', { name: /이대로 후기 항목에 반영하기/ }));
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /항목별 편집/ })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });
    expect(screen.getByLabelText(/한줄평/)).toHaveValue('무대 위 정적이 오래 남는 작품');
  });

  it('ReviewDetailSheet에서 원본 메모가 보관된 정형 후기에 [원본 ↔ 완성 비교] 모달을 열어 차이를 보여준다', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ReviewsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: '갈매기' }));
    const compareBtn = await screen.findByRole('button', { name: /원본 ↔ 완성 비교/ });
    await user.click(compareBtn);

    expect(await screen.findByText('원본 메모 ↔ 완성 후기 비교')).toBeInTheDocument();
    expect(screen.getByTestId('text-diff-viewer')).toBeInTheDocument();
    expect(screen.getByText(/원문 유지율/)).toBeInTheDocument();
    expect(screen.getByText(/부록\(\+\) 누락/)).toBeInTheDocument();
  });

  it('SortablePhotoGrid의 대표 라벨과 대표 지정 버튼이 줄바꿈 방지(whitespace-nowrap) 클래스를 유지한다', () => {
    render(
      <SortablePhotoGrid
        photoFileIds={['photo-1', 'photo-2']}
        altPrefix="테스트 사진"
        onReorder={vi.fn()}
      />,
    );

    const coverLabels = screen.getAllByText('대표');
    expect(coverLabels.length).toBeGreaterThanOrEqual(3);
    for (const label of coverLabels) {
      expect(label.closest('.whitespace-nowrap')).not.toBeNull();
    }
  });
});
