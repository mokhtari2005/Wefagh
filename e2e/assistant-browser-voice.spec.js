// آزمون e2e گفت‌وگوی صوتی رایگان دستیار وکیل — بدون هوش مصنوعی واقعی و بدون میکروفون واقعی.
// اجرا فقط روی سرور استاتیک محلی، هرگز روی تولید:
//   python3 -m http.server 8080 --directory site
//   PLAYWRIGHT_BASE_URL=http://localhost:8080 npx playwright test e2e/assistant-browser-voice.spec.js
// همهٔ APIهای گفتار مرورگر (SpeechRecognition، MediaRecorder، speechSynthesis، AudioContext)
// و ماژول Whisper روی دستگاه با نسخهٔ ساختگی جایگزین می‌شوند؛ /api/ai/transcribe و /api/ai/speech
// رصد می‌شوند تا ثابت شود در مسیر مرورگر هیچ درخواستی به سرور صوتی نمی‌رود.
import { test, expect } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'https://mokhtari.ir';
const isLocal = baseURL.includes('localhost') || baseURL.includes('127.0.0.1');
test.skip(!isLocal, 'این آزمون فقط روی سرور استاتیک محلی اجرا می‌شود');

async function mockGuestNoServerAudio(page) {
  await page.route('**/api/me', (route) => route.fulfill({
    status: 401, contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: 'UNAUTHENTICATED' }),
  }));
  await page.route('**/api/access-settings', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ registrationRequired: false }),
  }));
  await page.route('**/api/ai/status', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ configured: true, audioAvailable: false, providers: { gemini: false } }),
  }));
  await page.route('**/api/ai/quota', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, remaining: 5, limit: 5 }),
  }));
  await page.route('**/api/ai/assistant/stream', (route) => route.fulfill({
    status: 200, contentType: 'text/event-stream',
    body: 'event: delta\ndata: {"text":"پاسخ آزمایشی"}\n\nevent: done\ndata: {"ok":true,"status":"ready","text":"پاسخ آزمایشی","questions":[],"notes":[]}\n\n',
  }));
}

// speechSynthesis ساختگی: پخش را فوری با onend تمام می‌کند (در Chromium سرورصدا نیست).
async function mockSpeechSynthesis(page) {
  await page.addInitScript(() => {
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    window.speechSynthesis = {
      getVoices: () => [],
      cancel: () => {},
      speak: (utterance) => { setTimeout(() => { try { utterance.onend && utterance.onend(); } catch {} }, 0); },
    };
  });
}

async function openPlusMenu(page) {
  await page.locator('.ai-plus-btn').click();
  await expect(page.locator('.ai-plus-menu')).toBeVisible();
}

test('گفت‌وگوی صوتی با تشخیص زنده مرورگر: متن می‌رسد و رونویسی سروری صدا نمی‌شود', async ({ page }) => {
  await mockSpeechSynthesis(page);
  await page.addInitScript(() => {
    window.__recognitionInstances = [];
    window.SpeechRecognition = class {
      constructor() { window.__recognitionInstances.push(this); }
      start() {}
      stop() {}
    };
  });
  let transcribeCalls = 0;
  let speechCalls = 0;
  await page.route('**/api/ai/transcribe', (route) => { transcribeCalls += 1; route.abort(); });
  await page.route('**/api/ai/speech', (route) => { speechCalls += 1; route.abort(); });
  await mockGuestNoServerAudio(page);

  await page.goto('/#/assistant/consult');
  // نوار وضعیت صوتی تا شروع گفت‌وگو پنهان است؛ دکمهٔ شروع در منوی «+» است.
  await expect(page.locator('.ai-voice-panel')).toBeHidden();
  await openPlusMenu(page);
  await page.locator('.ai-voice-toggle').click();
  await expect(page.locator('.ai-voice-panel')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__recognitionInstances.length)).toBe(1);
  await page.evaluate(() => {
    const inst = window.__recognitionInstances[0];
    inst.onresult({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'ماده ۱۰ قانون مدنی چیست' } }],
    });
  });
  await openPlusMenu(page);
  await page.locator('.ai-voice-toggle').click();
  const userMsg = page.locator('.ai-msg-user');
  await expect(userMsg).toHaveCount(1, { timeout: 15_000 });
  await expect(userMsg.first()).toContainText('ماده ۱۰ قانون مدنی چیست');
  expect(transcribeCalls).toBe(0);
  expect(speechCalls).toBe(0);
});

