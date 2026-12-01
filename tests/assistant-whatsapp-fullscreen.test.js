// چت تمام‌صفحه مشاوره حقوقی: کلاس consult-fullscreen فقط در مسیر
// /assistant/consult گذاشته و با خروج از مسیر برداشته می‌شود؛ در آن مسیر
// فوتر، ناوبری پایین و دسترسی سریع موبایل پنهان‌اند و چت فضای زیر هدر را پر می‌کند.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..', 'site');
const appSource = readFileSync(join(site, 'js', 'app.js'), 'utf8');
const css = readFileSync(join(site, 'css', 'styles.css'), 'utf8');

test('مسیریاب کلاس تمام‌صفحه را فقط در مسیر مشاوره می‌گذارد', () => {
  const toggles = appSource.match(/classList\.toggle\('consult-fullscreen'[^)]*\)/g) || [];
  assert.equal(toggles.length, 1, 'باید دقیقاً یک toggle برای consult-fullscreen باشد');
  assert.match(
    toggles[0],
    /path === '\/assistant\/consult'/,
    'شرط toggle باید دقیقاً مسیر /assistant/consult باشد، نه حالت دستیار و نه مسیرهای دیگر',
  );
  assert.doesNotMatch(appSource, /consult-fullscreen.*litigation|consult-fullscreen.*research/);
});

test('مسیریاب کلاس تمام‌صفحه را در همان رندر مسیر می‌گذارد تا با تغییر مسیر برداشته شود', () => {
  const render = appSource.match(/function render\(\) \{[\s\S]*?\n\}/);
  assert.ok(render, 'تابع render در app.js یافت نشد');
  assert.match(render[0], /classList\.toggle\('consult-fullscreen', path === '\/assistant\/consult'\)/);
  // render با هر تغییر hash دوباره اجرا می‌شود، پس خروج از مسیر کلاس را برمی‌دارد.
  assert.match(appSource, /window\.addEventListener\('hashchange', render\)/);
});

test('در حالت تمام‌صفحه فوتر، ناوبری پایین و دسترسی سریع موبایل پنهان‌اند و هدر می‌ماند', () => {
  const hidden = css.match(/body\.consult-fullscreen \.site-footer,[\s\S]*?\{[^}]*\}/);
  assert.ok(hidden, 'قاعدهٔ پنهان‌سازی عناصر جانبی یافت نشد');
  assert.match(hidden[0], /\.bottom-nav/);
  assert.match(hidden[0], /\.mobile-quick-access/);
  assert.match(hidden[0], /display:\s*none/);
  assert.doesNotMatch(css, /body\.consult-fullscreen \.site-header\s*\{[^}]*display:\s*none/);
  assert.doesNotMatch(css, /body\.consult-fullscreen \.site-header,/);
});

test('چت در حالت تمام‌صفحه فضای زیر هدر را پر می‌کند، نه ارتفاع ثابت', () => {
  const main = css.match(/body\.consult-fullscreen \.ai-whatsapp-main \{[^}]*\}/);
  assert.ok(main, 'قاعدهٔ .ai-whatsapp-main در حالت تمام‌صفحه یافت نشد');
  assert.match(main[0], /height:\s*auto/);
  assert.match(main[0], /flex:\s*1 1 auto/);
  assert.match(main[0], /min-height:\s*0/);
  assert.match(main[0], /max-height:\s*none/);
  assert.doesNotMatch(main[0], /78vh|820px|238px/);
  const stream = css.match(/body\.consult-fullscreen \.ai-whatsapp-main \.ai-stream \{[^}]*\}/);
  assert.ok(stream, 'قاعدهٔ جریان چت در حالت تمام‌صفحه یافت نشد');
  assert.match(stream[0], /max-height:\s*none/);
});

test('بدنه در حالت تمام‌صفحه ستون فلکس به بلندای نما است تا ارتفاع چت از هدر کم شود', () => {
  const body = css.match(/body\.consult-fullscreen \{[^}]*\}/);
  assert.ok(body, 'قاعدهٔ body.consult-fullscreen یافت نشد');
  assert.match(body[0], /display:\s*flex/);
  assert.match(body[0], /flex-direction:\s*column/);
  assert.match(body[0], /min-height:\s*100dvh/);
  assert.match(body[0], /padding-bottom:\s*0/);
});

test('گسترش main و .assistant فقط وقتی پوستهٔ چت ساخته شده است اعمال می‌شود', () => {
  const main = css.match(/body\.consult-fullscreen main\.container:has\(\.ai-whatsapp-shell\) \{[^}]*\}/);
  assert.ok(main, 'قاعدهٔ main در حالت تمام‌صفحه با :has یافت نشد');
  assert.match(main[0], /max-width:\s*none/);
  assert.match(main[0], /padding:\s*0/);
  const assistant = css.match(/body\.consult-fullscreen \.assistant:has\(\.ai-whatsapp-shell\) \{[^}]*\}/);
  assert.ok(assistant, 'قاعدهٔ .assistant در حالت تمام‌صفحه با :has یافت نشد');
  assert.match(assistant[0], /max-width:\s*none/);
  assert.match(assistant[0], /padding:\s*0/);
  const shell = css.match(/body\.consult-fullscreen \.ai-whatsapp-shell \{[^}]*\}/);
  assert.ok(shell, 'قاعدهٔ .ai-whatsapp-shell در حالت تمام‌صفحه یافت نشد');
  assert.match(shell[0], /margin-top:\s*0/);
  assert.match(shell[0], /flex:\s*1 1 auto/);
});
