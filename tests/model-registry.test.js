import test from 'node:test';
import assert from 'node:assert/strict';
import { MODELS, listModels, getModel, getBaselineModel, getCandidateModels, validateModelRecord, modelSummary } from '../worker/src/ai/model-registry.js';

test('رجیستری: خط مبنا موتور فعال سایت است', () => {
  const baseline = getBaselineModel();
  assert.equal(baseline.id, 'gemini-3.5-flash-lite');
  assert.equal(baseline.role, 'baseline');
  assert.equal(getModel('gemini-3.5-flash-lite')?.apiModelId, 'gemini-3.5-flash-lite');
});

test('رجیستری: Hydrogen نامزد است و وضعیت رایگان آن با منبع و تاریخ ثبت شده', () => {
  const candidates = getCandidateModels();
  assert.equal(candidates.length, 1);
  const h = candidates[0];
  assert.equal(h.id, 'gemini-4-hydrogen');
  assert.equal(h.provider, 'google');
  assert.equal(h.freeTier.status, 'free');
  assert.match(h.freeTier.source, /Gemini API pricing/);
  assert.match(h.freeTier.checkedAt, /^\d{4}-\d{2}-\d{2}$/);
  // Grounding در سقف رایگان تأیید نشده؛ نباید true فرض شود.
  assert.equal(h.capabilities.grounding, null);
  assert.equal(h.capabilities.audioOut, false);
  assert.equal(h.capabilities.liveApi, false);
  assert.ok(h.activationNotes.length >= 3, 'وابستگی‌های فعال‌سازی باید ثبت شده باشند');
});

test('رجیستری: افزودن مدل بدون بازنویسی ممکن است و رکورد ناقص رد می‌شود', () => {
  assert.equal(listModels().length, MODELS.length);
  assert.deepEqual(validateModelRecord({
    id: 'gemini-4-neon', name: 'Gemini 4 Neon', provider: 'google', role: 'candidate',
    apiModelId: 'gemini-4-neon',
    freeTier: { status: 'paid', source: 'Google Gemini API pricing page', checkedAt: '2026-12-01' },
    capabilities: { grounding: true },
  }), []);
  assert.ok(validateModelRecord({ id: 'gemini-3.5-flash-lite', name: 'x', provider: 'google', role: 'candidate', apiModelId: 'x', freeTier: { status: 'free', source: 's', checkedAt: '2026-12-01' }, capabilities: {} }).some((e) => e.includes('از پیش')));
  assert.ok(validateModelRecord({ id: 'x', name: 'x', provider: 'google', role: 'candidate', apiModelId: 'x', freeTier: { status: 'free', source: '', checkedAt: '2026-12-01' }, capabilities: {} }).length > 0);
  assert.ok(validateModelRecord({ id: 'x', name: 'x', provider: 'google', role: 'candidate', apiModelId: 'x', freeTier: { status: 'maybe', source: 's', checkedAt: '2026-12-01' }, capabilities: {} }).length > 0);
});

test('خلاصه مدل برای پنل: فقط فیلدهای نمایشی', () => {
  const s = modelSummary(getModel('gemini-4-hydrogen'));
  assert.equal(s.id, 'gemini-4-hydrogen');
  assert.equal(s.freeTier.status, 'free');
  assert.ok(Array.isArray(s.activationNotes));
});
