import { test, expect } from '@playwright/test';

// e2e رفع تایم‌اوت کارهای طولانی (واقعهٔ ۰۰:۵۳، ۲ دسامبر ۲۰۲۶): پیوست‌ها پیش‌تر
// به مسیر غیراستریم با XHR ‏۶۵ ثانیه‌ای می‌رفتند که زمانِ آپلود را هم می‌خورد؛
// حالا به مسیر استریم با XHR می‌روند و تایمرِ پاسخ فقط پس از کامل‌شدن آپلود
// شروع می‌شود. همهٔ پاسخ‌های سرور در این فایل mock هستند؛ هوش مصنوعی تولید
// صدا زده نمی‌شود.

async function enableGuestAssistant(page) {
  await page.route('**/api/me', (route) => route.fulfill({
    status: 401,
    contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: 'UNAUTHENTICATED' }),
  }));
  await page.route('**/api/access-settings', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ registrationRequired: false }),
  }));
  await page.route('**/api/ai/status', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ configured: true, providers: { openai: false, gemini: false, groq: false, cloudflareWorkersAI: true, cloudflareWorkersAIBinding: true } }),
  }));
}

const sseBody = (events) => events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`).join('');

test('پیوست به مسیر استریم می‌رود و پاسخِ تدریجی نمایش داده می‌شود، نه غیراستریم', async ({ page }) => {
  await enableGuestAssistant(page);
  const hits = [];
  let streamContentType = '';
  let streamBody = '';

  await page.route('**/api/ai/assistant/stream', async (route) => {
    hits.push('stream');
    streamContentType = route.request().headers()['content-type'] || '';
    streamBody = route.request().postDataBuffer()?.toString('utf8') || '';
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sseBody([
        ['progress', { stage: 'research', message: 'در حال جست‌وجوی منابع حقوقی…' }],
        ['delta', { text: 'پاسخ آزمایشی بر پایهٔ لایحهٔ پیوست تنظیم شد.' }],
        ['done', { ok: true, status: 'ready', text: 'پاسخ آزمایشی بر پایهٔ لایحهٔ پیوست تنظیم شد.', questions: [], notes: [] }],
      ]),
    });
  });
  // اگر مسیر غیراستریم صدا زده شود، آزمون باید بمیرد: درخواست را ثبت و ۵۰۰ بده.
  await page.route('**/api/ai/assistant', async (route) => {
    hits.push('non-stream');
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'AI_UNAVAILABLE' }) });
  });

  await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
  const composer = page.locator('textarea.ai-input');
  await expect(composer).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles({
    name: 'defense.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7\nلایحه دفاعیه آزمایشی\n%%EOF'),
  });
  await expect(page.getByText('defense.pdf')).toBeVisible();

  await composer.fill('لایحه دفاعیه مستند و مستدل در پاسخ به تجدیدنظرخواهی تنظیم کنید.');
  await page.getByTestId('assistant-send').click();

  await expect(page.getByText('پاسخ آزمایشی بر پایهٔ لایحهٔ پیوست تنظیم شد.')).toBeVisible();
  expect(hits).toEqual(['stream']);
  expect(streamContentType).toContain('multipart/form-data');
  expect(streamBody).toContain('name="files"; filename="defense.pdf"');
});

test('رگرسیون: بدون پیوست، شکستِ استریم پیش از نخستین تکه به غیراستریم ۶۵ ثانیه‌ای برمی‌گردد', async ({ page }) => {
  await enableGuestAssistant(page);
  const hits = [];

  await page.route('**/api/ai/assistant/stream', async (route) => {
    hits.push('stream');
    await route.abort('failed');
  });
  await page.route('**/api/ai/assistant', async (route) => {
    hits.push('non-stream');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, status: 'ready', text: 'پاسخ از مسیر غیراستریم رسید.', questions: [], notes: [] }),
    });
  });

  await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
  const composer = page.locator('textarea.ai-input');
  await expect(composer).toBeVisible();
  await composer.fill('شرایط فسخ قرارداد اجاره چیست؟');
  await page.getByTestId('assistant-send').click();

  await expect(page.getByText('پاسخ از مسیر غیراستریم رسید.')).toBeVisible();
  expect(hits).toEqual(['stream', 'non-stream']);
});

test('تایم‌اوت بیکاری استریم پس از ۴۵ ثانیه خطای تایم‌اوت نشان می‌دهد', async ({ page }) => {
  test.setTimeout(120_000);
  await enableGuestAssistant(page);

  await page.route('**/api/ai/assistant/stream', async (route) => {
    // ۵۰ ثانیه هیچ بایتی نمی‌رسد؛ تایمر بیکاری ۴۵ ثانیه‌ای باید پیش از آن قطع کند.
    await new Promise((resolve) => setTimeout(resolve, 50_000));
    try {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: sseBody([['done', { ok: true, status: 'ready', text: 'دیر رسید.', questions: [], notes: [] }]]),
      });
    } catch { /* مرورگر تا آن زمان قطع کرده است */ }
  });

  await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
  const composer = page.locator('textarea.ai-input');
  await expect(composer).toBeVisible();
  await composer.fill('شرایط فسخ قرارداد اجاره چیست؟');
  await page.getByTestId('assistant-send').click();

  await expect(page.getByText('زمان انتظار برای پاسخ سرور به پایان رسید.')).toBeVisible({ timeout: 60_000 });
});

test('قطع مرورگر وسط استریم، صفحه را خراب نمی‌کند', async ({ page }) => {
  await enableGuestAssistant(page);

  await page.route('**/api/ai/assistant/stream', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    try {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: sseBody([['delta', { text: 'بخشی از پاسخ…' }], ['done', { ok: true, status: 'ready', text: 'بخشی از پاسخ…', questions: [], notes: [] }]]),
      });
    } catch { /* صفحه تا آن زمان رفته است */ }
  });

  await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
  const composer = page.locator('textarea.ai-input');
  await expect(composer).toBeVisible();
  await composer.fill('شرایط فسخ قرارداد اجاره چیست؟');
  await page.getByTestId('assistant-send').click();
  await page.waitForTimeout(1_000);
  await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('textarea.ai-input')).toBeVisible();
});
