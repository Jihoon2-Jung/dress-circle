# JH Dress Circle — Cloudflare Workers AI & Gemini 프록시

개인 관극 후기 앱(`JH Dress Circle`)을 위한 **무상태(Stateless, Zero-Storage) AI 게이트웨이**입니다.
개인 관극 기록·티켓 사진·검색 질의를 저장하거나 로그에 남기지 않으며, 모든 Gemini 호출에 `store: false`를 강제합니다.

## 제공 엔드포인트

- `GET /health` — Workers AI(`@cf/baai/bge-m3`) 상태 및 Gemini 설정 여부(`geminiConfigured`, 모델명) 반환
- `POST /embed` — 텍스트 배열을 1024차원 `@cf/baai/bge-m3` 임베딩 벡터로 변환
- `POST /ticket-ocr` — 크롭된 실물 티켓 WebP/JPEG 이미지에서 작품명·관람일·시작시각·공연장·좌석·결제금액·출연진 등을 정밀 추출 (PII·별점 차단)
- `POST /ai/parse-review` — 이미 완성된 Gemini 스킬 후기 텍스트를 원문 1글자 변경 없이 9단 필드로 정밀 분해 + `internalThemes` 추출
- `POST /ai/run-skill` — 자유 메모 + 티켓 컨텍스트에 사용자 커스텀 Gemini 스킬 지침(또는 기본 9단 지침)을 적용해 구조화 초안 생성
- `POST /ai/archive-qa` — 클라이언트 RAG로 선별된 내 관극 기록만을 근거로 답변 및 실제 기록 출처(`citations`) 반환
- `POST /ai/yearly-recap` — 연간 관극 통계와 기록 요약으로 에디토리얼 연간 회고 에세이 및 기억에 남는 순간 생성
- `POST /ai/date-clue` — 날짜 미확정 티켓의 공연기간·회차·힌트·인접 확정 기록을 분석해 후보 날짜와 조사 체크리스트 정리

## 배포 및 시크릿 등록 방법

1. `workers/embedding-proxy` 폴더로 이동해 의존성을 설치합니다.
   ```bash
   cd workers/embedding-proxy
   npm install
   ```
2. `wrangler.toml`의 `ALLOWED_ORIGINS`에 본인 GitHub Pages 출처(예: `https://<username>.github.io`)와 Capacitor 출처(`capacitor://localhost,https://localhost`)가 포함되어 있는지 확인합니다.
3. Gemini API 키를 Cloudflare Secret으로 등록합니다 (`store: false`로 동작하며 프론트엔드 번들에 키가 절대 노출되지 않습니다).
   ```bash
   npx wrangler secret put GEMINI_API_KEY
   ```
4. (권장) 앱 전용 클라이언트 키로 본인 외 호출을 차단하려면 `APP_CLIENT_KEY`도 함께 등록합니다.
   ```bash
   npx wrangler secret put APP_CLIENT_KEY
   ```
5. Worker를 배포합니다.
   ```bash
   npx wrangler login
   npx wrangler deploy
   ```
6. 배포된 `https://jh-dress-circle-embed.<subdomain>.workers.dev` 주소를 앱 **설정 → 맥락 검색 · Gemini AI 프록시**에 입력하고 연결 테스트를 실행합니다.
