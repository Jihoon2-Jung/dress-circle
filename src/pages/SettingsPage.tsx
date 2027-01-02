import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  Cloud,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderUp,
  HardDrive,
  History,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { formatAppVersionFooter } from '@/config/appVersion';
import {
  getPreferredComposeMode,
  getPreferredOcrTier,
  setPreferredComposeMode,
  setPreferredOcrTier,
  type ComposeStudioMode,
  type GeminiModelTier,
} from '@/services/ai/aiPreferences';
import {
  fetchWorkerCapabilities,
  type WorkerCapabilities,
} from '@/services/ai/dressCircleAiClient';
import { isAuthConfigured, isNativeAuth } from '@/services/auth/googleAuth';
import { copyTextToClipboard } from '@/services/formatter/clipboard';
import { exportJsonWithNativeShare } from '@/services/native/nativeBridge';
import {
  detectVenueMergeCandidates,
  type VenueMergeCandidate,
} from '@/services/analytics/venueNormalizer';
import {
  getDefaultWorkerUrlFromEnv,
  getStoredWorkerClientKey,
  resolveEffectiveWorkerUrl,
  setStoredWorkerClientKey,
  testEmbeddingWorker,
  type WorkerConnectionTestResult,
} from '@/services/search/embeddingClient';
import { compactText } from '@/services/search/hybridSearch';
import type { BackupSnapshot } from '@/services/storage/types';
import { useTheaterStore } from '@/store/useTheaterStore';
import { getAllReviewPhotoFileIds } from '@/types/reviewHelpers';
import { parseTheaterDatabase } from '@/types/validation';

