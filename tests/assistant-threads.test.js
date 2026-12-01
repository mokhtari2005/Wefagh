// تست یکپارچه: تاریخچهٔ گفت‌وگوی دستیار در D1 (SQLite واقعی). جداسازی کاربران و اعتبارسنجی ورودی.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import worker from '../worker/src/index.js';
import { hashToken } from '../worker/src/auth/token.js';

let DatabaseSync;
let sqliteAvailable = true;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  sqliteAvailable = false;
}
const skip = !sqliteAvailable && 'node:sqlite در دسترس نیست';

const here = dirname(fileURLToPath(import.meta.url));
const migration = (f) => readFileSync(join(here, '..', 'worker', 'migrations', f), 'utf8');

function d1Like(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql.replace(/\?\d+/g, '?'));
      return {
        bind(...args) {
          return {
            first: async () => stmt.get(...args) ?? null,
            all: async () => ({ success: true, results: stmt.all(...args) }),
            run: async () => {
              if (/RETURNING/i.test(sql)) return { success: true, results: stmt.all(...args) };
              stmt.run(...args);
              return { success: true, results: [] };
            },
          };
        },
      };
    },
  };
}

async function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(migration('0001_init.sql'));
  db.exec(migration('0002_auth.sql'));
  db.exec(migration('0010_assistant_threads.sql'));
  db.exec(migration('0038_assistant_message_metadata.sql'));
  const env = { DB: d1Like(db) };
  const cookies = {};
  for (const name of ['الف', 'ب']) {
    const display = name === 'الف' ? 'کاربر الف' : 'کاربر ب ب';
    const u = db
      .prepare("INSERT INTO users (email, password_hash, display_name, email_verified_at) VALUES (?1, 'h', ?2, '2026-01-01T00:00:00Z') RETURNING id")
      .get(`${name}@example.com`, display);
    const token = `token-${name === 'الف' ? 'a' : 'b'}-${'x'.repeat(24)}`;
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(await hashToken(token), u.id, '2099-01-01T00:00:00.000Z');
    cookies[name] = `wefagh_session=${token}`;
  }
  return { db, env, cookies };
}

