import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { cachedResult, findVerifiedJudicialAuthorities, findVerifiedLegalArticles, handleLegalBank } from '../worker/src/legal-bank.js';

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

test('آمار عمومی: شمارش مواد و تجمیع بر اساس منبع با وضعیت‌های مختلف ماده دقیق است', async (t) => {
  const db = buildDb();
  const hasTables = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('legal_laws','legal_articles','legal_document_sources')").get().c;
  if (hasTables < 3) return t.skip('جدول‌های بانک قوانین در این محیط کامل نیست');
  const insertLaw = db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES (?,?,?,?,?,?)");
  const insertArticle = db.prepare('INSERT INTO legal_articles (law_id,article_number,heading,body,status) VALUES (?,?,?,?,?)');
  const lawA = insertLaw.run('a', 'قانون الف', 'law', 'verified', 'منبع یک', 'https://e.test/a').lastInsertRowid;
  insertArticle.run(lawA, '۱', '', 'متن', 'verified');
  insertArticle.run(lawA, '۲', '', 'متن', 'verified');
  insertArticle.run(lawA, '۳', '', 'متن', 'repealed');
  const lawB = insertLaw.run('b', 'قانون ب', 'law', 'needs_review', 'منبع یک', 'https://e.test/b').lastInsertRowid;
  insertArticle.run(lawB, '۱', '', 'متن', 'needs_review');
  insertLaw.run('c', 'قانون ج', 'law', 'verified', '', 'https://e.test/c');
  const lawD = insertLaw.run('d', 'قانون د', 'law', 'amended', 'منبع دو', 'https://e.test/d').lastInsertRowid;
  insertArticle.run(lawD, '۱', '', 'متن', 'amended');
  fakeCaches(t);
  const env = { DB: d1Like(db, { n: 0 }) };
  const payload = await (await handleLegalBank(new Request('https://x.test/api/legal-bank/public-stats'), env, '/api/legal-bank/public-stats')).json();
  assert.equal(payload.ok, true);
  assert.deepEqual(
    { total: Number(payload.totals.documents.total), verified: Number(payload.totals.documents.verified), needsReview: Number(payload.totals.documents.needsReview), amended: Number(payload.totals.documents.amended) },
    { total: 4, verified: 2, needsReview: 1, amended: 1 });
  // وضعیت ماده با وضعیت قانون فرق می‌کند: مادهٔ منسوخ زیر قانون تأییدشده،
  // در شمارش مواد «repealed» است نه «verified».
  assert.deepEqual(
    { total: Number(payload.totals.articles.total), verified: Number(payload.totals.articles.verified), needsReview: Number(payload.totals.articles.needsReview), amended: Number(payload.totals.articles.amended), repealed: Number(payload.totals.articles.repealed) },
    { total: 5, verified: 2, needsReview: 1, amended: 1, repealed: 1 });
  const bySource = payload.bySource.map((r) => [r.sourceName, r.status, Number(r.documents), Number(r.articles)]);
  assert.deepEqual(bySource, [
    ['(منبع نامشخص)', 'verified', 1, 0],
    ['منبع دو', 'amended', 1, 1],
    ['منبع یک', 'needs_review', 1, 1],
    ['منبع یک', 'verified', 1, 3],
  ]);
  assert.deepEqual(payload.latest.map((r) => Number(r.articleCount)).sort((a, b) => a - b), [0, 1, 1, 3]);
});

test('نسخهٔ بانکِ پاس‌داده‌شده: دو جست‌وجو با یک نسخه، COUNT(*) را تکرار نمی‌کنند', async (t) => {
  const db = buildDb();
  const hasTables = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('legal_laws','legal_articles')").get().c;
  if (hasTables < 2) return t.skip('جدول‌های بانک قوانین در این محیط کامل نیست');
  db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES ('a','قانون مدنی','law','verified','م','https://e.test')").run();
  fakeCaches(t);
  const seen = [];
  const counterDb = { prepare(sql) {
    seen.push(sql);
    const st = db.prepare(sql);
    const run = (a) => ({ all: async () => ({ success: true, results: st.all(...a) }), first: async () => st.get(...a) ?? null });
    return { bind: (...a) => run(a), ...run([]) };
  } };
  await findVerifiedLegalArticles(counterDb, 'مهریه و نفقه زوجه', '1:2026-11-30T00:00:00.000Z');
  await findVerifiedJudicialAuthorities(counterDb, 'رأی وحدت رویه دیوان عالی کشور', '1:2026-11-30T00:00:00.000Z');
  assert.equal(seen.filter((sql) => sql.includes('MAX(updated_at)')).length, 0, 'با نسخهٔ پاس‌داده‌شده نباید COUNT(*) اجرا شود');
  await findVerifiedLegalArticles(counterDb, 'تملک آپارتمان و شارژ ساختمان');
  assert.equal(seen.filter((sql) => sql.includes('MAX(updated_at)')).length, 1, 'بدون نسخه، نسخهٔ بانک یک‌بار محاسبه می‌شود');
});

