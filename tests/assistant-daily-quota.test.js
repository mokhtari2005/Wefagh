import test from 'node:test';
import assert from 'node:assert/strict';
import { consumeAssistantDailyQuota, refundAssistantDailyQuota, assistantDailyQuotaRemaining, assistantQuotaDay } from '../worker/src/ai/routes.js';
import { createTestDb } from './helpers/d1-sqlite.js';

function request(ip) {
  return new Request('https://mokhtari.ir/api/ai/assistant', {
    headers: { 'cf-connecting-ip': ip },
  });
}

test('migration سهمیه روزانه را روی SQLite واقعی ایجاد می‌کند', () => {
  const DB = createTestDb();
  const row = DB.raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='assistant_daily_quotas'").get();
  assert.equal(row?.name, 'assistant_daily_quotas');
});

test('سهمیه هر IP در روز تهران دقیقاً پنج پرسش است', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.10');
  const now = new Date('2026-11-29T10:00:00.000Z');
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, req, null, now)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, null, now)).allowed, false);
  const row = DB.raw.prepare('SELECT request_count FROM assistant_daily_quotas').get();
  assert.equal(row.request_count, 5);
});

test('سهمیه حساب با تغییر IP دور زده نمی‌شود و روز بعد از نو آغاز می‌شود', async () => {
  const DB = createTestDb();
  const firstIp = request('203.0.113.11');
  const secondIp = request('203.0.113.99');
  const user = { id: 'member-2000' };
  const today = new Date('2026-11-29T10:00:00.000Z');
  const tomorrow = new Date('2026-11-30T10:00:00.000Z');
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, firstIp, user, today)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, secondIp, user, today)).allowed, false);
  assert.equal((await consumeAssistantDailyQuota({ DB }, secondIp, user, tomorrow)).allowed, true);
});

test('اعضای واردشده پشت NAT مشترک همدیگر را قفل نمی‌کنند؛ مهمان‌ها هنوز سقف IP دارند', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.77');
  const now = new Date('2026-11-29T10:00:00.000Z');
  // پنج عضو از یک IP مشترک، هر کدام سهمیهٔ پنج‌تایی خودشان را دارند.
  for (let i = 0; i < 5; i += 1) {
    for (let j = 0; j < 5; j += 1) {
      assert.equal((await consumeAssistantDailyQuota({ DB }, req, { id: 'member-' + i }, now)).allowed, true);
    }
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, { id: 'new-account' }, now)).allowed, true);
  // مهمان‌ها (بدون حساب) از همان IP هنوز با سقف IP محدود می‌شوند.
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, req, null, now)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, null, now)).allowed, false);
});

test('عضو از IP اشباع‌شدهٔ مهمان‌ها رد نمی‌شود و سهمیهٔ خودش دست‌نخورده می‌ماند', async () => {
  const DB = createTestDb();
  const blockedIp = request('203.0.113.88');
  const otherIp = request('203.0.113.89');
  const now = new Date('2026-11-29T10:00:00.000Z');
  for (let i = 0; i < 5; i += 1) {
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
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, req, user, now)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, user, now)).allowed, false);
  await refundAssistantDailyQuota({ DB }, req, user, assistantQuotaDay(now));
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, user, now)).allowed, true);
  const row = DB.raw.prepare('SELECT request_count FROM assistant_daily_quotas').get();
  assert.equal(row.request_count, 5);
});

test('بازپرداخت وقتی شمارنده صفر است، مقدار منفی نمی‌سازد', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.56');
  const now = new Date('2026-11-29T10:00:00.000Z');
  await refundAssistantDailyQuota({ DB }, req, { id: 'member-never-used' }, assistantQuotaDay(now));
  const row = DB.raw.prepare('SELECT COUNT(*) AS n FROM assistant_daily_quotas').get();
  assert.equal(row.n, 0);
});

test('باقی‌مانده سهمیه: مهمان ۵ منهای مصرف IP، عضو ۵ منهای مصرف حساب', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.57');
  const now = new Date('2026-11-29T10:00:00.000Z');
  const user = { id: 'member-remaining' };
  assert.equal((await assistantDailyQuotaRemaining({ DB }, req, null, now)).remaining, 5);
  assert.equal((await assistantDailyQuotaRemaining({ DB }, req, user, now)).remaining, 5);
  await consumeAssistantDailyQuota({ DB }, req, null, now);
  await consumeAssistantDailyQuota({ DB }, req, null, now);
  assert.equal((await assistantDailyQuotaRemaining({ DB }, req, null, now)).remaining, 3);
  // مصرف مهمان، باقی‌ماندهٔ عضو را کم نمی‌کند.
  assert.equal((await assistantDailyQuotaRemaining({ DB }, req, user, now)).remaining, 5);
  await consumeAssistantDailyQuota({ DB }, req, user, now);
  assert.equal((await assistantDailyQuotaRemaining({ DB }, req, user, now)).remaining, 4);
});
