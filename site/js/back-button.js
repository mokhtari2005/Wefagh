// دکمهٔ «بازگشت به صفحه قبل» (منشور MLA-LEGAL-ASSISTANT §۵٫۱؛ جایگزین
// «دسترسی سریع» که حذف شد): با تاریخچهٔ واقعی → `history.back()`،
// بدون آن → بازگشت امن به صفحهٔ اصلی آکادمی (#/).
//
// چرا فقط `history.length` کافی نیست: در یک زبانهٔ تازه که کاربر مستقیم
// وارد صفحه‌ای شده، طول تاریخچه در مرورگر واقعی ۱ است، ولی ورود مستقیم
// هم می‌تواند ورودی `about:blank` را پشت سر داشته باشد (در Playwright
// همین‌طور است) و `history.back()` آن‌وقت به صفحهٔ خالی می‌رود. پس
// «تاریخچهٔ درون‌برنامه‌ای» (حداقل یک جابه‌جایی hash در همین نشست، که
// مسیریاب app.js آن را علامت می‌زند) یا ارجاع‌دهندهٔ (referrer) غیرخالی،
// نشانهٔ بودن صفحهٔ قبل است؛ در غیر این صورت خانه مقصد امن است.
// منطق خالص اینجاست تا بدون DOM هم آزمون‌پذیر باشد؛ سیم‌کشی در app.js است.

export const HOME_HASH = '#/';

/**
 * آیا صفحهٔ قبلی برای بازگشت وجود دارد؟
 * @param {number} historyLength طول تاریخچهٔ مرورگر
 * @param {boolean} inAppHistory آیا در همین نشست جابه‌جایی درون‌برنامه‌ای (hash) رخ داده
 * @param {string} referrer آدرس ارجاع‌دهندهٔ سند ('' یعنی ورود مستقیم/تایپ آدرس)
 */
export function hasPreviousPage(historyLength, inAppHistory, referrer) {
  if (inAppHistory) return true;
  return historyLength > 1 && Boolean(referrer);
}

export function resolveBackDestination(historyLength, inAppHistory, referrer) {
  return hasPreviousPage(historyLength, inAppHistory, referrer) ? 'back' : 'home';
}

/**
 * بازگشت: با صفحهٔ قبل → `history.back()`، بدون آن → رفتن به خانه.
 * `history`/`location`/`referrer` فقط برای آزمون تزریق می‌شوند؛ در مرورگر
 * پیش‌فرض‌ها همان `window.history` و `window.location` و `document.referrer` هستند.
 */
export function goBack({
  history = window.history,
  location = window.location,
  referrer = document.referrer,
  inAppHistory = false,
} = {}) {
  const destination = resolveBackDestination(history.length, inAppHistory, referrer);
  if (destination === 'back') history.back();
  else location.hash = HOME_HASH;
  return destination;
}
