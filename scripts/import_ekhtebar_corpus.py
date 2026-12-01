#!/usr/bin/env python3
"""Import the complete parseable public Iranian legal corpus into Wefagh D1.
Documents from the Academy-approved Ekhtbar corpus are imported as verified; later source changes to verified records are queued and never overwrite them automatically.
The workflow applies pending D1 migrations before importing and writes an audit artifact.
"""
import concurrent.futures, hashlib, json, os, re, time, unicodedata, uuid
from urllib.parse import parse_qs, urlparse
from datetime import datetime, timezone
import requests

OWNER, REPO, BRANCH = "SaeedAqamiri", "laws-mcp", "main"
API = f"https://api.github.com/repos/{OWNER}/{REPO}"
RAW = f"https://raw.githubusercontent.com/{OWNER}/{REPO}/{BRANCH}/"
ACCOUNT, TOKEN = os.environ["CLOUDFLARE_ACCOUNT_ID"], os.environ["CLOUDFLARE_API_TOKEN"]
# شناسهٔ دیتابیس هدف؛ برای seed دیتابیس staging می‌توان آن را با
# LEGAL_D1_DATABASE_ID بازنویسی کرد (پیش‌فرض: دیتابیس تولید).
DB_ID = os.getenv("LEGAL_D1_DATABASE_ID", "a02aeb28-b6e7-4423-9671-1ce3f9e3038b")
D1 = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/d1/database/{DB_ID}/query"
# مجموع ردیف‌های خوانده‌شدهٔ D1 در این اجرا (از meta.rows_read هر پرس‌وجو)؛
# برای پایش سقف روزانهٔ رایگان در گزارش نهایی ثبت می‌شود.
D1_ROWS_READ_TOTAL = 0
# سقف پارامتر بایندشده در هر پرس‌وجوی D1 برابر ۱۰۰ است؛ دسته‌های IN باید
# زیر این سقف بمانند (با حاشیهٔ امن ۱۰) وگرنه D1 خطای 7500 می‌دهد.
D1_MAX_PARAMS = 100
ARTICLE_COUNT_CHUNK = D1_MAX_PARAMS - 10
GH = {"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"}
if os.getenv("GITHUB_TOKEN"): GH["Authorization"] = f"Bearer {os.environ['GITHUB_TOKEN']}"
IMPORT_PHASE = os.getenv("LEGAL_IMPORT_PHASE", "laws").strip().lower()
MAX_REFRESH_ARTICLES_PER_RUN = 8000
MAX_NEW_ARTICLES_PER_RUN = 2000
MAX_METADATA_UPDATES_PER_RUN = 1000
PHASE_TYPES = {
    "laws": {"law", "treaty", "interpretive_law"},
    "regulations": {"bylaw", "executive_regulation", "executive_circular", "circular", "executive_resolution", "expediency_council_resolution", "general_policies"},
    "judicial": {
        "supreme_court_unified_precedent", "supreme_court_insistence_precedent",
        "administrative_court_unified_precedent", "administrative_court_general_board",
        "administrative_court_specialized_board", "judicial_advisory_opinion",
        "advisory_opinion", "guardian_council_opinion", "judicial_circular", "judicial_decision", "administrative_court_decision", "judicial_session", "fatwa",
    },
    "parliamentary": {"bill", "parliamentary_review_opinion"},
}
PHASE_TYPES["all"] = PHASE_TYPES["laws"] | PHASE_TYPES["regulations"] | PHASE_TYPES["judicial"] | PHASE_TYPES["parliamentary"]
if IMPORT_PHASE not in PHASE_TYPES:
    raise SystemExit("LEGAL_IMPORT_PHASE must be one of: laws, regulations, judicial, parliamentary, all")
DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩","01234567890123456789")
ARTICLE = re.compile(r"^\s*(?:#{1,6}\s*)?(ماده|اصل)\s*[\(（]?\s*([0-9۰-۹٠-٩]+(?:\s*(?:مکرر|الحاقی))?|[آ-ی‌]+(?:\s+و\s+[آ-ی‌]+)?)(?=\s*(?:[ـ\-–—:：؛،.]|[\)）]|$))\s*[\)）]?\s*(?:[ـ\-–—:：؛،.]\s*)?(.*)$")
BUDGET_CLAUSE = re.compile(r"^\s*(?:#{1,6}\s*)?(تبصره)\s*[\(（]?\s*([0-9۰-۹٠-٩]+)\s*[\)）]?\s*(?:[ـ\-–—:：؛،.]\s*)?(.*)$")
SINGLE = re.compile(r"^\s*(?:#{1,6}\s*)?ماده[\s‌ـ\-]*واحده\s*(?:[ـ\-–—:：]\s*)?(.*)$")

def get(url, github=False):
    for attempt in range(5):
        r = requests.get(url, headers=GH if github else None, timeout=90)
        if r.status_code == 200: return r
        if r.status_code in (403,429,500,502,503,504):
            time.sleep(min(2**attempt,20)); continue
        r.raise_for_status()
    r.raise_for_status()

def get_index():
    items = get(RAW+"data/index.json").json()
    by_stem = {}
    for x in items:
        u=x.get("url") or ""; p=urlparse(u); q=parse_qs(p.query).get("p",[""])[0]
        if q: by_stem["p"+q]=x
        stem=p.path.rstrip("/").split("/")[-1]
        if stem: by_stem[stem]=x
    # Category records have a separate public index; use it only as a source URL fallback.
    try:
        groups=get(RAW+"data/index-cats.json").json()
        for records in groups.values():
            if not isinstance(records,list): continue
            for x in records:
                u=x.get("url") or ""
                stem=urlparse(u).path.rstrip("/").split("/")[-1]
                if stem: by_stem[stem]=x
    except Exception:
        pass
    return by_stem

def get_files():
    # One recursive Git tree call discovers statutes and the full category corpus.
    tree=get(f"{API}/git/trees/{BRANCH}?recursive=1",True).json()
    if tree.get("truncated"):
        raise RuntimeError("Source Git tree was truncated; refusing a partial legal-corpus import")
    rows=tree.get("tree")
    if not isinstance(rows,list):
        raise RuntimeError("Unexpected source Git tree response")
    return sorted(x["path"] for x in rows
                  if x.get("type")=="blob" and x.get("path","").endswith(".md")
                  and (x["path"].startswith("data/laws/") or x["path"].startswith("data/cats/")))


def category_type(path, title):
    parts=path.split("/")
    if len(parts)<3 or parts[1]!="cats":
        return classify(title)
    category=re.sub(r"[\s\u200c]+","",parts[2])
    value=re.sub(r"\s+"," ",title.replace("\u200c"," ").strip())
    normalized = value.replace("هیأت", "هیئت").replace("هيئت", "هیئت").replace("هیات", "هیئت")
    if category=="آراوحدترویه":
        if "وحدت رویه" not in normalized:
            return "administrative_court_decision" if "دیوان عدالت اداری" in normalized else "judicial_decision"
        return "administrative_court_unified_precedent" if "دیوان عدالت اداری" in normalized else "supreme_court_unified_precedent"
    if category=="نظریههایمشورتی":
        return "judicial_advisory_opinion"
    if category=="آییننامهها":
        return "bylaw"
    if category=="بخشنامهها":
        return "judicial_circular" if any(x in value for x in ("قوه قضائیه","رئیس قوه","دادگستری")) else "executive_circular"
    if category=="آرایدیوانعدالتاداری":
        if "وحدت رویه" in normalized:
            return "administrative_court_unified_precedent"
        return "administrative_court_general_board" if "هیئت عمومی" in normalized else "administrative_court_decision"
    if category=="مصوبات":
        if re.match(r"^قانون(?:\s|$)", normalized):
            return "law"
        return "expediency_council_resolution" if "مجمع تشخیص" in normalized else "executive_resolution"
    if category=="طرحولایحه":
        return "bill"
    if category=="نظریههایرئیسمجلس":
        return "parliamentary_review_opinion"
    if category=="نشستهایقضایی":
        return "judicial_session"
    if category=="رویهقضایی":
        return "judicial_decision"
    if category=="سیاستهایکلی":
        return "general_policies"
    return classify(title)

def classify(t):
    text=re.sub(r"\s+"," ",t.replace("\u200c"," ").strip())
    text=text.replace("هیأت","هیئت").replace("هيئت","هیئت").replace("هیات","هیئت")
    # Specific document families take precedence over generic title words.
    if "دیوان عالی کشور" in text and "اصراری" in text: return "supreme_court_insistence_precedent"
    if "دیوان عالی کشور" in text and "وحدت رویه" in text: return "supreme_court_unified_precedent"
    if "دیوان عدالت اداری" in text and "وحدت رویه" in text: return "administrative_court_unified_precedent"
    if "هیئت عمومی دیوان عدالت اداری" in text: return "administrative_court_general_board"
    if "هیئت تخصصی دیوان عدالت اداری" in text: return "administrative_court_specialized_board"
    if "نظریه مشورتی" in text and ("اداره کل حقوقی" in text or "قوه قضائیه" in text): return "judicial_advisory_opinion"
    if "نظریه مشورتی" in text: return "advisory_opinion"
    if "شورای نگهبان" in text and ("تفسیر" in text or "نظریه" in text): return "guardian_council_opinion"
    if "استفتاء" in text or "استفتا" in text or "مسئله فقهی" in text or "فتوای" in text: return "fatwa"
    if "قانون تفسیری" in text or "قانون تفسیر" in text or "استفساریه" in text: return "interpretive_law"
    if "مجمع تشخیص مصلحت" in text and ("مصوبه" in text or "مصلحت نظام" in text): return "expediency_council_resolution"
    if "مرکز پژوهش های مجلس" in text or "مرکز پژوهش‌های مجلس" in text: return "parliamentary_research"
    # A statute approving a treaty is indexed as a treaty, not a bylaw.
    if "کنوانسیون" in text or "معاهده" in text: return "treaty"
    # A title beginning with قانون remains a statute even when it mentions
    # آیین‌نامه داخلی مجلس or another regulation in its title.
    if re.match(r"^(?:قانون|قوانین)\b", text): return "law"
    if "لایحه استقلال کانون وکلای دادگستری" in text or "لایحه نحوه خرید و تملک اراضی" in text: return "law"
    if "فهرست قوانین و احکام نامعتبر" in text: return "law"
    if "بخشنامه" in text and ("قوه قضائیه" in text or "رئیس قوه" in text): return "judicial_circular"
    if "بخشنامه" in text or "دستورالعمل" in text: return "executive_circular"
    if "آیین نامه" in text or "آیین‌نامه" in text: return "bylaw"
    if "تصویب نامه" in text or "تصویب‌نامه" in text: return "executive_regulation"
    if "قانون" in text or "اساسی" in text: return "law"
    return "other"
