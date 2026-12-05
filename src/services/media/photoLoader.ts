import { useEffect, useState } from 'react';
import { isNativeAuth, isTokenValid } from '@/services/auth/googleAuth';
import { GoogleDriveAdapter } from '@/services/storage/googleDriveAdapter';
import {
  clearAllCachedPhotos,
  deleteCachedPhoto,
  getCachedPhoto,
  putCachedPhoto,
} from '@/services/storage/localCache';
import { AuthRequiredError, type StorageMode } from '@/services/storage/types';
import { useTheaterStore } from '@/store/useTheaterStore';

const photoDriveClient = new GoogleDriveAdapter();
const memoryObjectUrls = new Map<string, string>();
const inFlightLoads = new Map<string, Promise<string | null>>();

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

export async function resolvePhotoUrl(
  fileId: string | null | undefined,
  storageMode: StorageMode,
): Promise<string | null> {
  if (!fileId || fileId.startsWith('bundle:')) return null;
  if (fileId.startsWith('http://') || fileId.startsWith('https://') || fileId.startsWith('data:')) {
    return fileId;
  }

  const memUrl = memoryObjectUrls.get(fileId);
  if (memUrl) return memUrl;

  const existingPromise = inFlightLoads.get(fileId);
  if (existingPromise) return existingPromise;

  const startEpoch = cacheEpoch;
  const startVersion = fileVersions.get(fileId) ?? 0;
  const isStale = () =>
    startEpoch !== cacheEpoch || (fileVersions.get(fileId) ?? 0) !== startVersion;

  let task: Promise<string | null> | null = null;
  task = (async (): Promise<string | null> => {
    try {
      const cachedBlob = await getCachedPhoto(fileId);
      if (isStale()) return null;
      if (cachedBlob) {
        return setMemoryObjectUrl(fileId, cachedBlob);
      }

      if (
        storageMode === 'google_drive' &&
        (isTokenValid() || (isNativeAuth() && useTheaterStore.getState().googleConnected))
      ) {
        const remoteBlob = await runWithDownloadSlot(() => photoDriveClient.downloadPhoto(fileId));
        if (isStale()) return null;
        await putCachedPhoto(fileId, remoteBlob);
        if (isStale()) return null;
        return setMemoryObjectUrl(fileId, remoteBlob);
      }

      return null;
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        useTheaterStore.setState({ syncStatus: 'auth_required', syncError: err.message });
      }
      return null;
    } finally {
      if (inFlightLoads.get(fileId) === task) {
        inFlightLoads.delete(fileId);
      }
    }
  })();

  inFlightLoads.set(fileId, task);
  return task;
}

export function usePhotoUrl(fileId: string | null | undefined): string | null {
  const storageMode = useTheaterStore((s) => s.storageMode);
  const googleConnected = useTheaterStore((s) => s.googleConnected);
  const authRevision = useTheaterStore((s) => s.authRevision);
  const [url, setUrl] = useState<string | null>(() => getImmediatePhotoUrl(fileId));

  useEffect(() => {
    let active = true;
    const immediate = getImmediatePhotoUrl(fileId);
    setUrl(immediate);
    if (!fileId || immediate) {
      return;
    }
    void resolvePhotoUrl(fileId, storageMode).then((resolved) => {
      if (active) setUrl(resolved);
    });
    return () => {
      active = false;
    };
  }, [fileId, storageMode, googleConnected, authRevision]);

  return url;
}