test('مرورگر بدون پشتیبانی گفتار: پنل صوتی پنهان است و چت متنی کار می‌کند', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition', 'MediaRecorder', 'AudioContext', 'webkitAudioContext']) {
      Object.defineProperty(window, name, { value: undefined, configurable: true });
    }
  });
  await mockGuestNoServerAudio(page);
  await page.goto('/#/assistant/consult');
  await expect(page.locator('.ai-voice-panel')).toBeHidden();
  const composer = page.locator('.ai-composer textarea[aria-label="پیام یا شرح پرونده"]');
  await expect(composer).toBeVisible();
  // تکرار سوم: دکمهٔ ارسال فقط‌آیکون است (دکمهٔ گرد سبز) و در حالت خالی ورودی
  // پنهان است؛ پس اول متن تایپ می‌شود و بعد دکمه سنجیده می‌شود.
  await expect(page.locator('.ai-send')).toBeHidden();
  await composer.fill('ماده ۱۰ قانون مدنی چیست؟');
  const send = page.locator('.ai-send');
  await expect(send).toBeVisible();
  await expect(send).toHaveAttribute('aria-label', 'ارسال پیام');
  await expect(send).toHaveText('');
});

test('گفت‌وگوی صوتی با رونویسی روی دستگاه: مدل ساختگی Whisper متن را می‌دهد و سرور صدا نمی‌شود', async ({ page }) => {
  await mockSpeechSynthesis(page);
  await page.addInitScript(() => {
    // تشخیص زنده را خاموش می‌کنیم تا موتور به رونویسی روی‌دستگاه برسد.
    Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true });
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined, configurable: true });
    window.__recorder = null;
    window.MediaRecorder = class {
      constructor(stream) {
        this.stream = stream;
        this.mimeType = 'audio/webm';
        this._handlers = {};
        window.__recorder = this;
      }
      static isTypeSupported() { return true; }
      addEventListener(type, fn) { this._handlers[type] = fn; }
      start() {}
      stop() { if (this._handlers.stop) this._handlers.stop(); }
    };
    navigator.mediaDevices.getUserMedia = async () => ({
      getAudioTracks: () => [{ readyState: 'live' }],
      getTracks: () => [{ stop: () => {} }],
    });
    window.AudioContext = class {
      constructor() { this.state = 'running'; }
      resume() { return Promise.resolve(); }
      createAnalyser() {
        return {
          fftSize: 128, smoothingTimeConstant: 0.78, frequencyBinCount: 64,
          getByteFrequencyData: () => {}, connect: () => {}, disconnect: () => {},
        };
      }
      createMediaStreamSource() { return { connect: () => {}, disconnect: () => {} }; }
      createMediaElementSource() { return { connect: () => {}, disconnect: () => {} }; }
      async decodeAudioData() {
        return {
          sampleRate: 16000, numberOfChannels: 1, length: 4,
          getChannelData: () => new Float32Array([0.1, 0.2, 0.3, 0.4]),
        };
      }
      async close() {}
    };
  });
  await page.route('**/cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1**', (route) => route.fulfill({
    status: 200, contentType: 'text/javascript',
    body: 'export const env = {}; export async function pipeline() { return async () => ({ text: "متن آزمایشی روی دستگاه" }); }',
  }));
  let transcribeCalls = 0;
  await page.route('**/api/ai/transcribe', (route) => { transcribeCalls += 1; route.abort(); });
  await mockGuestNoServerAudio(page);

  await page.goto('/#/assistant/consult');
  await expect(page.locator('.ai-voice-panel')).toBeHidden();
  await openPlusMenu(page);
  await page.locator('.ai-voice-toggle').click();
  await expect(page.locator('.ai-voice-panel')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(window.__recorder))).toBeTruthy();
  await page.evaluate(() => {
    window.__recorder._handlers.dataavailable({ data: new Blob(['x'], { type: 'audio/webm' }) });
  });
  await openPlusMenu(page);
  await page.locator('.ai-voice-toggle').click();
  const userMsg = page.locator('.ai-msg-user');
  await expect(userMsg).toHaveCount(1, { timeout: 15_000 });
  await expect(userMsg.first()).toContainText('متن آزمایشی روی دستگاه');
  expect(transcribeCalls).toBe(0);
});

