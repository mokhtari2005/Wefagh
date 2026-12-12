// تست یکپارچه: مسیرهای احراز هویت روی SQLite واقعی (node:sqlite) و ایمیل ساختگی.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import worker from '../worker/src/index.js';
import { hashPassword } from '../worker/src/auth/password.js';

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

// آداپتور D1 روی node:sqlite: واسط first / all / run مانند D1.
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

function setup({ adminEmail } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(migration('0001_init.sql'));
  db.exec(migration('0002_auth.sql'));
  db.exec(migration('0008_registration_profile.sql'));
  db.exec(migration('0014_member_identity.sql'));
  db.exec(migration('0019_mla_membership_sequence.sql'));
  db.exec(migration('0024_membership_approval.sql'));
  db.exec(migration('0025_registration_contact_details.sql'));
  const sent = [];
  const env = {
    DB: d1Like(db),
    PUBLIC_BASE_URL: 'https://mokhtari.ir',
    ADMIN_EMAIL: adminEmail,
    mailer: async (msg) => {
      sent.push(msg);
    },
  };
  return { db, env, sent };
}

async function call(env, path, { method = 'POST', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const req = new Request(`https://mokhtari.ir${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return worker.fetch(req, env);
}

const validProfile = {
  phone: '۰۹۱۲۳۴۵۶۷۸۹',
  province: 'تهران',
  city: 'تهران',
  professionalStatus: 'trainee',
  barAssociation: 'کانون وکلای دادگستری تهران',
  licenseNumber: '',
  licenseYear: '',
  experienceBand: 'under_2',
  practiceAreas: ['civil', 'contracts'],
  learningGoal: 'licence_exam',
  skillAreas: ['pleadings'],
  skillLevel: 'beginner',
  learningFormat: 'case_based',
  notes: '',
};
const validUser = {
  email: 'Shahram@Example.com',
  password: 'رمز-امن-۱۴۰۵',
  displayName: 'شهرام مختاری',
  professionalTitle: 'وکیل دادگستری',
  position: 'عضو',
  profile: validProfile,
};

async function approveMembership(env) {
  const user = await env.DB.prepare('SELECT id FROM users WHERE email=?1').bind('shahram@example.com').first();
  assert.ok(user?.id, 'test user must exist before membership approval');
  await env.DB.prepare("UPDATE users SET membership_status='approved' WHERE id=?1").bind(user.id).run();
  const status = await env.DB.prepare('SELECT membership_status FROM users WHERE id=?1').bind(user.id).first();
  assert.equal(status?.membership_status, 'approved');
}

function tokenFromMail(sent) {
  // ثبت‌نام مدیر ممکن است پس از ایمیل تأیید، اعلان جداگانهٔ مدیر را هم ارسال کند.
  // توکن را از پیام حاوی پیوند تأیید پیدا می‌کنیم، نه الزاماً آخرین ایمیل ارسال‌شده.
  for (const message of [...sent].reverse()) {
    const match = typeof message?.text === 'string' ? message.text.match(/token=([A-Za-z0-9_-]+)/) : null;
    if (match?.[1]) return match[1];
  }
  return undefined;
}

function sessionCookieFrom(res) {
  const sc = res.headers.get('set-cookie') || '';
  const m = sc.match(/wefagh_session=([^;]+)/);
  return m ? `wefagh_session=${m[1]}` : null;
}

test('ثبت‌نام: ایمیل با حروف کوچک ذخیره، رمز هش، و ایمیل تأیید ارسال می‌شود', { skip }, async () => {
  const { db, env, sent } = setup();
  const res = await call(env, '/api/auth/register', { body: validUser });
  assert.equal(res.status, 202);
  const row = db.prepare('SELECT email, password_hash, email_verified_at, professional_title, position, membership_no FROM users').get();
  assert.equal(row.email, 'shahram@example.com');
  assert.ok(row.password_hash.startsWith('pbkdf2$'));
  assert.ok(!row.password_hash.includes(validUser.password));
  assert.equal(row.email_verified_at, null);
  assert.equal(row.professional_title, 'وکیل دادگستری');
  assert.equal(row.position, 'عضو');
  assert.equal(row.membership_no, 'MLA-2000');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'shahram@example.com');
  assert.ok(tokenFromMail(sent));
});

test('ثبت‌نام با ایمیل تکراری همان پاسخ عمومی را می‌دهد و کاربر جدید نمی‌سازد', { skip }, async () => {
  const { db, env, sent } = setup();
  const first = await call(env, '/api/auth/register', { body: validUser });
  const second = await call(env, '/api/auth/register', { body: validUser });
  assert.equal(second.status, first.status);
  assert.equal((await second.json()).message, (await first.json()).message);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  assert.equal(sent.length, 1, 'ایمیل دوم نباید ارسال شود');
});

test('متقاضی ردشده می‌تواند با همان ایمیل درخواست تازه ثبت کند', { skip }, async () => {
  const { db, env, sent } = setup();
  const firstBody = { ...validUser, gender: 'male', professionalTitle: 'academy_member', position: 'lawyer', phone: '09123456789' };
  await call(env, '/api/auth/register', { body: firstBody });
  const firstToken = tokenFromMail(sent);
  const original = db.prepare('SELECT id, membership_no FROM users WHERE email=?').get('shahram@example.com');
  db.prepare("UPDATE users SET membership_status='rejected' WHERE id=?").run(original.id);

  const secondBody = { ...firstBody, displayName: 'شهرام مختاری جدید', gender: 'male' };
  const retry = await call(env, '/api/auth/register', { body: secondBody });
  assert.equal(retry.status, 202);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  const updated = db.prepare('SELECT id, display_name, membership_status, email_verified_at, membership_no FROM users').get();
  assert.equal(updated.id, original.id);
  assert.equal(updated.display_name, secondBody.displayName);
  assert.equal(updated.membership_status, 'pending');
  assert.equal(updated.email_verified_at, null);
  assert.equal(updated.membership_no, original.membership_no);
  assert.equal(sent.length, 2);
  const secondToken = tokenFromMail(sent);
  assert.notEqual(secondToken, firstToken);
  assert.equal((await call(env, '/api/auth/verify-email', { body: { token: firstToken } })).status, 400);
  assert.equal((await call(env, '/api/auth/verify-email', { body: { token: secondToken } })).status, 200);
});

test('ثبت‌نام دوباره برای حساب تأییدنشده پس از پایان مهلت، لینک تازه می‌فرستد', { skip }, async () => {
  const { db, env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  const oldToken = tokenFromMail(sent);
  ageTokens(db, 2);
  const retry = await call(env, '/api/auth/register', { body: validUser });
  assert.equal(retry.status, 202);
  assert.equal(sent.length, 2);
  const newToken = tokenFromMail(sent);
  assert.notEqual(newToken, oldToken);
  assert.equal((await call(env, '/api/auth/verify-email', { body: { token: oldToken } })).status, 400);
  assert.equal((await call(env, '/api/auth/verify-email', { body: { token: newToken } })).status, 200);
});

test('ورودی نامعتبر در ثبت‌نام با ۴۲۲ و خطاهای فیلدی رد می‌شود', { skip }, async () => {
  const { db, env } = setup();
  const res = await call(env, '/api/auth/register', { body: { email: 'bad', password: 'short', displayName: 'ا' } });
  assert.equal(res.status, 422);
  const body = await res.json();
  assert.ok(body.errors.email && body.errors.password && body.errors.displayName);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
});

test('ورود قبل از تأیید ایمیل با ۴۰۳ رد می‌شود', { skip }, async () => {
  const { env } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  const res = await call(env, '/api/auth/login', { body: { email: validUser.email, password: validUser.password } });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, 'EMAIL_NOT_VERIFIED');
});

test('تأیید ایمیل با توکن یک‌بارمصرف کار می‌کند؛ استفادهٔ دوباره رد می‌شود', { skip }, async () => {
  const { db, env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  const token = tokenFromMail(sent);
  const ok = await call(env, '/api/auth/verify-email', { body: { token } });
  assert.equal(ok.status, 200);
  assert.ok(db.prepare('SELECT email_verified_at FROM users').get().email_verified_at);
  const again = await call(env, '/api/auth/verify-email', { body: { token } });
  assert.equal(again.status, 400);
  assert.equal((await again.json()).error, 'INVALID_TOKEN');
});

test('توکن تأیید در دیتابیس فقط به‌صورت هش ذخیره می‌شود', { skip }, async () => {
  const { db, env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  const token = tokenFromMail(sent);
  const rows = db.prepare('SELECT token_hash FROM email_tokens').all();
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, token);
  assert.equal(rows[0].token_hash.length, 64);
});

test('ورود موفق: کوکی HttpOnly امن ست می‌شود و نشست فقط هش توکن را دارد', { skip }, async () => {
  const { db, env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  await call(env, '/api/auth/verify-email', { body: { token: tokenFromMail(sent) } });
  await approveMembership(env);
  const res = await call(env, '/api/auth/login', { body: { email: validUser.email, password: validUser.password } });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Lax/);
  const raw = sessionCookieFrom(res).split('=')[1];
  const stored = db.prepare('SELECT token_hash FROM sessions').get().token_hash;
  assert.notEqual(stored, raw);
});

test('رمز اشتباه و ایمیل ناموجود، پاسخ یکسان دارند (عدم افشای وجود حساب)', { skip }, async () => {
  const { env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  await call(env, '/api/auth/verify-email', { body: { token: tokenFromMail(sent) } });
  await approveMembership(env);
  const wrongPass = await call(env, '/api/auth/login', { body: { email: validUser.email, password: 'اشتباه-اشتباه-۱' } });
  const noUser = await call(env, '/api/auth/login', { body: { email: 'nobody@example.com', password: 'اشتباه-اشتباه-۱' } });
  assert.equal(wrongPass.status, 401);
  assert.equal(noUser.status, 401);
  assert.equal((await wrongPass.json()).error, (await noUser.json()).error);
});

test('پس از ۵ تلاش ناموفق حساب قفل می‌شود و ورود درست هم ۴۲۳ می‌دهد', { skip }, async () => {
  const { env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  await call(env, '/api/auth/verify-email', { body: { token: tokenFromMail(sent) } });
  await approveMembership(env);
  for (let i = 0; i < 5; i++) {
    await call(env, '/api/auth/login', { body: { email: validUser.email, password: 'بد-بد-بد-بد-۱' } });
  }
  const locked = await call(env, '/api/auth/login', { body: { email: validUser.email, password: validUser.password } });
  assert.equal(locked.status, 423);
  assert.equal((await locked.json()).error, 'ACCOUNT_LOCKED');
});

test('/api/me بدون کوکی ۴۰۱ و با کوکی معتبر اطلاعات کاربر و نقش‌ها را برمی‌گرداند', { skip }, async () => {
  const { env, sent } = setup({ adminEmail: validUser.email });
  await call(env, '/api/auth/register', { body: validUser });
  const verification = await call(env, '/api/auth/verify-email', { body: { token: tokenFromMail(sent) } });
  assert.equal(verification.status, 200);
  const verifiedUser = await env.DB.prepare('SELECT email_verified_at FROM users WHERE email=?1').bind('shahram@example.com').first();
  assert.ok(verifiedUser?.email_verified_at, 'email verification must be persisted');
  await approveMembership(env);
  const login = await call(env, '/api/auth/login', { body: { email: validUser.email, password: validUser.password } });
  assert.equal(login.status, 200);
  const cookie = sessionCookieFrom(login);
  assert.ok(cookie);

  const anon = await call(env, '/api/me', { method: 'GET' });
  assert.equal(anon.status, 401);

  const me = await call(env, '/api/me', { method: 'GET', cookie });
  assert.equal(me.status, 200);
  const body = await me.json();
  assert.equal(body.user.email, 'shahram@example.com');
  assert.deepEqual(body.user.roles, ['super_admin']);
});

test('ادمین اصلی با ثبت‌نام همان ایمیل نقش super_admin می‌گیرد؛ کاربر عادی نمی‌گیرد', { skip }, async () => {
  const { db, env } = setup({ adminEmail: 'Shahram@Example.com' });
  await call(env, '/api/auth/register', { body: validUser });
  await call(env, '/api/auth/register', { body: { ...validUser, email: 'other@example.com' } });
  const roles = db
    .prepare('SELECT u.email, r.role FROM user_roles r JOIN users u ON u.id = r.user_id')
    .all()
    .map((r) => ({ email: r.email, role: r.role })); // تبدیل به شیء معمولی برای مقایسه
  assert.deepEqual(roles, [{ email: 'shahram@example.com', role: 'super_admin' }]);
});

test('خروج نشست را حذف می‌کند و /api/me بعد از آن ۴۰۱ می‌دهد', { skip }, async () => {
  const { env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  await call(env, '/api/auth/verify-email', { body: { token: tokenFromMail(sent) } });
  await approveMembership(env);
  const login = await call(env, '/api/auth/login', { body: { email: validUser.email, password: validUser.password } });
  const cookie = sessionCookieFrom(login);
  const out = await call(env, '/api/auth/logout', { cookie });
  assert.equal(out.status, 200);
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  const me = await call(env, '/api/me', { method: 'GET', cookie });
  assert.equal(me.status, 401);
});

test('نشست منقضی‌شده قبول نمی‌شود', { skip }, async () => {
  const { db, env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  await call(env, '/api/auth/verify-email', { body: { token: tokenFromMail(sent) } });
  const login = await call(env, '/api/auth/login', { body: { email: validUser.email, password: validUser.password } });
  const cookie = sessionCookieFrom(login);
  db.exec("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'");
  const me = await call(env, '/api/me', { method: 'GET', cookie });
  assert.equal(me.status, 401);
});

test('متد اشتباه روی مسیر احراز هویت با ۴۰۵ رد می‌شود', { skip }, async () => {
  const { env } = setup();
  const res = await call(env, '/api/auth/login', { method: 'GET' });
  assert.equal(res.status, 405);
});

// ---- ارسال ایمیل تأیید: خطای سرویس، ارسال مجدد، انقضا ----

function ageTokens(db, minutes) {
  db.prepare("UPDATE email_tokens SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1)").run(`-${minutes} minutes`);
}

test('خطای سرویس ایمیل ثبت‌نام را خراب نمی‌کند: پاسخ عمومی، کاربر ساخته و لاگ ثبت می‌شود', { skip }, async () => {
  const { db, env } = setup();
  const logs = [];
  const orig = console.error;
  console.error = (line) => logs.push(String(line));
  env.mailer = async () => {
    throw new Error('MAIL_NOT_CONFIGURED');
  };
  try {
    const res = await call(env, '/api/auth/register', { body: validUser });
    assert.equal(res.status, 202);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
    assert.ok(logs.some((l) => l.includes('auth.send_verification') && l.includes('MAIL_NOT_CONFIGURED')));
    assert.ok(!logs.some((l) => /token=/.test(l)), 'لاگ نباید توکن را داشته باشد');
  } finally {
    console.error = orig;
  }
});

test('ارسال مجدد: برای حساب تأییدنشده ایمیل تازه می‌فرستد و لینک قبلی باطل می‌شود', { skip }, async () => {
  const { db, env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  const oldToken = tokenFromMail(sent);
  ageTokens(db, 2);

  const res = await call(env, '/api/auth/resend-verification', { body: { email: 'shahram@example.com' } });
  assert.equal(res.status, 202);
  assert.equal(sent.length, 2);
  const newToken = tokenFromMail(sent);
  assert.notEqual(newToken, oldToken);

  const stale = await call(env, '/api/auth/verify-email', { body: { token: oldToken } });
  assert.equal(stale.status, 400);
  const fresh = await call(env, '/api/auth/verify-email', { body: { token: newToken } });
  assert.equal(fresh.status, 200);
  assert.ok(db.prepare('SELECT email_verified_at FROM users').get().email_verified_at);
});

test('ارسال مجدد در کمتر از یک دقیقه ایمیل تکراری نمی‌فرستد', { skip }, async () => {
  const { env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  const res = await call(env, '/api/auth/resend-verification', { body: { email: validUser.email } });
  assert.equal(res.status, 202);
  assert.equal(sent.length, 1);
});

test('ارسال مجدد برای ایمیل ناموجود یا حساب تأییدشده ایمیلی نمی‌فرستد و پاسخ یکسان است', { skip }, async () => {
  const { db, env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  const token = tokenFromMail(sent);
  await call(env, '/api/auth/verify-email', { body: { token } });
  const afterVerify = sent.length;

  const verified = await call(env, '/api/auth/resend-verification', { body: { email: validUser.email } });
  const unknown = await call(env, '/api/auth/resend-verification', { body: { email: 'nobody@example.com' } });
  assert.equal(verified.status, 202);
  assert.equal(unknown.status, 202);
  assert.equal((await verified.json()).message, (await unknown.json()).message);
  assert.equal(sent.length, afterVerify);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
});

test('ارسال مجدد با ایمیل نامعتبر ۴۲۲ می‌دهد', { skip }, async () => {
  const { env } = setup();
  const res = await call(env, '/api/auth/resend-verification', { body: { email: 'not-an-email' } });
  assert.equal(res.status, 422);
});

test('توکن تأیید منقضی‌شده رد می‌شود', { skip }, async () => {
  const { db, env, sent } = setup();
  await call(env, '/api/auth/register', { body: validUser });
  const token = tokenFromMail(sent);
  db.prepare("UPDATE email_tokens SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minutes')").run();
  const res = await call(env, '/api/auth/verify-email', { body: { token } });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'INVALID_TOKEN');
});

test('ارسال مجدد پس از خطای سرویس، حساب گیرکرده را آزاد می‌کند', { skip }, async () => {
  const { db, env, sent } = setup();
  const failing = env.mailer;
  env.mailer = async () => {
    throw new Error('GMAIL_SEND_FAILED');
  };
  const orig = console.error;
  console.error = () => {};
  try {
    await call(env, '/api/auth/register', { body: validUser });
  } finally {
    console.error = orig;
  }
  env.mailer = failing;
  ageTokens(db, 2);
  await call(env, '/api/auth/resend-verification', { body: { email: validUser.email } });
  assert.equal(sent.length, 1);
  const token = tokenFromMail(sent);
  const ok = await call(env, '/api/auth/verify-email', { body: { token } });
  assert.equal(ok.status, 200);
});

test('ثبت‌نام: مدیر فقط پس از تأیید ایمیل خبر می‌شود و کاربر منتظر تأیید مدیر می‌ماند', { skip }, async () => {
  const { env, sent } = setup({ adminEmail: 'admin@example.com' });
  const reg = await call(env, '/api/auth/register', { body: validUser });
  assert.equal(reg.status, 202);
  // پیش از تأیید ایمیل فقط ایمیل تأیید برای کاربر رفته و مدیر خبر نشده است.
  assert.equal(sent.filter((m) => m.to === 'admin@example.com').length, 0);
  const token = tokenFromMail(sent);

  const verified = await call(env, '/api/auth/verify-email', { body: { token } });
  assert.equal(verified.status, 200);
  const data = await verified.json();
  assert.equal(data.pendingApproval, true);
  const adminMails = sent.filter((m) => m.to === 'admin@example.com');
  assert.equal(adminMails.length, 1);
  assert.match(adminMails[0].text, /درخواست عضویت جدید/);
  assert.ok(adminMails[0].text.toLowerCase().includes(validUser.email.toLowerCase()));

  // ورود با رمز درست، پیام انتظار تأیید مدیر می‌دهد نه «رمز نادرست».
  const login = await call(env, '/api/auth/login', { body: { email: validUser.email, password: validUser.password } });
  assert.equal(login.status, 403);
  assert.equal((await login.json()).error, 'MEMBERSHIP_PENDING');
  // رمز اشتباه همچنان پیام عمومی می‌گیرد.
  const wrong = await call(env, '/api/auth/login', { body: { email: validUser.email, password: 'wrong-password-123' } });
  assert.equal(wrong.status, 401);
  assert.equal((await wrong.json()).error, 'INVALID_CREDENTIALS');
});

test('پس از تأیید ایمیل، کاربر هم ایمیل انتظار تأیید می‌گیرد و بدون ADMIN_EMAIL مدیر نقش‌دار خبر می‌شود', { skip }, async () => {
  const { db, env, sent } = setup();
  const admin = db.prepare("INSERT INTO users (email, password_hash, display_name, membership_status, email_verified_at) VALUES ('boss@example.com', 'x', 'مدیر', 'approved', '2026-01-01T00:00:00.000Z') RETURNING id").get();
  db.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, 'super_admin')").run(admin.id);

  await call(env, '/api/auth/register', { body: validUser });
  const token = tokenFromMail(sent);
  const res = await call(env, '/api/auth/verify-email', { body: { token } });
  assert.equal((await res.json()).pendingApproval, true);

  const toAdmin = sent.filter((m) => m.to === 'boss@example.com');
  assert.equal(toAdmin.length, 1);
  const toUser = sent.filter((m) => m.to === validUser.email.toLowerCase() && /منتظر تأیید مدیر/.test(m.text));
  assert.equal(toUser.length, 1);
});


test('مدیر می‌تواند وضعیت ورود عضو را ببیند، قفل را بردارد و پیوندهای امن بازیابی را ارسال کند', { skip }, async () => {
  const { db, env, sent } = setup({ adminEmail: validUser.email });
  await call(env, '/api/auth/register', { body: validUser });
  await call(env, '/api/auth/verify-email', { body: { token: tokenFromMail(sent) } });
  await approveMembership(env);
  const adminLogin = await call(env, '/api/auth/login', { body: { email: validUser.email, password: validUser.password } });
  const adminCookie = sessionCookieFrom(adminLogin);
  assert.ok(adminCookie);

  const memberHash = await hashPassword('رمز-عضو-آزمایشی-۱۴۰۵');
  const lockedUntil = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const member = db.prepare(`INSERT INTO users
    (email,password_hash,display_name,status,membership_status,failed_logins,locked_until)
    VALUES (?,?,?,?,?,?,?) RETURNING id`)
    .get('parisa@example.com', memberHash, 'پریسا پورزال', 'active', 'pending', 5, lockedUntil);

  const diagnostic = await call(env, '/api/admin/members/access-status?userId=' + member.id, { method: 'GET', cookie: adminCookie });
  assert.equal(diagnostic.status, 200);
  const diagnosticBody = await diagnostic.json();
  assert.equal(diagnosticBody.user.failedLogins, 5);
  assert.equal(diagnosticBody.user.membershipStatus, 'pending');
  assert.ok(diagnosticBody.user.lockedUntil);

  const unlock = await call(env, '/api/admin/members/access-repair', {
    body: { userId: member.id, action: 'unlock' }, cookie: adminCookie,
  });
  assert.equal(unlock.status, 200);
  const unlocked = db.prepare('SELECT failed_logins,locked_until FROM users WHERE id=?').get(member.id);
  assert.equal(unlocked.failed_logins, 0);
  assert.equal(unlocked.locked_until, null);

  const resend = await call(env, '/api/admin/members/access-repair', {
    body: { userId: member.id, action: 'resend_verification' }, cookie: adminCookie,
  });
  assert.equal(resend.status, 200);
  assert.ok(sent.some(message => message.to === 'parisa@example.com' && /token=/.test(message.text)));

  db.prepare("UPDATE users SET email_verified_at=?,membership_status='approved' WHERE id=?")
    .run(new Date().toISOString(), member.id);
  const reset = await call(env, '/api/admin/members/access-repair', {
    body: { userId: member.id, action: 'send_password_reset' }, cookie: adminCookie,
  });
  assert.equal(reset.status, 200);
  assert.ok(sent.some(message => message.to === 'parisa@example.com' && /reset-password\?token=/.test(message.text)));

  const denied = await call(env, '/api/admin/members/access-status?userId=' + member.id, { method: 'GET' });
  assert.equal(denied.status, 401);
});
