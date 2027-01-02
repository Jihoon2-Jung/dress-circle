# JH Dress Circle — 모바일 앱(iOS 중심 · Android 선행 호환) 전환 마스터 구현 계획 (`MOBILE_IMPLEMENTATION_PLAN`)

> **연관 문서 (모바일 시리즈):**
> - **앱 버전:** `v1.1.1` (2027-01-02 · `package.json` 단일 기준)
> - **상태 (2027-01-02):** **Phase 1~4 (M1~M3 코드·iOS 스캐폴딩·CI 전체) 완료 · M4 운영 설정 및 iPhone 실기기 E2E 검증 완료 + Phase 1·2 + 상용 UX 개편 + 자동 크롭·자유 메모 저장 수정 + 앱·iOS·`docs/` 단일 버전 동기화 + 메모 다듬기 전후 비교 스튜디오 & 상세 비교 모달 + 작성 화면 단순화(`저장+복사` 제거·주 벨벳 `저장`·`완성본 등록`·줄바꿈 방지) 완료** (`npm run typecheck` 0오류, Vitest 15개 스위트 142건 + Worker 7건 + Python unittest 10건 = 총 159건 통과, 웹 PWA + Capacitor + Worker 빌드 검증 통과)
> - **마스터 구현 계획:** `MOBILE_IMPLEMENTATION_PLAN.md` (본 문서)
> - **iOS 개발 상세 작업지시서 (AI 구현용):** [SPEC_MOBILE_IOS.md](./SPEC_MOBILE_IOS.md)
> - **기존 웹앱 명세:** [SPEC_1_UI_ARCH.md](./SPEC_1_UI_ARCH.md) · [SPEC_2_DATA_EXEC.md](./SPEC_2_DATA_EXEC.md) · [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md)
>
> **목표:** 기존 웹 PWA 코드베이스(`React 19 + Vite 6 + Zustand + IndexedDB`)의 95% 이상을 재사용해 **Capacitor 8 기반 iOS 네이티브 앱(`com.jihoon.dresscircle`)** 으로 패키징하고, Keychain 기반 Refresh Token 무음 자동 갱신·WKWebView 클립보드·다중 앨범 다운샘플링·Cloudflare Workers AI CORS·실기기 UX 하드닝을 완성한다.

---

## 1. 확정 의사결정 요약표

