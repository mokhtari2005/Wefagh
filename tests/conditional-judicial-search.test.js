// جست‌وجوی قضایی مشروط (مرحله ۲A، کار ۳):
// - پرسش دارای نشانهٔ قضایی → جست‌وجو اجرا و آراء بازیابی می‌شوند.
// - پرسش بدون نشانه → هیچ پرس‌وجویی روی D1 اجرا نمی‌شود (۰ ردیف).
// - خطای LIKE/الگوی D1 → یک بار با عبارت‌های کوتاه‌تر تکرار می‌شود
//   (همان رفتاری که جست‌وجوی مواد دارد)؛ خطای دیگر تکرار نمی‌شود.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { findVerifiedJudicialAuthorities, hasJudicialAuthoritySignal } from '../worker/src/legal-bank.js';
import { ASSISTANT_QUESTIONS, EKHTEBAR_QUESTIONS } from '../worker/src/ai/model-eval-questions.js';

const bytes = (t) => new TextEncoder().encode(t).length;
const VERSION = '1:2026-12-01T00:00:00.000Z';

// --- گیت: نشانه‌های قضایی (هر مورد از الگوهای کد بازیابی قضایی گرفته شده است) ---
const SIGNAL_QUERIES = [
  'رأی وحدت رویه شماره ۸۵۸ درباره توقیف مال',
  'نظریه مشورتی شماره ۷/۱۴۰۳/۳۲',
  'مهلت شکایت از تصمیمات و اقدامات اداری در دیوان عدالت اداری چقدر است؟',
  'رأی وحدت رویه دیوان عالی کشور درباره مرور زمان چیست؟',
  'بخشنامه قضایی جدید قوه قضاییه درباره اطاله دادرسی',
  'رأی اصراری هیأت عمومی دیوان عالی کشور',
  'نظر اداره کل حقوقی قوه قضاییه درباره این موضوع چیست؟',
  'وحدت رویه درباره توقیف مال چه می‌گوید؟',
  'رأی‌وحدت‌رویه شماره ۸۵۸ چیست؟',
  'راي وحدت رويه شماره ۸۵۸ درباره توقيف مال',
];

test('گیت قضایی: پرسش‌های دارای نشانهٔ قضایی (شماره رأی، نام مرجع، وحدت رویه، نظریه مشورتی) پذیرفته می‌شوند', () => {
  for (const q of SIGNAL_QUERIES) assert.equal(hasJudicialAuthoritySignal(q), true, q);
});

test('گیت قضایی: از ۲۰ پرسش استاندارد فقط A04 نشانهٔ قضایی دارد و ۱۹ پرسش دیگر رد می‌شوند', () => {
  const all = [...ASSISTANT_QUESTIONS, ...EKHTEBAR_QUESTIONS];
  assert.equal(all.length, 20);
  const signaled = all.filter((q) => hasJudicialAuthoritySignal(q.question));
  assert.deepEqual(signaled.map((q) => q.id), ['A04']);
});

test('گیت قضایی: پرسش‌های غیرقضایی و «رأی دادگاه» به‌تنهایی رد می‌شوند', () => {
  for (const q of [
    'مهریه در قانون مدنی ایران چه وضعیتی دارد و چه زمانی قابل مطالبه است؟',
    'مهلت تجدیدنظرخواهی از رأی دادگاه بدوی چقدر است و مبدأ محاسبه آن چیست؟',
    'واخواهی از رأی غیابی چیست و مهلت آن چقدر است؟',
    'ماده ۵۶ قانون اجرای احکام مدنی درباره انتقال مال توقیف‌شده چه می‌گوید؟',
    'شرایط طلاق و مهریه زوجه چیست؟',
    '',
    '   ',
  ]) assert.equal(hasJudicialAuthoritySignal(q), false, JSON.stringify(q));
});

// --- شمارش دستورهای D1 با بانک ساختگی ---
function countingDb({ results = [], onAll = null } = {}) {
  const calls = [];
  const db = {
    prepare(sql) {
      return { bind(...bindings) {
        return { all: async () => {
          calls.push({ sql, bindings });
          if (onAll) return onAll({ sql, bindings, calls });
          return { results, meta: { rows_read: 12245 } };
        } };
      } };
    },
  };
  return { db, calls };
}

