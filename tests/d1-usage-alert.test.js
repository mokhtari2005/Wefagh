import test from 'node:test';
import assert from 'node:assert/strict';
import {
  D1_USAGE_ALERT_THRESHOLD,
  D1_USAGE_FLUSH_ROWS,
  d1UsageAlertKey,
  d1UsageDayKey,
  getD1UsageStatus,
  resetD1UsageTrackerForTests,
  secondsUntilEndOfUtcDay,
  sendD1UsageAlert,
  trackD1UsageRows,
} from '../worker/src/d1-usage.js';

class FakeKv {
  constructor() {
    this.store = new Map();
    this.gets = [];
    this.puts = [];
    this.failNext = null;
  }

  async get(key) {
    this.gets.push(key);
    if (this.failNext === 'get') {
      this.failNext = null;
      throw new Error('KV_GET_FAILED');
    }
    return this.store.has(key) ? this.store.get(key) : null;
  }

  async put(key, value, opts) {
    this.puts.push({ key, value, opts });
    if (this.failNext === 'put') {
      this.failNext = null;
      throw new Error('KV_PUT_FAILED');
    }
    this.store.set(key, value);
  }
}

const NOON = new Date('2026-11-30T12:00:00.000Z');

function envWithKv(kv, extra = {}) {
  return { D1_USAGE_KV: kv, ...extra };
}

test('کلید روز UTC و TTL تا پایان همان روز درست محاسبه می‌شوند', () => {
  assert.equal(d1UsageDayKey(NOON), 'd1-rows-read:2026-11-30');
  assert.equal(d1UsageAlertKey(NOON), 'd1-alert-sent:2026-11-30');
  assert.equal(secondsUntilEndOfUtcDay(NOON), 12 * 60 * 60);
  assert.equal(secondsUntilEndOfUtcDay(new Date('2026-11-30T23:59:30.000Z')), 60);
});

test('ردیف‌ها در حافظه جمع می‌شوند و فقط با رسیدن به دستهٔ ۱۰٬۰۰۰ به KV می‌روند', async () => {
  resetD1UsageTrackerForTests();
  const kv = new FakeKv();
  const env = envWithKv(kv);
  await trackD1UsageRows(env, 'legal-articles-search', D1_USAGE_FLUSH_ROWS - 1, NOON);
  assert.equal(kv.gets.length, 0);
  assert.equal(kv.puts.length, 0);
  await trackD1UsageRows(env, 'legal-articles-search', 1, NOON);
  assert.equal(kv.gets.length, 1);
  assert.equal(kv.puts.length, 1);
  assert.equal(kv.puts[0].key, 'd1-rows-read:2026-11-30');
  assert.equal(kv.puts[0].value, String(D1_USAGE_FLUSH_ROWS));
  assert.equal(kv.puts[0].opts.expirationTtl, 12 * 60 * 60);
});

test('flush دوم، مجموع قبلی KV را حفظ می‌کند', async () => {
  resetD1UsageTrackerForTests();
  const kv = new FakeKv();
  kv.store.set('d1-rows-read:2026-11-30', '25000');
  await trackD1UsageRows(envWithKv(kv), 'legal-articles-search', D1_USAGE_FLUSH_ROWS, NOON);
  assert.equal(kv.store.get('d1-rows-read:2026-11-30'), '35000');
});

test('عبور از آستانه: ایمیل مدیر یک‌بار فرستاده می‌شود و پرچم KV گذاشته می‌شود', async () => {
  resetD1UsageTrackerForTests();
  const kv = new FakeKv();
  kv.store.set('d1-rows-read:2026-11-30', String(D1_USAGE_ALERT_THRESHOLD - 5000));
  const sent = [];
  const env = envWithKv(kv, {
    ADMIN_EMAIL: 'admin@example.test',
    RESEND_API_KEY: 're_test_key',
    mailer: async (args) => { sent.push(args); },
  });
  await trackD1UsageRows(env, 'legal-articles-search', D1_USAGE_FLUSH_ROWS, NOON);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'admin@example.test');
  assert.match(sent[0].subject, /هشدار مصرف D1/);
  assert.equal(kv.store.get('d1-alert-sent:2026-11-30'), '1');
  // عبور دوباره در همان روز، هشدار دوم نمی‌فرستد.
  await trackD1UsageRows(env, 'legal-articles-search', D1_USAGE_FLUSH_ROWS, NOON);
  assert.equal(sent.length, 1);
});

