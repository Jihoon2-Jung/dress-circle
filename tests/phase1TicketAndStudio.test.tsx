import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ComposePage } from '@/pages/ComposePage';
import { ReviewsPage } from '@/pages/ReviewsPage';
import { SettingsPage } from '@/pages/SettingsPage';
import {
  getPreferredComposeMode,
  getPreferredOcrTier,
  setPreferredComposeMode,
  setPreferredOcrTier,
} from '@/services/ai/aiPreferences';
import {
  fetchWorkerCapabilities,
  findMatchingReviewForTicketScan,
  findMatchingWaitingTicketForReview,
  formatMemoBundleForExternalSkill,
  requestAiParseReview,
  requestAiRunSkill,
  requestTicketOcr,
  resolveWorkerBaseUrl,
} from '@/services/ai/dressCircleAiClient';
import { formatReviewForInstagram } from '@/services/formatter/instagramFormatter';
import {
  DEFAULT_TICKET_QUAD,
  applyHomography,
  applyTicketFilterPixels,
  computeHomographyMatrix,
  detectInitialTicketQuad,
  estimateTicketOutputSize,
  isConvexQuad,
  rotateQuad90CW,
  solveLinearSystem8x8,
  type QuadPoints,
} from '@/services/media/ticketCropper';
import { parseDressCircleDeepLink } from '@/services/native/nativeBridge';
import type { ComposeDraftPayload } from '@/services/storage/localCache';
import { useTheaterStore } from '@/store/useTheaterStore';
import { hasReviewBody, hasStructuredReviewBody } from '@/types/reviewHelpers';
import type { TheaterDatabase, TheaterReview } from '@/types/schema';
import { createEmptyTheaterDatabase, parseTheaterDatabase } from '@/types/validation';

function makeWaitingTicket(overrides: Partial<TheaterReview> = {}): TheaterReview {
  return {
    id: 'ticket-wait-1',
    title: '벚꽃동산',
    watchedDate: '2026-11-12',
    personalCode: '',
    showTime: '19:30',
    runtimeMin: 120,
    venue: 'LG아트센터 서울',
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
      photoFileIds: ['ticket-photo-1'],
      seat: '1층 A구역 5열 11번',
      seatGrade: 'R석',
      price: 75000,
      discountType: '조기예매',
      bookingChannel: 'NOL티켓',
      cast: ['전도연', '박해수'],
      production: 'LG아트센터',
    },
    createdAt: '2026-11-12T10:00:00.000Z',
    updatedAt: '2026-11-12T10:00:00.000Z',
    ...overrides,
  };
}

function makeSampleReview(overrides: Partial<TheaterReview> = {}): TheaterReview {
  return {
    id: 'rev-existing-1',
    title: '조씨 고아, 복수의 씨앗',
    watchedDate: '2026-10-05',
    personalCode: '4.0',
    showTime: '19:30',
    runtimeMin: 145,
    venue: '명동예술극장',
    selectionReason: '국립극단 대표 레퍼토리',
    oneLiner: '비극의 여백을 유머와 리듬으로 채운 무대',
    critique: {
      directionAndScript: '고선웅 연출의 호흡 조절이 절묘했다.',
      acting: '정영 배우의 에너지가 객석을 압도했다.',
      stagecraft: '미니멀한 목재 무대가 시공간을 자유롭게 전환했다.',
    },
    recommendation: '연극 입문자와 마니아 모두에게 추천.',
    recommendationStatus: 'recommended',
    postscripts: ['커튼콜 촬영 가능'],
    hashtags: ['조씨고아', '명동예술극장'],
    hideHashtagsOnCopy: false,
    internalThemes: ['복수', '비극'],
    photoFileIds: ['rev-photo-1'],
    createdAt: '2026-10-05T13:00:00.000Z',
    updatedAt: '2026-10-05T13:00:00.000Z',
    ...overrides,
  };
}

