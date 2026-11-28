-- Archive the existing approved records before correcting their display titles
-- and explicit approval metadata.
INSERT OR IGNORE INTO legal_document_versions
  (version_key,law_id,slug,title,law_type,status,issuing_authority,approved_date,publication_date,effective_date,
   source_name,source_url,official_source_url,discovery_source_url,notes,content_sha256,archive_reason)
SELECT 'priority-title-fix:' || l.slug || ':' || COALESCE(l.content_sha256,'no-hash'),
       l.id,l.slug,l.title,l.law_type,l.status,l.issuing_authority,l.approved_date,l.publication_date,l.effective_date,
       l.source_name,l.source_url,l.official_source_url,l.discovery_source_url,l.notes,l.content_sha256,
       'manual_quality_correction'
FROM legal_laws l
WHERE l.slug IN (
  'ekhtebar-4fce32170913c33de8b0',
  'ekhtebar-e253306b7990efc52de7',
  'ekhtebar-a7b77d302bf6371f0114'
);

INSERT OR IGNORE INTO legal_article_versions
  (version_id,original_article_id,article_number,heading,body,status)
SELECT v.id,a.id,a.article_number,a.heading,a.body,a.status
FROM legal_laws l
JOIN legal_document_versions v
  ON v.version_key='priority-title-fix:' || l.slug || ':' || COALESCE(l.content_sha256,'no-hash')
JOIN legal_articles a ON a.law_id=l.id
WHERE l.slug IN (
  'ekhtebar-4fce32170913c33de8b0',
  'ekhtebar-e253306b7990efc52de7',
  'ekhtebar-a7b77d302bf6371f0114'
);

-- The source page's H1 contains a typographical error; the legal text heading
-- and its explicit approval date give the correct title.
UPDATE legal_laws
SET title='قانون تملک آپارتمان‌ها مصوب ۱۳۴۳/۱۲/۱۶',
    law_type='law',
    document_number=NULL,
    document_date='1343/12/16',
    approved_date='1343/12/16',
    subject='تملک آپارتمان‌ها و اداره امور مشترک ساختمان',
    notes=COALESCE(notes,'') || ' | بازبینی عنوان: عنوان دقیق از سرعنوان متن قانون و تاریخ تصویب ۱۳۴۳/۱۲/۱۶ استخراج شد؛ غلط تایپی عنوان صفحه منبع اصلاح گردید.',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE slug='ekhtebar-4fce32170913c33de8b0'
  AND status IN ('verified','amended','repealed');

-- This collection contains the full 1356 statute; its specific heading and
-- final approval sentence identify the correct title, date and authority.
UPDATE legal_laws
SET title='قانون روابط موجر و مستأجر مصوب ۱۳۵۶/۰۵/۰۲',
    law_type='law',
    issuing_authority='مجلس شورای ملی',
    document_number=NULL,
    document_date='1356/05/02',
    approved_date='1356/05/02',
    subject='روابط استیجاری، حقوق موجر و مستأجر و مقررات تخلیه',
    notes=COALESCE(notes,'') || ' | بازبینی عنوان و فراداده: متن قانون تصریح می‌کند که در ۱۳۵۶/۰۵/۰۲ به تصویب مجلس شورای ملی رسیده است.',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE slug='ekhtebar-e253306b7990efc52de7'
  AND status IN ('verified','amended','repealed');

-- The 1362 statute is distinct from the 1356 statute and is dated by its own
-- approval statement; the 1363 Guardian Council confirmation is retained in notes.
UPDATE legal_laws
SET title='قانون روابط موجر و مستأجر مصوب ۱۳۶۲/۲/۱۳',
    law_type='law',
    issuing_authority='مجلس شورای اسلامی',
    document_number=NULL,
    document_date='1362/02/13',
    approved_date='1362/02/13',
    subject='روابط استیجاری و حقوق موجر و مستأجر',
    notes=COALESCE(notes,'') || ' | بازبینی عنوان و فراداده: تصویب مجلس شورای اسلامی در ۱۳۶۲/۲/۱۳ و تأیید شورای نگهبان در ۱۳۶۳/۳/۱۸؛ متن منبع اصلاحات تا ۱۳۷۴/۱۱/۲۴ را منعکس می‌کند.',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE slug='ekhtebar-a7b77d302bf6371f0114'
  AND status IN ('verified','amended','repealed');

UPDATE legal_document_update_queue
SET review_status='accepted',
    reviewed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    review_note='بازبینی داخلی: عنوان و تاریخ با سرعنوان و متن تصویب سند مقابله شد.'
WHERE slug IN (
  'ekhtebar-4fce32170913c33de8b0',
  'ekhtebar-e253306b7990efc52de7',
  'ekhtebar-a7b77d302bf6371f0114'
)
AND review_status='needs_review';