test('پرسش بدون نشانه: هیچ دستوری روی D1 اجرا نمی‌شود — نه جست‌وجو و نه محاسبهٔ نسخهٔ بانک', async () => {
  const { db, calls } = countingDb();
  assert.deepEqual(await findVerifiedJudicialAuthorities(db, 'مهریه در قانون مدنی چه وضعیتی دارد؟', VERSION), []);
  assert.equal(calls.length, 0);
  // بدون نسخهٔ پاس‌داده‌شده هم نباید COUNT(*) اجرا شود.
  assert.deepEqual(await findVerifiedJudicialAuthorities(db, 'مهریه در قانون مدنی چه وضعیتی دارد؟'), []);
  assert.equal(calls.length, 0);
});

test('پرسش دارای شماره رأی: مسیر شمارهٔ دقیق اجرا می‌شود و رأی درست بازیابی می‌شود', async () => {
  const exact = {
    lawType: 'supreme_court_unified_precedent',
    documentNumber: '۸۵۸',
    documentDate: '۱۴۰۳/۰۸/۱۵',
    issuingAuthority: 'هیأت عمومی دیوان عالی کشور',
    lawTitle: 'رأی وحدت رویه شماره ۸۵۸',
  };
  const { db, calls } = countingDb({ results: [exact, { ...exact, documentNumber: '۸۵۸۱' }] });
  const found = await findVerifiedJudicialAuthorities(db, 'رأی وحدت رویه شماره ۸۵۸ درباره توقیف مال', VERSION);
  assert.deepEqual(found, [exact]);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /l\.document_number IN/);
  assert.ok(calls[0].bindings.includes('858'));
});

test('پرسش دارای نام مرجع بدون شماره: جست‌وجوی موضوعی اجرا می‌شود و رأی بازیابی می‌شود', async () => {
  const { db, calls } = countingDb({ results: [{ lawTitle: 'رأی مرتبط', body: 'متن رأی' }] });
  const found = await findVerifiedJudicialAuthorities(db, 'رأی وحدت رویه درباره توقیف مال', VERSION);
  assert.equal(found.length, 1);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /a\.body LIKE/);
  assert.doesNotMatch(calls[0].sql, /l\.document_number IN/);
});

test('خطای LIKE در D1: جست‌وجوی قضایی یک بار با عبارت‌های کوتاه‌تر تکرار می‌شود', async () => {
  const calls = [];
  const query = 'رأی وحدت رویه درباره شارژ آپارتمان و مدیر ساختمان و پارکینگ';
  const db = { prepare(sql) {
    return { bind(...bindings) {
      return { all: async () => {
        calls.push({ sql, bindings });
        if (calls.length === 1) throw new Error('D1_ERROR: LIKE or GLOB pattern too complex: SQLITE_ERROR');
        return { results: [{ lawTitle: 'رأی مرتبط', body: 'متن رأی' }], meta: { rows_read: 12245 } };
      } };
    } };
  } };
  const found = await findVerifiedJudicialAuthorities(db, query, VERSION);
  assert.equal(found.length, 1);
  assert.equal(calls.length, 2, 'تلاش اول خطا داد و تلاش دوم با عبارت کوتاه‌تر اجرا شد');
  assert.ok(calls[0].bindings.some((b) => typeof b === 'string' && b.startsWith('%') && bytes(b) > 26),
    'تلاش اول عبارت بلند داشت');
  for (const b of calls[1].bindings) {
    if (typeof b === 'string' && b.startsWith('%')) assert.ok(bytes(b) <= 26, `عبارت تلاش دوم باید کوتاه باشد: ${b}`);
  }
});

test('خطای غیر LIKE در D1 تکرار نمی‌شود و به فراخواننده می‌رسد', async () => {
  const calls = [];
  const db = { prepare() {
    return { bind(...bindings) {
      return { all: async () => {
        calls.push(bindings);
        throw new Error('D1_ERROR: too many SQL variables at offset 435: SQLITE_ERROR');
      } };
    } };
  } };
  await assert.rejects(
    findVerifiedJudicialAuthorities(db, 'رأی وحدت رویه درباره توقیف مال', VERSION),
    /too many SQL variables/,
  );
  assert.equal(calls.length, 1, 'خطای غیر LIKE نباید تکرار شود');
});

