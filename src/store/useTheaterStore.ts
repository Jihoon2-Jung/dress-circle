import { Capacitor } from '@capacitor/core';
import { create } from 'zustand';
import type {
  RecommendationStatus,
  TheaterDatabase,
  TheaterDraft,
  TheaterEmbeddingIndex,
  TheaterReview,
  ThemeMode,
  TicketRecord,
} from '@/types/schema';
import {
  getAllReviewPhotoFileIds,
  hasReviewBody,
  hasTicketData,
  mergeTicketRecords,
  normalizeTicketRecord,
} from '@/types/reviewHelpers';
import {
  createEmptyEmbeddingIndex,
  createEmptyTheaterDatabase,
  parseTheaterDatabase,
  parseTheaterDraft,
  parseTheaterEmbeddingIndex,
  parseTheaterReview,
} from '@/types/validation';
import { normalizePlayTitleKey } from '@/services/analytics/venueNormalizer';
import {
  getAuthUserEmail,
  invalidateAuthToken,
  isNativeAuth,
  isTokenValid,
  requestGoogleSignIn,
  restoreAuthSession,
  signOutGoogle,
} from '@/services/auth/googleAuth';
import { syncStatusBar } from '@/services/native/nativeBridge';
import {
  computeEmbeddingSyncStatus,
  getDefaultWorkerUrlFromEnv,
  resolveEffectiveWorkerUrl,
  setDefaultWorkerDisabled,
  setStoredWorkerClientKey,
  syncReviewEmbeddings,
} from '@/services/search/embeddingClient';
import { compressReviewPhoto } from '@/services/media/imageProcessor';
import {
  cacheUploadedPhotoBlobOnly,
  clearAllPhotoCaches,
  evictPhotoFromCache,
  registerUploadedPhotoBlob,
} from '@/services/media/photoLoader';
import {
  GoogleDriveAdapter,
  sharedGoogleDriveAdapter,
} from '@/services/storage/googleDriveAdapter';
import {
  CACHE_SCHEMA_REVISION,
  clearAllComposeDrafts,
  clearAllLocalBackups,
  clearCachedEmbeddings,
  clearCachedState,
  loadCachedEmbeddings,
  loadCachedState,
  saveCachedEmbeddings,
  saveCachedState,
  saveLocalBackup,
} from '@/services/storage/localCache';
import { LocalOnlyAdapter } from '@/services/storage/localOnlyAdapter';
import { formatBackupDateTimeStamp, syncEngine } from '@/services/storage/syncEngine';
import {
  AuthRequiredError,
  ConflictError,
  FileNotFoundError,
  type BackupSnapshot,
  type StorageAdapter,
  type StorageMode,
} from '@/services/storage/types';

export type SyncStatus =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'offline_dirty'
  | 'conflict'
  | 'auth_required'
  | 'error';

export type RecommendationFilter =
  | 'all'
  | 'recommended'
  | 'mixed'
  | 'not_recommended'
  | 'hidden_tags';
export type RecordTypeFilter = 'all' | 'with_review' | 'ticket_only';
export type ReviewSortOrder = 'date_desc' | 'date_asc' | 'relevance' | 'title_asc';

export interface SearchFilterState {
  query: string;
  year: string; // 'all' | '2026' | ...
  month: string; // 'all' | '01' | ... | '12'
  venue: string; // 'all' | canonical venue name | 'complex:<complexKey>'
  venueLabel: string | null;
  entity: string; // 'all' | troupe/person keyword
  theme: string; // 'all' | internalTheme
  recommendation: RecommendationFilter;
  recordType: RecordTypeFilter;
  rewatchOnly: boolean;
  missingPhotosOnly: boolean;
  dateUncertainOnly: boolean;
  titleGroupKey: string | null;
  titleGroupLabel: string | null;
  sortBy: ReviewSortOrder;
}

export interface ConflictInfo {
  fileId: string;
  expectedModifiedTime: string | null;
  remoteModifiedTime: string;
}

export interface ToastMessage {
  id: number;
  message: string;
  tone: 'info' | 'ok' | 'warn' | 'danger';
}

export interface ReviewInput {
  title: string;
  watchedDate: string;
  dateUncertain?: boolean;
  performancePeriod?: string;
  dateHint?: string;
  personalCode: string;
  showTime: string;
  runtimeMin?: number | null;
  venue: string;
  selectionReason: string;
  oneLiner?: string;
  critique: {
    directionAndScript: string;
    acting: string;
    stagecraft: string;
  };
  recommendation?: string;
  recommendationStatus?: RecommendationStatus;
  postscripts: string[];
  hashtags: string[];
  hideHashtagsOnCopy: boolean;
  internalThemes: string[];
  photoFileIds?: string[];
  ticket?: TicketRecord;
}

export type DraftInput = ReviewInput & {
  rawMemo?: string;
};

export interface BatchProgress {
  running: boolean;
  completed: number;
  total: number;
}

const THEME_STORAGE_KEY = 'jh_dress_circle_theme';
const MASK_CODE_STORAGE_KEY = 'jh_dress_circle_mask_code';
const BUNDLE_CHECKPOINT_INTERVAL = 24;
const BUNDLE_COMPRESS_SIZE_THRESHOLD_BYTES = 350 * 1024;
const MAX_TICKET_PHOTOS = 5;

export const DEFAULT_SEARCH_FILTER: SearchFilterState = {
  query: '',
  year: 'all',
  month: 'all',
  venue: 'all',
  venueLabel: null,
  entity: 'all',
  theme: 'all',
  recommendation: 'all',
  recordType: 'all',
  rewatchOnly: false,
  missingPhotosOnly: false,
  dateUncertainOnly: false,
  titleGroupKey: null,
  titleGroupLabel: null,
  sortBy: 'date_desc',
};

