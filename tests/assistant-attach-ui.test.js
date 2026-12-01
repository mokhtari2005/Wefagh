import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ATTACH_ACCEPT, ATTACH_LIMITS, ATTACH_TYPES, ATTACH_PRIVACY_NOTE, DOC_TYPES, MODES, checkNewFile, fileExt, formatSize,
} from '../site/js/assistant.js';
import { ASSISTANT_DOC_TYPES, ASSISTANT_MODES } from '../worker/src/ai/prompts.js';
import { SUPPORTED_EXTENSIONS, ATTACHMENT_LIMITS } from '../worker/src/ai/attachments.js';
import { AI_ERROR_TEXT } from '../site/js/ai-client.js';

const f = (name, size) => ({ name, size });

test('حدها و پسوندهای واجد شرایط واجهه دقیقاً با سرور یکی است', () => {
  assert.deepEqual(Object.keys(ATTACH_TYPES).sort(), [...SUPPORTED_EXTENSIONS].sort());
  assert.equal(ATTACH_LIMITS.files, ATTACHMENT_LIMITS.files);
  assert.equal(ATTACH_LIMITS.fileBytes, ATTACHMENT_LIMITS.fileBytes);
  assert.equal(ATTACH_LIMITS.textFileBytes, ATTACHMENT_LIMITS.textFileBytes);
  assert.equal(ATTACH_LIMITS.totalBytes, ATTACHMENT_LIMITS.totalBytes);
  for (const ext of SUPPORTED_EXTENSIONS) assert.ok(ATTACH_ACCEPT.includes(`.${ext}`), ext);
});

test('نوع‌های سند و حالت‌های واجهه همه در سرور معتبرند (هیچ مقداری رد نمی‌شود)', () => {
  for (const [value] of DOC_TYPES) assert.ok(Object.hasOwn(ASSISTANT_DOC_TYPES, value), value);
  assert.ok(DOC_TYPES.some(([v]) => v === 'other'), 'گزینهٔ «سایر اسناد» موجود باشد');
  const uiModes = MODES.map(([v]) => v);
  assert.ok(uiModes.every((value) => ASSISTANT_MODES.includes(value)), 'هر حالت نمایشی باید در سرور معتبر باشد');
  assert.ok(uiModes.includes('litigation') && uiModes.includes('research'));
  const assistantSource = readFileSync(new URL('../site/js/assistant.js', import.meta.url), 'utf8');
  assert.match(assistantSource, /if \(initialMode === 'litigation'\) docSelect\.value = 'other'/u);
  assert.match(assistantSource, /docWrap\.hidden = mode === 'consult' \|\| mode === 'litigation'/u);
  assert.match(assistantSource, /if \(value === 'litigation'\) docSelect\.value = 'other'/u);
  assert.match(assistantSource, /initialMode === 'litigation' \|\| initialMode === 'research' \? 'other'/u, 'گفت‌وگوی تازه در حالت محاکمه نباید نوع سند پیش‌فرض تحمیل کند');
  assert.ok(ASSISTANT_MODES.includes('draft'), 'تنظیم سند پس از تأیید مشاوره همچنان یک حالت داخلی سرور است');
});

test('checkNewFile: پسوند، خالی، حجم، تعداد و مجموع', () => {
  assert.deepEqual(checkNewFile(f('a.pdf', 1000), []), { ok: true, label: 'PDF' });
  assert.deepEqual(checkNewFile(f('b.DOCX', 1000), []), { ok: true, label: 'Word' });
  assert.deepEqual(checkNewFile(f('c.jpeg', 1000), []), { ok: true, label: 'تصویر' });
  assert.equal(checkNewFile(f('x.exe', 10), []).code, 'UNSUPPORTED_FILE_TYPE');
  assert.equal(checkNewFile(f('noext', 10), []).code, 'UNSUPPORTED_FILE_TYPE');
  assert.equal(checkNewFile(f('a.pdf', 0), []).code, 'FILE_EMPTY');
  assert.equal(checkNewFile(f('a.pdf', ATTACH_LIMITS.fileBytes + 1), []).code, 'FILE_TOO_LARGE');
  assert.equal(checkNewFile(f('a.txt', ATTACH_LIMITS.textFileBytes + 1), []).code, 'FILE_TOO_LARGE');
  const three = [1, 2, 3].map((i) => ({ file: f(`${i}.pdf`, 100) }));
  assert.equal(checkNewFile(f('4.pdf', 100), three).code, 'TOO_MANY_FILES');
  const big = [{ file: f('a.pdf', 7 * 1024 * 1024) }, { file: f('b.pdf', 4 * 1024 * 1024) }];
  assert.equal(checkNewFile(f('c.pdf', 2 * 1024 * 1024), big).code, 'FILE_TOO_LARGE', 'مجموع بیش از ۱۲ مگابایت');
});

test('همهٔ کدهای خطای پیوست متن فارسی دارند و هشدار محرمانگی به Gemini و حذف هویت اشاره می‌کند', () => {
  for (const code of ['UNSUPPORTED_FILE_TYPE', 'FILE_TOO_LARGE', 'FILE_CORRUPT', 'FILE_EMPTY', 'PDF_ENCRYPTED', 'TOO_MANY_FILES']) {
  for (const code of ['AI_ZERO_COST_ATTACHMENT_EXTRACTION_DISABLED', 'AI_ZERO_COST_ATTACHMENT_EXTRACTION_UNAVAILABLE', 'AI_ZERO_COST_ATTACHMENT_EXTRACTION_FAILED']) assert.ok(AI_ERROR_TEXT[code]?.length > 10, code);
    assert.ok(AI_ERROR_TEXT[code]?.length > 10, code);
  }
  assert.match(ATTACH_PRIVACY_NOTE, /جمینای/);
  assert.match(ATTACH_PRIVACY_NOTE, /گروک/);
  assert.match(ATTACH_PRIVACY_NOTE, /کلودفلر/);
  assert.doesNotMatch(ATTACH_PRIVACY_NOTE, /جی‌پی‌تی/);
  assert.match(ATTACH_PRIVACY_NOTE, /هویتی/);
  const wrangler = readFileSync(new URL('../worker/wrangler.toml', import.meta.url), 'utf8');
  assert.match(wrangler, /WORKERS_AI_ATTACHMENT_EXTRACTION_ENABLED = "true"/u, 'استخراج پیوست‌های PDF و تصویر باید در تنظیمات Worker فعال باشد');
});

test('fileExt و formatSize', () => {
  assert.equal(fileExt('حکم.نهایی.PDF'), 'pdf');
  assert.equal(fileExt('x'), '');
  assert.equal(formatSize(2048), `${(2).toLocaleString('fa-IR')} کیلوبایت`);
  assert.match(formatSize(3 * 1024 * 1024), /مگابایت/);
});


import { reviewUnavailableMessage } from '../site/js/assistant.js';

test('گزارش بازبینی مستقل برای هر پاسخ دارای وضعیت، از دکمه جداگانه قابل دسترسی است', () => {
  assert.match(reviewUnavailableMessage('skipped_attachments'), /محرمانگی/);
  assert.match(reviewUnavailableMessage('timeout'), /پاسخ نداد/);
  assert.match(reviewUnavailableMessage('reviewed', ['بازبینی مستقل انجام شد.']), /بازبینی مستقل انجام شد/);
});
