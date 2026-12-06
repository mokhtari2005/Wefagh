// آزمون e2e دیکتهٔ تک‌پیامی دستیار وکیل — بدون هوش مصنوعی واقعی و بدون میکروفون واقعی.
// اجرا فقط روی سرور استاتیک محلی، هرگز روی تولید:
//   python3 -m http.server 8080 --directory site
//   PLAYWRIGHT_BASE_URL=http://localhost:8080 npx playwright test e2e/assistant-browser-voice.spec.js
// گفت‌وگوی صوتی پیوسته، خوشامد صوتی و پخش پاسخ از سطح اصلی حذف شده‌اند (منشور،
// اصل ۱۰ و §۵٫۳)؛ تنها ورودی صوتی، دیکتهٔ تک‌پیامی است: ضبط ← رونویسی ← متن
// قابل‌ویرایش در کادر، بدون ارسال خودکار. همهٔ APIهای گفتار مرورگر
// (SpeechRecognition، MediaRecorder) با نسخهٔ ساختگی جایگزین می‌شوند؛
// /api/ai/transcribe با پاسخ ساختگی stub می‌شود تا ثابت شود رونویسی در کادر
// می‌نشیند و پیامی ارسال نمی‌شود. آزمون صفحهٔ تایپ صوتی جدا (#/voice-typing)
// دست نخورده مانده است، چون آن صفحه ماژول مشترک را جداگانه استفاده می‌کند.
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'https://mokhtari.ir';
const isLocal = baseURL.includes('localhost') || baseURL.includes('127.0.0.1');
test.skip(!isLocal, 'این آزمون فقط روی سرور استاتیک محلی اجرا می‌شود');

async function mockGuest(page, audioAvailable) {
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
    body: JSON.stringify({ configured: true, audioAvailable, providers: { gemini: audioAvailable } }),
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

async function mockMediaRecorder(page) {
  await page.addInitScript(() => {
    window.__recorder = null;
    window.MediaRecorder = class {
      constructor(stream, options) {
        this.stream = stream;
        this.mimeType = (options?.mimeType || 'audio/webm').split(';')[0];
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
  });
}

async function openConsult(page) {
  await page.goto('/#/assistant/consult');
  const composer = page.locator('.ai-composer textarea.ai-input');
  await expect(composer).toBeVisible();
  return composer;
}

test('دیکته با رونویسی سروری: متن در کادر می‌نشیند، ویرایش‌پذیر است و پیامی ارسال نمی‌شود', async ({ page }) => {
  await mockMediaRecorder(page);
  let transcribeCalls = 0;
  let speechCalls = 0;
  await page.route('**/api/ai/transcribe', (route) => {
    transcribeCalls += 1;
    route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, text: 'ماده ۱۰ قانون مدنی چیست' }),
    });
  });
  await page.route('**/api/ai/speech', (route) => { speechCalls += 1; route.abort(); });
  await mockGuest(page, true);

  const composer = await openConsult(page);
  // خوشامد متنی همیشه هست، حتی پیش از هر تعامل؛ هیچ کنترل گفت‌وگوی پیوسته‌ای نیست.
  await expect(page.locator('.ai-msg-ai .ai-text').first()).toContainText('سلام، خوش آمدید');
  await expect(page.getByRole('button', { name: 'شروع گفت‌وگوی صوتی' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'پایان گفت‌وگو' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'پخش دوباره پاسخ' })).toHaveCount(0);
  await expect(page.locator('.ai-voice-panel')).toHaveCount(0);
  // ضبط را شروع می‌کنیم.
  await page.locator('.ai-input-row .ai-mic').click();
  await expect.poll(() => page.evaluate(() => Boolean(window.__recorder))).toBeTruthy();
  await expect(page.locator('.ai-input-row .ai-mic')).toHaveAttribute('aria-label', 'توقف ضبط');
  await page.evaluate(() => {
    window.__recorder._handlers.dataavailable({ data: new Blob(['x'], { type: 'audio/webm' }) });
  });
  // توقف ضبط → رونویسی سروری → متن در کادر.
  await page.locator('.ai-input-row .ai-mic').click();
  await expect(composer).toHaveValue('ماده ۱۰ قانون مدنی چیست', { timeout: 15_000 });
  await expect(page.locator('.ai-status')).toContainText('متن گفتار در کادر قرار گرفت؛ پیش از ارسال می‌توانید آن را ویرایش کنید.');
  expect(transcribeCalls).toBe(1);
  expect(speechCalls).toBe(0);
  // پیامی ارسال نشده است: فقط خوشامد دستیار در لاگ است و حباب کاربر نیست.
  await expect(page.locator('.ai-msg-user')).toHaveCount(0);
  // با متن در کادر، دکمهٔ ارسال جای میکروفون را گرفته است؛ کاربر می‌تواند
  // رونویسی را ویرایش کند و بعد بفرستد.
  await expect(page.locator('.ai-input-row .ai-send')).toBeVisible();
  await expect(page.locator('.ai-input-row .ai-mic')).toBeHidden();
  await composer.fill('ماده ۱۰ قانون مدنی چیست؟');
  await page.getByTestId('assistant-send').click();
  await expect(page.locator('.ai-msg-user')).toHaveCount(1);
  await expect(page.locator('.ai-msg-user').first()).toContainText('ماده ۱۰ قانون مدنی چیست؟');
});

