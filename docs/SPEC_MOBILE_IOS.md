# JH Dress Circle — iOS 네이티브 앱 개발 상세 작업지시서 (`SPEC_MOBILE_IOS`)

> **문서 안내:** 본 문서는 [MOBILE_IMPLEMENTATION_PLAN.md](./MOBILE_IMPLEMENTATION_PLAN.md)의 실행 명세서이며, **AI 코딩 에이전트가 이 문서 단독으로 M1~M3을 오차 없이 구현·검증**할 수 있도록 파일별 정확한 경로, 심볼명, 전체 코드, 기존 파일 수정 지점, 함정(Pitfalls) 및 검증 명령을 정의합니다.
> - **앱 버전:** `v1.1.1` (2027-01-02 · `package.json` 단일 기준)
> - **상태 (2027-01-02):** **Phase 1~4 (M1~M3 구현 전체) 완료 + M4 운영 설정 및 실기기 검증 + Phase 1(티켓 스캔/크롭 · Apple 단축어 `dresscircle://`) + Phase 2(티켓북·시야·지출 · AI Q&A · 연간 리캡 · 날짜 도우미) + 상용 감성 4단계 UX 개편 + 자동 티켓 경계·원근 정렬 고도화 + 자유 메모(`rawMemo`) 정식 저장 유실 버그 수정 + 앱·iOS·`docs/` 단일 버전 동기화 + 한국어 2단계 메모 다듬기 전후 비교 스튜디오 & 상세 비교 모달 + 작성 화면 단순화(`저장+복사` 제거·주 벨벳 `저장`·`완성본 등록`·줄바꿈 방지) 완료** (`npm run typecheck` 0오류 · Vitest 15스위트 142건 + Worker 7건 + Python 10건 = 159건 통과 · 웹 PWA + Capacitor + Worker 배포/빌드 통과)
> - **연관 문서:** [MOBILE_IMPLEMENTATION_PLAN.md](./MOBILE_IMPLEMENTATION_PLAN.md) · [SPEC_1_UI_ARCH.md](./SPEC_1_UI_ARCH.md) · [SPEC_2_DATA_EXEC.md](./SPEC_2_DATA_EXEC.md)

---

## 0. 확정 사양 및 AI 구현자 불변 규칙

### 0.1 확정 사양표

| 항목 | 확정 값 |
| :--- | :--- |
| **App ID (Bundle ID)** | `com.jihoon.dresscircle` |
| **App Name / Display Name** | `Dress Circle` |
| **프레임워크** | Capacitor 8 (`@capacitor/*` v8.x 동일 메이저 버전 정렬, Minimum **iOS 15.0+**) |
| **iOS 의존성 관리** | **Swift Package Manager 전용** (`CapApp-SPM` 자동 관리 + 서드파티 `GoogleSignIn-iOS`는 `project.pbxproj` 전용 등록) — CocoaPods 설치 금지 |
| **네이티브 Google 인증** | 경량 커스텀 로컬 플러그인 `GoogleDriveAuth` + `GoogleSignIn-iOS` (`upToNextMajorVersion` `10.0.0`) |
| **OAuth Scope** | `https://www.googleapis.com/auth/drive.file` |
| **Google Cloud 프로젝트** | 기존 웹앱(`VITE_GOOGLE_CLIENT_ID`)과 **동일 프로젝트** + 동의 화면 **프로덕션(Production) 게시** |
| **사진 첨부 · 티켓 스캔 전략** | 일반 후기 다중 사진: `Camera.chooseFromGallery()` (최대 10장, `1024px`) · 실물 티켓 스캔: `Camera.takePhoto()` / `Camera.chooseFromGallery({ limit: 1 })` (`2048px` → 앱 내 4꼭짓점 원근 보정 후 `1024px` WebP 저장, 레거시 `getPhoto`/`pickImages` 미사용) |
| **클립보드 · URL Scheme 브릿지** | `@capacitor/clipboard` (`UIPasteboard`) + `Info.plist` `CFBundleURLTypes:1` `dresscircle://` (`import?mode=memo|paste&text=...`, `scan`) · `initAppUrlOpenListener` |
| **Worker CORS** | `ALLOWED_ORIGINS`에 `capacitor://localhost,https://localhost` 포함 |
| **Mac / CI 빌드 환경** | Intel Mac(`x86_64`) → 로컬 Xcode 미설치, **GitHub Actions (`macos-26-intel` 기본 · `xcode-27` 옵션) 무서명 `.ipa` 빌드** + Sideloadly/SideStore 무료 서명 |

### 0.2 AI 구현자 절대 준수 6원칙

1. **Public 저장소 보안 가드레일:** 코드·문서·테스트 Fixture에 실제 개인 관극 후기 원문, Instagram Export 데이터, 실제 Google OAuth Client ID, Cloudflare API 토큰/계정 ID, 개인 이메일, 로컬 절대 경로(`/Users/...`)를 절대 기재하지 않습니다. `Local.xcconfig`는 `.gitignore`로 차단하고 `Local.xcconfig.example`만 커밋합니다.
2. **도메인 불변식 유지:** 별점/점수 UI 및 스키마 필드(`rating`/`score`/`stars`) 금지, 인스타 복사 시 `recommendation`은 항상 `+ ` 부록보다 선행, `hideHashtagsOnCopy === true`일 때 복사 텍스트에서만 해시태그 생략 원칙을 훼손하지 않습니다.
3. **CocoaPods 사용 금지:** 반드시 `npx cap add ios --packagemanager SPM`만 사용하며 `Podfile`을 생성하지 않습니다.
4. **레거시 Camera API 사용 금지:** `@capacitor/camera@8.2+`의 `getPhoto()`와 `pickImages()`는 `@deprecated`이며 `pickImages()`는 iOS `.limited` 사진 권한에서 거부되는 결함이 있으므로 **반드시 `Camera.chooseFromGallery()`만 사용**합니다.
5. **기존 웹 테스트 계약 3건 보존 (변경 금지):**
   - `tests/uiComponents.test.tsx`와 `tests/auditFixes.test.tsx`가 `vi.spyOn(photoPicker, 'pickImageFilesFromBrowser')`를 호출하므로 함수명 `pickImageFilesFromBrowser`와 `Promise<File[]>` 시그니처를 유지합니다.
   - `tests/auditFixes.test.tsx`가 `SmartPasteModal`의 클립보드 거부 오류에서 `"클립보드 읽기 권한이 차단되었습니다"` 문자열을 검사하므로 문구 접두사를 반드시 유지합니다.
   - `src/services/auth/types.ts`의 `TOKEN_SAFETY_BUFFER_MS = 2 * 60 * 1000`을 변경하지 않습니다.
6. **문서 동기화 (`AGENTS.md`):** M1~M3 구현을 마칠 때 `MOBILE_IMPLEMENTATION_PLAN.md`, `SPEC_MOBILE_IOS.md`, `IMPLEMENTATION_PLAN.md`의 상태와 실제 테스트 건수를 동기화합니다.

> **참고:** 검토 단계에서 논의된 웹 선행 안정화 6건(사진 지연 삭제, `ConflictModal` 반환 체크, 에러 처리, 수정 드래프트 타임스탬프 비교, 순수 초성 Worker 호출 제외, 웹 GIS 1시간 토큰 캐시)은 커밋 `bc3d2b3`~`50a9d58`에서 **이미 완료**되었으므로 중복 작업 없이 M1부터 시작합니다.

---

## 1. [M1] Cloudflare Worker CORS · Capacitor 8 패키지 · 루트 설정

### 1.1 Cloudflare Worker CORS 설정 (`workers/embedding-proxy/wrangler.toml`)

`workers/embedding-proxy/src/index.ts`의 `isOriginAllowed()`는 이미 `env.ALLOWED_ORIGINS`를 쉼표로 파싱해 소문자 정규화 비교를 수행합니다. 코드 수정 없이 `workers/embedding-proxy/wrangler.toml` L10을 아래와 같이 수정합니다.

```toml
[vars]
# 콤마(,)로 여러 출처 지정 가능. 배포 시 --var 또는 Cloudflare Dashboard에서 본인 GitHub Pages 출처를 설정하세요.
ALLOWED_ORIGINS = "https://your-username.github.io,http://localhost:*,http://127.0.0.1:*,capacitor://localhost,https://localhost"
```

* **중요:** 실제 운영 중인 Worker는 Cloudflare Dashboard(`Build → Compute → Workers & Pages → Settings → Runtime variables and secrets → ALLOWED_ORIGINS`)에 배포 시점 값이 저장되어 있을 수 있으므로, M4에서 반드시 Dashboard 변수까지 함께 업데이트하고 `npx wrangler deploy`로 재배포해야 합니다.

### 1.2 Capacitor 8 npm 패키지 설치

`JH_Dress_Circle/` 루트에서 실행합니다. (A1 결정에 따라 `@capacitor/android`는 설치하지 않습니다.)

```bash
npm install @capacitor/core @capacitor/app @capacitor/status-bar @capacitor/filesystem @capacitor/share @capacitor/clipboard @capacitor/camera
npm install -D @capacitor/cli @capacitor/ios
```

* 설치 후 `package.json`에서 `@capacitor/core`, `@capacitor/cli`, `@capacitor/ios`가 모두 동일 메이저 `^8.x`인지 확인합니다.

### 1.3 `package.json` 스크립트 추가

기존 `build:mobile`은 유지하고 iOS sync/open 스크립트를 추가합니다.

```json
{
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "build:mobile": "tsc --noEmit && vite build --mode capacitor",
    "preview": "vite preview",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "cap:sync:ios": "npm run build:mobile && npx cap sync ios",
    "cap:open:ios": "npx cap open ios"
  }
}
```

### 1.4 `.gitignore` 확인 및 `.gitattributes` 신규 생성

* **`.gitignore`:** 이미 L52~64에 `ios/App/Config/Local.xcconfig`, `ios/DerivedData/`, `ios/SourcePackages/`, `ios/ipa_staging/`, `*.ipa`, `*.keystore`, `*.jks`, `keystore.properties`, `*.p12`, `*.mobileprovision`, `GoogleService-Info.plist`, `google-services.json`이 선언되어 있으므로 중복 추가하지 않습니다.
* **`.gitattributes` (신규 생성):**

```gitattributes
* text=auto eol=lf

*.sh text eol=lf
gradlew text eol=lf
*.pbxproj text eol=lf
*.plist text eol=lf
*.swift text eol=lf
*.kt text eol=lf
*.gradle text eol=lf
*.xml text eol=lf

*.bat text=crlf
*.cmd text=crlf

*.png binary
*.jpg binary
*.webp binary
*.ico binary
*.jar binary
```

### 1.5 `capacitor.config.ts` 신규 생성

```typescript
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.jihoon.dresscircle',
  appName: 'Dress Circle',
  webDir: 'dist',
  zoomEnabled: false,
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
  ios: {
    contentInset: 'never',
  },
  plugins: {
    StatusBar: {
      overlaysWebView: true,
    },
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
    },
  },
};

export default config;
```

### 1.6 `tsconfig.json` 수정 (`capacitor.config.ts` 타입 체크 포함)

`npm run typecheck` 및 `npm run build:mobile` 시 `capacitor.config.ts`의 타입 오류를 함께 검증하도록 `tsconfig.json` L24의 `include` 배열에 `"capacitor.config.ts"`를 추가합니다.

```json
  "include": ["src", "tests", "vite.config.ts", "tailwind.config.ts", "capacitor.config.ts"]
```

### 1.7 `vite.config.ts` 점검 (수정 불필요)

기존 `vite.config.ts`에는 이미 `mode === 'capacitor'` 시 `base: './'`, `VitePWA` 제외, `strip-web-gis-script-for-capacitor` 플러그인(`accounts.google.com/gsi/client` `<script>` 제거)이 구현되어 있습니다.

**M1 자가 검증 명령:**
```bash
npm run build && test -f dist/sw.js && grep -q '/dress-circle/' dist/index.html
npm run build:mobile && test ! -f dist/sw.js && grep -q './assets/' dist/index.html && ! grep -q 'accounts.google.com/gsi/client' dist/index.html
```

---

## 2. [M2-A] 네이티브 Google Drive 인증 어댑터 (`GoogleDriveAuth`)

### 2.1 `src/plugins/googleDriveAuth.ts` (신규 생성)

