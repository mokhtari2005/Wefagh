import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { cachedResult, findVerifiedJudicialAuthorities, findVerifiedLegalArticles, handleLegalBank, invalidateLegalBankVersion, legalBankVersion, LEGAL_BANK_VERSION_KV_KEY, LEGAL_BANK_VERSION_CACHE_TTL_SECONDS } from '../worker/src/legal-bank.js';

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

// کش KV جعلی با TTL واقعی (بر اساس Date.now) و شمارندهٔ فراخوانی‌ها؛
/// _advanceMs ساعت را جلو می‌برد تا انقضای TTL بدون ۶۰ ثانیه انتظار واقعی آزموده شود.
function fakeKv() {
  const store = new Map();
  const kv = {
    calls: { get: 0, put: 0, delete: 0 },
    putCalls: [],
    async get(key) {
      kv.calls.get++;
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAt !== null && Date.now() > entry.expiresAt) { store.delete(key); return null; }
      return entry.value;
    },
    async put(key, value, opts = {}) {
      kv.calls.put++;
      kv.putCalls.push({ key, value, opts });
      store.set(key, { value, expiresAt: typeof opts.expirationTtl === 'number' ? Date.now() + opts.expirationTtl * 1000 : null });
    },
    async delete(key) { kv.calls.delete++; return store.delete(key); },
    _peek(key) { const entry = store.get(key); return entry ? entry.value : null; },
    _advanceMs(ms) { for (const entry of store.values()) if (entry.expiresAt !== null) entry.expiresAt -= ms; },
  };
  return kv;
}

test('نسخهٔ بانک با KV: در hit هیچ پرس‌وجویی به D1 نمی‌زند و فقط یک‌بار محاسبه می‌شود', async (t) => {
  const db = buildDb();
  const hasTables = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('legal_laws','legal_articles')").get().c;
  if (hasTables < 2) return t.skip('جدول‌های بانک قوانین در این محیط کامل نیست');
  db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES ('a','قانون مدنی','law','verified','م','https://e.test')").run();
  const counter = { n: 0 };
  const kv = fakeKv();
  const env = { DB: d1Like(db, counter), D1_USAGE_KV: kv };
  const first = await legalBankVersion(env.DB, env);
  assert.match(first, /^1:/);
  assert.equal(counter.n, 1, 'بار اول نسخه یک‌بار از D1 خوانده می‌شود');
  assert.equal(kv.calls.put, 1);
  assert.equal(kv.putCalls[0].key, LEGAL_BANK_VERSION_KV_KEY);
  assert.equal(kv.putCalls[0].opts.expirationTtl, LEGAL_BANK_VERSION_CACHE_TTL_SECONDS);
  assert.equal(kv.putCalls[0].opts.expirationTtl, 60);
  assert.equal(kv._peek(LEGAL_BANK_VERSION_KV_KEY), first);
  const second = await legalBankVersion(env.DB, env);
  assert.equal(second, first);
  assert.equal(counter.n, 1, 'بار دوم (hit) نباید هیچ پرس‌وجویی به D1 بزند');
  assert.equal(kv.calls.get, 2, 'بار دوم نسخه باید از KV خوانده شود');
});

test('نسخهٔ بانک بدون KV مثل قبل مستقیم از D1 خوانده می‌شود', async (t) => {
  const db = buildDb();
  const hasTables = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('legal_laws','legal_articles')").get().c;
  if (hasTables < 2) return t.skip('جدول‌های بانک قوانین در این محیط کامل نیست');
  db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES ('a','قانون مدنی','law','verified','م','https://e.test')").run();
  const counter = { n: 0 };
  const counterDb = d1Like(db, counter);
  const first = await legalBankVersion(counterDb);
  const second = await legalBankVersion(counterDb);
  assert.equal(first, second);
  assert.equal(counter.n, 2, 'بدون binding ‏KV، هر فراخوانی مستقیم از D1 می‌خواند');
});

