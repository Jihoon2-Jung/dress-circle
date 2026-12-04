import { describe, expect, it } from 'vitest';
import {
  INSTAGRAM_CAPTION_LIMIT,
  buildDefaultHashtags,
  formatDisplayWatchMeta,
  formatReviewForInstagram,
  getInstagramLengthStatus,
  type InstagramFormattableReview,
} from '@/services/formatter/instagramFormatter';

function makeSampleReview(
  overrides: Partial<InstagramFormattableReview> = {},
): InstagramFormattableReview {
  return {
    title: '가상의 비극',
    watchedDate: '2026-04-12',
    personalCode: '12',
    showTime: '19:30',
    runtimeMin: null,
    venue: '대학로 가상의소극장 2관',
    selectionReason: '극단 시범, 홍길동 연출',
    oneLiner: '무대 위의 침묵이 가장 큰 울림을 남겼다.',
    critique: {
      directionAndScript: '1막의 느린 호흡이 2막의 파국으로 단단히 응축되었다.',
      acting: '주연 배우의 단단한 발성과 앙상블의 템포가 인상적이었다.',
      stagecraft: '측면 사광 조명이 공간의 깊이를 극대화했다.',
    },
    recommendation: '밀도 높은 대화극을 좋아하는 관객에게 권한다.',
    postscripts: ['커튼콜 촬영이 가능했다.', '프로그램북 구성이 알찼다.'],
    hashtags: ['가상의비극', '대학로가상의소극장2관'],
    hideHashtagsOnCopy: false,
    ...overrides,
  };
}

