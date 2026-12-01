// آزمون‌های بازطراحی واتس‌اپی صفحه مشاوره (۱ دسامبر ۲۰۲۶):
// سردر باریک، حذف سه دکمه زیر پیام دستیار، منوی «+» کنار ورودی،
// نوار وضعیت صوتی فشرده، و پنهان‌شدن جست‌وجوی هدر در مسیر مشاوره.
// بیشتر آزمون‌ها سطح منبع‌اند (مثل آزمون‌های واتس‌اپی موجود)؛ رفتار زنده در
// e2e/assistant-whatsapp-redesign.spec.js بررسی می‌شود.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../site/js/assistant.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../site/css/styles.css', import.meta.url), 'utf8');

test('بازطراحی: سردر باریک چت فقط عنوان حالت و وضعیت «آنلاین» را دارد؛ توضیح بلند بنر نیست', () => {
  assert.match(source, /ai-chat-status/u);
  assert.match(source, /text: 'آنلاین'/u);
  assert.doesNotMatch(source, /گفت‌وگوی تعاملی برای روشن‌کردن مسئله/u);
  assert.match(source, /const titles = \{/u);
  assert.match(source, /workspaceIntro\.firstElementChild\.textContent = titles\[mode\] \|\| titles\.consult/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-workbench-intro \.ai-chat-status/u);
});

test('بازطراحی: فاصلهٔ متن سردر از آواتار با padding منطقی است تا در راست‌به‌چپ روی متن نیفتد', () => {
  assert.match(css, /\.ai-whatsapp-main \.ai-workbench-intro \{[^}]*padding-inline-start: 64px/u);
  assert.doesNotMatch(css, /\.ai-whatsapp-main \.ai-workbench-intro \{[^}]*padding: 10px 18px 10px 76px/u);
});

test('بازطراحی: سه دکمه زیر پیام دستیار ساخته نمی‌شوند؛ div خالی actions هم رندر نمی‌شود', () => {
  assert.doesNotMatch(source, /const play = h\('button', \{ class: 'btn secondary ai-mini ai-play-reply'/u);
  assert.doesNotMatch(source, /const copy = h\('button', \{ class: 'btn secondary ai-mini', type: 'button', text: 'کپی پاسخ' \}\)/u);
  assert.doesNotMatch(source, /const dl = h\('button', \{ class: 'btn secondary ai-mini', type: 'button', text: 'دریافت فایل متنی' \}\)/u);
  assert.match(source, /actions\.hasChildNodes\(\)\) children\.push\(actions\)/u);
});

test('بازطراحی: منوی «+» کنار ورودی است؛ دکمه‌های موجود جابه‌جا شده‌اند، نه دوباره ساخته', () => {
  assert.match(source, /ai-plus-btn/u);
  assert.match(source, /ai-plus-menu/u);
  assert.match(source, /\[attachBtn, micMenuItem, voiceBtn, voiceEndBtn, playReplyBtn\]/u);
  // پیوست دقیقاً یک‌بار ساخته می‌شود و همان یک دکمه به منو می‌رود.
  assert.equal(source.match(/const attachBtn = h\('button'/g)?.length, 1);
  assert.doesNotMatch(source, /ai-composer-bar/u);
  // بستن منو با Escape و کلیک بیرون؛ شنونده روی پوستهٔ چت است، نه document.
  assert.match(source, /if \(event\.key === 'Escape'\) closePlusMenu\(\)/u);
  assert.match(source, /shell\.addEventListener\('click'/u);
});

test('بازطراحی: پنل صوتی فقط نوار وضعیت فشرده است و فقط هنگام فعالیت صوتی دیده می‌شود', () => {
  assert.doesNotMatch(source, /ai-voice-actions/u);
  assert.match(source, /voicePanel\.dataset\.active = \(voiceMode \|\| recording \|\| speaking \|\| voiceProcessing/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-voice-panel\[data-active="true"\] \{ display: flex; \}/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-voice-panel \{\n  display: none;/u);
});

test('بازطراحی: در مسیر مشاوره تمام‌صفحه، جست‌وجوی سراسری هدر پنهان می‌شود', () => {
  assert.match(css, /body\.consult-fullscreen #global-search,/u);
  assert.match(css, /body\.consult-fullscreen #search-feedback \{ display: none !important; \}/u);
});

test('بازطراحی: متن همهٔ ردیف‌های منوی «+» تیره است؛ رنگ سفید پایهٔ .btn و .ai-voice-toggle دیده می‌شود', () => {
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \.btn \{[^}]*color: var\(--ink\)/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \.btn:hover \{ background: #f0f6f0; color: var\(--ink\); \}/u);
});

test('بازطراحی: ورودی با محتوا رشد می‌کند تا جای‌نما و متن چندخطی بریده نشوند', () => {
  assert.match(source, /function autosizeComposerText\(\)/u);
  assert.match(source, /composerText\.style\.height = 'auto'/u);
  assert.match(source, /Math\.min\(needed, 130\)/u);
  assert.match(source, /requestAnimationFrame\(autosizeComposerText\)/u);
});

test('بازطراحی: نوار حالت‌ها یک ردیف باریک قابل‌اسکرول است، نه شبکهٔ چندردیفه', () => {
  assert.match(css, /\.ai-whatsapp-main \.ai-toolbar \{ flex-wrap: nowrap; overflow-x: auto;/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-toolbar \.ai-seg \{ display: inline-flex;/u);
});
