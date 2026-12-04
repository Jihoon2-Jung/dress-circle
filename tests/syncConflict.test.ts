import { describe, expect, it } from 'vitest';
import type { TheaterDatabase, TheaterEmbeddingIndex } from '@/types/schema';
import {
  createEmptyEmbeddingIndex,
  createEmptyTheaterDatabase,
  parseTheaterDatabase,
  parseTheaterReview,
} from '@/types/validation';
import {
  SyncEngine,
  shouldTriggerWeeklyBackup,
} from '@/services/storage/syncEngine';
import {
  ConflictError,
  type BackupSnapshot,
  type RemoteFileMeta,
  type StorageAdapter,
} from '@/services/storage/types';

class InMemoryStorageAdapter implements StorageAdapter {
  db: TheaterDatabase | null = null;
  dbModifiedTime = '2026-04-01T00:00:00.000Z';
  embeddings: TheaterEmbeddingIndex = createEmptyEmbeddingIndex();
  backups: Array<{ meta: BackupSnapshot; data: TheaterDatabase }> = [];
  saveCallCount = 0;

  async ensureWorkspace() {
    return { rootFolderId: 'r', backupFolderId: 'b', photoFolderId: 'p' };
  }

  async findDbFile(): Promise<RemoteFileMeta | null> {
    if (!this.db) return null;
    return { fileId: 'db-1', modifiedTime: this.dbModifiedTime };
  }

  async getFileModifiedTime(): Promise<string | null> {
    return this.db ? this.dbModifiedTime : null;
  }

  async loadDb(): Promise<{ data: TheaterDatabase; modifiedTime: string }> {
    if (!this.db) throw new Error('DB 없음');
    return {
      data: parseTheaterDatabase(structuredClone(this.db)),
      modifiedTime: this.dbModifiedTime,
    };
  }

  async saveDb(
    _fileId: string | null,
    data: TheaterDatabase,
    expectedModifiedTime: string | null,
  ): Promise<{ fileId: string; modifiedTime: string }> {
    if (this.db && expectedModifiedTime !== null && expectedModifiedTime !== this.dbModifiedTime) {
      throw new ConflictError('db-1', expectedModifiedTime, this.dbModifiedTime);
    }
    this.saveCallCount += 1;
    this.db = parseTheaterDatabase(structuredClone(data));
    this.dbModifiedTime = `2026-04-01T00:00:${String(this.saveCallCount).padStart(2, '0')}.000Z`;
    return { fileId: 'db-1', modifiedTime: this.dbModifiedTime };
  }

  async findEmbeddingsFile(): Promise<RemoteFileMeta | null> {
    return { fileId: 'emb-1', modifiedTime: '2026-04-01T00:00:00.000Z' };
  }

  async loadEmbeddings(): Promise<{ index: TheaterEmbeddingIndex; modifiedTime: string }> {
    return {
      index: structuredClone(this.embeddings),
      modifiedTime: '2026-04-01T00:00:00.000Z',
    };
  }

  async saveEmbeddings(
    _fileId: string | null,
    index: TheaterEmbeddingIndex,
  ): Promise<{ fileId: string; modifiedTime: string }> {
    this.embeddings = structuredClone(index);
    return { fileId: 'emb-1', modifiedTime: new Date().toISOString() };
  }

  async createBackup(data: TheaterDatabase, fileName: string): Promise<BackupSnapshot> {
    const meta: BackupSnapshot = {
      fileId: `bak-${this.backups.length + 1}`,
      name: fileName,
      createdTime: new Date().toISOString(),
      sizeBytes: JSON.stringify(data).length,
    };
    this.backups.push({ meta, data: structuredClone(data) });
    return meta;
  }

  async listBackups(): Promise<BackupSnapshot[]> {
    return this.backups.map((b) => b.meta);
  }

  async loadBackup(fileId: string): Promise<TheaterDatabase> {
    const found = this.backups.find((b) => b.meta.fileId === fileId);
    if (!found) throw new Error('백업 없음');
    return parseTheaterDatabase(structuredClone(found.data));
  }

  async uploadPhoto(): Promise<{ fileId: string }> {
    return { fileId: 'photo-1' };
  }
  async downloadPhoto(): Promise<Blob> {
    return new Blob([]);
  }
  async deletePhoto(): Promise<void> {}
}

