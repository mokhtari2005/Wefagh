// آزمون e2e پاسخ‌های تعاملی — منشور بخش ۷ — فقط روی سرور استاتیک محلی، هرگز روی تولید:
//   python3 -m http.server 8080 --directory site
//   PLAYWRIGHT_BASE_URL=http://localhost:8080 npx playwright test e2e/assistant-interactive-answers.spec.js
// viewport موبایل (۳۹۰ پیکسل، مثل آیفون) تا چیدمان موبایل واقعاً بررسی شود.
//
// رفتار مورد انتظار:
// ۱) انتخاب یک گزینه همان لحظه زوج «پرسش دستیار + پاسخ کاربر» را در چت می‌نشاند؛
//    پیش از آنکه مدل پاسخ دهد و بدون انتظار برای تکمیل همهٔ پرسش‌ها.
// ۲) اگر ارسال به مدل شکست خورد، انتخاب‌ها در چت می‌مانند و دکمهٔ
//    «ارسال پاسخ‌های ثبت‌شده» به‌عنوان تلاش دوباره برمی‌گردد.
// ۳) پس از بازکردن دوباره Thread، استپر از نخستین پرسش بی‌پاسخ ادامه می‌یابد؛
//    زوج‌های ذخیره‌شده (با شناسهٔ پرسش در فرادادهٔ پیام کاربر) دوباره نمایش داده می‌شوند.
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'https://mokhtari.ir';
const isLocal = baseURL.includes('localhost') || baseURL.includes('127.0.0.1');
test.skip(!isLocal, 'این آزمون فقط روی سرور استاتیک محلی اجرا می‌شود');

const Q1 = 'قرارداد شما کتبی است؟';
const Q2 = 'مبلغ قرارداد چقدر است؟';
const NEED_INFO = {
  ok: true,
  status: 'need_info',
  text: '',
  questions: [],
  questionOptions: [
    { question: Q1, options: ['بله', 'خیر'], allowOther: true },
    { question: Q2, options: ['ده میلیون تومان', 'بیست میلیون تومان'], allowOther: true },
  ],
  notes: [],
};
const READY_REPLY = 'با توجه به پاسخ‌های تکمیلی، قرارداد کتبی و مبلغ آن مشخص شد؛ اکنون می‌توانید دادخواست مطالبهٔ وجه را با استناد به مفاد قرارداد تنظیم کنید.';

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
    body: JSON.stringify({ ok: true, configured: true, audioAvailable: false, providers: { gemini: true } }),
  }));
  await page.route('**/api/ai/quota', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, remaining: 20, limit: 20 }),
  }));
}

async function openConsult(page) {
  // در حالت مشاوره، استپر عمداً هر بار فقط یک پرسش نشان می‌دهد (پرسش بعدی بر
  // پایهٔ پاسخ قبلی از مدل می‌آید)؛ استپر چندپرسشی در حالت تحقیق رخ می‌دهد،
  // پس هر سه آزمون در همین حالت اجرا می‌شوند.
  await page.goto('/#/assistant/research', { waitUntil: 'domcontentloaded' });
  const composer = page.locator('textarea.ai-input');
  await expect(composer).toBeVisible();
  return composer;
}

async function askInitialQuestion(page, composer) {
  await composer.fill('می‌خواهم وجه قراردادم را مطالبه کنم؛ از کجا شروع کنم؟');
  await page.getByTestId('assistant-send').click();
  await expect(page.getByRole('button', { name: 'بله', exact: true })).toBeVisible();
}

