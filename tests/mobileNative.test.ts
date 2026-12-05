import { Capacitor, SystemBarsStyle } from '@capacitor/core';
import { act, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  GoogleDriveAuthPlugin,
  NativeAuthSessionResult,
} from '@/plugins/googleDriveAuth';
import { OnboardingView } from '@/pages/OnboardingView';
import { SettingsPage } from '@/pages/SettingsPage';
import { resetAuthAdapter, setAuthAdapter } from '@/services/auth/googleAuth';
import {
  DEFAULT_NATIVE_TTL_MS,
  NativeGoogleAuthAdapter,
} from '@/services/auth/nativeGoogleAuthAdapter';
import { TOKEN_SAFETY_BUFFER_MS } from '@/services/auth/types';
import { WebGisAuthAdapter } from '@/services/auth/webGisAuthAdapter';
import { copyTextToClipboard, readTextFromClipboard } from '@/services/formatter/clipboard';
import { clearAllPhotoCaches, resolvePhotoState } from '@/services/media/photoLoader';
import { pickImageFilesFromBrowser } from '@/services/media/photoPicker';
import {
  exportJsonWithNativeShare,
  initAndroidBackButton,
  initAppLifecycleListeners,
  syncStatusBar,
} from '@/services/native/nativeBridge';
import {
  GoogleDriveAdapter,
  sharedGoogleDriveAdapter,
} from '@/services/storage/googleDriveAdapter';
import type { CachedAppState } from '@/services/storage/localCache';
import { LocalOnlyAdapter } from '@/services/storage/localOnlyAdapter';
import { AuthRequiredError, type StorageAdapter } from '@/services/storage/types';
import { setStorageAdaptersForTest, useTheaterStore } from '@/store/useTheaterStore';
import {
  createEmptyEmbeddingIndex,
  createEmptyTheaterDatabase,
  parseTheaterReview,
} from '@/types/validation';

const localCacheMocks = vi.hoisted(() => ({
  cachedStateOverride: undefined as CachedAppState | null | undefined,
  cachedEmbeddingsOverride: undefined as ReturnType<typeof createEmptyEmbeddingIndex> | null | undefined,
}));

vi.mock('@/services/storage/localCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/storage/localCache')>();
  return {
    ...actual,
    loadCachedState: vi.fn(async () =>
      localCacheMocks.cachedStateOverride !== undefined
        ? localCacheMocks.cachedStateOverride
        : actual.loadCachedState(),
    ),
    loadCachedEmbeddings: vi.fn(async () =>
      localCacheMocks.cachedEmbeddingsOverride !== undefined
        ? localCacheMocks.cachedEmbeddingsOverride
        : actual.loadCachedEmbeddings(),
    ),
  };
});

vi.mock('@/services/media/imageProcessor', () => ({
  compressReviewPhoto: vi.fn(async (file: Blob) => ({
    blob: file,
    mimeType: 'image/webp',
    extension: 'webp',
    width: 1024,
    height: 768,
  })),
}));

const systemBarsSetStyleMock = vi.fn();
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    SystemBars: {
      setStyle: (...args: unknown[]) => systemBarsSetStyleMock(...args),
    },
  };
});

const clipboardWriteMock = vi.fn();
const clipboardReadMock = vi.fn();
vi.mock('@capacitor/clipboard', () => ({
  Clipboard: {
    write: (...args: unknown[]) => clipboardWriteMock(...args),
    read: (...args: unknown[]) => clipboardReadMock(...args),
  },
}));

const chooseFromGalleryMock = vi.fn();
vi.mock('@capacitor/camera', () => ({
  Camera: {
    chooseFromGallery: (...args: unknown[]) => chooseFromGalleryMock(...args),
  },
  MediaType: { Photo: 0, Video: 1 },
  MediaTypeSelection: { Photo: 0, Video: 1, All: 2 },
}));

const fsWriteFileMock = vi.fn();
const fsGetUriMock = vi.fn();
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: (...args: unknown[]) => fsWriteFileMock(...args),
    getUri: (...args: unknown[]) => fsGetUriMock(...args),
  },
  Directory: { Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
}));

const shareMock = vi.fn();
vi.mock('@capacitor/share', () => ({
  Share: {
    share: (...args: unknown[]) => shareMock(...args),
  },
}));

const statusBarSetStyleMock = vi.fn();
const statusBarSetOverlaysMock = vi.fn();
const statusBarSetBgMock = vi.fn();
vi.mock('@capacitor/status-bar', () => ({
  StatusBar: {
    setStyle: (...args: unknown[]) => statusBarSetStyleMock(...args),
    setOverlaysWebView: (...args: unknown[]) => statusBarSetOverlaysMock(...args),
    setBackgroundColor: (...args: unknown[]) => statusBarSetBgMock(...args),
  },
  Style: { Dark: 'DARK', Light: 'LIGHT' },
}));

const appAddListenerMock = vi.fn();
const appExitMock = vi.fn();
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: (...args: unknown[]) => appAddListenerMock(...args),
    exitApp: (...args: unknown[]) => appExitMock(...args),
  },
}));

