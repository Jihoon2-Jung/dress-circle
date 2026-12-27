import type { TheaterDatabase, TheaterEmbeddingIndex } from '@/types/schema';
import { parseTheaterDatabase, parseTheaterEmbeddingIndex } from '@/types/validation';
import { ensureAccessToken, invalidateAuthToken, isNativeAuth } from '@/services/auth/googleAuth';
import {
  AuthRequiredError,
  ConflictError,
  FileNotFoundError,
  type BackupSnapshot,
  type RemoteFileMeta,
  type StorageAdapter,
} from './types';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

const ROOT_FOLDER_NAME = 'JH_Dress_Circle';
const BACKUP_FOLDER_NAME = 'backups';
const PHOTO_FOLDER_NAME = 'photos';
const DB_FILE_NAME = 'theater_db.json';
const EMBEDDINGS_FILE_NAME = 'theater_embeddings.json';
const APP_PROP_KEY = 'jhApp';
const APP_PROP_VAL = 'dress-circle';

interface DriveFileItem {
  id: string;
  name: string;
  modifiedTime?: string;
  createdTime?: string;
  size?: string;
}

const MAX_TRANSIENT_RETRIES = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 500;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(10_000, Math.round(seconds * 1000));
  }
  return null;
}

export class GoogleDriveAdapter implements StorageAdapter {
  private readonly retryBaseDelayMs: number;
  private workspaceIds: {
    rootFolderId: string;
    backupFolderId: string;
    photoFolderId: string;
  } | null = null;
  private workspacePromise: Promise<{
    rootFolderId: string;
    backupFolderId: string;
    photoFolderId: string;
  }> | null = null;

  constructor(options?: { retryBaseDelayMs?: number }) {
    this.retryBaseDelayMs = options?.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  }

