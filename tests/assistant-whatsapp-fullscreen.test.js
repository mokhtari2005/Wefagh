// چت تمام‌صفحه دستیار (تکرار سوم — فقط هدر سایت): کلاس assistant-fullscreen در هر
// سه مسیر گفت‌وگو (/assistant/consult، /assistant/litigation، /assistant/research)
// گذاشته و با خروج از مسیر برداشته می‌شود؛ مسیرهای منو و فهرست دستیار
// (/assistant، /assistant/documents، /assistant/history، /assistant/doc/*) کروم
// عادی صفحه را حفظ می‌کنند. در مسیرهای چت فوتر، ناوبری پایین، دسترسی سریع
// موبایل و جست‌وجوی سراسری پنهان‌اند و هدر سایت می‌ماند؛ چت فضای زیر هدر را پر می‌کند.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..', 'site');
const appSource = readFileSync(join(site, 'js', 'app.js'), 'utf8');
const assistantSource = readFileSync(join(site, 'js', 'assistant.js'), 'utf8');
const css = readFileSync(join(site, 'css', 'styles.css'), 'utf8');

const CHAT_PATHS = ['/assistant/consult', '/assistant/litigation', '/assistant/research'];

test('مسیریاب کلاس تمام‌صفحه را در هر سه مسیر گفت‌وگو می‌گذارد و جای دیگر نه', () => {
  const toggles = appSource.match(/classList\.toggle\('assistant-fullscreen'[^)]*\)/g) || [];
  assert.equal(toggles.length, 1, 'باید دقیقاً یک toggle برای assistant-fullscreen باشد');
  assert.match(toggles[0], /isAssistantChat/);
  assert.match(appSource, /const isAssistantChat = ASSISTANT_CHAT_PATHS\.includes\(path\);/);
  const list = appSource.match(/const ASSISTANT_CHAT_PATHS = \[[^\]]*\]/);
  assert.ok(list, 'فهرست مسیرهای چت دستیار در app.js یافت نشد');
  for (const path of CHAT_PATHS) assert.ok(list[0].includes(`'${path}'`), `مسیر ${path} باید در فهرست چت باشد`);
  for (const path of ['/assistant', '/assistant/documents', '/assistant/history']) {
    assert.ok(!list[0].includes(`'${path}'`), `مسیر ${path} چت نیست و نباید در فهرست باشد`);
  }
  // نام قدیمی کلاس نباید جایی مانده باشد.
  assert.doesNotMatch(appSource, /consult-fullscreen/);
  assert.doesNotMatch(css, /consult-fullscreen/);
});

test('مسیریاب کلاس تمام‌صفحه را در همان رندر مسیر می‌گذارد تا با تغییر مسیر برداشته شود', () => {
  const render = appSource.match(/function render\(\) \{[\s\S]*?\n\}/);
  assert.ok(render, 'تابع render در app.js یافت نشد');
  assert.match(render[0], /classList\.toggle\('assistant-fullscreen', isAssistantChat\)/);
  // render با هر تغییر hash دوباره اجرا می‌شود، پس خروج از مسیر کلاس را برمی‌دارد.
  assert.match(appSource, /window\.addEventListener\('hashchange', render\)/);
});

test('دسترسی سریع موبایل همه‌جا حذف شده است؛ render فقط محتوای صفحه را می‌گذارد', () => {
  const render = appSource.match(/function render\(\) \{[\s\S]*?\n\}/);
  assert.ok(render, 'تابع render در app.js یافت نشد');
  assert.doesNotMatch(appSource, /mobileQuickAccess/);
  assert.doesNotMatch(appSource, /mobile-quick-access/);
  assert.doesNotMatch(css, /mobile-quick-access/);
  assert.match(render[0], /main\.replaceChildren\(content\)/);
  assert.doesNotMatch(render[0], /quickAccess/);
});

test('در حالت تمام‌صفحه فوتر و ناوبری پایین پنهان‌اند و هدر می‌ماند', () => {
  const hidden = css.match(/body\.assistant-fullscreen \.site-footer,[\s\S]*?\{[^}]*\}/);
  assert.ok(hidden, 'قاعدهٔ پنهان‌سازی عناصر جانبی یافت نشد');
  assert.match(hidden[0], /\.bottom-nav/);
  assert.doesNotMatch(hidden[0], /\.mobile-quick-access/);
  assert.match(hidden[0], /display:\s*none/);
  assert.doesNotMatch(css, /body\.assistant-fullscreen \.site-header\s*\{[^}]*display:\s*none/);
  assert.doesNotMatch(css, /body\.assistant-fullscreen \.site-header,/);
});

