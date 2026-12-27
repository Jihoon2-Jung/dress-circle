import { useEffect, useState } from 'react';
import { isNativeAuth, isTokenValid } from '@/services/auth/googleAuth';
import { sharedGoogleDriveAdapter } from '@/services/storage/googleDriveAdapter';
import {
  clearAllCachedPhotos,
  deleteCachedPhoto,
  getCachedPhoto,
  putCachedPhoto,
} from '@/services/storage/localCache';
import { AuthRequiredError, type StorageMode } from '@/services/storage/types';
import { useTheaterStore } from '@/store/useTheaterStore';

export type PhotoLoadStatus =
  | 'idle'
  | 'loading'
  | 'loaded'
  | 'pending_bundle'
  | 'auth_required'
  | 'unavailable';

export interface PhotoLoadState {
  url: string | null;
  status: PhotoLoadStatus;
}

const memoryObjectUrls = new Map<string, string>();
const inFlightLoads = new Map<string, Promise<PhotoLoadState>>();

let cacheEpoch = 0;
const fileVersions = new Map<string, number>();

const MAX_CONCURRENT_DRIVE_DOWNLOADS = 5;
let activeDriveDownloads = 0;
const driveDownloadQueue: Array<() => void> = [];

function runWithDownloadSlot<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeDriveDownloads += 1;
      fn()
        .then(resolve, reject)
        .finally(() => {
          activeDriveDownloads -= 1;
          const next = driveDownloadQueue.shift();
          if (next) next();
        });
    };
    if (activeDriveDownloads < MAX_CONCURRENT_DRIVE_DOWNLOADS) {
      start();
    } else {
      driveDownloadQueue.push(start);
    }
  });
}

function getImmediatePhotoUrl(fileId: string | null | undefined): string | null {
  if (!fileId || fileId.startsWith('bundle:')) return null;
  if (fileId.startsWith('http://') || fileId.startsWith('https://') || fileId.startsWith('data:')) {
    return fileId;
  }
  return memoryObjectUrls.get(fileId) ?? null;
}

function setMemoryObjectUrl(fileId: string, blob: Blob): string {
  const existing = memoryObjectUrls.get(fileId);
  if (existing && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(existing);
  }
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return '';
  }
  const url = URL.createObjectURL(blob);
  memoryObjectUrls.set(fileId, url);
  return url;
}

export async function registerUploadedPhotoBlob(fileId: string, blob: Blob): Promise<string> {
  fileVersions.set(fileId, (fileVersions.get(fileId) ?? 0) + 1);
  await putCachedPhoto(fileId, blob);
  return setMemoryObjectUrl(fileId, blob);
}

/**
 * 대량 사진 번들 업로드 시 수백 장의 Object URL을 메모리에 한꺼번에 잡지 않고
 * IndexedDB 캐시에만 적재한다 (실제 카드/상세 노출 시 lazy 로드).
 */
export async function cacheUploadedPhotoBlobOnly(fileId: string, blob: Blob): Promise<void> {
  fileVersions.set(fileId, (fileVersions.get(fileId) ?? 0) + 1);
  await putCachedPhoto(fileId, blob);
}

export async function evictPhotoFromCache(fileId: string): Promise<void> {
  fileVersions.set(fileId, (fileVersions.get(fileId) ?? 0) + 1);
  const existing = memoryObjectUrls.get(fileId);
  if (existing) {
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(existing);
    }
    memoryObjectUrls.delete(fileId);
  }
  await deleteCachedPhoto(fileId);
}

export async function clearAllPhotoCaches(): Promise<void> {
  cacheEpoch += 1;
  fileVersions.clear();
  if (typeof URL.revokeObjectURL === 'function') {
    for (const url of memoryObjectUrls.values()) {
      URL.revokeObjectURL(url);
    }
  }
  memoryObjectUrls.clear();
  inFlightLoads.clear();
  await clearAllCachedPhotos();
}

