import test from 'node:test';
import assert from 'node:assert/strict';
import { retrieveOfficialPageText, searchLegalAuthorities } from '../worker/src/ai/legal-search.js';
import { runAssistantResearch } from '../worker/src/ai/routes.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const longText = (seed) => `${seed} ` + 'متن ماده قانونی نمونه برای آزمون بازیابی صفحه رسمی. '.repeat(120);
const longHtml = (seed) => `<html><body><p>${longText(seed)}</p></body></html>`;

// کش لبهٔ درون‌حافظه‌ای به‌جای caches.default؛ put را هم برای بازرسی TTL ثبت می‌کند.
function createMemoryCache() {
  const store = new Map();
  const puts = [];
  const caches = {
    default: {
      async match(request) {
        const value = store.get(String(request.url || request));
        return value ? new Response(value.body, { headers: value.headers }) : null;
      },
      async put(request, response) {
        const headers = {};
        response.headers.forEach((value, key) => { headers[key] = value; });
        puts.push({ url: String(request.url || request), headers });
        store.set(String(request.url || request), { body: await response.text(), headers });
      },
      async delete(request) { return store.delete(String(request.url || request)); },
    },
  };
  return { store, puts, caches };
}

const ENV = {
  GEMINI_API_KEY: 'test-key-1234567890',
  GEMINI_FREE_TIER_CONFIRMED: 'true',
  GEMINI_TEXT_MODEL: 'gemini-3.5-flash-lite',
};

// D1 نمایشی: هر پرس‌وجو ۵۰۰ میلی‌ثانیه طول می‌کشد تا هم‌پوشانی موازی دیده شود.
function createSlowDb(queryDelayMs = 500) {
  return {
    prepare(sql) {
      const stmt = {
        bind() { return stmt; },
        async all() {
          await delay(queryDelayMs);
          return { results: /COUNT\(\*\)/i.test(sql) ? [{ c: 5, m: '2026-12-01' }] : [], meta: { rows_read: 0 } };
        },
        async first() { await delay(queryDelayMs); return null; },
        async run() { await delay(queryDelayMs); return { meta: {} }; },
      };
      return stmt;
    },
  };
}

test('بازیابی متن صفحات رسمی موازی است: سه صفحهٔ ۶۰۰ میلی‌ثانیه‌ای خیلی زودتر از ۱۸۰۰ میلی‌ثانیه برمی‌گردند', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    await delay(600);
    return new Response(longHtml(String(url)), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const started = Date.now();
  const pages = await retrieveOfficialPageText([
    { title: 'قانون مدنی', uri: 'https://qavanin.ir/law/1', domain: 'qavanin.ir' },
    { title: 'مصوبه', uri: 'https://dotic.ir/law/2', domain: 'dotic.ir' },
    { title: 'روزنامه رسمی', uri: 'https://rrk.ir/law/3', domain: 'rrk.ir' },
  ]);
  const elapsed = Date.now() - started;

  assert.ok(elapsed < 1400, `expected parallel fetch under 1400ms, got ${elapsed}ms`);
  assert.ok(elapsed >= 550, `stub delays did not apply (elapsed ${elapsed}ms)`);
  assert.deepEqual(pages.map((p) => p.pageTextStatus), [
    'official_domain_page_text_retrieved',
    'official_domain_page_text_retrieved',
    'official_domain_page_text_retrieved',
  ]);
  // ترتیب اصلی منابع و سقف ۵٬۰۰۰ نویسهٔ هر صفحه حفظ می‌شود.
  assert.equal(pages[0].uri, 'https://qavanin.ir/law/1');
  assert.equal(pages[2].uri, 'https://rrk.ir/law/3');
  for (const page of pages) assert.ok(page.pageText.length <= 5000, `page text ${page.pageText.length} exceeds 5000`);
});

