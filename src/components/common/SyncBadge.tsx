import { CheckCircle2, CloudOff, KeyRound, Loader2, RefreshCw, AlertTriangle } from 'lucide-react';
import { useTheaterStore } from '@/store/useTheaterStore';

export function SyncBadge() {
  const syncStatus = useTheaterStore((s) => s.syncStatus);
  const syncError = useTheaterStore((s) => s.syncError);
  const storageMode = useTheaterStore((s) => s.storageMode);
  const hasUnsyncedChanges = useTheaterStore((s) => s.hasUnsyncedChanges);
  const reauthenticateGoogle = useTheaterStore((s) => s.reauthenticateGoogle);
  const flushPendingChanges = useTheaterStore((s) => s.flushPendingChanges);
  const pullFromRemote = useTheaterStore((s) => s.pullFromRemote);
  const showToast = useTheaterStore((s) => s.showToast);

  if (storageMode === 'local_test') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full border border-subtle bg-elevated px-2.5 py-1 text-[11px] font-semibold text-secondary"
        title="로컬 브라우저 IndexedDB 저장 모드"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-spotlight" />
        로컬 모드
      </span>
    );
  }

  if (syncStatus === 'syncing') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-subtle bg-elevated px-2.5 py-1 text-[11px] font-semibold text-primary">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-velvet" />
        저장 중
      </span>
    );
  }

  if (syncStatus === 'auth_required') {
    return (
      <button
        type="button"
        onClick={() => {
          void reauthenticateGoogle().catch((err) => {
            showToast(err instanceof Error ? err.message : '재인증 실패', 'danger');
          });
        }}
        className="inline-flex items-center gap-1.5 rounded-full border border-status-warn/40 bg-status-warn/15 px-2.5 py-1 text-[11px] font-bold text-status-warn transition-colors hover:bg-status-warn/25"
        title="구글 토큰 만료 — 클릭해 1클릭 재인증"
      >
        <KeyRound className="h-3.5 w-3.5" />
        토큰 만료 · 재인증
      </button>
    );
  }

  if (syncStatus === 'conflict') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-status-danger/40 bg-status-danger/15 px-2.5 py-1 text-[11px] font-bold text-status-danger">
        <AlertTriangle className="h-3.5 w-3.5" />
        충돌 확인 필요
      </span>
    );
  }

  if (syncStatus === 'offline_dirty' || hasUnsyncedChanges) {
    return (
      <button
        type="button"
        onClick={() => void flushPendingChanges()}
        className="inline-flex items-center gap-1.5 rounded-full border border-status-warn/40 bg-status-warn/15 px-2.5 py-1 text-[11px] font-semibold text-status-warn hover:bg-status-warn/25"
        title="클릭해 지금 클라우드 동기화 재시도"
      >
        <CloudOff className="h-3.5 w-3.5" />
        오프라인 변경 있음
      </button>
    );
  }

  if (syncStatus === 'error') {
    return (
      <button
        type="button"
        onClick={() => void pullFromRemote({ skipModifiedTimeCheck: true })}
        className="inline-flex items-center gap-1.5 rounded-full border border-status-danger/30 bg-status-danger/10 px-2.5 py-1 text-[11px] font-semibold text-status-danger"
        title={syncError ?? '동기화 실패 — 클릭해 다시 시도'}
      >
        <RefreshCw className="h-3.5 w-3.5" />
        동기화 재시도
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void pullFromRemote({ skipModifiedTimeCheck: true })}
      className="inline-flex items-center gap-1.5 rounded-full border border-status-ok/30 bg-status-ok/10 px-2.5 py-1 text-[11px] font-semibold text-status-ok transition-colors hover:bg-status-ok/20"
      title="Google Drive와 동기화됨 (클릭 시 원격 최신본 다시 불러오기)"
    >
      <CheckCircle2 className="h-3.5 w-3.5" />
      동기화됨
    </button>
  );
}
