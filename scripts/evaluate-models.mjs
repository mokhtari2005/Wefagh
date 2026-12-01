// اجرای ارزیابی مدل‌ها از خط فرمان (سامانه پایش و ارزیابی مدل‌های هوش مصنوعی).
//
//   node scripts/evaluate-models.mjs --suite assistant --model gemini-4-hydrogen --mock [--limit 3]
//   node scripts/evaluate-models.mjs --suite ekhtebar --model gemini-3.5-flash-lite --live [--limit 3]
//
// --mock: منطق امتیازدهی با ارائه‌دهندهٔ ساختگی (بدون کلید، بدون تماس شبکه). گزارش
//   فقط با --write-mock و با نام mock-*.json نوشته می‌شود تا با گزارش زنده اشتباه نشود.
// --live: نیازمند GEMINI_API_KEY در متغیر محیطی است؛ بدون کلید، صریح می‌گوید انجام
//   نشد (کد خروج ۲) و هیچ گزارشی نمی‌نویسد. در حالت زنده، بررسی ساختگی بودن استناد
//   و دروازه FTS انجام نمی‌شود (بانک در دسترس نیست) و این محدودیت در گزارش ثبت می‌شود؛
//   آن دو بررسی در اجرای دستی از پنل مدیر انجام می‌شوند.
// گزارش زنده در site/data/model-eval-reports/<run-id>.json نوشته و index.json به‌روز می‌شود.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateText } from '../worker/src/ai/gemini.js';
import { assistantSystemPrompt } from '../worker/src/ai/prompts.js';
import { getModel, listModels } from '../worker/src/ai/model-registry.js';
import { getQuestions } from '../worker/src/ai/model-eval-questions.js';
import { scoreQuestionAnswer, aggregateResults, evaluateDecisionGate } from '../worker/src/ai/model-eval.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const reportsDir = join(root, 'site', 'data', 'model-eval-reports');

function parseArgs(argv) {
  const out = { suite: 'assistant', model: 'gemini-3.5-flash-lite', limit: 3, mode: null, writeMock: false };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--mock') out.mode = 'mock';
    else if (a === '--live') out.mode = 'live';
    else if (a === '--write-mock') out.writeMock = true;
    else if (a === '--suite') out.suite = argv[++i];
    else if (a === '--model') out.model = argv[++i];
    else if (a === '--limit') out.limit = Number(argv[++i]);
  }
  return out;
}

/** پاسخ ساختگیِ درست: مواد موردانتظار + نکات کلیدی را در متن می‌آورد. */
function mockAnswer(question) {
  const cites = (question.expected || []).map((e) => `ماده ${e.article} ${e.law}`).join('؛ ');
  const points = (question.keyPoints || []).join('، ');
  return `پاسخ آزمایشی (موک) به پرسش «${question.question}» — مستندات: ${cites}. نکات: ${points}.`;
}

function updateIndex(runSummary) {
  mkdirSync(reportsDir, { recursive: true });
  const indexPath = join(reportsDir, 'index.json');
  let index = { version: 1, updatedAt: new Date().toISOString(), runs: [] };
  if (existsSync(indexPath)) {
    try { index = JSON.parse(readFileSync(indexPath, 'utf8')); } catch { index = { version: 1, updatedAt: new Date().toISOString(), runs: [] }; }
  }
  index.runs = [runSummary, ...(index.runs || []).filter((r) => r.id !== runSummary.id)].slice(0, 50);
  index.updatedAt = new Date().toISOString();
  writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
}

