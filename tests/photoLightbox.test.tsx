import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoLoadState } from '@/services/media/photoLoader';

const photoLoaderMock = vi.hoisted(() => ({
  usePhotoState: vi.fn((fileId: string | null): PhotoLoadState =>
    fileId ? { url: `blob:mock-${fileId}`, status: 'loaded' } : { url: null, status: 'idle' },
  ),
}));

vi.mock('@/services/media/photoLoader', () => ({
  usePhotoState: photoLoaderMock.usePhotoState,
}));

import { BottomSheet } from '@/components/common/BottomSheet';
import {
  PhotoLightbox,
  clampLightboxTransform,
  computeFocalZoomTransform,
} from '@/components/common/PhotoLightbox';

function createTouchList(points: Array<{ clientX: number; clientY: number }>) {
  return points.map((p, idx) => ({
    identifier: idx + 1,
    clientX: p.clientX,
    clientY: p.clientY,
    pageX: p.clientX,
    pageY: p.clientY,
    screenX: p.clientX,
    screenY: p.clientY,
  })) as unknown as Touch[];
}

function dispatchTouch(
  target: EventTarget,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  touches: Array<{ clientX: number; clientY: number }>,
  changedTouches: Array<{ clientX: number; clientY: number }> = touches,
) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperty(event, 'touches', { value: createTouchList(touches) });
  Object.defineProperty(event, 'changedTouches', { value: createTouchList(changedTouches) });
  Object.defineProperty(event, 'targetTouches', { value: createTouchList(touches) });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function mockStageAndImageLayout(stage: HTMLElement, img: HTMLElement) {
  Object.defineProperty(stage, 'clientWidth', { configurable: true, value: 400 });
  Object.defineProperty(stage, 'clientHeight', { configurable: true, value: 800 });
  stage.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: 400,
      bottom: 800,
      width: 400,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  Object.defineProperty(img, 'offsetWidth', { configurable: true, value: 300 });
  Object.defineProperty(img, 'offsetHeight', { configurable: true, value: 600 });
  img.getBoundingClientRect = () =>
    ({
      left: 50,
      top: 100,
      right: 350,
      bottom: 700,
      width: 300,
      height: 600,
      x: 50,
      y: 100,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe('PhotoLightbox 제스처 줌 · Ghost-Click 차단 · 상태 카드 & BottomSheet 3중 잠금', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    photoLoaderMock.usePhotoState.mockImplementation((fileId: string | null): PhotoLoadState =>
      fileId ? { url: `blob:mock-${fileId}`, status: 'loaded' } : { url: null, status: 'idle' },
    );
    document.documentElement.style.overflow = '';
    document.documentElement.style.overscrollBehavior = '';
    document.body.style.overflow = '';
    document.body.style.overscrollBehavior = '';
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('clampLightboxTransform과 computeFocalZoomTransform은 배율(1x~4x)·오프셋 클램프와 초점 고정을 정확히 계산한다', () => {
    const bounds = { stageWidth: 400, stageHeight: 800, baseWidth: 300, baseHeight: 600 };

    // 1x 이하는 원점 초기화
    expect(clampLightboxTransform({ scale: 0.5, x: 120, y: -80 }, bounds)).toEqual({
      scale: 1,
      x: 0,
      y: 0,
    });

    // 2x 시 maxX=(600-400)/2=100, maxY=(1200-800)/2=200
    expect(clampLightboxTransform({ scale: 2, x: 250, y: -350 }, bounds)).toEqual({
      scale: 2,
      x: 100,
      y: -200,
    });

    // 최대 배율 4x 상한
    expect(clampLightboxTransform({ scale: 9, x: 0, y: 0 }, bounds).scale).toBe(4);

    // 탭 지점 (40, -60) 기준 2.5x 확대 시 x = 40*(1-2.5) = -60, y = -60*(1-2.5) = 90
    const zoomed = computeFocalZoomTransform(
      { scale: 1, x: 0, y: 0 },
      2.5,
      40,
      -60,
      40,
      -60,
      bounds,
    );
    expect(zoomed).toEqual({ scale: 2.5, x: -60, y: 90 });
  });

  it('핀치 확대·드래그 팬·더블탭 토글·우상단 줌 버튼·데스크톱 휠 및 fileId 변경 시 초기화를 지원한다', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T12:00:00Z'));

    const onClose = vi.fn();
    const { rerender } = render(
      <PhotoLightbox fileId="photo-1" alt="커튼콜 사진" onClose={onClose} />,
    );

    const stage = screen.getByTestId('photo-lightbox-stage');
    const img = screen.getByRole('img', { name: '커튼콜 사진' });
    mockStageAndImageLayout(stage, img);
    expect(img.getAttribute('data-scale')).toBe('1.00');

    // 두 손가락 핀치 확대 (거리 100 -> 200 = 2.0x)
    dispatchTouch(img, 'touchstart', [
      { clientX: 150, clientY: 400 },
      { clientX: 250, clientY: 400 },
    ]);
    dispatchTouch(img, 'touchmove', [
      { clientX: 100, clientY: 400 },
      { clientX: 300, clientY: 400 },
    ]);
    dispatchTouch(img, 'touchend', [], [
      { clientX: 100, clientY: 400 },
      { clientX: 300, clientY: 400 },
    ]);
    expect(img.getAttribute('data-scale')).toBe('2.00');
    expect(onClose).not.toHaveBeenCalled();

    // 확대 상태에서 한 손가락 팬 이동
    dispatchTouch(img, 'touchstart', [{ clientX: 200, clientY: 400 }]);
    dispatchTouch(img, 'touchmove', [{ clientX: 220, clientY: 400 }]);
    dispatchTouch(img, 'touchmove', [{ clientX: 270, clientY: 440 }]);
    dispatchTouch(img, 'touchend', [], [{ clientX: 270, clientY: 440 }]);
    expect(img.style.transform).toContain('translate3d(50px, 40px, 0) scale(2)');

    // 확대 상태 배경 단탭은 닫히지 않음
    vi.advanceTimersByTime(500);
    dispatchTouch(stage, 'touchstart', [{ clientX: 10, clientY: 10 }]);
    dispatchTouch(stage, 'touchend', [], [{ clientX: 10, clientY: 10 }]);
    expect(onClose).not.toHaveBeenCalled();

    // 우상단 축소 버튼으로 1x 복귀 후 확대 버튼으로 2.5x 전환
    fireEvent.click(screen.getByRole('button', { name: '축소' }));
    expect(img.getAttribute('data-scale')).toBe('1.00');

    fireEvent.click(screen.getByRole('button', { name: '확대' }));
    expect(img.getAttribute('data-scale')).toBe('2.50');

    // fileId 변경 시 1x 초기화 및 휠 확대 동작
    rerender(<PhotoLightbox fileId="photo-2" alt="티켓 사진" onClose={onClose} />);
    const img2 = screen.getByRole('img', { name: '티켓 사진' });
    mockStageAndImageLayout(stage, img2);
    expect(img2.getAttribute('data-scale')).toBe('1.00');

    fireEvent.wheel(stage, { deltaY: -300, clientX: 200, clientY: 400 });
    expect(Number(img2.getAttribute('data-scale'))).toBeGreaterThan(1.5);

    // 확대 중에도 X 버튼은 즉시 닫기
    fireEvent.click(screen.getByRole('button', { name: '사진 닫기' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('1x 배경 터치 닫기 시 450ms 이내 Ghost-Click을 차단하고, 다음 touchstart 후에는 즉시 클릭을 허용한다', () => {
    vi.useFakeTimers();
    const behindClick = vi.fn();
    let isOpen = true;

    const { rerender } = render(
      <div>
        <button type="button" onClick={behindClick}>
          하위 삭제 버튼
        </button>
        <PhotoLightbox
          fileId={isOpen ? 'photo-ghost' : null}
          alt="고스트 테스트"
          onClose={() => {
            isOpen = false;
          }}
        />
      </div>,
    );

    const stage = screen.getByTestId('photo-lightbox-stage');
    const img = screen.getByRole('img', { name: '고스트 테스트' });
    mockStageAndImageLayout(stage, img);

    dispatchTouch(stage, 'touchstart', [{ clientX: 15, clientY: 15 }]);
    const endEv = dispatchTouch(stage, 'touchend', [], [{ clientX: 15, clientY: 15 }]);
    expect(endEv.defaultPrevented).toBe(true);
    expect(isOpen).toBe(false);

    rerender(
      <div>
        <button type="button" onClick={behindClick}>
          하위 삭제 버튼
        </button>
        <PhotoLightbox fileId={null} alt="고스트 테스트" onClose={vi.fn()} />
      </div>,
    );

    const behindBtn = screen.getByRole('button', { name: '하위 삭제 버튼' });

    // touchend 직후 합성 click 차단
    fireEvent.click(behindBtn);
    expect(behindClick).not.toHaveBeenCalled();

    // 다시 열었다가 닫은 뒤, 사용자가 새 touchstart를 시작하면 450ms 전이라도 정상 클릭 통과
    isOpen = true;
    rerender(
      <div>
        <button type="button" onClick={behindClick}>
          하위 삭제 버튼
        </button>
        <PhotoLightbox
          fileId="photo-ghost-2"
          alt="고스트 테스트 2"
          onClose={() => {
            isOpen = false;
          }}
        />
      </div>,
    );
    const stage2 = screen.getByTestId('photo-lightbox-stage');
    const img2 = screen.getByRole('img', { name: '고스트 테스트 2' });
    mockStageAndImageLayout(stage2, img2);
    dispatchTouch(stage2, 'touchstart', [{ clientX: 15, clientY: 15 }]);
    dispatchTouch(stage2, 'touchend', [], [{ clientX: 15, clientY: 15 }]);
    rerender(
      <div>
        <button type="button" onClick={behindClick}>
          하위 삭제 버튼
        </button>
        <PhotoLightbox fileId={null} alt="고스트 테스트 2" onClose={vi.fn()} />
      </div>,
    );

    dispatchTouch(window, 'touchstart', [{ clientX: 50, clientY: 50 }]);
    fireEvent.click(behindBtn);
    expect(behindClick).toHaveBeenCalledTimes(1);
  });

  it('PhotoLightbox는 pending_bundle과 auth_required 상태 안내 카드를 정상 렌더링한다', () => {
    photoLoaderMock.usePhotoState.mockReturnValueOnce({ url: null, status: 'pending_bundle' });
    const { rerender } = render(
      <PhotoLightbox fileId="bundle:sample.webp" alt="번들 사진" onClose={vi.fn()} />,
    );
    expect(screen.getByText(/사진 번들이 아직 업로드되지 않았습니다/)).toBeTruthy();

    photoLoaderMock.usePhotoState.mockReturnValueOnce({ url: null, status: 'auth_required' });
    rerender(<PhotoLightbox fileId="drive-photo-auth" alt="원본 사진" onClose={vi.fn()} />);
    expect(screen.getByText(/구글 토큰이 만료되어 Drive 원본 사진을 불러올 수 없습니다/)).toBeTruthy();
  });

  it('BottomSheet 열림/닫힘 시 html과 body 양쪽의 overflow 및 overscrollBehavior를 잠그고 중첩 시트 해제 후 원복한다', () => {
    document.documentElement.style.overflow = 'auto';
    document.documentElement.style.overscrollBehavior = 'auto';
    document.body.style.overflow = 'visible';
    document.body.style.overscrollBehavior = 'contain';

    const { rerender } = render(
      <>
        <BottomSheet open={true} onClose={vi.fn()} title="외부 시트">
          <div>외부 본문</div>
        </BottomSheet>
        <BottomSheet open={true} onClose={vi.fn()} title="중첩 시트">
          <div>내부 본문</div>
        </BottomSheet>
      </>,
    );

    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.documentElement.style.overscrollBehavior).toBe('none');
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.overscrollBehavior).toBe('none');

    // 내부 시트만 닫혀도 외부 시트가 남아 있으므로 잠금 유지
    rerender(
      <>
        <BottomSheet open={true} onClose={vi.fn()} title="외부 시트">
          <div>외부 본문</div>
        </BottomSheet>
        <BottomSheet open={false} onClose={vi.fn()} title="중첩 시트">
          <div>내부 본문</div>
        </BottomSheet>
      </>,
    );
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('hidden');

    // 외부 시트까지 닫히면 기존 스타일 정확히 복원
    rerender(
      <>
        <BottomSheet open={false} onClose={vi.fn()} title="외부 시트">
          <div>외부 본문</div>
        </BottomSheet>
        <BottomSheet open={false} onClose={vi.fn()} title="중첩 시트">
          <div>내부 본문</div>
        </BottomSheet>
      </>,
    );
    expect(document.documentElement.style.overflow).toBe('auto');
    expect(document.documentElement.style.overscrollBehavior).toBe('auto');
    expect(document.body.style.overflow).toBe('visible');
    expect(document.body.style.overscrollBehavior).toBe('contain');
  });

  it('UX 2차: 다중 사진 라이트박스는 카운터(1 / 3)·이전/다음 버튼·키보드 방향키·1x 수평 스와이프를 지원하고 확대 중에는 스와이프를 차단한다', () => {
    const onClose = vi.fn();
    render(
      <PhotoLightbox
        fileId="p-2"
        fileIds={['p-1', 'p-2', 'p-3']}
        initialIndex={1}
        alt="멀티 사진"
        onClose={onClose}
      />,
    );

    // 초기 2 / 3 표시
    expect(screen.getByText('2 / 3')).toBeTruthy();
    expect(screen.getByRole('img', { name: '멀티 사진 (2/3)' })).toBeTruthy();

    // 다음 버튼 -> 3 / 3 및 끝에서 비활성
    fireEvent.click(screen.getByRole('button', { name: '다음 사진' }));
    expect(screen.getByText('3 / 3')).toBeTruthy();
    expect((screen.getByRole('button', { name: '다음 사진' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    // 키보드 ArrowLeft -> 2 / 3, 다시 ArrowLeft -> 1 / 3 (시작점에서 이전 버튼 비활성)
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByText('2 / 3')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByText('1 / 3')).toBeTruthy();
    expect((screen.getByRole('button', { name: '이전 사진' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    // 1x 수평 왼쪽 스와이프(dx = -120) -> 2 / 3
    const stage = screen.getByTestId('photo-lightbox-stage');
    const img1 = screen.getByRole('img', { name: '멀티 사진 (1/3)' });
    mockStageAndImageLayout(stage, img1);
    dispatchTouch(img1, 'touchstart', [{ clientX: 280, clientY: 400 }]);
    dispatchTouch(img1, 'touchmove', [{ clientX: 160, clientY: 405 }]);
    dispatchTouch(img1, 'touchend', [], [{ clientX: 160, clientY: 405 }]);
    expect(screen.getByText('2 / 3')).toBeTruthy();

    // 확대 상태(2.5x)에서는 수평 드래그가 사진 전환이 아닌 팬으로 동작해야 함
    fireEvent.click(screen.getByRole('button', { name: '확대' }));
    const img2 = screen.getByRole('img', { name: '멀티 사진 (2/3)' });
    mockStageAndImageLayout(stage, img2);
    dispatchTouch(img2, 'touchstart', [{ clientX: 280, clientY: 400 }]);
    dispatchTouch(img2, 'touchmove', [{ clientX: 140, clientY: 400 }]);
    dispatchTouch(img2, 'touchend', [], [{ clientX: 140, clientY: 400 }]);
    expect(screen.getByText('2 / 3')).toBeTruthy();

    // 축소 후 수평 오른쪽 스와이프(dx = +120) -> 1 / 3
    fireEvent.click(screen.getByRole('button', { name: '축소' }));
    const img2Reset = screen.getByRole('img', { name: '멀티 사진 (2/3)' });
    mockStageAndImageLayout(stage, img2Reset);
    dispatchTouch(img2Reset, 'touchstart', [{ clientX: 120, clientY: 400 }]);
    dispatchTouch(img2Reset, 'touchmove', [{ clientX: 240, clientY: 400 }]);
    dispatchTouch(img2Reset, 'touchend', [], [{ clientX: 240, clientY: 400 }]);
    expect(screen.getByText('1 / 3')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