def find_official_source_url(raw):
    """Return only a directly embedded official URL; never relabel an Ekhtbar URL as official."""
    # Only inspect the document header, where source citations are declared;
    # links appearing inside the legal body may refer to unrelated authorities.
    header = "\n".join(raw.splitlines()[:12])
    matches = re.findall(r"https?://(?:www[.]?)?(?:qavanin[.]ir|rrk[.]ir|dotic[.]ir|media[.]dotic[.]ir)/[^\s\"'<>)]*", header, flags=re.IGNORECASE)
    for candidate in matches:
        candidate = candidate.rstrip(".,؛،)")
        if candidate.lower().startswith("https://"):
            return candidate[:1200]
    return ""


def extract_document_metadata(title, lines, law_type):
    header_lines = [line for line in lines[:20] if line.strip()]
    header = "\n".join(header_lines)
    normalized_header = (title + "\n" + header).replace("هیأت", "هیئت").replace("هيئت", "هیئت").replace("هیات", "هیئت")
    normalized_header = normalized_header.replace("قضاییه", "قضائیه").translate(DIGITS)

    approval_lines = []
    for line in header_lines:
        normalized_line = line.replace("هیأت", "هیئت").replace("هيئت", "هیئت").replace("هیات", "هیئت").translate(DIGITS)
        if "مستندات مرتبط" in normalized_line or "قوانین مرتبط" in normalized_line or "مطالب مرتبط" in normalized_line:
            continue
        if re.search(
            r"(?:مصوب(?:ه)?(?:\s+جلسه)?\s*[0-9]|در\s+جلسه\s*[0-9].*تصویب|مصوبه\s+شماره\s*[0-9])",
            normalized_line,
        ):
            approval_lines.append(normalized_line)
    is_judicial = law_type in {
        "judicial_decision", "administrative_court_decision", "administrative_court_general_board",
        "administrative_court_unified_precedent", "supreme_court_unified_precedent",
        "judicial_advisory_opinion", "judicial_circular",
    }
    if is_judicial:
        explicit_judicial_lines = [
            line for line in header_lines
            if re.match(r"^\s*(?:شماره|تاریخ|مرجع|موضوع|خواسته)", line)
        ]
        context = title + "\n" + "\n".join(explicit_judicial_lines)
    else:
        context = title + "\n" + "\n".join(approval_lines)
        if not approval_lines:
            context = title + "\n" + "\n".join(header_lines[:8])

    context = context.replace("هیأت", "هیئت").replace("هيئت", "هیئت").replace("هیات", "هیئت").replace("قضاییه", "قضائیه").translate(DIGITS)
    number_match = re.search(
        r"(?:مصوبه|تصویب\s*نامه|رأی|رای|دادنامه|قانون)\s*(?:شماره)?\s*[:：]?\s*([0-9][0-9/.-]*(?:[ـ–-][0-9]+)?)"
        r"|شماره\s*(?:دادنامه|رأی|رای|مصوبه|قانون)\s*[:：]?\s*([0-9][0-9/.-]*(?:[ـ–-][0-9]+)?)",
        context,
    )
    date_match = re.search(
        r"(?:مورخ|تاریخ(?:\s+دادنامه)?|در\s+تاریخ)\s*[:：]?\s*([0-9]{4}[/-][0-9]{1,2}[/-][0-9]{1,2})",
        context,
    )
    approved_match = re.search(
        r"مصوب(?:ه)?(?:\s+جلسه)?\s*(?:مورخ\s*)?([0-9]{4}[/-][0-9]{1,2}[/-][0-9]{1,2})",
        context,
    )
    session_match = re.search(
        r"(?:در\s+)?جلسه\s+([0-9]{4}[/-][0-9]{1,2}[/-][0-9]{1,2})",
        context,
    )
    approved_date = (approved_match or session_match).group(1).translate(DIGITS) if (approved_match or session_match) else None
    document_date = date_match.group(1).translate(DIGITS) if date_match else approved_date

    authority_context = context
    authority = None
    authority_patterns = [
        (r"هیئت\s+وزیران", "هیئت وزیران"),
        (r"(?:رئیس|رییس)\s+قوه\s+قضائیه", "رئیس قوه قضائیه"),
        (r"مجلس\s+شورای\s+اسلامی", "مجلس شورای اسلامی"),
        (r"شورای\s+نگهبان", "شورای نگهبان"),
        (r"مجمع\s+تشخیص\s+مصلحت\s+نظام", "مجمع تشخیص مصلحت نظام"),
        (r"هیئت\s+عمومی\s+دیوان\s+عدالت\s+اداری", "هیئت عمومی دیوان عدالت اداری"),
        (r"هیئت\s+عمومی\s+دیوان\s+عالی\s+کشور", "هیئت عمومی دیوان عالی کشور"),
        (r"اداره\s+کل\s+حقوقی\s+قوه\s+قضائیه", "اداره کل حقوقی قوه قضائیه"),
    ]
    for pattern, value in authority_patterns:
        if re.search(pattern, authority_context):
            authority = value
            break
    subject_match = re.search(r"(?:با\s+)?موضوع\s*[:：]\s*([^\n]{4,220})", header)
    subject = subject_match.group(1).strip() if subject_match else None

    return {
        "issuingAuthority": authority,
        "approvedDate": approved_date,
        "documentNumber": next((value for value in number_match.groups() if value), None).replace("ـ", "-").translate(DIGITS) if number_match else None,
        "documentDate": document_date,
        "subject": subject,
        "documentNumberExplicit": bool(number_match),
        "approvalDateExplicit": bool(approved_date),
        "authorityExplicit": bool(authority),
    }


def strip_source_footer(body):
    patterns = [
        r"(?im)^\s*(?:#{1,6}\s*)?(?:تازه\s*های\s*قوانین|مستندات\s*مرتبط|قوانین\s*مرتبط|مطالب\s*مرتبط|اخبار\s*مرتبط|مطالب\s*پیشنهادی)\s*[-:：]?.*$",
        r"(?im)^\s*(?:برای\s+دانلود\s+فایل\s+PDF|برای\s+مطالعه\s+سایر|قانون.{0,180}را\s+اینجا\s+بخوانید|پیش\s+از\s+این\s+مدت\s+اجرای\s+آزمایشی).*$",
    ]
    cut = len(body)
    for pattern in patterns:
        match = re.search(pattern, body)
        if match:
            cut = min(cut, match.start())
    return body[:cut].rstrip()


def extract_source_title(lines):
    title = ""
    for line in lines[:12]:
        match = re.match(r"^\s*#\s+(.+?)\s*$", line)
        if match:
            title = match.group(1).strip()
            break
    if not title:
        return ""

    needs_specific_heading = (
        "آپارتمآن" in title or
        title.startswith("قوانین و مقررات روابط موجر و مستاجر")
    )
    if needs_specific_heading:
        for index, line in enumerate(lines[:24]):
            match = re.match(r"^\s*##\s+(.+?)\s*$", line)
            if not match:
                continue
            candidate = match.group(1).strip()
            if not (
                candidate.startswith("قانون تملک آپارتمان") or
                candidate.startswith("قانون روابط موجر و مستاجر") or
                candidate.startswith("قانون روابط موجر و مستأجر")
            ):
                continue
            for following in lines[index + 1:index + 5]:
                date_match = re.search(
                    r"مصوب\s*([0-9۰-۹]{4}[/-][0-9۰-۹]{1,2}[/-][0-9۰-۹]{1,2})",
                    following,
                )
                if date_match:
                    candidate += " مصوب " + date_match.group(1)
                    break
            return candidate
    return title