function makeDbWithTitle(title: string, lastBackupAt: string | null = null): TheaterDatabase {
  const db = createEmptyTheaterDatabase(new Date('2026-04-01T00:00:00.000Z'));
  db.metadata.lastBackupAt = lastBackupAt;
  db.reviews = [
    parseTheaterReview({
      id: `id-${title}`,
      title,
      watchedDate: '2026-04-01',
      personalCode: '1',
      showTime: '19:30',
      venue: '대학로 예시극장',
      selectionReason: '극단 테스트',
      critique: { directionAndScript: '메모', acting: '', stagecraft: '' },
      postscripts: [],
      hashtags: [],
      hideHashtagsOnCopy: false,
      internalThemes: [],
      createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-01T00:00:00.000Z',
    }),
  ];
  return db;
}

describe('SyncEngine 충돌 감지·주간 백업·안전 복원', () => {
  it('7일 경과 또는 최초 저장 시 주간 자동 백업을 선행 생성한다', async () => {
    expect(shouldTriggerWeeklyBackup(null)).toBe(true);
    expect(
      shouldTriggerWeeklyBackup('2026-04-01T00:00:00.000Z', new Date('2026-04-05T00:00:00.000Z')),
    ).toBe(false);
    expect(
      shouldTriggerWeeklyBackup('2026-04-01T00:00:00.000Z', new Date('2026-04-09T00:00:00.000Z')),
    ).toBe(true);

    const engine = new SyncEngine();
    const adapter = new InMemoryStorageAdapter();
    const res = await engine.saveWithPolicy(adapter, {
      fileId: null,
      data: makeDbWithTitle('첫 작품', null),
      expectedModifiedTime: null,
      now: new Date('2026-04-10T12:00:00.000Z'),
    });

    expect(res.autoBackupCreated).not.toBeNull();
    expect(res.autoBackupCreated?.name).toBe('theater_db_2026-04-10.json');
    expect(res.savedData.metadata.lastBackupAt).toBe('2026-04-10T12:00:00.000Z');
    expect(adapter.saveCallCount).toBe(1);
  });

  it('원격 modifiedTime이 다르면 백업 생성 없이 즉시 ConflictError를 발생시킨다', async () => {
    const engine = new SyncEngine();
    const adapter = new InMemoryStorageAdapter();
    adapter.db = makeDbWithTitle('원격 최신본', null);
    adapter.dbModifiedTime = '2026-04-02T09:00:00.000Z';

    await expect(
      engine.saveWithPolicy(adapter, {
        fileId: 'db-1',
        data: makeDbWithTitle('로컬 구버전', null),
        expectedModifiedTime: '2026-04-01T00:00:00.000Z',
      }),
    ).rejects.toThrow(ConflictError);

    expect(adapter.backups.length).toBe(0);
  });

  it('강제 덮어쓰기 시 원격 데이터를 conflict 대피 백업으로 보존한 뒤 저장한다', async () => {
    const engine = new SyncEngine();
    const adapter = new InMemoryStorageAdapter();
    adapter.db = makeDbWithTitle('원격 보존 대상', '2026-04-01T00:00:00.000Z');
    adapter.dbModifiedTime = '2026-04-02T09:00:00.000Z';

    const res = await engine.saveWithPolicy(adapter, {
      fileId: 'db-1',
      data: makeDbWithTitle('로컬 강제 반영', '2026-04-01T00:00:00.000Z'),
      expectedModifiedTime: '2026-04-01T00:00:00.000Z',
      forceOverwrite: true,
      now: new Date('2026-04-02T10:00:00.000Z'),
    });

    expect(res.conflictBackupCreated).toBe(true);
    expect(adapter.backups.some((b) => b.meta.name.startsWith('theater_db_conflict_'))).toBe(true);
    expect(adapter.db?.reviews[0].title).toBe('로컬 강제 반영');
  });

  it('과거 백업 복원 직전에 현재 원격 최신본을 pre_restore 백업으로 안전 대피시킨다', async () => {
    const engine = new SyncEngine();
    const adapter = new InMemoryStorageAdapter();
    adapter.db = makeDbWithTitle('현재 최신본', '2026-04-01T00:00:00.000Z');
    const oldBackup = await adapter.createBackup(
      makeDbWithTitle('과거 스냅샷', '2026-03-01T00:00:00.000Z'),
      'theater_db_2026-03-01.json',
    );

    const restored = await engine.restoreBackupSafely(adapter, {
      currentData: adapter.db,
      backupFileId: oldBackup.fileId,
      fileId: 'db-1',
      expectedModifiedTime: adapter.dbModifiedTime,
    });

    expect(restored.savedData.reviews[0].title).toBe('과거 스냅샷');
    const preRestore = adapter.backups.find((b) =>
      b.meta.name.startsWith('theater_db_pre_restore_'),
    );
    expect(preRestore).toBeDefined();
    expect(preRestore?.data.reviews[0].title).toBe('현재 최신본');
  });
});
