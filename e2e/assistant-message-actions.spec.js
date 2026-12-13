import { test, expect } from '@playwright/test';

const REPLY = 'برای مطالبه شارژ ساختمان، ابتدا اظهارنامه رسمی با مهلت مشخص ارسال شود و سپس دادخواست مطالبه به دادگاه صالح تقدیم گردد.';
const QUESTION = 'مدیر ساختمان می‌خواهد شارژ پرداخت‌نشده یکی از واحدها را مطالبه کند؛ چه اقدامی باید انجام دهد؟';

async function enableLoggedInAssistant(page, { failAiMessagePost = false, threadMessages = null } = {}) {
  await page.route('**/api/me', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, user: { id: 1 } }),
  }));
  await page.route('**/api/access-settings', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ registrationRequired: true }),
  }));
  await page.route('**/api/ai/status', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ configured: true, audioAvailable: false }),
  }));
  await page.route('**/api/ai/quota', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ remaining: 19, limit: 20 }),
  }));
  await page.route('**/api/ai/assistant', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ok: true, status: 'ready', text: REPLY, questions: [], questionOptions: [], notes: [], sources: [], suggestedDocType: 'letter', knownFields: {},
    }),
  }));
  await page.route('**/api/ai/threads', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, thread: { id: 7, title: QUESTION.slice(0, 60), created_at: '2026-12-02T00:00:00.000Z', updated_at: '2026-12-02T00:00:00.000Z' } }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, threads: [{ id: 7, title: QUESTION.slice(0, 60), created_at: '2026-12-02T00:00:00.000Z', updated_at: '2026-12-02T00:00:00.000Z' }] }),
    });
  });
  const storedMessages = threadMessages ?? [
    { role: 'user', content: QUESTION, metadata: {}, created_at: '2026-12-02T00:00:00.000Z' },
    { role: 'ai', content: REPLY, metadata: { mode: 'consult', status: 'ready' }, created_at: '2026-12-02T00:00:01.000Z' },
  ];
  const posted = [];
  await page.route('**/api/ai/threads/7/messages', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, messages: storedMessages }),
      });
      return;
    }
    const payload = route.request().postDataJSON();
    posted.push(payload);
    // شبیه‌سازی ذخیرهٔ جزئی: پیام کاربر ذخیره می‌شود، پیام دستیار نه.
    if (failAiMessagePost && payload?.role === 'ai' && posted.filter((m) => m.role === 'ai').length === 1) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'DB_ERROR' }) });
      return;
    }
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });
  return posted;
}

async function sendConsultationQuestion(page) {
  await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
  const composer = page.locator('textarea.ai-input');
  await expect(composer).toBeVisible();
  await composer.fill(QUESTION);
  await page.getByTestId('assistant-send').click();
  await expect(page.getByText(REPLY)).toBeVisible();
}

test('کپی پاسخ واقعاً متن را در clipboard می‌گذارد و ستاره پس از رفرش و در سوابق می‌ماند', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await enableLoggedInAssistant(page);
  await sendConsultationQuestion(page);

  const copyBtn = page.getByTestId('assistant-copy-reply');
  await expect(copyBtn).toBeVisible();
  await copyBtn.click();
  await expect(copyBtn).toHaveText('کپی شد ✓');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(REPLY);

  const saveBtn = page.getByTestId('assistant-save-reply');
  await expect(saveBtn).toHaveText('☆ ذخیره پاسخ');
  await saveBtn.click();
  await expect(saveBtn).toHaveText('★ ذخیره شد');

  // رفرش و بازگشت به همان رشته: ستاره باید از localStorage بازیابی شود.
  await page.goto('/#/assistant/consult?thread=7', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText(REPLY)).toBeVisible();
  await expect(page.getByTestId('assistant-save-reply')).toHaveText('★ ذخیره شد');

  // صفحهٔ سوابق: پاسخ در «پاسخ‌های ذخیره‌شده» هست و حذف از آنجا ستاره را برمی‌دارد.
  await page.goto('/#/assistant/history', { waitUntil: 'domcontentloaded' });
  const savedList = page.locator('.ai-saved-list');
  await expect(savedList.getByText(REPLY.slice(0, 40))).toBeVisible();
  await page.getByRole('button', { name: /^حذف پاسخ ذخیره‌شده: / }).click();
  await expect(savedList.getByText(REPLY.slice(0, 40))).toHaveCount(0);
  await expect(page.getByText('هنوز پاسخی ذخیره نشده است.')).toBeVisible();

  await page.goto('/#/assistant/consult?thread=7', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('assistant-save-reply')).toHaveText('☆ ذخیره پاسخ');
});

test('خطای ذخیرهٔ خودکار دکمهٔ تلاش دوباره می‌آورد و تلاش دوباره پیام تکراری نمی‌سازد', async ({ page }) => {
  const posted = await enableLoggedInAssistant(page, {
    failAiMessagePost: true,
    // ذخیرهٔ جزئی واقعی: پیام کاربر در رشته هست، پیام دستیار نه.
    threadMessages: [{ role: 'user', content: QUESTION, metadata: {}, created_at: '2026-12-02T00:00:00.000Z' }],
  });
  await sendConsultationQuestion(page);

  await expect(page.getByText('پاسخ نمایش داده شد، اما ذخیرهٔ آن در تاریخچه انجام نشد.')).toBeVisible();
  const retryBtn = page.getByRole('button', { name: 'تلاش دوباره برای ذخیره' });
  await expect(retryBtn).toBeVisible();
  // نوبت اول: پیام کاربر ذخیره شد و پیام دستیار نه.
  expect(posted.filter((m) => m.role === 'user')).toHaveLength(1);
  expect(posted.filter((m) => m.role === 'ai')).toHaveLength(1);

  await retryBtn.click();
  await expect(page.getByText('ذخیره در تاریخچه انجام شد.')).toBeVisible();
  await expect(retryBtn).toBeHidden();
  // تلاش دوباره فقط پیام دستیار را فرستاد؛ پیام کاربر تکراری نشد.
  expect(posted.filter((m) => m.role === 'user')).toHaveLength(1);
  expect(posted.filter((m) => m.role === 'ai')).toHaveLength(2);
});
