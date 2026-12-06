// تست بهبودهای دستیار وکیل (بازبینی ۲۰۲۶-۱۲-۰۱): صوت خاموش، اطلاعیه، TTS، استریم و مسیر SSE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { AI_ERROR_TEXT, errorText, aiStatus } from '../site/js/ai-client.js';
import { ASSISTANT_NOTICE, ATTACH_PRIVACY_NOTE } from '../site/js/assistant.js';
import { modelIds, extractPartialJsonTextField } from '../worker/src/ai/gemini.js';
import { ASSISTANT_SCHEMA, ASSISTANT_STREAM_SCHEMA } from '../worker/src/ai/prompts.js';
import worker from '../worker/src/index.js';
import { createTestDb } from './helpers/d1-sqlite.js';
import { hashToken } from '../worker/src/auth/token.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(here, '..', rel), 'utf8');

// ---------- ۱. صوت خاموش ----------
test('کد صوت خاموش پیام فارسی واضح دارد و به متنی ارجاع می‌دهد', () => {
  const text = AI_ERROR_TEXT.AI_ZERO_COST_AUDIO_DISABLED;
  assert.ok(typeof text === 'string' && text.length > 10);
  assert.match(text, /صوتی/);
  assert.match(text, /متنی/);
  assert.equal(errorText('AI_ZERO_COST_AUDIO_DISABLED'), text);
});

test('aiStatus پرچم صوت سروری را از وضعیت سرور برمی‌گرداند', async (t) => {
  const original = globalThis.fetch;
  const mockStatus = (audioAvailable) => {
    globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, configured: true, audioAvailable }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = original; });
  mockStatus(false);
  assert.deepEqual(await aiStatus(), { configured: true, audioAvailable: false });
  mockStatus(true);
  assert.deepEqual(await aiStatus(), { configured: true, audioAvailable: true });
  // نبودن فیلد در پاسخ سرور قدیمی یعنی صوت خاموش؛ رابط نباید وعده بدهد.
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, configured: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  assert.deepEqual(await aiStatus(), { configured: true, audioAvailable: false });
});

test('منوی دستیار گفت‌وگوی صوتی پیوسته را وعده نمی‌دهد؛ صوت فقط دیکتهٔ تک‌پیامی در مرورگرهای پشتیبانی‌شده است', () => {
  const forms = read('site/js/assistant-forms.js');
  assert.equal(forms.includes('گفت‌وگوی متنی یا صوتی'), false);
  assert.equal(forms.includes('گفت‌وگوی صوتی در مرورگرهای پشتیبانی‌شده'), false);
  assert.match(forms, /گفت‌وگوی متنی؛ دیکتهٔ صوتی تک‌پیامی در مرورگرهای پشتیبانی‌شده/);
  const greeting = read('site/js/voice-greeting.js');
  assert.equal(greeting.includes('صوتی یا متنی'), false);
  const assistant = read('site/js/assistant.js');
  assert.match(assistant, /voiceEngine = pickVoiceEngine\(\{ serverAudio: audioAvailable === true, support: browserVoiceSupport \}\)/);
  assert.match(assistant, /dictationAvailable = method === 'smart' && voiceEngine !== 'none'/);
  assert.match(assistant, /assistantWorkspace\(guestMode \? null : params\.thread, guestMode, 'smart', initialMode, status\.audioAvailable\)/);
  // هیچ دکمه یا تابعی برای گفت‌وگوی پیوسته و پخش پاسخ نمانده است.
  assert.doesNotMatch(assistant, /voiceBtn|voiceEndBtn|playReplyBtn|voiceMode|speakReply|speakGreeting/);
});

// ---------- ۲. اطلاعیه حریم خصوصی ----------
test('اطلاعیه دستیار زنجیره واقعی را می‌گوید و نامی از GPT نمی‌برد', () => {
  for (const text of [ASSISTANT_NOTICE, ATTACH_PRIVACY_NOTE]) {
    assert.match(text, /جمینای/);
    assert.match(text, /گروک/);
    assert.match(text, /کلودفلر/);
    assert.equal(text.includes('جی‌پی‌تی'), false);
    assert.equal(text.includes('GPT'), false);
    assert.equal(text.includes('OpenAI'), false);
  }
  assert.match(ASSISTANT_NOTICE, /استخراج.*کلودفلر/);
  assert.match(ATTACH_PRIVACY_NOTE, /استخراج.*کلودفلر/);
});

// ---------- ۸. مدل TTS ----------
test('مقدار پیش‌فرض مدل TTS در کد با wrangler.toml یکی است', () => {
  const toml = read('worker/wrangler.toml');
  const match = toml.match(/^GEMINI_TTS_MODEL\s*=\s*"([^"]+)"/m);
  assert.ok(match, 'GEMINI_TTS_MODEL در wrangler.toml پیدا نشد');
  assert.equal(modelIds({}).tts, match[1]);
  assert.equal(modelIds({}).text, 'gemini-3.5-flash-lite');
});