describe('Phase 1-1: 순수 Canvas 4꼭짓점 원근 보정(Homography) & 필터 수학 검증', () => {
  it('8×8 선형 방정식 및 투영 변환(Homography)이 비스듬한 사다리꼴 4점을 정확히 단위 직사각형으로 복원한다', () => {
    const srcQuad: QuadPoints = [
      { x: 180, y: 120 },
      { x: 820, y: 95 },
      { x: 910, y: 540 },
      { x: 90, y: 510 },
    ];
    const dstRect: QuadPoints = [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 500 },
      { x: 0, y: 500 },
    ];

    // 역변환(dst -> src) 계산 검증
    const H = computeHomographyMatrix(dstRect, srcQuad);
    expect(H).not.toBeNull();
    expect(H).toHaveLength(9);

    for (let i = 0; i < 4; i += 1) {
      const mapped = applyHomography(H!, dstRect[i].x, dstRect[i].y);
      expect(mapped.x).toBeCloseTo(srcQuad[i].x, 4);
      expect(mapped.y).toBeCloseTo(srcQuad[i].y, 4);
    }

    // 특이 행렬(모든 원소 0)에 대해 안전하게 null 반환
    const singular = solveLinearSystem8x8(
      Array.from({ length: 8 }, () => Array(8).fill(0)),
      Array(8).fill(1),
    );
    expect(singular).toBeNull();
  });

  it('볼록 사각형 검증(isConvexQuad), 90도 시계방향 회전(rotateQuad90CW), 출력 비율 추정(estimateTicketOutputSize)이 정확하다', () => {
    expect(isConvexQuad(DEFAULT_TICKET_QUAD)).toBe(true);

    // 자기 교차(나비넥타이) 사각형은 비볼록 판정
    const bowtie: QuadPoints = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.9, y: 0.1 },
      { x: 0.1, y: 0.9 },
    ];
    expect(isConvexQuad(bowtie)).toBe(false);

    // 90도 4회 회전 시 원점 복귀
    let q: QuadPoints = [
      { x: 0.1, y: 0.2 },
      { x: 0.85, y: 0.15 },
      { x: 0.9, y: 0.8 },
      { x: 0.15, y: 0.85 },
    ];
    for (let i = 0; i < 4; i += 1) {
      q = rotateQuad90CW(q);
      expect(isConvexQuad(q)).toBe(true);
    }
    expect(q[0].x).toBeCloseTo(0.1, 6);
    expect(q[0].y).toBeCloseTo(0.2, 6);

    // 프리셋별 출력 해상도
    const landscape = estimateTicketOutputSize(DEFAULT_TICKET_QUAD, 1000, 1000, 'landscape', 1024);
    expect(landscape.width).toBe(1024);
    expect(landscape.height).toBeLessThan(landscape.width);

    const portrait = estimateTicketOutputSize(DEFAULT_TICKET_QUAD, 1000, 1000, 'portrait', 1024);
    expect(portrait.height).toBe(1024);
    expect(portrait.width).toBe(512);

    const photoTicket = estimateTicketOutputSize(
      DEFAULT_TICKET_QUAD,
      1000,
      1000,
      'photo_ticket',
      1024,
    );
    expect(photoTicket.height).toBe(1024);
    expect(photoTicket.width).toBe(Math.round((1024 * 2) / 3));

    const autoWide = estimateTicketOutputSize(
      [
        { x: 0.1, y: 0.3 },
        { x: 0.9, y: 0.3 },
        { x: 0.9, y: 0.7 },
        { x: 0.1, y: 0.7 },
      ],
      1000,
      1000,
      'auto',
      1000,
    );
    expect(autoWide.width).toBe(1000);
    expect(autoWide.height).toBe(500);
  });

  it('자동 경계 추정(detectInitialTicketQuad)이 어두운 배경 위 밝은 티켓을 찾고, 단색 이미지에서는 기본 여백으로 안전 폴백한다', () => {
    const w = 100;
    const h = 80;
    // 어두운 배경(25) + 중앙(20..80, 15..65) 밝은 종이 티켓(235)
    const brightCard = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const inside = x >= 20 && x <= 80 && y >= 15 && y <= 65;
        const v = inside ? 235 : 25;
        brightCard[idx] = v;
        brightCard[idx + 1] = v;
        brightCard[idx + 2] = v;
        brightCard[idx + 3] = 255;
      }
    }
    const detected = detectInitialTicketQuad(brightCard, w, h);
    expect(isConvexQuad(detected)).toBe(true);
    expect(detected[0].x).toBeGreaterThan(0.14);
    expect(detected[0].x).toBeLessThan(0.26);
    expect(detected[1].x).toBeGreaterThan(0.74);
    expect(detected[1].x).toBeLessThan(0.86);

    // 완전히 균일한 저대비 이미지는 기본 사각형(DEFAULT_TICKET_QUAD)으로 폴백
    const flat = new Uint8ClampedArray(w * h * 4).fill(128);
    const fallback = detectInitialTicketQuad(flat, w, h);
    expect(fallback).toEqual(DEFAULT_TICKET_QUAD);
  });

  it('나무결 책상 위 기울어진 티켓·원근 사다리꼴·2장 세로 배치·흰 배경 위 컬러 티켓의 실제 4꼭짓점을 정밀 추정한다', () => {
    const pointInPoly = (x: number, y: number, poly: Array<{ x: number; y: number }>) => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
        const xi = poly[i].x;
        const yi = poly[i].y;
        const xj = poly[j].x;
        const yj = poly[j].y;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi) {
          inside = !inside;
        }
      }
      return inside;
    };

    const renderScene = (
      w: number,
      h: number,
      bgFn: (x: number, y: number) => [number, number, number],
      polys: Array<Array<{ x: number; y: number }>>,
      fgFn: (x: number, y: number) => [number, number, number],
    ) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const inFg = polys.some((poly) => pointInPoly(x, y, poly));
          const [r, g, b] = inFg ? fgFn(x, y) : bgFn(x, y);
          const idx = (y * w + x) * 4;
          data[idx] = Math.max(0, Math.min(255, r));
          data[idx + 1] = Math.max(0, Math.min(255, g));
          data[idx + 2] = Math.max(0, Math.min(255, b));
          data[idx + 3] = 255;
        }
      }
      return data;
    };

    const woodBg = (x: number, y: number): [number, number, number] => {
      const grain = Math.sin(y * 0.45 + Math.sin(x * 0.08) * 2) * 14 + ((x * 17 + y * 31) % 13) - 6;
      const grad = (x / 200) * 18;
      return [122 + grain + grad, 64 + grain * 0.6 + grad * 0.5, 34 + grain * 0.4];
    };
    const paperFg = (x: number, y: number): [number, number, number] => {
      const isText = (y % 14 === 0 || y % 14 === 1) && x % 7 < 4;
      return isText ? [35, 35, 40] : [238, 236, 228];
    };

    const w = 220;
    const h = 280;

    // 1) 나무 책상 위 -12도 기울어진 단일 티켓
    const ang = (-12 * Math.PI) / 180;
    const rot = (dx: number, dy: number) => ({
      x: 110 + dx * Math.cos(ang) - dy * Math.sin(ang),
      y: 140 + dx * Math.sin(ang) + dy * Math.cos(ang),
    });
    const tilted = [rot(-60, -90), rot(60, -90), rot(60, 90), rot(-60, 90)];
    const qTilted = detectInitialTicketQuad(renderScene(w, h, woodBg, [tilted], paperFg), w, h);
    expect(isConvexQuad(qTilted)).toBe(true);
    tilted.forEach((pt, idx) => {
      expect(Math.abs(qTilted[idx].x - pt.x / (w - 1))).toBeLessThan(0.03);
      expect(Math.abs(qTilted[idx].y - pt.y / (h - 1))).toBeLessThan(0.03);
    });

    // 2) 비스듬히 촬영된 원근 사다리꼴 티켓
    const trapezoid = [
      { x: 55, y: 40 },
      { x: 165, y: 45 },
      { x: 195, y: 235 },
      { x: 25, y: 230 },
    ];
    const qTrap = detectInitialTicketQuad(renderScene(w, h, woodBg, [trapezoid], paperFg), w, h);
    expect(isConvexQuad(qTrap)).toBe(true);
    trapezoid.forEach((pt, idx) => {
      expect(Math.abs(qTrap[idx].x - pt.x / (w - 1))).toBeLessThan(0.03);
      expect(Math.abs(qTrap[idx].y - pt.y / (h - 1))).toBeLessThan(0.03);
    });

    // 3) 나무 책상 위 2장 세로 배치(약간의 좌우 단차·간격 포함) — 두 장 통합 감지 및 하단 책상 제거
    const stackedA = [
      { x: 35, y: 35 },
      { x: 185, y: 30 },
      { x: 187, y: 130 },
      { x: 37, y: 135 },
    ];
    const stackedB = [
      { x: 30, y: 145 },
      { x: 180, y: 140 },
      { x: 182, y: 240 },
      { x: 32, y: 245 },
    ];
    const qStacked = detectInitialTicketQuad(
      renderScene(w, h, woodBg, [stackedA, stackedB], paperFg),
      w,
      h,
    );
    expect(isConvexQuad(qStacked)).toBe(true);
    expect(qStacked[0].y).toBeGreaterThan(0.09);
    expect(qStacked[0].y).toBeLessThan(0.16);
    expect(qStacked[2].y).toBeGreaterThan(0.83);
    expect(qStacked[2].y).toBeLessThan(0.9);
    expect(qStacked[0].x).toBeGreaterThan(0.11);
    expect(qStacked[1].x).toBeLessThan(0.89);

    // 4) 밝은 흰 책상 위 어두운 컬러 포토티켓
    const whiteBg = (x: number, y: number): [number, number, number] => [
      240 - (x % 5),
      240 - (y % 5),
      238,
    ];
    const crimsonFg = (_x: number, y: number): [number, number, number] => [110 + (y % 20), 28, 46];
    const photoRect = [
      { x: 40, y: 50 },
      { x: 180, y: 50 },
      { x: 180, y: 230 },
      { x: 40, y: 230 },
    ];
    const qDark = detectInitialTicketQuad(
      renderScene(w, h, whiteBg, [photoRect], crimsonFg),
      w,
      h,
    );
    expect(isConvexQuad(qDark)).toBe(true);
    expect(Math.abs(qDark[0].x - 40 / (w - 1))).toBeLessThan(0.03);
    expect(Math.abs(qDark[2].y - 230 / (h - 1))).toBeLessThan(0.03);

    // 5) 이미 여백 없이 꽉 찬 흰 종이 위 얇은 글씨만 있는 경우 오탐 축소 없이 기본 여백 폴백
    const fullText = renderScene(w, h, () => [238, 236, 230], [], () => [0, 0, 0]);
    for (let y = 20; y < h - 20; y += 16) {
      for (let x = 20; x < w - 20; x += 1) {
        if (x % 9 < 5) {
          const idx = (y * w + x) * 4;
          fullText[idx] = 30;
          fullText[idx + 1] = 30;
          fullText[idx + 2] = 30;
        }
      }
    }
    expect(detectInitialTicketQuad(fullText, w, h)).toEqual(DEFAULT_TICKET_QUAD);
  });

  it('티켓 필터(original / vivid / scan)가 원본 보존, 대비 보정, 감열지 스캔 화이트닝을 수행한다', () => {
    // 어두운 글자(70) + 누런 종이 배경(195, 185, 150) 샘플
    const makePixels = () => {
      const arr = new Uint8ClampedArray(100 * 4);
      for (let i = 0; i < 100; i += 1) {
        const idx = i * 4;
        if (i < 20) {
          arr[idx] = 70;
          arr[idx + 1] = 70;
          arr[idx + 2] = 75;
        } else {
          arr[idx] = 195;
          arr[idx + 1] = 185;
          arr[idx + 2] = 150;
        }
        arr[idx + 3] = 255;
      }
      return arr;
    };

    const orig = makePixels();
    const origCopy = new Uint8ClampedArray(orig);
    applyTicketFilterPixels(orig, 'original');
    expect(Array.from(orig)).toEqual(Array.from(origCopy));

    const vivid = makePixels();
    applyTicketFilterPixels(vivid, 'vivid');
    // 어두운 픽셀은 더 진하게, 밝은 종이는 더 밝게 확장
    expect(vivid[0]).toBeLessThan(70);
    expect(vivid[50 * 4]).toBeGreaterThan(195);

    const scan = makePixels();
    applyTicketFilterPixels(scan, 'scan');
    // 감열지 스캔 필터는 종이 배경의 누런 색차(R - B)를 줄이고 밝게 정리
    const bgIdx = 50 * 4;
    const origYellowDiff = 195 - 150;
    const scanYellowDiff = Math.abs(scan[bgIdx] - scan[bgIdx + 2]);
    expect(scanYellowDiff).toBeLessThan(origYellowDiff);
    expect(scan[bgIdx]).toBeGreaterThan(220);
  });
});

