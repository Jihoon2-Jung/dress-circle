import { Capacitor } from '@capacitor/core';
import { NativeGoogleAuthAdapter } from './nativeGoogleAuthAdapter';
import type { AuthAdapter, AuthTokenResult } from './types';
import { WebGisAuthAdapter } from './webGisAuthAdapter';

export { getGoogleClientId, hasGoogleClientId, isGisScriptLoaded } from './webGisAuthAdapter';
export type { AuthAdapter, AuthTokenResult } from './types';

const webGisAuthAdapter = new WebGisAuthAdapter();
const nativeGoogleAuthAdapter = new NativeGoogleAuthAdapter();
let overrideAdapter: AuthAdapter | null = null;

export function setAuthAdapter(adapter: AuthAdapter | null): void {
  overrideAdapter = adapter;
}

export function resetAuthAdapter(): void {
  overrideAdapter = null;
}

export function getAuthAdapter(): AuthAdapter {
  if (overrideAdapter) {
    return overrideAdapter;
  }
  return Capacitor.isNativePlatform() ? nativeGoogleAuthAdapter : webGisAuthAdapter;
}

export function isNativeAuth(): boolean {
  return getAuthAdapter().isNative;
}

export function isAuthConfigured(): boolean {
  return getAuthAdapter().isConfigured();
}

export function isTokenValid(): boolean {
  return getAuthAdapter().hasValidToken();
}

export function getAccessToken(): string | null {
  return getAuthAdapter().getAccessToken();
}

export function getAuthUserEmail(): string | null {
  return getAuthAdapter().getUserEmail();
}

export function ensureAccessToken(options?: { forceRefresh?: boolean }): Promise<string> {
  return getAuthAdapter().ensureAccessToken(options);
}

export function requestGoogleSignIn(
  prompt: '' | 'consent' | 'select_account' = '',
): Promise<AuthTokenResult> {
  return getAuthAdapter().signIn(prompt);
}

export function restoreAuthSession(): Promise<AuthTokenResult | null> {
  return getAuthAdapter().restoreSession();
}

export function signOutGoogle(): Promise<void> {
  return getAuthAdapter().signOut();
}

export function invalidateAuthToken(): void {
  getAuthAdapter().invalidateToken();
}
