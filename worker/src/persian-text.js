// نرمال‌ساز فارسی برای نمایهٔ جست‌وجوی FTS5 و سازندهٔ امن پرسش MATCH.
// unicode61 (حتی با remove_diacritics 2) حروف عربی/فارسی را یکی نمی‌کند، اعراب را
// حذف نمی‌کند و نیم‌فاصله را جداکنندهٔ توکن می‌داند؛ پس متن و پرسش پیش از نمایه‌سازی
// و جست‌وجو باید با همین نرمال‌ساز یکسان شوند. معادل پایتون این نرمال‌ساز در
// scripts/import_ekhtebar_corpus.py با نام normalize_persian_text است؛ هر تغییری
// در یکی باید در دیگری هم اعمال شود (تست برابری در tests/test_fts_normalizer.py).

// ی/ک عربی ← فارسی، حذف اعراب عربی (U+064B–U+0652، U+0670) و کشیدگی (U+0640)،
// نیم‌فاصله (U+200C) ← فاصله، ارقام فارسی و عربی ← لاتین.
export function normalizePersianText(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/\u200C/g, ' ')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\s+/g, ' ')
    .trim();
}

// سازندهٔ امن پرسش MATCH برای FTS5: هر عبارت داخل "..." می‌رود و عملگرهای FTS5
// (: برای ستون، پرانتزها، OR/AND/NOT، پیشوند * و تقویت‌کنندهٔ ^) و نقل‌قول در ورودی
// خنثی می‌شوند. ورودی خام هرگز نباید مستقیم به MATCH برسد؛ ورودی‌ای مثل
// `ماده ۱۳:` یا `(طلاق` بدون این گریز، کل جست‌وجو را با خطای نحوی می‌اندازد،
// در حالی که در LIKE فقط نتیجهٔ خالی برمی‌گرداند.
export function buildFtsMatchQuery(terms) {
  const phrases = [];
  for (const raw of Array.isArray(terms) ? terms : []) {
    let text = normalizePersianText(raw)
      // خنثی‌سازی عملگرهای FTS5 در ورودی کاربر.
      .replace(/[:()*^]/g, ' ')
      .replace(/\b(?:OR|AND|NOT)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    // گریز نقل‌قول داخل عبارت نقل‌قول‌شده: دوبرابرکردن ".
    phrases.push(`"${text.replace(/"/g, '""')}"`);
  }
  return phrases.join(' OR ');
}