export function SettingsPage() {
  const navigate = useNavigate();
  const db = useTheaterStore((s) => s.db);
  const embeddingIndex = useTheaterStore((s) => s.embeddingIndex);
  const storageMode = useTheaterStore((s) => s.storageMode);
  const syncStatus = useTheaterStore((s) => s.syncStatus);
  const authUserEmail = useTheaterStore((s) => s.authUserEmail);
  const embeddingProgress = useTheaterStore((s) => s.embeddingProgress);
  const photoBundleProgress = useTheaterStore((s) => s.photoBundleProgress);
  const nativeAuth = isNativeAuth();

  const connectGoogleDrive = useTheaterStore((s) => s.connectGoogleDrive);
  const reauthenticateGoogle = useTheaterStore((s) => s.reauthenticateGoogle);
  const pullFromRemote = useTheaterStore((s) => s.pullFromRemote);
  const flushPendingChanges = useTheaterStore((s) => s.flushPendingChanges);
  const signOutAndReset = useTheaterStore((s) => s.signOutAndReset);
  const exportDatabaseJson = useTheaterStore((s) => s.exportDatabaseJson);
  const importDatabase = useTheaterStore((s) => s.importDatabase);
  const setEmbeddingWorkerUrl = useTheaterStore((s) => s.setEmbeddingWorkerUrl);
  const setCustomSkillPrompt = useTheaterStore((s) => s.setCustomSkillPrompt);
  const syncAllEmbeddings = useTheaterStore((s) => s.syncAllEmbeddings);
  const getEmbeddingStats = useTheaterStore((s) => s.getEmbeddingStats);
  const listBackups = useTheaterStore((s) => s.listBackups);
  const createManualBackup = useTheaterStore((s) => s.createManualBackup);
  const restoreBackup = useTheaterStore((s) => s.restoreBackup);
  const uploadPhotoBundle = useTheaterStore((s) => s.uploadPhotoBundle);
  const renameVenuesBulk = useTheaterStore((s) => s.renameVenuesBulk);
  const resetSearchFilter = useTheaterStore((s) => s.resetSearchFilter);
  const setSearchFilter = useTheaterStore((s) => s.setSearchFilter);
  const showToast = useTheaterStore((s) => s.showToast);

  const reviews = db?.reviews ?? [];

  // Worker 설정 상태
  const envDefaultWorkerUrl = getDefaultWorkerUrlFromEnv();
  const [workerUrlInput, setWorkerUrlInput] = useState(
    () => resolveEffectiveWorkerUrl(db?.metadata.embeddingWorkerUrl) ?? '',
  );
  const [clientKeyInput, setClientKeyInput] = useState(() => getStoredWorkerClientKey());
  const [showClientKey, setShowClientKey] = useState(false);
  const [testingWorker, setTestingWorker] = useState(false);
  const [workerTestResult, setWorkerTestResult] = useState<WorkerConnectionTestResult | null>(null);
  const [workerCapabilities, setWorkerCapabilities] = useState<WorkerCapabilities | null>(null);
  const [customSkillInput, setCustomSkillInput] = useState(
    () => db?.metadata.customSkillPrompt ?? '',
  );
  const [savingSkillPrompt, setSavingSkillPrompt] = useState(false);
  const [defaultComposeMode, setDefaultComposeMode] = useState<ComposeStudioMode>(() =>
    getPreferredComposeMode(),
  );
  const [defaultOcrTier, setDefaultOcrTier] = useState<GeminiModelTier>(() =>
    getPreferredOcrTier(),
  );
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

  // 초기화 & Drive 전환 다이얼로그
  const [signOutDialogOpen, setSignOutDialogOpen] = useState(false);
  const [driveSwitchDialogOpen, setDriveSwitchDialogOpen] = useState(false);
  const [switchingDrive, setSwitchingDrive] = useState(false);

  // 접기/펼치기 가능한 설정 섹션 (기본 모두 접힘)
  type CollapsibleSectionKey =
    | 'dataTransfer'
    | 'semanticSearch'
    | 'writingStudio'
    | 'venueMerge'
    | 'integrity';
  const [expandedSections, setExpandedSections] = useState<
    Record<CollapsibleSectionKey, boolean>
  >({
    dataTransfer: false,
    semanticSearch: false,
    writingStudio: false,
    venueMerge: false,
    integrity: false,
  });
  const toggleSection = (key: CollapsibleSectionKey) => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // 공연장 일괄 정리 상태 (1-A)
  const venueCandidates = useMemo(() => detectVenueMergeCandidates(reviews), [reviews]);
  const rawVenueOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of reviews) {
      const v = r.venue.trim();
      if (!v) continue;
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
      .map(([name, count]) => ({ name, count }));
  }, [reviews]);

  const [candidateTargets, setCandidateTargets] = useState<Record<string, string>>({});
  const [candidateSelectedMap, setCandidateSelectedMap] = useState<Record<string, string[]>>({});
  const [manualSourceVenue, setManualSourceVenue] = useState('');
  const [manualTargetVenue, setManualTargetVenue] = useState('');
  const [pendingVenueMerge, setPendingVenueMerge] = useState<{
    title: string;
    mappings: Record<string, string>;
    summaryLines: string[];
  } | null>(null);
  const [mergingVenues, setMergingVenues] = useState(false);

  useEffect(() => {
    setCandidateTargets((prev) => {
      const next: Record<string, string> = {};
      for (const cand of venueCandidates) {
        next[cand.id] = prev[cand.id] ?? cand.suggestedCanonical;
      }
      return next;
    });
    setCandidateSelectedMap((prev) => {
      const next: Record<string, string[]> = {};
      for (const cand of venueCandidates) {
        if (prev[cand.id]) {
          next[cand.id] = prev[cand.id].filter((v) =>
            cand.variants.some((item) => item.rawVenue === v),
          );
        } else if (cand.kind === 'spelling_duplicate') {
          next[cand.id] = cand.variants
            .map((v) => v.rawVenue)
            .filter((v) => v !== cand.suggestedCanonical);
        } else {
          // 계층 혼재 후보는 세부 홀 미기재 항목만 기본 선택 (실제 다른 홀 오병합 방지)
          next[cand.id] = cand.variants
            .filter((v) => v.isUnspecified)
            .map((v) => v.rawVenue);
        }
      }
      return next;
    });
  }, [venueCandidates]);

  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const bundleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setWorkerUrlInput(resolveEffectiveWorkerUrl(db?.metadata.embeddingWorkerUrl) ?? '');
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

  // 중복 날짜+작품, 사진 미첨부, 날짜 미확정 및 사진 번들 대기 수 계산 (일반 사진 + 티켓 사진 합산)
  const integrityReport = useMemo(() => {
    const groups = new Map<string, typeof reviews>();
    let pendingBundlePhotos = 0;
    let missingPhotoCount = 0;
    let dateUncertainCount = 0;
    for (const r of reviews) {
      if (r.dateUncertain) {
        dateUncertainCount += 1;
      } else if (r.watchedDate) {
        const key = `${r.watchedDate}::${compactText(r.title)}`;
        const list = groups.get(key) ?? [];
        list.push(r);
        groups.set(key, list);
      }

      const allPhotos = getAllReviewPhotoFileIds(r);
      if (allPhotos.length === 0) {
        missingPhotoCount += 1;
      } else {
        for (const fid of allPhotos) {
          if (fid.startsWith('bundle:')) pendingBundlePhotos += 1;
        }
      }
    }
    const duplicates = Array.from(groups.values()).filter((list) => list.length >= 2);
    return { duplicates, pendingBundlePhotos, missingPhotoCount, dateUncertainCount };
  }, [reviews]);

  const handleExportJson = async () => {
    const json = exportDatabaseJson();
    const fileName = `theater_db_${new Date().toISOString().slice(0, 10)}.json`;
    try {
      const result = await exportJsonWithNativeShare(fileName, json);
      if (result === 'shared') {
        showToast('theater_db.json 공유 시트를 열었습니다.', 'ok');
      } else if (result === 'downloaded') {
        showToast('theater_db.json 파일을 내보냈습니다.', 'ok');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'JSON 내보내기에 실패했습니다.', 'danger');
    }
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
      const mergeSummary =
        res.patchedCount && res.patchedCount > 0
          ? `신규 ${res.addedCount}건 추가 · 기존 후기 ${res.patchedCount}건에 티켓 연결 완료 (총 ${res.totalCount}건)`
          : `신규 ${res.addedCount}건을 병합했습니다. (총 ${res.totalCount}건)`;
      showToast(
        importMode === 'replace'
          ? `총 ${res.totalCount}건으로 전체 덮어쓰기를 완료했습니다.`
          : mergeSummary,
        'ok',
      );
      setPendingImportPayload(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '가져오기에 실패했습니다.', 'danger');
    } finally {
      setImporting(false);
    }
  };

  const handleManualPull = async () => {
    const changed = await pullFromRemote({ skipModifiedTimeCheck: true });
    if (!changed) {
      const { syncStatus: nextStatus, syncError } = useTheaterStore.getState();
      if (nextStatus === 'auth_required' || nextStatus === 'error') {
        showToast(syncError || '구글 재인증 또는 네트워크 연결을 확인해 주세요.', 'warn');
      } else if (nextStatus === 'offline_dirty') {
        showToast('미동기화 로컬 변경이 있어 원격 덮어쓰기를 건너뛰었습니다. 먼저 저장해 주세요.', 'warn');
      } else if (nextStatus === 'synced') {
        showToast('이미 최신 관극 데이터와 동기화되어 있습니다.', 'info');
      }
    }
  };

  const handleManualFlush = async () => {
    const ok = await flushPendingChanges();
    if (ok) {
      showToast('Google Drive에 최신 데이터를 저장했습니다.', 'ok');
    } else {
      const { syncStatus: nextStatus, syncError } = useTheaterStore.getState();
      if (nextStatus !== 'conflict') {
        showToast(
          syncError || '클라우드 저장을 완료하지 못했습니다. 인증 또는 네트워크 상태를 확인해 주세요.',
          'warn',
        );
      }
    }
  };

  const handleCreateManualBackup = async () => {
    try {
      await createManualBackup();
      await handleLoadBackups();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '수동 백업 생성에 실패했습니다.', 'danger');
    }
  };

  const handleExecuteDriveSwitch = async () => {
    setSwitchingDrive(true);
    try {
      await connectGoogleDrive();
      setDriveSwitchDialogOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Google 연결 실패', 'danger');
    } finally {
      setSwitchingDrive(false);
    }
  };

  const handleUploadPhotoBundleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    try {
      const res = await uploadPhotoBundle(files);
      if (res.uploadedCount === 0) {
        showToast('선택한 파일 중 연결 대기 중인 사진 번들 항목이 없습니다.', 'warn');
      } else {
        const notes: string[] = [];
        if (res.missingFiles.length > 0) notes.push(`미일치 ${res.missingFiles.length}건`);
        if (res.failedFiles.length > 0) notes.push(`실패 ${res.failedFiles.length}건`);
        const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
        showToast(
          `사진 ${res.uploadedCount}장 업로드 및 ${res.linkedReviewCount}편 후기 연결 완료${suffix}`,
          res.failedFiles.length > 0 ? 'warn' : 'ok',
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
      const [result, cap] = await Promise.all([
        testEmbeddingWorker(workerUrlInput.trim(), {
          clientKey: clientKeyInput.trim() || undefined,
        }),
        fetchWorkerCapabilities(workerUrlInput.trim()),
      ]);
      setWorkerTestResult(result);
      setWorkerCapabilities(cap);
      const geminiLabel = cap.geminiConfigured
        ? ` · Gemini AI 준비됨 (${cap.geminiDefaultModel})`
        : ' · Gemini 키 미설정';
      showToast(
        result.ok
          ? `@cf/baai/bge-m3 연결 성공 (${result.dims}차원, ${result.latencyMs}ms${geminiLabel})`
          : result.message || '연결 실패',
        result.ok ? 'ok' : 'danger',
      );
    } finally {
      setTestingWorker(false);
    }
  };

  const handleSaveCustomSkillPrompt = async (nextPrompt: string | null) => {
    setSavingSkillPrompt(true);
    try {
      await setCustomSkillPrompt(nextPrompt);
      setCustomSkillInput(nextPrompt ?? '');
      showToast(
        nextPrompt?.trim()
          ? '내 Gemini 스킬 지침을 저장하고 Google Drive 동기화 대기열에 반영했습니다.'
          : '커스텀 Gemini 스킬 지침을 비웠습니다. (기본 정리 지침 사용)',
        'ok',
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '스킬 지침 저장 중 오류가 발생했습니다.',
        'danger',
      );
    } finally {
      setSavingSkillPrompt(false);
    }
  };

  const handleCopyShortcutUrl = async (urlText: string, label: string) => {
    const ok = await copyTextToClipboard(urlText);
    showToast(
      ok ? `${label} URL을 클립보드에 복사했습니다.` : '클립보드 복사에 실패했습니다.',
      ok ? 'ok' : 'warn',
    );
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

  const handleRequestCandidateMerge = (cand: VenueMergeCandidate) => {
    const target = (candidateTargets[cand.id] ?? cand.suggestedCanonical).trim();
    const selected = (candidateSelectedMap[cand.id] ?? []).filter((v) => v !== target);
    if (!target) {
      showToast('통일할 대표 공연장 이름을 입력해 주세요.', 'warn');
      return;
    }
    if (selected.length === 0) {
      showToast('변경할 기존 표기를 1개 이상 선택해 주세요.', 'warn');
      return;
    }
    const mappings: Record<string, string> = {};
    for (const raw of selected) mappings[raw] = target;
    setPendingVenueMerge({
      title: '공연장 표기 일괄 통일',
      mappings,
      summaryLines: selected.map((s) => `• '${s}' → '${target}'`),
    });
  };

  const handleRequestManualVenueMerge = () => {
    const src = manualSourceVenue.trim();
    const dst = manualTargetVenue.trim();
    if (!src || !dst) {
      showToast('변경할 원본 공연장과 새 대표 공연장을 모두 입력해 주세요.', 'warn');
      return;
    }
    if (src === dst) {
      showToast('원본 표기와 대상 표기가 동일합니다.', 'warn');
      return;
    }
    setPendingVenueMerge({
      title: '공연장 표기 수동 변경',
      mappings: { [src]: dst },
      summaryLines: [`• '${src}' → '${dst}'`],
    });
  };

  const handleConfirmVenueMerge = async () => {
    if (!pendingVenueMerge) return;
    setMergingVenues(true);
    try {
      const res = await renameVenuesBulk(pendingVenueMerge.mappings);
      const hasEmbeddings = Object.keys(embeddingIndex.records).length > 0;
      showToast(
        hasEmbeddings && res.updatedCount > 0
          ? `공연장 표기 ${res.updatedCount}건을 일괄 정리했습니다. 맥락 검색 반영을 위해 임베딩 일괄 갱신을 실행해 주세요.`
          : `공연장 표기 ${res.updatedCount}건을 일괄 정리했습니다.`,
        'ok',
      );
      setPendingVenueMerge(null);
      setManualSourceVenue('');
      setManualTargetVenue('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '공연장 일괄 변경 실패', 'danger');
    } finally {
      setMergingVenues(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold tracking-tight text-primary sm:text-xl">
          설정
        </h1>
        <p className="mt-0.5 text-xs text-secondary">
          Google Drive 동기화, 백업·복원, 데이터 가져오기 및 AI·맥락 검색을 관리합니다.
        </p>
      </div>

      {/* 1. 저장소 & 백업 관리 */}
      <section className="space-y-4 rounded-2xl border border-subtle bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {storageMode === 'google_drive' ? (
              <Cloud className="h-5 w-5 shrink-0 text-velvet" />
            ) : (
              <HardDrive className="h-5 w-5 shrink-0 text-spotlight" />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-primary">
                  {storageMode === 'google_drive'
                    ? 'Google Drive 동기화'
                    : nativeAuth
                      ? '기기 임시 저장 모드'
                      : '브라우저 임시 저장 모드'}
                </h2>
                {storageMode === 'google_drive' && nativeAuth && (
                  <span className="inline-flex shrink-0 flex-col items-center rounded-lg border border-status-ok/35 bg-status-ok/10 px-2 py-0.5 text-[10px] font-bold leading-tight text-status-ok whitespace-nowrap">
                    <span>모바일 앱</span>
                    <span>자동 갱신</span>
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-secondary tabular-nums">
                {storageMode === 'google_drive' && authUserEmail ? (
                  <span className="font-medium text-primary">{authUserEmail} · </span>
                ) : null}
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
                  onClick={() => void handleManualPull()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3 py-1.5 text-xs font-bold text-primary hover:bg-canvas"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  원격 동기화
                </button>
                <button
                  type="button"
                  onClick={() => void handleManualFlush()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-3 py-1.5 text-xs font-bold text-white hover:bg-velvet-hover"
                >
                  지금 저장
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={!isAuthConfigured()}
                onClick={() => {
                  if (reviews.length > 0) {
                    setDriveSwitchDialogOpen(true);
                  } else {
                    void handleExecuteDriveSwitch();
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-3.5 py-1.5 text-xs font-bold text-white hover:bg-velvet-hover disabled:opacity-45"
              >
                <Cloud className="h-3.5 w-3.5" />
                Google Drive로 연결 전환
              </button>
            )}
          </div>
        </div>

        {/* 백업 기록 목록 */}
        <div className="space-y-2.5 border-t border-subtle pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-primary">
              <History className="h-4 w-4 text-velvet" />
              백업 기록 (주간 자동 + 수동 백업)
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleCreateManualBackup()}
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
                {loadingBackups ? '불러오는 중...' : '백업 목록 보기'}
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

      {/* 2. JSON Import/Export & 인스타 사진 번들 일괄 업로드 (기본 접힘) */}
      <section className="overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card">
        <button
          type="button"
          aria-expanded={expandedSections.dataTransfer}
          onClick={() => toggleSection('dataTransfer')}
          className="flex w-full items-center justify-between gap-3 p-5 text-left transition-colors hover:bg-elevated/40"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Database className="h-5 w-5 shrink-0 text-velvet" />
            <h2 className="text-sm font-bold text-primary">데이터 가져오기 · 내보내기 &amp; 사진 번들</h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {integrityReport.pendingBundlePhotos > 0 && (
              <span className="rounded-full bg-status-warn/15 px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-status-warn">
                대기 {integrityReport.pendingBundlePhotos}장
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 text-secondary transition-transform duration-200 ${
                expandedSections.dataTransfer ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {expandedSections.dataTransfer && (
          <div className="space-y-4 border-t border-subtle px-5 pb-5 pt-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2.5 rounded-xl border border-subtle bg-canvas/60 p-4">
            <h3 className="text-xs font-bold text-primary">백업 파일 가져오기</h3>
            <div className="flex flex-wrap gap-2 text-xs">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'merge'}
                  onChange={() => setImportMode('merge')}
                  className="accent-velvet"
                />
                <span>신규 병합 (중복 제외 · 기존 후기 티켓 자동 연결)</span>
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
              백업 파일 선택
            </button>
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json,text/plain"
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
              <h3 className="text-xs font-bold text-primary">백업 파일 내보내기</h3>
              <p className="mt-1 text-[11px] text-secondary">
                현재 저장된 전체 관극 기록을 표준 백업 파일(.json)로 저장합니다.
              </p>
            </div>
            <div>
              <button
                type="button"
                onClick={() => void handleExportJson()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-surface px-3.5 py-2 text-xs font-bold text-primary hover:bg-elevated"
              >
                <Download className="h-3.5 w-3.5" />
                백업 파일 저장
              </button>
            </div>
          </div>
        </div>

        {/* M5 인스타 · 티켓 사진 번들 일괄 업로드 */}
        <div className="space-y-2.5 rounded-xl border border-subtle bg-elevated/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-bold text-primary">
                <FolderUp className="h-4 w-4 text-spotlight" />
                사진 번들 일괄 업로드 (인스타 · 티켓 1024px WebP)
              </h3>
              <p className="mt-0.5 text-[11px] text-secondary">
                이관 스크립트(
                <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px]">
                  instagram_theater_importer.py
                </code>{' '}
                ·{' '}
                <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px]">
                  ticket_importer.py
                </code>
                )로 생성한{' '}
                <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px]">
                  photo_bundle/
                </code>{' '}
                파일들을 한 번에 선택하면 Google Drive{' '}
                <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px]">
                  photos/
                </code>
                에 24장 단위로 체크포인트 저장하며 각 후기·티켓에 자동 연결합니다.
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
          </div>
        )}
      </section>

      {/* 3. Cloudflare Workers AI (@cf/baai/bge-m3) 맥락 검색 관리 (기본 접힘) */}
      <section className="overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card">
        <button
          type="button"
          aria-expanded={expandedSections.semanticSearch}
          onClick={() => toggleSection('semanticSearch')}
          className="flex w-full items-center justify-between gap-3 p-5 text-left transition-colors hover:bg-elevated/40"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-5 w-5 shrink-0 text-spotlight" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-primary">
                AI · 맥락 검색 연결
              </h2>
              <p className="text-[11px] text-secondary">
                AI 검색 서버를 연결하면 문장형 맥락 검색, 티켓 자동 인식, 아카이브 AI 질문이 활성화됩니다.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${
                !workerUrlInput.trim()
                  ? 'bg-elevated text-secondary'
                  : embeddingStats.staleOrMissingIds.length > 0
                    ? 'bg-status-warn/15 text-status-warn'
                    : 'bg-status-ok/15 text-status-ok'
              }`}
            >
              {!workerUrlInput.trim()
                ? '미설정'
                : `${embeddingStats.synced}/${embeddingStats.total}`}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-secondary transition-transform duration-200 ${
                expandedSections.semanticSearch ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {expandedSections.semanticSearch && (
          <div className="space-y-4 border-t border-subtle px-5 pb-5 pt-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="worker-url" className="block text-xs font-bold text-primary">
              AI 서버 주소 (Worker URL)
            </label>
            <input
              id="worker-url"
              type="url"
              value={workerUrlInput}
              onChange={(e) => setWorkerUrlInput(e.target.value)}
              placeholder="https://dress-circle-embed.your-sub.workers.dev"
              className="w-full rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="worker-client-key" className="block text-xs font-bold text-primary">
              개인 접속 키 (선택 · 이 기기에만 보관)
            </label>
            <div className="relative flex items-center">
              <input
                id="worker-client-key"
                type={showClientKey ? 'text' : 'password'}
                value={clientKeyInput}
                onChange={(e) => setClientKeyInput(e.target.value)}
                placeholder="Cloudflare에 APP_CLIENT_KEY 설정 시 입력"
                className="w-full rounded-xl border border-subtle bg-elevated/60 py-2 pl-3.5 pr-10 text-base text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-xs"
              />
              <button
                type="button"
                onClick={() => setShowClientKey((v) => !v)}
                aria-label={showClientKey ? '접속 키 숨기기' : '접속 키 표시'}
                title={showClientKey ? '숨기기' : '입력값 보기'}
                className="absolute right-2 rounded-lg p-1 text-secondary transition-colors hover:bg-surface hover:text-primary"
              >
                {showClientKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>

        {/* 키 확인 · 재설정 안내 및 Cloudflare 대시보드 바로가기 */}
        <div className="space-y-1.5 rounded-xl border border-subtle bg-elevated/40 px-3.5 py-2.5 text-[11px] leading-relaxed text-secondary">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-primary">접속 키 · Gemini API 키 설정 안내</span>
            <a
              href="https://dash.cloudflare.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-2.5 py-1 text-[11px] font-bold text-velvet transition-colors hover:border-velvet/40 hover:bg-velvet hover:text-white"
            >
              Cloudflare 대시보드 열기
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <p>
            • 개인 접속 키(
            <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px] text-primary">
              APP_CLIENT_KEY
            </code>
            )를 입력한 뒤 <strong>[연결 설정 저장] → [연결 테스트]</strong>로 상태를 확인하세요.
            ({nativeAuth ? '이 기기에만' : '이 기기 브라우저에만'} 저장되며 Google Drive 백업에는 포함되지 않습니다.)
          </p>
          <p>
            • Gemini AI 키 등록이나 접속 키 재설정은{' '}
            <strong>
              Cloudflare 대시보드 → Build → Compute → Workers &amp; Pages → 해당 Worker (Production)
              → Settings → Runtime variables and secrets → + Add variable (Type: Secret)
            </strong>
            에서{' '}
            <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px] text-primary">
              GEMINI_API_KEY
            </code>{' '}
            또는{' '}
            <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px] text-primary">
              APP_CLIENT_KEY
            </code>
            를 저장하세요.{' '}
            <span className="text-muted">
              (별도 Deploy 버튼 없이 즉시 반영되며, 목록에 Value encrypted로 표시되면 정상 적용된
              상태입니다.)
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSaveWorkerConfig()}
            className="rounded-xl bg-velvet px-3.5 py-2 text-xs font-bold text-white hover:bg-velvet-hover"
          >
            연결 설정 저장
          </button>

          {envDefaultWorkerUrl && !workerUrlInput.trim() && (
            <button
              type="button"
              onClick={() => setWorkerUrlInput(envDefaultWorkerUrl)}
              className="rounded-xl border border-subtle bg-surface px-3 py-2 text-xs font-semibold text-secondary hover:text-primary"
            >
              기본 주소 복원
            </button>
          )}

          <button
            type="button"
            disabled={testingWorker}
            onClick={() => void handleTestWorker()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:bg-canvas disabled:opacity-50"
          >
            {testingWorker ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            연결 테스트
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
                  연결 정상 ({workerTestResult.latencyMs}ms)
                </>
              ) : (
                <>
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {workerTestResult.message}
                </>
              )}
            </span>
          )}
          {workerCapabilities && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                workerCapabilities.geminiConfigured
                  ? 'bg-spotlight/15 text-spotlight'
                  : 'bg-status-warn/15 text-status-warn'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {workerCapabilities.geminiConfigured
                ? `Gemini AI 연결됨 (${workerCapabilities.geminiDefaultModel})`
                : 'Gemini API 키 미등록'}
            </span>
          )}
        </div>

        {/* 맥락 검색 색인 현황 & 일괄 갱신 */}
        <div className="space-y-3 rounded-xl border border-subtle bg-canvas/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs">
              <span className="font-bold text-primary">맥락 검색 색인: </span>
              <span className="tabular-nums text-secondary">
                전체 {embeddingStats.total}건 중{' '}
                <strong className="text-status-ok">{embeddingStats.synced}건</strong> 완료 (대기{' '}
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
              맥락 검색 색인 갱신
            </button>
          </div>

          {embeddingProgress.running && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-semibold tabular-nums text-primary">
                <span>맥락 검색 색인 생성 중...</span>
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
          </div>
        )}
      </section>

      {/* 3-B. 글쓰기 환경 · Apple 메모장 단축어 · 내 Gemini 스킬 (기본 접힘) */}
      <section className="overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card">
        <button
          type="button"
          aria-expanded={expandedSections.writingStudio}
          onClick={() => toggleSection('writingStudio')}
          className="flex w-full items-center justify-between gap-3 p-5 text-left transition-colors hover:bg-elevated/40"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Smartphone className="h-4 w-4 shrink-0 text-velvet" />
            <h2 className="truncate text-sm font-bold text-primary">
              글쓰기 환경 · Apple 단축어 &amp; 내 Gemini 스킬
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-full bg-velvet/10 px-2.5 py-0.5 text-[11px] font-bold text-velvet">
              {defaultComposeMode === 'memo'
                ? '자유 메모 기본'
                : defaultComposeMode === 'paste'
                  ? '완성본 등록 기본'
                  : '항목별 편집 기본'}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-secondary transition-transform duration-200 ${
                expandedSections.writingStudio ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {expandedSections.writingStudio && (
          <div className="space-y-5 border-t border-subtle px-5 pb-5 pt-4">
            {/* 기본 작성 모드 & 티켓 OCR 모델 */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <p className="text-xs font-bold text-primary">새 후기 기본 화면</p>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['memo', '자유 메모 (애플 메모장)'],
                      ['paste', '완성본 1초 등록'],
                      ['structured', '항목별 편집'],
                    ] as Array<[ComposeStudioMode, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => {
                        setDefaultComposeMode(val);
                        setPreferredComposeMode(val);
                        showToast(`새 후기 기본 화면을 ‘${label}’(으)로 설정했습니다.`, 'ok');
                      }}
                      className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                        defaultComposeMode === val
                          ? 'bg-velvet text-white'
                          : 'border border-subtle bg-elevated text-secondary hover:text-primary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-primary">티켓 스캔 기본 OCR 모델</p>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['precise', '정밀 Helium (~20원/장)'],
                      ['lite', '절약 Flash-Lite (~5원/장)'],
                    ] as Array<[GeminiModelTier, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => {
                        setDefaultOcrTier(val);
                        setPreferredOcrTier(val);
                        showToast(`티켓 OCR 기본 모델을 ‘${label}’(으)로 설정했습니다.`, 'ok');
                      }}
                      className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                        defaultOcrTier === val
                          ? 'bg-spotlight text-white'
                          : 'border border-subtle bg-elevated text-secondary hover:text-primary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 내 Gemini 스킬 지침 (선택) */}
            <div className="space-y-2 border-t border-subtle pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="settings-custom-skill" className="flex items-center gap-1.5 text-xs font-bold text-primary">
                  <Wand2 className="h-3.5 w-3.5 text-spotlight" />
                  내 Gemini 스킬 지침 (선택 · 개인 Google Drive 자동 동기화)
                </label>
                <span className="tabular-nums text-[11px] text-muted">
                  {customSkillInput.length.toLocaleString('ko-KR')} / 8,000자
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-secondary">
                평소 외부 Gemini에서 쓰는 본인 후기 작성 스킬 지침을 여기에 저장해 두면, 자유 메모장에서{' '}
                <strong>[내 스킬로 앱 내 바로 완성]</strong> 버튼 1번으로 동일한 문체·구성으로 정리됩니다.
                비워 두면 기본 정리 지침을 사용합니다.
              </p>
              <textarea
                id="settings-custom-skill"
                rows={5}
                maxLength={8000}
                value={customSkillInput}
                onChange={(e) => setCustomSkillInput(e.target.value)}
                placeholder="예: 내 관극 후기 문체 규칙, 자주 쓰는 문단 구성, 금지 표현 등을 자유롭게 붙여넣으세요..."
                className="w-full rounded-xl border border-subtle bg-elevated/60 p-3 text-base leading-relaxed text-primary placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-xs"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingSkillPrompt}
                  onClick={() => void handleSaveCustomSkillPrompt(customSkillInput)}
                  className="rounded-xl bg-velvet px-3.5 py-2 text-xs font-bold text-white hover:bg-velvet-hover disabled:opacity-50"
                >
                  {savingSkillPrompt ? '저장 중...' : '스킬 지침 저장'}
                </button>
                {db?.metadata.customSkillPrompt && (
                  <button
                    type="button"
                    disabled={savingSkillPrompt}
                    onClick={() => void handleSaveCustomSkillPrompt(null)}
                    className="rounded-xl border border-subtle bg-elevated px-3 py-2 text-xs font-semibold text-secondary hover:text-primary"
                  >
                    지침 비우기
                  </button>
                )}
              </div>
            </div>

            {/* Apple 메모장 · 단축어(Shortcuts) 연동 가이드 */}
            <div className="space-y-2.5 rounded-2xl border border-subtle bg-canvas/70 p-4 text-xs">
              <p className="font-bold text-primary">Apple 메모장 · 단축어(Shortcuts) 1분 연동 URL</p>
              <p className="text-[11px] leading-relaxed text-secondary">
                iOS 단축어 앱에서 <strong>‘URL 인코딩’ → ‘URL 열기’</strong> 액션에 아래 주소를 연결하면,
                애플 메모장 공유 시트나 Gemini 앱 복사 직후 탭 1번으로 Dress Circle에 자동 입력됩니다.
              </p>

              <div className="space-y-2">
                {[
                  {
                    label: '애플 메모장 → 자유 메모 (iOS 앱)',
                    url: 'dresscircle://import?mode=memo&text=',
                  },
                  {
                    label: 'Gemini 완성본 → 1초 등록 + 티켓 합체 (iOS 앱)',
                    url: 'dresscircle://import?mode=paste&text=',
                  },
                  {
                    label: '실물 티켓 바로 스캔 (iOS 앱)',
                    url: 'dresscircle://scan',
                  },
                  {
                    label: '완성본 1초 등록 (Safari/Mac 웹 PWA)',
                    url:
                      typeof window !== 'undefined'
                        ? `${window.location.origin}${import.meta.env.BASE_URL}#/compose?mode=paste&importText=`
                        : '#/compose?mode=paste&importText=',
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-subtle bg-surface px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-bold text-primary">{item.label}</p>
                      <code className="block truncate font-mono text-[10px] text-secondary">
                        {item.url}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyShortcutUrl(item.url, item.label)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-subtle bg-elevated px-2.5 py-1 text-[11px] font-bold text-primary hover:border-velvet/40 hover:text-velvet"
                    >
                      <ClipboardCopy className="h-3 w-3" />
                      복사
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 4. 공연장 표기 일괄 정리 · 병합 (1-A, 기본 접힘) */}
      <section className="overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card">
        <button
          type="button"
          aria-expanded={expandedSections.venueMerge}
          onClick={() => toggleSection('venueMerge')}
          className="flex w-full items-center justify-between gap-3 p-5 text-left transition-colors hover:bg-elevated/40"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Building2 className="h-5 w-5 shrink-0 text-velvet" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-primary">공연장 표기 일괄 정리 · 병합</h2>
              <p className="text-[11px] text-secondary">
                띄어쓰기·외래어(씨어터/시어터) 차이나 세부 홀 미기재 표기를 실제 데이터에서 한 번에 통일합니다.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${
                venueCandidates.length > 0
                  ? 'bg-status-warn/15 text-status-warn'
                  : 'bg-elevated text-secondary'
              }`}
            >
              후보 {venueCandidates.length}건
            </span>
            <ChevronDown
              className={`h-4 w-4 text-secondary transition-transform duration-200 ${
                expandedSections.venueMerge ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {expandedSections.venueMerge && (
          <div className="space-y-4 border-t border-subtle px-5 pb-5 pt-4">
        {venueCandidates.length === 0 ? (
          <p className="rounded-xl border border-subtle bg-canvas/60 px-4 py-3 text-xs text-status-ok">
            자동 감지된 띄어쓰기 중복이나 미기재 혼재 공연장이 없습니다.
          </p>
        ) : (
          <div className="space-y-3">
            {venueCandidates.map((cand) => {
              const targetVal = candidateTargets[cand.id] ?? cand.suggestedCanonical;
              const selectedSet = new Set(candidateSelectedMap[cand.id] ?? []);

              return (
                <div
                  key={cand.id}
                  className="space-y-3 rounded-xl border border-subtle bg-canvas/60 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        cand.kind === 'spelling_duplicate'
                          ? 'bg-status-warn/15 text-status-warn'
                          : 'bg-spotlight/15 text-spotlight'
                      }`}
                    >
                      {cand.kind === 'spelling_duplicate'
                        ? '띄어쓰기·표기 중복'
                        : '세부 홀 미기재 혼재'}
                    </span>
                    <span className="tabular-nums text-[11px] text-secondary">
                      총 {cand.totalCount}편 영향
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {cand.variants.map((v) => {
                      const checked = selectedSet.has(v.rawVenue);
                      return (
                        <label
                          key={v.rawVenue}
                          className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 ${
                            checked
                              ? 'border-velvet/50 bg-velvet/10 text-primary'
                              : 'border-subtle bg-surface text-secondary'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setCandidateSelectedMap((prev) => {
                                const cur = new Set(prev[cand.id] ?? []);
                                if (e.target.checked) {
                                  cur.add(v.rawVenue);
                                } else {
                                  cur.delete(v.rawVenue);
                                }
                                return { ...prev, [cand.id]: Array.from(cur) };
                              });
                            }}
                            className="h-3.5 w-3.5 accent-velvet"
                          />
                          <span className="font-medium">{v.rawVenue}</span>
                          <span className="tabular-nums text-[10px] text-muted">({v.count})</span>
                        </label>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-secondary">통일할 이름:</span>
                    <input
                      type="text"
                      value={targetVal}
                      aria-label={`${cand.suggestedCanonical} 대표 공연장명`}
                      onChange={(e) =>
                        setCandidateTargets((prev) => ({ ...prev, [cand.id]: e.target.value }))
                      }
                      className="min-w-[200px] flex-1 rounded-xl border border-subtle bg-surface px-3 py-1.5 text-base text-primary focus:border-velvet focus:outline-none sm:text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleRequestCandidateMerge(cand)}
                      className="rounded-xl bg-velvet px-3.5 py-1.5 text-xs font-bold text-white hover:bg-velvet-hover"
                    >
                      표기 통일 실행
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 임의 수동 일괄 변경 */}
        <div className="space-y-2 rounded-xl border border-dashed border-subtle bg-elevated/40 p-3.5 text-xs">
          <div className="font-bold text-primary">임의 공연장 직접 변경 / 병합</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <select
              aria-label="변경할 기존 공연장 선택"
              value={manualSourceVenue}
              onChange={(e) => setManualSourceVenue(e.target.value)}
              className="w-full min-w-0 max-w-full rounded-xl border border-subtle bg-surface px-3 py-2 text-base text-primary sm:col-span-5 sm:text-xs focus:border-velvet focus:outline-none"
            >
              <option value="">기존 공연장 선택...</option>
              {rawVenueOptions.map((opt) => (
                <option key={opt.name} value={opt.name}>
                  {opt.name} ({opt.count}편)
                </option>
              ))}
            </select>

            <input
              type="text"
              value={manualTargetVenue}
              onChange={(e) => setManualTargetVenue(e.target.value)}
              placeholder="새 대표 공연장명 입력 (예: LG아트센터 시그니처홀)"
              aria-label="새 대표 공연장명 입력"
              className="w-full min-w-0 max-w-full rounded-xl border border-subtle bg-surface px-3 py-2 text-base text-primary sm:col-span-5 sm:text-xs focus:border-velvet focus:outline-none"
            />

            <button
              type="button"
              onClick={handleRequestManualVenueMerge}
              className="w-full rounded-xl border border-subtle bg-surface px-3 py-2 text-xs font-bold text-primary hover:border-velvet/40 hover:text-velvet sm:col-span-2"
            >
              일괄 변경
            </button>
          </div>
        </div>
          </div>
        )}
      </section>

      {/* 5. 중복 / 정합성 점검 도구 (기본 접힘) */}
      <section className="overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card">
        <button
          type="button"
          aria-expanded={expandedSections.integrity}
          onClick={() => toggleSection('integrity')}
          className="flex w-full items-center justify-between gap-3 p-5 text-left transition-colors hover:bg-elevated/40"
        >
          <div className="flex min-w-0 items-center gap-2">
            <ShieldCheck className="h-5 w-5 shrink-0 text-status-ok" />
            <h2 className="text-sm font-bold text-primary">중복 · 정합성 점검</h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {integrityReport.duplicates.length === 0 &&
            embeddingStats.staleOrMissingIds.length === 0 &&
            integrityReport.missingPhotoCount === 0 ? (
              <span className="rounded-full bg-status-ok/15 px-2.5 py-0.5 text-[11px] font-bold text-status-ok">
                정상
              </span>
            ) : (
              <span className="rounded-full bg-status-warn/15 px-2.5 py-0.5 text-[11px] font-bold text-status-warn">
                확인 필요
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 text-secondary transition-transform duration-200 ${
                expandedSections.integrity ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {expandedSections.integrity && (
          <div className="border-t border-subtle px-5 pb-5 pt-4">
        <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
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

          <div className="flex flex-col justify-between gap-2 rounded-xl border border-subtle bg-canvas/60 p-3.5">
            <div>
              <div className="font-bold text-primary">사진 미첨부 관극 후기</div>
              <p
                className={`mt-1 tabular-nums ${
                  integrityReport.missingPhotoCount === 0 ? 'text-status-ok' : 'text-status-warn'
                }`}
              >
                {integrityReport.missingPhotoCount === 0
                  ? '모든 관극 후기에 사진이 첨부되어 있습니다.'
                  : `${integrityReport.missingPhotoCount}편의 후기에 아직 사진이 없습니다.`}
              </p>
            </div>
            {integrityReport.missingPhotoCount > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => {
                    resetSearchFilter();
                    setSearchFilter({ missingPhotosOnly: true });
                    navigate('/');
                  }}
                  className="rounded-lg border border-status-warn/40 bg-status-warn/10 px-2.5 py-1 text-[11px] font-bold text-status-warn transition-colors hover:bg-status-warn hover:text-white"
                >
                  사진 없는 후기 모아보기
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-col justify-between gap-2 rounded-xl border border-subtle bg-canvas/60 p-3.5">
            <div>
              <div className="font-bold text-primary">관람일 미확정 기록</div>
              <p
                className={`mt-1 tabular-nums ${
                  integrityReport.dateUncertainCount === 0 ? 'text-status-ok' : 'text-status-warn'
                }`}
              >
                {integrityReport.dateUncertainCount === 0
                  ? '모든 관극 기록의 관람일이 확정되었습니다.'
                  : `${integrityReport.dateUncertainCount}편이 공연기간 기준 임시 보관 중입니다.`}
              </p>
            </div>
            {integrityReport.dateUncertainCount > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => {
                    resetSearchFilter();
                    setSearchFilter({ dateUncertainOnly: true });
                    navigate('/');
                  }}
                  className="rounded-lg border border-status-warn/40 bg-status-warn/10 px-2.5 py-1 text-[11px] font-bold text-status-warn transition-colors hover:bg-status-warn hover:text-white"
                >
                  날짜 미확정 모아보기
                </button>
              </div>
            )}
          </div>
        </div>
          </div>
        )}
      </section>

      {/* 6. 로그아웃 및 기기 캐시 초기화 */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-status-danger/30 bg-surface p-5 shadow-card">
        <div>
          <h2 className="text-sm font-bold text-status-danger">로그아웃 및 기기 캐시 초기화</h2>
          <p className="mt-0.5 text-xs text-secondary">
            {nativeAuth ? '이 기기에' : '브라우저에'} 저장된 관극 기록·검색 색인·임시저장·사진 캐시를 모두 비우고 초기 화면으로 돌아갑니다. (Google Drive 원본은 유지)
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

      {/* 앱 버전 정보 푸터 (단일 기준: package.json) */}
      <footer
        aria-label="앱 버전 정보"
        className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 text-[11px] text-muted"
      >
        <span className="tabular-nums">{formatAppVersionFooter(nativeAuth)}</span>
        <button
          type="button"
          onClick={async () => {
            const summary = formatAppVersionFooter(nativeAuth);
            const ok = await copyTextToClipboard(summary);
            showToast(
              ok ? '앱 버전 정보를 복사했습니다.' : '버전 정보 복사에 실패했습니다.',
              ok ? 'ok' : 'warn',
            );
          }}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-elevated hover:text-secondary"
          aria-label="앱 버전 정보 복사"
        >
          <ClipboardCopy className="h-3 w-3" />
          버전 복사
        </button>
      </footer>

      {/* 가져오기 확인 모달 */}
      <ConfirmDialog
        open={Boolean(pendingImportPayload)}
        title={importMode === 'replace' ? '전체 데이터 덮어쓰기 확인' : '관극 후기 일괄 병합 확인'}
        message={
          pendingImportPayload
            ? `파일: ${pendingImportPayload.fileName} (${pendingImportPayload.count}편)\n${
                importMode === 'replace'
                  ? '기존 목록을 모두 대체합니다. 계속할까요?'
                  : '기존 기록과 겹치지 않는 신규 후기만 추가하고 티켓 정보는 자동 연결합니다.'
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
        title="백업 기록 복원"
        message={
          restoreTarget
            ? `‘${restoreTarget.name}’ 시점으로 복원할까요?\n현재 최신 데이터는 복원 직전 별도 백업 파일로 자동 대피 저장됩니다.`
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
        title="기기 캐시 초기화 및 로그아웃"
        message={
          nativeAuth
            ? '이 기기에 저장된 캐시와 미동기화 임시 저장본을 모두 지우고 초기 화면으로 이동할까요?'
            : '이 브라우저에 저장된 캐시와 미동기화 임시 저장본을 모두 지우고 초기 화면으로 이동할까요?'
        }
        confirmLabel="초기화 실행"
        tone="danger"
        onConfirm={async () => {
          await signOutAndReset();
          setSignOutDialogOpen(false);
        }}
        onCancel={() => setSignOutDialogOpen(false)}
      />

      {/* 공연장 표기 일괄 통일 확인 모달 */}
      <ConfirmDialog
        open={Boolean(pendingVenueMerge)}
        title={pendingVenueMerge?.title ?? '공연장 표기 통일'}
        message={
          pendingVenueMerge
            ? `아래 공연장 표기를 일괄 변경하고 Google Drive에 반영할까요?\n\n${pendingVenueMerge.summaryLines.join('\n')}`
            : ''
        }
        confirmLabel="일괄 변경"
        tone="primary"
        busy={mergingVenues}
        onConfirm={handleConfirmVenueMerge}
        onCancel={() => setPendingVenueMerge(null)}
      />

      {/* 임시 저장 모드 → Google Drive 연결 전환 확인 모달 */}
      <ConfirmDialog
        open={driveSwitchDialogOpen}
        title="Google Drive로 연결 전환"
        message={`현재 임시 저장 모드에 ${reviews.length}편의 관극 기록이 있습니다.\nGoogle Drive에 기존 백업 데이터가 이미 존재하면 원격 데이터로 전환되며, 기존 기록은 ${nativeAuth ? '기기 내부' : '브라우저 내부'} 백업에 안전 보관됩니다.\n(현재 기록을 따로 보관하려면 먼저 백업 파일 저장을 권장합니다.)`}
        confirmLabel="Google Drive 연결"
        tone="primary"
        busy={switchingDrive}
        onConfirm={handleExecuteDriveSwitch}
        onCancel={() => setDriveSwitchDialogOpen(false)}
      />
    </div>
  );
}
