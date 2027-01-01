import unittest
from unittest.mock import Mock, patch

import requests
from scripts.crawl_national_judgments import canonical_judgment_url, same_origin_url, make_statements, get_with_retry

class NationalJudgmentCrawlerTests(unittest.TestCase):
    def test_canonical_record_url(self):
        self.assertEqual(canonical_judgment_url("/Judge/Text/42028"), "https://ara.jri.ac.ir/Judge/Text/42028")
        self.assertIsNone(canonical_judgment_url("https://evil.example/Judge/Text/42028"))
        self.assertIsNone(canonical_judgment_url("/Judge/Text/abc"))


    def test_official_source_judgment_text_is_verified_and_source_checked(self):
        html = """
        <html><body>
        <h1>عنوان: رأی دادگاه</h1>
        <p>پیام: نمونه برای بررسی انسانی</p>
        <p>شماره دادنامه قطعی: ۹۰۰۹۸۲۱۱۵۲۹۰۰۷۹۷</p>
        <p>تاریخ دادنامه قطعی: ۱۳۹۵/۰۵/۱۸</p>
        <p>گروه رأی: حقوقی</p>
        <h2>رأی خلاصه جریان پرونده</h2>
        <p>محتویات پرونده حاکیست این متن نمونه برای آزمون مسیر ورود رأی قضایی است و باید پیش از تأیید با متن رسمی تطبیق داده شود.</p>
        </body></html>
        """
        statements, _ = make_statements({
            "url": "https://ara.jri.ac.ir/Judge/Text/34496",
            "html": html,
        })
        sql = statements[0]["sql"]
        self.assertIn("content_sha256,source_checked_at)", sql)
        self.assertIn("strftime", sql)
        self.assertIn("'verified'", sql)
        self.assertIn("'verified'", statements[1]["sql"])
        self.assertEqual(statements[2]["params"][-1], "accepted")


    def test_metadata_only_judgment_is_indexed_without_creating_a_legal_text_record(self):
        html = """
        <html><body>
        <h1>عدم تنفیذ حکم دادگاه خارجی</h1>
        <h2>مشخصات</h2>
        <p>شماره دادنامه قطعی: ۱۴۰۱۰۹۳۹۰۰۱۰۵۰۷۲۵۷</p>
        <p>تاریخ دادنامه قطعی: ۱۴۰۱/۰۸/۳۰</p>
        <h2>متن</h2><h2>نتیجه تحلیلی</h2>
        </body></html>
        """
        statements, summary = make_statements({
            "url": "https://ara.jri.ac.ir/Judge/Text/44088",
            "html": html,
        })
        self.assertTrue(summary["metadataOnly"])
        self.assertEqual(len(statements), 1)
        self.assertIn("legal_document_index", statements[0]["sql"])
        self.assertNotIn("legal_laws", statements[0]["sql"])
        self.assertNotIn("legal_articles", statements[0]["sql"])
        self.assertEqual(statements[0]["params"][-1], "needs_review")

    def test_same_origin_listing_url(self):
        self.assertEqual(same_origin_url("/"), "https://ara.jri.ac.ir/")
        self.assertIsNone(same_origin_url("https://evil.example/page"))
        self.assertIsNone(same_origin_url("http://ara.jri.ac.ir/"))

    def test_get_with_retry_recovers_from_transient_timeout(self):
        session = Mock()
        ok = Mock(status_code=200)
        session.get.side_effect = [requests.ReadTimeout("handshake timed out"), ok]
        with patch("scripts.crawl_national_judgments.time.sleep"):
            self.assertIs(get_with_retry(session, "https://ara.jri.ac.ir/robots.txt", timeout=30), ok)
        self.assertEqual(session.get.call_count, 2)

    def test_get_with_retry_raises_after_exhausting_retries(self):
        session = Mock()
        session.get.side_effect = requests.ReadTimeout("handshake timed out")
        with patch("scripts.crawl_national_judgments.time.sleep"):
            with self.assertRaises(requests.ReadTimeout):
                get_with_retry(session, "https://ara.jri.ac.ir/robots.txt", timeout=30)
        self.assertEqual(session.get.call_count, 3)

if __name__ == "__main__":
    unittest.main()
