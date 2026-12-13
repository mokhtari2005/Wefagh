import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createSseParser,
  postFormStreamWithProgress,
  STREAM_UPLOAD_TIMEOUT_MS,
  STREAM_TOTAL_TIMEOUT_MS,
  STREAM_IDLE_TIMEOUT_MS,
} from '../site/js/api.js';
import { streamFallbackAllowed, STREAM_FALLBACK_ELAPSED_LIMIT_MS } from '../worker/src/ai/routes.js';

const assistantSource = readFileSync(new URL('../site/js/assistant.js', import.meta.url), 'utf8');
const apiSource = readFileSync(new URL('../site/js/api.js', import.meta.url), 'utf8');
const diagnosticsSource = readFileSync(new URL('../site/js/diagnostics.js', import.meta.url), 'utf8');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- Fake XMLHttpRequest ----------
class FakeUploadTarget {
  constructor() { this.handlers = new Map(); }
  addEventListener(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }
  emit(type, event = {}) {
    for (const fn of this.handlers.get(type) || []) fn(event);
  }
}

class FakeXMLHttpRequest {
  constructor() {
    this.upload = new FakeUploadTarget();
    this.handlers = new Map();
    this.headers = {};
    this.responseText = '';
    this.status = 0;
    this.aborted = false;
    this.sent = false;
    FakeXMLHttpRequest.instances.push(this);
  }
  open(method, url) { this.method = method; this.url = url; }
  setRequestHeader(name, value) { this.headers[name] = value; }
  addEventListener(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }
  emit(type, event = {}) {
    for (const fn of this.handlers.get(type) || []) fn(event);
  }
  send(body) { this.body = body; this.sent = true; }
  abort() {
    if (this.aborted) return;
    this.aborted = true;
    this.emit('abort');
  }
  uploadProgress(loaded, total) { this.upload.emit('progress', { lengthComputable: true, loaded, total }); }
  uploadDone() { this.upload.emit('load'); }
  downloadProgress(text) { this.responseText = text; this.emit('progress'); }
  load(status = 200) { this.status = status; this.emit('load'); }
  fail() { this.emit('error'); }
}
FakeXMLHttpRequest.instances = [];

async function withFakeXhr(run) {
  const original = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = FakeXMLHttpRequest;
  FakeXMLHttpRequest.instances = [];
  try {
    return await run();
  } finally {
    globalThis.XMLHttpRequest = original;
  }
}

const DONE = { ok: true, status: 'ready', text: 'پاسخ آزمایشی', questions: [], notes: [] };
const sseDone = (payload) => `event: done\ndata: ${JSON.stringify(payload)}\n\n`;

// ---------- ۱. پارسِر تدریجی SSE ----------
test('createSseParser رویدادِ بریده‌شده در دو تکه را دوباره سر هم می‌کند', () => {
  const seen = [];
  const parser = createSseParser((type, parsed) => seen.push([type, parsed]));
  parser.push('event: progress\ndata: {"message": "در حال ');
  parser.push('جست‌وجو…"}\n\nevent: delta\ndata: {"text": "سلام ');
  parser.push('دنیا"}\n\n');
  parser.push(`event: done\ndata: ${JSON.stringify(DONE)}\n\n`);
  parser.flush();
  assert.deepEqual(seen, [
    ['progress', { message: 'در حال جست‌وجو…' }],
    ['delta', { text: 'سلام دنیا' }],
    ['done', DONE],
  ]);
});

test('createSseParser رویدادِ بدون داده و JSON نامعتبر را بدون پرتاب رد می‌کند', () => {
  const seen = [];
  const parser = createSseParser((type, parsed) => seen.push([type, parsed]));
  parser.push('event: delta\n\n');
  parser.push('event: delta\ndata: not-json\n\n');
  parser.flush();
  assert.deepEqual(seen, [['delta', null]]);
});

