import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { findVerifiedLegalArticles, isLegalSearchFtsEnabled } from '../worker/src/legal-bank.js';
import { normalizePersianText, buildFtsMatchQuery } from '../worker/src/persian-text.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', 'worker', 'migrations');

function d1Like(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      const run = (args) => ({
        all: async () => ({ success: true, results: stmt.all(...args), meta: { rows_read: 0 } }),
        first: async () => stmt.get(...args) ?? null,
        run: async () => stmt.run(...args),
      });
      return { bind: (...args) => run(args), ...run([]) };
    },
    batch: async (stmts) => { for (const stmt of stmts) await stmt.run(); },
  };
}

function buildDb({ withFts = true } = {}) {
  const db = new DatabaseSync(':memory:');
  const files = ['0016_legal_reference_bank.sql', '0017_legal_article_status_and_relations.sql', '0018_access_settings.sql'];
  if (withFts) files.push('0051_legal_articles_fts.sql');
  for (const file of files) db.exec(readFileSync(join(migrationsDir, file), 'utf8'));
  return db;
}

// مواد نمونه با ردیف‌های لبه‌ای: متن عربی، هر دو املای نیم‌فاصله، مادهٔ لغوشده.
function seedCorpus(db) {
  const law = (title, slug) => db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES (?,?,'law','verified','م','https://example.test/')").run(slug, title).lastInsertRowid;
  const l1 = law('قانون مسئولیت مدنی', 'a');
  const l2 = law('قانون روابط موجر و مستأجر', 'b');
  const ins = db.prepare("INSERT INTO legal_articles (law_id,article_number,heading,body,status) VALUES (?,?,?,?, 'verified')");
  ins.run(l1, '۱', '', 'هركس بدون مجوز قانونى به جان ديگرى زيان برساند مسئول جبران خسارت است.');
  ins.run(l1, '۲', '', 'قرارداد وقتی منعقد می‌شود که طرفین توافق کنند.');
  ins.run(l1, '۳', '', 'قرارداد وقتی منعقد می شود که طرفین توافق کنند.');
  ins.run(l2, '۱', '', 'عقد اجاره با تراضی طرفین منعقد می‌شود و موجر مکلف است عین مستأجره را تحویل دهد.');
  ins.run(l2, '۷', '', 'سرقفلی و حق کسب و پیشه متعلق به مستأجر است.');
  ins.run(l2, '۹', '', 'این ماده لغو شده است.');
  db.prepare("UPDATE legal_articles SET status='repealed' WHERE article_number='۹'").run();
  // شبیه‌سازی لایهٔ نوشتن: نرمال‌سازی متن مواد و عنوان قانون در جدول جست‌وجو.
  for (const row of db.prepare('SELECT a.id, a.body, l.title FROM legal_articles a JOIN legal_laws l ON l.id=a.law_id').all()) {
    db.prepare('UPDATE legal_articles_search SET body_norm=?, law_title_norm=? WHERE id=?')
      .run(normalizePersianText(row.body), normalizePersianText(row.title), row.id);
  }
  return { l1, l2 };
}

test('نرمال‌ساز فارسی: ی/ک عربی، اعراب و کشیدگی، نیم‌فاصله، ارقام', () => {
  assert.equal(normalizePersianText('مَدنی قانونى تملك ۱۲۳'), 'مدنی قانونی تملک 123');
  assert.equal(normalizePersianText('می‌شود'), 'می شود');
  assert.equal(normalizePersianText('نیم‌فاصله'), 'نیم فاصله');
  assert.equal(normalizePersianText('هركس بدون مجوز قانونى به جان ديگرى زيان برساند'), 'هرکس بدون مجوز قانونی به جان دیگری زیان برساند');
  assert.equal(normalizePersianText('ماده ۱۰ مکرر'), 'ماده 10 مکرر');
  assert.equal(normalizePersianText('  فاصله‌ها   زیاد  '), 'فاصله ها زیاد');
  assert.equal(normalizePersianText(''), '');
  assert.equal(normalizePersianText(null), '');
});