function req(path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  return new Request(`https://mokhtari.ir${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
}

test('بدون ورود به تاریخچه دستیار دسترسی نیست', { skip }, async () => {
  const { env } = await setup();
  assert.equal((await worker.fetch(req('/api/ai/threads'), env)).status, 401);
});

test('فرادادهٔ پیام کاربر: فقط شناسهٔ پرسش تعاملی ذخیره و برگردانده می‌شود', { skip }, async () => {
  const { env, cookies } = await setup();
  const created = await (await worker.fetch(req('/api/ai/threads', { method: 'POST', body: { title: 'پرسش تعاملی' }, cookie: cookies['الف'] }), env)).json();
  const id = created.thread.id;

  // زوج پرسش/پاسخ استپر: پرسش دستیار، بعد پاسخ کاربر همراه شناسهٔ پرسش.
  const q = await worker.fetch(req(`/api/ai/threads/${id}/messages`, {
    method: 'POST',
    body: { role: 'ai', content: 'قرارداد شما کتبی است؟', metadata: { mode: 'consult', status: 'need_info', questionOptions: [{ question: 'قرارداد شما کتبی است؟', options: ['بله', 'خیر'], allowOther: true }] } },
    cookie: cookies['الف'],
  }), env);
  assert.equal(q.status, 201);
  const a = await worker.fetch(req(`/api/ai/threads/${id}/messages`, {
    method: 'POST',
    body: { role: 'user', content: 'بله', metadata: { followupQuestion: 'قرارداد شما کتبی است؟', followupQuestionKey: 'قراردادشماکتبیاست', injectedField: 'نباید ذخیره شود' } },
    cookie: cookies['الف'],
  }), env);
  assert.equal(a.status, 201);

  const msgs = await (await worker.fetch(req(`/api/ai/threads/${id}/messages`, { cookie: cookies['الف'] }), env)).json();
  assert.equal(msgs.messages.length, 2);
  assert.equal(msgs.messages[1].metadata.followupQuestion, 'قرارداد شما کتبی است؟');
  assert.equal(msgs.messages[1].metadata.followupQuestionKey, 'قراردادشماکتبیاست');
  assert.equal('injectedField' in msgs.messages[1].metadata, false);
  // هیچ فرادادهٔ دستیار (mode/status) روی پیام کاربر نمی‌نشیند.
  assert.equal('mode' in msgs.messages[1].metadata, false);
  assert.equal('status' in msgs.messages[1].metadata, false);
});

test('ساخت گفت‌وگو، افزودن پیام و بازیابی ترتیب‌دار', { skip }, async () => {
  const { env, cookies } = await setup();
  const created = await (await worker.fetch(req('/api/ai/threads', { method: 'POST', body: { title: '  پروندهٔ  اجاره  ' }, cookie: cookies['الف'] }), env)).json();
  assert.equal(created.ok, true);
  assert.equal(created.thread.title, 'پروندهٔ اجاره');
  const id = created.thread.id;

  for (const [role, content] of [['user', 'سلام'], ['ai', 'پاسخ'], ['user', 'ادامه']]) {
    const metadata = role === 'ai' ? {
      mode: 'consult',
      status: 'need_info',
      questionOptions: [{ question: 'سمت شما چیست؟', options: ['خواهان', 'خوانده'], allowOther: true }],
      knownFields: { partyOneName: 'نام نمونه', injectedField: 'نباید ذخیره شود' },
      sources: [{ type: 'قانون', title: 'قانون مدنی ـ ماده ۱۰', url: 'https://qavanin.ir/law', domain: 'qavanin.ir', status: 'تأییدشده' }, { type: 'نتیجه جست‌وجو', title: 'پیوند نامعتبر', url: 'javascript:alert(1)' }],
      privateField: 'نباید ذخیره شود',
    } : undefined;
    const r = await worker.fetch(req(`/api/ai/threads/${id}/messages`, { method: 'POST', body: { role, content, metadata }, cookie: cookies['الف'] }), env);
    assert.equal(r.status, 201);
  }
  const msgs = await (await worker.fetch(req(`/api/ai/threads/${id}/messages`, { cookie: cookies['الف'] }), env)).json();
  assert.deepEqual(msgs.messages.map((m) => [m.role, m.content]), [['user', 'سلام'], ['ai', 'پاسخ'], ['user', 'ادامه']]);
  assert.equal(msgs.messages[1].metadata.mode, 'consult');
  assert.equal(msgs.messages[1].metadata.status, 'need_info');
  assert.deepEqual(msgs.messages[1].metadata.questionOptions[0].options, ['خواهان', 'خوانده']);
  assert.deepEqual(msgs.messages[1].metadata.knownFields, { partyOneName: 'نام نمونه' });
  assert.equal(msgs.messages[1].metadata.sources[0].url, 'https://qavanin.ir/law');
  assert.equal(msgs.messages[1].metadata.sources[1].url, '');
  assert.equal('privateField' in msgs.messages[1].metadata, false);

  const longPersianReply = 'متن حقوقی طولانی '.repeat(700);
  const longReply = await worker.fetch(req(`/api/ai/threads/${id}/messages`, {
    method: 'POST',
    body: { role: 'ai', content: longPersianReply, metadata: { mode: 'consult', status: 'ready' } },
    cookie: cookies['الف'],
  }), env);
  assert.equal(longReply.status, 201, 'پاسخ فارسی بزرگ‌تر از سقف عمومی JSON باید در تاریخچه ذخیره شود');

  const list = await (await worker.fetch(req('/api/ai/threads', { cookie: cookies['الف'] }), env)).json();
  assert.equal(list.threads.length, 1);
});

test('گفت‌وگوی کاربر دیگر دیده یا تغییر داده نمی‌شود', { skip }, async () => {
  const { env, cookies } = await setup();
  const created = await (await worker.fetch(req('/api/ai/threads', { method: 'POST', body: {}, cookie: cookies['الف'] }), env)).json();
  const id = created.thread.id;
  assert.equal((await worker.fetch(req(`/api/ai/threads/${id}`, { cookie: cookies['ب'] }), env)).status, 404);
  assert.equal((await worker.fetch(req(`/api/ai/threads/${id}/messages`, { method: 'POST', body: { role: 'user', content: 'x' }, cookie: cookies['ب'] }), env)).status, 404);
  assert.equal((await worker.fetch(req(`/api/ai/threads/${id}`, { method: 'DELETE', cookie: cookies['ب'] }), env)).status, 404);
  const list = await (await worker.fetch(req('/api/ai/threads', { cookie: cookies['ب'] }), env)).json();
  assert.equal(list.threads.length, 0);
});

test('ورودی نامعتبر و شناسهٔ غیرعددی رد می‌شوند', { skip }, async () => {
  const { env, cookies } = await setup();
  const created = await (await worker.fetch(req('/api/ai/threads', { method: 'POST', body: {}, cookie: cookies['الف'] }), env)).json();
  const id = created.thread.id;
  const badRole = await worker.fetch(req(`/api/ai/threads/${id}/messages`, { method: 'POST', body: { role: 'admin', content: 'x' }, cookie: cookies['الف'] }), env);
  assert.equal(badRole.status, 422);
  const empty = await worker.fetch(req(`/api/ai/threads/${id}/messages`, { method: 'POST', body: { role: 'user', content: '   ' }, cookie: cookies['الف'] }), env);
  assert.equal(empty.status, 422);
  const badId = await worker.fetch(req('/api/ai/threads/1%20OR%201/messages', { cookie: cookies['الف'] }), env);
  assert.ok([404, 422].includes(badId.status));
});

test('حذف گفت‌وگو، پیام‌های آن را هم پاک می‌کند', { skip }, async () => {
  const { db, env, cookies } = await setup();
  const created = await (await worker.fetch(req('/api/ai/threads', { method: 'POST', body: {}, cookie: cookies['الف'] }), env)).json();
  const id = created.thread.id;
  await worker.fetch(req(`/api/ai/threads/${id}/messages`, { method: 'POST', body: { role: 'user', content: 'سلام' }, cookie: cookies['الف'] }), env);
  assert.equal((await worker.fetch(req(`/api/ai/threads/${id}`, { method: 'DELETE', cookie: cookies['الف'] }), env)).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM assistant_messages').get().n, 0);
  assert.equal((await worker.fetch(req(`/api/ai/threads/${id}`, { cookie: cookies['الف'] }), env)).status, 404);
});

test('تغییر نام گفت‌وگو: مالک می‌تواند، کاربر دیگر نه، عنوان خالی رد می‌شود', { skip }, async () => {
  const { env, cookies } = await setup();
  const created = await (await worker.fetch(req('/api/ai/threads', { method: 'POST', body: { title: 'نام قدیمی' }, cookie: cookies['الف'] }), env)).json();
  const id = created.thread.id;
  const renamed = await (await worker.fetch(req(`/api/ai/threads/${id}`, { method: 'PATCH', body: { title: '  نام تازه  ' }, cookie: cookies['الف'] }), env)).json();
  assert.equal(renamed.ok, true);
  assert.equal(renamed.thread.title, 'نام تازه');
  assert.equal((await worker.fetch(req(`/api/ai/threads/${id}`, { method: 'PATCH', body: { title: 'دست‌کاری' }, cookie: cookies['ب'] }), env)).status, 404);
  assert.equal((await worker.fetch(req(`/api/ai/threads/${id}`, { method: 'PATCH', body: { title: '   ' }, cookie: cookies['الف'] }), env)).status, 422);
  const list = await (await worker.fetch(req('/api/ai/threads', { cookie: cookies['الف'] }), env)).json();
  assert.equal(list.threads[0].title, 'نام تازه');
});