```typescript
import { registerPlugin } from '@capacitor/core';

export interface NativeAuthSessionResult {
  signedIn?: boolean;
  accessToken?: string;
  expiresAt?: number; // Unix epoch ms (iOS GIDSignIn expirationDate 제공)
  email?: string;
}

export interface GoogleDriveAuthPlugin {
  /** 사용자 상호작용 기반 최초 로그인 + drive.file 권한 동의 */
  signIn(): Promise<NativeAuthSessionResult>;
  /** 앱 부팅 시 이전 로그인 세션 무음 복원 (미로그인/미동의 시 signedIn: false) */
  restoreSession(): Promise<NativeAuthSessionResult>;
  /** 유효 토큰 반환 또는 백그라운드 무음 갱신 */
  getAccessToken(options?: { forceRefresh?: boolean }): Promise<NativeAuthSessionResult>;
  /** 연결 해제 및 OS/SDK 토큰 캐시 정리 */
  signOut(): Promise<void>;
}

export const GoogleDriveAuth = registerPlugin<GoogleDriveAuthPlugin>('GoogleDriveAuth');
```

### 2.2 `src/services/auth/nativeGoogleAuthAdapter.ts` (신규 생성)

`JH_Wine_Forest` 2차 감사에서 검증된 Single-Flight 중복 호출 방지, `sessionGeneration` 레이스 차단, **`NETWORK_ERROR` 오프라인 세션 보존** 로직을 기반으로 하되, **`restoreSession()`에서도 일시 네트워크 오류(`NETWORK_ERROR`)를 일반 `Error`로 재전파해 실제 `signedIn: false`(`null`)와 구분**하도록 보강합니다. 버퍼 상수는 `JH_Dress_Circle`의 `./types` (`TOKEN_SAFETY_BUFFER_MS = 2 * 60 * 1000`)를 공유합니다. *(주의: `JH_Wine_Forest` 원본 파일을 그대로 복사하지 말고 아래 전체 코드를 사용합니다.)*

```typescript
import {
  GoogleDriveAuth,
  type GoogleDriveAuthPlugin,
  type NativeAuthSessionResult,
} from '@/plugins/googleDriveAuth';
import { AuthRequiredError } from '@/services/storage/types';
import {
  TOKEN_SAFETY_BUFFER_MS,
  type AuthAdapter,
  type AuthTokenResult,
} from './types';

export const DEFAULT_NATIVE_TTL_MS = 50 * 60 * 1000;

interface NativeAuthSession {
  accessToken: string | null;
  expiresAt: number;
  email: string | null;
}

export class NativeGoogleAuthAdapter implements AuthAdapter {
  readonly isNative = true;

  private session: NativeAuthSession = {
    accessToken: null,
    expiresAt: 0,
    email: null,
  };

  private inflightRefresh: Promise<string> | null = null;
  private inflightForcedRefresh: Promise<string> | null = null;
  private sessionGeneration = 0;

  constructor(
    private readonly plugin: GoogleDriveAuthPlugin = GoogleDriveAuth,
    private readonly nowFn: () => number = () => Date.now(),
  ) {}

  isConfigured(): boolean {
    return true;
  }

  hasValidToken(): boolean {
    return Boolean(
      this.session.accessToken && this.nowFn() < this.session.expiresAt - TOKEN_SAFETY_BUFFER_MS,
    );
  }

  getAccessToken(): string | null {
    return this.hasValidToken() ? this.session.accessToken : null;
  }

  getTokenExpiresAt(): number | null {
    return this.hasValidToken() ? this.session.expiresAt : null;
  }

  getUserEmail(): string | null {
    return this.session.email;
  }

  invalidateToken(): void {
    this.session = {
      ...this.session,
      accessToken: null,
      expiresAt: 0,
    };
  }

  private clearSessionState(): void {
    this.session = {
      accessToken: null,
      expiresAt: 0,
      email: null,
    };
  }

  private isTransientNetworkError(combinedUpper: string): boolean {
    return /NETWORK|OFFLINE|INTERNET|TIMED?\s*OUT|NSURLERROR|CONNECTION|FAILED TO FETCH/i.test(
      combinedUpper,
    );
  }

  private applySessionResult(
    res: NativeAuthSessionResult,
    expectedGen: number,
  ): AuthTokenResult | null {
    if (expectedGen !== this.sessionGeneration) {
      return null;
    }
    if (!res || res.signedIn === false || !res.accessToken) {
      return null;
    }
    const expiresAt =
      typeof res.expiresAt === 'number' && Number.isFinite(res.expiresAt) && res.expiresAt > 0
        ? res.expiresAt
        : this.nowFn() + DEFAULT_NATIVE_TTL_MS;
    const email = res.email?.trim() || this.session.email || undefined;
    this.session = {
      accessToken: res.accessToken,
      expiresAt,
      email: email ?? null,
    };
    return {
      accessToken: res.accessToken,
      expiresAt,
      email,
    };
  }

  private normalizeError(err: unknown, mode: 'interactive' | 'silent'): Error {
    const rawCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    const rawMsg =
      err instanceof Error
        ? err.message
        : typeof err === 'object' && err !== null && 'message' in err
          ? String((err as { message?: unknown }).message ?? '')
          : String(err ?? '');
    const combined = `${rawCode} ${rawMsg}`.toUpperCase();

    if (combined.includes('USER_CANCELLED')) {
      return new Error('구글 로그인을 취소했습니다.');
    }
    if (combined.includes('SCOPE_DENIED')) {
      this.clearSessionState();
      return new AuthRequiredError(
        'Google Drive 접근 권한(drive.file)이 필요합니다. 다시 로그인해 주세요.',
      );
    }
    // CRITICAL: 오프라인/일시 네트워크 단절 시 SESSION_EXPIRED 체크보다 반드시 먼저 분기해 이메일 세션 보존
    if (mode === 'silent' && this.isTransientNetworkError(combined)) {
      this.invalidateToken();
      return new Error(rawMsg || '네트워크 연결이 불안정해 토큰을 갱신할 수 없습니다.');
    }
    if (combined.includes('SESSION_EXPIRED')) {
      this.clearSessionState();
      return new AuthRequiredError('구글 인증 세션이 만료되었습니다. 다시 로그인해 주세요.');
    }
    if (mode === 'silent') {
      this.clearSessionState();
      return new AuthRequiredError(rawMsg || '구글 인증 세션이 만료되었습니다. 다시 로그인해 주세요.');
    }
    return new Error(rawMsg || '구글 로그인 중 오류가 발생했습니다.');
  }

  async ensureAccessToken(options?: { forceRefresh?: boolean }): Promise<string> {
    const forceRefresh = Boolean(options?.forceRefresh);
    if (!forceRefresh && this.hasValidToken() && this.session.accessToken) {
      return this.session.accessToken;
    }

    if (forceRefresh) {
      if (this.inflightForcedRefresh) {
        return this.inflightForcedRefresh;
      }
    } else if (this.inflightForcedRefresh) {
      return this.inflightForcedRefresh;
    } else if (this.inflightRefresh) {
      return this.inflightRefresh;
    }

    const startGen = this.sessionGeneration;
    const task = (async (): Promise<string> => {
      try {
        const res = await this.plugin.getAccessToken({ forceRefresh });
        const applied = this.applySessionResult(res, startGen);
        if (!applied) {
          if (startGen === this.sessionGeneration) {
            this.clearSessionState();
          }
          throw new AuthRequiredError('구글 인증 세션이 만료되었습니다. 다시 로그인해 주세요.');
        }
        return applied.accessToken;
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          throw err;
        }
        throw this.normalizeError(err, 'silent');
      }
    })();

    if (forceRefresh) {
      this.inflightForcedRefresh = task;
    } else {
      this.inflightRefresh = task;
    }
    try {
      return await task;
    } finally {
      if (forceRefresh && this.inflightForcedRefresh === task) {
        this.inflightForcedRefresh = null;
      } else if (!forceRefresh && this.inflightRefresh === task) {
        this.inflightRefresh = null;
      }
    }
  }

  async restoreSession(): Promise<AuthTokenResult | null> {
    const startGen = this.sessionGeneration;
    try {
      const res = await this.plugin.restoreSession();
      const applied = this.applySessionResult(res, startGen);
      if (!applied) {
        if (startGen === this.sessionGeneration) {
          this.clearSessionState();
        }
        return null;
      }
      return applied;
    } catch (err) {
      const rawCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      const rawMsg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
            ? String((err as { message?: unknown }).message ?? '')
            : String(err ?? '');
      const combined = `${rawCode} ${rawMsg}`.toUpperCase();
      if (startGen === this.sessionGeneration) {
        this.invalidateToken();
      }
      // 일시 네트워크 오류(NETWORK_ERROR 등)는 null(실제 미로그인)과 구분되도록 일반 Error로 재전파
      // → 호출부(hydrate 등)가 navigator.onLine 오보고와 무관하게 오프라인 세션을 보존 가능
      if (this.isTransientNetworkError(combined)) {
        throw new Error(rawMsg || '네트워크 연결이 불안정해 세션을 복원할 수 없습니다.');
      }
      return null;
    }
  }

  async signIn(): Promise<AuthTokenResult> {
    const startGen = this.sessionGeneration;
    try {
      const res = await this.plugin.signIn();
      const applied = this.applySessionResult(res, startGen);
      if (!applied) {
        throw new Error('구글 로그인에 실패했습니다.');
      }
      return applied;
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        throw err;
      }
      throw this.normalizeError(err, 'interactive');
    }
  }

  async signOut(): Promise<void> {
    this.sessionGeneration += 1;
    this.clearSessionState();
    this.inflightRefresh = null;
    this.inflightForcedRefresh = null;
    try {
      await this.plugin.signOut();
    } catch {
      // ignore signOut cleanup failure
    }
  }
}
```

### 2.3 `src/services/auth/googleAuth.ts` (수정)

* `Capacitor.isNativePlatform()` 결과에 따라 `nativeGoogleAuthAdapter` 또는 `webGisAuthAdapter`를 기본 어댑터로 선택합니다.
* 기존 `setAuthAdapter(adapter)` 테스트 훅을 유지하되, `overrideAdapter` 패턴으로 두고 `resetAuthAdapter()`를 추가해 테스트 간 누수를 막습니다.
* `getAuthUserEmail(): string | null` 파사드 함수를 추가 export합니다.

```typescript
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
```

### 2.4 `src/services/storage/googleDriveAdapter.ts` 점검

* 이미 L45~71 `fetchDrive()`가 `await ensureAccessToken()` 및 `401` 시 `isNativeAuth() && !retried` 1회 `forceRefresh: true` 재시도를 구현하고 있으므로 **추가 수정 불필요**입니다.

---

## 3. [M2-B] 네이티브 브릿지 · 클립보드 · 다중 앨범 피커

### 3.1 `src/services/native/nativeBridge.ts` (신규 생성)

A1 결정에 따라 iOS 구현과 함께 Android 선행 호환 코드(`SystemBars`, `initAndroidBackButton`)를 단일 모듈에 포함합니다.

