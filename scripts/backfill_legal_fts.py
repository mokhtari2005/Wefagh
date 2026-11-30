#!/usr/bin/env python3
"""Backfill نمایهٔ FTS5 مواد قانونی (مهاجرت ۰۰۵۱).

جدول واسط legal_articles_search را برای همهٔ مواد موجود پر می‌کند؛ تریگرهای مهاجرت
نمایهٔ FTS را همگام می‌کنند. متن نرمال‌شده در همین اسکریپت ساخته می‌شود تا نمایه
از ابتدا نرمال باشد (تک‌نوشت به‌ازای هر ماده، نه درج خام و سپس به‌روزرسانی).

هشدار سهمیه (مهم): هر ماده ~۳ ردیف نوشته مصرف می‌کند (ردیف جدول واسط + جدول‌های
سایهٔ FTS)؛ backfill کامل ۴۹٬۵۶۵ ماده یعنی ~۱۵۰ تا ۲۰۰ هزار ردیف نوشته که از سقف
روزانهٔ نوشتن Free (۱۰۰ هزار) بیشتر است. پس اسکریپت به‌طور پیش‌فرض در هر اجرا
حداکثر ۳۰٬۰۰۰ ماده را پردازش می‌کند (~۹۰ هزار نوشته) و با فایل وضعیت قابل‌ازسرگیری
است؛ backfill تولید باید در چند روز پخش شود (حدود ۲ روز برای ۴۹٬۵۶۵ ماده).

امروز (۳۰ نوامبر) سقف خواندن D1 تمام شده است؛ این اسکریپت را روی تولید فقط پس از
بازنشانی نیمه‌شب UTC اجرا کنید. حالت محلی (--local-db) بدون هیچ دسترسی به D1 کار
می‌کند و برای آزمون اسکریپت است.
"""
import argparse
import json
import os
import re
import sqlite3
import sys
import time
import unicodedata

PROD_DB_ID = "a02aeb28-b6e7-4423-9671-1ce3f9e3038b"
BATCH_IDS = 1000
INSERT_CHUNK = 20
DEFAULT_DAILY_ROW_BUDGET = 30000
VOCAB_TABLE = "fts_legal_articles_vocab"

# نرمال‌ساز فارسی؛ آینهٔ normalize_persian_text در scripts/import_ekhtebar_corpus.py
# و normalizePersianText در worker/src/persian-text.js — هر تغییری در هر سه باید
# هم‌زمان اعمال شود (تست برابری در tests/test_fts_normalizer.py).
_PERSIAN_DIGIT_MAP = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
_ARABIC_DIACRITICS = re.compile(r"[\u064b-\u0652\u0670\u0640]")


def normalize_persian_text(value):
    """ی/ک عربی ← فارسی، حذف اعراب عربی و کشیدگی، نیم‌فاصله ← فاصله، ارقام فارسی/عربی ← لاتین."""
    text = unicodedata.normalize("NFKC", str(value or ""))
    text = text.replace("ي", "ی").replace("ى", "ی").replace("ك", "ک")
    text = _ARABIC_DIACRITICS.sub("", text)
    text = text.replace("\u200c", " ")
    text = text.translate(_PERSIAN_DIGIT_MAP)
    return re.sub(r"\s+", " ", text).strip()


FETCH_SQL = """SELECT a.id, a.body, a.heading, a.article_number, l.title
    FROM legal_articles a JOIN legal_laws l ON l.id=a.law_id
    WHERE a.id BETWEEN ?1 AND ?2 ORDER BY a.id"""

# نکتهٔ گرامری SQLite: در INSERT...SELECT، عبارت ON CONFLICT پس از FROM بدون
# WHERE به‌عنوان JOIN...ON خوانده و «near DO» می‌دهد؛ WHERE 1 این ابهام را رفع می‌کند.
INSERT_SQL = """INSERT INTO legal_articles_search (id, body, heading, article_number, law_title, body_norm, law_title_norm)
    SELECT CAST(json_extract(j.value,'$.id') AS INTEGER), json_extract(j.value,'$.body'),
      json_extract(j.value,'$.heading'), json_extract(j.value,'$.number'),
      json_extract(j.value,'$.title'), json_extract(j.value,'$.bodyNorm'), json_extract(j.value,'$.titleNorm')
    FROM json_each(?1) j WHERE 1
    ON CONFLICT(id) DO UPDATE SET body_norm=excluded.body_norm, law_title_norm=excluded.law_title_norm
    WHERE legal_articles_search.body_norm IS NOT excluded.body_norm
       OR legal_articles_search.law_title_norm IS NOT excluded.law_title_norm"""


