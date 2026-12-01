// بانک مستندات قانونی؛ ورود و تأیید فقط برای مدیر، جست‌وجو فقط در منابع تأییدشده.
import { json } from './http.js';
import { currentUser } from './auth/routes.js';
import { requireAdmin } from './admin.js';
import { reportD1Usage } from './d1-usage.js';
import { normalizePersianText, buildFtsMatchQuery } from './persian-text.js';

const clean = (v, max = 500) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const STATUSES = new Set(['needs_review', 'verified', 'amended', 'repealed']);
const TYPES = new Set([
  'law', 'regulation', 'bylaw', 'circular', 'unified_precedent', 'advisory_opinion', 'other',
  'supreme_court_unified_precedent', 'supreme_court_insistence_precedent',
  'administrative_court_unified_precedent', 'administrative_court_general_board',
  'administrative_court_specialized_board', 'judicial_advisory_opinion',
  'judicial_circular', 'executive_circular', 'executive_regulation',
  'treaty', 'guardian_council_opinion', 'parliamentary_research', 'judicial_decision', 'executive_resolution', 'general_policies', 'bill', 'parliamentary_review_opinion', 'administrative_court_decision', 'judicial_session', 'interpretive_law', 'expediency_council_resolution', 'fatwa'
]);

const JUDICIAL_TYPES = new Set([
  'unified_precedent', 'supreme_court_unified_precedent', 'supreme_court_insistence_precedent',
  'administrative_court_unified_precedent', 'administrative_court_general_board',
  'administrative_court_specialized_board', 'administrative_court_decision', 'advisory_opinion', 'judicial_advisory_opinion',
  'judicial_circular', 'judicial_session', 'parliamentary_review_opinion',
]);

async function readLargeJson(request, maxBytes = 4 * 1024 * 1024) {
  if (!(request.headers.get('content-type') || '').toLowerCase().includes('application/json')) return { error: json({ ok:false, error:'UNSUPPORTED_MEDIA_TYPE' },415) };
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > maxBytes) return { error: json({ ok:false, error:'PAYLOAD_TOO_LARGE' },413) };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > maxBytes) return { error: json({ ok:false, error:'PAYLOAD_TOO_LARGE' },413) };
  try { return { body: JSON.parse(raw) }; } catch { return { error: json({ ok:false, error:'INVALID_JSON' },400) }; }
}