test('بده‌بستان ۶۰ ثانیه: نسخهٔ کهنه حداکثر تا پایان TTL دیده می‌شود؛ پس از ابطال صریح نسخهٔ تازه بلافاصله می‌آید', async (t) => {
  const db = buildDb();
  const hasTables = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('legal_laws','legal_articles')").get().c;
  if (hasTables < 2) return t.skip('جدول‌های بانک قوانین در این محیط کامل نیست');
  const insertLaw = db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES (?,?,?,?,?,?)");
  insertLaw.run('a', 'قانون الف', 'law', 'verified', 'م', 'https://e.test');
  const counter = { n: 0 };
  const kv = fakeKv();
  const env = { DB: d1Like(db, counter), D1_USAGE_KV: kv };
  const v1 = await legalBankVersion(env.DB, env);
  assert.match(v1, /^1:/);
  assert.equal(counter.n, 1);
  // تغییر بانک درون TTL: نسخهٔ کهنه دیده می‌شود (این همان بده‌بستان ۶۰ ثانیه است).
  insertLaw.run('b', 'قانون ب', 'law', 'verified', 'م', 'https://e.test');
  assert.equal(await legalBankVersion(env.DB, env), v1, 'درون TTL، نسخهٔ کهنه دیده می‌شود');
  assert.equal(counter.n, 1, 'درون TTL هیچ پرس‌وجویی به D1 نمی‌رود');
  // پس از پایان TTL: نسخهٔ تازه از D1 خوانده می‌شود.
  kv._advanceMs(61_000);
  const v2 = await legalBankVersion(env.DB, env);
  assert.match(v2, /^2:/);
  assert.equal(counter.n, 2);
  // تغییر تازهٔ دیگر، باز هم تا ابطال صریح کهنه می‌ماند.
  insertLaw.run('c', 'قانون ج', 'law', 'verified', 'م', 'https://e.test');
  assert.equal(await legalBankVersion(env.DB, env), v2);
  assert.equal(counter.n, 2);
  // ابطال صریح: نسخهٔ تازه بلافاصله (بدون انتظار برای TTL) دیده می‌شود.
  assert.equal(await invalidateLegalBankVersion(env), true);
  assert.equal(kv.calls.delete, 1);
  const v3 = await legalBankVersion(env.DB, env);
  assert.match(v3, /^3:/);
  assert.equal(counter.n, 3);
  // بدون KV هم ابطال خطا نمی‌دهد و false برمی‌گرداند.
  assert.equal(await invalidateLegalBankVersion({}), false);
  assert.equal(await invalidateLegalBankVersion(null), false);
});

test('جست‌وجوی اعضا: در hit کش، نسخه از KV خوانده می‌شود و هیچ پرس‌وجوی تازه‌ای به D1 نمی‌رود', async (t) => {
  fakeCaches(t);
  const kv = fakeKv();
  const state = { versionQueries: 0, searchQueries: 0, versionRow: { c: 1, m: '2026-11-30T00:00:00.000Z' } };
  const db = { prepare(sql) {
    const run = (bindings) => ({
      all: async () => {
        if (sql.includes('MAX(updated_at)')) {
          state.versionQueries++;
          return { results: [state.versionRow], meta: { rows_read: 6365 } };
        }
        if (sql.includes('FROM user_roles')) return { results: [{ role: 'user' }], meta: { rows_read: 1 } };
        if (sql.includes('FROM legal_articles a JOIN legal_laws')) {
          state.searchQueries++;
          return { results: [{ lawTitle: 'قانون مدنی', lawType: 'law', sourceName: 'م', sourceUrl: 'https://e.test', lawStatus: 'verified', articleNumber: '۱۰', heading: '', body: 'متن ماده', articleStatus: 'verified' }], meta: { rows_read: 50 } };
        }
        return { results: [], meta: { rows_read: 0 } };
      },
      first: async () => {
        if (sql.includes('FROM sessions')) return { id: 7, email: 'u@example.com', display_name: 'کاربر' };
        if (sql.includes('membership_status FROM users')) return null;
        if (sql.includes('membership_no')) return {};
        return null;
      },
    });
    return { bind: (...b) => run(b), ...run([]) };
  } };
  const env = { DB: db, D1_USAGE_KV: kv };
  const call = async () => (await handleLegalBank(
    new Request('https://x.test/api/legal-bank/search?q=مهریه', { headers: { cookie: 'wefagh_session=test-token' } }),
    env, '/api/legal-bank/search')).json();
  const first = await call();
  assert.equal(first.ok, true);
  assert.equal(first.items.length, 1);
  // پیش از اصلاح، همین فراخوانی اول نسخه را از D1 می‌خواند و فراخوانی دوم هم
  // دوباره COUNT(*) می‌زد؛ حالا فراخوانی دوم هیچ پرس‌وجوی نسخه‌ای نمی‌زند.
  assert.equal(state.versionQueries, 1, 'فراخوانی اول نسخه را یک‌بار (miss) از D1 می‌خواند');
  assert.equal(state.searchQueries, 1);
  const second = await call();
  assert.deepEqual(second, first);
  assert.equal(state.versionQueries, 1, 'فراخوانی دوم (KV hit + کش لبه) نباید نسخه را از D1 بخواند');
  assert.equal(state.searchQueries, 1, 'فراخوانی دوم نباید جست‌وجو را دوباره به D1 ببرد');
  assert.ok(kv.calls.get >= 2, 'نسخهٔ فراخوانی دوم باید از KV خوانده شده باشد');
});