class D1Backend:
    """دسترسی به D1 از راه Cloudflare REST API (مثل scripts/import_ekhtebar_corpus.py)."""

    def __init__(self, account, token, db_id):
        import requests

        self._requests = requests
        self._url = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{db_id}/query"
        self._token = token
        self.rows_read_total = 0

    def query(self, sql, params=None):
        response = self._requests.post(
            self._url,
            headers={"Authorization": f"Bearer {self._token}", "Content-Type": "application/json"},
            json={"sql": sql, "params": params or []},
            timeout=120,
        )
        if response.status_code != 200:
            raise RuntimeError(f"D1 HTTP {response.status_code}: {response.text[:800]}")
        payload = response.json()
        if not payload.get("success"):
            raise RuntimeError("D1 query failed: " + json.dumps(payload.get("errors", []), ensure_ascii=False)[:800])
        result = payload.get("result") or []
        first = result[0] if isinstance(result, list) and result else result
        meta = (first or {}).get("meta") or {}
        self.rows_read_total += int(meta.get("rows_read") or 0)
        return (first or {}).get("results") or []

    def batch(self, statements):
        response = self._requests.post(
            self._url,
            headers={"Authorization": f"Bearer {self._token}", "Content-Type": "application/json"},
            json={"batch": [{"sql": sql, "params": params} for sql, params in statements]},
            timeout=240,
        )
        if response.status_code != 200:
            raise RuntimeError(f"D1 HTTP {response.status_code}: {response.text[:800]}")
        payload = response.json()
        items = payload.get("result") or []
        if not payload.get("success") or len(items) != len(statements) or any(not item.get("success", True) for item in items):
            raise RuntimeError("D1 batch failed: " + json.dumps(payload.get("errors", items), ensure_ascii=False)[:800])
        return [item.get("meta") or {} for item in items]


class LocalBackend:
    """SQLite محلی؛ فقط برای آزمون اسکریپت (بدون هیچ دسترسی به D1)."""

    def __init__(self, path):
        self._conn = sqlite3.connect(path)
        self._conn.row_factory = sqlite3.Row
        self.rows_read_total = 0

    def query(self, sql, params=None):
        named = {str(i + 1): value for i, value in enumerate(params or [])}
        rows = self._conn.execute(sql, named).fetchall()
        return [dict(row) for row in rows]

    def batch(self, statements):
        metas = []
        for sql, params in statements:
            named = {str(i + 1): value for i, value in enumerate(params or [])}
            cursor = self._conn.execute(sql, named)
            metas.append({"changes": cursor.rowcount})
        self._conn.commit()
        return metas

    def execute(self, sql, params=None):
        named = {str(i + 1): value for i, value in enumerate(params or [])}
        rows = self._conn.execute(sql, named).fetchall()
        self._conn.commit()
        return [dict(row) for row in rows]


def load_state(path):
    try:
        with open(path, encoding="utf-8") as f:
            state = json.load(f)
        return int(state.get("last_completed_id") or 0)
    except (OSError, ValueError, TypeError):
        return 0