// نتیجهٔ پرس‌وجوهای سنگین (شمارش کل مواد، جست‌وجو) در کش لبه نگه داشته می‌شود تا سقف خواندن روزانهٔ D1 مصرف نشود.
// خطای کش هرگز مانع پاسخ نمی‌شود؛ در محیط‌های بدون caches مستقیم محاسبه می‌شود.
// usageRoute (اختیاری): نام مسیر برای ثبت مصرف؛ برخورد به کش با rowsRead صفر ثبت می‌شود.
// env (اختیاری): برای تغذیهٔ شمارندهٔ KV مصرف روزانه؛ بدون آن فقط لاگ نوشته می‌شود.
export async function cachedResult(keyText, ttlSeconds, compute, usageRoute = null, env = null) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  let key = null;
  if (cache) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(keyText));
      const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
      key = new Request(`https://legal-bank.cache.local/r1/${hex}`);
      const hit = await cache.match(key);
      if (hit) {
        if (usageRoute) await reportD1Usage(usageRoute, null, { cacheHit: true, env });
        return await hit.json();
      }
    } catch {
      key = null;
    }
  }
  const value = await compute();
  if (cache && key) {
    try {
      await cache.put(key, new Response(JSON.stringify(value), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${ttlSeconds}` },
      }));
    } catch {
      // کش بهترین‌تلاش است.
    }
  }
  return value;
}
const PUBLIC_STATS_CACHE_SECONDS = 6 * 60 * 60;
const ADMIN_STATS_CACHE_SECONDS = 15 * 60;
const JUDICIAL_SEARCH_CACHE_SECONDS = 30 * 60;

export async function handleLegalBank(request, env, path) {
  if (!env.DB) return json({ ok:false, error:'DB_NOT_CONFIGURED' },503);

  // Public, read-only legal bank. Unverified document text is never exposed.
  if (path === '/api/legal-bank/public-stats') {
    if (request.method !== 'GET') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET'});
    const payload = await cachedResult('public-stats:v1', PUBLIC_STATS_CACHE_SECONDS, async () => {
    // شمارش مواد و تجمیع بر اساس منبع، پیش‌تر دو اسکن کامل جداگانه بود
    // (یک COUNT(*) روی کل مواد و یک JOIN/GROUP BY کامل روی همهٔ مواد)؛ حالا
    // هر دو از یک GROUP BY روی JOIN قوانین و مواد ساخته می‌شوند و شمارش اسناد
    // هر منبع فقط از جدول قوانین خوانده می‌شود. شکل پاسخ بدون تغییر می‌ماند.
    const [lawTotals,articleGroups,bySourceDocs,types,sources,latest] = await Promise.all([
      env.DB.prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified,
        SUM(CASE WHEN status='needs_review' THEN 1 ELSE 0 END) AS needsReview,
        SUM(CASE WHEN status='amended' THEN 1 ELSE 0 END) AS amended,
        SUM(CASE WHEN status='repealed' THEN 1 ELSE 0 END) AS repealed,
        MAX(updated_at) AS lastUpdated FROM legal_laws`).all(),
      env.DB.prepare(`SELECT COALESCE(NULLIF(l.source_name,''),'(منبع نامشخص)') AS sourceName,
        l.status AS lawStatus,a.status AS articleStatus,COUNT(a.id) AS articles
        FROM legal_laws l LEFT JOIN legal_articles a ON a.law_id=l.id
        GROUP BY sourceName,l.status,a.status`).all(),
      env.DB.prepare(`SELECT COALESCE(NULLIF(l.source_name,''),'(منبع نامشخص)') AS sourceName,
        l.status AS lawStatus,COUNT(*) AS documents
        FROM legal_laws l GROUP BY sourceName,l.status`).all(),
      env.DB.prepare('SELECT law_type AS type,status,COUNT(*) AS count FROM legal_laws GROUP BY law_type,status ORDER BY law_type,status').all(),
      env.DB.prepare(`SELECT source_key AS key,title,authority,base_url AS url,access_mode AS accessMode,
        enabled,last_checked_at AS lastCheckedAt,last_success_at AS lastSuccessAt,
        CASE WHEN last_checked_at IS NULL OR last_success_at IS NULL OR last_error IS NOT NULL THEN 'warning' ELSE 'ok' END AS syncStatus
        FROM legal_document_sources ORDER BY title`).all(),
      env.DB.prepare(`SELECT l.id,l.slug,l.title,l.law_type AS lawType,l.status,
        l.document_number AS documentNumber,l.document_date AS documentDate,
        l.approved_date AS approvedDate,l.source_name AS sourceName,
        l.source_url AS sourceUrl,l.official_source_url AS officialSourceUrl,
        l.updated_at AS updatedAt,(SELECT COUNT(*) FROM legal_articles a WHERE a.law_id=l.id) AS articleCount
        FROM legal_laws l
        ORDER BY l.updated_at DESC,l.id DESC LIMIT 12`).all(),
    ]);
    await reportD1Usage('legal-bank-public-stats', { rows_read:
      [lawTotals, articleGroups, bySourceDocs, types, sources, latest]
        .reduce((sum, r) => sum + (Number(r?.meta?.rows_read ?? 0) || 0), 0) }, { cacheHit: false, env });
    const articleTotals = { total: 0, verified: 0, needsReview: 0, amended: 0, repealed: 0 };
    const bySourceMap = new Map();
    for (const row of bySourceDocs.results || []) {
      bySourceMap.set(`${row.sourceName}\u0000${row.lawStatus}`, { sourceName: row.sourceName, status: row.lawStatus, documents: Number(row.documents || 0), articles: 0 });
    }
    for (const row of articleGroups.results || []) {
      const n = Number(row.articles || 0);
      articleTotals.total += n;
      if (row.articleStatus === 'verified') articleTotals.verified += n;
      else if (row.articleStatus === 'needs_review') articleTotals.needsReview += n;
      else if (row.articleStatus === 'amended') articleTotals.amended += n;
      else if (row.articleStatus === 'repealed') articleTotals.repealed += n;
      const key = `${row.sourceName}\u0000${row.lawStatus}`;
      const entry = bySourceMap.get(key) || { sourceName: row.sourceName, status: row.lawStatus, documents: 0, articles: 0 };
      entry.articles += n;
      bySourceMap.set(key, entry);
    }
    // ترتیب bySource مثل قبل است: منبع صعودی، سپس وضعیت صعودی (ترتیب باینری).
    const bySource = [...bySourceMap.values()].sort((a, b) =>
      (a.sourceName < b.sourceName ? -1 : a.sourceName > b.sourceName ? 1 :
        (a.status < b.status ? -1 : a.status > b.status ? 1 : 0)));
    return {ok:true,
      totals:{documents:lawTotals.results?.[0]||{},articles:articleTotals},
      byType:types.results||[],bySource,sources:sources.results||[],latest:latest.results||[]};
    }, 'legal-bank-public-stats', env);
    return json(payload,200,{'Cache-Control':'public, max-age=300'});
  }

  if (path === '/api/legal-bank/public-search') {
    if (request.method !== 'GET') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET'});
    const url = new URL(request.url);
    const query = clean(url.searchParams.get('q'),200);
    const type = clean(url.searchParams.get('type'),60);
    if (type && !TYPES.has(type)) return json({ok:false,error:'INVALID_DOCUMENT_TYPE'},422);
    if (query.length < 2 && !type) return json({ok:true,items:[],page:1,hasMore:false});
    const page = Math.min(1000,Math.max(1,Number.parseInt(url.searchParams.get('page')||'1',10)||1));
    const limit = 30, offset = (page-1)*limit;
    const conditions=[],bindings=[];
    if (type) { bindings.push(type); conditions.push(`l.law_type=?${bindings.length}`); }
    if (query.length>=2) {
      const terms=[...new Set(query.split(/[\s،؛,.()]+/).map(x=>fitLikeTerm(x.trim())).filter(x=>x.length>=2))].slice(0,5);
      if (terms.length) {
        conditions.push('('+terms.map(term=>{bindings.push('%'+term+'%');return `(l.title LIKE ?${bindings.length} OR l.document_number LIKE ?${bindings.length} OR l.subject LIKE ?${bindings.length})`;}).join(' OR ')+')');
      }
    }
    if (!conditions.length) return json({ok:true,items:[],page,hasMore:false});
    bindings.push(limit+1,offset);
    const publicSearchPayload = await cachedResult(`public-search:v1:${type}|${query}|${page}`, 1800, async () => {
    const result=await env.DB.prepare(`SELECT l.id,l.slug,l.title,l.law_type AS lawType,l.status,
      l.document_number AS documentNumber,l.document_date AS documentDate,l.approved_date AS approvedDate,
      l.source_name AS sourceName,l.source_url AS sourceUrl,l.official_source_url AS officialSourceUrl,
      l.updated_at AS updatedAt,COUNT(a.id) AS articleCount,
      SUM(CASE WHEN a.status='verified' THEN 1 ELSE 0 END) AS verifiedArticles
      FROM legal_laws l LEFT JOIN legal_articles a ON a.law_id=l.id
      WHERE ${conditions.join(' AND ')} GROUP BY l.id
      ORDER BY l.updated_at DESC,l.id DESC LIMIT ?${bindings.length-1} OFFSET ?${bindings.length}`).bind(...bindings).all();
    await reportD1Usage('legal-bank-public-search', result.meta, { cacheHit: false, env });
    const rows=result.results||[];
    return {ok:true,items:rows.slice(0,limit),page,hasMore:rows.length>limit};
    }, 'legal-bank-public-search', env);
    return json(publicSearchPayload);
  }

  if (path === '/api/legal-bank/public-document') {
    if (request.method !== 'GET') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET'});
    const url = new URL(request.url);
    const id = Number(url.searchParams.get('id'));
    const slug = clean(url.searchParams.get('slug'),100);
    if ((!Number.isInteger(id)||id<1)&&!slug) return json({ok:false,error:'VALIDATION_FAILED'},422);
    const doc=await env.DB.prepare(`SELECT id,slug,title,law_type AS lawType,status,
      issuing_authority AS issuingAuthority,document_number AS documentNumber,
      document_date AS documentDate,subject,approved_date AS approvedDate,
      publication_date AS publicationDate,effective_date AS effectiveDate,
      source_name AS sourceName,source_url AS sourceUrl,
      official_source_url AS officialSourceUrl,discovery_source_url AS discoverySourceUrl,
      updated_at AS updatedAt FROM legal_laws WHERE ${Number.isInteger(id)&&id>0?'id=?1':'slug=?1'}`)
      .bind(Number.isInteger(id)&&id>0?id:slug).first();
    if (!doc) return json({ok:false,error:'NOT_FOUND'},404);
    if (doc.status!=='verified') return json({ok:true,document:doc,textAvailable:false,articles:[],message:'متن این سند هنوز برای انتشار عمومی تأیید نشده است.'});
    const offset=Math.max(0,Number.parseInt(url.searchParams.get('offset')||'0',10)||0);
    const limit=Math.min(20,Math.max(1,Number.parseInt(url.searchParams.get('limit')||'20',10)||20));
    const result=await env.DB.prepare(`SELECT article_number AS number,heading,body
      FROM legal_articles WHERE law_id=?1 AND status='verified'
      ORDER BY id LIMIT ?2 OFFSET ?3`).bind(doc.id,limit+1,offset).all();
    const rows=result.results||[];
    return json({ok:true,document:doc,textAvailable:true,articles:rows.slice(0,limit).map(a=>({...a,body:String(a.body||'').slice(0,100000)})),nextOffset:rows.length>limit?offset+limit:null});
  }
  if (path === '/api/admin/legal-bank/stats') {
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    if (request.method !== 'GET') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET'});
    const judicialTypes = [...JUDICIAL_TYPES];
    const judicialSlots = judicialTypes.map((_,i) => `?${i+1}`).join(',');
    const statsPayload = await cachedResult('admin-stats:v1', ADMIN_STATS_CACHE_SECONDS, async () => {
    const [laws, judicial, articles, latest] = await Promise.all([
      env.DB.prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified,
        SUM(CASE WHEN status='needs_review' THEN 1 ELSE 0 END) AS needsReview,
        SUM(CASE WHEN status='amended' THEN 1 ELSE 0 END) AS amended,
        SUM(CASE WHEN status='repealed' THEN 1 ELSE 0 END) AS repealed
        FROM legal_laws WHERE law_type NOT IN (${judicialSlots})`).bind(...judicialTypes).first(),
      env.DB.prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified,
        SUM(CASE WHEN status='needs_review' THEN 1 ELSE 0 END) AS needsReview,
        SUM(CASE WHEN status='amended' THEN 1 ELSE 0 END) AS amended,
        SUM(CASE WHEN status='repealed' THEN 1 ELSE 0 END) AS repealed
        FROM legal_laws WHERE law_type IN (${judicialSlots})`).bind(...judicialTypes).first(),
      env.DB.prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified,
        SUM(CASE WHEN status='needs_review' THEN 1 ELSE 0 END) AS needsReview,
        SUM(CASE WHEN status='amended' THEN 1 ELSE 0 END) AS amended,
        SUM(CASE WHEN status='repealed' THEN 1 ELSE 0 END) AS repealed
        FROM legal_articles`).first(),
      env.DB.prepare('SELECT MAX(updated_at) AS lastUpdatedAt FROM legal_laws').first(),
    ]);
    const normalize = (row) => Object.fromEntries(['total','verified','needsReview','amended','repealed'].map((key) => [key,Number(row?.[key]||0)]));
    return {ok:true,laws:normalize(laws),judicial:normalize(judicial),articles:normalize(articles),lastUpdatedAt:latest?.lastUpdatedAt||null};
    });
    return json(statsPayload);
  }
  if (path === '/api/admin/legal-bank/list') {
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    if (request.method !== 'GET') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET'});
    const result = await env.DB.prepare(`SELECT l.id,l.slug,l.title,l.law_type AS lawType,l.status,l.source_name AS sourceName,l.source_url AS sourceUrl,l.approved_date AS approvedDate,l.publication_date AS publicationDate,l.effective_date AS effectiveDate,(SELECT COUNT(*) FROM legal_articles a WHERE a.law_id=l.id) AS articleCount,(SELECT COUNT(*) FROM legal_articles a WHERE a.law_id=l.id AND a.status='verified') AS verifiedArticles
      FROM legal_laws l
      ORDER BY l.updated_at DESC,l.id DESC LIMIT 200`).all();
    return json({ok:true,items:result.results||[]});
  }
  if (path === '/api/admin/legal-bank/import' || path === '/api/admin/legal-bank/status') {
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    if (path.endsWith('/import')) {
      if (request.method !== 'POST') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'POST'});
      const parsed = await readLargeJson(request);
      if (parsed.error) return parsed.error;
      const b = parsed.body || {};
      const slug = clean(b.slug,100);
      const title = clean(b.title,240);
      const type = clean(b.lawType,40) || 'law';
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || !title || !TYPES.has(type) || !Array.isArray(b.articles) || !b.articles.length || b.articles.length > 2500) {
        return json({ok:false,error:'VALIDATION_FAILED',message:'شناسه، عنوان، نوع سند یا فهرست مواد معتبر نیست؛ سقف هر سند ۲۵۰۰ ماده است.'},422);
      }
      const documentNumber = clean(b.documentNumber,120);
      const documentDate = clean(b.documentDate,40);
      const subject = clean(b.subject,500);
      const sourceUrlInput = clean(b.sourceUrl,1200);
      // A discovery URL (for example, Ekhtbar) is not an official source.
      // Keep the official link empty unless the importer supplied a distinct verified-domain URL.
      const officialSourceUrl = clean(b.officialSourceUrl,1200);
      const sourceUrl = sourceUrlInput || officialSourceUrl;
      const discoverySourceUrl = clean(b.discoverySourceUrl,1200);
      const contentSha256 = clean(b.contentSha256,64).toLowerCase();
      const issuingAuthority = clean(b.issuingAuthority,240);
      if ((sourceUrl && !sourceUrl.toLowerCase().startsWith('https://')) ||
          (officialSourceUrl && !officialSourceUrl.toLowerCase().startsWith('https://')) ||
          (discoverySourceUrl && !discoverySourceUrl.toLowerCase().startsWith('https://')) ||
          (contentSha256 && !/^[a-f0-9]{64}$/.test(contentSha256))) {
        return json({ok:false,error:'INVALID_SOURCE_METADATA',message:'نشانی منبع باید HTTPS و هش محتوا باید SHA-256 معتبر باشد.'},422);
      }
      if (JUDICIAL_TYPES.has(type) && (!documentNumber || !documentDate || !issuingAuthority || !subject || !officialSourceUrl)) {
        return json({ok:false,error:'JUDICIAL_METADATA_REQUIRED',message:'برای سند قضایی، شماره، تاریخ، مرجع صادرکننده، موضوع و پیوند رسمی الزامی است.'},422);
      }
      const articleNumbers = new Set();
      for (const article of b.articles) {
        const number = clean(article?.number,40);
        const body = article?.body;
        if (!number || typeof body !== 'string' || !body.trim() || body.length > 100000 || (article.heading != null && typeof article.heading !== 'string')) {
          return json({ok:false,error:'VALIDATION_FAILED',message:'هر ماده باید شماره و متن معتبر داشته باشد؛ سقف متن هر ماده ۱۰۰ هزار نویسه است.'},422);
        }
        if (articleNumbers.has(number)) {
          return json({ok:false,error:'DUPLICATE_ARTICLE_NUMBER',message:`شماره ماده تکراری است: ${number}`},422);
        }
        articleNumbers.add(number);
      }
      try {
        const result = await env.DB.prepare(`INSERT INTO legal_laws
          (slug,title,law_type,issuing_authority,approved_date,publication_date,effective_date,status,source_name,source_url,notes,created_by,document_number,document_date,subject,official_source_url,discovery_source_url,content_sha256)
          VALUES (?1,?2,?3,?4,?5,?6,?7,'needs_review',?8,?9,?10,?11,?12,?13,?14,?15,?16,?17) RETURNING id`)
          .bind(slug,title,type,issuingAuthority||null,clean(b.approvedDate,30)||null,clean(b.publicationDate,30)||null,clean(b.effectiveDate,30)||null,clean(b.sourceName,200)||null,sourceUrl||null,clean(b.notes,2000)||null,access.user.id,documentNumber||null,documentDate||null,subject||null,officialSourceUrl||null,discoverySourceUrl||null,contentSha256||null).first();
        const lawId = result.id;
        const statements = b.articles.map(a => env.DB.prepare(`INSERT INTO legal_articles (law_id,article_number,heading,body,status)
          VALUES (?1,?2,?3,?4,'needs_review')`).bind(lawId,clean(a.number,40),clean(a.heading,300)||null,a.body.trim()));
        for (let i=0;i<statements.length;i+=50) await env.DB.batch(statements.slice(i,i+50));
        // متن نرمال‌شدهٔ مواد تازه را در جدول جست‌وجو بنویس تا تریگر FTS نمایهٔ نرمال را بسازد.
        // بهترین‌تلاش است: اگر مهاجرت ۰۰۵۱ هنوز اعمال نشده باشد، درج قانون نباید بشکند.
        try {
          const inserted = await env.DB.prepare('SELECT id, body FROM legal_articles WHERE law_id=?1').bind(lawId).all();
          const titleNorm = normalizePersianText(title);
          const normStatements = (inserted.results || []).map((row) => env.DB.prepare('UPDATE legal_articles_search SET body_norm=?1, law_title_norm=?2 WHERE id=?3').bind(normalizePersianText(row.body), titleNorm, row.id));
          for (let i = 0; i < normStatements.length; i += 50) await env.DB.batch(normStatements.slice(i, i + 50));
        } catch (error) {
          if (!String(error?.message || '').includes('no such table')) {
            console.error(JSON.stringify({ where: 'legal-bank.import.fts-norm', error: error?.name || 'Error' }));
          }
        }
        // قانون تازه، شمار قانون‌ها (و نسخهٔ بانک) را عوض می‌کند؛ نسخهٔ کش‌شده در KV باطل شود.
        await invalidateLegalBankVersion(env);
        return json({ok:true,lawId,articles:statements.length,status:'needs_review'},201);
      } catch (error) {
        if (String(error?.message||'').includes('UNIQUE')) return json({ok:false,error:'DUPLICATE_LAW'},409);
        console.error(JSON.stringify({where:'legal-bank.import',error:error?.name||'Error'}));
        return json({ok:false,error:'IMPORT_FAILED'},500);
      }
    }
    if (request.method !== 'PATCH') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'PATCH'});
    const parsed = await readLargeJson(request,16*1024);
    if (parsed.error) return parsed.error;
    const id = Number(parsed.body?.lawId);
    const status = clean(parsed.body?.status,30);
    if (!Number.isInteger(id) || id < 1 || !STATUSES.has(status)) return json({ok:false,error:'VALIDATION_FAILED'},422);
    const exists = await env.DB.prepare('SELECT id FROM legal_laws WHERE id=?1').bind(id).first();
    if (!exists) return json({ok:false,error:'NOT_FOUND'},404);
    await env.DB.prepare("UPDATE legal_laws SET status=?1, source_checked_at=CASE WHEN ?1='needs_review' THEN NULL ELSE strftime('%Y-%m-%dT%H:%M:%fZ','now') END, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?2").bind(status,id).run();
    // تغییر وضعیت (و updated_at) قانون، نسخهٔ بانک را عوض می‌کند؛ نسخهٔ کش‌شده در KV باطل شود.
    await invalidateLegalBankVersion(env);
    return json({ok:true,lawId:id,status,articlesUnchanged:true});
  }

  if (path === '/api/admin/legal-bank/metadata') {
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    if (request.method === 'GET') {
      const url = new URL(request.url);
      const sourceKey = clean(url.searchParams.get('sourceKey'), 80);
      const type = clean(url.searchParams.get('documentType'), 60);
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
      const conditions = ["review_status='needs_review'"];
      const bindings = [];
      if (sourceKey) { bindings.push(sourceKey); conditions.push(`source_key=?${bindings.length}`); }
      if (type) { bindings.push(type); conditions.push(`document_type=?${bindings.length}`); }
      const result = await env.DB.prepare(`SELECT id,source_key AS sourceKey,source_id AS sourceId,title,document_type AS documentType,document_number AS documentNumber,document_date AS documentDate,issuing_authority AS issuingAuthority,subject,source_url AS sourceUrl,discovery_source_url AS discoverySourceUrl,content_sha256 AS contentSha256,review_status AS reviewStatus,created_at AS createdAt FROM legal_document_index WHERE ${conditions.join(' AND ')} ORDER BY id DESC LIMIT ${limit}`).bind(...bindings).all();
      return json({ok:true,items:result.results||[],count:(result.results||[]).length});
    }
    if (request.method !== 'POST') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET, POST'});
    const parsed = await readLargeJson(request, 16*1024);
    if (parsed.error) return parsed.error;
    const b = parsed.body || {};
    const sourceKey = clean(b.sourceKey,80);
    const sourceId = clean(b.sourceId,120);
    const title = clean(b.title,500);
    const documentType = clean(b.documentType,60);
    const sourceUrl = clean(b.sourceUrl,1200);
    const discoverySourceUrl = clean(b.discoverySourceUrl,1200);
    const documentNumber = clean(b.documentNumber,120);
    const documentDate = clean(b.documentDate,40);
    const issuingAuthority = clean(b.issuingAuthority,240);
    const subject = clean(b.subject,500);
    const contentSha256 = clean(b.contentSha256,64).toLowerCase();
    const metadata = b.metadata == null ? null : JSON.stringify(b.metadata);
    if (!sourceKey || !sourceId || !title || !TYPES.has(documentType) || !sourceUrl ||
        (contentSha256 && !/^[a-f0-9]{64}$/.test(contentSha256)) ||
        (metadata && metadata.length > 8000) ||
        (discoverySourceUrl && !discoverySourceUrl.toLowerCase().startsWith('https://'))) {
      return json({ok:false,error:'VALIDATION_FAILED',message:'فراداده، نوع سند، نشانی منبع یا هش معتبر نیست.'},422);
    }
    let source;
    try {
      source = await env.DB.prepare('SELECT base_url,enabled FROM legal_document_sources WHERE source_key=?1').bind(sourceKey).first();
    } catch {
      return json({ok:false,error:'SOURCE_REGISTRY_UNAVAILABLE'},503);
    }
    if (!source || !source.enabled) return json({ok:false,error:'SOURCE_NOT_ENABLED'},422);
    try {
      const target = new URL(sourceUrl);
      const base = new URL(source.base_url);
      if (target.protocol !== 'https:' || target.origin !== base.origin) return json({ok:false,error:'SOURCE_URL_MISMATCH'},422);
    } catch {
      return json({ok:false,error:'INVALID_SOURCE_URL'},422);
    }
    if (discoverySourceUrl) {
      try { if (new URL(discoverySourceUrl).protocol !== 'https:') return json({ok:false,error:'INVALID_DISCOVERY_URL'},422); }
      catch { return json({ok:false,error:'INVALID_DISCOVERY_URL'},422); }
    }
    try {
      const result = await env.DB.prepare(`INSERT INTO legal_document_index
        (source_key,source_id,title,document_type,document_number,document_date,issuing_authority,subject,source_url,discovery_source_url,content_sha256,metadata_json)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)`)
        .bind(sourceKey,sourceId,title,documentType,documentNumber||null,documentDate||null,issuingAuthority||null,subject||null,sourceUrl,discoverySourceUrl||null,contentSha256||null,metadata).run();
      return json({ok:true,id:result.meta?.last_row_id||null,sourceKey,sourceId,reviewStatus:'needs_review'},201);
    } catch (error) {
      if (String(error?.message||'').includes('UNIQUE')) return json({ok:false,error:'DUPLICATE_SOURCE_RECORD'},409);
      console.error(JSON.stringify({where:'legal-bank.metadata',error:error?.name||'Error'}));
      return json({ok:false,error:'METADATA_IMPORT_FAILED'},500);
    }
  }

  if (path === '/api/admin/legal-bank/articles') {
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    if (request.method !== 'GET') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET'});
    const url = new URL(request.url);
    const lawId = Number(url.searchParams.get('lawId'));
    if (!Number.isInteger(lawId) || lawId < 1) return json({ok:false,error:'VALIDATION_FAILED'},422);
    const articleIdParam = url.searchParams.get('articleId');
    if (articleIdParam !== null) {
      const articleId = Number(articleIdParam);
      if (!Number.isInteger(articleId) || articleId < 1) return json({ok:false,error:'VALIDATION_FAILED'},422);
      const item = await env.DB.prepare(`SELECT id,law_id AS lawId,article_number AS number,heading,body,status,status_note AS statusNote,status_source_name AS statusSourceName,status_source_url AS statusSourceUrl,status_effective_date AS statusEffectiveDate FROM legal_articles WHERE law_id=?1 AND id=?2`).bind(lawId,articleId).first();
      if (!item) return json({ok:false,error:'NOT_FOUND'},404);
      return json({ok:true,item});
    }
    const result = await env.DB.prepare(`SELECT id,article_number AS number,heading,substr(body,1,420) AS bodyPreview,status,status_note AS statusNote,status_source_name AS statusSourceName,status_source_url AS statusSourceUrl,status_effective_date AS statusEffectiveDate FROM legal_articles WHERE law_id=?1 ORDER BY id`).bind(lawId).all();
    const relations = await env.DB.prepare(`SELECT r.affected_article_id AS affectedArticleId,r.authority_article_id AS authorityArticleId,r.relation_type AS relationType,r.effective_date AS effectiveDate,r.source_note AS sourceNote,aa.article_number AS affectedArticleNumber,ba.article_number AS authorityArticleNumber FROM legal_article_relations r JOIN legal_articles aa ON aa.id=r.affected_article_id JOIN legal_articles ba ON ba.id=r.authority_article_id WHERE aa.law_id=?1 OR ba.law_id=?1 ORDER BY r.id`).bind(lawId).all();
    return json({ok:true,items:result.results||[],relations:relations.results||[]});
  }
  if (path === '/api/admin/legal-bank/article-status') {
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    if (request.method !== 'PATCH') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'PATCH'});
    const parsed = await readLargeJson(request,32*1024);
    if (parsed.error) return parsed.error;
    const b=parsed.body||{}, id=Number(b.articleId), status=clean(b.status,30);
    if (!Number.isInteger(id)||id<1||!STATUSES.has(status)) return json({ok:false,error:'VALIDATION_FAILED'},422);
    const exists=await env.DB.prepare('SELECT id FROM legal_articles WHERE id=?1').bind(id).first();
    if(!exists) return json({ok:false,error:'NOT_FOUND'},404);
    const statusNote=clean(b.statusNote,2000), statusSourceName=clean(b.statusSourceName,200), statusSourceUrl=clean(b.statusSourceUrl,1000);
    if (['amended','repealed'].includes(status) && (!statusNote || (!statusSourceName && !statusSourceUrl))) return json({ok:false,error:'STATUS_EVIDENCE_REQUIRED',message:'برای اصلاح یا نسخ، توضیح و مشخصات منبع الزامی است.'},422);
    if (statusSourceUrl && !/^https:\/\//i.test(statusSourceUrl)) return json({ok:false,error:'INVALID_SOURCE_URL'},422);
    await env.DB.prepare(`UPDATE legal_articles SET status=?1,status_note=?2,status_source_name=?3,status_source_url=?4,status_effective_date=?5,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?6`)
      .bind(status,statusNote||null,statusSourceName||null,statusSourceUrl||null,clean(b.statusEffectiveDate,30)||null,id).run();
    // نسخهٔ کش جست‌وجو از legal_laws ساخته می‌شود؛ با تغییر وضعیت ماده، کش قدیمی خودبه‌خود بی‌اعتبار شود.
    await env.DB.prepare("UPDATE legal_laws SET updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=(SELECT law_id FROM legal_articles WHERE id=?1)").bind(id).run();
    // همین به‌روزرسانی updated_at قانون، نسخهٔ بانک را عوض می‌کند؛ نسخهٔ کش‌شده در KV باطل شود.
    await invalidateLegalBankVersion(env);
    return json({ok:true,articleId:id,status});
  }
  if (path === '/api/admin/legal-bank/relations') {
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    if (request.method !== 'POST') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'POST'});
    const parsed=await readLargeJson(request,16*1024);
    if(parsed.error) return parsed.error;
    const b=parsed.body||{}, affected=Number(b.affectedArticleId), authority=Number(b.authorityArticleId);
    const relationType=clean(b.relationType,30);
    if(!Number.isInteger(affected)||affected<1||!Number.isInteger(authority)||authority<1||affected===authority||!['amends','repeals','replaces','interprets'].includes(relationType)||!clean(b.sourceNote,2000)) return json({ok:false,error:'VALIDATION_FAILED'},422);
    const rows=await env.DB.prepare('SELECT id FROM legal_articles WHERE id IN (?1,?2)').bind(affected,authority).all();
    if((rows.results||[]).length!==2) return json({ok:false,error:'ARTICLE_NOT_FOUND'},404);
    try {
      await env.DB.prepare(`INSERT INTO legal_article_relations (affected_article_id,authority_article_id,relation_type,effective_date,source_note,created_by) VALUES (?1,?2,?3,?4,?5,?6)`)
        .bind(affected,authority,relationType,clean(b.effectiveDate,30)||null,clean(b.sourceNote,2000)||null,access.user.id).run();
      return json({ok:true});
    } catch(error) {
      if(String(error?.message||'').includes('UNIQUE')) return json({ok:false,error:'DUPLICATE_RELATION'},409);
      throw error;
    }
  }

  if (path === '/api/legal-bank/search') {
    if (request.method !== 'GET') return json({ok:false,error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET'});
    const user = await currentUser(request,env);
    if (!user) return json({ok:false,error:'UNAUTHENTICATED'},401);
    const url = new URL(request.url);
    const query = clean(url.searchParams.get('q'),300);
    if (query.length < 2) return json({ok:true,items:[]});
    const terms = [...new Set(query.split(/[\s،؛,.()]+/).map(x=>fitLikeTerm(x.trim())).filter(x=>x.length>=2))].slice(0,6);
    if (!terms.length) return json({ok:true,items:[]});
    const where = terms.map((_,i)=>`(a.body LIKE ?${i+1} OR a.article_number LIKE ?${i+1} OR l.title LIKE ?${i+1})`).join(' OR ');
    const bindings = terms.map(t=>`%${t}%`);
    // جست‌وجوی اعضا پیش‌تر هیچ کشی نداشت و هر فراخوانی کل مواد را اسکن می‌کرد؛
    // حالا مثل جست‌وجوی عمومی ۳۰ دقیقه کش می‌شود و کلید شامل نسخهٔ بانک است
    // تا تغییر واقعی بانک، نتیجهٔ کهنه نشان ندهد. نسخه از کش KV خوانده می‌شود
    // (TTL ‏۶۰ ثانیه)؛ پس حتی وقتی نتیجهٔ جست‌وجو در کش لبه است، خواندن نسخه
    // هیچ پرس‌وجویی به D1 نمی‌زند — فقط در miss نسخه (حداکثر یک‌بار در ۶۰ ثانیه)
    // یک COUNT(*) روی قوانین اجرا می‌شود.
    const version = await legalBankVersion(env.DB, env).catch(() => '');
    const payload = await cachedResult(`member-search:v1:${version}|${query}`, LEGAL_SEARCH_CACHE_SECONDS, async () => {
      const result = await env.DB.prepare(`SELECT l.title AS lawTitle,l.law_type AS lawType,l.source_name AS sourceName,l.source_url AS sourceUrl,l.status AS lawStatus,a.article_number AS articleNumber,a.heading,a.body,a.status AS articleStatus
      FROM legal_articles a JOIN legal_laws l ON l.id=a.law_id
      WHERE l.status='verified' AND a.status='verified' AND (${where})
      ORDER BY l.title,a.id LIMIT 8`).bind(...bindings).all();
      await reportD1Usage('legal-bank-member-search', result.meta, { cacheHit: false, env });
      return {ok:true,items:(result.results||[]).map(r=>({...r,body:r.body.slice(0,3500)}))};
    }, 'legal-bank-member-search', env);
    return json(payload);
  }
  return null;
}

// برای تزریق به زمینهٔ مدل فقط مواد تأییدشده برگردانده می‌شوند.
const LEGAL_SEARCH_CACHE_SECONDS = 1800;

// نسخهٔ بانک: تعداد و آخرین به‌روزرسانی قوانین؛ هر تغییر وضعیت یا ورود قانون، کلید کش را عوض می‌کند.
// مقدار در همان namespace شمارندهٔ مصرف D1 (‏D1_USAGE_KV‏، ‏wefagh-d1-usage‏) با کلیدی جدا
// و TTL ‏۶۰ ثانیه نگه داشته می‌شود؛ binding تازه لازم نیست. در hit هیچ پرس‌وجویی
// به D1 نمی‌رود؛ در miss یک‌بار از D1 خوانده و در KV نوشته می‌شود. پس از هر تغییر
// بانک از مسیرهای ورکر (ورود قانون، تغییر وضعیت قانون یا ماده) کلید با
// ‏invalidateLegalBankVersion‏ صریحاً پاک می‌شود و نسخهٔ تازه بلافاصله دیده می‌شود.
// تنها حالت کهنه‌ماندن: تغییری که ورکر را دور بزند (واردسازی زمان‌بندی‌شده یا
// Migration مستقیم روی D1)؛ آن تغییر حداکثر تا پایان TTL (۶۰ ثانیه) دیر دیده می‌شود.
// خطای KV هرگز مسیر را نمی‌شکند؛ در آن صورت مستقیم از D1 خوانده می‌شود.
// نسخهٔ واقعاً ارزان‌تر (جدول شمارندهٔ تک‌ردیفی) نیازمند Migration است و جداگانه باید تصویب شود.
export const LEGAL_BANK_VERSION_KV_KEY = 'legal-bank-version:v1';
export const LEGAL_BANK_VERSION_CACHE_TTL_SECONDS = 60;

export async function legalBankVersion(db, env = null) {
  const kv = env?.D1_USAGE_KV;
  if (kv) {
    try {
      const cached = await kv.get(LEGAL_BANK_VERSION_KV_KEY, 'text');
      // مقدار فقط به‌شکل «تعداد:آخرین‌به‌روزرسانی» معتبر است؛ هر چیز دیگر miss حساب می‌شود.
      if (typeof cached === 'string' && /^\d+:/.test(cached)) {
        await reportD1Usage('legal-bank-version', null, { cacheHit: true, env });
        return cached;
      }
    } catch {
      // خطای KV هرگز نسخه را نمی‌شکند؛ از D1 خوانده می‌شود.
    }
  }
  const result = await db.prepare('SELECT COUNT(*) AS c, MAX(updated_at) AS m FROM legal_laws').all();
  const row = result.results?.[0];
  await reportD1Usage('legal-bank-version', result.meta, { cacheHit: false, env });
  const version = `${row?.c ?? 0}:${row?.m ?? ''}`;
  if (kv) {
    try {
      await kv.put(LEGAL_BANK_VERSION_KV_KEY, version, { expirationTtl: LEGAL_BANK_VERSION_CACHE_TTL_SECONDS });
    } catch {
      // نوشتن کش بهترین‌تلاش است؛ نسخهٔ محاسبه‌شده برگردانده می‌شود.
    }
  }
  return version;
}

// ابطال صریح نسخهٔ کش‌شدهٔ بانک پس از تغییر بانک؛ بهترین‌تلاش است و هرگز خطا نمی‌دهد.
// اگر حذف ناموفق باشد، بدترین حالت کهنه‌ماندن نسخه تا پایان TTL ‏۶۰ ثانیه است.
export async function invalidateLegalBankVersion(env = null) {
  const kv = env?.D1_USAGE_KV;
  if (!kv) return false;
  try {
    await kv.delete(LEGAL_BANK_VERSION_KV_KEY);
    return true;
  } catch {
    return false;
  }
}

async function legalSearchCacheKey(query, version, fts = false) {
  const normalized = String(query || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  // مسیر جست‌وجو (FTS یا LIKE) بخشی از کلید است تا تغییر پرچم، نتیجهٔ کهنهٔ مسیر دیگر را برنگرداند.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${fts ? 'fts' : 'like'}|${version}|${normalized}`));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return new Request(`https://legal-bank.cache.local/v1/${hex}`);
}

