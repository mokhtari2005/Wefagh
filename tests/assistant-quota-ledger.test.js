// تست‌های واحد طرح دفتر رزرو سهمیه (مرحلهٔ ۲A، کار ۷).
// این تست‌ها فقط ماژول تازهٔ worker/src/ai/quota-ledger.js را می‌آزمایند؛
// هیچ مسیر تولیدی سیم‌کشی نشده و رفتار تولید تغییر نمی‌کند.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUOTA_LEDGER_SCHEMA,
  QUOTA_STALE_AFTER_MS,
  normalizeRequestId,
  reserveAssistantQuota,
  settleAssistantQuotaReservation,
  refundAssistantQuotaReservation,
  refundStaleReservations,
  reconcileUnappliedRefunds,
} from '../worker/src/ai/quota-ledger.js';
import { createTestDb } from './helpers/d1-sqlite.js';

function request(ip) {
  return new Request('https://mokhtari.ir/api/ai/assistant', {
    headers: { 'cf-connecting-ip': ip },
  });
}

function setupDb() {
  const DB = createTestDb();
  DB.raw.exec(QUOTA_LEDGER_SCHEMA);
  return DB;
}

function quotaCount(DB) {
  const row = DB.raw.prepare('SELECT request_count FROM assistant_daily_quotas').get();
  return row ? row.request_count : 0;
}

function reservationOutcome(DB, requestId) {
  const row = DB.raw.prepare('SELECT outcome FROM assistant_quota_reservations WHERE request_id = ?').get(requestId);
  return row?.outcome ?? null;
}

const NOW = new Date('2026-12-01T10:00:00.000Z');
const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

test('اسکیمای پیشنهادی دفتر، جدول رزرو را با وضعیت‌های مجاز می‌سازد', () => {
  const DB = setupDb();
  const row = DB.raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='assistant_quota_reservations'").get();
  assert.equal(row?.name, 'assistant_quota_reservations');
  assert.throws(() => DB.raw.prepare(
    "INSERT INTO assistant_quota_reservations (request_id, identity_hash, quota_day, outcome) VALUES ('x','h','2026-12-01','bogus')",
  ).run());
});

test('شناسهٔ درخواست: UUID معتبر است، رشتهٔ کوتاه یا خالی نیست', () => {
  assert.equal(normalizeRequestId(ID_A), ID_A);
  assert.equal(normalizeRequestId('req_abc-123'), 'req_abc-123');
  assert.equal(normalizeRequestId('x'), null);
  assert.equal(normalizeRequestId(''), null);
  assert.equal(normalizeRequestId(null), null);
  assert.equal(normalizeRequestId('a'.repeat(65)), null);
});

test('پاسخ موفق در زمان مجاز: رزرو، ثبت تحویل، شمارنده همان یک می‌ماند', async () => {
  const DB = setupDb();
  const user = { id: 'member-ok' };
  const reserved = await reserveAssistantQuota({ DB }, request('203.0.113.10'), user, ID_A, NOW);
  assert.equal(reserved.status, 'reserved');
  assert.equal(quotaCount(DB), 1);
  const settled = await settleAssistantQuotaReservation({ DB }, ID_A);
  assert.equal(settled.settled, true);
  assert.equal(reservationOutcome(DB, ID_A), 'consumed');
  assert.equal(quotaCount(DB), 1);
});

test('تکرار همان اقدام پس از تحویل: دوباره مصرف نمی‌شود', async () => {
  const DB = setupDb();
  const user = { id: 'member-dup' };
  await reserveAssistantQuota({ DB }, request('203.0.113.11'), user, ID_A, NOW);
  await settleAssistantQuotaReservation({ DB }, ID_A);
  const replay = await reserveAssistantQuota({ DB }, request('203.0.113.11'), user, ID_A, NOW);
  assert.equal(replay.status, 'duplicate_consumed');
  assert.equal(quotaCount(DB), 1);
});