```typescript
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { handleTopModalBack } from '@/components/common/BottomSheet';
import type { ThemeMode } from '@/types/schema';

/**
 * Light/Dark 테마 변경 시 OS 상태바(및 Android 시스템 바) 스타일 동기화
 */
export async function syncStatusBar(theme: ThemeMode): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const platform = Capacitor.getPlatform();
    if (platform === 'android') {
      await SystemBars.setStyle({
        style: theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
      }).catch(() => undefined);
      const { StatusBar, Style } = await import('@capacitor/status-bar');
      await StatusBar.setStyle({
        style: theme === 'dark' ? Style.Dark : Style.Light,
      }).catch(() => undefined);
      await StatusBar.setBackgroundColor({
        color: theme === 'dark' ? '#101013' : '#FAF8F5',
      }).catch(() => undefined);
      return;
    }
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setOverlaysWebView({ overlay: true }).catch(() => undefined);
    await StatusBar.setStyle({
      style: theme === 'dark' ? Style.Dark : Style.Light,
    });
  } catch {
    // ignore native status bar errors
  }
}

/**
 * JSON 내보내기:
 * - 웹: Blob + <a download>
 * - 네이티브: Directory.Cache 작성 후 Share.share({ title, url, dialogTitle })
 *   (CRITICAL: iOS 파일 앱 저장 시 text.txt 중복 생성을 막기 위해 text 필드 전달 금지!)
 */
export async function exportJsonWithNativeShare(
  fileName: string,
  jsonText: string,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (!Capacitor.isNativePlatform()) {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return 'downloaded';
  }

  try {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ]);

    await Filesystem.writeFile({
      path: fileName,
      data: jsonText,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });

    const { uri } = await Filesystem.getUri({
      path: fileName,
      directory: Directory.Cache,
    });

    await Share.share({
      title: 'Dress Circle 관극 백업 내보내기',
      url: uri,
      dialogTitle: 'theater_db.json 내보내기',
    });
    return 'shared';
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (/cancel|abort/i.test(msg)) {
      return 'cancelled';
    }
    throw err;
  }
}

export interface AndroidBackHandlers {
  getPathname: () => string;
  navigateBack: () => void;
  navigateHome: () => void;
  showExitHint: () => void;
}

/**
 * Android 하드웨어/제스처 뒤로가기 선행 호환 핸들러 (iOS/웹에서는 즉시 no-op 반환)
 */
export async function initAndroidBackButton(handlers: AndroidBackHandlers): Promise<() => void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return () => {};
  }

  let removed = false;
  let lastBackPressAt = 0;

  try {
    const { App } = await import('@capacitor/app');
    const handle = await App.addListener('backButton', ({ canGoBack }) => {
      if (handleTopModalBack()) return;
      if (handlers.getPathname() !== '/') {
        if (canGoBack) {
          handlers.navigateBack();
        } else {
          handlers.navigateHome();
        }
        return;
      }
      const now = Date.now();
      if (now - lastBackPressAt < 2000) {
        void App.exitApp();
      } else {
        lastBackPressAt = now;
        handlers.showExitHint();
      }
    });

    if (removed) {
      void handle.remove();
      return () => {};
    }
    return () => {
      removed = true;
      void handle.remove();
    };
  } catch {
    return () => {
      removed = true;
    };
  }
}

export interface AppLifecycleHandlers {
  onResume: () => void;
}

/**
 * 포그라운드 복귀 감지:
 * - 네이티브: @capacitor/app appStateChange (iOS 백그라운드→포그라운드 전환 즉시 감지)
 * - 웹: document visibilitychange
 */
export async function initAppLifecycleListeners(
  handlers: AppLifecycleHandlers,
): Promise<() => void> {
  if (!Capacitor.isNativePlatform()) {
    if (typeof document === 'undefined') return () => {};
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handlers.onResume();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }

  let removed = false;
  try {
    const { App } = await import('@capacitor/app');
    const stateHandle = await App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        handlers.onResume();
      }
    });
    if (removed) {
      void stateHandle.remove();
      return () => {};
    }
    return () => {
      removed = true;
      void stateHandle.remove();
    };
  } catch {
    return () => {
      removed = true;
    };
  }
}
```

### 3.2 `src/services/formatter/clipboard.ts` (수정)

* `ComposePage.tsx`의 `await addReview()` 이후 `copyTextToClipboard()`는 iOS WKWebView에서 User Activation 만료로 `navigator.clipboard.writeText()`가 차단됩니다. `@capacitor/clipboard` (`UIPasteboard`) 분기로 이를 완전히 해결합니다.
* `SmartPasteModal.tsx`가 사용할 `readTextFromClipboard()`도 함께 제공합니다.

```typescript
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
```

### 3.3 `src/services/media/photoPicker.ts` (수정 — A2 앨범 다중 선택 전용)

* **중요:** 기존 테스트가 `vi.spyOn(photoPicker, 'pickImageFilesFromBrowser')`를 사용하므로 export 심볼명 `pickImageFilesFromBrowser`를 유지하고 `pickReviewPhotos` alias를 함께 export합니다.
* `@capacitor/camera@8.2+`의 공식 메서드 `Camera.chooseFromGallery()`를 사용해 `allowMultipleSelection: true`, `limit: 10`, `targetWidth: 1024`, `targetHeight: 1024`, `quality: 92`, `correctOrientation: true`를 지정합니다.
* **방어 필터 및 `webPath` 폴백:** `chooseFromGallery()`는 신규 API이므로 동영상(`item.type !== undefined && item.type !== MediaType.Photo` 또는 `blob.type.startsWith('video/')`)만 방어적으로 배제하고(엄격 `=== MediaType.Photo` 대신 `!== undefined` 가드로 목/브릿지 호환 유지), `item.webPath`가 비어 있을 때 `item.uri`가 있으면 `Capacitor.convertFileSrc(item.uri)`로 폴백합니다.
* **메모리 안전:** 반환된 `results`를 `Promise.all` 대신 **순차 `for` 루프**로 `fetch(webPath)` → `blobToFile()` 변환해 iPhone WKWebView Jetsam 피크를 방지합니다.

```typescript
import { Capacitor } from '@capacitor/core';
import { useTheaterStore } from '@/store/useTheaterStore';

export interface PickPhotoOptions {
  /** 다중 선택 시 최대 장수 제한 (기본 10장) */
  limit?: number;
}

function extensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('heic')) return 'heic';
  return 'jpg';
}

function blobToFile(blob: Blob, index: number): File {
  const mime = blob.type || 'image/jpeg';
  const ext = extensionForMime(mime);
  const name = `theater_photo_${Date.now()}_${index + 1}.${ext}`;
  return new File([blob], name, { type: mime, lastModified: Date.now() });
}

/**
 * 웹/모바일 공용 다중 사진 선택 헬퍼 (앨범 전용)
 * - 네이티브: Capacitor Camera.chooseFromGallery()로 PHPickerViewController 다중 선택 + 1024px 1차 다운샘플링
 * - 웹: <input type="file" accept="image/*" multiple> (cancel/focus 누수 방어 포함)
 */
export async function pickImageFilesFromBrowser(
  multiple = true,
  options: PickPhotoOptions = {},
): Promise<File[]> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { Camera, MediaType, MediaTypeSelection } = await import('@capacitor/camera');
      const limit = multiple ? (options.limit ?? 10) : 1;
      const picked = await Camera.chooseFromGallery({
        mediaType: MediaTypeSelection.Photo,
        allowMultipleSelection: multiple,
        limit,
        targetWidth: 1024,
        targetHeight: 1024,
        quality: 92,
        correctOrientation: true,
      });

      const files: File[] = [];
      const items = picked.results ?? [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (!item) continue;
        if (item.type !== undefined && item.type !== MediaType.Photo) continue;
        const webPath = item.webPath ?? (item.uri ? Capacitor.convertFileSrc(item.uri) : undefined);
        if (!webPath) continue;
        const res = await fetch(webPath);
        if (!res.ok) continue;
        const blob = await res.blob();
        if (blob.type.startsWith('video/')) continue;
        files.push(blobToFile(blob, i));
      }
      return files;
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      const msg = err instanceof Error ? err.message : String(err ?? '');

      if (code === 'OS-PLUG-CAMR-0020' || /cancel/i.test(msg)) {
        return [];
      }

      const friendly =
        code === 'OS-PLUG-CAMR-0005' || /denied|permission/i.test(msg)
          ? '사진 라이브러리 접근 권한이 거부되었습니다. 기기 설정에서 사진 접근 권한을 허용해 주세요.'
          : `사진을 불러오지 못했습니다: ${msg || '알 수 없는 오류'}`;
      useTheaterStore.getState().showToast(friendly, 'danger');
      return [];
    }
  }

  if (typeof document === 'undefined') {
    return [];
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = multiple;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.opacity = '0';

    let settled = false;
    let focusTimerId: number | null = null;
    const supportsNativeCancel =
      'oncancel' in (input as unknown as Record<string, unknown>);

    const cleanup = (files: File[]) => {
      if (settled) return;
      settled = true;
      if (focusTimerId !== null) {
        window.clearTimeout(focusTimerId);
        focusTimerId = null;
      }
      window.removeEventListener('focus', handleWindowFocus);
      input.remove();
      resolve(files);
    };

    const handleChange = () => {
      cleanup(Array.from(input.files ?? []));
    };

    const handleCancel = () => {
      cleanup([]);
    };

    const handleWindowFocus = () => {
      if (supportsNativeCancel) return;
      if (focusTimerId !== null) window.clearTimeout(focusTimerId);
      focusTimerId = window.setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          cleanup([]);
        }
      }, 3000);
    };

    input.addEventListener('change', handleChange, { once: true });
    input.addEventListener('cancel', handleCancel, { once: true });
    if (!supportsNativeCancel) {
      window.addEventListener('focus', handleWindowFocus, { once: true });
    }

    document.body.appendChild(input);
    input.click();
  });
}

export const pickReviewPhotos = pickImageFilesFromBrowser;
```

* **참고 (`SettingsPage.tsx` `photo_bundle` 일괄 선택):** `photo_bundle/` 내 이미 1024px WebP로 변환된 파일들은 iPhone **파일(Files) 앱**이나 Mac 브라우저에서 선택해야 하므로, `SettingsPage.tsx`의 `bundleInputRef`(`<input type="file" accept="image/webp,image/jpeg,image/png" multiple>`)는 변경하지 않습니다.

---

## 4. [M2-C] 스토어(`useTheaterStore.ts`) · 캐시(`localCache.ts`) · 동기화(`syncEngine.ts`) · 사진 로더(`photoLoader.ts`) 수정

### 4.1 `src/services/storage/localCache.ts`

* `CachedAppState` 인터페이스(L9~19)에 선택 필드를 추가합니다 (`DB_VERSION = 1` 유지, 기존 캐시와 100% 호환):

```typescript
export interface CachedAppState {
  id: 'singleton';
  data: TheaterDatabase | null;
  fileId: string | null;
  lastSyncedModifiedTime: string | null;
  hasUnsyncedChanges: boolean;
  embeddingsFileId: string | null;
  hasUnsyncedEmbeddings: boolean;
  storageMode: StorageMode;
  authUserEmail?: string | null;
  updatedAt: string;
}
```

### 4.2 `src/services/storage/syncEngine.ts`

* `SavePolicyParams`(L41~47)에 `onSaved?: (saved: { fileId: string; modifiedTime: string }) => void;`를 추가하고, L129 `const saved = await adapter.saveDb(params.fileId, payloadToSave, expected);` 바로 다음 줄에 `params.onSaved?.(saved);`를 호출합니다. (Write Mutex가 풀리기 전에 `fileId`와 `lastSyncedModifiedTime`을 즉시 스토어에 반영해 연속 편집 자가 충돌을 원천 차단)

### 4.3 `src/store/useTheaterStore.ts` (10개 정확한 수정 포인트)

1. **Imports 추가:**
   * `import { Capacitor } from '@capacitor/core';`
   * `@/services/auth/googleAuth`에서 `getAuthUserEmail`, `isNativeAuth` 추가 import
   * `import { syncStatusBar } from '@/services/native/nativeBridge';`
2. **`applyThemeToDom(theme)` (L179~186):**
   * 함수 마지막에 `void syncStatusBar(theme);` 호출 추가.
3. **`detectDeviceLabel()` (L188~197):**
   * 최상단에 네이티브 플랫폼 분기 추가:
     ```typescript
     if (Capacitor.isNativePlatform()) {
       const platform = Capacitor.getPlatform();
       if (platform === 'ios') return 'iOS App';
       if (platform === 'android') return 'Android App';
       return 'Mobile App';
     }
     ```
4. **신규 상태·액션·모듈 헬퍼:**
   * `TheaterStoreState`에 `authUserEmail: string | null;` (초기값 `null`), `authRestoring: boolean;` (초기값 `false`), 및 `syncOnForegroundResume: (options?: { force?: boolean }) => Promise<void>;` 추가.
   * 스토어 팩토리 내부에 `let lastRemoteSyncCheckAt = 0;` 및 `const RESUME_SYNC_THROTTLE_MS = 30_000;` 선언.
   * `syncNativeAuthStateIfNeeded()` 헬퍼 추가: 네이티브 `google_drive` 모드에서 백그라운드 무음 복원/저장이 성공하면 `googleConnected: true`, `authRestoring: false`, `authUserEmail`, `authRevision + 1`을 동기화.
   * `persistLocalSnapshot` (L291~302)에 `authUserEmail: state.authUserEmail` 포함.
5. **`pushEmbeddingsIfPossible` (L311 — 누락 주의!):**
   ```typescript
   if (state.storageMode === 'google_drive' && !isNativeAuth() && !isTokenValid()) return;
   ```