// پرچم جست‌وجوی FTS در app_settings (مهاجرت ۰۰۵۱)؛ پیش‌فرض خاموش (LIKE).
// نبود جدول یا ردیف هم به‌معنای خاموش است تا استقرار پیش از اعمال مهاجرت، جست‌وجو را نشکند.
export async function isLegalSearchFtsEnabled(db) {
  if (!db) return false;
  try {
    const row = await db.prepare("SELECT setting_value FROM app_settings WHERE setting_key = 'legal_search_fts'").first();
    return row?.setting_value === 'true';
  } catch {
    return false;
  }
}

// جست‌وجوی موضوعی با نمایهٔ FTS5 (مهاجرت ۰۰۵۱). مسیر «استناد صریح» پیش از این تابع
// اجرا شده و فیلتر status='verified' دست‌نخورده است؛ رتبه‌بندی با bm25 است و
// پرسش MATCH فقط ۱ پارامتر بایند می‌شود (در برابر حداکثر ۷۲ پارامتر مسیر LIKE).
async function findVerifiedLegalArticlesFts(db, terms, legalTypes) {
  const matchQuery = buildFtsMatchQuery(terms);
  if (!matchQuery) return { articles: [], rowsRead: 0 };
  const typePlaceholders = legalTypes.map((_, i) => `?${i + 2}`).join(',');
  const result = await db.prepare(`SELECT l.title AS lawTitle,l.source_name AS sourceName,l.source_url AS sourceUrl,
      a.article_number AS articleNumber,a.heading,a.body
    FROM legal_articles_fts
    JOIN legal_articles a ON a.id = legal_articles_fts.rowid
    JOIN legal_laws l ON l.id = a.law_id
    WHERE legal_articles_fts MATCH ?1 AND l.status='verified' AND a.status='verified'
      AND l.law_type IN (${typePlaceholders})
    ORDER BY bm25(legal_articles_fts) LIMIT 8`).bind(matchQuery, ...legalTypes).all();
  return { articles: result.results || [], rowsRead: Number(result.meta?.rows_read ?? 0) || 0 };
}

