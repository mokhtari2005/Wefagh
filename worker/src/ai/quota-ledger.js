// دفتر رزرو سهمیهٔ دستیار وکیل — طرح پیشنهادی (مرحلهٔ ۲A، کار ۷).
//
// این ماژول به هیچ مسیر تولید وصل نیست و رفتار تولید را تغییر نمی‌دهد.
// فقط منطق رزرو/ثبت نتیجه/بازپرداخت اتمیک و ضدتکرار را پیاده می‌کند تا
// طرح اصلاح سهمیه با تست واحد قابل بررسی باشد.
//
// مسئله‌ای که حل می‌کند (routes.js):
//  - سهمیه پیش از تولید کسر می‌شود (assistant ‏1092‏ و assistantStream ‏1167‏)؛
//  - بازپرداخت فقط در خطایِ پیش از پاسخ انجام می‌شود؛ خطای پس از نخستین تکهٔ
//    استریم (‏1264‏: ‏if (!sentAnyDelta)‎) و تایم‌اوت مرورگر (که سرور از آن
//    خبر ندارد) بازپرداخت نمی‌شوند؛
//  - بازپرداختِ فعلی (‏754‏: ‏refundAssistantDailyQuota‎) شناسهٔ درخواست ندارد:
//    اگر دو بار صدا زده شود، شمارنده دو بار کم می‌شود.
//
// طرح: «رزرو پیش از تولید، ثبت نتیجه پس از آن»
//  ۱. فرانت‌اند برای هر اقدامِ ارسال، یک شناسهٔ یکتا (‏X-Request-Id‎) می‌سازد و
//     در تلاش مجددِ همان اقدام (از جمله بازگشتِ استریم به غیراستریم) همان
//     شناسه را دوباره می‌فرستد.
//  ۲. رزرو: درج ردیف دفتر با همان شناسه (‏ON CONFLICT DO NOTHING‎) و سپس
//     همان مصرف اتمیکِ موجود (‏consumeAssistantDailyQuota‎)؛ سقف ۲۰ پرسش/روز
//     همچنان پیش از تولید و به‌صورت اتمیک نگه داشته می‌شود (مدیر از سقف معاف است).
//  ۳. نتیجه: موفقیت (حتی جزئی، پس از نخستین تکه) → ‏consumed‎؛ خطای پیش از
//     تحویل → ‏refund‎ اتمیک با نگهبان ‏nonce‎ (بازپرداخت دوباره ناممکن)؛
//     قطع ارتباطِ ناشناخته → ردیف ‏reserved‎ می‌ماند و جاروب‌کننده پس از
//     پنجرهٔ زمانی (۱۰ دقیقه) آن را بازپرداخت می‌کند.
//  ۴. جدول دفتر نیازمند Migration جداگانه است که در این مرحله پیشنهاد می‌شود
//     و اعمال نشده است (‏QUOTA_LEDGER_SCHEMA‎ پایین را ببینید)؛ تست‌ها جدول
//     را خودشان می‌سازند.
//
// نکتهٔ اتمیک‌بودن: ‏env.DB.batch‎ در D1 تولید یک تراکنش واحد است؛ در
// آداپتر تست (‏tests/helpers/d1-sqlite.js‎) ‏batch‎ تراکنشی نیست. نگهبان
// ‏nonce‎ طوری طراحی شده که حتی با اجرای ترتیبی هم بازپرداختِ دوباره
// ناممکن باشد؛ تنها پنجرهٔ باقی‌مانده (قطع‌شدن میان دو دستور) با ستون
// ‏refund_applied_at‎ و تابع ‏reconcileUnappliedRefunds‎ قابل ترمیم است.
import {
  consumeAssistantDailyQuota,
  assistantQuotaDay,
  quotaIdentities,
  ASSISTANT_DAILY_LIMIT,
} from './routes.js';

/** اسکیمای پیشنهادی جدول دفتر — فقط پیشنهاد؛ در این مرحله Migration ندارد. */
export const QUOTA_LEDGER_SCHEMA = `
CREATE TABLE IF NOT EXISTS assistant_quota_reservations (
  request_id TEXT PRIMARY KEY,
  identity_hash TEXT NOT NULL,
  quota_day TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('reserved', 'consumed', 'rejected', 'refunded', 'failed')),
  refund_nonce TEXT,
  refund_applied_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_quota_reservations_identity_day
  ON assistant_quota_reservations(identity_hash, quota_day);
CREATE INDEX IF NOT EXISTS idx_quota_reservations_stale
  ON assistant_quota_reservations(outcome, created_at);
`;

