// تکرار سوم تمام‌صفحه دستیار (فقط هدر سایت؛ ۱ دسامبر ۲۰۲۶):
// بنر سبز و ردیف قرص‌های حالت از پوستهٔ چت حذف شده‌اند و کنترل‌هایشان به منوی
// «+» کنار ورودی رفته‌اند؛ ورودی به سبک واتس‌اپ است (میکروفون وقتی خالی، دکمهٔ
// گرد ارسال وقتی متن هست) و باگ دیده‌نشدن جعبهٔ متن در میز محاکمه رفع شده است.
// آزمون‌ها سطح منبع‌اند (مثل آزمون‌های واتس‌اپی موجود)؛ رفتار زنده در
// e2e/assistant-whatsapp-redesign.spec.js بررسی می‌شود.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../site/js/assistant.js', import.meta.url), 'utf8');
const appSource = readFileSync(new URL('../site/js/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../site/css/styles.css', import.meta.url), 'utf8');

test('تکرار سوم: هر سه مسیر گفت‌وگو به assistantPage می‌رسند؛ میز محاکمه و تحقیق حالت خود را می‌گیرند', () => {
  assert.match(appSource, /'\/assistant\/consult': \(params\) => lazy\(async \(\) => \(await import\('\.\/assistant\.js\?v=[^']+'\)\)\.assistantPage\(params\)\)/u);
  assert.match(appSource, /'\/assistant\/litigation': \(params\) => lazy\(async \(\) => \(await import\('\.\/assistant\.js\?v=[^']+'\)\)\.assistantPage\(\{ \.\.\.params, mode: 'litigation' \}\)\)/u);
  assert.match(appSource, /'\/assistant\/research': \(params\) => lazy\(async \(\) => \(await import\('\.\/assistant\.js\?v=[^']+'\)\)\.assistantPage\(\{ \.\.\.params, mode: 'research' \}\)\)/u);
});

test('تکرار سوم: پوستهٔ چت فقط جریان پیام‌ها و کامپوزر است؛ بنر و نوار حالت‌ها نیستند', () => {
  assert.match(source, /h\('section', \{ class: 'ai-main ai-whatsapp-main', 'aria-label': 'گفت‌وگو با دستیار' \}, \[stream, composer\]\)/u);
  assert.doesNotMatch(source, /workspaceIntro/u);
  assert.doesNotMatch(source, /const toolbar =/u);
  assert.doesNotMatch(source, /ai-seg', role: 'group', 'aria-label': 'نوع کار'/u);
  // هیچ‌یک از بخش‌های سردر چت تکرار دوم (شاخهٔ متروک dbaa43df) نیامده است.
  assert.doesNotMatch(source, /ai-chat-header|ai-chat-menu|chatMenuBtn|closeChatMenu|syncChatHeader/u);
  assert.doesNotMatch(css, /ai-chat-header|ai-chat-menu/u);
});

test('تکرار سوم: همهٔ کنترل‌های حذف‌شده در منوی «+» هستند و همان عناصر جابه‌جا شده‌اند', () => {
  // تغییر حالت: هر ۶ حالت + تنظیم قراردادها (که پیش از این کد مرده بود).
  assert.match(source, /const modesMenuGroup = h\('div', \{ class: 'ai-plus-menu-modes', role: 'group', 'aria-label': 'تغییر حالت دستیار' \}, \[\.\.\.modeButtons, contractModeButton\]\)/u);
  // انتخاب نوع سند/قرارداد فقط در حالت‌های نیازمند سند دیده می‌شود (hidden قبلی).
  assert.match(source, /const docsMenuGroup = h\('div', \{ class: 'ai-plus-menu-docs' \}, \[docWrap, contractWrap\]\)/u);
  // گفت‌وگوی تازه، سوابق و سهمیه هم در منو هستند؛ زیر ورودی نیستند.
  assert.match(source, /\[attachBtn, micMenuItem, voiceBtn, voiceEndBtn, playReplyBtn, modesMenuGroup, docsMenuGroup, newBtn, historyMenuLink, quotaLine\]/u);
  assert.match(source, /const historyMenuLink = h\('a', \{ class: 'btn ai-plus-item', href: '#\/assistant\/history', text: 'سوابق گفت‌وگوها' \}\)/u);
  assert.doesNotMatch(source, /ai-history-link/u);
  // گیت مشاوره در syncMode حفظ شده: حالت‌های دیگر تا پس از تأیید نتیجه پنهان‌اند.
  assert.match(source, /x\.hidden = MODES\[i\]\[0\] !== 'consult' && mode === 'consult' && !acceptedConclusion;/u);
  assert.match(source, /contractModeButton\.hidden = mode === 'consult' && !acceptedConclusion;/u);
  // «تنظیم قراردادها» وقتی نوع قرارداد انتخاب نشده، منو را باز نگه می‌دارد.
  assert.match(source, /if \(item === contractModeButton && !contractSelect\.value\) return;/u);
});

test('تکرار سوم: استایل منوی «+» برای ردیف‌های حالت، سند و سهمیه هست و منو قابل‌اسکرول است', () => {
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \.ai-plus-menu-modes,/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \.ai-seg-btn\[aria-pressed="true"\] \{ background: #e8f6eb; color: #075e54; font-weight: 700; \}/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \.ai-seg-btn\[hidden\] \{ display: none; \}/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \.ai-doc-picker\[hidden\] \{ display: none; \}/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \.ai-quota \{ padding: 8px 12px; font-size: \.8rem; color: #527266; \}/u);
});

test('تکرار سوم: زیر پیام دستیار فقط دو اقدام محدود (کپی و ذخیره) هست؛ «پخش پاسخ» و «دریافت فایل متنی» ساخته نمی‌شوند', () => {
  assert.doesNotMatch(source, /const play = h\('button', \{ class: 'btn secondary ai-mini ai-play-reply'/u);
  assert.doesNotMatch(source, /text: 'پخش پاسخ'/u);
  assert.doesNotMatch(source, /text: 'دریافت فایل متنی'/u);
  // منشور §۶ (فاز ۱٫۵): کپی و ذخیرهٔ پاسخ به‌صورت محدود و منظم برگشتند — فقط همین دو دکمه.
  assert.match(source, /text: 'کپی پاسخ'/u);
  assert.match(source, /'data-testid': 'assistant-save-reply'/u);
  assert.match(source, /actions\.hasChildNodes\(\)\) children\.push\(actions\)/u);
});

test('تکرار سوم: ورودی در میز محاکمه دیده می‌شود — autosize جای‌نما را از اندازه حذف می‌کند', () => {
  // ریشهٔ باگ: scrollHeight جای‌نمای بلند میز محاکمه را می‌سنجید و ورودی خالی را
  // تا سقف ۱۳۰ پیکسل باد می‌کرد؛ کامپوزر بلندشده زیر ناوبری پایین می‌رفت.
  // این آزمون قفل می‌کند که اندازه‌گیری همیشه بدون جای‌نما انجام شود.
  const autosize = source.match(/function autosizeComposerText\(\) \{[\s\S]*?\n  \}/u);
  assert.ok(autosize, 'autosizeComposerText یافت نشد');
  assert.match(autosize[0], /const placeholder = composerText\.placeholder;/u);
  assert.match(autosize[0], /composerText\.placeholder = '';/u);
  assert.match(autosize[0], /const needed = composerText\.scrollHeight;/u);
  assert.match(autosize[0], /composerText\.placeholder = placeholder;/u);
  // ترتیب مهم است: خالی‌کردن جای‌نما پیش از خواندن scrollHeight باشد.
  assert.ok(
    autosize[0].indexOf("composerText.placeholder = '';") < autosize[0].indexOf('const needed = composerText.scrollHeight;'),
    'جای‌نما باید پیش از خواندن scrollHeight خالی شود',
  );
  assert.ok(
    autosize[0].indexOf('const needed = composerText.scrollHeight;') < autosize[0].indexOf('composerText.placeholder = placeholder;'),
    'جای‌نما باید پس از اندازه‌گیری برگردد',
  );
  // جابه‌جایی میکروفون/ارسال و شمارنده با هر autosize به‌روز می‌شوند.
  assert.match(autosize[0], /syncSendMic\(\);/u);
  assert.match(autosize[0], /updateCounter\(\);/u);
});

test('تکرار سوم: هدر سایت در حالت تمام‌صفحه هیچ قاعدهٔ پنهان‌سازی ندارد', () => {
  assert.doesNotMatch(css, /body\.assistant-fullscreen[^{]*\.site-header[^{]*\{[^}]*display:\s*none/u);
  // هدر سایت در index.html هست و در مسیرهای چت دست نخورده می‌ماند.
  const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  assert.match(html, /<header class="site-header"/u);
});
