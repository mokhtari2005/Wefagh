// پاسخ‌های تعاملی — منشور بخش ۷: انتخاب بلافاصله به‌صورت حباب کاربر در چت
// می‌نشیند، با شناسهٔ پرسش به سرور ذخیره می‌شود و پس از بازکردن دوباره Thread
// دقیقاً بازیابی می‌شود.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseFollowupAnswers, questionKey } from '../site/js/assistant.js';

const here = dirname(fileURLToPath(import.meta.url));
const assistantSource = readFileSync(join(here, '..', 'site', 'js', 'assistant.js'), 'utf8');
const threadsSource = readFileSync(join(here, '..', 'worker', 'src', 'ai', 'threads.js'), 'utf8');
const stylesSource = readFileSync(join(here, '..', 'site', 'css', 'styles.css'), 'utf8');

test('questionKey: گونه‌های نگارشی یک پرسش کلید یکسان می‌دهند', () => {
  assert.equal(questionKey('قرارداد شما کتبی است؟'), questionKey('قرارداد شما کتبی است'));
  assert.equal(questionKey('می‌خواهید ادامه دهید؟'), questionKey('می خواهید ادامه دهید?'));
  assert.equal(questionKey('نام طرف مقابل چيست؟'), questionKey('نام طرف مقابل چیست؟'));
  assert.notEqual(questionKey('قرارداد کتبی است؟'), questionKey('قرارداد شفاهی است؟'));
  assert.equal(questionKey(''), '');
  assert.equal(questionKey(null), '');
});

test('parseFollowupAnswers: زوج‌های خلاصهٔ «پرسش تکمیلی» خوانده می‌شوند', () => {
  const text = 'پرسش تکمیلی:\nقرارداد کتبی است؟\nپاسخ: بله، کتبی است.\n\nمبلغ قرارداد چقدر است؟\nپاسخ: ده میلیون تومان';
  assert.deepEqual(parseFollowupAnswers(text), [
    { question: 'قرارداد کتبی است؟', answer: 'بله، کتبی است.' },
    { question: 'مبلغ قرارداد چقدر است؟', answer: 'ده میلیون تومان' },
  ]);
  assert.deepEqual(parseFollowupAnswers(''), []);
  assert.deepEqual(parseFollowupAnswers('پرسش تکمیلی:\nبدون پاسخ'), []);
});

