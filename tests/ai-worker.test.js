import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';
import { AiError, extractText, generateText, synthesizeSpeech, aiConfigured, modelIds } from '../worker/src/ai/gemini.js';
import { cleanHistory, rateLimited, LIMITS, transcriptText, SPEAKERS, VOICES, guardUnverifiedLegalClaims } from '../worker/src/ai/routes.js';
import { findVerifiedJudicialAuthorities } from '../worker/src/legal-bank.js';
import { buildSafeLegalSearchQuery, retrieveOfficialPageText } from '../worker/src/ai/legal-search.js';
import { mootSystemPrompt, mootEvaluationPrompt, assistantSystemPrompt, LEGAL_DISCLAIMER } from '../worker/src/ai/prompts.js';
import { groqConfigured, reviewLegalDraft, groqReviewNotes, GROQ_API, GROQ_REVIEW_MODEL, REVIEW_SYSTEM } from '../worker/src/ai/groq.js';
import batch01 from '../worker/src/moot/bank/batch-01.js';

// پروندهٔ نمونه از بانک (پیش‌نویس)؛ فقط برای آزمون ساخت دستور سیستمی از داده‌های پرونده.
const SAMPLE_CASE = batch01[0];
const SAMPLE_ROW = { slug: SAMPLE_CASE.id, title: SAMPLE_CASE.title, summary: SAMPLE_CASE.subject.padEnd(12, '.').slice(0, 300), payload_json: JSON.stringify(SAMPLE_CASE) };

const KEY = 'AIzaSyTESTKEY-0123456789';
const BASE = 'https://mokhtari.ir';

function withFetch(impl, fn) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return impl(String(url), init);
  };
  return fn(calls).finally(() => { globalThis.fetch = original; });
}

function jsonRes(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// D1 ساختگی: نشست معتبر یا بدون نشست.
function fakeDb({ loggedIn = false, caseRow = null } = {}) {
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => (sql.includes('FROM admin_content') ? caseRow : sql.includes('FROM sessions') && loggedIn ? { id: 7, email: 'u@example.com', display_name: 'کاربر' } : null),
            all: async () => ({ results: loggedIn ? [{ role: 'user' }] : [] }),
            run: async () => ({ success: true, meta: { changes: args[1] ? 2 : 1 } }),
          };
        },
      };
    },
  };
}

