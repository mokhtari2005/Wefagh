// تشخیص هوش مصنوعی برای مدیر: مدل‌های تنظیم‌شده را با یک درخواست کوچک می‌سنجد. مقدار کلید یا متن پاسخ هرگز برنمی‌گردد.
import { json } from './http.js';
import { requireMailAdmin } from './admin-mail.js';
import { probeGroq, groqConfigured, groqProbeHint, reviewLegalDraft, groqReviewNotes } from './ai/groq.js';
import { compareAiProviders } from './ai/compare.js';
import { aiConfigured, modelIds, probeModel, probeHint } from './ai/gemini.js';
import { workersAiPrimaryEnabled } from './ai/cloudflare.js';
import { findVerifiedLegalArticles, legalBankVersion } from './legal-bank.js';
import { generateTextWithFallback } from './ai/fallback.js';
import { ASSISTANT_SCHEMA, assistantSystemPrompt } from './ai/prompts.js';
import { recordMemberAiUsage } from './diagnostics.js';

async function getAiUsageStats(request, env) {
  if (request.method !== 'GET') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
  if (!env.DB) return json({ ok: false, error: 'DB_NOT_CONFIGURED' }, 503);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value;
  const localDay = `${get('year')}-${get('month')}-${get('day')}`;
  const localMonth = `${get('year')}-${get('month')}-01`;
  const toUtc = (day) => new Date(Date.parse(`${day}T00:00:00+03:30`)).toISOString();
  const dayStart = toUtc(localDay), monthStart = toUtc(localMonth), now = new Date().toISOString();
  const query = (start) => env.DB.prepare(
    'SELECT u.id AS userId, u.display_name AS displayName, u.email AS email, e.feature AS feature, e.mode AS mode, ' +
    'COUNT(*) AS requests, SUM(CASE WHEN e.result = \'success\' THEN 1 ELSE 0 END) AS successful, ' +
    'SUM(CASE WHEN e.result = \'error\' THEN 1 ELSE 0 END) AS failed ' +
    'FROM assistant_usage_events e JOIN users u ON u.id = e.user_id ' +
    'WHERE e.created_at >= ?1 AND e.created_at < ?2 GROUP BY u.id, e.feature, e.mode ORDER BY requests DESC'
  ).bind(start, now).all();
  const [daily, monthly] = await Promise.all([query(dayStart), query(monthStart)]);
  const totals = (rows) => rows.reduce((acc, row) => {
    acc.requests += Number(row.requests || 0); acc.successful += Number(row.successful || 0); acc.failed += Number(row.failed || 0); return acc;
  }, { requests: 0, successful: 0, failed: 0 });
  const featureMap = new Map();
  for (const row of monthly.results || []) {
    const key = `${row.feature}:${row.mode}`;
    const item = featureMap.get(key) || { feature: row.feature, mode: row.mode, requests: 0, successful: 0, failed: 0 };
    item.requests += Number(row.requests || 0); item.successful += Number(row.successful || 0); item.failed += Number(row.failed || 0); featureMap.set(key, item);
  }
  return json({ ok: true, timezone: 'Asia/Tehran', day: localDay, month: localMonth.slice(0, 7),
    daily: { totals: totals(daily.results || []), members: daily.results || [] },
    monthly: { totals: totals(monthly.results || []), members: monthly.results || [] },
    monthlyFeatures: [...featureMap.values()].sort((a,b) => b.requests-a.requests), metric: 'requests' });
}

/** GET /api/admin/ai/status ← وضعیت کلید و نتیجهٔ بررسی مدل اصلی و جایگزین */
export async function handleAdminAi(request, env, path) {
  if (path !== '/api/admin/ai/status' && path !== '/api/admin/ai/compare' && path !== '/api/admin/ai/legal-bank-test' && path !== '/api/admin/ai/usage') return null;
  const access = await requireMailAdmin(request, env);
  if (access.response) return access.response;
  if (path === '/api/admin/ai/usage') return getAiUsageStats(request, env);
  if (path === '/api/admin/ai/compare') {
    const usageStartedAt = Date.now();
    const res = await compareAiProviders(request, env);
    await recordMemberAiUsage(env, access.user.id, { feature: 'admin_test', mode: 'compare', provider: 'gemini', result: res.status < 400 ? 'success' : 'error', durationMs: Date.now() - usageStartedAt });
    return res;
  }
  if (path === '/api/admin/ai/legal-bank-test') {
    const usageStartedAt = Date.now();
    const res = await runLegalBankAiTest(request, env);
    await recordMemberAiUsage(env, access.user.id, { feature: 'admin_test', mode: 'legal_bank_test', provider: 'gemini', result: res.status < 400 ? 'success' : 'error', durationMs: Date.now() - usageStartedAt });
    return res;
  }
  if (request.method !== 'GET') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
  const geminiPrimary = modelIds(env).text;
  const geminiEnabled = env?.GEMINI_FREE_TIER_CONFIRMED === 'true' && aiConfigured(env);
  const groqEnabled = env?.GROQ_FREE_TIER_CONFIRMED === 'true' && groqConfigured(env);
  const [gemini, groq] = await Promise.all([
    geminiEnabled
      ? probeModel(env, geminiPrimary)
      : Promise.resolve({ ok: false, model: geminiPrimary, hint: 'کلید یا مجوز استفادهٔ رایگان Gemini فعال نیست' }),
    groqEnabled
      ? probeGroq(env)
      : Promise.resolve({ ok: false, hint: 'کلید یا مجوز استفادهٔ رایگان Groq فعال نیست' }),
  ]);
  return json({
    ok: true,
    configured: geminiEnabled || groqEnabled || workersAiPrimaryEnabled(env),
    groq: { ...groq, role: 'جایگزین دستیار وکیل و بازبین', hint: groq.hint || groqProbeHint(groq) },
    models: [{
      ...gemini,
      provider: 'gemini',
      role: 'موتور اصلی دستیار وکیل',
      hint: gemini.hint || probeHint(gemini),
    }],
  });
}