| 항목 | 확정 결정 | 비고 |
| :--- | :--- | :--- |
| **앱 프레임워크** | **Capacitor 8** (단일 Git 저장소 `dress-circle`, Minimum iOS **15.0+**) | 웹·iOS 공통 `src/` 코드 95%+ 공유 |
| **앱 식별자 (App ID)** | **`com.jihoon.dresscircle`** | `capacitor.config.ts` `appId`, `Info.plist` Bundle ID, Google Cloud iOS OAuth 클라이언트 일치 |
| **앱 표시 이름** | **`Dress Circle`** | `CFBundleDisplayName` 및 `capacitor.config.ts` `appName` 동일 |
| **플랫폼 범위 (A1)** | **iOS 전용 스캐폴딩(`ios/`) + `src/` 공통 브릿지 Android 선행 호환** | `android/` 폴더 및 `@capacitor/android` 패키지는 1차에서 미생성/미설치, 추후 Windows PC 확장 용이 |
| **관극 사진 첨부 (A2)** | **앨범 다중 선택 전용** (`@capacitor/camera@8.2+` `Camera.chooseFromGallery()`) | 직접 촬영 UI 제외; 레거시 `pickImages()`/`.limited` 버그 회피 + 1탭 `PHPickerViewController` 최대 10장·1024px 1차 다운샘플링 |
| **클립보드 브릿지** | **`@capacitor/clipboard`** (`UIPasteboard` 네이티브 분기) | 비동기 `addReview()` 후 인스타 복사 및 `SmartPasteModal` 붙여넣기 읽기 100% 안정 보장 |
| **Cloudflare Worker CORS** | `workers/embedding-proxy/wrangler.toml` + Cloudflare 환경변수 `ALLOWED_ORIGINS`에 **`capacitor://localhost,https://localhost`** 추가 | iOS `WKWebView` Origin(`capacitor://localhost`) 403 차단 해소 (`bge-m3` 맥락 검색·임베딩 갱신 정상화) |
| **네이티브 Google 인증** | **경량 커스텀 SPM 로컬 플러그인 (`GoogleDriveAuth` + `GoogleSignIn-iOS` `>= 10.0.0`)** | CocoaPods 미사용(`GoogleSignIn-iOS`는 `project.pbxproj`에만 등록, `CapApp-SPM/Package.swift` 직접 수정 금지); `restoreSession`·`getAccessToken` 모두 `NSURLErrorDomain` 체인 추적(`NETWORK_ERROR`)으로 오프라인 세션 보존 |
| **OAuth 스코프 및 프로젝트** | `https://www.googleapis.com/auth/drive.file` (**기존 웹과 동일 Google Cloud 프로젝트** + 동의 화면 **프로덕션 게시**) | PC 웹과 iPhone이 동일 `JH_Dress_Circle/` 폴더 공유 + 7일 만료 없는 영구 자동 로그인 |
| **UX 하드닝 범위 (A3)** | **`JH_Wine_Forest` 2차 감사(2026-12-05) 검증 항목 전체 이식** | `BottomSheet` 3중 스크롤 차단, `PhotoLightbox` 핀치·드래그 줌/Ghost-Click 차단, `appStateChange` 30초 쓰로틀 복귀 동기화, 모바일 `<select>` 16px 보정, `SyncEngine` `onSaved` 훅 |
| **iOS 빌드 & 서명 경로** | **GitHub Actions (`macos-26-intel` 기본 · `xcode-27` 옵션) 무서명 `.ipa` → Sideloadly / SideStore 무료 서명** | 로컬 Xcode 미설치 환경 대응 (`macos-26-intel` Xcode 26.6 기본, 필요 시 `xcode-27` 선택 · 7일 덮어쓰기 연장 시 데이터 유지; 추후 연 \$99 TestFlight 90일 전환 가능) |
| **웹 선행 안정화** | **이미 완료 (별도 단계 생략)** | 커밋 `bc3d2b3`~`50a9d58`에서 사진 지연 삭제, `ConflictModal` 반환 체크, 에러 처리, 드래프트 타임스탬프, 순수 초성 Worker 제외, 웹 GIS 1시간 캐시 모두 반영 완료 |

---

## 2. 단일 저장소 · 듀얼 타겟 아키텍처

```mermaid
flowchart TD
    REPO["GitHub 단일 저장소 (dress-circle)"]
    SRC["src/ 공통 웹·앱 코드 (React 19 + Zustand + AuthAdapter + nativeBridge)"]
    WORKER["workers/embedding-proxy/ (Cloudflare Workers AI bge-m3)"]
    IOS_DIR["ios/ 네이티브 Shell + GoogleDriveAuthPlugin.swift + DressCircleViewController.swift"]

    REPO --> SRC
    REPO --> WORKER
    REPO --> IOS_DIR

    SRC -->|"npm run build (base: '/dress-circle/' + VitePWA)"| WEB["GitHub Pages (PC/모바일 웹 PWA)"]
    SRC -->|"npm run build:mobile (mode: capacitor, base: './')"| CAP_DIST["dist/ Capacitor 번들 (SW · Web GIS 제거)"]

    CAP_DIST -->|"GitHub Actions (macos-26-intel / xcode-27) npx cap sync ios"| GHA["Xcode 26.6/27 + GoogleSignIn-iOS (SPM) + Local.xcconfig"]
    IOS_DIR --> GHA
    GHA -->|"무서명 .ipa 다운로드 → Sideloadly / SideStore"| IPHONE["iPhone (JH Dress Circle iOS 앱)"]

    WEB <-->|"drive.file 동일 프로젝트"| GDRIVE["Google Drive (JH_Dress_Circle/: theater_db.json, theater_embeddings.json, photos/, backups/)"]
    IPHONE <-->|"drive.file Keychain 무음 토큰 갱신"| GDRIVE

    WEB -->|"HTTPS Origin CORS"| WORKER
    IPHONE -->|"capacitor://localhost Origin CORS"| WORKER
```

