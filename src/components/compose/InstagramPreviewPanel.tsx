import { Check, ClipboardCopy, Lock, AlertTriangle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '@/services/formatter/clipboard';
import {
  formatReviewForInstagram,
  getInstagramLengthStatus,
  type InstagramFormattableReview,
} from '@/services/formatter/instagramFormatter';

interface InstagramPreviewPanelProps {
  review: InstagramFormattableReview;
  onCopied?: () => void;
  onCopyFailed?: () => void;
}

export function InstagramPreviewPanel({
  review,
  onCopied,
  onCopyFailed,
}: InstagramPreviewPanelProps) {
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const formattedText = formatReviewForInstagram(review);
  const lengthStatus = getInstagramLengthStatus(formattedText);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(formattedText);
    if (ok) {
      setCopied(true);
      onCopied?.();
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 1800);
    } else {
      onCopyFailed?.();
    }
  };

  return (
    <div className="flex flex-col rounded-2xl border border-subtle bg-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-primary">실시간 미리보기</h2>
          <p className="mt-0.5 text-[11px] text-secondary">
            정리된 후기 형식 그대로 복사됩니다 (별점 없음 · 추천 → 부록 순)
          </p>
        </div>

        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
            lengthStatus.isOverLimit
              ? 'bg-status-danger/15 text-status-danger'
              : lengthStatus.length > 1900
                ? 'bg-status-warn/15 text-status-warn'
                : 'bg-elevated text-secondary'
          }`}
        >
          {lengthStatus.length.toLocaleString()} / {lengthStatus.limit.toLocaleString()}자
        </span>
      </div>

      {review.hideHashtagsOnCopy && (
        <div className="flex items-center gap-1.5 border-b border-subtle bg-status-warn/10 px-4 py-2 text-[11px] font-semibold text-status-warn">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          해시태그 생략 ON — 복사 텍스트에서 #태그가 완전히 제외됩니다.
        </div>
      )}

      {lengthStatus.isOverLimit && (
        <div className="flex items-center gap-1.5 border-b border-subtle bg-status-danger/10 px-4 py-2 text-[11px] font-semibold text-status-danger">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          인스타그램 캡션 상한(2,200자)을 {Math.abs(lengthStatus.remaining)}자 초과했습니다.
        </div>
      )}

      <div className="max-h-[58vh] overflow-y-auto bg-canvas/50 p-4">
        {formattedText.trim().length > 0 ? (
          <pre
            data-testid="instagram-preview-text"
            className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-primary"
          >
            {formattedText}
          </pre>
        ) : (
          <p className="py-8 text-center text-xs text-muted">
            작품 제목과 비평을 입력하면 복사본이 실시간으로 표시됩니다.
          </p>
        )}
      </div>

      <div className="border-t border-subtle p-3.5">
        <button
          type="button"
          disabled={formattedText.trim().length === 0}
          onClick={() => void handleCopy()}
          className={`flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-bold text-white transition-colors disabled:opacity-45 ${
            copied ? 'bg-status-ok' : 'bg-velvet hover:bg-velvet-hover'
          }`}
        >
          {copied ? <Check className="h-4 w-4 shrink-0" /> : <ClipboardCopy className="h-4 w-4 shrink-0" />}
          <span>{copied ? '복사됨' : '복사'}</span>
        </button>
      </div>
    </div>
  );
}
