// ثبت مصرف هوش مصنوعی به تفکیک بخش سایت؛ هر بخش یک ردیف در assistant_usage_events می‌سازد.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/src/index.js';
import { recordMemberAiUsage } from '../worker/src/diagnostics.js';
import batch01 from '../worker/src/moot/bank/batch-01.js';

const KEY = '<redacted>';
const BASE = 'https://mokhtari.ir';
const SAMPLE_CASE = batch01[0];
const SAMPLE_ROW = { slug: SAMPLE_CASE.id, title: SAMPLE_CASE.title, summary: SAMPLE_CASE.subject.padEnd(12, '.').slice(0, 300), payload_json: JSON.stringify(SAMPLE_CASE) };

function withFetch(impl, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => impl(String(url), init);
  return fn().finally(() => { globalThis.fetch = original; });
}
function jsonRes(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
function req(path, { method = 'POST', body, cookie = null, type = 'application/json' } = {}) {
  const headers = {};
  if (type) headers['content-type'] = type;
  if (cookie) headers.cookie = `wefagh_session=${cookie}`;
  return new Request(BASE + path, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
}

// D1 ساختگی که فقط INSERTهای مصرف را ضبط می‌کند؛ بقیهٔ خواندن‌ها مثل آزمون‌های دستیار است.
function recordingDb({ caseRow = null, roles = ['user'] } = {}) {
  const inserts = [];
  return {
    inserts,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => {
              if (sql.includes('FROM sessions')) return { id: 7, email: 'u@example.com', display_name: 'کاربر' };
              if (sql.includes('FROM admin_content')) return caseRow;
              return null;
            },
            all: async () => {
              if (sql.includes('FROM user_roles')) return { results: roles.map((role) => ({ role })) };
              return { results: [] };
            },
            run: async () => {
              if (sql.includes('assistant_usage_events')) inserts.push({ sql, args });
              return { success: true, meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
}

function geminiText(text) {
  return jsonRes(200, { candidates: [{ content: { parts: [{ text }] } }] });
}

// --- آزمون واحد ثبت‌کننده با SQLite واقعی ---

function realDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, display_name TEXT)');
  db.exec("INSERT INTO users (id, email, display_name) VALUES (7, 'u@example.com', 'کاربر')");
  db.exec(readFileSync(new URL('../worker/migrations/0048_assistant_member_usage.sql', import.meta.url), 'utf8'));
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind(...args) {
          return {
            first: async () => stmt.get(...args) ?? null,
            all: async () => ({ results: stmt.all(...args) }),
            run: async () => ({ success: true, meta: { changes: stmt.run(...args).changes } }),
          };
        },
      };
    },
    rows: () => db.prepare('SELECT user_id AS userId, feature, mode, provider, result FROM assistant_usage_events').all(),
  };
}

test('ثبت مصرف: بخش، نوع استفاده و نتیجهٔ موفق/ناموفق ذخیره می‌شود', async () => {
  const env = { DB: realDb() };
  await recordMemberAiUsage(env, 7, { feature: 'ekhtebar', mode: 'حقوق مدنی', provider: 'gemini', result: 'success', durationMs: 1234 });
  await recordMemberAiUsage(env, 7, { feature: 'moot', mode: 'turn', provider: 'groq', result: 'error', durationMs: 50 });
  const rows = env.DB.rows();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].feature, 'ekhtebar');
  assert.equal(rows[0].mode, 'حقوق مدنی');
  assert.equal(rows[0].provider, 'gemini');
  assert.equal(rows[0].result, 'success');
  assert.equal(rows[1].feature, 'moot');
  assert.equal(rows[1].result, 'error');
});

test('ثبت مصرف: بدون شناسهٔ عضو هیچ ردیفی ساخته نمی‌شود و نتیجهٔ ناشناخته به موفق تبدیل نمی‌شود', async () => {
  const env = { DB: realDb() };
  await recordMemberAiUsage(env, null, { feature: 'ekhtebar', mode: 'x', result: 'success' });
  await recordMemberAiUsage(env, undefined, { feature: 'ekhtebar', mode: 'x', result: 'success' });
  assert.equal(env.DB.rows().length, 0);
});

// --- آزمون سرتاسری مسیرها ---

test('سؤال اختبار: پاسخ موفق با بخش ekhtebar و درس ثبت می‌شود', async () => {
  await withFetch(async () => geminiText('پاسخ آموزشی تشریحی.'), async () => {
    const db = recordingDb();
    const env = { DB: db, GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
    const res = await worker.fetch(req('/api/ai/ekhtebar/answer', {
      body: { title: 'بیع آپارتمان', question: 'اگر مبیع مستحق‌للغیر درآمد چه حکمی دارد؟', category: 'حقوق مدنی', source: 'اختبار ۱۴۰۴' }, cookie: 'tok',
    }), env);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true);
    assert.equal(db.inserts.length, 1);
    const [userId, feature, mode, provider, result] = db.inserts[0].args;
    assert.equal(userId, 7);
    assert.equal(feature, 'ekhtebar');
    assert.equal(mode, 'حقوق مدنی');
    assert.equal(provider, 'gemini');
    assert.equal(result, 'success');
  });
});