function req(path, { method = 'POST', body, cookie = null, type = 'application/json' } = {}) {
  const headers = {};
  if (type) headers['content-type'] = type;
  if (cookie) headers.cookie = `wefagh_session=${cookie}`;
  return new Request(BASE + path, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
}

test('کلید API فقط از Secret خوانده می‌شود و وضعیت آن هرگز کلید را نشان نمی‌دهد', async () => {
  assert.equal(aiConfigured({}), false);
  assert.equal(aiConfigured({ GEMINI_API_KEY: 'short' }), false);
  assert.equal(aiConfigured({ GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' }), true);
  const res = await worker.fetch(req('/api/ai/status', { method: 'GET' }), { GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' });
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.ok(text.includes('"configured":true'));
  assert.ok(!text.includes(KEY));
});

test('بدون کلید هیچ درخواستی به Gemini ارسال نمی‌شود', async () => {
  await withFetch(async () => { throw new Error('نباید فراخوانی شود'); }, async (calls) => {
    await assert.rejects(() => generateText({}, { system: 's', contents: [] }), (e) => e instanceof AiError && e.code === 'AI_NOT_CONFIGURED' && e.status === 503);
    assert.equal(calls.length, 0);
  });
});

test('کلید در هدر می‌رود، نه در آدرس، و در پیام خطا نمی‌آید', async () => {
  await withFetch(async () => jsonRes(403, { error: { message: `key ${KEY} denied` } }), async (calls) => {
    const env = { GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
    await assert.rejects(() => generateText(env, { system: 's', contents: [{ role: 'user', parts: [{ text: 'سلام' }] }] }), (e) => {
      assert.equal(e.code, 'AI_KEY_REJECTED');
      assert.ok(!String(e.message).includes(KEY));
      return true;
    });
    assert.ok(!calls[0].url.includes(KEY));
    assert.equal(calls[0].init.headers['x-goog-api-key'], KEY);
    assert.ok(calls[0].url.includes(`models/${modelIds(env).text}:generateContent`));
  });
});

test('خطاهای API به کدهای امن و وضعیت مناسب نگاشت می‌شوند', async () => {
  const cases = [[429, 'AI_QUOTA', 429], [500, 'AI_PROVIDER_ERROR', 503], [400, 'AI_REJECTED', 502]];
  for (const [upstream, code, status] of cases) {
    await withFetch(async () => jsonRes(upstream, {}), async () => {
      await assert.rejects(() => generateText({ GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' }, { system: 's', contents: [] }), (e) => e.code === code && e.status === status);
    });
  }
  await withFetch(async () => { throw new TypeError('network down'); }, async () => {
    await assert.rejects(() => generateText({ GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' }, { system: 's', contents: [] }), (e) => e.code === 'AI_NETWORK_ERROR');
  });
});

test('متن خالی یا بلاک‌شده خطای مشخص می‌دهد', () => {
  assert.equal(extractText({ candidates: [{ content: { parts: [{ text: ' سلام ' }] } }] }), 'سلام');
  assert.throws(() => extractText({ candidates: [] }), (e) => e.code === 'AI_EMPTY');
  assert.throws(() => extractText({ promptFeedback: { blockReason: 'SAFETY' } }), (e) => e.code === 'AI_BLOCKED');
});

test('صدا از پاسخ Interactions استخراج و به بایت تبدیل می‌شود', async () => {
  const pcm = Buffer.from([1, 2, 3, 4, 5, 6]).toString('base64');
  const body = { steps: [{ type: 'model_output', content: [{ type: 'audio', data: pcm }] }] };
  await withFetch(async () => jsonRes(200, body), async (calls) => {
    const out = await synthesizeSpeech({ GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' }, 'متن آزمایشی');
    assert.deepEqual([...out.bytes], [1, 2, 3, 4, 5, 6]);
    assert.equal(out.mimeType, 'audio/wav');
    const sent = JSON.parse(calls[0].init.body);
    assert.equal(sent.response_format.type, 'audio');
  });
});

test('سابقهٔ گفت‌وگو: نقش نامعتبر و سقف تعداد و طول رد می‌شود', () => {
  assert.equal(cleanHistory(undefined).length, 0);
  assert.equal(cleanHistory([{ role: 'system', text: 'x' }]), null);
  assert.equal(cleanHistory(Array.from({ length: LIMITS.historyItems + 1 }, () => ({ role: 'user', text: 'ا' }))), null);
  assert.equal(cleanHistory([{ role: 'user', text: 'a'.repeat(LIMITS.turnChars + 1) }]), null);
  assert.equal(cleanHistory([{ role: 'ai', text: 'پاسخ' }]).length, 1);
});

test('محدودکنندهٔ نرخ هر کاربر بعد از سقف درخواست را می‌بندد', () => {
  const id = 'rate-test-' + Math.random();
  const now = 1_000_000;
  for (let i = 0; i < LIMITS.callsPerMinute; i++) assert.equal(rateLimited(id, now), false);
  assert.equal(rateLimited(id, now), true);
  assert.equal(rateLimited(id, now + 61_000), false);
});

test('مسیرهای هوش مصنوعی بدون ورود رد می‌شوند', async () => {
  for (const path of ['/api/ai/moot/turn', '/api/ai/assistant', '/api/ai/speech', '/api/ai/transcribe']) {
    const res = await worker.fetch(req(path, { body: { caseId: SAMPLE_CASE.id } }), { DB: fakeDb(), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' });
    assert.equal(res.status, 401, path);
  }
});

test('ورودی نامعتبر پس از ورود با ۴۲۲ رد می‌شود و بدون فراخوانی Gemini', async () => {
  await withFetch(async () => { throw new Error('نباید فراخوانی شود'); }, async (calls) => {
    const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-2.5-flash-lite' };
    const cookie = 'tok';
    const bad = await worker.fetch(req('/api/ai/moot/turn', { body: { caseId: 'Bad ID!', role: 'judge', history: [] }, cookie }), env);
    assert.equal(bad.status, 422);
    const noDoc = await worker.fetch(req('/api/ai/assistant', { body: { mode: 'draft', message: 'سلام', history: [] }, cookie }), env);
    assert.equal(noDoc.status, 422);
    const badMime = await worker.fetch(req('/api/ai/transcribe', { body: { mimeType: 'application/x-msdownload', data: 'AAAA' }, cookie }), env);
    assert.equal(badMime.status, 422);
    const tooBig = await worker.fetch(req('/api/ai/speech', { body: { text: 'ا'.repeat(LIMITS.speechChars + 1) }, cookie }), env);
    assert.equal(tooBig.status, 422);
    assert.equal(calls.length, 0);
  });
});

test('پرونده و دستور سیستمی روی سرور است و پیام کاربر نمی‌تواند نقش را عوض کند', () => {
  const prompt = mootSystemPrompt({ role: 'defendant', caseData: SAMPLE_CASE, difficulty: 'advanced', stage: 'defense' });
  assert.ok(prompt.includes('وکیل خوانده'));
  assert.ok(prompt.includes('دفاع: خوانده'));
  assert.ok(prompt.includes(SAMPLE_CASE.subject));
  assert.ok(prompt.includes(SAMPLE_CASE.facts[0]));
  // وکیل خوانده پرسش‌های قاضی و رأی آموزشی را نمی‌بیند.
  assert.ok(!prompt.includes(SAMPLE_CASE.judge_questions[0]));
  assert.ok(!prompt.includes(SAMPLE_CASE.verdict.outcome));
  const judge = mootSystemPrompt({ role: 'judge', caseData: SAMPLE_CASE, difficulty: 'medium', stage: 'claim' });
  assert.ok(judge.includes(SAMPLE_CASE.judge_questions[0]));
  assert.ok(!judge.includes(SAMPLE_CASE.verdict.outcome));
  assert.ok(!mootEvaluationPrompt(SAMPLE_CASE).includes('undefined'));
  assert.ok(prompt.includes('نادیده بگیر'));
  const asst = assistantSystemPrompt({ mode: 'draft', docType: 'petition' });
  assert.ok(asst.includes('دادخواست'));
  assert.ok(asst.includes('[جای خالی'));
  assert.ok(LEGAL_DISCLAIMER.includes('جایگزین بررسی حرفه‌ای وکیل نیست'));
});

test('کنترل سمت سرور، شماره ماده و مهلت فاقد پشتوانه را پیش از نمایش خنثی می‌کند', () => {
  const guarded = guardUnverifiedLegalClaims(
    'طبق ماده ۱۷۹ و ماده ۱۸۳ باید ظرف ۳۰ روز اقدام کنید؛ همچنین ماده ۴۲۲ قابل اعمال است.',
    [{ articleNumber: '۴۲۲' }],
    'ماده ۴۲۲ قانون مدنی؛ منبع درباره مهلت زمانی حکمی ندارد.',
  );
  assert.match(guarded.text, /(?:مستند قانونی این (?:گزاره|ارجاع)|مدت و مبدأ مهلت قانونی) در منابع تأییدشده این درخواست احراز نشد/);
  assert.match(guarded.text, /مدت و مبدأ مهلت قانونی در منابع تأییدشده این درخواست احراز نشد/);
  assert.match(guarded.text, /ماده ۴۲۲/);
  assert.equal(guarded.changed, true);
  const safe = guardUnverifiedLegalClaims('ماده ۴۲۲ فوری است.', [{ articleNumber: '۴۲۲' }], 'ماده ۴۲۲');
  assert.equal(safe.text, 'ماده ۴۲۲ فوری است.');
  assert.equal(safe.changed, false);
});

test('پاسخ شارژ ساختمان: جای‌نگهدار استناد، مهلت، نصاب مالی و صلاحیت بی‌منبع به کاربر نمایش داده نمی‌شود', () => {
  const draft = [
    'طبق شماره ماده تأییدنشده قانون تملک آپارتمان‌ها، مالک و مستأجر ملزم به پرداخت شارژ هستند.',
    'مالک و مستأجر هر دو مسئول پرداخت شارژ هستند.',
    'هزینه‌های مشترک بر اساس مساحت یا ارزش ساختمان تقسیم می‌شود.',
    'پس از گذشت مهلت ده روزه، هیئت‌مدیره می‌تواند خدمات مشترک را قطع کند.',
    'در صورت عدم پرداخت، درخواست اجرائیه از اداره ثبت مطرح می‌شود.',
    'اختلاف در دادگاه صلح رسیدگی می‌شود مگر اینکه مبلغ از ۲۰۰ میلیون تومان بیشتر باشد.',
    'شوراهای حل اختلاف نیز صلاحیت رسیدگی دارند.',
  ].join(' ');
  const guarded = guardUnverifiedLegalClaims(draft, [], '');
  assert.equal(guarded.flagged, true);
  assert.doesNotMatch(guarded.text, /شماره ماده تأییدنشده|ده روزه|۲۰۰ میلیون تومان|دادگاه صلح|شوراهای حل اختلاف|اجرائیه از اداره ثبت|خدمات مشترک را قطع|مالک و مستأجر هر دو مسئول|هزینه‌های مشترک بر اساس مساحت/u);
  assert.match(guarded.text, /مستند قانونی این گزاره/u);
  assert.match(guarded.text, /مدت و مبدأ مهلت قانونی/u);
  assert.match(guarded.text, /نصاب مالی قانونی/u);

  const supportedContext = 'ماده ۴ قانون تملک آپارتمان‌ها: مالک و استفاده‌کننده مسئول هزینه‌های مشترک هستند؛ تقسیم هزینه بر اساس مساحت و ارزش. ماده ۱۰ مکرر قانون تملک آپارتمان‌ها: مهلت ده روز؛ قطع خدمات مشترک؛ درخواست صدور اجرائیه از اداره ثبت. قانون جاری: دادگاه صلح مرجع رسیدگی و دارای صلاحیت است؛ نصاب ۲۰۰ میلیون تومان.';
  const supported = guardUnverifiedLegalClaims(draft, [], supportedContext);
  assert.match(supported.text, /مالک و مستأجر هر دو مسئول/u);
  assert.match(supported.text, /هزینه‌های مشترک بر اساس مساحت/u);
  assert.match(supported.text, /ده روزه/u);
  assert.match(supported.text, /دادگاه صلح/u);
  assert.match(supported.text, /۲۰۰ میلیون تومان/u);
  assert.match(supported.text, /اجرائیه از اداره ثبت/u);
});

test('مسیر دستیار از ورود تا پاسخ ساخت‌یافته (با Gemini ساختگی) کامل کار می‌کند', async () => {
  const modelJson = { status: 'ready', questions: [], text: 'پیش‌نویس آزمایشی [جای خالی: نام موکل]', notes: ['بررسی شود'] };
  await withFetch(async (url, init) => {
    assert.ok(url.includes('generativelanguage.googleapis.com'));
    assert.ok(!url.includes(KEY));
    const sent = JSON.parse(init.body);
    if (sent.tools?.some((tool) => tool.googleSearch)) {
      return jsonRes(200, { candidates: [{ content: { parts: [{ text: 'جست‌وجوی وب انجام شد.' }] }, groundingMetadata: { groundingChunks: [] } }] });
    }
    assert.equal(sent.generationConfig.responseMimeType, 'application/json');
    return jsonRes(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(modelJson) }] } }] });
  }, async () => {
    const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-2.5-flash-lite' };
    const res = await worker.fetch(req('/api/ai/assistant', { body: { mode: 'draft', docType: 'petition', message: 'موضوع: مطالبه خسارت', history: [] }, cookie: 'tok' }), env);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.status, 'ready');
    assert.match(data.text, /جای خالی/);
    assert.equal(data.disclaimer, LEGAL_DISCLAIMER);
    assert.ok(!JSON.stringify(data).includes(KEY));
  });
});

test('میز محاکمه هوشمند: حالت مستقل، پرامپت چندمنظری و بازبینی یکپارچه', async () => {
  const modelJson = {
    status: 'ready', questions: [],
    text: 'واقعیت‌های مستند باید از ادعاهای طرفین تفکیک شوند. قوی‌ترین دفاع طرف مقابل، پاسخ موکل و ارزیابی بی‌طرفانه قاضی در این گزارش بررسی می‌شود.',
    notes: [],
  };
  const systems = [];
  await withFetch(async (url, init) => {
    systems.push(JSON.parse(init.body).systemInstruction.parts[0].text);
    return jsonRes(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(modelJson) }] } }] });
  }, async (calls) => {
    const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-2.5-flash-lite' };
    const res = await worker.fetch(req('/api/ai/assistant', {
      body: { mode: 'litigation', docType: 'retrial', message: 'این پرونده را از دیدگاه طرف مقابل، وکیل موکل و قاضی بررسی کن.', history: [] },
      cookie: 'tok',
    }), env);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    const roleSystems = systems.filter((system) => system.includes('میز محاکمه هوشمند'));
    assert.equal(roleSystems.length, 1);
    assert.ok(roleSystems.every((system) => system.includes('میز محاکمه هوشمند')));
    assert.ok(roleSystems.some((system) => system.includes('قوی‌ترین دفاع‌ها، ایرادهای شکلی و ماهوی')));
    assert.ok(roleSystems.some((system) => system.includes('نقش تو وکیل موکل/کاربر است')));
    assert.ok(roleSystems.some((system) => system.includes('قاضی بی‌طرف و ارزیاب')));
    assert.ok(roleSystems.every((system) => system.includes('ماده ۴۲۶')));
    assert.ok(roleSystems.every((system) => system.includes('تأییدنشده')));
    assert.match(data.text, /واقعیت‌های مستند/);
    assert.equal(data.notes, undefined, 'operational notes are private to the admin audit panel');
  });
});

test('تحقیق و راستی‌آزمایی حقوقی: حالت مستقل و دستور کنترل انطباق استناد', async () => {
  const modelJson = {
    status: 'ready', questions: [],
    text: 'نتیجه تحقیق: ماده قانونی باید هم از حیث متن معتبر و هم از حیث ارتباط با گزاره مورد استناد بررسی شود.',
    notes: ['منبع رسمی برای تطبیق نهایی لازم است.'],
  };
  let system = '';
  await withFetch(async (url, init) => {
    system = JSON.parse(init.body).systemInstruction.parts[0].text;
    return jsonRes(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(modelJson) }] } }] });
  }, async () => {
    const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-2.5-flash-lite' };
    const res = await worker.fetch(req('/api/ai/assistant', {
      body: { mode: 'research', docType: 'other', message: 'مبنای قانونی این ادعا را بررسی کن.', history: [] },
      cookie: 'tok',
    }), env);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.match(system, /پژوهشگر حقوقی/);
    assert.match(system, /میزان انطباق/);
    assert.match(system, /ادعای جست‌وجوی برخط/);
    assert.match(data.text, /نتیجه تحقیق/);
  });
});

