import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAaModel, fetchAaFreeModels, findNewModels, GEMINI_FREE_TIER_NOTES } from '../worker/src/ai/model-radar.js';

const sample = {
  tier: 'free',
  data: [
    {
      slug: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', creator: 'Google',
      release_date: '2026-11-12',
      artificial_analysis_intelligence_index: 54.1,
      artificial_analysis_legal_index: 52.3,
      artificial_analysis_coding_index: 55.0,
      pricing: { input: 1.5, output: 7.5 },
    },
    {
      slug: 'gemini-4-neon', name: 'Gemini 4 Neon', creator: 'Google',
      release_date: '2026-11-18',
      artificial_analysis_intelligence_index: 61.5,
      artificial_analysis_legal_index: 60.1,
      pricing: { input: 3, output: 15 },
    },
  ],
};

function mockFetch(status, body) {
  return async () => ({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  });
}

test('رادار: بدون کلید غیرفعال گزارش می‌شود و تماسی نمی‌گیرد', async () => {
  let called = false;
  const r = await fetchAaFreeModels('', async () => { called = true; return mockFetch(200, sample)(); });
  assert.equal(r.configured, false);
  assert.equal(r.ok, false);
  assert.equal(called, false);
});

test('رادار: پاسخ Data API نرمال می‌شود (شاخص حقوقی + قیمت)', async () => {
  const r = await fetchAaFreeModels('test-key', mockFetch(200, sample));
  assert.equal(r.ok, true);
  assert.equal(r.models.length, 2);
  assert.equal(r.models[0].id, 'gemini-4-hydrogen');
  assert.equal(r.models[0].legalIndex, 52.3);
  assert.equal(r.models[0].intelligenceIndex, 54.1);
  assert.equal(r.models[0].inputPricePerMillionUsd, 1.5);
  assert.equal(r.models[1].outputPricePerMillionUsd, 15);
});

test('رادار: خطای کلید و سقف نرخ با راهنما برمی‌گردند', async () => {
  const bad = await fetchAaFreeModels('bad-key', mockFetch(401, {}));
  assert.equal(bad.error, 'AA_KEY_REJECTED');
  const limited = await fetchAaFreeModels('key', mockFetch(429, {}));
  assert.equal(limited.error, 'AA_RATE_LIMITED');
  const down = await fetchAaFreeModels('key', async () => { throw new Error('down'); });
  assert.equal(down.error, 'AA_NETWORK_ERROR');
});

test('رادار: مدل‌های تازه نسبت به شناسه‌های شناخته‌شده', () => {
  const models = sample.data.map(normalizeAaModel);
  assert.deepEqual(findNewModels(models, ['gemini-4-hydrogen']).map((m) => m.id), ['gemini-4-neon']);
  assert.deepEqual(findNewModels(models, ['gemini-4-hydrogen', 'gemini-4-neon']), []);
});

test('یادداشت ایستای سقف رایگان: Hydrogen رایگان و Neon پولی', () => {
  assert.ok(GEMINI_FREE_TIER_NOTES.freeModels.includes('gemini-4-hydrogen'));
  assert.ok(GEMINI_FREE_TIER_NOTES.paidOnlyModels.includes('gemini-4-neon'));
  assert.ok(GEMINI_FREE_TIER_NOTES.audioFreeModels.includes('gemini-3.8-flash-lite-tts'));
  assert.match(GEMINI_FREE_TIER_NOTES.checkedAt, /^\d{4}-\d{2}-\d{2}$/);
});