### 핵심 설계 원칙

1. **웹앱 하위 호환성 100% 유지:** 기존 [.github/workflows/deploy.yml](../.github/workflows/deploy.yml)과 GitHub Pages 배포(`/dress-circle/`), `WebGisAuthAdapter`(1시간 단기 토큰 캐시), Workbox PWA 서비스워커는 단 1건의 기능 저하 없이 그대로 동작합니다.
2. **플랫폼 분기 추상화:** 인증(`AuthAdapter`), 클립보드(`clipboard.ts`), 다중 앨범(`photoPicker.ts`), OS 브릿지(`nativeBridge.ts`) 4개 경계 뒤로 네이티브 호출을 격리해 UI/스토어 코드의 플랫폼 분기를 최소화합니다.
3. **도메인 불변식 및 프라이버시 절대 준수:** 별점/점수 UI 및 스키마 필드 금지, 인스타 복사 시 `recommendation` 선행 → `+ ` 부록 후행, `hideHashtagsOnCopy === true`일 때 복사본에서만 해시태그 생략 원칙과 Public 저장소 보안 가드레일(`Local.xcconfig` `.gitignore` 차단)을 그대로 유지합니다.

---

## 3. 전체 파일 변경 영향 범위 매트릭스

| 대상 경로 | 변경 유형 | 변경 내용 요약 |
| :--- | :---: | :--- |
| `workers/embedding-proxy/wrangler.toml` | 수정 | `ALLOWED_ORIGINS`에 `capacitor://localhost,https://localhost` 추가 (실제 Cloudflare 환경변수 동시 갱신) |
| `package.json` | 수정 | Capacitor 8 코어·iOS·플러그인(`app`, `status-bar`, `filesystem`, `share`, `clipboard`, `camera`) 및 `cap:sync:ios`, `cap:open:ios` 추가 |
| `.gitattributes` | 신규 | Mac/Windows 간 `*.swift`, `*.plist`, `*.pbxproj`, `*.sh`, `gradlew` 줄바꿈(LF) 및 바이너리 규칙 고정 |
| `capacitor.config.ts` | 신규 | `appId: 'com.jihoon.dresscircle'`, `appName: 'Dress Circle'`, `zoomEnabled: false`, `contentInset: 'never'`, `StatusBar`/`SystemBars` 설정 |
| `tsconfig.json` | 수정 | `include` 배열에 `"capacitor.config.ts"` 추가 (`npm run typecheck` 시 설정 파일 타입 검증) |
| `src/plugins/googleDriveAuth.ts` | 신규 | `registerPlugin<GoogleDriveAuthPlugin>('GoogleDriveAuth')` TypeScript 브릿지 정의 |
| `src/services/auth/nativeGoogleAuthAdapter.ts` | 신규 | `GoogleDriveAuth` 래핑, 50분 기본 TTL + 2분 버퍼, Single-Flight 갱신 잠금, `sessionGeneration`, `getAccessToken`·`restoreSession` `NETWORK_ERROR` 오프라인 세션 보존 |
| `src/services/auth/googleAuth.ts` | 수정 | `Capacitor.isNativePlatform()` 기반 자동 어댑터 분기, `getAuthUserEmail()`, `resetAuthAdapter()` 추가 (`setAuthAdapter` 테스트 호환 유지) |
| `src/services/native/nativeBridge.ts` | 신규 | `syncStatusBar`, `exportJsonWithNativeShare` (`text` 생략·`url`만 전달), `initAppLifecycleListeners`, `initAndroidBackButton` (A1 선행 호환) |
| `src/services/formatter/clipboard.ts` | 수정 | `copyTextToClipboard` 네이티브 `@capacitor/clipboard` 우선 분기 + `readTextFromClipboard()` (`ClipboardReadResult`) 신설 |
| `src/services/media/photoPicker.ts` | 수정 | 네이티브 `Camera.chooseFromGallery()` 다중 선택(10장, 1024px, quality 92, 동영상 방어 배제·`uri` 폴백·순차 Blob→File 변환) 분기 + 웹 `cancel`/`focus` 누수 보완 |
| `src/services/media/photoLoader.ts` | 수정 | `authRestoring` 구독·선행 확인으로 비블로킹 초기 복원 중 미캐시 썸네일 `'재인증'` 깜빡임 차단 |
| `src/services/storage/localCache.ts` | 수정 | `CachedAppState`에 선택 필드 `authUserEmail?: string | null` 추가 (`DB_VERSION = 1` 유지) |
| `src/services/storage/syncEngine.ts` | 수정 | `SavePolicyParams`에 `onSaved` 훅 추가 (Write Mutex 해제 전 `fileId`/`lastSyncedModifiedTime` 즉시 반영) |
| `src/store/useTheaterStore.ts` | 수정 | `authUserEmail`·`authRestoring` 상태, `applyThemeToDom` → `syncStatusBar`, `detectDeviceLabel` → `'iOS App'`, `hydrate()` 비블로킹 캐시 렌더 + `NETWORK_ERROR` 오프라인 보존, `pushEmbeddingsIfPossible`/`pullFromRemote`(조기 반환 포함 `syncNativeAuthStateIfNeeded`)/`flushPendingChanges` `!isNativeAuth()` 분기, 보조 Drive 액션 6종 `AuthRequiredError` 동기화, `syncOnForegroundResume({ force })` |
| `src/components/common/BottomSheet.tsx` | 수정 | `html`+`body` 동시 스크롤 잠금, `canScrollWithinPanel` + `touchmove` 경계 판별, `overscroll-contain` 3중 배경 스크롤 차단 |
| `src/components/common/PhotoLightbox.tsx` | 수정 | 멀티터치 핀치(`1x~4x`)·팬·더블탭·휠 줌, `suppressGhostClickAfterTouchClose`, 기존 `ZoomIn`/`ZoomOut`·`usePhotoState` 상태 안내 보존 |
| `src/components/layout/AppShell.tsx` | 수정 | `online` 복귀 → `syncOnForegroundResume({ force: true })`(미동기화 임베딩 플러시 포함), `initAppLifecycleListeners` 포그라운드 복귀 동기화 + `initAndroidBackButton` 선행 연결 |
| `src/components/compose/SmartPasteModal.tsx` | 수정 | `readTextFromClipboard()` 연동 및 네이티브/웹 권한 안내 문구 분기 (`"클립보드 읽기 권한이 차단되었습니다"` 문구 계약 유지) |
| `src/components/compose/ReviewEditor.tsx` | 수정 | `handlePickPhotos` 선두 `if (uploadingPhoto) return;` 이중 탭 방지 가드 추가 |
| `src/pages/OnboardingView.tsx` | 수정 | `hasGoogleClientId()` → `isAuthConfigured()` 교체, 루트 상하 Safe-Area 패딩 및 네이티브 저장소 안내 분기 |
| `src/pages/SettingsPage.tsx` | 수정 | `isAuthConfigured()` 교체, `authUserEmail` + 2줄 `자동 갱신` 배지, `handleExportJson` → `exportJsonWithNativeShare`, `.json` `accept` 확장 |
| `src/pages/ComposePage.tsx` | 수정 | `handleSave(true)` 시 `copyTextToClipboard()` 반환값(`boolean`) 체크 후 실패 경고 토스트 분기 |
| `src/pages/ReviewsPage.tsx` · `ArchivePage.tsx` · `SettingsPage.tsx` · `src/index.css` | 수정 | 모바일 `<select>` 폰트 크기 `text-base sm:text-xs` + `grid-cols-1`/`w-full min-w-0 max-w-full`/전역 `select` 폭 제약으로 iOS WKWebView 긴 옵션 가로 오버플로 차단 |
| `ios/**` | 신규 | `npx cap add ios --packagemanager SPM` + Swift 플러그인/뷰컨트롤러/SceneDelegate/xcconfig/Info.plist/pbxproj/1024px AppIcon & Splash |
| `.github/workflows/ios-ipa.yml` | 신규 · 개선 | `macos-26-intel`(Xcode 26.6) 기본 + 필요 시 `xcode-27`/`macos-26`/`macos-15-intel` 선택, `timeout-minutes: 40`, `actions/cache@v4` 기반 SPM(`ios/SourcePackages`)·Xcode `DerivedData` 캐싱, `skip_tests` 옵션, Secrets 검증 + `VITE_EMBEDDING_WORKER_URL` 주입 + Info.plist 권한/OAuth 검증 |
| `tests/mobileNative.test.ts` · `tests/photoLightbox.test.tsx` · `tests/ticketRecords.test.tsx` | 신규 | 네이티브 인증/스토어/클립보드/앨범피커/브릿지 단위 테스트 + `PhotoLightbox` 줌/Ghost-Click/`BottomSheet` 잠금 + 티켓/모바일 필터 폭 제약 회귀 테스트 |

