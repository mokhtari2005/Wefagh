# راهنمای مرحلهٔ Staging برای FTS5 (مهاجرت ۰۰۵۱)

> وضعیت: دیتابیس staging ساخته شده است (فقط control-plane، بدون هیچ خواندن/نوشتن
> روی تولید). بقیهٔ این راهنما را فقط **پس از بازنشانی سقف روزانهٔ D1** اجرا کنید:
> نیمه‌شب UTC، یعنی **۰۳:۳۰ تهران، ۱۰ آذر ۱۴۰۵**. پیش از آن، هر پرس‌وجوی D1
> (حتی پروب) به‌علت تمام‌شدن سقف ۳۰ نوامبر ناموفق است.

## مشخصات ثابت

- حساب Cloudflare: `e0e167af61ea7b960dbc23adea583022`
- دیتابیس تولید: `wefagh-db` — `a02aeb28-b6e7-4423-9671-1ce3f9e3038b` (**به آن دست نزنید**)
- دیتابیس staging: `wefagh-db-fts-staging` — `e33d87ca-4b49-40fa-8430-6902871bd85f`
  (ساخته‌شده ۲۰۲۶-۱۱-30T08:44:45Z)
- شاخه: `fix/fts5-legal-search` (این PR) — مهاجرت در `worker/migrations/0051_legal_articles_fts.sql`
- متغیرهای لازم: `CLOUDFLARE_ACCOUNT_ID` و `CLOUDFLARE_API_TOKEN` (همان‌هایی که
  واردکننده استفاده می‌کند)؛ `GITHUB_TOKEN` اختیاری است (برای آینهٔ اختبار).

## ۱. اعمال مهاجرت روی staging

از ریشهٔ مخزن (شاخهٔ این PR):

```bash
npx wrangler d1 migrations apply wefagh-db-fts-staging --remote --config worker/wrangler.toml
```

انتظار: همهٔ ۵۱ مهاجرت اعمال شوند، از جمله ۰۰۵۱. بررسی:

```bash
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "SELECT name FROM sqlite_master WHERE type IN ('table','trigger') AND name LIKE '%articles%fts%' OR name LIKE '%search%' ORDER BY name;"
# باید ببینید: legal_articles_search, legal_articles_fts (+ جدول‌های سایه),
# trg_articles_search_ai/au/ad, trg_articles_fts_ai/au/ad, trg_laws_title_au
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "SELECT setting_value FROM app_settings WHERE setting_key='legal_search_fts';"
# باید ببینید: false (پیش‌فرض خاموش)
```

## ۲. Seed محدود از آینهٔ GitHub اختبار (نه از خواندن تولید)

واردکننده خودش فایل‌ها را از آینهٔ عمومی `SaeedAqamiri/laws-mcp` (شاخهٔ `main`،
`data/index.json`) می‌خواند و در هر اجرا حداکثر ۲٬۰۰۰ مادهٔ تازه می‌نویسد
(`MAX_NEW_ARTICLES_PER_RUN`)؛ همان زیرمجموعهٔ محدود برای staging کافی است.
فاز `laws` فقط قوانین را می‌آورد:

```bash
LEGAL_IMPORT_PHASE=laws \
LEGAL_D1_DATABASE_ID=e33d87ca-4b49-40fa-8430-6902871bd85f \
CLOUDFLARE_ACCOUNT_ID=e0e167af61ea7b960dbc23adea583022 \
CLOUDFLARE_API_TOKEN="$CLOUDFLARE_API_TOKEN" \
python3 scripts/import_ekhtebar_corpus.py
```

در خروجی باید ببینید: `FTS search index ready: True` و شمار مواد درج‌شده.
(اگر `False` دیدید، مرحلهٔ ۱ درست انجام نشده است.)

## ۳. آزمون تریگر و نرمال‌سازی روی staging

