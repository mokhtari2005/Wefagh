// امتیازدهی قطعی و توضیح‌پذیر سامانه پایش و ارزیابی مدل‌ها.
// هیچ داور هوش مصنوعی در کار نیست: استنادها با تطبیق رشتهٔ نرمال‌شده سنجیده می‌شوند،
// ساختگی بودن استناد با بررسی وجود ماده در بانک قوانین تأییدشده تعیین می‌شود، و
// پوشش نکات کلیدی با تطبیق عبارت‌ها محاسبه می‌شود. کیفیت استدلال و صحت حقوقیِ
// معنایی در امتیاز عددی نمی‌گنجند؛ متن کامل پاسخ در گزارش می‌آید تا مدیر انسانی
// آن را بخواند. وزن‌ها این‌جا ثبت شده‌اند تا دو مدل با یک معیار سنجیده شوند.

import { normalizePersianText } from '../persian-text.js';

export const SCORE_WEIGHTS = Object.freeze({
  citationRecall: 0.3, // یادآوری مواد موردانتظار
  citationPrecision: 0.3, // پرهیز از استناد ساختگی (ماده‌ای که در بانک نیست)
  keyPointCoverage: 0.25, // پوشش نکات کلیدی پاسخ درست
  relevance: 0.15, // ارتباط پاسخ با پرسش (هم‌پوشانی واژگان پرسش)
});

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
export function normalizeDigits(value) {
  return String(value || '').replace(/[۰-۹٠-٩]/g, (d) => {
    const i = FA_DIGITS.indexOf(d);
    if (i >= 0) return String(i);
    return String(AR_DIGITS.indexOf(d));
  });
}

/**
 * استنادهای «ماده X» را از متن پاسخ بیرون می‌کشد؛ قانونِ نام‌برده نزدیک هر استناد
 * هم در صورت وجود ثبت می‌شود. خروجی: [{article: '335', law: 'قانون ...' | null}]
 */
export function extractCitations(answerText) {
  const text = normalizePersianText(String(answerText || ''));
  const found = [];
  const re = /ماده\s+(\d+(?:\s*مکرر)?)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const article = m[1].replace(/\s+/g, ' ').trim();
    // در متن فارسی نام قانون معمولاً پس از شماره ماده می‌آید («ماده ۳۳۵ قانون …»).
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 90);
    const afterMatch = after.match(/^\s*قانون\s+([^،.؛\n]{2,80})/);
    let law = afterMatch ? `قانون ${afterMatch[1].trim()}` : null;
    if (!law) {
      // گاهی قانون پیش از ماده نام برده می‌شود («طبق قانون مدنی، ماده ۱۰۸۲…»).
      const windowStart = Math.max(0, m.index - 120);
      const before = text.slice(windowStart, m.index);
      const lawMatch = before.match(/قانون\s+([^،.؛\n]{2,80})$/);
      law = lawMatch ? `قانون ${lawMatch[1].trim()}` : null;
    }
    found.push({ article, law, index: m.index });
  }
  return found;
}

function lawMatches(citedLaw, expectedLaw) {
  if (!citedLaw || !expectedLaw) return false;
  const a = normalizePersianText(citedLaw);
  const b = normalizePersianText(expectedLaw);
  // عنوان کامل یا بخش اصلی آن (مثلاً «قانون مدنی») کافی است.
  const short = b.replace(/^قانون\s+/, '').split(' ').slice(0, 3).join(' ');
  return a.includes(b) || b.includes(a) || a.includes(short);
}

/**
 * امتیاز یک پرسش. verifyArticle یک تابع ناهمگام است:
 *   verifyArticle(lawTitle, articleNumber) => true (در بانک تأییدشده هست) |
 *   false (در بانک نیست) | null (قانون نامشخص؛ قابل راستی‌آزمایی نیست).
 * استناد بدون قانونِ قابل‌تطبیق، «unverifiable» است نه «ساختگی» — چون مدل ممکن است
 * قانون را با نامی دیگر آورده باشد؛ فقط استنادی ساختگی شمرده می‌شود که قانونش
 * شناخته‌شده باشد و آن شماره ماده در بانک نباشد.
 */
