// دکمهٔ «بازگشت به صفحه قبل» و حذف سراسری «دسترسی سریع» (فاز ۱ شاخه ج،
// منشور MLA-LEGAL-ASSISTANT §۵٫۱): با تاریخچه → history.back()، بدون
// تاریخچه → بازگشت امن به صفحهٔ اصلی آکادمی (#/). دکمه در هدر سایت است،
// در صفحهٔ اصلی پنهان است و در چت تمام‌صفحه هم دیده می‌شود.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { goBack, resolveBackDestination, HOME_HASH } from '../site/js/back-button.js';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..', 'site');
const appSource = readFileSync(join(site, 'js', 'app.js'), 'utf8');
const backButtonSource = readFileSync(join(site, 'js', 'back-button.js'), 'utf8');
const html = readFileSync(join(site, 'index.html'), 'utf8');
const css = readFileSync(join(site, 'css', 'styles.css'), 'utf8');

function fakeHistory(length) {
  let calls = 0;
  return { history: { length, back() { calls += 1; } }, calls: () => calls };
}

test('بدون تاریخچه (ورود مستقیم) مقصد خانه است و هش به #/ می‌رود', () => {
  assert.equal(HOME_HASH, '#/');
  assert.equal(resolveBackDestination(1, false, ''), 'home');
  assert.equal(resolveBackDestination(0, false, ''), 'home');
  // دام Playwright: ورود مستقیم هم ورودی about:blank را پشت سر دارد
  // (طول ۲) ولی چون نه جابه‌جایی درون‌برنامه‌ای بوده و نه referrer هست،
  // بازگشت نباید به صفحهٔ خالی برود.
  assert.equal(resolveBackDestination(2, false, ''), 'home');
  const { history, calls } = fakeHistory(1);
  const location = { hash: '#/assistant/consult' };
  assert.equal(goBack({ history, location, referrer: '', inAppHistory: false }), 'home');
  assert.equal(calls(), 0);
  assert.equal(location.hash, '#/');
});

test('با تاریخچه مقصد صفحهٔ قبل است و history.back صدا زده می‌شود', () => {
  // جابه‌جایی درون‌برنامه‌ای (hash) به‌تنهایی کافی است…
  assert.equal(resolveBackDestination(2, true, ''), 'back');
  assert.equal(resolveBackDestination(1, true, ''), 'back');
  // …وگرنه طول بیش از ۱ فقط با referrer غیرخالی (ورود از سایت دیگر) کافی است.
  assert.equal(resolveBackDestination(5, false, 'https://example.com/'), 'back');
  const { history, calls } = fakeHistory(3);
  const location = { hash: '#/assistant/consult' };
  assert.equal(goBack({ history, location, referrer: '', inAppHistory: true }), 'back');
  assert.equal(calls(), 1);
  assert.equal(location.hash, '#/assistant/consult');
});

test('دکمهٔ بازگشت در هدر index.html است و برچسب دسترس‌پذیر دارد', () => {
  assert.match(html, /<button id="site-back" class="site-back"[^>]*aria-label="بازگشت به صفحهٔ قبل"/);
  assert.match(html, /<span class="site-back-label">بازگشت<\/span>/);
  // دکمه پیش از برند آکادمی و داخل header-inner است.
  const header = html.match(/<header class="site-header">[\s\S]*?<\/header>/);
  assert.ok(header, 'هدر سایت در index.html یافت نشد');
  assert.ok(header[0].indexOf('id="site-back"') < header[0].indexOf('class="brand"'));
});

test('app.js دکمه را به goBack وصل می‌کند و در صفحهٔ اصلی پنهانش می‌کند', () => {
  assert.match(appSource, /import \{ goBack \} from '\.\/back-button\.js';/);
  assert.match(appSource, /const backButton = document\.getElementById\('site-back'\);/);
  assert.match(appSource, /backButton\?\.addEventListener\('click', \(\) => goBack\(\{ inAppHistory: hasNavigatedInApp \}\)\);/);
  // جابه‌جایی hash در نشست علامت می‌خورد تا بازگشت به about:blank نرود.
  assert.match(appSource, /let hasNavigatedInApp = false;/);
  assert.match(appSource, /window\.addEventListener\('hashchange', \(\) => \{ hasNavigatedInApp = true; \}\);/);
  const render = appSource.match(/function render\(\) \{[\s\S]*?\n\}/);
  assert.ok(render, 'تابع render در app.js یافت نشد');
  assert.match(render[0], /backButton\?\.toggleAttribute\('hidden', path === '\/'\);/);
});

test('هیچ ارجاعی به دسترسی سریع موبایل در کد، CSS و HTML نمانده است', () => {
  for (const [name, source] of [['app.js', appSource], ['back-button.js', backButtonSource], ['styles.css', css], ['index.html', html]]) {
    assert.doesNotMatch(source, /mobile-quick-access/, `${name} هنوز mobile-quick-access دارد`);
    assert.doesNotMatch(source, /mobileQuickAccess/, `${name} هنوز mobileQuickAccess دارد`);
  }
});

test('دکمهٔ بازگشت در چت تمام‌صفحه پنهان نمی‌شود', () => {
  assert.doesNotMatch(css, /body\.assistant-fullscreen[^{]*\.site-back/);
  // تنها قاعدهٔ پنهان‌کننده، همان hidden در صفحهٔ اصلی است.
  assert.match(css, /\.site-back \{[^}]*min-height:\s*44px/);
  assert.match(css, /\.site-back\[hidden\] \{ display: none; \}/);
});

test('شبکهٔ ابزارهای صفحهٔ اصلی (quick-section) جداست و دست‌نخورده مانده است', () => {
  // ‎.quick-section بخش «ابزارهای آکادمی» در صفحهٔ اصلی است، نه نوار
  // موبایلی حذف‌شده؛ حذف آن در محدودهٔ این شاخه نبود.
  assert.match(css, /\.quick-section \{/);
  assert.match(css, /\.quick-grid \{/);
  assert.match(appSource, /class: 'quick-section'/);
});
