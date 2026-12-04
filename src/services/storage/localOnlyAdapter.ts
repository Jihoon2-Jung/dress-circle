import type { TheaterDatabase, TheaterEmbeddingIndex } from '@/types/schema';
import {
  createEmptyEmbeddingIndex,
  parseTheaterDatabase,
  parseTheaterEmbeddingIndex,
} from '@/types/validation';
import {
  deleteCachedPhoto,
  getCachedPhoto,
  listLocalBackups,
  loadCachedEmbeddings,
  loadCachedState,
  loadLocalBackup,
  putCachedPhoto,
  saveCachedEmbeddings,
  saveLocalBackup,
} from './localCache';
import {
  ConflictError,
  type BackupSnapshot,
  type RemoteFileMeta,
  type StorageAdapter,
} from './types';

const LOCAL_DB_FILE_ID = 'local-test-theater-db';
const LOCAL_EMBEDDINGS_FILE_ID = 'local-test-theater-embeddings';

export class LocalOnlyAdapter implements StorageAdapter {
  private lastSavedModifiedTime: string | null = null;
  private committedData: TheaterDatabase | null = null;
  private committedEmbeddings: TheaterEmbeddingIndex | null = null;
  private embeddingsModifiedTime: string | null = null;
  private memoryBackups = new Map<string, { meta: BackupSnapshot; data: TheaterDatabase }>();
  private memoryPhotos = new Map<string, Blob>();

  reset(): void {
    this.lastSavedModifiedTime = null;
    this.committedData = null;
    this.committedEmbeddings = null;
    this.embeddingsModifiedTime = null;
    this.memoryBackups.clear();
    this.memoryPhotos.clear();
  }

  async ensureWorkspace() {
    return {
      rootFolderId: 'local-root',
      backupFolderId: 'local-backups',
      photoFolderId: 'local-photos',
    };
  }

  async findDbFile(): Promise<RemoteFileMeta | null> {
    if (this.committedData && this.lastSavedModifiedTime) {
      return {
        fileId: LOCAL_DB_FILE_ID,
        modifiedTime: this.lastSavedModifiedTime,
      };
    }
    const cached = await loadCachedState();
    if (!cached?.data) return null;
    const modifiedTime =
      this.lastSavedModifiedTime ??
      cached.lastSyncedModifiedTime ??
      cached.data.metadata.lastModifiedAt;
    return {
      fileId: LOCAL_DB_FILE_ID,
      modifiedTime,
    };
  }

  async getFileModifiedTime(_fileId: string): Promise<string | null> {
    const meta = await this.findDbFile();
    return meta?.modifiedTime ?? null;
  }

  async loadDb(_fileId: string): Promise<{ data: TheaterDatabase; modifiedTime: string }> {
    if (this.committedData && this.lastSavedModifiedTime) {
      return {
        data: parseTheaterDatabase(structuredClone(this.committedData)),
        modifiedTime: this.lastSavedModifiedTime,
      };
    }
    const cached = await loadCachedState();
    if (!cached?.data) {
      throw new Error('로컬 테스트 DB가 존재하지 않습니다.');
    }
    const data = parseTheaterDatabase(cached.data);
    const modifiedTime =
      this.lastSavedModifiedTime ?? cached.lastSyncedModifiedTime ?? data.metadata.lastModifiedAt;
    return { data, modifiedTime };
  }

  async saveDb(
    _fileId: string | null,
    data: TheaterDatabase,
    expectedModifiedTime: string | null,
  ): Promise<{ fileId: string; modifiedTime: string }> {
    const validated = parseTheaterDatabase(data);
    if (
      expectedModifiedTime !== null &&
      this.lastSavedModifiedTime !== null &&
      expectedModifiedTime !== this.lastSavedModifiedTime
    ) {
      throw new ConflictError(LOCAL_DB_FILE_ID, expectedModifiedTime, this.lastSavedModifiedTime);
    }

    const modifiedTime = new Date().toISOString();
    this.lastSavedModifiedTime = modifiedTime;
    this.committedData = structuredClone(validated);
    return {
      fileId: LOCAL_DB_FILE_ID,
      modifiedTime,
    };
  }

