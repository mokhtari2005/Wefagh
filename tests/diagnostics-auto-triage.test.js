import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { autoTriageDiagnostics, describeAutoAction } from '../worker/src/diagnostics.js';

function buildEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../worker/migrations/0022_diagnostic_events.sql', import.meta.url), 'utf8'));
  try { db.exec(readFileSync(new URL('../worker/migrations/0023_manual_diagnostic_details.sql', import.meta.url), 'utf8')); } catch { /* ستون‌ها ممکن است از قبل باشند */ }
  const env = { DB: { prepare(sql) { const st = db.prepare(sql); return { bind: (...a) => ({ run: async () => { const r = st.run(...a); return { meta: { changes: r.changes } }; } }) }; } } };
  return { db, env };
}
function add(db, fp, category, code, hoursAgo, detail = null) {
  db.prepare(`INSERT INTO diagnostic_events (fingerprint, category, component, route, error_code, last_seen, first_seen, detail)
    VALUES (?, ?, 'site', '/x', ?, strftime('%Y-%m-%dT%H:%M:%fZ','now', ?), strftime('%Y-%m-%dT%H:%M:%fZ','now', ?), ?)`)
    .run(fp, category, code, `-${hoursAgo} hours`, `-${hoursAgo} hours`, detail);
}

test('پایش خودکار: رخدادهای گذرا بعد از ۶ ساعت و بقیه بعد از ۲۴ ساعت بسته می‌شوند، گزارش دستی دست‌نخورده می‌ماند', async () => {
  const { db, env } = buildEnv();
  add(db, 'a'.repeat(64), 'network', 'NETWORK_FAILURE', 7);
  add(db, 'b'.repeat(64), 'network', 'NETWORK_FAILURE', 1);
  add(db, 'c'.repeat(64), 'api', 'FAULT_ERROR', 7);
  add(db, 'd'.repeat(64), 'api', 'FAULT_ERROR', 25);
  add(db, 'e'.repeat(64), 'manual', 'MANUAL_REPORT', 100, 'شرح گزارش دستی');
  const out = await autoTriageDiagnostics(env);
  assert.equal(out.resolved, 2);
  const status = Object.fromEntries(db.prepare('SELECT substr(fingerprint,1,1) k, status FROM diagnostic_events').all().map((r) => [r.k, r.status]));
  assert.deepEqual(status, { a: 'resolved', b: 'open', c: 'open', d: 'resolved', e: 'open' });
});

test('پایش خودکار هرگز خطا برنمی‌گرداند و توضیح اقدام سیستم فارسی است', async () => {
  assert.deepEqual(await autoTriageDiagnostics({}), { resolved: 0 });
  assert.deepEqual(await autoTriageDiagnostics({ DB: { prepare: () => { throw new Error('x'); } } }), { resolved: 0 });
  assert.match(describeAutoAction({ errorCode: 'NETWORK_FAILURE' }), /دوباره/);
  assert.match(describeAutoAction({ errorCode: 'FAULT_X', detail: 'exceeded D1 daily row read limit' }), /سقف مصرف/);
});
