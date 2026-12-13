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

async function openRoute(page, path) {
  await mockGuest(page);
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  // تکرار سوم: بنر سبز حالت حذف شده و عنوان حالت جایی در پوسته نیست؛
  // پس به‌جای heading، دیده‌شدن ورودی چت نشانهٔ بازشدن مسیر است.
  await expect(page.locator('.ai-composer textarea.ai-input')).toBeVisible();
}

async function openConsult(page) {
  await openRoute(page, '/#/assistant/consult');
}

// چک‌لیست تمام‌صفحهٔ تکرار سوم برای یک مسیر چت: فقط هدر سایت می‌ماند و
// چت کل viewport زیر هدر را می‌گیرد.
async function expectFullscreenChat(page) {
  await expect(page.locator('body')).toHaveClass(/assistant-fullscreen/u);
  await expect(page.locator('#global-search')).toBeHidden();
  await expect(page.locator('.site-footer')).toBeHidden();
  await expect(page.locator('.bottom-nav')).toBeHidden();
  await expect(page.locator('.mobile-quick-access')).toHaveCount(0);
  // بنر سبز حالت و ردیف قرص‌های حالت حذف شده‌اند — نه پنهان، بلکه در DOM نیستند.
  await expect(page.locator('.ai-workbench-intro')).toHaveCount(0);
  await expect(page.locator('.ai-seg')).toHaveCount(0);
  // بدون سرریز افقی در ۳۹۰ پیکسل.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  // چت از زیر هدر تا ته viewport کشیده شده است.
  const shell = await page.evaluate(() => {
    const el = document.querySelector('.ai-whatsapp-shell');
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), innerH: window.innerHeight };
  });
  expect(shell.bottom).toBe(shell.innerH);
  expect(shell.top).toBeGreaterThan(0);
}

test('تمام‌صفحه در مشاوره: فقط هدر سایت می‌ماند، بنر و قرص‌های حالت نیستند', async ({ page }) => {
  await openConsult(page);
  await expectFullscreenChat(page);
  // پنل صوتی حذف شده است؛ در DOM نیست.
  await expect(page.locator('.ai-voice-panel')).toHaveCount(0);
});

test('تمام‌صفحه در میز محاکمه و تحقیق هم برقرار است؛ ورودی خالی در هر سه حالت یک خط است', async ({ page }) => {
  for (const path of ['/#/assistant/litigation', '/#/assistant/research']) {
    await openRoute(page, path);
    await expectFullscreenChat(page);
    // رفع باگ دیده‌نشدن ورودی میز محاکمه: جای‌نمای بلند دیگر ارتفاع ورودی
    // خالی را باد نمی‌کند — ورودی خالی در هر سه حالت ۵۱ پیکسل و یک خط است.
    const box = await page.locator('.ai-composer textarea.ai-input').boundingBox();
    expect(Math.round(box.height)).toBe(51);
    await expect(page.locator('.ai-input-row .ai-mic')).toBeVisible();
    await expect(page.locator('.ai-input-row .ai-send')).toBeHidden();
  }
});