  async findEmbeddingsFile(): Promise<RemoteFileMeta | null> {
    if (this.committedEmbeddings && this.embeddingsModifiedTime) {
      return {
        fileId: LOCAL_EMBEDDINGS_FILE_ID,
        modifiedTime: this.embeddingsModifiedTime,
      };
    }
    const cached = await loadCachedEmbeddings();
    if (!cached) return null;
    return {
      fileId: LOCAL_EMBEDDINGS_FILE_ID,
      modifiedTime: this.embeddingsModifiedTime ?? new Date().toISOString(),
    };
  }

  async loadEmbeddings(
    _fileId: string,
  ): Promise<{ index: TheaterEmbeddingIndex; modifiedTime: string }> {
    if (this.committedEmbeddings) {
      return {
        index: parseTheaterEmbeddingIndex(structuredClone(this.committedEmbeddings)),
        modifiedTime: this.embeddingsModifiedTime ?? new Date().toISOString(),
      };
    }
    const cached = await loadCachedEmbeddings();
    return {
      index: cached ? parseTheaterEmbeddingIndex(cached) : createEmptyEmbeddingIndex(),
      modifiedTime: new Date().toISOString(),
    };
  }

  async saveEmbeddings(
    _fileId: string | null,
    index: TheaterEmbeddingIndex,
  ): Promise<{ fileId: string; modifiedTime: string }> {
    const validated = parseTheaterEmbeddingIndex(index);
    const modifiedTime = new Date().toISOString();
    this.committedEmbeddings = structuredClone(validated);
    this.embeddingsModifiedTime = modifiedTime;
    await saveCachedEmbeddings(validated);
    return {
      fileId: LOCAL_EMBEDDINGS_FILE_ID,
      modifiedTime,
    };
  }

  async createBackup(data: TheaterDatabase, fileName: string): Promise<BackupSnapshot> {
    const validated = parseTheaterDatabase(data);
    const createdTime = new Date().toISOString();
    const fileId = `local_backup_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const sizeBytes = new Blob([JSON.stringify(validated)]).size;
    const meta: BackupSnapshot = { fileId, name: fileName, createdTime, sizeBytes };

    this.memoryBackups.set(fileId, { meta, data: structuredClone(validated) });
    await saveLocalBackup({
      fileId,
      name: fileName,
      createdTime,
      sizeBytes,
      data: validated,
    });
    return meta;
  }

  async listBackups(): Promise<BackupSnapshot[]> {
    const idbList = await listLocalBackups();
    const merged = new Map<string, BackupSnapshot>();
    for (const item of idbList) merged.set(item.fileId, item);
    for (const { meta } of this.memoryBackups.values()) merged.set(meta.fileId, meta);
    return Array.from(merged.values()).sort((a, b) => b.createdTime.localeCompare(a.createdTime));
  }

  async loadBackup(fileId: string): Promise<TheaterDatabase> {
    const inMem = this.memoryBackups.get(fileId);
    if (inMem) return parseTheaterDatabase(structuredClone(inMem.data));
    const fromIdb = await loadLocalBackup(fileId);
    if (!fromIdb) {
      throw new Error('선택한 로컬 백업 파일을 찾을 수 없습니다.');
    }
    return parseTheaterDatabase(fromIdb);
  }

  async uploadPhoto(blob: Blob, _fileName: string): Promise<{ fileId: string }> {
    const fileId = `local_photo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this.memoryPhotos.set(fileId, blob);
    await putCachedPhoto(fileId, blob);
    return { fileId };
  }

  async downloadPhoto(fileId: string): Promise<Blob> {
    const inMem = this.memoryPhotos.get(fileId);
    if (inMem) return inMem;
    const blob = await getCachedPhoto(fileId);
    if (!blob) {
      throw new Error('로컬 저장소에서 사진을 찾을 수 없습니다.');
    }
    return blob;
  }

  async deletePhoto(fileId: string): Promise<void> {
    this.memoryPhotos.delete(fileId);
    await deleteCachedPhoto(fileId);
  }
}
