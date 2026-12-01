// آزمون e2e باگ اسکرول ویزارد دستیار — فقط روی سرور استاتیک محلی، هرگز روی تولید:
//   python3 -m http.server 8080 --directory site
//   PLAYWRIGHT_BASE_URL=http://localhost:8080 npx playwright test e2e/assistant-wizard-scroll.spec.js
// viewport موبایل (۳۹۰ پیکسل، مثل آیفون) تا چیدمان موبایل واقعاً بررسی شود.
//
// باگ (پیش از رفع): پس از هر پاسخ ویزارد، renderLog با
// stream.scrollIntoView({ block: 'center' }) صفحه را به میانهٔ گفت‌وگو می‌برد؛
// وقتی جریان بلندتر از نماست، تازه‌ترین پیام، ورودی مرحله و نوار ارسال زیر نما
// می‌مانند و کاربر باید دستی به پایین اسکرول کند.
// رفع: انتهای گفت‌وگو به انتهای نما می‌رود (اسکرول داخلی کادر + اسکرول صفحه تا
// نوار ارسال)؛ پس از هر پاسخ، نما دقیقاً روی پایین می‌ایستد.
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'https://mokhtari.ir';
const isLocal = baseURL.includes('localhost') || baseURL.includes('127.0.0.1');
test.skip(!isLocal, 'این آزمون فقط روی سرور استاتیک محلی اجرا می‌شود');

const LONG_REPLY = 'پاسخ آزمایشی دستیار برای بررسی چیدمان و اسکرول. '
  + 'این یک جمع‌بندی مشورتی نسبتاً بلند است تا جریان گفت‌وگو به‌اندازه‌ای بلند شود که کادر گفت‌وگو واقعاً قابل‌اسکرول باشد. '.repeat(6)
  + 'بر اساس توضیحات شما، می‌توانید دادخواستی برای مطالبه وجه تنظیم کنید؛ مهلت‌ها و مرجع صالح باید بررسی شود.';

async function mockGuest(page, assistantHandler) {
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
  await page.route('**/api/ai/assistant', assistantHandler);
}

function mockReadyReply(page) {
  return mockGuest(page, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, status: 'ready', text: LONG_REPLY, questions: [], questionOptions: [], notes: [], sources: [] }),
  }));
}

async function openConsult(page) {
  await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.ai-composer textarea.ai-input')).toBeVisible();
}

// موقعیت اسکرول صفحه و کادر گفت‌وگو + جای تازه‌ترین پیام و نوار ارسال در نما.
async function measure(page) {
  return page.evaluate(() => {
    const stream = document.querySelector('.ai-stream');
    const log = document.querySelector('.ai-log');
    const last = log?.lastElementChild;
    const composer = document.querySelector('.ai-composer');
    const wizardInput = document.querySelector('.ai-wizard-chat .ai-party-input');
    const rect = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom) };
    };
    return {
      innerH: window.innerHeight,
      winScrollY: Math.round(window.scrollY),
      docScrollH: document.documentElement.scrollHeight,
      bottomTarget: Math.round(document.documentElement.scrollHeight - window.innerHeight),
      streamAtBottom: stream ? Math.round(stream.scrollTop + stream.clientHeight) >= Math.round(stream.scrollHeight) - 1 : null,
      lastMsg: rect(last),
      composer: rect(composer),
      wizardInput: rect(wizardInput),
    };
  });
}

// نما باید روی پایین باشد: اسکرول صفحه برابر ته سند، نوار ارسال چسبیده به ته
// نما، تازه‌ترین پیام و ورودی ویزارد داخل نما.
function expectPinnedToBottom(m) {
  expect(m.winScrollY).toBeGreaterThanOrEqual(m.bottomTarget - 2);
  expect(m.winScrollY).toBeLessThanOrEqual(m.bottomTarget + 2);
  expect(m.composer.bottom).toBeGreaterThanOrEqual(m.innerH - 2);
  expect(m.composer.bottom).toBeLessThanOrEqual(m.innerH + 2);
  expect(m.lastMsg.bottom).toBeLessThanOrEqual(m.innerH);
  if (m.wizardInput) {
    expect(m.wizardInput.top).toBeGreaterThanOrEqual(0);
    expect(m.wizardInput.bottom).toBeLessThanOrEqual(m.innerH);
  }
}

