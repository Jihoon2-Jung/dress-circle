import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildRewatchIndex,
  computeArchiveStats,
  getRewatchHistory,
} from '@/services/analytics/archiveCalculator';
import { LocalOnlyAdapter } from '@/services/storage/localOnlyAdapter';
import { setStorageAdaptersForTest, useTheaterStore } from '@/store/useTheaterStore';
import { createEmptyTheaterDatabase, parseTheaterReview } from '@/types/validation';

describe('useTheaterStore CRUD, N차 감지, 임베딩 증분 상태', () => {
  beforeEach(async () => {
    const freshLocal = new LocalOnlyAdapter();
    setStorageAdaptersForTest({ local: freshLocal });
    await useTheaterStore.getState().signOutAndReset();
    await useTheaterStore.getState().startLocalTestMode(createEmptyTheaterDatabase());
  });

  it('후기 추가·수정·삭제 및 N차 재관람 감지가 정확히 동작한다', async () => {
    const store = useTheaterStore.getState();

    const first = await store.addReview({
      title: '햄릿 변주곡',
      watchedDate: '2026-02-01',
      personalCode: '1',
      showTime: '19:30',
      runtimeMin: 110,
      venue: '대학로극장 쿼드',
      selectionReason: '극단 예시, 김연출',
      oneLiner: '초연 첫 관람',
      critique: {
        directionAndScript: '1막 전개 인상적',
        acting: '앙상블 우수',
        stagecraft: '사광 조명 인상적',
      },
      recommendation: '대화극 선호 관객 추천',
      recommendationStatus: 'recommended',
      postscripts: ['커튼콜 촬영 가능'],
      hashtags: ['햄릿변주곡', '대학로극장쿼드'],
      hideHashtagsOnCopy: false,
      internalThemes: ['비극', '조명연출'],
    });

    const second = await useTheaterStore.getState().addReview({
      title: '햄릿변주곡', // 공백 차이에도 동일 작품으로 N차 감지
      watchedDate: '2026-03-15',
      personalCode: '2.5',
      showTime: '15:00',
      runtimeMin: 110,
      venue: '대학로극장 쿼드',
      selectionReason: '재관람',
      critique: { directionAndScript: '2회차 재감상', acting: '', stagecraft: '' },
      postscripts: [],
      hashtags: ['햄릿변주곡'],
      hideHashtagsOnCopy: true,
      internalThemes: ['비극'],
    });

    const reviews = useTheaterStore.getState().db?.reviews ?? [];
    expect(reviews).toHaveLength(2);

    // N차 감지 및 회차 번호 계산
    const history = getRewatchHistory(reviews, '햄릿 변주곡', second.id);
    expect(history).toHaveLength(1);
    expect(history[0].id).toBe(first.id);

    const rewatchIdx = buildRewatchIndex(reviews);
    expect(rewatchIdx.get(first.id)).toEqual({ visitNumber: 1, totalCount: 2 });
    expect(rewatchIdx.get(second.id)).toEqual({ visitNumber: 2, totalCount: 2 });

    // 수정
    await useTheaterStore.getState().updateReview(first.id, {
      ...first,
      oneLiner: '수정된 한줄평',
    });
    expect(
      useTheaterStore.getState().db?.reviews.find((r) => r.id === first.id)?.oneLiner,
    ).toBe('수정된 한줄평');

    // 임베딩 미생성 상태 확인
    const embStats = await useTheaterStore.getState().getEmbeddingStats();
    expect(embStats.total).toBe(2);
    expect(embStats.synced).toBe(0);
    expect(embStats.staleOrMissingIds).toHaveLength(2);

    // 삭제
    await useTheaterStore.getState().deleteReview(second.id);
    expect(useTheaterStore.getState().db?.reviews).toHaveLength(1);
  });

  it('JSON 병합(merge) 및 덮어쓰기(replace) 가져오기가 중복을 방지한다', async () => {
    const db1 = createEmptyTheaterDatabase();
    db1.reviews = [
      parseTheaterReview({
        id: 'rev-a',
        title: '작품 A',
        watchedDate: '2026-01-10',
        personalCode: '1',
        showTime: '19:00',
        venue: '극장 A',
        selectionReason: '극단 A',
        critique: { directionAndScript: '메모 A', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        sourceMeta: { importedFrom: 'instagram', postKey: 'ig-1' },
        createdAt: '2026-01-10T10:00:00.000Z',
        updatedAt: '2026-01-10T10:00:00.000Z',
      }),
    ];

    const r1 = await useTheaterStore.getState().importDatabase(db1, 'replace');
    expect(r1).toEqual({ addedCount: 1, totalCount: 1 });

    // 동일 postKey 중복은 merge 시 건너뛰고 신규만 병합
    const db2 = createEmptyTheaterDatabase();
    db2.reviews = [
      { ...db1.reviews[0], id: 'rev-a-dup-key' },
      parseTheaterReview({
        id: 'rev-b',
        title: '작품 B',
        watchedDate: '2026-02-10',
        personalCode: '2',
        showTime: '19:00',
        venue: '극장 B',
        selectionReason: '극단 B',
        critique: { directionAndScript: '메모 B', acting: '', stagecraft: '' },
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        sourceMeta: { importedFrom: 'instagram', postKey: 'ig-2' },
        createdAt: '2026-02-10T10:00:00.000Z',
        updatedAt: '2026-02-10T10:00:00.000Z',
      }),
    ];

    const r2 = await useTheaterStore.getState().importDatabase(db2, 'merge');
    expect(r2).toEqual({ addedCount: 1, totalCount: 2 });

    // 아카이브 통계 계산 검증
    const stats = computeArchiveStats(useTheaterStore.getState().db!.reviews, {
      now: new Date('2026-06-01T00:00:00.000Z'),
    });
    expect(stats.totalReviews).toBe(2);
    expect(stats.thisYearReviews).toBe(2);
    expect(stats.uniqueVenues).toBe(2);
  });
});
