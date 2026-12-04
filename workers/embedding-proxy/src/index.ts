/**
 * JH Dress Circle — Stateless Cloudflare Workers AI Embedding Proxy (@cf/baai/bge-m3)
 *
 * 원칙:
 * - 개인 관극 기록이나 검색 질의를 절대 저장하거나 로그에 남기지 않는다 (Zero-Storage).
 * - 텍스트 배열을 받아 1024차원 임베딩 벡터 숫자 배열만 반환한다.
 */

export interface Env {
  AI: {
    run: (
      model: string,
      input: { text: string[] },
    ) => Promise<{ shape?: number[]; data?: number[][] }>;
  };
  ALLOWED_ORIGINS?: string;
  APP_CLIENT_KEY?: string;
  MAX_BATCH_SIZE?: string;
  MAX_TEXT_CHARS?: string;
}

const MODEL_ID = '@cf/baai/bge-m3';
const DEFAULT_MAX_BATCH = 20;
const DEFAULT_MAX_CHARS = 8000;

function parseAllowedOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '').toLowerCase();
}

function isOriginAllowed(origin: string | null, allowedList: string[]): boolean {
  if (!origin) return true; // curl/서버 헬스체크 등 Origin 없는 요청 허용 (단, 브라우저 CORS는 Origin 필수)
  if (allowedList.length === 0) return false;
  const normOrigin = normalizeOrigin(origin);
  for (const rawAllowed of allowedList) {
    const allowed = normalizeOrigin(rawAllowed);
    if (allowed === '*') return true;
    if (allowed === normOrigin) return true;
    if (allowed.endsWith(':*')) {
      const prefix = allowed.slice(0, -1); // e.g. 'http://localhost:'
      if (normOrigin.startsWith(prefix)) return true;
    }
  }
  return false;
}

function buildCorsHeaders(origin: string | null, allowed: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-App-Client-Key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && allowed) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': 'no-store',
      ...corsHeaders,
    },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    const originAllowed = isOriginAllowed(origin, allowedOrigins);
    const corsHeaders = buildCorsHeaders(origin, originAllowed);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: originAllowed ? 204 : 403,
        headers: corsHeaders,
      });
    }

    if (origin && !originAllowed) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, corsHeaders);
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse(
        {
          ok: true,
          model: MODEL_ID,
          stateless: true,
        },
        200,
        corsHeaders,
      );
    }

    if (url.pathname !== '/embed' || request.method !== 'POST') {
      return jsonResponse({ error: 'Not Found. Use POST /embed or GET /health.' }, 404, corsHeaders);
    }

    // 선택적 클라이언트 키 검증 (Cloudflare Secret APP_CLIENT_KEY 설정 시 활성화)
    const configuredKey = env.APP_CLIENT_KEY?.trim();
    if (configuredKey) {
      const providedKey = request.headers.get('X-App-Client-Key')?.trim() ?? '';
      if (!providedKey || !timingSafeEqual(providedKey, configuredKey)) {
        return jsonResponse({ error: 'Unauthorized client key' }, 401, corsHeaders);
      }
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders);
    }

    const textsRaw = (payload as { texts?: unknown } | null)?.texts;
    if (!Array.isArray(textsRaw) || textsRaw.length === 0) {
      return jsonResponse(
        { error: 'Request body must include non-empty "texts" string array.' },
        400,
        corsHeaders,
      );
    }

    const maxBatch = Math.max(1, Number(env.MAX_BATCH_SIZE) || DEFAULT_MAX_BATCH);
    const maxChars = Math.max(200, Number(env.MAX_TEXT_CHARS) || DEFAULT_MAX_CHARS);

    if (textsRaw.length > maxBatch) {
      return jsonResponse(
        { error: `Batch size exceeds limit (${maxBatch}).` },
        400,
        corsHeaders,
      );
    }

    const texts: string[] = [];
    for (const item of textsRaw) {
      if (typeof item !== 'string') {
        return jsonResponse({ error: 'Every item in "texts" must be a string.' }, 400, corsHeaders);
      }
      const trimmed = item.trim();
      if (trimmed.length === 0) {
        return jsonResponse({ error: 'Empty strings are not allowed in "texts".' }, 400, corsHeaders);
      }
      texts.push(trimmed.length > maxChars ? trimmed.slice(0, maxChars) : trimmed);
    }

    try {
      const aiResult = await env.AI.run(MODEL_ID, { text: texts });
      const embeddings = aiResult?.data;
      if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
        return jsonResponse(
          { error: 'Unexpected response format from Workers AI.' },
          502,
          corsHeaders,
        );
      }
      const dims = embeddings[0]?.length ?? 1024;
      return jsonResponse(
        {
          model: MODEL_ID,
          dims,
          embeddings,
        },
        200,
        corsHeaders,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Workers AI request failed';
      return jsonResponse({ error: message }, 502, corsHeaders);
    }
  },
};
