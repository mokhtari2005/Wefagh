import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { fitLikeTerm, legalSearchTerms, LIKE_TERM_MAX_BYTES, findVerifiedLegalArticles } from '../worker/src/legal-bank.js';

const bytes = (t) => new TextEncoder().encode(t).length;
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'worker', 'migrations');

function buildDb() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(migrationsDir).sort()) {
    if (!/^00(16|17|2[0-9]|3[0-9]|4[0-9])_.*(legal|iran|judicial|academy).*\.sql$/.test(file)) continue;
    try { db.exec(readFileSync(join(migrationsDir, file), 'utf8')); } catch { /* وابسته به جدول‌های دیگر */ }
  }
  return db;
}
// شبیه‌ساز محدودیت D1: الگوی LIKE بلندتر از ۵۰ بایت خطا می‌دهد.
function d1WithLikeLimit(db) {
  return { prepare(sql) {
    const st = db.prepare(sql);
    const guard = (args) => { for (const a of args) if (typeof a === 'string' && a.startsWith('%') && bytes(a) > 50) throw new Error('D1_ERROR: LIKE or GLOB pattern too complex: SQLITE_ERROR'); };
    const run = (a) => ({ all: async () => { guard(a); return { success: true, results: st.all(...a) }; }, first: async () => { guard(a); return st.get(...a) ?? null; } });
    return { bind: (...a) => run(a), ...run([]) };
  } };
}

test('fitLikeTerm: عبارت بلند فارسی به حد مجاز D1 کوتاه می‌شود و عبارت کوتاه دست‌نخورده می‌ماند', () => {
  const long = 'آیین‌نامه اجرایی قانون تملک آپارتمان‌ها';
  assert.ok(bytes(long) > LIKE_TERM_MAX_BYTES);
  const fitted = fitLikeTerm(long);
  assert.ok(bytes(`%${fitted}%`) <= 50, fitted);
  assert.ok(fitted.length >= 2);
  assert.equal(fitLikeTerm('قانون مدنی'), 'قانون مدنی');
  assert.ok(bytes(fitLikeTerm('ا'.repeat(200))) <= LIKE_TERM_MAX_BYTES);
});

test('پرسش دارای «آپارتمان»: همهٔ عبارت‌های جست‌وجو در حد مجاز D1 هستند', () => {
  const terms = legalSearchTerms('شارژ آپارتمانم را ندادم و مدیر ساختمان پارکینگ مرا بسته است');
  assert.ok(terms.length > 0);
  for (const t of terms) assert.ok(bytes(`%${t}%`) <= 50, t);
});

test('جست‌وجوی بانک با پرسش آپارتمان با محدودیت واقعی D1 نمی‌افتد و ماده را پیدا می‌کند', async (t) => {
  const db = buildDb();
  const ok = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('legal_laws','legal_articles')").get().c;
  if (ok < 2) return t.skip('جدول‌های بانک قوانین کامل نیست');
  const id = db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES ('tamlik','قانون تملک آپارتمان‌ها','law','verified','م','https://e.test')").run().lastInsertRowid;
  db.prepare("INSERT INTO legal_articles (law_id,article_number,heading,body,status) VALUES (?,?,?,?,?)").run(id, '۴', '', 'هزینه‌های مشترک آپارتمان بر عهده مالکان است', 'verified');
  const rows = await findVerifiedLegalArticles(d1WithLikeLimit(db), 'شارژ آپارتمانم را ندادم و مدیر ساختمان پارکینگ مرا بسته است');
  assert.ok(rows.length >= 1);
  assert.equal(rows[0].lawTitle, 'قانون تملک آپارتمان‌ها');
});