```bash
# یک قانون و مادهٔ آزمایشی با حروف عربی و نیم‌فاصله درج کنید:
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "INSERT INTO legal_laws (slug,title,law_type,status,source_name,source_url) VALUES ('fts-probe','قانون مسئولیت مدنی','law','verified','م','https://example.test/fts-probe');"
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "INSERT INTO legal_articles (law_id,article_number,heading,body,status) VALUES ((SELECT id FROM legal_laws WHERE slug='fts-probe'),'۱','','هركس بدون مجوز قانونى به جان ديگرى زيان برساند مسئول جبران خسارت است. قرارداد وقتی منعقد می‌شود که طرفین توافق کنند.','verified');"
# نرمال‌سازی لایهٔ نوشتن (همان کاری که واردکننده/Worker می‌کنند):
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "UPDATE legal_articles_search SET body_norm='هرکس بدون مجوز قانونی به جان دیگری زیان برساند مسئول جبران خسارت است. قرارداد وقتی منعقد می شود که طرفین توافق کنند.', law_title_norm='قانون مسئولیت مدنی' WHERE id=(SELECT id FROM legal_articles WHERE article_number='۱' AND law_id=(SELECT id FROM legal_laws WHERE slug='fts-probe'));"
# ردیف عربی باید با پرسش فارسی پیدا شود؛ هر دو املای نیم‌فاصله هم:
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "SELECT rowid FROM legal_articles_fts WHERE legal_articles_fts MATCH 'زیان';"
# انتظار: یک ردیف
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "SELECT rowid FROM legal_articles_fts WHERE legal_articles_fts MATCH '\"می شود\"';"
# انتظار: یک ردیف
# به‌روزرسانی و حذف هم باید در نمایه بیفتد:
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "UPDATE legal_articles SET body='متن تازهٔ جایگزین' WHERE article_number='۱' AND law_id=(SELECT id FROM legal_laws WHERE slug='fts-probe');"
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "SELECT rowid FROM legal_articles_fts WHERE legal_articles_fts MATCH 'زیان';"
# انتظار: خالی
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "DELETE FROM legal_articles WHERE article_number='۱' AND law_id=(SELECT id FROM legal_laws WHERE slug='fts-probe');"
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "DELETE FROM legal_laws WHERE slug='fts-probe';"
```

## ۴. Backfill روی staging + راستی‌آزمایی

```bash
python3 scripts/backfill_legal_fts.py \
  --database-id e33d87ca-4b49-40fa-8430-6902871bd85f \
  --state artifacts/fts-backfill-staging-state.json \
  --finalize
# در پایان باید ببینید: indexed_documents == total_articles ، missing_documents: 0 ،
# integrity_problems: [] ، ok: true ، optimized: true
# راستی‌آزمایی جداگانه (بدون backfill) هم ممکن است:
python3 scripts/backfill_legal_fts.py \
  --database-id e33d87ca-4b49-40fa-8430-6902871bd85f --verify-only
```

## ۵. سنجش rows_read (معیار go/no-go)

برای چند پرسش واقعی (مثلاً همان عبارت MATCH پرسش آپارتمان گزارش تحقیق)،
`meta.rows_read` خروجی `wrangler d1 execute` را برای کوئری FTS و کوئری LIKE
معادل مقایسه کنید. معیار قبول از گزارش تحقیق:

- تریگرها روی D1 کار می‌کنند (مرحلهٔ ۳)؛
- `rows_read` جست‌وجوی FTS در مرتبهٔ **هزارگان** باشد، نه ~۱۴۶٬۰۰۰؛
- `COUNT(DISTINCT doc)` در `fts5vocab` برابر `COUNT(*)` مواد باشد.

اگر هر یک رد شد، پرچم را روشن نکنید و نتیجه را برای بازبینی برگردانید.

## ۶. روشن‌کردن پرچم روی staging (فقط پس از سبزبودن مرحلهٔ ۵)

```bash
npx wrangler d1 execute wefagh-db-fts-staging --remote --command \
  "UPDATE app_settings SET setting_value='true' WHERE setting_key='legal_search_fts';"
```