6. **`hydrate()` (L410~471) 비블로킹 재설계 + `authRestoring` & `NETWORK_ERROR` 오프라인 보존:**
   * IndexedDB `cached`와 `cachedEmbeddings`를 읽은 직후, **네이티브(`isNativeAuth()`)에서는 `restoreAuthSession()`을 `await`하지 않고 즉시 `isHydrated: true`로 전환**해 오프라인/지하철 실행 시 스플래시 화면 멈춤을 원천 차단합니다.
   * `web` (`!isNativeAuth()`): 기존처럼 `restoreAuthSession()`(동기 `localStorage` 파싱) 후 `isHydrated: true`, `authRestoring: false`.
   * `native` (`isNativeAuth()`):
     * `const willRestoreInBackground = Boolean(parsedDb && mode === 'google_drive' && !isTokenValid());`
     * 즉시 `set({ isHydrated: true, db: parsedDb, embeddingIndex: parsedEmbeddings, storageMode: mode, fileId: ..., embeddingsFileId: ..., lastSyncedModifiedTime: ..., hasUnsyncedChanges: dirty, hasUnsyncedEmbeddings: ..., authUserEmail: cached?.authUserEmail ?? null, googleConnected: mode === 'google_drive' && isTokenValid(), authRestoring: willRestoreInBackground, syncStatus: !parsedDb ? 'idle' : dirty ? 'offline_dirty' : 'synced' })`.
     * 이어서 `if (willRestoreInBackground)` 백그라운드 비동기 IIFE 실행 (`.catch(() => null)`로 삼키지 않고 `try/catch`로 `NETWORK_ERROR`와 실제 `null` 구분):
       ```typescript
       void (async () => {
         try {
           const restored = await restoreAuthSession();
           if (get().storageMode !== 'google_drive' || !get().db) {
             set({ authRestoring: false });
             return;
           }
           if (restored) {
             // googleConnected: true와 authRestoring: false를 단일 set()으로 원자 전환해 중간 프레임 깜빡임 차단
             set((s) => ({
               googleConnected: true,
               authRestoring: false,
               authUserEmail: restored.email ?? getAuthUserEmail() ?? s.authUserEmail,
               authRevision: s.authRevision + 1,
               syncError: null,
             }));
             await persistLocalSnapshot();
             if (get().hasUnsyncedChanges) {
               await get().flushPendingChanges();
             } else {
               await get().pullFromRemote({ silent: true });
             }
             if (get().hasUnsyncedEmbeddings) {
               await pushEmbeddingsIfPossible();
             }
           } else {
             const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
             set((s) => ({
               authRestoring: false,
               syncStatus: !isOffline && s.hasUnsyncedChanges ? 'auth_required' : s.syncStatus,
             }));
           }
         } catch {
           // NETWORK_ERROR 등 일시 네트워크 오류: iOS navigator.onLine 오보고와 무관하게 오프라인 세션·캐시 보존
           set({ authRestoring: false });
         }
       })();
       ```
7. **`pullFromRemote` (L643~728) & `flushPendingChanges` (L730~813):**
   * L650: `if (state.storageMode === 'google_drive' && !isNativeAuth() && !isTokenValid())`
   * L733: `if (initialState.storageMode === 'google_drive' && !isNativeAuth() && !isTokenValid())`
   * `flushPendingChanges`의 `syncEngine.saveWithPolicy` 객체에 `onSaved` 훅 추가:
     ```typescript
     onSaved: (saved) => {
       if (get().storageMode !== 'google_drive' || !get().db) return;
       set({ fileId: saved.fileId, lastSyncedModifiedTime: saved.modifiedTime });
     },
     ```
   * **중요 (`pullFromRemote` 조기 반환 분기 누락 금지):** `pullFromRemote`에서 Drive API 호출이 성공한 **모든 3개 반환 분기**—L665(`!found`), **L673(`remoteMod === state.lastSyncedModifiedTime` 변경 없음 조기 반환)**, L710(원격 DB 반영 완료)—및 `flushPendingChanges` 성공 시 모두 `lastRemoteSyncCheckAt = Date.now();`와 `syncNativeAuthStateIfNeeded()`를 호출합니다. *(L673에서 누락하면 오프라인 부팅 후 온라인 복귀 시 원격 변경이 없을 때 `googleConnected`가 영구 `false`에 고착됩니다.)*
8. **`connectGoogleDrive` · `reauthenticateGoogle` · `startLocalTestMode` · `signOutAndReset`:**
   * `connectGoogleDrive` / `reauthenticateGoogle`: `const authResult = await requestGoogleSignIn(...);` 반환값에서 `authUserEmail: authResult.email ?? getAuthUserEmail()`, `authRestoring: false` 설정 후 `persistLocalSnapshot()`.
   * `startLocalTestMode`: `authRestoring: false` 초기화.
   * `signOutAndReset`: `authUserEmail: null`, `authRestoring: false`, `lastRemoteSyncCheckAt = 0` 초기화.
9. **`syncOnForegroundResume(options)` 액션 추가 (포그라운드 복귀 및 `online` 복귀 공용):**
   ```typescript
   syncOnForegroundResume: async (options = {}) => {
     const state = get();
     if (state.storageMode !== 'google_drive' || !state.db) return;
     if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
     if (state.hasUnsyncedChanges) {
       await get().flushPendingChanges();
       if (get().hasUnsyncedEmbeddings) {
         await pushEmbeddingsIfPossible();
       }
       return;
     }
     const now = Date.now();
     const bypassThrottle = Boolean(options.force) || (isNativeAuth() && !state.googleConnected);
     if (!bypassThrottle && now - lastRemoteSyncCheckAt < RESUME_SYNC_THROTTLE_MS) return;
     await get().pullFromRemote({ silent: true });
     if (get().hasUnsyncedEmbeddings) {
       await pushEmbeddingsIfPossible();
     }
   }
   ```
   *(주의: `AppShell`의 `online` 복귀에서는 `restoreAuthSession()`을 별도 병렬 호출하지 않고 `syncOnForegroundResume({ force: true })`만 호출합니다. Single-Flight가 보장된 `ensureAccessToken()` 경로를 통해 세션 복원·동기화·미동기화 임베딩 플러시가 단일 흐름으로 처리됩니다.)*
10. **보조 Drive 액션 6종 `AuthRequiredError` 상태 동기화 (L1086~1330):**
    * `listBackups`, `createManualBackup`, `restoreBackup`, `uploadReviewPhoto`, `deleteReviewPhoto`, `uploadPhotoBundle`에서 `AuthRequiredError` 발생 시 `set({ syncStatus: 'auth_required', syncError: err.message });`를 수행한 뒤 **반드시 `throw err`로 재전파**해 호출부 토스트/오류 처리와 상단 `SyncBadge` 1클릭 재인증 버튼이 동시에 작동하도록 합니다.
    * `attachPhotosToReview`(L1156~1164)와 `uploadPhotoBundle`(L1262~1281)의 다중 파일 루프에서는 `err instanceof AuthRequiredError` 감지 시 상태를 전환하고 남은 파일/청크의 불필요한 API 요청을 조기 중단(`break`)합니다. *(일반 네트워크/단건 오류의 부분 성공 처리는 기존 테스트 `tests/auditFixes.test.tsx` 계약을 그대로 유지)*

### 4.4 `src/services/media/photoLoader.ts` (초기 복원 중 `'재인증'` 깜빡임 방지)

* `resolvePhotoState` (L141~146): IndexedDB `getCachedPhoto(fileId)` 미스 후 Drive 다운로드 가능 여부 판별 시 `authRestoring`을 선행 확인합니다.
  ```typescript
  if (storageMode === 'google_drive') {
    const { googleConnected, authRestoring } = useTheaterStore.getState();
    if (isNativeAuth() && authRestoring && !isTokenValid() && !googleConnected) {
      return { url: null, status: 'loading' };
    }
    const canFetchFromDrive = isTokenValid() || (isNativeAuth() && googleConnected);
    if (!canFetchFromDrive) {
      return { url: null, status: 'auth_required' };
    }
    ...
  }
  ```
* `usePhotoState` (L198~216): **반드시 `authRestoring`을 구독하고 `useEffect` 의존성 배열에 포함**합니다. *(누락 시 `restoreAuthSession()` 실패 때 `googleConnected`/`authRevision`이 변하지 않아 썸네일이 영구 `'loading'`에 고착됩니다.)*
  ```typescript
  const authRestoring = useTheaterStore((s) => s.authRestoring);
  ...
  }, [fileId, enabled, storageMode, googleConnected, authRestoring, authRevision]);
  ```

---

## 5. [M2-D] UI 컴포넌트 & iOS 실기기 UX 하드닝 전체 이식 (A3)

### 5.1 `src/components/common/BottomSheet.tsx` (3중 배경 스크롤 차단 이식)

현재 `JH_Dress_Circle`의 `BottomSheet.tsx`는 `document.body.style.overflow`만 잠그고 있어 `html { overflow-x: clip }` 환경의 iOS `WKWebView`에서 배경 페이지가 같이 스크롤됩니다. `../JH_Wine_Forest/src/components/common/BottomSheet.tsx`와 동일하게 아래 3중 차단을 이식합니다.

1. **`registerModalLayer` 확장:** `savedHtmlOverflow`, `savedHtmlOverscroll`, `savedBodyOverflow`, `savedBodyOverscroll` 4개를 함께 저장하고 `document.documentElement`와 `document.body` 양쪽에 `overflow = 'hidden'`, `overscrollBehavior = 'none'` 적용·복원.
2. **`canScrollWithinPanel(startEl, panelEl, dx, dy)` 및 non-passive `touchmove` 리스너:**
   * `overlayRef`에 `touchstart`(passive), `touchmove`(passive: false), `touchend`/`touchcancel`(passive) 등록.
   * 중첩 모달 보호: `targetEl?.closest('[role="dialog"]')`가 `overlay`와 다르면 하위 모달에 이벤트 양보.
   * 2손가락 이상 핀치 또는 패널 외부(Backdrop)·스크롤 불가능 영역·스크롤 상하단 경계 초과 드래그 시 `e.preventDefault()`.
3. **CSS 보강:** `overlayRef`에 `overscroll-none`, Backdrop/Handle/Header/Footer에 `touch-none`, Body 영역에 `min-h-0 flex-1 overflow-y-auto overscroll-contain`.

### 5.2 `src/components/common/PhotoLightbox.tsx` (핀치/드래그 줌 + Ghost-Click 차단 이식)

`DressCircleViewController`에서 WebView 줌을 잠그므로, 사진 확대 열람을 위해 `../JH_Wine_Forest/src/components/common/PhotoLightbox.tsx`의 제스처 줌 엔진을 이식하되 **`JH_Dress_Circle` 고유의 `usePhotoState` 상태 안내와 우상단 `ZoomIn`/`ZoomOut` 버튼을 보존**합니다.

1. **Export 순수 함수·타입 (테스트용):**
   * `LightboxTransform`, `LightboxBounds`, `clampLightboxTransform(transform, bounds)`, `computeFocalZoomTransform(current, nextScale, focalFromX, focalFromY, focalToX, focalToY, bounds)` (`MIN_SCALE = 1`, `MAX_SCALE = 4`, `DOUBLE_TAP_SCALE = 2.5`).
2. **제스처 & Ghost-Click 차단:**
   * 스테이지(`data-testid="photo-lightbox-stage"`, `touch-none`)에 non-passive `touchstart`/`touchmove`/`touchend`/`touchcancel`/`wheel`/`gesturestart`/`gesturechange` 리스너 연결.
   * 2손가락 핀치 줌, 확대 상태 1손가락 팬, 2→1손가락 연속 팬, 더블탭 `2.5x` 토글, PC 마우스 드래그·휠 확대.
   * 1x 상태에서 사진 바깥(배경) 터치 닫기 시 `suppressGhostClickAfterTouchClose()` (450ms `window` capture `click` 차단 + 다음 `touchstart` 시 즉시 해제)로 하위 시트 버튼 Ghost-Click 원천 차단.
3. **Dress Circle 고유 UI 유지:**
   * 우상단 플로팅 바에 `ZoomIn`/`ZoomOut` 보조 토글 버튼 + `X` 닫기 버튼 유지 (`scale`과 `transform` 상태 공유).
   * 이미지 미로드 시 `usePhotoState` 기반 `pending_bundle` / `auth_required` / `loading` / `unavailable` 안내 카드와 `ReviewPhotoThumb` 그대로 유지.

