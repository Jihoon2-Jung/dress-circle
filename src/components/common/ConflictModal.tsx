import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';
import { useTheaterStore } from '@/store/useTheaterStore';
import { BottomSheet } from './BottomSheet';

function formatLocalTimestamp(iso: string | null): string {
  if (!iso) return '없음';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}.${m}.${d} ${hh}:${mm}:${ss}`;
}

function formatTimeGap(diffMs: number): string {
  const absSec = Math.round(Math.abs(diffMs) / 1000);
  if (absSec < 60) return `약 ${Math.max(1, absSec)}초`;
  const absMin = Math.round(absSec / 60);
  if (absMin < 60) return `약 ${absMin}분`;
  const absHours = Math.round(absMin / 60);
  if (absHours < 24) return `약 ${absHours}시간`;
  const absDays = Math.round(absHours / 24);
  return `약 ${absDays}일`;
}

function buildRecencyNote(expectedIso: string | null, remoteIso: string): string | null {
  if (!expectedIso) return null;
  const expectedMs = Date.parse(expectedIso);
  const remoteMs = Date.parse(remoteIso);
  if (Number.isNaN(expectedMs) || Number.isNaN(remoteMs)) return null;
  const diffMs = remoteMs - expectedMs;
  if (diffMs === 0) return '수정 시각은 같지만 파일 버전이 다릅니다.';
  if (diffMs > 0) return `원격 파일이 ${formatTimeGap(diffMs)} 더 최신입니다.`;
  return `로컬 기준이 ${formatTimeGap(diffMs)} 더 최신입니다.`;
}

export function ConflictModal() {
  const conflictInfo = useTheaterStore((s) => s.conflictInfo);
  const pullFromRemote = useTheaterStore((s) => s.pullFromRemote);
  const flushPendingChanges = useTheaterStore((s) => s.flushPendingChanges);
  const showToast = useTheaterStore((s) => s.showToast);
  const [busy, setBusy] = useState(false);

  if (!conflictInfo) return null;

  const handleUseRemote = async () => {
    setBusy(true);
    try {
      const ok = await pullFromRemote({ force: true });
      if (ok) {
        showToast('Google Drive의 최신 관극 데이터로 동기화했습니다.', 'ok');
      } else {
        const errMsg = useTheaterStore.getState().syncError;
        showToast(
          errMsg || '원격 최신본을 불러오지 못했습니다. 구글 인증 또는 네트워크 상태를 확인해 주세요.',
          'danger',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleForceLocal = async () => {
    setBusy(true);
    try {
      const ok = await flushPendingChanges({ forceOverwrite: true });
      if (ok) {
        showToast('원격본을 충돌 백업에 대피한 뒤 로컬 변경사항을 반영했습니다.', 'warn');
      } else {
        const errMsg = useTheaterStore.getState().syncError;
        showToast(
          errMsg || '강제 덮어쓰기를 완료하지 못했습니다. 구글 인증 또는 네트워크 상태를 확인해 주세요.',
          'danger',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open={Boolean(conflictInfo)}
      onClose={() => undefined}
      dismissible={false}
      title="동기화 충돌 감지"
      subtitle="다른 기기에서 먼저 저장된 변경사항이 있습니다"
      maxWidthClass="md:max-w-lg"
    >
      <div className="space-y-4 text-sm text-secondary">
        <div className="flex items-start gap-3 rounded-xl border border-status-warn/30 bg-status-warn/10 p-3.5 text-primary">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-status-warn" />
          <div className="space-y-1 text-xs leading-relaxed">
            <p className="font-semibold">
              로컬 기준 시각과 Google Drive 파일 수정 시각이 일치하지 않습니다.
            </p>
            {(() => {
              const note = buildRecencyNote(
                conflictInfo.expectedModifiedTime,
                conflictInfo.remoteModifiedTime,
              );
              return note ? (
                <p className="font-semibold text-status-warn">{note}</p>
              ) : null;
            })()}
            <p className="tabular-nums text-secondary">
              로컬 기준: {formatLocalTimestamp(conflictInfo.expectedModifiedTime)}
            </p>
            <p className="tabular-nums text-secondary">
              원격 최신: {formatLocalTimestamp(conflictInfo.remoteModifiedTime)}
            </p>
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleUseRemote()}
            className="rounded-xl border border-subtle bg-elevated px-4 py-3 text-left transition-colors hover:bg-surface disabled:opacity-50"
          >
            <div className="text-xs font-bold text-primary">원격 최신본 불러오기</div>
            <p className="mt-1 text-[11px] text-secondary">
              현재 로컬 미저장 변경은 폐기하고 Drive의 최신 데이터로 맞춥니다.
            </p>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleForceLocal()}
            className="rounded-xl bg-velvet px-4 py-3 text-left text-white transition-colors hover:bg-velvet-hover disabled:opacity-50"
          >
            <div className="text-xs font-bold">현재 로컬본으로 덮어쓰기</div>
            <p className="mt-1 text-[11px] text-white/80">
              원격 파일은 backups 폴더에 대피 백업한 뒤 로컬본을 저장합니다.
            </p>
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