test('انتخاب پاسخ همان لحظه حباب می‌شود؛ نه فقط پس از تکمیل همهٔ پرسش‌ها', () => {
  assert.match(assistantSource, /const pushAnswerBubbles = \(index\) => \{/u);
  assert.match(assistantSource, /history\.push\(questionBubble, answerBubble\)/u);
  assert.match(assistantSource, /log\.append\(aiMessageNode\(questionBubble\), userMessageNode\(answerBubble\)\)/u);
  // حباب‌ها مستقیم به log افزوده می‌شوند؛ renderLog استپر را از نو می‌سازد و
  // وضعیت بستهٔ آن را از دست می‌دهد.
  assert.doesNotMatch(assistantSource, /pushAnswerBubbles[\s\S]{0,400}renderLog\(\)/u);
  assert.match(assistantSource, /setAnswer[\s\S]{0,600}pushAnswerBubbles\(current\)/u);
  // پاسخ روی پیام مالک هم نوشته می‌شود تا بازسازی استپر آن را حفظ کند.
  assert.match(assistantSource, /ownerMessage\.resumeAnswers = saved/u);
});

test('حذف زوج حباب با «پرسش قبلی» و «تغییر پاسخ‌ها»؛ بدون دوباره‌نمایی در استپر', () => {
  assert.match(assistantSource, /const removeAnswerBubbles = \(index\) => \{/u);
  assert.match(assistantSource, /node\.dataset\.stepperIndex = String\(m\.stepperIndex\)/u);
  assert.match(assistantSource, /log\.querySelectorAll\(`\[data-stepper-index="\$\{index\}"\]`\)/u);
  // حباب پرسش، آخرین پیام دستیار شمرده نمی‌شود تا استپر مالک پس از renderLog هم بماند.
  assert.match(assistantSource, /item\.role === 'ai' && !item\.stepperQuestion \? index : found/u);
  assert.doesNotMatch(assistantSource, /ai-answered-list/u);
  assert.doesNotMatch(stylesSource, /ai-answered-list/u);
});

test('ارسال: فقط پاسخ‌های همین نشست persist می‌شوند؛ شکست، استپر را با دکمهٔ تلاش دوباره برمی‌گرداند', () => {
  assert.match(assistantSource, /\.filter\(\(pair, index\) => newInSession\[index\]\)/u);
  assert.match(assistantSource, /root\.style\.display = 'none'/u);
  assert.match(assistantSource, /if \(!sent\) \{[\s\S]{0,200}root\.style\.display = '';/u);
  // followupAnswered فقط پس از موفقیت send تنظیم می‌شود؛ در شکست، استپر می‌ماند.
  assert.match(assistantSource, /if \(ownerMessage\) \{ ownerMessage\.followupAnswered = true; ownerMessage\.followupPendingPersist = \[\]; \}/u);
  // پس از شکست و بازسازی استپر، زوج‌های ذخیره‌نشده هنوز «در انتظار ذخیره»اند تا
  // تلاش دوباره آن‌ها را به رشته بفرستد، نه اینکه جا بیفتند.
  assert.match(assistantSource, /followupPendingPersist/u);
  assert.match(assistantSource, /newInSession = items\.map\(\(item\) => pendingPersist\.includes\(questionKey\(item\.question\)\)\)/u);
  assert.match(assistantSource, /text: 'نمی‌دانم'/u);
});

test('پاسخ کاربر با شناسهٔ پرسش ذخیره می‌شود؛ persistTurn فراداده را می‌فرستد', () => {
  assert.match(assistantSource, /metadata: \{ followupQuestion: pair\.question, followupQuestionKey: questionKey\(pair\.question\) \}/u);
  assert.match(assistantSource, /\.\.\.\(m\.metadata \? \{ metadata: m\.metadata \} : \{\}\)/u);
  assert.match(threadsSource, /function cleanUserMetadata\(value\)/u);
  assert.match(threadsSource, /const metadata = role === 'ai' \? cleanMetadata\(parsed\.body\?\.metadata\) : cleanUserMetadata\(parsed\.body\?\.metadata\);/u);
  // فرادادهٔ کاربر فقط شناسهٔ پرسش است؛ هیچ دادهٔ دیگری از کاربر ذخیره نمی‌شود.
  assert.match(threadsSource, /فرادادهٔ پیام کاربر: فقط شناسهٔ پرسش تعاملی/u);
  assert.doesNotMatch(threadsSource, /role === 'ai' \? cleanMetadata\(parsed\.body\?\.metadata\) : \{\};/u);
});

test('loadThread: بازیابی از شناسهٔ پرسش، بعد خلاصهٔ قدیمی، بعد زوج‌های ذخیره‌شده', () => {
  assert.match(assistantSource, /m\.followupQuestionKey/u);
  assert.match(assistantSource, /parseFollowupAnswers\(followupUser\.text\)/u);
  assert.match(assistantSource, /q\.stepperQuestion = true;/u);
  assert.match(assistantSource, /a\.stepperAnswer = true;/u);
  assert.match(assistantSource, /if \(Object\.keys\(saved\)\.length\) target\.resumeAnswers = saved;/u);
});

test('انتخاب نوع سند هم به‌عنوان حباب کاربر در چت می‌نشیند', () => {
  assert.match(assistantSource, /history\.push\(\{ role: 'user', text: label, createdAt: Date\.now\(\), wizardChoice: true \}\)/u);
});
