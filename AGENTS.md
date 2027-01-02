# JH Dress Circle — Workspace Agent Rules

## 1. 코드·설정 수정 시 `docs/` 작업지시서 필수 동기화

코드, 스키마, 포맷터, 검색 로직, Cloudflare Worker, 마이그레이션 스크립트 또는 테스트를 수정해 앱의 동작·명세·진행 상태가 달라질 때마다 **같은 작업 단위 안에서 관련 `docs/` 문서를 반드시 함께 업데이트**한다. (명세·상태 변화가 없는 단순 내부 리팩터링만 예외)

| 변경 영역 | 점검·갱신 대상 문서 |
| :--- | :--- |
| **웹 UI · 컴포넌트 · 디자인 토큰 · 복사/검색 UX** (`src/pages/`, `src/components/`, `src/styles/`, `src/index.css`) | `docs/SPEC_1_UI_ARCH.md`, `docs/IMPLEMENTATION_PLAN.md` |
| **스키마 · 포맷터 · 하이브리드 검색 · 동기화 · Workers AI · Python 이관 스크립트 · 테스트 수** (`src/types/`, `src/services/`, `src/store/`, `workers/`, `scripts/`, `tests/`) | `docs/SPEC_2_DATA_EXEC.md`, `docs/IMPLEMENTATION_PLAN.md` |
| **iOS 네이티브 · Capacitor 설정 · 인증/클립보드/사진 브릿지 · iOS CI** (`ios/`, `capacitor.config.ts`, `vite.config.ts`, `src/plugins/`, `src/services/auth/`, `src/services/native/`, `src/services/formatter/clipboard.ts`, `src/services/media/photoPicker.ts`, `.github/workflows/ios-ipa.yml`) | `docs/SPEC_MOBILE_IOS.md`, `docs/MOBILE_IMPLEMENTATION_PLAN.md` |
| **앱 버전 (`package.json` `"version"`)** | `docs/` 5개 문서 전체 상단의 `**앱 버전:** \`vX.Y.Z\`` 표기 일괄 동기화 (`tests/appVersionSync.test.tsx`로 CI 자동 검증 · SemVer: 패치 `x.y.+1` / 마이너 `x.+1.0` / 메이저 `+1.0.0`) |

## 2. Public 저장소 보안 및 프라이버시 가드레일

1. `docs/`, `AGENTS.md`, 소스 코드, 테스트 Fixture에는 **실제 개인 관극 후기 원문, Instagram Export 데이터/계정명, 실제 Google OAuth Client ID, Cloudflare API 토큰/계정 ID, 개인 이메일, 로컬 사용자 절대 경로**를 절대 기재하지 않는다.
2. 개인 데이터(`theater_db*.json`, `theater_embeddings*.json`, `insta_theater_work/`, `ai_prompts/`, `.env*`, `.wrangler/`)는 항상 `.gitignore`로 차단하고 프로젝트 밖(`~/Documents/...`) 경로에서만 처리한다.
3. 앱 도메인 원칙 준수:
   - **별점/점수 UI 및 스키마 필드 금지**
   - 인스타 복사 시 **`recommendation`은 항상 `+ ` 부록보다 먼저** 배치
   - `hideHashtagsOnCopy === true` 일 때 복사 텍스트에서만 해시태그 생략 (DB 내부 검색용 데이터는 유지)
