import { test, expect } from '@playwright/test';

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

test('مشاوره مرحله‌ای پرسش تکمیلی می‌پرسد و سابقه را در نوبت بعد حفظ می‌کند', async ({ page }) => {
  await enableGuestAssistant(page);
  const requests = [];

  await page.route('**/api/ai/assistant', async (route) => {
    const payload = route.request().postDataJSON();
    requests.push(payload);

    if (requests.length === 1) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          status: 'need_info',
          text: '',
          // همان موضوع پرسش انتخابی با عبارت‌بندی متفاوت؛ نباید کادر پاسخ دستی جداگانه بسازد.
          questions: ['آیا میان طرفین قرارداد مکتوبی تنظیم شده است؟'],
          questionOptions: [{
            question: 'آیا توافق یا قرارداد کتبی میان طرفین وجود دارد؟',
            options: ['بله', 'خیر'],
            allowOther: true,
          }],
          notes: [],
        }),
      });
      return;
    }

    if (requests.length === 2) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          status: 'need_info',
          text: 'این متن مقدماتی نباید نمایش داده شود.',
          questions: ['آیا مطالبه رسمی قبلاً به مالک ابلاغ شده است؟'],
          questionOptions: [{ question: 'آیا مطالبه رسمی قبلاً به مالک ابلاغ شده است؟', options: ['بله', 'خیر'], allowOther: true }],
          notes: [],
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        status: 'ready',
        text: 'با توجه به پاسخ‌های تکمیلی، ابتدا سمت متعهد، مفاد قرارداد و صورت‌ریز هزینه‌های مشترک بررسی شود. سپس مدیر ساختمان می‌تواند با رعایت تشریفات مقرر در قانون تملک آپارتمان‌ها، مطالبه رسمی را پیگیری کند.',
        questions: [],
        questionOptions: [],
        notes: [],
        sources: [],
        suggestedDocType: 'letter',
        knownFields: {},
      }),
    });
  });

  await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
  // تکرار سوم: بنر سبز حالت حذف شده و عنوان «مشاوره حقوقی هوشمند» جایی در
  // پوستهٔ چت نیست؛ دیده‌شدن ورودی چت نشانهٔ بازشدن مسیر است.
  const composer = page.locator('textarea.ai-input');
  await expect(composer).toBeVisible();
  const initialQuestion = 'مدیر ساختمان می‌خواهد شارژ پرداخت‌نشده یکی از واحدها را مطالبه کند؛ چه اقدامی باید انجام دهد؟';
  await composer.fill(initialQuestion);
  await page.getByTestId('assistant-send').click();

  await expect(page.getByText('برای انتخاب مسیر حقوقی مناسب، ابتدا باید وضعیت قرارداد روشن شود.')).toHaveCount(0);
  await expect(page.getByText('آیا توافق یا قرارداد کتبی میان طرفین وجود دارد؟')).toBeVisible();
  await expect(page.getByText('آیا میان طرفین قرارداد مکتوبی تنظیم شده است؟')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'پاسخ آزاد به این پرسش' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'خیر', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'بله', exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(page.getByText('آیا مطالبه رسمی قبلاً به مالک ابلاغ شده است؟')).toBeVisible();
  await expect(page.locator('.ai-msg-user').filter({ hasText: /^بله/u })).toHaveCount(1);
  await expect(page.locator('.ai-msg-ai').filter({ hasText: 'آیا توافق یا قرارداد کتبی میان طرفین وجود دارد؟' })).toHaveCount(1);
  await expect(page.locator('.ai-msg-user').filter({ hasText: 'آیا توافق یا قرارداد کتبی میان طرفین وجود دارد؟' })).toHaveCount(0);
  await expect(page.getByText('این متن مقدماتی نباید نمایش داده شود.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ارسال پاسخ‌ها و ادامهٔ مشاوره' })).toHaveCount(0);
  await expect(composer).toHaveValue('');

  await page.getByRole('button', { name: 'خیر', exact: true }).click();
  await expect.poll(() => requests.length).toBe(3);
  await expect(page.getByText(/با توجه به پاسخ‌های تکمیلی/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'تأیید و ادامه' })).toBeVisible();

  expect(requests).toHaveLength(3);
  expect(requests[0].mode).toBe('consult');
  expect(requests[0].message).toContain(initialQuestion);
  expect(requests[1].message).toContain('آیا توافق یا قرارداد کتبی میان طرفین وجود دارد؟');
  expect(requests[1].message).toContain('پاسخ: بله');
  expect(requests[2].message).toContain('آیا مطالبه رسمی قبلاً به مالک ابلاغ شده است؟');
  expect(requests[2].message).toContain('پاسخ: خیر');
  // پس از #664 سابقهٔ پرسش و پاسخ تکمیلی به‌صورت دو ورودی مجزا (سؤال از دستیار + پاسخ کاربر)
  // در history می‌ماند، نه یک ورودی ترکیبی «پرسش تکمیلی:…»؛ پس بررسی سخت‌گیرانهٔ حفظ سابقه
  // به همان معنا ولی در قالب جدید انجام می‌شود: سؤال اول بلافاصله پیش از پاسخ «بله» در history
  // درخواست سوم باشد — یعنی پرسش و پاسخ قبلی در بافت مدل حفظ شده‌اند.
  const priorQuestionIndex = requests[2].history.findIndex(
    (m) => m.role === 'ai' && m.text.includes('آیا توافق یا قرارداد کتبی میان طرفین وجود دارد؟'),
  );
  expect(priorQuestionIndex).toBeGreaterThanOrEqual(0);
  expect(requests[2].history[priorQuestionIndex + 1]).toEqual(
    expect.objectContaining({ role: 'user', text: 'بله' }),
  );
  await expect(page.locator('.ai-msg-user').filter({ hasText: /^بله/u })).toHaveCount(1);
  await expect(page.locator('.ai-msg-ai').filter({ hasText: 'آیا توافق یا قرارداد کتبی میان طرفین وجود دارد؟' })).toHaveCount(1);
});

