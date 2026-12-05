import type { TheaterDatabase, TheaterEmbeddingIndex } from '@/types/schema';
import { ConflictError, type BackupSnapshot, type StorageAdapter } from './types';

export const WEEKLY_BACKUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export function formatBackupDateStamp(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatBackupDateTimeStamp(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${d}_${hh}${mm}${ss}`;
}

export function shouldTriggerWeeklyBackup(
  lastBackupAt: string | null,
  now: Date = new Date(),
): boolean {
  if (!lastBackupAt) return true;
  const lastMs = Date.parse(lastBackupAt);
  if (Number.isNaN(lastMs)) return true;
  return now.getTime() - lastMs >= WEEKLY_BACKUP_INTERVAL_MS;
}

export interface SyncSaveResult {
  fileId: string;
  modifiedTime: string;
  savedData: TheaterDatabase;
  autoBackupCreated: BackupSnapshot | null;
  conflictBackupCreated?: boolean;
}

export interface SavePolicyParams {
  fileId: string | null;
  data: TheaterDatabase;
  expectedModifiedTime: string | null;
  forceOverwrite?: boolean;
  now?: Date;
  onSaved?: (saved: { fileId: string; modifiedTime: string }) => void;
}

/**
 * 단일 직렬 Write Mutex 기반 동기화 엔진:
 * - 연속 쓰기 시 자가 충돌 방지
 * - 저장 직전 충돌 검사 + 주 1회 자동 백업 선행 업로드 후 단일 메인 저장
 * - 백업 복원 직전 원격/로컬 최신본 pre_restore 대피 백업
 */
export class SyncEngine {
  private writeChain: Promise<unknown> = Promise.resolve();

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeChain.then(task, task);
    this.writeChain = next.catch(() => undefined);
    return next;
  }

  saveWithPolicy(
    adapter: StorageAdapter,
    paramsOrProvider: SavePolicyParams | (() => SavePolicyParams | null),
  ): Promise<SyncSaveResult> {
    return this.enqueue(async () => {
      const params =
        typeof paramsOrProvider === 'function' ? paramsOrProvider() : paramsOrProvider;
      if (!params) {
        throw new Error('저장할 최신 관극 데이터가 없습니다.');
      }

      const now = params.now ?? new Date();
      const nowIso = now.toISOString();

      // 1. 강제 덮어쓰기 시 원격 파일을 conflict 대피 백업으로 보존
      let conflictBackupCreated: boolean | undefined;
      if (params.forceOverwrite && params.fileId) {
        conflictBackupCreated = false;
        try {
          const remote = await adapter.loadDb(params.fileId);
          const conflictName = `theater_db_conflict_${formatBackupDateTimeStamp(now)}.json`;
          await adapter.createBackup(remote.data, conflictName);
          conflictBackupCreated = true;
        } catch (err) {
          console.warn('[SyncEngine] 강제 덮어쓰기 전 원격 대피 백업 실패:', err);
        }
      }

      const expected = params.forceOverwrite ? null : params.expectedModifiedTime;
      const needsBackup = shouldTriggerWeeklyBackup(params.data.metadata.lastBackupAt, now);

      // 2. 주 1회 자동 백업 전 사전 충돌 검사
      if (needsBackup && params.fileId && expected !== null) {
        const remoteModifiedTime = await adapter.getFileModifiedTime(params.fileId);
        if (remoteModifiedTime && remoteModifiedTime !== expected) {
          throw new ConflictError(params.fileId, expected, remoteModifiedTime);
        }
      }

      // 3. 백업 선행 업로드 후 lastBackupAt 포함 단일 메인 저장
      let autoBackupCreated: BackupSnapshot | null = null;
      let payloadToSave: TheaterDatabase = {
        ...params.data,
        metadata: {
          ...params.data.metadata,
          lastModifiedAt: nowIso,
        },
      };

      if (needsBackup) {
        try {
          const backupFileName = `theater_db_${formatBackupDateStamp(now)}.json`;
          autoBackupCreated = await adapter.createBackup(payloadToSave, backupFileName);
          payloadToSave = {
            ...payloadToSave,
            metadata: {
              ...payloadToSave.metadata,
              lastBackupAt: nowIso,
            },
          };
        } catch (err) {
          console.warn('[SyncEngine] 주 1회 자동 백업 실패(다음 저장 시 재시도):', err);
        }
      }

      const saved = await adapter.saveDb(params.fileId, payloadToSave, expected);
      params.onSaved?.(saved);
      return {
        fileId: saved.fileId,
        modifiedTime: saved.modifiedTime,
        savedData: payloadToSave,
        autoBackupCreated,
        conflictBackupCreated,
      };
    });
  }

  saveEmbeddingsWithMutex(
    adapter: StorageAdapter,
    fileId: string | null,
    index: TheaterEmbeddingIndex,
  ): Promise<{ fileId: string; modifiedTime: string }> {
    return this.enqueue(() => adapter.saveEmbeddings(fileId, index));
  }

  restoreBackupSafely(
    adapter: StorageAdapter,
    params: {
      currentData: TheaterDatabase | null;
      backupFileId: string;
      fileId: string | null;
      expectedModifiedTime?: string | null;
      now?: Date;
    },
  ): Promise<SyncSaveResult> {
    return this.enqueue(async () => {
      const now = params.now ?? new Date();
      const restoredRaw = await adapter.loadBackup(params.backupFileId);

      let snapshotToBackup: TheaterDatabase | null = params.currentData;
      if (params.fileId) {
        try {
          const remoteMod = await adapter.getFileModifiedTime(params.fileId);
          if (
            remoteMod &&
            (!params.expectedModifiedTime || remoteMod !== params.expectedModifiedTime)
          ) {
            const remote = await adapter.loadDb(params.fileId);
            snapshotToBackup = remote.data;
          }
        } catch {
          // 원격 조회 실패 시 로컬 데이터 대피로 폴백
        }
      }
      if (snapshotToBackup) {
        const preRestoreName = `theater_db_pre_restore_${formatBackupDateTimeStamp(now)}.json`;
        await adapter.createBackup(snapshotToBackup, preRestoreName);
      }

      const restored: TheaterDatabase = {
        ...restoredRaw,
        metadata: {
          ...restoredRaw.metadata,
          lastModifiedAt: now.toISOString(),
        },
      };

      const saved = await adapter.saveDb(params.fileId, restored, null);
      return {
        fileId: saved.fileId,
        modifiedTime: saved.modifiedTime,
        savedData: restored,
        autoBackupCreated: null,
      };
    });
  }
}

export const syncEngine = new SyncEngine();