test('صفحه تایپ صوتی با ماژول مشترک: پس از خطای سرور، تبدیل روی دستگاه با مدل ساختگی کار می‌کند', async ({ page }) => {
  await page.route('**/api/access-settings', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({}),
  }));
  await page.route('**/api/me', (route) => route.fulfill({
    status: 401, contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: 'UNAUTHENTICATED' }),
  }));
  await page.addInitScript(() => {
    // افکت صوتی پایان ضبط را خاموش می‌کنیم تا AudioContext ساختگی لازم نشود.
    localStorage.setItem('mla-audio-preferences-v1', JSON.stringify({ enabled: false, volume: 0.28, events: { calendar: true, complete: true, recording: true } }));
    window.__recorder = null;
    window.MediaRecorder = class {
      constructor(stream) {
        this.stream = stream;
        this.mimeType = 'audio/webm';
        this._handlers = {};
        window.__recorder = this;
      }
      static isTypeSupported() { return true; }
      addEventListener(type, fn) { this._handlers[type] = fn; }
      start() {}
      stop() { if (this._handlers.stop) this._handlers.stop(); }
    };
    navigator.mediaDevices.getUserMedia = async () => ({
      getAudioTracks: () => [{ readyState: 'live' }],
      getTracks: () => [{ stop: () => {} }],
    });
    window.AudioContext = class {
      constructor() { this.state = 'running'; }
      resume() { return Promise.resolve(); }
      createAnalyser() {
        return {
          fftSize: 1024, smoothingTimeConstant: 0.78,
          getByteFrequencyData: () => {}, getByteTimeDomainData: () => {},
          connect: () => {}, disconnect: () => {},
        };
      }
      createMediaStreamSource() { return { connect: () => {}, disconnect: () => {} }; }
      createMediaElementSource() { return { connect: () => {}, disconnect: () => {} }; }
      async decodeAudioData() {
        return {
          sampleRate: 16000, numberOfChannels: 1, length: 4,
          getChannelData: () => new Float32Array([0.1, 0.2, 0.3, 0.4]),
        };
      }
      async close() {}
    };
  });
  await page.route('**/cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1**', (route) => route.fulfill({
    status: 200, contentType: 'text/javascript',
    body: 'export const env = {}; export async function pipeline() { return async () => ({ text: "متن آزمایشی روی دستگاه" }); }',
  }));
  await page.route('**/api/ai/transcribe', (route) => route.fulfill({
    status: 503, contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: 'AI_UNAVAILABLE' }),
  }));
  await page.goto('/#/voice-typing');
  await expect(page.locator('.voice-typing-record')).toBeEnabled();
  await page.locator('.voice-typing-record').click();
  await expect.poll(() => page.evaluate(() => Boolean(window.__recorder))).toBeTruthy();
  await page.evaluate(() => {
    window.__recorder._handlers.dataavailable({ data: new Blob(['x'], { type: 'audio/webm' }) });
  });
  await page.getByText('توقف و تبدیل به متن').click();
  const fallbackBtn = page.getByText('تبدیل روی دستگاه (آفلاین)');
  await expect(fallbackBtn).toBeVisible({ timeout: 15_000 });
  await fallbackBtn.click();
  await expect(page.locator('.voice-typing-editor')).toContainText('متن آزمایشی روی دستگاه', { timeout: 15_000 });
});
