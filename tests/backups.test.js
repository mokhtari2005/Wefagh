import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { isBackupExpired, exportDatabase } from '../worker/src/backups.js';

function d1Fake(db, seen) {
  return { prepare(sql) {
    seen.push(sql);
    const st = db.prepare(sql);
    const exec = (params) => ({
      // در این بدل، meta.rows_read برابر ردیف‌های برگشتی است؛ برای اثبات
      // سیم‌کشی حسابداری کافی است، نه برای سنجش واقعی D1.
      all: async () => { const results = st.all(...params); return { success: true, results, meta: { rows_read: results.length } }; },
      first: async () => st.get(...params) ?? null,
    });
    return { bind: (...params) => exec(params), ...exec([]) };
  } };
}

test('پشتیبان: جدول با کلید اصلی عددی با keyset خوانده می‌شود و OFFSET نمی‌خورد', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE t_int (id INTEGER PRIMARY KEY, v TEXT);
    CREATE TABLE t_text (key TEXT PRIMARY KEY, value TEXT);`);
  const insertInt = db.prepare('INSERT INTO t_int (v) VALUES (?)');
  for (let i = 0; i < 250; i++) insertInt.run('x' + i);
  const insertText = db.prepare('INSERT INTO t_text (key, value) VALUES (?, ?)');
  for (let i = 0; i < 150; i++) insertText.run('k' + String(i).padStart(3, '0'), 'v' + i);
  const seen = [];
  const snapshot = await exportDatabase(d1Fake(db, seen));
  assert.equal(snapshot.tableCount, 2);
  assert.equal(snapshot.rowCount, 400);
  const intTable = snapshot.tables.find((t) => t.name === 't_int');
  assert.equal(intTable.rows.length, 250);
  assert.deepEqual(intTable.rows.map((r) => r.id), Array.from({ length: 250 }, (_, i) => i + 1));
  const textTable = snapshot.tables.find((t) => t.name === 't_text');
  assert.equal(textTable.rows.length, 150);
  const offsetSql = seen.filter((sql) => sql.includes('OFFSET'));
  const keysetSql = seen.filter((sql) => sql.includes('"id" >'));
  assert.equal(offsetSql.length, 2, 'فقط جدول بدون id عددی باید OFFSET بخورد (دو صفحه)');
  assert.ok(keysetSql.length >= 2, 'صفحه‌های بعدی جدول عددی باید keyset باشند');
  assert.equal(snapshot.rowsRead, 400);
});

test('پشتیبان: جدول خالی و جدول تک‌صفحه‌ای درست صادر می‌شوند', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE t_empty (id INTEGER PRIMARY KEY, v TEXT);
    CREATE TABLE t_one (id INTEGER PRIMARY KEY, v TEXT);`);
  db.prepare("INSERT INTO t_one (v) VALUES ('only')").run();
  const seen = [];
  const snapshot = await exportDatabase(d1Fake(db, seen));
  assert.equal(snapshot.rowCount, 1);
  assert.deepEqual(snapshot.tables.find((t) => t.name === 't_empty').rows, []);
  assert.deepEqual(snapshot.tables.find((t) => t.name === 't_one').rows.map((r) => r.v), ['only']);
  assert.ok(!seen.some((sql) => sql.includes('OFFSET')), 'هیچ صفحه‌ای نباید OFFSET بخورد');
});

test('نسخه پشتیبان دقیقاً پس از ۲۴ ساعت منقضی می‌شود', () => {
  const now = Date.parse('2026-11-21T12:00:00.000Z');
  assert.equal(isBackupExpired('2026-11-20T12:00:00.000Z', now), true);
  assert.equal(isBackupExpired('2026-11-20T12:00:00.001Z', now), false);
  assert.equal(isBackupExpired('2026-11-21T11:59:59.999Z', now), false);
});

test('زمان نامعتبر باعث حذف نسخه پشتیبان نمی‌شود', () => {
  assert.equal(isBackupExpired('', Date.now()), false);
  assert.equal(isBackupExpired('not-a-date', Date.now()), false);
});

test('نسخه‌های جدیدتر از مهلت ۲۴ ساعته حفظ می‌شوند', () => {
  const now = Date.parse('2026-11-21T18:00:00.000Z');
  for (const hoursAgo of [0, 1, 6, 12, 18, 23]) {
    const date = new Date(now - hoursAgo * 60 * 60 * 1000).toISOString();
    assert.equal(isBackupExpired(date, now), false);
  }
});