---

## 4. 기존 웹앱 100% 하위 호환성 & 회귀 방어 체크리스트

1. **웹/모바일 듀얼 빌드 무결성:**
   - `npm run build` 실행 시 `dist/index.html`의 에셋 경로가 `/dress-circle/`로 유지되고 `dist/sw.js`, `dist/manifest.webmanifest` 및 GIS `<script>`가 정상 포함되는가?
   - `npm run build:mobile` 실행 시 `dist/index.html`의 에셋 경로가 `./`이고 `dist/sw.js`가 미생성되며 `accounts.google.com/gsi/client` `<script>`가 제거되는가?
2. **비네이티브 실행 경로 보존:**
   - 웹 브라우저(`Capacitor.isNativePlatform() === false`)에서 `googleAuth.ts`가 항상 `WebGisAuthAdapter`를 선택하며 `localStorage` 1시간 단기 토큰 캐시와 401 재시도 차단이 그대로 동작하는가?
   - 웹 환경에서 `nativeBridge.ts`의 `syncStatusBar`, `initAndroidBackButton`이 즉시 no-op으로 빠져나가고 `exportJsonWithNativeShare`가 Blob 다운로드로 동작하는가?
3. **AI 구현자 필수 준수 테스트 계약 3건 (변경 금지):**
   - `tests/uiComponents.test.tsx` 및 `tests/auditFixes.test.tsx`가 `vi.spyOn(photoPicker, 'pickImageFilesFromBrowser')`로 모킹하므로, `src/services/media/photoPicker.ts`의 export 함수명 `pickImageFilesFromBrowser`와 기본 반환 타입 `Promise<File[]>`을 반드시 유지한다.
   - `tests/auditFixes.test.tsx`가 `SmartPasteModal` 클립보드 거부 시 `"클립보드 읽기 권한이 차단되었습니다"` 문자열을 정규식으로 검증하므로, 네이티브/웹 오류 문구 모두 해당 접두 문구를 반드시 유지한다.
   - `src/services/auth/types.ts`의 `TOKEN_SAFETY_BUFFER_MS = 2 * 60 * 1000` (2분)은 기존 웹 GIS 캐시 테스트가 참조하므로 변경하지 않고 `NativeGoogleAuthAdapter`도 동일 버퍼를 공유한다.

