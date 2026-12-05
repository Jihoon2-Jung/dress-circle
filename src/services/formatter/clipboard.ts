import { Capacitor } from '@capacitor/core';

export type ClipboardReadResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'unsupported' | 'denied' | 'empty' };

/**
 * 1클릭 클립보드 복사 유틸리티
 * - 네이티브(iOS/Android): @capacitor/clipboard(UIPasteboard) 우선 사용 → 비동기 네트워크 저장 후에도 100% 동작
 * - 웹: Navigator Clipboard API + readonly textarea execCommand 폴백
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  if (Capacitor.isNativePlatform()) {
    try {
      const { Clipboard } = await import('@capacitor/clipboard');
      await Clipboard.write({ string: text });
      return true;
    } catch {
      // fall through to web fallbacks
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to textarea fallback
    }
  }

  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

/**
 * 클립보드 텍스트 읽기 유틸리티 (SmartPasteModal 연동)
 */
export async function readTextFromClipboard(): Promise<ClipboardReadResult> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { Clipboard } = await import('@capacitor/clipboard');
      const { value } = await Clipboard.read();
      if (!value || !value.trim()) {
        return { ok: false, reason: 'empty' };
      }
      return { ok: true, text: value };
    } catch {
      return { ok: false, reason: 'denied' };
    }
  }

  if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
    return { ok: false, reason: 'unsupported' };
  }

  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) {
      return { ok: false, reason: 'empty' };
    }
    return { ok: true, text };
  } catch {
    return { ok: false, reason: 'denied' };
  }
}
