// آزمون‌های شاخه (ب) فاز ۱ — منوی «+» خلوت و حذف صدای ناپایدار از سطح اصلی
// (منشور MLA-LEGAL-ASSISTANT، اصل ۱۰ و §۵٫۳؛ موج A).
// بیشتر آزمون‌ها سطح منبع‌اند (مثل آزمون‌های واتس‌اپی موجود)؛ رفتار زنده در
// e2e/assistant-browser-voice.spec.js و e2e/assistant-whatsapp-redesign.spec.js بررسی می‌شود.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../site/js/assistant.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../site/css/styles.css', import.meta.url), 'utf8');

// ---------- منوی «+»: فقط ابزارهای واقعی ----------

test('منوی «+»: شش بخش واقعی دارد — پیوست، حالت‌ها، سند/قرارداد، گفت‌وگوی تازه، سوابق، سهمیه', () => {
  assert.match(source, /\[attachBtn, modesMenuGroup, docsMenuGroup, newBtn, historyMenuLink, quotaLine\]/u);
  assert.match(source, /const modesMenuGroup = h\('div', \{ class: 'ai-plus-menu-modes'/u);
  assert.match(source, /const docsMenuGroup = h\('div', \{ class: 'ai-plus-menu-docs' \}, \[docWrap, contractWrap\]\)/u);
  assert.match(source, /href: '#\/assistant\/history', text: 'سوابق گفت‌وگوها'/u);
  assert.match(source, /refreshQuota\(\)/u);
});

test('منوی «+»: هیچ گزینهٔ تکراری یا تزئینی ندارد؛ هر ابزار دقیقاً یک‌بار در DOM است', () => {
  assert.doesNotMatch(source, /micMenuItem/u);
  assert.doesNotMatch(source, /const micMenuItem/u);
  assert.equal(source.match(/const attachBtn = h\('button'/g)?.length, 1);
  assert.equal(source.match(/const newBtn = h\('button'/g)?.length, 1);
  assert.equal(source.match(/const historyMenuLink = h\('a'/g)?.length, 1);
  assert.equal(source.match(/const modesMenuGroup = h\('div'/g)?.length, 1);
  assert.equal(source.match(/const docsMenuGroup = h\('div'/g)?.length, 1);
  assert.equal(source.match(/const plusMenu = h\('div', \{ class: 'ai-plus-menu'/g)?.length, 1);
});

test('منوی «+»: در 390px سقف ارتفاع دارد و قابل‌اسکرول است، ولی محتوای خلوت‌شده در مشاوره و میز محاکمه بدون اسکرول جا می‌شود', () => {
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \{[^}]*max-height: min\(70vh, 480px\)/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-plus-menu \{[^}]*overflow-y: auto/u);
});

// ---------- حذف گفت‌وگوی صوتی پیوسته، خوشامد صوتی و پخش پاسخ ----------

test('صدای پیوسته: هیچ دکمه، حالت، تابع یا فراخوانی TTS/خوشامد در دستیار نمانده است', () => {
  assert.doesNotMatch(source, /voiceBtn/u);
  assert.doesNotMatch(source, /voiceEndBtn/u);
  assert.doesNotMatch(source, /playReplyBtn/u);
  assert.doesNotMatch(source, /voiceMode/u);
  assert.doesNotMatch(source, /speakReply|speakGreeting|playGreetingFile|stopVoiceMode|stopSpeaking/u);
  assert.doesNotMatch(source, /VOICE_GREETING_TEXT|VOICE_GREETING_AUDIO_SRC/u);
  assert.doesNotMatch(source, /from '\.\/voice-greeting\.js'/u);
  assert.doesNotMatch(source, /\/api\/ai\/speech/u);
  assert.doesNotMatch(source, /speaking = true|speaking = false/u);
  assert.doesNotMatch(source, /chunkTextForSpeech|formatVoiceDuration/u);
  // ماژول صوت مرورگر فقط برای دیکته استفاده می‌شود، نه برای پخش.
  assert.doesNotMatch(source, /speakWithBrowserVoice/u);
});

test('صدای پیوسته: پنل صوتی، موج (تزئینی و زنده) و حباب پیام صوتی کاملاً حذف شده‌اند', () => {
  assert.doesNotMatch(source, /voicePanel|voiceWave|voiceHint|waveform|Waveform/u);
  assert.doesNotMatch(source, /setVoiceState|voiceHintForEngine|connectWaveform|stopWaveform|drawWaveform/u);
  assert.doesNotMatch(source, /ai-voice-panel|ai-voice-wave|ai-voice-msg|ai-voice-hint|ai-voice-toggle|ai-voice-end|ai-voice-play/u);
  assert.doesNotMatch(css, /\.ai-voice-panel|\.ai-voice-wave|\.ai-voice-msg|\.ai-voice-hint|\.ai-voice-toggle|\.ai-voice-end|\.ai-voice-play|@keyframes ai-voice-/u);
});

test('خوشامد: چت همیشه با خوشامد متنی آغاز می‌شود، حتی وقتی دیکته در دسترس نیست', () => {
  assert.match(source, /history\.push\(\{ role: 'ai', text: 'سلام، خوش آمدید\. من دستیار هوشمند آکادمی وکالت هستم\./u);
  assert.doesNotMatch(source, /if \(voiceAllowed\) history\.push/u);
  assert.doesNotMatch(source, /if \(dictationAvailable\) history\.push/u);
});

// ---------- دیکتهٔ تک‌پیامی: متن قابل‌ویرایش، بدون ارسال خودکار ----------

test('دیکته: رونویسی فقط در کادر گذاشته می‌شود و هرگز خودبه‌خود ارسال نمی‌شود', () => {
  assert.match(source, /function submitRecognizedText\(recognized\)/u);
  assert.match(source, /composerText\.value = \[composerText\.value\.trim\(\), recognized\]\.filter\(Boolean\)\.join\(' '\)\.slice\(0, MESSAGE_LIMIT\)/u);
  assert.match(source, /composerText\.focus\(\)/u);
  assert.doesNotMatch(source, /await send\(\{ voice \}\)/u);
  assert.doesNotMatch(source, /voice = null/u);
  assert.doesNotMatch(source, /\.\.\.\(voice \? \{ voice \} : \{\}\)/u);
  assert.match(source, /async function send\(\{ displayText = '', historyText = '', skipUserEcho = false, persistMessages = null \} = \{\}\)/u);
});

test('دیکته: دکمهٔ میکروفون کنار ورودی است و با تایپ، جای خود را به ارسال می‌دهد', () => {
  assert.match(source, /\[plusBtn, composerText, micBtn, sendBtn\]/u);
  assert.match(source, /startRecording\(\{ oneShot: true \}\)/u);
  assert.match(source, /function syncSendMic\(\)/u);
  assert.match(source, /micBtn\.hidden = hasText;/u);
  assert.match(source, /micBtn\.disabled = voiceEngine === 'none'/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-input-row \.ai-mic\[data-recording="true"\]/u);
});

test('دیکته: خطای رونویسی در خط وضعیت چت می‌آید و مکالمهٔ متنی را مختل نمی‌کند', () => {
  assert.match(source, /function setDictationState\(message\)/u);
  assert.match(source, /status\.textContent = message;/u);
  assert.match(source, /تبدیل گفتار ناموفق بود/u);
  // send هیچ وابستگی به وضعیت صوت ندارد.
  assert.doesNotMatch(source, /if \(voiceMode\)/u);
  assert.doesNotMatch(source, /voiceProcessing = true; setDictationState\('در حال ارسال پیام صوتی/u);
});

// ---------- fail-safe: ورودی متنی کامل باقی می‌ماند ----------

test('متن: کامپوزر و دکمهٔ ارسال مستقل از صوت ساخته می‌شوند و در مرورگر بدون پشتیبانی صوت هم کار می‌کنند', () => {
  assert.match(source, /const composerText = h\('textarea'/u);
  assert.match(source, /rows: dictationAvailable \? '1' : '3'/u);
  assert.match(source, /placeholder: dictationAvailable \? 'پیام خود را برای دستیار بنویسید…' : 'موضوع دعوا، سمت موکل، مرجع رسیدگی، مرحله، خواسته، وقایع و دلایل موجود…'/u);
  assert.match(source, /const sendBtn = h\('button', \{ class: 'btn ai-send'/u);
  assert.match(source, /sendBtn\.addEventListener\('click', send\)/u);
  assert.doesNotMatch(source, /voiceAllowed/u);
});

test('متن: کارت منوی دستیار دیگر گفت‌وگوی صوتی پیوسته را وعده نمی‌دهد', () => {
  const forms = readFileSync(new URL('../site/js/assistant-forms.js', import.meta.url), 'utf8');
  assert.match(forms, /دیکتهٔ صوتی تک‌پیامی در مرورگرهای پشتیبانی‌شده/u);
  assert.doesNotMatch(forms, /گفت‌وگوی صوتی در مرورگرهای پشتیبانی‌شده/u);
});