describe('instagramFormatter', () => {
  it('확정된 9단 순서로 인스타그램 텍스트를 정확히 직렬화한다', () => {
    const output = formatReviewForInstagram(makeSampleReview({ runtimeMin: 110 }));

    expect(output).toBe(
      [
        '가상의 비극',
        '20260412-12 19:30 (110분)',
        '대학로 가상의소극장 2관',
        '극단 시범, 홍길동 연출',
        '',
        '무대 위의 침묵이 가장 큰 울림을 남겼다.',
        '',
        '1막의 느린 호흡이 2막의 파국으로 단단히 응축되었다.',
        '',
        '주연 배우의 단단한 발성과 앙상블의 템포가 인상적이었다.',
        '',
        '측면 사광 조명이 공간의 깊이를 극대화했다.',
        '',
        '밀도 높은 대화극을 좋아하는 관객에게 권한다.',
        '',
        '+ 커튼콜 촬영이 가능했다.',
        '+ 프로그램북 구성이 알찼다.',
        '#가상의비극 #대학로가상의소극장2관',
      ].join('\n'),
    );
  });

  it('개인코드(소수점, 하이픈, 선행 0 등)를 해석·변조 없이 원형 그대로 보존한다', () => {
    for (const code of ['1', '07', '2.9', '2-1', 'A-3']) {
      const output = formatReviewForInstagram(makeSampleReview({ personalCode: code }));
      const secondLine = output.split('\n')[1];
      expect(secondLine).toBe(`20260412-${code} 19:30`);
    }
  });

  it('개인코드가 비어 있으면 하이픈 없이 날짜와 시간만 출력한다', () => {
    const output = formatReviewForInstagram(makeSampleReview({ personalCode: '' }));
    const secondLine = output.split('\n')[1];
    expect(secondLine).toBe('20260412 19:30');
  });

  it('추천 여부(recommendation)는 항상 + 부록(postscripts)보다 먼저 배치된다', () => {
    const output = formatReviewForInstagram(makeSampleReview());
    const recIdx = output.indexOf('밀도 높은 대화극을 좋아하는 관객에게 권한다.');
    const postIdx = output.indexOf('+ 커튼콜 촬영이 가능했다.');
    expect(recIdx).toBeGreaterThan(-1);
    expect(postIdx).toBeGreaterThan(recIdx);
  });

  it('hideHashtagsOnCopy === true 일 때 복사 텍스트에서만 해시태그를 완전히 생략한다', () => {
    const review = makeSampleReview({
      hideHashtagsOnCopy: true,
      hashtags: ['가상의비극', '비공개검증태그'],
    });
    const output = formatReviewForInstagram(review);

    expect(output).not.toContain('#가상의비극');
    expect(output).not.toContain('#비공개검증태그');
    expect(output.endsWith('+ 프로그램북 구성이 알찼다.')).toBe(true);
    // 원본 객체의 내부 검색용 태그는 그대로 유지됨
    expect(review.hashtags).toEqual(['가상의비극', '비공개검증태그']);
  });

  it('옵션 필드(선택이유, 한줄평, 일부 비평, 추천, 부록)가 비어 있어도 불필요한 빈 줄을 만들지 않는다', () => {
    const output = formatReviewForInstagram(
      makeSampleReview({
        selectionReason: '',
        oneLiner: '',
        critique: {
          directionAndScript: '연출 메모만 존재한다.',
          acting: '',
          stagecraft: '',
        },
        recommendation: '',
        postscripts: [],
        hashtags: ['가상의비극'],
      }),
    );

    expect(output).toBe(
      [
        '가상의 비극',
        '20260412-12 19:30',
        '대학로 가상의소극장 2관',
        '',
        '연출 메모만 존재한다.',
        '#가상의비극',
      ].join('\n'),
    );
  });

  it('부록 항목에 이미 + 기호가 붙어 입력돼도 중복 없이 "+ " 하나로 정규화한다', () => {
    const output = formatReviewForInstagram(
      makeSampleReview({
        postscripts: ['+ 이미 붙은 메모', '++ 두번 붙은 메모', '   일반 메모  ', '   '],
        hideHashtagsOnCopy: true,
      }),
    );

    expect(output).toContain('+ 이미 붙은 메모\n+ 두번 붙은 메모\n+ 일반 메모');
    expect(output).not.toContain('+ +');
  });

  it('해시태그가 마지막 줄 바로 다음 줄(빈 줄 없음)에 연결된다', () => {
    const output = formatReviewForInstagram(
      makeSampleReview({
        postscripts: ['마지막 부록'],
        hashtags: ['#중복샵', '테스트극장'],
      }),
    );

    expect(output.endsWith('+ 마지막 부록\n#중복샵 #테스트극장')).toBe(true);
    expect(output).not.toContain('+ 마지막 부록\n\n#중복샵');
  });

  it('buildDefaultHashtags가 공백과 특수문자를 정리해 기본 태그를 생성한다', () => {
    expect(buildDefaultHashtags('가상의 비극: 2부', '마포아트센터 아트홀맥')).toEqual([
      '가상의비극2부',
      '마포아트센터아트홀맥',
    ]);
    expect(buildDefaultHashtags('동일이름', '동일이름')).toEqual(['동일이름']);
  });

  it('getInstagramLengthStatus가 2,200자 상한을 정확히 계산한다', () => {
    const under = getInstagramLengthStatus('가나다라');
    expect(under.length).toBe(4);
    expect(under.remaining).toBe(INSTAGRAM_CAPTION_LIMIT - 4);
    expect(under.isOverLimit).toBe(false);

    const over = getInstagramLengthStatus('a'.repeat(INSTAGRAM_CAPTION_LIMIT + 15));
    expect(over.isOverLimit).toBe(true);
    expect(over.remaining).toBe(-15);
  });

  it('formatDisplayWatchMeta가 개인코드 화면 마스킹 토글을 반영한다', () => {
    const meta = {
      watchedDate: '2026-04-12',
      personalCode: '2.9',
      showTime: '19:30',
      runtimeMin: 95,
    };
    expect(formatDisplayWatchMeta(meta, false)).toBe('2026-04-12 (2.9) 19:30 95분');
    expect(formatDisplayWatchMeta(meta, true)).toBe('2026-04-12 (••) 19:30 95분');
  });
});