test('سازندهٔ MATCH: عبارت‌ها نقل‌قول می‌شوند و عملگرهای ورودی خنثی می‌شوند', () => {
  assert.equal(buildFtsMatchQuery(['قانون مدنی', 'مهریه']), '"قانون مدنی" OR "مهریه"');
  // : ستون، پرانتزها، OR/AND/NOT، * و ^ نباید به MATCH برسند؛ " دوبرابر می‌شود.
  assert.equal(buildFtsMatchQuery(['ماده ۱۳:', '(طلاق', 'قرارداد OR طلاق', '"نیمه‌تمام', 'خسارت*', 'قانون^مدنی']),
    '"ماده 13" OR "طلاق" OR "قرارداد طلاق" OR """نیمه تمام" OR "خسارت" OR "قانون مدنی"');
  assert.equal(buildFtsMatchQuery(['   ', 'OR', ':', '()']), '');
  assert.equal(buildFtsMatchQuery([]), '');
  assert.equal(buildFtsMatchQuery(null), '');
});

test('سازندهٔ MATCH: ورودی‌های خطرناک بدون خطای نحوی اجرا می‌شوند', () => {
  const db = buildDb();
  seedCorpus(db);
  for (const terms of [['ماده ۱۳:'], ['(طلاق'], ['قانون OR'], ['"نیمه‌تمام'], ['خسارت*'], ['a^b']]) {
    const match = buildFtsMatchQuery(terms);
    if (!match) continue;
    const rows = db.prepare('SELECT rowid FROM legal_articles_fts WHERE legal_articles_fts MATCH ?').all(match);
    assert.ok(Array.isArray(rows));
  }
});

test('تریگرهای همگام‌سازی: درج، ویرایش، حذف و تغییر عنوان قانون در نمایه می‌افتد', () => {
  const db = buildDb();
  const law = db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES ('x','قانون آزمون','law','verified','م','https://example.test/x')").run().lastInsertRowid;
  const ins = db.prepare("INSERT INTO legal_articles (law_id,article_number,heading,body,status) VALUES (?,'۱','','عبارت یگانهٔ آزمون','verified')");
  const id = ins.run(law).lastInsertRowid;

  const match = (term) => db.prepare('SELECT rowid FROM legal_articles_fts WHERE legal_articles_fts MATCH ?').all(term).map((r) => r.rowid);
  assert.deepEqual(match('"یگانه"'), [id], 'درج تازه بلافاصله قابل‌جست‌وجو است');

  db.prepare('UPDATE legal_articles SET body=? WHERE id=?').run('عبارت تازهٔ جایگزین', id);
  assert.deepEqual(match('"یگانه"'), [], 'پس از ویرایش، واژهٔ قدیمی دیگر پیدا نمی‌شود');
  assert.deepEqual(match('"جایگزین"'), [id]);

  db.prepare("UPDATE legal_laws SET title='قانون تازهٔ آزمون' WHERE id=?").run(law);
  assert.deepEqual(match('"تازه"'), [id], 'تغییر عنوان قانون در نمایه می‌افتد');
  assert.equal(db.prepare('SELECT law_title FROM legal_articles_search WHERE id=?').get(id).law_title, 'قانون تازهٔ آزمون');

  db.prepare('DELETE FROM legal_articles WHERE id=?').run(id);
  assert.deepEqual(match('"جایگزین"'), [], 'پس از حذف، ماده از نمایه می‌رود');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legal_articles_search').get().n, 0);

  // راستی‌آزمایی شمارش نمایه در برابر جدول مواد.
  db.exec("CREATE VIRTUAL TABLE fts_vocab_check USING fts5vocab(legal_articles_fts, 'instance')");
  const indexed = db.prepare('SELECT COUNT(DISTINCT doc) AS n FROM fts_vocab_check').get().n;
  const total = db.prepare('SELECT COUNT(*) AS n FROM legal_articles').get().n;
  assert.equal(indexed, total);
  const problems = db.prepare("INSERT INTO legal_articles_fts(legal_articles_fts) VALUES('integrity-check')").all();
  assert.deepEqual(problems, [], 'integrity-check باید خالی باشد');
  db.prepare("INSERT INTO legal_articles_fts(legal_articles_fts) VALUES('optimize')").run();
});

test('پرچم جست‌وجوی FTS: پیش‌فرض خاموش و نبود جدول/ردیف به‌معنای خاموش است', async () => {
  const db = buildDb({ withFts: false });
  const dbLike = d1Like(db);
  assert.equal(await isLegalSearchFtsEnabled(dbLike), false, 'بدون مهاجرت ۰۰۵۱ و بدون ردیف، پرچم خاموش است');
  db.prepare("INSERT INTO app_settings (setting_key, setting_value) VALUES ('legal_search_fts', 'true')").run();
  assert.equal(await isLegalSearchFtsEnabled(dbLike), true);
  db.prepare("UPDATE app_settings SET setting_value='false' WHERE setting_key='legal_search_fts'").run();
  assert.equal(await isLegalSearchFtsEnabled(dbLike), false);
  assert.equal(await isLegalSearchFtsEnabled(null), false);
});

