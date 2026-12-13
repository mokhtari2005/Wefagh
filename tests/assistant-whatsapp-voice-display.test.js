import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  chunkTextForSpeech, formatMessageDateLabel, formatMessageTime, formatVoiceDuration,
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

// ---------- مورد ۹: دکمه پخش کنار هر پیام دستیار ----------

test('مورد ۹: تکه‌تکه کردن TTS به سقف ۲٬۰۰۰ نویسه روی مرز جمله و در صورت لزوم برش سخت است', () => {
  assert.deepEqual(chunkTextForSpeech(''), []);
  assert.deepEqual(chunkTextForSpeech('   '), []);
  assert.deepEqual(chunkTextForSpeech('سلام'), ['سلام']);
  const longWord = 'x'.repeat(5000);
  const hard = chunkTextForSpeech(longWord);
  assert.equal(hard.length, 3);
  assert.ok(hard.every((chunk) => chunk.length <= 2000));
  assert.equal(hard.join(''), longWord);
  const sentences = 'جملهٔ آزمایشی برای بررسی تکه‌تکه شدن متن پاسخ دستیار. '.repeat(60);
  const soft = chunkTextForSpeech(sentences);
  assert.ok(soft.length > 1);
  assert.ok(soft.every((chunk) => chunk.length <= 2000 && chunk.length > 0));
  assert.equal(soft.join(' ').replace(/\s+/g, ' '), sentences.replace(/\s+/g, ' ').trim());
  const limited = chunkTextForSpeech('الف. ب. ج. د. ه. و. ز. ح. ط. ی.', 200);
  assert.ok(limited.every((chunk) => chunk.length <= 200));
});

test('مورد ۹: زیر حباب دستیار فقط کپی و ذخیره هست؛ «پخش پاسخ» و «دریافت فایل متنی» حذف شدند', () => {
  assert.doesNotMatch(source, /text: 'پخش پاسخ'/u);
  assert.doesNotMatch(source, /text: 'دریافت فایل متنی'/u);
  assert.doesNotMatch(source, /ai-play-reply/u);
  // منشور §۶ (فاز ۱٫۵): کپی و ذخیرهٔ پاسخ به‌صورت محدود و منظم برگشتند.
  assert.match(source, /text: 'کپی پاسخ'/u);
  assert.match(source, /'data-testid': 'assistant-save-reply'/u);
  // پخش صوتی فقط در حالت گفت‌وگوی پیوسته می‌ماند (مورد ۱۱ مستثنی است).
  assert.match(source, /async function speakReply\(text, \{ manual = false \}/u);
  assert.match(source, /chunkTextForSpeech\(spokenText\)/u);
  assert.doesNotMatch(source, /slice\(0, 2000\)/u);
  assert.match(source, /if \(mode === 'consult' && voiceMode\) speakReply\(reply\)/u);
  // دکمه‌های دریافت سند (ورد/پی‌دی‌اف) فقط برای پیش‌نویس سند می‌مانند.
  assert.match(source, /text: 'دریافت فایل ورد'/u);
  assert.match(source, /text: 'چاپ یا دریافت پی‌دی‌اف'/u);
});

// ---------- مورد ۸: حباب پیام صوتی ----------

test('مورد ۸: مدت پیام صوتی به شکل دقیقه:ثانیه با ارقام فارسی است', () => {
  assert.equal(formatVoiceDuration(0), '۰:۰۰');
  assert.equal(formatVoiceDuration(500), '۰:۰۱');
  assert.equal(formatVoiceDuration(65000), '۱:۰۵');
  assert.equal(formatVoiceDuration(125000), '۲:۰۵');
  assert.equal(formatVoiceDuration(3600000), '۶۰:۰۰');
});

test('مورد ۸: پس از رونویسی، حباب صوتی با دکمه پخش و مدت‌زمان در لاگ می‌آید و صدا فقط در حافظه صفحه می‌ماند', () => {
  assert.match(source, /ai-voice-msg/u);
  assert.match(source, /voiceMessageNode\(m\.voice\)/u);
  assert.match(source, /submitRecognizedText\(recognized, voiceFromBlob\(blob, durationMs\)\)/u);
  assert.match(source, /await send\(\{ voice \}\)/u);
  assert.match(source, /URL\.createObjectURL\(blob\)/u);
  assert.match(source, /for \(const url of voiceAudioUrls\)/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-voice-msg/u);
  assert.match(css, /\.ai-whatsapp-main \.ai-voice-wave/u);
});

test('مورد ۸: دادهٔ صوتی به سرور نمی‌رود؛ trimHistory فقط نقش و متن را می‌فرستد', () => {
  assert.deepEqual(
    trimHistory([{ role: 'user', text: 'سلام', voice: { audioUrl: 'blob:http://x/1', durationMs: 5000 }, createdAt: 1 }]),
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