function createMockAuthPlugin(
  overrides: Partial<GoogleDriveAuthPlugin> = {},
): GoogleDriveAuthPlugin {
  return {
    signIn: vi.fn(async () => ({
      signedIn: true,
      accessToken: 'native-signin-tok',
      email: 'viewer@example.com',
    })),
    restoreSession: vi.fn(async () => ({ signedIn: false })),
    getAccessToken: vi.fn(async () => ({
      signedIn: true,
      accessToken: 'native-refreshed-tok',
      email: 'viewer@example.com',
    })),
    signOut: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe('Phase 2 — 네이티브 인증 · Drive 401 재시도 · 클립보드 · 다중 앨범 · 브릿지 단위 테스트', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localCacheMocks.cachedStateOverride = undefined;
    localCacheMocks.cachedEmbeddingsOverride = undefined;
    resetAuthAdapter();
    setStorageAdaptersForTest({
      drive: sharedGoogleDriveAdapter,
      local: new LocalOnlyAdapter(),
    });
    useTheaterStore.getState().clearToast();
  });

  afterEach(async () => {
    localCacheMocks.cachedStateOverride = undefined;
    localCacheMocks.cachedEmbeddingsOverride = undefined;
    resetAuthAdapter();
    setStorageAdaptersForTest({
      drive: sharedGoogleDriveAdapter,
      local: new LocalOnlyAdapter(),
    });
    await clearAllPhotoCaches();
    vi.restoreAllMocks();
  });

  it('WebGisAuthAdapter 하위 호환: 비네이티브 만료 시 AuthRequiredError를 던지고 빈 스토리지 복원은 null을 반환한다', async () => {
    const now = 1_700_000_000_000;
    const webAdapter = new WebGisAuthAdapter(() => now, () => null);

    expect(webAdapter.isNative).toBe(false);
    expect(webAdapter.hasValidToken()).toBe(false);
    expect(await webAdapter.restoreSession()).toBeNull();
    await expect(webAdapter.ensureAccessToken()).rejects.toBeInstanceOf(AuthRequiredError);
  });

  it('NativeGoogleAuthAdapter 무음 복원, 50분 기본 TTL 및 2분 안전 버퍼 경계를 정확히 검증한다', async () => {
    let now = 1_700_000_000_000;
    const plugin = createMockAuthPlugin({
      restoreSession: vi.fn(async () => ({
        signedIn: true,
        accessToken: 'restored-tok',
        email: 'theater@example.com',
      })),
    });
    const adapter = new NativeGoogleAuthAdapter(plugin, () => now);

    const restored = await adapter.restoreSession();
    expect(restored).toEqual({
      accessToken: 'restored-tok',
      expiresAt: now + DEFAULT_NATIVE_TTL_MS,
      email: 'theater@example.com',
    });
    expect(adapter.hasValidToken()).toBe(true);
    expect(adapter.getUserEmail()).toBe('theater@example.com');
    expect(await adapter.ensureAccessToken()).toBe('restored-tok');
    expect(plugin.getAccessToken).not.toHaveBeenCalled();

    // 2분 버퍼 1ms 전 -> 유효
    now = 1_700_000_000_000 + DEFAULT_NATIVE_TTL_MS - TOKEN_SAFETY_BUFFER_MS - 1;
    expect(adapter.hasValidToken()).toBe(true);

    // 정확히 2분 버퍼 도달 -> 만료 판정
    now = 1_700_000_000_000 + DEFAULT_NATIVE_TTL_MS - TOKEN_SAFETY_BUFFER_MS;
    expect(adapter.hasValidToken()).toBe(false);

    // 명시적 signedIn: false -> 세션 초기화 및 null 반환
    const signedOutPlugin = createMockAuthPlugin({
      restoreSession: vi.fn(async () => ({ signedIn: false })),
    });
    const signedOutAdapter = new NativeGoogleAuthAdapter(signedOutPlugin, () => now);
    expect(await signedOutAdapter.restoreSession()).toBeNull();
    expect(signedOutAdapter.hasValidToken()).toBe(false);
    expect(signedOutAdapter.getUserEmail()).toBeNull();
  });

  it('NativeGoogleAuthAdapter는 동시 ensureAccessToken 5회 호출을 단일 브릿지 호출(Single-Flight)로 통합한다', async () => {
    let resolveBridge!: (val: { signedIn: boolean; accessToken: string }) => void;
    const getAccessTokenSpy = vi.fn(
      () =>
        new Promise<{ signedIn: boolean; accessToken: string }>((resolve) => {
          resolveBridge = resolve;
        }),
    );
    const adapter = new NativeGoogleAuthAdapter(
      createMockAuthPlugin({ getAccessToken: getAccessTokenSpy }),
    );

    const pending = Promise.all([
      adapter.ensureAccessToken(),
      adapter.ensureAccessToken(),
      adapter.ensureAccessToken(),
      adapter.ensureAccessToken(),
      adapter.ensureAccessToken(),
    ]);

    expect(getAccessTokenSpy).toHaveBeenCalledTimes(1);
    resolveBridge({ signedIn: true, accessToken: 'single-flight-tok' });

    const results = await pending;
    expect(results).toEqual([
      'single-flight-tok',
      'single-flight-tok',
      'single-flight-tok',
      'single-flight-tok',
      'single-flight-tok',
    ]);
  });

  it('GoogleDriveAdapter는 네이티브 401 시 forceRefresh=true로 정확히 1회만 재시도하고 웹에서는 재시도하지 않는다', async () => {
    const now = 1_700_000_000_000;
    const getAccessTokenSpy = vi.fn(async () => ({
      signedIn: true,
      accessToken: 'fresh-tok-after-401',
      expiresAt: now + 3_600_000,
    }));
    const nativeAdapter = new NativeGoogleAuthAdapter(
      createMockAuthPlugin({
        restoreSession: vi.fn(async () => ({
          signedIn: true,
          accessToken: 'stale-tok',
          expiresAt: now + 3_600_000,
        })),
        getAccessToken: getAccessTokenSpy,
      }),
      () => now,
    );
    await nativeAdapter.restoreSession();
    setAuthAdapter(nativeAdapter);

    const drive = new GoogleDriveAdapter();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ modifiedTime: '2026-12-05T12:00:00.000Z' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    const modTime = await drive.getFileModifiedTime('file-1');
    expect(modTime).toBe('2026-12-05T12:00:00.000Z');
    expect(getAccessTokenSpy).toHaveBeenCalledWith({ forceRefresh: true });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const secondHeaders = fetchSpy.mock.calls[1]?.[1]?.headers as Headers;
    expect(secondHeaders.get('Authorization')).toBe('Bearer fresh-tok-after-401');

    // 연속 401 -> 1회 재시도(총 2회 fetch) 후 AuthRequiredError로 종료
    fetchSpy.mockReset();
    fetchSpy
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(drive.getFileModifiedTime('file-1')).rejects.toBeInstanceOf(AuthRequiredError);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // 웹 어댑터 -> 401 재시도 0회
    const webAdapter = new WebGisAuthAdapter(() => now, () => null);
    vi.spyOn(webAdapter, 'ensureAccessToken').mockResolvedValue('web-tok');
    setAuthAdapter(webAdapter);
    fetchSpy.mockReset();
    fetchSpy.mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(drive.getFileModifiedTime('file-1')).rejects.toBeInstanceOf(AuthRequiredError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('USER_CANCELLED는 세션을 유지하고, SCOPE_DENIED/SESSION_EXPIRED는 정리하며, NETWORK_ERROR(getAccessToken·restoreSession)는 이메일을 보존한다', async () => {
    const now = 1_700_000_000_000;
    const plugin = createMockAuthPlugin({
      restoreSession: vi
        .fn()
        .mockResolvedValueOnce({
          signedIn: true,
          accessToken: 'initial-tok',
          expiresAt: now + 3_600_000,
          email: 'ios-viewer@example.com',
        })
        .mockRejectedValueOnce(
          Object.assign(new Error('NETWORK_ERROR: The Internet connection appears to be offline.'), {
            code: 'NETWORK_ERROR',
          }),
        ),
      signIn: vi.fn(async () => {
        throw Object.assign(new Error('USER_CANCELLED'), { code: 'USER_CANCELLED' });
      }),
      getAccessToken: vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('NETWORK_ERROR: offline'), { code: 'NETWORK_ERROR' }),
        )
        .mockRejectedValueOnce(
          Object.assign(new Error('SESSION_EXPIRED: NSURLErrorDomain Code=-1009 offline'), {
            code: 'SESSION_EXPIRED',
          }),
        )
        .mockRejectedValueOnce(
          Object.assign(new Error('SCOPE_DENIED'), { code: 'SCOPE_DENIED' }),
        )
        .mockRejectedValueOnce(
          Object.assign(new Error('SESSION_EXPIRED'), { code: 'SESSION_EXPIRED' }),
        ),
    });

    const adapter = new NativeGoogleAuthAdapter(plugin, () => now);
    await adapter.restoreSession();
    expect(adapter.getUserEmail()).toBe('ios-viewer@example.com');

    // USER_CANCELLED -> 기존 세션 유지
    await expect(adapter.signIn()).rejects.toThrow('구글 로그인을 취소했습니다.');
    expect(adapter.hasValidToken()).toBe(true);

    // restoreSession() NETWORK_ERROR -> 토큰만 무효화, 이메일 유지, 일반 Error 재전파(null 아님!)
    const restoreErr = await adapter.restoreSession().catch((e) => e);
    expect(restoreErr).toBeInstanceOf(Error);
    expect(restoreErr).not.toBeInstanceOf(AuthRequiredError);
    expect(adapter.hasValidToken()).toBe(false);
    expect(adapter.getUserEmail()).toBe('ios-viewer@example.com');

    // getAccessToken() NETWORK_ERROR & SESSION_EXPIRED-wrapped NSURLError -> 이메일 보존 + 일반 Error
    const netErr1 = await adapter.ensureAccessToken({ forceRefresh: true }).catch((e) => e);
    expect(netErr1).toBeInstanceOf(Error);
    expect(netErr1).not.toBeInstanceOf(AuthRequiredError);
    expect(adapter.getUserEmail()).toBe('ios-viewer@example.com');

    const netErr2 = await adapter.ensureAccessToken({ forceRefresh: true }).catch((e) => e);
    expect(netErr2).toBeInstanceOf(Error);
    expect(netErr2).not.toBeInstanceOf(AuthRequiredError);
    expect(adapter.getUserEmail()).toBe('ios-viewer@example.com');

    // SCOPE_DENIED -> 세션 초기화 + AuthRequiredError
    await expect(adapter.ensureAccessToken({ forceRefresh: true })).rejects.toBeInstanceOf(
      AuthRequiredError,
    );
    expect(adapter.getUserEmail()).toBeNull();

    // SESSION_EXPIRED -> 세션 초기화 + AuthRequiredError
    await expect(adapter.ensureAccessToken()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(adapter.hasValidToken()).toBe(false);
  });

  it('signOut() 진행 중 완료된 이전 getAccessToken 응답은 sessionGeneration 가드로 무시한다', async () => {
    let resolveToken!: (val: { signedIn: boolean; accessToken: string; email: string }) => void;
    const plugin = createMockAuthPlugin({
      getAccessToken: vi.fn(
        () =>
          new Promise<{ signedIn: boolean; accessToken: string; email: string }>((resolve) => {
            resolveToken = resolve;
          }),
      ),
    });

    const adapter = new NativeGoogleAuthAdapter(plugin);
    const pendingRefresh = adapter.ensureAccessToken();
    await adapter.signOut();

    resolveToken({ signedIn: true, accessToken: 'late-token', email: 'stale@example.com' });
    await expect(pendingRefresh).rejects.toBeInstanceOf(AuthRequiredError);
    expect(adapter.hasValidToken()).toBe(false);
    expect(adapter.getUserEmail()).toBeNull();
  });

  it('clipboard.ts는 네이티브에서 @capacitor/clipboard write/read를 우선 사용한다', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);

    clipboardWriteMock.mockResolvedValueOnce(undefined);
    expect(await copyTextToClipboard('9단 인스타 텍스트')).toBe(true);
    expect(clipboardWriteMock).toHaveBeenCalledWith({ string: '9단 인스타 텍스트' });
    expect(await copyTextToClipboard('')).toBe(false);

    clipboardReadMock.mockResolvedValueOnce({ value: '붙여넣을 텍스트' });
    expect(await readTextFromClipboard()).toEqual({ ok: true, text: '붙여넣을 텍스트' });

    clipboardReadMock.mockResolvedValueOnce({ value: '   ' });
    expect(await readTextFromClipboard()).toEqual({ ok: false, reason: 'empty' });

    clipboardReadMock.mockRejectedValueOnce(new Error('Permission denied'));
    expect(await readTextFromClipboard()).toEqual({ ok: false, reason: 'denied' });
  });

  it('photoPicker.ts는 네이티브에서 chooseFromGallery 다중 선택·동영상 배제·uri 폴백·취소/권한 오류를 처리한다', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'convertFileSrc').mockImplementation((uri) => `capacitor://localhost/_capacitor_file_${uri}`);

    chooseFromGalleryMock.mockResolvedValueOnce({
      results: [
        { type: 0, webPath: 'capacitor://localhost/tmp/photo1.jpg' },
        { type: 1, webPath: 'capacitor://localhost/tmp/video.mp4' }, // 동영상 배제
        { uri: '/var/mobile/photo2.png' }, // type 생략 + webPath 누락 -> uri 폴백
      ],
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(new Blob(['img-1'], { type: 'image/jpeg' }), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Blob(['img-2'], { type: 'image/png' }), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }),
      );

    const files = await pickImageFilesFromBrowser(true);
    expect(chooseFromGalleryMock).toHaveBeenCalledWith({
      mediaType: 0,
      allowMultipleSelection: true,
      limit: 10,
      targetWidth: 1024,
      targetHeight: 1024,
      quality: 92,
      correctOrientation: true,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenNthCalledWith(1, 'capacitor://localhost/tmp/photo1.jpg');
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      'capacitor://localhost/_capacitor_file_/var/mobile/photo2.png',
    );
    expect(files).toHaveLength(2);
    expect(files[0].type).toBe('image/jpeg');
    expect(files[1].type).toBe('image/png');

    // 취소(OS-PLUG-CAMR-0020) -> 조용히 빈 배열 반환(토스트 없음)
    chooseFromGalleryMock.mockRejectedValueOnce(
      Object.assign(new Error('Cancelled'), { code: 'OS-PLUG-CAMR-0020' }),
    );
    expect(await pickImageFilesFromBrowser(true)).toEqual([]);
    expect(useTheaterStore.getState().toast).toBeNull();

    // 권한 거부(OS-PLUG-CAMR-0005) -> danger 토스트 표시 후 빈 배열
    chooseFromGalleryMock.mockRejectedValueOnce(
      Object.assign(new Error('Permission denied'), { code: 'OS-PLUG-CAMR-0005' }),
    );
    expect(await pickImageFilesFromBrowser(true)).toEqual([]);
    expect(useTheaterStore.getState().toast?.tone).toBe('danger');
    expect(useTheaterStore.getState().toast?.message).toContain('사진 라이브러리 접근 권한');
  });

  it('nativeBridge.ts는 JSON 공유 시 text를 생략하고 url만 전달하며, 상태바·생명주기·Android 뒤로가기를 분기한다', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');

    // 1. JSON 공유 시트 (text 필드 절대 미포함 검증)
    fsWriteFileMock.mockResolvedValueOnce({ uri: 'file:///cache/theater_db.json' });
    fsGetUriMock.mockResolvedValueOnce({ uri: 'file:///cache/theater_db.json' });
    shareMock.mockResolvedValueOnce({ activityType: 'com.apple.UIKit.activity.SaveToFiles' });

    const shareRes = await exportJsonWithNativeShare('theater_db.json', '{"reviews":[]}');
    expect(shareRes).toBe('shared');
    expect(fsWriteFileMock).toHaveBeenCalledWith({
      path: 'theater_db.json',
      data: '{"reviews":[]}',
      directory: 'CACHE',
      encoding: 'utf8',
    });
    const sharePayload = shareMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sharePayload.url).toBe('file:///cache/theater_db.json');
    expect('text' in sharePayload).toBe(false);

    // 공유 취소
    fsWriteFileMock.mockResolvedValueOnce({ uri: 'file:///cache/theater_db.json' });
    fsGetUriMock.mockResolvedValueOnce({ uri: 'file:///cache/theater_db.json' });
    shareMock.mockRejectedValueOnce(new Error('Share canceled'));
    expect(await exportJsonWithNativeShare('theater_db.json', '{}')).toBe('cancelled');

    // 2. iOS 상태바 동기화
    statusBarSetOverlaysMock.mockResolvedValue(undefined);
    statusBarSetStyleMock.mockResolvedValue(undefined);
    await syncStatusBar('dark');
    expect(statusBarSetOverlaysMock).toHaveBeenCalledWith({ overlay: true });
    expect(statusBarSetStyleMock).toHaveBeenCalledWith({ style: 'DARK' });

    // Android 상태바 선행 분기
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    systemBarsSetStyleMock.mockResolvedValue(undefined);
    statusBarSetBgMock.mockResolvedValue(undefined);
    await syncStatusBar('light');
    expect(systemBarsSetStyleMock).toHaveBeenCalledWith({ style: SystemBarsStyle.Light });
    expect(statusBarSetBgMock).toHaveBeenCalledWith({ color: '#FAF8F5' });

    // 3. 포그라운드 복귀 리스너 (네이티브 appStateChange)
    const stateHolder: { cb: ((ev: { isActive: boolean }) => void) | null } = { cb: null };
    const removeStateSpy = vi.fn();
    appAddListenerMock.mockImplementationOnce(async (_ev, cb) => {
      stateHolder.cb = cb as (ev: { isActive: boolean }) => void;
      return { remove: removeStateSpy };
    });
    const onResume = vi.fn();
    const cleanupLifecycle = await initAppLifecycleListeners({ onResume });
    stateHolder.cb?.({ isActive: false });
    expect(onResume).not.toHaveBeenCalled();
    stateHolder.cb?.({ isActive: true });
    expect(onResume).toHaveBeenCalledTimes(1);
    cleanupLifecycle();
    expect(removeStateSpy).toHaveBeenCalledTimes(1);

    // 4. Android 뒤로가기 선행 호환 (iOS에서는 no-op)
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
    const noopCleanup = await initAndroidBackButton({
      getPathname: () => '/',
      navigateBack: vi.fn(),
      navigateHome: vi.fn(),
      showExitHint: vi.fn(),
    });
    noopCleanup();
    expect(appAddListenerMock).toHaveBeenCalledTimes(1); // backButton 미등록
  });
});

