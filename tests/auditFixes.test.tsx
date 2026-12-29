import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictModal } from '@/components/common/ConflictModal';
import { ReviewPhotoThumb } from '@/components/common/PhotoLightbox';
import { SmartPasteModal } from '@/components/compose/SmartPasteModal';
import { ComposePage } from '@/pages/ComposePage';
import { ReviewsPage } from '@/pages/ReviewsPage';
import * as googleAuth from '@/services/auth/googleAuth';
import {
  WEB_GIS_SESSION_STORAGE_KEY,
  WebGisAuthAdapter,
  getGoogleClientId,
} from '@/services/auth/webGisAuthAdapter';
import * as photoPicker from '@/services/media/photoPicker';
import * as embeddingClient from '@/services/search/embeddingClient';
import * as localCache from '@/services/storage/localCache';
import { LocalOnlyAdapter } from '@/services/storage/localOnlyAdapter';
import type { StorageAdapter } from '@/services/storage/types';
import { setStorageAdaptersForTest, useTheaterStore } from '@/store/useTheaterStore';
import {
  createEmptyTheaterDatabase,
  parseTheaterDraft,
  parseTheaterReview,
} from '@/types/validation';

function makeReview(overrides: Partial<Parameters<typeof parseTheaterReview>[0]> = {}) {
  return parseTheaterReview({
    id: 'audit-rev-1',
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
    recommendation: '추천한다.',
    recommendationStatus: 'recommended',
    postscripts: [],
    hashtags: ['조씨고아'],
    hideHashtagsOnCopy: false,
    internalThemes: ['비극'],
    photoFileIds: ['saved-photo-1'],
    createdAt: '2026-04-10T10:00:00.000Z',
    updatedAt: '2026-04-10T12:00:00.000Z',
    ...overrides,
  });
}

