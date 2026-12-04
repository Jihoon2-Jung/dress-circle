import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  Download,
  FolderUp,
  HardDrive,
  History,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { hasGoogleClientId } from '@/services/auth/googleAuth';
import {
  getDefaultWorkerUrlFromEnv,
  getStoredWorkerClientKey,
  setStoredWorkerClientKey,
  testEmbeddingWorker,
  type WorkerConnectionTestResult,
} from '@/services/search/embeddingClient';
import { compactText } from '@/services/search/hybridSearch';
import type { BackupSnapshot } from '@/services/storage/types';
import { useTheaterStore } from '@/store/useTheaterStore';
import { parseTheaterDatabase } from '@/types/validation';

export function SettingsPage() {
  const db = useTheaterStore((s) => s.db);
  const embeddingIndex = useTheaterStore((s) => s.embeddingIndex);
  const storageMode = useTheaterStore((s) => s.storageMode);
  const syncStatus = useTheaterStore((s) => s.syncStatus);
  const embeddingProgress = useTheaterStore((s) => s.embeddingProgress);
  const photoBundleProgress = useTheaterStore((s) => s.photoBundleProgress);

  const connectGoogleDrive = useTheaterStore((s) => s.connectGoogleDrive);
  const reauthenticateGoogle = useTheaterStore((s) => s.reauthenticateGoogle);
  const pullFromRemote = useTheaterStore((s) => s.pullFromRemote);
  const flushPendingChanges = useTheaterStore((s) => s.flushPendingChanges);
  const signOutAndReset = useTheaterStore((s) => s.signOutAndReset);
  const exportDatabaseJson = useTheaterStore((s) => s.exportDatabaseJson);
  const importDatabase = useTheaterStore((s) => s.importDatabase);
  const setEmbeddingWorkerUrl = useTheaterStore((s) => s.setEmbeddingWorkerUrl);
  const syncAllEmbeddings = useTheaterStore((s) => s.syncAllEmbeddings);
  const getEmbeddingStats = useTheaterStore((s) => s.getEmbeddingStats);
  const listBackups = useTheaterStore((s) => s.listBackups);
  const createManualBackup = useTheaterStore((s) => s.createManualBackup);
  const restoreBackup = useTheaterStore((s) => s.restoreBackup);
  const uploadPhotoBundle = useTheaterStore((s) => s.uploadPhotoBundle);
  const showToast = useTheaterStore((s) => s.showToast);

  const reviews = db?.reviews ?? [];

  // Worker 설정 상태
  const [workerUrlInput, setWorkerUrlInput] = useState(
    () => db?.metadata.embeddingWorkerUrl ?? getDefaultWorkerUrlFromEnv() ?? '',
  );
  const [clientKeyInput, setClientKeyInput] = useState(() => getStoredWorkerClientKey());
  const [testingWorker, setTestingWorker] = useState(false);
  const [workerTestResult, setWorkerTestResult] = useState<WorkerConnectionTestResult | null>(null);
  const [embeddingStats, setEmbeddingStats] = useState<{
    total: number;
    synced: number;
    staleOrMissingIds: string[];
  }>({ total: reviews.length, synced: 0, staleOrMissingIds: [] });

  // 백업 상태
  const [backups, setBackups] = useState<BackupSnapshot[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupSnapshot | null>(null);
  const [restoring, setRestoring] = useState(false);

  // Import 상태
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [pendingImportPayload, setPendingImportPayload] = useState<{
    raw: unknown;
    count: number;
    fileName: string;
  } | null>(null);
  const [importing, setImporting] = useState(false);

  // 초기화 다이얼로그
  const [signOutDialogOpen, setSignOutDialogOpen] = useState(false);

  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const bundleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setWorkerUrlInput(db?.metadata.embeddingWorkerUrl ?? getDefaultWorkerUrlFromEnv() ?? '');
  }, [db?.metadata.embeddingWorkerUrl]);

  useEffect(() => {
    let active = true;
    void getEmbeddingStats().then((stats) => {
      if (active) setEmbeddingStats(stats);
    });
    return () => {
      active = false;
    };
  }, [reviews, embeddingIndex, getEmbeddingStats]);

  const handleLoadBackups = async () => {
    setLoadingBackups(true);
    try {
      const list = await listBackups();
      setBackups(list);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '백업 목록 조회 실패', 'danger');
    } finally {
      setLoadingBackups(false);
    }
  };

  // 중복 날짜+작품 및 사진 번들 대기 수 계산
  const integrityReport = useMemo(() => {
    const groups = new Map<string, typeof reviews>();
    let pendingBundlePhotos = 0;
    for (const r of reviews) {
      const key = `${r.watchedDate}::${compactText(r.title)}`;
      const list = groups.get(key) ?? [];
      list.push(r);
      groups.set(key, list);

      for (const fid of r.photoFileIds ?? []) {
        if (fid.startsWith('bundle:')) pendingBundlePhotos += 1;
      }
    }
    const duplicates = Array.from(groups.values()).filter((list) => list.length >= 2);
    return { duplicates, pendingBundlePhotos };
  }, [reviews]);

  const handleExportJson = () => {
    const json = exportDatabaseJson();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `theater_db_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('theater_db.json 파일을 내보냈습니다.', 'ok');
  };

  const handleSelectJsonFile = async (file: File) => {
    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      const parsed = parseTheaterDatabase(raw);
      setPendingImportPayload({ raw, count: parsed.reviews.length, fileName: file.name });
    } catch (err) {
      showToast(
        err instanceof Error ? `JSON 검증 실패: ${err.message}` : '올바른 theater_db.json이 아닙니다.',
        'danger',
      );
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImportPayload) return;
    setImporting(true);
    try {
      const res = await importDatabase(pendingImportPayload.raw, importMode);
      showToast(
        importMode === 'replace'
          ? `총 ${res.totalCount}건으로 전체 덮어쓰기를 완료했습니다.`
          : `신규 ${res.addedCount}건을 병합했습니다. (총 ${res.totalCount}건)`,
        'ok',
      );
      setPendingImportPayload(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '가져오기에 실패했습니다.', 'danger');
    } finally {
      setImporting(false);
    }
  };

  const handleUploadPhotoBundleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    try {
      const res = await uploadPhotoBundle(files);
      if (res.uploadedCount === 0) {
        showToast('선택한 파일 중 연결 대기 중인 사진 번들 항목이 없습니다.', 'warn');
      } else {
        const missingNote =
          res.missingFiles.length > 0 ? ` (미일치 ${res.missingFiles.length}건)` : '';
        showToast(
          `사진 ${res.uploadedCount}장 업로드 및 ${res.linkedReviewCount}편 후기 연결 완료${missingNote}`,
          'ok',
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '사진 번들 업로드 실패', 'danger');
    }
  };

  const handleSaveWorkerConfig = async () => {
    try {
      setStoredWorkerClientKey(clientKeyInput);
      await setEmbeddingWorkerUrl(workerUrlInput.trim() || null);
      showToast('Workers AI 프록시 설정을 저장했습니다.', 'ok');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'URL 형식을 확인해 주세요.', 'danger');
    }
  };

  const handleTestWorker = async () => {
    if (!workerUrlInput.trim()) {
      showToast('먼저 Worker 엔드포인트 URL을 입력해 주세요.', 'warn');
      return;
    }
    setTestingWorker(true);
    setWorkerTestResult(null);
    try {
      setStoredWorkerClientKey(clientKeyInput);
      const result = await testEmbeddingWorker(workerUrlInput.trim(), {
        clientKey: clientKeyInput.trim() || undefined,
      });
      setWorkerTestResult(result);
      showToast(
        result.ok
          ? `@cf/baai/bge-m3 연결 성공 (${result.dims}차원, ${result.latencyMs}ms)`
          : result.message || '연결 실패',
        result.ok ? 'ok' : 'danger',
      );
    } finally {
      setTestingWorker(false);
    }
  };

  const handleSyncAllEmbeddings = async () => {
    try {
      if (workerUrlInput.trim() !== (db?.metadata.embeddingWorkerUrl ?? '')) {
        await setEmbeddingWorkerUrl(workerUrlInput.trim() || null);
      }
      setStoredWorkerClientKey(clientKeyInput);
      const res = await syncAllEmbeddings();
      showToast(
        `임베딩 갱신 완료: 신규/변경 ${res.generatedCount}건 생성, ${res.skippedCount}건 유지`,
        'ok',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '임베딩 일괄 갱신 실패', 'danger');
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      await restoreBackup(restoreTarget.fileId);
      setRestoreTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '백업 복원에 실패했습니다.', 'danger');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold tracking-tight text-primary sm:text-xl">
          설정 및 AI 검색 관리
        </h1>
        <p className="mt-0.5 text-xs text-secondary">
          Google Drive 클라우드 동기화, 백업·복원, JSON·사진 이관 및 Cloudflare Workers AI 프록시를 관리합니다.
        </p>
      </div>

      {/* 1. 저장소 & 백업 관리 */}
      <section className="space-y-4 rounded-2xl border border-subtle bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {storageMode === 'google_drive' ? (
              <Cloud className="h-5 w-5 text-velvet" />
            ) : (
              <HardDrive className="h-5 w-5 text-spotlight" />
            )}
            <div>
              <h2 className="text-sm font-bold text-primary">
                {storageMode === 'google_drive'
                  ? 'Google Drive 동기화 (JH_Dress_Circle/)'
                  : '로컬 테스트 모드 (브라우저 IndexedDB)'}
              </h2>
              <p className="text-[11px] text-secondary tabular-nums">
                마지막 백업: {db?.metadata.lastBackupAt?.slice(0, 10) ?? '기록 없음'} · 총{' '}
                {reviews.length}편
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {storageMode === 'google_drive' ? (
              <>
                {syncStatus === 'auth_required' && (
                  <button
                    type="button"
                    onClick={() => void reauthenticateGoogle()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-status-warn px-3 py-1.5 text-xs font-bold text-white"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    구글 재인증
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void pullFromRemote()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3 py-1.5 text-xs font-bold text-primary hover:bg-canvas"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  원격 동기화
                </button>
                <button
                  type="button"
                  onClick={() => void flushPendingChanges()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-3 py-1.5 text-xs font-bold text-white hover:bg-velvet-hover"
                >
                  지금 저장
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={!hasGoogleClientId()}
                onClick={() =>
                  void connectGoogleDrive().catch((err) =>
                    showToast(err instanceof Error ? err.message : 'Google 연결 실패', 'danger'),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-3.5 py-1.5 text-xs font-bold text-white hover:bg-velvet-hover disabled:opacity-45"
              >
                <Cloud className="h-3.5 w-3.5" />
                Google Drive로 연결 전환
              </button>
            )}
          </div>
        </div>

        {/* 백업 스냅샷 목록 */}
        <div className="space-y-2.5 border-t border-subtle pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-primary">
              <History className="h-4 w-4 text-velvet" />
              백업 스냅샷 (주간 자동 + 수동 백업)
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void createManualBackup().then(() => handleLoadBackups())}
                className="rounded-xl border border-subtle bg-elevated px-3 py-1.5 text-xs font-bold text-primary hover:bg-canvas"
              >
                수동 백업 생성
              </button>
              <button
                type="button"
                disabled={loadingBackups}
                onClick={() => void handleLoadBackups()}
                className="rounded-xl border border-subtle bg-surface px-3 py-1.5 text-xs font-semibold text-secondary hover:text-primary"
              >
                {loadingBackups ? '불러오는 중...' : '스냅샷 목록 조회'}
              </button>
            </div>
          </div>

          {backups.length > 0 && (
            <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-xl border border-subtle bg-canvas/50 p-2.5">
              {backups.map((snap) => (
                <div
                  key={snap.fileId}
                  className="flex items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-primary">{snap.name}</div>
                    <div className="text-[11px] tabular-nums text-muted">
                      {snap.createdTime.slice(0, 19).replace('T', ' ')}
                      {snap.sizeBytes ? ` · ${(snap.sizeBytes / 1024).toFixed(1)} KB` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRestoreTarget(snap)}
                    className="shrink-0 rounded-lg border border-velvet/35 bg-velvet/10 px-2.5 py-1 text-[11px] font-bold text-velvet hover:bg-velvet hover:text-white"
                  >
                    복원
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 2. JSON Import/Export & 인스타 사진 번들 일괄 업로드 */}
      <section className="space-y-4 rounded-2xl border border-subtle bg-surface p-5 shadow-card">
        <div className="flex items-center gap-2">
          <Database className="h-5 w-5 text-velvet" />
          <h2 className="text-sm font-bold text-primary">데이터 가져오기 · 내보내기 & 사진 번들</h2>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2.5 rounded-xl border border-subtle bg-canvas/60 p-4">
            <h3 className="text-xs font-bold text-primary">theater_db.json 가져오기</h3>
            <div className="flex gap-2 text-xs">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'merge'}
                  onChange={() => setImportMode('merge')}
                  className="accent-velvet"
                />
                <span>신규 병합 (중복 제외)</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'replace'}
                  onChange={() => setImportMode('replace')}
                  className="accent-velvet"
                />
                <span>전체 덮어쓰기</span>
              </label>
            </div>

            <button
              type="button"
              onClick={() => jsonInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-3.5 py-2 text-xs font-bold text-white hover:bg-velvet-hover"
            >
              <Upload className="h-3.5 w-3.5" />
              JSON 파일 선택
            </button>
            <input
              ref={jsonInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleSelectJsonFile(f);
                e.target.value = '';
              }}
            />
          </div>

          <div className="flex flex-col justify-between space-y-2.5 rounded-xl border border-subtle bg-canvas/60 p-4">
            <div>
              <h3 className="text-xs font-bold text-primary">theater_db.json 내보내기</h3>
              <p className="mt-1 text-[11px] text-secondary">
                현재 저장된 전체 관극 기록을 표준 JSON 파일로 다운로드합니다.
              </p>
            </div>
            <div>
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-surface px-3.5 py-2 text-xs font-bold text-primary hover:bg-elevated"
              >
                <Download className="h-3.5 w-3.5" />
                JSON 다운로드
              </button>
            </div>
          </div>
        </div>

        {/* M5 인스타 사진 번들 일괄 업로드 */}
        <div className="space-y-2.5 rounded-xl border border-subtle bg-elevated/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-bold text-primary">
                <FolderUp className="h-4 w-4 text-spotlight" />
                인스타 이관 사진 번들 일괄 업로드 (1024px WebP)
              </h3>
              <p className="mt-0.5 text-[11px] text-secondary">
                이관 스크립트(
                <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px]">
                  instagram_theater_importer.py
                </code>
                )로 생성한{' '}
                <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px]">
                  photo_bundle/
                </code>{' '}
                안의{' '}
                <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px]">.webp</code>{' '}
                파일들을 한 번에 선택하면 Google Drive{' '}
                <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px]">
                  photos/
                </code>
                에 업로드하고 각 후기에 자동 연결합니다.
              </p>
            </div>

            <span className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-bold tabular-nums text-secondary">
              연결 대기 사진: {integrityReport.pendingBundlePhotos}장
            </span>
          </div>

          {photoBundleProgress.running && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-semibold text-primary tabular-nums">
                <span>사진 업로드 중...</span>
                <span>
                  {photoBundleProgress.completed} / {photoBundleProgress.total}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface">
                <div
                  style={{
                    width: `${
                      photoBundleProgress.total > 0
                        ? Math.round(
                            (photoBundleProgress.completed / photoBundleProgress.total) * 100,
                          )
                        : 0
                    }%`,
                  }}
                  className="h-full rounded-full bg-spotlight transition-all"
                />
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={photoBundleProgress.running}
            onClick={() => bundleInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-surface px-3.5 py-2 text-xs font-bold text-primary hover:bg-canvas disabled:opacity-50"
          >
            <FolderUp className="h-3.5 w-3.5" />
            photo_bundle WebP 파일 일괄 선택
          </button>
          <input
            ref={bundleInputRef}
            type="file"
            accept="image/webp,image/jpeg,image/png"
            multiple
            className="hidden"
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []);
              if (list.length > 0) void handleUploadPhotoBundleFiles(list);
              e.target.value = '';
            }}
          />
        </div>
      </section>

      {/* 3. Cloudflare Workers AI (@cf/baai/bge-m3) 맥락 검색 관리 */}
      <section className="space-y-4 rounded-2xl border border-subtle bg-surface p-5 shadow-card">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-spotlight" />
          <div>
            <h2 className="text-sm font-bold text-primary">
              맥락 추천 검색 설정 (Cloudflare Workers AI · bge-m3)
            </h2>
            <p className="text-[11px] text-secondary">
              무상태(Zero-Storage) 프록시 URL을 연결하면 문장형 검색과 유사 관극 추천이 활성화됩니다.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="worker-url" className="block text-xs font-bold text-primary">
              Worker 엔드포인트 URL
            </label>
            <input
              id="worker-url"
              type="url"
              value={workerUrlInput}
              onChange={(e) => setWorkerUrlInput(e.target.value)}
              placeholder="https://jh-dress-circle-embed.your-sub.workers.dev"
              className="w-full rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2 text-xs text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="worker-client-key" className="block text-xs font-bold text-primary">
              X-App-Client-Key (선택 · 이 기기 로컬에만 보관)
            </label>
            <input
              id="worker-client-key"
              type="password"
              value={clientKeyInput}
              onChange={(e) => setClientKeyInput(e.target.value)}
              placeholder="Worker에 APP_CLIENT_KEY Secret 설정 시 입력"
              className="w-full rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2 text-xs text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSaveWorkerConfig()}
            className="rounded-xl bg-velvet px-3.5 py-2 text-xs font-bold text-white hover:bg-velvet-hover"
          >
            프록시 설정 저장
          </button>

          <button
            type="button"
            disabled={testingWorker}
            onClick={() => void handleTestWorker()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:bg-canvas disabled:opacity-50"
          >
            {testingWorker ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Test @cf/baai/bge-m3
          </button>

          {workerTestResult && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                workerTestResult.ok
                  ? 'bg-status-ok/15 text-status-ok'
                  : 'bg-status-danger/15 text-status-danger'
              }`}
            >
              {workerTestResult.ok ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  연결 정상 ({workerTestResult.dims}d · {workerTestResult.latencyMs}ms)
                </>
              ) : (
                <>
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {workerTestResult.message}
                </>
              )}
            </span>
          )}
        </div>

        {/* 임베딩 인덱스 현황 & 일괄 갱신 */}
        <div className="space-y-3 rounded-xl border border-subtle bg-canvas/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs">
              <span className="font-bold text-primary">임베딩 인덱스 상태: </span>
              <span className="tabular-nums text-secondary">
                전체 {embeddingStats.total}건 중{' '}
                <strong className="text-status-ok">{embeddingStats.synced}건</strong> 완료 (미생성·변경{' '}
                <strong
                  className={
                    embeddingStats.staleOrMissingIds.length > 0
                      ? 'text-status-warn'
                      : 'text-secondary'
                  }
                >
                  {embeddingStats.staleOrMissingIds.length}건
                </strong>
                )
              </span>
            </div>

            <button
              type="button"
              disabled={embeddingProgress.running || !workerUrlInput.trim() || reviews.length === 0}
              onClick={() => void handleSyncAllEmbeddings()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-spotlight px-3.5 py-2 text-xs font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              {embeddingProgress.running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              미생성/변경분 임베딩 일괄 갱신
            </button>
          </div>

          {embeddingProgress.running && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-semibold tabular-nums text-primary">
                <span>배치 임베딩 생성 중...</span>
                <span>
                  {embeddingProgress.completed} / {embeddingProgress.total}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-elevated">
                <div
                  style={{
                    width: `${
                      embeddingProgress.total > 0
                        ? Math.round((embeddingProgress.completed / embeddingProgress.total) * 100)
                        : 0
                    }%`,
                  }}
                  className="h-full rounded-full bg-spotlight transition-all"
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 4. 중복 / 정합성 점검 도구 */}
      <section className="space-y-3 rounded-2xl border border-subtle bg-surface p-5 shadow-card">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-status-ok" />
          <h2 className="text-sm font-bold text-primary">중복 · 정합성 점검</h2>
        </div>

        <div className="grid gap-3 text-xs sm:grid-cols-2">
          <div className="rounded-xl border border-subtle bg-canvas/60 p-3.5">
            <div className="font-bold text-primary">동일 날짜 + 작품 중복 후보</div>
            {integrityReport.duplicates.length === 0 ? (
              <p className="mt-1 text-status-ok">중복 의심 항목이 없습니다.</p>
            ) : (
              <ul className="mt-1.5 space-y-1 text-status-warn">
                {integrityReport.duplicates.map((group) => (
                  <li key={group[0].id} className="tabular-nums">
                    • {group[0].watchedDate} — {group[0].title} ({group.length}건)
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-subtle bg-canvas/60 p-3.5">
            <div className="font-bold text-primary">미임베딩 / 본문 변경 항목</div>
            <p className="mt-1 tabular-nums text-secondary">
              {embeddingStats.staleOrMissingIds.length === 0
                ? '모든 관극 후기가 최신 벡터로 동기화되어 있습니다.'
                : `${embeddingStats.staleOrMissingIds.length}편의 임베딩 생성이 대기 중입니다.`}
            </p>
          </div>
        </div>
      </section>

      {/* 5. 로그아웃 및 로컬 캐시 초기화 */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-status-danger/30 bg-surface p-5 shadow-card">
        <div>
          <h2 className="text-sm font-bold text-status-danger">로그아웃 및 로컬 캐시 초기화</h2>
          <p className="mt-0.5 text-xs text-secondary">
            브라우저에 캐시된 관극 데이터·임베딩·임시저장·사진 캐시를 모두 비우고 초기 화면으로 돌아갑니다. (Google Drive 원본은 유지)
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSignOutDialogOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-status-danger/40 bg-status-danger/10 px-4 py-2 text-xs font-bold text-status-danger hover:bg-status-danger hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" />
          초기화
        </button>
      </section>

      {/* 가져오기 확인 모달 */}
      <ConfirmDialog
        open={Boolean(pendingImportPayload)}
        title={importMode === 'replace' ? '전체 데이터 덮어쓰기 확인' : '관극 후기 일괄 병합 확인'}
        message={
          pendingImportPayload
            ? `파일: ${pendingImportPayload.fileName} (${pendingImportPayload.count}편)\n${
                importMode === 'replace'
                  ? '기존 목록을 모두 대체합니다. 계속할까요?'
                  : '기존 ID 및 인스타 postKey와 겹치지 않는 신규 후기만 추가합니다.'
              }`
            : ''
        }
        confirmLabel={importMode === 'replace' ? '덮어쓰기 실행' : '병합 실행'}
        tone={importMode === 'replace' ? 'danger' : 'primary'}
        busy={importing}
        onConfirm={handleConfirmImport}
        onCancel={() => setPendingImportPayload(null)}
      />

      {/* 백업 복원 확인 모달 */}
      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title="백업 스냅샷 복원"
        message={
          restoreTarget
            ? `‘${restoreTarget.name}’ 시점으로 복원할까요?\n현재 최신 데이터는 복원 직전 pre_restore 백업 파일로 자동 대피 저장됩니다.`
            : ''
        }
        confirmLabel="안전 복원"
        tone="primary"
        busy={restoring}
        onConfirm={handleConfirmRestore}
        onCancel={() => setRestoreTarget(null)}
      />

      {/* 로그아웃 초기화 확인 모달 */}
      <ConfirmDialog
        open={signOutDialogOpen}
        title="로컬 캐시 초기화 및 로그아웃"
        message="이 브라우저에 저장된 캐시와 미동기화 임시 저장본을 모두 지우고 초기 화면으로 이동할까요?"
        confirmLabel="초기화 실행"
        tone="danger"
        onConfirm={async () => {
          await signOutAndReset();
          setSignOutDialogOpen(false);
        }}
        onCancel={() => setSignOutDialogOpen(false)}
      />
    </div>
  );
}