test('ورودی واتس‌اپی: با تایپ، دکمهٔ گرد سبز ارسال جای میکروفون را می‌گیرد', async ({ page }) => {
  await openConsult(page);
  await page.locator('.ai-composer textarea.ai-input').fill('ماده ۱۰ قانون مدنی چیست؟');
  const send = page.locator('.ai-input-row .ai-send');
  await expect(send).toBeVisible();
  await expect(send).toHaveAttribute('aria-label', 'ارسال پیام');
  // فقط‌آیکون است — متنی ندارد.
  await expect(send).toHaveText('');
  const box = await send.boundingBox();
  expect(Math.round(box.width)).toBe(44);
  expect(Math.round(box.height)).toBe(44);
  await expect(page.locator('.ai-input-row .ai-mic')).toBeHidden();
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

test('منوی «+»: ابزارهای واقعی هرکدام دقیقاً یک‌بار؛ مورد تکراری و صوتی نیست؛ پیوست فایل‌چوزر را باز می‌کند؛ Escape می‌بندد', async ({ page }) => {
  await openConsult(page);
  await expect(page.locator('.ai-plus-menu')).toBeHidden();
  await page.locator('.ai-plus-btn').click();
  await expect(page.locator('.ai-plus-menu')).toBeVisible();
  await expect(page.locator('.ai-plus-btn')).toHaveAttribute('aria-expanded', 'true');
  const menu = page.locator('.ai-plus-menu');
  await expect(menu.getByRole('button', { name: 'پیوست فایل' })).toHaveCount(1);
  // «ضبط پیام صوتی» تکرار میکروفون کنار ورودی بود و «شروع/پایان گفت‌وگوی صوتی»
  // و «پخش دوباره پاسخ» با حذف گفت‌وگوی پیوسته از منو رفته‌اند.
  await expect(menu.getByRole('button', { name: 'ضبط پیام صوتی' })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'شروع گفت‌وگوی صوتی' })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'پایان گفت‌وگو' })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'پخش دوباره پاسخ' })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'گفت‌وگوی تازه' })).toHaveCount(1);
  await expect(menu.getByRole('link', { name: 'سوابق گفت‌وگوها' })).toHaveCount(1);
  // پیوست در کل صفحه دقیقاً یک‌بار است (تکرار «پیوست پیوست» رفع شده).
  await expect(page.getByRole('button', { name: 'پیوست فایل' })).toHaveCount(1);
  // دکمه‌های ردیف ورودی روی هم نمی‌افتند.
  // در هر دو حالت ورودی سنجیده می‌شود، چون در حالت خالی دکمهٔ ارسال
  // پنهان است و در حالت تایپ میکروفون؛ سنجش فقط یک حالت، دیگری را خالی می‌گذاشت.
  const overlap = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + b.height;
  const plusBox = await page.locator('.ai-plus-btn').boundingBox();
  const micBox = await page.locator('.ai-input-row .ai-mic').boundingBox();
  expect(overlap(plusBox, micBox)).toBe(false);
  await page.locator('.ai-composer textarea.ai-input').fill('ماده ۱۰ قانون مدنی چیست؟');
  const sendBox = await page.locator('.ai-input-row .ai-send').boundingBox();
  const plusBoxTyped = await page.locator('.ai-plus-btn').boundingBox();
  expect(overlap(plusBoxTyped, sendBox)).toBe(false);
  await page.locator('.ai-composer textarea.ai-input').fill('');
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

test('منوی «+» در میز محاکمه: هر ۶ حالت، تنظیم قراردادها، گفت‌وگوی تازه، سوابق و سهمیه؛ منو بدون اسکرول جا می‌شود', async ({ page }) => {
  await openRoute(page, '/#/assistant/litigation');
  await page.locator('.ai-plus-btn').click();
  const menu = page.locator('.ai-plus-menu');
  await expect(menu).toBeVisible();
  // هر ۶ حالت + تنظیم قراردادها (که پیش‌تر کد مرده بود و دیده نمی‌شد).
  // نام دسترس‌پذیر دکمهٔ قرارداد «تنظیم قرارداد» است (متن دیده‌شده «تنظیم قراردادها»).
  for (const name of ['مشاوره حقوقی', 'تحلیل حقوقی پرونده', 'میز محاکمه هوشمند', 'تحقیق و راستی‌آزمایی حقوقی', 'بررسی و اصلاح متن', 'تنظیم قرارداد']) {
    await expect(menu.getByRole('button', { name })).toHaveCount(1);
  }
  await expect(menu.getByRole('button', { name: 'گفت‌وگوی تازه' })).toHaveCount(1);
  await expect(menu.getByRole('link', { name: 'سوابق گفت‌وگوها' })).toHaveCount(1);
  // پس از خلوت‌شدن منو (حذف ۴ ردیف صوتی/تکراری) در ۳۹۰ پیکسل بدون اسکرول
  // جا می‌شود؛ سهمیه و سوابق تهِ منو بدون اسکرول دیده می‌شوند.
  const dims = await page.evaluate(() => {
    const m = document.querySelector('.ai-plus-menu');
    return { scrollH: m.scrollHeight, clientH: m.clientHeight };
  });
  expect(dims.scrollH).toBe(dims.clientH);
  await expect(menu.locator('.ai-quota')).toContainText('پرسش‌های باقی‌مانده امروز');
  await expect(menu.getByRole('link', { name: 'سوابق گفت‌وگوها' })).toBeVisible();
});