def parse_doc(path, index):
    raw=get(RAW+path).text
    lines=raw.replace("\r\n","\n").replace("\r","\n").replace("\u200c"," ").split("\n")
    title=extract_source_title(lines)
    if not title: return None,"missing-title"
    source=""
    for line in lines[:12]:
        m=re.search(r"https?://(?:www\.)?ekhtebar\.ir/[^\s)>]+",line)
        if m: source=m.group(0).rstrip(".,؛)"); break
    stem=path.rsplit("/",1)[-1][:-3]
    item=index.get(stem)
    if not source and item: source=item.get("url") or ""
    if not source: return None,"missing-source-url"
    official_source_url = find_official_source_url(raw)
    source_url = official_source_url or source
    content_sha256 = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    starts=[]
    for i,line in enumerate(lines):
        m=ARTICLE.match(line)
        if m:
            starts.append((i,m.group(2).translate(DIGITS).replace(" ",""),(m.group(3) or "").strip(" -*#\t"),m.group(1)))
        else:
            m=SINGLE.match(line)
            if m:
                starts.append((i,"واحده",(m.group(1) or "").strip(),"ماده"))
            elif "بودجه" in title:
                m=BUDGET_CLAUSE.match(line)
                if m:
                    starts.append((i,m.group(2).translate(DIGITS),(m.group(3) or "").strip(),"تبصره"))
    doc_type=category_type(path,title)
    metadata=extract_document_metadata(title, lines, doc_type)
    if "لایحه قانونی" in title and metadata.get("issuingAuthority") == "هیئت وزیران":
        doc_type = "executive_resolution"
    if "تعرفه دستمزد کارشناسان رسمی" in title and metadata.get("issuingAuthority") == "رئیس قوه قضائیه":
        doc_type = "executive_resolution"
    articles=[]; seen=set()
    if starts and doc_type in PHASE_TYPES["laws"] | PHASE_TYPES["regulations"]:
        for n,(pos,num,heading,kind) in enumerate(starts):
            end=starts[n+1][0] if n+1<len(starts) else len(lines)
            body=strip_source_footer("\n".join(lines[pos+1:end]).strip())
            if heading: body=(heading+"\n"+body).strip()
            body=re.sub(r"\n{3,}","\n\n",body)
            if not body or len(body)>(180000 if "بودجه" in title else 100000) or num in seen: continue
            seen.add(num); articles.append({"number":num,"heading":f"{kind} {num}","body":body})
    else:
        # Judicial decisions and opinions are continuous texts, not statutory articles.
        body_lines=[]
        for line in lines:
            if line.strip()==f"# {title}" or re.match(r"^>\s*(?:منبع|پی.?دی.?اف)\s*:",line.strip(),re.I):
                continue
            body_lines.append(line)
        body=strip_source_footer("\n".join(body_lines).strip())
        body=re.sub(r"\n{3,}","\n\n",body)
        if len(body)>100000: body=body[:100000]
        if len(body)>=80:
            articles=[{"number":"متن کامل","heading":title[:240],"body":body}]
    if not articles: return None,"no-usable-full-text"
    slug="ekhtebar-"+hashlib.sha1(source.encode()).hexdigest()[:20]
    return {
        "slug":slug,
        "sourcePath":path,
        "title":title[:240],
        "lawType":doc_type,
        **metadata,
        "sourceName":"سامانه ملی قوانین و مقررات / روزنامه رسمی (پیوند مستقیم در سند)" if official_source_url else "پایگاه خبری اختبار (منبع مورد تأیید آکادمی)",
        "sourceUrl":source_url[:1200],
        "officialSourceUrl":official_source_url,
        "discoverySourceUrl":source[:1200],
        "contentSha256":content_sha256,
        "notes":"متن از پیکره عمومی مبتنی بر اختبار استخراج شده است؛ این منبع برای ورود اسناد به بانک آکادمی مورد تأیید قرار گرفته است. پیوند رسمی فقط در صورت وجود مستقیم در سند ثبت می‌شود و در غیر این صورت، نشانی منبع اختبار برای رهگیری منشأ متن حفظ می‌شود.",
        "articles":articles
    },None

def document_source_quality(doc):
    title = re.sub(r"[\s\u200c]+", " ", str(doc.get("title") or "")).strip()
    tokens = re.findall(r"[آ-ی]+|[0-9]+", title)
    unique_ratio = len(set(tokens)) / max(1, len(tokens))
    normalized = title.replace("ي", "ی").replace("هیات", "هیئت")
    repeated_patterns = sum(normalized.count(pattern) for pattern in ("آیین نامه", "آیین‌نامه", "قانون", "مصوبه"))
    score = unique_ratio * 100
    score -= max(0, len(title) - 150) * 0.35
    score -= max(0, repeated_patterns - 2) * 35
    if "بخشآیین" in normalized or "هاآیین" in normalized:
        score -= 80
    if normalized.count("موانع تولید رقابت پذیر") > 1:
        score -= 40
    path = str(doc.get("sourcePath") or "")
    if "/آرا وحدت رویه/" in path or "/آرا-وحدت-رویه/" in path:
        if "وحدت رویه" not in normalized:
            score -= 60
    if "/آرای دیوان عدالت اداری/" in path or "/آرای-دیوان-عدالت-اداری/" in path:
        if "دیوان عدالت اداری" not in normalized:
            score -= 25
    body_chars = sum(len(article.get("body") or "") for article in doc.get("articles") or [])
    path_preference = 2 if path.startswith("data/laws/") else 1
    return (score, min(body_chars, 20000), path_preference)


def deduplicate_documents(documents):
    """Choose one best-quality file per source URL slug before comparing with D1."""
    chosen = {}
    duplicates = []
    for doc in documents:
        slug = doc["slug"]
        current = chosen.get(slug)
        if current is None:
            chosen[slug] = doc
            continue
        if document_source_quality(doc) > document_source_quality(current):
            winner, loser = doc, current
            chosen[slug] = doc
        else:
            winner, loser = current, doc
        duplicates.append({
            "slug": slug,
            "keptSourcePath": winner.get("sourcePath"),
            "discardedSourcePath": loser.get("sourcePath"),
            "keptTitle": winner.get("title"),
            "discardedTitle": loser.get("title"),
        })
    return list(chosen.values()), duplicates


def lit(v): return "'"+str(v).replace("'","''")+"'"
# نرمال‌ساز فارسی برای نمایهٔ FTS5؛ آینهٔ دقیق normalizePersianText در
# worker/src/persian-text.js است — هر تغییری در یکی باید در دیگری هم اعمال شود
# (تست برابری در tests/test_fts_normalizer.py).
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


def _fts_norm_update_statement(norm_rows, title_norm, slug):
    """یک UPDATE که متن نرمال‌شدهٔ یک دسته مادهٔ یک قانون را در legal_articles_search می‌نویسد.

    اتصال payload با article_number است (در هر قانون یکتا) و تریگر AFTER UPDATE روی
    legal_articles_search نمایهٔ FTS را همگام می‌کند.
    """
    payload = json.dumps(norm_rows, ensure_ascii=False, separators=(",", ":"))
    return ("""UPDATE legal_articles_search SET body_norm=j.norm, law_title_norm=?2
        FROM (SELECT json_extract(jj.value,'$.number') AS num, json_extract(jj.value,'$.norm') AS norm
              FROM json_each(?1) jj) j
        WHERE legal_articles_search.article_number=j.num
          AND legal_articles_search.id IN (SELECT a.id FROM legal_articles a JOIN legal_laws l ON l.id=a.law_id WHERE l.slug=?3)""",
        [payload, title_norm, slug])


def fts_norm_statements(doc, include_fts_norm=True):
    """دستورهای UPDATE متن نرمال‌شده برای مواد یک سند؛ بدون پرچم، تهی برمی‌گردد.

    تریگرهای INSERT روی legal_articles پیش‌تر رونوشت خام را در legal_articles_search
    نوشته‌اند، پس نمایه بدون این دستورها هم کار می‌کند؛ این دستورها فقط رونوشت خام
    را با نرمال‌شده جایگزین می‌کنند. دسته‌بندی مثل sql_for است (≤۲۰ ماده / ۴۸KB)
    تا زیر سقف‌های D1 بماند.
    """
    if not include_fts_norm:
        return []
    title_norm = normalize_persian_text(doc.get("title") or "")
    slug = doc["slug"]
    statements = []
    chunk = []
    chunk_bytes = 0
    seen = set()
    for article in doc.get("articles") or []:
        number = article.get("number")
        if not number or number in seen:
            continue
        seen.add(number)
        row = {"number": number, "norm": normalize_persian_text(article.get("body") or "")}
        encoded = json.dumps(row, ensure_ascii=False, separators=(",", ":"))
        encoded_bytes = len(encoded.encode("utf-8"))
        if chunk and (len(chunk) >= 20 or chunk_bytes + encoded_bytes > 48_000):
            statements.append(_fts_norm_update_statement(chunk, title_norm, slug))
            chunk = []
            chunk_bytes = 0
        chunk.append(row)
        chunk_bytes += encoded_bytes
    if chunk:
        statements.append(_fts_norm_update_statement(chunk, title_norm, slug))
    return statements


def sql_for(d, include_fts_norm=True):
    vals=[lit(d["slug"]),lit(d["title"]),lit(d["lawType"]),
          lit(d.get("issuingAuthority")) if d.get("issuingAuthority") else "NULL",
          lit(d.get("approvedDate")) if d.get("approvedDate") else "NULL",
          "NULL","NULL","'verified'",lit(d["sourceName"]),lit(d["sourceUrl"]),
          lit(d["notes"]),"NULL",
          lit(d.get("documentNumber")) if d.get("documentNumber") else "NULL",
          lit(d.get("documentDate")) if d.get("documentDate") else "NULL",
          lit(d.get("subject")) if d.get("subject") else "NULL",
          lit(d["officialSourceUrl"]) if d.get("officialSourceUrl") else "NULL",
          lit(d["discoverySourceUrl"]) if d.get("discoverySourceUrl") else "NULL",
          lit(d["contentSha256"]) if d.get("contentSha256") else "NULL"]
    law_sql=("INSERT OR IGNORE INTO legal_laws (slug,title,law_type,issuing_authority,approved_date,publication_date,effective_date,status,source_name,source_url,notes,created_by,document_number,document_date,subject,official_source_url,discovery_source_url,content_sha256) VALUES ("+",".join(vals)+");")
    statements=[(law_sql, [])]

    chunk=[]
    chunk_bytes=0
    for article in d["articles"]:
        encoded=json.dumps(article,ensure_ascii=False,separators=(",",":"))
        encoded_bytes=len(encoded.encode("utf-8"))
        if chunk and (len(chunk)>=20 or chunk_bytes+encoded_bytes>48_000):
            payload=json.dumps(chunk,ensure_ascii=False,separators=(",",":"))
            statements.append((
                "INSERT OR IGNORE INTO legal_articles (law_id,article_number,heading,body,status) "
                "SELECT l.id,json_extract(j.value,'$.number'),json_extract(j.value,'$.heading'),json_extract(j.value,'$.body'),'verified' "
                "FROM legal_laws l,json_each(?) j WHERE l.slug=?;",
                [payload,d["slug"]]
            ))
            chunk=[]
            chunk_bytes=0
        chunk.append(article)
        chunk_bytes+=encoded_bytes
    if chunk:
        payload=json.dumps(chunk,ensure_ascii=False,separators=(",",":"))
        statements.append((
            "INSERT OR IGNORE INTO legal_articles (law_id,article_number,heading,body,status) "
            "SELECT l.id,json_extract(j.value,'$.number'),json_extract(j.value,'$.heading'),json_extract(j.value,'$.body'),'verified' "
            "FROM legal_laws l,json_each(?) j WHERE l.slug=?;",
            [payload,d["slug"]]
        ))
    statements.extend(fts_norm_statements(d, include_fts_norm))
    return statements


