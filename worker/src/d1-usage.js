// ثبت مصرف واقعی D1 (rows_read) به تفکیک مسیر؛ برای پایش سقف روزانهٔ رایگان.
// پاسخ هر پرس‌وجوی D1 در `meta`، rows_read/rows_written را برمی‌گرداند. این ثبت
// فقط یک خط لاگ JSON ساخت‌یافته در Workers Logs می‌نویسد و خودش هیچ خواندن یا
// نوشتن اضافه‌ای روی D1 انجام نمی‌دهد؛ جمع روزانه از روی همین لاگ‌ها به دست می‌آید.
//
// شمارندهٔ تجمیعی KV (هشدار ۴ میلیون ردیف): همان مقدار rows_read هر مسیر،
// علاوه بر لاگ، در KV جمع می‌شود تا وقتی مجموع روز جاری UTC از آستانه گذشت،
/// یک‌بار هشدار مدیریتی فرستاده شود. KV به‌جای D1 انتخاب شده چون خواندن D1
// در همان لحظه‌ای که سقف تمام شده، خودش ناموفق است. هیچ خواندن/نوشتن اضافه‌ای
// روی D1 ایجاد نمی‌شود؛ فقط KV خوانده/نوشته می‌شود.
//  - کلید شمارنده: `d1-rows-read:YYYY-MM-DD` (روز UTC) با TTL تا پایان روز UTC.
//  - نوشتن KV در هر فراخوانی انجام نمی‌شود: ردیف‌ها در حافظهٔ همین ایزوله
//    جمع می‌شوند و هر ۱۰٬۰۰۰ ردیف یک‌بار (یک get + یک put) به KV می‌روند؛
///   سهمیهٔ نوشتن رایگان KV هزار در روز است و با این دسته‌بندی، حتی در سقف
//    ۵ میلیون ردیف، حداکثر ~۵۰۰ نوشتن شمارنده در روز لازم می‌شود. با از بین
//    رفتن ایزوله، کمتر از ۱۰٬۰۰۰ ردیفِ ثبت‌نشده ممکن است گم شود؛ لاگ‌های
//    ساخت‌یافتهٔ d1-usage همچنان مرجع دقیق‌اند.
//  - خواندن شمارنده برای تصمیم هشدار فقط هنگام همان flush انجام می‌شود
//    (مقدار تازه از همان read-modify-write به دست می‌آید) و پس از عبور از
//    آستانه، هر flush بعدی فقط پرچم KV را می‌خواند؛ هشدار با پرچم
//    `d1-alert-sent:YYYY-MM-DD` روزی یک‌بار فرستاده می‌شود.
import { json } from './http.js';
import { requireMailAdmin } from './admin-mail.js';
import { sendMessage, telegramConfigured } from './telegram/api.js';
import { sendMail } from './email/resend.js';

export const D1_USAGE_DAILY_BUDGET = 4_000_000;
export const D1_USAGE_ALERT_THRESHOLD = D1_USAGE_DAILY_BUDGET;
// سقف روزانهٔ خواندن در پلن رایگان D1، پنج میلیون ردیف است.
export const D1_USAGE_FREE_TIER_DAILY_LIMIT = 5_000_000;
export const D1_USAGE_FLUSH_ROWS = 10_000;

export function reportD1Usage(route, meta, extra = {}) {
  const rowsRead = Number(meta?.rows_read ?? 0) || 0;
  const rowsWritten = Number(meta?.rows_written ?? 0) || 0;
  if (!rowsRead && !rowsWritten && !extra.cacheHit) return undefined;
  try {
    console.log(JSON.stringify({
      where: 'd1-usage',
      route,
      rowsRead,
      rowsWritten,
      cacheHit: Boolean(extra.cacheHit),
      ...(extra.note ? { note: extra.note } : {}),
    }));
  } catch {
    // ثبت مصرف هرگز مانع پاسخ نمی‌شود.
  }
  // ردیابی KV بهترین‌تلاش است و هرگز خطا پرتاب نمی‌کند؛ فراخواننده می‌تواند
  // برای ماندگاری flush، وعدهٔ برگشتی را await کند.
  if (extra.env && rowsRead > 0) return trackD1UsageRows(extra.env, route, rowsRead);
  return undefined;
}

/** کلید شمارندهٔ روز جاری UTC، مثل `d1-rows-read:2026-11-30`. */
export function d1UsageDayKey(now = new Date()) {
  return `d1-rows-read:${now.toISOString().slice(0, 10)}`;
}

/** پرچم «هشدار امروز فرستاده شد»؛ روزی یک‌بار هشدار. */
export function d1UsageAlertKey(now = new Date()) {
  return `d1-alert-sent:${now.toISOString().slice(0, 10)}`;
}