### 5.3 `src/components/layout/AppShell.tsx`

* 기존 `window.addEventListener('online', ...)`는 `syncOnForegroundResume({ force: true })`로 통합해 온라인 복귀 시 DB 동기화와 함께 **`hasUnsyncedEmbeddings`도 자동 플러시**하도록 보완합니다.
* `document.addEventListener('visibilitychange', ...)`는 `initAppLifecycleListeners`로 교체하며 `initAndroidBackButton`을 함께 초기화합니다.

```typescript
const pathnameRef = useRef(location.pathname);
pathnameRef.current = location.pathname;
const syncOnForegroundResume = useTheaterStore((s) => s.syncOnForegroundResume);
const showToast = useTheaterStore((s) => s.showToast);

useEffect(() => {
  const handleOnline = () => {
    void syncOnForegroundResume({ force: true });
  };
  window.addEventListener('online', handleOnline);
  return () => {
    window.removeEventListener('online', handleOnline);
  };
}, [syncOnForegroundResume]);

useEffect(() => {
  let active = true;
  let cleanupBack: (() => void) | undefined;
  let cleanupLifecycle: (() => void) | undefined;

  void initAndroidBackButton({
    getPathname: () => pathnameRef.current,
    navigateBack: () => navigate(-1),
    navigateHome: () => navigate('/', { replace: true }),
    showExitHint: () => showToast('한 번 더 누르면 앱이 종료됩니다.', 'info'),
  }).then((fn) => {
    if (active) cleanupBack = fn;
    else fn();
  });

  void initAppLifecycleListeners({
    onResume: () => {
      void syncOnForegroundResume();
    },
  }).then((fn) => {
    if (active) cleanupLifecycle = fn;
    else fn();
  });

  return () => {
    active = false;
    cleanupBack?.();
    cleanupLifecycle?.();
  };
}, [navigate, showToast, syncOnForegroundResume]);
```

### 5.4 `src/pages/OnboardingView.tsx`

* L3, L106: `hasGoogleClientId` → `isAuthConfigured`로 교체 (`const googleReady = isAuthConfigured();`).
* L150 루트 컨테이너: 상하 Safe-Area 확보 (`pt-[calc(2.5rem+env(safe-area-inset-top,0px))] pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))]`).
* L243: `브라우저 IndexedDB` → `{isNativeAuth() ? '기기 로컬 저장소' : '브라우저 IndexedDB'}`.

### 5.5 `src/pages/SettingsPage.tsx`

* L25, L519: `hasGoogleClientId()` → `isAuthConfigured()` 교체, `authUserEmail` 및 `isNativeAuth()` 구독.
* Google Drive 동기화 카드 헤더(L475~485): `storageMode === 'google_drive'`이고 `authUserEmail`이 있으면 이메일을 표시하고, `isNativeAuth()`일 때 우측 배지로 `모바일 앱` / `자동 갱신`(`shrink-0 whitespace-nowrap`) 표시.
* L215~225 `handleExportJson`: `async`로 전환해 `exportJsonWithNativeShare(fileName, json)` 호출:
  ```typescript
  const handleExportJson = async () => {
    const json = exportDatabaseJson();
    const fileName = `theater_db_${new Date().toISOString().slice(0, 10)}.json`;
    try {
      const result = await exportJsonWithNativeShare(fileName, json);
      if (result === 'shared') {
        showToast('theater_db.json 공유 시트를 열었습니다.', 'ok');
      } else if (result === 'downloaded') {
        showToast('theater_db.json 파일을 내보냈습니다.', 'ok');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'JSON 내보내기에 실패했습니다.', 'danger');
    }
  };
  ```
* L634 JSON `<input>`: `accept=".json,application/json,text/plain"` 확장 (모바일 파일 피커 호환).
* L820, L1167, L1220: `"이 브라우저"` / `"브라우저에"` 문구를 `isNativeAuth()` 여부에 따라 `"이 기기"` / `"이 기기에"`로 분기.

### 5.6 `src/pages/ComposePage.tsx` · `SmartPasteModal.tsx` · `ReviewEditor.tsx`

* **`ComposePage.tsx` (L284~288):**
  ```typescript
  if (copyAfterSave) {
    const text = formatReviewForInstagram(saved);
    const copied = await copyTextToClipboard(text);
    if (copied) {
      showToast('후기를 저장하고 인스타 포맷을 클립보드에 복사했습니다!', 'ok');
    } else {
      showToast(
        '후기는 저장되었으나 클립보드 복사에 실패했습니다. 상세 화면에서 다시 복사해 주세요.',
        'warn',
      );
    }
  }
  ```
* **`SmartPasteModal.tsx` (L38~54):** `readTextFromClipboard()` 호출로 교체.
  * `res.ok === true`: `setRawText(res.text)`
  * `reason === 'unsupported'`: `'이 환경에서는 클립보드 직접 읽기를 지원하지 않습니다. 아래 입력칸에 붙여넣어 주세요.'`
  * `reason === 'empty'`: `'클립보드가 비어 있습니다.'`
  * `reason === 'denied'`:
    ```typescript
    setClipboardError(
      isNativeAuth()
        ? '클립보드 읽기 권한이 차단되었습니다. iOS 붙여넣기 팝업에서 허용을 누르거나 아래 입력칸을 길게 눌러 붙여넣기해 주세요.'
        : '클립보드 읽기 권한이 차단되었습니다. 아래 칸에 직접 붙여넣기(Cmd+V)해 주세요.',
    );
    ```
  * *(테스트 계약: `"클립보드 읽기 권한이 차단되었습니다"` 문자열을 반드시 포함해야 `tests/auditFixes.test.tsx`가 통과합니다.)*
* **`ReviewEditor.tsx` (L134):** `handlePickPhotos` 첫 줄에 `if (uploadingPhoto) return;` 중복 탭 방지 가드 추가.

### 5.7 모바일 `<select>` 16px (`text-base sm:text-xs`) 보정 5곳

iOS `WKWebView`에서 16px 미만 `<select>` 포커스 시 뷰포트 확대가 트리거되지 않도록 아래 5곳의 `text-xs`를 `text-base sm:text-xs`로 변경합니다.
* `src/pages/ReviewsPage.tsx`: L458 (`공연장 필터`), L477 (`극단·인물 필터`), L493 (`추천 및 태그 상태 필터`), L506 (`정렬 기준`)
* `src/pages/ArchivePage.tsx`: L290 (`월별 추이 연도 선택`)

---

## 6. [M3] iOS 네이티브 스캐폴딩 · Swift · Xcode · 에셋 · Actions CI

### 6.1 Capacitor iOS 플랫폼 생성 (SPM 전용)

```bash
npm run build:mobile
npx cap add ios --packagemanager SPM
```

### 6.2 `ios/App/Config/` 3파일 작성

1. **`ios/App/Config/App.xcconfig` (Git 커밋):**
   ```xcconfig
   // Shared iOS build settings. Personal Client IDs belong in gitignored Local.xcconfig.
   GOOGLE_IOS_CLIENT_ID =
   GOOGLE_IOS_REVERSED_CLIENT_ID =
   #include? "Local.xcconfig"
   ```
2. **`ios/App/Config/AppDebug.xcconfig` (Git 커밋):**
   ```xcconfig
   #include? "../../debug.xcconfig"
   #include? "App.xcconfig"
   ```
3. **`ios/App/Config/Local.xcconfig.example` (Git 커밋):**
   ```xcconfig
   // 이 파일을 같은 폴더의 Local.xcconfig 로 복사한 뒤 실제 Google Cloud iOS OAuth Client ID를 입력하세요.
   // Local.xcconfig 는 .gitignore 에 의해 Git 커밋이 차단됩니다.
   GOOGLE_IOS_CLIENT_ID = YOUR_IOS_CLIENT_ID.apps.googleusercontent.com
   GOOGLE_IOS_REVERSED_CLIENT_ID = com.googleusercontent.apps.YOUR_IOS_CLIENT_ID
   ```

### 6.3 `ios/App/App/GoogleDriveAuthPlugin.swift` (신규 생성)

`../JH_Wine_Forest/ios/App/App/GoogleDriveAuthPlugin.swift`의 메인 스레드 직렬화, `GIDClientID` + `CFBundleURLSchemes` 사전 검증, `SCOPE_DENIED` 시 `signOut()`, **`isTransientNetworkError`(`NSURLErrorDomain` 체인 추적 → `NETWORK_ERROR`)**를 모두 포함하며, 추가로 **`restoreSession()`의 `restorePreviousSignIn`·`refreshTokensIfNeeded` 오류 분기에도 `isTransientNetworkError` → `NETWORK_ERROR` 거부**를 적용합니다. *(주의: `JH_Wine_Forest` 원본 파일을 그대로 복사하지 말고 아래 전체 코드를 사용합니다.)*