export const QUOTA_RESERVATION_OUTCOMES = Object.freeze([
  'reserved',
  'consumed',
  'rejected',
  'refunded',
  'failed',
]);

/** پنجرهٔ جاروب ردیف‌های رها‌شده: بلندتر از بدترین زنجیرهٔ سرور (~۱۳۵ ثانیه). */
export const QUOTA_STALE_AFTER_MS = 10 * 60 * 1000;

/** شناسهٔ درخواست معتبر: UUID یا توکن URL-safe؛ غیر آن یعنی مسیر قدیمی (بدون دفتر). */
export function normalizeRequestId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) return trimmed.toLowerCase();
  if (/^[A-Za-z0-9_-]{8,64}$/.test(trimmed)) return trimmed;
  return null;
}

async function hashIdentity(identity) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function primaryIdentityHash(request, user) {
  return hashIdentity(quotaIdentities(request, user)[0]);
}

async function markReservation(env, requestId, outcome) {
  const result = await env.DB.prepare(
    "UPDATE assistant_quota_reservations SET outcome = ?2, " +
    "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') " +
    'WHERE request_id = ?1 AND outcome = \'reserved\'',
  ).bind(requestId, outcome).run();
  return Number(result?.meta?.changes ?? 0) > 0;
}

/** مصرف اتمیکِ موجود برای یک رزرو تازه؛ نتیجه را به وضعیت دفتر ترجمه می‌کند. */
async function consumeForReservation(env, request, user, requestId, quotaDay, now) {
  let quota;
  try {
    quota = await consumeAssistantDailyQuota(env, request, user, now);
  } catch {
    await markReservation(env, requestId, 'failed').catch(() => {});
    return { status: 'failed', requestId, quotaDay };
  }
  if (quota.unavailable) {
    await markReservation(env, requestId, 'failed').catch(() => {});
    return { status: 'unavailable', requestId, quotaDay };
  }
  if (!quota.allowed) {
    await markReservation(env, requestId, 'rejected').catch(() => {});
    return { status: 'rejected', requestId, quotaDay, limit: ASSISTANT_DAILY_LIMIT };
  }
  return { status: 'reserved', requestId, quotaDay };
}

/**
 * رزرو سهمیه برای یک اقدامِ ارسال.
 *
 * بازگشت:
 *  - reserved: رزرو تازه و مصرف‌شده؛ تولید می‌تواند آغاز شود.
 *  - duplicate_in_flight: همان شناسه هم‌اکنون در حال اجراست؛ دوباره مصرف نشد.
 *  - duplicate_consumed: همان اقدام پیش‌تر پاسخ گرفته است؛ دوباره مصرف نشد.
 *  - duplicate_refunded / duplicate_rejected: همان اقدام پیش‌تر ناموفق/رد شده بود؛
 *    رزرو تازه برای تلاش مجدد انجام شد (بازگشت، وضعیت تازه است).
 *  - duplicate_failed: مصرفِ قبلی نامشخص ماند؛ تلاش مجددِ خودکار ممنوع است.
 *  - rejected: سقف روزانه پر است؛ چیزی مصرف نشد.
 *  - invalid_request_id: شناسه معتبر نیست؛ فراخواننده باید مسیر قدیمی را برود.
 *  - unavailable / failed: سهمیه در دسترس نیست / مصرف نامشخص ماند.
 */
