import { useEffect } from 'react';
import { CheckCircle2, Info, AlertTriangle, XCircle, X } from 'lucide-react';
import { useTheaterStore } from '@/store/useTheaterStore';

export function ToastBar() {
  const toast = useTheaterStore((s) => s.toast);
  const clearToast = useTheaterStore((s) => s.clearToast);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      clearToast();
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  if (!toast) return null;

  const toneStyles = {
    info: 'border-subtle bg-surface text-primary',
    ok: 'border-status-ok/40 bg-surface text-primary',
    warn: 'border-status-warn/40 bg-surface text-primary',
    danger: 'border-status-danger/40 bg-surface text-primary',
  }[toast.tone];

  const Icon = {
    info: Info,
    ok: CheckCircle2,
    warn: AlertTriangle,
    danger: XCircle,
  }[toast.tone];

  const iconColor = {
    info: 'text-velvet',
    ok: 'text-status-ok',
    warn: 'text-status-warn',
    danger: 'text-status-danger',
  }[toast.tone];

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-[70] flex justify-center px-4 lg:bottom-6"
      role="status"
      aria-live="polite"
    >
      <div
        className={`pointer-events-auto flex max-w-md items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-xs font-medium shadow-card-hover ${toneStyles}`}
      >
        <Icon className={`h-4 w-4 shrink-0 ${iconColor}`} />
        <span className="leading-snug">{toast.message}</span>
        <button
          type="button"
          onClick={clearToast}
          className="ml-1 rounded-full p-0.5 text-secondary hover:bg-elevated hover:text-primary"
          aria-label="알림 닫기"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