async function main() {
  const args = parseArgs(process.argv);
  if (!['assistant', 'ekhtebar', 'all'].includes(args.suite)) {
    console.error('suite باید assistant یا ekhtebar یا all باشد.');
    process.exit(2);
  }
  if (!args.mode) {
    console.error('حالت را مشخص کنید: --mock یا --live');
    process.exit(2);
  }
  const model = getModel(args.model);
  if (!model) {
    console.error(`مدل ${args.model} در رجیستری نیست. مدل‌های موجود: ${listModels().map((m) => m.id).join('، ')}`);
    process.exit(2);
  }
  const env = { GEMINI_API_KEY: process.env.GEMINI_API_KEY || '', GEMINI_TEXT_MODEL: model.apiModelId };
  if (args.mode === 'live' && !(typeof env.GEMINI_API_KEY === 'string' && env.GEMINI_API_KEY.trim().length >= 10)) {
    console.error('ارزیابی زنده انجام نشد — نیازمند GEMINI_API_KEY واقعی در متغیر محیطی است. هیچ گزارشی نوشته نشد.');
    process.exit(2);
  }
  const questions = getQuestions(args.suite).slice(0, Math.min(Math.max(args.limit || 3, 1), 20));
  const runId = `${args.mode}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${args.suite}-${model.id}`;
  const perQuestion = [];
  for (const q of questions) {
    const started = Date.now();
    try {
      let text;
      if (args.mode === 'mock') {
        text = mockAnswer(q);
      } else {
        const system = args.suite === 'ekhtebar'
          ? 'تو مدرس و تحلیل‌گر حقوقی باتجربه در حقوق ایران هستی و برای کارآموز وکالت پاسخ آموزشی تشریحی می‌نویسی. شماره ماده یا رأی را حدس نزن و جعل نکن.'
          : assistantSystemPrompt({ mode: 'consult', docType: null, hasAttachments: false, legalContext: '' });
        const res = await generateText(env, {
          model: model.apiModelId, system,
          contents: [{ role: 'user', parts: [{ text: q.question }] }],
          maxOutputTokens: 3000, timeoutMs: 45_000, allowModelFallback: false,
        });
        text = res.text;
      }
      // در اسکریپت خط فرمان بانک در دسترس نیست؛ verifyArticle همیشه null برمی‌گرداند
      // (غیرقابل راستی‌آزمایی، نه ساختگی) و این محدودیت در گزارش ثبت می‌شود.
      const scored = await scoreQuestionAnswer(q, text, async () => null);
      perQuestion.push({ ...scored, ms: Date.now() - started, answerPreview: String(text).slice(0, 2000) });
    } catch (err) {
      perQuestion.push({ questionId: q.id, score: 0, error: err?.code || err?.name || 'EVAL_FAILED', stage: 'generation', ms: Date.now() - started });
    }
  }
  const summary = aggregateResults(model.id, args.suite, perQuestion);
  const report = {
    id: runId,
    runAt: new Date().toISOString(),
    mode: args.mode,
    live: args.mode === 'live',
    modelId: model.id,
    modelName: model.name,
    suite: args.suite,
    questionsTotal: questions.length,
    summary,
    ftsGate: { passed: null, note: 'در اسکریپت خط فرمان بانک در دسترس نیست؛ دروازه FTS فقط در اجرای دستی از پنل مدیر بررسی می‌شود.' },
    fabricationNote: 'بررسی ساختگی بودن استناد در این اجرا انجام نشد (بانک در دسترس نیست)؛ استنادهای بدون قانون شناخته‌شده «غیرقابل راستی‌آزمایی» ثبت شده‌اند، نه ساختگی.',
    gate: evaluateDecisionGate({
      assistant: { pass: false, detail: 'ارزیابی کامل (با بانک) در این اجرا انجام نشد.' },
      ekhtebar: { pass: false, detail: 'ارزیابی کامل (با بانک) در این اجرا انجام نشد.' },
      ftsGate: { pass: false, detail: 'دروازه FTS در این اجرا بررسی نشد.' },
      stability: { pass: summary.errorRate === 0, detail: summary.errorRate === 0 ? 'بدون خطا در این اجرا.' : `نرخ خطا: ${summary.errorRate}` },
      cost: { pass: model.freeTier.status === 'free', detail: `وضعیت سقف رایگان: ${model.freeTier.statusLabel} (منبع: ${model.freeTier.source}، بررسی ${model.freeTier.checkedAt}).` },
    }),
  };
  if (args.mode === 'live' || args.writeMock) {
    mkdirSync(reportsDir, { recursive: true });
    const fileName = `${runId}.json`;
    writeFileSync(join(reportsDir, fileName), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    updateIndex({ id: runId, runAt: report.runAt, mode: report.mode, live: report.live, modelId: model.id, modelName: model.name, suite: args.suite, qualityScore: summary.qualityScore, questionsTotal: summary.questionsTotal, errorRate: summary.errorRate, file: fileName });
    console.log(`گزارش نوشته شد: site/data/model-eval-reports/${fileName}`);
  } else {
    console.log(JSON.stringify({ id: runId, mode: 'mock', live: false, qualityScore: summary.qualityScore, note: 'گزارش موک نوشته نشد؛ برای نوشتن --write-mock بدهید.' }, null, 2));
  }
  console.log(`مدل: ${model.id} · مجموعه: ${args.suite} · امتیاز کیفی: ${summary.qualityScore} · خطا: ${summary.questionsFailed} از ${summary.questionsTotal}`);
}

main().catch((err) => { console.error(err?.stack || err); process.exit(1); });
