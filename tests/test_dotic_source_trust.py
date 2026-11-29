import importlib.util
import os
import unittest
from pathlib import Path

os.environ.setdefault("CLOUDFLARE_ACCOUNT_ID", "test-account")
os.environ.setdefault("CLOUDFLARE_API_TOKEN", "test-token")
ROOT = Path(__file__).resolve().parents[1]
MODULE_PATH = ROOT / "scripts" / "import_iran_graphrag_corpus.py"
SPEC = importlib.util.spec_from_file_location("dotic_importer", MODULE_PATH)
importer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(importer)


class DoticTrustedSourceTests(unittest.TestCase):
    def document(self, url):
        return {
            "slug": "iran-ir-test", "title": "قانون نمونه", "law_type": "law",
            "source_url": "https://huggingface.co/datasets/justicedao/ipfs_iran_laws_ir",
            "official_source_url": url, "notes": "test", "content_sha256": "a" * 64,
        }

    def test_direct_dotic_qavanin_and_gazette_urls_are_trusted(self):
        urls = (
            "https://dotic.ir/Law/123", "https://www.dotic.ir/Law/123",
            "https://media.dotic.ir/files/123", "https://qavanin.ir/Law/TreeText/?IDS=123",
            "https://www.qavanin.ir/Law/123", "https://rrk.ir/News/123",
            "https://www.rrk.ir/News/123",
        )
        for url in urls:
            with self.subTest(url=url):
                self.assertTrue(importer.has_trusted_official_source(self.document(url)))

    def test_dataset_or_untrusted_host_alone_never_qualifies(self):
        urls = (None, "", "https://huggingface.co/datasets/example", "https://dotic.ir.evil.test/law")
        for url in urls:
            with self.subTest(url=url):
                self.assertFalse(importer.has_trusted_official_source(self.document(url)))

    def test_document_insert_status_depends_on_direct_official_source(self):
        trusted = importer.law_statement(self.document("https://dotic.ir/Law/123"))["sql"]
        unverified = importer.law_statement(self.document(None))["sql"]
        self.assertIn("'verified'", trusted)
        self.assertIn("strftime(", trusted)
        self.assertIn("'needs_review'", unverified)
        self.assertIn("NULL);", unverified)

    def test_articles_inherit_only_an_approved_parent_status(self):
        sql = importer.article_statement([{"slug": "iran-ir-test", "number": "1", "heading": "", "body": "متن"}])["sql"]
        self.assertIn("CASE WHEN l.status IN ('verified','amended','repealed') THEN 'verified' ELSE 'needs_review' END", sql)

    def test_migration_approves_only_dotic_snapshot_with_direct_official_url(self):
        migration = (ROOT / "worker" / "migrations" / "0049_approve_dotic_official_source.sql").read_text(encoding="utf-8")
        self.assertIn("slug LIKE 'iran-ir-%'", migration)
        self.assertIn("official_source_url IS NOT NULL", migration)
        self.assertIn("https://dotic.ir/*", migration)
        self.assertIn("https://qavanin.ir/*", migration)
        self.assertIn("https://rrk.ir/*", migration)
        self.assertIn("status='needs_review'", migration)
