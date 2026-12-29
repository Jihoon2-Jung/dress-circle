import assert from 'node:assert/strict';
import test from 'node:test';
import worker, {
  DEFAULT_GEMINI_MODEL,
  LITE_GEMINI_MODEL,
  isPlaceholderGeminiApiKey,
  resolveGeminiModel,
  sanitizeAiReviewPatch,
  sanitizeArchiveQaResult,
  sanitizeDateClueResult,
  sanitizeTicketOcrResult,
  sanitizeYearlyRecapResult,
  type Env,
} from '../src/index.ts';

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    AI: {
      run: async () => ({ shape: [1, 3], data: [[0.1, 0.2, 0.3]] }),
    },
    ALLOWED_ORIGINS: 'https://jihoon2-jung.github.io,http://localhost:*',
    APP_CLIENT_KEY: 'secret-client-key',
    ...overrides,
  };
}

test('isPlaceholderGeminiApiKey rejects empty, short, whitespace, and placeholder values', () => {
  assert.equal(isPlaceholderGeminiApiKey(undefined), true);
  assert.equal(isPlaceholderGeminiApiKey(''), true);
  assert.equal(isPlaceholderGeminiApiKey('short'), true);
  assert.equal(isPlaceholderGeminiApiKey('YOUR_GEMINI_API_KEY_HERE'), true);
  assert.equal(isPlaceholderGeminiApiKey('placeholder-key-1234567890'), true);
  assert.equal(isPlaceholderGeminiApiKey('AIzaSyWith Space InKey12345'), true);
  assert.equal(isPlaceholderGeminiApiKey('AIzaSyValidMockKey1234567890'), false);
});

test('resolveGeminiModel blocks premium carbon/neon overrides and returns cost-safe defaults', () => {
  assert.equal(resolveGeminiModel({}, 'precise'), DEFAULT_GEMINI_MODEL);
  assert.equal(resolveGeminiModel({}, 'lite'), LITE_GEMINI_MODEL);
  assert.equal(
    resolveGeminiModel(
      { GEMINI_MODEL: 'gemini-4-carbon', GEMINI_LITE_MODEL: 'gemini-4-neon' },
      'precise',
    ),
    DEFAULT_GEMINI_MODEL,
  );
  assert.equal(
    resolveGeminiModel(
      { GEMINI_MODEL: 'gemini-4-carbon', GEMINI_LITE_MODEL: 'gemini-4-neon' },
      'lite',
    ),
    LITE_GEMINI_MODEL,
  );
});

test('sanitizeTicketOcrResult strips PII and forbidden rating keys, validates calendar date, and clamps price', () => {
  const sanitized = sanitizeTicketOcrResult({
    title: '벚꽃동산',
    watchedDate: '2026-02-30', // 존재하지 않는 날짜 -> null + uncertainFields
    showTime: '7:30', // -> 07:30
    venue: 'LG아트센터 서울',
    runtimeMin: 120.4,
    rating: 5,
    stars: '★★★★★',
    buyerName: '홍길동',
    bookingNumber: 'T12345678',
    barcode: '9999999999',
    ticket: {
      seat: '1층 A구역 5열 11번',
      seatGrade: 'R석',
      price: 75000,
      discountType: '조기예매',
      bookingChannel: 'NOL티켓',
      cast: ['전도연', '전도연', '박해수'],
      production: 'LG아트센터',
      phone: '010-1234-5678',
      cardNumber: '1234-5678',
      rating: 4.5,
    },
    needsCheck: false,
    uncertainFields: [],
    ocrNote: '날짜 흐림',
  });

  assert.equal(sanitized.title, '벚꽃동산');
  assert.equal(sanitized.watchedDate, null);
  assert.equal(sanitized.showTime, '07:30');
  assert.equal(sanitized.runtimeMin, 120);
  assert.equal(sanitized.needsCheck, true);
  assert.ok(sanitized.uncertainFields.includes('watchedDate'));
  assert.deepEqual(sanitized.ticket.cast, ['전도연', '박해수']);
  assert.equal(sanitized.ticket.price, 75000);
  assert.equal('buyerName' in sanitized, false);
  assert.equal('bookingNumber' in sanitized, false);
  assert.equal('rating' in sanitized, false);
  assert.equal('phone' in sanitized.ticket, false);
  assert.equal('cardNumber' in sanitized.ticket, false);
});

test('sanitizeAiReviewPatch strips forbidden rating keys and normalizes prefixes on postscripts & hashtags', () => {
  const patch = sanitizeAiReviewPatch({
    title: '조씨 고아, 복수의 씨앗',
    watchedDate: '2026-10-05',
    runtimeMin: 145,
    rating: 5,
    score: 99,
    oneLiner: '여백의 미학',
    critique: {
      directionAndScript: '연출 원문 그대로',
      acting: '연기 원문 그대로',
      stagecraft: '무대 원문 그대로',
    },
    recommendationStatus: 'recommended',
    postscripts: ['+ 프로그램북 추천', '++ 커튼콜 촬영 가능', '프로그램북 추천'],
    hashtags: ['#조씨고아', '명동예술극장', '#조씨고아'],
    internalThemes: ['비극', '복수', '비극'],
  });

  assert.equal(patch.title, '조씨 고아, 복수의 씨앗');
  assert.equal(patch.runtimeMin, '145');
  assert.deepEqual(patch.postscripts, ['프로그램북 추천', '커튼콜 촬영 가능']);
  assert.deepEqual(patch.hashtags, ['조씨고아', '명동예술극장']);
  assert.deepEqual(patch.internalThemes, ['비극', '복수']);
  assert.equal('rating' in patch, false);
  assert.equal('score' in patch, false);
});