function dedupeLegalArticles(exactResults, topicalResults) {
  const seen = new Set();
  return [...exactResults, ...topicalResults].filter((article) => {
    const number = String(article.articleNumber || '').normalize('NFKC')
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).trim();
    const key = `${article.lawTitle || ''}::${number}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
}

// هر جست‌وجوی واژگانی صدها هزار ردیف D1 می‌خواند؛ نتیجهٔ پرسش‌های یکسان نیم‌ساعت در کش لبه نگه داشته می‌شود.
// env (اختیاری): برای تغذیهٔ شمارندهٔ KV مصرف روزانه؛ بدون آن فقط لاگ نوشته می‌شود.
export async function findVerifiedLegalArticles(db, query, version = null, env = null) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  let key = null;
  const ftsEnabled = await isLegalSearchFtsEnabled(db);
  if (cache) {
    try {
      // نسخه را می‌توان از بیرون (یک‌بار در هر درخواست) پاس داد تا دو جست‌وجوی
      // یک پیام، COUNT(*) روی کل قوانین را دو بار تکرار نکنند.
      key = await legalSearchCacheKey(query, version || await legalBankVersion(db, env), ftsEnabled);
      const hit = await cache.match(key);
      if (hit) {
        await reportD1Usage('legal-articles-search', null, { cacheHit: true, env });
        return await hit.json();
      }
    } catch {
      key = null;
    }
  }
  let searched;
  try {
    searched = await findVerifiedLegalArticlesUncached(db, query, { fts: ftsEnabled });
  } catch (error) {
    // اگر D1 باز هم الگوی LIKE را بیش‌ازحد پیچیده دانست، جست‌وجو با عبارت‌های کوتاه‌تر تکرار می‌شود تا کل بانک «در دسترس نبود» نشود.
    if (!/LIKE|GLOB|pattern/i.test(String(error?.message || ''))) throw error;
    searched = await findVerifiedLegalArticlesUncached(db, query, { maxTermBytes: 24, fts: ftsEnabled });
  }
  const articles = searched.articles;
  await reportD1Usage('legal-articles-search', { rows_read: searched.rowsRead }, { cacheHit: false, env });
  if (cache && key) {
    try {
      await cache.put(key, new Response(JSON.stringify(articles), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${LEGAL_SEARCH_CACHE_SECONDS}` },
      }));
    } catch {
      // کش بهترین‌تلاش است.
    }
  }
  return articles;
}

