export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const TOKEN_SAFETY_BUFFER_MS = 2 * 60 * 1000;

export interface AuthTokenResult {
  accessToken: string;
  expiresAt: number;
  email?: string;
}

export interface AuthAdapter {
  readonly isNative: boolean;
  isConfigured(): boolean;
  hasValidToken(): boolean;
  getAccessToken(): string | null;
  getTokenExpiresAt(): number | null;
  getUserEmail(): string | null;
  ensureAccessToken(options?: { forceRefresh?: boolean }): Promise<string>;
  signIn(prompt?: '' | 'consent' | 'select_account'): Promise<AuthTokenResult>;
  restoreSession(): Promise<AuthTokenResult | null>;
  signOut(): Promise<void>;
  invalidateToken(): void;
}