def send(statements, inserted):
    """Submit a bounded batch and count actual D1 row changes, not attempted inserts."""
    if not statements:
        return
    response=requests.post(
        D1,
        headers={"Authorization":f"Bearer {TOKEN}","Content-Type":"application/json"},
        json={"batch":[{"sql":sql,"params":params} for sql,params in statements]},
        timeout=240,
    )
    if response.status_code!=200:
        raise RuntimeError(f"D1 HTTP {response.status_code}: {response.text[:1000]}")
    result=response.json()
    items=result.get("result") or []
    if not result.get("success") or any(not item.get("success",True) for item in items):
        details=result.get("errors",items)
        raise RuntimeError("D1 import batch failed: "+json.dumps(details,ensure_ascii=False)[:1200])
    if len(items)!=len(statements):
        raise RuntimeError(f"D1 returned {len(items)} batch results for {len(statements)} statements")
    for (sql,_), item in zip(statements,items):
        changes=int((item.get("meta") or {}).get("changes") or 0)
        if sql.startswith("INSERT OR IGNORE INTO legal_laws"):
            inserted["laws"]+=changes
        elif sql.startswith("INSERT OR IGNORE INTO legal_articles"):
            inserted["articles"]+=changes


def d1_query(sql, params=None):
    global D1_ROWS_READ_TOTAL
    response=requests.post(
        D1,
        headers={"Authorization":f"Bearer {TOKEN}","Content-Type":"application/json"},
        json={"sql":sql,"params":params or []},
        timeout=120,
    )
    if response.status_code!=200:
        raise RuntimeError(f"D1 audit HTTP {response.status_code}: {response.text[:800]}")
    payload=response.json()
    if not payload.get("success"):
        raise RuntimeError("D1 audit query failed: "+json.dumps(payload.get("errors",[]),ensure_ascii=False)[:800])
    result=payload.get("result") or []
    if isinstance(result,list) and result:
        first=result[0] or {}
        D1_ROWS_READ_TOTAL += int(((first.get("meta") or {}).get("rows_read") or 0))
        return first.get("results") or []
    if isinstance(result,dict):
        D1_ROWS_READ_TOTAL += int(((result.get("meta") or {}).get("rows_read") or 0))
        return result.get("results") or []
    return []


_FTS_READY_CACHE = None

def fts_search_ready():
    """True وقتی مهاجرت ۰۰۵۱ (جدول جست‌وجو + نمایهٔ FTS) روی دیتابیس هدف اعمال شده است.

    یک‌بار در هر اجرا بررسی می‌شود؛ در صورت هر خطا False برمی‌گردد تا واردسازی بدون
    دستورهای نرمال‌سازی ادامه یابد (تریگرها در این صورت رونوشت خام را نگه می‌دارند
    و نمایه همچنان قابل‌جست‌وجو می‌ماند).
    """
    global _FTS_READY_CACHE
    if _FTS_READY_CACHE is not None:
        return _FTS_READY_CACHE
    try:
        rows = d1_query("SELECT COUNT(*) AS n FROM sqlite_master WHERE type IN ('table','trigger') AND name IN ('legal_articles_search','legal_articles_fts')")
        _FTS_READY_CACHE = bool(rows) and int(rows[0].get("n") or 0) >= 2
    except Exception as exc:
        print(f"WARNING: FTS readiness check failed ({exc}); continuing without FTS normalization.")
        _FTS_READY_CACHE = False
    return _FTS_READY_CACHE


_AUDIT_CACHE = None

def audit_database():
    # یک اسکن legal_laws به‌جای چهار اسکن جداگانه: شمارش کل قوانین، تجمیع
    # بر اساس نوع/وضعیت، پوشش پیوند رسمی و شمارش بر اساس منبع، همه از یک
    # GROUP BY ترکیبی در پایتون ساخته می‌شوند؛ شکل گزارش بدون تغییر می‌ماند.
    # (پیش‌تر: laws و types و official_links و sources، هرکدام یک اسکن کامل
    # legal_laws؛ ~۶٬۳۶۵ ردیف در هر اسکن، یعنی ~۱۹٬۰۰۰ ردیف اضافه در هر اجرا.)
    # آمار تجمیعی فقط یک بار در هر اجرا حساب می‌شود و نتیجه در حافظهٔ اسکریپت
    # نگه داشته می‌شود؛ هر دو مسیر گزارش (تعویق سهمیه و موفقیت) همان نتیجه را
    # دوباره استفاده می‌کنند تا اسکن کامل جدول مواد (COUNT(*) روی کل
    # legal_articles) هرگز در یک اجرا تکرار نشود.
    global _AUDIT_CACHE
    if _AUDIT_CACHE is not None:
        return _AUDIT_CACHE
    combined = d1_query("""SELECT law_type AS type, status,
        CASE WHEN official_source_url IS NOT NULL AND TRIM(official_source_url)<>'' THEN 1 ELSE 0 END AS has_official_link,
        CASE WHEN source_name LIKE 'پایگاه خبری اختبار%' THEN 1 ELSE 0 END AS is_ekhtebar_source,
        COALESCE(source_name,'(بدون منبع)') AS source_name, COUNT(*) AS count
        FROM legal_laws GROUP BY law_type, status, has_official_link, is_ekhtebar_source, source_name
        ORDER BY law_type, status, source_name""")
    articles = d1_query("""SELECT COUNT(*) AS total,
        SUM(CASE WHEN status='needs_review' THEN 1 ELSE 0 END) AS needs_review,
        SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified,
        SUM(CASE WHEN status='amended' THEN 1 ELSE 0 END) AS amended,
        SUM(CASE WHEN status='repealed' THEN 1 ELSE 0 END) AS repealed
        FROM legal_articles""")
    other_samples = d1_query("""SELECT slug,title,source_name,source_url,official_source_url,substr(notes,1,220) AS notes
        FROM legal_laws WHERE law_type='other' ORDER BY title LIMIT 40""")
    laws = {"total": 0, "needs_review": 0, "verified": 0, "amended": 0, "repealed": 0, "ekhtebar_source": 0}
    type_status = {}
    official_by_type = {}
    source_counts = {}
    for row in combined:
        count = int(row.get("count") or 0)
        status = row.get("status")
        laws["total"] += count
        if status in laws:
            laws[status] += count
        if row.get("is_ekhtebar_source"):
            laws["ekhtebar_source"] += count
        key = (row.get("type"), row.get("status"))
        type_status[key] = type_status.get(key, 0) + count
        entry = official_by_type.setdefault(row.get("type"), {"type": row.get("type"), "total": 0, "with_official_link": 0})
        entry["total"] += count
        if row.get("has_official_link"):
            entry["with_official_link"] += count
        source_counts[row.get("source_name")] = source_counts.get(row.get("source_name"), 0) + count
    types = [{"type": law_type, "status": status, "count": count}
             for (law_type, status), count in sorted(type_status.items(), key=lambda item: (str(item[0][0]), str(item[0][1])))]
    official_links = [official_by_type[key] for key in sorted(official_by_type, key=str)]
    sources = [{"source_name": name, "count": count}
               for name, count in sorted(source_counts.items(), key=lambda item: (-item[1], str(item[0])))[:20]]
    _AUDIT_CACHE = {"laws": laws, "articles": articles[0] if articles else {},
            "law_type_status": types, "official_links_by_type": official_links,
            "source_name_counts": sources, "other_document_samples": other_samples}
    return _AUDIT_CACHE

def normalize_title(value):
    value = str(value or "").replace("\u200c", " ").replace("\u200f", " ").translate(DIGITS)
    value = value.replace("ي", "ی").replace("ى", "ی").replace("ك", "ک")
    value = value.replace("آئین", "آیین").replace("الاجراء", "الاجرا").replace("اجرائی", "اجرایی")
    value = value.replace("مستأجر", "مستاجر").replace("أ", "ا").replace("إ", "ا")
    value = re.sub(r"[\u064b-\u065f\u0670]", "", value)
    value = re.sub(r"[^\w\s]", " ", value, flags=re.UNICODE)
    value = re.sub(r"[\s\u200c]+", " ", value).strip()
    return value


