import { describe, expect, it } from 'vitest';
import { computeArchiveStats } from '@/services/analytics/archiveCalculator';
import {
  buildNormalizedVenueList,
  buildVenueComplexTree,
  detectVenueMergeCandidates,
  matchesVenueFilter,
  normalizePlayTitleKey,
  normalizeVenueKey,
  pickRepresentativeTitle,
} from '@/services/analytics/venueNormalizer';
import { parsePastedReviewText } from '@/services/formatter/reviewParser';
import type { TheaterReview } from '@/types/schema';

function makeRev(id: string, overrides: Partial<TheaterReview> = {}): TheaterReview {
  return {
    id,
    title: '샘플 연극',
    watchedDate: '2026-04-10',
    personalCode: '1',
    showTime: '19:30',
    runtimeMin: 100,
    venue: '대학로 예시극장',
    selectionReason: '극단 시범',
    oneLiner: '',
    critique: { directionAndScript: '연출 메모', acting: '', stagecraft: '' },
    recommendation: '',
    recommendationStatus: 'unspecified',
    postscripts: [],
    hashtags: [],
    hideHashtagsOnCopy: false,
    internalThemes: [],
    createdAt: '2026-04-10T10:00:00.000Z',
    updatedAt: '2026-04-10T10:00:00.000Z',
    ...overrides,
  };
}

describe('venueNormalizer & title normalization', () => {
  it('띄어쓰기·씨어터/시어터 표기 차이를 동일 공연장으로 자동 정규화·합산한다', () => {
    expect(normalizeVenueKey('세종문화회관 S씨어터')).toBe(
      normalizeVenueKey('세종문화회관 S시어터'),
    );
    expect(normalizeVenueKey('홍익대대학로아트센터 소극장')).toBe(
      normalizeVenueKey('홍익대 대학로 아트센터 소극장'),
    );

    const reviews = [
      makeRev('1', { venue: '홍익대 대학로 아트센터 소극장' }),
      makeRev('2', { venue: '홍익대대학로아트센터 소극장' }),
      makeRev('3', { venue: '세종문화회관 S씨어터' }),
      makeRev('4', { venue: '세종문화회관 S시어터' }),
    ];
    const list = buildNormalizedVenueList(reviews);
    expect(list).toHaveLength(2);
    expect(list[0].count).toBe(2);
    expect(list[1].count).toBe(2);
  });

  it('복합 공연장 트리(예: LG아트센터 -> U+스테이지 / 시그니처홀 / 세부 홀 미기재)를 생성하고 필터링한다', () => {
    const reviews = [
      makeRev('1', { venue: 'LG아트센터 U+스테이지' }),
      makeRev('2', { venue: 'LG아트센터 U+스테이지' }),
      makeRev('3', { venue: 'LG아트센터 시그니처홀' }),
      makeRev('4', { venue: 'LG아트센터' }),
      makeRev('5', { venue: '명동예술극장' }),
    ];

    const tree = buildVenueComplexTree(reviews);
    expect(tree[0].complexName).toBe('LG아트센터');
    expect(tree[0].totalCount).toBe(4);
    expect(tree[0].halls.map((h) => [h.hallLabel, h.count, h.isUnspecified])).toEqual([
      ['U+스테이지', 2, false],
      ['시그니처홀', 1, false],
      ['세부 홀 미기재', 1, true],
    ]);

    expect(tree[1].complexName).toBe('명동예술극장');
    expect(tree[1].halls).toEqual([]);

    expect(matchesVenueFilter('LG아트센터 U+스테이지', `complex:${tree[0].complexKey}`)).toBe(
      true,
    );
    expect(matchesVenueFilter('LG아트센터', `complex:${tree[0].complexKey}`)).toBe(true);
    expect(matchesVenueFilter('명동예술극장', `complex:${tree[0].complexKey}`)).toBe(false);
    expect(matchesVenueFilter('세종문화회관 S시어터', '세종문화회관 S씨어터')).toBe(true);
  });

  it('detectVenueMergeCandidates가 표기 중복 및 세부 홀 미기재 혼재를 정확히 탐지한다', () => {
    const reviews = [
      makeRev('1', { venue: '경기아트센터 소극장' }),
      makeRev('2', { venue: '경기아트센터소극장' }),
      makeRev('3', { venue: 'LG아트센터' }),
      makeRev('4', { venue: 'LG아트센터 시그니처홀' }),
    ];

    const candidates = detectVenueMergeCandidates(reviews);
    expect(candidates.some((c) => c.kind === 'spelling_duplicate')).toBe(true);
    expect(candidates.some((c) => c.kind === 'complex_hierarchy')).toBe(true);
  });

  it('부제와 띄어쓰기 변형 제목을 동일 N차 작품으로 통합하되 서로 다른 작품은 구분한다', () => {
    expect(normalizePlayTitleKey('회란기')).toBe('회란기');
    expect(normalizePlayTitleKey('회란기 - 고양')).toBe('회란기');
    expect(normalizePlayTitleKey('회란기: 2025 투어')).toBe('회란기');
    expect(normalizePlayTitleKey('회란기 (수원)')).toBe('회란기');
    expect(normalizePlayTitleKey('베로나의 두 신사')).toBe(
      normalizePlayTitleKey('베로나의 두신사'),
    );
    expect(normalizePlayTitleKey('태양')).not.toBe(normalizePlayTitleKey('한밤의 태양빛'));

    expect(pickRepresentativeTitle(['회란기 - 고양', '회란기', '회란기 - 수원'])).toBe('회란기');

    const reviews = [
      makeRev('1', { title: '회란기 - 고양', watchedDate: '2026-02-01' }),
      makeRev('2', { title: '회란기', watchedDate: '2025-11-01' }),
      makeRev('3', { title: '태양', watchedDate: '2026-01-10' }),
    ];
    const stats = computeArchiveStats(reviews);
    expect(stats.rewatchedPlays).toHaveLength(1);
    expect(stats.rewatchedPlays[0].title).toBe('회란기');
    expect([...stats.rewatchedPlays[0].variantTitles].sort()).toEqual(['회란기', '회란기 - 고양']);
  });
});