test('نقش‌های دادگاه فقط سه نقش معتبر دارند و مرحلهٔ ناشناخته رد می‌شود', async () => {
  await withFetch(async () => { throw new Error('نباید فراخوانی شود'); }, async () => {
    const env = { DB: fakeDb({ loggedIn: true, caseRow: SAMPLE_ROW }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
    const opposing = await worker.fetch(req('/api/ai/moot/turn', { body: { caseId: SAMPLE_CASE.id, role: 'opposing', history: [] }, cookie: 'tok' }), env);
    assert.equal(opposing.status, 422);
    const badStage = await worker.fetch(req('/api/ai/moot/turn', { body: { caseId: SAMPLE_CASE.id, role: 'judge', stage: 'hack', history: [] }, cookie: 'tok' }), env);
    assert.equal(badStage.status, 422);
  });
});

test('متن گفت‌وگو هر گوینده را با برچسب فارسی و بدون دستور نشان می‌دهد', () => {
  const text = transcriptText([
    { role: 'ai', speaker: 'judge', text: 'سؤال' },
    { role: 'user', speaker: 'plaintiff', text: 'پاسخ' },
  ]);
  assert.equal(text, '[قاضی]: سؤال\n[وکیل خواهان]: پاسخ');
  assert.equal(transcriptText([]), '(هنوز گفت‌وگویی انجام نشده است.)');
  assert.equal(SPEAKERS.defendant, 'وکیل خوانده');
});

test('صدای بازیگران فقط از فهرست مجاز انتخاب می‌شود', () => {
  assert.ok(VOICES.includes('Kore'));
  assert.ok(!VOICES.includes('<script>'));
});

test('سابقهٔ گفت‌وگوی جلسهٔ کامل (تا ۴۰ مورد) پذیرفته می‌شود', () => {
  const full = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'user' : 'ai', speaker: 'judge', text: `جمله ${i}` }));
  assert.equal(cleanHistory(full).length, 30);
});