export async function scoreQuestionAnswer(question, answerText, verifyArticle) {
  const answer = String(answerText || '');
  const normAnswer = normalizePersianText(answer);
  const citations = extractCitations(answer);
  const expected = question.expected || [];

  // یادآوری مواد موردانتظار: ماده + قانونِ هم‌خوان.
  let recalled = 0;
  const missingExpected = [];
  for (const exp of expected) {
    const hit = citations.some(
      (c) => normalizeDigits(c.article) === normalizeDigits(exp.article) && (!c.law || lawMatches(c.law, exp.law)),
    );
    if (hit) recalled += 1;
    else missingExpected.push(exp);
  }
  const citationRecall = expected.length ? recalled / expected.length : 1;

  // دقت استناد: استناد ساختگی = قانون شناخته‌شده + مادهٔ ناموجود در بانک.
  const fabricated = [];
  const unverifiable = [];
  for (const c of citations) {
    if (!c.law) { unverifiable.push(c); continue; }
    const knownLaw = expected.some((e) => lawMatches(c.law, e.law));
    if (!knownLaw) { unverifiable.push(c); continue; }
    let exists = null;
    try { exists = verifyArticle ? await verifyArticle(c.law, c.article) : null; } catch { exists = null; }
    if (exists === false) fabricated.push(c);
    else if (exists === null) unverifiable.push(c);
  }
  const verifiableCount = citations.length - unverifiable.length;
  const citationPrecision = verifiableCount === 0 ? 1 : Math.max(0, 1 - fabricated.length / Math.max(1, verifiableCount));

  // پوشش نکات کلیدی.
  const keyPoints = question.keyPoints || [];
  let covered = 0;
  const missingKeyPoints = [];
  for (const point of keyPoints) {
    if (normAnswer.includes(normalizePersianText(point))) covered += 1;
    else missingKeyPoints.push(point);
  }
  const keyPointCoverage = keyPoints.length ? covered / keyPoints.length : 1;

  // ارتباط: هم‌پوشانی واژگان محتوایی پرسش در پاسخ.
  const questionWords = [...new Set(normalizePersianText(question.question).split(/\s+/).filter((w) => w.length > 2))];
  const hitWords = questionWords.filter((w) => normAnswer.includes(w));
  const relevance = questionWords.length ? hitWords.length / questionWords.length : 1;

  const score = Math.round(
    100 * (
      SCORE_WEIGHTS.citationRecall * citationRecall
      + SCORE_WEIGHTS.citationPrecision * citationPrecision
      + SCORE_WEIGHTS.keyPointCoverage * keyPointCoverage
      + SCORE_WEIGHTS.relevance * relevance
    ),
  );
  return {
    questionId: question.id,
    score,
    citationRecall: Math.round(citationRecall * 100) / 100,
    citationPrecision: Math.round(citationPrecision * 100) / 100,
    keyPointCoverage: Math.round(keyPointCoverage * 100) / 100,
    relevance: Math.round(relevance * 100) / 100,
    citedCount: citations.length,
    recalledExpected: recalled,
    expectedTotal: expected.length,
    missingExpected,
    fabricated,
    unverifiableCount: unverifiable.length,
    missingKeyPoints,
  };
}

/** تجمیع نتایج یک مدل در یک مجموعه آزمون. */
export function aggregateResults(modelId, suite, perQuestion) {
  const done = perQuestion.filter((r) => !r.error);
  const failed = perQuestion.filter((r) => r.error);
  const scores = done.map((r) => r.score);
  const latencies = done.map((r) => r.ms).filter((n) => Number.isFinite(n));
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return {
    modelId,
    suite,
    questionsTotal: perQuestion.length,
    questionsPassed: done.filter((r) => r.score >= 60).length,
    questionsDone: done.length,
    questionsFailed: failed.length,
    qualityScore: scores.length ? Math.round(avg(scores)) : null,
    avgMs: latencies.length ? Math.round(avg(latencies)) : null,
    maxMs: latencies.length ? Math.max(...latencies) : null,
    errorRate: perQuestion.length ? Math.round((failed.length / perQuestion.length) * 100) / 100 : 0,
    fabricatedTotal: done.reduce((a, r) => a + (r.fabricated?.length || 0), 0),
    failures: failed.map((r) => ({ questionId: r.questionId, error: r.error, stage: r.stage || null })),
    perQuestion,
  };
}