async function findVerifiedLegalArticlesUncached(db, query, { maxTermBytes = LIKE_TERM_MAX_BYTES, fts = false } = {}) {
  const text = String(query || '').normalize('NFKC')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  const explicitReferences = extractExplicitLegalReferences(text).slice(0, 12);
  const legalTypes = ['law','regulation','bylaw','circular','executive_circular','executive_regulation','executive_resolution','general_policies','treaty'];
  const typePlaceholders = legalTypes.map((_, i) => `?${i + 1}`).join(',');
  const selectSql = `SELECT l.title AS lawTitle,l.source_name AS sourceName,l.source_url AS sourceUrl,
      a.article_number AS articleNumber,a.heading,a.body
    FROM legal_articles a JOIN legal_laws l ON l.id=a.law_id
    WHERE l.status='verified' AND a.status='verified'
      AND l.law_type IN (${typePlaceholders})`;

  // استناد صریح «ماده + نام قانون» باید پیش از جست‌وجوی واژگانی بازیابی شود؛
  // در غیر این صورت هشت نتیجهٔ مشابه ممکن است مادهٔ دقیق مورد سؤال را کنار بزند.
  let exactResults = [];
  let rowsRead = 0;
  if (explicitReferences.length) {
    const conditions = [];
    const bindings = [...legalTypes];
    for (const reference of explicitReferences) {
      const number = String(reference.articleNumber || '').normalize('NFKC')
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/\s+/g, ' ').trim();
      if (!number) continue;
      const persianNumber = number.replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
      const offset = bindings.length;
      conditions.push(`(l.title LIKE ?${offset + 1} AND a.article_number IN (?${offset + 2},?${offset + 3}))`);
      bindings.push(`%${fitLikeTerm(reference.lawTitle, maxTermBytes)}%`, number, persianNumber);
    }
    if (conditions.length) {
      const result = await db.prepare(`${selectSql} AND (${conditions.join(' OR ')})
        ORDER BY l.title,a.article_number LIMIT 12`).bind(...bindings).all();
      rowsRead += Number(result.meta?.rows_read ?? 0) || 0;
      exactResults = result.results || [];
    }
  }

  const terms = legalSearchTerms(text, { maxTermBytes }).slice(0, 12);
  if (!terms.length) return { articles: exactResults.slice(0, 8), rowsRead };
  if (fts) {
    try {
      const ftsResult = await findVerifiedLegalArticlesFts(db, terms, legalTypes);
      rowsRead += ftsResult.rowsRead;
      return { articles: dedupeLegalArticles(exactResults, ftsResult.articles), rowsRead };
    } catch (error) {
      // اگر نمایهٔ FTS هنوز ساخته نشده یا MATCH خطا داد، به مسیر LIKE برمی‌گردیم تا جست‌وجو از کار نیفتد.
      console.error(JSON.stringify({ where: 'legal-bank.fts-search', error: error?.name || 'Error', fallback: 'like' }));
    }
  }
  // ابتدا فقط شناسهٔ مواد منطبق (متن/شماره از جدول مواد، عنوان از جدول قوانین) پیدا می‌شود و JOIN فقط برای همین‌ها اجرا می‌شود.
  const bodyWhere = terms.map((_, i) => `(a2.body LIKE ?${i + 1} OR a2.article_number LIKE ?${i + 1})`).join(' OR ');
  const titleWhere = terms.map((_, i) => `l3.title LIKE ?${i + 1}`).join(' OR ');
  const scoreStart = terms.length + legalTypes.length;
  const score = terms.map((_, i) => `(CASE WHEN a.body LIKE ?${scoreStart + i + 1} OR a.article_number LIKE ?${scoreStart + i + 1} OR l.title LIKE ?${scoreStart + i + 1} THEN 1 ELSE 0 END)`).join(' + ');
  const termBindings = terms.map((term) => `%${term}%`);
  const bindings = [...termBindings, ...legalTypes, ...termBindings];
  // CROSS JOIN ترتیب اجرا را ثابت می‌کند: ابتدا مجموعهٔ شناسه‌ها، سپس جست‌وجوی کلیدی مواد و قوانین (اندازه‌گیری تولید: ۱۴۶ هزار ردیف به‌جای ۲۶۵ هزار).
  const result = await db.prepare(`SELECT l.title AS lawTitle,l.source_name AS sourceName,l.source_url AS sourceUrl,
      a.article_number AS articleNumber,a.heading,a.body
    FROM (
      SELECT a2.id AS id FROM legal_articles a2 WHERE ${bodyWhere}
      UNION
      SELECT a3.id FROM legal_laws l3 CROSS JOIN legal_articles a3 ON a3.law_id = l3.id WHERE ${titleWhere}
    ) c
    CROSS JOIN legal_articles a ON a.id = c.id
    CROSS JOIN legal_laws l ON l.id = a.law_id
    WHERE l.status='verified' AND a.status='verified' AND l.law_type IN (${legalTypes.map((_, i) => `?${terms.length + i + 1}`).join(',')})
    ORDER BY (${score}) DESC,l.title,a.id LIMIT 8`).bind(...bindings).all();
  rowsRead += Number(result.meta?.rows_read ?? 0) || 0;

  return { articles: dedupeLegalArticles(exactResults, result.results || []), rowsRead };
}

