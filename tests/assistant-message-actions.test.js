// عملیات روی پیام دستیار (فاز ۱٫۵ / منشور §۶): کپی، ذخیرهٔ محلی پاسخ و تلاش دوبارهٔ ذخیرهٔ خودکار.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  copyTextToClipboard,
  createSavedReplyStore,
  hashSavedReplyText,
  missingTurnParts,
  savedReplyId,
  MAX_SAVED_REPLIES,
  SAVED_REPLIES_STORAGE_KEY,
} from '../site/js/assistant.js';

const assistantSource = readFileSync(new URL('../site/js/assistant.js', import.meta.url), 'utf8');

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };
}

// ---------- کپی ----------

test('کپی با Clipboard API متن را می‌نویسد و true برمی‌گرداند', async () => {
  let written = null;
  const clipboard = { async writeText(value) { written = value; } };
  assert.equal(await copyTextToClipboard('متن پاسخ حقوقی', { clipboard, document: null }), true);
  assert.equal(written, 'متن پاسخ حقوقی');
});

test('اگر Clipboard API خطا بدهد، fallback قدیمی (execCommand) به‌کار می‌افتد', async () => {
  const clipboard = { async writeText() { throw new Error('denied'); } };
  let selected = false;
  let removed = false;
  const area = {
    value: '',
    style: {},
    setAttribute() {},
    select() { selected = true; },
    remove() { removed = true; },
  };
  const document = {
    body: { appendChild() {} },
    createElement: () => area,
    execCommand: (command) => command === 'copy',
  };
  assert.equal(await copyTextToClipboard('متن پاسخ', { clipboard, document }), true);
  assert.equal(selected, true);
  assert.equal(removed, true);
  assert.equal(area.value, 'متن پاسخ');
});

test('کپی بدون Clipboard و بدون document ممکن نیست و false برمی‌گرداند', async () => {
  assert.equal(await copyTextToClipboard('متن', { clipboard: null, document: null }), false);
  assert.equal(await copyTextToClipboard('', { clipboard: { async writeText() {} }, document: null }), false);
});

// ---------- شناسهٔ پاسخ ذخیره‌شده ----------

test('شناسهٔ پاسخ برای ورودی یکسان پایدار است و با متن یا ترتیب فرق می‌کند', () => {
  assert.equal(savedReplyId(7, 0, 'پاسخ یک'), savedReplyId(7, 0, 'پاسخ یک'));
  assert.notEqual(savedReplyId(7, 0, 'پاسخ یک'), savedReplyId(7, 0, 'پاسخ دو'));
  assert.notEqual(savedReplyId(7, 0, 'پاسخ یک'), savedReplyId(7, 1, 'پاسخ یک'));
  assert.notEqual(savedReplyId(7, 0, 'پاسخ یک'), savedReplyId(8, 0, 'پاسخ یک'));
  assert.match(savedReplyId(null, 0, 'پاسخ یک'), /^tguest-a0-/);
  assert.equal(hashSavedReplyText('پاسخ'), hashSavedReplyText('پاسخ'));
});

// ---------- مجموعهٔ پاسخ‌های ذخیره‌شده (localStorage) ----------

test('ستاره: افزودن، تشخیص ذخیره‌شده‌بودن و حذف دوباره', () => {
  const storage = memoryStorage();
  const store = createSavedReplyStore(storage);
  const entry = { id: savedReplyId(7, 0, 'پاسخ'), threadId: 7, threadTitle: 'گفت‌وگو', createdAt: 1700000000000, savedAt: 1700000001000, text: 'پاسخ', mode: 'consult' };
  assert.equal(store.isSaved(entry.id), false);
  assert.deepEqual(store.toggle(entry), { saved: true, ok: true });
  assert.equal(store.isSaved(entry.id), true);
  assert.equal(store.list().length, 1);
  assert.equal(store.list()[0].threadId, 7);
  assert.deepEqual(store.toggle(entry), { saved: false, ok: true });
  assert.equal(store.isSaved(entry.id), false);
  assert.equal(store.list().length, 0);
});

test('فهرست ذخیره‌شده‌ها میان دو نمونهٔ store با همان storage مشترک است', () => {
  const storage = memoryStorage();
  const first = createSavedReplyStore(storage);
  const second = createSavedReplyStore(storage);
  first.toggle({ id: 'x1', threadId: 3, threadTitle: '', createdAt: null, savedAt: 1, text: 'الف', mode: '' });
  assert.equal(second.list().length, 1);
  assert.equal(second.isSaved('x1'), true);
  second.remove('x1');
  assert.equal(first.list().length, 0);
});

test('JSON خراب در storage فهرست را خالی می‌کند و toggle را خراب نمی‌کند', () => {
  const storage = memoryStorage();
  storage.setItem(SAVED_REPLIES_STORAGE_KEY, '{خراب');
  const store = createSavedReplyStore(storage);
  assert.deepEqual(store.list(), []);
  assert.deepEqual(store.toggle({ id: 'x1', threadId: null, threadTitle: '', createdAt: null, savedAt: 1, text: 'الف', mode: '' }), { saved: true, ok: true });
  assert.equal(store.list().length, 1);
});

