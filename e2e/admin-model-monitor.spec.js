import { test, expect } from '@playwright/test';

// بخش «پایش و ارزیابی مدل‌های هوش مصنوعی» در پنل مدیریت.
// همهٔ مسیرهای API موک می‌شوند؛ صفحه از سرور محلی (dev:site) یا baseURL خوانده می‌شود.
// اجرای دستی آزمون هم موک است — هیچ تماس زنده‌ای با Gemini انجام نمی‌شود.

const registryPayload = {
  ok: true,
  activeModel: 'gemini-3.5-flash-lite',
  models: [
    {
      id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', provider: 'google', role: 'baseline', roleLabel: 'خط مبنا',
      apiModelId: 'gemini-3.5-flash-lite',
      freeTier: { status: 'free', statusLabel: 'رایگان', source: 'Google Gemini API pricing page', checkedAt: '2026-12-01' },
      capabilities: { grounding: true, audioIn: false, audioOut: false, liveApi: false },
      activationNotes: [],
    },
    {
      id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', provider: 'google', role: 'candidate', roleLabel: 'نامزد ارزیابی',
      apiModelId: 'gemini-4-hydrogen',
      freeTier: { status: 'free', statusLabel: 'رایگان', source: 'Google Gemini API pricing page', checkedAt: '2026-12-01' },
      capabilities: { grounding: null, audioIn: true, audioOut: false, liveApi: false },
      activationNotes: ['افزودن به FREE_TIER_TEXT_MODELS در worker/src/ai/gemini.js'],
    },
  ],
  probes: null,
  radarConfigured: false,
  reportsUrl: '/data/model-eval-reports/index.json',
  note: 'مدل فعال تغییر نکرده است.',
};

const historyPayload = {
  version: 1,
  updatedAt: '2026-12-01T00:00:00.000Z',
  runs: [{
    id: 'live-2026-12-01T00-00-00-assistant-gemini-3.5-flash-lite',
    runAt: '2026-12-01T00:00:00.000Z', mode: 'live', live: true,
    modelId: 'gemini-3.5-flash-lite', modelName: 'Gemini 3.5 Flash-Lite',
    suite: 'assistant', qualityScore: 82, questionsTotal: 3, errorRate: 0,
    file: 'live-2026-12-01T00-00-00-assistant-gemini-3.5-flash-lite.json',
  }],
};

const runReportPayload = {
  ok: true,
  report: {
    id: 'live-test-run',
    runAt: '2026-12-01T00:00:00.000Z',
    mode: 'live', live: true,
    modelId: 'gemini-4-hydrogen', modelName: 'Gemini 4 Hydrogen', suite: 'assistant',
    questionsTotal: 3,
    summary: { qualityScore: 78, questionsDone: 3, questionsTotal: 3, fabricatedTotal: 0, avgMs: 2100, maxMs: 3400, errorRate: 0, failures: [] },
    ftsGate: { passed: true, missing: [] },
    gate: {
      passed: false,
      recommendation: 'پیشنهاد نمی‌شود — هنوز همهٔ شرط‌ها پاس نشده‌اند.',
      conditions: [
        { key: 'assistant', label: 'عبور از آزمون‌های ثابت حقوقی دستیار', pass: true, detail: 'امتیاز ۷۸ از ۱۰۰' },
        { key: 'ftsGate', label: 'عبور از دروازه کیفی FTS', pass: true, detail: 'همهٔ مواد بازیابی شدند.' },
      ],
    },
    note: 'گزارش در پایگاه داده ذخیره نشد.',
  },
};

async function mockAdmin(page) {
  // catch-all اول ثبت می‌شود تا موک‌های خاص (که بعد ثبت می‌شوند) اولویت بگیرند.
  await page.route('**/api/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }),
  }));
  await page.route('**/api/me', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, user: { id: 1, email: 'admin@example.test', displayName: 'مدیر آزمون', roles: ['admin'], profile: {} } }),
  }));
  await page.route('**/api/access-settings', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ registrationRequired: true }),
  }));
  await page.route('**/api/admin/model-monitor', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(registryPayload),
  }));
  await page.route('**/api/admin/model-monitor/run', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(runReportPayload),
  }));
  await page.route('**/api/admin/diagnostics', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, items: [], openCount: 0 }),
  }));
  await page.route('**/api/admin/diagnostics/repair/status', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, configured: false }),
  }));
  await page.route('**/api/admin/assistant-audits', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, items: [] }),
  }));
  await page.route('**/data/model-eval-reports/index.json', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(historyPayload),
  }));
}

async function openServicesView(page) {
  await page.goto('/#/admin');
  await expect(page.getByRole('heading', { name: 'پنل مدیریت محتوا' })).toBeVisible();
  // بخش پایش مدل‌ها داخل نمای «سلامت و عیب‌یابی» است (دکمه منو، نه کارت داشبورد).
  await page.locator('button[data-admin-target="services"]').click();
}

test('بخش پایش مدل‌ها: جدول مقایسه و گزارش‌های قبلی نمایش داده می‌شوند', async ({ page }) => {
  await mockAdmin(page);
  await openServicesView(page);

  const fold = page.locator('details.diagnostics-fold', { hasText: 'پایش و ارزیابی مدل‌های هوش مصنوعی' });
  await expect(fold).toHaveCount(1);
  await fold.locator('summary').click();
  await page.getByRole('button', { name: 'به‌روزرسانی جدول مقایسه' }).click();

  const table = page.locator('table.admin-table').first();
  await expect(table).toContainText('gemini-3.5-flash-lite');
  await expect(table).toContainText('gemini-4-hydrogen');
  await expect(table).toContainText('خط مبنا');
  await expect(table).toContainText('نامزد ارزیابی');
  // گزارش قبلی (موک‌شده) در بخش روند کیفیت دیده می‌شود.
  await expect(page.locator('table.admin-table').nth(1)).toContainText('Gemini 3.5 Flash-Lite');
});

test('بخش پایش مدل‌ها: اجرای دستی آزمون گزارش و دروازه تصمیم را نشان می‌دهد', async ({ page }) => {
  await mockAdmin(page);
  await openServicesView(page);

  const fold = page.locator('details.diagnostics-fold', { hasText: 'پایش و ارزیابی مدل‌های هوش مصنوعی' });
  await fold.locator('summary').click();
  await page.getByRole('button', { name: 'به‌روزرسانی جدول مقایسه' }).click();
  await page.getByRole('button', { name: 'اجرای دستی آزمون' }).click();

  await expect(page.getByText('گزارش آزمون — Gemini 4 Hydrogen')).toBeVisible();
  await expect(page.getByText('امتیاز کیفی: 78 از ۱۰۰')).toBeVisible();
  await expect(page.getByText('دروازه FTS: پاس شد')).toBeVisible();
  await expect(page.getByText('دانلود گزارش JSON')).toBeVisible();
});