test('بازیابی موازی صفحات: دامنهٔ غیررسمی و نشانی نامعتبر همان وضعیت‌های قبلی را می‌گیرند', async (t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(longHtml('رسمی'), { status: 200, headers: { 'content-type': 'text/html' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const pages = await retrieveOfficialPageText([
    { title: 'ثانویه', uri: 'https://example.com/law', domain: 'example.com' },
    { title: 'خراب', uri: 'not a url', domain: 'bad' },
    { title: 'رسمی', uri: 'https://qavanin.ir/law/9', domain: 'qavanin.ir' },
  ]);
  assert.deepEqual(pages.map((p) => p.pageTextStatus), [
    'not_primary_source_domain',
    'invalid_url',
    'official_domain_page_text_retrieved',
  ]);
  assert.equal(calls, 1, 'only the official page should be fetched');
});

test('جست‌وجوی زندهٔ موفق کش می‌شود: فراخوانی دوم با همان پرس‌وجو هیچ fetch تازه‌ای نمی‌زند', async (t) => {
  const { caches, puts } = createMemoryCache();
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  globalThis.caches = caches;
  let fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls += 1;
    const u = String(url);
    if (u.includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'خلاصه جست‌وجو.' }] },
        groundingMetadata: { groundingChunks: [{ web: { uri: 'https://qavanin.ir/law/1', title: 'قانون مدنی' } }] } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(longHtml('رسمی'), { status: 200, headers: { 'content-type': 'text/html' } });
  };
  t.after(() => {
    store.delete('https://legal-search.cache.local/v1/provider-quota-cooldown');
    globalThis.fetch = originalFetch;
    globalThis.caches = originalCaches;
  });

  const message = 'ماده ۵۶ قانون اجرای احکام مدنی و توقیف ملک';
  const first = await searchLegalAuthorities(ENV, message);
  assert.equal(first.status, 'searched');
  assert.equal(fetchCalls, 2, 'first call: grounding + one official page');
  assert.equal(puts.length, 1, 'searched result must be cached once');
  assert.match(puts[0].headers['cache-control'] || '', /max-age=1800/, 'cache TTL is 1800s like the bank search cache');

  const second = await searchLegalAuthorities(ENV, message);
  assert.deepEqual(second, first);
  assert.equal(fetchCalls, 2, 'second identical call must not fetch again');
});

test('کش جست‌وجوی زنده فقط روی پرس‌وجوی امن کلید می‌خورد: دو پیام با نام‌های متفاوت، یک ورودی کش دارند', async (t) => {
  const { caches } = createMemoryCache();
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  globalThis.caches = caches;
  let fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls += 1;
    const u = String(url);
    if (u.includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'خلاصه.' }] },
        groundingMetadata: { groundingChunks: [{ web: { uri: 'https://rrk.ir/law/3', title: 'روزنامه رسمی' } }] } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(longHtml('رسمی'), { status: 200, headers: { 'content-type': 'text/html' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; globalThis.caches = originalCaches; });

  const first = await searchLegalAuthorities(ENV, 'ماده ۵۶ قانون اجرای احکام مدنی و توقیف ملک آقای رضا محمدی');
  assert.equal(first.status, 'searched');
  const second = await searchLegalAuthorities(ENV, 'ماده ۵۶ قانون اجرای احکام مدنی و توقیف ملک آقای علی کریمی');
  assert.deepEqual(second, first);
  assert.equal(fetchCalls, 2, 'personal names must not create a second cache entry or a second grounding call');
});

test('پس از 429 سهمیهٔ grounding، مدار جست‌وجو ۱۵ دقیقه باز می‌ماند و درخواست تکراری به Google نمی‌رود', async (t) => {
  const { caches, store } = createMemoryCache();
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  globalThis.caches = caches;
  let groundingCalls = 0;
  globalThis.fetch = async () => {
    groundingCalls += 1;
    return new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } }), { status: 429, headers: { 'content-type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; globalThis.caches = originalCaches; });

  const message = 'ماده ۵۶ قانون اجرای احکام مدنی و توقیف ملک';
  const first = await searchLegalAuthorities(ENV, message);
  assert.equal(first.status, 'quota_cooldown');
  assert.equal(first.code, 'AI_QUOTA');
  const second = await searchLegalAuthorities(ENV, message);
  assert.equal(second.status, 'quota_cooldown');
  assert.equal(groundingCalls, 1, 'quota cooldown must prevent repeated failed grounding requests');
});