function extractPrimaryShowTime(raw: string): string | null {
  const match = /(\d{1,2}):(\d{2})/.exec(raw);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 24 || mm < 0 || mm > 59) {
    return null;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function findMatchingExistingReviewIndex(
  existingReviews: TheaterReview[],
  incoming: TheaterReview,
): number {
  const byId = existingReviews.findIndex((r) => r.id === incoming.id);
  if (byId >= 0) return byId;

  const incomingPostKey = incoming.sourceMeta?.postKey;
  if (incomingPostKey) {
    const byPostKey = existingReviews.findIndex(
      (r) => r.sourceMeta?.postKey === incomingPostKey,
    );
    if (byPostKey >= 0) return byPostKey;
  }

  const isTicketImport =
    incoming.sourceMeta?.importedFrom === 'ticket' ||
    (!hasReviewBody(incoming) && hasTicketData(incoming.ticket));
  if (!isTicketImport) {
    return -1;
  }

  // 날짜 미확정(또는 빈 날짜) 티켓은 id/postKey가 일치하지 않는 한 날짜+제목 자동 병합을 생략해 오병합 방지
  if (incoming.dateUncertain || !incoming.watchedDate) {
    return -1;
  }

  const targetTitleKey = normalizePlayTitleKey(incoming.title);
  if (!targetTitleKey) return -1;

  const sameDateAndTitleIndices: number[] = [];
  for (let i = 0; i < existingReviews.length; i += 1) {
    const candidate = existingReviews[i];
    if (
      !candidate.dateUncertain &&
      candidate.watchedDate === incoming.watchedDate &&
      normalizePlayTitleKey(candidate.title) === targetTitleKey
    ) {
      sameDateAndTitleIndices.push(i);
    }
  }
  if (sameDateAndTitleIndices.length === 0) return -1;

  const incomingTime = extractPrimaryShowTime(incoming.showTime);
  if (incomingTime) {
    const exactTimeIdx = sameDateAndTitleIndices.find(
      (idx) => extractPrimaryShowTime(existingReviews[idx].showTime) === incomingTime,
    );
    if (exactTimeIdx !== undefined) return exactTimeIdx;
  }

  // 같은 날 동일 작품이 1건뿐이고, 어느 한쪽의 시작 시각이 비어 있을 때만 매칭 (낮공/밤공 종일반 오병합 방지)
  if (sameDateAndTitleIndices.length === 1) {
    const soleIdx = sameDateAndTitleIndices[0];
    const soleTime = extractPrimaryShowTime(existingReviews[soleIdx].showTime);
    if (!incomingTime || !soleTime) {
      return soleIdx;
    }
  }

  return -1;
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'light';
}

function readInitialMaskCode(): boolean {
  try {
    return localStorage.getItem(MASK_CODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function applyThemeToDom(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', theme === 'dark' ? '#101013' : '#6B1D2F');
  }
  void syncStatusBar(theme);
}

function detectDeviceLabel(): string {
  if (Capacitor.isNativePlatform()) {
    const platform = Capacitor.getPlatform();
    if (platform === 'ios') return 'iOS App';
    if (platform === 'android') return 'Android App';
    return 'Mobile App';
  }
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone Safari';
  if (/iPad/i.test(ua)) return 'iPad Safari';
  if (/Android/i.test(ua)) return 'Android Chrome';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac Web';
  if (/Windows/i.test(ua)) return 'Windows Web';
  return 'Web Browser';
}

let driveAdapter: StorageAdapter = sharedGoogleDriveAdapter;
let localAdapter: StorageAdapter = new LocalOnlyAdapter();
let mutationRevision = 0;
let toastSeq = 0;

export function setStorageAdaptersForTest(adapters: {
  drive?: StorageAdapter;
  local?: StorageAdapter;
}): void {
  if (adapters.drive) driveAdapter = adapters.drive;
  if (adapters.local) localAdapter = adapters.local;
}

function getAdapter(mode: StorageMode): StorageAdapter {
  return mode === 'google_drive' ? driveAdapter : localAdapter;
}

interface TheaterStoreState {
  isHydrated: boolean;
  db: TheaterDatabase | null;
  embeddingIndex: TheaterEmbeddingIndex;
  storageMode: StorageMode;
  fileId: string | null;
  embeddingsFileId: string | null;
  lastSyncedModifiedTime: string | null;
  hasUnsyncedChanges: boolean;
  hasUnsyncedEmbeddings: boolean;
  syncStatus: SyncStatus;
  syncError: string | null;
  conflictInfo: ConflictInfo | null;
  googleConnected: boolean;
  authUserEmail: string | null;
  authRestoring: boolean;
  authRevision: number;
  theme: ThemeMode;
  maskPersonalCode: boolean;
  toast: ToastMessage | null;
  embeddingProgress: BatchProgress;
  photoBundleProgress: BatchProgress;
  searchFilter: SearchFilterState;

  hydrate: () => Promise<void>;
  connectGoogleDrive: () => Promise<void>;
  reauthenticateGoogle: () => Promise<void>;
  startLocalTestMode: (initialDb?: TheaterDatabase) => Promise<void>;
  signOutAndReset: () => Promise<void>;

  pullFromRemote: (options?: {
    silent?: boolean;
    force?: boolean;
    skipModifiedTimeCheck?: boolean;
  }) => Promise<boolean>;
  flushPendingChanges: (options?: { forceOverwrite?: boolean }) => Promise<boolean>;
  syncOnForegroundResume: (options?: { force?: boolean }) => Promise<void>;

  addReview: (input: ReviewInput) => Promise<TheaterReview>;
  updateReview: (reviewId: string, input: ReviewInput) => Promise<TheaterReview>;
  deleteReview: (reviewId: string) => Promise<void>;
  saveDraft: (input: DraftInput, draftId?: string) => Promise<TheaterDraft>;
  deleteDraft: (draftId: string, options?: { keepPhotos?: boolean }) => Promise<void>;
  publishDraftAsReview: (draftId: string, input: ReviewInput) => Promise<TheaterReview>;
  mergeTicketIntoReview: (
    reviewId: string,
    ticketPatch: TicketRecord,
    metaPatch?: { showTime?: string; runtimeMin?: number | null; venue?: string },
  ) => Promise<TheaterReview>;
  updateReviewSeatNote: (reviewId: string, seatNote: string) => Promise<TheaterReview>;
  confirmUncertainReviewDate: (
    reviewId: string,
    watchedDate: string,
    options?: { showTime?: string; dateHint?: string },
  ) => Promise<TheaterReview>;
  renameVenuesBulk: (mappings: Record<string, string>) => Promise<{ updatedCount: number }>;

  importDatabase: (
    raw: unknown,
    mode: 'replace' | 'merge',
  ) => Promise<{ addedCount: number; patchedCount?: number; totalCount: number }>;
  exportDatabaseJson: () => string;

  setEmbeddingWorkerUrl: (url: string | null) => Promise<void>;
  setCustomSkillPrompt: (prompt: string | null) => Promise<void>;
  syncAllEmbeddings: () => Promise<{ generatedCount: number; skippedCount: number; prunedCount: number }>;
  getEmbeddingStats: () => Promise<{ total: number; synced: number; staleOrMissingIds: string[] }>;

  listBackups: () => Promise<BackupSnapshot[]>;
  createManualBackup: () => Promise<BackupSnapshot>;
  restoreBackup: (backupFileId: string) => Promise<void>;

  uploadReviewPhoto: (file: Blob, originalName?: string) => Promise<string>;
  attachPhotosToReview: (
    reviewId: string,
    files: File[],
  ) => Promise<{ addedCount: number; failedCount: number; updatedReview: TheaterReview }>;
  attachTicketPhotosToReview: (
    reviewId: string,
    files: File[],
  ) => Promise<{ addedCount: number; failedCount: number; updatedReview: TheaterReview }>;
  reorderReviewPhotos: (
    reviewId: string,
    orderedPhotoFileIds: string[],
  ) => Promise<TheaterReview>;
  deleteReviewPhoto: (fileId: string) => Promise<void>;
  uploadPhotoBundle: (
    files: File[],
  ) => Promise<{
    uploadedCount: number;
    linkedReviewCount: number;
    missingFiles: string[];
    failedFiles: string[];
  }>;

  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  toggleMaskPersonalCode: () => void;
  showToast: (message: string, tone?: ToastMessage['tone']) => void;
  clearToast: () => void;
  setSearchFilter: (patch: Partial<SearchFilterState>) => void;
  resetSearchFilter: () => void;
}

export const useTheaterStore = create<TheaterStoreState>((set, get) => {
  let lastRemoteSyncCheckAt = 0;
  let pendingSchemaCacheRefresh = false;
  const RESUME_SYNC_THROTTLE_MS = 30_000;

  const persistLocalSnapshot = async () => {
    const state = get();
    await saveCachedState({
      data: state.db,
      fileId: state.fileId,
      lastSyncedModifiedTime: state.lastSyncedModifiedTime,
      hasUnsyncedChanges: state.hasUnsyncedChanges,
      embeddingsFileId: state.embeddingsFileId,
      hasUnsyncedEmbeddings: state.hasUnsyncedEmbeddings,
      storageMode: state.storageMode,
      authUserEmail: state.authUserEmail,
      cacheRevision: pendingSchemaCacheRefresh ? 1 : CACHE_SCHEMA_REVISION,
    });
  };

  const syncNativeAuthStateIfNeeded = () => {
    if (!isNativeAuth()) return;
    const cur = get();
    if (cur.storageMode !== 'google_drive') return;
    const nextEmail = getAuthUserEmail() ?? cur.authUserEmail;
    if (!cur.googleConnected || cur.authRestoring || nextEmail !== cur.authUserEmail) {
      set((s) => ({
        googleConnected: true,
        authRestoring: false,
        authUserEmail: nextEmail,
        authRevision: s.googleConnected ? s.authRevision : s.authRevision + 1,
      }));
      void persistLocalSnapshot();
    }
  };

  const getEffectiveWorkerUrl = (): string | null => {
    return resolveEffectiveWorkerUrl(get().db?.metadata.embeddingWorkerUrl);
  };

  const pushEmbeddingsIfPossible = async () => {
    const state = get();
    if (!state.hasUnsyncedEmbeddings) return;
    if (state.storageMode === 'google_drive' && !isNativeAuth() && !isTokenValid()) return;
    const adapter = getAdapter(state.storageMode);
    try {
      const saved = await syncEngine.saveEmbeddingsWithMutex(
        adapter,
        state.embeddingsFileId,
        state.embeddingIndex,
      );
      set({
        embeddingsFileId: saved.fileId,
        hasUnsyncedEmbeddings: false,
      });
      syncNativeAuthStateIfNeeded();
      await persistLocalSnapshot();
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        set({ syncStatus: 'auth_required', syncError: err.message });
      }
    }
  };

  const maybeEmbedSingleReviewInBackground = (reviewId: string) => {
    void (async () => {
      const state = get();
      if (!state.db) return;
      const target = state.db.reviews.find((r) => r.id === reviewId);
      if (!target) return;

      // 후기 본문이 없는 티켓 전용 기록은 의미 검색 임베딩에서 제외 (기존 벡터가 있었다면 정리)
      if (!hasReviewBody(target)) {
        if (state.embeddingIndex.records[reviewId]) {
          const nextRecords = { ...state.embeddingIndex.records };
          delete nextRecords[reviewId];
          const nextIndex: TheaterEmbeddingIndex = {
            ...state.embeddingIndex,
            records: nextRecords,
          };
          set({ embeddingIndex: nextIndex, hasUnsyncedEmbeddings: true });
          await saveCachedEmbeddings(nextIndex);
          await persistLocalSnapshot();
          await pushEmbeddingsIfPossible();
        }
        return;
      }

      const workerUrl = getEffectiveWorkerUrl();
      if (!workerUrl) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      try {
        const res = await syncReviewEmbeddings([target], state.embeddingIndex, workerUrl);
        if (res.generatedCount > 0) {
          const latestIndex = get().embeddingIndex;
          const mergedIndex: TheaterEmbeddingIndex = {
            schemaVersion: 1,
            model: '@cf/baai/bge-m3',
            records: {
              ...latestIndex.records,
              [reviewId]: res.index.records[reviewId],
            },
          };
          set({
            embeddingIndex: mergedIndex,
            hasUnsyncedEmbeddings: true,
          });
          await saveCachedEmbeddings(mergedIndex);
          await persistLocalSnapshot();
          await pushEmbeddingsIfPossible();
        }
      } catch {
        // 임베딩 실패는 저장을 막지 않음 — 오프라인 키워드 폴백 유지
      }
    })();
  };

  const commitDbMutation = async (nextDb: TheaterDatabase): Promise<void> => {
    const stampedDb: TheaterDatabase = {
      ...nextDb,
      metadata: {
        ...nextDb.metadata,
        deviceLabel: detectDeviceLabel(),
      },
    };
    const validated = parseTheaterDatabase(stampedDb);
    mutationRevision += 1;

    set({
      db: validated,
      hasUnsyncedChanges: true,
      syncStatus: 'offline_dirty',
      syncError: null,
    });
    await persistLocalSnapshot();
    await get().flushPendingChanges();
  };

  return {
    isHydrated: false,
    db: null,
    embeddingIndex: createEmptyEmbeddingIndex(),
    storageMode: 'local_test',
    fileId: null,
    embeddingsFileId: null,
    lastSyncedModifiedTime: null,
    hasUnsyncedChanges: false,
    hasUnsyncedEmbeddings: false,
    syncStatus: 'idle',
    syncError: null,
    conflictInfo: null,
    googleConnected: false,
    authUserEmail: null,
    authRestoring: false,
    authRevision: 0,
    theme: readInitialTheme(),
    maskPersonalCode: readInitialMaskCode(),
    toast: null,
    embeddingProgress: { running: false, completed: 0, total: 0 },
    photoBundleProgress: { running: false, completed: 0, total: 0 },
    searchFilter: { ...DEFAULT_SEARCH_FILTER },

    hydrate: async () => {
      applyThemeToDom(get().theme);
      const [cached, cachedEmbeddings] = await Promise.all([
        loadCachedState(),
        loadCachedEmbeddings(),
      ]);

      let parsedDb: TheaterDatabase | null = null;
      if (cached?.data) {
        try {
          parsedDb = parseTheaterDatabase(cached.data);
        } catch {
          parsedDb = null;
        }
      }

      let parsedEmbeddings = createEmptyEmbeddingIndex();
      if (cachedEmbeddings) {
        try {
          parsedEmbeddings = parseTheaterEmbeddingIndex(cachedEmbeddings);
        } catch {
          parsedEmbeddings = createEmptyEmbeddingIndex();
        }
      }

      const mode: StorageMode = cached?.storageMode ?? 'local_test';
      const dirty = Boolean(cached?.hasUnsyncedChanges);
      // 구 버전 스키마 캐시(예: drafts 필드 도입 전 Zod가 drafts를 제거한 상태로 modifiedTime만 기록한 경우)는
      // modifiedTime이 같더라도 1회 강제 전체 재다운로드해 누락 필드를 복구한다.
      pendingSchemaCacheRefresh = Boolean(
        parsedDb &&
          mode === 'google_drive' &&
          !dirty &&
          (cached?.cacheRevision ?? 1) < CACHE_SCHEMA_REVISION,
      );

      if (isNativeAuth()) {
        const alreadyValid = isTokenValid();
        const willRestoreInBackground = Boolean(
          parsedDb && mode === 'google_drive' && !alreadyValid,
        );

        set({
          isHydrated: true,
          db: parsedDb,
          embeddingIndex: parsedEmbeddings,
          storageMode: mode,
          fileId: cached?.fileId ?? null,
          embeddingsFileId: cached?.embeddingsFileId ?? null,
          lastSyncedModifiedTime: cached?.lastSyncedModifiedTime ?? null,
          hasUnsyncedChanges: dirty,
          hasUnsyncedEmbeddings: Boolean(cached?.hasUnsyncedEmbeddings),
          authUserEmail: cached?.authUserEmail ?? getAuthUserEmail(),
          googleConnected: mode === 'google_drive' && alreadyValid,
          authRestoring: willRestoreInBackground,
          syncStatus: !parsedDb ? 'idle' : dirty ? 'offline_dirty' : 'synced',
        });

        if (willRestoreInBackground) {
          void (async () => {
            try {
              const restored = await restoreAuthSession();
              if (get().storageMode !== 'google_drive' || !get().db) {
                set({ authRestoring: false });
                return;
              }
              if (restored) {
                set((s) => ({
                  googleConnected: true,
                  authRestoring: false,
                  authUserEmail: restored.email ?? getAuthUserEmail() ?? s.authUserEmail,
                  authRevision: s.authRevision + 1,
                  syncError: null,
                }));
                await persistLocalSnapshot();
                if (get().hasUnsyncedChanges) {
                  await get().flushPendingChanges();
                } else {
                  await get().pullFromRemote({ silent: true });
                }
                if (get().hasUnsyncedEmbeddings) {
                  await pushEmbeddingsIfPossible();
                }
              } else {
                const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
                set((s) => ({
                  authRestoring: false,
                  syncStatus: !isOffline && s.hasUnsyncedChanges ? 'auth_required' : s.syncStatus,
                }));
              }
            } catch {
              // NETWORK_ERROR 등 일시 네트워크 오류: iOS navigator.onLine 오보고와 무관하게 오프라인 세션·캐시 보존
              set({ authRestoring: false });
            }
          })();
        } else if (parsedDb && mode === 'google_drive' && alreadyValid) {
          if (dirty) {
            void get().flushPendingChanges();
          } else {
            void get().pullFromRemote({ silent: true });
          }
          if (get().hasUnsyncedEmbeddings) {
            void pushEmbeddingsIfPossible();
          }
        }
        return;
      }

      let hasValidGoogleToken = isTokenValid();
      let restoredEmail: string | null = cached?.authUserEmail ?? getAuthUserEmail();
      if (mode === 'google_drive' && !hasValidGoogleToken) {
        const restored = await restoreAuthSession().catch(() => null);
        hasValidGoogleToken = Boolean(restored);
        if (restored?.email) restoredEmail = restored.email;
      }

      set({
        isHydrated: true,
        db: parsedDb,
        embeddingIndex: parsedEmbeddings,
        storageMode: mode,
        fileId: cached?.fileId ?? null,
        embeddingsFileId: cached?.embeddingsFileId ?? null,
        lastSyncedModifiedTime: cached?.lastSyncedModifiedTime ?? null,
        hasUnsyncedChanges: dirty,
        hasUnsyncedEmbeddings: Boolean(cached?.hasUnsyncedEmbeddings),
        authUserEmail: restoredEmail,
        googleConnected: mode === 'google_drive' && hasValidGoogleToken,
        authRestoring: false,
        syncStatus: !parsedDb
          ? 'idle'
          : dirty
            ? 'offline_dirty'
            : mode === 'google_drive' && !hasValidGoogleToken
              ? 'auth_required'
              : 'synced',
      });

      if (parsedDb && mode === 'google_drive' && hasValidGoogleToken) {
        if (dirty) {
          void get().flushPendingChanges();
        } else {
          void get().pullFromRemote({ silent: true });
        }
      }
    },

    connectGoogleDrive: async () => {
      const prevMode = get().storageMode;
      const prevLocalDb = get().db;
      pendingSchemaCacheRefresh = false;

      const authResult = await requestGoogleSignIn('consent');
      set((s) => ({
        storageMode: 'google_drive',
        googleConnected: true,
        authRestoring: false,
        authUserEmail: authResult.email ?? getAuthUserEmail() ?? s.authUserEmail,
        authRevision: s.authRevision + 1,
        syncStatus: 'syncing',
        syncError: null,
      }));

      const adapter = getAdapter('google_drive');
      try {
        const existing = await adapter.findDbFile();
        if (existing) {
          // 로컬 테스트 모드에서 작성하던 기록이 있으면 원격 전환 직전 IndexedDB 백업으로 대피 보존
          if (prevMode === 'local_test' && prevLocalDb && prevLocalDb.reviews.length > 0) {
            const stamp = formatBackupDateTimeStamp(new Date());
            const serialized = JSON.stringify(prevLocalDb);
            await saveLocalBackup({
              fileId: `local_before_drive_${Date.now()}`,
              name: `theater_db_local_before_drive_${stamp}.json`,
              createdTime: new Date().toISOString(),
              sizeBytes: new Blob([serialized]).size,
              data: prevLocalDb,
            });
          }

          const loaded = await adapter.loadDb(existing.fileId);
          let loadedIndex = createEmptyEmbeddingIndex();
          let embFileId: string | null = null;
          try {
            const embMeta = await adapter.findEmbeddingsFile();
            if (embMeta) {
              const embLoaded = await adapter.loadEmbeddings(embMeta.fileId);
              loadedIndex = embLoaded.index;
              embFileId = embMeta.fileId;
            }
          } catch {
            // 임베딩 파일 손상/미존재 시 빈 인덱스로 진행
          }

          set({
            db: loaded.data,
            embeddingIndex: loadedIndex,
            fileId: existing.fileId,
            embeddingsFileId: embFileId,
            lastSyncedModifiedTime: loaded.modifiedTime,
            hasUnsyncedChanges: false,
            hasUnsyncedEmbeddings: false,
            syncStatus: 'synced',
            syncError: null,
            conflictInfo: null,
          });
          lastRemoteSyncCheckAt = Date.now();
          await saveCachedEmbeddings(loadedIndex);
          await persistLocalSnapshot();
          get().showToast(`Google Drive에서 ${loaded.data.reviews.length}건의 관극 기록을 불러왔습니다.`, 'ok');
          return;
        }

        // 원격 DB가 없으면 현재 로컬 DB(또는 신규 빈 DB)를 최초 업로드
        const initial = get().db ?? createEmptyTheaterDatabase();
        const saved = await syncEngine.saveWithPolicy(adapter, {
          fileId: null,
          data: initial,
          expectedModifiedTime: null,
        });
        set({
          db: saved.savedData,
          fileId: saved.fileId,
          lastSyncedModifiedTime: saved.modifiedTime,
          hasUnsyncedChanges: false,
          syncStatus: 'synced',
          syncError: null,
          conflictInfo: null,
        });
        lastRemoteSyncCheckAt = Date.now();
        await persistLocalSnapshot();
        get().showToast('Google Drive 저장소를 생성하고 연결했습니다.', 'ok');
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Google Drive 연결 중 오류가 발생했습니다.';
        set({
          syncStatus: err instanceof AuthRequiredError ? 'auth_required' : 'error',
          syncError: message,
        });
        throw err;
      }
    },

    reauthenticateGoogle: async () => {
      const authResult = await requestGoogleSignIn('');
      set((s) => ({
        googleConnected: true,
        authRestoring: false,
        authUserEmail: authResult.email ?? getAuthUserEmail() ?? s.authUserEmail,
        authRevision: s.authRevision + 1,
        syncError: null,
      }));
      await persistLocalSnapshot();
      if (get().hasUnsyncedChanges) {
        await get().flushPendingChanges();
      } else {
        await get().pullFromRemote({ silent: true });
      }
      if (get().hasUnsyncedEmbeddings) {
        await pushEmbeddingsIfPossible();
      }
      get().showToast('구글 재인증 및 동기화를 완료했습니다.', 'ok');
    },

    startLocalTestMode: async (initialDb?: TheaterDatabase) => {
      pendingSchemaCacheRefresh = false;
      const targetDb = initialDb
        ? parseTheaterDatabase(initialDb)
        : get().db ?? createEmptyTheaterDatabase();
      const adapter = getAdapter('local_test');
      const saved = await syncEngine.saveWithPolicy(adapter, {
        fileId: null,
        data: targetDb,
        expectedModifiedTime: null,
      });
      set({
        db: saved.savedData,
        storageMode: 'local_test',
        fileId: saved.fileId,
        lastSyncedModifiedTime: saved.modifiedTime,
        hasUnsyncedChanges: false,
        syncStatus: 'synced',
        syncError: null,
        conflictInfo: null,
        googleConnected: false,
        authRestoring: false,
      });
      await persistLocalSnapshot();
      get().showToast('로컬 테스트 모드로 시작했습니다.', 'info');
    },

    signOutAndReset: async () => {
      await signOutGoogle();
      invalidateAuthToken();
      setStoredWorkerClientKey('');
      setDefaultWorkerDisabled(false);
      sharedGoogleDriveAdapter.resetWorkspaceCache();
      if (driveAdapter instanceof GoogleDriveAdapter && driveAdapter !== sharedGoogleDriveAdapter) {
        driveAdapter.resetWorkspaceCache();
      }
      if (localAdapter instanceof LocalOnlyAdapter) {
        localAdapter.reset();
      }
      await Promise.all([
        clearCachedState(),
        clearCachedEmbeddings(),
        clearAllLocalBackups(),
        clearAllPhotoCaches(),
        clearAllComposeDrafts(),
      ]);
      mutationRevision += 1;
      lastRemoteSyncCheckAt = 0;
      pendingSchemaCacheRefresh = false;
      set({
        db: null,
        embeddingIndex: createEmptyEmbeddingIndex(),
        storageMode: 'local_test',
        fileId: null,
        embeddingsFileId: null,
        lastSyncedModifiedTime: null,
        hasUnsyncedChanges: false,
        hasUnsyncedEmbeddings: false,
        syncStatus: 'idle',
        syncError: null,
        conflictInfo: null,
        googleConnected: false,
        authUserEmail: null,
        authRestoring: false,
        searchFilter: { ...DEFAULT_SEARCH_FILTER },
      });
    },

    pullFromRemote: async (options = {}) => {
      const state = get();
      if (!state.db) return false;
      // 미동기화 로컬 변경이 있을 때 자동 Pull 덮어쓰기 차단 (SPEC_2 §4)
      if (state.hasUnsyncedChanges && !options.force) {
        return false;
      }
      if (state.storageMode === 'google_drive' && !isNativeAuth() && !isTokenValid()) {
        set({ syncStatus: 'auth_required' });
        return false;
      }

      const adapter = getAdapter(state.storageMode);
      const startRevision = mutationRevision;
      if (!options.silent) {
        set({ syncStatus: 'syncing', syncError: null });
      }

      try {
        let targetFileId = state.fileId;
        if (!targetFileId) {
          const found = await adapter.findDbFile();
          if (!found) {
            set({ syncStatus: 'synced' });
            lastRemoteSyncCheckAt = Date.now();
            syncNativeAuthStateIfNeeded();
            return false;
          }
          targetFileId = found.fileId;
        }

        const remoteMod = await adapter.getFileModifiedTime(targetFileId);
        const shouldSkipModifiedTimeCheck = Boolean(
          options.force || options.skipModifiedTimeCheck || pendingSchemaCacheRefresh,
        );
        if (
          !shouldSkipModifiedTimeCheck &&
          remoteMod &&
          remoteMod === state.lastSyncedModifiedTime
        ) {
          set({ syncStatus: 'synced', syncError: null });
          lastRemoteSyncCheckAt = Date.now();
          syncNativeAuthStateIfNeeded();
          return false;
        }

        const loaded = await adapter.loadDb(targetFileId);
        if (!options.force && (mutationRevision !== startRevision || get().hasUnsyncedChanges)) {
          return false;
        }
        pendingSchemaCacheRefresh = false;

        let nextEmbeddings = get().embeddingIndex;
        let nextEmbFileId = get().embeddingsFileId;
        if (!get().hasUnsyncedEmbeddings) {
          try {
            const embMeta = await adapter.findEmbeddingsFile();
            if (embMeta) {
              const embLoaded = await adapter.loadEmbeddings(embMeta.fileId);
              nextEmbeddings = embLoaded.index;
              nextEmbFileId = embMeta.fileId;
              await saveCachedEmbeddings(nextEmbeddings);
            }
          } catch {
            // ignore embedding pull failure
          }
        }

        set({
          db: loaded.data,
          embeddingIndex: nextEmbeddings,
          fileId: targetFileId,
          embeddingsFileId: nextEmbFileId,
          lastSyncedModifiedTime: loaded.modifiedTime,
          hasUnsyncedChanges: false,
          syncStatus: 'synced',
          syncError: null,
          conflictInfo: null,
        });
        lastRemoteSyncCheckAt = Date.now();
        syncNativeAuthStateIfNeeded();
        await persistLocalSnapshot();
        if (!options.silent) {
          get().showToast('최신 관극 데이터를 동기화했습니다.', 'ok');
        }
        return true;
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          set({ syncStatus: 'auth_required', syncError: err.message });
          if (!options.silent) {
            get().showToast(err.message, 'warn');
          }
          return false;
        }
        if (err instanceof FileNotFoundError) {
          set({ fileId: null, syncStatus: 'error', syncError: err.message });
          if (!options.silent) {
            get().showToast('원격 theater_db.json 파일을 찾지 못했습니다. 다시 시도해 주세요.', 'danger');
          }
          return false;
        }
        const rawMessage = err instanceof Error ? err.message : '동기화 조회 중 오류가 발생했습니다.';
        const isSchemaMismatch =
          err instanceof Error &&
          (err.name === 'ZodError' || rawMessage.includes('invalid_') || rawMessage.includes('관람일은'));
        if (
          isSchemaMismatch &&
          typeof navigator !== 'undefined' &&
          'serviceWorker' in navigator
        ) {
          void navigator.serviceWorker
            .getRegistration()
            .then((reg) => reg?.update())
            .catch(() => undefined);
        }
        const message = isSchemaMismatch
          ? '원격 DB 형식이 현재 앱 버전과 맞지 않습니다. 웹은 강력 새로고침(Ctrl+Shift+R) 또는 탭 재접속, iOS는 최신 IPA 업데이트 후 다시 시도해 주세요.'
          : rawMessage;
        set({ syncStatus: 'error', syncError: message });
        if (!options.silent) {
          get().showToast(`동기화 실패: ${message}`, 'danger');
        }
        return false;
      }
    },

    flushPendingChanges: async (options = {}) => {
      const initialState = get();
      if (!initialState.db) return false;
      if (initialState.storageMode === 'google_drive' && !isNativeAuth() && !isTokenValid()) {
        set({
          syncStatus: 'auth_required',
          syncError: '구글 인증이 만료되어 로컬에 임시 저장되었습니다. 재인증 후 자동 반영됩니다.',
        });
        return false;
      }
      if (
        initialState.storageMode === 'google_drive' &&
        typeof navigator !== 'undefined' &&
        navigator.onLine === false
      ) {
        set({ syncStatus: 'offline_dirty' });
        return false;
      }

      const adapter = getAdapter(initialState.storageMode);
      set({ syncStatus: 'syncing', syncError: null });

      let capturedRevision = mutationRevision;

      try {
        const result = await syncEngine.saveWithPolicy(adapter, () => {
          const latest = get();
          if (!latest.db) return null;
          capturedRevision = mutationRevision;
          return {
            fileId: latest.fileId,
            data: latest.db,
            expectedModifiedTime: latest.lastSyncedModifiedTime,
            forceOverwrite: options.forceOverwrite,
            onSaved: (saved) => {
              if (get().storageMode !== 'google_drive' || !get().db) return;
              set({ fileId: saved.fileId, lastSyncedModifiedTime: saved.modifiedTime });
            },
          };
        });

        const hasNewerMutation = mutationRevision !== capturedRevision;
        set((s) => ({
          db: hasNewerMutation ? s.db : result.savedData,
          fileId: result.fileId,
          lastSyncedModifiedTime: result.modifiedTime,
          hasUnsyncedChanges: hasNewerMutation,
          syncStatus: hasNewerMutation ? 'offline_dirty' : 'synced',
          syncError: null,
          conflictInfo: null,
        }));
        lastRemoteSyncCheckAt = Date.now();
        syncNativeAuthStateIfNeeded();
        await persistLocalSnapshot();

        if (hasNewerMutation) {
          return get().flushPendingChanges();
        }
        return true;
      } catch (err) {
        if (err instanceof ConflictError) {
          set({
            syncStatus: 'conflict',
            syncError: err.message,
            conflictInfo: {
              fileId: err.fileId,
              expectedModifiedTime: err.expectedModifiedTime,
              remoteModifiedTime: err.remoteModifiedTime,
            },
          });
          return false;
        }
        if (err instanceof AuthRequiredError) {
          set({ syncStatus: 'auth_required', syncError: err.message });
          return false;
        }
        if (err instanceof FileNotFoundError) {
          set({
            fileId: null,
            lastSyncedModifiedTime: null,
            syncStatus: 'offline_dirty',
            syncError: err.message,
          });
          return false;
        }
        const message = err instanceof Error ? err.message : '클라우드 저장에 실패했습니다.';
        set({ syncStatus: 'offline_dirty', syncError: message });
        return false;
      }
    },

    syncOnForegroundResume: async (options = {}) => {
      const state = get();
      if (state.storageMode !== 'google_drive' || !state.db) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (state.hasUnsyncedChanges) {
        await get().flushPendingChanges();
        if (get().hasUnsyncedEmbeddings) {
          await pushEmbeddingsIfPossible();
        }
        return;
      }
      const now = Date.now();
      const bypassThrottle = Boolean(options.force) || (isNativeAuth() && !state.googleConnected);
      if (!bypassThrottle && now - lastRemoteSyncCheckAt < RESUME_SYNC_THROTTLE_MS) return;
      await get().pullFromRemote({ silent: true });
      if (get().hasUnsyncedEmbeddings) {
        await pushEmbeddingsIfPossible();
      }
    },

    addReview: async (input) => {
      const currentDb = get().db ?? createEmptyTheaterDatabase();
      const nowIso = new Date().toISOString();
      const review = parseTheaterReview({
        ...input,
        id: generateUuid(),
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: [review, ...currentDb.reviews],
      };

      await commitDbMutation(nextDb);
      maybeEmbedSingleReviewInBackground(review.id);
      return review;
    },

    updateReview: async (reviewId, input) => {
      const currentDb = get().db;
      if (!currentDb) {
        throw new Error('데이터베이스가 초기화되지 않았습니다.');
      }
      const existing = currentDb.reviews.find((r) => r.id === reviewId);
      if (!existing) {
        throw new Error('수정 대상 관극 후기를 찾을 수 없습니다.');
      }

      const nowIso = new Date().toISOString();
      const updated = parseTheaterReview({
        ...existing,
        ...input,
        id: existing.id,
        sourceMeta: existing.sourceMeta,
        createdAt: existing.createdAt,
        updatedAt: nowIso,
      });

      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: currentDb.reviews.map((r) => (r.id === reviewId ? updated : r)),
      };

      await commitDbMutation(nextDb);
      maybeEmbedSingleReviewInBackground(updated.id);
      return updated;
    },

    deleteReview: async (reviewId) => {
      const currentDb = get().db;
      if (!currentDb) return;
      const target = currentDb.reviews.find((r) => r.id === reviewId);
      if (!target) return;

      const nowIso = new Date().toISOString();
      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: currentDb.reviews.filter((r) => r.id !== reviewId),
      };

      // 임베딩 레코드도 함께 정리
      const curIndex = get().embeddingIndex;
      if (curIndex.records[reviewId]) {
        const nextRecords = { ...curIndex.records };
        delete nextRecords[reviewId];
        const nextIndex: TheaterEmbeddingIndex = {
          ...curIndex,
          records: nextRecords,
        };
        set({ embeddingIndex: nextIndex, hasUnsyncedEmbeddings: true });
        await saveCachedEmbeddings(nextIndex);
      }

      await commitDbMutation(nextDb);

      // 첨부 사진(일반 사진 + 티켓 사진) 캐시·Drive 정리 (Drive 삭제는 실패해도 후기 삭제 롤백하지 않음)
      const targetPhotos = getAllReviewPhotoFileIds(target);
      if (targetPhotos.length > 0) {
        const stillReferenced = new Set<string>();
        for (const r of nextDb.reviews) {
          for (const fid of getAllReviewPhotoFileIds(r)) stillReferenced.add(fid);
        }
        for (const d of nextDb.drafts ?? []) {
          for (const fid of getAllReviewPhotoFileIds(d)) stillReferenced.add(fid);
        }

        const adapter = getAdapter(get().storageMode);
        for (const fid of targetPhotos) {
          if (fid.startsWith('bundle:') || stillReferenced.has(fid)) continue;
          await evictPhotoFromCache(fid);
          void adapter.deletePhoto(fid).catch(() => undefined);
        }
      }

      void pushEmbeddingsIfPossible();
    },

    saveDraft: async (input, draftId) => {
      const currentDb = get().db ?? createEmptyTheaterDatabase();
      const existingDrafts = currentDb.drafts ?? [];
      const existing = draftId ? existingDrafts.find((d) => d.id === draftId) : undefined;
      const nowIso = new Date().toISOString();

      const savedDraft = parseTheaterDraft({
        ...input,
        id: existing ? existing.id : generateUuid(),
        createdAt: existing ? existing.createdAt : nowIso,
        updatedAt: nowIso,
      });

      const nextDrafts = [
        savedDraft,
        ...existingDrafts.filter((d) => d.id !== savedDraft.id),
      ];

      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        drafts: nextDrafts,
      };

      await commitDbMutation(nextDb);
      return savedDraft;
    },

    deleteDraft: async (draftId, options = {}) => {
      const currentDb = get().db;
      if (!currentDb) return;
      const existingDrafts = currentDb.drafts ?? [];
      const target = existingDrafts.find((d) => d.id === draftId);
      if (!target) return;

      const nowIso = new Date().toISOString();
      const nextDrafts = existingDrafts.filter((d) => d.id !== draftId);
      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        drafts: nextDrafts,
      };

      await commitDbMutation(nextDb);

      const targetDraftPhotos = getAllReviewPhotoFileIds(target);
      if (!options.keepPhotos && targetDraftPhotos.length > 0) {
        const stillReferenced = new Set<string>();
        for (const r of nextDb.reviews) {
          for (const fid of getAllReviewPhotoFileIds(r)) stillReferenced.add(fid);
        }
        for (const d of nextDrafts) {
          for (const fid of getAllReviewPhotoFileIds(d)) stillReferenced.add(fid);
        }

        const adapter = getAdapter(get().storageMode);
        for (const fid of targetDraftPhotos) {
          if (fid.startsWith('bundle:') || stillReferenced.has(fid)) continue;
          await evictPhotoFromCache(fid);
          void adapter.deletePhoto(fid).catch(() => undefined);
        }
      }
    },

    publishDraftAsReview: async (draftId, input) => {
      const currentDb = get().db ?? createEmptyTheaterDatabase();
      const nowIso = new Date().toISOString();
      const review = parseTheaterReview({
        ...input,
        id: generateUuid(),
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const nextDrafts = (currentDb.drafts ?? []).filter((d) => d.id !== draftId);
      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: [review, ...currentDb.reviews],
        drafts: nextDrafts,
      };

      await commitDbMutation(nextDb);
      maybeEmbedSingleReviewInBackground(review.id);
      return review;
    },

    mergeTicketIntoReview: async (reviewId, ticketPatch, metaPatch) => {
      const currentDb = get().db;
      if (!currentDb) {
        throw new Error('데이터베이스가 초기화되지 않았습니다.');
      }
      const existing = currentDb.reviews.find((r) => r.id === reviewId);
      if (!existing) {
        throw new Error('티켓을 연결할 관극 기록을 찾을 수 없습니다.');
      }

      const nowIso = new Date().toISOString();
      const mergedTicket = mergeTicketRecords(existing.ticket, ticketPatch);
      const updated = parseTheaterReview({
        ...existing,
        showTime: existing.showTime.trim() || metaPatch?.showTime?.trim() || existing.showTime,
        runtimeMin: existing.runtimeMin ?? metaPatch?.runtimeMin ?? null,
        venue: existing.venue.trim() || metaPatch?.venue?.trim() || existing.venue,
        ticket: mergedTicket,
        updatedAt: nowIso,
      });

      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: currentDb.reviews.map((r) => (r.id === reviewId ? updated : r)),
      };

      await commitDbMutation(nextDb);
      return updated;
    },

    updateReviewSeatNote: async (reviewId, seatNote) => {
      const currentDb = get().db;
      if (!currentDb) {
        throw new Error('데이터베이스가 초기화되지 않았습니다.');
      }
      const existing = currentDb.reviews.find((r) => r.id === reviewId);
      if (!existing) {
        throw new Error('시야 메모를 저장할 관극 기록을 찾을 수 없습니다.');
      }

      const nowIso = new Date().toISOString();
      const trimmedNote = seatNote.trim();
      const nextTicket = normalizeTicketRecord({
        ...(existing.ticket ?? {}),
        seatNote: trimmedNote || undefined,
      });

      const updated = parseTheaterReview({
        ...existing,
        ticket: nextTicket,
        updatedAt: nowIso,
      });

      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: currentDb.reviews.map((r) => (r.id === reviewId ? updated : r)),
      };

      await commitDbMutation(nextDb);
      return updated;
    },

    confirmUncertainReviewDate: async (reviewId, watchedDate, options) => {
      const currentDb = get().db;
      if (!currentDb) {
        throw new Error('데이터베이스가 초기화되지 않았습니다.');
      }
      const existing = currentDb.reviews.find((r) => r.id === reviewId);
      if (!existing) {
        throw new Error('날짜를 확정할 관극 기록을 찾을 수 없습니다.');
      }

      const nowIso = new Date().toISOString();
      const updated = parseTheaterReview({
        ...existing,
        watchedDate: watchedDate.trim(),
        dateUncertain: undefined,
        showTime:
          options?.showTime !== undefined ? options.showTime.trim() : existing.showTime,
        dateHint:
          options?.dateHint !== undefined
            ? options.dateHint.trim() || undefined
            : existing.dateHint,
        updatedAt: nowIso,
      });

      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: currentDb.reviews.map((r) => (r.id === reviewId ? updated : r)),
      };

      await commitDbMutation(nextDb);
      maybeEmbedSingleReviewInBackground(updated.id);
      return updated;
    },

    renameVenuesBulk: async (mappings) => {
      const currentDb = get().db;
      if (!currentDb) return { updatedCount: 0 };

      const normalizedMap = new Map<string, string>();
      for (const [oldRaw, nextVal] of Object.entries(mappings)) {
        const trimmedOld = oldRaw.trim();
        const trimmedNew = nextVal.trim();
        if (trimmedOld && trimmedNew && trimmedOld !== trimmedNew) {
          normalizedMap.set(trimmedOld, trimmedNew);
        }
      }
      if (normalizedMap.size === 0) {
        return { updatedCount: 0 };
      }

      const nowIso = new Date().toISOString();
      let updatedCount = 0;
      const nextReviews = currentDb.reviews.map((review) => {
        const replacement = normalizedMap.get(review.venue.trim());
        if (!replacement || replacement === review.venue) {
          return review;
        }
        updatedCount += 1;
        return parseTheaterReview({
          ...review,
          venue: replacement,
          updatedAt: nowIso,
        });
      });

      if (updatedCount === 0) {
        return { updatedCount: 0 };
      }

      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: nextReviews,
      };
      await commitDbMutation(nextDb);
      return { updatedCount };
    },

    importDatabase: async (raw, mode) => {
      const imported = parseTheaterDatabase(raw);
      const currentDb = get().db ?? createEmptyTheaterDatabase();
      const nowIso = new Date().toISOString();

      let nextReviews: TheaterReview[];
      let nextDrafts: TheaterDraft[] | undefined;
      let addedCount: number;
      let patchedCount = 0;

      if (mode === 'replace') {
        nextReviews = imported.reviews;
        nextDrafts = imported.drafts;
        addedCount = imported.reviews.length;
      } else {
        const mergedExisting = [...currentDb.reviews];
        const newOnly: TheaterReview[] = [];
        const patchedReviewIds = new Set<string>();

        for (const incoming of imported.reviews) {
          const matchIdx = findMatchingExistingReviewIndex(mergedExisting, incoming);
          if (matchIdx >= 0) {
            const existing = mergedExisting[matchIdx];
            if (hasTicketData(incoming.ticket)) {
              const mergedTicket = mergeTicketRecords(existing.ticket, incoming.ticket);
              const nextShowTime =
                !existing.showTime.trim() && incoming.showTime.trim()
                  ? incoming.showTime.trim()
                  : existing.showTime;
              const nextRuntimeMin =
                existing.runtimeMin == null && incoming.runtimeMin != null
                  ? incoming.runtimeMin
                  : existing.runtimeMin;

              const ticketChanged =
                JSON.stringify(mergedTicket ?? null) !== JSON.stringify(existing.ticket ?? null);
              const metaChanged =
                nextShowTime !== existing.showTime || nextRuntimeMin !== existing.runtimeMin;

              if (ticketChanged || metaChanged) {
                mergedExisting[matchIdx] = parseTheaterReview({
                  ...existing,
                  showTime: nextShowTime,
                  runtimeMin: nextRuntimeMin,
                  ticket: mergedTicket,
                  updatedAt: nowIso,
                });
                if (!patchedReviewIds.has(existing.id)) {
                  patchedReviewIds.add(existing.id);
                  patchedCount += 1;
                }
              }
            }
            continue;
          }

          // 동일 Import 파일 내부 중복도 안전하게 병합/제외
          const newMatchIdx = findMatchingExistingReviewIndex(newOnly, incoming);
          if (newMatchIdx >= 0) {
            const prevNew = newOnly[newMatchIdx];
            if (hasTicketData(incoming.ticket)) {
              newOnly[newMatchIdx] = parseTheaterReview({
                ...prevNew,
                ticket: mergeTicketRecords(prevNew.ticket, incoming.ticket),
                updatedAt: nowIso,
              });
            }
            continue;
          }

          newOnly.push(incoming);
        }

        nextReviews = [...newOnly, ...mergedExisting];
        addedCount = newOnly.length;

        const curDrafts = currentDb.drafts ?? [];
        const existingDraftIds = new Set(curDrafts.map((d) => d.id));
        const importedNewDrafts = (imported.drafts ?? []).filter(
          (d) => !existingDraftIds.has(d.id),
        );
        if (curDrafts.length > 0 || importedNewDrafts.length > 0) {
          nextDrafts = [...importedNewDrafts, ...curDrafts];
        }
      }

      const nextDb: TheaterDatabase = {
        metadata: {
          ...currentDb.metadata,
          embeddingWorkerUrl:
            currentDb.metadata.embeddingWorkerUrl ?? imported.metadata.embeddingWorkerUrl ?? null,
          lastModifiedAt: nowIso,
        },
        reviews: nextReviews,
        ...(nextDrafts ? { drafts: nextDrafts } : {}),
      };

      await commitDbMutation(nextDb);
      return {
        addedCount,
        ...(patchedCount > 0 ? { patchedCount } : {}),
        totalCount: nextReviews.length,
      };
    },

    exportDatabaseJson: () => {
      const db = get().db ?? createEmptyTheaterDatabase();
      return JSON.stringify(db, null, 2);
    },

    setEmbeddingWorkerUrl: async (url) => {
      const currentDb = get().db;
      if (!currentDb) return;
      const cleaned = url?.trim() ? url.trim() : null;
      if (cleaned) {
        setDefaultWorkerDisabled(false);
      } else if (getDefaultWorkerUrlFromEnv()) {
        setDefaultWorkerDisabled(true);
      }
      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          embeddingWorkerUrl: cleaned,
          lastModifiedAt: new Date().toISOString(),
        },
      };
      await commitDbMutation(nextDb);
    },

    setCustomSkillPrompt: async (prompt) => {
      const currentDb = get().db;
      if (!currentDb) return;
      const cleaned = prompt?.trim() ? prompt.trim().slice(0, 8000) : null;
      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          customSkillPrompt: cleaned,
          lastModifiedAt: new Date().toISOString(),
        },
      };
      await commitDbMutation(nextDb);
    },

    syncAllEmbeddings: async () => {
      const state = get();
      if (!state.db) {
        return { generatedCount: 0, skippedCount: 0, prunedCount: 0 };
      }
      const workerUrl = getEffectiveWorkerUrl();
      if (!workerUrl) {
        throw new Error('Cloudflare Workers AI 프록시 URL이 설정되지 않았습니다.');
      }

      set({
        embeddingProgress: { running: true, completed: 0, total: state.db.reviews.length },
      });

      try {
        const result = await syncReviewEmbeddings(
          state.db.reviews,
          state.embeddingIndex,
          workerUrl,
          {
            onProgress: (progress) => {
              set({
                embeddingProgress: {
                  running: true,
                  completed: progress.completed,
                  total: progress.total,
                },
              });
            },
          },
        );

        set({
          embeddingIndex: result.index,
          hasUnsyncedEmbeddings: result.generatedCount > 0 || result.prunedCount > 0,
        });
        await saveCachedEmbeddings(result.index);
        await persistLocalSnapshot();
        await pushEmbeddingsIfPossible();

        return {
          generatedCount: result.generatedCount,
          skippedCount: result.skippedCount,
          prunedCount: result.prunedCount,
        };
      } finally {
        set({ embeddingProgress: { running: false, completed: 0, total: 0 } });
      }
    },

    getEmbeddingStats: async () => {
      const state = get();
      const reviews = state.db?.reviews ?? [];
      return computeEmbeddingSyncStatus(reviews, state.embeddingIndex);
    },

    listBackups: async () => {
      const adapter = getAdapter(get().storageMode);
      try {
        return await adapter.listBackups();
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          set({ syncStatus: 'auth_required', syncError: err.message });
        }
        throw err;
      }
    },

    createManualBackup: async () => {
      const state = get();
      if (!state.db) {
        throw new Error('백업할 관극 데이터가 없습니다.');
      }
      const adapter = getAdapter(state.storageMode);
      const fileName = `theater_db_manual_${formatBackupDateTimeStamp(new Date())}.json`;
      try {
        const snapshot = await syncEngine.enqueue(() => adapter.createBackup(state.db!, fileName));
        get().showToast(`수동 백업(${snapshot.name})을 저장했습니다.`, 'ok');
        return snapshot;
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          set({ syncStatus: 'auth_required', syncError: err.message });
        }
        throw err;
      }
    },

    restoreBackup: async (backupFileId) => {
      const state = get();
      const adapter = getAdapter(state.storageMode);
      try {
        const result = await syncEngine.restoreBackupSafely(adapter, {
          currentData: state.db,
          backupFileId,
          fileId: state.fileId,
          expectedModifiedTime: state.lastSyncedModifiedTime,
        });
        mutationRevision += 1;
        set({
          db: result.savedData,
          fileId: result.fileId,
          lastSyncedModifiedTime: result.modifiedTime,
          hasUnsyncedChanges: false,
          syncStatus: 'synced',
          syncError: null,
          conflictInfo: null,
        });
        lastRemoteSyncCheckAt = Date.now();
        syncNativeAuthStateIfNeeded();
        await persistLocalSnapshot();
        get().showToast('백업 스냅샷을 안전하게 복원했습니다. (이전 데이터는 pre_restore 백업에 보존)', 'ok');
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          set({ syncStatus: 'auth_required', syncError: err.message });
        }
        throw err;
      }
    },

    uploadReviewPhoto: async (file, originalName) => {
      const processed = await compressReviewPhoto(file);
      const safeBase = (originalName ?? 'theater_photo')
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 40);
      const fileName = `${safeBase || 'photo'}_${Date.now()}.${processed.extension}`;
      const adapter = getAdapter(get().storageMode);
      try {
        const { fileId } = await adapter.uploadPhoto(processed.blob, fileName);
        await registerUploadedPhotoBlob(fileId, processed.blob);
        return fileId;
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          set({ syncStatus: 'auth_required', syncError: err.message });
        }
        throw err;
      }
    },

    attachPhotosToReview: async (reviewId, files) => {
      const initialDb = get().db;
      if (!initialDb) {
        throw new Error('데이터베이스가 초기화되지 않았습니다.');
      }
      const targetBefore = initialDb.reviews.find((r) => r.id === reviewId);
      if (!targetBefore) {
        throw new Error('사진을 추가할 관극 후기를 찾을 수 없습니다.');
      }
      if (files.length === 0) {
        return { addedCount: 0, failedCount: 0, updatedReview: targetBefore };
      }

      const uploadedIds: string[] = [];
      let failedCount = 0;
      let lastError: unknown = null;

      for (const file of files) {
        try {
          const fid = await get().uploadReviewPhoto(file, file.name);
          uploadedIds.push(fid);
        } catch (err) {
          failedCount += 1;
          lastError = err;
          if (err instanceof AuthRequiredError) {
            set({ syncStatus: 'auth_required', syncError: err.message });
            break;
          }
        }
      }

      if (uploadedIds.length === 0) {
        throw lastError instanceof Error
          ? lastError
          : new Error('사진 업로드 중 오류가 발생했습니다.');
      }

      const latestDb = get().db;
      if (!latestDb) {
        throw new Error('데이터베이스가 초기화되지 않았습니다.');
      }
      const existing = latestDb.reviews.find((r) => r.id === reviewId);
      if (!existing) {
        throw new Error('사진을 추가할 관극 후기를 찾을 수 없습니다.');
      }

      const nowIso = new Date().toISOString();
      const mergedPhotoIds = [...(existing.photoFileIds ?? []), ...uploadedIds];
      const updated = parseTheaterReview({
        ...existing,
        photoFileIds: mergedPhotoIds,
        updatedAt: nowIso,
      });

      const nextDb: TheaterDatabase = {
        ...latestDb,
        metadata: {
          ...latestDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: latestDb.reviews.map((r) => (r.id === reviewId ? updated : r)),
      };

      await commitDbMutation(nextDb);
      return {
        addedCount: uploadedIds.length,
        failedCount,
        updatedReview: updated,
      };
    },

    attachTicketPhotosToReview: async (reviewId, files) => {
      const initialDb = get().db;
      if (!initialDb) {
        throw new Error('데이터베이스가 초기화되지 않았습니다.');
      }
      const targetBefore = initialDb.reviews.find((r) => r.id === reviewId);
      if (!targetBefore) {
        throw new Error('티켓 사진을 추가할 관극 기록을 찾을 수 없습니다.');
      }
      const existingTicketPhotos = targetBefore.ticket?.photoFileIds ?? [];
      const remainingSlots = Math.max(0, MAX_TICKET_PHOTOS - existingTicketPhotos.length);
      if (files.length === 0 || remainingSlots === 0) {
        if (remainingSlots === 0 && files.length > 0) {
          throw new Error(`티켓 사진은 최대 ${MAX_TICKET_PHOTOS}장까지 첨부할 수 있습니다.`);
        }
        return { addedCount: 0, failedCount: 0, updatedReview: targetBefore };
      }

      const filesToUpload = files.slice(0, remainingSlots);
      const uploadedIds: string[] = [];
      let failedCount = 0;
      let lastError: unknown = null;

      for (const file of filesToUpload) {
        try {
          const fid = await get().uploadReviewPhoto(file, `ticket_${file.name}`);
          uploadedIds.push(fid);
        } catch (err) {
          failedCount += 1;
          lastError = err;
          if (err instanceof AuthRequiredError) {
            set({ syncStatus: 'auth_required', syncError: err.message });
            break;
          }
        }
      }

      if (uploadedIds.length === 0) {
        throw lastError instanceof Error
          ? lastError
          : new Error('티켓 사진 업로드 중 오류가 발생했습니다.');
      }

      const latestDb = get().db;
      if (!latestDb) {
        throw new Error('데이터베이스가 초기화되지 않았습니다.');
      }
      const existing = latestDb.reviews.find((r) => r.id === reviewId);
      if (!existing) {
        throw new Error('티켓 사진을 추가할 관극 기록을 찾을 수 없습니다.');
      }

      const nowIso = new Date().toISOString();
      const mergedTicket = normalizeTicketRecord({
        ...(existing.ticket ?? {}),
        photoFileIds: [...(existing.ticket?.photoFileIds ?? []), ...uploadedIds],
      });
      const updated = parseTheaterReview({
        ...existing,
        ticket: mergedTicket,
        updatedAt: nowIso,
      });

      const nextDb: TheaterDatabase = {
        ...latestDb,
        metadata: {
          ...latestDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: latestDb.reviews.map((r) => (r.id === reviewId ? updated : r)),
      };

      await commitDbMutation(nextDb);
      return {
        addedCount: uploadedIds.length,
        failedCount,
        updatedReview: updated,
      };
    },

    reorderReviewPhotos: async (reviewId, orderedPhotoFileIds) => {
      const currentDb = get().db;
      if (!currentDb) {
        throw new Error('데이터베이스가 초기화되지 않았습니다.');
      }
      const existing = currentDb.reviews.find((r) => r.id === reviewId);
      if (!existing) {
        throw new Error('사진 순서를 변경할 관극 후기를 찾을 수 없습니다.');
      }

      const currentIds = existing.photoFileIds ?? [];
      if (currentIds.length !== orderedPhotoFileIds.length) {
        throw new Error('사진 목록 개수가 일치하지 않습니다.');
      }
      const currentSet = new Set(currentIds);
      const nextSet = new Set(orderedPhotoFileIds);
      if (
        nextSet.size !== currentSet.size ||
        orderedPhotoFileIds.some((id) => !currentSet.has(id))
      ) {
        throw new Error('사진 목록이 변경되어 순서를 저장할 수 없습니다.');
      }

      const unchanged = currentIds.every((id, idx) => id === orderedPhotoFileIds[idx]);
      if (unchanged) {
        return existing;
      }

      const nowIso = new Date().toISOString();
      const updated = parseTheaterReview({
        ...existing,
        photoFileIds: [...orderedPhotoFileIds],
        updatedAt: nowIso,
      });

      const nextDb: TheaterDatabase = {
        ...currentDb,
        metadata: {
          ...currentDb.metadata,
          lastModifiedAt: nowIso,
        },
        reviews: currentDb.reviews.map((r) => (r.id === reviewId ? updated : r)),
      };

      await commitDbMutation(nextDb);
      return updated;
    },

    deleteReviewPhoto: async (fileId) => {
      if (!fileId || fileId.startsWith('bundle:')) return;
      const adapter = getAdapter(get().storageMode);
      await evictPhotoFromCache(fileId);
      try {
        await adapter.deletePhoto(fileId);
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          set({ syncStatus: 'auth_required', syncError: err.message });
        }
        throw err;
      }
    },

    uploadPhotoBundle: async (files) => {
      const state = get();
      if (!state.db) {
        throw new Error('먼저 theater_db.json을 가져온 뒤 사진 번들을 업로드해 주세요.');
      }

      const fileMap = new Map<string, File>();
      for (const f of files) {
        fileMap.set(f.name, f);
        if (f.webkitRelativePath) {
          const base = f.webkitRelativePath.split('/').pop();
          if (base) fileMap.set(base, f);
        }
      }

      // 일반 사진(photoFileIds) + 티켓 사진(ticket.photoFileIds)의 bundle:<filename> 마커를 모두 수집
      const neededFilenames = new Set<string>();
      for (const review of state.db.reviews) {
        for (const fid of getAllReviewPhotoFileIds(review)) {
          if (fid.startsWith('bundle:')) {
            neededFilenames.add(fid.slice('bundle:'.length));
          }
        }
      }

      const toUpload: Array<{ markerName: string; file: File }> = [];
      const missingFiles: string[] = [];
      for (const name of neededFilenames) {
        const found = fileMap.get(name);
        if (found) {
          toUpload.push({ markerName: name, file: found });
        } else {
          missingFiles.push(name);
        }
      }

      set({
        photoBundleProgress: { running: true, completed: 0, total: toUpload.length },
      });

      const pendingCommitMap = new Map<string, string>();
      const linkedReviewIds = new Set<string>();
      const failedFiles: string[] = [];
      let totalUploadedCount = 0;
      let lastUploadError: unknown = null;
      let authAborted = false;
      const adapter = getAdapter(state.storageMode);

      const flushPendingUploadsToDb = async () => {
        if (pendingCommitMap.size === 0) return;
        const batchMap = new Map(pendingCommitMap);
        pendingCommitMap.clear();

        const latestDb = get().db;
        if (!latestDb) return;
        const nowIso = new Date().toISOString();
        let anyReviewChanged = false;

        const updatedReviews = latestDb.reviews.map((review) => {
          const hasReviewBundle = review.photoFileIds?.some((fid) => fid.startsWith('bundle:'));
          const hasTicketBundle = review.ticket?.photoFileIds?.some((fid) =>
            fid.startsWith('bundle:'),
          );
          if (!hasReviewBundle && !hasTicketBundle) {
            return review;
          }

          let changed = false;
          const nextReviewPhotoIds = review.photoFileIds?.map((fid) => {
            if (!fid.startsWith('bundle:')) return fid;
            const mapped = batchMap.get(fid.slice('bundle:'.length));
            if (mapped) {
              changed = true;
              return mapped;
            }
            return fid;
          });

          let nextTicket = review.ticket;
          if (review.ticket?.photoFileIds) {
            const nextTicketPhotoIds = review.ticket.photoFileIds.map((fid) => {
              if (!fid.startsWith('bundle:')) return fid;
              const mapped = batchMap.get(fid.slice('bundle:'.length));
              if (mapped) {
                changed = true;
                return mapped;
              }
              return fid;
            });
            nextTicket = {
              ...review.ticket,
              photoFileIds: nextTicketPhotoIds,
            };
          }

          if (changed) {
            anyReviewChanged = true;
            linkedReviewIds.add(review.id);
            return {
              ...review,
              ...(nextReviewPhotoIds ? { photoFileIds: nextReviewPhotoIds } : {}),
              ...(nextTicket ? { ticket: nextTicket } : {}),
              updatedAt: nowIso,
            };
          }
          return review;
        });

        if (anyReviewChanged) {
          await commitDbMutation({
            ...latestDb,
            metadata: { ...latestDb.metadata, lastModifiedAt: nowIso },
            reviews: updatedReviews,
          });
        }
      };

      try {
        const CONCURRENCY = 4;
        let completed = 0;

        for (let i = 0; i < toUpload.length; i += CONCURRENCY) {
          if (authAborted) break;
          const chunk = toUpload.slice(i, i + CONCURRENCY);
          await Promise.all(
            chunk.map(async ({ markerName, file }) => {
              try {
                let uploadBlob: Blob = file;
                if (
                  typeof document !== 'undefined' &&
                  (file.type !== 'image/webp' || file.size > BUNDLE_COMPRESS_SIZE_THRESHOLD_BYTES)
                ) {
                  try {
                    const processed = await compressReviewPhoto(file);
                    uploadBlob = processed.blob;
                  } catch {
                    // 테스트 환경(jsdom) 등 캔버스 미지원 시 원본 파일로 폴백
                    uploadBlob = file;
                  }
                }
                const { fileId } = await adapter.uploadPhoto(uploadBlob, markerName);
                await cacheUploadedPhotoBlobOnly(fileId, uploadBlob);
                pendingCommitMap.set(markerName, fileId);
                totalUploadedCount += 1;
              } catch (err) {
                failedFiles.push(markerName);
                lastUploadError = err;
                if (err instanceof AuthRequiredError) {
                  authAborted = true;
                  set({ syncStatus: 'auth_required', syncError: err.message });
                }
              } finally {
                completed += 1;
                set({
                  photoBundleProgress: { running: true, completed, total: toUpload.length },
                });
              }
            }),
          );

          // 수백 장 일괄 업로드 중 중단/토큰 만료 대비: 24장 단위로 중간 체크포인트 커밋
          if (!authAborted && pendingCommitMap.size >= BUNDLE_CHECKPOINT_INTERVAL) {
            await flushPendingUploadsToDb();
          }
        }

        if (totalUploadedCount === 0) {
          if (failedFiles.length > 0 && lastUploadError) {
            throw lastUploadError;
          }
          return { uploadedCount: 0, linkedReviewCount: 0, missingFiles, failedFiles };
        }

        if (pendingCommitMap.size > 0) {
          await flushPendingUploadsToDb();
        }

        return {
          uploadedCount: totalUploadedCount,
          linkedReviewCount: linkedReviewIds.size,
          missingFiles,
          failedFiles,
        };
      } finally {
        set({ photoBundleProgress: { running: false, completed: 0, total: 0 } });
      }
    },

    setTheme: (theme) => {
      applyThemeToDom(theme);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
      } catch {
        // ignore
      }
      set({ theme });
    },

    toggleTheme: () => {
      const next: ThemeMode = get().theme === 'dark' ? 'light' : 'dark';
      get().setTheme(next);
    },

    toggleMaskPersonalCode: () => {
      const next = !get().maskPersonalCode;
      try {
        localStorage.setItem(MASK_CODE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      set({ maskPersonalCode: next });
    },

    showToast: (message, tone = 'info') => {
      toastSeq += 1;
      set({ toast: { id: toastSeq, message, tone } });
    },

    clearToast: () => set({ toast: null }),

    setSearchFilter: (patch) =>
      set((s) => ({
        searchFilter: { ...s.searchFilter, ...patch },
      })),

    resetSearchFilter: () =>
      set({
        searchFilter: { ...DEFAULT_SEARCH_FILTER },
      }),
  };
});