export async function reserveAssistantQuota(env, request, user, requestId, now = new Date()) {
  const normalized = normalizeRequestId(requestId);
  if (!normalized) return { status: 'invalid_request_id', requestId: null };
  if (!env?.DB) return { status: 'unavailable', requestId: normalized };
  const quotaDay = assistantQuotaDay(now);
  const hash = await primaryIdentityHash(request, user);

  const inserted = await env.DB.prepare(
    'INSERT INTO assistant_quota_reservations (request_id, identity_hash, quota_day, outcome) ' +
    "VALUES (?1, ?2, ?3, 'reserved') ON CONFLICT(request_id) DO NOTHING",
  ).bind(normalized, hash, quotaDay).run();
  if (Number(inserted?.meta?.changes ?? 0) > 0) {
    return consumeForReservation(env, request, user, normalized, quotaDay, now);
  }

  const row = await env.DB.prepare(
    'SELECT identity_hash, quota_day, outcome FROM assistant_quota_reservations WHERE request_id = ?1',
  ).bind(normalized).first();
  if (!row) return { status: 'unknown', requestId: normalized, quotaDay };
  if (row.identity_hash !== hash) return { status: 'identity_mismatch', requestId: normalized, quotaDay };
  if (row.outcome === 'reserved') return { status: 'duplicate_in_flight', requestId: normalized, quotaDay };
  if (row.outcome === 'consumed') return { status: 'duplicate_consumed', requestId: normalized, quotaDay };
  if (row.outcome === 'failed') return { status: 'duplicate_failed', requestId: normalized, quotaDay };
  if (row.outcome === 'refunded' || row.outcome === 'rejected') {
    // تلاش مجددِ همان اقدام پس از بازپرداخت/رد: رزرو تازه با همان شناسه.
    const reset = await env.DB.prepare(
      "UPDATE assistant_quota_reservations SET identity_hash = ?2, quota_day = ?3, outcome = 'reserved', " +
      "refund_nonce = NULL, refund_applied_at = NULL, " +
      "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') " +
      'WHERE request_id = ?1 AND outcome IN (\'refunded\', \'rejected\')',
    ).bind(normalized, hash, quotaDay).run();
    if (Number(reset?.meta?.changes ?? 0) === 0) {
      return { status: 'duplicate_' + row.outcome, requestId: normalized, quotaDay };
    }
    const fresh = await consumeForReservation(env, request, user, normalized, quotaDay, now);
    return { ...fresh, retried: true };
  }
  return { status: 'unknown', requestId: normalized, quotaDay };
}

/**
 * ثبت تحویل پاسخ: فقط از وضعیت ‏reserved‎ به ‏consumed‎.
 * پس از نخستین تکهٔ تحویل‌شده هم ‏consumed‎ است؛ بازپرداختِ بعد از آن ناممکن می‌شود.
 */
export async function settleAssistantQuotaReservation(env, requestId, outcome = 'consumed') {
  const normalized = normalizeRequestId(requestId);
  if (!normalized || !env?.DB || outcome !== 'consumed') return { settled: false };
  const result = await env.DB.prepare(
    "UPDATE assistant_quota_reservations SET outcome = 'consumed', " +
    "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') " +
    "WHERE request_id = ?1 AND outcome = 'reserved'",
  ).bind(normalized).run();
  return { settled: Number(result?.meta?.changes ?? 0) > 0 };
}

/**
 * بازپرداخت اتمیک و ضدتکرار برای یک درخواستِ ناموفقِ بدون تحویل.
 *
 * شناسهٔ درخواست، خودِ مجوز است (UUID غیرقابل حدس)؛ کاهش شمارنده با
 * ‏identity_hash‎ و ‏quota_day‎ِ ذخیره‌شده انجام می‌شود، نه با هویتِ لحظهٔ
 * فراخوانی — پس تغییر IP مهمان میان مصرف و بازپرداخت، بازپرداخت را خراب نمی‌کند.
 * بازپرداخت فقط شمارنده را کم می‌کند؛ سوءاستفاده با شناسهٔ لو‌رفته حداکثر
 * یک سهمیه به قربانی برمی‌گرداند، نه اینکه سهمیهٔ تازه بسازد.
 *
 * نگهبان ‏nonce‎: کاهش شمارنده فقط وقتی اعمال می‌شود که همین فراخوانی، همین
 * ردیف را به ‏refunded‎ برده باشد؛ فراخوانیِ دوم ‏nonce‎ تازه دارد و شرط
 * ‏EXISTS‎ آن برقرار نمی‌شود، پس شمارنده دوباره کم نمی‌شود.
 */
export async function refundAssistantQuotaReservation(env, requestId) {
  const normalized = normalizeRequestId(requestId);
  if (!normalized) return { refunded: false, reason: 'invalid_request_id' };
  if (!env?.DB) return { refunded: false, reason: 'unavailable' };
  const row = await env.DB.prepare(
    'SELECT identity_hash, quota_day, outcome FROM assistant_quota_reservations WHERE request_id = ?1',
  ).bind(normalized).first();
  if (!row) return { refunded: false, reason: 'no_reservation' };
  if (row.outcome === 'refunded') return { refunded: false, reason: 'already_refunded' };
  if (row.outcome === 'consumed') return { refunded: false, reason: 'already_delivered' };
  if (row.outcome === 'rejected' || row.outcome === 'failed') return { refunded: false, reason: 'nothing_consumed' };
  if (row.outcome !== 'reserved') return { refunded: false, reason: 'unknown_outcome' };

  const nonce = crypto.randomUUID();
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE assistant_quota_reservations SET outcome = 'refunded', refund_nonce = ?2, " +
      "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') " +
      "WHERE request_id = ?1 AND outcome = 'reserved'",
    ).bind(normalized, nonce),
    env.DB.prepare(
      'UPDATE assistant_daily_quotas SET request_count = request_count - 1, ' +
      "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') " +
      'WHERE identity_hash = ?1 AND quota_day = ?2 AND request_count > 0 ' +
      'AND EXISTS (SELECT 1 FROM assistant_quota_reservations ' +
      "WHERE request_id = ?3 AND refund_nonce = ?4 AND outcome = 'refunded')",
    ).bind(row.identity_hash, row.quota_day, normalized, nonce),
    env.DB.prepare(
      "UPDATE assistant_quota_reservations SET refund_applied_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') " +
      "WHERE request_id = ?1 AND refund_nonce = ?2 AND outcome = 'refunded'",
    ).bind(normalized, nonce),
  ]);
  const transitioned = Number(results?.[0]?.meta?.changes ?? 0);
  return {
    refunded: transitioned > 0,
    reason: transitioned > 0 ? 'refunded' : 'already_refunded',
    refundNonce: nonce,
  };
}

