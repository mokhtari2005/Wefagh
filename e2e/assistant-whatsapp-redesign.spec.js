// آزمون e2e بازطراحی واتس‌اپی صفحه مشاوره — فقط روی سرور استاتیک محلی، هرگز روی تولید:
//   python3 -m http.server 8080 --directory site
//   PLAYWRIGHT_BASE_URL=http://localhost:8080 npx playwright test e2e/assistant-whatsapp-redesign.spec.js
// viewport موبایل (۳۹۰ پیکسل، مثل آیفون) تا چیدمان موبایل واقعاً بررسی شود.
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'https://mokhtari.ir';
const isLocal = baseURL.includes('localhost') || baseURL.includes('127.0.0.1');
test.skip(!isLocal, 'این آزمون فقط روی سرور استاتیک محلی اجرا می‌شود');

async function mockGuest(page) {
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
    body: JSON.stringify({ ok: true, configured: true, audioAvailable: true, providers: { gemini: true, groq: true } }),
  }));
  await page.route('**/api/ai/quota', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, remaining: 20, limit: 20 }),
  }));
  await page.route('**/api/ai/assistant', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, status: 'ready', text: 'پاسخ آزمایشی دستیار برای بررسی چیدمان.', questions: [], questionOptions: [], notes: [], sources: [] }),
  }));
}

async function openConsult(page) {
  await mockGuest(page);
  await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'مشاوره حقوقی هوشمند' })).toBeVisible();
}

test('سردر باریک و تمام‌صفحه: فقط هدر می‌ماند، جست‌وجو پنهان است، توضیح بلند نیست', async ({ page }) => {
  await openConsult(page);
  await expect(page.locator('body')).toHaveClass(/consult-fullscreen/u);
  await expect(page.locator('#global-search')).toBeHidden();
  await expect(page.locator('.site-footer')).toBeHidden();
  await expect(page.locator('.bottom-nav')).toBeHidden();
  await expect(page.locator('.ai-workbench-intro h1')).toHaveText('مشاوره حقوقی هوشمند');
  await expect(page.locator('.ai-workbench-intro .ai-chat-status')).toHaveText('آنلاین');
  await expect(page.locator('.ai-workbench-intro p.muted')).toHaveCount(0);
  // نوار وضعیت صوتی تا شروع فعالیت صوتی پنهان است.
  await expect(page.locator('.ai-voice-panel')).toBeHidden();
});

test('زیر پیام دستیار هیچ دکمه‌ای نیست', async ({ page }) => {
  await openConsult(page);
  await page.locator('textarea.ai-input').fill('مدیر ساختمان می‌خواهد شارژ پرداخت‌نشده را مطالبه کند؛ چه اقدامی باید انجام دهد؟');
  await page.getByTestId('assistant-send').click();
  await expect(page.locator('.ai-msg-ai .ai-text').last()).toBeVisible();
  await expect(page.getByRole('button', { name: 'پخش پاسخ' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'کپی پاسخ' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'دریافت فایل متنی' })).toHaveCount(0);
  await expect(page.locator('.ai-msg-actions')).toHaveCount(0);
});

test('منوی «+»: سه ابزار هرکدام دقیقاً یک‌بار؛ پیوست فایل‌چوزر را باز می‌کند؛ Escape می‌بندد', async ({ page }) => {
  await openConsult(page);
  await expect(page.locator('.ai-plus-menu')).toBeHidden();
  await page.locator('.ai-plus-btn').click();
  await expect(page.locator('.ai-plus-menu')).toBeVisible();
  await expect(page.locator('.ai-plus-btn')).toHaveAttribute('aria-expanded', 'true');
  const menu = page.locator('.ai-plus-menu');
  await expect(menu.getByRole('button', { name: 'پیوست فایل' })).toHaveCount(1);
  await expect(menu.getByRole('button', { name: 'ضبط پیام صوتی' })).toHaveCount(1);
  await expect(menu.getByRole('button', { name: 'شروع گفت‌وگوی صوتی' })).toHaveCount(1);
  // پیوست در کل صفحه دقیقاً یک‌بار است (تکرار «پیوست پیوست» رفع شده).
  await expect(page.getByRole('button', { name: 'پیوست فایل' })).toHaveCount(1);
  // دکمه‌های ردیف ورودی روی هم نمی‌افتند.
  const boxes = {};
  for (const sel of ['.ai-plus-btn', '.ai-input-row .ai-mic', '.ai-input-row .ai-send']) {
    boxes[sel] = await page.locator(sel).boundingBox();
  }
  const overlap = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  expect(overlap(boxes['.ai-plus-btn'], boxes['.ai-input-row .ai-mic'])).toBe(false);
  expect(overlap(boxes['.ai-input-row .ai-mic'], boxes['.ai-input-row .ai-send'])).toBe(false);
  // زدن «پیوست فایل» فایل‌چوزر را باز می‌کند.
  const chooserPromise = page.waitForEvent('filechooser');
  await menu.getByRole('button', { name: 'پیوست فایل' }).click();
  const chooser = await chooserPromise;
  expect(chooser).toBeTruthy();
  // منو با Escape بسته می‌شود.
  await page.locator('.ai-plus-btn').click();
  await expect(page.locator('.ai-plus-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ai-plus-menu')).toBeHidden();
});
