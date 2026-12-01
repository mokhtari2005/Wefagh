import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';
import {
  AiError,
  GEMINI_API,
  FREE_TIER_AUDIO_MODELS,
  freeTierAudioConfigured,
  transcribeAudio,
  extractInteractionText,
  modelIds,
} from '../worker/src/ai/gemini.js';
import { serverAudioAllowed } from '../worker/src/ai/routes.js';

const KEY = '<redacted>';
const BASE = 'https://mokhtari.ir';

function req(path, { method = 'GET', body } = {}) {
  return new Request(BASE + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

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

// ---------- freeTierAudioConfigured ----------

test('freeTierAudioConfigured: سقف رایگان تأییدشده با مدل‌های پیش‌فرض، صوت سروری را مجاز می‌کند', () => {
  const env = { GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
  assert.deepEqual(modelIds(env), {
    text: 'gemini-3.5-flash-lite',
    tts: 'gemini-3.8-flash-lite-tts',
    transcribe: 'gemini-3.5-transcribe',
  });
  assert.deepEqual(FREE_TIER_AUDIO_MODELS, ['gemini-3.5-transcribe', 'gemini-3.8-flash-lite-tts']);
  assert.equal(freeTierAudioConfigured(env), true);
});

test('freeTierAudioConfigured: مدل صوتی خارج از فهرست رایگان یا عدم تأیید، صوت را بسته نگه می‌دارد', () => {
  assert.equal(freeTierAudioConfigured({ GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TTS_MODEL: 'gemini-2.5-flash-tts' }), false);
  assert.equal(freeTierAudioConfigured({ GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_TRANSCRIBE_MODEL: 'gemini-3.5-flash-lite' }), false);
  assert.equal(freeTierAudioConfigured({ GEMINI_API_KEY: KEY }), false);
  assert.equal(freeTierAudioConfigured({ GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'false' }), false);
});

test('serverAudioAllowed: در حالت صفرهزینه فقط با سقف رایگان مجاز است؛ خارج از آن همیشه مجاز است', () => {
  const free = { AI_BILLING_MODE: 'zero', GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
  assert.equal(serverAudioAllowed(free), true);
  assert.equal(serverAudioAllowed({ ...free, GEMINI_TTS_MODEL: 'gemini-2.5-flash-tts' }), false);
  assert.equal(serverAudioAllowed({ AI_BILLING_MODE: 'zero', GEMINI_API_KEY: KEY }), false);
  assert.equal(serverAudioAllowed({ AI_BILLING_MODE: 'paid', GEMINI_API_KEY: KEY }), true);
  assert.equal(serverAudioAllowed({ GEMINI_API_KEY: KEY }), true);
});

// ---------- /api/ai/status ----------

test('وضعیت صوت سروری در حالت صفرهزینه با مدل‌های رایگان true است و با مدل غیررایگان false', async () => {
  const freeEnv = { GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true', AI_BILLING_MODE: 'zero' };
  const res = await worker.fetch(req('/api/ai/status'), freeEnv);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.audioAvailable, true);

  const paidModelEnv = { ...freeEnv, GEMINI_TTS_MODEL: 'gemini-2.5-flash-tts' };
  const res2 = await worker.fetch(req('/api/ai/status'), paidModelEnv);
  assert.equal((await res2.json()).audioAvailable, false);

  const unconfirmedEnv = { GEMINI_API_KEY: KEY, AI_BILLING_MODE: 'zero' };
  const res3 = await worker.fetch(req('/api/ai/status'), unconfirmedEnv);
  assert.equal((await res3.json()).audioAvailable, false);
});

// ---------- extractInteractionText ----------

test('extractInteractionText: خروجی متن را از output_text و از گام model_output می‌خواند', () => {
  assert.equal(extractInteractionText({ output_text: '  سلام دنیا  ' }), 'سلام دنیا');
  assert.equal(extractInteractionText({
    steps: [
      { type: 'reasoning', content: [{ type: 'text', text: 'نباید بیاید' }] },
      { type: 'model_output', content: [{ type: 'text', text: 'متن ' }, { type: 'text', text: 'دوم' }, { type: 'audio', data: 'AA==' }] },
    ],
  }), 'متن دوم');
  assert.equal(extractInteractionText({ steps: [] }), '');
  assert.equal(extractInteractionText(null), '');
});

// ---------- transcribeAudio ----------

const TRANSCRIBE_ENV = { GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };

test('transcribeAudio: مدل اختصاصی Transcribe را از راه Interactions API با صوت درون‌خطی و راهنمای زبان صدا می‌زند', async () => {
  await withFetch(async () => jsonRes(200, { output_text: 'سلام دنیا' }), async (calls) => {
    const result = await transcribeAudio(TRANSCRIBE_ENV, { mimeType: 'audio/webm', base64: 'QUJD', language: 'fa' });
    assert.equal(result.text, 'سلام دنیا');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${GEMINI_API}/interactions`);
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.model, 'gemini-3.5-transcribe');
    assert.deepEqual(body.input, [{ type: 'audio', data: 'QUJD', mime_type: 'audio/webm' }]);
    assert.deepEqual(body.generation_config, { transcription_config: { language_codes: ['fa-IR'] } });
    assert.equal(body.store, false);
    assert.equal(JSON.stringify(body).includes('thinkingConfig'), false);
    assert.equal(JSON.stringify(body).includes('generateContent'), false);
  });
});

test('transcribeAudio: پاسخ به شکل steps را هم می‌خواند و زبان انگلیسی را به en-US می‌برد', async () => {
  await withFetch(async () => jsonRes(200, {
    steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Hello world' }] }],
  }), async (calls) => {
    const result = await transcribeAudio(TRANSCRIBE_ENV, { mimeType: 'audio/mp4', base64: 'AA==', language: 'en' });
    assert.equal(result.text, 'Hello world');
    const body = JSON.parse(calls[0].init.body);
    assert.deepEqual(body.generation_config, { transcription_config: { language_codes: ['en-US'] } });
  });
});

test('transcribeAudio: پاسخ خالی خطای AI_EMPTY می‌دهد و خطای ۴۲۹ سهمیه تکرار نمی‌شود', async () => {
  await withFetch(async () => jsonRes(200, { steps: [] }), async (calls) => {
    await assert.rejects(
      () => transcribeAudio(TRANSCRIBE_ENV, { mimeType: 'audio/webm', base64: 'AA==' }),
      (error) => error instanceof AiError && error.code === 'AI_EMPTY',
    );
    // خالی بودن یک بار تکرار می‌شود (دو فراخوانی)؛ سهمیه هرگز.
    assert.equal(calls.length, 2);
  });
  await withFetch(async () => jsonRes(429, { error: { status: 'RESOURCE_EXHAUSTED' } }), async (calls) => {
    await assert.rejects(
      () => transcribeAudio(TRANSCRIBE_ENV, { mimeType: 'audio/webm', base64: 'AA==' }),
      (error) => error instanceof AiError && error.code === 'AI_QUOTA',
    );
    assert.equal(calls.length, 1);
  });
});
