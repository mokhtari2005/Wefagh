import { test, expect } from '@playwright/test';

async function enableGuestDocumentAssistant(page) {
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
    body: JSON.stringify({ configured: true, providers: { cloudflareWorkersAI: true, cloudflareWorkersAIBinding: true } }),
  }));
}

test('تنظیم سند، مدارک را همراه خواسته کاربر به مسیر پردازش پیوست می‌فرستد', async ({ page }) => {
  await enableGuestDocumentAssistant(page);
  let uploadBody = '';
  let uploadContentType = '';

  await page.route('**/api/ai/assistant', async (route) => {
    uploadBody = route.request().postDataBuffer()?.toString('utf8') || '';
    uploadContentType = route.request().headers()['content-type'] || '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        status: 'ready',
        text: 'پیش‌نویس آزمایشی بر پایه مدارک بارگذاری‌شده تنظیم شد.',
        questions: [],
        notes: ['شماره دادنامه باید پیش از ثبت نهایی با اصل رأی تطبیق داده شود.'],
      }),
    });
  });

  await page.goto('/#/assistant/doc/petition', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'دادخواست حقوقی' })).toBeVisible();

  await expect(page.locator('input[type="file"]')).toBeAttached();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'judgment.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7\nآزمون پیوست دادنامه\n%%EOF'),
  });
  await expect(page.getByText('judgment.pdf')).toBeVisible();

  const request = 'تنظیم دادخواست مطالبه وجه بر اساس دادنامه و رسیدهای پیوست و درخواست خسارت تأخیر تأدیه در صورت وجود مبنای قانونی.';
  await page.locator('textarea[name="requestedDocument"]').fill(request);
  await page.locator('textarea[name="baseInfo"]').fill('من وکیل خواهان هستم.');
  await page.getByRole('button', { name: 'استخراج اطلاعات مدارک و تنظیم پیش‌نویس' }).click();

  await expect(page.getByText('پیش‌نویس آزمایشی بر پایه مدارک بارگذاری‌شده تنظیم شد.')).toBeVisible();
  expect(uploadContentType).toContain('multipart/form-data');
  expect(uploadBody).toContain('name="files"; filename="judgment.pdf"');
  expect(uploadBody).toContain(request);
  expect(uploadBody).toContain('من وکیل خواهان هستم.');
  expect(uploadBody).toContain('هرگز حدس نزن');
});

test('سقف حجم فایل متنی با محدودیت استخراج متن سمت سرور هماهنگ است', async ({ page }) => {
  await enableGuestDocumentAssistant(page);
  await page.goto('/#/assistant/doc/petition', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('input[type="file"]')).toBeAttached();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'oversized.txt',
    mimeType: 'text/plain',
    buffer: Buffer.alloc(513 * 1024, 'x'),
  });
  await expect(page.getByText(/نباید از ۵۱۲ کیلوبایت بیشتر باشد/u)).toBeVisible();
  await expect(page.locator('.ai-attachment-name').filter({ hasText: 'oversized.txt' })).toHaveCount(0);
});