test('تحقیق دستیار موازی است: جست‌وجوی زنده و بانک هم‌زمان اجرا می‌شوند', async (t) => {
  const { caches } = createMemoryCache();
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  globalThis.caches = caches;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('generativelanguage.googleapis.com')) {
      await delay(700);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'خلاصه.' }] },
        groundingMetadata: { groundingChunks: [{ web: { uri: 'https://qavanin.ir/law/1', title: 'قانون مدنی' } }] } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } });
    }
    await delay(400);
    return new Response(longHtml('رسمی'), { status: 200, headers: { 'content-type': 'text/html' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; globalThis.caches = originalCaches; });

  const env = { ...ENV, DB: createSlowDb(500) };
  const message = 'رأی وحدت رویه دیوان عالی کشور درباره ماده ۵۶ قانون اجرای احکام مدنی و توقیف ملک چیست؟';
  const ctx = {
    mode: 'consult', message, history: [], attachments: [],
    audit: { legalArticles: [], judicialAuthorities: [], bankUnavailable: false, webResearch: null, provider: null, reviewStatus: 'not_run' },
  };
  const progress = { stage: 'legal_web_search' };
  const started = Date.now();
  const research = await runAssistantResearch(env, ctx, progress);
  const elapsed = Date.now() - started;

  // ترتیبی: وب ‎(700+400)‎ + بانک ‎(500 نسخه + 1500 مواد + 1000 آراء)‎ ≈ 4100ms؛ موازی ≈ 2000ms.
  assert.ok(elapsed < 3500, `expected parallel research under 3500ms, got ${elapsed}ms`);
  assert.ok(elapsed >= 900, `stub delays did not apply (elapsed ${elapsed}ms)`);
  assert.equal(research.webResearch.status, 'searched');
  assert.equal(research.legalArticles.length, 0);
  assert.equal(research.judicialAuthorities.length, 0);
  assert.equal(research.legalBankUnavailable, false);
  assert.equal(progress.stage, 'legal_bank_query');
  assert.equal(ctx.audit.webResearch.status, 'searched');
});

test('تحقیق دستیار با کش گرم جست‌وجوی زنده، بدون grounding تازه انجام می‌شود', async (t) => {
  const { caches } = createMemoryCache();
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  globalThis.caches = caches;
  let groundingCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('generativelanguage.googleapis.com')) {
      groundingCalls += 1;
      await delay(700);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'خلاصه.' }] },
        groundingMetadata: { groundingChunks: [{ web: { uri: 'https://qavanin.ir/law/1', title: 'قانون مدنی' } }] } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } });
    }
    await delay(400);
    return new Response(longHtml('رسمی'), { status: 200, headers: { 'content-type': 'text/html' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; globalThis.caches = originalCaches; });

  const env = { ...ENV, DB: createSlowDb(500) };
  const message = 'ماده ۵۶ قانون اجرای احکام مدنی و توقیف ملک';
  const makeCtx = () => ({
    mode: 'consult', message, history: [], attachments: [],
    audit: { legalArticles: [], judicialAuthorities: [], bankUnavailable: false, webResearch: null, provider: null, reviewStatus: 'not_run' },
  });
  const first = await runAssistantResearch(env, makeCtx(), { stage: 'legal_web_search' });
  assert.equal(first.webResearch.status, 'searched');
  assert.equal(groundingCalls, 1);

  const started = Date.now();
  const second = await runAssistantResearch(env, makeCtx(), { stage: 'legal_web_search' });
  const elapsed = Date.now() - started;
  assert.equal(second.webResearch.status, 'searched');
  assert.deepEqual(second.webResearch.sources, first.webResearch.sources);
  assert.equal(groundingCalls, 1, 'warm research must not call grounding again');
  assert.ok(elapsed < 2500, `warm research should skip the web stage (got ${elapsed}ms)`);
});