export function extractExplicitLegalReferences(query) {
  const text = String(query || '');
  const refs = [];
  const re = /(?:ماده|مواد)\s*([۰-۹0-9]+(?:\s*(?:مکرر|مكرر))?(?:\s*(?:،|,|و|تا|الی|[-–])\s*[۰-۹0-9]+(?:\s*(?:مکرر|مكرر))?)*)\s*(?:از\s*)?(قانون\s+[^،؛\n.]{3,100})/gu;
  for (const match of text.matchAll(re)) {
    const numbers = (match[1].match(/[۰-۹0-9]+(?:\s*(?:مکرر|مكرر))?/g) || []).map((n) =>
      n.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/مكرر/g, 'مکرر').replace(/\s+/g, ' ').trim());
    const lawTitle = match[2].split(/\s+(?:باید|است|می|مورد|برای|که|را|در|با|به|درباره|راجع|خریدار|فروشنده|خواهان|خوانده|موکل|پرونده|موضوع|قابل|بررسی|استناد|اعمال|مستند|مرتبط|مربوط)(?:\s|$)/u)[0].trim().replace(/\s+/g, ' ');
    for (const articleNumber of numbers) refs.push({ lawTitle, articleNumber });
  }
  const seen = new Set();
  return refs.filter((ref) => {
    const key = ref.lawTitle + '::' + ref.articleNumber;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12);
}

const SEARCH_STOP_WORDS = new Set([
  'از','به','در','با','برای','و','یا','که','را','این','آن','یک','های','ها','می','شود','است','هست',
  'آیا','اگر','اما','باید','باشد','شده','کرده','کرد','نسبت','مورد','موارد','مطابق','طبق','قانون',
  'ماده','مواد','قانونی','حقوقی','حقوق','دعوا','پرونده','خواسته','پاسخ','بررسی','تحلیل','مطرح',
  'کن','کنید','همچنین','مربوط','مرتبط','شخص','طرف','طرفین','دادگاه','دادخواست','فروشنده','خریدار',
]);

// D1 الگوهای LIKE بلندتر از ۵۰ بایت را رد می‌کند («LIKE or GLOB pattern too complex») و کل جست‌وجو می‌افتد.
// هر حرف فارسی ۲ بایت است؛ با دو علامت % حداکثر ~۴۶ بایت برای خود عبارت می‌ماند.
export const LIKE_TERM_MAX_BYTES = 46;
const utf8Length = (text) => new TextEncoder().encode(text).length;
export function fitLikeTerm(term, maxBytes = LIKE_TERM_MAX_BYTES) {
  let text = String(term || '').trim();
  if (utf8Length(text) <= maxBytes) return text;
  // ابتدا واژه‌ها را از انتها حذف می‌کنیم تا عبارت معنادار بماند؛ اگر یک واژهٔ تنها هم بلند بود، نویسه‌ها را کوتاه می‌کنیم.
  const words = text.split(/\s+/);
  while (words.length > 1 && utf8Length(words.join(' ')) > maxBytes) words.pop();
  text = words.join(' ');
  while (text.length > 1 && utf8Length(text) > maxBytes) text = text.slice(0, -1);
  return text.trim();
}

export function legalSearchTerms(query, { maxTermBytes = LIKE_TERM_MAX_BYTES } = {}) {
  const normalized = String(query || '').normalize('NFKC')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .toLowerCase();
  const counts = new Map();
  for (const token of normalized.split(/[^\p{L}\p{N}]+/u)) {
    if (token.length < 3 || SEARCH_STOP_WORDS.has(token) || /^\d+$/.test(token)) continue;
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  const terms = [...counts.entries()]
    .sort((a,b) => b[1]-a[1] || b[0].length-a[0].length)
    .slice(0, 12).map(([token]) => token);
  const topicTerms = [];
  if (/آپارتمان|ساختمان|پارکینگ|شارژ|مدیر ساختمان|مشاعات/u.test(normalized)) {
    topicTerms.push('قانون تملک آپارتمان‌ها', 'آیین‌نامه اجرایی قانون تملک آپارتمان‌ها', 'شارژ ساختمان', 'هزینه‌های مشترک', 'قسمت‌های مشترک', 'پارکینگ', 'مدیر ساختمان', 'ماده ۱۰ مکرر');
  }
  if (/پارکینگ|توقف خودرو|محل پارک/u.test(normalized)) {
    topicTerms.push('حق اختصاصی پارکینگ', 'مشاعات ساختمان', 'صورت‌مجلس تفکیکی');
  }
  if (/قرارداد|تعهد|وجه|ثمن|معامله|بیع/u.test(normalized)) {
    topicTerms.push('قانون مدنی', 'الزام به ایفای تعهد', 'مسئولیت قراردادی');
  }
  if (/چک|صیاد|برگشت/u.test(normalized)) {
    topicTerms.push('قانون صدور چک', 'اجرائیه چک', 'خسارت تأخیر تأدیه');
  }
  if (/اجاره|مستأجر|مستاجر|موجر|تخلیه|سرقفلی/u.test(normalized)) {
    topicTerms.push('قانون روابط موجر و مستأجر', 'اجاره‌بها', 'تخلیه عین مستأجره', 'سرقفلی و حق کسب و پیشه');
  }
  if (/طلاق|مهریه|نفقه|حضانت|تمکین|زوج|زوجه/u.test(normalized)) {
    topicTerms.push('قانون حمایت خانواده', 'قانون مدنی', 'حقوق مالی زوجه', 'حضانت فرزند', 'نفقه اقارب');
  }
  if (/کارگر|کارفرما|اخراج|حقوق کار|بیمه تأمین اجتماعی|کارگاه/u.test(normalized)) {
    topicTerms.push('قانون کار', 'قانون تأمین اجتماعی', 'هیأت تشخیص', 'هیأت حل اختلاف کار', 'حق سنوات');
  }
  if (/سرقت|کلاهبرداری|خیانت در امانت|ضرب و جرح|تهدید|توهین|جرم|مجازات/u.test(normalized)) {
    topicTerms.push('قانون مجازات اسلامی', 'قانون آیین دادرسی کیفری', 'ارکان جرم', 'ادله اثبات کیفری');
  }
  if (/ملک|زمین|سند|تصرف|خلع ید|بیع|معامله|مالکیت/u.test(normalized)) {
    topicTerms.push('قانون مدنی', 'قانون ثبت اسناد و املاک', 'اثبات مالکیت', 'الزام به تنظیم سند رسمی', 'تصرف عدوانی');
  }
  if (/اجراییه|توقیف|مزایده|اجرای احکام|اعتراض ثالث اجرایی/u.test(normalized)) {
    topicTerms.push('قانون اجرای احکام مدنی', 'اعتراض ثالث اجرایی', 'توقیف اموال', 'مزایده اموال');
  }
  return [...new Set([...topicTerms, ...terms].map((t) => fitLikeTerm(t, maxTermBytes)).filter((t) => t.length >= 2))].slice(0, 24);
}

const JUDICIAL_AUTHORITY_TYPES = Object.freeze([
  'unified_precedent',
  'supreme_court_unified_precedent',
  'administrative_court_unified_precedent',
  'administrative_court_general_board',
  'administrative_court_specialized_board',
  'supreme_court_insistence_precedent',
  'judicial_circular',
  'advisory_opinion',
  'judicial_advisory_opinion',
]);

/**
 * بازیابی مستقل آرای وحدت رویه و نظریات مشورتی از متن کامل اسناد تأییدشده بانک.
 * رکوردهای صرفاً نمایه‌ای و اسناد نیازمند بررسی عمداً وارد نتایج مستند نمی‌شوند.
 */
function normalizeJudicialIdentifier(value) {
  return String(value || '').normalize('NFKC')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[／⁄∕]/g, '/').replace(/[-–—]/g, '/')
    .replace(/[\s\u0640]/g, '')
    .replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
}