def priority_coverage(documents, manifest, source_titles=None):
    """Report priority coverage using normalized titles and explicit approval dates."""
    rows = []
    normalized_index = sorted({normalize_title(x) for x in (source_titles or []) if x})
    for required in manifest.get("documents", []):
        aliases = [normalize_title(x) for x in [required.get("title", ""), *required.get("aliases", [])] if x]
        expected_date = normalize_title(required.get("approved_date", ""))

        def matches_title(title):
            return any(
                title == alias or title.startswith(alias + " مصوب") or
                title.startswith(alias + " با اصلاحات") or title.startswith(alias + " (")
                for alias in aliases
            )

        def date_matches(title, doc=None):
            if not expected_date:
                return True
            doc_date = normalize_title((doc or {}).get("approvedDate", ""))
            return doc_date == expected_date or expected_date in title

        parsed_matches = []
        for doc in documents:
            title = normalize_title(doc.get("title", ""))
            if "منسوخ" in title:
                continue
            if matches_title(title) and date_matches(title, doc):
                parsed_matches.append({"title": doc["title"], "slug": doc["slug"], "type": doc["lawType"]})
        indexed_matches = [
            title for title in normalized_index
            if "منسوخ" not in title and matches_title(title) and date_matches(title)
        ]
        status = "present_in_source_mirror" if parsed_matches else (
            "indexed_not_parsed" if indexed_matches else "missing_from_source_mirror"
        )
        rows.append({
            "key": required["key"],
            "required_title": required["title"],
            "domain": required.get("domain", "general"),
            "priority": required.get("priority", "core"),
            "status": status,
            "matches": parsed_matches[:5],
            "indexed_matches": indexed_matches[:5],
        })
    parsed = sum(1 for row in rows if row["status"] == "present_in_source_mirror")
    indexed_only = sum(1 for row in rows if row["status"] == "indexed_not_parsed")
    missing = sum(1 for row in rows if row["status"] == "missing_from_source_mirror")
    by_domain = {}
    for row in rows:
        bucket = by_domain.setdefault(row["domain"], {
            "total":0,"present_in_source_mirror":0,"parsed_in_source_mirror":0,
            "indexed_not_parsed":0,"missing_from_source_mirror":0,"verified":0
        })
        bucket["total"] += 1
        if row["status"] == "present_in_source_mirror":
            bucket["present_in_source_mirror"] += 1
            bucket["parsed_in_source_mirror"] += 1
            bucket["verified"] += 1
        elif row["status"] == "indexed_not_parsed":
            bucket["present_in_source_mirror"] += 1
            bucket["indexed_not_parsed"] += 1
        else:
            bucket["missing_from_source_mirror"] += 1
    return {
        "total_required":len(rows),
        "present_in_source_mirror":parsed+indexed_only,
        "parsed_in_source_mirror":parsed,
        "indexed_not_parsed":indexed_only,
        "missing_from_source_mirror":missing,
        "verified":parsed,
        "by_domain":by_domain,
        "documents":rows,
    }


def build_metadata_update_statements(documents, existing_rows, max_updates=MAX_METADATA_UPDATES_PER_RUN):
    """Backfill explicit metadata for unchanged, already-approved documents without touching their text."""
    existing = {row["slug"]: row for row in existing_rows}
    statements = []
    for doc in sorted(documents, key=lambda item: item["slug"]):
        row = existing.get(doc["slug"])
        if not row or row.get("status") not in {"verified", "amended", "repealed"}:
            continue
        if not row.get("content_sha256") or row.get("content_sha256") != doc.get("contentSha256"):
            continue
        fields = {
            "law_type": doc.get("lawType"),
            "issuing_authority": doc.get("issuingAuthority"),
            "approved_date": doc.get("approvedDate"),
            "document_number": doc.get("documentNumber"),
            "document_date": doc.get("documentDate"),
            "subject": doc.get("subject"),
        }
        changes = {key: value for key, value in fields.items() if value is not None and row.get(key) != value}
        # A document with an explicit approval/session date but no document-number
        # field must not inherit a number from a cited precedent or proposal.
        if doc.get("approvalDateExplicit") and not doc.get("documentNumberExplicit") and row.get("document_number") is not None:
            changes["document_number"] = None
        if not changes:
            continue
        assignments = ", ".join(f"{key}=?{index + 1}" for index, key in enumerate(changes))
        params = list(changes.values()) + [doc["slug"], doc["contentSha256"]]
        slug_index = len(changes) + 1
        hash_index = slug_index + 1
        sql = (
            f"UPDATE legal_laws SET {assignments}, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') "
            f"WHERE slug=?{slug_index} AND content_sha256=?{hash_index} "
            "AND status IN ('verified','amended','repealed')"
        )
        statements.append((sql, params))
        if len(statements) >= max_updates:
            break
    return statements


def apply_metadata_updates(statements):
    if not statements:
        return 0
    updated = 0
    for start in range(0, len(statements), 80):
        batch = statements[start:start+80]
        response = requests.post(
            D1,
            headers={"Authorization":f"Bearer {TOKEN}","Content-Type":"application/json"},
            json={"batch":[{"sql":sql,"params":params} for sql,params in batch]},
            timeout=180,
        )
        if response.status_code != 200:
            raise RuntimeError(f"Legal metadata backfill HTTP {response.status_code}: {response.text[:800]}")
        result = response.json()
        items = result.get("result") or []
        if not result.get("success") or len(items) != len(batch) or any(not item.get("success",True) for item in items):
            raise RuntimeError("Legal metadata backfill failed: "+json.dumps(result.get("errors",items),ensure_ascii=False)[:1000])
        updated += sum(int((item.get("meta") or {}).get("changes") or 0) for item in items)
    return updated


def document_fingerprint(doc):
    """Fingerprint legal text plus metadata that changes retrieval and source attribution."""
    payload = {
        "contentSha256": doc.get("contentSha256"),
        "lawType": doc.get("lawType"),
        "sourceUrl": doc.get("sourceUrl"),
        "officialSourceUrl": doc.get("officialSourceUrl") or "",
        "sourceName": doc.get("sourceName"),
        "issuingAuthority": doc.get("issuingAuthority"),
        "approvedDate": doc.get("approvedDate"),
        "documentNumber": doc.get("documentNumber"),
        "documentDate": doc.get("documentDate"),
        "subject": doc.get("subject"),
    }
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()


def is_metadata_unchanged(doc, row):
    """Whether the retrieval/source metadata of a parsed document matches the stored law.

    Must mirror the metadata comparison inside partition_document_updates.
    law_type is compared only for needs_review laws (verified laws keep the
    stored classification unless their text changes).
    """
    fields = {
        "source_url": doc.get("sourceUrl"),
        "official_source_url": doc.get("officialSourceUrl") or None,
        "source_name": doc.get("sourceName"),
    }
    if row.get("status") == "needs_review":
        fields["law_type"] = doc.get("lawType")
    return all(field not in row or row.get(field) == value for field, value in fields.items())


LAW_ROW_COLUMNS = ("slug,content_sha256,status,law_type,source_url,official_source_url,source_name,"
    "issuing_authority,approved_date,document_number,document_date,subject")


def fetch_law_rows():
    """Stage 1 of change detection: law-level rows only — no article scan."""
    return d1_query(f"SELECT {LAW_ROW_COLUMNS} FROM legal_laws")


def fetch_article_counts(slugs):
    """Stage 2 of change detection: article counts only for the given slugs.

    The slug lookup uses the UNIQUE index on legal_laws.slug and the counts
    use the (law_id, status) index on legal_articles, so only those laws'
    articles are read. Slugs are batched in chunks of ARTICLE_COUNT_CHUNK so
    no query exceeds D1's 100 bound-parameter limit.
    """
    counts = {}
    for start in range(0, len(slugs), ARTICLE_COUNT_CHUNK):
        chunk = slugs[start:start + ARTICLE_COUNT_CHUNK]
        placeholders = ",".join(f"?{i + 1}" for i in range(len(chunk)))
        for row in d1_query(
            f"""SELECT l.slug,
                SUM(CASE WHEN a.status IN ('verified','amended','repealed') THEN 1 ELSE 0 END) AS protected_articles,
                SUM(CASE WHEN a.status='verified' THEN 1 ELSE 0 END) AS verified_articles,
                COUNT(a.id) AS existing_articles
                FROM legal_laws l LEFT JOIN legal_articles a ON a.law_id=l.id
                WHERE l.slug IN ({placeholders}) GROUP BY l.slug""",
            chunk,
        ):
            counts[row["slug"]] = row
    return counts


def load_existing_rows(documents):
    """Staged change detection: read law-level rows for every law, then article
    counts only for laws whose content or metadata changed — plus verified
    budget documents, whose resegmentation decision needs the counts even when
    the approved source bytes are unchanged. Unchanged documents never trigger
    an article scan.

    Returns rows in the same shape partition_document_updates and
    build_metadata_update_statements expect; rows without counts simply lack
    the count keys, which partition treats as "article rows unchanged".
    """
    rows = fetch_law_rows()
    by_slug = {row["slug"]: row for row in rows}
    need_counts = []
    for doc in documents:
        row = by_slug.get(doc["slug"])
        if row is None:
            continue
        content_unchanged = bool(row.get("content_sha256") and row.get("content_sha256") == doc.get("contentSha256"))
        if not content_unchanged or not is_metadata_unchanged(doc, row):
            need_counts.append(doc["slug"])
        elif row.get("status") == "verified" and "بودجه" in (doc.get("title") or ""):
            need_counts.append(doc["slug"])
    if need_counts:
        counts = fetch_article_counts(sorted(set(need_counts)))
        for slug, count_row in counts.items():
            row = by_slug.get(slug)
            if row is not None:
                for key in ("protected_articles", "verified_articles", "existing_articles"):
                    if key in count_row:
                        row[key] = count_row[key]
    return rows


