import importlib.util
import json
import os
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("CLOUDFLARE_ACCOUNT_ID", "test-account")
os.environ.setdefault("CLOUDFLARE_API_TOKEN", "test-token")
MODULE_PATH = Path(__file__).resolve().parents[1] / "scripts" / "import_ekhtebar_corpus.py"
SPEC = importlib.util.spec_from_file_location("legal_importer", MODULE_PATH)
importer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(importer)


class FakeResponse:
    def __init__(self, text):
        self.text = text


class LegalCorpusImporterTests(unittest.TestCase):
    def test_statute_title_with_internal_regulation_word_is_law(self):
        self.assertEqual(importer.classify("قانون آیین‌نامه داخلی مجلس شورای اسلامی"), "law")
        self.assertEqual(importer.classify("قانون اصلاح آیین نامه داخلی مجلس"), "law")

    def test_all_phase_covers_statutes_regulations_and_judicial_authorities(self):
        self.assertIn("treaty", importer.PHASE_TYPES["laws"])
        self.assertNotIn("bylaw", importer.PHASE_TYPES["laws"])
        self.assertIn("bylaw", importer.PHASE_TYPES["all"])
        self.assertIn("executive_regulation", importer.PHASE_TYPES["all"])
        self.assertIn("executive_circular", importer.PHASE_TYPES["all"])
        self.assertIn("judicial_advisory_opinion", importer.PHASE_TYPES["all"])
        self.assertIn("supreme_court_unified_precedent", importer.PHASE_TYPES["all"])
        self.assertIn("administrative_court_general_board", importer.PHASE_TYPES["all"])
        self.assertIn("judicial_decision", importer.PHASE_TYPES["all"])
        self.assertNotIn("judicial_advisory_opinion", importer.PHASE_TYPES["laws"])
        self.assertIn("judicial_advisory_opinion", importer.PHASE_TYPES["judicial"])

    def test_category_files_are_discovered_with_recursive_tree(self):
        fake = type("Response", (), {"json": lambda self: {"truncated": False, "tree": [
            {"type": "blob", "path": "data/laws/civil.md"},
            {"type": "blob", "path": "data/cats/آرا وحدت رویه/precedent.md"},
            {"type": "blob", "path": "data/cats/نظریه‌های مشورتی/opinion.md"},
            {"type": "blob", "path": "README.md"},
        ]}})()
        with patch.object(importer, "get", return_value=fake):
            files = importer.get_files()
        self.assertEqual(files, ["data/cats/آرا وحدت رویه/precedent.md", "data/cats/نظریه‌های مشورتی/opinion.md", "data/laws/civil.md"])

    def test_category_taxonomy_covers_ekhtebar_families(self):
        cases = [
            ("data/cats/آرا وحدت رویه/x.md", "رأی وحدت رویه شماره ۸۸۰", "supreme_court_unified_precedent"),
            ("data/cats/نظریه‌های مشورتی/x.md", "نظریه مشورتی اداره کل حقوقی", "judicial_advisory_opinion"),
            ("data/cats/آیین‌نامه‌ها/x.md", "آیین‌نامه نمونه", "bylaw"),
            ("data/cats/بخشنامه‌ها/x.md", "بخشنامه وزارت کشور", "executive_circular"),
            ("data/cats/آرای دیوان عدالت اداری/x.md", "رأی هیئت عمومی دیوان عدالت اداری", "administrative_court_general_board"),
            ("data/cats/مصوبات/x.md", "مصوبه هیئت وزیران", "executive_resolution"),
            ("data/cats/طرح و لایحه/x.md", "طرح اصلاح قانون", "bill"),
            ("data/cats/نظریه‌های رئیس مجلس/x.md", "نظر رئیس مجلس", "parliamentary_review_opinion"),
            ("data/cats/نشست‌های قضایی/x.md", "نشست قضایی", "judicial_session"),
            ("data/cats/رویه قضایی/x.md", "رأی دادگاه", "judicial_decision"),
            ("data/cats/سیاست‌های کلی/x.md", "سیاست کلی", "general_policies"),
        ]
        for path, title, expected in cases:
            self.assertEqual(importer.category_type(path, title), expected)

    def test_interpretive_laws_fatwas_and_expediency_resolutions_are_classified(self):
        cases = [
            ("قانون تفسیر ماده ۱۰ قانون مدنی", "interpretive_law"),
            ("استفساریه قانون مالیات‌های مستقیم", "interpretive_law"),
            ("مصوبه مجمع تشخیص مصلحت نظام", "expediency_council_resolution"),
            ("استفتاء درباره مسئله فقهی", "fatwa"),
        ]
        for title, expected in cases:
            self.assertEqual(importer.classify(title), expected)

    def test_expediency_council_category_uses_specific_resolution_type(self):
        self.assertEqual(
            importer.category_type("data/cats/مصوبات/example.md", "مصوبه مجمع تشخیص مصلحت نظام"),
            "expediency_council_resolution",
        )

    def test_interpretive_and_special_corpus_types_are_in_import_phases(self):
        self.assertIn("interpretive_law", importer.PHASE_TYPES["laws"])
        self.assertIn("expediency_council_resolution", importer.PHASE_TYPES["regulations"])
        self.assertIn("fatwa", importer.PHASE_TYPES["judicial"])
        self.assertIn("interpretive_law", importer.PHASE_TYPES["all"])
        self.assertIn("expediency_council_resolution", importer.PHASE_TYPES["all"])
        self.assertIn("fatwa", importer.PHASE_TYPES["all"])

    def test_full_text_judicial_opinion_is_not_split_into_fake_articles(self):
        markdown = """# نظریه مشورتی اداره کل حقوقی قوه قضائیه
> منبع: https://www.ekhtebar.ir/sample-opinion/

سؤال: متن پرسش حقوقی با جزئیات کافی برای آزمون استخراج از سند منتشرشده.

نظریه: پاسخ اداره کل حقوقی در خصوص تفسیر مقررات و آثار قانونی موضوع مورد سؤال به شرح زیر است."""
        with patch.object(importer, "get", return_value=FakeResponse(markdown)):
            doc, reason = importer.parse_doc("data/cats/نظریه‌های مشورتی/sample.md", {})
        self.assertIsNone(reason)
        self.assertEqual(doc["lawType"], "judicial_advisory_opinion")
        self.assertEqual(doc["articles"][0]["number"], "متن کامل")
        self.assertIn("نظریه:", doc["articles"][0]["body"])

    def test_specific_document_families_keep_precedence(self):
        self.assertEqual(importer.classify("رأی وحدت رویه دیوان عالی کشور"), "supreme_court_unified_precedent")
        self.assertEqual(importer.classify("رأی اصراری دیوان عالی کشور"), "supreme_court_insistence_precedent")
        self.assertEqual(importer.classify("رأی هیئت عمومی دیوان عدالت اداری"), "administrative_court_general_board")
        self.assertEqual(importer.classify("نظریه مشورتی اداره کل حقوقی قوه قضائیه"), "judicial_advisory_opinion")
        self.assertEqual(importer.classify("کنوانسیون حقوقی"), "treaty")

    def test_official_source_is_only_detected_when_direct_qavanin_or_gazette_link_exists(self):
        self.assertEqual(importer.find_official_source_url("https://www.ekhtebar.ir/law/"), "")
        self.assertEqual(importer.find_official_source_url("منبع: https://qavanin.ir/Law/TreeText/?IDS=123"), "https://qavanin.ir/Law/TreeText/?IDS=123")
        self.assertEqual(importer.find_official_source_url("https://www.rrk.ir/News/ShowNews.aspx?id=12"), "https://www.rrk.ir/News/ShowNews.aspx?id=12")
        unrelated_body = "\n".join(["# قانون نمونه", "متن ماده", *("متن" for _ in range(12)), "https://qavanin.ir/Law/TreeText/?IDS=456"])
        self.assertEqual(importer.find_official_source_url(unrelated_body), "")

    def test_article_heading_with_closing_parenthesis_is_parsed(self):
        markdown = "# قانون دریایی\nhttps://www.ekhtebar.ir/sample-law/\n\nماده ۱) شرایط تابعیت کشتی\nمتن ماده نخست"
        with patch.object(importer, "get", return_value=FakeResponse(markdown)):
            doc, reason = importer.parse_doc("data/laws/sample.md", {})
        self.assertIsNone(reason)
        self.assertEqual(doc["articles"][0]["number"], "1")
        self.assertIn("شرایط تابعیت کشتی", doc["articles"][0]["body"])

    def test_daily_change_detection_separates_new_changed_and_unchanged_documents(self):
        docs = [
            {"slug": "new-law", "contentSha256": "a" * 64},
            {"slug": "same-law", "contentSha256": "b" * 64},
            {"slug": "changed-law", "contentSha256": "c" * 64},
        ]
        existing = [
            {"slug": "same-law", "content_sha256": "b" * 64, "status": "needs_review", "protected_articles": 0},
            {"slug": "changed-law", "content_sha256": "d" * 64, "status": "needs_review", "protected_articles": 0},
            {"slug": "protected-law", "content_sha256": "e" * 64, "status": "verified", "protected_articles": 0},
            {"slug": "rehash-law", "content_sha256": None, "status": "needs_review", "protected_articles": 0},
        ]
        docs.extend([
            {"slug": "protected-law", "contentSha256": "f" * 64},
            {"slug": "rehash-law", "contentSha256": "g" * 64},
        ])
        new_docs, refreshable, verified_reparse, protected, unchanged = importer.partition_document_updates(docs, existing)
        self.assertEqual([doc["slug"] for doc in new_docs], ["new-law"])
        self.assertEqual([(doc["slug"], old_hash) for doc, old_hash in refreshable], [
            ("changed-law", "d" * 64), ("rehash-law", None)
        ])
        self.assertEqual([(doc["slug"], old_hash) for doc, old_hash in protected], [("protected-law", "e" * 64)])
        self.assertEqual(unchanged, 1)

    def test_database_audit_includes_unclassified_samples_and_official_link_coverage(self):
        # ممیزی حالا ۳ پرس‌وجو است: یک GROUP BY ترکیبی روی قوانین (جای ۴ اسکن
        # جداگانه)، شمارش مواد و نمونه‌های other؛ شکل گزارش بدون تغییر می‌ماند.
        responses = [
            [
                {"type": "law", "status": "verified", "has_official_link": 1, "is_ekhtebar_source": 0, "source_name": "DOTIC", "count": 2},
                {"type": "law", "status": "needs_review", "has_official_link": 0, "is_ekhtebar_source": 0, "source_name": "DOTIC", "count": 4},
                {"type": "other", "status": "needs_review", "has_official_link": 0, "is_ekhtebar_source": 0, "source_name": "DOTIC", "count": 4},
            ],
            [{"total": 20, "needs_review": 20}],
            [{"slug": "x", "title": "سند بدون عنوان", "source_url": "https://dotic.ir/x"}],
        ]
        with patch.object(importer, "d1_query", side_effect=responses) as query:
            audit = importer.audit_database()
        self.assertEqual(query.call_count, 3)
        self.assertEqual(audit["laws"], {"total": 10, "needs_review": 8, "verified": 2, "amended": 0, "repealed": 0, "ekhtebar_source": 0})
        self.assertEqual(audit["law_type_status"], [
            {"type": "law", "status": "needs_review", "count": 4},
            {"type": "law", "status": "verified", "count": 2},
            {"type": "other", "status": "needs_review", "count": 4},
        ])
        self.assertEqual(audit["official_links_by_type"], [
            {"type": "law", "total": 6, "with_official_link": 2},
            {"type": "other", "total": 4, "with_official_link": 0},
        ])
        self.assertEqual(audit["source_name_counts"], [{"source_name": "DOTIC", "count": 10}])
        self.assertEqual(audit["official_links_by_type"][0]["with_official_link"], 2)
        self.assertEqual(audit["source_name_counts"][0]["source_name"], "DOTIC")
        self.assertEqual(audit["other_document_samples"][0]["title"], "سند بدون عنوان")

    def test_database_audit_is_computed_once_per_run(self):
        # فراخوانی دوم audit_database باید همان نتیجهٔ کش‌شده را برگرداند و هیچ
        # پرس‌وجوی تازه‌ای (از جمله COUNT(*) روی کل جدول مواد) نزند.
        responses = [
            [
                {"type": "law", "status": "verified", "has_official_link": 1, "is_ekhtebar_source": 0, "source_name": "DOTIC", "count": 2},
                {"type": "law", "status": "needs_review", "has_official_link": 0, "is_ekhtebar_source": 0, "source_name": "DOTIC", "count": 4},
            ],
            [{"total": 20, "needs_review": 20}],
            [{"slug": "x", "title": "سند بدون عنوان", "source_url": "https://dotic.ir/x"}],
        ]
        importer._AUDIT_CACHE = None
        try:
            with patch.object(importer, "d1_query", side_effect=responses) as query:
                first = importer.audit_database()
                second = importer.audit_database()
            self.assertEqual(query.call_count, 3)
            self.assertIs(first, second)
            self.assertEqual(first["articles"], {"total": 20, "needs_review": 20})
        finally:
            importer._AUDIT_CACHE = None

    def test_daily_refresh_budget_defers_excess_articles_deterministically(self):
        docs = [
            ({"slug": "a", "articles": [{}] * 5}, "a"),
            ({"slug": "b", "articles": [{}] * 7}, "b"),
            ({"slug": "c", "articles": [{}] * 3}, "c"),
            ({"slug": "d", "articles": [{}] * 20}, "d"),
        ]
        selected, deferred, selected_count, deferred_count = importer.limit_refresh_batch(docs, 10)
        self.assertEqual([item[0]["slug"] for item in selected], ["a", "c"])
        self.assertEqual([item[0]["slug"] for item in deferred], ["b", "d"])
        self.assertEqual(selected_count, 8)
        self.assertEqual(deferred_count, 27)

    def test_refresh_budget_accepts_bare_verified_reparse_documents(self):
        # Verified budget reparse candidates reach limit_refresh_batch as bare
        # doc dicts (see main(): [doc for doc, _old_hash in verified_reparse_docs]).
        # Indexing one with [0] used to raise KeyError: 0 and crash the nightly
        # import before any D1 write.
        docs = [
            {"slug": "budget-a", "articles": [{}] * 5, "_existingArticleCount": 5},
            {"slug": "budget-b", "articles": [{}] * 7, "_existingArticleCount": 7},
            {"slug": "budget-c", "articles": [{}] * 3, "_existingArticleCount": 3},
        ]
        selected, deferred, selected_count, deferred_count = importer.limit_refresh_batch(docs, 10)
        self.assertEqual([doc["slug"] for doc in selected], ["budget-a", "budget-c"])
        self.assertEqual([doc["slug"] for doc in deferred], ["budget-b"])
        self.assertEqual(selected_count, 8)
        self.assertEqual(deferred_count, 7)

    def test_new_document_batch_has_its_own_daily_article_budget(self):
        docs = [
            {"slug": "a", "articles": [{}] * 2},
            {"slug": "b", "articles": [{}] * 4},
            {"slug": "c", "articles": [{}] * 3},
        ]
        selected, deferred, selected_count, deferred_count = importer.limit_new_batch(docs, 5)
        self.assertEqual([doc["slug"] for doc in selected], ["a", "c"])
        self.assertEqual([doc["slug"] for doc in deferred], ["b"])
        self.assertEqual(selected_count, 5)
        self.assertEqual(deferred_count, 4)

    def test_d1_daily_quota_errors_are_recognized_without_masking_other_errors(self):
        self.assertTrue(importer.is_d1_daily_write_quota_error(RuntimeError("HTTP 400 code 7500 daily row write limit")))
        self.assertTrue(importer.is_d1_daily_write_quota_error(RuntimeError("daily row write limit exceeded")))
        self.assertFalse(importer.is_d1_daily_write_quota_error(RuntimeError("database busy")))

    def test_same_hash_with_incomplete_article_rows_is_refreshed(self):
        doc = {
            "slug": "partially-imported", "contentSha256": "a" * 64,
            "lawType": "law", "sourceUrl": "https://www.ekhtebar.ir/law",
            "officialSourceUrl": None, "sourceName": "پایگاه خبری اختبار",
            "articles": [{"number": "1", "body": "الف"}, {"number": "2", "body": "ب"}],
        }
        row = {
            "slug": "partially-imported", "content_sha256": "a" * 64,
            "law_type": "law", "source_url": "https://www.ekhtebar.ir/law",
            "official_source_url": None, "source_name": "پایگاه خبری اختبار",
            "status": "needs_review", "protected_articles": 0, "existing_articles": 1,
        }
        new_docs, refreshable, verified_reparse, protected, unchanged = importer.partition_document_updates([doc], [row])
        self.assertEqual(new_docs, [])
        self.assertEqual(len(refreshable), 1)
        self.assertEqual(protected, [])
        self.assertEqual(unchanged, 0)
        self.assertEqual(doc["_existingArticleCount"], 1)

    def test_verified_document_with_incomplete_articles_is_queued_not_overwritten(self):
        doc = {
            "slug": "protected-partial", "contentSha256": "a" * 64,
            "lawType": "law", "sourceUrl": "https://www.ekhtebar.ir/law",
            "officialSourceUrl": None, "sourceName": "پایگاه خبری اختبار",
            "articles": [{"number": "1", "body": "الف"}, {"number": "2", "body": "ب"}],
        }
        row = {
            "slug": "protected-partial", "content_sha256": "a" * 64,
            "law_type": "law", "source_url": "https://www.ekhtebar.ir/law",
            "official_source_url": None, "source_name": "پایگاه خبری اختبار",
            "status": "verified", "protected_articles": 1, "existing_articles": 1,
        }
        _, refreshable, verified_reparse, protected, unchanged = importer.partition_document_updates([doc], [row])
        self.assertEqual(refreshable, [])
        self.assertEqual(len(protected), 1)
        self.assertEqual(unchanged, 0)

    def test_refresh_splits_documents_larger_than_one_d1_batch(self):
        doc = {
            "slug": "large-refresh", "title": "قانون نمونه", "lawType": "law",
            "sourceName": "پایگاه خبری اختبار", "sourceUrl": "https://www.ekhtebar.ir/law",
            "officialSourceUrl": None, "notes": "test", "contentSha256": "a" * 64,
            "articles": [{"number": str(i), "heading": f"ماده {i}", "body": "متن " + str(i)} for i in range(5000)],
        }
        calls = []
        class FakeD1Response:
            status_code = 200
            def __init__(self, batch): self.batch = batch
            def json(self):
                return {"success": True, "result": [
                    {"success": True, "meta": {"changes": 50 if item["sql"].startswith("INSERT INTO legal_articles") else 1}}
                    for item in self.batch
                ]}
        def fake_post(url, **kwargs):
            batch = kwargs["json"]["batch"]
            calls.append(len(batch))
            return FakeD1Response(batch)
        with patch.object(importer.requests, "post", side_effect=fake_post):
            stats = importer.refresh_unverified_documents([(doc, "b" * 64)])
        self.assertGreater(len(calls), 1)
        self.assertTrue(all(count <= 90 for count in calls))
        self.assertEqual(stats["documents_updated"], 1)
        self.assertEqual(stats["articles_inserted"], 5000)
        self.assertEqual(stats["skipped_large"], 0)

    def test_metadata_only_changes_trigger_refresh_or_protected_review(self):
        doc = {
            "slug": "reclassified-law",
            "contentSha256": "a" * 64,
            "lawType": "interpretive_law",
            "sourceUrl": "https://qavanin.ir/Law/TreeText/?IDS=123",
            "officialSourceUrl": "https://qavanin.ir/Law/TreeText/?IDS=123",
            "sourceName": "سامانه ملی قوانین و مقررات",
        }
        refreshable_rows = [{
            "slug": "reclassified-law", "content_sha256": "a" * 64,
            "law_type": "law", "source_url": "https://www.ekhtebar.ir/old",
            "official_source_url": None, "source_name": "اختبار",
            "status": "needs_review", "protected_articles": 0,
        }]
        new_docs, refreshable, verified_reparse, protected, unchanged = importer.partition_document_updates([doc], refreshable_rows)
        self.assertEqual(new_docs, [])
        self.assertEqual(len(refreshable), 1)
        self.assertEqual(protected, [])
        self.assertEqual(unchanged, 0)

        verified_rows = [{**refreshable_rows[0], "status": "verified"}]
        _, refreshable, verified_reparse, protected, unchanged = importer.partition_document_updates([doc], verified_rows)
        self.assertEqual(refreshable, [])
        self.assertEqual(len(protected), 1)
        self.assertEqual(unchanged, 0)

    def test_document_fingerprint_changes_when_classification_or_source_changes(self):
        base = {
            "contentSha256": "a" * 64, "lawType": "law",
            "sourceUrl": "https://www.ekhtebar.ir/law",
            "officialSourceUrl": "", "sourceName": "اختبار",
        }
        self.assertNotEqual(
            importer.document_fingerprint(base),
            importer.document_fingerprint({**base, "lawType": "interpretive_law"}),
        )
        self.assertNotEqual(
            importer.document_fingerprint(base),
            importer.document_fingerprint({**base, "officialSourceUrl": "https://qavanin.ir/law"}),
        )

    def test_automatic_updates_preserve_verified_documents_and_refresh_only_unverified(self):
        migration = (MODULE_PATH.parent.parent / "worker" / "migrations" / "0039_legal_document_update_queue.sql").read_text(encoding="utf-8")
        self.assertIn("proposed_payload_json", migration)
        self.assertIn("previous_sha256", migration)
        self.assertIn("UNIQUE(slug, proposed_sha256)", migration)
        self.assertIn("DEFAULT 'needs_review'", migration)
        statements = importer.refresh_statements({
            "slug":"sample-law","title":"قانون نمونه","lawType":"law","sourceName":"اختبار",
            "sourceUrl":"https://www.ekhtebar.ir/sample/","notes":"needs review",
            "officialSourceUrl":"","discoverySourceUrl":"https://www.ekhtebar.ir/sample/",
            "contentSha256":"a"*64,"articles":[{"number":"1","heading":"ماده ۱","body":"متن"}]
        })
        combined = "\n".join(sql for sql,_ in statements)
        self.assertIn("INSERT INTO legal_document_versions", combined)
        self.assertIn("INSERT INTO legal_article_versions", combined)
        self.assertIn("automatic_source_refresh", combined)
        self.assertIn("status='needs_review'", combined)
        self.assertIn("NOT EXISTS", combined)
        self.assertIn("p.status IN ('verified','amended','repealed')", combined)
        self.assertIn("review_status='accepted'", combined)

    def test_priority_coverage_distinguishes_present_missing_and_repealed(self):
        manifest = {
            "documents": [
                {"key": "civil", "title": "قانون مدنی", "aliases": ["قانون مدنی"]},
                {"key": "civil-procedure", "title": "قانون آیین دادرسی مدنی", "aliases": ["قانون آیین دادرسی مدنی"]},
                {"key": "cheque", "title": "قانون صدور چک", "aliases": ["قانون صدور چک"]},
            ]
        }
        docs = [
            {"title": "قانون مدنی", "slug": "civil", "lawType": "law"},
            {"title": "قانون صدور چک منسوخ", "slug": "old-cheque", "lawType": "law"},
        ]
        audit = importer.priority_coverage(docs, manifest)
        self.assertEqual(audit["present_in_source_mirror"], 1)
        self.assertEqual(audit["missing_from_source_mirror"], 2)
        self.assertEqual(audit["verified"], 1)
        self.assertEqual(audit["documents"][1]["status"], "missing_from_source_mirror")

    def test_priority_coverage_distinguishes_indexed_from_unparsed(self):
        manifest = {"documents":[{"key":"civil","title":"قانون مدنی","domain":"civil"}]}
        audit = importer.priority_coverage([],manifest,["قانون مدنی"])
        self.assertEqual(audit["present_in_source_mirror"],1)
        self.assertEqual(audit["parsed_in_source_mirror"],0)
        self.assertEqual(audit["indexed_not_parsed"],1)
        self.assertEqual(audit["documents"][0]["status"],"indexed_not_parsed")

    def test_empty_auto_refresh_stats_include_archive_counters(self):
        stats = importer.refresh_unverified_documents([])
        self.assertEqual(stats["documents_updated"],0)
        self.assertEqual(stats["versions_archived"],0)
        self.assertEqual(stats["articles_archived"],0)

    def test_priority_coverage_reports_domain_breakdown(self):
        manifest = {
            "documents": [
                {"key": "civil", "title": "قانون مدنی", "domain": "civil", "priority": "core"},
                {"key": "tax", "title": "قانون مالیات‌های مستقیم", "domain": "tax", "priority": "extended"},
            ]
        }
        docs = [{"title": "قانون مدنی", "slug": "civil", "lawType": "law"}]
        audit = importer.priority_coverage(docs, manifest)
        self.assertEqual(audit["by_domain"]["civil"]["present_in_source_mirror"], 1)
        self.assertEqual(audit["by_domain"]["tax"]["missing_from_source_mirror"], 1)
        self.assertEqual(audit["by_domain"]["civil"]["verified"], 1)
        self.assertEqual(audit["by_domain"]["tax"]["verified"], 0)

    def test_expanded_manifest_has_broad_domain_coverage(self):
        manifest_path = MODULE_PATH.parent / "legal_priority_documents.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        keys = {item["key"] for item in manifest["documents"]}
        domains = {item.get("domain") for item in manifest["documents"]}
        self.assertGreaterEqual(len(keys), 170)
        self.assertGreaterEqual(len(domains), 15)
        self.assertTrue({"tax-direct", "vat", "official-registration-transactions", "landlord-1356", "landlord-1362", "landlord-1376", "patents", "clean-air"} <= keys)

    def test_priority_manifest_has_core_litigation_statutes(self):
        manifest_path = MODULE_PATH.parent / "legal_priority_documents.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        keys = {item["key"] for item in manifest["documents"]}
        self.assertTrue({"civil-code", "civil-procedure", "criminal-code-1392", "criminal-procedure", "civil-enforcement", "financial-judgments", "cheques", "family-protection", "housing-market-regulation", "taxpayer-obligations", "spy-and-hostile-cooperation", "drone-regulation-act", "iran-russia-strategic-treaty"} <= keys)


    def test_ekhtebar_documents_are_imported_as_academy_approved_and_verified(self):
        markdown = "# قانون نمونه\nhttps://www.ekhtebar.ir/sample-law/\n\nماده ۱\nمتن ماده نخست"
        with patch.object(importer, "get", return_value=FakeResponse(markdown)):
            doc, reason = importer.parse_doc("data/laws/sample.md", {})
        self.assertIsNone(reason)
        self.assertEqual(doc["sourceName"], "پایگاه خبری اختبار (منبع مورد تأیید آکادمی)")
        self.assertIn("مورد تأیید قرار گرفته", doc["notes"])
        statements = importer.sql_for(doc)
        self.assertIn("'verified'", statements[0][0])
        article_sql = "\n".join(sql for sql, _ in statements if "INSERT OR IGNORE INTO legal_articles" in sql)
        self.assertIn("'verified'", article_sql)
        self.assertNotIn("'needs_review'", article_sql)

    def test_existing_ekhtebar_approval_migration_does_not_approve_research_snapshot(self):
        migration = (MODULE_PATH.parent.parent / "worker" / "migrations" / "0043_approve_academy_trusted_legal_sources.sql").read_text(encoding="utf-8")
        self.assertIn("source_name LIKE 'پایگاه خبری اختبار%'", migration)
        self.assertIn("سامانه ملی قوانین و مقررات / روزنامه رسمی", migration)
        self.assertIn("status='verified'", migration)
        self.assertNotIn("پیکره پژوهشی قوانین ایران", migration)


    def test_category_type_normalizes_heiat_spelling_for_administrative_general_board(self):
        self.assertEqual(
            importer.category_type("data/cats/آرای دیوان عدالت اداری/x.md", "رأی شماره ۱۳۵۴ مورخ ۱۳۹۵/۱۲/۱۷ هیأت عمومی دیوان عدالت اداری"),
            "administrative_court_general_board",
        )

    def test_document_metadata_extraction_uses_only_explicit_values(self):
        lines = [
            "# رأی شماره ۱۳۵۴ مورخ ۱۳۹۵/۱۲/۱۷ هیأت عمومی دیوان عدالت اداری",
            "تاریخ دادنامه: ۱۳۹۵/۱۲/۱۷",
            "شماره دادنامه: ۱۳۵۴",
            "با موضوع: ابطال قسمتی از تعرفه عوارض محلی",
            "مرجع رسیدگی: هیأت عمومی دیوان عدالت اداری",
        ]
        metadata = importer.extract_document_metadata(lines[0][2:], lines, "administrative_court_general_board")
        self.assertEqual(metadata["documentNumber"], "1354")
        self.assertEqual(metadata["documentDate"], "1395/12/17")
        self.assertEqual(metadata["issuingAuthority"], "هیئت عمومی دیوان عدالت اداری")
        self.assertEqual(metadata["subject"], "ابطال قسمتی از تعرفه عوارض محلی")
        self.assertIsNone(metadata["approvedDate"])

    def test_metadata_backfill_updates_only_verified_documents_with_unchanged_text(self):
        doc = {
            "slug":"board-1354","contentSha256":"a"*64,"lawType":"administrative_court_general_board",
            "issuingAuthority":"هیئت عمومی دیوان عدالت اداری","approvedDate":None,
            "documentNumber":"1354","documentDate":"1395/12/17","subject":"ابطال تعرفه عوارض",
        }
        rows = [{
            "slug":"board-1354","content_sha256":"a"*64,"status":"verified",
            "law_type":"administrative_court_decision","issuing_authority":None,
            "approved_date":None,"document_number":None,"document_date":None,"subject":None,
        }]
        statements = importer.build_metadata_update_statements([doc], rows)
        self.assertEqual(len(statements), 1)
        sql, params = statements[0]
        self.assertIn("UPDATE legal_laws SET", sql)
        self.assertIn("status IN ('verified','amended','repealed')", sql)
        self.assertEqual(params[-2:], ["board-1354", "a"*64])
        self.assertNotIn("body", sql)

    def test_metadata_backfill_skips_changed_or_unapproved_source_text(self):
        doc = {"slug":"board-1354","contentSha256":"a"*64,"lawType":"law","documentNumber":"12"}
        changed = [{"slug":"board-1354","content_sha256":"b"*64,"status":"verified"}]
        unapproved = [{"slug":"board-1354","content_sha256":"a"*64,"status":"needs_review"}]
        self.assertEqual(importer.build_metadata_update_statements([doc], changed), [])
        self.assertEqual(importer.build_metadata_update_statements([doc], unapproved), [])

    def test_new_documents_store_explicit_metadata_in_legal_laws(self):
        doc = {
            "slug":"board-1354","title":"رأی شماره ۱۳۵۴","lawType":"administrative_court_general_board",
            "issuingAuthority":"هیئت عمومی دیوان عدالت اداری","approvedDate":None,
            "documentNumber":"1354","documentDate":"1395/12/17","subject":"ابطال تعرفه",
            "sourceName":"پایگاه خبری اختبار (منبع مورد تأیید آکادمی)",
            "sourceUrl":"https://www.ekhtebar.ir/example","notes":"test",
            "officialSourceUrl":None,"discoverySourceUrl":"https://www.ekhtebar.ir/example",
            "contentSha256":"a"*64,"articles":[{"number":"متن کامل","heading":"رأی","body":"متن"}],
        }
        statements = importer.sql_for(doc)
        sql = statements[0][0]
        for field in ["issuing_authority","document_number","document_date","subject"]:
            self.assertIn(field, sql)
        self.assertIn("'1354'", sql)
        self.assertIn("'1395/12/17'", sql)


    def test_metadata_extraction_uses_only_header_and_normalizes_heiat_vaziran(self):
        lines = [
            "# لایحه قانونی ملی شدن جنگل ها",
            "> منبع: https://www.ekhtebar.ir/example/",
            "مصوب ۱۳۴۱/۱۰/۲۷ هیات وزیران",
            "ماده یکم",
            "متن ماده نخست",
        ] + [f"سطر {i}" for i in range(20)] + ["تصویب نامه شماره ۲۴۳۲/۱۲ مورخ ۱۳۹۹/۰۹/۱۳"]
        metadata = importer.extract_document_metadata(lines[0][2:], lines, "executive_resolution")
        self.assertEqual(metadata["issuingAuthority"], "هیئت وزیران")
        self.assertEqual(metadata["approvedDate"], "1341/10/27")
        self.assertIsNone(metadata["documentNumber"])
        self.assertEqual(metadata["documentDate"], "1341/10/27")

    def test_duplicate_source_records_prefer_clean_title_over_concatenated_title(self):
        clean = {
            "slug":"same-source","sourcePath":"data/cats/آیین‌نامه‌ها/clean.md",
            "title":"آیین نامه اجرایی انتخابات شوراهای اسلامی روستا و بخش",
            "articles":[{"body":"متن ماده " * 20}],
        }
        merged = {
            "slug":"same-source","sourcePath":"data/laws/merged.md",
            "title":"آیین نامه اجرایی انتخابات شوراهای اسلامی روستا و بخشآیین نامه اجرایی انتخابات شوراهای اسلامی شهرستان استان آیین نامه اجرایی ماده ۸۰",
            "articles":[{"body":"متن ماده " * 200}],
        }
        selected, duplicates = importer.deduplicate_documents([merged, clean])
        self.assertEqual(len(selected), 1)
        self.assertEqual(selected[0]["sourcePath"], clean["sourcePath"])
        self.assertEqual(duplicates[0]["discardedSourcePath"], merged["sourcePath"])

    def test_duplicate_source_records_prefer_primary_law_file_when_quality_is_equal(self):
        law = {"slug":"same","sourcePath":"data/laws/قانون-مدنی.md","title":"قانون مدنی","articles":[{"body":"متن"}]}
        category = {"slug":"same","sourcePath":"data/cats/قوانین/قانون-مدنی.md","title":"قانون مدنی","articles":[{"body":"متن"}]}
        selected, _ = importer.deduplicate_documents([category, law])
        self.assertEqual(selected[0]["sourcePath"], law["sourcePath"])


    def test_metadata_extraction_ignores_cited_precedent_numbers(self):
        title = "آیین نامه اجرایی تبصره (۳) الحاقی ماده (۹) قانون افزایش بهره وری"
        lines = [
            "# " + title,
            "مصوب ۱۳۹۴/۴/۷ هیات وزیران",
            "مستندات مرتبط: رای وحدت رویه شماره ۸۰۱ مورخ ۱۳۹۹/۷/۲۲ هیات عمومی دیوان عالی کشور",
        ]
        metadata = importer.extract_document_metadata(title, lines, "bylaw")
        self.assertEqual(metadata["issuingAuthority"], "هیئت وزیران")
        self.assertEqual(metadata["approvedDate"], "1394/4/7")
        self.assertEqual(metadata["documentDate"], "1394/4/7")
        self.assertIsNone(metadata["documentNumber"])
        self.assertTrue(metadata["approvalDateExplicit"])
        self.assertFalse(metadata["documentNumberExplicit"])

    def test_metadata_extraction_reads_cabinet_session_date_and_tariff_number(self):
        title = "آیین نامه شورای عالی امور ایرانیان خارج از کشور"
        session = importer.extract_document_metadata(
            title,
            ["# " + title, "هیئت وزیران در جلسه ۱۴۰۳/۹/۱۴ ... تصویب کرد"],
            "bylaw",
        )
        self.assertEqual(session["issuingAuthority"], "هیئت وزیران")
        self.assertEqual(session["approvedDate"], "1403/9/14")
        tariff = importer.extract_document_metadata(
            "تعرفه دستمزد کارشناسان رسمی دادگستری",
            ["# تعرفه دستمزد کارشناسان رسمی دادگستری",
             "مصوبه شماره ۱۰۰/۲۲۸۰۰۹/۹۰۰۰ مورخ ۱۳۹۸/۱۲/۲۵ رئیس قوه قضاییه"],
            "executive_resolution",
        )
        self.assertEqual(tariff["documentNumber"], "100/228009/9000")
        self.assertEqual(tariff["documentDate"], "1398/12/25")
        self.assertEqual(tariff["issuingAuthority"], "رئیس قوه قضائیه")

    def test_metadata_backfill_clears_a_number_not_explicitly_attached_to_document(self):
        doc = {
            "slug":"bylaw-801","contentSha256":"a"*64,"lawType":"bylaw",
            "issuingAuthority":"هیئت وزیران","approvedDate":"1394/4/7",
            "documentNumber":None,"documentDate":"1394/4/7","subject":None,
            "approvalDateExplicit":True,"documentNumberExplicit":False,
        }
        rows = [{
            "slug":"bylaw-801","content_sha256":"a"*64,"status":"verified",
            "law_type":"bylaw","issuing_authority":"مجلس شورای اسلامی",
            "approved_date":None,"document_number":"801","document_date":None,"subject":None,
        }]
        statements = importer.build_metadata_update_statements([doc], rows)
        self.assertEqual(len(statements), 1)
        sql, params = statements[0]
        self.assertIn("document_number=?", sql)
        self.assertIn(None, params)
        self.assertIn("هیئت وزیران", params)

    def test_category_type_does_not_call_every_record_in_unified_precedent_folder_a_precedent(self):
        self.assertEqual(
            importer.category_type("data/cats/آرا وحدت رویه/x.md", "عدم درج حق الوکاله موجب رد شکایت نیست"),
            "judicial_decision",
        )
        self.assertEqual(
            importer.category_type("data/cats/آرای دیوان عدالت اداری/x.md", "رأی وحدت رویه شماره ۱۲۳ هیأت عمومی دیوان عدالت اداری"),
            "administrative_court_unified_precedent",
        )
        self.assertEqual(
            importer.category_type("data/cats/مصوبات/x.md", "قانون ماده واحده تمدید مهلت اجرای آزمایشی"),
            "law",
        )

    def test_footer_cleanup_removes_related_links_not_legal_text(self):
        forest = "متن ماده چهاردهم\n### تازه های قوانین-\n- خبر مرتبط"
        self.assertEqual(importer.strip_source_footer(forest), "متن ماده چهاردهم")
        extension = "متن ماده واحده\nقانون ثبت اختراعات، طرح های صنعتی و علایم تجاری مصوب ۱۳۸۶/۱۱/۳ را اینجا بخوانید\nپیش از این مدت اجرا تمدید شد"
        self.assertEqual(importer.strip_source_footer(extension), "متن ماده واحده")

    def test_duplicate_source_selection_uses_matching_judicial_category(self):
        title = "عدم درج حق الوکاله موجب رد شکایت نیست"
        bad = {"slug":"decision","sourcePath":"data/cats/آرا وحدت رویه/x.md","title":title,
               "articles":[{"body":"رأی درباره حق الوکاله"}]}
        good = {"slug":"decision","sourcePath":"data/cats/آرای دیوان عدالت اداری/x.md","title":title,
                "articles":[{"body":"رأی دیوان عدالت اداری درباره حق الوکاله"}]}
        selected, _ = importer.deduplicate_documents([bad, good])
        self.assertEqual(selected[0]["sourcePath"], good["sourcePath"])


    def test_audit_correction_migration_archives_and_fixes_known_metadata_errors(self):
        migration_path = Path(__file__).resolve().parents[1] / "worker" / "migrations" / "0044_legal_bank_audit_corrections.sql"
        migration = migration_path.read_text(encoding="utf-8")
        for slug in [
            "ekhtebar-0f5dfb70d069db51ef5b",
            "ekhtebar-2081c383a6bd01f37c29",
            "ekhtebar-44a0d43b790c7706a135",
            "ekhtebar-586bc1a4a685325124c2",
            "ekhtebar-7df947f41fa4c93f95e8",
            "ekhtebar-a1bb8cc7c82a1c098f7d",
        ]:
            self.assertIn(slug, migration)
        self.assertIn("INSERT OR IGNORE INTO legal_document_versions", migration)
        self.assertIn("INSERT OR IGNORE INTO legal_article_versions", migration)
        self.assertIn("document_number=NULL", migration)
        self.assertIn("document_number='100/228009/9000'", migration)
        self.assertIn("law_type='executive_resolution'", migration)
        self.assertIn("law_type='law'", migration)
        self.assertIn("review_status='accepted'", migration)
        self.assertIn("### تازه های قوانین-", migration)


    def test_priority_title_normalization_handles_arabic_letter_variants_and_punctuation(self):
        self.assertEqual(
            importer.normalize_title("قانون تملك آپارتمان‌ها"),
            importer.normalize_title("قانون تملک آپارتمان ها"),
        )
        self.assertEqual(
            importer.normalize_title("آیین‌نامه اجرای مفاد اسناد رسمی لازم‌الاجراء"),
            importer.normalize_title("آیین نامه اجرای مفاد اسناد رسمی لازم الاجرا"),
        )

    def test_source_title_uses_specific_heading_and_approval_date_for_collections(self):
        property_title = importer.extract_source_title([
            "# قانون تملک آپارتمآن‌ها",
            "مستندات مرتبط",
            "## قانون تملک آپارتمان‌ها",
            "مصوب ۱۳۴۳/۱۲/۱۶ با آخرین اصلاحات",
        ])
        self.assertEqual(property_title, "قانون تملک آپارتمان‌ها مصوب ۱۳۴۳/۱۲/۱۶")
        landlord_title = importer.extract_source_title([
            "# قوانین و مقررات روابط موجر و مستاجر",
            "مستندات مرتبط",
            "## قانون روابط موجر و مستأجر",
            "مصوب ۱۳۵۶/۰۵/۰۲",
        ])
        self.assertEqual(landlord_title, "قانون روابط موجر و مستأجر مصوب ۱۳۵۶/۰۵/۰۲")

    def test_priority_coverage_distinguishes_laws_with_same_title_by_approval_date(self):
        docs = [
            {"slug":"landlord-1356","title":"قانون روابط موجر و مستأجر مصوب ۱۳۵۶/۰۵/۰۲",
             "lawType":"law","approvedDate":"1356/05/02"},
            {"slug":"landlord-1362","title":"قانون روابط موجر و مستأجر مصوب ۱۳۶۲/۲/۱۳",
             "lawType":"law","approvedDate":"1362/2/13"},
        ]
        manifest = {"documents":[
            {"key":"landlord-1356","title":"قانون روابط موجر و مستأجر مصوب ۱۳۵۶",
             "aliases":["قانون روابط موجر و مستاجر"],"approved_date":"1356/05/02","domain":"civil"},
            {"key":"landlord-1362","title":"قانون روابط موجر و مستأجر مصوب ۱۳۶۲",
             "aliases":["قانون روابط موجر و مستاجر"],"approved_date":"1362/2/13","domain":"civil"},
        ]}
        report = importer.priority_coverage(docs, manifest)
        self.assertEqual(report["parsed_in_source_mirror"], 2)
        self.assertEqual(report["documents"][0]["matches"][0]["slug"], "landlord-1356")
        self.assertEqual(report["documents"][1]["matches"][0]["slug"], "landlord-1362")

    def test_budget_law_article_and_tabasareh_headings_are_separated(self):
        self.assertIsNotNone(importer.ARTICLE.match("ماده واحده- بودجه سال ۱۴۰۴ کل کشور"))
        match = importer.BUDGET_CLAUSE.match("#### تبصره ۱- عوارض و مالیات")
        self.assertIsNotNone(match)
        self.assertEqual(match.group(2), "۱")
        self.assertEqual(match.group(3), "عوارض و مالیات")


    def test_priority_title_repair_migration_archives_three_records(self):
        migration_path = Path(__file__).resolve().parents[1] / "worker" / "migrations" / "0045_legal_priority_title_and_date_repairs.sql"
        migration = migration_path.read_text(encoding="utf-8")
        for slug in [
            "ekhtebar-4fce32170913c33de8b0",
            "ekhtebar-e253306b7990efc52de7",
            "ekhtebar-a7b77d302bf6371f0114",
        ]:
            self.assertIn(slug, migration)
        self.assertIn("INSERT OR IGNORE INTO legal_document_versions", migration)
        self.assertIn("INSERT OR IGNORE INTO legal_article_versions", migration)
        self.assertIn("مجلس شورای ملی", migration)
        self.assertIn("مجلس شورای اسلامی", migration)
        self.assertIn("قانون تملک آپارتمان‌ها مصوب ۱۳۴۳/۱۲/۱۶", migration)


    def test_verified_ekhtebar_budget_resegmentation_is_safe_only_with_same_source_hash(self):
        source_name = "پایگاه خبری اختبار (منبع مورد تأیید آکادمی)"
        doc = {
            "slug":"budget-1404","title":"قانون بودجه سال ۱۴۰۴ کل کشور",
            "contentSha256":"a"*64,"lawType":"law","sourceName":source_name,
            "sourceUrl":"https://www.ekhtebar.ir/budget-1404","officialSourceUrl":None,
            "articles":[{"number":"واحده","heading":"ماده واحده","body":"متن"},
                        {"number":"تبصره 1","heading":"تبصره 1","body":"تبصره"}],
        }
        row = {
            "slug":"budget-1404","content_sha256":"a"*64,"status":"verified",
            "source_url":"https://www.ekhtebar.ir/budget-1404","official_source_url":None,
            "source_name":source_name,"existing_articles":1,"protected_articles":1,"verified_articles":1,
        }
        new_docs, refreshable, reparse, protected, unchanged = importer.partition_document_updates([doc],[row])
        self.assertEqual(new_docs, [])
        self.assertEqual(refreshable, [])
        self.assertEqual(len(reparse), 1)
        self.assertEqual(protected, [])
        self.assertEqual(unchanged, 0)
        self.assertEqual(doc["_existingArticleCount"], 1)

        changed_hash = {**doc,"contentSha256":"b"*64}
        _, _, reparse_changed, protected_changed, _ = importer.partition_document_updates([changed_hash],[row])
        self.assertEqual(reparse_changed, [])
        self.assertEqual(len(protected_changed), 1)

        non_budget = {**doc,"title":"قانون نمونه"}
        _, _, reparse_non_budget, protected_non_budget, _ = importer.partition_document_updates([non_budget],[row])
        self.assertEqual(reparse_non_budget, [])
        self.assertEqual(len(protected_non_budget), 1)

    def test_verified_reparse_archives_document_and_articles_before_replacing_them(self):
        doc = {
            "slug":"budget-1404","contentSha256":"a"*64,
            "articles":[{"number":"واحده","heading":"ماده واحده","body":"متن"},
                        {"number":"تبصره 1","heading":"تبصره 1","body":"تبصره"}],
        }
        statements = importer.verified_reparse_statements(doc)
        sql = "\\n".join(statement for statement, _params in statements)
        self.assertIn("INSERT OR IGNORE INTO legal_document_versions", sql)
        self.assertIn("INSERT OR IGNORE INTO legal_article_versions", sql)
        self.assertIn("DELETE FROM legal_articles", sql)
        self.assertIn("INSERT INTO legal_articles", sql)
        self.assertIn("review_status='accepted'", sql)
        self.assertIn("parser_resegmentation", sql)

    def test_parse_doc_extracts_title_and_article_without_network(self):
        markdown = "# قانون نمونه\nhttps://www.ekhtebar.ir/sample-law/\n\nماده ۱\nمتن ماده نخست"
        with patch.object(importer, "get", return_value=FakeResponse(markdown)):
            doc, reason = importer.parse_doc("data/laws/sample.md", {})
        self.assertIsNone(reason)
        self.assertEqual(doc["title"], "قانون نمونه")
        self.assertEqual(doc["lawType"], "law")
        self.assertEqual(doc["officialSourceUrl"], "")
        self.assertEqual(doc["discoverySourceUrl"], "https://www.ekhtebar.ir/sample-law/")
        self.assertEqual(doc["sourceUrl"], "https://www.ekhtebar.ir/sample-law/")
        self.assertEqual(len(doc["contentSha256"]), 64)
        self.assertEqual(len(doc["articles"]), 1)
        self.assertEqual(doc["articles"][0]["number"], "1")
        self.assertIn("متن ماده نخست", doc["articles"][0]["body"])

    def test_staged_change_detection_reads_article_counts_only_for_changed_documents(self):
        approved = "پایگاه خبری اختبار (منبع مورد تأیید آکادمی)"
        law_rows = [
            {"slug": "same-law", "content_sha256": "b" * 64, "status": "verified",
             "law_type": "law", "source_url": "https://e.test/same", "official_source_url": None,
             "source_name": "منبع یک", "issuing_authority": None, "approved_date": None,
             "document_number": None, "document_date": None, "subject": None},
            {"slug": "changed-law", "content_sha256": "d" * 64, "status": "needs_review",
             "law_type": "law", "source_url": "https://e.test/changed", "official_source_url": None,
             "source_name": "منبع یک", "issuing_authority": None, "approved_date": None,
             "document_number": None, "document_date": None, "subject": None},
            {"slug": "budget-law", "content_sha256": "e" * 64, "status": "verified",
             "law_type": "law", "source_url": "https://e.test/budget", "official_source_url": None,
             "source_name": approved, "issuing_authority": None, "approved_date": None,
             "document_number": None, "document_date": None, "subject": None},
        ]
        docs = [
            {"slug": "same-law", "contentSha256": "b" * 64, "title": "قانون یکسان",
             "lawType": "law", "sourceUrl": "https://e.test/same", "officialSourceUrl": None,
             "sourceName": "منبع یک", "articles": [{"number": "۱", "body": "متن"}]},
            {"slug": "changed-law", "contentSha256": "c" * 64, "title": "قانون تغییریافته",
             "lawType": "law", "sourceUrl": "https://e.test/changed", "officialSourceUrl": None,
             "sourceName": "منبع یک", "articles": [{"number": "۱", "body": "متن نو"}]},
            {"slug": "budget-law", "contentSha256": "e" * 64, "title": "قانون بودجه سال ۱۴۰۴",
             "lawType": "law", "sourceUrl": "https://e.test/budget", "officialSourceUrl": None,
             "sourceName": approved,
             "articles": [{"number": "۱", "body": "الف"}, {"number": "۲", "body": "ب"}, {"number": "۳", "body": "ج"}]},
            {"slug": "new-law", "contentSha256": "a" * 64, "title": "قانون تازه",
             "lawType": "law", "sourceUrl": "https://e.test/new", "officialSourceUrl": None,
             "sourceName": "منبع یک", "articles": [{"number": "۱", "body": "متن"}]},
        ]
        counts = {
            "changed-law": {"slug": "changed-law", "protected_articles": 0, "verified_articles": 0, "existing_articles": 1},
            "budget-law": {"slug": "budget-law", "protected_articles": 2, "verified_articles": 2, "existing_articles": 2},
        }
        calls = []

        def fake_query(sql, params=None):
            calls.append(sql)
            if "LEFT JOIN legal_articles" in sql:
                return [dict(counts[slug]) for slug in (params or []) if slug in counts]
            return [dict(row) for row in law_rows]

        with patch.object(importer, "d1_query", side_effect=fake_query):
            rows = importer.load_existing_rows(docs)
        # فقط یک پرس‌وجوی شمارش مواد (دسته‌ای) برای اسناد تغییریافته و بودجه.
        self.assertEqual(len([c for c in calls if "LEFT JOIN legal_articles" in c]), 1)
        self.assertEqual(len(calls), 2)
        by_slug = {row["slug"]: row for row in rows}
        self.assertNotIn("existing_articles", by_slug["same-law"])
        self.assertEqual(by_slug["changed-law"]["existing_articles"], 1)
        self.assertEqual(by_slug["budget-law"]["existing_articles"], 2)
        # تقسیم‌بندی با ردیف‌های مرحله‌ای دقیقاً مثل شکل کامل JOIN قدیمی است.
        new_docs, refreshable, verified_reparse, protected, unchanged = importer.partition_document_updates(docs, rows)
        self.assertEqual([d["slug"] for d in new_docs], ["new-law"])
        self.assertEqual([(d["slug"], h) for d, h in refreshable], [("changed-law", "d" * 64)])
        self.assertEqual([(d["slug"], h) for d, h in verified_reparse], [("budget-law", "e" * 64)])
        self.assertEqual(protected, [])
        self.assertEqual(unchanged, 1)

    def test_staged_change_detection_skips_article_scan_when_nothing_changed(self):
        law_rows = [
            {"slug": "same-law", "content_sha256": "b" * 64, "status": "verified",
             "law_type": "law", "source_url": "https://e.test/same", "official_source_url": None,
             "source_name": "منبع یک", "issuing_authority": None, "approved_date": None,
             "document_number": None, "document_date": None, "subject": None},
        ]
        docs = [
            {"slug": "same-law", "contentSha256": "b" * 64, "title": "قانون یکسان",
             "lawType": "law", "sourceUrl": "https://e.test/same", "officialSourceUrl": None,
             "sourceName": "منبع یک", "articles": [{"number": "۱", "body": "متن"}]},
        ]
        with patch.object(importer, "d1_query", return_value=[dict(row) for row in law_rows]) as query:
            rows = importer.load_existing_rows(docs)
        self.assertEqual(query.call_count, 1)
        self.assertNotIn("existing_articles", rows[0])
        _, _, _, _, unchanged = importer.partition_document_updates(docs, rows)
        self.assertEqual(unchanged, 1)

    def test_article_counts_chunk_stays_within_d1_param_limit(self):
        # رگرسیون: اجرای 46379431382 با دستهٔ ۵۰۰تایی شکست خورد چون D1
        # حداکثر ۱۰۰ پارامتر بایندشده در هر پرس‌وجو می‌پذیرد (خطای 7500).
        n = 250
        law_rows = [
            {"slug": f"law-{i:03d}", "content_sha256": "d" * 64, "status": "needs_review",
             "law_type": "law", "source_url": f"https://e.test/{i}", "official_source_url": None,
             "source_name": "منبع یک", "issuing_authority": None, "approved_date": None,
             "document_number": None, "document_date": None, "subject": None}
            for i in range(n)
        ]
        docs = [
            {"slug": f"law-{i:03d}", "contentSha256": "c" * 64, "title": f"قانون {i}",
             "lawType": "law", "sourceUrl": f"https://e.test/{i}", "officialSourceUrl": None,
             "sourceName": "منبع یک", "articles": [{"number": "۱", "body": "متن"}]}
            for i in range(n)
        ]
        count_calls = []

        def fake_query(sql, params=None):
            if "LEFT JOIN legal_articles" in sql:
                count_calls.append(list(params or []))
                return [{"slug": slug, "protected_articles": 0, "verified_articles": 0, "existing_articles": 1}
                        for slug in (params or [])]
            return [dict(row) for row in law_rows]

        with patch.object(importer, "d1_query", side_effect=fake_query):
            rows = importer.load_existing_rows(docs)
        self.assertEqual(len(count_calls), 3)
        self.assertEqual([len(c) for c in count_calls], [90, 90, 70])
        self.assertTrue(all(len(c) <= 100 for c in count_calls))
        self.assertEqual(len([r for r in rows if "existing_articles" in r]), n)
        _, refreshable, _, _, unchanged = importer.partition_document_updates(docs, rows)
        self.assertEqual(len(refreshable), n)
        self.assertEqual(unchanged, 0)

    def test_d1_query_accumulates_rows_read(self):
        class Resp:
            status_code = 200

            def json(self):
                return {"success": True, "result": [{"results": [{"a": 1}], "meta": {"rows_read": 42, "rows_written": 0}}]}

        previous = importer.D1_ROWS_READ_TOTAL
        try:
            with patch.object(importer.requests, "post", return_value=Resp()):
                rows = importer.d1_query("SELECT 1")
            self.assertEqual(rows, [{"a": 1}])
            self.assertEqual(importer.D1_ROWS_READ_TOTAL, previous + 42)
        finally:
            importer.D1_ROWS_READ_TOTAL = previous


if __name__ == "__main__":
    unittest.main()