describe('Phase 1-2: AI Worker 클라이언트 · 티켓 자동 매칭 · Apple URL Scheme 파서 검증', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('resolveWorkerBaseUrl, fetchWorkerCapabilities, requestTicketOcr, requestAiParseReview, requestAiRunSkill이 Worker와 통신한다', async () => {
    expect(resolveWorkerBaseUrl('https://proxy.example.workers.dev/embed/')).toBe(
      'https://proxy.example.workers.dev',
    );
    expect(resolveWorkerBaseUrl('https://proxy.example.workers.dev/')).toBe(
      'https://proxy.example.workers.dev',
    );

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            ok: true,
            model: '@cf/baai/bge-m3',
            stateless: true,
            geminiConfigured: true,
            geminiDefaultModel: 'gemini-helium',
            geminiLiteModel: 'gemini-3.5-flash-lite',
            capabilities: ['embed', 'ticket-ocr', 'ai-parse-review', 'ai-run-skill'],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/ticket-ocr')) {
        const headers = init?.headers as Record<string, string>;
        expect(headers['X-App-Client-Key']).toBe('test-key');
        return new Response(
          JSON.stringify({
            ok: true,
            modelUsed: 'gemini-helium',
            result: {
              title: '벚꽃동산',
              watchedDate: '2026-11-12',
              showTime: '19:30',
              venue: 'LG아트센터 서울',
              runtimeMin: 120,
              ticket: {
                seat: '1층 A구역 5열 11번',
                seatGrade: 'R석',
                price: 75000,
                discountType: '조기예매',
                bookingChannel: 'NOL티켓',
                cast: ['전도연', '박해수'],
                production: 'LG아트센터',
              },
              needsCheck: false,
              uncertainFields: [],
              ocrNote: '',
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/ai/parse-review')) {
        return new Response(
          JSON.stringify({
            ok: true,
            modelUsed: 'gemini-3.5-flash-lite',
            patch: {
              title: '벚꽃동산',
              oneLiner: '사라지는 정원의 마지막 숨결',
              internalThemes: ['상실', '변화'],
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/ai/run-skill')) {
        return new Response(
          JSON.stringify({
            ok: true,
            modelUsed: 'gemini-helium',
            patch: {
              title: '벚꽃동산',
              oneLiner: '커스텀 스킬로 정리된 한줄평',
              directionAndScript: '연출과 대사의 리듬이 돋보였다.',
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 });
    });

    const caps = await fetchWorkerCapabilities('https://proxy.example.workers.dev/embed', {
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(caps.ok).toBe(true);
    expect(caps.geminiConfigured).toBe(true);
    expect(caps.capabilities).toContain('ticket-ocr');

    const ocr = await requestTicketOcr(
      'https://proxy.example.workers.dev/embed',
      { imageBase64: 'AAAA', mimeType: 'image/webp', modelTier: 'precise' },
      { clientKey: 'test-key', fetchImpl: mockFetch as unknown as typeof fetch },
    );
    expect(ocr.modelUsed).toBe('gemini-helium');
    expect(ocr.result.title).toBe('벚꽃동산');
    expect(ocr.result.ticket.price).toBe(75000);

    const parsed = await requestAiParseReview(
      'https://proxy.example.workers.dev',
      '완성된 원문 텍스트',
      'lite',
      { fetchImpl: mockFetch as unknown as typeof fetch },
    );
    expect(parsed.patch.internalThemes).toEqual(['상실', '변화']);

    const skilled = await requestAiRunSkill(
      'https://proxy.example.workers.dev',
      { memoText: '자유 메모', customSkillPrompt: '내 문체로 정리해줘' },
      { fetchImpl: mockFetch as unknown as typeof fetch },
    );
    expect(skilled.patch.oneLiner).toBe('커스텀 스킬로 정리된 한줄평');
  });

  it('티켓 스캔 매칭 · 대기 티켓 자동 매칭 · 외부 Gemini 스킬용 번들 포맷 · AI 환경설정이 동작한다', () => {
    const waiting = makeWaitingTicket();
    const written = makeSampleReview();
    const reviews = [waiting, written];

    // 기존 후기와 날짜+작품명(+회차) 일치 매칭
    expect(
      findMatchingReviewForTicketScan(reviews, {
        title: '조씨 고아, 복수의 씨앗',
        watchedDate: '2026-10-05',
        showTime: '19:30',
      })?.id,
    ).toBe('rev-existing-1');

    // 후기 대기 티켓만 자동 매칭 (이미 본문이 있는 후기는 제외)
    expect(
      findMatchingWaitingTicketForReview(reviews, {
        title: '벚꽃동산',
        watchedDate: '2026-11-12',
      })?.id,
    ).toBe('ticket-wait-1');
    expect(
      findMatchingWaitingTicketForReview(reviews, {
        title: '조씨 고아, 복수의 씨앗',
        watchedDate: '2026-10-05',
      }),
    ).toBeNull();

    const bundle = formatMemoBundleForExternalSkill({
      title: '벚꽃동산',
      watchedDate: '2026-11-12',
      dateUncertain: false,
      performancePeriod: '',
      dateHint: '',
      personalCode: '',
      showTime: '19:30',
      runtimeMin: '120',
      venue: 'LG아트센터 서울',
      selectionReason: '',
      oneLiner: '',
      directionAndScript: '',
      acting: '',
      stagecraft: '',
      recommendation: '',
      recommendationStatus: 'unspecified',
      postscripts: [],
      hashtags: [],
      hideHashtagsOnCopy: false,
      internalThemes: [],
      photoFileIds: [],
      ticket: {
        photoFileIds: ['ticket-photo-1'],
        seat: '1층 A구역 5열 11번',
        seatGrade: 'R석',
        price: '75000',
        discountType: '',
        bookingChannel: '',
        cast: ['전도연', '박해수'],
        production: 'LG아트센터',
      },
      rawMemo: '마지막 도끼 소리가 오래 남았다.',
    } satisfies ComposeDraftPayload);

    expect(bundle).toContain('[공연 · 티켓 정보]');
    expect(bundle).toContain('작품명: 벚꽃동산');
    expect(bundle).toContain('좌석: R석 1층 A구역 5열 11번');
    expect(bundle).toContain('출연진: 전도연, 박해수');
    expect(bundle).toContain('[관극 메모]');
    expect(bundle).toContain('마지막 도끼 소리가 오래 남았다.');

    // 로컬 환경설정 기본값 및 변경
    expect(getPreferredComposeMode()).toBe('memo');
    expect(getPreferredOcrTier()).toBe('precise');
    setPreferredComposeMode('paste');
    setPreferredOcrTier('lite');
    expect(getPreferredComposeMode()).toBe('paste');
    expect(getPreferredOcrTier()).toBe('lite');
  });

  it('Apple 단축어 커스텀 URL Scheme(dresscircle://) 파서가 scan / import(memo·paste)를 안전하게 파싱한다', () => {
    expect(parseDressCircleDeepLink('dresscircle://scan')).toEqual({ action: 'scan' });
    expect(
      parseDressCircleDeepLink(
        `dresscircle://import?mode=memo&text=${encodeURIComponent('애플 메모장에서 보낸 감상')}`,
      ),
    ).toEqual({
      action: 'import',
      mode: 'memo',
      text: '애플 메모장에서 보낸 감상',
    });
    expect(
      parseDressCircleDeepLink(
        `dresscircle://import?mode=paste&text=${encodeURIComponent('완성본 텍스트')}`,
      ),
    ).toEqual({
      action: 'import',
      mode: 'paste',
      text: '완성본 텍스트',
    });
    expect(parseDressCircleDeepLink('https://evil.example.com/import?text=xss')).toBeNull();
    expect(parseDressCircleDeepLink('dresscircle://unknown')).toBeNull();
  });

  it('스키마 하위호환: customSkillPrompt와 draft.rawMemo가 Zod 검증을 통과하고 스토어 mergeTicketIntoReview가 기존 본문을 보존한다', async () => {
    const db: TheaterDatabase = createEmptyTheaterDatabase();
    db.metadata.customSkillPrompt = '담백하고 절제된 톤으로 정리할 것';
    db.reviews = [makeSampleReview()];
    db.drafts = [
      {
        id: 'draft-memo-1',
        title: '햄릿',
        watchedDate: '2026-12-01',
        personalCode: '',
        showTime: '19:30',
        runtimeMin: null,
        venue: '명동예술극장',
        selectionReason: '',
        oneLiner: '',
        critique: { directionAndScript: '', acting: '', stagecraft: '' },
        recommendation: '',
        recommendationStatus: 'unspecified',
        postscripts: [],
        hashtags: [],
        hideHashtagsOnCopy: false,
        internalThemes: [],
        photoFileIds: [],
        rawMemo: '애플 메모장 스타일로 먼저 적어 둔 초안',
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:05:00.000Z',
      },
    ];

    const validated = parseTheaterDatabase(db);
    expect(validated.metadata.customSkillPrompt).toBe('담백하고 절제된 톤으로 정리할 것');
    expect(validated.drafts?.[0].rawMemo).toBe('애플 메모장 스타일로 먼저 적어 둔 초안');

    await useTheaterStore.getState().signOutAndReset();
    await useTheaterStore.getState().startLocalTestMode(db);

    const merged = await useTheaterStore.getState().mergeTicketIntoReview(
      'rev-existing-1',
      {
        photoFileIds: ['scanned-ticket-99'],
        seat: '1층 C열 7번',
        price: 50000,
        cast: ['정영', '하성광'],
      },
      { runtimeMin: 145 },
    );

    expect(merged.oneLiner).toBe('비극의 여백을 유머와 리듬으로 채운 무대');
    expect(merged.ticket?.photoFileIds).toEqual(['scanned-ticket-99']);
    expect(merged.ticket?.seat).toBe('1층 C열 7번');
    expect(merged.ticket?.price).toBe(50000);
    expect(merged.ticket?.cast).toEqual(['정영', '하성광']);
  });
});

describe('Phase 1-3: 3모드 글쓰기 스튜디오 · 후기 대기 티켓 인박스 · 설정 UI 통합 테스트', () => {
  beforeEach(async () => {
    localStorage.clear();
    await useTheaterStore.getState().signOutAndReset();
    const db = createEmptyTheaterDatabase();
    db.reviews = [makeWaitingTicket(), makeSampleReview()];
    await useTheaterStore.getState().startLocalTestMode(db);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ComposePage는 기본 자유 메모(애플 메모장) 모드로 열리며 rawMemo 임시저장 및 메모+티켓 복사를 지원한다', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(
      <MemoryRouter initialEntries={['/compose']}>
        <ComposePage />
      </MemoryRouter>,
    );

    // 기본 탭은 '자유 메모'
    const memoTab = screen.getByRole('tab', { name: /자유 메모/ });
    expect(memoTab).toHaveAttribute('aria-selected', 'true');

    await user.type(screen.getByLabelText('연극 제목'), '고도를 기다리며');
    await user.type(screen.getByLabelText('공연장명'), '예술의전당 자유소극장');
    await user.type(
      screen.getByLabelText('자유 관극 메모'),
      '블라디미르와 에스트라공의 침묵 사이에서 관객의 웃음이 묘하게 슬펐다.',
    );

    // [메모+티켓 복사 (내 Gemini 스킬용)] 클릭 시 번들 복사 검증
    await user.click(screen.getByRole('button', { name: /메모\+티켓 복사/ }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain('작품명: 고도를 기다리며');
    expect(copied).toContain('블라디미르와 에스트라공의 침묵');

    // [임시저장] 클릭 시 db.drafts에 rawMemo 저장 검증
    await user.click(screen.getByRole('button', { name: '임시저장' }));
    await waitFor(() => {
      const drafts = useTheaterStore.getState().db?.drafts ?? [];
      expect(drafts).toHaveLength(1);
      expect(drafts[0].rawMemo).toContain('블라디미르와 에스트라공의 침묵');
    });

    // '9단' 리터럴 문구 미노출 불변식 유지
    expect(screen.queryByText(/9단/)).not.toBeInTheDocument();
  });

  it('완성본 1초 등록 모드에서 Gemini 완성 텍스트를 붙여넣으면 후기 대기 티켓을 자동 감지해 중복 없이 합쳐 저장한다', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/compose?mode=paste']}>
        <Routes>
          <Route path="/compose" element={<ComposePage />} />
          <Route path="/" element={<ReviewsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const pasteTab = screen.getByRole('tab', { name: /완성본 1초 등록/ });
    expect(pasteTab).toHaveAttribute('aria-selected', 'true');

    const pasteBox = screen.getByLabelText('완성 후기 붙여넣기 영역');
    await user.click(pasteBox);
    await user.paste(
      [
        '벚꽃동산\n20261112-8.0 19:30 (120분)\nLG아트센터 서울\n전도연·박해수 캐스팅',
        '사라지는 정원의 마지막 숨결을 붙잡은 무대.',
        '사이먼 스톤 연출의 현대적 각색이 날카롭게 파고들었다.',
        '전도연의 호흡과 표정이 객석을 흔들었다.',
        '유리 벽면과 조명 대비가 계절의 변화를 선명하게 드러냈다.',
        '고전의 동시대적 해석을 좋아하는 관객에게 추천.',
        '+ 1층 A구역 시야 쾌적.\n#벚꽃동산 #LG아트센터서울',
      ].join('\n\n'),
    );

    // 대기 중인 '벚꽃동산' 티켓 자동 매칭 배너 노출 확인
    expect(await screen.findByText(/후기 대기 중인 ‘벚꽃동산’/)).toBeInTheDocument();

    // [저장] 클릭 시 신규 중복 생성 없이 기존 'ticket-wait-1' 레코드에 합쳐 저장
    await user.click(screen.getByRole('button', { name: /^저장$/ }));

    await waitFor(() => {
      const reviews = useTheaterStore.getState().db?.reviews ?? [];
      expect(reviews).toHaveLength(2);
      const merged = reviews.find((r) => r.id === 'ticket-wait-1')!;
      expect(hasReviewBody(merged)).toBe(true);
      expect(merged.oneLiner).toContain('사라지는 정원의 마지막 숨결');
      expect(merged.ticket?.photoFileIds).toEqual(['ticket-photo-1']);
      expect(merged.ticket?.seat).toBe('1층 A구역 5열 11번');
      expect(merged.ticket?.price).toBe(75000);
    });
  });

  it('ReviewsPage는 B안 정책으로 기본 탭에서 인박스를 숨기고 티켓 기록 탭에서 후기 대기 티켓 인박스와 티켓 스캔을 연다', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ReviewsPage />} />
          <Route path="/compose" element={<ComposePage />} />
        </Routes>
      </MemoryRouter>,
    );

    // 기본(전체) 피드에서는 후기 대기 티켓 인박스를 숨겨 첫 화면을 깔끔하게 유지
    expect(screen.queryByRole('region', { name: '후기 대기 티켓 인박스' })).not.toBeInTheDocument();

    // '티켓 기록' 탭 전환 시 인박스 노출 확인
    const filterGroup = screen.getByRole('group', { name: '기록 유형 필터' });
    await user.click(within(filterGroup).getByRole('button', { name: /티켓 기록 1/ }));

    const inbox = screen.getByRole('region', { name: '후기 대기 티켓 인박스' });
    expect(within(inbox).getByText(/후기 대기 티켓/)).toBeInTheDocument();
    expect(within(inbox).getByText(/최근: 벚꽃동산/)).toBeInTheDocument();
    expect(within(inbox).getByRole('button', { name: '자유 메모' })).toBeInTheDocument();
    expect(within(inbox).getByRole('button', { name: '완성본 연결' })).toBeInTheDocument();

    // [티켓 스캔] 클릭 -> TicketScanModal 오픈 확인
    await user.click(within(inbox).getByRole('button', { name: /티켓 스캔/ }));
    expect(await screen.findByText('실물 티켓 스캔')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /카메라로 티켓 찍기/ })).toBeInTheDocument();
  });

  it('SettingsPage에서 글쓰기 환경 · Apple 단축어 & 내 Gemini 스킬을 열고 커스텀 스킬 지침과 기본 모드를 저장한다', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage />
      </MemoryRouter>,
    );

    // 기본 접힘 상태 -> 클릭해서 열기
    await user.click(
      screen.getByRole('button', { name: /글쓰기 환경 · Apple 단축어 & 내 Gemini 스킬/ }),
    );

    // 기본 작성 모드 변경
    await user.click(screen.getByRole('button', { name: '완성본 1초 등록' }));
    expect(getPreferredComposeMode()).toBe('paste');

    // 기본 OCR 모델 변경
    await user.click(screen.getByRole('button', { name: /절약 Flash-Lite/ }));
    expect(getPreferredOcrTier()).toBe('lite');

    // 커스텀 스킬 지침 입력 및 저장 -> db.metadata.customSkillPrompt 반영
    const skillInput = screen.getByLabelText(/내 Gemini 스킬 지침/);
    await user.type(skillInput, '내 말투는 간결하고 비유를 아끼지 말 것.');
    await user.click(screen.getByRole('button', { name: '스킬 지침 저장' }));

    await waitFor(() => {
      expect(useTheaterStore.getState().db?.metadata.customSkillPrompt).toBe(
        '내 말투는 간결하고 비유를 아끼지 말 것.',
      );
    });

    // Apple 단축어 URL 안내 노출 및 '9단' 문구 미노출 검증
    expect(screen.getByText('dresscircle://import?mode=memo&text=')).toBeInTheDocument();
    expect(screen.getByText('dresscircle://import?mode=paste&text=')).toBeInTheDocument();
    expect(screen.getByText('dresscircle://scan')).toBeInTheDocument();
    expect(screen.queryByText(/9단/)).not.toBeInTheDocument();
  });

  it('티켓 기록 수정(?edit=)에서 자유 메모(rawMemo)를 작성하고 [저장]하면 유실 없이 보관·표시·복사·재편집된다', async () => {
    const user = userEvent.setup();
    const memoText = '2막의 조명이 무대 전체를 천천히 삼키는 장면이 오래 남았다.\n+ 배우 호흡이 유독 좋았다.';

    const { unmount } = render(
      <MemoryRouter initialEntries={['/compose?edit=ticket-wait-1&mode=memo']}>
        <Routes>
          <Route path="/" element={<ReviewsPage />} />
          <Route path="/compose" element={<ComposePage />} />
        </Routes>
      </MemoryRouter>,
    );

    const memoBox = screen.getByLabelText('자유 관극 메모');
    await user.type(memoBox, memoText);
    await user.click(screen.getByRole('button', { name: /^저장$/ }));

    await waitFor(() => {
      const saved = useTheaterStore.getState().db?.reviews.find((r) => r.id === 'ticket-wait-1');
      expect(saved).toBeTruthy();
      expect(saved?.rawMemo).toBe(memoText);
      expect(hasReviewBody(saved!)).toBe(true);
      expect(hasStructuredReviewBody(saved!)).toBe(false);
      expect(saved?.ticket?.seat).toBe('1층 A구역 5열 11번');
      expect(saved?.ticket?.photoFileIds).toEqual(['ticket-photo-1']);
    });

    const savedMemoReview = useTheaterStore
      .getState()
      .db!.reviews.find((r) => r.id === 'ticket-wait-1')!;
    expect(formatReviewForInstagram(savedMemoReview)).toContain(memoText);

    // 정형 본문이 있는 후기에서는 rawMemo가 인스타 복사본에 섞이지 않아야 한다
    expect(
      formatReviewForInstagram({
        ...savedMemoReview,
        critique: {
          directionAndScript: '정리된 연출 비평',
          acting: '',
          stagecraft: '',
        },
      }),
    ).not.toContain('오래 남았다');

    // ReviewsPage 카드에 메모 배지/본문 노출 및 상세 시트 자유 메모 카드 표시 검증
    expect(await screen.findByText('메모')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '벚꽃동산' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('자유 메모 후기')).toBeInTheDocument();
    expect(within(dialog).getByText(/2막의 조명이 무대 전체를/)).toBeInTheDocument();
    unmount();

    // 재편집 시 자유 메모 모드로 열리며 기존 rawMemo가 그대로 복원된다
    render(
      <MemoryRouter initialEntries={['/compose?edit=ticket-wait-1']}>
        <Routes>
          <Route path="/compose" element={<ComposePage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByLabelText('자유 관극 메모')).toHaveValue(memoText);
  });
});