test('حالت مشاورهٔ حقوقی بدون نوع سند پاسخ می‌دهد و دستور مشاوره به مدل می‌رسد', async () => {
  const modelJson = { status: 'ready', questions: [], text: 'مهلت تجدیدنظرخواهی معمولاً بیست روز است.', notes: [] };
  let system = '';
  await withFetch(async (url, init) => {
    system = JSON.parse(init.body).systemInstruction.parts[0].text;
    return jsonRes(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(modelJson) }] } }] });
  }, async () => {
    const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-2.5-flash-lite' };
    const res = await worker.fetch(req('/api/ai/assistant', { body: { mode: 'consult', message: 'مهلت تجدیدنظرخواهی چقدر است؟', history: [] }, cookie: 'tok' }), env);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.status, 'ready');
    assert.match(data.text, /مهلت/);
    assert.ok(system.includes('پاسخ مشاوره‌ای'));
    assert.ok(!system.includes('تهیه کن'));
  });
});

test('مشاوره درباره تصادف پنهان خودرو، مواد مدنی مرتبط را فراهم و استناد و مهلت ساختگی را حذف می‌کند', async () => {
  const modelJson = {
    status: 'ready', questions: [],
    text: 'طبق ماده ۱۷۹ خریدار ظرف ۳۰ روز باید اقدام کند. ماده ۴۲۲ حق فسخ یا ارش را مقرر کرده است.',
    notes: [],
  };
  let system = '';
  await withFetch(async (url, init) => {
    system = JSON.parse(init.body).systemInstruction.parts[0].text;
    return jsonRes(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(modelJson) }] } }] });
  }, async () => {
    const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-2.5-flash-lite' };
    const res = await worker.fetch(req('/api/ai/assistant', {
      body: { mode: 'consult', message: 'بعد از خرید خودرو متوجه تصادف پنهان پیش از فروش شده‌ام؛ چه کنم؟', history: [] },
      cookie: 'tok',
    }), env);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.match(system, /ماده ۴۲۲/);
    assert.match(system, /ماده ۴۳۵/);
    assert.match(data.text, /(?:مستند قانونی این (?:گزاره|ارجاع)|مدت و مبدأ مهلت قانونی) در منابع تأییدشده این درخواست احراز نشد/);
    assert.match(data.text, /مدت و مبدأ مهلت قانونی در منابع تأییدشده این درخواست احراز نشد/);
    assert.match(data.text, /ماده ۴۲۲ حق فسخ یا ارش/);
    assert.equal(data.notes, undefined, 'guard diagnostics are not appended below the answer');
  });
});