  private async fetchDrive(
    url: string,
    init: RequestInit = {},
    retried = false,
    options?: { allowNotFound?: boolean },
    transientAttempt = 0,
  ): Promise<Response> {
    const token = await ensureAccessToken();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(url, { ...init, headers });
    if (response.status === 401) {
      if (isNativeAuth() && !retried) {
        await ensureAccessToken({ forceRefresh: true });
        return this.fetchDrive(url, init, true, options, transientAttempt);
      }
      invalidateAuthToken();
      throw new AuthRequiredError('구글 인증이 만료되었습니다. 1클릭 재인증을 진행해 주세요.');
    }
    if (options?.allowNotFound && response.status === 404) {
      return response;
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      const isTransientStatus =
        response.status === 429 ||
        response.status === 500 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504 ||
        (response.status === 403 && /rateLimitExceeded|userRateLimitExceeded/i.test(detail));

      if (isTransientStatus && transientAttempt < MAX_TRANSIENT_RETRIES) {
        const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('Retry-After') ?? null);
        const delayMs = retryAfterMs ?? this.retryBaseDelayMs * 2 ** transientAttempt;
        if (delayMs > 0) {
          await sleepMs(delayMs);
        }
        return this.fetchDrive(url, init, retried, options, transientAttempt + 1);
      }

      throw new Error(`Google Drive API 오류 (${response.status}): ${detail || response.statusText}`);
    }
    return response;
  }

  private async findFolder(name: string, parentId?: string): Promise<string | null> {
    const parentClause = parentId ? `'${parentId}' in parents` : `'root' in parents`;
    const taggedQ = [
      `name = '${name}'`,
      `mimeType = '${FOLDER_MIME}'`,
      'trashed = false',
      parentClause,
      `appProperties has { key='${APP_PROP_KEY}' and value='${APP_PROP_VAL}' }`,
    ].join(' and ');

    const taggedParams = new URLSearchParams({
      q: taggedQ,
      fields: 'files(id,name,createdTime,modifiedTime)',
      orderBy: 'createdTime asc',
      pageSize: '5',
    });
    const taggedRes = await this.fetchDrive(`${DRIVE_API_BASE}/files?${taggedParams}`);
    const taggedJson = (await taggedRes.json()) as { files?: DriveFileItem[] };
    if (taggedJson.files && taggedJson.files.length > 0) {
      return taggedJson.files[0].id;
    }

    const fallbackQ = [
      `name = '${name}'`,
      `mimeType = '${FOLDER_MIME}'`,
      'trashed = false',
      parentClause,
    ].join(' and ');
    const fallbackParams = new URLSearchParams({
      q: fallbackQ,
      fields: 'files(id,name,createdTime,modifiedTime)',
      orderBy: 'createdTime asc',
      pageSize: '5',
    });
    const fallbackRes = await this.fetchDrive(`${DRIVE_API_BASE}/files?${fallbackParams}`);
    const fallbackJson = (await fallbackRes.json()) as { files?: DriveFileItem[] };
    return fallbackJson.files?.[0]?.id ?? null;
  }

  private async createFolder(name: string, parentId?: string): Promise<string> {
    const metadata: Record<string, unknown> = {
      name,
      mimeType: FOLDER_MIME,
      appProperties: { [APP_PROP_KEY]: APP_PROP_VAL },
    };
    if (parentId) {
      metadata.parents = [parentId];
    }
    const res = await this.fetchDrive(`${DRIVE_API_BASE}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    });
    const created = (await res.json()) as { id: string };
    return created.id;
  }

  async ensureWorkspace(): Promise<{
    rootFolderId: string;
    backupFolderId: string;
    photoFolderId: string;
  }> {
    if (this.workspaceIds) return this.workspaceIds;
    if (this.workspacePromise) return this.workspacePromise;

    const task = (async () => {
      const rootFolderId =
        (await this.findFolder(ROOT_FOLDER_NAME)) ?? (await this.createFolder(ROOT_FOLDER_NAME));

      const [backupFolderId, photoFolderId] = await Promise.all([
        this.findFolder(BACKUP_FOLDER_NAME, rootFolderId).then(
          (id) => id ?? this.createFolder(BACKUP_FOLDER_NAME, rootFolderId),
        ),
        this.findFolder(PHOTO_FOLDER_NAME, rootFolderId).then(
          (id) => id ?? this.createFolder(PHOTO_FOLDER_NAME, rootFolderId),
        ),
      ]);

      this.workspaceIds = { rootFolderId, backupFolderId, photoFolderId };
      return this.workspaceIds;
    })();

    this.workspacePromise = task;
    try {
      return await task;
    } finally {
      if (this.workspacePromise === task) {
        this.workspacePromise = null;
      }
    }
  }

  resetWorkspaceCache(): void {
    this.workspaceIds = null;
    this.workspacePromise = null;
  }

  private async findNamedFileInRoot(fileName: string): Promise<RemoteFileMeta | null> {
    const { rootFolderId } = await this.ensureWorkspace();
    const q = [
      `name = '${fileName}'`,
      `'${rootFolderId}' in parents`,
      'trashed = false',
    ].join(' and ');
    const params = new URLSearchParams({
      q,
      fields: 'files(id,name,modifiedTime)',
      orderBy: 'modifiedTime desc',
      pageSize: '5',
    });
    const res = await this.fetchDrive(`${DRIVE_API_BASE}/files?${params}`);
    const json = (await res.json()) as { files?: DriveFileItem[] };
    const files = json.files ?? [];
    if (files.length === 0) return null;
    const latest = files[0];
    return {
      fileId: latest.id,
      modifiedTime: latest.modifiedTime ?? new Date().toISOString(),
    };
  }

  async findDbFile(): Promise<RemoteFileMeta | null> {
    return this.findNamedFileInRoot(DB_FILE_NAME);
  }

  async findEmbeddingsFile(): Promise<RemoteFileMeta | null> {
    return this.findNamedFileInRoot(EMBEDDINGS_FILE_NAME);
  }

  async getFileModifiedTime(fileId: string): Promise<string> {
    const res = await this.fetchDrive(
      `${DRIVE_API_BASE}/files/${fileId}?fields=modifiedTime,trashed`,
      {},
      false,
      { allowNotFound: true },
    );
    if (res.status === 404) {
      throw new FileNotFoundError(fileId);
    }
    const meta = (await res.json()) as { modifiedTime: string; trashed?: boolean };
    if (meta.trashed) {
      throw new FileNotFoundError(fileId);
    }
    return meta.modifiedTime;
  }

  async loadDb(fileId: string): Promise<{ data: TheaterDatabase; modifiedTime: string }> {
    const modifiedTime = await this.getFileModifiedTime(fileId);
    const contentRes = await this.fetchDrive(`${DRIVE_API_BASE}/files/${fileId}?alt=media`);
    const raw = (await contentRes.json()) as unknown;
    const data = parseTheaterDatabase(raw);
    return { data, modifiedTime };
  }

  async loadEmbeddings(
    fileId: string,
  ): Promise<{ index: TheaterEmbeddingIndex; modifiedTime: string }> {
    const modifiedTime = await this.getFileModifiedTime(fileId);
    const contentRes = await this.fetchDrive(`${DRIVE_API_BASE}/files/${fileId}?alt=media`);
    const raw = (await contentRes.json()) as unknown;
    const index = parseTheaterEmbeddingIndex(raw);
    return { index, modifiedTime };
  }

  private buildMultipartBody(
    metadata: Record<string, unknown>,
    jsonString: string,
    boundary: string,
  ): string {
    return [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(metadata),
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      jsonString,
      `--${boundary}--`,
    ].join('\r\n');
  }

  async saveDb(
    fileId: string | null,
    data: TheaterDatabase,
    expectedModifiedTime: string | null,
  ): Promise<{ fileId: string; modifiedTime: string }> {
    const validated = parseTheaterDatabase(data);
    const jsonString = JSON.stringify(validated, null, 2);

    if (fileId) {
      const remoteModifiedTime = await this.getFileModifiedTime(fileId);
      if (expectedModifiedTime !== null && remoteModifiedTime !== expectedModifiedTime) {
        throw new ConflictError(fileId, expectedModifiedTime, remoteModifiedTime);
      }

      const res = await this.fetchDrive(
        `${DRIVE_UPLOAD_BASE}/files/${fileId}?uploadType=media&fields=id,modifiedTime`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json; charset=UTF-8' },
          body: jsonString,
        },
        false,
        { allowNotFound: true },
      );
      if (res.status === 404) {
        throw new FileNotFoundError(fileId);
      }
      const updated = (await res.json()) as { id: string; modifiedTime: string };
      return { fileId: updated.id, modifiedTime: updated.modifiedTime };
    }

    const existing = await this.findDbFile();
    if (existing) {
      if (expectedModifiedTime !== null && existing.modifiedTime !== expectedModifiedTime) {
        throw new ConflictError(existing.fileId, expectedModifiedTime, existing.modifiedTime);
      }
      const res = await this.fetchDrive(
        `${DRIVE_UPLOAD_BASE}/files/${existing.fileId}?uploadType=media&fields=id,modifiedTime`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json; charset=UTF-8' },
          body: jsonString,
        },
      );
      const updated = (await res.json()) as { id: string; modifiedTime: string };
      return { fileId: updated.id, modifiedTime: updated.modifiedTime };
    }

    const { rootFolderId } = await this.ensureWorkspace();
    const boundary = `jh_dress_circle_${Date.now()}`;
    const body = this.buildMultipartBody(
      {
        name: DB_FILE_NAME,
        mimeType: 'application/json',
        parents: [rootFolderId],
        appProperties: { [APP_PROP_KEY]: APP_PROP_VAL },
      },
      jsonString,
      boundary,
    );

    const res = await this.fetchDrive(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,modifiedTime`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    const created = (await res.json()) as { id: string; modifiedTime: string };
    return { fileId: created.id, modifiedTime: created.modifiedTime };
  }

  async saveEmbeddings(
    fileId: string | null,
    index: TheaterEmbeddingIndex,
  ): Promise<{ fileId: string; modifiedTime: string }> {
    const validated = parseTheaterEmbeddingIndex(index);
    const jsonString = JSON.stringify(validated);

    const targetId = fileId ?? (await this.findEmbeddingsFile())?.fileId ?? null;
    if (targetId) {
      const res = await this.fetchDrive(
        `${DRIVE_UPLOAD_BASE}/files/${targetId}?uploadType=media&fields=id,modifiedTime`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json; charset=UTF-8' },
          body: jsonString,
        },
        false,
        { allowNotFound: true },
      );
      if (res.status !== 404) {
        const updated = (await res.json()) as { id: string; modifiedTime: string };
        return { fileId: updated.id, modifiedTime: updated.modifiedTime };
      }
    }

    const { rootFolderId } = await this.ensureWorkspace();
    const boundary = `jh_dress_embed_${Date.now()}`;
    const body = this.buildMultipartBody(
      {
        name: EMBEDDINGS_FILE_NAME,
        mimeType: 'application/json',
        parents: [rootFolderId],
        appProperties: { [APP_PROP_KEY]: APP_PROP_VAL, jhKind: 'embeddings' },
      },
      jsonString,
      boundary,
    );

    const res = await this.fetchDrive(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,modifiedTime`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    const created = (await res.json()) as { id: string; modifiedTime: string };
    return { fileId: created.id, modifiedTime: created.modifiedTime };
  }

  async createBackup(data: TheaterDatabase, fileName: string): Promise<BackupSnapshot> {
    const validated = parseTheaterDatabase(data);
    const { backupFolderId } = await this.ensureWorkspace();
    const jsonString = JSON.stringify(validated, null, 2);
    const boundary = `jh_dress_backup_${Date.now()}`;

    const body = this.buildMultipartBody(
      {
        name: fileName,
        mimeType: 'application/json',
        parents: [backupFolderId],
        appProperties: { [APP_PROP_KEY]: APP_PROP_VAL, jhKind: 'backup' },
      },
      jsonString,
      boundary,
    );

    const res = await this.fetchDrive(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,createdTime,size`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    const created = (await res.json()) as DriveFileItem;
    return {
      fileId: created.id,
      name: created.name,
      createdTime: created.createdTime ?? new Date().toISOString(),
      sizeBytes: created.size ? Number(created.size) : new Blob([jsonString]).size,
    };
  }

  async listBackups(): Promise<BackupSnapshot[]> {
    const { backupFolderId } = await this.ensureWorkspace();
    const q = [`'${backupFolderId}' in parents`, 'trashed = false'].join(' and ');
    const results: BackupSnapshot[] = [];
    let pageToken: string | undefined;

    for (let page = 0; page < 5; page += 1) {
      const params = new URLSearchParams({
        q,
        fields: 'nextPageToken,files(id,name,createdTime,size)',
        orderBy: 'createdTime desc',
        pageSize: '100',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const res = await this.fetchDrive(`${DRIVE_API_BASE}/files?${params}`);
      const json = (await res.json()) as { files?: DriveFileItem[]; nextPageToken?: string };
      for (const f of json.files ?? []) {
        results.push({
          fileId: f.id,
          name: f.name,
          createdTime: f.createdTime ?? '',
          sizeBytes: f.size ? Number(f.size) : undefined,
        });
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }

    return results;
  }

  async loadBackup(fileId: string): Promise<TheaterDatabase> {
    const res = await this.fetchDrive(`${DRIVE_API_BASE}/files/${fileId}?alt=media`);
    const raw = (await res.json()) as unknown;
    return parseTheaterDatabase(raw);
  }

  async uploadPhoto(blob: Blob, fileName: string): Promise<{ fileId: string }> {
    const { photoFolderId } = await this.ensureWorkspace();
    const mimeType = blob.type || 'image/webp';
    const boundary = `jh_dress_photo_${Date.now()}`;
    const metadata = {
      name: fileName,
      mimeType,
      parents: [photoFolderId],
      appProperties: { [APP_PROP_KEY]: APP_PROP_VAL, jhKind: 'photo' },
    };

    const body = new Blob(
      [
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
        JSON.stringify(metadata),
        `\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
        blob,
        `\r\n--${boundary}--`,
      ],
      { type: `multipart/related; boundary=${boundary}` },
    );

    const res = await this.fetchDrive(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    const created = (await res.json()) as { id: string };
    return { fileId: created.id };
  }

  async downloadPhoto(fileId: string): Promise<Blob> {
    const res = await this.fetchDrive(`${DRIVE_API_BASE}/files/${fileId}?alt=media`);
    return res.blob();
  }

  async deletePhoto(fileId: string): Promise<void> {
    await this.fetchDrive(
      `${DRIVE_API_BASE}/files/${fileId}`,
      { method: 'DELETE' },
      false,
      { allowNotFound: true },
    );
  }
}

export const sharedGoogleDriveAdapter = new GoogleDriveAdapter();
