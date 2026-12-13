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

test('تکرار سوم: بنر سبز چت کاملاً حذف شده است؛ نه سردر باریک چت است و نه توضیح بلند', () => {
  // دستور تصحیح‌شده شهرام: فقط هدر سایت می‌ماند، نه هدر چت. سردر باریک تکرار دوم
  // (dbaa43df روی شاخهٔ متروک) غلط بود و کنار گذاشته شد؛ پس هیچ سردر چتی ساخته نمی‌شود.
  assert.doesNotMatch(source, /workspaceIntro/u);
  assert.doesNotMatch(source, /ai-workbench-intro/u);
  assert.doesNotMatch(source, /ai-chat-header/u);
  assert.doesNotMatch(source, /ai-chat-status/u);
  assert.doesNotMatch(css, /\.ai-workbench-intro/u);
  assert.doesNotMatch(css, /\.ai-chat-header/u);
});

test('تکرار سوم: نوار حالت‌ها در پوسته نیست؛ حالت‌ها و نوع سند به منوی «+» رفته‌اند', () => {
  assert.doesNotMatch(source, /const toolbar = h\('div'/u);
  assert.doesNotMatch(source, /\[workspaceIntro, toolbar, stream, composer\]/u);
  assert.match(source, /\[stream, composer\]/u);
  assert.match(source, /modesMenuGroup/u);
  assert.match(source, /docsMenuGroup/u);
  assert.match(source, /\[\.\.\.modeButtons, contractModeButton\]/u);
  // «تنظیم قراردادها» پیش از این به هیچ ظرفی وصل نبود (کد مرده)؛ حالا در منو است.
  assert.match(source, /const modesMenuGroup = h\('div', \{ class: 'ai-plus-menu-modes'/u);
  assert.doesNotMatch(css, /\.ai-whatsapp-main \.ai-toolbar/u);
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
  // منوی خلوت: فقط پیوست، حالت‌ها، نوع سند/قرارداد، گفت‌وگوی تازه، سوابق و
  // سهمیه؛ «ضبط پیام صوتی» (تکرار میکروفون)، «شروع/پایان گفت‌وگوی صوتی» و
  // «پخش دوباره پاسخ» حذف شده‌اند (گفت‌وگوی پیوسته و پخش پاسخ از سطح اصلی رفتند).
  assert.match(source, /\[attachBtn, modesMenuGroup, docsMenuGroup, newBtn, historyMenuLink, quotaLine\]/u);
  assert.doesNotMatch(source, /micMenuItem/u);
  assert.doesNotMatch(source, /voiceBtn|voiceEndBtn|playReplyBtn/u);
  // پیوست دقیقاً یک‌بار ساخته می‌شود و همان یک دکمه به منو می‌رود.
  assert.equal(source.match(/const attachBtn = h\('button'/g)?.length, 1);
  assert.doesNotMatch(source, /ai-composer-bar/u);
  // بستن منو با Escape و کلیک بیرون؛ شنونده روی پوستهٔ چت است، نه document.
  assert.match(source, /if \(event\.key === 'Escape'\) closePlusMenu\(\)/u);
  assert.match(source, /shell\.addEventListener\('click'/u);
});

test('بازطراحی: پنل صوتی و موج صوتی حذف شده‌اند؛ وضعیت دیکته در همان خط وضعیت چت می‌آید', () => {
  assert.doesNotMatch(source, /ai-voice-panel/u);
  assert.doesNotMatch(source, /ai-voice-wave/u);
  assert.doesNotMatch(source, /voicePanel|setVoiceState|voiceHintForEngine/u);
  assert.match(source, /function setDictationState\(message\)/u);
  assert.match(source, /status\.textContent = message;/u);
  assert.doesNotMatch(css, /\.ai-voice-panel/u);
  assert.doesNotMatch(css, /\.ai-voice-msg/u);
  assert.doesNotMatch(css, /\.ai-voice-wave/u);
});

test('بازطراحی: در مسیرهای چت تمام‌صفحه، جست‌وجوی سراسری هدر پنهان می‌شود', () => {
  assert.match(css, /body\.assistant-fullscreen #global-search,/u);
  assert.match(css, /body\.assistant-fullscreen #search-feedback \{ display: none !important; \}/u);
});

test('بازطراحی: متن همهٔ ردیف‌های منوی «+» تیره است؛ رنگ سفید پایهٔ .btn و .ai-voice-toggle دیده می‌شود', () => {
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \.btn \{[^}]*color: var\(--ink\)/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \.btn:hover \{ background: #f0f6f0; color: var\(--ink\); \}/u);
});

test('تکرار سوم: ورودی خالی یک خط است — اندازه بدون جای‌نما سنجیده می‌شود تا جای‌نمای بلند میز محاکمه آن را باد نکند', () => {
  assert.match(source, /function autosizeComposerText\(\)/u);
  assert.match(source, /composerText\.style\.height = 'auto'/u);
  assert.match(source, /const placeholder = composerText\.placeholder;/u);
  assert.match(source, /composerText\.placeholder = '';/u);
  assert.match(source, /composerText\.placeholder = placeholder;/u);
  assert.match(source, /Math\.min\(needed, 130\)/u);
  assert.match(source, /requestAnimationFrame\(autosizeComposerText\)/u);
});

test('تکرار سوم: دکمهٔ ارسال گرد و آیکونی است؛ ورودی خالی میکروفون و با متن ارسال را نشان می‌دهد', () => {
  assert.match(source, /const sendBtn = h\('button', \{ class: 'btn ai-send', type: 'button', 'data-testid': 'assistant-send', 'aria-label': 'ارسال پیام', hidden: '' \}, \[icon\('send', \{ size: 20 \}\)\]\)/u);
  assert.doesNotMatch(source, /text: voiceAllowed \? 'ارسال پیام' : 'ارسال'/u);
  assert.match(source, /function syncSendMic\(\)/u);
  assert.match(source, /sendBtn\.hidden = !hasText;/u);
  assert.match(source, /micBtn\.hidden = hasText;/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-input-row \.ai-send\[hidden\],\n\.ai-whatsapp-main \.ai-input-row \.ai-mic\[hidden\] \{ display: none; \}/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-send \{[^}]*border-radius: 50%/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-send \{[^}]*width: 44px/u);
  assert.doesNotMatch(css, /\.ai-whatsapp-main \.ai-send \{[^}]*min-width: 76px/u);
});

test('تکرار سوم: زیر ورودی خط سهمیه و لینک سوابق نیست؛ هر دو در منوی «+» هستند', () => {
  assert.doesNotMatch(source, /quotaLine,\n    h\('p', \{ class: 'ai-history-link' \}/u);
  assert.match(source, /historyMenuLink/u);
  assert.match(source, /href: '#\/assistant\/history', text: 'سوابق گفت‌وگوها'/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \.ai-quota/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \{[^}]*max-height: min\(70vh, 480px\)/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \{[^}]*overflow-y: auto/u);
});

test('تکرار سوم: شمارنده فقط نزدیک سقف دیده می‌شود', () => {
  assert.match(source, /const COUNTER_WARN_AT = 5000;/u);
  assert.match(source, /function updateCounter\(\)/u);
  assert.match(source, /counter\.hidden = composerText\.value\.length < COUNTER_WARN_AT;/u);
  assert.match(source, /hidden: '', text: `0 \/ \$\{MESSAGE_LIMIT\}`/u);
});
