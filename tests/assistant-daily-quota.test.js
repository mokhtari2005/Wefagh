import test from 'node:test';
import assert from 'node:assert/strict';
import { consumeAssistantDailyQuota, refundAssistantDailyQuota, assistantDailyQuotaRemaining, assistantQuotaDay, ASSISTANT_DAILY_LIMIT } from '../worker/src/ai/routes.js';
import { createTestDb } from './helpers/d1-sqlite.js';

function request(ip) {
  return new Request('https://mokhtari.ir/api/ai/assistant', {
    headers: { 'cf-connecting-ip': ip },
  });
}

test('سقف روزانه دستیار بیست پرسش است', () => {
  assert.equal(ASSISTANT_DAILY_LIMIT, 20);
});

test('migration سهمیه روزانه را روی SQLite واقعی ایجاد می‌کند', () => {
  const DB = createTestDb();
  const row = DB.raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='assistant_daily_quotas'").get();
  assert.equal(row?.name, 'assistant_daily_quotas');
});

test('سهمیه هر IP در روز تهران دقیقاً بیست پرسش است', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.10');
  const now = new Date('2026-11-29T10:00:00.000Z');
  for (let i = 0; i < 20; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, req, null, now)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, null, now)).allowed, false);
  const row = DB.raw.prepare('SELECT request_count FROM assistant_daily_quotas').get();
  assert.equal(row.request_count, 20);
});

test('سهمیه حساب با تغییر IP دور زده نمی‌شود و روز بعد از نو آغاز می‌شود', async () => {
  const DB = createTestDb();
  const firstIp = request('203.0.113.11');
  const secondIp = request('203.0.113.99');
  const user = { id: 'member-2000' };
  const today = new Date('2026-11-29T10:00:00.000Z');
  const tomorrow = new Date('2026-11-30T10:00:00.000Z');
  for (let i = 0; i < 20; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, firstIp, user, today)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, secondIp, user, today)).allowed, false);
  assert.equal((await consumeAssistantDailyQuota({ DB }, secondIp, user, tomorrow)).allowed, true);
});

test('اعضای واردشده پشت NAT مشترک همدیگر را قفل نمی‌کنند؛ مهمان‌ها هنوز سقف IP دارند', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.77');
  const now = new Date('2026-11-29T10:00:00.000Z');
  // پنج عضو از یک IP مشترک، هر کدام سهمیهٔ بیست‌تایی خودشان را دارند.
  for (let i = 0; i < 5; i += 1) {
    for (let j = 0; j < 20; j += 1) {
      assert.equal((await consumeAssistantDailyQuota({ DB }, req, { id: 'member-' + i }, now)).allowed, true);
    }
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, { id: 'new-account' }, now)).allowed, true);
  // مهمان‌ها (بدون حساب) از همان IP هنوز با سقف IP محدود می‌شوند.
  for (let i = 0; i < 20; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, req, null, now)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, null, now)).allowed, false);
});

test('عضو از IP اشباع‌شدهٔ مهمان‌ها رد نمی‌شود و سهمیهٔ خودش دست‌نخورده می‌ماند', async () => {
  const DB = createTestDb();
  const blockedIp = request('203.0.113.88');
  const otherIp = request('203.0.113.89');
  const now = new Date('2026-11-29T10:00:00.000Z');
  for (let i = 0; i < 20; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, blockedIp, null, now)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, blockedIp, null, now)).allowed, false);
  const user = { id: 'member-not-consumed' };
  assert.equal((await consumeAssistantDailyQuota({ DB }, blockedIp, user, now)).allowed, true);
  assert.equal((await consumeAssistantDailyQuota({ DB }, otherIp, user, now)).allowed, true);
});

test('بازپرداخت سهمیه پس از خطای ارائه‌دهنده، شمارنده را برمی‌گرداند', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.55');
  const now = new Date('2026-11-29T10:00:00.000Z');
  const user = { id: 'member-refund' };
  for (let i = 0; i < 20; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, req, user, now)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, user, now)).allowed, false);
  await refundAssistantDailyQuota({ DB }, req, user, assistantQuotaDay(now));
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, user, now)).allowed, true);
  const row = DB.raw.prepare('SELECT request_count FROM assistant_daily_quotas').get();
  assert.equal(row.request_count, 20);
});