def partition_document_updates(documents, existing_rows):
    """Separate new, unchanged, safely refreshable and protected source documents."""
    existing = {row["slug"]: row for row in existing_rows}
    new_docs, refreshable_docs, verified_reparse_docs, protected_docs, unchanged = [], [], [], [], 0
    for doc in documents:
        row = existing.get(doc["slug"])
        if row is None:
            new_docs.append(doc)
            continue
        old_hash = row.get("content_sha256")
        content_unchanged = bool(old_hash and old_hash == doc.get("contentSha256"))
        expected_articles = len(doc.get("articles") or [])
        existing_articles = row.get("existing_articles")
        article_rows_unchanged = True
        if existing_articles is not None:
            existing_articles = int(existing_articles or 0)
            doc["_existingArticleCount"] = existing_articles
            article_rows_unchanged = existing_articles == expected_articles
        metadata_unchanged = is_metadata_unchanged(doc, row)
        if content_unchanged and metadata_unchanged and article_rows_unchanged:
            unchanged += 1
            continue
        protected_articles = int(row.get("protected_articles") or 0)
        if (
            row.get("status") == "verified"
            and doc.get("sourceName") in {"پایگاه خبری اختبار (منبع مورد تأیید آکادمی)", "سامانه ملی قوانین و مقررات / روزنامه رسمی (پیوند مستقیم در سند)"}
            and row.get("source_name") in {"پایگاه خبری اختبار (منبع مورد تأیید آکادمی)", "سامانه ملی قوانین و مقررات / روزنامه رسمی (پیوند مستقیم در سند)"}
            and "بودجه" in doc.get("title", "")
            and content_unchanged
            and not article_rows_unchanged
            and existing_articles is not None
            and existing_articles > 0
            and protected_articles == existing_articles
            and int(row.get("verified_articles") or 0) == existing_articles
        ):
            # Apply only parser-driven budget resegmentation: approved source bytes
            # are identical and every existing article is protected. Archive first.
            verified_reparse_docs.append((doc, old_hash))
        elif row.get("status") == "needs_review" and protected_articles == 0:
            refreshable_docs.append((doc, old_hash))
        else:
            protected_docs.append((doc, old_hash))
    return new_docs, refreshable_docs, verified_reparse_docs, protected_docs, unchanged


def refresh_statements(doc, version_key=None, include_fts_norm=True):
    """Build a guarded replacement and archive the full previous version first."""
    slug = doc["slug"]
    version_key = version_key or uuid.uuid4().hex
    protected = "NOT EXISTS (SELECT 1 FROM legal_articles p WHERE p.law_id=legal_laws.id AND p.status IN ('verified','amended','repealed'))"
    statements = [
        (f"""INSERT INTO legal_document_versions
            (version_key,law_id,slug,title,law_type,status,issuing_authority,approved_date,publication_date,
             effective_date,source_name,source_url,official_source_url,discovery_source_url,notes,content_sha256,archive_reason)
            SELECT ?1,id,slug,title,law_type,status,issuing_authority,approved_date,publication_date,
             effective_date,source_name,source_url,official_source_url,discovery_source_url,notes,content_sha256,
             'automatic_source_refresh'
            FROM legal_laws WHERE slug=?2 AND status='needs_review' AND {protected}""",
         [version_key,slug]),
        ("""INSERT INTO legal_article_versions
            (version_id,original_article_id,article_number,heading,body,status)
            SELECT v.id,a.id,a.article_number,a.heading,a.body,a.status
            FROM legal_document_versions v JOIN legal_articles a ON a.law_id=v.law_id
            WHERE v.version_key=?1""", [version_key]),
        (f"""UPDATE legal_laws SET title=?1,law_type=?2,source_name=?3,source_url=?4,notes=?5,
            official_source_url=?6,discovery_source_url=?7,content_sha256=?8,
            issuing_authority=?9,approved_date=?10,document_number=?11,document_date=?12,subject=?13,
            updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE slug=?14 AND status='needs_review' AND {protected}""",
         [doc["title"],doc["lawType"],doc["sourceName"],doc["sourceUrl"],doc["notes"],
          doc.get("officialSourceUrl") or None,doc.get("discoverySourceUrl") or None,doc["contentSha256"],
          doc.get("issuingAuthority"),doc.get("approvedDate"),doc.get("documentNumber"),doc.get("documentDate"),doc.get("subject"),slug]),
        (f"""DELETE FROM legal_articles WHERE law_id=(SELECT id FROM legal_laws WHERE slug=?1 AND status='needs_review')
            AND status='needs_review'
            AND NOT EXISTS (SELECT 1 FROM legal_articles p WHERE p.law_id=(SELECT id FROM legal_laws WHERE slug=?1)
              AND p.status IN ('verified','amended','repealed'))""", [slug]),
    ]
    chunk = []
    chunk_bytes = 0
    for article in doc["articles"]:
        encoded = json.dumps(article,ensure_ascii=False,separators=(",",":"))
        encoded_bytes = len(encoded.encode("utf-8"))
        if chunk and (len(chunk) >= 50 or chunk_bytes + encoded_bytes > 48_000):
            payload = json.dumps(chunk,ensure_ascii=False,separators=(",",":"))
            statements.append((
                f"""INSERT INTO legal_articles (law_id,article_number,heading,body,status)
                    SELECT l.id,json_extract(j.value,'$.number'),json_extract(j.value,'$.heading'),
                    json_extract(j.value,'$.body'),'needs_review'
                    FROM legal_laws l,json_each(?1) j WHERE l.slug=?2 AND l.status='needs_review'
                    AND NOT EXISTS (SELECT 1 FROM legal_articles p WHERE p.law_id=l.id
                      AND p.status IN ('verified','amended','repealed'))""",
                [payload,slug]))
            chunk = []
            chunk_bytes = 0
        chunk.append(article)
        chunk_bytes += encoded_bytes
    if chunk:
        payload = json.dumps(chunk,ensure_ascii=False,separators=(",",":"))
        statements.append((
            f"""INSERT INTO legal_articles (law_id,article_number,heading,body,status)
                SELECT l.id,json_extract(j.value,'$.number'),json_extract(j.value,'$.heading'),
                json_extract(j.value,'$.body'),'needs_review'
                FROM legal_laws l,json_each(?1) j WHERE l.slug=?2 AND l.status='needs_review'
                AND NOT EXISTS (SELECT 1 FROM legal_articles p WHERE p.law_id=l.id
                  AND p.status IN ('verified','amended','repealed'))""",
            [payload,slug]))
    statements.append((
        """UPDATE legal_document_update_queue SET review_status='accepted',
            reviewed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            review_note='به‌روزرسانی خودکار؛ نسخه قبلی و مواد آن تأییدنشده بودند.'
            WHERE slug=?1 AND proposed_sha256=?2 AND review_status='needs_review'
            AND EXISTS (SELECT 1 FROM legal_laws l WHERE l.slug=?1 AND l.status='needs_review'
              AND NOT EXISTS (SELECT 1 FROM legal_articles p WHERE p.law_id=l.id
                AND p.status IN ('verified','amended','repealed')))""",
        [slug,doc["contentSha256"]]))
    statements.extend(fts_norm_statements(doc, include_fts_norm))
    return statements


def is_d1_daily_write_quota_error(error):
    message = str(error).lower()
    return "7500" in message or "daily row write limit" in message


def limit_refresh_batch(refreshable_docs, max_article_rows=MAX_REFRESH_ARTICLES_PER_RUN):
    """Bound daily D1 writes while preserving deterministic progress across scheduled runs.

    Callers pass either (doc, old_hash) pairs (refreshable unverified documents)
    or bare doc dicts (verified budget reparse candidates); item shapes are
    preserved in the returned lists so each downstream consumer keeps its
    expected input. Indexing a bare dict with [0] raises KeyError: 0, which
    used to crash the nightly import before any write.
    """
    selected, deferred = [], []
    selected_articles = 0
    deferred_articles = 0
    for item in refreshable_docs:
        doc = item[0] if isinstance(item, (list, tuple)) else item
        article_count = max(1, len(doc.get("articles") or []), int(doc.get("_existingArticleCount") or 0))
        if article_count > max_article_rows or selected_articles + article_count > max_article_rows:
            deferred.append(item)
            deferred_articles += article_count
            continue
        selected.append(item)
        selected_articles += article_count
    return selected, deferred, selected_articles, deferred_articles


def limit_new_batch(new_docs, max_article_rows=MAX_NEW_ARTICLES_PER_RUN):
    """Bound new legal text writes separately from refresh/version-archive writes."""
    selected, deferred = [], []
    selected_articles = 0
    deferred_articles = 0
    for doc in new_docs:
        article_count = max(1, len(doc.get("articles") or []))
        if article_count > max_article_rows or selected_articles + article_count > max_article_rows:
            deferred.append(doc)
            deferred_articles += article_count
            continue
        selected.append(doc)
        selected_articles += article_count
    return selected, deferred, selected_articles, deferred_articles



def verified_reparse_statements(doc, include_fts_norm=True):
    """Archive and replace articles for a trusted, unchanged-source parser resegmentation."""
    slug = doc["slug"]
    content_hash = doc["contentSha256"]
    version_key = f"parser-resegmentation:{slug}:{content_hash}:{len(doc.get('articles') or [])}"
    now = datetime.now(timezone.utc).isoformat()
    statements = [
        (
            """INSERT OR IGNORE INTO legal_document_versions
            (version_key,law_id,slug,title,law_type,status,issuing_authority,approved_date,
             publication_date,effective_date,source_name,source_url,official_source_url,
             discovery_source_url,notes,content_sha256,archive_reason)
            SELECT ?1,id,slug,title,law_type,status,issuing_authority,approved_date,
                   publication_date,effective_date,source_name,source_url,official_source_url,
                   discovery_source_url,notes,content_sha256,'parser_resegmentation'
            FROM legal_laws WHERE slug=?2 AND status='verified' AND content_sha256=?3""",
            [version_key, slug, content_hash],
        ),
        (
            """INSERT OR IGNORE INTO legal_article_versions
            (version_id,original_article_id,article_number,heading,body,status)
            SELECT v.id,a.id,a.article_number,a.heading,a.body,a.status
            FROM legal_document_versions v
            JOIN legal_laws l ON l.id=v.law_id
            JOIN legal_articles a ON a.law_id=l.id
            WHERE v.version_key=?1 AND l.slug=?2 AND l.content_sha256=?3""",
            [version_key, slug, content_hash],
        ),
        (
            """DELETE FROM legal_articles
            WHERE law_id=(SELECT id FROM legal_laws
                          WHERE slug=?1 AND status='verified' AND content_sha256=?2)""",
            [slug, content_hash],
        ),
    ]
    for article in doc.get("articles") or []:
        statements.append((
            """INSERT INTO legal_articles (law_id,article_number,heading,body,status)
            SELECT id,?1,?2,?3,status FROM legal_laws
            WHERE slug=?4 AND status='verified' AND content_sha256=?5""",
            [article.get("number"), article.get("heading"), article.get("body"), slug, content_hash],
        ))
    statements.extend([
        (
            """UPDATE legal_laws SET updated_at=?1
            WHERE slug=?2 AND status='verified' AND content_sha256=?3""",
            [now, slug, content_hash],
        ),
        (
            """UPDATE legal_document_update_queue
            SET review_status='accepted',reviewed_at=?1,
                review_note='بازبینی داخلی: بازچینش ساختاری تبصره‌های سند بودجه؛ هش منبع بدون تغییر است و نسخه قبلی سند و مواد بایگانی شد.'
            WHERE slug=?2 AND proposed_sha256=?3 AND review_status='needs_review'""",
            [now, slug, content_hash],
        ),
    ])
    statements.extend(fts_norm_statements(doc, include_fts_norm))
    return statements