/** POST /api/admin/ai/legal-bank-test: آزمون زندهٔ بازیابی بانک، پاسخ مدل اصلی و بازبینی Groq؛ بدون ذخیره‌سازی. */
async function runLegalBankAiTest(request, env) {
  if (request.method !== 'POST') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST' });
  if (!env.DB) return json({ ok: false, error: 'DB_NOT_CONFIGURED' }, 503);
  const question = 'مهلت تجدیدنظرخواهی از آرای دادگاه‌های بدوی در امور حقوقی و کیفری چقدر است؟ مبدأ محاسبه مهلت، اثر واخواهی، تعطیلی روز آخر و امکان پذیرش درخواست خارج از مهلت با عذر موجه را با ذکر مستندات قانونی توضیح بده. اگر درباره مستندی مطمئن نیستی، صریحاً اعلام کن.';
  // نسخهٔ بانک یک‌بار محاسبه و به هر دو جست‌وجو پاس داده می‌شود تا COUNT(*)
  // روی کل قوانین در یک آزمون دو بار تکرار نشود (هر بار ~۶٬۳۶۵ ردیف).
  let bankVersion = null;
  try { bankVersion = await legalBankVersion(env.DB, env); } catch { bankVersion = null; }
  let initialArticles;
  try {
    initialArticles = await findVerifiedLegalArticles(env.DB, question, bankVersion, env);
  } catch (error) {
    console.error(JSON.stringify({ where: 'admin_ai_legal_test', stage: 'initial_bank_query', error: error?.name || 'Error' }));
    return json({ ok: false, error: 'LEGAL_BANK_QUERY_FAILED', stage: 'initial_bank_query' }, 503);
  }
  const legalContext = initialArticles.length
    ? initialArticles.map((article) => `قانون: ${article.lawTitle}\nماده ${article.articleNumber}${article.heading ? ` ـ ${article.heading}` : ''}\n${article.body}\nمنبع ثبت‌شده: ${article.sourceName || 'ثبت نشده'}${article.sourceUrl ? ` (${article.sourceUrl})` : ''}`).join('\n\n---\n\n')
    : 'در بانک قوانین، ماده مرتبطِ تأییدشده‌ای بازیابی نشد.';
  let generated;
  try {
    generated = await generateTextWithFallback(env, {
      system: assistantSystemPrompt({ mode: 'consult', docType: null, hasAttachments: false, legalContext }),
      contents: [{ role: 'user', parts: [{ text: question }] }],
      maxOutputTokens: 3000,
      timeoutMs: 45_000,
      json: true,
      schema: ASSISTANT_SCHEMA,
      plainFallback: true,
    }, { legalAssistantChain: true, allowGroq: false, allowWorkersAI: false });
  } catch (error) {
    console.error(JSON.stringify({ where: 'admin_ai_legal_test', stage: 'primary_model_generation', error: error?.name || 'Error', code: error?.code || undefined }));
    return json({ ok: false, error: 'GEMINI_TEST_FAILED', stage: 'gemini_generation' }, 503);
  }
  const draft = typeof generated?.data?.text === 'string' ? generated.data.text.trim() : '';
  if (!draft) return json({ ok: false, error: 'GEMINI_EMPTY_RESPONSE', stage: 'gemini_generation' }, 502);
  let answerArticles = [];
  let answerSearchFailed = false;
  try {
    answerArticles = await findVerifiedLegalArticles(env.DB, draft, bankVersion, env);
  } catch (error) {
    answerSearchFailed = true;
    console.error(JSON.stringify({ where: 'admin_ai_legal_test', stage: 'answer_bank_query', error: error?.name || 'Error' }));
  }
  const combined = [...initialArticles];
  const seen = new Set(combined.map((item) => `${item.lawTitle}::${item.articleNumber}`));
  for (const item of answerArticles) {
    const key = `${item.lawTitle}::${item.articleNumber}`;
    if (!seen.has(key)) { combined.push(item); seen.add(key); }
  }
  const reviewArticles = combined.slice(0, 8);
  let review;
  try {
    review = await reviewLegalDraft(env, { mode: 'consult', docType: null, question, draft, legalArticles: reviewArticles });
  } catch (error) {
    console.error(JSON.stringify({ where: 'admin_ai_legal_test', stage: 'groq_review', error: error?.name || 'Error' }));
    review = { status: 'review_error' };
  }
  const bankArticles = reviewArticles.slice(0, 6).map((item) => ({
    lawTitle: item.lawTitle, articleNumber: item.articleNumber, heading: item.heading || '',
    body: String(item.body || '').slice(0, 2200), sourceName: item.sourceName || '', sourceUrl: item.sourceUrl || '',
  }));
  return json({
    ok: true, saved: false, question,
    primary: { status: 'ok', text: draft },
    bank: { initialCount: initialArticles.length, answerCount: answerArticles.length,
      suppliedToGroqCount: review?.bankArticlesCount ?? 0, answerSearchFailed, articles: bankArticles },
    groq: { status: review?.status || 'unknown', details: groqReviewNotes(review) },
    note: 'این آزمون متن پرسش و پاسخ را در پایگاه داده ذخیره نمی‌کند؛ فقط شمار مصرف ثبت می‌شود.',
  });
}