test('شکست تمام مدل‌های زنجیره پیش از تحویل: بازپرداخت، شمارنده به صفر برمی‌گردد', async () => {
  const DB = setupDb();
  const user = { id: 'member-chain-fail' };
  await reserveAssistantQuota({ DB }, request('203.0.113.12'), user, ID_A, NOW);
  assert.equal(quotaCount(DB), 1);
  const refund = await refundAssistantQuotaReservation({ DB }, ID_A);
  assert.equal(refund.refunded, true);
  assert.equal(refund.reason, 'refunded');
  assert.equal(quotaCount(DB), 0);
  assert.equal(reservationOutcome(DB, ID_A), 'refunded');
});

test('بازپرداخت فقط یک‌بار: فراخوانی دوم و هم‌زمان، شمارنده را منفی نمی‌کند', async () => {
  const DB = setupDb();
  const user = { id: 'member-double-refund' };
  await reserveAssistantQuota({ DB }, request('203.0.113.13'), user, ID_A, NOW);
  const [first, second] = await Promise.all([
    refundAssistantQuotaReservation({ DB }, ID_A),
    refundAssistantQuotaReservation({ DB }, ID_A),
  ]);
  assert.equal([first.refunded, second.refunded].filter(Boolean).length, 1);
  assert.equal(quotaCount(DB), 0);
  const again = await refundAssistantQuotaReservation({ DB }, ID_A);
  assert.equal(again.refunded, false);
  assert.equal(again.reason, 'already_refunded');
  assert.equal(quotaCount(DB), 0);
});

test('شکست پس از نخستین تکه: تحویل جزئی ثبت می‌شود و بازپرداخت رد می‌شود', async () => {
  const DB = setupDb();
  const user = { id: 'member-after-chunk' };
  await reserveAssistantQuota({ DB }, request('203.0.113.14'), user, ID_A, NOW);
  // نخستین تکه رسید: همان settle شدنِ تحویل جزئی است.
  await settleAssistantQuotaReservation({ DB }, ID_A);
  const refund = await refundAssistantQuotaReservation({ DB }, ID_A);
  assert.equal(refund.refunded, false);
  assert.equal(refund.reason, 'already_delivered');
  assert.equal(quotaCount(DB), 1);
});

test('شکست پیش از نخستین تکه: بازپرداخت انجام می‌شود و اقدام دوباره مجاز است', async () => {
  const DB = setupDb();
  const user = { id: 'member-before-chunk' };
  await reserveAssistantQuota({ DB }, request('203.0.113.15'), user, ID_A, NOW);
  await refundAssistantQuotaReservation({ DB }, ID_A);
  assert.equal(quotaCount(DB), 0);
  // تلاش مجددِ همان اقدام (بازگشت استریم به غیراستریم) با همان شناسه:
  const retry = await reserveAssistantQuota({ DB }, request('203.0.113.15'), user, ID_A, NOW);
  assert.equal(retry.status, 'reserved');
  assert.equal(retry.retried, true);
  assert.equal(quotaCount(DB), 1);
});

test('تایم‌اوت فرانت‌اند (قطع ارتباط پیش از تحویل): جاروب، ردیف کهنه را بازپرداخت می‌کند', async () => {
  const DB = setupDb();
  const user = { id: 'member-timeout' };
  await reserveAssistantQuota({ DB }, request('203.0.113.16'), user, ID_A, NOW);
  // created_at با ساعت واقعی SQLite ثبت می‌شود؛ مبنای پنجره هم ساعت واقعی است.
  const reservedAt = Date.now();
  // ردیف هنوز تازه است: جاروب دست نمی‌زند.
  const fresh = await refundStaleReservations({ DB }, { now: new Date(reservedAt + 60_000) });
  assert.deepEqual(fresh.refunded, []);
  assert.equal(quotaCount(DB), 1);
  // پس از پنجره (۱۰ دقیقه): جاروب بازپرداخت می‌کند.
  const stale = await refundStaleReservations(
    { DB },
    { olderThanMs: QUOTA_STALE_AFTER_MS, now: new Date(reservedAt + QUOTA_STALE_AFTER_MS + 60_000) },
  );
  assert.deepEqual(stale.refunded, [ID_A]);
  assert.equal(quotaCount(DB), 0);
  assert.equal(reservationOutcome(DB, ID_A), 'refunded');
});