test('آزمون مدیر: دو جست‌وجوی بانک با یک نسخه، COUNT(*) را تکرار نمی‌کنند', async (t) => {
  const db = buildDb();
  const hasTables = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('legal_laws','legal_articles')").get().c;
  if (hasTables < 2) return t.skip('جدول‌های بانک قوانین در این محیط کامل نیست');
  db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES ('a','قانون مدنی','law','verified','م','https://e.test')").run();
  fakeCaches(t);
  const seen = [];
  const counterDb = { prepare(sql) {
    seen.push(sql);
    const st = db.prepare(sql);
    const run = (a) => ({ all: async () => ({ success: true, results: st.all(...a) }), first: async () => st.get(...a) ?? null });
    return { bind: (...a) => run(a), ...run([]) };
  } };
  // الگوی آزمون مدیر (سؤال + متن پاسخ): نسخه یک‌بار محاسبه و به هر دو پاس داده می‌شود.
  const { legalBankVersion } = await import('../worker/src/legal-bank.js');
  const version = await legalBankVersion(counterDb);
  await findVerifiedLegalArticles(counterDb, 'مهلت تجدیدنظرخواهی از آرای دادگاه بدوی', version);
  await findVerifiedLegalArticles(counterDb, 'مبدأ محاسبه مهلت و اثر واخواهی', version);
  assert.equal(seen.filter((sql) => sql.includes('MAX(updated_at)')).length, 1, 'نسخه فقط یک‌بار برای هر دو جست‌وجو محاسبه می‌شود');
});

test('جست‌وجوی اعضا کش می‌شود و بار دوم به D1 نمی‌رود', async (t) => {
  fakeCaches(t);
  const counter = { n: 0, search: 0 };
  const db = { prepare(sql) {
    const run = (bindings) => ({
      all: async () => {
        counter.n++;
        if (sql.includes('MAX(updated_at)')) return { results: [{ c: 1, m: '2026-11-30T00:00:00.000Z' }], meta: { rows_read: 1 } };
        if (sql.includes('FROM user_roles')) return { results: [{ role: 'user' }], meta: { rows_read: 1 } };
        if (sql.includes('FROM legal_articles a JOIN legal_laws')) {
          counter.search++;
          return { results: [{ lawTitle: 'قانون مدنی', lawType: 'law', sourceName: 'م', sourceUrl: 'https://e.test', lawStatus: 'verified', articleNumber: '۱۰', heading: '', body: 'متن ماده', articleStatus: 'verified' }], meta: { rows_read: 50 } };
        }
        return { results: [], meta: { rows_read: 0 } };
      },
      first: async () => {
        counter.n++;
        if (sql.includes('FROM sessions')) return { id: 7, email: 'u@example.com', display_name: 'کاربر' };
        if (sql.includes('membership_status FROM users')) return null;
        if (sql.includes('membership_no')) return {};
        return null;
      },
    });
    return { bind: (...b) => run(b), ...run([]) };
  } };
  const env = { DB: db };
  const call = async () => (await handleLegalBank(
    new Request('https://x.test/api/legal-bank/search?q=مهریه', { headers: { cookie: 'wefagh_session=test-token' } }),
    env, '/api/legal-bank/search')).json();
  const first = await call();
  assert.equal(first.ok, true);
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].articleNumber, '۱۰');
  const afterFirst = counter.search;
  const second = await call();
  assert.deepEqual(second, first);
  assert.equal(counter.search, afterFirst, 'بار دوم جست‌وجوی اعضا باید از کش خوانده شود');
});