// --- اندازه‌گیری روی SQLite واقعی: ۰ دستور برای پرسش بدون نشانه ---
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

test('بانک واقعی: پرسش دارای نشانه آراء را بازیابی می‌کند و پرسش بدون نشانه هیچ دستوری نمی‌زند', async (t) => {
  const db = buildDb();
  const hasTables = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('legal_laws','legal_articles')").get().c;
  if (hasTables < 2) return t.skip('جدول‌های بانک قوانین در این محیط کامل نیست');
  const insertLaw = db.prepare("INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url,document_number,document_date,issuing_authority,subject,official_source_url) VALUES (?,?,?,?,?,?,?,?,?,?,?)");
  const insertArt = db.prepare('INSERT INTO legal_articles (law_id,article_number,heading,body,status) VALUES (?,?,?,?,?)');
  const upId = insertLaw.run('up-858', 'رأی وحدت رویه شماره ۸۵۸', 'supreme_court_unified_precedent', 'verified', 'م', 'https://e.test', '۸۵۸', '۱۴۰۳/۰۸/۱۵', 'هیأت عمومی دیوان عالی کشور', 'توقیف مال', 'https://e.test/858').lastInsertRowid;
  insertArt.run(upId, 'متن کامل', '', 'متن کامل رأی وحدت رویه درباره توقیف مال و اجرای احکام', 'verified');
  const aoId = insertLaw.run('ao-32', 'نظریه مشورتی شماره ۷/۱۴۰۳/۳۲', 'judicial_advisory_opinion', 'verified', 'م', 'https://e.test', '۷/۱۴۰۳/۳۲', '۱۴۰۳/۰۳/۰۶', 'اداره کل حقوقی قوه قضاییه', 'موضوع نظریه', 'https://e.test/ao32').lastInsertRowid;
  insertArt.run(aoId, 'متن کامل', '', 'متن کامل نظریه مشورتی اداره کل حقوقی', 'verified');

  const counter = { n: 0 };
  const counterDb = d1Like(db, counter);

  // ۲۰ پرسش استاندارد: فقط A04 باید دستوری بزند؛ ۱۹ پرسش دیگر ۰ دستور.
  const before = counter.n;
  const perQuestion = [];
  for (const q of [...ASSISTANT_QUESTIONS, ...EKHTEBAR_QUESTIONS]) {
    const start = counter.n;
    await findVerifiedJudicialAuthorities(counterDb, q.question, VERSION);
    perQuestion.push([q.id, counter.n - start]);
  }
  assert.deepEqual(perQuestion.filter(([, n]) => n > 0), [['A04', 1]]);
  assert.equal(counter.n - before, 1, 'از ۲۰ پرسش استاندارد فقط یکی به D1 رفت');

  // بازیابی با شماره رأی و با نام مرجع روی بانک واقعی
  const byNumber = await findVerifiedJudicialAuthorities(counterDb, 'رأی وحدت رویه شماره ۸۵۸ درباره توقیف مال', VERSION);
  assert.equal(byNumber.length, 1);
  assert.equal(byNumber[0].documentNumber, '۸۵۸');
  const byOpinion = await findVerifiedJudicialAuthorities(counterDb, 'نظریه مشورتی شماره ۷/۱۴۰۳/۳۲', VERSION);
  assert.equal(byOpinion.length, 1);
  assert.equal(byOpinion[0].documentNumber, '۷/۱۴۰۳/۳۲');
  const topical = await findVerifiedJudicialAuthorities(counterDb, 'رأی وحدت رویه درباره توقیف مال', VERSION);
  assert.equal(topical.length, 1);

  // پرسش بدون نشانه روی بانک واقعی: ۰ دستور → ۰ ردیف خوانده‌شده.
  const start = counter.n;
  assert.deepEqual(await findVerifiedJudicialAuthorities(counterDb, 'مهریه در قانون مدنی چه وضعیتی دارد؟', VERSION), []);
  assert.equal(counter.n - start, 0);
});
