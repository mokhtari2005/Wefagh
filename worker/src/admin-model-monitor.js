// مسیرهای مدیر برای سامانه پایش و ارزیابی مدل‌های هوش مصنوعی.
// - GET  /api/admin/model-monitor            رجیستری + وضعیت دسترسی (probe فقط با ?probe=true)
// - GET  /api/admin/model-monitor/radar      رادار Artificial Analysis (فقط وقتی کلید AA_API_KEY به‌عنوان Secret تعریف شده باشد؛ در غیر این صورت غیرفعال گزارش می‌شود و کلیدی گرفته نمی‌شود)
// - POST /api/admin/model-monitor/run        اجرای دستی کوچک و کنترل‌شده (حداکثر ۵ پرسش)
// هیچ نتیجه‌ای در D1 ذخیره نمی‌شود؛ گزارش برخط برمی‌گردد و مدیر می‌تواند آن را دانلود کند.
// مدل فعال سایت و زنجیره جایگزین دست نمی‌خورند؛ ارزیابی مدل نامزد با modelOverride
// مستقیم روی generateText انجام می‌شود، نه از راه زنجیره تولید.

import { json } from './http.js';
import { requireMailAdmin } from './admin-mail.js';
import { aiConfigured, generateText, modelIds, probeModel, probeHint } from './ai/gemini.js';
import { getModel, listModels, modelSummary, getBaselineModel } from './ai/model-registry.js';
import { getQuestions } from './ai/model-eval-questions.js';
import { scoreQuestionAnswer, aggregateResults, checkFtsGate, evaluateDecisionGate, normalizeDigits } from './ai/model-eval.js';
import { fetchAaFreeModels, GEMINI_FREE_TIER_NOTES } from './ai/model-radar.js';
import { findVerifiedLegalArticles, legalBankVersion } from './legal-bank.js';
import { assistantSystemPrompt } from './ai/prompts.js';
import { normalizePersianText } from './persian-text.js';
import { recordMemberAiUsage } from './diagnostics.js';

export const MODEL_MONITOR_PATHS = Object.freeze([
  '/api/admin/model-monitor',
  '/api/admin/model-monitor/radar',
  '/api/admin/model-monitor/run',
]);

const RUN_MAX_QUESTIONS = 5;
const RUN_DEFAULT_QUESTIONS = 3;

