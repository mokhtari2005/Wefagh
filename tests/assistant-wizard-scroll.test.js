// آزمون node باگ اسکرول ویزارد و تکرار پرسش تکمیلی (assistant.js).
// رفتار واقعی اسکرول در e2e/assistant-wizard-scroll.spec.js با Playwright
// اندازه‌گیری می‌شود؛ اینجا ثابت می‌شود که کد رفع در جای درست نشسته و
// الگوی معیوب (وسط‌چین‌کردن کادر گفت‌وگو) برنگشته است.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../site/js/assistant.js', import.meta.url), 'utf8');

test('renderLog با revealLatest دیگر کادر گفت‌وگو را وسط نما نمی‌چیند', () => {
  assert.doesNotMatch(ui, /stream\.scrollIntoView\(\{[^}]*block: 'center'/u,
    'وسط‌چین‌کردن کادر گفت‌وگو وقتی جریان بلندتر از نماست، نما را به میانهٔ گفت‌وگو می‌برد');
  assert.doesNotMatch(ui, /scrollIntoView\(\{[^}]*block: 'center'/u,
    'هیچ scrollIntoView با block:center در assistant.js نباید باشد');
});

test('renderLog با revealLatest فقط پنجرهٔ پیام‌ها را تا انتها اسکرول می‌کند', () => {
  const block = ui.slice(ui.indexOf('function renderLog('), ui.indexOf('// ---------- کادر ارسال ----------'));
  assert.match(block, /stream\.scrollTo\(\{ top: stream\.scrollHeight, behavior: 'smooth' \}\)/u,
    'اسکرول داخلی کادر تا انتها');
  assert.doesNotMatch(block, /composer\.scrollIntoView/u,
    'کادر ارسال نباید باعث جابه‌جایی کل صفحه شود');
  assert.match(block, /if \(revealLatest\) requestAnimationFrame/u);
});

test('اسکرول استریم و پاسخ‌ها داخل پنجرهٔ چت می‌ماند و صفحه را جابه‌جا نمی‌کند', () => {
  const streamOnly = (ui.match(/stream\.scrollTop = stream\.scrollHeight;/g) || []).length;
  assert.ok(streamOnly >= 4, `انتظار حداقل ۴ اسکرول داخلی کادر، دیده شد: ${streamOnly}`);
  assert.equal((ui.match(/\.scrollIntoView\(/g) || []).length, 0,
    'در چت تمام‌صفحه نباید scrollIntoView صفحه اجرا شود');
  assert.match(ui, /stream\.scrollTo\(\{ top: stream\.scrollHeight, behavior: 'smooth' \}\)/u);
});

test('خلاصهٔ داخلی پرسش/پاسخ تکمیلی پس از ارسال ناموفق در کادر ورودی نمی‌ماند', () => {
  const start = ui.indexOf('const submitAnswers = async () => {');
  const end = ui.indexOf('const setAnswer = (value) => {');
  const fn = ui.slice(start, end);
  assert.match(fn, /const summaryText = items\.map\(\(item, index\) => `\$\{item\.question\}\\nپاسخ: \$\{answers\[index\]\}`\)\.join\('\\n\\n'\)/u,
    'خلاصهٔ داخلی در یک متغیر نگه داشته می‌شود تا پس از ارسال با آن مقایسه شود');
  assert.match(fn, /if \(composerText\.value === summaryText\) \{\s*composerText\.value = '';/u,
    'در finally اگر کادر هنوز همان خلاصه است، پاک می‌شود؛ متن تایپ‌شدهٔ کاربر دست نمی‌خورد');
  assert.match(fn, /composerText\.value = summaryText;/u);
  assert.doesNotMatch(fn, /composerText\.value = items\.map/u,
    'مقدار کادر مستقیم از map ساخته نمی‌شود');
});

test('رفع اسکرول فقط renderLog و submitAnswers را لمس می‌کند؛ بقیهٔ اسکرول دست نخورده است', () => {
  assert.match(ui, /function showTypingBubble\(\) \{\s*if \(!typingBubble\.isConnected\) log\.append\(typingBubble\);\s*stream\.scrollTop = stream\.scrollHeight;\s*\}/u);
});
