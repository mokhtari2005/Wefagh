import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSafeLegalSearchQuery, searchLegalAuthorities } from '../worker/src/ai/legal-search.js';

test('legal web query contains only whitelisted legal terms', () => {
  const query = buildSafeLegalSearchQuery('نام شخصی محرمانه، شماره پرونده ۱۲۳۴، ماده ۵۶ قانون اجرای احکام مدنی و توقیف ملک');
  assert.match(query, /قانون اجرای احکام مدنی/u);
  assert.match(query, /ماده 56/u);
  assert.match(query, /قانون ثبت اسناد و املاک/u);
  assert.match(query, /اعتراض ثالث اجرایی/u);
  assert.match(query, /آرای وحدت رویه دیوان عالی کشور/u);
  assert.equal(query.includes('محرمانه'), false);
  assert.equal(query.includes('۱۲۳۴'), false);
});

test('legal web query is empty when no whitelisted legal term exists', () => {
  assert.equal(buildSafeLegalSearchQuery('سلام، درباره موضوعی شخصی سؤال دارم'), '');
});

test('legal term normalization accepts Arabic Yeh and Kaf variants', () => {
  const query = buildSafeLegalSearchQuery('قانون مدني و توقيف');
  assert.match(query, /قانون مدنی/u);
  assert.match(query, /توقیف/u);
  assert.doesNotMatch(query, /مدني|توقيف/u);
});


test('legal web search uses the same model as answers (no separate search model)', async (t) => {
  const originalFetch = globalThis.fetch;
  let calledUrl = '';
  let requestBody;
  globalThis.fetch = async (url, init) => {
    calledUrl = String(url);
    requestBody = JSON.parse(init.body || '{}');
    return new Response(JSON.stringify({
      candidates: [{
        content: { parts: [{ text: 'جست‌وجوی منابع حقوقی انجام شد.' }] },
        groundingMetadata: { webSearchQueries: ['قانون مدنی ایران'] },
      }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const result = await searchLegalAuthorities({
    GEMINI_API_KEY: 'test-gemini-key-1234567890',
    GEMINI_FREE_TIER_CONFIRMED: 'true',
    GEMINI_TEXT_MODEL: 'gemini-3.5-flash-lite',
  }, 'ماده ۱۰ قانون مدنی');

  assert.match(calledUrl, /models\/gemini-3\.5-flash-lite:generateContent/);
  assert.deepEqual(requestBody.tools, [{ googleSearch: {} }]);
  assert.equal(result.status, 'no_sources');
});

test('legal web search is not configured when the answer model does not support grounding', async (t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  t.after(() => { globalThis.fetch = originalFetch; });

  const result = await searchLegalAuthorities({
    GEMINI_API_KEY: 'test-gemini-key-1234567890',
    GEMINI_FREE_TIER_CONFIRMED: 'true',
    GEMINI_TEXT_MODEL: 'gemini-3.8-flash',
  }, 'ماده ۱۰ قانون مدنی');

  assert.equal(result.status, 'not_configured');
  assert.equal(calls, 0);
});

test('گسترش واژگان: مالیات بر ارزش افزوده، گمرک و موضوعات دیجیتال پوشش دارند', () => {
  const tax = buildSafeLegalSearchQuery('درباره مالیات بر ارزش افزوده و امور گمرکی سؤال دارم');
  assert.match(tax, /قانون مالیات بر ارزش افزوده/u);
  assert.match(tax, /قانون امور گمرکی/u);
  const digital = buildSafeLegalSearchQuery('رمزارز و هوش مصنوعی در قراردادها چه وضعیتی دارند؟');
  assert.match(digital, /رمزارز/u);
  assert.match(digital, /قانون تجارت الکترونیکی/u);
});

test('موضوع تازه بدون واژهٔ فهرست هم مسیر grounding عمومی دارد و دادهٔ کاربر را نمی‌فرستد', () => {
  const query = buildSafeLegalSearchQuery('می‌خواهم بدانم در این پرونده چه حقوقی دارم و چه کار باید بکنم؟');
  assert.equal(query, 'حقوق ایران متن رسمی قانون و رأی قضایی «آرای وحدت رویه دیوان عالی کشور» «نظریات مشورتی اداره کل حقوقی قوه قضاییه»');
  assert.equal(query.includes('می‌خواهم'), false);
  assert.equal(query.includes('پرونده'), false);
});

test('پیام کوتاه یا بدون قصد حقوقی هنوز جست‌وجوی زنده ندارد', () => {
  assert.equal(buildSafeLegalSearchQuery('درباره حقوقم بگو'), '');
  assert.equal(buildSafeLegalSearchQuery('سلام، حال شما چطور است؟ امروز هوا خوب است'), '');
});