test('درخواست ناموفق سهمیه نمی‌سوزاند: پس از بازپرداخت، سهمیه کامل در دسترس است', async () => {
  const DB = setupDb();
  const user = { id: 'member-no-burn' };
  await reserveAssistantQuota({ DB }, request('203.0.113.17'), user, ID_A, NOW);
  await refundAssistantQuotaReservation({ DB }, ID_A);
  for (let i = 0; i < 20; i += 1) {
    const id = `33333333-3333-4333-8333-3333333333${String(i).padStart(2, '0')}`;
    assert.equal((await reserveAssistantQuota({ DB }, request('203.0.113.17'), user, id, NOW)).status, 'reserved');
  }
  assert.equal(quotaCount(DB), 20);
});

test('درخواست‌های هم‌زمان یک کاربر: بیست رزرو موازی می‌گذرند، بیست‌ویکمی رد می‌شود', async () => {
  const DB = setupDb();
  const user = { id: 'member-concurrent' };
  const ids = Array.from({ length: 20 }, (_, i) => `44444444-4444-4444-8444-4444444444${String(i).padStart(2, '0')}`);
  const results = await Promise.all(
    ids.map((id) => reserveAssistantQuota({ DB }, request('203.0.113.18'), user, id, NOW)),
  );
  assert.deepEqual(results.map((r) => r.status), Array(20).fill('reserved'));
  assert.equal(quotaCount(DB), 20);
  const twentyFirst = await reserveAssistantQuota({ DB }, request('203.0.113.18'), user, ID_B, NOW);
  assert.equal(twentyFirst.status, 'rejected');
  assert.equal(quotaCount(DB), 20);
  // تکرار همان اقدامِ ردشده هم سقف را دور نمی‌زند.
  const twentyFirstAgain = await reserveAssistantQuota({ DB }, request('203.0.113.18'), user, ID_B, NOW);
  assert.equal(twentyFirstAgain.status, 'rejected');
  assert.equal(quotaCount(DB), 20);
});

test('هم‌زمانی با همان شناسه: فقط یک مصرف، بقیه در حال اجرا گزارش می‌شوند', async () => {
  const DB = setupDb();
  const user = { id: 'member-same-id' };
  const results = await Promise.all(
    Array.from({ length: 5 }, () => reserveAssistantQuota({ DB }, request('203.0.113.19'), user, ID_A, NOW)),
  );
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, ['duplicate_in_flight', 'duplicate_in_flight', 'duplicate_in_flight', 'duplicate_in_flight', 'reserved']);
  assert.equal(quotaCount(DB), 1);
});

test('بازپرداخت به IP لحظهٔ فراخوانی وابسته نیست: مهمان با IP تازه هم بازپرداخت می‌گیرد', async () => {
  const DB = setupDb();
  await reserveAssistantQuota({ DB }, request('203.0.113.20'), null, ID_A, NOW);
  assert.equal(quotaCount(DB), 1);
  // بازپرداخت فقط شناسهٔ درخواست می‌خواهد؛ هویتِ ذخیره‌شده کسر را برمی‌گرداند.
  const refund = await refundAssistantQuotaReservation({ DB }, ID_A);
  assert.equal(refund.refunded, true);
  assert.equal(quotaCount(DB), 0);
});

test('تلاش مجدد با هویت دیگر: بازپخشِ رزروِ دیگری رد می‌شود', async () => {
  const DB = setupDb();
  await reserveAssistantQuota({ DB }, request('203.0.113.21'), { id: 'member-first' }, ID_A, NOW);
  const replay = await reserveAssistantQuota({ DB }, request('203.0.113.22'), { id: 'member-other' }, ID_A, NOW);
  assert.equal(replay.status, 'identity_mismatch');
  assert.equal(quotaCount(DB), 1);
});

