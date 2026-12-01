import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';
import {
  guardUnverifiedLegalClaims,
  removeDraftMetaLanguage,
  DRAFT_META_PHRASES,
  APPEAL_ARTICLES,
  APPEAL_TOPIC,
} from '../worker/src/ai/routes.js';
import { assistantSystemPrompt } from '../worker/src/ai/prompts.js';

// رکورد واقعی بانک برای ماده ۳۴۸ (عنوان ثبت‌شده در D1 تولید، ۲ دسامبر ۲۰۲۶).
const BANK_RECORD_348 = {
  lawTitle: 'قانون آیین دادرسی دادگاه های عمومی و انقلاب (در امور مدنی) مصوب ۱۳۷۹',
  articleNumber: '348',
  body: 'جهات درخواست تجدیدنظر به قرار زیر است.',
  sourceName: 'قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی',
};

// جملهٔ مدل پیش از گارد، بازسازی‌شده از اسکرین‌شات پیش‌نویس لایحه رد تجدیدنظرخواهی.
const MODEL_SENTENCE = 'این درخواست منطبق بر موازین قانونی و مستند قانونی این ارجاع ماده ۳۴۸ قانون آیین دادرسی مدنی می‌باشد.';

const assertNoMetaLanguage = (text) => {
  for (const phrase of DRAFT_META_PHRASES) assert.doesNotMatch(text, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'u'), `عبارت متا «${phrase}» نباید در پیش‌نویس بماند`);
};

test('رگرسیون جمله اسکرین‌شات: ماده ۳۴۸ با عنوان واقعی بانک (دارای پرانتز) تأیید می‌شود', () => {
  const result = guardUnverifiedLegalClaims(MODEL_SENTENCE, [BANK_RECORD_348]);
  assert.equal(result.flagged, false);
  assert.equal(result.text, MODEL_SENTENCE);
});

test('پیش‌نویس با بازیابی خالی: به‌جای جمله متا، جای خالی صریح با نام قانون می‌آید', () => {
  const result = guardUnverifiedLegalClaims(MODEL_SENTENCE, [], '', { forDraft: true });
  assert.equal(result.flagged, true);
  assert.equal(result.text, 'این درخواست منطبق بر موازین قانونی و مستند قانونی این ارجاع [جای خالی: شماره ماده — قانون آیین دادرسی مدنی] می‌باشد.');
  assertNoMetaLanguage(result.text);
});

test('پیش‌نویس با مواد تجدیدنظر: استناد ماده ۳۴۸ و ۳۵۸ حفظ می‌شود', () => {
  const draft = 'جهات تجدیدنظرخواهی در ماده ۳۴۸ قانون آیین دادرسی مدنی احصا شده است. مطابق ماده ۳۵۸ قانون آیین دادرسی مدنی، دادگاه در صورت موجه ندانستن ادعا درخواست را رد و رأی را تأیید می‌کند.';
  const result = guardUnverifiedLegalClaims(draft, [...APPEAL_ARTICLES], '', { forDraft: true });
  assert.equal(result.flagged, false);
  assert.equal(result.text, draft);
});

test('پیش‌نویس: بازه مواد با همه مواد در زمینه حفظ، و بازه ناقص جای خالی می‌شود', () => {
  // بازه فقط وقتی حفظ می‌شود که همه مواد آن در زمینه باشند (قاعده موجود گارد)؛
  // مواد ۳۴۸ تا ۳۵۸ یازده ماده‌اند و فقط ۳۴۸ و ۳۵۸ در زمینه‌اند، پس جای خالی می‌شوند.
  const pair = [
    { lawTitle: 'قانون آیین دادرسی مدنی', articleNumber: '۳۴۸', body: 'جهات درخواست تجدیدنظر.' },
    { lawTitle: 'قانون آیین دادرسی مدنی', articleNumber: '۳۴۹', body: 'ماده بعدی.' },
  ];
  const kept = guardUnverifiedLegalClaims('مواد ۳۴۸ تا ۳۴۹ قانون آیین دادرسی مدنی قابل اعمال است.', pair, '', { forDraft: true });
  assert.equal(kept.flagged, false);
  assert.match(kept.text, /مواد ۳۴۸ تا ۳۴۹ قانون آیین دادرسی مدنی/);
  const blanked = guardUnverifiedLegalClaims('مواد ۳۴۸ تا ۳۵۸ قانون آیین دادرسی مدنی قابل اعمال است.', [...APPEAL_ARTICLES], '', { forDraft: true });
  assert.equal(blanked.flagged, true);
  assert.doesNotMatch(blanked.text, /مواد ۳۴۸ تا ۳۵۸/);
  assert.match(blanked.text, /\[جای خالی: شماره ماده — قانون آیین دادرسی مدنی\]/);
  assertNoMetaLanguage(blanked.text);
});

