import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../site/js/assistant-forms.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../site/js/app.js', import.meta.url), 'utf8');

test('فرم تنظیم سند، بارگذاری مدارک متنی و تصویری را پشتیبانی می‌کند', () => {
  assert.match(source, /type:'file',multiple:''/u);
  assert.match(source, /\.pdf,\.docx,\.jpg,\.jpeg,\.png,\.webp,\.txt,\.md,\.csv/u);
  assert.match(source, /selectedFiles\.forEach\(file=>payload\.append\('files',file,file\.name\)\)/u);
  assert.match(source, /postForm\('\/api\/ai\/assistant',payload/u);
});

test('فرم فقط اطلاعات پایه اختیاری و خواسته روشن کاربر را مطالبه می‌کند', () => {
  assert.match(source, /name:'baseInfo'/u);
  assert.match(source, /name:'requestedDocument',[^}]*required:''/u);
  assert.match(source, /اطلاعات پایه پرونده \(اختیاری\)/u);
  assert.match(source, /چه سندی می‌خواهید و دقیقاً چه درخواستی دارید/u);
});

test('استخراج اطلاعات از مدارک باید بدون حدس و با اعلام تعارض یا ابهام انجام شود', () => {
  assert.match(source, /اطلاعات هویتی، شماره‌ها، تاریخ‌ها، مرجع قضایی/u);
  assert.match(source, /هرگز حدس نزن/u);
  assert.match(source, /ناخوانا، ناقص یا متعارض/u);
  assert.match(source, /فقط برای موارد ضروریِ نامشخص سؤال تکمیلی بپرس/u);
});

test('محدودیت تعداد و اندازه فایل‌ها با سقف پردازش سرور هماهنگ است', () => {
  assert.match(source, /selectedFiles\.length>=3/u);
  assert.match(source, /textFile\?512\*1024:8\*1024\*1024/u);
  assert.match(source, /12\*1024\*1024/u);
});

test('نسخه تازه فرم در همه مسیرهای ورود به تنظیم اسناد بارگذاری می‌شود', () => {
  assert.equal((app.match(/assistant-forms\.js\?v=20261201-evidence-drafting-1/g) || []).length, 3);
  assert.doesNotMatch(app, /assistant-forms\.js\?v=20261201-progressive-forms-1/u);
});
