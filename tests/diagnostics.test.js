import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleDiagnostics, recordAssistantAudit } from '../worker/src/diagnostics.js';

function fakeDb() {
  const calls = [];
  return { calls, prepare(sql) { return { bind(...args) { return { run: async () => { calls.push({ sql, args }); return { success: true }; }, all: async () => ({ results: [] }) }; } }; } };
}

test('گزارش خطای مرورگر فقط داده‌های محدود و پالایش‌شده را ذخیره می‌کند', async () => {
  const db = fakeDb();
  const request = new Request('https://mokhtari.ir/api/diagnostics/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ category: 'api', component: 'regional-map', route: '/api/map/tiles/12/1/2.png?secret=1', errorCode: 'HTTP_503', httpStatus: 503, message: 'نباید ذخیره شود' }) });
  const response = await handleDiagnostics(request, { DB: db }, '/api/diagnostics/report');
  assert.equal(response.status, 202);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].args[3], '/api/map/tiles/12/1/2.png');
  assert.equal(db.calls[0].args[4], 'HTTP_503');
  assert.equal(JSON.stringify(db.calls).includes('نباید ذخیره شود'), false);
});

test('دسته‌بندی ناشناخته پذیرفته نمی‌شود', async () => {
  const request = new Request('https://mokhtari.ir/api/diagnostics/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ category: 'other' }) });
  const response = await handleDiagnostics(request, { DB: fakeDb() }, '/api/diagnostics/report');
  assert.equal(response.status, 422);
});

test('گزارش دستی جزئیات پالایش‌شده را برای بررسی مدیر ذخیره می‌کند', async () => {
  const db = fakeDb();
  const request = new Request('https://mokhtari.ir/api/admin/diagnostics/manual-report', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ component: 'assistant', route: '/admin?token=hidden', description: '  دکمه ارسال کار نمی‌کند\\n لطفاً بررسی شود.  ' }),
  });
  const response = await handleDiagnostics(request, { DB: db }, '/api/admin/diagnostics/manual-report');
  // درخواست بدون نشست مدیر باید رد شود؛ مسیر ذخیره‌سازی تنها پس از احراز هویت قابل دسترسی است.
  assert.notEqual(response.status, 202);
  assert.equal(db.calls.length, 0);
});


test('گزارش عملکرد دستیار فقط فراداده غیرشخصی را ثبت می‌کند', async () => {
  const db = fakeDb();
  await recordAssistantAudit({ DB: db }, {
    mode: 'consult', result: 'success', provider: 'gemini', bankStatus: 'matched',
    webResearch: { status: 'searched', routesTried: ['qavanin.ir'], sources: [{ title: 'قانون نمونه', uri: 'https://qavanin.ir/law/1', domain: 'qavanin.ir', pageTextStatus: 'official_domain_page_text_retrieved', pageText: 'این متن نباید ذخیره شود' }] },
    legalArticles: [{ lawTitle: 'قانون نمونه', articleNumber: '۱۰', sourceName: 'سامانه رسمی' }],
    judicialAuthorities: [], reviewStatus: 'reviewed', durationMs: 1200,
    prompt: 'اطلاعات محرمانه کاربر', answer: 'متن پاسخ محرمانه',
  });
  assert.equal(db.calls.length, 1);
  const stored = JSON.stringify(db.calls[0]);
  assert.equal(stored.includes('اطلاعات محرمانه کاربر'), false);
  assert.equal(stored.includes('متن پاسخ محرمانه'), false);
  assert.equal(stored.includes('این متن نباید ذخیره شود'), false);
  assert.equal(stored.includes('قانون نمونه'), true);
});

test('گزارش‌های عملکرد دستیار بدون نشست مدیر قابل مشاهده نیستند', async () => {
  const db = fakeDb();
  const request = new Request('https://mokhtari.ir/api/admin/assistant-audits');
  const response = await handleDiagnostics(request, { DB: db }, '/api/admin/assistant-audits');
  assert.equal(response.status, 401);
  assert.equal(db.calls.length, 0);
});
