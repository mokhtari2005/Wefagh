// ابزارهای مشترک هوش مصنوعی در مرورگر: وضعیت سرویس، پیام‌های خطای فارسی، دریافت صوت، و آمادگی پخش در موبایل.
// کلید API هرگز در مرورگر نیست؛ همهٔ درخواست‌ها به /api/ai می‌روند.
import { getJson } from './api.js';

export const AI_ERROR_TEXT = Object.freeze({
  AI_NOT_CONFIGURED: 'سرویس هوش مصنوعی هنوز روی سرور فعال نشده است. تا آن زمان از حالت آموزشی قاعده‌محور استفاده کنید.',
  AI_KEY_REJECTED: 'اتصال به سرویس هوش مصنوعی برقرار نشد (تنظیمات سرور). لطفاً بعداً دوباره تلاش کنید.',
  AI_MODEL_UNAVAILABLE: 'مدل هوش مصنوعی تنظیم‌شده روی سرور در دسترس نیست. موضوع را به مدیر سایت اطلاع دهید.',
  AI_QUOTA: 'سهمیهٔ سرویس هوش مصنوعی موقتاً پر شده است. کمی بعد دوباره تلاش کنید.',
  AI_DAILY_LIMIT_REACHED: 'سهمیه رایگان روزانه شما به سقف ۲۰ پرسش رسیده است. از فردا دوباره می‌توانید از دستیار استفاده کنید.',
  AI_DAILY_QUOTA_UNAVAILABLE: 'بررسی سهمیه روزانه موقتاً ممکن نیست. چند دقیقه دیگر دوباره تلاش کنید.',
  AI_RATE_LIMITED: 'درخواست‌ها خیلی سریع ارسال شده‌اند. چند ثانیه صبر کنید و دوباره تلاش کنید.',
  AI_UNAVAILABLE: 'سرویس هوش مصنوعی در دسترس نیست یا پاسخ نداد. متن را ذخیره کنید و بعداً دوباره تلاش کنید.',
  AI_REQUEST_TIMEOUT: 'زمان انتظار برای پاسخ سرور به پایان رسید. متن و پیوست‌های شما حفظ شد؛ لطفاً کمی بعد دوباره تلاش کنید.',
  AI_NETWORK_ERROR: 'ارتباط Worker با سرویس هوش مصنوعی برقرار نشد. چند لحظه بعد دوباره تلاش کنید.',
  AI_PROVIDER_ERROR: 'سرویس اصلی هوش مصنوعی موقتاً پاسخ قابل استفاده‌ای برنگردانده است. متن و فایل‌های انتخاب‌شده حفظ شده‌اند؛ جزئیات مسیر جایگزین، در صورت اجرا، در پیام خطا نمایش داده می‌شود.',
  AI_PROVIDER_BAD_RESPONSE: 'سرویس هوش مصنوعی پاسخ قابل‌خواندن برنگرداند. دوباره تلاش کنید.',
  AI_ZERO_COST_AUDIO_DISABLED: 'گفت‌وگوی صوتی روی سرور فعال نیست. پرسش خود را به‌صورت متنی بنویسید؛ پاسخ هم به‌صورت متنی ارائه می‌شود.',
  AI_ZERO_COST_ATTACHMENT_EXTRACTION_DISABLED: 'پردازش اسناد پیوست روی سرور فعال نیست. تنظیمات پردازش رایگان اسناد باید بررسی شود.',
  AI_ZERO_COST_ATTACHMENT_EXTRACTION_UNAVAILABLE: 'سرویس استخراج متن سند در دسترس نیست. فایل‌ها حفظ شده‌اند؛ کمی بعد دوباره تلاش کنید.',
  AI_ZERO_COST_ATTACHMENT_EXTRACTION_FAILED: 'متن یکی از اسناد استخراج نشد. نسخه خوانا یا PDF متنی آن را ارسال کنید؛ فایل‌های انتخاب‌شده حفظ شده‌اند.',
  AI_BLOCKED: 'این درخواست توسط سرویس پذیرفته نشد. متن را کوتاه یا مؤدبانه‌تر بنویسید.',
  AI_EMPTY: 'پاسخ کاملی دریافت نشد. دوباره تلاش کنید.',
  AI_REJECTED: 'درخواست توسط سرویس پذیرفته نشد.',
  UNAUTHENTICATED: 'برای استفاده از این بخش ابتدا وارد حساب خود شوید.',
  VALIDATION_FAILED: 'ورودی‌ها معتبر نیستند؛ متن را بررسی کنید.',
  PAYLOAD_TOO_LARGE: 'حجم ورودی بیش از حد مجاز است؛ متن یا فایل صوتی را کوتاه کنید.',
  NETWORK: 'ارتباط با سرور برقرار نشد. اتصال اینترنت را بررسی کنید.',
  UNSUPPORTED_FILE_TYPE: 'این نوع فایل پشتیبانی نمی‌شود. فقط PDF، DOCX، JPG، PNG، WEBP، TXT، MD و CSV.',
  FILE_TOO_LARGE: 'حجم فایل یا مجموع فایل‌ها بیش از حد مجاز است. هر فایل حداکثر ۸ مگابایت (متنی ۵۱۲ کیلوبایت) و مجموع ۱۲ مگابایت.',
  FILE_CORRUPT: 'فایل خراب است یا محتوای آن با پسوندش نمی‌خواند. فایل سالم دیگری انتخاب کنید.',
  FILE_EMPTY: 'فایل خالی است یا متنی در آن پیدا نشد (فایل اسکن‌شده را به‌صورت PDF یا تصویر بفرستید).',
  PDF_ENCRYPTED: 'این PDF رمزگذاری شده است. نسخهٔ بدون رمز را بفرستید.',
  TOO_MANY_FILES: 'حداکثر ۳ فایل را می‌توان همزمان پیوست کرد.',
  LENGTH_REQUIRED: 'ارسال فایل کامل نشد. دوباره تلاش کنید.',
  INVALID_FORM: 'ارسال فایل کامل نشد. دوباره تلاش کنید.',
});