/**
 * جاروب ردیف‌های ‏reserved‎ِ رها‌شده (قطع ارتباطِ ناشناخته برای سرور، از جمله
 * تایم‌اوت مرورگر): فقط ردیف‌های قدیمی‌تر از پنجره بازپرداخت می‌شوند؛ ردیفی که
 * هنوز در پنجره است، ممکن است درخواستِ زنده باشد و دست نمی‌خورد.
 * برای اتصال آینده به کرون یا برای فراخوانیِ تنبل در ‏reserve‎ طراحی شده است.
 */
export async function refundStaleReservations(env, { olderThanMs = QUOTA_STALE_AFTER_MS, now = new Date(), limit = 100 } = {}) {
  if (!env?.DB) return { refunded: [], skipped: 0 };
  const cutoff = new Date(now.getTime() - olderThanMs).toISOString();
  const rows = await env.DB.prepare(
    "SELECT request_id FROM assistant_quota_reservations WHERE outcome = 'reserved' AND created_at < ?1 " +
    'ORDER BY created_at ASC LIMIT ?2',
  ).bind(cutoff, limit).all();
  const refunded = [];
  for (const row of rows?.results ?? []) {
    const result = await refundAssistantQuotaReservation(env, row.request_id);
    if (result.refunded) refunded.push(row.request_id);
  }
  return { refunded, skipped: (rows?.results ?? []).length - refunded.length };
}

/**
 * ترمیم ردیف‌های ‏refunded‎ که ‏refund_applied_at‎ ندارند (کاهش شمارنده در
 * همان دسته اعمال نشده است). با ‏batch‎ اتمیکِ D1 این حالت رخ نمی‌دهد؛ این
 * تابع فقط تور ایمنی برای تقسیمِ آیندهٔ دسته یا خطای جزئی است. شرط
 * ‏refund_applied_at IS NULL‎ در کاهش، اعمالِ دوبارهٔ بازپرداخت کامل را
 * ناممکن می‌کند.
 */
export async function reconcileUnappliedRefunds(env, { limit = 100 } = {}) {
  if (!env?.DB) return { applied: 0, checked: 0 };
  const rows = await env.DB.prepare(
    "SELECT request_id, identity_hash, quota_day, refund_nonce FROM assistant_quota_reservations " +
    "WHERE outcome = 'refunded' AND refund_applied_at IS NULL AND refund_nonce IS NOT NULL LIMIT ?1",
  ).bind(limit).all();
  let applied = 0;
  for (const row of rows?.results ?? []) {
    const results = await env.DB.batch([
      env.DB.prepare(
        'UPDATE assistant_daily_quotas SET request_count = request_count - 1, ' +
        "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') " +
        'WHERE identity_hash = ?1 AND quota_day = ?2 AND request_count > 0 ' +
        'AND EXISTS (SELECT 1 FROM assistant_quota_reservations ' +
        "WHERE request_id = ?3 AND refund_nonce = ?4 AND outcome = 'refunded' AND refund_applied_at IS NULL)",
      ).bind(row.identity_hash, row.quota_day, row.request_id, row.refund_nonce),
      env.DB.prepare(
        "UPDATE assistant_quota_reservations SET refund_applied_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') " +
        "WHERE request_id = ?1 AND refund_nonce = ?2 AND outcome = 'refunded'",
      ).bind(row.request_id, row.refund_nonce),
    ]);
    if (Number(results?.[0]?.meta?.changes ?? 0) > 0) applied += 1;
  }
  return { applied, checked: (rows?.results ?? []).length };
}