// ---------- ۲. سقف‌های جدا: آپلودِ کند، تایم‌اوت پاسخ را نمی‌سوزاند ----------
test('تایم‌اوت پاسخ فقط پس از کامل‌شدن آپلود شروع می‌شود', async () => {
  await withFakeXhr(async () => {
    const events = [];
    const progresses = [];
    const promise = postFormStreamWithProgress('/api/ai/assistant/stream', new FormData(), {
      uploadTimeoutMs: 5000,
      totalTimeoutMs: 30,
      idleTimeoutMs: 10000,
      onUploadProgress: (p) => progresses.push(p.percent),
      onEvent: (type, parsed) => events.push([type, parsed]),
    });
    const xhr = FakeXMLHttpRequest.instances[0];
    assert.equal(xhr.method, 'POST');
    assert.equal(xhr.url, '/api/ai/assistant/stream');
    assert.equal(xhr.headers.Accept, 'text/event-stream');
    // ۸۰ میلی‌ثانیه گذشت — بیشتر از totalTimeoutMs ‏۳۰ — ولی آپلود هنوز کامل
    // نشده است؛ پس تایمرِ پاسخ نباید مسلح شده باشد و abort نباید رخ داده باشد.
    await sleep(80);
    assert.equal(xhr.aborted, false);
    xhr.uploadProgress(50, 100);
    assert.deepEqual(progresses, [50]);
    xhr.uploadDone();
    // حالا بودجهٔ پاسخ شروع شده؛ پاسخِ کاملِ SSE بی‌درنگ می‌رسد.
    xhr.downloadProgress('event: delta\ndata: {"text": "سلام"}\n\n');
    xhr.downloadProgress('event: delta\ndata: {"text": "سلام"}\n\n' + sseDone(DONE));
    xhr.load(200);
    const result = await promise;
    assert.equal(result.ok, true);
    assert.deepEqual(result.data, DONE);
    assert.equal(result.stage, 'response');
    assert.deepEqual(events, [['delta', { text: 'سلام' }], ['done', DONE]]);
  });
});

test('تایم‌اوت خودِ آپلود با stage برابر upload گزارش می‌شود', async () => {
  await withFakeXhr(async () => {
    const promise = postFormStreamWithProgress('/api/ai/assistant/stream', new FormData(), {
      uploadTimeoutMs: 30,
      totalTimeoutMs: 5000,
      idleTimeoutMs: 5000,
    });
    const xhr = FakeXMLHttpRequest.instances[0];
    const result = await promise;
    assert.equal(xhr.aborted, true);
    assert.equal(result.ok, false);
    assert.equal(result.timeoutError, true);
    assert.equal(result.stage, 'upload');
    assert.equal(result.streamFailedBeforeDelta, true);
  });
});

test('پس از کامل‌شدن آپلود، بیکاریِ پاسخ به تایم‌اوت می‌رسد', async () => {
  await withFakeXhr(async () => {
    const promise = postFormStreamWithProgress('/api/ai/assistant/stream', new FormData(), {
      uploadTimeoutMs: 5000,
      totalTimeoutMs: 5000,
      idleTimeoutMs: 30,
    });
    const xhr = FakeXMLHttpRequest.instances[0];
    xhr.uploadDone();
    const result = await promise;
    assert.equal(xhr.aborted, true);
    assert.equal(result.ok, false);
    assert.equal(result.timeoutError, true);
    assert.equal(result.stage, 'response');
  });
});

test('خطای HTTP با کد خطا، مستقیم برمی‌گردد و fallback نمی‌خواهد', async () => {
  await withFakeXhr(async () => {
    const promise = postFormStreamWithProgress('/api/ai/assistant/stream', new FormData(), {
      uploadTimeoutMs: 5000,
      totalTimeoutMs: 5000,
      idleTimeoutMs: 5000,
    });
    const xhr = FakeXMLHttpRequest.instances[0];
    xhr.uploadDone();
    xhr.responseText = JSON.stringify({ error: 'AI_DAILY_LIMIT_REACHED' });
    xhr.load(429);
    const result = await promise;
    assert.equal(result.ok, false);
    assert.equal(result.data.error, 'AI_DAILY_LIMIT_REACHED');
    assert.equal(result.streamFailedBeforeDelta, false);
  });
});

test('رویداد error استریم پس از delta، کد خطا را برمی‌گرداند', async () => {
  await withFakeXhr(async () => {
    const promise = postFormStreamWithProgress('/api/ai/assistant/stream', new FormData(), {
      uploadTimeoutMs: 5000,
      totalTimeoutMs: 5000,
      idleTimeoutMs: 5000,
    });
    const xhr = FakeXMLHttpRequest.instances[0];
    xhr.uploadDone();
    xhr.downloadProgress('event: delta\ndata: {"text": "بخشی"}\n\nevent: error\ndata: {"error": "AI_UNAVAILABLE"}\n\n');
    xhr.load(200);
    const result = await promise;
    assert.equal(result.ok, false);
    assert.equal(result.data.error, 'AI_UNAVAILABLE');
    assert.equal(result.gotDelta, true);
  });
});

