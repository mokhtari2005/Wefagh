import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { findVerifiedLegalArticles } from '../worker/src/legal-bank.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', 'worker', 'migrations');

function d1Like(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      const run = (args) => ({
        all: async () => ({ success: true, results: stmt.all(...args) }),
        first: async () => stmt.get(...args) ?? null,
      });
      return { bind: (...args) => run(args), ...run([]) };
    },
  };
}

function buildDb() {
  const db = new DatabaseSync(':memory:');
  // فقط مهاجرت‌هایی که جدول قوانین و مواد را می‌سازند و ستون‌هایشان را می‌افزایند.
  for (const file of readdirSync(migrationsDir).sort()) {
    if (!/^00(16|17|2[0-9]|3[0-9])_.*legal.*\.sql$/.test(file)) continue;
    try { db.exec(readFileSync(join(migrationsDir, file), 'utf8')); } catch { /* مهاجرت‌های وابسته به جدول‌های دیگر در این تست لازم نیستند */ }
  }
  return db;
}

test('جست‌وجوی واژگانی: تطبیق متن، شمارهٔ ماده و عنوان قانون بدون تکرار برمی‌گردد', async (t) => {
  const db = buildDb();
  const columns = db.prepare("SELECT name FROM pragma_table_info('legal_laws')").all().map((r) => r.name);
  if (!columns.includes('law_type') || !columns.includes('status')) return t.skip('ساختار جدول قوانین در این محیط کامل نیست');
  const insertLaw = db.prepare("INSERT INTO legal_laws (slug, title, law_type, status, source_name, source_url) VALUES (?2, ?1, 'law', 'verified', 'مرجع', 'https://example.test/' || ?2)");
  const l1 = insertLaw.run('قانون مسئولیت مدنی', 'a').lastInsertRowid;
  const l2 = insertLaw.run('قانون بیمه اجباری', 'b').lastInsertRowid;
  const insertArticle = db.prepare("INSERT INTO legal_articles (law_id, article_number, heading, body, status) VALUES (?, ?, '', ?, 'verified')");
  insertArticle.run(l1, '۱', 'هرکس بدون مجوز قانونی عمداً به جان دیگری زیان برساند مسئول جبران خسارت است');
  insertArticle.run(l2, '۲', 'خسارت ناشی از حادثه رانندگی عابر پیاده تحت پوشش بیمه است');
  insertArticle.run(l2, '۳', 'متن بی‌ارتباط');
  const dbLike = d1Like(db);

  const byBody = await findVerifiedLegalArticles(dbLike, 'عابر پیاده');
  assert.ok(byBody.some((a) => a.lawTitle === 'قانون بیمه اجباری' && a.articleNumber === '۲'));
  assert.ok(!byBody.some((a) => a.body === 'متن بی‌ارتباط'));

  const byTitle = await findVerifiedLegalArticles(dbLike, 'مسئولیت مدنی');
  assert.ok(byTitle.some((a) => a.lawTitle === 'قانون مسئولیت مدنی'));

  const keys = byBody.map((a) => `${a.lawTitle}::${a.articleNumber}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(byBody.length <= 8);
});

test('کش جست‌وجو: نتیجهٔ خالی هم کش می‌شود و تغییر وضعیت قانون کش را بی‌اعتبار می‌کند', async (t) => {
  const db = buildDb();
  const columns = db.prepare("SELECT name FROM pragma_table_info('legal_laws')").all().map((r) => r.name);
  if (!columns.includes('law_type') || !columns.includes('updated_at')) return t.skip('ساختار جدول قوانین در این محیط کامل نیست');
  const store = new Map();
  globalThis.caches = { default: {
    match: async (req) => { const r = store.get(req.url); return r ? r.clone() : undefined; },
    put: async (req, res) => { store.set(req.url, res); },
  } };
  t.after(() => { delete globalThis.caches; });
  const id = db.prepare("INSERT INTO legal_laws (slug, title, law_type, status, source_name, source_url) VALUES ('x','قانون آزمون','law','verified','م','https://example.test/x')").run().lastInsertRowid;
  db.prepare("INSERT INTO legal_articles (law_id, article_number, heading, body, status) VALUES (?, '۱', '', 'عبارت یگانهٔ آزمون', 'verified')").run(id);
  let reads = 0;
  const base = d1Like(db);
  const counting = { prepare(sql) { if (/FROM \( SELECT|FROM \(\s*SELECT/.test(sql)) reads++; return base.prepare(sql); } };

  assert.deepEqual(await findVerifiedLegalArticles(counting, 'عبارتی که وجود ندارد'), []);
  assert.deepEqual(await findVerifiedLegalArticles(counting, 'عبارتی که وجود ندارد'), []);
  assert.equal(reads, 1, 'نتیجهٔ خالی باید کش شود');

  assert.equal((await findVerifiedLegalArticles(counting, 'یگانهٔ آزمون')).length, 1);
  assert.equal((await findVerifiedLegalArticles(counting, 'یگانهٔ آزمون')).length, 1);
  assert.equal(reads, 2);

  // تغییر وضعیت ماده/قانون، updated_at قانون را عوض می‌کند و کش قدیمی نباید برگردد.
  db.prepare("UPDATE legal_articles SET status='repealed' WHERE law_id=?").run(id);
  db.prepare("UPDATE legal_laws SET updated_at='2099-01-01T00:00:00.000Z' WHERE id=?").run(id);
  assert.deepEqual(await findVerifiedLegalArticles(counting, 'یگانهٔ آزمون'), []);
});