/** ارقام لاتین را به فارسی برمی‌گرداند (شماره ماده در بانک با ارقام فارسی ذخیره شده است). */
function toPersianDigits(value) {
  return String(value || '').replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

/** بررسی وجود ماده در بانک قوانین تأییدشده؛ null یعنی قانون شناخته نشد. */
async function verifyArticleInBank(db, lawTitle, article) {
  const short = normalizePersianText(String(lawTitle || '')).replace(/^قانون\s+/, '').split(' ').slice(0, 3).join(' ');
  if (!short) return null;
  const law = await db.prepare('SELECT id FROM legal_laws WHERE title LIKE ?1 LIMIT 1').bind(`%${short}%`).first();
  if (!law) return null;
  const row = await db.prepare(
    "SELECT 1 AS x FROM legal_articles WHERE law_id = ?1 AND article_number = ?2 AND status = 'verified' LIMIT 1",
  ).bind(law.id, toPersianDigits(normalizeDigits(article))).first();
  return row ? true : false;
}

/** پرامپت آموزشی اختبار برای ارزیابی (معادل پرامپت تولید در routes.js؛ آن پرامپت درون‌خطی است و برای پرهیز از دست‌کاری routes.js این‌جا بازنویسی شده — هنگام تغییر پرامپت تولید، این‌جا هم به‌روز شود). */
function ekhtebarEvalSystemPrompt(legalContext) {
  return [
    'تو مدرس و تحلیل‌گر حقوقی باتجربه در حقوق ایران هستی و برای کارآموز وکالت پاسخ آموزشی تشریحی می‌نویسی.',
    'پاسخ را فارسی، کامل، دقیق و مرحله‌بندی‌شده بنویس؛ از کلی‌گویی و پاسخ کوتاه خودداری کن.',
    'مواد و منابع ارائه‌شده در بانک قوانین را بر سایر اطلاعات مقدم بدان؛ فقط مواردی را که صریحاً در زمینه قانونی آمده به‌عنوان مستند بازیابی‌شده معرفی کن.',
    'شماره ماده، تبصره، رأی وحدت رویه، نظریه مشورتی، تاریخ اصلاح یا نام مرجع را حدس نزن و جعل نکن. اگر منبع در دسترس نیست یا از اعتبار آن مطمئن نیستی، صریحاً آن را نیازمند تطبیق با متن رسمی روز اعلام کن.',
    'اگر سؤال چندبخشی است، به تمام اجزای آن جداگانه پاسخ بده.',
    legalContext ? `مستندات بازیابی‌شده از بانک قوانین آکادمی:\n${legalContext}` : '',
  ].filter(Boolean).join('\n\n');
}

function buildLegalContext(articles) {
  if (!articles.length) return 'در بانک قوانین، ماده مرتبطِ تأییدشده‌ای بازیابی نشد.';
  return articles.map((a) => `قانون: ${a.lawTitle}\nماده ${a.articleNumber}${a.heading ? ` ـ ${a.heading}` : ''}\n${a.body}\nمنبع ثبت‌شده: ${a.sourceName || 'ثبت نشده'}${a.sourceUrl ? ` (${a.sourceUrl})` : ''}`).join('\n\n---\n\n');
}

export async function handleAdminModelMonitor(request, env, path) {
  if (!MODEL_MONITOR_PATHS.includes(path)) return null;
  const access = await requireMailAdmin(request, env);
  if (access.response) return access.response;

  if (path === '/api/admin/model-monitor') {
    const url = new URL(request.url);
    const probe = url.searchParams.get('probe') === 'true';
    const models = listModels().map(modelSummary);
    let probes = null;
    if (probe) {
      probes = {};
      for (const m of listModels()) {
        if (m.provider !== 'google') { probes[m.id] = { ok: false, reason: 'PROBE_NOT_SUPPORTED' }; continue; }
        try {
          const r = await probeModel(env, m.apiModelId);
          probes[m.id] = { ...r, hint: r.hint || probeHint(r) };
        } catch {
          probes[m.id] = { ok: false, model: m.apiModelId, reason: 'PROBE_FAILED' };
        }
      }
    }
    return json({
      ok: true,
      activeModel: modelIds(env).text,
      models,
      probes,
      reportsUrl: '/data/model-eval-reports/index.json',
      radarConfigured: typeof env.AA_API_KEY === 'string' && env.AA_API_KEY.trim().length >= 10,
      geminiFreeTierNotes: GEMINI_FREE_TIER_NOTES,
      note: 'مدل فعال تغییر نکرده است. ارزیابی نامزدها فقط با تأیید مدیر و از راه PR انجام می‌شود؛ سامانه هیچ سوئیچ خودکاری ندارد.',
    });
  }

  if (path === '/api/admin/model-monitor/radar') {
    if (request.method !== 'GET') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
    const result = await fetchAaFreeModels(env.AA_API_KEY);
    return json({ ok: result.ok, ...result, limit: '۱۰۰ درخواست در ۲۴ ساعت (رایگان)' });
  }

  // POST /api/admin/model-monitor/run
  if (request.method !== 'POST') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST' });
  if (!env.DB) return json({ ok: false, error: 'DB_NOT_CONFIGURED' }, 503);
  if (!aiConfigured(env)) return json({ ok: false, error: 'AI_NOT_CONFIGURED', stage: 'key' }, 503);
  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  const suite = body.suite === 'ekhtebar' ? 'ekhtebar' : 'assistant';
  const model = getModel(typeof body.modelId === 'string' ? body.modelId : '');
  if (!model || model.provider !== 'google') {
    return json({ ok: false, error: 'MODEL_NOT_EVALUABLE', stage: 'model', hint: 'در این نسخه فقط مدل‌های Google Gemini به‌صورت زنده ارزیابی می‌شوند.' }, 422);
  }
  const limit = Math.min(Math.max(Number(body.limit) || RUN_DEFAULT_QUESTIONS, 1), RUN_MAX_QUESTIONS);
  const questions = getQuestions(suite).slice(0, limit);
  const usageStartedAt = Date.now();
  const runId = `run-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${suite}-${model.id}`;

  let bankVersion = null;
  try { bankVersion = await legalBankVersion(env.DB, env); } catch { bankVersion = null; }

  const perQuestion = [];
  for (const q of questions) {
    const started = Date.now();
    try {
      const articles = await findVerifiedLegalArticles(env.DB, q.question, bankVersion, env);
      const legalContext = buildLegalContext(articles);
      const system = suite === 'assistant'
        ? assistantSystemPrompt({ mode: 'consult', docType: null, hasAttachments: false, legalContext })
        : ekhtebarEvalSystemPrompt(legalContext);
      const contents = suite === 'assistant'
        ? [{ role: 'user', parts: [{ text: q.question }] }]
        : [{ role: 'user', parts: [{ text: `درس: ${q.category || q.topic}\nعنوان: ${q.title || q.topic}\nمتن سؤال:\n${q.question}` }] }];
      const { text } = await generateText(env, {
        model: model.apiModelId,
        system, contents,
        maxOutputTokens: suite === 'ekhtebar' ? 5200 : 3000,
        timeoutMs: 45_000,
        allowModelFallback: false,
      });
      const scored = await scoreQuestionAnswer(q, text, (law, article) => verifyArticleInBank(env.DB, law, article));
      perQuestion.push({ ...scored, ms: Date.now() - started, answerPreview: String(text).slice(0, 4000) });
    } catch (err) {
      perQuestion.push({
        questionId: q.id, score: 0, error: err?.code || err?.name || 'EVAL_FAILED',
        stage: 'generation', ms: Date.now() - started,
      });
    }
  }
  const summary = aggregateResults(model.id, suite, perQuestion);
  let ftsGate = null;
  try {
    ftsGate = await checkFtsGate(env.DB, questions, (db, query) => findVerifiedLegalArticles(db, query, bankVersion, env));
  } catch {
    ftsGate = { passed: false, checked: 0, missing: [], bankMissing: [], error: 'FTS_GATE_FAILED' };
  }
  const gate = evaluateDecisionGate({
    assistant: suite === 'assistant'
      ? { pass: summary.qualityScore !== null && summary.qualityScore >= 60 && summary.fabricatedTotal === 0, detail: `امتیاز کیفی ${summary.qualityScore}؛ استناد ساختگی: ${summary.fabricatedTotal}` }
      : { pass: true, detail: 'در این اجرا مجموعه دستیار ارزیابی نشد.' },
    ekhtebar: suite === 'ekhtebar'
      ? { pass: summary.qualityScore !== null && summary.qualityScore >= 60 && summary.fabricatedTotal === 0, detail: `امتیاز کیفی ${summary.qualityScore}؛ استناد ساختگی: ${summary.fabricatedTotal}` }
      : { pass: true, detail: 'در این اجرا مجموعه اختبار ارزیابی نشد.' },
    ftsGate: { pass: ftsGate.passed, detail: ftsGate.passed ? 'همه مواد موردانتظار بازیابی شدند.' : `مواد بازیابی‌نشده: ${ftsGate.missing.length}` },
    stability: { pass: summary.errorRate === 0, detail: summary.errorRate === 0 ? 'بدون خطا در این اجرا.' : `نرخ خطا: ${summary.errorRate}` },
    cost: { pass: model.freeTier.status === 'free', detail: model.freeTier.status === 'free' ? `رایگان در سقف رایگان (منبع: ${model.freeTier.source}، بررسی ${model.freeTier.checkedAt}).` : 'مدل رایگان نیست؛ هزینه باید جداگانه بررسی شود.' },
  });
  await recordMemberAiUsage(env, access.user.id, { feature: 'admin_test', mode: 'model_eval', provider: 'gemini', result: summary.errorRate === 0 ? 'success' : 'error', durationMs: Date.now() - usageStartedAt });
  return json({
    ok: true,
    saved: false,
    report: {
      id: runId,
      runAt: new Date().toISOString(),
      modelId: model.id,
      modelName: model.name,
      suite,
      questionsTotal: questions.length,
      summary,
      ftsGate,
      gate,
      note: 'این گزارش در پایگاه داده ذخیره نشده است؛ برای ثبت در سوابق، فایل JSON را دانلود و در site/data/model-eval-reports/ ثبت کنید.',
    },
  });
}