test('تاریخچهٔ دستیار: پیام بلند کوتاه و پیام خالی حذف می‌شود، نه اینکه درخواست رد شود', async () => {
  const { lenientHistory } = await import('../worker/src/ai/routes.js');
  const out = lenientHistory([
    { role: 'user', text: 'سلام' },
    { role: 'ai', text: 'پ'.repeat(5000) },
    { role: 'ai', text: '   ' },
    { role: 'x', text: 'نامعتبر' },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[1].text.length, 4000);
  assert.equal(lenientHistory(undefined).length, 0);
  assert.equal(lenientHistory('bad'), null);
});


test('Groq بازبین مستقل فقط با Secret فعال می‌شود و کلید را افشا نمی‌کند', () => {
  assert.equal(groqConfigured({}), false);
  assert.equal(groqConfigured({ GROQ_API_KEY: 'short' }), false);
  assert.equal(groqConfigured({ GROQ_API_KEY: 'groq-test-key-0123456789' }), true);
  assert.match(GROQ_API, /api\.groq\.com/);
  assert.equal(GROQ_REVIEW_MODEL, 'openai/gpt-oss-120b');
  assert.match(groqReviewNotes({ status: 'quota_exceeded' })[0], /سهمیه رایگان/);
  assert.match(groqReviewNotes({ status: 'not_configured' })[0], /فعال نشده است/);
  assert.ok(!groqReviewNotes({ status: 'not_configured' })[0].includes('GROQ_API_KEY'));
});

test('بازبین میز محاکمه نقش‌های طرف مقابل، وکیل موکل و قاضی را جداگانه بررسی می‌کند', async () => {
  const groqKey = 'groq-test-key-0123456789';
  const reviewJson = {
    risk: 'medium',
    summary: 'دو ایراد مهم و یک خلأ اثباتی باقی است.',
    issues: [
      { severity: 'high', category: 'وکیل طرف مقابل', observation: 'دلیل کافی برای اثبات انجام تعهد ارائه نشده است.', recommendation: 'مدارک انجام تعهد و مکاتبات را ضمیمه کنید.' },
      { severity: 'medium', category: 'وکیل موکل', observation: 'پاسخ به ایراد طرف مقابل باید به سند مشخص متصل شود.', recommendation: 'پاسخ را با ارجاع به مستند موجود تکمیل کنید.' },
      { severity: 'high', category: 'قاضی بی‌طرف', observation: 'زمان دقیق ابلاغ و آغاز مهلت روشن نیست.', recommendation: 'گواهی ابلاغ و تاریخ اطلاع را احراز کنید.' },
    ],
    citations: [],
  };
  let requestUrl = '';
  let requestPayload = null;
  await withFetch(async (url, init) => {
    requestUrl = url;
    requestPayload = JSON.parse(init.body);
    return jsonRes(200, { choices: [{ message: { content: JSON.stringify(reviewJson) } }] });
  }, async () => {
    const result = await reviewLegalDraft({ GROQ_API_KEY: groqKey }, {
      mode: 'litigation', docType: 'retrial',
      question: 'اعتراض به رأی قطعی را بررسی کن.',
      draft: 'متن پیش‌نویس برای بررسی مستقل.',
    });
    assert.equal(result.status, 'reviewed');
    assert.deepEqual(result.review.issues.map((item) => item.category), ['وکیل طرف مقابل', 'وکیل موکل', 'قاضی بی‌طرف']);
  });
  assert.equal(requestUrl, GROQ_API);
  const reviewerInstructions = (requestPayload?.messages || []).map((message) => message.content).join('\n');
  assert.match(reviewerInstructions, /وکیل طرف مقابل/);
  assert.match(reviewerInstructions, /وکیل موکل/);
  assert.match(reviewerInstructions, /قاضی بی‌طرف/);
  assert.match(reviewerInstructions, /راستی‌آزمایی استنادات/);
  assert.match(reviewerInstructions, /کنترل خواسته‌ها/);
  assert.match(reviewerInstructions, /نقل‌قول ترکیبی/);
  assert.match(reviewerInstructions, /نبودن ماده، قانون یا رأی در داده‌های بازیابی‌شده هرگز دلیل بی‌اعتباری/u);
  assert.match(reviewerInstructions, /مطلقاً از بانک داخلی، بانک قوانین سایت/u);
  assert.match(reviewerInstructions, /فقط فارسی رسمی و روان/u);
});


test('بازبین مستقل متن کامل رأی تأییدشده و متن مستقیم منبع رسمی را دریافت می‌کند', async () => {
  const groqKey = 'groq-test-key-0123456789';
  const reviewJson = { risk: 'low', summary: 'منبع از حیث هویت و متن در زمینه موجود است؛ انطباق باید سنجیده شود.', issues: [], citations: [] };
  await withFetch(async (url, init) => {
    assert.equal(url, GROQ_API);
    const sent = JSON.parse(init.body);
    const context = sent.messages[1].content;
    assert.match(context, /رأی وحدت رویه هیأت عمومی دیوان عالی کشور/);
    assert.match(context, /شماره سند: ۸۵۸/);
    assert.match(context, /متن کامل رأی نمونه/);
    assert.match(context, /official_domain_page_text_retrieved/);
    assert.match(context, /ماده ۵۶ در متن صفحه رسمی/);
    return jsonRes(200, { choices: [{ message: { content: JSON.stringify(reviewJson) } }] });
  }, async () => {
    const result = await reviewLegalDraft({ GROQ_API_KEY: groqKey }, {
      mode: 'consult',
      docType: null,
      question: 'رأی وحدت رویه مرتبط با توقیف مال چیست؟',
      draft: 'پیش‌نویس پاسخ با استناد به رأی وحدت رویه شماره ۸۵۸.',
      legalArticles: [{
        lawTitle: 'رأی وحدت رویه هیأت عمومی دیوان عالی کشور',
        lawType: 'supreme_court_unified_precedent',
        documentNumber: '۸۵۸',
        documentDate: '۱۴۰۳/۰۸/۱۵',
        issuingAuthority: 'هیأت عمومی دیوان عالی کشور',
        body: 'متن کامل رأی نمونه',
        sourceName: 'منبع رسمی',
        officialSourceUrl: 'https://example.gov.ir/judgment/858',
      }],
      webSources: [{
        title: 'صفحه رسمی قانون',
        uri: 'https://qavanin.ir/law/56',
        domain: 'qavanin.ir',
        pageTextStatus: 'official_domain_page_text_retrieved',
        pageText: 'ماده ۵۶ در متن صفحه رسمی',
      }],
    });
    assert.equal(result.status, 'reviewed');
    assert.equal(result.bankArticlesCount, 1);
    assert.equal(result.webSourcesCount, 1);
  });
});

test('Groq پیش‌نویس را مستقل بررسی می‌کند و خروجی را فقط به‌صورت هشدار نمایش می‌دهد', async () => {
  const groqKey = 'groq-test-key-0123456789';
  const geminiJson = { status: 'ready', questions: [], text: 'پیش‌نویس لایحه با استناد به ماده ۱۲۳', notes: [] };
  const reviewJson = { risk: 'high', summary: 'صلاحیت مرجع باید بررسی شود.', issues: [{ severity: 'high', category: 'صلاحیت', observation: 'مرجع صالح در متن روشن نیست.', recommendation: 'مرجع رسیدگی و مبنای صلاحیت را مشخص کنید.' }], citations: [{ citation: 'ماده ۱۲۳', concern: 'وضعیت اعتبار و انطباق آن با موضوع باید از منبع رسمی بررسی شود.' }] };
  await withFetch(async (url, init) => {
    if (url.includes('generativelanguage.googleapis.com')) {
      return jsonRes(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(geminiJson) }] } }] });
    }
    assert.equal(url, GROQ_API);
    assert.equal(init.headers.authorization, `Bearer ${groqKey}`);
    const sent = JSON.parse(init.body);
    assert.equal(sent.model, GROQ_REVIEW_MODEL);
    assert.equal(sent.response_format.type, 'json_object');
    assert.ok(sent.messages[1].content.includes(geminiJson.text));
    return jsonRes(200, { choices: [{ message: { content: JSON.stringify(reviewJson) } }] });
  }, async (calls) => {
    const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GROQ_API_KEY: groqKey };
    const res = await worker.fetch(req('/api/ai/assistant', { body: { mode: 'draft', docType: 'defense', message: 'برای خوانده لایحه دفاعیه تنظیم کن.', history: [] }, cookie: 'tok' }), env);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.outputs, undefined, 'reviewer output must not be returned as a second assistant answer');
    assert.equal(data.notes, undefined, 'review notes are visible only to administrators');
    assert.equal(data.reviewReport, undefined, 'reviewer output is not exposed to the user');
    assert.equal(data.reviewStatus, undefined, 'review status is available only in the admin audit panel');
    assert.equal(data.reviewDetails, undefined, 'private reviewer diagnostics must not be returned to the user');
    assert.equal(calls.length, 2);
    assert.ok(!JSON.stringify(data).includes(groqKey));
  });
});

