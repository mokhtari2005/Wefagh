-- Preserve the current records before applying the audited metadata/text corrections.
INSERT OR IGNORE INTO legal_document_versions
  (version_key,law_id,slug,title,law_type,status,issuing_authority,approved_date,publication_date,effective_date,
   source_name,source_url,official_source_url,discovery_source_url,notes,content_sha256,archive_reason)
SELECT 'audit-correction:' || l.slug || ':' || COALESCE(l.content_sha256,'no-hash'),
       l.id,l.slug,l.title,l.law_type,l.status,l.issuing_authority,l.approved_date,l.publication_date,l.effective_date,
       l.source_name,l.source_url,l.official_source_url,l.discovery_source_url,l.notes,l.content_sha256,
       'manual_quality_correction'
FROM legal_laws l
WHERE l.slug IN (
  'ekhtebar-0f5dfb70d069db51ef5b',
  'ekhtebar-2081c383a6bd01f37c29',
  'ekhtebar-44a0d43b790c7706a135',
  'ekhtebar-586bc1a4a685325124c2',
  'ekhtebar-7df947f41fa4c93f95e8',
  'ekhtebar-a1bb8cc7c82a1c098f7d'
);

INSERT OR IGNORE INTO legal_article_versions
  (version_id,original_article_id,article_number,heading,body,status)
SELECT v.id,a.id,a.article_number,a.heading,a.body,a.status
FROM legal_laws l
JOIN legal_document_versions v
  ON v.version_key='audit-correction:' || l.slug || ':' || COALESCE(l.content_sha256,'no-hash')
JOIN legal_articles a ON a.law_id=l.id
WHERE l.slug IN (
  'ekhtebar-0f5dfb70d069db51ef5b',
  'ekhtebar-2081c383a6bd01f37c29',
  'ekhtebar-44a0d43b790c7706a135',
  'ekhtebar-586bc1a4a685325124c2',
  'ekhtebar-7df947f41fa4c93f95e8',
  'ekhtebar-a1bb8cc7c82a1c098f7d'
);

-- The 681 attached to the forest nationalisation instrument was a cited 2005
-- Supreme Court unified precedent, not this 1341 Cabinet instrument.
UPDATE legal_laws
SET title='لایحه قانونی ملی کردن جنگل‌ها',
    law_type='executive_resolution',
    issuing_authority='هیئت وزیران',
    document_number=NULL,
    document_date='1341/10/27',
    approved_date='1341/10/27',
    subject='ملی کردن جنگل‌ها و مراتع کشور',
    content_sha256='a93af2a17e9a582f4251726bbf65f14944ea0594d95c1b5bfca0dce6d7fdb392',
    notes=COALESCE(notes,'') || ' | بازبینی فراداده: تصویب هیئت وزیران در ۱۳۴۱/۱۰/۲۷؛ شماره ۶۸۱ متعلق به رأی وحدت رویه دیگری است و به این سند تعلق ندارد.',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE slug='ekhtebar-0f5dfb70d069db51ef5b'
  AND status IN ('verified','amended','repealed')
  AND content_sha256='3c37095a2d72e441ddd0d3ec56367c9c62e2b94849317a07691e1a38a8940098';

-- 801 was a cited unified precedent, not the number of this Cabinet bylaw.
UPDATE legal_laws
SET law_type='bylaw',
    issuing_authority='هیئت وزیران',
    document_number=NULL,
    document_date='1394/04/07',
    approved_date='1394/04/07',
    subject='اجرای تبصره (۳) الحاقی ماده (۹) قانون افزایش بهره‌وری بخش کشاورزی و منابع طبیعی',
    notes=COALESCE(notes,'') || ' | بازبینی فراداده: مصوب هیئت وزیران در ۱۳۹۴/۰۴/۰۷؛ شماره ۸۰۱ در متن، مربوط به رأی وحدت رویه مورد استناد است، نه شماره این آیین‌نامه.',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE slug='ekhtebar-2081c383a6bd01f37c29'
  AND status IN ('verified','amended','repealed');

-- 57150 is the proposal number cited in the header, not the bylaw number.
UPDATE legal_laws
SET law_type='bylaw',
    issuing_authority='هیئت وزیران',
    document_number=NULL,
    document_date='1381/04/16',
    approved_date='1381/04/16',
    subject='انتخابات شوراهای اسلامی روستا و بخش',
    notes=COALESCE(notes,'') || ' | بازبینی فراداده: مصوب جلسه هیئت وزیران در ۱۳۸۱/۰۴/۱۶؛ شماره ۵۷۱۵۰ شماره پیشنهاد معاونت حقوقی است، نه شماره آیین‌نامه.',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE slug='ekhtebar-44a0d43b790c7706a135'
  AND status IN ('verified','amended','repealed');