test('سؤال اختبار: خطای مدل هم با نتیجهٔ ناموفق ثبت می‌شود', async () => {
  await withFetch(async () => jsonRes(503, { error: { status: 'UNAVAILABLE' } }), async () => {
    const db = recordingDb();
    const env = { DB: db, GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
    const res = await worker.fetch(req('/api/ai/ekhtebar/answer', {
      body: { title: 'بیع آپارتمان', question: 'اگر مبیع مستحق‌للغیر درآمد چه حکمی دارد؟', category: 'حقوق مدنی', source: 'اختبار ۱۴۰۴' }, cookie: 'tok',
    }), env);
    assert.equal(res.status, 503);
    assert.equal(db.inserts.length, 1);
    assert.equal(db.inserts[0].args[1], 'ekhtebar');
    assert.equal(db.inserts[0].args[4], 'error');
  });
});

test('موت‌کورت: نوبت رسیدگی با بخش moot ثبت می‌شود', async () => {
  await withFetch(async () => geminiText('گفتهٔ قاضی: ادامه دهید.'), async () => {
    const db = recordingDb({ caseRow: SAMPLE_ROW });
    const env = { DB: db, GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
    const res = await worker.fetch(req('/api/ai/moot/turn', {
      body: { caseId: SAMPLE_CASE.id, role: 'judge', history: [] }, cookie: 'tok',
    }), env);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true);
    assert.equal(db.inserts.length, 1);
    assert.equal(db.inserts[0].args[1], 'moot');
    assert.equal(db.inserts[0].args[2], 'turn');
    assert.equal(db.inserts[0].args[4], 'success');
  });
});

test('تایپ صوتی: رونویسی موفق با بخش transcribe ثبت می‌شود', async () => {
  await withFetch(async () => jsonRes(200, { output_text: 'hello world' }), async () => {
    const db = recordingDb();
    const env = { DB: db, GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
    const res = await worker.fetch(req('/api/ai/transcribe', {
      body: { mimeType: 'audio/mp4', data: 'AAAA', language: 'en' }, cookie: 'tok',
    }), env);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).text, 'hello world');
    assert.equal(db.inserts.length, 1);
    assert.equal(db.inserts[0].args[1], 'transcribe');
    assert.equal(db.inserts[0].args[2], 'stt');
    assert.equal(db.inserts[0].args[4], 'success');
  });
});

test('تبدیل متن به گفتار: گفتار موفق با بخش speech ثبت می‌شود', async () => {
  const pcm = Buffer.from([1, 2, 3, 4, 5, 6]).toString('base64');
  await withFetch(async () => jsonRes(200, { steps: [{ type: 'model_output', content: [{ type: 'audio', data: pcm }] }] }), async () => {
    const db = recordingDb();
    const env = { DB: db, GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
    const res = await worker.fetch(req('/api/ai/speech', {
      body: { text: 'سلام', voice: 'Kore' }, cookie: 'tok',
    }), env);
    assert.equal(res.status, 200);
    assert.equal(db.inserts.length, 1);
    assert.equal(db.inserts[0].args[1], 'speech');
    assert.equal(db.inserts[0].args[2], 'tts');
    assert.equal(db.inserts[0].args[4], 'success');
  });
});

test('دستیار وکیل: پاسخ موفق همچنان با بخش assistant ثبت می‌شود', async () => {
  const modelJson = { status: 'ready', questions: [], text: 'نتیجه تحقیق: مبنای قانونی روشن است.', notes: [] };
  await withFetch(async () => geminiText(JSON.stringify(modelJson)), async () => {
    const db = recordingDb();
    const env = { DB: db, GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
    const res = await worker.fetch(req('/api/ai/assistant', {
      body: { mode: 'consult', docType: 'other', message: 'مهلت تجدیدنظرخواهی چقدر است؟', history: [] }, cookie: 'tok',
    }), env);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true);
    assert.equal(db.inserts.length, 1);
    assert.equal(db.inserts[0].args[1], 'assistant');
    assert.equal(db.inserts[0].args[2], 'consult');
    assert.equal(db.inserts[0].args[4], 'success');
  });
});

test('آزمون مدیر: آزمون بانک قوانین با بخش admin_test ثبت می‌شود', async () => {
  const modelJson = { status: 'ready', questions: [], text: 'پاسخ آزمون: مهلت بیست روز است.', notes: [] };
  await withFetch(async () => geminiText(JSON.stringify(modelJson)), async () => {
    const db = recordingDb({ roles: ['super_admin'] });
    const env = { DB: db, GEMINI_API_KEY: KEY, GEMINI_FREE_TIER_CONFIRMED: 'true' };
    const res = await worker.fetch(req('/api/admin/ai/legal-bank-test', { body: {}, cookie: 'tok' }), env);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true);
    assert.equal(db.inserts.length, 1);
    assert.equal(db.inserts[0].args[1], 'admin_test');
    assert.equal(db.inserts[0].args[2], 'legal_bank_test');
    assert.equal(db.inserts[0].args[4], 'success');
  });
});