test('در صورت خطای سرویس، متن نوشته‌شده کاربر از بین نمی‌رود', async ({ page }) => {
  await enableGuestAssistant(page);
  await page.route('**/api/ai/assistant', (route) => route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: 'AI_UNAVAILABLE' }),
  }));

  await page.goto('/#/assistant/consult', { waitUntil: 'domcontentloaded' });
  const composer = page.locator('textarea.ai-input');
  const draft = 'شرح مختصر یک مسئله حقوقی برای آزمون حفظ متن در زمان خطای سرویس.';
  await composer.fill(draft);
  await page.getByTestId('assistant-send').click();

  await expect(page.getByText(/متن و پیوست‌های شما حفظ شد/)).toBeVisible();
  await expect(composer).toHaveValue(draft);
});

test('آزمون زنده مدل فقط با درخواست دستی اجرا می‌شود', async ({ request }) => {
  test.skip(process.env.RUN_LIVE_AI_E2E !== '1', 'برای جلوگیری از مصرف ناخواسته اعتبار مدل، آزمون زنده به‌صورت پیش‌فرض خاموش است.');

  const [settingsResponse, statusResponse] = await Promise.all([
    request.get('/api/access-settings'),
    request.get('/api/ai/status'),
  ]);
  expect(settingsResponse.ok()).toBeTruthy();
  expect(statusResponse.ok()).toBeTruthy();

  const settings = await settingsResponse.json();
  const status = await statusResponse.json();
  test.skip(settings.registrationRequired !== false, 'آزمون زنده بدون نشست کاربری فقط در حالت مجاز بودن مهمان اجرا می‌شود.');
  test.skip(status.configured !== true, 'سرویس هوش مصنوعی روی سرور پیکربندی نشده است.');

  const response = await request.post('/api/ai/assistant', {
    data: {
      mode: 'consult',
      docType: 'petition',
      message: 'برای پاسخ حقوقی دقیق درباره مطالبه شارژ ساختمان، سه واقعیت مهمی را که ابتدا باید روشن شوند نام ببر. از نقل ماده قانونی خودداری کن.',
      history: [],
    },
    timeout: 120_000,
  });
  expect(response.status(), 'درخواست زنده دستیار باید با موفقیت پاسخ بگیرد').toBe(200);
  const result = await response.json();
  expect(result.ok).toBe(true);
  expect(['need_info', 'ready']).toContain(result.status);
  expect(typeof result.text).toBe('string');
  expect(result.text.trim().length).toBeGreaterThan(30);
});