// ---------- ۳. سقف‌های پیش‌فرض ----------
test('سقف‌های پیش‌فرض مسیر استریمِ پیوست ۱۸۰/۱۸۰/۴۵ ثانیه‌اند', () => {
  assert.equal(STREAM_UPLOAD_TIMEOUT_MS, 180_000);
  assert.equal(STREAM_TOTAL_TIMEOUT_MS, 180_000);
  assert.equal(STREAM_IDLE_TIMEOUT_MS, 45_000);
  assert.match(apiSource, /تایم‌اوت ۶۵ ثانیه‌ایِ/u);
});

// ---------- ۴. نگهبان زمان سپری‌شدهٔ سرور ----------
test('نگهبان fallback استریم: شکست در ۲۰ ثانیه fallback می‌خواهد، در ۵۰ ثانیه نه', () => {
  assert.equal(STREAM_FALLBACK_ELAPSED_LIMIT_MS, 45_000);
  assert.equal(streamFallbackAllowed(0), true);
  assert.equal(streamFallbackAllowed(20_000), true);
  assert.equal(streamFallbackAllowed(45_000), true);
  assert.equal(streamFallbackAllowed(45_001), false);
  assert.equal(streamFallbackAllowed(50_000), false);
  assert.equal(streamFallbackAllowed(120_000), false);
  assert.equal(streamFallbackAllowed(50_000, 60_000), true);
});

// ---------- ۵. سیم‌کشی فرانت‌اند (منبع) ----------
test('شاخهٔ پیوست در send() به استریم می‌رود و فقط پس از شکستِ غیرتایم‌اوتی fallback می‌زند', () => {
  assert.match(assistantSource, /res = await sendAssistantStreamWithAttachments\(form\);/u);
  assert.match(assistantSource, /postFormStreamWithProgress\('\/api\/ai\/assistant\/stream', form, \{/u);
  assert.match(assistantSource, /if \(res\.streamFailedBeforeDelta && !res\.timeoutError\)/u);
  // مسیر بدون پیوست هم همین قاعده را دارد: پس از تایم‌اوتِ استریم، تلاشِ دوباره
  // با سقف ۶۵ ثانیه بی‌فایده است و واحدِ دومِ سهمیه می‌سوزاند.
  assert.match(assistantSource, /if \(!sink\.gotDelta\) return \{ streamFailedBeforeDelta: true, timeoutError: timedOut \};/u);
  assert.match(assistantSource, /showUploadProgress\(\{ percent: 0 \}\)/u);
  assert.match(assistantSource, /hideUploadProgress\(\)/u);
  // نمایش زندهٔ استریم یک‌بار تعریف شده و هر دو مسیر از همان sink استفاده می‌کنند.
  assert.match(assistantSource, /function createAssistantStreamSink\(\)/u);
  assert.match(assistantSource, /const sink = createAssistantStreamSink\(\);/u);
  assert.match(assistantSource, /createSseParser\(\(type, parsed\) => sink\.handleEvent\(type, parsed\)\)/u);
});

test('رگرسیون: بدون پیوست، fallback غیراستریم همچنان ۶۵ ثانیه می‌ماند', () => {
  assert.match(assistantSource, /postJson\('\/api\/ai\/assistant', \{ mode, docType: docSelect\.value, message: typed, history: trimHistory\(history\) \}, \{ timeoutMs: 65000, networkRetries: 0 \}\)/u);
});

// ---------- ۶. گزارش‌دهی XHR ----------
test('diagnostics تایم‌اوت XHR را با REQUEST_TIMEOUT گزارش می‌کند، بدون PII', () => {
  assert.match(diagnosticsSource, /XMLHttpRequest\.prototype\.open/u);
  assert.match(diagnosticsSource, /XMLHttpRequest\.prototype\.send/u);
  assert.match(diagnosticsSource, /errorCode: 'REQUEST_TIMEOUT'/u);
  assert.match(diagnosticsSource, /errorCode: 'NETWORK_FAILURE'/u);
  assert.doesNotMatch(diagnosticsSource, /responseText/u);
  assert.doesNotMatch(diagnosticsSource, /fileName|file\.name/u);
});
