import importlib.util
import json
import os
import unittest
from pathlib import Path

os.environ.setdefault("CLOUDFLARE_ACCOUNT_ID", "test-account")
os.environ.setdefault("CLOUDFLARE_API_TOKEN", "test-token")

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"


def _load(name, filename):
    path = SCRIPTS / filename
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


importer = _load("legal_importer", "import_ekhtebar_corpus.py")
backfill = _load("fts_backfill", "backfill_legal_fts.py")

# نمونه‌های مشترک با تست JS در tests/legal-search-fts.test.js؛
# نرمال‌ساز JS و هر دو نرمال‌ساز پایتون باید دقیقاً همین خروجی را بدهند.
NORMALIZE_CASES = {
    "مَدنی قانونى تملك ۱۲۳": "مدنی قانونی تملک 123",
    "می‌شود": "می شود",
    "نیم‌فاصله": "نیم فاصله",
    "هركس بدون مجوز قانونى به جان ديگرى زيان برساند": "هرکس بدون مجوز قانونی به جان دیگری زیان برساند",
    "ماده ۱۰ مکرر": "ماده 10 مکرر",
    "  فاصله‌ها   زیاد  ": "فاصله ها زیاد",
    "": "",
}


class FtsNormalizerTests(unittest.TestCase):
    def test_importer_normalizer_matches_expected(self):
        for raw, expected in NORMALIZE_CASES.items():
            self.assertEqual(importer.normalize_persian_text(raw), expected, raw)

    def test_backfill_normalizer_matches_importer(self):
        for raw in list(NORMALIZE_CASES) + ["ماده ۱۳ قانون مدنی", "هزینه‌های مشترک ساختمان"]:
            self.assertEqual(backfill.normalize_persian_text(raw),
                             importer.normalize_persian_text(raw), raw)

    def test_normalizer_handles_none_and_digits(self):
        self.assertEqual(importer.normalize_persian_text(None), "")
        self.assertEqual(importer.normalize_persian_text("۱۲۳۴۵"), "12345")
        self.assertEqual(backfill.normalize_persian_text("۱۲۳۴۵"), "12345")


def _doc(**overrides):
    doc = {
        "slug": "test-law", "title": "قانون مسئولیت مدنی", "lawType": "law",
        "issuingAuthority": None, "approvedDate": None, "documentNumber": None,
        "documentDate": None, "subject": None, "sourceName": "اختبار",
        "sourceUrl": "https://www.ekhtebar.ir/x", "notes": "t",
        "officialSourceUrl": None, "discoverySourceUrl": None, "contentSha256": "a" * 64,
        "articles": [
            {"number": "۱", "heading": "",
             "body": "هركس بدون مجوز قانونى به جان ديگرى زيان برساند مسئول جبران خسارت است."},
            {"number": "۲", "heading": "",
             "body": "قرارداد وقتی منعقد می‌شود که طرفین توافق کنند."},
        ],
    }
    doc.update(overrides)
    return doc


class FtsNormStatementsTests(unittest.TestCase):
    def test_sql_for_appends_normalized_update(self):
        statements = importer.sql_for(_doc())
        norm_sql = [sql for sql, _ in statements if "legal_articles_search" in sql]
        self.assertEqual(len(norm_sql), 1)
        sql, params = [(s, p) for s, p in statements if "legal_articles_search" in s][0]
        self.assertIn("UPDATE legal_articles_search SET body_norm", sql)
        payload = json.loads(params[0])
        self.assertEqual(payload[0]["number"], "۱")
        self.assertEqual(payload[0]["norm"],
                         "هرکس بدون مجوز قانونی به جان دیگری زیان برساند مسئول جبران خسارت است.")
        self.assertEqual(payload[1]["norm"], "قرارداد وقتی منعقد می شود که طرفین توافق کنند.")
        self.assertEqual(params[1], "قانون مسئولیت مدنی")

    def test_sql_for_without_flag_has_no_norm_update(self):
        statements = importer.sql_for(_doc(), include_fts_norm=False)
        self.assertFalse(any("legal_articles_search" in sql for sql, _ in statements))

    def test_refresh_and_reparse_include_norm_update(self):
        refresh = importer.refresh_statements(_doc(contentSha256="b" * 64))
        self.assertTrue(any("legal_articles_search" in sql for sql, _ in refresh))
        reparse = importer.verified_reparse_statements(_doc(contentSha256="c" * 64))
        self.assertTrue(any("legal_articles_search" in sql for sql, _ in reparse))
        self.assertFalse(any("legal_articles_search" in sql
                             for sql, _ in importer.refresh_statements(
                                 _doc(contentSha256="b" * 64), include_fts_norm=False)))

    def test_norm_update_runs_on_sqlite_and_feeds_fts(self):
        import sqlite3

        db = sqlite3.connect(":memory:")
        migdir = Path(__file__).resolve().parents[1] / "worker" / "migrations"
        for name in ["0016_legal_reference_bank.sql", "0017_legal_article_status_and_relations.sql",
                     "0018_access_settings.sql", "0027_legal_document_metadata_and_sources.sql",
                     "0051_legal_articles_fts.sql"]:
            db.executescript((migdir / name).read_text(encoding="utf-8"))
        for sql, params in importer.sql_for(_doc()):
            # دستور نرمال‌سازی از جای‌نگهدارهای شماره‌دار (?1/?2/?3) استفاده می‌کند
            # چون payload باید به json_each برسد که در متن SQL جلوتر از بقیه نیست؛
            # بقیهٔ دستورها ? ساده دارند. (روی D1 هر دو شکل درست کار می‌کند.)
            if "?1" in sql:
                db.execute(sql, {str(i + 1): value for i, value in enumerate(params)})
            else:
                db.execute(sql, params)
        db.commit()
        row = db.execute("SELECT body_norm FROM legal_articles_search WHERE id=1").fetchone()
        self.assertEqual(row[0], "هرکس بدون مجوز قانونی به جان دیگری زیان برساند مسئول جبران خسارت است.")
        found = db.execute(
            "SELECT rowid FROM legal_articles_fts WHERE legal_articles_fts MATCH 'زیان'").fetchall()
        self.assertEqual(found, [(1,)])


if __name__ == "__main__":
    unittest.main()