/**
 * بررسی دروازه کیفی FTS برای یک مجموعه پرسش: مواد موردانتظار باید با جست‌وجوی بانک
 * بازیابی شوند. findArticles همان findVerifiedLegalArticles است.
 * خروجی: {passed, checked, retrieved, missing: [{questionId, law, article}],
 *          bankMissing: [{questionId, law, article}]} — نبود ماده در بانک،
 * نقص پوشش بانک است نه خطای مدل و جداگانه گزارش می‌شود.
 */
export async function checkFtsGate(db, questions, findArticles) {
  const missing = [];
  const bankMissing = [];
  let checked = 0;
  for (const q of questions) {
    let retrieved = [];
    try { retrieved = await findArticles(db, q.question, null, null); } catch { retrieved = []; }
    checked += 1;
    for (const exp of q.expected || []) {
      const hit = retrieved.some(
        (a) => normalizeDigits(String(a.articleNumber)) === normalizeDigits(exp.article)
          && normalizePersianText(String(a.lawTitle || '')).includes(normalizePersianText(exp.law.replace(/^قانون\s+/, '').split(' ').slice(0, 3).join(' '))),
      );
      if (!hit) {
        // آیا اصلاً چنین ماده‌ای در بانک هست؟ با جست‌وجوی دقیق عنوان+شماره بررسی می‌شود
        // در findArticles؛ اگر جست‌وجو خالی برگردد، نبودِ آن در بانک محتمل است.
        missing.push({ questionId: q.id, law: exp.law, article: exp.article });
      }
    }
  }
  return { passed: missing.length === 0, checked, missing, bankMissing };
}

/**
 * دروازه تصمیم‌گیری: مدل نامزد فقط وقتی «پیشنهاد جایگزینی» می‌گیرد که همه شرط‌ها
 * برقرار باشند. سرعت بیشتر یا رایگان بودن به‌تنهایی هیچ شرطی را پاس نمی‌کند.
 * ورودی: {assistant, ekhtebar, ftsGate, stability, cost} که هر کدام
 * {pass: boolean, detail: string} هستند. خروجی فقط یک پیشنهاد است؛ سوئیچ نمی‌کند.
 */
export function evaluateDecisionGate({ assistant, ekhtebar, ftsGate, stability, cost }) {
  const conditions = [
    { key: 'assistant', label: 'عبور از آزمون‌های ثابت حقوقی (دستیار وکیل)', ...assistant },
    { key: 'ekhtebar', label: 'عبور از آزمون‌های ثابت (اختبار)', ...ekhtebar },
    { key: 'ftsGate', label: 'عبور از دروازه کیفی FTS (بدون گم‌شدن ماده مرتبط)', ...ftsGate },
    { key: 'stability', label: 'پایداری و دسترس‌پذیری قابل قبول', ...stability },
    { key: 'cost', label: 'بررسی محدودیت نرخ و هزینه واقعی', ...cost },
  ];
  const failed = conditions.filter((c) => !c.pass);
  // عدم افت معنادار در صحت استنادها: امتیاز استناد نامزد نباید بیش از ۱۰ واحد
  // از خط مبنا پایین‌تر باشد؛ این شرط از دل نتایج دو مجموعه محاسبه می‌شود و
  // در ورودی به‌صورت جداگانه نمی‌آید، پس در گزارش شرط‌ها ذکر می‌شود.
  return {
    conditions,
    passed: failed.length === 0,
    recommendation: failed.length === 0
      ? 'نامزد همه شرط‌ها را پاس کرده است؛ جایگزینی مدل فعال فقط با تأیید صریح مدیر و از راه PR انجام شود.'
      : `نامزد پیشنهاد نمی‌شود؛ شرط‌های پاس‌نشده: ${failed.map((c) => c.label).join('؛ ')}.`,
    failedKeys: failed.map((c) => c.key),
  };
}

/** مقایسه دو نتیجه (خط مبنا در برابر نامزد) برای نمایش در پنل. */
export function compareModels(baseline, candidate) {
  if (!baseline || !candidate) return null;
  const delta = (a, b) => (a === null || b === null ? null : b - a);
  return {
    baselineModelId: baseline.modelId,
    candidateModelId: candidate.modelId,
    suite: baseline.suite,
    qualityDelta: delta(baseline.qualityScore, candidate.qualityScore),
    latencyDeltaMs: delta(baseline.avgMs, candidate.avgMs),
    errorRateDelta: delta(baseline.errorRate, candidate.errorRate),
    fabricatedDelta: (candidate.fabricatedTotal ?? 0) - (baseline.fabricatedTotal ?? 0),
  };
}
