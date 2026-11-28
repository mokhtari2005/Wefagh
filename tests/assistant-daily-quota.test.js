import test from 'node:test';
import assert from 'node:assert/strict';
import { consumeAssistantDailyQuota } from '../worker/src/ai/routes.js';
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

test('سهمیه IP با ساخت حساب جدید دور زده نمی‌شود', async () => {
  const DB = createTestDb();
  const req = request('203.0.113.77');
  const now = new Date('2026-11-29T10:00:00.000Z');
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, req, { id: 'member-' + i }, now)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, req, { id: 'new-account' }, now)).allowed, false);
});

test('رد درخواست به علت سقف IP، سهمیه حساب را به‌اشتباه مصرف نمی‌کند', async () => {
  const DB = createTestDb();
  const blockedIp = request('203.0.113.88');
  const otherIp = request('203.0.113.89');
  const now = new Date('2026-11-29T10:00:00.000Z');
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, blockedIp, { id: 'other-' + i }, now)).allowed, true);
  }
  const user = { id: 'member-not-consumed' };
  assert.equal((await consumeAssistantDailyQuota({ DB }, blockedIp, user, now)).allowed, false);
  assert.equal((await consumeAssistantDailyQuota({ DB }, otherIp, user, now)).allowed, true);
});