function createMockDriveAdapter(overrides: Partial<StorageAdapter> = {}): StorageAdapter {
  const emptyDb = createEmptyTheaterDatabase();
  return {
    ensureWorkspace: vi.fn(async () => ({
      rootFolderId: 'root-1',
      backupFolderId: 'bak-folder-1',
      photoFolderId: 'photo-folder-1',
    })),
    findDbFile: vi.fn(async () => ({ fileId: 'drive-db-1', modifiedTime: '2026-12-01T00:00:00.000Z' })),
    getFileModifiedTime: vi.fn(async () => '2026-12-01T00:00:00.000Z'),
    loadDb: vi.fn(async () => ({ data: emptyDb, modifiedTime: '2026-12-01T00:00:00.000Z' })),
    saveDb: vi.fn(async (fileId) => ({
      fileId: fileId ?? 'drive-db-1',
      modifiedTime: '2026-12-05T12:00:00.000Z',
    })),
    findEmbeddingsFile: vi.fn(async () => null),
    loadEmbeddings: vi.fn(async () => ({
      index: createEmptyEmbeddingIndex(),
      modifiedTime: '2026-12-01T00:00:00.000Z',
    })),
    saveEmbeddings: vi.fn(async (fileId) => ({
      fileId: fileId ?? 'drive-emb-1',
      modifiedTime: '2026-12-05T12:00:00.000Z',
    })),
    listBackups: vi.fn(async () => []),
    createBackup: vi.fn(async (_data, name) => ({
      fileId: 'bak-1',
      name,
      createdTime: '2026-12-05T12:00:00.000Z',
      sizeBytes: 128,
    })),
    loadBackup: vi.fn(async () => emptyDb),
    uploadPhoto: vi.fn(async () => ({ fileId: 'drive-photo-1' })),
    downloadPhoto: vi.fn(async () => new Blob(['photo'], { type: 'image/webp' })),
    deletePhoto: vi.fn(async () => undefined),
    ...overrides,
  };
}