def save_state(path, last_completed_id, database_id, rows_processed):
    directory = os.path.dirname(path)
    if directory:
        os.makedirs(directory, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(
            {"last_completed_id": last_completed_id, "database_id": database_id,
             "rows_processed": rows_processed, "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())},
            f, ensure_ascii=False, indent=2,
        )


def verify_index(backend, finalize=False):
    """راستی‌آزمایی: شمار سندهای نمایه‌شده در برابر شمار مواد + integrity-check (+ optimize)."""
    backend.query(
        f"CREATE VIRTUAL TABLE IF NOT EXISTS {VOCAB_TABLE} "
        "USING fts5vocab(legal_articles_fts, 'instance')"
    )
    indexed = backend.query(f"SELECT COUNT(DISTINCT doc) AS n FROM {VOCAB_TABLE}")
    total = backend.query("SELECT COUNT(*) AS n FROM legal_articles")
    indexed_count = int((indexed or [{}])[0].get("n") or 0)
    total_count = int((total or [{}])[0].get("n") or 0)
    # INSERT ... VALUES('integrity-check') در صورت سالم‌بودن، هیچ ردیفی برنمی‌گرداند.
    problems = backend.query("INSERT INTO legal_articles_fts(legal_articles_fts) VALUES('integrity-check')")
    ok = indexed_count == total_count and not problems
    if finalize and ok:
        backend.query("INSERT INTO legal_articles_fts(legal_articles_fts) VALUES('optimize')")
    return {"indexed_documents": indexed_count, "total_articles": total_count,
            "missing_documents": total_count - indexed_count,
            "integrity_problems": problems, "ok": ok, "optimized": bool(finalize and ok)}


def run_backfill(backend, state_path, database_id, daily_row_budget, start_after=None):
    bounds = backend.query("SELECT COUNT(*) AS n, MIN(id) AS mn, MAX(id) AS mx FROM legal_articles")
    total = int((bounds or [{}])[0].get("n") or 0)
    max_id = int((bounds or [{}])[0].get("mx") or 0)
    last_completed = start_after if start_after is not None else load_state(state_path)
    processed = 0
    batches = 0
    start = last_completed + 1
    while start <= max_id and processed < daily_row_budget:
        end = min(start + BATCH_IDS - 1, max_id)
        rows = backend.query(FETCH_SQL, [start, end])
        for chunk_start in range(0, len(rows), INSERT_CHUNK):
            chunk = rows[chunk_start:chunk_start + INSERT_CHUNK]
            payload = json.dumps([
                {"id": row["id"], "body": row["body"], "heading": row["heading"],
                 "number": row["article_number"], "title": row["title"],
                 "bodyNorm": normalize_persian_text(row["body"]),
                 "titleNorm": normalize_persian_text(row["title"])}
                for row in chunk
            ], ensure_ascii=False, separators=(",", ":"))
            backend.batch([(INSERT_SQL, [payload])])
        processed += len(rows)
        batches += 1
        last_completed = end
        save_state(state_path, last_completed, database_id, processed)
        print(f"batch ids {start}-{end}: {len(rows)} articles (total {processed}/{total})")
        start = end + 1
    done = last_completed >= max_id
    return {"total_articles": total, "rows_processed": processed, "batches": batches,
            "last_completed_id": last_completed, "done": done,
            "budget_reached": processed >= daily_row_budget and not done,
            "rows_read_total": backend.rows_read_total}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Backfill نمایهٔ FTS5 مواد قانونی (مهاجرت ۰۰۵۱).")
    parser.add_argument("--database-id", default=os.getenv("LEGAL_D1_DATABASE_ID", PROD_DB_ID),
                        help="شناسهٔ دیتابیس D1 هدف (پیش‌فرض: تولید؛ برای staging با LEGAL_D1_DATABASE_ID بازنویسی کنید).")
    parser.add_argument("--local-db", default=None, help="مسیر فایل SQLite محلی؛ به‌جای D1 و فقط برای آزمون.")
    parser.add_argument("--state", default="artifacts/fts-backfill-state.json",
                        help="فایل وضعیت ازسرگیری (پیش‌فرض: artifacts/fts-backfill-state.json).")
    parser.add_argument("--start-after", type=int, default=None, help="ازسرگیری از این id به بعد (جایگزین فایل وضعیت).")
    parser.add_argument("--daily-row-budget", type=int, default=DEFAULT_DAILY_ROW_BUDGET,
                        help="سقف ماده در هر اجرا (پیش‌فرض 30000 ≈ ۹۰ هزار نوشته؛ زیر سقف روزانهٔ Free).")
    parser.add_argument("--verify-only", action="store_true", help="فقط راستی‌آزمایی، بدون backfill.")
    parser.add_argument("--finalize", action="store_true",
                        help="پس از راستی‌آزمایی موفق، optimize را هم اجرا کن (فقط در پایان backfill کامل).")
    parser.add_argument("--allow-prod", action="store_true",
                        help="تأیید صریح اجرای backfill روی دیتابیس تولید.")
    args = parser.parse_args(argv)

    if args.local_db:
        backend = LocalBackend(args.local_db)
        database_id = f"local:{args.local_db}"
    else:
        if args.database_id == PROD_DB_ID and not args.allow_prod:
            print("ERROR: هدف دیتابیس تولید است؛ برای اجرا --allow-prod را بدهید.", file=sys.stderr)
            return 2
        account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
        token = os.environ["CLOUDFLARE_API_TOKEN"]
        backend = D1Backend(account, token, args.database_id)
        database_id = args.database_id

    if args.verify_only:
        result = verify_index(backend, finalize=args.finalize)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0 if result["ok"] else 1

    result = run_backfill(backend, args.state, database_id, args.daily_row_budget, args.start_after)
    print(f"Backfill: {result['rows_processed']} articles in {result['batches']} batches; "
          f"last_completed_id={result['last_completed_id']}; done={result['done']}")
    if result["budget_reached"]:
        print("سقف روزانهٔ این اجرا رسید؛ فردا با همان دستور ادامه دهید (ازسرگیری خودکار از فایل وضعیت).")
    if result["done"]:
        verification = verify_index(backend, finalize=args.finalize)
        print(json.dumps({"backfill": result, "verification": verification}, ensure_ascii=False, indent=2))
        return 0 if verification["ok"] else 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