export async function resolvePhotoState(
  fileId: string | null | undefined,
  storageMode: StorageMode,
): Promise<PhotoLoadState> {
  if (!fileId) return { url: null, status: 'idle' };
  if (fileId.startsWith('bundle:')) return { url: null, status: 'pending_bundle' };
  if (fileId.startsWith('http://') || fileId.startsWith('https://') || fileId.startsWith('data:')) {
    return { url: fileId, status: 'loaded' };
  }

  const memUrl = memoryObjectUrls.get(fileId);
  if (memUrl) return { url: memUrl, status: 'loaded' };

  const existingPromise = inFlightLoads.get(fileId);
  if (existingPromise) return existingPromise;

  const startEpoch = cacheEpoch;
  const startVersion = fileVersions.get(fileId) ?? 0;
  const isStale = () =>
    startEpoch !== cacheEpoch || (fileVersions.get(fileId) ?? 0) !== startVersion;

  let task: Promise<PhotoLoadState> | null = null;
  task = (async (): Promise<PhotoLoadState> => {
    try {
      const cachedBlob = await getCachedPhoto(fileId);
      if (isStale()) return { url: null, status: 'idle' };
      if (cachedBlob) {
        const cachedUrl = setMemoryObjectUrl(fileId, cachedBlob);
        return cachedUrl
          ? { url: cachedUrl, status: 'loaded' }
          : { url: null, status: 'unavailable' };
      }

      if (storageMode === 'google_drive') {
        const { googleConnected, authRestoring } = useTheaterStore.getState();
        if (isNativeAuth() && authRestoring && !isTokenValid() && !googleConnected) {
          return { url: null, status: 'loading' };
        }
        const canFetchFromDrive = isTokenValid() || (isNativeAuth() && googleConnected);
        if (!canFetchFromDrive) {
          return { url: null, status: 'auth_required' };
        }
        const remoteBlob = await runWithDownloadSlot(() =>
          sharedGoogleDriveAdapter.downloadPhoto(fileId),
        );
        if (isStale()) return { url: null, status: 'idle' };
        await putCachedPhoto(fileId, remoteBlob);
        if (isStale()) return { url: null, status: 'idle' };
        const remoteUrl = setMemoryObjectUrl(fileId, remoteBlob);
        return remoteUrl
          ? { url: remoteUrl, status: 'loaded' }
          : { url: null, status: 'unavailable' };
      }

      return { url: null, status: 'unavailable' };
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        useTheaterStore.setState({ syncStatus: 'auth_required', syncError: err.message });
        return { url: null, status: 'auth_required' };
      }
      return { url: null, status: 'unavailable' };
    } finally {
      if (inFlightLoads.get(fileId) === task) {
        inFlightLoads.delete(fileId);
      }
    }
  })();

  inFlightLoads.set(fileId, task);
  return task;
}

export async function resolvePhotoUrl(
  fileId: string | null | undefined,
  storageMode: StorageMode,
): Promise<string | null> {
  const result = await resolvePhotoState(fileId, storageMode);
  return result.url;
}

function getInitialPhotoState(fileId: string | null | undefined, enabled: boolean): PhotoLoadState {
  if (!fileId) return { url: null, status: 'idle' };
  if (fileId.startsWith('bundle:')) return { url: null, status: 'pending_bundle' };
  const immediate = getImmediatePhotoUrl(fileId);
  if (immediate) return { url: immediate, status: 'loaded' };
  return { url: null, status: enabled ? 'loading' : 'idle' };
}

export function usePhotoState(
  fileId: string | null | undefined,
  options: { enabled?: boolean } = {},
): PhotoLoadState {
  const enabled = options.enabled ?? true;
  const storageMode = useTheaterStore((s) => s.storageMode);
  const googleConnected = useTheaterStore((s) => s.googleConnected);
  const authRestoring = useTheaterStore((s) => s.authRestoring);
  const authRevision = useTheaterStore((s) => s.authRevision);
  const [state, setState] = useState<PhotoLoadState>(() => getInitialPhotoState(fileId, enabled));

  useEffect(() => {
    let active = true;
    const initial = getInitialPhotoState(fileId, enabled);
    setState(initial);
    if (!enabled || !fileId || initial.status === 'loaded' || initial.status === 'pending_bundle') {
      return;
    }
    void resolvePhotoState(fileId, storageMode).then((resolved) => {
      if (active) setState(resolved);
    });
    return () => {
      active = false;
    };
  }, [fileId, enabled, storageMode, googleConnected, authRestoring, authRevision]);

  return state;
}

export function usePhotoUrl(fileId: string | null | undefined): string | null {
  return usePhotoState(fileId).url;
}