function normalizeJudicialDate(value) {
  const normalized = normalizeJudicialIdentifier(value);
  const parts = normalized.split('/');
  if (parts.length !== 3 || parts.some((part) => !/^\d+$/.test(part))) return normalized;
  return [parts[0], parts[1].padStart(2, '0'), parts[2].padStart(2, '0')].join('/');
}

function judicialIdentifierVariants(value, date = false) {
  const normalized = date ? normalizeJudicialDate(value) : normalizeJudicialIdentifier(value);
  if (!normalized) return [];
  const parts = normalized.split('/');
  const separators = ['/', '-', 'ـ'];
  const digitSets = [
    (d) => d,
    (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)],
    (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)],
  ];
  const variants = new Set();
  for (const separator of separators) {
    for (const digits of digitSets) {
      variants.add(parts.map((part) => part.replace(/\d/g, digits)).join(separator));
    }
  }
  return [...variants];
}

/**
 * اگر شماره رأی/نظریه صریحاً در پرسش آمده باشد، فقط همان شناسه بازیابی می‌شود.
 * جست‌وجوی موضوعی برای پرسش‌های فاقد شناسه دقیق حفظ شده است.
 */
// نشانه‌های قضایی که بازیابی آرای قضایی امروز می‌شناسد (مرحله ۲A، کار ۳).
// هر الگو از همین فایل گرفته شده است، نه از حدس:
//  - «رأی/رای وحدت رویه» و «نظریه مشورتی»: همان عبارت‌های استخراج شماره و
//    تعیین نوع در findVerifiedJudicialAuthoritiesUncached؛ «وحدت رویه»
//    به‌تنهایی هم همان عبارتِ درون آن الگوهاست.
//  - «دیوان عالی کشور»، «دیوان عدالت اداری»، «اداره کل حقوقی»: همان
//    authorityHintهای همان تابع.
//  - «بخشنامه قضایی» و «رأی اصراری»: برچسب نوع‌های judicial_circular و
//    supreme_court_insistence_precedent در JUDICIAL_AUTHORITY_TYPES.
//  - «هیأت عمومی»: تکهٔ مشترک برچسب رأی‌های هیأت عمومی همان فهرست؛ با
//    هر سه نگارش «هیأت/هیئت/هیات» (همزهٔ روی کرسی یا بی‌همزه).
//  - «رأی شماره N» و «رأی N»: شمارهٔ صریح رأی؛ استخراج شماره در
//    findVerifiedJudicialAuthoritiesUncached هم همین حالت را می‌پذیرد، پس
//    پرسش «رأی شماره ۸۵۸» مسیر دقیق شماره را می‌گیرد، نه فقط جست‌وجوی موضوعی.
//  - «فرجام‌خواهی» و «اعاده دادرسی»: طرق فوق‌العادهٔ شکایت از آرا که بانک،
//    رأی وحدت رویه دربارهٔ آن‌ها دارد؛ همان منطق «دیوان عالی کشور» است.
// «رأی دادگاه» به‌تنهایی نشانه نیست، و «تجدیدنظرخواهی» و «واخواهی» هم
// نشانه نیستند: آن‌ها به دادگاه تجدیدنظر استان و دادگاه بدوی برمی‌گردند،
// نه به دیوان عالی کشور؛ بازیابی قضایی، آرای وحدت رویه و نظریات مشورتی
// را هدف می‌گیرد، نه هر رأی دادگاه بدوی/غیابی؛ پرسشِ صرفاً دربارهٔ رأی
// دادگاه همچنان از مواد قانونی و جست‌وجوی زنده پاسخ می‌گیرد.
const JUDICIAL_SIGNAL_SEPARATOR = '[\\s\\u200c\\u200d]*';
const JUDICIAL_SIGNAL_PATTERNS = [
  new RegExp(`(?:رأی|رای)${JUDICIAL_SIGNAL_SEPARATOR}وحدت${JUDICIAL_SIGNAL_SEPARATOR}رویه`, 'u'),
  new RegExp(`وحدت${JUDICIAL_SIGNAL_SEPARATOR}رویه`, 'u'),
  new RegExp(`نظریه${JUDICIAL_SIGNAL_SEPARATOR}مشورتی`, 'u'),
  new RegExp(`دیوان${JUDICIAL_SIGNAL_SEPARATOR}عالی${JUDICIAL_SIGNAL_SEPARATOR}کشور`, 'u'),
  new RegExp(`دیوان${JUDICIAL_SIGNAL_SEPARATOR}عدالت${JUDICIAL_SIGNAL_SEPARATOR}اداری`, 'u'),
  new RegExp(`اداره${JUDICIAL_SIGNAL_SEPARATOR}کل${JUDICIAL_SIGNAL_SEPARATOR}حقوقی`, 'u'),
  new RegExp(`بخشنامه${JUDICIAL_SIGNAL_SEPARATOR}قضایی`, 'u'),
  new RegExp(`(?:رأی|رای)${JUDICIAL_SIGNAL_SEPARATOR}اصراری`, 'u'),
  new RegExp(`هی[أئا]?ت${JUDICIAL_SIGNAL_SEPARATOR}عمومی`, 'u'),
  new RegExp(`(?:رأی|رای)${JUDICIAL_SIGNAL_SEPARATOR}(?:شماره${JUDICIAL_SIGNAL_SEPARATOR})?[۰-۹0-9]`, 'u'),
  new RegExp(`فرجام${JUDICIAL_SIGNAL_SEPARATOR}خواهی`, 'u'),
  new RegExp(`اعاده${JUDICIAL_SIGNAL_SEPARATOR}دادرسی`, 'u'),
];

/** آیا متن پرسش (تاریخچه + پیام جاری) نشانهٔ مرتبط قضایی دارد؟ */
export function hasJudicialAuthoritySignal(query) {
  const text = String(query || '').normalize('NFKC')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[\u200c\u200d]/g, ' ');
  return JUDICIAL_SIGNAL_PATTERNS.some((pattern) => pattern.test(text));
}

/** لاگ ساخت‌یافتهٔ خطای جست‌وجوی قضایی: نام و پیام واقعی خطا، مرحله،
 * تعداد عبارت‌های جست‌وجو و طول پرسش — بدون متن پرسش، تا هیچ محتوای پرونده
 * یا اطلاعات شخصی کاربر در لاگ نیاید. پیام خطای D1 را موتور پایگاه داده
 * می‌سازد و متن پرسش یا مقدار پارامترها را در بر ندارد؛ با این حال به
 * ۲۰۰ نویسه بریده می‌شود. */
export function judicialSearchErrorLog(error, { termCount = null, queryChars = null, phase = 'failed' } = {}) {
  return {
    where: 'legal-bank',
    stage: 'judicial_authority_query',
    phase,
    error: error?.name || 'Error',
    message: String(error?.message || '').slice(0, 200),
    ...(typeof termCount === 'number' ? { termCount } : {}),
    ...(typeof queryChars === 'number' ? { queryChars } : {}),
  };
}