```swift
import Foundation
import Capacitor
import GoogleSignIn

@objc(GoogleDriveAuthPlugin)
public class GoogleDriveAuthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GoogleDriveAuthPlugin"
    public let jsName = "GoogleDriveAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restoreSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getAccessToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signOut", returnType: CAPPluginReturnPromise)
    ]

    private let driveScope = "https://www.googleapis.com/auth/drive.file"

    private func isClientIdConfigured() -> Bool {
        guard let raw = Bundle.main.object(forInfoDictionaryKey: "GIDClientID") as? String else {
            return false
        }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              !trimmed.contains("YOUR_IOS_CLIENT_ID"),
              !trimmed.hasPrefix("$("),
              trimmed.hasSuffix(".apps.googleusercontent.com") else {
            return false
        }
        let suffix = ".apps.googleusercontent.com"
        let prefix = String(trimmed.dropLast(suffix.count))
        guard !prefix.isEmpty else { return false }
        let expectedScheme = "com.googleusercontent.apps.\(prefix)"
        guard let urlTypes = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]] else {
            return false
        }
        let registeredSchemes = urlTypes.flatMap { ($0["CFBundleURLSchemes"] as? [String]) ?? [] }
        return registeredSchemes.contains(expectedScheme)
    }

    private func hasDriveScope(_ user: GIDGoogleUser) -> Bool {
        return user.grantedScopes?.contains(driveScope) == true
    }

    private func isTransientNetworkError(_ error: Error) -> Bool {
        var current: NSError? = error as NSError
        while let nsErr = current {
            if nsErr.domain == NSURLErrorDomain {
                return true
            }
            let msg = nsErr.localizedDescription.uppercased()
            if msg.contains("OFFLINE") ||
                msg.contains("INTERNET") ||
                msg.contains("NETWORK") ||
                msg.contains("TIMED OUT") ||
                msg.contains("TIMEOUT") ||
                msg.contains("CONNECTION") {
                return true
            }
            current = nsErr.userInfo[NSUnderlyingErrorKey] as? NSError
        }
        return false
    }

    private func sessionPayload(for user: GIDGoogleUser) -> [String: Any] {
        let expiresSeconds = user.accessToken.expirationDate?.timeIntervalSince1970
            ?? (Date().timeIntervalSince1970 + 3600)
        return [
            "signedIn": true,
            "accessToken": user.accessToken.tokenString,
            "expiresAt": Int64(expiresSeconds * 1000),
            "email": user.profile?.email ?? ""
        ]
    }

    @objc func signIn(_ call: CAPPluginCall) {
        guard isClientIdConfigured() else {
            call.reject(
                "iOS Google Client ID(GIDClientID)가 설정되지 않았습니다. GitHub Secrets(GOOGLE_IOS_CLIENT_ID) 또는 Local.xcconfig 설정을 확인해 주세요.",
                "CONFIG_MISSING"
            )
            return
        }

        DispatchQueue.main.async {
            guard let presentingVC = self.bridge?.viewController else {
                call.reject("화면 컨트롤러를 찾을 수 없습니다.", "NO_VIEW_CONTROLLER")
                return
            }

            GIDSignIn.sharedInstance.signIn(
                withPresenting: presentingVC,
                hint: nil,
                additionalScopes: [self.driveScope]
            ) { result, error in
                if let error = error {
                    if let gidErr = error as? GIDSignInError, gidErr.code == .canceled {
                        call.reject("USER_CANCELLED: 사용자가 로그인을 취소했습니다.", "USER_CANCELLED")
                        return
                    }
                    let nsError = error as NSError
                    if nsError.domain == GIDSignInError.errorDomain && nsError.code == GIDSignInError.canceled.rawValue {
                        call.reject("USER_CANCELLED: 사용자가 로그인을 취소했습니다.", "USER_CANCELLED")
                        return
                    }
                    call.reject("구글 로그인 실패: \(error.localizedDescription)", "SIGN_IN_FAILED")
                    return
                }

                guard let user = result?.user else {
                    call.reject("구글 사용자 정보를 가져오지 못했습니다.", "SIGN_IN_FAILED")
                    return
                }

                guard self.hasDriveScope(user) else {
                    GIDSignIn.sharedInstance.signOut()
                    call.reject("SCOPE_DENIED: Google Drive 파일 접근 권한이 허용되지 않았습니다.", "SCOPE_DENIED")
                    return
                }

                call.resolve(self.sessionPayload(for: user))
            }
        }
    }

    @objc func restoreSession(_ call: CAPPluginCall) {
        guard isClientIdConfigured() else {
            call.resolve(["signedIn": false])
            return
        }

        DispatchQueue.main.async {
            GIDSignIn.sharedInstance.restorePreviousSignIn { user, error in
                if let error = error {
                    if self.isTransientNetworkError(error) {
                        call.reject("NETWORK_ERROR: \(error.localizedDescription)", "NETWORK_ERROR")
                        return
                    }
                    call.resolve(["signedIn": false])
                    return
                }

                guard let user = user, self.hasDriveScope(user) else {
                    call.resolve(["signedIn": false])
                    return
                }

                user.refreshTokensIfNeeded { refreshedUser, refreshError in
                    if let refreshError = refreshError {
                        if self.isTransientNetworkError(refreshError) {
                            call.reject("NETWORK_ERROR: \(refreshError.localizedDescription)", "NETWORK_ERROR")
                            return
                        }
                        call.resolve(["signedIn": false])
                        return
                    }
                    guard let validUser = refreshedUser else {
                        call.resolve(["signedIn": false])
                        return
                    }
                    call.resolve(self.sessionPayload(for: validUser))
                }
            }
        }
    }

    @objc func getAccessToken(_ call: CAPPluginCall) {
        guard isClientIdConfigured() else {
            call.reject(
                "iOS Google Client ID(GIDClientID) 또는 URL Scheme 설정이 올바르지 않습니다.",
                "CONFIG_MISSING"
            )
            return
        }

        DispatchQueue.main.async {
            let refreshUser: (GIDGoogleUser) -> Void = { user in
                guard self.hasDriveScope(user) else {
                    call.reject("SCOPE_DENIED: Google Drive 권한이 필요합니다.", "SCOPE_DENIED")
                    return
                }

                user.refreshTokensIfNeeded { refreshedUser, error in
                    if let error = error {
                        if self.isTransientNetworkError(error) {
                            call.reject("NETWORK_ERROR: \(error.localizedDescription)", "NETWORK_ERROR")
                            return
                        }
                        call.reject("SESSION_EXPIRED: \(error.localizedDescription)", "SESSION_EXPIRED")
                        return
                    }
                    guard let validUser = refreshedUser else {
                        call.reject("SESSION_EXPIRED: 토큰을 갱신할 수 없습니다.", "SESSION_EXPIRED")
                        return
                    }
                    call.resolve(self.sessionPayload(for: validUser))
                }
            }

            if let currentUser = GIDSignIn.sharedInstance.currentUser {
                refreshUser(currentUser)
                return
            }

            GIDSignIn.sharedInstance.restorePreviousSignIn { user, error in
                if let error = error {
                    if self.isTransientNetworkError(error) {
                        call.reject("NETWORK_ERROR: \(error.localizedDescription)", "NETWORK_ERROR")
                        return
                    }
                    call.reject("SESSION_EXPIRED: \(error.localizedDescription)", "SESSION_EXPIRED")
                    return
                }
                guard let restoredUser = user else {
                    call.reject("SESSION_EXPIRED: 저장된 Google 로그인 세션이 없습니다.", "SESSION_EXPIRED")
                    return
                }
                refreshUser(restoredUser)
            }
        }
    }

    @objc func signOut(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            GIDSignIn.sharedInstance.signOut()
            call.resolve()
        }
    }
}
```

### 6.4 `ios/App/App/DressCircleViewController.swift` (신규 생성)

```swift
import UIKit
import Capacitor

class DressCircleViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(GoogleDriveAuthPlugin())
        configureWebViewZoomLock()
        registerZoomResetObservers()
    }

    override open func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        resetWebViewZoomIfNeeded()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    private func configureWebViewZoomLock() {
        guard let scrollView = webView?.scrollView else { return }
        scrollView.minimumZoomScale = 1.0
        scrollView.maximumZoomScale = 1.0
        scrollView.bouncesZoom = false
        scrollView.pinchGestureRecognizer?.isEnabled = false
    }

    private func registerZoomResetObservers() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleZoomResetNotification),
            name: UIResponder.keyboardDidHideNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleZoomResetNotification),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
    }

    @objc private func handleZoomResetNotification() {
        resetWebViewZoomIfNeeded()
    }

    private func resetWebViewZoomIfNeeded() {
        DispatchQueue.main.async { [weak self] in
            guard let scrollView = self?.webView?.scrollView else { return }
            scrollView.minimumZoomScale = 1.0
            scrollView.maximumZoomScale = 1.0
            scrollView.bouncesZoom = false
            scrollView.pinchGestureRecognizer?.isEnabled = false
            if abs(scrollView.zoomScale - 1.0) > 0.001 {
                scrollView.setZoomScale(1.0, animated: false)
            }
            if abs(scrollView.contentOffset.x) > 0.5 {
                scrollView.setContentOffset(
                    CGPoint(x: 0, y: max(0, scrollView.contentOffset.y)),
                    animated: false
                )
            }
        }
    }
}
```

### 6.5 `AppDelegate.swift` · `SceneDelegate.swift` · `Main.storyboard`

* **`ios/App/App/AppDelegate.swift`:** `import GoogleSignIn` 추가, `application(_ app:open:options:)`에서 `if GIDSignIn.sharedInstance.handle(url) { return true }` 우선 실행, `configurationForConnecting`에서 `config.delegateClass = SceneDelegate.self` 지정.
* **`ios/App/App/SceneDelegate.swift`:**
  * `willConnectTo`에서 `window?.rootViewController = DressCircleViewController()`, `SceneDelegateProxy.shared.scene(...)` 호출, 그리고 `connectionOptions.urlContexts` 순회해 `GIDSignIn.sharedInstance.handle(ctx.url)` 실행 (콜드 스타트 OAuth 복귀 대응).
  * `openURLContexts`에서 `GIDSignIn.sharedInstance.handle(ctx.url)` 우선 처리 후 미처리 URL만 `SceneDelegateProxy.shared.scene(...)` 전달.
* **`ios/App/App/Base.lproj/Main.storyboard`:** 초기 뷰 컨트롤러에 `customClass="DressCircleViewController" customModule="App"` 지정.

### 6.6 `ios/App/App/Info.plist` 필수 설정

| 키 | 값 |
| :--- | :--- |
| `CFBundleDevelopmentRegion` | `ko` |
| `CFBundleLocalizations` | `<array><string>ko</string><string>en</string></array>` |
| `CFBundleDisplayName` | `Dress Circle` |
| `GIDClientID` | `$(GOOGLE_IOS_CLIENT_ID)` |
| `CFBundleURLTypes` | `:0` `CFBundleTypeRole = Editor`, `CFBundleURLSchemes = ["$(GOOGLE_IOS_REVERSED_CLIENT_ID)"]` (Google OAuth 콜백 · iOS CI 검증 대상) · `:1` `CFBundleURLName = com.jihoon.dresscircle.deeplink`, `CFBundleURLSchemes = ["dresscircle"]` (Apple 단축어·메모장 연동) |
| `NSCameraUsageDescription` | `실물 공연 티켓을 촬영해 원근 보정(크롭) 및 자동 텍스트 인식으로 관극 기록에 저장하기 위해 카메라 접근 권한이 필요합니다.` *(iOS `@capacitor/camera@8` 필수 검증 키)* |
| `NSPhotoLibraryUsageDescription` | `앨범에서 티켓·커튼콜 등 관극 사진을 여러 장 선택해 후기에 첨부하기 위해 사진 라이브러리 접근 권한이 필요합니다.` |
| `NSPhotoLibraryAddUsageDescription` | `선택한 관극 사진을 처리하기 위해 사진 라이브러리 쓰기 권한 설명이 필요합니다.` *(iOS `@capacitor/camera@8` 필수 검증 키 3종 중 하나)* |
| `UIViewControllerBasedStatusBarAppearance` | `<true/>` |
| `UIApplicationSceneManifest` | `UISceneDelegateClassName = $(PRODUCT_MODULE_NAME).SceneDelegate`, `UISceneStoryboardFile = Main` |

### 6.7 `ios/App/App.xcodeproj/project.pbxproj` 수정 체크리스트

> [!WARNING]
> **`ios/App/CapApp-SPM/Package.swift` 절대 직접 수정 금지:** `npx cap sync ios`(로컬 및 GitHub Actions CI 모두 포함)는 매 실행마다 `CapApp-SPM/Package.swift`를 통째로 재생성해 덮어씁니다. `GoogleSignIn-iOS`는 `CapApp-SPM/Package.swift`가 아니라 **반드시 `ios/App/App.xcodeproj/project.pbxproj`의 `XCRemoteSwiftPackageReference` + `XCSwiftPackageProductDependency`에만 등록**해야 합니다.

* `PRODUCT_BUNDLE_IDENTIFIER = com.jihoon.dresscircle;` (Debug 및 Release)
* `IPHONEOS_DEPLOYMENT_TARGET = 15.0;`
* `XCBuildConfiguration` Debug → `baseConfigurationReference = AppDebug.xcconfig`, Release → `baseConfigurationReference = App.xcconfig`
* `GoogleDriveAuthPlugin.swift`, `DressCircleViewController.swift`, `SceneDelegate.swift`를 `PBXBuildFile` · `PBXFileReference` · `App` 그룹 · `PBXSourcesBuildPhase`에 등록
* `XCRemoteSwiftPackageReference "GoogleSignIn-iOS"`:
  * `repositoryURL = "https://github.com/google/GoogleSignIn-iOS";`
  * `requirement = { kind = upToNextMajorVersion; minimumVersion = 10.0.0; };`
* `XCSwiftPackageProductDependency` `GoogleSignIn` → `App` 타겟 `Frameworks` 빌드 페이즈에 연결
* **검증 명령:** `plutil -lint ios/App/App.xcodeproj/project.pbxproj && plutil -lint ios/App/App/Info.plist`

### 6.8 iOS `AppIcon` (`1024×1024`) 및 `Splash` (`2732×2732`) 에셋

현재 `public/icons/`에는 최대 `512×512` PNG만 존재합니다. `public/favicon.svg` (벨벳 `#6B1D2F`→`#3A0E19` + 스포트라이트 골드 아치)를 기반으로 아래 2종을 생성해 `ios/App/App/Assets.xcassets/`에 배치합니다.

1. **`AppIcon.appiconset/AppIcon-512@2x.png` (`1024×1024`, 알파 채널 없는 불투명 RGB):**
   * iOS가 시스템에서 둥근 모서리를 자동 마스킹하므로, SVG의 `rx="28"` 둥근 모서리 바깥을 투명으로 남기면 홈화면 아이콘 모서리가 검게 나옵니다. 반드시 **정사각형 전체를 벨벳 그라데이션(`#6B1D2F`→`#3A0E19`)으로 채운 뒤 중앙에 엠블럼을 배치**하고 알파 채널을 제거합니다.
2. **`Splash.imageset/` (`splash-2732x2732.png` 등 3장):**
   * `#FAF8F5` (라이트 캔버스) 배경 중앙에 시어터 엠블럼을 배치한 `2732×2732` PNG를 생성하고 `LaunchScreen.storyboard`와 연결합니다.

### 6.9 `.github/workflows/ios-ipa.yml` (신규 생성 · CI 최적화 반영)

