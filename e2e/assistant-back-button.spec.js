// آزمون e2e دکمهٔ بازگشت و حذف دسترسی سریع — فقط روی سرور استاتیک محلی، هرگز روی تولید:
//   python3 -m http.server 8080 --directory site
//   PLAYWRIGHT_BASE_URL=http://localhost:8080 npx playwright test e2e/assistant-back-button.spec.js
// دو viewport (موبایل ۳۹۰ و دسکتاپ ۱۲۸۰) چون حذف دسترسی سریع موبایلی و
// دیده‌شدن دکمهٔ بازگشت در هر دو باید بررسی شود.
import { test, expect } from '@playwright/test';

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
    body: JSON.stringify({ ok: true, status: 'ready', text: 'پاسخ آزمایشی.', questions: [], questionOptions: [], notes: [], sources: [] }),
  }));
}

for (const viewport of [
  { width: 390, height: 844, isMobile: true, hasTouch: true, name: 'موبایل 390' },
  { width: 1280, height: 800, name: 'دسکتاپ 1280' },
]) {
  test.describe(`دکمهٔ بازگشت و نبود دسترسی سریع — ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });

    test('دسترسی سریع موبایل در هیچ مسیری نیست؛ دکمهٔ بازگشت در خانه پنهان و جای دیگر پیداست', async ({ page }) => {
      await mockGuest(page);
      await page.goto('/#/academy', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.mobile-quick-access')).toHaveCount(0);
      await expect(page.locator('#site-back')).toBeVisible();
      await page.goto('/#/assistant', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.mobile-quick-access')).toHaveCount(0);
      await expect(page.locator('#site-back')).toBeVisible();
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.mobile-quick-access')).toHaveCount(0);
      await expect(page.locator('#site-back')).toBeHidden();
    });

    test('بازگشت با تاریخچه به صفحهٔ قبل می‌رود', async ({ page }) => {
      await mockGuest(page);
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await page.goto('/#/academy', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#site-back')).toBeVisible();
      await page.locator('#site-back').click();
      await expect(page).toHaveURL(/localhost:8080\/(#\/)?$/);
      await expect(page.locator('#site-back')).toBeHidden();
    });

    test('بازگشت بدون تاریخچه (ورود مستقیم) به صفحهٔ اصلی می‌رود', async ({ page }) => {
      await mockGuest(page);
      // ورود مستقیم به یک صفحهٔ داخلی در یک زمینهٔ تازه: تاریخچه فقط همین
      // یک ورودی است، پس کلیک باید به خانه برود، نه به بیرون سایت.
      await page.goto('/#/academy', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#site-back')).toBeVisible();
      await page.locator('#site-back').click();
      await expect(page).toHaveURL(/localhost:8080\/(#\/)?$/);
      await expect(page.locator('#site-back')).toBeHidden();
    });

    test('دکمهٔ بازگشت در چت تمام‌صفحه هم دیده و قابل کلیک است', async ({ page }) => {
      await mockGuest(page);
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.ai-composer textarea.ai-input')).toBeVisible();
      await expect(page.locator('body')).toHaveClass(/assistant-fullscreen/u);
      await expect(page.locator('.mobile-quick-access')).toHaveCount(0);
      const back = page.locator('#site-back');
      await expect(back).toBeVisible();
      await back.click();
      await expect(page).toHaveURL(/localhost:8080\/(#\/)?$/);
      await expect(page.locator('#site-back')).toBeHidden();
    });
  });
}