/** ثانیه تا پایان روز جاری UTC؛ TTL کلیدهای روزانه. حداقل ۶۰ ثانیه. */
export function secondsUntilEndOfUtcDay(now = new Date()) {
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(60, Math.floor((end - now.getTime()) / 1000));
}

export function d1UsageAlertText({ date, total, threshold }) {
  return [
    'هشدار مصرف D1 بانک قوانین',
    `مجموع خواندن‌های امروز (${date} UTC) به ${Number(total || 0).toLocaleString('en-US')} ردیف رسید؛ آستانهٔ هشدار ${Number(threshold || 0).toLocaleString('en-US')} ردیف است.`,
    `سقف روزانهٔ رایگان D1 پنج میلیون ردیف است؛ پس از آن تا نیمه‌شب UTC خواندن‌های D1 ناموفق می‌شوند.`,
    'جزئیات: پنل مدیر ← وضعیت مصرف D1 (/api/admin/d1-usage) و لاگ‌های d1-usage.',
  ].join('\n');
}

// وضعیت انباشت در حافظهٔ ایزوله؛ فقط برای تست بازنشانی می‌شود.
let pendingRows = 0;
let flushChain = Promise.resolve();
let alertSentDay = '';

/** فقط برای تست: انباشت و پرچم هشدار درون‌حافظه‌ای را بازنشانی می‌کند. */
export function resetD1UsageTrackerForTests() {
  pendingRows = 0;
  flushChain = Promise.resolve();
  alertSentDay = '';
}

/**
 * rows_read یک مسیر را به شمارندهٔ روزانهٔ KV اضافه می‌کند.
 * بدون binding، یا با rowsRead صفر، هیچ کاری نمی‌کند و هرگز خطا نمی‌دهد.
 * flushها در یک ایزوله زنجیره‌ای (سریال) اجرا می‌شوند تا read-modify-write
 * هم‌زمان، شمارش یک دسته را گم نکند؛ بین ایزوله‌های مختلف ممکن است یک دسته
 * کم شمرده شود و لاگ، مرجع دقیق می‌ماند.
 */
export async function trackD1UsageRows(env, route, rowsRead, now = new Date()) {
  const kv = env?.D1_USAGE_KV;
  const rows = Number(rowsRead || 0) || 0;
  if (!kv || rows <= 0) return { tracked: false };
  pendingRows += rows;
  if (pendingRows < D1_USAGE_FLUSH_ROWS) return { tracked: true, flushed: false };
  const batch = pendingRows;
  pendingRows = 0;
  const run = async () => {
    try {
      const total = await flushD1UsageBatch(env, batch, now);
      return { tracked: true, flushed: true, total };
    } catch (err) {
      // شکست KV هرگز مسیر اصلی را مختل نمی‌کند؛ دسته برای تلاش بعدی
      // (با رسیدن ردیف‌های تازه) به انباشت برمی‌گردد.
      pendingRows += batch;
      console.error(JSON.stringify({ where: 'd1-usage.kv', route, error: err?.name || 'Error' }));
      return { tracked: false, flushed: false };
    }
  };
  flushChain = flushChain.then(run, run);
  return flushChain;
}

async function flushD1UsageBatch(env, batch, now = new Date()) {
  const kv = env.D1_USAGE_KV;
  const dayKey = d1UsageDayKey(now);
  const ttl = secondsUntilEndOfUtcDay(now);
  const current = await kv.get(dayKey, 'text');
  const total = (Number(current || 0) || 0) + batch;
  await kv.put(dayKey, String(total), { expirationTtl: ttl });
  if (total >= D1_USAGE_ALERT_THRESHOLD) {
    await maybeSendD1UsageAlert(env, total, now, ttl);
  }
  return total;
}

async function maybeSendD1UsageAlert(env, total, now = new Date(), ttl = secondsUntilEndOfUtcDay(now)) {
  const kv = env.D1_USAGE_KV;
  const date = now.toISOString().slice(0, 10);
  if (alertSentDay === date) return { sent: false, reason: 'already_sent_memory' };
  try {
    const flag = await kv.get(d1UsageAlertKey(now), 'text');
    if (flag) {
      alertSentDay = date;
      return { sent: false, reason: 'already_sent' };
    }
    // پرچم پیش از ارسال گذاشته می‌شود تا تلاش هم‌زمان یا خطای ارسال،
    // هشدار را دو بار نفرستد.
    await kv.put(d1UsageAlertKey(now), '1', { expirationTtl: ttl });
    alertSentDay = date;
  } catch (err) {
    console.error(JSON.stringify({ where: 'd1-usage.alert-flag', error: err?.name || 'Error' }));
    return { sent: false, reason: 'flag_failed' };
  }
  return sendD1UsageAlert(env, { date, total, threshold: D1_USAGE_ALERT_THRESHOLD });
}

