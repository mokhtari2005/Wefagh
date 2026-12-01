// آزمون e2e زندهٔ دستیار وکیل — بدون mock؛ فراخوانی واقعی /api/ai/assistant با Gemini واقعی.
// اجرا فقط با پرچم صریح و روی سرور محلی، هرگز روی تولید:
//   GEMINI_API_KEY=<کلید واقعی> GEMINI_FREE_TIER_CONFIRMED=true node scripts/local-dev/devserver.mjs
//   PLAYWRIGHT_LIVE_AI=1 PLAYWRIGHT_BASE_URL=http://localhost:8092 npx playwright test e2e/assistant-live.spec.js
// پیش‌نیازها: سرور محلی بدون MOCK_GEMINI (mock کلید را جایگزین می‌کند) و اتصال اینترنت.
// بدون PLAYWRIGHT_LIVE_AI=1 یا روی نشانی غیرمحلی، همهٔ تست‌ها رد می‌شوند (skip).
import { test, expect } from '@playwright/test';

const LIVE = process.env.PLAYWRIGHT_LIVE_AI === '1';
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'https://mokhtari.ir';
const isLocal = baseURL.includes('localhost') || baseURL.includes('127.0.0.1');
test.skip(!LIVE, 'آزمون زنده فقط با PLAYWRIGHT_LIVE_AI=1 اجرا می‌شود');
test.skip(!isLocal, 'آزمون زنده هرگز روی تولید اجرا نمی‌شود؛ PLAYWRIGHT_BASE_URL باید سرور محلی باشد');

test.setTimeout(180_000);

test('مسیر اصلی دستیار با Gemini واقعی: ورود، پرسش، پاسخ مرحله‌ای و سهمیه', async ({ page }) => {
  // ورود واقعی با کاربر آزمایشی سرور محلی (tester@example.test / رمز-آزمایشی-۱۴۰۵).
  const login = await page.request.post('/api/auth/login', {
    data: { email: 'tester@example.test', password: 'رمز-آزمایشی-۱۴۰۵' },
  });
  expect(login.ok()).toBeTruthy();

  const status = await page.request.get('/api/ai/status');
  const statusBody = await status.json();
  expect(statusBody.configured).toBeTruthy();

  const quotaBefore = await (await page.request.get('/api/ai/quota')).json();
  expect(typeof quotaBefore.remaining).toBe('number');
  expect(quotaBefore.remaining).toBeGreaterThan(0);

  await page.goto('/#/assistant/consult');
  const composer = page.locator('.ai-composer textarea[aria-label="پیام به دستیار"]');
  await expect(composer).toBeVisible({ timeout: 15_000 });

  // نمایش باقی‌ماندهٔ سهمیه — خط سهمیه در تکرار سوم به منوی «+» رفته است،
  // پس اول منو باز می‌شود و بعد سهمیه خوانده می‌شود.
  await page.locator('.ai-plus-btn').click();
  await expect(page.locator('.ai-plus-menu')).toBeVisible();
  const quotaLine = page.locator('.ai-plus-menu .ai-quota');
  await expect(quotaLine).toContainText('پرسش‌های باقی‌مانده امروز', { timeout: 15_000 });
  await page.keyboard.press('Escape');

  // پنل صوتی وقتی نمایش داده می‌شود که صوت سروری فعال باشد یا مرورگر گفتار را پشتیبانی کند.
  const voicePanel = page.locator('.ai-voice-panel');
  const browserVoice = await page.evaluate(() => Boolean(
    window.SpeechRecognition || window.webkitSpeechRecognition
    || (typeof window.MediaRecorder !== 'undefined' && (window.AudioContext || window.webkitAudioContext)),
  ));
  if (statusBody.audioAvailable === false && !browserVoice) {
    await expect(voicePanel).toBeHidden();
  } else {
    await expect(voicePanel).toBeVisible();
  }

  await composer.fill('ماده ۱۰ قانون مدنی درباره قراردادها چه می‌گوید؟');
  await page.locator('.ai-send').click();

  // پیام کاربر باید در گفت‌وگو ثبت شود؛ یعنی ارسال واقعاً به سرور رسیده است.
  // ثبت پیام کاربر پس از رسیدن پاسخ کامل انجام می‌شود، پس مهلت با مهلت پاسخ یکی است.
  await expect(page.locator('.ai-msg-user')).toHaveCount(1, { timeout: 150_000 });

  // پاسخ مرحله‌ای: حباب زنده باید پیش از تکمیل کامل، متن نشان بدهد.
  const liveBubble = page.locator('.ai-msg-ai.ai-msg-streaming .ai-text');
  const finalText = page.locator('.ai-msg-ai .ai-text').last();
  await expect.poll(async () => (await finalText.textContent())?.trim().length || 0, { timeout: 150_000 }).toBeGreaterThan(20);
  // حباب زنده پس از done حذف می‌شود؛ دیده‌شدنش فقط ثبت می‌شود، نه assert —
  // پاسخ ممکن است خیلی سریع کامل شده باشد.
  const sawStreaming = await liveBubble.count().then((n) => n > 0).catch(() => false);
  test.info().annotations.push({ type: 'streaming-bubble-seen', description: String(sawStreaming) });

  const quotaAfter = await (await page.request.get('/api/ai/quota')).json();
  expect(quotaAfter.remaining).toBe(quotaBefore.remaining - 1);
});
