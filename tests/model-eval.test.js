import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCitations, scoreQuestionAnswer, aggregateResults, checkFtsGate, evaluateDecisionGate, normalizeDigits } from '../worker/src/ai/model-eval.js';
import { ASSISTANT_QUESTIONS, EKHTEBAR_QUESTIONS, validateQuestionSet } from '../worker/src/ai/model-eval-questions.js';

test('مجموعه پرسش‌ها: ساختار معتبر و بدون داده واقعی', () => {
  assert.equal(ASSISTANT_QUESTIONS.length, 12);
  assert.equal(EKHTEBAR_QUESTIONS.length, 8);
  assert.deepEqual(validateQuestionSet([...ASSISTANT_QUESTIONS, ...EKHTEBAR_QUESTIONS]), []);
  for (const q of [...ASSISTANT_QUESTIONS, ...EKHTEBAR_QUESTIONS]) {
    assert.ok(!/شهرام|مختاری|پروندهٔ شماره|کد ملی/.test(q.question), 'پرسش نباید داده واقعی داشته باشد');
    assert.ok(q.expected.every((e) => e.law && e.article));
  }
  assert.ok(ASSISTANT_QUESTIONS.some((q) => q.kind === 'multi-step'));
  assert.ok(ASSISTANT_QUESTIONS.some((q) => q.kind === 'analysis'));
});

test('استخراج استناد: ارقام فارسی و ماده مکرر', () => {
  const cites = extractCitations('طبق ماده ۳۳۵ قانون آیین دادرسی مدنی و ماده ۱۰۸۲ قانون مدنی، مهلت بیست روز است.');
  assert.equal(cites.length, 2);
  assert.equal(cites[0].article, '335');
  assert.ok(cites[0].law?.includes('آیین دادرسی'));
  assert.equal(cites[1].article, '1082');
  assert.equal(normalizeDigits('۳۳۵'), '335');
});

test('امتیازدهی: پاسخ درست امتیاز کامل می‌گیرد', async () => {
  const q = ASSISTANT_QUESTIONS[0]; // A01: ماده ۳۳۵
  const answer = 'مهلت تجدیدنظرخواهی طبق ماده ۳۳۵ قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی برای اشخاص مقیم ایران بیست روز و برای اشخاص مقیم خارج دو ماه از تاریخ ابلاغ رأی است.';
  const verify = async () => true;
  const r = await scoreQuestionAnswer(q, answer, verify);
  assert.equal(r.recalledExpected, 1);
  assert.equal(r.fabricated.length, 0);
  assert.equal(r.citationRecall, 1);
  assert.equal(r.citationPrecision, 1);
  assert.equal(r.keyPointCoverage, 1);
  // امتیاز کامل نیست: مؤلفه «ارتباط» هم‌پوشانی واژگان پرسش را می‌سنجد و پاسخ درست
  // همهٔ واژگان پرسش (مثل «بدوی» و «مبدأ محاسبه») را عیناً تکرار نمی‌کند.
  assert.ok(r.score >= 90, `score=${r.score}`);
});

test('امتیازدهی: استناد ساختگی (ماده ناموجود در بانک) جریمه می‌شود', async () => {
  const q = ASSISTANT_QUESTIONS[5]; // A06: ماده ۱۰۸۲ قانون مدنی
  const answer = 'طبق ماده ۹۹۹۹ قانون مدنی، مهریه عندالمطالبه است و در ذمه زوج قرار می‌گیرد.';
  const verify = async (law, article) => article === '1082';
  const r = await scoreQuestionAnswer(q, answer, verify);
  assert.equal(r.recalledExpected, 0);
  assert.equal(r.fabricated.length, 1);
  assert.equal(r.fabricated[0].article, '9999');
  assert.ok(r.score < 60);
});

test('امتیازدهی: استناد بدون قانون شناخته‌شده «غیرقابل راستی‌آزمایی» است نه ساختگی', async () => {
  const q = ASSISTANT_QUESTIONS[0];
  const answer = 'مهلت تجدیدنظرخواهی بیست روز است.';
  const verify = async () => { throw new Error('should not be called without a law'); };
  const r = await scoreQuestionAnswer(q, answer, verify);
  assert.equal(r.fabricated.length, 0);
  assert.equal(r.citedCount, 0);
});

test('تجمیع: میانگین، حداکثر زمان و نرخ خطا', () => {
  const agg = aggregateResults('m', 'assistant', [
    { questionId: 'A01', score: 80, ms: 1000 },
    { questionId: 'A02', score: 60, ms: 3000 },
    { questionId: 'A03', score: 0, ms: 500, error: 'AI_QUOTA', stage: 'generation' },
  ]);
  assert.equal(agg.qualityScore, 70);
  assert.equal(agg.avgMs, 2000);
  assert.equal(agg.maxMs, 3000);
  assert.equal(agg.errorRate, 0.33);
  assert.equal(agg.failures.length, 1);
  assert.equal(agg.failures[0].questionId, 'A03');
});

test('دروازه FTS: ماده موردانتظار بازیابی‌نشده، پاس نمی‌شود', async () => {
  const found = [{ lawTitle: 'قانون مدنی', articleNumber: '۱۰۸۲' }];
  const gate = await checkFtsGate({}, ASSISTANT_QUESTIONS.slice(5, 6), async () => found);
  assert.equal(gate.passed, true);
  const gate2 = await checkFtsGate({}, ASSISTANT_QUESTIONS.slice(0, 1), async () => []);
  assert.equal(gate2.passed, false);
  assert.equal(gate2.missing[0].article, '۳۳۵');
});

test('دروازه تصمیم: رایگان بودن یا سرعت به‌تنهایی کافی نیست', () => {
  const base = {
    assistant: { pass: true, detail: '' },
    ekhtebar: { pass: true, detail: '' },
    ftsGate: { pass: true, detail: '' },
    stability: { pass: true, detail: '' },
    cost: { pass: true, detail: '' },
  };
  assert.equal(evaluateDecisionGate(base).passed, true);
  assert.equal(evaluateDecisionGate({ ...base, ftsGate: { pass: false, detail: 'ماده گم شد' } }).passed, false);
  assert.equal(evaluateDecisionGate({ ...base, stability: { pass: false, detail: 'خطا' } }).passed, false);
  assert.ok(evaluateDecisionGate({ ...base, cost: { pass: false, detail: 'پولی' } }).recommendation.includes('پیشنهاد نمی‌شود'));
});