test('بازپرداخت وقتی شمارنده صفر است، مقدار منفی نمی‌سازد', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.56');
  const now = new Date('2026-11-29T10:00:00.000Z');
  await refundAssistantDailyQuota({ DB }, req, { id: 'member-never-used' }, assistantQuotaDay(now));
  const row = DB.raw.prepare('SELECT COUNT(*) AS n FROM assistant_daily_quotas').get();
  assert.equal(row.n, 0);
});

test('باقی‌مانده سهمیه: مهمان ۲۰ منهای مصرف IP، عضو ۲۰ منهای مصرف حساب', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.57');
  const now = new Date('2026-11-29T10:00:00.000Z');
  const user = { id: 'member-remaining' };
  assert.equal((await assistantDailyQuotaRemaining({ DB }, req, null, now)).remaining, 20);
  assert.equal((await assistantDailyQuotaRemaining({ DB }, req, user, now)).remaining, 20);
  await consumeAssistantDailyQuota({ DB }, req, null, now);
  await consumeAssistantDailyQuota({ DB }, req, null, now);
  assert.equal((await assistantDailyQuotaRemaining({ DB }, req, null, now)).remaining, 18);
  // مصرف مهمان، باقی‌ماندهٔ عضو را کم نمی‌کند.
  assert.equal((await assistantDailyQuotaRemaining({ DB }, req, user, now)).remaining, 20);
  await consumeAssistantDailyQuota({ DB }, req, user, now);
  assert.equal((await assistantDailyQuotaRemaining({ DB }, req, user, now)).remaining, 19);
});

test('مدیر (admin) حتی پس از سقف هم مجاز است و شمارنده‌اش مصرف نمی‌شود', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.60');
  const now = new Date('2026-11-29T10:00:00.000Z');
  const admin = { id: 'admin-1', roles: ['admin'] };
  for (let i = 0; i < 25; i += 1) {
    const quota = await consumeAssistantDailyQuota({ DB }, req, admin, now);
    assert.equal(quota.allowed, true);
    assert.equal(quota.unlimited, true);
  }
  const row = DB.raw.prepare('SELECT COUNT(*) AS n FROM assistant_daily_quotas').get();
  assert.equal(row.n, 0);
});

test('مدیر با هر یک از نقش‌های مدیر (super_admin و academy_manager) هم معاف است', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.61');
  const now = new Date('2026-11-29T10:00:00.000Z');
  for (const roles of [['super_admin'], ['academy_manager']]) {
    const quota = await consumeAssistantDailyQuota({ DB }, req, { id: 'admin-' + roles[0], roles }, now);
    assert.equal(quota.allowed, true);
    assert.equal(quota.unlimited, true);
  }
  const row = DB.raw.prepare('SELECT COUNT(*) AS n FROM assistant_daily_quotas').get();
  assert.equal(row.n, 0);
});

test('کاربر عادی با نقش غیرمدیر همچنان در سقف بیست مسدود می‌شود', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.62');
  const now = new Date('2026-11-29T10:00:00.000Z');
  const user = { id: 'member-plain', roles: ['member'] };
  for (let i = 0; i < 20; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, req, user, now)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, user, now)).allowed, false);
});

test('نمایش سهمیه برای مدیر نامحدود است و برای غیرمدیر عددی', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.63');
  const now = new Date('2026-11-29T10:00:00.000Z');
  const admin = { id: 'admin-2', roles: ['admin'] };
  const adminQuota = await assistantDailyQuotaRemaining({ DB }, req, admin, now);
  assert.equal(adminQuota.unlimited, true);
  assert.equal(adminQuota.remaining, null);
  assert.equal(adminQuota.limit, null);
  const user = { id: 'member-display', roles: [] };
  const userQuota = await assistantDailyQuotaRemaining({ DB }, req, user, now);
  assert.equal(userQuota.unlimited, undefined);
  assert.equal(userQuota.remaining, 20);
  assert.equal(userQuota.limit, 20);
});

test('بازپرداخت برای مدیر هیچ ردیفی نمی‌سازد و شمارنده را کم نمی‌کند', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.64');
  const now = new Date('2026-11-29T10:00:00.000Z');
  const admin = { id: 'admin-3', roles: ['admin'] };
  await consumeAssistantDailyQuota({ DB }, req, admin, now);
  assert.equal(await refundAssistantDailyQuota({ DB }, req, admin, assistantQuotaDay(now)), true);
  const row = DB.raw.prepare('SELECT COUNT(*) AS n FROM assistant_daily_quotas').get();
  assert.equal(row.n, 0);
});
