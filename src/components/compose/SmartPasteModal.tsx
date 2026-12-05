import { ClipboardPaste, Sparkles, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BottomSheet } from '@/components/common/BottomSheet';
import { isNativeAuth } from '@/services/auth/googleAuth';
import { readTextFromClipboard } from '@/services/formatter/clipboard';
import {
  parsePastedReviewText,
  type SmartPasteMode,
} from '@/services/formatter/reviewParser';
import type { ComposeDraftPayload } from '@/services/storage/localCache';

interface SmartPasteModalProps {
  open: boolean;
  onClose: () => void;
  onApply: (patch: Partial<ComposeDraftPayload>, mode: 'overwrite' | 'fill_empty') => void;
}

const MODE_LABELS: Record<SmartPasteMode, string> = {
  json: 'AI 구조화 JSON 인식 (100% 정밀 매핑)',
  labeled: '라벨 섹션 형식 인식',
  instagram_text: '일반 인스타 9단 텍스트 스마트 분해',
};

export function SmartPasteModal({ open, onClose, onApply }: SmartPasteModalProps) {
  const [rawText, setRawText] = useState('');
  const [applyMode, setApplyMode] = useState<'overwrite' | 'fill_empty'>('overwrite');
  const [clipboardError, setClipboardError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setClipboardError(null);
    }
  }, [open]);

  const parsed = useMemo(() => {
    if (!rawText.trim()) return null;
    return parsePastedReviewText(rawText);
  }, [rawText]);

  const handleReadClipboard = async () => {
    setClipboardError(null);
    const res = await readTextFromClipboard();
    if (res.ok) {
      setRawText(res.text);
      return;
    }
    if (res.reason === 'unsupported') {
      setClipboardError(
        '이 환경에서는 클립보드 직접 읽기를 지원하지 않습니다. 아래 입력칸에 붙여넣어 주세요.',
      );
      return;
    }
    if (res.reason === 'empty') {
      setClipboardError('클립보드가 비어 있습니다.');
      return;
    }
    setClipboardError(
      isNativeAuth()
        ? '클립보드 읽기 권한이 차단되었습니다. iOS 붙여넣기 팝업에서 허용을 누르거나 아래 입력칸을 길게 눌러 붙여넣기해 주세요.'
        : '클립보드 읽기 권한이 차단되었습니다. 아래 칸에 직접 붙여넣기(Cmd+V)해 주세요.',
    );
  };

  const handleSubmit = () => {
    if (!parsed || parsed.filledFields.length === 0) return;
    onApply(parsed.patch, applyMode);
    setRawText('');
    onClose();
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="AI 글 붙여넣기 자동 채움"
      subtitle="AI가 다듬어 준 JSON 또는 인스타 완성 글을 붙여넣으면 9단 폼이 자동으로 채워집니다"
      maxWidthClass="md:max-w-2xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 text-xs">
            <label className="flex cursor-pointer items-center gap-1.5 font-medium text-primary">
              <input
                type="radio"
                name="smartPasteMode"
                checked={applyMode === 'overwrite'}
                onChange={() => setApplyMode('overwrite')}
                className="accent-velvet"
              />
              감지된 항목 덮어쓰기
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 font-medium text-secondary">
              <input
                type="radio"
                name="smartPasteMode"
                checked={applyMode === 'fill_empty'}
                onChange={() => setApplyMode('fill_empty')}
                className="accent-velvet"
              />
              빈 칸만 채우기
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-subtle bg-elevated px-4 py-2 text-xs font-semibold text-primary hover:bg-surface"
            >
              취소
            </button>
            <button
              type="button"
              disabled={!parsed || parsed.filledFields.length === 0}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 rounded-xl bg-velvet px-4 py-2 text-xs font-bold text-white hover:bg-velvet-hover disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              폼에 자동 채우기
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => void handleReadClipboard()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3 py-1.5 text-xs font-bold text-primary hover:border-velvet/40 hover:bg-surface"
          >
            <ClipboardPaste className="h-3.5 w-3.5 text-velvet" />
            클립보드에서 바로 읽기
          </button>
          {rawText && (
            <button
              type="button"
              onClick={() => setRawText('')}
              className="text-xs font-semibold text-secondary hover:text-primary"
            >
              지우기
            </button>
          )}
        </div>

        {clipboardError && (
          <p className="rounded-xl border border-status-warn/30 bg-status-warn/10 px-3 py-2 text-xs text-status-warn">
            {clipboardError}
          </p>
        )}

        <textarea
          rows={9}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          aria-label="붙여넣기 입력 영역"
          placeholder={`여기에 아래 중 하나를 붙여넣으세요:\n1) 'AI 다듬기용 프롬프트 복사'를 통해 AI가 생성한 JSON 응답\n2) 이미 완성된 인스타 관극 후기 텍스트`}
          className="w-full rounded-2xl border border-subtle bg-elevated/60 p-3.5 font-mono text-base leading-relaxed text-primary placeholder:font-sans placeholder:text-muted focus:border-velvet focus:bg-surface focus:outline-none sm:text-xs"
        />

        {parsed && (
          <div className="space-y-2 rounded-2xl border border-subtle bg-canvas/70 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-status-ok">
                <CheckCircle2 className="h-4 w-4" />
                {MODE_LABELS[parsed.mode]}
              </span>
              <span className="tabular-nums text-[11px] font-semibold text-secondary">
                감지된 항목 {parsed.filledFields.length}개
              </span>
            </div>

            {parsed.filledFields.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {parsed.filledFields.map((label) => (
                  <span
                    key={label}
                    className="rounded-full bg-velvet/10 px-2.5 py-0.5 text-[11px] font-semibold text-velvet"
                  >
                    {label}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-status-warn">인식할 수 있는 항목을 찾지 못했습니다.</p>
            )}

            {parsed.warnings.length > 0 && (
              <div className="space-y-1 pt-1">
                {parsed.warnings.map((w, i) => (
                  <p key={i} className="flex items-start gap-1.5 text-[11px] text-status-warn">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