test('Phase 2 sanitizers enforce grounded review IDs, valid calendar dates, and zero rating fields', () => {
  const allowedQa = new Map([['r-1', { title: '벚꽃동산', watchedDate: '2026-11-12' }]]);
  const qa = sanitizeArchiveQaResult(
    {
      answer: '벚꽃동산에서 조명 연출이 돋보였습니다.',
      rating: 5,
      citations: [
        { reviewId: 'r-1', title: '변조된 제목', watchedDate: '2000-01-01', reason: '조명 비평' },
        { reviewId: 'hallucinated-999', title: '없는 작품', watchedDate: '2026-01-01', reason: '환각' },
      ],
      followUpQuestions: ['재관람 차이는?', '재관람 차이는?'],
    },
    allowedQa,
  );
  assert.equal(qa.citations.length, 1);
  assert.equal(qa.citations[0].title, '벚꽃동산');
  assert.equal(qa.citations[0].watchedDate, '2026-11-12');
  assert.deepEqual(qa.followUpQuestions, ['재관람 차이는?']);
  assert.equal('rating' in qa, false);

  const allowedRecap = new Map([['r-1', { title: '벚꽃동산' }]]);
  const recap = sanitizeYearlyRecapResult(
    {
      headline: '가을 극장의 기억',
      seasonKeywords: ['#상실', '조명연출', '#상실'],
      tastePortrait: '밀도 높은 한 해였습니다.',
      memorableMoments: [
        { reviewId: 'r-1', title: '다른 이름', highlight: '유리 벽면' },
        { reviewId: 'ghost-id', title: '없는 작품', highlight: '무시됨' },
      ],
      nextYearWish: '내년에도 극장에서.',
      score: 95,
    },
    allowedRecap,
  );
  assert.deepEqual(recap.seasonKeywords, ['상실', '조명연출']);
  assert.equal(recap.memorableMoments.length, 1);
  assert.equal(recap.memorableMoments[0].title, '벚꽃동산');
  assert.equal('score' in recap, false);

  const clue = sanitizeDateClueResult({
    summary: '주말 낮공 후보를 정리했습니다.',
    candidates: [
      { date: '2010-08-21', confidence: 'high', reason: '토요일 15:00 회차' },
      { date: '2010-02-30', confidence: 'high', reason: '유효하지 않은 달력 날짜' },
      { date: '2010-08-21', confidence: 'low', reason: '중복 날짜' },
    ],
    nextSteps: ['인터파크 메일 확인'],
    searchQueries: ['플레이DB 연극 캐스팅'],
  });
  assert.equal(clue.candidates.length, 1);
  assert.equal(clue.candidates[0].date, '2010-08-21');
});

test('Worker GET /health reports geminiConfigured and Phase 1+2 capabilities accurately', async () => {
  const resOff = await worker.fetch(
    new Request('https://worker.test/health', { method: 'GET' }),
    makeEnv({ GEMINI_API_KEY: '' }),
  );
  assert.equal(resOff.status, 200);
  const bodyOff = (await resOff.json()) as { geminiConfigured: boolean; capabilities: string[] };
  assert.equal(bodyOff.geminiConfigured, false);
  assert.deepEqual(bodyOff.capabilities, ['embed']);

  const resOn = await worker.fetch(
    new Request('https://worker.test/health', { method: 'GET' }),
    makeEnv({ GEMINI_API_KEY: 'AIzaSyValidMockKey1234567890' }),
  );
  assert.equal(resOn.status, 200);
  const bodyOn = (await resOn.json()) as {
    geminiConfigured: boolean;
    geminiDefaultModel: string;
    geminiLiteModel: string;
    capabilities: string[];
  };
  assert.equal(bodyOn.geminiConfigured, true);
  assert.equal(bodyOn.geminiDefaultModel, DEFAULT_GEMINI_MODEL);
  assert.equal(bodyOn.geminiLiteModel, LITE_GEMINI_MODEL);
  assert.deepEqual(bodyOn.capabilities, [
    'embed',
    'ticket-ocr',
    'parse-review',
    'run-skill',
    'archive-qa',
    'yearly-recap',
    'date-clue',
  ]);
});

test('Worker enforces X-App-Client-Key (401) and rejects missing/placeholder GEMINI_API_KEY (503) on Phase 1 & 2 AI endpoints', async () => {
  for (const path of ['/ticket-ocr', '/ai/archive-qa', '/ai/yearly-recap', '/ai/date-clue']) {
    const unauthRes = await worker.fetch(
      new Request(`https://worker.test${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-App-Client-Key': 'wrong-key' },
        body: JSON.stringify({}),
      }),
      makeEnv({ GEMINI_API_KEY: 'AIzaSyValidMockKey1234567890' }),
    );
    assert.equal(unauthRes.status, 401, `Expected 401 on ${path}`);

    const unconfiguredRes = await worker.fetch(
      new Request(`https://worker.test${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-App-Client-Key': 'secret-client-key' },
        body: JSON.stringify({}),
      }),
      makeEnv({ GEMINI_API_KEY: 'YOUR_API_KEY_PLACEHOLDER' }),
    );
    assert.equal(unconfiguredRes.status, 503, `Expected 503 on ${path}`);
    const unconfiguredBody = (await unconfiguredRes.json()) as { code: string };
    assert.equal(unconfiguredBody.code, 'ERR_GEMINI_NOT_CONFIGURED');
  }
});