test('بدون شناسهٔ معتبر: مسیر قدیمی اعلام می‌شود و چیزی مصرف نمی‌شود', async () => {
  const DB = setupDb();
  const result = await reserveAssistantQuota({ DB }, request('203.0.113.23'), { id: 'member-legacy' }, 'bad id!', NOW);
  assert.equal(result.status, 'invalid_request_id');
  assert.equal(quotaCount(DB), 0);
  const noDb = await reserveAssistantQuota({}, request('203.0.113.23'), null, ID_A, NOW);
  assert.equal(noDb.status, 'unavailable');
});

test('ثبت تحویل فقط از وضعیت در حال اجراست؛ پس از بازپرداخت نمی‌شود', async () => {
  const DB = setupDb();
  const user = { id: 'member-settle' };
  assert.equal((await settleAssistantQuotaReservation({ DB }, ID_A)).settled, false);
  await reserveAssistantQuota({ DB }, request('203.0.113.24'), user, ID_A, NOW);
  await refundAssistantQuotaReservation({ DB }, ID_A);
  assert.equal((await settleAssistantQuotaReservation({ DB }, ID_A)).settled, false);
  assert.equal(reservationOutcome(DB, ID_A), 'refunded');
});

test('ترمیم بازپرداختِ نیمه‌کاره: کاهشِ اعمال‌نشده یک‌بار ترمیم می‌شود، نه دو بار', async () => {
  const DB = setupDb();
  const user = { id: 'member-reconcile' };
  await reserveAssistantQuota({ DB }, request('203.0.113.25'), user, ID_A, NOW);
  assert.equal(quotaCount(DB), 1);
  // شبیه‌سازی قطع‌شدن میان انتقال وضعیت و کاهش شمارنده: فقط گام اول اعمال شده است.
  DB.raw.prepare(
    "UPDATE assistant_quota_reservations SET outcome = 'refunded', refund_nonce = 'test-nonce-1' WHERE request_id = ?",
  ).run(ID_A);
  assert.equal(quotaCount(DB), 1);
  const first = await reconcileUnappliedRefunds({ DB });
  assert.deepEqual(first, { applied: 1, checked: 1 });
  assert.equal(quotaCount(DB), 0);
  const second = await reconcileUnappliedRefunds({ DB });
  assert.deepEqual(second, { applied: 0, checked: 0 });
  assert.equal(quotaCount(DB), 0);
  // بازپرداختِ کاملِ عادی هم دوباره ترمیم نمی‌شود.
  await reserveAssistantQuota({ DB }, request('203.0.113.25'), user, ID_B, NOW);
  await refundAssistantQuotaReservation({ DB }, ID_B);
  assert.equal(quotaCount(DB), 0);
  assert.deepEqual(await reconcileUnappliedRefunds({ DB }), { applied: 0, checked: 0 });
});

test('روز بعد: اقدامِ تحویل‌شده با همان شناسه دوباره مصرف نمی‌شود', async () => {
  const DB = setupDb();
  const user = { id: 'member-next-day' };
  const dayOne = new Date('2026-12-01T10:00:00.000Z');
  const dayTwo = new Date('2026-12-02T10:00:00.000Z');
  await reserveAssistantQuota({ DB }, request('203.0.113.26'), user, ID_A, dayOne);
  await settleAssistantQuotaReservation({ DB }, ID_A);
  const replay = await reserveAssistantQuota({ DB }, request('203.0.113.26'), user, ID_A, dayTwo);
  assert.equal(replay.status, 'duplicate_consumed');
  assert.equal(quotaCount(DB), 1);
  // اقدام تازه در روز بعد با شناسهٔ تازه مجاز است.
  assert.equal((await reserveAssistantQuota({ DB }, request('203.0.113.26'), user, ID_B, dayTwo)).status, 'reserved');
});