describe('reviewParser (2-B JSON + 2-A 일반 인스타 텍스트 하이브리드)', () => {
  it('AI JSON 응답(코드펜스·내부 따옴표 누락 포함)을 파싱하고 별점 필드는 차단 경고한다', () => {
    const pasted = `\`\`\`json
{
  "title": "가상의 밤",
  "watchedDate": "2026-05-11",
  "personalCode": "2.9",
  "showTime": "19:30",
  "runtimeMin": 110,
  "venue": "대학로 예시극장 1관",
  "selectionReason": "극단 시범",
  "oneLiner": "침묵이 객석을 채운 밤",
  "critique": {
    "directionAndScript": "대사 중 "잠깐만"이라는 멈춤이 강렬했다.",
    "acting": "배우들의 앙상블이 단단했다.",
    "stagecraft": "사광 조명이 인상적이다."
  },
  "recommendation": "대화극 선호 관객에게 추천.",
  "recommendationStatus": "recommended",
  "postscripts": ["+ 커튼콜 촬영 가능"],
  "hashtags": ["#가상의밤", "대학로예시극장1관"],
  "hideHashtagsOnCopy": false,
  "internalThemes": ["조명연출", "2인극"],
  "rating": 5
}
\`\`\``;

    const result = parsePastedReviewText(pasted);
    expect(result.mode).toBe('json');
    expect(result.patch.title).toBe('가상의 밤');
    expect(result.patch.personalCode).toBe('2.9');
    expect(result.patch.runtimeMin).toBe('110');
    expect(result.patch.directionAndScript).toContain('"잠깐만"');
    expect(result.patch.postscripts).toEqual(['커튼콜 촬영 가능']);
    expect(result.patch.hashtags).toEqual(['가상의밤', '대학로예시극장1관']);
    expect(result.warnings.some((w) => w.includes('rating'))).toBe(true);
  });

  it('완성된 일반 인스타 9단 텍스트를 헤더·비평 3축·추천·부록·해시태그로 자동 분해한다', () => {
    const igText = [
      '가상의 비극',
      '20260412-14 19:30 (105분)',
      '마포아트센터 아트홀맥',
      '극단 예시, 김연출',
      '',
      '차가운 무대 위에 남은 뜨거운 질문.',
      '',
      '1막의 느린 전개가 2막에서 단단하게 수렴하며 연출 의도가 선명히 드러났다.',
      '',
      '주연 배우의 발성과 앙상블 연기가 인상적이었다.',
      '',
      '무대 회전과 측면 사광 조명이 공간의 깊이를 키웠다.',
      '',
      '밀도 높은 비극을 좋아하는 관객에게 추천한다.',
      '',
      '+ 커튼콜 촬영이 가능했다.',
      '#가상의비극 #마포아트센터아트홀맥',
    ].join('\n');

    const result = parsePastedReviewText(igText);
    expect(result.mode).toBe('instagram_text');
    expect(result.patch.title).toBe('가상의 비극');
    expect(result.patch.watchedDate).toBe('2026-04-12');
    expect(result.patch.personalCode).toBe('14');
    expect(result.patch.showTime).toBe('19:30');
    expect(result.patch.runtimeMin).toBe('105');
    expect(result.patch.venue).toBe('마포아트센터 아트홀맥');
    expect(result.patch.selectionReason).toBe('극단 예시, 김연출');
    expect(result.patch.oneLiner).toBe('차가운 무대 위에 남은 뜨거운 질문.');
    expect(result.patch.directionAndScript).toContain('연출 의도');
    expect(result.patch.acting).toContain('발성과 앙상블 연기');
    expect(result.patch.stagecraft).toContain('사광 조명');
    expect(result.patch.recommendation).toContain('추천한다');
    expect(result.patch.postscripts).toEqual(['커튼콜 촬영이 가능했다.']);
    expect(result.patch.hashtags).toEqual(['가상의비극', '마포아트센터아트홀맥']);
  });
});