پس از آن، جست‌وجوی دستیار (Worker) را با یک Worker آزمایشی که به همین دیتابیس
staging وصل است، یا با dev-server محلی، روی چند پرسش واقعی بسنجید و نتایج را
با LIKE مقایسه کنید. بازگشت آنی: همان دستور با `'false'`.

## ۷. انتشار روی تولید (فقط پس از تأیید انسانی مرحلهٔ staging)

1. این PR را Merge کنید؛ استقرار با workflow معمول انجام می‌شود
   (`deploy:worker` مهاجرت‌ها را اعمال و Worker را deploy می‌کند) —
   **مهاجرت را دستی روی تولید اعمال نکنید.**
2. Backfill تولید، چندروزه (هشدار سهمیه!):
   هر ماده ~۳ ردیف نوشته مصرف می‌کند؛ backfill کامل ۴۹٬۵۶۵ ماده یعنی
   **~۱۵۰ تا ۲۰۰ هزار ردیف نوشته** که از سقف روزانهٔ نوشتن Free
   (**۱۰۰ هزار**) بیشتر است. پس:

   ```bash
   python3 scripts/backfill_legal_fts.py \
     --database-id a02aeb28-b6e7-4423-9671-1ce3f9e3038b \
     --state artifacts/fts-backfill-state.json \
     --allow-prod
   # پیش‌فرض: حداکثر ۳۰٬۰۰۰ ماده در هر اجرا (~۹۰ هزار نوشته)؛
   # روز بعد همان دستور را تکرار کنید تا done=true شود، سپس --finalize.
   ```

   تا کامل‌شدن backfill، پرچم تولید **خاموش** می‌ماند؛ مسیر FTS فقط ردیف‌هایی
   را می‌یابد که backfill شده‌اند، پس روشن‌کردن زودهنگام پرچم نتایج را ناقص می‌کند.
3. پس از `ok: true` در راستی‌آزمایی تولید، پرچم را روشن کنید:

   ```bash
   npx wrangler d1 execute wefagh-db --remote --command \
     "UPDATE app_settings SET setting_value='true' WHERE setting_key='legal_search_fts';"
   ```

   بازگشت آنی با `'false'`؛ هیچ داده‌ای حذف یا تغییر وضعیت نمی‌دهد.
4. پایش: اختلاف `COUNT(DISTINCT doc)` در `fts5vocab` با `COUNT(*) FROM legal_articles`
   را دوره‌ای بررسی کنید؛ اختلاف بیش از ۰٫۵٪ یعنی نمایه عقب مانده است —
   پرچم را خاموش کنید و `INSERT INTO legal_articles_fts(legal_articles_fts) VALUES('rebuild')`
   را اجرا کنید.

## نکته‌ها

- واردسازی شبانه پس از مهاجرت، به‌ازای هر مادهٔ درج/به‌روزشده ~۳ تا ۴ برابر
  نوشتن مصرف می‌کند (تریگر + نمایه + نرمال‌سازی)؛ اگر خطای سقف روزانهٔ نوشتن
  دیده شد، `MAX_REFRESH_ARTICLES_PER_RUN` / `MAX_NEW_ARTICLES_PER_RUN` را کم کنید.
- دو مسیر دیگر هم مواد می‌نویسند (`scripts/crawl_national_judgments.py` و
  `scripts/import_iran_graphrag_corpus.py`)؛ تریگرها آن‌ها را با متن خام پوشش
  می‌دهند (قابل‌جست‌وجو، بدون نرمال‌سازی) تا وقتی نرمال‌ساز به آن‌ها هم اضافه شود.
- پشتیبان‌گیری از دیتابیس دارای جدول مجازی فقط با پرچم سازگاری
  `sqlite3_cli_only` پشتیبانی می‌شود (Changelog D1، ۱۲ نوامبر ۲۰۲۶)؛ روند
  پشتیبان را با این پرچم آزمایش کنید.
