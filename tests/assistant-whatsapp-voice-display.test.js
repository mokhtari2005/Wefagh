import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  formatMessageDateLabel, formatMessageTime,
  tehranDayKey, trimHistory,
} from '../site/js/assistant.js';
import { formatShamsi } from '../site/js/shamsi.js';

const source = readFileSync(new URL('../site/js/assistant.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../site/css/styles.css', import.meta.url), 'utf8');

// ---------- مورد ۱: زمان پیام ----------

test('مورد ۱: ساعت پیام به وقت تهران با ارقام فارسی است و مقدار نامعتبر زمان ندارد', () => {
  assert.equal(formatMessageTime('2026-12-01T10:30:00+03:30'), '۱۰:۳۰');
  assert.equal(formatMessageTime(new Date('2026-12-01T07:00:00Z')), '۱۰:۳۰');
  assert.equal(formatMessageTime('not-a-date'), '');
  assert.equal(formatMessageTime(undefined), '');
});

test('مورد ۱: زمان سرور رشتهٔ بازیابی‌شده (created_at) به createdAt پیام نگاشت می‌شود', () => {
  assert.match(source, /const createdAtMs = m\.created_at \? new Date\(m\.created_at\)\.getTime\(\) : NaN/u);
  assert.match(source, /createdAt: createdAtMs/u);
  assert.match(source, /history\.push\(\{ role: 'user', text: userText, createdAt: Date\.now\(\)/u);
  assert.match(source, /history\.push\(\{ role: 'ai', text: reply, createdAt: Date\.now\(\)/u);
  assert.match(source, /ai-msg-time/u);
  assert.match(source, /formatMessageTime\(m\.createdAt\)/u);
});

// ---------- مورد ۳: جداکننده تاریخ ----------

test('مورد ۳: کلید روز تهران مرز نیمه‌شب تهران را درست می‌شناسد', () => {
  assert.equal(tehranDayKey('2026-12-01T10:00:00+03:30'), tehranDayKey('2026-12-01T23:30:00+03:30'));
  assert.notEqual(tehranDayKey('2026-12-01T23:30:00+03:30'), tehranDayKey('2026-12-02T00:30:00+03:30'));
  assert.equal(tehranDayKey('not-a-date'), '');
});

test('مورد ۳: برچسب جداکننده «امروز/دیروز/تاریخ شمسی» است', () => {
  const now = Date.parse('2026-12-01T12:00:00+03:30');
  assert.equal(formatMessageDateLabel('2026-12-01T08:00:00+03:30', now), 'امروز');
  assert.equal(formatMessageDateLabel('2026-11-30T23:00:00+03:30', now), 'دیروز');
  const older = '2026-11-28T12:00:00+03:30';
  assert.equal(formatMessageDateLabel(older, now), formatShamsi(older));
  assert.match(formatMessageDateLabel(older, now), /آذر ۱۴۰۵/u);
  assert.equal(formatMessageDateLabel('not-a-date', now), '');
});

test('مورد ۳: renderLog بر اساس روز پیام جداکننده درج می‌کند', () => {
  assert.match(source, /ai-date-separator/u);
  assert.match(source, /formatMessageDateLabel\(m\.createdAt\)/u);
  assert.match(source, /tehranDayKey\(m\.createdAt\)/u);
});

// ---------- مورد ۲: حباب «در حال تایپ…» ----------

test('مورد ۲: حباب تایپ در جریان چت می‌آید و با رسیدن پاسخ می‌رود؛ نشانگر کامپوزر دست نخورده است', () => {
  assert.match(source, /ai-typing/u);
  assert.match(source, /ai-typing-dots/u);
  assert.match(source, /showTypingBubble\(\)/u);
  assert.match(source, /hideTypingBubble\(\)/u);
  assert.match(source, /pending\.hidden = false/u);
  assert.match(source, /startPendingProgress\(\)/u);
  assert.match(css, /@keyframes ai-typing-bounce/u);
});

// ---------- مورد ۴: آواتار + حذف برچسب نقش ----------

test('مورد ۴: آواتار دستیار کنار حباب است، برچسب متنی نقش نیست و نقش با aria-label حفظ شده است', () => {
  assert.match(source, /ai-msg-avatar/u);
  assert.match(source, /'aria-label': 'پیام دستیار'/u);
  assert.match(source, /'aria-label': 'پیام شما'/u);
  assert.doesNotMatch(source, /ai-role/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-msg-avatar/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-msg-body/u);
});

// ---------- مورد ۹: پخش پاسخ و TTS حذف شده‌اند ----------

test('مورد ۹: زیر حباب دستیار هیچ دکمه‌ای نیست؛ «پخش پاسخ» و «کپی پاسخ» و «دریافت فایل متنی» حذف شدند', () => {
  assert.doesNotMatch(source, /text: 'پخش پاسخ'/u);
  assert.doesNotMatch(source, /text: 'کپی پاسخ'/u);
  assert.doesNotMatch(source, /text: 'دریافت فایل متنی'/u);
  assert.doesNotMatch(source, /ai-play-reply/u);
  // پخش صوتی پاسخ (TTS سروری و مرورگر) از سطح اصلی حذف شده است؛ نه پخش
  // خودکار است، نه دکمهٔ «پخش دوباره پاسخ»، نه تکه‌تکه‌کردن متن برای TTS.
  assert.doesNotMatch(source, /speakReply|playReplyBtn|chunkTextForSpeech|api\/ai\/speech/u);
  assert.doesNotMatch(source, /slice\(0, 2000\)/u);
  // دکمه‌های دریافت سند (ورد/پی‌دی‌اف) فقط برای پیش‌نویس سند می‌مانند.
  assert.match(source, /text: 'دریافت فایل ورد'/u);
  assert.match(source, /text: 'چاپ یا دریافت پی‌دی‌اف'/u);
});

// ---------- مورد ۸: حباب پیام صوتی حذف شد؛ دیکته متن قابل‌ویرایش می‌دهد ----------

test('مورد ۸: حباب پیام صوتی نیست؛ رونویسی فقط در کادر گذاشته می‌شود و خودبه‌خود ارسال نمی‌شود', () => {
  assert.doesNotMatch(source, /ai-voice-msg/u);
  assert.doesNotMatch(source, /voiceMessageNode/u);
  assert.doesNotMatch(source, /VOICE_WAVE_HEIGHTS|formatVoiceDuration/u);
  assert.doesNotMatch(source, /voiceFromBlob|voiceAudioUrls/u);
  // رونویسی در کادر می‌نشیند و کاربر پیش از ارسال آن را می‌بیند و ویرایش می‌کند.
  assert.match(source, /function submitRecognizedText\(recognized\)/u);
  assert.match(source, /composerText\.value = \[composerText\.value\.trim\(\), recognized\]/u);
  assert.match(source, /متن گفتار در کادر قرار گرفت؛ پیش از ارسال می‌توانید آن را ویرایش کنید\./u);
  assert.doesNotMatch(source, /await send\(\{ voice \}\)/u);
  assert.doesNotMatch(source, /voice = null/u);
  // دکمهٔ میکروفون برچسب «توقف ضبط» دارد، نه «توقف ضبط و ارسال».
  assert.doesNotMatch(source, /توقف ضبط و ارسال/u);
  assert.match(source, /'توقف ضبط'/u);
  assert.doesNotMatch(css, /\.ai-whatsapp-main \.ai-voice-msg/u);
  assert.doesNotMatch(css, /\.ai-whatsapp-main \.ai-voice-wave/u);
});

test('مورد ۸: دادهٔ صوتی به سرور نمی‌رود؛ trimHistory فقط نقش و متن را می‌فرستد', () => {
  assert.deepEqual(
    trimHistory([{ role: 'user', text: 'سلام', createdAt: 1 }]),
    [{ role: 'user', text: 'سلام' }],
  );
});

// ---------- مورد ۱۰: دکمه میکروفون کنار ورودی ----------

test('مورد ۱۰: دکمه میکروفون تک‌پیامی داخل ردیف ورودی است و از startRecording موجود استفاده می‌کند', () => {
  assert.match(source, /ai-mic/u);
  assert.match(source, /startRecording\(\{ oneShot: true \}\)/u);
  assert.match(source, /\[plusBtn, composerText, micBtn, sendBtn\]/u);
  assert.match(source, /async function startRecording\(\{ oneShot = false \}/u);
  assert.match(source, /oneShotRecording/u);
  // نوار قدیمی کامپوزر (که در موبایل دو دکمه را در یک خانهٔ grid می‌انداخت) نیست.
  assert.doesNotMatch(source, /ai-composer-bar/u);
});
