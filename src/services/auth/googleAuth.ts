import type { AuthAdapter, AuthTokenResult } from './types';
import { WebGisAuthAdapter } from './webGisAuthAdapter';

export { getGoogleClientId, hasGoogleClientId, isGisScriptLoaded } from './webGisAuthAdapter';
export type { AuthAdapter, AuthTokenResult } from './types';

let activeAdapter: AuthAdapter = new WebGisAuthAdapter();

export function setAuthAdapter(adapter: AuthAdapter): void {
  activeAdapter = adapter;
}

export function getAuthAdapter(): AuthAdapter {
  return activeAdapter;
}

export function isNativeAuth(): boolean {
  return activeAdapter.isNative;
}

export function isAuthConfigured(): boolean {
  return activeAdapter.isConfigured();
}

export function isTokenValid(): boolean {
  return activeAdapter.hasValidToken();
}

export function getAccessToken(): string | null {
  return activeAdapter.getAccessToken();
}

export function ensureAccessToken(options?: { forceRefresh?: boolean }): Promise<string> {
  return activeAdapter.ensureAccessToken(options);
}

export function requestGoogleSignIn(
  prompt: '' | 'consent' | 'select_account' = '',
): Promise<AuthTokenResult> {
  return activeAdapter.signIn(prompt);
}

export function restoreAuthSession(): Promise<AuthTokenResult | null> {
  return activeAdapter.restoreSession();
}

export function signOutGoogle(): Promise<void> {
  return activeAdapter.signOut();
}

export function invalidateAuthToken(): void {
  activeAdapter.invalidateToken();
}