def reparse_verified_documents(documents, include_fts_norm=True):
    """Reparse trusted, unchanged-source budget documents and preserve full version history."""
    stats = {
        "selected": len(documents),
        "documents_reparsed": 0,
        "articles_archived": 0,
        "articles_inserted": 0,
        "errors": [],
    }
    for doc in documents:
        statements = verified_reparse_statements(doc, include_fts_norm)
        try:
            response = requests.post(
                D1,
                headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
                json={"batch": [{"sql": sql, "params": params} for sql, params in statements]},
                timeout=240,
            )
            if response.status_code != 200:
                raise RuntimeError(f"Legal parser resegmentation HTTP {response.status_code}: {response.text[:800]}")
            result = response.json()
            results = result.get("result") or []
            if not result.get("success") or len(results) != len(statements) or any(not item.get("success", True) for item in results):
                raise RuntimeError("Legal parser resegmentation batch failed: " + json.dumps(result.get("errors", results), ensure_ascii=False)[:1000])
            stats["documents_reparsed"] += 1
            stats["articles_archived"] += int(doc.get("_existingArticleCount") or 0)
            stats["articles_inserted"] += len(doc.get("articles") or [])
        except Exception as exc:
            if is_d1_daily_write_quota_error(exc):
                raise
            stats["errors"].append({"slug": doc.get("slug"), "error": str(exc)})
    return stats


def refresh_unverified_documents(refreshable_docs, include_fts_norm=True):
    """Replace only needs_review text; verified/amended/repealed content is never touched."""
    if not refreshable_docs:
        return {"documents_updated":0,"versions_archived":0,"articles_archived":0,
                "articles_deleted":0,"articles_inserted":0,"queue_accepted":0,"skipped_large":0}
    stats = {"documents_updated":0,"versions_archived":0,"articles_archived":0,"articles_deleted":0,"articles_inserted":0,"queue_accepted":0,"skipped_large":0}
    batch = []
    batch_bytes = 0

    def submit(items):
        if not items:
            return
        response = requests.post(D1,headers={"Authorization":f"Bearer {TOKEN}","Content-Type":"application/json"},
            json={"batch":[{"sql":sql,"params":params} for sql,params in items]},timeout=240)
        if response.status_code != 200:
            raise RuntimeError(f"Legal auto-refresh HTTP {response.status_code}: {response.text[:800]}")
        result = response.json()
        results = result.get("result") or []
        if not result.get("success") or len(results) != len(items) or any(not item.get("success",True) for item in results):
            raise RuntimeError("Legal auto-refresh batch failed: "+json.dumps(result.get("errors",results),ensure_ascii=False)[:1000])
        for (sql,_),item in zip(items,results):
            changes = int((item.get("meta") or {}).get("changes") or 0)
            if sql.startswith("INSERT INTO legal_document_versions"):
                stats["versions_archived"] += changes
            elif sql.startswith("INSERT INTO legal_article_versions"):
                stats["articles_archived"] += changes
            elif sql.startswith("UPDATE legal_laws SET"):
                stats["documents_updated"] += changes
            elif sql.startswith("DELETE FROM legal_articles"):
                stats["articles_deleted"] += changes
            elif sql.startswith("INSERT INTO legal_articles"):
                stats["articles_inserted"] += changes
            elif sql.startswith("UPDATE legal_document_update_queue"):
                stats["queue_accepted"] += changes

    for doc,_previous_hash in refreshable_docs:
        statements = refresh_statements(doc,uuid.uuid4().hex, include_fts_norm)
        sizes = [len(sql.encode("utf-8"))+len(json.dumps(params,ensure_ascii=False).encode("utf-8")) for sql,params in statements]
        if any(size > 3_500_000 for size in sizes):
            stats["skipped_large"] += 1
            continue
        # Split very large documents across bounded D1 batches. If a daily quota
        # interrupts midway, article-count reconciliation will safely resume them.
        for statement, statement_size in zip(statements, sizes):
            if batch and (len(batch) >= 90 or batch_bytes+statement_size > 3_500_000):
                submit(batch)
                batch=[]
                batch_bytes=0
            batch.append(statement)
            batch_bytes += statement_size
    if batch:
        submit(batch)
    return stats


def queue_changed_documents(changed_docs):
    """Persist changed source proposals; auto-refreshed unverified records are marked accepted."""
    if not changed_docs:
        return 0
    statements = []
    for doc, previous_hash in changed_docs:
        payload_doc = {key: value for key, value in doc.items() if not key.startswith("_")}
        payload = json.dumps(payload_doc, ensure_ascii=False, separators=(",", ":"))
        statements.append({
            "sql": """INSERT OR IGNORE INTO legal_document_update_queue
                (law_id,slug,title,previous_sha256,proposed_sha256,proposed_payload_json,discovery_source_url,official_source_url)
                SELECT id,?1,?2,?3,?4,?5,?6,?7 FROM legal_laws WHERE slug=?1""",
            "params": [doc["slug"], doc["title"], previous_hash, document_fingerprint(doc), payload,
                       doc.get("discoverySourceUrl") or doc.get("sourceUrl"), doc.get("officialSourceUrl") or None],
        })
    inserted = 0
    for start in range(0, len(statements), 40):
        batch = statements[start:start+40]
        response=requests.post(D1,headers={"Authorization":f"Bearer {TOKEN}","Content-Type":"application/json"},
            json={"batch":batch},timeout=240)
        if response.status_code != 200:
            raise RuntimeError(f"Legal update queue HTTP {response.status_code}: {response.text[:800]}")
        result=response.json()
        items=result.get("result") or []
        if not result.get("success") or len(items) != len(batch) or any(not item.get("success",True) for item in items):
            raise RuntimeError("Legal update queue batch failed: "+json.dumps(result.get("errors",items),ensure_ascii=False)[:1000])
        inserted += sum(int((item.get("meta") or {}).get("changes") or 0) for item in items)
    return inserted