`../JH_Wine_Forest/.github/workflows/ios-ipa.yml`을 기반으로 하되, `JH_Dress_Circle`에 맞게 `bundle_id` 기본값, `VITE_EMBEDDING_WORKER_URL` 주입, `package.json` `"version"` → `MARKETING_VERSION` / `GITHUB_RUN_NUMBER` → `CURRENT_PROJECT_VERSION` 자동 주입 및 `Info.plist` `CFBundleShortVersionString`·카메라 권한 3종 검증을 추가하고, `timeout-minutes: 40`, `macos-26-intel` 기본 러너(`Xcode 26.6`, Intel 풀로 ARM64 혼잡 우회) + 필요 시 `xcode-27`/`macos-26`/`macos-15-intel` 선택 · `skip_tests` 입력, `actions/cache@v4` 기반 SPM(`ios/SourcePackages`) 및 Xcode `ios/DerivedData` 캐싱을 적용합니다. (중복 `typecheck` 및 Ubuntu `deploy.yml`에서 이미 검증되는 Python 임포터 테스트는 macOS 빌드에서 제외)

```yaml
name: Build iOS Unsigned IPA

on:
  workflow_dispatch:
    inputs:
      bundle_id:
        description: 'iOS Bundle ID (기본값: com.jihoon.dresscircle — Google Cloud iOS OAuth 번들 ID와 일치해야 함)'
        required: false
        default: 'com.jihoon.dresscircle'
        type: string
      allow_missing_oauth:
        description: 'GOOGLE_IOS_CLIENT_ID 시크릿 없이 컴파일 테스트용 IPA 빌드 허용 (Google 로그인 비활성)'
        required: false
        default: false
        type: boolean
      runner:
        description: 'macOS 러너 선택 (기본: macos-26-intel / Xcode 26.6 안정 풀 · Xcode 27 필요 시 xcode-27 선택)'
        required: false
        default: 'macos-26-intel'
        type: choice
        options:
          - macos-26-intel
          - macos-26
          - xcode-27
          - macos-15-intel
      skip_tests:
        description: 'Vitest 단위 테스트 건너뛰기 (deploy.yml 통과 커밋 재빌드 시 시간 단축)'
        required: false
        default: false
        type: boolean

permissions:
  contents: read

concurrency:
  group: ios-ipa-build
  cancel-in-progress: true

jobs:
  build-ios-ipa:
    name: Build Unsigned iOS IPA (${{ inputs.runner || 'macos-26-intel' }})
    runs-on: ${{ inputs.runner || 'macos-26-intel' }}
    timeout-minutes: 40
    steps:
      - name: Checkout repository
        uses: actions/checkout@v7

      - name: Print runner & Xcode environment
        id: env
        run: |
          sw_vers
          uname -m
          xcodebuild -version
          XCODE_VER="$(xcodebuild -version | tr '\n' ' ' | sed -E 's/[^A-Za-z0-9._-]+/-/g; s/^-+|-+$//g')"
          echo "xcode_version=${XCODE_VER}" >> "$GITHUB_OUTPUT"

      - name: Setup Node.js
        uses: actions/setup-node@v7
        with:
          node-version: 22
          cache: npm

      - name: Install npm dependencies
        run: npm ci

      - name: Run unit tests (Vitest)
        if: ${{ !inputs.skip_tests }}
        run: npm run test -- --maxWorkers=2

      - name: Build Capacitor web bundle & sync iOS
        env:
          VITE_EMBEDDING_WORKER_URL: ${{ secrets.VITE_EMBEDDING_WORKER_URL }}
        run: |
          npm run build:mobile
          npx cap sync ios

      - name: Configure iOS OAuth Local.xcconfig & Bundle ID
        env:
          RAW_CLIENT_ID: ${{ secrets.GOOGLE_IOS_CLIENT_ID }}
          RAW_REVERSED_ID: ${{ secrets.GOOGLE_IOS_REVERSED_CLIENT_ID }}
          INPUT_BUNDLE_ID: ${{ inputs.bundle_id }}
          ALLOW_MISSING_OAUTH: ${{ inputs.allow_missing_oauth }}
        run: |
          set -euo pipefail

          CLIENT_ID="$(printf '%s' "${RAW_CLIENT_ID:-}" | tr -d '[:space:]')"
          REVERSED_ID="$(printf '%s' "${RAW_REVERSED_ID:-}" | tr -d '[:space:]')"
          BUNDLE_ID="$(printf '%s' "${INPUT_BUNDLE_ID:-com.jihoon.dresscircle}" | tr -d '[:space:]')"
          if [ -z "$BUNDLE_ID" ]; then
            BUNDLE_ID="com.jihoon.dresscircle"
          fi
          if ! [[ "$BUNDLE_ID" =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]]; then
            echo "::error::bundle_id 형식이 올바르지 않습니다 (예: com.jihoon.dresscircle)."
            exit 1
          fi

          if [ -z "$CLIENT_ID" ]; then
            if [ "$ALLOW_MISSING_OAUTH" = "true" ]; then
              echo "::warning::GOOGLE_IOS_CLIENT_ID 시크릿이 비어 있습니다. allow_missing_oauth=true 이므로 컴파일 테스트용 IPA를 생성합니다."
              cat > ios/App/Config/Local.xcconfig << 'EOF'
          GOOGLE_IOS_CLIENT_ID =
          GOOGLE_IOS_REVERSED_CLIENT_ID =
          EOF
            else
              echo "::error::GitHub Secret 'GOOGLE_IOS_CLIENT_ID'가 설정되지 않았습니다."
              exit 1
            fi
          else
            if [[ "$CLIENT_ID" != *.apps.googleusercontent.com ]]; then
              echo "::error::GOOGLE_IOS_CLIENT_ID 형식이 올바르지 않습니다."
              exit 1
            fi

            PREFIX="${CLIENT_ID%.apps.googleusercontent.com}"
            EXPECTED_REVERSED="com.googleusercontent.apps.${PREFIX}"
            if [ -z "$REVERSED_ID" ]; then
              REVERSED_ID="$EXPECTED_REVERSED"
            fi

            if [[ "$REVERSED_ID" != com.googleusercontent.apps.* ]] || [ "$REVERSED_ID" != "$EXPECTED_REVERSED" ]; then
              echo "::error::GOOGLE_IOS_REVERSED_CLIENT_ID가 GOOGLE_IOS_CLIENT_ID와 일치하지 않습니다."
              exit 1
            fi

            echo "::add-mask::${CLIENT_ID}"
            echo "::add-mask::${REVERSED_ID}"

            cat > ios/App/Config/Local.xcconfig << EOF
          GOOGLE_IOS_CLIENT_ID = ${CLIENT_ID}
          GOOGLE_IOS_REVERSED_CLIENT_ID = ${REVERSED_ID}
          EOF
          fi

          if [ "$BUNDLE_ID" != "com.jihoon.dresscircle" ]; then
            python3 - "$BUNDLE_ID" << 'PY'
          import pathlib, sys
          bundle_id = sys.argv[1]
          pbx = pathlib.Path("ios/App/App.xcodeproj/project.pbxproj")
          content = pbx.read_text(encoding="utf-8")
          target = "PRODUCT_BUNDLE_IDENTIFIER = com.jihoon.dresscircle;"
          if target not in content:
              raise SystemExit("Expected default PRODUCT_BUNDLE_IDENTIFIER not found in project.pbxproj")
          pbx.write_text(content.replace(target, f"PRODUCT_BUNDLE_IDENTIFIER = {bundle_id};"), encoding="utf-8")
          PY
            plutil -lint ios/App/App.xcodeproj/project.pbxproj
          fi

      - name: Cache Swift Package dependencies
        uses: actions/cache@v4
        with:
          path: |
            ios/SourcePackages
            ~/Library/Caches/org.swift.swiftpm
            ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved
          key: spm-${{ runner.os }}-${{ runner.arch }}-${{ steps.env.outputs.xcode_version }}-${{ hashFiles('ios/App/CapApp-SPM/Package.swift', 'ios/App/App.xcodeproj/project.pbxproj') }}
          restore-keys: |
            spm-${{ runner.os }}-${{ runner.arch }}-${{ steps.env.outputs.xcode_version }}-
            spm-${{ runner.os }}-${{ runner.arch }}-

      - name: Resolve Swift Package dependencies
        run: |
          xcodebuild \
            -resolvePackageDependencies \
            -project ios/App/App.xcodeproj \
            -scheme App \
            -clonedSourcePackagesDirPath ios/SourcePackages

      - name: Cache Xcode DerivedData
        uses: actions/cache@v4
        with:
          path: ios/DerivedData
          key: derived-${{ runner.os }}-${{ runner.arch }}-${{ steps.env.outputs.xcode_version }}-${{ inputs.bundle_id || 'com.jihoon.dresscircle' }}-${{ hashFiles('ios/App/CapApp-SPM/Package.swift', 'ios/App/App.xcodeproj/project.pbxproj', 'ios/App/App/**/*.swift', 'ios/App/App/Info.plist') }}
          restore-keys: |
            derived-${{ runner.os }}-${{ runner.arch }}-${{ steps.env.outputs.xcode_version }}-${{ inputs.bundle_id || 'com.jihoon.dresscircle' }}-
            derived-${{ runner.os }}-${{ runner.arch }}-${{ steps.env.outputs.xcode_version }}-

      - name: Build unsigned iOS Release app
        run: |
          # 캐시된 SPM/중간 오브젝트는 재사용하되 최종 App.app·웹 번들·Info.plist(OAuth 치환)는 매번 새로 조립
          rm -rf ios/DerivedData/Build/Products/Release-iphoneos/App.app
          touch ios/App/App/Info.plist ios/App/Config/Local.xcconfig
          xcodebuild \
            -project ios/App/App.xcodeproj \
            -scheme App \
            -configuration Release \
            -sdk iphoneos \
            -destination 'generic/platform=iOS' \
            -derivedDataPath ios/DerivedData \
            -clonedSourcePackagesDirPath ios/SourcePackages \
            CODE_SIGN_IDENTITY="" \
            CODE_SIGNING_REQUIRED=NO \
            CODE_SIGNING_ALLOWED=NO \
            DEVELOPMENT_TEAM="" \
            PROVISIONING_PROFILE_SPECIFIER="" \
            build

      - name: Verify built App.app & Info.plist
        env:
          ALLOW_MISSING_OAUTH: ${{ inputs.allow_missing_oauth }}
        run: |
          set -euo pipefail
          APP_PATH="ios/DerivedData/Build/Products/Release-iphoneos/App.app"
          PLIST="${APP_PATH}/Info.plist"
          test -d "$APP_PATH"
          test -f "$PLIST"

          echo "CFBundleDisplayName: $(/usr/libexec/PlistBuddy -c 'Print :CFBundleDisplayName' "$PLIST")"
          echo "CFBundleIdentifier:  $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$PLIST")"

          for KEY in NSCameraUsageDescription NSPhotoLibraryUsageDescription NSPhotoLibraryAddUsageDescription; do
            VAL="$(/usr/libexec/PlistBuddy -c "Print :${KEY}" "$PLIST" || true)"
            if [ -z "$VAL" ]; then
              echo "::error::Missing required camera/photos permission key: ${KEY}"
              exit 1
            fi
          done

          if [ "$ALLOW_MISSING_OAUTH" != "true" ]; then
            GID_VAL="$(/usr/libexec/PlistBuddy -c 'Print :GIDClientID' "$PLIST" || true)"
            SCHEME_VAL="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleURLTypes:0:CFBundleURLSchemes:0' "$PLIST" || true)"
            if [ -z "$GID_VAL" ] || [[ "$GID_VAL" == '$('* ]]; then
              echo "::error::Built Info.plist GIDClientID was not substituted."
              exit 1
            fi
            if [ -z "$SCHEME_VAL" ] || [[ "$SCHEME_VAL" == '$('* ]]; then
              echo "::error::Built Info.plist URL Scheme was not substituted."
              exit 1
            fi
          fi

      - name: Package unsigned IPA
        run: |
          set -euo pipefail
          rm -rf ios/ipa_staging ios/JH-Dress-Circle-unsigned.ipa
          mkdir -p ios/ipa_staging/Payload
          cp -R ios/DerivedData/Build/Products/Release-iphoneos/App.app ios/ipa_staging/Payload/App.app
          (cd ios/ipa_staging && zip -qry ../JH-Dress-Circle-unsigned.ipa Payload)
          ls -lh ios/JH-Dress-Circle-unsigned.ipa

      - name: Upload unsigned IPA artifact
        uses: actions/upload-artifact@v7
        with:
          name: JH-Dress-Circle-iOS-unsigned-ipa
          path: ios/JH-Dress-Circle-unsigned.ipa
          retention-days: 1
          if-no-files-found: error
```

