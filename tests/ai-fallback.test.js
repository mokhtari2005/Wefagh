import test from 'node:test';
import assert from 'node:assert/strict';
import { generateTextWithFallback } from '../worker/src/ai/fallback.js';

const env = { AI_BILLING_MODE: 'zero', GEMINI_FREE_TIER_CONFIRMED: 'true', GROQ_FREE_TIER_CONFIRMED: 'true', GEMINI_API_KEY: 'test-gemini-key-1234567890', GEMINI_TEXT_MODEL: 'gemini-3.5-flash-lite', GROQ_API_KEY: 'gsk_test_key_for_unit_tests_1234567890' };
const prompt = {
  system: 'دستیار حقوقی',
  contents: [{ role: 'user', parts: [{ text: 'یک پاسخ آزمایشی بده.' }] }],
  maxOutputTokens: 1200,
  timeoutMs: 20_000,
  fallbackTimeoutMs: 12_000,
  json: true,
  schema: { type: 'OBJECT' },
};

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function silenceLogs(t) {
  const info = console.info;
  const error = console.error;
  console.info = () => {};
  console.error = () => {};
  t.after(() => {
    console.info = info;
    console.error = error;
  });
}

test('Gemini timeout routes a text-only request immediately to Groq', async (t) => {
  silenceLogs(t);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (calls.length === 1) throw new TypeError('network timeout');
    return jsonResponse({
      choices: [{ message: { content: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ آزمایشی' }) } }],
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const result = await generateTextWithFallback(env, prompt, { legalAssistantChain: true, allowGroq: true });

  assert.equal(result.provider, 'groq');
  assert.equal(result.data.text, 'پاسخ آزمایشی');
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /gemini-3.5-flash-lite/);
  assert.match(calls[1].url, /api\.groq\.com/);
});

test('Groq fallback is not used when attachments are present', async (t) => {
  silenceLogs(t);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    throw new TypeError('network timeout');
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  await assert.rejects(
    generateTextWithFallback(env, {
      ...prompt,
      contents: [{ role: 'user', parts: [{ text: 'متن' }, { inlineData: { mimeType: 'image/png', data: 'AA==' } }] }],
    }, { legalAssistantChain: true, allowGroq: false, allowWorkersAI: false }),
    (error) => error?.code === 'AI_NETWORK_ERROR',
  );

  assert.equal(calls.length, 1);
  assert.ok(calls.every((url) => !url.includes('api.groq.com')));
});

test('Groq 429 retries the 20B model after the 120B model', async (t) => {
  silenceLogs(t);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body || '{}') });
    if (calls.length === 1) throw new TypeError('network timeout');
    if (calls.length === 2) return jsonResponse({ error: { message: 'rate limit' } }, 429);
    return jsonResponse({
      choices: [{ message: { content: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ مدل پشتیبان' }) } }],
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const result = await generateTextWithFallback(env, prompt, { legalAssistantChain: true, allowGroq: true });

  assert.equal(result.provider, 'groq');
  assert.equal(result.model, 'openai/gpt-oss-20b');
  assert.equal(calls.length, 3);
  assert.equal(calls[1].body.model, 'openai/gpt-oss-120b');
  assert.equal(calls[2].body.model, 'openai/gpt-oss-20b');
});

test('failed Groq failover is recorded without hiding the original Gemini error', async (t) => {
  silenceLogs(t);
  const originalFetch = globalThis.fetch;
  let count = 0;
  globalThis.fetch = async () => {
    count += 1;
    if (count === 1) throw new TypeError('network timeout');
    return jsonResponse({ error: { message: 'provider unavailable' } }, 503);
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  await assert.rejects(
    generateTextWithFallback(env, prompt, { legalAssistantChain: true, allowGroq: true }),
    (error) => {
      assert.equal(error.code, 'AI_NETWORK_ERROR');
      assert.equal(error.details.fallbackProvider, 'groq');
      assert.equal(error.details.fallbackCode, 'GROQ_PROVIDER_ERROR');
      assert.equal(error.details.fallbackStatus, 503);
      return true;
    },
  );
  assert.equal(count, 2); // یک تلاش Gemini و یک تلاش ناموفق با مدل اصلی Groq.
});


test('when Gemini is not configured, Groq is the next text-only provider', async (t) => {
  silenceLogs(t);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.match(String(url), /api\.groq\.com/);
    return jsonResponse({
      choices: [{ message: { content: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ جایگزین' }) } }],
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const zeroCostEnv = {
    AI_BILLING_MODE: 'zero',
    WORKERS_AI_FREE_PLAN_CONFIRMED: 'true',
    WORKERS_AI_PRIMARY_ENABLED: 'true',
    AI: { run: async () => { throw new Error('Workers AI unavailable'); } },
    GROQ_FREE_TIER_CONFIRMED: 'true',
    GROQ_API_KEY: env.GROQ_API_KEY,
  };
  const result = await generateTextWithFallback(zeroCostEnv, prompt, { legalAssistantChain: true, allowGroq: true });

  assert.equal(result.provider, 'groq');
  assert.equal(result.fallbackFrom, 'gemini');
  assert.equal(result.data.text, 'پاسخ جایگزین');
});

test('zero-cost mode never sends attachment content to Groq', async (t) => {
  silenceLogs(t);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return jsonResponse({}); };
  t.after(() => { globalThis.fetch = originalFetch; });

  const zeroCostEnv = {
    AI_BILLING_MODE: 'zero',
    WORKERS_AI_FREE_PLAN_CONFIRMED: 'true',
    WORKERS_AI_PRIMARY_ENABLED: 'true',
    AI: { run: async () => { throw new Error('Workers AI unavailable'); } },
    GROQ_API_KEY: env.GROQ_API_KEY,
  };
  await assert.rejects(
    generateTextWithFallback(zeroCostEnv, {
      ...prompt,
      contents: [{ role: 'user', parts: [{ text: 'متن' }, { inlineData: { mimeType: 'image/png', data: 'AA==' } }] }],
    }, { legalAssistantChain: true, allowGroq: false, allowWorkersAI: false }),
    (error) => error?.code === 'AI_NOT_CONFIGURED',
  );
  assert.equal(calls, 0);
});


test('Gemini quota error immediately falls back to Groq', async (t) => {
  silenceLogs(t);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body || '{}') });
    if (calls.length === 1) return jsonResponse({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429);
    return jsonResponse({
      choices: [{ message: { content: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ از گروک' }) } }],
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await generateTextWithFallback(env, prompt, { legalAssistantChain: true, allowGroq: true });
  assert.equal(result.provider, 'groq');
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /generativelanguage.googleapis.com/);
  assert.match(calls[1].url, /api.groq.com/);
  assert.match(calls[1].body.messages[0].content, /جست‌وجوی زنده اینترنت/);
});

test('Cloudflare Workers AI is the third provider after Gemini and Groq fail', async (t) => {
  silenceLogs(t);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body || '{}') });
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return jsonResponse({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429);
    }
    return jsonResponse({ error: { message: 'rate limit' } }, 429);
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const envWithCloudflare = {
    ...env,
    WORKERS_AI_FREE_PLAN_CONFIRMED: 'true',
    WORKERS_AI_PRIMARY_ENABLED: 'true',
    AI: { run: async (_model, options) => {
      assert.match(options.messages[0].content, /جست‌وجوی زنده اینترنت ندارد/);
      return { response: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ از کلودفلر' }) };
    } },
  };
  const result = await generateTextWithFallback(envWithCloudflare, prompt, { legalAssistantChain: true, allowGroq: true });
  assert.equal(result.provider, 'cloudflare');
  assert.equal(result.data.text, 'پاسخ از کلودفلر');
  assert.equal(calls.length, 3); // Gemini یک بار؛ گروک دو مدل.
});

test('Gemini Google Search grounding metadata is returned to the caller', async (t) => {
  silenceLogs(t);
  const originalFetch = globalThis.fetch;
  let requestBody;
  globalThis.fetch = async (_url, init) => {
    requestBody = JSON.parse(init.body || '{}');
    return jsonResponse({
      candidates: [{
        content: { parts: [{ text: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ مستند' }) }] },
        groundingMetadata: { groundingChunks: [{ web: { title: 'سامانه قوانین', uri: 'https://qavanin.ir/law/1' } }] },
      }],
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await generateTextWithFallback(env, { ...prompt, useGoogleSearch: true }, { legalAssistantChain: true });
  assert.deepEqual(requestBody.tools, [{ googleSearch: {} }]);
  assert.equal(result.grounding.sources[0].title, 'سامانه قوانین');
  assert.equal(result.grounding.sources[0].uri, 'https://qavanin.ir/law/1');
});


test('Google Search quota failure retries answer generation with Gemini before any provider failover', async (t) => {
  silenceLogs(t);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body || '{}');
    calls.push({ url: String(url), body });
    if (calls.length === 1) {
      assert.deepEqual(body.tools, [{ googleSearch: {} }]);
      return jsonResponse({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429);
    }
    assert.equal(body.tools, undefined, 'the second Gemini request must not invoke Google Search');
    return jsonResponse({
      candidates: [{
        content: { parts: [{ text: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ Gemini بدون جست‌وجوی زنده' }) }] },
      }],
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const result = await generateTextWithFallback(env, { ...prompt, useGoogleSearch: true }, {
    legalAssistantChain: true, allowGroq: true, allowWorkersAI: true,
  });

  assert.equal(result.provider, 'gemini');
  assert.equal(result.searchUnavailable, true);
  assert.equal(result.data.text, 'پاسخ Gemini بدون جست‌وجوی زنده');
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.url.includes('generativelanguage.googleapis.com')));
});

test('Gemini response-generation quota failure falls back to Groq', async (t) => {
  silenceLogs(t);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body || '{}') });
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return jsonResponse({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429);
    }
    return jsonResponse({
      choices: [{ message: { content: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ پشتیبان' }) } }],
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await generateTextWithFallback(env, prompt, { legalAssistantChain: true });
  assert.equal(result.provider, 'groq');
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /generativelanguage.googleapis.com/);
  assert.match(calls[1].url, /api.groq.com/);
});


test('Gemini can generate a response when the caller has not marked the search provider as unavailable', async (t) => {
  silenceLogs(t);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    assert.match(String(url), /generativelanguage\.googleapis\.com/);
    return jsonResponse({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ Gemini بدون نتیجه جست‌وجو' }) }] } }],
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  // نتیجه ناموفق جست‌وجو فقط به prompt افزوده می‌شود؛ زنجیره تولید پاسخ همچنان با Gemini آغاز می‌شود.
  const result = await generateTextWithFallback(env, prompt, { legalAssistantChain: true });
  assert.equal(result.provider, 'gemini');
  assert.equal(calls, 1);
});

test('Gemini authentication and request-validation errors do not trigger provider failover', async (t) => {
  silenceLogs(t);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return jsonResponse({ error: { status: 'PERMISSION_DENIED' } }, 403);
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  await assert.rejects(
    generateTextWithFallback(env, prompt, { legalAssistantChain: true }),
    (error) => error?.code === 'AI_KEY_REJECTED',
  );
  assert.equal(calls, 1);
});


test('Cloudflare final fallback may receive only previously extracted text attachments, never Groq', async (t) => {
  silenceLogs(t);
  const originalFetch = globalThis.fetch;
  let groqCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('generativelanguage.googleapis.com')) return jsonResponse({ error: { status: 'UNAVAILABLE' } }, 503);
    if (String(url).includes('api.groq.com')) groqCalls += 1;
    throw new Error('unexpected provider request');
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const envWithCloudflare = {
    ...env,
    WORKERS_AI_FREE_PLAN_CONFIRMED: 'true',
    WORKERS_AI_PRIMARY_ENABLED: 'true',
    AI: { run: async (_model, options) => {
      assert.match(JSON.stringify(options.messages), /متن استخراج‌شده از پیوست/);
      return { response: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ داخلی' }) };
    } },
  };
  const promptWithExtractedFile = {
    ...prompt,
    contents: [{ role: 'user', parts: [{ text: 'سؤال' }, { text: 'متن استخراج‌شده از پیوست' }] }],
  };
  const result = await generateTextWithFallback(envWithCloudflare, promptWithExtractedFile, {
    legalAssistantChain: true, allowGroq: false, allowWorkersAI: true,
  });
  assert.equal(result.provider, 'cloudflare');
  assert.equal(groqCalls, 0);
});


test('Gemini model 404 fails over to Groq instead of stopping the legal assistant', async (t) => {
  silenceLogs(t);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body || '{}') });
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return jsonResponse({ error: { status: 'NOT_FOUND' } }, 404);
    }
    return jsonResponse({
      choices: [{ message: { content: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ پشتیبان پس از خطای مدل Gemini' }) } }],
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const result = await generateTextWithFallback(env, prompt, { legalAssistantChain: true, allowGroq: true });

  assert.equal(result.provider, 'groq');
  assert.equal(result.fallbackFrom, 'gemini');
  assert.equal(result.fallbackReason, 'AI_MODEL_UNAVAILABLE');
  assert.equal(result.data.text, 'پاسخ پشتیبان پس از خطای مدل Gemini');
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /gemini-3\.5-flash-lite/);
  assert.match(calls[1].url, /api\.groq\.com/);
});

test('Gemini 3.5 Flash-Lite is accepted as the configured free-tier primary model', async (t) => {
  silenceLogs(t);
  const originalFetch = globalThis.fetch;
  let calledUrl = '';
  globalThis.fetch = async (url) => {
    calledUrl = String(url);
    return jsonResponse({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ status: 'ready', questions: [], notes: [], text: 'پاسخ از Gemini اصلی' }) }] } }],
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const result = await generateTextWithFallback(env, prompt, { legalAssistantChain: true });

  assert.equal(result.provider, 'gemini');
  assert.equal(result.data.text, 'پاسخ از Gemini اصلی');
  assert.match(calledUrl, /gemini-3\.5-flash-lite/);
});

test('پاسخ آموزشی: مدل مشخص‌شده Gemini 2.5 رایگان اول می‌رود و در شکست به Groq منتقل می‌شود', async (t) => {
  silenceLogs(t);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (calls.length === 1) throw new TypeError('network timeout');
    return jsonResponse({ choices: [{ message: { content: 'پاسخ آموزشی' } }] });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await generateTextWithFallback(env, {
    system: 'مدرس', contents: [{ role: 'user', parts: [{ text: 'پرسش' }] }],
    maxOutputTokens: 5200, timeoutMs: 50_000, allowModelFallback: false, model: 'gemini-2.5-flash-lite',
  }, { legalAssistantChain: true });
  assert.match(calls[0].url, /gemini-2\.5-flash-lite/);
  assert.equal(result.provider, 'groq');
  assert.equal(result.fallbackFrom, 'gemini');
});

test('پاسخ آموزشی: مدل غیررایگان درخواست‌شده هرگز به Gemini ارسال نمی‌شود', async (t) => {
  silenceLogs(t);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { calls.push(String(url)); return jsonResponse({ choices: [{ message: { content: 'x' } }] }); };
  t.after(() => { globalThis.fetch = originalFetch; });
  await generateTextWithFallback(env, {
    system: 's', contents: [{ role: 'user', parts: [{ text: 'q' }] }], model: 'gemini-2.5-pro',
  }, { legalAssistantChain: true });
  assert.ok(calls.every((u) => !/generativelanguage|gemini-2\.5-pro/.test(u)));
});
