import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assistantErrorText } from '../site/js/ai-client.js';

// «حفظ شد» زیررشتهٔ «حفظ شده‌اند» هم هست، پس یک شمارش هر دو صورت را می‌گیرد.
function countPreserved(text) {
  return [...text.matchAll(/حفظ شد/gu)].length;
}

test('پیام Timeout جملهٔ «حفظ شد» را فقط یک‌بار دارد (نه دو بار)', () => {
  const text = assistantErrorText('AI_REQUEST_TIMEOUT');
  assert.equal(countPreserved(text), 1, text);
  assert.ok(text.includes('زمان انتظار برای پاسخ سرور به پایان رسید.'), text);
});

test('کدهایی که متن پایه‌شان «حفظ شد» دارد، جملهٔ تکراری نمی‌گیرند', () => {
  for (const code of [
    'AI_REQUEST_TIMEOUT',
    'AI_PROVIDER_ERROR',
    'AI_ZERO_COST_ATTACHMENT_EXTRACTION_UNAVAILABLE',
    'AI_ZERO_COST_ATTACHMENT_EXTRACTION_FAILED',
  ]) {
    assert.equal(countPreserved(assistantErrorText(code)), 1, code);
  }
});

test('کدهای دیگر همچنان جملهٔ کامل «متن و پیوست‌های شما حفظ شد» را می‌گیرند', () => {
  for (const code of ['AI_UNAVAILABLE', 'AI_QUOTA', 'AI_EMPTY', 'NETWORK', 'AI_NETWORK_ERROR', 'AI_PROVIDER_BAD_RESPONSE']) {
    const text = assistantErrorText(code);
    assert.equal(countPreserved(text), 1, code);
    assert.ok(text.includes('متن و پیوست‌های شما حفظ شد.'), code);
  }
});

test('سقف روزانه بدون جملهٔ حفظ‌شد باقی می‌ماند', () => {
  assert.equal(countPreserved(assistantErrorText('AI_DAILY_LIMIT_REACHED')), 0);
});

test('نام فایل همچنان پس از متن خطا می‌آید', () => {
  const text = assistantErrorText('AI_UNAVAILABLE', { file: 'dadkhast.pdf' });
  assert.ok(text.includes('(فایل: dadkhast.pdf)'), text);
  assert.equal(countPreserved(assistantErrorText('AI_REQUEST_TIMEOUT', { file: 'a.pdf' })), 1);
});
