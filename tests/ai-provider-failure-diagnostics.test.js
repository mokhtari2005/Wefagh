import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { recordAiProviderFailure } from '../worker/src/diagnostics.js';

function buildEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../worker/migrations/0022_diagnostic_events.sql', import.meta.url), 'utf8'));
  try { db.exec(readFileSync(new URL('../worker/migrations/0023_manual_diagnostic_details.sql', import.meta.url), 'utf8')); } catch { /* ستون‌ها ممکن است از قبل باشند */ }
  return { db, env: { DB: { prepare(sql) { const st = db.prepare(sql); return { bind: (...a) => ({ run: async () => st.run(...a) }) }; } } } };
}

test('شکست مدل اصلی با کد دقیق و مدل جایگزین ثبت می‌شود و تکرار آن شمارنده را بالا می‌برد', async () => {
  const { db, env } = buildEnv();
  const err = Object.assign(new Error('model not found'), { code: 'AI_MODEL_UNAVAILABLE', status: 404 });
  await recordAiProviderFailure(env, { provider: 'gemini', error: err, fallbackTo: 'groq' });
  await recordAiProviderFailure(env, { provider: 'gemini', error: err, fallbackTo: 'groq' });
  const rows = db.prepare('SELECT * FROM diagnostic_events').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].error_code, 'AI_GEMINI_AI_MODEL_UNAVAILABLE');
  assert.equal(rows[0].http_status, 404);
  assert.equal(rows[0].occurrences, 2);
  assert.match(rows[0].detail, /gemini → groq/);
});

test('ثبت شکست مدل هرگز خطا نمی‌دهد و کلید/متن حساس را ذخیره نمی‌کند', async () => {
  await recordAiProviderFailure({}, { provider: 'gemini', error: new Error('x') });
  await recordAiProviderFailure({ DB: { prepare() { throw new Error('db down'); } } }, { provider: 'gemini', error: new Error('x') });
  const { db, env } = buildEnv();
  await recordAiProviderFailure(env, { provider: 'groq', error: Object.assign(new Error('key AIzaSyA1234567890abcdefghijklmnop rejected'), { code: 'AI_KEY_REJECTED', status: 401 }), fallbackTo: 'cloudflare' });
  assert.doesNotMatch(db.prepare('SELECT detail FROM diagnostic_events').get().detail, /AIza/);
});
