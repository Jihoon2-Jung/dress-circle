import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  RecommendationStatus,
  TheaterDatabase,
  TheaterEmbeddingIndex,
} from '@/types/schema';
import type { BackupSnapshot, StorageMode } from './types';

export const CACHE_SCHEMA_REVISION = 4;

export interface CachedAppState {
  id: 'singleton';
  data: TheaterDatabase | null;
  fileId: string | null;
  lastSyncedModifiedTime: string | null;
  hasUnsyncedChanges: boolean;
  embeddingsFileId: string | null;
  hasUnsyncedEmbeddings: boolean;
  storageMode: StorageMode;
  authUserEmail?: string | null;
  cacheRevision?: number;
  updatedAt: string;
}

export interface CachedEmbeddingsRecord {
  id: 'singleton';
  index: TheaterEmbeddingIndex;
  updatedAt: string;
}

export interface LocalBackupRecord {
  fileId: string;
  name: string;
  createdTime: string;
  sizeBytes: number;
  data: TheaterDatabase;
}

export interface CachedPhotoRecord {
  fileId: string;
  blob: Blob;
  mimeType: string;
  cachedAt: string;
}

export interface ComposeTicketDraftPayload {
  photoFileIds: string[];
  seat: string;
  seatGrade: string;
  price: string;
  discountType: string;
  bookingChannel: string;
  cast: string[];
  production: string;
  seatNote?: string;
}

export interface ComposeDraftPayload {
  title: string;
  watchedDate: string;
  dateUncertain?: boolean;
  performancePeriod?: string;
  dateHint?: string;
  personalCode: string;
  showTime: string;
  runtimeMin: string;
  venue: string;
  selectionReason: string;
  oneLiner: string;
  directionAndScript: string;
  acting: string;
  stagecraft: string;
  recommendation: string;
  recommendationStatus: RecommendationStatus;
  postscripts: string[];
  hashtags: string[];
  hideHashtagsOnCopy: boolean;
  internalThemes: string[];
  photoFileIds: string[];
  ticket?: ComposeTicketDraftPayload;
  rawMemo?: string;
}

export interface ComposeDraftRecord {
  draftId: string; // 'new' 또는 편집 대상 reviewId
  payload: ComposeDraftPayload;
  updatedAt: string;
}

interface DressCircleIdbSchema extends DBSchema {
  appState: {
    key: 'singleton';
    value: CachedAppState;
  };
  embeddings: {
    key: 'singleton';
    value: CachedEmbeddingsRecord;
  };
  localBackups: {
    key: string;
    value: LocalBackupRecord;
  };
  photoCache: {
    key: string;
    value: CachedPhotoRecord;
  };
  composeDraft: {
    key: string;
    value: ComposeDraftRecord;
  };
}

const DB_NAME = 'jh-dress-circle-idb';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<DressCircleIdbSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<DressCircleIdbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<DressCircleIdbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('appState')) {
          db.createObjectStore('appState', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('embeddings')) {
          db.createObjectStore('embeddings', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('localBackups')) {
          db.createObjectStore('localBackups', { keyPath: 'fileId' });
        }
        if (!db.objectStoreNames.contains('photoCache')) {
          db.createObjectStore('photoCache', { keyPath: 'fileId' });
        }
        if (!db.objectStoreNames.contains('composeDraft')) {
          db.createObjectStore('composeDraft', { keyPath: 'draftId' });
        }
      },
      blocking() {
        void dbPromise?.then((d) => d.close()).catch(() => undefined);
        dbPromise = null;
      },
      terminated() {
        dbPromise = null;
      },
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

async function withDbRetry<T>(
  op: (db: IDBPDatabase<DressCircleIdbSchema>) => Promise<T>,
): Promise<T> {
  try {
    const db = await getDb();
    return await op(db);
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'InvalidStateError' || name === 'TransactionInactiveError') {
      dbPromise = null;
      const db = await getDb();
      return await op(db);
    }
    throw err;
  }
}

export async function loadCachedState(): Promise<CachedAppState | null> {
  try {
    const record = await withDbRetry((db) => db.get('appState', 'singleton'));
    return record ?? null;
  } catch {
    return null;
  }
}