test('بدون Secret کلید Groq، بازبینی مستقل فعال نمی‌شود', async () => {
  const result = await reviewLegalDraft({}, { mode: 'draft', docType: 'petition', question: 'سؤال', draft: 'پیش‌نویس' });
  assert.equal(result.status, 'not_configured');
  assert.match(groqReviewNotes({ status: 'not_configured' })[0], /فعال نشده است/);
});

test('تشخیص Groq: وضعیت کلید بدون افشا و بررسی رایگان فهرست مدل‌ها', async () => {
  const { groqKeyState, probeGroq, groqProbeHint } = await import('../worker/src/ai/groq.js');
  assert.equal(groqKeyState({}), 'missing');
  assert.equal(groqKeyState({ GROQ_API_KEY: 'gsk_short' }), 'too_short');
  assert.match(groqProbeHint(await probeGroq({})), /در زمان اجرا/);
  assert.match(groqReviewNotes({ status: 'not_configured', keyState: 'missing' })[0], /در زمان اجرا/);
  const key = 'gsk_test_key_0123456789abcdef';
  await withFetch(async (url, init) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/models');
    assert.equal(init.headers.authorization, `Bearer ${key}`);
    return jsonRes(200, { data: [{ id: 'openai/gpt-oss-120b' }] });
  }, async () => {
    const r = await probeGroq({ GROQ_API_KEY: key });
    assert.equal(r.ok, true);
    assert.deepEqual(r.models.map((m) => m.available), [true, false]);
    assert.ok(!JSON.stringify(r).includes(key));
  });
});