---

## 5. M1 ~ M4 마일스톤 로드맵 및 완료 기준 (DoD)

| 마일스톤 | 선행 조건 | 작업 범위 | 완료 기준 (DoD) |
| :---: | :---: | :--- | :--- |
| **M1** | 없음 | Cloudflare Worker `wrangler.toml` CORS 추가, Capacitor 8 패키지 설치, `package.json` 스크립트, `.gitattributes`, `capacitor.config.ts`, `tsconfig.json` | `npm run typecheck && npm run build` (`dist/sw.js` + `/dress-circle/`) 및 `npm run build:mobile` (`dist/sw.js` 없음 + `./` + GIS 스크립트 제거) 모두 성공 |
| **M2** | M1 | `googleDriveAuth.ts`, `nativeGoogleAuthAdapter.ts`, `googleAuth.ts`, `nativeBridge.ts`, `clipboard.ts`, `photoPicker.ts`, `photoLoader.ts`, `localCache.ts`, `syncEngine.ts`, `useTheaterStore.ts`, UI/UX 하드닝(`BottomSheet`, `PhotoLightbox`, `AppShell`, `SmartPasteModal`, `ReviewEditor`, `OnboardingView`, `SettingsPage`, `ComposePage`, `ReviewsPage`, `ArchivePage`), 신규 테스트 2파일 | `npm run typecheck` 에러 0건, `npm run test` (기존 8스위트 + 신규 2스위트 전원 통과), `python3 -m unittest discover -s tests -p "test_*.py" -v` (7건 통과) |
| **M3** | M2 | `npx cap add ios --packagemanager SPM`, `ios/App/Config/*.xcconfig*`, `GoogleDriveAuthPlugin.swift`, `DressCircleViewController.swift`, `AppDelegate.swift`, `SceneDelegate.swift`, `Main.storyboard`, `Info.plist`, `project.pbxproj`(SPM `GoogleSignIn-iOS` + xcconfig), `1024×1024` 불투명 AppIcon & `Splash`, `.github/workflows/ios-ipa.yml` | `npx cap sync ios` 성공, `plutil -lint ios/App/App.xcodeproj/project.pbxproj` 통과, `plutil -lint ios/App/App/Info.plist` 통과, `git status`에 `Local.xcconfig`/비밀키 미포함 확인 |
| **M4** | **M3 + 외부 콘솔** | Cloudflare Worker 재배포(`capacitor://localhost` CORS 확인), Google Cloud 동일 프로젝트 iOS OAuth 클라이언트(`com.jihoon.dresscircle`) + 프로덕션 게시, GitHub Secrets 등록(`GOOGLE_IOS_CLIENT_ID`, 선택 `VITE_EMBEDDING_WORKER_URL`), Actions `.ipa` 빌드 + Sideloadly/SideStore 설치 | ① `curl -X OPTIONS` CORS `204` 확인 ② Actions `Build iOS Unsigned IPA` 성공 ③ iPhone 실기기 E2E 체크리스트 12개 항목 전원 통과 |

