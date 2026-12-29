export type GeminiModelTier = 'precise' | 'lite';
export type ComposeStudioMode = 'memo' | 'paste' | 'structured';

const OCR_TIER_STORAGE_KEY = 'jh_dress_circle_ocr_tier';
const COMPOSE_MODE_STORAGE_KEY = 'jh_dress_circle_compose_mode';

export function getPreferredOcrTier(): GeminiModelTier {
  try {
    const raw = localStorage.getItem(OCR_TIER_STORAGE_KEY);
    return raw === 'lite' ? 'lite' : 'precise';
  } catch {
    return 'precise';
  }
}

export function setPreferredOcrTier(tier: GeminiModelTier): void {
  try {
    localStorage.setItem(OCR_TIER_STORAGE_KEY, tier);
  } catch {
    // ignore storage errors
  }
}

export function getPreferredComposeMode(): ComposeStudioMode {
  try {
    const raw = localStorage.getItem(COMPOSE_MODE_STORAGE_KEY);
    if (raw === 'paste' || raw === 'structured' || raw === 'memo') return raw;
    return 'memo';
  } catch {
    return 'memo';
  }
}

export function setPreferredComposeMode(mode: ComposeStudioMode): void {
  try {
    localStorage.setItem(COMPOSE_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}