test('تایپ صوتی: صدا با زبان انتخاب‌شده به Gemini می‌رود و متن برمی‌گردد؛ کلید افشا نمی‌شود', async () => {
  const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-2.5-flash-lite' };
  await withFetch(async () => jsonRes(200, { output_text: 'hello world' }), async (calls) => {
    const res = await worker.fetch(req('/api/ai/transcribe', { body: { mimeType: 'audio/mp4', data: 'AAAA', language: 'en' }, cookie: 'tok' }), env);
    const text = await res.text();
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(text).text, 'hello world');
    assert.ok(!text.includes(KEY));
    assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    const sent = JSON.parse(calls[0].init.body);
    assert.equal(sent.model, 'gemini-3.5-transcribe');
    assert.deepEqual(sent.input, [{ type: 'audio', data: 'AAAA', mime_type: 'audio/mp4' }]);
    assert.deepEqual(sent.generation_config, { transcription_config: { language_codes: ['en-US'] } });
    const fa = await worker.fetch(req('/api/ai/transcribe', { body: { mimeType: 'audio/webm', data: 'AAAA', language: 'xx' }, cookie: 'tok' }), env);
    assert.equal(fa.status, 200);
    assert.deepEqual(JSON.parse(calls[1].init.body).generation_config, { transcription_config: { language_codes: ['fa-IR'] } });
  });
});

test('خطای پیش‌بینی‌نشده در مسیر هوش مصنوعی (مثل خطای D1) پاسخ JSON با کد AI_UNAVAILABLE می‌دهد، نه استثنای خام', async () => {
  const brokenDb = { prepare() { throw new Error('D1_ERROR secret-detail'); } };
  const res = await worker.fetch(req('/api/ai/transcribe', { body: { mimeType: 'audio/mp4', data: 'AAAA' }, cookie: 'tok' }), { DB: brokenDb, GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' });
  const text = await res.text();
  assert.equal(res.status, 503);
  assert.equal(JSON.parse(text).error, 'AI_UNAVAILABLE');
  assert.ok(!text.includes('secret-detail'));
  assert.equal(JSON.parse(text).stage, 'router');
});

test('تایپ صوتی: خطای موقت Gemini یک بار تکرار می‌شود ولی سهمیه تکرار نمی‌شود', async () => {
  const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-2.5-flash-lite' };
  const ok = jsonRes(200, { output_text: 'سلام' });
  let n = 0;
  await withFetch(async () => (++n === 1 ? jsonRes(503, { error: { status: 'UNAVAILABLE' } }) : ok.clone()), async (calls) => {
    const res = await worker.fetch(req('/api/ai/transcribe', { body: { mimeType: 'audio/mp4', data: 'AAAA' }, cookie: 'tok' }), env);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).text, 'سلام');
    assert.equal(calls.length, 2);
  });
  await withFetch(async () => jsonRes(429, { error: { status: 'RESOURCE_EXHAUSTED' } }), async (calls) => {
    const res = await worker.fetch(req('/api/ai/transcribe', { body: { mimeType: 'audio/mp4', data: 'AAAA' }, cookie: 'tok' }), env);
    assert.equal(res.status, 429);
    assert.equal(calls.length, 1);
  });
});


test('مواد ۵۶ و ۵۷ قانون اجرای احکام مدنی در انتقال مال توقیف‌شده جدا و بدون تلفیق تحلیل می‌شوند', () => {
  const prompt = assistantSystemPrompt({
    mode: 'consult',
    legalContext: 'قانون اجرای احکام مدنی؛ توقیف مال و انتقال ملک توقیف‌شده',
  });
  assert.match(prompt, /ماده ۵۶ نقل‌وانتقال/);
  assert.match(prompt, /ماده ۵۷ قرارداد یا تعهد/);
  assert.match(prompt, /استثنای رضایت کتبی ماده ۵۷ را به متن ماده ۵۶ اضافه یا با آن ادغام نکن/);
  assert.match(prompt, /توقیف را با مالکیت شخص ثالث یا مستحق‌للغیر درآمدن مبیع یکی ندان/);
  assert.match(prompt, /نقل‌قول ترکیبی نکن/);
});


test('تحلیل چندمنظری litigation سابقه پرونده را در یک درخواست ساخت‌یافته حفظ می‌کند', async () => {
  const modelJson = {
    status: 'ready',
    questions: [],
    text: 'واقعیت‌های مستند، دفاع طرف مقابل، پاسخ موکل و ارزیابی بی‌طرفانه قاضی باید جداگانه سنجیده شوند.',
    notes: [],
  };
  const assistantRequests = [];
  await withFetch(async (url, init) => {
    const sent = JSON.parse(init.body);
    const system = sent.systemInstruction?.parts?.[0]?.text || '';
    if (system.includes('میز محاکمه هوشمند')) assistantRequests.push({ system, contents: sent.contents || [] });
    return jsonRes(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(modelJson) }] } }] });
  }, async () => {
    const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-2.5-flash-lite' };
    const res = await worker.fetch(req('/api/ai/assistant', {
      body: {
        mode: 'litigation',
        docType: 'retrial',
        message: 'پرونده انتقال مال توقیف‌شده را از سه موضع بررسی کن.',
        history: [{ role: 'user', text: 'در گفت‌وگوی قبلی احراز شد که فروشنده در قرارداد آزادی ملک را تضمین کرده است.' }],
      },
      cookie: 'tok',
    }), env);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(assistantRequests.length, 1);
    assert.match(assistantRequests[0].system, /قوی‌ترین دفاع‌ها، ایرادهای شکلی و ماهوی/u);
    assert.match(assistantRequests[0].system, /نقش تو وکیل موکل\/کاربر است/u);
    assert.match(assistantRequests[0].system, /قاضی بی‌طرف و ارزیاب/u);
    assert.match(JSON.stringify(assistantRequests[0].contents), /فروشنده در قرارداد آزادی ملک را تضمین کرده است/u);
    assert.match(data.text, /واقعیت‌های مستند/);
  });
});