test('پیش‌نویس: زبان متایی که خود مدل نوشته باشد هم حذف می‌شود', () => {
  const draft = 'این لایحه با هوش مصنوعی نوشته شده و مستند آن در منابع تأییدشده احراز نشد. خواهان تقاضای رد تجدیدنظرخواهی را دارد.';
  const result = guardUnverifiedLegalClaims(draft, [...APPEAL_ARTICLES], '', { forDraft: true });
  assertNoMetaLanguage(result.text);
  assert.match(result.text, /خواهان تقاضای رد تجدیدنظرخواهی را دارد/);
  assert.match(result.text, /\[جای خالی: مستند قانونی\]/);
});

test('پیش‌نویس: مهلت بی‌منبع جای خالی می‌شود، نه جمله متا', () => {
  const draft = 'تجدیدنظرخواه باید ظرف ۳۰ روز از تاریخ ابلاغ اعتراض کند.';
  const result = guardUnverifiedLegalClaims(draft, [...APPEAL_ARTICLES], '', { forDraft: true });
  assert.equal(result.flagged, true);
  assert.match(result.text, /\[جای خالی: مدت و مبدأ مهلت قانونی\]/);
  assertNoMetaLanguage(result.text);
});

test('حالت عادی (مشاوره) بدون تغییر مانده است: جمله متا هنوز همان است', () => {
  const result = guardUnverifiedLegalClaims(MODEL_SENTENCE, []);
  assert.equal(result.flagged, true);
  assert.match(result.text, /مستند قانونی این ارجاع در منابع تأییدشده این درخواست احراز نشد/);
});

test('مواد تجدیدنظر: موضوع شناسایی و هر شش ماده با عنوان درست در فهرست‌اند، بدون ماده منسوخ ۳۲۶', () => {
  assert.equal(APPEAL_TOPIC.test('لایحه رد تجدیدنظرخواهی'), true);
  assert.equal(APPEAL_TOPIC.test('تجدید نظر در رأی بدوی'), true);
  assert.equal(APPEAL_TOPIC.test('مطالبه وجه چک'), false);
  const numbers = APPEAL_ARTICLES.map((item) => item.articleNumber);
  assert.deepEqual([...numbers].sort(), ['۳۰۶', '۳۳۶', '۳۴۰', '۳۴۸', '۳۵۸', '۳۶۵']);
  assert.ok(APPEAL_ARTICLES.every((item) => item.lawTitle === 'قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی'));
  assert.ok(!numbers.includes('۳۲۶'));
});

test('پرامپت پیش‌نویس: ممنوعیت صریح عبارت‌های متا و قالب جای خالی شماره ماده', () => {
  const prompt = assistantSystemPrompt({ mode: 'draft', docType: 'appeal' });
  assert.ok(prompt.includes('[جای خالی: شماره ماده — قانون ...]'));
  assert.ok(prompt.includes('«ماده X قانون Y»'));
  assert.ok(prompt.includes('«منابع تأییدشده»'));
  assert.ok(prompt.includes('هرگز شماره ماده نساز'));
});

test('حذف مستقیم زبان متا: جمله سالم می‌ماند و جمله متا جای خالی می‌شود', () => {
  const text = removeDraftMetaLanguage('خواهان تقاضای رد تجدیدنظرخواهی را دارد. این متن در بانک قوانین بررسی شد.');
  assert.equal(text, 'خواهان تقاضای رد تجدیدنظرخواهی را دارد. [جای خالی: مستند قانونی]');
  assert.equal(removeDraftMetaLanguage(''), '');
});

// --- آزمون سرتاسری با مدل ساختگی: همان پیش‌نویس تجدیدنظرخواهی با واقعیت‌های پرونده ---

const KEY = 'AIzaSyTESTKEY-0123456789';
const BASE = 'https://mokhtari.ir';

function withFetch(impl, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => impl(String(url), init);
  return fn().finally(() => { globalThis.fetch = original; });
}

