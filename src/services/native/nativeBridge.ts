import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { handleTopModalBack } from '@/components/common/BottomSheet';
import type { ThemeMode } from '@/types/schema';

/**
 * Light/Dark 테마 변경 시 OS 상태바(및 Android 시스템 바) 스타일 동기화
 */
export async function syncStatusBar(theme: ThemeMode): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const platform = Capacitor.getPlatform();
    if (platform === 'android') {
      await SystemBars.setStyle({
        style: theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
      }).catch(() => undefined);
      const { StatusBar, Style } = await import('@capacitor/status-bar');
      await StatusBar.setStyle({
        style: theme === 'dark' ? Style.Dark : Style.Light,
      }).catch(() => undefined);
      await StatusBar.setBackgroundColor({
        color: theme === 'dark' ? '#101013' : '#FAF8F5',
      }).catch(() => undefined);
      return;
    }
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setOverlaysWebView({ overlay: true }).catch(() => undefined);
    await StatusBar.setStyle({
      style: theme === 'dark' ? Style.Dark : Style.Light,
    });
  } catch {
    // ignore native status bar errors
  }
}

/**
 * JSON 내보내기:
 * - 웹: Blob + <a download>
 * - 네이티브: Directory.Cache 작성 후 Share.share({ title, url, dialogTitle })
 *   (CRITICAL: iOS 파일 앱 저장 시 text.txt 중복 생성을 막기 위해 text 필드 전달 금지!)
 */
export async function exportJsonWithNativeShare(
  fileName: string,
  jsonText: string,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (!Capacitor.isNativePlatform()) {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return 'downloaded';
  }

  try {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ]);

    await Filesystem.writeFile({
      path: fileName,
      data: jsonText,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });

    const { uri } = await Filesystem.getUri({
      path: fileName,
      directory: Directory.Cache,
    });

    await Share.share({
      title: 'Dress Circle 관극 백업 내보내기',
      url: uri,
      dialogTitle: 'theater_db.json 내보내기',
    });
    return 'shared';
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (/cancel|abort/i.test(msg)) {
      return 'cancelled';
    }
    throw err;
  }
}

export interface AndroidBackHandlers {
  getPathname: () => string;
  navigateBack: () => void;
  navigateHome: () => void;
  showExitHint: () => void;
}

/**
 * Android 하드웨어/제스처 뒤로가기 선행 호환 핸들러 (iOS/웹에서는 즉시 no-op 반환)
 */
export async function initAndroidBackButton(handlers: AndroidBackHandlers): Promise<() => void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return () => {};
  }

  let removed = false;
  let lastBackPressAt = 0;

  try {
    const { App } = await import('@capacitor/app');
    const handle = await App.addListener('backButton', ({ canGoBack }) => {
      if (handleTopModalBack()) return;
      if (handlers.getPathname() !== '/') {
        if (canGoBack) {
          handlers.navigateBack();
        } else {
          handlers.navigateHome();
        }
        return;
      }
      const now = Date.now();
      if (now - lastBackPressAt < 2000) {
        void App.exitApp();
      } else {
        lastBackPressAt = now;
        handlers.showExitHint();
      }
    });

    if (removed) {
      void handle.remove();
      return () => {};
    }
    return () => {
      removed = true;
      void handle.remove();
    };
  } catch {
    return () => {
      removed = true;
    };
  }
}

export interface AppLifecycleHandlers {
  onResume: () => void;
}

/**
 * 포그라운드 복귀 감지:
 * - 네이티브: @capacitor/app appStateChange (iOS 백그라운드→포그라운드 전환 즉시 감지)
 * - 웹: document visibilitychange
 */
export async function initAppLifecycleListeners(
  handlers: AppLifecycleHandlers,
): Promise<() => void> {
  if (!Capacitor.isNativePlatform()) {
    if (typeof document === 'undefined') return () => {};
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handlers.onResume();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }

  let removed = false;
  try {
    const { App } = await import('@capacitor/app');
    const stateHandle = await App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        handlers.onResume();
      }
    });
    if (removed) {
      void stateHandle.remove();
      return () => {};
    }
    return () => {
      removed = true;
      void stateHandle.remove();
    };
  } catch {
    return () => {
      removed = true;
    };
  }
}

export type DressCircleDeepLinkAction =
  | { action: 'scan' }
  | { action: 'import'; mode: 'memo' | 'paste'; text: string };

/**
 * Apple 단축어 / 메모장 연동 URL (`dresscircle://import?mode=memo&text=...`, `dresscircle://scan`) 파서
 */
export function parseDressCircleDeepLink(rawUrl: string): DressCircleDeepLinkAction | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'dresscircle:') return null;

    const host = parsed.hostname.toLowerCase();
    const pathSeg = parsed.pathname.replace(/^\/+/, '').toLowerCase();
    const command = host || pathSeg;

    if (command === 'scan') {
      return { action: 'scan' };
    }
    if (command === 'import' || command === 'compose') {
      const rawMode = (parsed.searchParams.get('mode') ?? 'memo').toLowerCase();
      const mode: 'memo' | 'paste' = rawMode === 'paste' ? 'paste' : 'memo';
      const text = (
        parsed.searchParams.get('text') ??
        parsed.searchParams.get('importText') ??
        ''
      ).trim();
      return { action: 'import', mode, text };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 네이티브 iOS/Android 커스텀 URL Scheme (`dresscircle://...`) 수신 및 콜드스타트 Launch URL 처리
 */
export async function initAppUrlOpenListener(
  onDeepLink: (action: DressCircleDeepLinkAction) => void,
): Promise<() => void> {
  if (!Capacitor.isNativePlatform()) {
    return () => {};
  }

  let removed = false;
  try {
    const { App } = await import('@capacitor/app');

    // 콜드스타트(앱이 꺼져 있을 때 단축어로 실행) URL 확인
    const launch = await App.getLaunchUrl().catch(() => null);
    if (!removed && launch?.url) {
      const parsed = parseDressCircleDeepLink(launch.url);
      if (parsed) onDeepLink(parsed);
    }

    const handle = await App.addListener('appUrlOpen', ({ url }) => {
      if (!url) return;
      const parsed = parseDressCircleDeepLink(url);
      if (parsed) onDeepLink(parsed);
    });

    if (removed) {
      void handle.remove();
      return () => {};
    }
    return () => {
      removed = true;
      void handle.remove();
    };
  } catch {
    return () => {
      removed = true;
    };
  }
}