function makeSampleReview(id = 'rev-native-1', photoFileIds?: string[]) {
  return parseTheaterReview({
    id,
    title: '밤의 항해자',
    watchedDate: '2026-11-20',
    personalCode: '12',
    showTime: '19:30',
    runtimeMin: 105,
    venue: '대학로극장 쿼드',
    selectionReason: '극단 예시',
    critique: { directionAndScript: '연출 메모', acting: '연기 메모', stagecraft: '무대 메모' },
    postscripts: [],
    hashtags: ['밤의항해자'],
    hideHashtagsOnCopy: false,
    internalThemes: ['조명연출'],
    photoFileIds,
    createdAt: '2026-11-20T12:00:00.000Z',
    updatedAt: '2026-11-20T12:00:00.000Z',
  });
}

describe('Phase 3 — useTheaterStore · photoLoader · UI 네이티브 분기 회귀 테스트', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localCacheMocks.cachedStateOverride = undefined;
    localCacheMocks.cachedEmbeddingsOverride = undefined;
    resetAuthAdapter();
    setStorageAdaptersForTest({
      drive: sharedGoogleDriveAdapter,
      local: new LocalOnlyAdapter(),
    });
    await useTheaterStore.getState().signOutAndReset();
    await clearAllPhotoCaches();
  });

  afterEach(async () => {
    localCacheMocks.cachedStateOverride = undefined;
    localCacheMocks.cachedEmbeddingsOverride = undefined;
    resetAuthAdapter();
    setStorageAdaptersForTest({
      drive: sharedGoogleDriveAdapter,
      local: new LocalOnlyAdapter(),
    });
    await clearAllPhotoCaches();
    vi.restoreAllMocks();
  });

  it('hydrate()는 네이티브 restoreSession 완료를 기다리지 않고 즉시 캐시를 렌더하며, 복원 중 미캐시 사진은 loading을 유지한 뒤 원자 전환한다', async () => {
    let resolveRestore!: (value: NativeAuthSessionResult) => void;
    const plugin = createMockAuthPlugin({
      restoreSession: vi.fn<() => Promise<NativeAuthSessionResult>>(
        () =>
          new Promise<NativeAuthSessionResult>((resolve) => {
            resolveRestore = resolve;
          }),
      ),
    });
    const adapter = new NativeGoogleAuthAdapter(plugin, () => 1_700_000_000_000);
    setAuthAdapter(adapter);

    const mockDrive = createMockDriveAdapter({
      getFileModifiedTime: vi.fn(async () => '2026-12-01T00:00:00.000Z'),
    });
    setStorageAdaptersForTest({ drive: mockDrive });

    const cachedDb = createEmptyTheaterDatabase();
    cachedDb.reviews = [makeSampleReview('rev-1', ['drive-photo-unloaded'])];
    localCacheMocks.cachedStateOverride = {
      id: 'singleton',
      data: cachedDb,
      fileId: 'drive-db-1',
      lastSyncedModifiedTime: '2026-12-01T00:00:00.000Z',
      hasUnsyncedChanges: false,
      embeddingsFileId: null,
      hasUnsyncedEmbeddings: false,
      storageMode: 'google_drive',
      authUserEmail: 'cached@example.com',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    localCacheMocks.cachedEmbeddingsOverride = createEmptyEmbeddingIndex();

    // restoreSession()이 아직 미완료여도 hydrate()는 즉시 resolve되어야 함
    await useTheaterStore.getState().hydrate();
    expect(useTheaterStore.getState().isHydrated).toBe(true);
    expect(useTheaterStore.getState().authRestoring).toBe(true);
    expect(useTheaterStore.getState().googleConnected).toBe(false);
    expect(useTheaterStore.getState().syncStatus).toBe('synced');
    expect(useTheaterStore.getState().db?.reviews).toHaveLength(1);

    // 복원 중 미캐시 사진은 'auth_required' 대신 'loading' 반환 (깜빡임 방지)
    const duringRestore = await resolvePhotoState('drive-photo-unloaded', 'google_drive');
    expect(duringRestore).toEqual({ url: null, status: 'loading' });

    // 백그라운드 복원 완료
    resolveRestore({
      signedIn: true,
      accessToken: 'restored-tok',
      email: 'restored@example.com',
    });

    await vi.waitFor(() => {
      expect(useTheaterStore.getState().authRestoring).toBe(false);
      expect(useTheaterStore.getState().googleConnected).toBe(true);
    });
    expect(useTheaterStore.getState().authUserEmail).toBe('restored@example.com');
    expect(mockDrive.getFileModifiedTime).toHaveBeenCalledWith('drive-db-1');
  });

  it('restoreSession()이 NETWORK_ERROR로 거부되면 navigator.onLine=true여도 syncStatus를 거짓 auth_required로 바꾸지 않고 authRestoring을 해제한다', async () => {
    const plugin = createMockAuthPlugin({
      restoreSession: vi.fn(async () => {
        throw Object.assign(new Error('offline'), { code: 'NETWORK_ERROR' });
      }),
    });
    setAuthAdapter(new NativeGoogleAuthAdapter(plugin, () => 1_700_000_000_000));

    const cachedDb = createEmptyTheaterDatabase();
    cachedDb.reviews = [makeSampleReview()];
    localCacheMocks.cachedStateOverride = {
      id: 'singleton',
      data: cachedDb,
      fileId: 'drive-db-1',
      lastSyncedModifiedTime: '2026-12-01T00:00:00.000Z',
      hasUnsyncedChanges: true,
      embeddingsFileId: null,
      hasUnsyncedEmbeddings: false,
      storageMode: 'google_drive',
      authUserEmail: 'offline-user@example.com',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    localCacheMocks.cachedEmbeddingsOverride = createEmptyEmbeddingIndex();

    await useTheaterStore.getState().hydrate();

    await vi.waitFor(() => {
      expect(useTheaterStore.getState().authRestoring).toBe(false);
    });
    expect(useTheaterStore.getState().syncStatus).toBe('offline_dirty');
    expect(useTheaterStore.getState().authUserEmail).toBe('offline-user@example.com');
  });

  it('네이티브 모드에서는 !isTokenValid()여도 pullFromRemote(변경 없음 조기 반환 포함)·flushPendingChanges·임베딩 플러시가 동작하고 googleConnected를 동기화한다', async () => {
    const plugin = createMockAuthPlugin();
    const nativeAuth = new NativeGoogleAuthAdapter(plugin, () => 1_700_000_000_000);
    // 토큰이 아직 메모리 캐시에 없는 상태(hasValidToken() === false)
    expect(nativeAuth.hasValidToken()).toBe(false);
    setAuthAdapter(nativeAuth);

    const mockDrive = createMockDriveAdapter({
      getFileModifiedTime: vi.fn(async () => '2026-12-01T00:00:00.000Z'),
      saveDb: vi.fn(async (fileId) => ({
        fileId: fileId ?? 'drive-db-1',
        modifiedTime: '2026-12-05T13:00:00.000Z',
      })),
      saveEmbeddings: vi.fn(async () => ({
        fileId: 'drive-emb-9',
        modifiedTime: '2026-12-05T13:05:00.000Z',
      })),
    });
    setStorageAdaptersForTest({ drive: mockDrive });

    const db = createEmptyTheaterDatabase();
    db.reviews = [makeSampleReview()];
    useTheaterStore.setState({
      isHydrated: true,
      db,
      storageMode: 'google_drive',
      fileId: 'drive-db-1',
      lastSyncedModifiedTime: '2026-12-01T00:00:00.000Z',
      hasUnsyncedChanges: false,
      hasUnsyncedEmbeddings: true,
      googleConnected: false,
      authRestoring: false,
      syncStatus: 'synced',
    });

    // 1. pullFromRemote 변경 없음 조기 반환에서도 googleConnected: true 동기화
    await useTheaterStore.getState().pullFromRemote({ silent: true });
    expect(mockDrive.getFileModifiedTime).toHaveBeenCalledWith('drive-db-1');
    expect(useTheaterStore.getState().googleConnected).toBe(true);

    // 2. syncOnForegroundResume({ force: true })로 hasUnsyncedEmbeddings 자동 플러시
    await useTheaterStore.getState().syncOnForegroundResume({ force: true });
    expect(mockDrive.saveEmbeddings).toHaveBeenCalledTimes(1);
    expect(useTheaterStore.getState().hasUnsyncedEmbeddings).toBe(false);
    expect(useTheaterStore.getState().embeddingsFileId).toBe('drive-emb-9');

    // 3. !isTokenValid() 상태에서도 flushPendingChanges가 onSaved 훅과 함께 성공
    useTheaterStore.setState({ hasUnsyncedChanges: true, syncStatus: 'offline_dirty' });
    const flushed = await useTheaterStore.getState().flushPendingChanges();
    expect(flushed).toBe(true);
    expect(mockDrive.saveDb).toHaveBeenCalledTimes(1);
    expect(useTheaterStore.getState().lastSyncedModifiedTime).toBe('2026-12-05T13:00:00.000Z');
    expect(useTheaterStore.getState().syncStatus).toBe('synced');
  });

  it('보조 Drive 액션 6종에서 AuthRequiredError 발생 시 syncStatus를 auth_required로 전환하고 재전파하며 다중 업로드를 조기 중단한다', async () => {
    const authErr = new AuthRequiredError('토큰 만료');
    const uploadPhotoMock = vi.fn(async () => {
      throw authErr;
    });
    const mockDrive = createMockDriveAdapter({
      listBackups: vi.fn(async () => {
        throw authErr;
      }),
      createBackup: vi.fn(async () => {
        throw authErr;
      }),
      loadBackup: vi.fn(async () => {
        throw authErr;
      }),
      uploadPhoto: uploadPhotoMock,
      deletePhoto: vi.fn(async () => {
        throw authErr;
      }),
    });
    setStorageAdaptersForTest({ drive: mockDrive });

    const db = createEmptyTheaterDatabase();
    db.reviews = [
      makeSampleReview('rev-bundle', ['bundle:a.webp', 'bundle:b.webp', 'bundle:c.webp', 'bundle:d.webp', 'bundle:e.webp']),
    ];
    useTheaterStore.setState({
      isHydrated: true,
      db,
      storageMode: 'google_drive',
      fileId: 'drive-db-1',
      syncStatus: 'synced',
      googleConnected: true,
    });

    await expect(useTheaterStore.getState().listBackups()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(useTheaterStore.getState().syncStatus).toBe('auth_required');

    useTheaterStore.setState({ syncStatus: 'synced' });
    await expect(useTheaterStore.getState().createManualBackup()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(useTheaterStore.getState().syncStatus).toBe('auth_required');

    useTheaterStore.setState({ syncStatus: 'synced' });
    await expect(useTheaterStore.getState().restoreBackup('bak-1')).rejects.toBeInstanceOf(AuthRequiredError);
    expect(useTheaterStore.getState().syncStatus).toBe('auth_required');

    useTheaterStore.setState({ syncStatus: 'synced' });
    await expect(
      useTheaterStore.getState().uploadReviewPhoto(new Blob(['x']), 'test.jpg'),
    ).rejects.toBeInstanceOf(AuthRequiredError);
    expect(useTheaterStore.getState().syncStatus).toBe('auth_required');

    useTheaterStore.setState({ syncStatus: 'synced' });
    await expect(useTheaterStore.getState().deleteReviewPhoto('photo-1')).rejects.toBeInstanceOf(AuthRequiredError);
    expect(useTheaterStore.getState().syncStatus).toBe('auth_required');

    // attachPhotosToReview 다중 파일 루프는 첫 AuthRequiredError에서 즉시 중단 (3장 중 1회만 시도)
    uploadPhotoMock.mockClear();
    useTheaterStore.setState({ syncStatus: 'synced' });
    await expect(
      useTheaterStore.getState().attachPhotosToReview('rev-bundle', [
        new File(['1'], '1.jpg', { type: 'image/jpeg' }),
        new File(['2'], '2.jpg', { type: 'image/jpeg' }),
        new File(['3'], '3.jpg', { type: 'image/jpeg' }),
      ]),
    ).rejects.toBeInstanceOf(AuthRequiredError);
    expect(uploadPhotoMock).toHaveBeenCalledTimes(1);
    expect(useTheaterStore.getState().syncStatus).toBe('auth_required');

    // uploadPhotoBundle 다중 청크(5장, 청크 크기 4)에서 첫 청크 AuthRequiredError 시 2번째 청크 중단
    uploadPhotoMock.mockClear();
    useTheaterStore.setState({ syncStatus: 'synced' });
    await expect(
      useTheaterStore.getState().uploadPhotoBundle([
        new File(['a'], 'a.webp', { type: 'image/webp' }),
        new File(['b'], 'b.webp', { type: 'image/webp' }),
        new File(['c'], 'c.webp', { type: 'image/webp' }),
        new File(['d'], 'd.webp', { type: 'image/webp' }),
        new File(['e'], 'e.webp', { type: 'image/webp' }),
      ]),
    ).rejects.toBeInstanceOf(AuthRequiredError);
    expect(uploadPhotoMock).toHaveBeenCalledTimes(4); // 5번째 파일(2번째 청크) 미실행
    expect(useTheaterStore.getState().syncStatus).toBe('auth_required');
  });

  it('네이티브 iOS 환경에서 addReview는 metadata.deviceLabel에 iOS App을 기록한다', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');

    await useTheaterStore.getState().startLocalTestMode(createEmptyTheaterDatabase());
    await useTheaterStore.getState().addReview({
      title: '고도를 기다리며',
      watchedDate: '2026-12-01',
      personalCode: '7',
      showTime: '19:30',
      venue: '대학로예술극장 대극장',
      selectionReason: '고전 희곡',
      critique: { directionAndScript: '여백의 미', acting: '', stagecraft: '' },
      postscripts: [],
      hashtags: ['고도를기다리며'],
      hideHashtagsOnCopy: false,
      internalThemes: [],
    });

    expect(useTheaterStore.getState().db?.metadata.deviceLabel).toBe('iOS App');
  });

  it('OnboardingView와 SettingsPage는 VITE_GOOGLE_CLIENT_ID 없이도 네이티브 isAuthConfigured()=true로 로그인 버튼을 활성화하고 자동 갱신 배지를 표시한다', async () => {
    const plugin = createMockAuthPlugin();
    setAuthAdapter(new NativeGoogleAuthAdapter(plugin, () => 1_700_000_000_000));

    // 1. OnboardingView: 네이티브 환경에서는 env 없이도 버튼 활성
    const { unmount } = render(createElement(OnboardingView));
    const startDriveBtn = screen.getByRole('button', {
      name: /Google Drive로 시작하기/,
    }) as HTMLButtonElement;
    expect(startDriveBtn.disabled).toBe(false);
    expect(screen.getByText(/기기 로컬 저장소/)).toBeTruthy();
    unmount();

    // 2. SettingsPage (local_test 모드): Google Drive 전환 버튼 활성
    const db = createEmptyTheaterDatabase();
    db.reviews = [makeSampleReview()];
    useTheaterStore.setState({
      isHydrated: true,
      db,
      storageMode: 'local_test',
      googleConnected: false,
      authUserEmail: null,
    });
    const { rerender, unmount: unmountSettings } = render(
      createElement(MemoryRouter, null, createElement(SettingsPage)),
    );
    const switchBtn = (await screen.findByRole('button', {
      name: /Google Drive로 연결 전환/,
    })) as HTMLButtonElement;
    expect(switchBtn.disabled).toBe(false);

    // 3. SettingsPage (google_drive 연결 모드): 이메일 + 자동 갱신 배지 표시
    await act(async () => {
      useTheaterStore.setState({
        storageMode: 'google_drive',
        googleConnected: true,
        authUserEmail: 'viewer@example.com',
      });
      rerender(createElement(MemoryRouter, null, createElement(SettingsPage)));
    });
    expect(await screen.findByText(/viewer@example\.com/)).toBeTruthy();
    expect(screen.getByText('자동 갱신')).toBeTruthy();
    unmountSettings();
  });
});