test('انتخاب پاسخ همان لحظه به‌صورت حباب در چت می‌نشیند، پیش از پاسخ مدل', async ({ page }) => {
  await mockGuest(page);
  const requests = [];
  await page.route('**/api/ai/assistant', async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(NEED_INFO) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: 'ready', text: READY_REPLY, questions: [], questionOptions: [], notes: [], sources: [] }) });
  });

  const composer = await openConsult(page);
  await askInitialQuestion(page, composer);

  // پاسخ پرسش اول: هنوز هیچ درخواستی به مدل نرفته، ولی زوج حباب در چت هست.
  await page.getByRole('button', { name: 'بله', exact: true }).click();
  await expect(page.locator('.ai-log .ai-msg-ai').filter({ hasText: Q1 })).toHaveCount(1);
  await expect(page.locator('.ai-log .ai-msg-user').filter({ hasText: /^بله/u })).toHaveCount(1);
  await expect.poll(() => requests.length).toBe(1);
  // استپر به پرسش دوم رفته است، نه اینکه منتظر مدل بماند.
  await expect(page.locator('.ai-question-progress')).toHaveText('پرسش ۲ از ۲');
  await expect(page.getByRole('button', { name: 'ده میلیون تومان', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'ده میلیون تومان', exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(page.getByText(/با توجه به پاسخ‌های تکمیلی/)).toBeVisible();
  await expect(page.locator('.ai-log .ai-msg-user').filter({ hasText: /^ده میلیون تومان/u })).toHaveCount(1);
  // هر زوج دقیقاً یک‌بار در چت هست؛ بدون دوباره‌نمایی در استپر.
  await expect(page.locator('.ai-log .ai-msg-ai').filter({ hasText: Q2 })).toHaveCount(1);
  await expect(page.locator('.ai-answered-list')).toHaveCount(0);
});

test('شکست ارسال: انتخاب‌ها در چت می‌مانند و دکمهٔ ارسال دوباره برمی‌گردد', async ({ page }) => {
  await mockGuest(page);
  const requests = [];
  await page.route('**/api/ai/assistant', async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(NEED_INFO) });
      return;
    }
    if (requests.length === 2) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'PROVIDER_ERROR' }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: 'ready', text: READY_REPLY, questions: [], questionOptions: [], notes: [], sources: [] }) });
  });

  const composer = await openConsult(page);
  await askInitialQuestion(page, composer);
  await page.getByRole('button', { name: 'بله', exact: true }).click();
  await page.getByRole('button', { name: 'ده میلیون تومان', exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);

  // پس از شکست: هر دو پاسخ هنوز در چت‌اند و استپر با دکمهٔ تلاش دوباره برگشته است.
  await expect(page.locator('.ai-log .ai-msg-user').filter({ hasText: /^بله/u })).toHaveCount(1);
  await expect(page.locator('.ai-log .ai-msg-user').filter({ hasText: /^ده میلیون تومان/u })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'ارسال پاسخ‌های ثبت‌شده' })).toBeVisible();
  await expect(page.getByText(/با توجه به پاسخ‌های تکمیلی/)).toHaveCount(0);

  await page.getByRole('button', { name: 'ارسال پاسخ‌های ثبت‌شده' }).click();
  await expect.poll(() => requests.length).toBe(3);
  await expect(page.getByText(/با توجه به پاسخ‌های تکمیلی/)).toBeVisible();
  // تلاش دوباره زوج‌ها را تکرار نکرده است.
  await expect(page.locator('.ai-log .ai-msg-user').filter({ hasText: /^بله/u })).toHaveCount(1);
});

test('بازکردن دوباره Thread: استپر از پرسش بی‌پاسخ ادامه می‌یابد', async ({ page }) => {
  await page.route('**/api/me', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, user: { id: 1, email: 'user@example.test', displayName: 'کاربر آزمون', roles: [], profile: {} } }),
  }));
  await page.route('**/api/access-settings', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ registrationRequired: true }),
  }));
  await page.route('**/api/ai/status', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, configured: true, audioAvailable: false, providers: { gemini: true } }),
  }));
  await page.route('**/api/ai/quota', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, remaining: 20, limit: 20 }),
  }));
  // رشتهٔ ذخیره‌شده: پرسش اول پاسخ داده شده (همراه شناسهٔ پرسش در فراداده)،
  // پرسش دوم هنوز بی‌پاسخ است؛ پیام need_info هنوز آخرین پیام دستیار است.
  await page.route('**/api/ai/threads/7/messages', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          messages: [
            { role: 'user', content: 'می‌خواهم وجه قراردادم را مطالبه کنم؛ از کجا شروع کنم؟', metadata: {}, created_at: '2026-12-02T00:00:00.000Z' },
            { role: 'ai', content: '', metadata: { mode: 'research', status: 'need_info', questionOptions: NEED_INFO.questionOptions }, created_at: '2026-12-02T00:01:00.000Z' },
            { role: 'ai', content: Q1, metadata: {}, created_at: '2026-12-02T00:02:00.000Z' },
            { role: 'user', content: 'بله', metadata: { followupQuestion: Q1, followupQuestionKey: 'قراردادشماکتبیاست' }, created_at: '2026-12-02T00:03:00.000Z' },
          ],
        }),
      });
      return;
    }
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });
  const requests = [];
  await page.route('**/api/ai/assistant', async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: 'ready', text: READY_REPLY, questions: [], questionOptions: [], notes: [], sources: [] }) });
  });

  await page.goto('/#/assistant/research?thread=7', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('textarea.ai-input')).toBeVisible();
  // زوج ذخیره‌شده دوباره در چت هست و استپر مستقیم سراغ پرسش دوم رفته است.
  await expect(page.locator('.ai-log .ai-msg-ai').filter({ hasText: Q1 })).toHaveCount(1);
  await expect(page.locator('.ai-log .ai-msg-user').filter({ hasText: /^بله/u })).toHaveCount(1);
  await expect(page.locator('.ai-question-progress')).toHaveText('پرسش ۲ از ۲');
  await expect(page.getByRole('button', { name: 'ده میلیون تومان', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'ده میلیون تومان', exact: true }).click();
  await expect.poll(() => requests.length).toBe(1);
  await expect(page.getByText(/با توجه به پاسخ‌های تکمیلی/)).toBeVisible();
});