describe('웹앱 감사 패치 회귀 테스트 (auditFixes)', () => {
  let localAdapter: LocalOnlyAdapter;

  beforeEach(async () => {
    localAdapter = new LocalOnlyAdapter();
    setStorageAdaptersForTest({ local: localAdapter });
    await useTheaterStore.getState().signOutAndReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('수정 화면에서 기존 사진 제거 후 초기화하면 원본 삭제를 실행하지 않고, 실제 저장 시에만 삭제한다', async () => {
    const db = createEmptyTheaterDatabase();
    db.reviews = [makeReview()];
    await useTheaterStore.getState().startLocalTestMode(db);

    const deletePhotoSpy = vi.spyOn(localAdapter, 'deletePhoto');
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/compose?edit=audit-rev-1']}>
        <Routes>
          <Route path="/compose" element={<ComposePage />} />
          <Route path="/" element={<div>목록 홈</div>} />
        </Routes>
      </MemoryRouter>,
    );

    // 1. 사진 제거 클릭만으로는 즉시 deletePhoto가 호출되지 않는다
    await user.click(screen.getByRole('button', { name: '사진 제거' }));
    expect(deletePhotoSpy).not.toHaveBeenCalled();

    // 2. 초기화 실행 시 원본 사진이 복원되고 여전히 deletePhoto는 미호출
    await user.click(screen.getByRole('button', { name: '초기화' }));
    const confirmDlg = screen.getByRole('dialog');
    await user.click(within(confirmDlg).getByRole('button', { name: '초기화' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '사진 제거' })).toBeInTheDocument();
    });
    expect(deletePhotoSpy).not.toHaveBeenCalled();

    // 3. 다시 사진 제거 후 [저장] 완료 시점에만 deletePhoto가 호출된다
    await user.click(screen.getByRole('button', { name: '사진 제거' }));
    await user.click(screen.getByRole('button', { name: /^저장$/ }));

    await waitFor(() => {
      expect(deletePhotoSpy).toHaveBeenCalledWith('saved-photo-1');
    });
    expect(useTheaterStore.getState().db?.reviews[0].photoFileIds).toEqual([]);
  });

  it('ConflictModal은 동기화 실패 시 성공 토스트 대신 오류 토스트를 표시한다', async () => {
    const db = createEmptyTheaterDatabase();
    db.reviews = [makeReview()];
    await useTheaterStore.getState().startLocalTestMode(db);

    useTheaterStore.setState({
      storageMode: 'google_drive',
      conflictInfo: {
        fileId: 'drive-file-1',
        expectedModifiedTime: '2026-04-10T10:00:00.000Z',
        remoteModifiedTime: '2026-04-10T11:00:00.000Z',
      },
      syncStatus: 'conflict',
    });

    const user = userEvent.setup();
    render(<ConflictModal />);

    await user.click(screen.getByRole('button', { name: /원격 최신본 불러오기/ }));

    await waitFor(() => {
      const toast = useTheaterStore.getState().toast;
      expect(toast?.tone).toBe('danger');
      expect(toast?.message).not.toContain('동기화했습니다');
    });
  });

  it('로그아웃/초기화 시 localStorage의 X-App-Client-Key가 삭제되고, 저장 시 deviceLabel이 기록된다', async () => {
    const storageMap = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, String(v));
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
      clear: () => {
        storageMap.clear();
      },
      key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
      get length() {
        return storageMap.size;
      },
    });

    await useTheaterStore.getState().startLocalTestMode(createEmptyTheaterDatabase());
    await useTheaterStore.getState().addReview({
      title: '기기 라벨 검증극',
      watchedDate: '2026-04-12',
      personalCode: '1',
      showTime: '19:30',
      venue: '대학로극장 쿼드',
      selectionReason: '극단 시범',
      critique: { directionAndScript: '좋았다', acting: '', stagecraft: '' },
      postscripts: [],
      hashtags: [],
      hideHashtagsOnCopy: false,
      internalThemes: [],
    });

    expect(useTheaterStore.getState().db?.metadata.deviceLabel).toBeTruthy();

    embeddingClient.setStoredWorkerClientKey('test-client-secret');
    expect(embeddingClient.getStoredWorkerClientKey()).toBe('test-client-secret');

    await useTheaterStore.getState().signOutAndReset();
    expect(embeddingClient.getStoredWorkerClientKey()).toBe('');
  });

  it('수정 모드에서 저장된 리뷰보다 오래된 임시 드래프트는 무시하고 최신 저장본을 유지한다', async () => {
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      makeReview({
        id: 'stale-check-1',
        title: '최신 제목',
        photoFileIds: ['fresh-photo-99'],
        updatedAt: '2026-04-15T12:00:00.000Z',
      }),
    ];
    await useTheaterStore.getState().startLocalTestMode(db);

    const clearSpy = vi.spyOn(localCache, 'clearComposeDraft').mockResolvedValue();
    vi.spyOn(localCache, 'loadComposeDraft').mockResolvedValue({
      draftId: 'edit:stale-check-1',
      updatedAt: '2026-04-14T09:00:00.000Z',
      payload: {
        title: '오래된 임시 제목',
        watchedDate: '2026-04-10',
        personalCode: '2.9',
        showTime: '19:30',
        runtimeMin: '120',
        venue: '명동예술극장',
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
      },
    });

    render(
      <MemoryRouter initialEntries={['/compose?edit=stale-check-1']}>
        <ComposePage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(clearSpy).toHaveBeenCalledWith('edit:stale-check-1');
    });
    expect(screen.getByLabelText(/1\. 연극 제목/)).toHaveValue('최신 제목');
  });

  it('Google Drive 모드에서 토큰이 만료된 미캐시 사진은 무한 로딩 대신 재인증 상태를 표시한다', async () => {
    useTheaterStore.setState({
      storageMode: 'google_drive',
      googleConnected: false,
    });

    render(<ReviewPhotoThumb fileId="uncached-drive-photo-id" lazy={false} />);

    await waitFor(() => {
      expect(screen.getByText('재인증')).toBeInTheDocument();
    });
  });

  it('ReviewsPage는 순수 초성 검색 시 Workers AI 호출을 생략하고 40편 초과 목록을 점진 렌더링한다', async () => {
    const db = createEmptyTheaterDatabase();
    db.metadata.embeddingWorkerUrl = 'https://example-worker.workers.dev';
    db.reviews = Array.from({ length: 45 }, (_, idx) => {
      const n = String(idx + 1).padStart(2, '0');
      return makeReview({
        id: `bulk-${n}`,
        title: idx === 0 ? '조씨 고아, 복수의 씨앗' : `작품 테스트 ${n}`,
        watchedDate: `2026-01-${String((idx % 28) + 1).padStart(2, '0')}`,
        photoFileIds: ['existing-1'],
      });
    });
    await useTheaterStore.getState().startLocalTestMode(db);
    useTheaterStore.setState({
      embeddingIndex: {
        schemaVersion: 1,
        model: '@cf/baai/bge-m3',
        records: {
          'bulk-01': {
            reviewId: 'bulk-01',
            contentHash: 'abcdefgh12345678',
            dims: 4,
            vectorQ8B64: 'AAAA',
            scale: 1,
            updatedAt: '2026-04-10T10:00:00.000Z',
          },
        },
      },
    });

    const fetchEmbedSpy = vi.spyOn(embeddingClient, 'fetchEmbeddings').mockResolvedValue({
      model: '@cf/baai/bge-m3',
      dims: 4,
      embeddings: [[0.1, 0.2, 0.3, 0.4]],
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <ReviewsPage />
      </MemoryRouter>,
    );

    // 45편 중 40편 먼저 렌더링 + '더 보기 (남은 5편)' 버튼 노출
    expect(screen.getByRole('button', { name: /더 보기 \(남은 5편\)/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /더 보기 \(남은 5편\)/ }));
    expect(screen.queryByRole('button', { name: /더 보기 \(남은/ })).not.toBeInTheDocument();

    // 순수 초성 입력 시 Workers AI 호출 생략 확인
    const searchInput = screen.getByLabelText('관극 후기 검색');
    await user.type(searchInput, 'ㅈㅆㄱㅇ');
    await new Promise((r) => setTimeout(r, 450));

    expect(fetchEmbedSpy).not.toHaveBeenCalled();
    expect(screen.getByText('조씨 고아, 복수의 씨앗')).toBeInTheDocument();
  });

  it('uploadPhotoBundle은 일부 파일 업로드가 실패해도 성공한 사진은 DB에 정상 연결하고 실패 목록을 반환한다', async () => {
    const db = createEmptyTheaterDatabase();
    db.reviews = [
      makeReview({
        id: 'bundle-rev-1',
        photoFileIds: ['bundle:ok.webp', 'bundle:fail.webp'],
      }),
    ];
    await useTheaterStore.getState().startLocalTestMode(db);

    const origUpload = localAdapter.uploadPhoto.bind(localAdapter);
    vi.spyOn(localAdapter, 'uploadPhoto').mockImplementation(async (blob, fileName) => {
      if (fileName === 'fail.webp') {
        throw new Error('네트워크 단절');
      }
      return origUpload(blob, fileName);
    });

    const okFile = new File(['ok'], 'ok.webp', { type: 'image/webp' });
    const failFile = new File(['fail'], 'fail.webp', { type: 'image/webp' });

    const res = await useTheaterStore.getState().uploadPhotoBundle([okFile, failFile]);
    expect(res.uploadedCount).toBe(1);
    expect(res.linkedReviewCount).toBe(1);
    expect(res.failedFiles).toEqual(['fail.webp']);

    const savedIds = useTheaterStore.getState().db?.reviews[0].photoFileIds ?? [];
    expect(savedIds[0]).not.toMatch(/^bundle:/);
    expect(savedIds[1]).toBe('bundle:fail.webp');
  });

  it('ReviewEditor 사진 업로드 실패 시 토스트 오류로 안전 처리되고, SmartPasteModal 닫힘 시 클립보드 에러가 초기화된다', async () => {
    const db = createEmptyTheaterDatabase();
    await useTheaterStore.getState().startLocalTestMode(db);

    vi.spyOn(photoPicker, 'pickImageFilesFromBrowser').mockResolvedValue([
      new File(['bad'], 'broken.jpg', { type: 'image/jpeg' }),
    ]);
    vi.spyOn(useTheaterStore.getState(), 'uploadReviewPhoto').mockRejectedValue(
      new Error('구글 인증이 만료되었습니다.'),
    );

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/compose?mode=structured']}>
        <ComposePage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: '사진 추가' }));
    await waitFor(() => {
      const toast = useTheaterStore.getState().toast;
      expect(toast?.tone).toBe('danger');
      expect(toast?.message).toContain('구글 인증이 만료되었습니다.');
    });

    // SmartPasteModal 닫기 → 재오픈 시 이전 clipboardError 초기화 검증
    const onClose = vi.fn();
    const { rerender } = render(
      <SmartPasteModal open={true} onClose={onClose} onApply={vi.fn()} />,
    );
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    await user.click(screen.getByRole('button', { name: '클립보드에서 바로 읽기' }));
    expect(await screen.findByText(/클립보드 읽기 권한이 차단되었습니다/)).toBeInTheDocument();

    rerender(<SmartPasteModal open={false} onClose={onClose} onApply={vi.fn()} />);
    rerender(<SmartPasteModal open={true} onClose={onClose} onApply={vi.fn()} />);
    expect(screen.queryByText(/클립보드 읽기 권한이 차단되었습니다/)).not.toBeInTheDocument();
  });

  it('WebGisAuthAdapter는 1시간 유효기간 내 강제 리프레시(새 인스턴스) 시 restoreSession으로 토큰을 복원한다', async () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      },
    } as Storage;

    const baseNow = 1_700_000_000_000;
    const expiresAt = baseNow + 3600 * 1000;
    mockStorage.setItem(
      WEB_GIS_SESSION_STORAGE_KEY,
      JSON.stringify({
        accessToken: 'cached-valid-token',
        expiresAt,
        clientId: getGoogleClientId(),
      }),
    );

    // 30분 경과 후 강제 리프레시(신규 인스턴스 생성) 시뮬레이션
    const freshAdapter = new WebGisAuthAdapter(() => baseNow + 30 * 60 * 1000, () => mockStorage);
    const restored = await freshAdapter.restoreSession();

    expect(restored).toEqual({ accessToken: 'cached-valid-token', expiresAt });
    expect(freshAdapter.hasValidToken()).toBe(true);
    expect(freshAdapter.getAccessToken()).toBe('cached-valid-token');
  });

  it('WebGisAuthAdapter는 만료(안전 버퍼 이내)·클라이언트 ID 불일치·손상 JSON 시 캐시를 즉시 삭제하고 null을 반환한다', async () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      },
    } as Storage;

    const baseNow = 1_700_000_000_000;

    // 1. 만료 30초 전(60초 안전 버퍼 이내) -> 만료 판정 & 스토리지 자동 삭제
    mockStorage.setItem(
      WEB_GIS_SESSION_STORAGE_KEY,
      JSON.stringify({
        accessToken: 'expiring-token',
        expiresAt: baseNow + 30 * 1000,
        clientId: getGoogleClientId(),
      }),
    );
    const expiredAdapter = new WebGisAuthAdapter(() => baseNow, () => mockStorage);
    expect(await expiredAdapter.restoreSession()).toBeNull();
    expect(store.has(WEB_GIS_SESSION_STORAGE_KEY)).toBe(false);

    // 2. Client ID 불일치 -> 무효화 & 스토리지 삭제
    mockStorage.setItem(
      WEB_GIS_SESSION_STORAGE_KEY,
      JSON.stringify({
        accessToken: 'other-client-token',
        expiresAt: baseNow + 3600 * 1000,
        clientId: 'different-client-id.apps.googleusercontent.com',
      }),
    );
    const mismatchAdapter = new WebGisAuthAdapter(() => baseNow, () => mockStorage);
    expect(await mismatchAdapter.restoreSession()).toBeNull();
    expect(store.has(WEB_GIS_SESSION_STORAGE_KEY)).toBe(false);

    // 3. 손상된 JSON -> 안전 정리
    mockStorage.setItem(WEB_GIS_SESSION_STORAGE_KEY, '{corrupted');
    expect(await mismatchAdapter.restoreSession()).toBeNull();
    expect(store.has(WEB_GIS_SESSION_STORAGE_KEY)).toBe(false);
  });

  it('WebGisAuthAdapter는 invalidateToken(401) 및 signOut 시 저장된 캐시 토큰을 즉시 삭제한다', async () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      },
    } as Storage;

    const baseNow = 1_700_000_000_000;
    const expiresAt = baseNow + 3600 * 1000;
    mockStorage.setItem(
      WEB_GIS_SESSION_STORAGE_KEY,
      JSON.stringify({
        accessToken: 'valid-token',
        expiresAt,
        clientId: getGoogleClientId(),
      }),
    );

    const adapter = new WebGisAuthAdapter(() => baseNow, () => mockStorage);
    expect(await adapter.restoreSession()).not.toBeNull();

    // 401 등으로 invalidateToken 호출 시 메모리·스토리지 모두 제거
    adapter.invalidateToken();
    expect(adapter.hasValidToken()).toBe(false);
    expect(store.has(WEB_GIS_SESSION_STORAGE_KEY)).toBe(false);

    // signOut 호출 시에도 동일하게 제거
    mockStorage.setItem(
      WEB_GIS_SESSION_STORAGE_KEY,
      JSON.stringify({
        accessToken: 'valid-token-2',
        expiresAt,
        clientId: getGoogleClientId(),
      }),
    );
    expect(await adapter.restoreSession()).not.toBeNull();
    await adapter.signOut();
    expect(adapter.hasValidToken()).toBe(false);
    expect(store.has(WEB_GIS_SESSION_STORAGE_KEY)).toBe(false);
  });

  it('구 스키마 캐시(cacheRevision 누락 · drafts 누락)가 동일 modifiedTime을 보유해도 hydrate/수동 동기화로 원격 drafts를 복구한다', async () => {
    const sharedModTime = '2026-12-13T10:30:00.000Z';
    const legacyCachedDb = createEmptyTheaterDatabase();
    legacyCachedDb.reviews = [makeReview()];

    const remoteFullDb = {
      ...legacyCachedDb,
      drafts: [
        parseTheaterDraft({
          id: 'iphone-draft-1',
          title: '아이폰에서 적은 임시저장',
          watchedDate: '2026-12-13',
          personalCode: '18',
          showTime: '15:00',
          venue: '',
          selectionReason: '',
          critique: { directionAndScript: '맥에서 이어쓸 초안', acting: '', stagecraft: '' },
          postscripts: [],
          hashtags: [],
          hideHashtagsOnCopy: false,
          internalThemes: [],
          createdAt: sharedModTime,
          updatedAt: sharedModTime,
        }),
      ],
    };

    const loadDbSpy = vi.fn().mockResolvedValue({
      data: remoteFullDb,
      modifiedTime: sharedModTime,
    });
    const fakeDriveAdapter: StorageAdapter = {
      ensureWorkspace: vi.fn().mockResolvedValue({
        rootFolderId: 'root-1',
        backupFolderId: 'bak-1',
        photoFolderId: 'pho-1',
      }),
      findDbFile: vi.fn().mockResolvedValue({ fileId: 'drive-db-1', modifiedTime: sharedModTime }),
      loadDb: loadDbSpy,
      saveDb: vi.fn(),
      getFileModifiedTime: vi.fn().mockResolvedValue(sharedModTime),
      findEmbeddingsFile: vi.fn().mockResolvedValue(null),
      loadEmbeddings: vi.fn(),
      saveEmbeddings: vi.fn(),
      listBackups: vi.fn().mockResolvedValue([]),
      createBackup: vi.fn(),
      loadBackup: vi.fn(),
      uploadPhoto: vi.fn(),
      downloadPhoto: vi.fn(),
      deletePhoto: vi.fn(),
    };

    setStorageAdaptersForTest({ drive: fakeDriveAdapter });
    vi.spyOn(googleAuth, 'isNativeAuth').mockReturnValue(false);
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);
    vi.spyOn(googleAuth, 'getAuthUserEmail').mockReturnValue('tester@example.com');
    vi.spyOn(localCache, 'loadCachedState').mockResolvedValue({
      id: 'singleton',
      data: legacyCachedDb,
      fileId: 'drive-db-1',
      lastSyncedModifiedTime: sharedModTime,
      hasUnsyncedChanges: false,
      embeddingsFileId: null,
      hasUnsyncedEmbeddings: false,
      storageMode: 'google_drive',
      authUserEmail: 'tester@example.com',
      // 구 버전 캐시(cacheRevision 없음)
      updatedAt: sharedModTime,
    });
    const saveCachedSpy = vi.spyOn(localCache, 'saveCachedState').mockResolvedValue();

    await useTheaterStore.getState().hydrate();

    // 1. modifiedTime이 동일해도 구 스키마 캐시 업그레이드 감지로 원격 전체를 재다운로드해 drafts를 복구
    await waitFor(() => {
      expect(loadDbSpy).toHaveBeenCalledTimes(1);
      expect(useTheaterStore.getState().db?.drafts).toHaveLength(1);
      expect(useTheaterStore.getState().db?.drafts?.[0].title).toBe('아이폰에서 적은 임시저장');
    });
    expect(saveCachedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ cacheRevision: localCache.CACHE_SCHEMA_REVISION }),
    );

    // 2. 복구 완료 후 백그라운드 silent pull은 modifiedTime 동일 시 불필요한 재다운로드를 생략
    const silentChanged = await useTheaterStore.getState().pullFromRemote({ silent: true });
    expect(silentChanged).toBe(false);
    expect(loadDbSpy).toHaveBeenCalledTimes(1);

    // 3. 사용자가 수동 동기화(skipModifiedTimeCheck: true)를 누르면 원격 최신본을 다시 불러온다
    const manualChanged = await useTheaterStore
      .getState()
      .pullFromRemote({ skipModifiedTimeCheck: true });
    expect(manualChanged).toBe(true);
    expect(loadDbSpy).toHaveBeenCalledTimes(2);
  });
});