// ---------- ۵. استریم ----------
test('اسکیمای استریم همان فیلدهای اسکیمای اصلی را دارد و text اول است', () => {
  assert.deepEqual(Object.keys(ASSISTANT_STREAM_SCHEMA.properties), ['text', 'status', 'questions', 'questionOptions', 'suggestedDocType', 'knownFields', 'notes']);
  assert.deepEqual([...Object.keys(ASSISTANT_STREAM_SCHEMA.properties)].sort(), [...Object.keys(ASSISTANT_SCHEMA.properties)].sort());
  assert.deepEqual([...ASSISTANT_STREAM_SCHEMA.required].sort(), [...ASSISTANT_SCHEMA.required].sort());
  assert.equal(ASSISTANT_STREAM_SCHEMA.required[0], 'text');
  assert.equal(ASSISTANT_STREAM_SCHEMA.type, 'OBJECT');
});

test('extractPartialJsonTextField: JSON کامل، ناقص، اسکیپ بریده و کلید غایب', () => {
  assert.deepEqual(extractPartialJsonTextField('{"text": "سلام", "status": "ready"}'), { text: 'سلام', complete: true });
  assert.deepEqual(extractPartialJsonTextField('{"text": "سلا'), { text: 'سلا', complete: false });
  // اسکیپ بریده در مرز تکه
  assert.deepEqual(extractPartialJsonTextField('{"text": "a\\'), { text: 'a', complete: false });
  assert.deepEqual(extractPartialJsonTextField('{"text": "a\\"b"}'), { text: 'a"b', complete: true });
  // اسکیپ یونیکد بریده و کامل
  assert.deepEqual(extractPartialJsonTextField('{"text": "a\\u06'), { text: 'a', complete: false });
  assert.deepEqual(extractPartialJsonTextField('{"text": "a\\u0633"}'), { text: 'aس', complete: true });
  // کلید text نیست
  assert.equal(extractPartialJsonTextField('{"status": "ready"}'), null);
  // text اول نیست
  assert.deepEqual(extractPartialJsonTextField('{"status": "ready", "text": "پاسخ"}'), { text: 'پاسخ', complete: true });
  assert.equal(extractPartialJsonTextField(''), null);
  assert.equal(extractPartialJsonTextField(null), null);
});

// ---------- مسیر SSE سرتاسری ----------
const KEY = '<redacted>';
const BASE = 'https://mokhtari.ir';

async function streamSetup() {
  const db = createTestDb();
  await db.prepare("UPDATE app_settings SET setting_value = 'true' WHERE setting_key = 'registration_required'").run();
  const u = db.raw.prepare("INSERT INTO users (email, password_hash, display_name, email_verified_at) VALUES ('a@example.com', 'h', 'کاربر', '2026-01-01T00:00:00Z') RETURNING id").get();
  db.raw.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(await hashToken('tok-0123456789-abcdefghij'), u.id, '2099-01-01T00:00:00.000Z');
  return { db, env: { DB: db, GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TEXT_MODEL: 'gemini-3.5-flash-lite' }, cookie: 'wefagh_session=tok-0123456789-abcdefghij' };
}

test('مسیر استریم: پاسخ فقط در رویداد done منتشر می‌شود و یک واحد سهمیه مصرف می‌کند', async (t) => {
  const { db, env, cookie } = await streamSetup();
  const original = globalThis.fetch;
  const sseChunk = (text) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`;
  globalThis.fetch = async (url) => {
    if (String(url).includes('streamGenerateContent')) {
      const body = sseChunk('{"text": "پاسخ ') + sseChunk('تدریجی", "status": "ready", "questions": [], "notes": []}');
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'جست‌وجوی منابع حقوقی انجام شد.' }] } }] }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = original; });
  const response = await worker.fetch(new Request(`${BASE}/api/ai/assistant/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ mode: 'consult', docType: 'petition', message: 'ماده ۱۰ قانون مدنی درباره قراردادها چه می‌گوید؟', history: [] }),
  }), env);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
  const text = await response.text();
  assert.doesNotMatch(text, /event: delta/);
  assert.match(text, /پاسخ تدریجی/);
  assert.match(text, /event: done/);
  const doneLine = text.split('\n').find((line) => line.startsWith('data: ') && line.includes('"text":"پاسخ تدریجی"'));
  assert.ok(doneLine, 'رویداد done باید بار کامل پاسخ را داشته باشد');
  const quota = db.raw.prepare('SELECT request_count FROM assistant_daily_quotas').get();
  assert.equal(quota?.request_count, 1);
});