export function errorText(code) {
  return AI_ERROR_TEXT[code] || 'خطای ناشناخته‌ای رخ داد. دوباره تلاش کنید.';
}

/**
 * متن کامل پیام خطای دستیار برای نمایش در نوار وضعیت.
 * جملهٔ «متن و پیوست‌های شما حفظ شد» فقط وقتی افزوده می‌شود که متن پایهٔ کد
 * خطا خودش اشاره‌ای به حفظ‌شدن نداشته باشد؛ وگرنه همان جمله دو بار دیده
 * می‌شد (AI_REQUEST_TIMEOUT و AI_PROVIDER_ERROR و دو خطای استخراج پیوست، متن
 * پایه‌شان «حفظ شد/حفظ شده‌اند» را دارد). برای AI_DAILY_LIMIT_REACHED هیچ
 * جمله‌ای افزوده نمی‌شود. نام فایل، در صورت وجود، پس از متن پایه می‌آید.
 */
export function assistantErrorText(code, { file } = {}) {
  const base = errorText(code);
  if (code === 'AI_DAILY_LIMIT_REACHED') return base;
  const which = file ? ` (فایل: ${file})` : '';
  return base.includes('حفظ شد') ? base + which : `${base}${which} متن و پیوست‌های شما حفظ شد.`;
}

/** @returns {Promise<{configured: boolean, audioAvailable: boolean}>} */
export async function aiStatus() {
  const res = await getJson('/api/ai/status');
  return {
    configured: Boolean(res.ok && res.data?.configured),
    // صوت سروری فقط وقتی در دسترس است که سرور صریحاً audioAvailable را true بفرستد؛
    // نبودن این فیلد (نسخهٔ قدیمی سرور) یعنی صوت خاموش است و رابط نباید وعدهٔ گفت‌وگوی صوتی بدهد.
    audioAvailable: Boolean(res.ok && res.data?.audioAvailable),
  };
}

/**
 * ارسال JSON و دریافت صوت (WAV) یا JSON خطا. Blob فقط وقتی برمی‌گردد که پاسخ واقعاً صوت باشد.
 * @returns {Promise<{ok: true, blob: Blob} | {ok: false, error: string}>}
 */
export async function postForBlob(path, payload, { timeoutMs = 30000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'audio/wav, application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const type = res.headers.get('content-type') || '';
    if (res.ok && type.startsWith('audio/')) {
      const blob = await res.blob();
      return blob.size > 44 ? { ok: true, blob } : { ok: false, error: 'AI_EMPTY' };
    }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { ok: false, error: data?.error || 'AI_UNAVAILABLE' };
  } catch {
    return { ok: false, error: 'NETWORK' };
  } finally {
    clearTimeout(timer);
  }
}