/**
 * هشدار را از کانال‌های موجود و بدون D1 می‌فرستد: ایمیل مدیر با Resend
 * (به ADMIN_EMAIL) و تلگرام (اگر TELEGRAM_ADMIN_CHAT_ID تنظیم شده باشد).
 * همیشه یک خط لاگ هشدار هم می‌نویسد تا حتی بدون هیچ کانالی، هشدار در
 * Workers Logs دیده شود. نتیجهٔ هر کانال برگردانده می‌شود.
 */
export async function sendD1UsageAlert(env, { date, total, threshold = D1_USAGE_ALERT_THRESHOLD } = {}) {
  const text = d1UsageAlertText({ date, total, threshold });
  const channels = { email: false, telegram: false };
  const adminEmail = String(env?.ADMIN_EMAIL || '').trim();
  if (adminEmail) {
    try {
      const mailer = env.mailer ?? ((args) => sendMail({ env, ...args }));
      await mailer({
        to: adminEmail,
        subject: 'هشدار مصرف D1 بانک قوانین | آکادمی وکالت شهرام مختاری',
        text: text + '\n\n' + ((env.PUBLIC_BASE_URL || env.BASE_URL || 'https://mokhtari.ir') + '/#/admin'),
      });
      channels.email = true;
    } catch (err) {
      console.error(JSON.stringify({ where: 'd1-usage.alert-email', error: err?.name || 'Error' }));
    }
  }
  const adminChatId = String(env?.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  if (adminChatId && telegramConfigured(env)) {
    try {
      channels.telegram = await sendMessage(env, adminChatId, text);
    } catch (err) {
      console.error(JSON.stringify({ where: 'd1-usage.alert-telegram', error: err?.name || 'Error' }));
    }
  }
  try {
    console.log(JSON.stringify({
      where: 'd1-usage-alert',
      date, total, threshold,
      emailSent: channels.email, telegramSent: channels.telegram,
      emailConfigured: Boolean(adminEmail && env?.RESEND_API_KEY),
      telegramConfigured: Boolean(adminChatId && telegramConfigured(env)),
    }));
  } catch {
    // لاگ هشدار هرگز مانع پاسخ نمی‌شود.
  }
  return { sent: channels.email || channels.telegram, channels };
}

/** وضعیت امروز شمارنده برای پنل مدیر؛ فقط KV می‌خواند، D1 نه. */
export async function getD1UsageStatus(env, now = new Date()) {
  const date = now.toISOString().slice(0, 10);
  const kv = env?.D1_USAGE_KV;
  const channels = {
    email: Boolean(String(env?.ADMIN_EMAIL || '').trim() && env?.RESEND_API_KEY),
    telegram: Boolean(String(env?.TELEGRAM_ADMIN_CHAT_ID || '').trim() && telegramConfigured(env)),
  };
  if (!kv) {
    return { kvConfigured: false, date, rowsReadToday: null, threshold: D1_USAGE_ALERT_THRESHOLD, freeTierDailyLimit: D1_USAGE_FREE_TIER_DAILY_LIMIT, alertSent: false, alertChannels: channels };
  }
  let rowsReadToday = 0;
  let alertSent = false;
  try {
    rowsReadToday = Number((await kv.get(d1UsageDayKey(now), 'text')) || 0) || 0;
    alertSent = Boolean(await kv.get(d1UsageAlertKey(now), 'text'));
  } catch (err) {
    console.error(JSON.stringify({ where: 'd1-usage.status', error: err?.name || 'Error' }));
    return { kvConfigured: true, date, rowsReadToday: null, threshold: D1_USAGE_ALERT_THRESHOLD, freeTierDailyLimit: D1_USAGE_FREE_TIER_DAILY_LIMIT, alertSent: false, alertChannels: channels, error: 'KV_READ_FAILED' };
  }
  return { kvConfigured: true, date, rowsReadToday, threshold: D1_USAGE_ALERT_THRESHOLD, freeTierDailyLimit: D1_USAGE_FREE_TIER_DAILY_LIMIT, alertSent, alertChannels: channels };
}

/** GET /api/admin/d1-usage ← وضعیت مصرف امروز D1 برای پنل مدیر (بدون D1). */
export async function handleD1UsageStatus(request, env, path) {
  if (path !== '/api/admin/d1-usage') return null;
  if (request.method !== 'GET') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
  const access = await requireMailAdmin(request, env);
  if (access.response) return access.response;
  const status = await getD1UsageStatus(env);
  return json({ ok: true, ...status });
}
