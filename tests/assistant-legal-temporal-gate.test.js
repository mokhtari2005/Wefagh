import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectTemporalLegalAmbiguity } from '../worker/src/ai/routes.js';

test('تعارض سند عادی و رسمی بدون تاریخ، پرسش تعیین‌کننده ایجاد می‌کند', () => {
  const question = detectTemporalLegalAmbiguity(
    'فروش ملک با مبایعه‌نامه عادی مقدم و انتقال بعدی با سند رسمی به خریدار دوم'
  );
  assert.match(question, /تاریخ دقیق تنظیم معامله اول و معامله دوم/u);
  assert.match(question, /سند مالکیت حدنگار/u);
});

test('با وجود تاریخ دقیق در شرح کاربر، دروازه زمانی سؤال تکراری نمی‌پرسد', () => {
  assert.equal(
    detectTemporalLegalAmbiguity('مبایعه‌نامه عادی مورخ ۱۴۰۲/۰۵/۱۲ و سند رسمی مورخ ۱۴۰۳/۰۷/۰۱ و سند حدنگار مورخ ۱۴۰۳/۰۶/۱۵؛ تعارض دو معامله'),
    null
  );
});

test('ذکر تاریخ دو معامله بدون تاریخ سند حدنگار برای نتیجه‌گیری کافی نیست', () => {
  const question = detectTemporalLegalAmbiguity(
    'مبایعه‌نامه عادی مورخ ۱۴۰۲/۰۵/۱۲ و انتقال بعدی با سند رسمی'
  );
  assert.match(question, /تاریخ دقیق تنظیم معامله اول و معامله دوم/u);
});

test('تاریخ ذکرشده فقط در پاسخ قبلی دستیار، جای تاریخ واقعه را نمی‌گیرد', () => {
  const question = detectTemporalLegalAmbiguity(
    'تعارض سند عادی و رسمی در انتقال ملک',
    [{ role: 'ai', text: 'قانون در تاریخ ۱۴۰۳/۰۳/۲۶ لازم‌الاجرا شد.' }]
  );
  assert.match(question, /تاریخ دقیق تنظیم معامله اول و معامله دوم/u);
});

test('پرسش‌های غیرمرتبط با رژیم زمانی، بی‌جهت متوقف نمی‌شوند', () => {
  assert.equal(detectTemporalLegalAmbiguity('شرایط صحت عقد بیع چیست؟'), null);
});