test('دیکته با تشخیص زندهٔ مرورگر: متن در کادر می‌نشیند و رونویسی سروری صدا نمی‌شود', async ({ page }) => {
  await page.addInitScript(() => {
    window.__recognitionInstances = [];
    window.SpeechRecognition = class {
      constructor() { window.__recognitionInstances.push(this); }
      start() {}
      stop() {}
    };
  });
  let transcribeCalls = 0;
  await page.route('**/api/ai/transcribe', (route) => { transcribeCalls += 1; route.abort(); });
  await mockGuest(page, false);

  const composer = await openConsult(page);
  await page.locator('.ai-input-row .ai-mic').click();
  await expect.poll(() => page.evaluate(() => window.__recognitionInstances.length)).toBe(1);
  await page.evaluate(() => {
    const inst = window.__recognitionInstances[0];
    inst.onresult({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'ماده ۱۰ قانون مدنی چیست' } }],
    });
  });
  await page.locator('.ai-input-row .ai-mic').click();
  await expect(composer).toHaveValue('ماده ۱۰ قانون مدنی چیست', { timeout: 15_000 });
  await expect(page.locator('.ai-msg-user')).toHaveCount(0);
  expect(transcribeCalls).toBe(0);
});

test('دیکته با خطای رونویسی: خطا در خط وضعیت می‌آید، متنی ارسال نمی‌شود و میکروفون دوباره آماده است', async ({ page }) => {
  await mockMediaRecorder(page);
  await page.route('**/api/ai/transcribe', (route) => route.fulfill({
    status: 500, contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: 'INTERNAL' }),
  }));
  await mockGuest(page, true);

  const composer = await openConsult(page);
  await page.locator('.ai-input-row .ai-mic').click();
  await expect.poll(() => page.evaluate(() => Boolean(window.__recorder))).toBeTruthy();
  await page.evaluate(() => {
    window.__recorder._handlers.dataavailable({ data: new Blob(['x'], { type: 'audio/webm' }) });
  });
  await page.locator('.ai-input-row .ai-mic').click();
  await expect(page.locator('.ai-status')).toContainText('تبدیل گفتار ناموفق بود', { timeout: 15_000 });
  await expect(composer).toHaveValue('');
  await expect(page.locator('.ai-msg-user')).toHaveCount(0);
  await expect(page.locator('.ai-input-row .ai-mic')).toBeEnabled();
});

test('دیکته با قطعی صوت سروری: به گفتار مرورگر برمی‌گردد و ضبط خودبه‌خود آغاز نمی‌شود', async ({ page }) => {
  await mockMediaRecorder(page);
  await page.route('**/api/ai/transcribe', (route) => route.fulfill({
    status: 503, contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: 'AI_UNAVAILABLE' }),
  }));
  await mockGuest(page, true);

  const composer = await openConsult(page);
  await page.locator('.ai-input-row .ai-mic').click();
  await expect.poll(() => page.evaluate(() => Boolean(window.__recorder))).toBeTruthy();
  await page.evaluate(() => {
    window.__recorder._handlers.dataavailable({ data: new Blob(['x'], { type: 'audio/webm' }) });
  });
  await page.locator('.ai-input-row .ai-mic').click();
  await expect(page.locator('.ai-status')).toContainText('صوت سروری در دسترس نیست؛ دیکتهٔ بعدی با گفتار مرورگر انجام می‌شود.', { timeout: 15_000 });
  await expect(composer).toHaveValue('');
  await expect(page.locator('.ai-msg-user')).toHaveCount(0);
  await expect(page.locator('.ai-input-row .ai-mic')).toBeEnabled();
});

test('مرورگر بدون پشتیبانی گفتار: میکروفون غیرفعال است، خوشامد متنی هست و چت متنی کار می‌کند', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition', 'MediaRecorder', 'AudioContext', 'webkitAudioContext']) {
      Object.defineProperty(window, name, { value: undefined, configurable: true });
    }
  });
  await mockGuest(page, false);

  await page.goto('/#/assistant/consult');
  // پنل صوتی وجود ندارد و خوشامد متنی همیشه هست.
  await expect(page.locator('.ai-voice-panel')).toHaveCount(0);
  await expect(page.locator('.ai-msg-ai .ai-text').first()).toContainText('سلام، خوش آمدید');
  const composer = page.locator('.ai-composer textarea[aria-label="پیام یا شرح پرونده"]');
  await expect(composer).toBeVisible();
  await expect(page.locator('.ai-input-row .ai-mic')).toBeDisabled();
  // تکرار سوم: دکمهٔ ارسال فقط‌آیکون است (دکمهٔ گرد سبز) و در حالت خالی ورودی
  // پنهان است؛ پس اول متن تایپ می‌شود و بعد دکمه سنجیده می‌شود.
  await expect(page.locator('.ai-send')).toBeHidden();
  await composer.fill('ماده ۱۰ قانون مدنی چیست؟');
  const send = page.locator('.ai-send');
  await expect(send).toBeVisible();
  await expect(send).toHaveAttribute('aria-label', 'ارسال پیام');
  await expect(send).toHaveText('');
  await send.click();
  await expect(page.locator('.ai-msg-ai .ai-text').last()).toBeVisible();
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