export async function findVerifiedJudicialAuthorities(db, query, version = null, env = null) {
  // جست‌وجوی قضایی مشروط: بدون نشانهٔ قضایی، هیچ پرس‌وجویی روی D1 اجرا
  // نمی‌شود — نه جست‌وجو و نه حتی محاسبهٔ نسخهٔ بانک؛ دستیار بدون آرای
  // قضایی ادامه می‌دهد، همان رفتاری که امروز در خطای این جست‌وجو دارد.
  if (!hasJudicialAuthoritySignal(query)) return [];
  let bankVersion = version;
  if (!bankVersion) {
    try { bankVersion = await legalBankVersion(db, env); } catch { /* بدون نسخه، کش استفاده نمی‌شود */ return (await findVerifiedJudicialAuthoritiesUncached(db, query)).authorities; }
  }
  const normalized = String(query || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  return cachedResult(`judicial:v1:${bankVersion}|${normalized}`, JUDICIAL_SEARCH_CACHE_SECONDS, async () => {
    let searched;
    try {
      searched = await findVerifiedJudicialAuthoritiesUncached(db, query);
    } catch (error) {
      // مانند جست‌وجوی مواد: اگر D1 الگوی LIKE را بیش‌ازحد پیچیده دانست،
      // جست‌وجو با عبارت‌های کوتاه‌تر تکرار می‌شود تا کل بانک «در دسترس نبود» نشود.
      // فقط همین خطا تکرار می‌شود؛ خطاهای دیگر (مثل سقف پارامتر یا سقف روزانه) تکرار نمی‌شوند.
      if (!/LIKE|GLOB|pattern/i.test(String(error?.message || ''))) throw error;
      // علت خطاهای قبلی (۲ از ۴ پیام ۱ دسامبر) از لاگ معلوم نشد، چون فقط نام
      // خطا ثبت می‌شد؛ این خطِ تکرار، پیام واقعی خطا را با تعداد عبارت‌ها و
      // طول پرسش (نه متن آن) ثبت می‌کند تا علت، دفعهٔ بعد قابل تشخیص باشد.
      try {
        console.error(JSON.stringify(judicialSearchErrorLog(error, {
          termCount: legalSearchTerms(query).length,
          queryChars: String(query || '').length,
          phase: 'like_retry',
        })));
      } catch { /* ثبت خطا هرگز جست‌وجو را نمی‌شکند */ }
      searched = await findVerifiedJudicialAuthoritiesUncached(db, query, { maxTermBytes: 24 });
    }
    await reportD1Usage('legal-judicial-search', { rows_read: searched.rowsRead }, { cacheHit: false, env });
    return searched.authorities;
  }, 'legal-judicial-search', env);
}

async function findVerifiedJudicialAuthoritiesUncached(db, query, { maxTermBytes = LIKE_TERM_MAX_BYTES } = {}) {
  const text = String(query || '').normalize('NFKC')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  // شمارهٔ صریح سند: پس از «رأی وحدت رویه» یا «نظریه مشورتی»، و نیز پس از
  // «رأی شماره N» یا «رأی N» به‌تنهایی — پرسش «رأی شماره ۸۵۸» باید همان
  // سند را دقیق بازیابی کند، نه اینکه به جست‌وجوی موضوعی بیفتد.
  const numberMatches = [...text.matchAll(/(?:(?:رأی|رای)\s*وحدت\s*رویه|(?:رأی|رای)\s*(?:شماره\s*)?|نظریه\s*مشورتی)\s*(?:شماره\s*)?([۰-۹0-9]+(?:\s*[\/／⁄.-]\s*[۰-۹0-9]+)*)/gu)]
    .map((m) => normalizeJudicialIdentifier(m[1])).filter(Boolean).slice(0, 6);
  const dateMatch = text.match(/(?:مورخ|تاریخ(?:\s+صدور)?|بتاریخ)\s*([۰-۹0-9]{4}[\/-][۰-۹0-9]{1,2}[\/-][۰-۹0-9]{1,2})/u);
  const requestedDate = dateMatch ? normalizeJudicialDate(dateMatch[1]) : '';
  const authorityHints = [];
  if (/دیوان\s+عالی\s+کشور/u.test(text)) authorityHints.push('دیوان عالی کشور');
  if (/دیوان\s+عدالت\s+اداری/u.test(text)) authorityHints.push('دیوان عدالت اداری');
  if (/اداره\s+کل\s+حقوقی/u.test(text)) authorityHints.push('اداره کل حقوقی');
  const requestedTypes = new Set();
  if (/(?:رأی|رای)\s*وحدت\s*رویه/u.test(text)) {
    requestedTypes.add('unified_precedent');
    requestedTypes.add('supreme_court_unified_precedent');
    requestedTypes.add('administrative_court_unified_precedent');
  }
  if (/نظریه\s*مشورتی/u.test(text)) {
    requestedTypes.add('advisory_opinion');
    requestedTypes.add('judicial_advisory_opinion');
  }
  const allTypes = [...JUDICIAL_AUTHORITY_TYPES];
  const typeList = requestedTypes.size ? allTypes.filter((type) => requestedTypes.has(type)) : allTypes;
  if (!typeList.length) return { authorities: [], rowsRead: 0 };

  const select = 'SELECT l.id AS lawId,l.title AS lawTitle,l.law_type AS lawType,CASE l.law_type ' +
    "WHEN 'supreme_court_unified_precedent' THEN 'رأی وحدت رویه هیأت عمومی دیوان عالی کشور' " +
    "WHEN 'supreme_court_insistence_precedent' THEN 'رأی اصراری هیأت عمومی دیوان عالی کشور' " +
    "WHEN 'administrative_court_unified_precedent' THEN 'رأی وحدت رویه هیأت عمومی دیوان عدالت اداری' " +
    "WHEN 'administrative_court_general_board' THEN 'رأی هیأت عمومی دیوان عدالت اداری' " +
    "WHEN 'administrative_court_specialized_board' THEN 'رأی هیأت تخصصی دیوان عدالت اداری' " +
    "WHEN 'judicial_advisory_opinion' THEN 'نظریه مشورتی اداره کل حقوقی قوه قضاییه' " +
    "WHEN 'advisory_opinion' THEN 'نظریه مشورتی' " +
    "WHEN 'judicial_circular' THEN 'بخشنامه قضایی' " +
    "WHEN 'unified_precedent' THEN 'رأی وحدت رویه؛ مرجع باید از متن سند احراز شود' " +
    "ELSE 'سند قضایی' END AS lawTypeLabel,l.status AS lawStatus,l.document_number AS documentNumber," +
    'l.document_date AS documentDate,l.approved_date AS approvedDate,l.publication_date AS publicationDate,' +
    'l.effective_date AS effectiveDate,l.issuing_authority AS issuingAuthority,l.subject,' +
    'l.official_source_url AS officialSourceUrl,l.source_checked_at AS sourceCheckedAt,' +
    'l.source_name AS sourceName,l.source_url AS sourceUrl,a.id AS articleId,' +
    'a.article_number AS articleNumber,a.status AS articleStatus,a.status_note AS articleStatusNote,' +
    'a.status_source_name AS articleStatusSourceName,a.status_source_url AS articleStatusSourceUrl,' +
    'a.status_effective_date AS articleStatusEffectiveDate,a.heading,a.body ' +
    'FROM legal_articles a JOIN legal_laws l ON l.id=a.law_id';

  const typePlaceholders = typeList.map((_, i) => '?' + (i + 1)).join(',');
  if (numberMatches.length) {
    // شماره سند با IN تطبیق می‌شود؛ LIKE زیررشته‌ای می‌تواند ۸۵۸ را با ۸۵۸۱ اشتباه بگیرد.
    const variants = [...new Set(numberMatches.flatMap((number) => judicialIdentifierVariants(number)))];
    const numberPlaceholders = variants.map((_, i) => '?' + (typeList.length + i + 1)).join(',');
    const dateVariants = requestedDate ? judicialIdentifierVariants(requestedDate, true) : [];
    const dateOffset = typeList.length + variants.length;
    const dateClause = dateVariants.length
      ? ' AND l.document_date IN (' + dateVariants.map((_, i) => '?' + (dateOffset + i + 1)).join(',') + ')'
      : '';
    const authorityOffset = dateOffset + dateVariants.length;
    const authorityClause = authorityHints.map((_, i) => ' AND l.issuing_authority LIKE ?' + (authorityOffset + i + 1)).join('');
    const bindings = [...typeList, ...variants, ...dateVariants, ...authorityHints.map((hint) => '%' + hint + '%')];
    const result = await db.prepare(select + ' WHERE l.status=\'verified\' AND a.status=\'verified\' ' +
      'AND l.law_type IN (' + typePlaceholders + ') AND l.document_number IN (' + numberPlaceholders + ')' +
      dateClause + authorityClause + ' ORDER BY l.document_date DESC,l.title,a.id LIMIT 20').bind(...bindings).all();
    const rows = result.results || [];
    const wantedNumbers = new Set(numberMatches);
    return { authorities: rows.filter((row) => {
      if (!typeList.includes(row.lawType)) return false;
      if (!wantedNumbers.has(normalizeJudicialIdentifier(row.documentNumber))) return false;
      if (requestedDate && normalizeJudicialDate(row.documentDate) !== requestedDate) return false;
      if (authorityHints.length) {
        const issuer = normalizeJudicialIdentifier(row.issuingAuthority);
        if (!authorityHints.every((hint) => issuer.includes(normalizeJudicialIdentifier(hint)))) return false;
      }
      return true;
    }).slice(0, 8), rowsRead: Number(result.meta?.rows_read ?? 0) || 0 };
  }

  const terms = legalSearchTerms(text, { maxTermBytes });
  if (!terms.length) return { authorities: [], rowsRead: 0 };
  const termConditions = terms.map((_, i) =>
    '(l.title LIKE ?' + (typeList.length + i + 1) + ' OR l.subject LIKE ?' + (typeList.length + i + 1) + ' OR a.body LIKE ?' + (typeList.length + i + 1) + ')');
  const scoreStart = typeList.length + terms.length;
  const score = terms.map((_, i) =>
    '(CASE WHEN l.title LIKE ?' + (scoreStart + i + 1) + ' OR l.subject LIKE ?' + (scoreStart + i + 1) + ' OR a.body LIKE ?' + (scoreStart + i + 1) + ' THEN 1 ELSE 0 END)').join(' + ');
  const bindings = [...typeList, ...terms.map((term) => '%' + term + '%'), ...terms.map((term) => '%' + term + '%')];
  const result = await db.prepare(select + ' WHERE l.status=\'verified\' AND a.status=\'verified\' ' +
    'AND l.law_type IN (' + typePlaceholders + ') AND (' + termConditions.join(' OR ') + ') ' +
    'ORDER BY (' + score + ') DESC,l.document_date DESC,l.title,a.id LIMIT 8').bind(...bindings).all();
  return { authorities: result.results || [], rowsRead: Number(result.meta?.rows_read ?? 0) || 0 };
}