/** یک WAV بی‌صدای کوتاه؛ برای «باز کردن قفل» پخش صدا در مرورگرهای موبایل در لحظهٔ کلیک کاربر. */
export function silentWavBlob() {
  const sampleRate = 8000;
  const dataBytes = sampleRate / 10 * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buffer);
  const writeStr = (offset, s) => { for (let i = 0; i < s.length; i++) v.setUint8(offset + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); writeStr(8, 'WAVE');
  writeStr(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  writeStr(36, 'data'); v.setUint32(40, dataBytes, true);
  return new Blob([buffer], { type: 'audio/wav' });
}

/** در Safari آیفون تنظیم volume عنصر صوتی بی‌اثر است و مقدار همیشه ۱ می‌ماند. */
export function volumeAdjustable(audio) {
  const before = audio.volume;
  audio.volume = 0.5;
  const ok = audio.volume === 0.5;
  audio.volume = before;
  return ok;
}

/**
 * پخش‌کنندهٔ واحد: فقط یک صدا همزمان؛ قبل از پخش جدید، صدای قبلی متوقف می‌شود.
 * unlock() باید مستقیماً در یک رویداد کلیک صدا زده شود تا پخش بعدی (پس از دریافت صدا از سرور) در موبایل مجاز باشد.
 * پخش مستقیم داخل کلیک (مثل «تکرار») نیازی به unlock ندارد.
 */
export function createPlayer({ onEnded } = {}) {
  const audio = new Audio();
  audio.addEventListener('ended', () => onEnded?.());
  let currentUrl = null;
  let silentUrl = null;
  let rate = 1;
  const volumeSupported = volumeAdjustable(audio);
  return {
    audio,
    volumeSupported,
    unlock() {
      // اگر صدایی در حال پخش است، جایگزین‌کردن src آن را قطع می‌کرد.
      if (!audio.paused) return;
      if (!silentUrl) silentUrl = URL.createObjectURL(silentWavBlob());
      audio.src = silentUrl;
      // promise با «شروع» پخش حل می‌شود، نه پایان آن؛ اگر تا آن لحظه صدای واقعی جایگزین شده باشد نباید قطعش کنیم.
      audio.play().then(() => { if (audio.src === silentUrl) audio.pause(); }).catch(() => {});
    },
    /** @returns {Promise<{ok: boolean, error?: 'NOT_ALLOWED'|'ABORTED'|'PLAY_FAILED'}>} */
    async play(blob) {
      audio.pause();
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      currentUrl = URL.createObjectURL(blob);
      audio.src = currentUrl;
      // تغییر src الگوریتم load را اجرا می‌کند و سرعت را به defaultPlaybackRate برمی‌گرداند.
      audio.playbackRate = rate;
      try {
        await audio.play();
        return { ok: true };
      } catch (err) {
        const error = err?.name === 'NotAllowedError' ? 'NOT_ALLOWED' : err?.name === 'AbortError' ? 'ABORTED' : 'PLAY_FAILED';
        return { ok: false, error };
      }
    },
    stop() { audio.pause(); },
    /** حجم صدا بین ۰ و ۱. */
    setVolume(v) {
      const n = Math.min(1, Math.max(0, Number(v)));
      audio.volume = Number.isFinite(n) ? n : 1;
      return audio.volume;
    },
    /** سرعت پخش؛ بین ۰٫۵ تا ۲ مجاز است، زیر و بم حفظ می‌شود و برای صداهای بعدی هم می‌ماند. */
    setRate(next) {
      rate = Math.min(2, Math.max(0.5, Number(next) || 1));
      audio.defaultPlaybackRate = rate;
      audio.playbackRate = rate;
      audio.preservesPitch = true;
      return rate;
    },
    dispose() {
      audio.pause();
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      if (silentUrl) URL.revokeObjectURL(silentUrl);
      currentUrl = null;
      silentUrl = null;
    },
  };
}

/** @returns {Promise<string>} داده base64 بدون پیشوند data: */
export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      resolve(s.slice(s.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** انتخاب قالب ضبط پشتیبانی‌شده توسط مرورگر (بدون codec اضافه، چون سرور همان نوع پایه را می‌خواهد). */
export function pickRecordingMime() {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return null;
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || null;
}

export function baseMime(type) {
  return String(type || '').split(';')[0].trim();
}
