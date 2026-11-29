import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { cachedResult, handleLegalBank } from '../worker/src/legal-bank.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'worker', 'migrations');

function buildDb() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(migrationsDir).sort()) {
    if (!/^00(16|17|2[0-9]|3[0-9]|4[0-9])_.*(legal|iran|judicial|academy).*\.sql$/.test(file)) continue;
    try { db.exec(readFileSync(join(migrationsDir, file), 'utf8')); } catch { /* وابسته به جدول‌های دیگر */ }
  }
  return db;
}
function d1Like(db, counter) {
  return { prepare(sql) {
    counter.n++;
    const st = db.prepare(sql);
    const run = (a) => ({ all: async () => ({ success: true, results: st.all(...a) }), first: async () => st.get(...a) ?? null });
    return { bind: (...a) => run(a), ...run([]) };
  } };
}
function fakeCaches(t) {
  const store = new Map();
  globalThis.caches = { default: {
    match: async (req) => { const r = store.get(req.url); return r ? r.clone() : undefined; },
    put: async (req, res) => { store.set(req.url, res); },
  } };
  t.after(() => { delete globalThis.caches; });
}

test('cachedResult: محاسبهٔ سنگین فقط یک بار انجام می‌شود و بدون caches هم کار می‌کند', async (t) => {
  let calls = 0;
  assert.deepEqual(await cachedResult('k', 60, async () => { calls++; return { v: 1 }; }), { v: 1 });
  assert.equal(calls, 1);
  fakeCaches(t);
  await cachedResult('k2', 60, async () => { calls++; return { v: 2 }; });
  assert.deepEqual(await cachedResult('k2', 60, async () => { calls++; return { v: 3 }; }), { v: 2 });
  assert.equal(calls, 2);
});

test('آمار عمومی بانک قوانین: با کش فقط بار اول به D1 می‌رود و شمارش مواد درست است', async (t) => {
  const db = buildDb();
  const hasTables = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('legal_laws','legal_articles','legal_document_sources')").get().c;
  if (hasTables < 3) return t.skip('جدول‌های بانک قوانین در این محیط کامل نیست');
  const lawId = db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES ('a','قانون الف','law','verified','م','https://e.test')").run().lastInsertRowid;
  for (const n of ['۱', '۲', '۳']) db.prepare("INSERT INTO legal_articles (law_id,article_number,heading,body,status) VALUES (?,?,?,?,?)").run(lawId, n, '', 'متن', n === '۳' ? 'repealed' : 'verified');
  fakeCaches(t);
  const counter = { n: 0 };
  const env = { DB: d1Like(db, counter) };
  const call = async () => (await handleLegalBank(new Request('https://x.test/api/legal-bank/public-stats'), env, '/api/legal-bank/public-stats')).json();
  const first = await call();
  assert.equal(first.ok, true);
  assert.equal(Number(first.totals.articles.total), 3);
  assert.equal(Number(first.latest[0].articleCount), 3);
  const afterFirst = counter.n;
  await call();
  assert.equal(counter.n, afterFirst, 'بار دوم نباید به D1 برود');
});