test('جست‌وجوی پرچم‌دار: FTS ردیف عربی و هر دو املای نیم‌فاصله را می‌یابد، LIKE نه', async () => {
  const db = buildDb();
  seedCorpus(db);
  const dbLike = d1Like(db);
  const keys = (rows) => rows.map((a) => `${a.lawTitle} م${a.articleNumber}`);

  // پیش‌فرض LIKE: ردیف عربی با پرسش فارسی پیدا نمی‌شود.
  const likeResults = await findVerifiedLegalArticles(dbLike, 'زیان');
  assert.ok(!keys(likeResults).includes('قانون مسئولیت مدنی م۱'));

  db.prepare("UPDATE app_settings SET setting_value='true' WHERE setting_key='legal_search_fts'").run();
  const ftsResults = await findVerifiedLegalArticles(dbLike, 'زیان');
  assert.ok(keys(ftsResults).includes('قانون مسئولیت مدنی م۱'), 'FTS نرمال‌شده ردیف عربی را با پرسش فارسی می‌یابد');

  // هر دو املای «می‌شود»/«می شود» در FTS می‌آیند.
  const both = await findVerifiedLegalArticles(dbLike, 'قرارداد وقتی منعقد می‌شود که طرفین توافق کنند');
  assert.ok(keys(both).includes('قانون مدنی م۲') || keys(both).includes('قانون مسئولیت مدنی م۲'));
  assert.ok(keys(both).some((k) => k.endsWith('م۲')) && keys(both).some((k) => k.endsWith('م۳')));

  // بازیابی از راه عنوان قانون (سرقفلی فقط در عبارت موضوعی/عنوان است).
  const titleResults = await findVerifiedLegalArticles(dbLike, 'سرقفلی');
  assert.ok(keys(titleResults).includes('قانون روابط موجر و مستأجر م۱'));

  // مادهٔ لغوشده در هیچ مسیری نمی‌آید؛ استناد صریح دست‌نخورده است.
  const repealed = await findVerifiedLegalArticles(dbLike, 'لغو شده');
  assert.ok(!keys(repealed).some((k) => k.endsWith('م۹')));
  const exact = await findVerifiedLegalArticles(dbLike, 'ماده ۱ قانون مسئولیت مدنی');
  assert.ok(keys(exact).includes('قانون مسئولیت مدنی م۱'));
  assert.ok(both.length <= 8);
});

test('جست‌وجوی پرچم‌دار: تغییر پرچم کش مسیر دیگر را برنمی‌گرداند', async (t) => {
  const db = buildDb();
  seedCorpus(db);
  const store = new Map();
  globalThis.caches = {
    default: {
      match: async (req) => { const r = store.get(req.url); return r ? r.clone() : undefined; },
      put: async (req, res) => { store.set(req.url, res); },
    },
  };
  t.after(() => { delete globalThis.caches; });
  const dbLike = d1Like(db);
  const likeResults = await findVerifiedLegalArticles(dbLike, 'زیان');
  assert.ok(!likeResults.some((a) => a.articleNumber === '۱'));
  db.prepare("UPDATE app_settings SET setting_value='true' WHERE setting_key='legal_search_fts'").run();
  const ftsResults = await findVerifiedLegalArticles(dbLike, 'زیان');
  assert.ok(ftsResults.some((a) => a.articleNumber === '۱'), 'پس از روشن‌کردن پرچم، نتیجهٔ کش LIKE نباید برگردد');
});

test('جست‌وجوی پرچم‌دار: نبود جدول FTS با پرچم روشن، به LIKE برمی‌گردد', async () => {
  const db = buildDb({ withFts: false });
  const law = db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES ('x','قانون آزمون','law','verified','م','https://example.test/x')").run().lastInsertRowid;
  db.prepare("INSERT INTO legal_articles (law_id,article_number,heading,body,status) VALUES (?,'۱','','عبارت یگانهٔ آزمون','verified')").run(law);
  db.prepare("INSERT INTO app_settings (setting_key, setting_value) VALUES ('legal_search_fts', 'true')").run();
  const results = await findVerifiedLegalArticles(d1Like(db), 'یگانهٔ آزمون');
  assert.equal(results.length, 1, 'بدون نمایهٔ FTS، جست‌وجو باید با LIKE جواب بدهد نه با خطا');
});