test('وقتی storage در دسترس نیست، toggle ناموفق گزارش می‌شود و وعدهٔ الکی نمی‌دهد', () => {
  const store = createSavedReplyStore(null);
  assert.deepEqual(store.list(), []);
  assert.deepEqual(store.toggle({ id: 'x1', threadId: null, threadTitle: '', createdAt: null, savedAt: 1, text: 'الف', mode: '' }), { saved: true, ok: false });
  const failing = { getItem: () => '[]', setItem: () => { throw new Error('quota'); } };
  assert.deepEqual(createSavedReplyStore(failing).toggle({ id: 'x1', threadId: null, threadTitle: '', createdAt: null, savedAt: 1, text: 'الف', mode: '' }), { saved: true, ok: false });
});

test('سقف پاسخ‌های ذخیره‌شده رعایت می‌شود و متن بلند کوتاه می‌شود', () => {
  const storage = memoryStorage();
  const store = createSavedReplyStore(storage);
  for (let i = 0; i < MAX_SAVED_REPLIES + 5; i += 1) {
    store.toggle({ id: `x${i}`, threadId: 1, threadTitle: '', createdAt: null, savedAt: i, text: `پاسخ ${i}`, mode: '' });
  }
  assert.equal(store.list().length, MAX_SAVED_REPLIES);
  const long = createSavedReplyStore(memoryStorage());
  long.toggle({ id: 'long', threadId: 1, threadTitle: '', createdAt: null, savedAt: 1, text: 'الف'.repeat(20000), mode: '' });
  assert.ok(long.list()[0].text.length <= 12000);
});

// ---------- تلاش دوبارهٔ ذخیره (تشخیص بخش‌های ذخیره‌نشده) ----------

test('وقتی همهٔ بخش‌های نوبت ذخیره شده‌اند، تلاش دوباره چیزی نمی‌فرستد', () => {
  const existing = [
    { role: 'user', content: 'پرسش من' },
    { role: 'ai', content: 'پاسخ دستیار' },
  ];
  assert.deepEqual(
    missingTurnParts(existing, { userText: 'پرسش من', aiText: 'پاسخ دستیار', messages: [] }),
    { messages: [], skipUser: true, skipAi: true },
  );
});

test('تلاش دوباره فقط بخش ذخیره‌نشده را برمی‌گرداند؛ پیام کاربر تکراری نمی‌شود', () => {
  const existing = [{ role: 'user', content: 'پرسش من' }];
  const parts = missingTurnParts(existing, {
    userText: 'پرسش من',
    aiText: 'پاسخ دستیار',
    messages: [
      { role: 'user', text: 'پاسخ: بله' },
      { role: 'ai', text: 'پاسخ دستیار' },
    ],
  });
  assert.equal(parts.skipUser, true);
  assert.equal(parts.skipAi, false);
  assert.deepEqual(parts.messages, [{ role: 'user', text: 'پاسخ: بله' }, { role: 'ai', text: 'پاسخ دستیار' }]);
});

test('متن خالی دستیار (مشاورهٔ need_info) چیزی برای ذخیره ندارد', () => {
  const parts = missingTurnParts([], { userText: 'پرسش', aiText: '   ', messages: [] });
  assert.equal(parts.skipAi, true);
  assert.equal(parts.skipUser, false);
});

test('پیام خالی دستیار (need_info) ترتیب پاسخ‌ها را جابه‌جا نمی‌کند', () => {
  // شرط افزایش aiOrdinal باید دقیقاً با شرط ساخت دکمه‌ها یکی باشد: پیام دستیار
  // با متن خالی (need_info که با skipAi ذخیره نمی‌شود) نه دکمه می‌گیرد، نه شمرده
  // می‌شود؛ وگرنه شناسه ستاره پس از رفرش عوض می‌شود و ستاره «گم» دیده می‌شود.
  assert.match(
    assistantSource,
    /if \(m\.role === 'ai' && typeof m\.text === 'string' && m\.text\.trim\(\) && !m\.greeting && !m\.wizardStep && !m\.wizardReview\) aiOrdinal \+= 1;/,
  );
});

// ---------- اتصال در کد چت ----------

test('روی هر پاسخ دستیار دکمهٔ کپی و ستاره هست و دکمهٔ تلاش دوبارهٔ ذخیره کنار وضعیت است', () => {
  assert.match(assistantSource, /assistant-copy-reply/);
  assert.match(assistantSource, /assistant-save-reply/);
  assert.match(assistantSource, /تلاش دوباره برای ذخیره/);
  assert.match(assistantSource, /missingTurnParts\(/);
  assert.match(assistantSource, /createSavedReplyStore\(availableLocalStorage\(\)\)/);
  // خوش‌آمد و مرحله‌های ویزارد پاسخ ماندگار نیستند: نه دکمه می‌گیرند، نه در ترتیب شمرده می‌شوند.
  assert.match(assistantSource, /!m\.greeting && !m\.wizardStep && !m\.wizardReview/);
  assert.match(assistantSource, /greeting: true, text: 'سلام، خوش آمدید/);
  // پیوند به گفت‌وگوی مبدأ باید چت را باز کند؛ `#/assistant` فقط منوست.
  assert.match(assistantSource, /`#\/assistant\/consult\?thread=\$\{encodeURIComponent\(item\.threadId\)\}`/);
  assert.match(assistantSource, /`#\/assistant\/consult\?thread=\$\{encodeURIComponent\(t\.id\)\}`/);
  assert.doesNotMatch(assistantSource, /`#\/assistant\?thread=/);
});