async function startWizard(page) {
  await mockReadyReply(page);
  await openConsult(page);
  await page.locator('.ai-composer textarea.ai-input').fill('مدیر ساختمان شارژ پرداخت‌نشده را مطالبه می‌کند؛ برای تنظیم دادخواست چه باید کرد؟');
  await page.getByTestId('assistant-send').click();
  await expect(page.locator('.ai-msg-ai .ai-text').last()).toBeVisible();
  await page.waitForTimeout(1200);
  await page.locator('.ai-accept-consultation').click();
  await page.waitForTimeout(1200);
  await page.locator('.assistant-document-card').first().click();
  await expect(page.locator('.ai-wizard-chat .ai-party-input').first()).toBeVisible();
  await page.waitForTimeout(1200);
}

test('پس از هر پاسخ ویزارد، نما روی پایین می‌ماند؛ تازه‌ترین پیام و ورودی دیده می‌شوند', async ({ page }) => {
  await startWizard(page);
  expectPinnedToBottom(await measure(page));

  const answers = ['علی رضایی', 'تهران، خیابان ولیعصر، پلاک ۱۰', 'محمد حسینی', 'تهران، خیابان آزادی، پلاک ۲۰'];
  for (const answer of answers) {
    const input = page.locator('.ai-wizard-chat .ai-party-input').first();
    await input.click();
    await input.fill(answer);
    await page.getByRole('button', { name: 'مرحله بعد' }).first().click();
    // اسکرول نرم باید بنشیند تا موقعیت نهایی سنجیده شود.
    await page.waitForTimeout(1500);
    expectPinnedToBottom(await measure(page));
  }
});

test('پاسخ عادی مشاوره هم نما را به پایین می‌برد، نه وسط گفت‌وگو', async ({ page }) => {
  await mockReadyReply(page);
  await openConsult(page);
  await page.locator('.ai-composer textarea.ai-input').fill('ماده ۱۰ قانون مدنی چیست؟');
  await page.getByTestId('assistant-send').click();
  await expect(page.locator('.ai-msg-ai .ai-text').last()).toBeVisible();
  await page.waitForTimeout(1500);
  const m = await measure(page);
  expect(m.winScrollY).toBeGreaterThanOrEqual(m.bottomTarget - 2);
  expect(m.winScrollY).toBeLessThanOrEqual(m.bottomTarget + 2);
  expect(m.composer.bottom).toBeGreaterThanOrEqual(m.innerH - 2);
  expect(m.lastMsg.bottom).toBeLessThanOrEqual(m.innerH);
});

test('تکرار پرسش تکمیلی: پس از خطای ارسال، خلاصهٔ داخلی در کادر ورودی نمی‌ماند', async ({ page }) => {
  const question = 'آیا گزارش اولیه کلانتری یا تشکیل پرونده قضایی در جریان است؟';
  let calls = 0;
  await mockGuest(page, (route) => {
    calls += 1;
    if (calls === 1) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        ok: true, status: 'need_info', text: '',
        questionOptions: [{ question, options: ['بله، پرونده تشکیل شده است', 'خیر، هنوز تشکیل نشده است'], allowOther: true }],
        questions: [], sources: [],
      }) });
    }
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'AI_UNAVAILABLE' }) });
  });
  await openConsult(page);
  await page.locator('.ai-composer textarea.ai-input').fill('در یک درگیری، طرف مقابل شکایت کرده است؛ چه کار کنم؟');
  await page.getByTestId('assistant-send').click();
  await expect(page.locator('.ai-question-text')).toBeVisible();
  await page.getByRole('button', { name: 'بله، پرونده تشکیل شده است' }).click();
  await page.waitForTimeout(2000);
  // پرسش فقط یک‌بار در حباب‌های گفت‌وگو دیده می‌شود…
  const bubbles = await page.locator('.ai-log .ai-msg .ai-text').allTextContents();
  expect(bubbles.filter((text) => text.includes('گزارش اولیه کلانتری'))).toHaveLength(1);
  // …و خلاصهٔ «پاسخ: …» در کادر ورودی باقی نمانده است.
  await expect(page.locator('.ai-composer textarea.ai-input')).toHaveValue('');
});