export async function saveCachedState(
  state: Omit<CachedAppState, 'id' | 'updatedAt'>,
): Promise<void> {
  try {
    await withDbRetry((db) =>
      db.put('appState', {
        ...state,
        id: 'singleton',
        updatedAt: new Date().toISOString(),
      }),
    );
  } catch {
    // ignore environments without IndexedDB (e.g. jsdom unit tests)
  }
}

export async function clearCachedState(): Promise<void> {
  try {
    await withDbRetry((db) => db.delete('appState', 'singleton'));
  } catch {
    // ignore
  }
}

export async function loadCachedEmbeddings(): Promise<TheaterEmbeddingIndex | null> {
  try {
    const record = await withDbRetry((db) => db.get('embeddings', 'singleton'));
    return record?.index ?? null;
  } catch {
    return null;
  }
}

export async function saveCachedEmbeddings(index: TheaterEmbeddingIndex): Promise<void> {
  try {
    await withDbRetry((db) =>
      db.put('embeddings', {
        id: 'singleton',
        index,
        updatedAt: new Date().toISOString(),
      }),
    );
  } catch {
    // ignore
  }
}

export async function clearCachedEmbeddings(): Promise<void> {
  try {
    await withDbRetry((db) => db.delete('embeddings', 'singleton'));
  } catch {
    // ignore
  }
}

export async function saveLocalBackup(record: LocalBackupRecord): Promise<void> {
  try {
    await withDbRetry((db) => db.put('localBackups', record));
  } catch {
    // ignore
  }
}

export async function listLocalBackups(): Promise<BackupSnapshot[]> {
  try {
    const records = await withDbRetry((db) => db.getAll('localBackups'));
    return records
      .sort((a, b) => b.createdTime.localeCompare(a.createdTime))
      .map(({ fileId, name, createdTime, sizeBytes }) => ({
        fileId,
        name,
        createdTime,
        sizeBytes,
      }));
  } catch {
    return [];
  }
}

export async function loadLocalBackup(fileId: string): Promise<TheaterDatabase | null> {
  try {
    const record = await withDbRetry((db) => db.get('localBackups', fileId));
    return record?.data ?? null;
  } catch {
    return null;
  }
}

export async function clearAllLocalBackups(): Promise<void> {
  try {
    await withDbRetry((db) => db.clear('localBackups'));
  } catch {
    // ignore
  }
}

export async function getCachedPhoto(fileId: string): Promise<Blob | null> {
  try {
    const record = await withDbRetry((db) => db.get('photoCache', fileId));
    return record?.blob ?? null;
  } catch {
    return null;
  }
}

export async function putCachedPhoto(fileId: string, blob: Blob): Promise<void> {
  try {
    await withDbRetry((db) =>
      db.put('photoCache', {
        fileId,
        blob,
        mimeType: blob.type || 'image/webp',
        cachedAt: new Date().toISOString(),
      }),
    );
  } catch {
    // ignore storage quota errors
  }
}

export async function deleteCachedPhoto(fileId: string): Promise<void> {
  try {
    await withDbRetry((db) => db.delete('photoCache', fileId));
  } catch {
    // ignore
  }
}

export async function clearAllCachedPhotos(): Promise<void> {
  try {
    await withDbRetry((db) => db.clear('photoCache'));
  } catch {
    // ignore
  }
}

export async function loadComposeDraft(draftId: string): Promise<ComposeDraftRecord | null> {
  try {
    const record = await withDbRetry((db) => db.get('composeDraft', draftId));
    return record ?? null;
  } catch {
    return null;
  }
}

export async function saveComposeDraft(
  draftId: string,
  payload: ComposeDraftPayload,
): Promise<void> {
  try {
    await withDbRetry((db) =>
      db.put('composeDraft', {
        draftId,
        payload,
        updatedAt: new Date().toISOString(),
      }),
    );
  } catch {
    // ignore
  }
}

export async function clearComposeDraft(draftId: string): Promise<void> {
  try {
    await withDbRetry((db) => db.delete('composeDraft', draftId));
  } catch {
    // ignore
  }
}

export async function clearAllComposeDrafts(): Promise<void> {
  try {
    await withDbRetry((db) => db.clear('composeDraft'));
  } catch {
    // ignore
  }
}