// D1 جعلی برای مسیرهای مدیر: نشست/نقش مدیر، نسخهٔ بانک با شمارنده، و run/batch برای نوشتن‌ها.
function adminStubDb(state) {
  return {
    prepare(sql) {
      state.sql.push(sql);
      const ops = {
        all: async () => {
          if (sql.includes('MAX(updated_at)')) {
            state.versionQueries++;
            return { results: [state.versionRow], meta: { rows_read: 100 } };
          }
          if (sql.includes('FROM user_roles')) return { results: [{ role: 'admin' }], meta: { rows_read: 1 } };
          if (sql.includes('SELECT id, body FROM legal_articles')) return { results: [], meta: { rows_read: 0 } };
          return { results: [], meta: { rows_read: 0 } };
        },
        first: async () => {
          if (sql.includes('FROM sessions')) return { id: 7, email: 'admin@test.ir', display_name: 'مدیر' };
          if (sql.includes('membership_status FROM users')) return null;
          if (sql.includes('membership_no')) return {};
          if (sql.includes('SELECT id FROM legal_articles')) return { id: 5 };
          if (sql.includes('SELECT id FROM legal_laws')) return { id: 3 };
          if (sql.includes('RETURNING id')) return { id: 99 };
          return null;
        },
        run: async () => ({ success: true, meta: { rows_read: 0, rows_written: 1 } }),
      };
      return { bind: (...args) => ops, ...ops };
    },
    batch: async (stmts) => stmts.map(() => ({ success: true, meta: {} })),
  };
}

test('ابطال صریح از مسیرهای تغییر بانک: پس از PATCH/POST نسخهٔ تازه بلافاصله دیده می‌شود', async (t) => {
  const jsonReq = (url, method, body) => new Request(url, {
    method,
    headers: { 'content-type': 'application/json', cookie: 'wefagh_session=test-token' },
    body: JSON.stringify(body),
  });
  const cases = [
    { name: 'تغییر وضعیت ماده', path: '/api/admin/legal-bank/article-status', method: 'PATCH', body: { articleId: 5, status: 'verified' }, expectStatus: 200 },
    { name: 'تغییر وضعیت قانون', path: '/api/admin/legal-bank/status', method: 'PATCH', body: { lawId: 3, status: 'verified' }, expectStatus: 200 },
    { name: 'ورود قانون تازه', path: '/api/admin/legal-bank/import', method: 'POST', body: { slug: 'qanun-azmayeshi', title: 'قانون آزمایشی', lawType: 'law', articles: [{ number: '۱', body: 'متن مادهٔ آزمایشی' }] }, expectStatus: 201 },
  ];
  for (const c of cases) {
    const kv = fakeKv();
    const state = { sql: [], versionQueries: 0, versionRow: { c: 1, m: '2026-11-30T00:00:00.000Z' } };
    const env = { DB: adminStubDb(state), D1_USAGE_KV: kv };
    const before = await legalBankVersion(env.DB, env);
    assert.equal(before, '1:2026-11-30T00:00:00.000Z');
    assert.equal(state.versionQueries, 1);
    const res = await handleLegalBank(jsonReq(`https://x.test${c.path}`, c.method, c.body), env, c.path);
    const payload = await res.json();
    assert.equal(res.status, c.expectStatus, `${c.name}: ${JSON.stringify(payload)}`);
    assert.equal(payload.ok, true, c.name);
    assert.equal(kv.calls.delete, 1, `${c.name}: کلید نسخهٔ KV باید دقیقاً یک‌بار پاک شود`);
    state.versionRow = { c: 2, m: '2026-12-01T00:00:00.000Z' };
    const after = await legalBankVersion(env.DB, env);
    assert.equal(after, '2:2026-12-01T00:00:00.000Z', `${c.name}: پس از ابطال، نسخهٔ تازه باید بلافاصله دیده شود`);
    assert.equal(state.versionQueries, 2, `${c.name}: پس از ابطال، نسخه یک‌بار از D1 خوانده می‌شود`);
  }
});