test('هشدار تلگرام فقط وقتی chat id مدیر تنظیم شده باشد فرستاده می‌شود', async () => {
  resetD1UsageTrackerForTests();
  const kv = new FakeKv();
  kv.store.set('d1-rows-read:2026-11-30', String(D1_USAGE_ALERT_THRESHOLD - 1000));
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true };
  };
  try {
    const env = envWithKv(kv, {
      TELEGRAM_BOT_TOKEN: '123456789:abcdefghijklmnopqrstuvwxyz0123456789',
      TELEGRAM_WEBHOOK_SECRET: '0123456789abcdef',
      TELEGRAM_ADMIN_CHAT_ID: '987654321',
    });
    await trackD1UsageRows(env, 'legal-articles-search', D1_USAGE_FLUSH_ROWS, NOON);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /api\.telegram\.org\/bot/);
  assert.match(calls[0].init.body, /987654321/);
  assert.match(calls[0].init.body, /هشدار مصرف D1/);
});

test('بدون هیچ کانال پیکربندی‌شده، هشدار فقط لاگ می‌شود و خطا نمی‌دهد', async () => {
  resetD1UsageTrackerForTests();
  const result = await sendD1UsageAlert(envWithKv(new FakeKv()), {
    date: '2026-11-30', total: D1_USAGE_ALERT_THRESHOLD + 1,
  });
  assert.deepEqual(result, { sent: false, channels: { email: false, telegram: false } });
});

test('بدون binding KV، ردیابی هیچ کاری نمی‌کند و خطا نمی‌دهد', async () => {
  resetD1UsageTrackerForTests();
  const result = await trackD1UsageRows({}, 'legal-articles-search', 50000, NOON);
  assert.deepEqual(result, { tracked: false });
});

test('شکست KV مسیر اصلی را مختل نمی‌کند و دسته برای تلاش بعدی می‌ماند', async () => {
  resetD1UsageTrackerForTests();
  const kv = new FakeKv();
  kv.failNext = 'get';
  const first = await trackD1UsageRows(envWithKv(kv), 'legal-articles-search', D1_USAGE_FLUSH_ROWS, NOON);
  assert.equal(first.tracked, false);
  assert.equal(kv.store.get('d1-rows-read:2026-11-30'), undefined);
  // با رسیدن دستهٔ بعدی، دستهٔ قبلی هم (روی هم) نوشته می‌شود.
  await trackD1UsageRows(envWithKv(kv), 'legal-articles-search', D1_USAGE_FLUSH_ROWS, NOON);
  assert.equal(kv.store.get('d1-rows-read:2026-11-30'), String(2 * D1_USAGE_FLUSH_ROWS));
});

test('وضعیت پنل مدیر فقط KV می‌خواند: مجموع، پرچم هشدار و کانال‌ها', async () => {
  const kv = new FakeKv();
  kv.store.set('d1-rows-read:2026-11-30', '123456');
  kv.store.set('d1-alert-sent:2026-11-30', '1');
  const status = await getD1UsageStatus(envWithKv(kv, {
    ADMIN_EMAIL: 'admin@example.test',
    RESEND_API_KEY: 're_test_key',
  }), NOON);
  assert.equal(status.kvConfigured, true);
  assert.equal(status.date, '2026-11-30');
  assert.equal(status.rowsReadToday, 123456);
  assert.equal(status.threshold, D1_USAGE_ALERT_THRESHOLD);
  assert.equal(status.alertSent, true);
  assert.deepEqual(status.alertChannels, { email: true, telegram: false });
});

test('وضعیت پنل مدیر بدون KV، پیکربندی‌نشده گزارش می‌شود', async () => {
  const status = await getD1UsageStatus({}, NOON);
  assert.equal(status.kvConfigured, false);
  assert.equal(status.rowsReadToday, null);
  assert.equal(status.alertSent, false);
});
