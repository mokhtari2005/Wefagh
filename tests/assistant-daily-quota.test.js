import test from 'node:test';
import assert from 'node:assert/strict';
import { consumeAssistantDailyQuota } from '../worker/src/ai/routes.js';

function quotaDb() {
  const counts = new Map();
  return {
    counts,
    prepare(sql) {
      assert.match(sql, /INSERT INTO assistant_daily_quotas/);
      return {
        bind(identityHash, quotaDay) {
          return {
            run: async () => {
              const key = identityHash + ':' + quotaDay;
              const current = counts.get(key) || 0;
              if (current >= 5) return { meta: { changes: 0 } };
              counts.set(key, current + 1);
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
}

test('سهمیه دستیار برای هر IP در روز تهران حداکثر پنج پرسش است', async () => {
  const DB = quotaDb();
  const request = new Request('https://mokhtari.ir/api/ai/assistant', {
    headers: { 'cf-connecting-ip': '203.0.113.10' },
  });
  const now = new Date('2026-11-29T10:00:00.000Z');
  for (let i = 0; i < 5; i += 1) {
    const result = await consumeAssistantDailyQuota({ DB }, request, null, now);
    assert.equal(result.allowed, true);
  }
  const sixth = await consumeAssistantDailyQuota({ DB }, request, null, now);
  assert.equal(sixth.allowed, false);
  assert.equal(DB.counts.size, 1);
});

test('سهمیه حساب کاربری با تغییر IP دور زده نمی‌شود و روز بعد از نو آغاز می‌شود', async () => {
  const DB = quotaDb();
  const firstIp = new Request('https://mokhtari.ir/api/ai/assistant', {
    headers: { 'cf-connecting-ip': '203.0.113.11' },
  });
  const secondIp = new Request('https://mokhtari.ir/api/ai/assistant', {
    headers: { 'cf-connecting-ip': '203.0.113.99' },
  });
  const user = { id: 'member-2000' };
  const today = new Date('2026-11-29T10:00:00.000Z');
  const tomorrow = new Date('2026-11-30T10:00:00.000Z');
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, firstIp, user, today)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, secondIp, user, today)).allowed, false);
  assert.equal((await consumeAssistantDailyQuota({ DB }, secondIp, user, tomorrow)).allowed, true);
});


test('سهمیه IP حتی با ساخت حساب کاربری جدید نیز دور زده نمی‌شود', async () => {
  const DB = quotaDb();
  const first = new Request('https://mokhtari.ir/api/ai/assistant', {
    headers: { 'cf-connecting-ip': '203.0.113.77' },
  });
  const now = new Date('2026-11-29T10:00:00.000Z');
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await consumeAssistantDailyQuota({ DB }, first, { id: 'member-' + i }, now)).allowed, true);
  }
  assert.equal((await consumeAssistantDailyQuota({ DB }, first, { id: 'new-account' }, now)).allowed, false);
});