function jsonRes(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function fakeDb({ loggedIn = false } = {}) {
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => (sql.includes('FROM sessions') && loggedIn ? { id: 7, email: 'u@example.com', display_name: 'کاربر' } : null),
            all: async () => ({ results: loggedIn ? [{ role: 'user' }] : [] }),
            run: async () => ({ success: true, meta: { changes: args[1] ? 2 : 1 } }),
          };
        },
      };
    },
  };
}

function req(path, { body, cookie = null } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = `wefagh_session=${cookie}`;
  return new Request(BASE + path, { method: 'POST', headers, body: JSON.stringify(body) });
}

test('سرتاسر پیش‌نویس تجدیدنظرخواهی: شماره مواد هست و درست است، هیچ عبارت متا نیست', async () => {
  const modelDraft = [
    'ریاست محترم شعبه ۲۱ دادگاه عمومی حقوقی شیراز.',
    'تجدیدنظرخوانده تقاضای رد تجدیدنظرخواهی و تأیید رأی بدوی را دارد.',
    'مبلغ مورد حکم ۵۰۰/۳۷۱/۶۷۲/۴۷۱ ریال است و تصحیح آن به ۹٪ ارزش واقعی ملک مورد اختلاف است.',
    'جهات تجدیدنظرخواهی در ماده ۳۴۸ قانون آیین دادرسی مدنی احصا شده و هیچ‌یک در این پرونده محقق نشده است.',
    'مطابق ماده ۳۵۸ قانون آیین دادرسی مدنی، دادگاه تجدیدنظر در صورت موجه ندانستن ادعا درخواست را رد و رأی بدوی را تأیید می‌کند.',
    'مهلت تجدیدنظرخواهی نیز برابر ماده ۳۳۶ قانون آیین دادرسی مدنی بیست روز از تاریخ ابلاغ است.',
  ].join(' ');
  const modelJson = { status: 'ready', questions: [], text: modelDraft, notes: [] };
  const systems = [];
  await withFetch(async (url, init) => {
    const sent = JSON.parse(init.body);
    if (sent.tools?.some((tool) => tool.googleSearch)) {
      return jsonRes(200, { candidates: [{ content: { parts: [{ text: 'جست‌وجوی وب انجام شد.' }] }, groundingMetadata: { groundingChunks: [] } }] });
    }
    systems.push(sent.systemInstruction.parts[0].text);
    return jsonRes(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(modelJson) }] } }] });
  }, async () => {
    const env = { DB: fakeDb({ loggedIn: true }), GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-2.5-flash-lite' };
    const res = await worker.fetch(req('/api/ai/assistant', {
      body: {
        mode: 'draft', docType: 'appeal',
        message: 'لایحه رد تجدیدنظرخواهی تنظیم کن؛ شعبه ۲۱ دادگاه عمومی حقوقی شیراز؛ تصحیح مبلغ به ۹٪ ارزش واقعی ملک؛ مبلغ ۵۰۰/۳۷۱/۶۷۲/۴۷۱ ریال.',
        history: [],
      },
      cookie: 'tok',
    }), env);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    // شماره مواد هست و درست است (مواد تزریقی تجدیدنظر در زمینه مدل هم آمده‌اند).
    assert.match(data.text, /ماده ۳۴۸ قانون آیین دادرسی مدنی/);
    assert.match(data.text, /ماده ۳۵۸ قانون آیین دادرسی مدنی/);
    assert.match(data.text, /ماده ۳۳۶ قانون آیین دادرسی مدنی/);
    // واقعیت‌های پرونده سالم مانده‌اند.
    assert.match(data.text, /شعبه ۲۱ دادگاه عمومی حقوقی شیراز/);
    assert.match(data.text, /۵۰۰\/۳۷۱\/۶۷۲\/۴۷۱ ریال/);
    assert.match(data.text, /۹٪/);
    // هیچ عبارت متا در متن نهایی پیش‌نویس نیست و جمله‌ها سالم‌اند.
    assertNoMetaLanguage(data.text);
    assert.doesNotMatch(data.text, /\[جای خالی: شماره ماده/);
    const system = systems.join('\n');
    assert.match(system, /ماده ۳۴۸/);
    assert.match(system, /جهات درخواست تجدیدنظر/);
    assert.match(system, /«منابع تأییدشده»/);
  });
});