def main():
    index=get_index(); files=get_files()
    print(f"Source mirror: {len(files)} Markdown files; parsing...")
    docs=[]; skipped=0; errors=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        futures={pool.submit(parse_doc,p,index):p for p in files}
        for f in concurrent.futures.as_completed(futures):
            p=futures[f]
            try:
                d,reason=f.result()
                if d: docs.append(d)
                else: skipped+=1; errors.append({"file":p,"reason":reason})
            except Exception as e: skipped+=1; errors.append({"file":p,"reason":str(e)[:250]})
    parsed_count = len(docs)
    docs, duplicate_sources = deduplicate_documents(docs)
    phase_skipped = [d for d in docs if d["lawType"] not in PHASE_TYPES[IMPORT_PHASE]]
    docs = [d for d in docs if d["lawType"] in PHASE_TYPES[IMPORT_PHASE]]
    docs.sort(key=lambda x:x["slug"])
    print(f"Phase: {IMPORT_PHASE}; parsed {parsed_count}; selected {len(docs)}; excluded by phase {len(phase_skipped)}; parse-skipped {skipped}.")
    existing_rows = load_existing_rows(docs)
    metadata_candidates = build_metadata_update_statements(docs, existing_rows, max_updates=len(docs)+1)
    metadata_batch = metadata_candidates[:MAX_METADATA_UPDATES_PER_RUN]
    metadata_updates_deferred = max(0, len(metadata_candidates) - len(metadata_batch))
    metadata_updates_applied = 0
    if metadata_batch:
        try:
            metadata_updates_applied = apply_metadata_updates(metadata_batch)
        except RuntimeError as metadata_error:
            if not is_d1_daily_write_quota_error(metadata_error):
                raise
            metadata_updates_deferred += len(metadata_batch)
        if metadata_updates_applied:
            existing_rows = load_existing_rows(docs)
    new_docs, refreshable_docs, verified_reparse_docs, protected_docs, unchanged_docs = partition_document_updates(docs, existing_rows)
    changed_docs = refreshable_docs + protected_docs
    all_changed_count = len(changed_docs) + len(verified_reparse_docs)
    refresh_batch, refresh_deferred, refresh_articles_selected, refresh_articles_deferred = limit_refresh_batch(refreshable_docs)
    new_batch, new_deferred, new_articles_selected, new_articles_deferred = limit_new_batch(new_docs)
    queued_updates = 0
    refresh_stats = {"documents_updated":0,"versions_archived":0,"articles_archived":0,
                     "articles_deleted":0,"articles_inserted":0,"queue_accepted":0,"skipped_large":0}
    reparse_stats = {"selected":0,"documents_reparsed":0,"articles_archived":0,"articles_inserted":0,"errors":[]}
    reparse_candidates = [doc for doc, _old_hash in verified_reparse_docs]
    reparse_batch, reparse_deferred, reparse_articles_selected, reparse_articles_deferred = limit_refresh_batch(reparse_candidates)
    batch=[]; size=0; done=0
    inserted={"laws":0,"articles":0}
    print(f"Change detection: {len(new_docs)} new; {all_changed_count} changed; {unchanged_docs} unchanged; "
          f"{len(refreshable_docs)} unverified auto-refresh candidates; {len(verified_reparse_docs)} approved-source budget reparse candidates; {len(protected_docs)} protected for review.")
    print(f"Daily write budget: {len(refresh_batch)} refresh documents / {refresh_articles_selected} article rows; "
          f"{len(refresh_deferred)} refresh documents / {refresh_articles_deferred} article rows deferred; "
          f"{len(new_batch)} new documents / {new_articles_selected} article rows; "
          f"{len(new_deferred)} new documents / {new_articles_deferred} article rows deferred.")
    try:
        fts_ready = fts_search_ready()
        print(f"FTS search index ready: {fts_ready}")
        queued_updates = queue_changed_documents(changed_docs)
        refresh_stats = refresh_unverified_documents(refresh_batch, fts_ready)
        reparse_stats = reparse_verified_documents(reparse_batch, fts_ready)
        for d in new_batch:
            for statement, params in sql_for(d, fts_ready):
                n=len(statement.encode("utf-8"))+len(json.dumps(params,ensure_ascii=False).encode("utf-8"))
                if batch and (len(batch)>=90 or size+n>3_500_000):
                    send(batch,inserted); batch=[]; size=0
                batch.append((statement, params)); size+=n
            done+=1
            if done%25==0: print(f"Prepared: {done}/{len(new_batch)} selected new documents")
        if batch: send(batch,inserted)
    except RuntimeError as error:
        if not is_d1_daily_write_quota_error(error):
            raise
        os.makedirs("artifacts",exist_ok=True)
        try:
            database_audit=audit_database()
        except Exception as audit_error:
            database_audit={"error":str(audit_error)[:300]}
        deferred_report={
            "status":"deferred_daily_write_quota",
            "phase":IMPORT_PHASE,
            "files_found":len(files),
            "documents_parsed":parsed_count,
            "documents_selected":len(docs),
            "documents_new":len(new_docs),
            "documents_new_selected":len(new_batch),
            "documents_new_deferred":len(new_deferred),
            "articles_new_selected":new_articles_selected,
            "articles_new_deferred":new_articles_deferred,
            "documents_changed_detected":all_changed_count,
            "d1_rows_read":D1_ROWS_READ_TOTAL,
            "documents_unchanged":unchanged_docs,
            "documents_auto_refresh_candidates":len(refreshable_docs),
            "documents_auto_reparse_candidates":len(verified_reparse_docs),
            "documents_auto_reparsed":reparse_stats["documents_reparsed"],
            "articles_archived_for_reparse":reparse_stats["articles_archived"],
            "articles_inserted_by_reparse":reparse_stats["articles_inserted"],
            "reparse_errors":reparse_stats["errors"],
            "documents_reparse_deferred":len(reparse_deferred),
            "reparse_articles_selected":reparse_articles_selected,
            "reparse_articles_deferred":reparse_articles_deferred,
            "documents_refresh_selected":len(refresh_batch),
            "articles_refresh_selected":refresh_articles_selected,
            "documents_refresh_deferred":len(refresh_deferred),
            "articles_refresh_deferred":refresh_articles_deferred,
            "protected_documents_pending_review":len(protected_docs),
            "documents_processed_before_quota_error":done,
            "documents_inserted_before_quota_error":inserted["laws"],
            "articles_inserted_before_quota_error":inserted["articles"],
            "queue_updates_reported":queued_updates,
            "refresh_stats_reported":refresh_stats,
            "reparse_stats_reported":reparse_stats,
            "database_audit":database_audit,
            "write_error":"Cloudflare D1 free-tier daily row-write quota exhausted; remaining work will resume on the next scheduled run.",
            "automation_policy":"No paid upgrade is attempted. Import is deferred and resumes idempotently after the daily quota reset."
        }
        with open("artifacts/legal-bank-import-report.json","w",encoding="utf-8") as f:
            json.dump(deferred_report,f,ensure_ascii=False,indent=2)
        print(json.dumps(deferred_report,ensure_ascii=False))
        return
    type_counts={}
    for d in docs: type_counts[d["lawType"]]=type_counts.get(d["lawType"],0)+1
    os.makedirs("artifacts",exist_ok=True)
    try:
        database_audit=audit_database()
    except Exception as e:
        database_audit={"error":str(e)[:500]}
        print("WARNING: database audit failed: "+str(e)[:500])
    from collections import Counter
    skip_reason_counts=dict(Counter(x["reason"] for x in errors))
    with open(os.path.join(os.path.dirname(__file__), "legal_document_sources.json"), encoding="utf-8") as source_file:
        source_registry=json.load(source_file)
    discovery_sources=[{"key":s["key"],"url":s["url"],"mode":s.get("mode"),"authoritative":s.get("authoritative",True)} for s in source_registry.get("sources",[]) if s.get("discovery_only")]
    with open(os.path.join(os.path.dirname(__file__), "legal_priority_documents.json"), encoding="utf-8") as priority_file:
        priority_manifest=json.load(priority_file)
    priority_audit=priority_coverage([*docs, *phase_skipped], priority_manifest,
        [item.get("title","") for item in index.values()])
    protected_change_samples = [{
        "slug":doc["slug"],"title":doc["title"],"lawType":doc["lawType"],
        "sourceName":doc["sourceName"],"sourceUrl":doc["sourceUrl"],
        "officialSourceUrl":doc.get("officialSourceUrl") or None,
        "changeKind":"text_changed" if old_hash and old_hash != doc.get("contentSha256") else "metadata_or_article_count",
        "previousSha256":old_hash,"proposedSha256":doc.get("contentSha256"),
        "previousArticleCount":doc.get("_existingArticleCount"),"articleCount":len(doc.get("articles") or []),
        "firstArticlePreview":((doc.get("articles") or [{}])[0].get("body") or "")[:500]
    } for doc,old_hash in protected_docs[:100]]
    report={"priority_coverage":priority_audit,"protected_document_changes":protected_change_samples,"duplicate_source_records":len(duplicate_sources),"duplicate_source_samples":duplicate_sources[:100],"source":"https://github.com/SaeedAqamiri/laws-mcp","index_source":"https://www.ekhtebar.ir/قوانین/","official_sources":["https://qavanin.ir/","https://www.rrk.ir/"],"discovery_sources":discovery_sources,"official_links_found":sum(1 for d in docs if d.get("officialSourceUrl")),"documents_without_direct_official_link":sum(1 for d in docs if not d.get("officialSourceUrl")),"files_found":len(files),"source_families":{"statute_files":sum(1 for p in files if p.startswith("data/laws/")),"category_files":sum(1 for p in files if p.startswith("data/cats/"))},"phase":IMPORT_PHASE,"documents_parsed":parsed_count,"documents_selected":len(docs),"documents_excluded_by_phase":len(phase_skipped),"documents_processed":done,"documents_new":len(new_docs),"documents_unchanged":unchanged_docs,"d1_rows_read":D1_ROWS_READ_TOTAL,"metadata_updates_applied":metadata_updates_applied,
         "metadata_updates_deferred":metadata_updates_deferred,"documents_changed_detected":all_changed_count,"updates_logged":queued_updates,"documents_auto_refresh_candidates":len(refreshable_docs),"documents_auto_reparse_candidates":len(verified_reparse_docs),"documents_auto_reparsed":reparse_stats["documents_reparsed"],"articles_archived_for_reparse":reparse_stats["articles_archived"],"articles_inserted_by_reparse":reparse_stats["articles_inserted"],"reparse_errors":reparse_stats["errors"],"documents_reparse_deferred":len(reparse_deferred),"reparse_articles_selected":reparse_articles_selected,"reparse_articles_deferred":reparse_articles_deferred,"documents_refresh_selected":len(refresh_batch),
        "articles_refresh_selected":refresh_articles_selected,
        "documents_new_selected":len(new_batch),"documents_new_deferred":len(new_deferred),
        "articles_new_selected":new_articles_selected,"articles_new_deferred":new_articles_deferred,"documents_refresh_deferred":len(refresh_deferred),
        "articles_refresh_deferred":refresh_articles_deferred,"documents_auto_refreshed":refresh_stats["documents_updated"],"versions_archived":refresh_stats["versions_archived"],"articles_archived":refresh_stats["articles_archived"],"articles_replaced_deleted":refresh_stats["articles_deleted"],"articles_refreshed_inserted":refresh_stats["articles_inserted"],"updates_auto_accepted":refresh_stats["queue_accepted"],"protected_documents_pending_review":len(protected_docs)+refresh_stats["skipped_large"],"auto_refresh_skipped_large":refresh_stats["skipped_large"],"documents_inserted":inserted["laws"],"articles_inserted":inserted["articles"],"selected_type_counts":type_counts,"documents_skipped":skipped,"skip_reason_counts":skip_reason_counts,"database_audit":database_audit,"status":"needs_review","automation_policy":"new Ekhtbar and direct-official-source documents are verified under the Academy-approved source policy; explicit metadata is backfilled only when the source text hash is unchanged; changed verified source text is never overwritten automatically; parser-only budget resegmentation is applied only for unchanged approved Ekhtbar source hashes after archiving prior document/article versions; DOTIC research records remain needs_review","selected_types":sorted(PHASE_TYPES[IMPORT_PHASE]),"phase_excluded_sample":[{"slug":d["slug"],"title":d["title"],"type":d["lawType"]} for d in phase_skipped[:100]],"skip_sample":errors[:200]}
    with open("artifacts/legal-bank-import-report.json","w",encoding="utf-8") as f: json.dump(report,f,ensure_ascii=False,indent=2)
    print(json.dumps({k:v for k,v in report.items() if k!="skip_sample"},ensure_ascii=False))

if __name__=="__main__": main()
