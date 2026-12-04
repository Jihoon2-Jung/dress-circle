# JH Dress Circle — Cloudflare Workers AI 임베딩 프록시

개인 관극 후기 앱(`JH Dress Circle`)의 맥락 추천 검색을 위한 **무상태(Stateless) 임베딩 게이트웨이**입니다.
개인 데이터나 검색어를 저장하지 않으며, 입력 텍스트를 Cloudflare Workers AI `@cf/baai/bge-m3` 1024차원 벡터로 변환해 돌려줍니다.

## 배포 방법

1. `workers/embedding-proxy` 폴더로 이동해 의존성을 설치합니다.
   ```bash
   cd workers/embedding-proxy
   npm install
   ```
2. `wrangler.toml`의 `ALLOWED_ORIGINS`에 본인 GitHub Pages 출처(예: `https://<username>.github.io`)를 설정합니다. *(실제 도메인·비밀값은 공개 저장소에 커밋하지 않도록 주의하거나 Cloudflare Dashboard에서 환경변수로 덮어쓰세요.)*
3. Cloudflare 계정에 로그인하고 배포합니다.
   ```bash
   npx wrangler login
   npx wrangler deploy
   ```
4. (선택) 앱 전용 클라이언트 키로 엔드포인트를 보호하려면 Secret을 등록합니다.
   ```bash
   npx wrangler secret put APP_CLIENT_KEY
   ```
5. 배포 완료 후 출력된 `https://jh-dress-circle-embed.<subdomain>.workers.dev` 주소를 앱 **설정 → 맥락 추천 검색**에 입력하고 연결 테스트를 실행합니다.