test('در حالت تمام‌صفحه جست‌وجوی سراسری هدر پنهان می‌شود', () => {
  assert.match(css, /body\.assistant-fullscreen #global-search,/u);
  assert.match(css, /body\.assistant-fullscreen #search-feedback \{ display: none !important; \}/u);
});

test('چت در حالت تمام‌صفحه فضای زیر هدر را پر می‌کند، نه ارتفاع ثابت', () => {
  const main = css.match(/body\.assistant-fullscreen \.ai-whatsapp-main \{[^}]*\}/);
  assert.ok(main, 'قاعدهٔ .ai-whatsapp-main در حالت تمام‌صفحه یافت نشد');
  assert.match(main[0], /height:\s*auto/);
  assert.match(main[0], /flex:\s*1 1 auto/);
  assert.match(main[0], /min-height:\s*0/);
  assert.match(main[0], /max-height:\s*none/);
  assert.doesNotMatch(main[0], /78vh|820px|238px/);
  const stream = css.match(/body\.assistant-fullscreen \.ai-whatsapp-main \.ai-stream \{[^}]*\}/);
  assert.ok(stream, 'قاعدهٔ جریان چت در حالت تمام‌صفحه یافت نشد');
  assert.match(stream[0], /max-height:\s*none/);
});

test('بدنه در حالت تمام‌صفحه ستون فلکس به بلندای نما است تا ارتفاع چت از هدر کم شود', () => {
  const body = css.match(/body\.assistant-fullscreen \{[^}]*\}/);
  assert.ok(body, 'قاعدهٔ body.assistant-fullscreen یافت نشد');
  assert.match(body[0], /display:\s*flex/);
  assert.match(body[0], /flex-direction:\s*column/);
  assert.match(body[0], /height:\s*var\(--assistant-chat-viewport-height, 100dvh\)/);
  assert.match(body[0], /min-height:\s*0/);
  assert.match(body[0], /overflow:\s*hidden/);
  assert.match(assistantSource, /visualViewport\?\.addEventListener\('resize'/);
  assert.match(assistantSource, /--assistant-chat-viewport-height/);
  assert.match(body[0], /padding-bottom:\s*0/);
});

test('زنجیرهٔ فلکس از holderهای بارگذاری تنبل هم می‌گذرد تا چت واقعاً نما را پر کند', () => {
  // lazy() در app.js محتوا را در .lazy-content-placeholder می‌پیچد؛ بدون این
  // قاعده main کش می‌آید ولی .assistant فقط به‌اندازهٔ محتوایش بلند می‌شود.
  const holder = css.match(/body\.assistant-fullscreen main\.container:has\(\.ai-whatsapp-shell\) \.lazy-content-placeholder \{[^}]*\}/);
  assert.ok(holder, 'قاعدهٔ کش‌آمدن holderهای تنبل در حالت تمام‌صفحه یافت نشد');
  assert.match(holder[0], /display:\s*flex/);
  assert.match(holder[0], /flex-direction:\s*column/);
  assert.match(holder[0], /flex:\s*1 1 auto/);
  assert.match(holder[0], /min-height:\s*0/);
});

test('گسترش main و .assistant فقط وقتی پوستهٔ چت ساخته شده است اعمال می‌شود', () => {
  const main = css.match(/body\.assistant-fullscreen main\.container:has\(\.ai-whatsapp-shell\) \{[^}]*\}/);
  assert.ok(main, 'قاعدهٔ main در حالت تمام‌صفحه با :has یافت نشد');
  assert.match(main[0], /max-width:\s*none/);
  assert.match(main[0], /padding:\s*0/);
  const assistant = css.match(/body\.assistant-fullscreen \.assistant:has\(\.ai-whatsapp-shell\) \{[^}]*\}/);
  assert.ok(assistant, 'قاعدهٔ .assistant در حالت تمام‌صفحه با :has یافت نشد');
  assert.match(assistant[0], /max-width:\s*none/);
  assert.match(assistant[0], /padding:\s*0/);
  const shell = css.match(/body\.assistant-fullscreen \.ai-whatsapp-shell \{[^}]*\}/);
  assert.ok(shell, 'قاعدهٔ .ai-whatsapp-shell در حالت تمام‌صفحه یافت نشد');
  assert.match(shell[0], /margin-top:\s*0/);
  assert.match(shell[0], /flex:\s*1 1 auto/);
});

test('در چت تمام‌صفحه فقط پنجرهٔ پیام‌ها اسکرول می‌شود و کادر ارسال ثابت می‌ماند', () => {
  const body = css.match(/body\.assistant-fullscreen\s*\{[^}]*\}/);
  assert.ok(body, 'قاعدهٔ بدنهٔ چت تمام‌صفحه یافت نشد');
  assert.match(body[0], /height:\s*var\(--assistant-chat-viewport-height, 100dvh\)/);
  assert.match(body[0], /overflow:\s*hidden/);

  const stream = css.match(/body\.assistant-fullscreen\s+\.ai-whatsapp-main\s+\.ai-stream\s*\{[^}]*\}/);
  assert.ok(stream, 'قاعدهٔ اسکرول داخلی پیام‌ها یافت نشد');
  assert.match(stream[0], /overflow-y:\s*auto/);
  assert.match(stream[0], /flex:\s*1 1 0%/);
  assert.match(stream[0], /min-height:\s*0/);

  const composer = css.match(/body\.assistant-fullscreen\s+\.ai-whatsapp-main\s*>\s*\.ai-composer\s*\{[^}]*\}/);
  assert.ok(composer, 'قاعدهٔ ثابت‌ماندن کادر ارسال یافت نشد');
  assert.match(composer[0], /flex:\s*0 0 auto/);
  assert.match(composer[0], /safe-area-inset-bottom/);
  assert.doesNotMatch(assistantSource, /composer\.scrollIntoView/);
});