---

## 6. 향후 Android 확장 (Windows PC) 선행 호환 요약

1차에서는 `android/` 폴더와 `@capacitor/android`를 생성·설치하지 않지만(A1), 추후 Windows PC에서 Android 빌드를 추가할 때 공통 `src/` 및 Worker 재수정을 없애기 위해 아래 항목을 선반영합니다.

- `workers/embedding-proxy/wrangler.toml`: `https://localhost` CORS 출처 선반영 (Android Capacitor 기본 스킴).
- `capacitor.config.ts`: `server.androidScheme: 'https'` 및 `plugins.SystemBars` (`insetsHandling: 'css'`, `initialViewportFitValueHint: 'cover'`) 선반영.
- `.gitattributes`: `gradlew`, `*.kt`, `*.gradle`, `*.xml`, `*.bat` 줄바꿈 규칙 선반영.
- `src/services/native/nativeBridge.ts`: Android `SystemBars` + `StatusBar` 색상 동기화 및 `initAndroidBackButton()` (`BottomSheet`/`PhotoLightbox` 모달 스택 → 서브 라우트 → 홈 2초 2회 종료) 선반영.
- `src/store/useTheaterStore.ts`: `detectDeviceLabel()` 내 `platform === 'android' ? 'Android App'` 분기 선반영.
- `src/pages/SettingsPage.tsx`: JSON 파일 피커 `accept=".json,application/json,text/plain"` 호환 선반영.

추후 Windows PC 확장 시에는 `@capacitor/android` 설치, `npx cap add android`, `GoogleDriveAuthPlugin.kt`, `MainActivity.kt`, Keystore 서명 설정만 추가하면 됩니다.
