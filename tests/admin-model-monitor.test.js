import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAdminModelMonitor, MODEL_MONITOR_PATHS } from '../worker/src/admin-model-monitor.js';

// DB ساختگی: نشست مدیر + نقش admin. هیچ تماس واقعی به D1 نمی‌شود.
function adminEnv(extra = {}) {
  return {
    DB: {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ id: 1, email: 'admin@example.test', display_name: 'مدیر آزمون' }),
          all: async () => ({ results: [{ role: 'admin' }] }),
          run: async () => ({}),
        }),
      }),
    },
    ...extra,
  };
}

function req(path, { method = 'GET', body = null, admin = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (admin) headers.Cookie = 'wefagh_session=test-token';
  return new Request(`https://example.test${path}`, {
    method,
    headers,
    body: body === null ? null : JSON.stringify(body),
  });
}

test('مسیرهای سامانه پایش ثبت شده‌اند', () => {
  assert.ok(MODEL_MONITOR_PATHS.includes('/api/admin/model-monitor'));
  assert.ok(MODEL_MONITOR_PATHS.includes('/api/admin/model-monitor/radar'));
  assert.ok(MODEL_MONITOR_PATHS.includes('/api/admin/model-monitor/run'));
});

test('هندلر: مسیر ناشناس null برمی‌گرداند', async () => {
  assert.equal(await handleAdminModelMonitor(req('/api/admin/other'), {}, '/api/admin/other'), null);
});

test('هندلر: بدون ورود، ۴۰۱ برمی‌گرداند', async () => {
  for (const path of MODEL_MONITOR_PATHS) {
    const res = await handleAdminModelMonitor(req(path), {}, path);
    assert.equal(res.status, 401, path);
  }
});

test('GET رجیستری: مدیر، مدل‌ها و مدل فعال را می‌بیند؛ بدون probe تماسی به مدل نمی‌شود', async () => {
  const res = await handleAdminModelMonitor(req('/api/admin/model-monitor', { admin: true }), adminEnv(), '/api/admin/model-monitor');
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.activeModel, 'gemini-3.5-flash-lite');
  assert.equal(data.models.length, 2);
  assert.equal(data.models[1].id, 'gemini-4-hydrogen');
  assert.equal(data.models[1].freeTier.status, 'free');
  assert.equal(data.probes, null);
  assert.equal(data.radarConfigured, false);
  assert.equal(data.reportsUrl, '/data/model-eval-reports/index.json');
});

test('GET رادار: بدون کلید AA غیرفعال گزارش می‌شود', async () => {
  const res = await handleAdminModelMonitor(req('/api/admin/model-monitor/radar', { admin: true }), adminEnv(), '/api/admin/model-monitor/radar');
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.equal(data.configured, false);
  assert.equal(data.error, 'AA_API_KEY_NOT_CONFIGURED');
});

test('POST اجرا: بدون کلید Gemini، ۵۰۳ و بدون تماس با مدل', async () => {
  const res = await handleAdminModelMonitor(
    req('/api/admin/model-monitor/run', { method: 'POST', body: { suite: 'assistant', modelId: 'gemini-4-hydrogen', limit: 1 }, admin: true }),
    adminEnv(),
    '/api/admin/model-monitor/run',
  );
  assert.equal(res.status, 503);
  const data = await res.json();
  assert.equal(data.error, 'AI_NOT_CONFIGURED');
});

test('POST اجرا: مدل ناشناس ۴۲۲ برمی‌گرداند (پیش از هر تماس با بانک یا مدل)', async () => {
  const res = await handleAdminModelMonitor(
    req('/api/admin/model-monitor/run', { method: 'POST', body: { suite: 'assistant', modelId: 'gpt-6.2-astra', limit: 1 }, admin: true }),
    adminEnv({ GEMINI_API_KEY: 'test-key-1234567890' }),
    '/api/admin/model-monitor/run',
  );
  assert.equal(res.status, 422);
  const data = await res.json();
  assert.equal(data.error, 'MODEL_NOT_EVALUABLE');
});