---

## 7. 신규 테스트 명세 및 마일스톤별 자가 검증 명령

### 7.1 `tests/mobileNative.test.ts` (신규 필수 시나리오)

1. **`NativeGoogleAuthAdapter` 단위 테스트:**
   * 웹 GIS 하위 호환: 비네이티브에서 `ensureAccessToken()` 만료 시 `AuthRequiredError`, `restoreSession()` `null`.
   * 네이티브 무음 복원 & 50분 TTL / 2분(`TOKEN_SAFETY_BUFFER_MS`) 경계 검증.
   * 동시 `ensureAccessToken()` 5회 호출 시 브릿지 `getAccessToken` **단 1회** 호출 (Single-Flight).
   * `GoogleDriveAdapter` 401 수신 시 네이티브에서만 `forceRefresh: true`로 정확히 1회 재시도 (연속 401 시 무한 루프 없이 `AuthRequiredError`, 웹에서는 재시도 0회).
   * `USER_CANCELLED` 시 기존 세션 보존, `SCOPE_DENIED`/`SESSION_EXPIRED` 시 세션 정리 + `AuthRequiredError`, `NETWORK_ERROR`(및 silent `NSURLErrorDomain`) 시 **이메일 세션 보존** + 일반 `Error` (`restoreSession()`의 `NETWORK_ERROR`도 일반 `Error`로 재전파, `signedIn: false`만 `null` 반환).
2. **`useTheaterStore` · `photoLoader` 네이티브 분기 테스트:**
   * `hydrate()`가 네이티브 `restoreSession()` 완료를 기다리지 않고 즉시 `isHydrated: true`·`authRestoring: true`가 되며, 복원 중 미캐시 사진은 `'loading'` 유지(깜빡임 없음), 백그라운드 복원 성공 시 `googleConnected: true`·`authRestoring: false` 원자 전환 후 `pullFromRemote` / `flushPendingChanges` 실행.
   * `restoreSession()`이 `NETWORK_ERROR`로 거부되면 `navigator.onLine === true`여도 `syncStatus`가 거짓 `auth_required`로 바뀌지 않고 `authRestoring: false`로 종료.
   * 네이티브 모드에서 `!isTokenValid()`여도 `flushPendingChanges()`, `pullFromRemote()`, `pushEmbeddingsIfPossible()`가 중단되지 않고 완료되며, `pullFromRemote()` 변경 없음 조기 반환(`remoteMod === lastSyncedModifiedTime`)에서도 `googleConnected: true`가 동기화됨.
   * `listBackups`·`createManualBackup`·`restoreBackup`·`uploadReviewPhoto`·`uploadPhotoBundle`에서 `AuthRequiredError` 발생 시 `syncStatus: 'auth_required'` 전환 + 오류 재전파, `syncOnForegroundResume({ force: true })` 실행 시 `hasUnsyncedEmbeddings` 플러시.
   * `detectDeviceLabel()`이 네이티브 iOS에서 `'iOS App'` 기록.
   * `OnboardingView` / `SettingsPage`가 `VITE_GOOGLE_CLIENT_ID` 없이도 네이티브 `isAuthConfigured() === true`로 로그인 버튼 활성화.
3. **`clipboard.ts` · `photoPicker.ts` · `nativeBridge.ts` 테스트:**
   * 네이티브 `copyTextToClipboard` → `Clipboard.write` 호출, `readTextFromClipboard` → `Clipboard.read` 성공/`empty`/`denied` 분기.
   * 네이티브 `pickImageFilesFromBrowser(true)` → `Camera.chooseFromGallery({ allowMultipleSelection: true, targetWidth: 1024, targetHeight: 1024, quality: 92 })` 호출, `MediaType.Video` 항목 배제 + `webPath` 누락 시 `uri` 폴백(`Capacitor.convertFileSrc`) 및 다중 `File[]` 반환 + 취소(`OS-PLUG-CAMR-0020`) 조용한 `[]` + 권한 거부(`OS-PLUG-CAMR-0005`) 토스트.
   * 네이티브 `exportJsonWithNativeShare` → `Filesystem.writeFile` + `Share.share` 호출 시 **`text` 필드가 포함되지 않고 `url`만 전달**됨을 검증.

### 7.2 `tests/photoLightbox.test.tsx` (신규 필수 시나리오)

1. `clampLightboxTransform` & `computeFocalZoomTransform` 배율 클램핑(`1x~4x`) 및 중심 유지 검증.
2. `PhotoLightbox` 1x 배경 터치 닫기 시 합성 Ghost-Click(`450ms` 이내) 차단 및 다음 `touchstart` 후 정상 클릭 허용.
3. `PhotoLightbox` `pending_bundle` / `auth_required` 상태 안내 카드 정상 렌더.
4. `BottomSheet` 열림/닫힘 시 `document.documentElement`과 `document.body` 양쪽 `overflow`/`overscrollBehavior` 잠금·복원(중첩 시트 포함).

### 7.3 마일스톤별 자가 검증 명령

| 마일스톤 | 실행 명령 | 통과 기준 |
| :---: | :--- | :--- |
| **M1** | `npm run build && npm run build:mobile` | 웹(`dist/sw.js` + `/dress-circle/`) 및 모바일(`dist/sw.js` 없음 + `./` + GIS 태그 제거) 모두 성공 |
| **M2** | `npm run typecheck && npm run test && python3 -m unittest discover -s tests -p "test_*.py" -v` | TypeScript 0오류, Vitest 전 스위트(기존 8 + 신규 2) 100% 통과, Python 7건 통과 |
| **M3** | `npx cap sync ios && plutil -lint ios/App/App.xcodeproj/project.pbxproj && plutil -lint ios/App/App/Info.plist && git status --short` | Sync 및 plist/pbxproj 문법 오류 0건, `Local.xcconfig`/비밀 파일 미추적 |

---

## 8. [M4] 운영 설정 · Actions IPA 빌드 · iPhone 실기기 E2E 검증 가이드

### 8.1 Cloudflare Worker 재배포 & CORS 확인

1. Cloudflare Dashboard → **Build → Compute → Workers & Pages → `jh-dress-circle-embed` (Production) → Settings → Runtime variables and secrets** 에서 `ALLOWED_ORIGINS`에 `,capacitor://localhost,https://localhost` 추가 (저장 시 즉시 반영 · 또는 `workers/embedding-proxy/`에서 `npx wrangler deploy`).
2. 터미널에서 `capacitor://localhost` preflight 응답 검증:
   ```bash
   curl -i -X OPTIONS "https://<YOUR_WORKER_SUBDOMAIN>.workers.dev/embed" \
     -H "Origin: capacitor://localhost" \
     -H "Access-Control-Request-Method: POST" \
     -H "Access-Control-Request-Headers: Content-Type, X-App-Client-Key"
   # 기대: HTTP/2 204 및 access-control-allow-origin: capacitor://localhost
   ```

### 8.2 Google Cloud Console iOS OAuth 설정 (필수)

1. [Google Cloud Console](https://console.cloud.google.com/) → **기존 웹앱(`VITE_GOOGLE_CLIENT_ID`)과 동일한 프로젝트 선택** *(새 프로젝트 생성 시 웹/모바일 간 `JH_Dress_Circle/` 공유 불가)*.
2. **Google Auth Platform → 클라이언트 → 클라이언트 만들기:**
   * 애플리케이션 유형: **iOS**
   * 이름: `JH Dress Circle iOS`
   * 번들 ID: **`com.jihoon.dresscircle`**
3. **OAuth 동의 화면 → 대상(Audience) → 프로덕션 게시 (`Publish App`):**
   * `Testing` 상태에서는 모바일 Refresh Token도 7일 후 만료됩니다. `drive.file`은 비민감 스코프이므로 CASA 유료 심사 없이 프로덕션 게시 가능하며, 최초 로그인 시 1회 `"Google에서 확인하지 않은 앱"` → `고급 → JH Dress Circle(으)로 이동` 승인 후 영구 자동 로그인됩니다.

### 8.3 GitHub Secrets 등록 & Actions IPA 빌드 · 설치

1. GitHub 저장소 **Settings → Secrets and variables → Actions** 등록:
   * `GOOGLE_IOS_CLIENT_ID`: 발급받은 `xxxx.apps.googleusercontent.com`
   * `VITE_EMBEDDING_WORKER_URL` *(선택)*: 기본 Cloudflare Worker URL을 앱 번들에 내장하려면 등록
2. **Actions → `Build iOS Unsigned IPA` → `Run workflow`** 실행(기본 `macos-26-intel`, Xcode 27 필요 시 `runner: xcode-27` 선택) → 완료 후 `JH-Dress-Circle-iOS-unsigned-ipa` 아티팩트 다운로드 및 압축 해제.
3. **Sideloadly (또는 SideStore)로 iPhone 설치:**
   * `Advanced Options`에서 `Use automatic bundle ID` 해제(`com.jihoon.dresscircle` 유지) 후 Apple ID로 서명·설치.
   * iPhone **설정 → 일반 → VPN 및 기기 관리 → 개발자 앱 신뢰** + **설정 → 개인정보 보호 및 보안 → 개발자 모드** 켜기.
   * **7일 무료 서명 연장:** 앱을 삭제하지 않고 Sideloadly/SideStore로 덮어쓰기 재설치하면 IndexedDB 캐시와 Keychain Google 세션이 그대로 유지됩니다. (추후 Apple Developer Program 연 \$99 가입 시 TestFlight로 90일 무선 설치 가능)

### 8.4 iPhone 실기기 E2E 검증 체크리스트 (12항목)

| # | 검증 항목 | 기대 결과 |
| :---: | :--- | :--- |
| 1 | Google 로그인 & 기존 DB 동기화 | `OnboardingView` 로그인 버튼 활성 → `GIDSignIn` 동의 후 웹에서 쓰던 `JH_Dress_Circle/theater_db.json` 및 `theater_embeddings.json` 즉시 로드 |
| 2 | 앱 완전 종료 후 재실행 | 로그인 팝업 없이 자동 동기화 + `SettingsPage`에 연결 이메일 및 `자동 갱신` 배지 표시 |
| 3 | 비행기 모드(오프라인) 실행 | 스플래시 멈춤 없이 즉시 캐시 열람 가능 + 온라인 복귀 후 토큰 재로그인 없이 자동 동기화 |
| 4 | 포그라운드 복귀 동기화 | PC 웹에서 수정 후 iPhone 앱 백그라운드→포그라운드 전환 시 30초 쓰로틀 이후 자동 Pull 반영 |
| 5 | 작성 후 `저장 + 인스타 복사` | 네트워크 저장 완료 후에도 `@capacitor/clipboard`로 9단 포맷 복사 성공 + 토스트 표시 (`recommendation` → `+ ` 부록, 태그 생략 토글 준수) |
| 6 | `SmartPasteModal` 클립보드 읽기 | 클립보드 텍스트 읽기 → 9단 폼 자동 채움 동작 |
| 7 | 다중 사진 선택 & 다운샘플링 | `사진 추가` 탭 시 `PHPickerViewController` 다중 선택 오픈 → 1024px WebP 압축 후 `photos/` 업로드·표시 (Jetsam 크래시 없음) |
| 8 | Cloudflare Workers AI 맥락 검색 | 문장형 질의 시 403 CORS 오류 없이 `bge-m3` 하이브리드 검색 결과 표시 (순수 초성은 AI 호출 생략) |
| 9 | JSON 내보내기 공유 시트 | `SettingsPage → JSON 다운로드` 시 iOS 공유 시트 오픈, `파일에 저장` 시 `theater_db_YYYY-MM-DD.json` 1개만 저장(`text.txt` 중복 없음) |
| 10 | 라이트/다크 테마 & Safe-Area | 상태바 아이콘 색상 자동 반전, 노치/하단 홈 인디케이터 겹침 없음 |
| 11 | 입력창 줌 잠금 & 바텀시트 | `ComposePage`·`ReviewsPage` `<input>`/`<textarea>`/`<select>` 포커스 후 화면 확대 고착 없음, `BottomSheet` 내부 스크롤 시 배경 고정 |
| 12 | `PhotoLightbox` 핀치 줌 & 닫기 | 2손가락 핀치 확대/이동·더블탭 정상 동작, 1x 배경 터치 닫기 시 하위 버튼 오동작(Ghost-Click) 없음 |