test('آزمون ثابت چک تضمینی: بازبین باید دعوای ماهوی، مرجع توقف و دو بدیل ماده ۲۳ را درست تشخیص دهد', () => {
  const scenario = 'فروشنده دستگاه صنعتی، چک را بابت تضمین نصب و راه‌اندازی در قرارداد جداگانه گرفته؛ شرط در متن چک درج نشده، نصب ناقص است و اجرائیه مستقیم ماده ۲۳ صادر شده است.';
  assert.ok(scenario.includes('قرارداد جداگانه'));
  assert.match(REVIEW_SYSTEM, /دعوای مستقل.*ابطال اجرائیه.*معرفی نکن/);
  assert.match(REVIEW_SYSTEM, /مرجع قضایی رسیدگی‌کننده به دعوای ماهوی یا شکایت کیفری/);
  assert.match(REVIEW_SYSTEM, /ظن قوی به صحت ادعا یا احتمال ورود ضرر جبران‌ناپذیر/);
  assert.match(REVIEW_SYSTEM, /ماده ۱۱ قانون اجرای احکام مدنی/);
  assert.match(REVIEW_SYSTEM, /ماده ۱۲۵۷ قانون مدنی/);
  assert.match(REVIEW_SYSTEM, /دارنده با حسن نیت/);
});

test('بازیابی آرای وحدت رویه و نظریات مشورتی فقط متن کامل اسناد تأییدشده را برمی‌گرداند', async () => {
  let captured = null;
  const db = {
    prepare(sql) {
      return { bind(...bindings) {
        return { all: async () => {
          captured = { sql, bindings };
          return { results: [{
            lawTitle: 'رأی وحدت رویه هیأت عمومی دیوان عالی کشور',
            lawType: 'supreme_court_unified_precedent',
            documentNumber: '۸۵۸',
            documentDate: '۱۴۰۳/۰۸/۱۵',
            issuingAuthority: 'هیأت عمومی دیوان عالی کشور',
            subject: 'موضوع نمونه',
            body: 'متن کامل رأی وحدت رویه',
          }] };
        } };
      } };
    },
  };
  const found = await findVerifiedJudicialAuthorities(db, 'رأی وحدت رویه شماره ۸۵۸ درباره توقیف مال');
  assert.equal(found[0].documentNumber, '۸۵۸');
  assert.equal(found[0].lawType, 'supreme_court_unified_precedent');
  assert.ok(captured.sql.includes("l.status='verified' AND a.status='verified'"));
  assert.ok(captured.sql.includes('l.law_type IN'));
  assert.ok(captured.sql.includes('l.document_number IN'));
});

test('پرس‌وجوی حقوقی امن، آرای وحدت رویه و نظریات مشورتی را هم جست‌وجو می‌کند', () => {
  const query = buildSafeLegalSearchQuery('در انتقال مال توقیف‌شده، ماده ۵۶ قانون اجرای احکام مدنی و رأی وحدت رویه و نظریه مشورتی مرتبط چیست؟');
  assert.match(query, /آرای وحدت رویه دیوان عالی کشور/);
  assert.match(query, /نظریات مشورتی اداره کل حقوقی قوه قضاییه/);
  assert.match(query, /قانون اجرای احکام مدنی ماده 56/);
  assert.doesNotMatch(query, /نام شخص|شماره پرونده|خواهان واقعی/);
});

test('متن مستقیم فقط از دامنه رسمی مجاز دریافت می‌شود و تغییرمسیر دنبال نمی‌شود', async () => {
  await withFetch(async (url) => {
    assert.equal(url, 'https://qavanin.ir/law/1');
    return new Response('<html><body><h1>قانون اجرای احکام مدنی</h1><p>' + 'متن رسمی قانون '.repeat(30) + 'ماده ۵۶ نقل و انتقال مال توقیف‌شده را باطل می‌داند.</p></body></html>', {
      status: 200, headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }, async (calls) => {
    const result = await retrieveOfficialPageText([
      { title: 'قانون اجرای احکام مدنی', uri: 'https://qavanin.ir/law/1', domain: 'qavanin.ir' },
      { title: 'منبع غیررسمی', uri: 'https://example.com/law', domain: 'example.com' },
    ]);
    assert.equal(result[0].pageTextStatus, 'official_domain_page_text_retrieved');
    assert.match(result[0].pageText, /ماده ۵۶/);
    assert.equal(result[1].pageTextStatus, 'not_primary_source_domain');
    assert.equal(calls.length, 1);
  });
});


test('وضعیت دستیار با Secret مدل GPT فعال می‌شود و کلید را افشا نمی‌کند', async () => {
  const key = 'sk-test-openai-key-0123456789abcdef';
  const res = await worker.fetch(req('/api/ai/status', { method: 'GET' }), { OPENAI_API_KEY: key });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.configured, true);
  assert.equal(body.providers.openai, true);
  assert.equal(body.providers.gemini, false);
  assert.equal(JSON.stringify(body).includes(key), false);
});