-- The current consolidated version is the 1403 Cabinet approval, not the older
-- 1387 metadata previously attached to this source URL.
UPDATE legal_laws
SET law_type='bylaw',
    issuing_authority='هیئت وزیران',
    document_number=NULL,
    document_date='1403/09/14',
    approved_date='1403/09/14',
    subject='سیاست‌گذاری، تنظیم‌گری و هماهنگی امور ایرانیان خارج از کشور',
    content_sha256='121399a79403944072fc1e37a49cf35243b115200d09a69f62aaa8dca54e23e1',
    notes=COALESCE(notes,'') || ' | بازبینی فراداده: متن جاری منبع، مصوب جلسه هیئت وزیران در ۱۴۰۳/۰۹/۱۴ و مشتمل بر اصلاحات بعدی است؛ شماره ۳۱۲۰۱ به این نسخه جاری مستند نیست.',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE slug='ekhtebar-586bc1a4a685325124c2'
  AND status IN ('verified','amended','repealed')
  AND content_sha256='ab15562154c100e2a8105c2b49973e54925540a4f782d230c1abab00c2c3c95d';

-- The tariff's number, date and issuer are explicit in the source header.
UPDATE legal_laws
SET law_type='executive_resolution',
    issuing_authority='رئیس قوه قضائیه',
    document_number='100/228009/9000',
    document_date='1398/12/25',
    approved_date='1398/12/25',
    subject='تعرفه دستمزد کارشناسان رسمی دادگستری',
    notes=COALESCE(notes,'') || ' | بازبینی فراداده: مصوبه شماره ۱۰۰/۲۲۸۰۰۹/۹۰۰۰ مورخ ۱۳۹۸/۱۲/۲۵ رئیس قوه قضائیه؛ متن منبع مشتمل بر اصلاحات و الحاقات تا ۱۴۰۲/۰۸/۲۰ است.',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE slug='ekhtebar-7df947f41fa4c93f95e8'
  AND status IN ('verified','amended','repealed');

-- This is a parliamentary statute, not an executive resolution.
UPDATE legal_laws
SET law_type='law',
    issuing_authority='مجلس شورای اسلامی',
    document_number=NULL,
    document_date='1394/07/13',
    approved_date='1394/07/13',
    subject='تمدید مهلت اجرای آزمایشی قانون ثبت اختراعات، طرح‌های صنعتی و علائم تجاری',
    content_sha256='6ab995f37a973d03fbf1626beb80a370bd1be796b99de73a0ca8d3288f6f4a4b',
    notes=COALESCE(notes,'') || ' | بازبینی فراداده: تصویب مجلس شورای اسلامی در ۱۳۹۴/۰۷/۱۳ و تأیید شورای نگهبان در ۱۳۹۴/۰۷/۲۲؛ متن ماده واحده از پیوندها و توضیحات تحریریه تفکیک شد.',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE slug='ekhtebar-a1bb8cc7c82a1c098f7d'
  AND status IN ('verified','amended','repealed')
  AND content_sha256='99a176b6153eca0cb1ca03f6327806840323d7469cc16b04cdb58015c6ed7a10';

-- Remove editorial links appended after the actual legal text.
UPDATE legal_articles
SET body=trim(substr(body,1,instr(body,'### تازه های قوانین-')-1))
WHERE law_id=(SELECT id FROM legal_laws WHERE slug='ekhtebar-0f5dfb70d069db51ef5b')
  AND article_number='چهاردهم'
  AND instr(body,'### تازه های قوانین-')>0;

UPDATE legal_articles
SET body=trim(substr(body,1,instr(body,'قانون ثبت اختراعات، طرح های صنعتی و علایم تجاری مصوب ۱۳۸۶/۱۱/۳ را اینجا بخوانید')-1))
WHERE law_id=(SELECT id FROM legal_laws WHERE slug='ekhtebar-a1bb8cc7c82a1c098f7d')
  AND instr(body,'قانون ثبت اختراعات، طرح های صنعتی و علایم تجاری مصوب ۱۳۸۶/۱۱/۳ را اینجا بخوانید')>0;

-- The proposed source changes above have been internally reviewed and applied.
UPDATE legal_document_update_queue
SET review_status='accepted',
    reviewed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    review_note='بازبینی داخلی آکادمی: فراداده و متن با نسخه منبع مورد تأیید مقابله و اصلاح شد.'
WHERE slug IN (
  'ekhtebar-0f5dfb70d069db51ef5b',
  'ekhtebar-2081c383a6bd01f37c29',
  'ekhtebar-44a0d43b790c7706a135',
  'ekhtebar-586bc1a4a685325124c2',
  'ekhtebar-7df947f41fa4c93f95e8',
  'ekhtebar-a1bb8cc7c82a1c098f7d'
)
AND review_status='needs_review';
