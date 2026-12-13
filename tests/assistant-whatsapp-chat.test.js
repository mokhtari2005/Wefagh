import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWizardEngine, getDocumentFields } from '../site/js/assistant-workflow.js';
import { describeAttachment, parseFollowupAnswers } from '../site/js/assistant.js';
import { postFormWithProgress, uploadPercent } from '../site/js/api.js';

const assistantSource = readFileSync(new URL('../site/js/assistant.js', import.meta.url), 'utf8');
const workflowSource = readFileSync(new URL('../site/js/assistant-workflow.js', import.meta.url), 'utf8');
const apiSource = readFileSync(new URL('../site/js/api.js', import.meta.url), 'utf8');
const stylesSource = readFileSync(new URL('../site/css/styles.css', import.meta.url), 'utf8');

// ---------- مورد ۱۶: موتور ویزارد (بدون DOM) ----------
test('موتور ویزارد فیلدهای روشن‌شده در مشاوره را حذف می‌کند', () => {
  const engine = createWizardEngine({ docType: 'petition', initialValues: { partyOneName: 'علی رضایی' } });
  assert.ok(!engine.steps.some((field) => field.key === 'partyOneName'));
  assert.equal(engine.total, getDocumentFields('petition').length - 1);
  assert.equal(engine.current().key, 'partyOneAddress');
});

test('موتور ویزارد با پاسخ مرحله‌به‌مرحله پیش می‌رود و فیلد الزامی خالی را رد می‌کند', () => {
  const engine = createWizardEngine({ docType: 'contract', initialValues: {} });
  assert.equal(engine.current().key, 'partyOneName');
  assert.deepEqual(engine.answer(''), { ok: false, error: 'REQUIRED' });
  assert.equal(engine.index, 0);
  const first = engine.answer('شرکت الف');
  assert.equal(first.ok, true);
  assert.equal(first.done, false);
  assert.equal(engine.index, 1);
  assert.equal(engine.values.partyOneName, 'شرکت الف');
});

test('موتور ویزارد رد کردن فیلد اختیاری، بازگشت و بازبینی را پشتیبانی می‌کند', () => {
  const engine = createWizardEngine({ docType: 'petition', initialValues: {} });
  engine.answer('علی رضایی');
  const skipped = engine.answer('');
  assert.equal(skipped.ok, true);
  assert.equal(engine.values.partyOneAddress, '');
  // بازگشت مقدار ورودی مرحلهٔ جاری (نام خوانده) را ذخیره می‌کند و به مرحلهٔ قبل برمی‌گردد.
  const back = engine.back('شرکت ب');
  assert.equal(back.key, 'partyOneAddress');
  assert.equal(engine.values.partyTwoName, 'شرکت ب');
  assert.equal(engine.missingRequired(), null);
  engine.answer('نشانی الف');
  assert.ok(engine.review().some((item) => item.key === 'partyOneName' && item.value === 'علی رضایی'));
  assert.equal(engine.buildValues().partyOneName, 'علی رضایی');
});

test('موتور ویزارد نخستین فیلد الزامی خالی را برای «ساخت سند» پیدا می‌کند و از اول شروع می‌کند', () => {
  const engine = createWizardEngine({ docType: 'notice', initialValues: {} });
  engine.answer('علی رضایی');
  assert.equal(engine.missingRequired().key, 'partyTwoName');
  engine.answer(''); // نشانی اختیاری رد می‌شود
  engine.answer('شرکت ب');
  assert.equal(engine.missingRequired(), null);
  engine.restartFromStart();
  assert.equal(engine.index, 0);
  assert.equal(engine.total, engine.fields.length);
});

// ---------- مورد ۱۲: توصیف پیوست برای کارت فایل ----------
test('describeAttachment نوع، برچسب و حجم فایل را برای کارت حباب کاربر برمی‌گرداند', () => {
  assert.deepEqual(describeAttachment({ name: 'رأی.pdf', size: 2048 }), { name: 'رأی.pdf', size: 2048, label: 'PDF', kind: 'pdf', ext: 'pdf' });
  assert.equal(describeAttachment({ name: 'مدرک.PNG', size: 100 }).kind, 'image');
  assert.equal(describeAttachment({ name: 'قرارداد.docx', size: 100 }).kind, 'word');
  assert.equal(describeAttachment({ name: 'متن.txt', size: 100 }).label, 'متن');
  assert.equal(describeAttachment({ name: 'x.xyz', size: 100 }).kind, 'file');
});

// ---------- مورد ۱۳: درصد پیشرفت آپلود ----------
test('uploadPercent درصد را در بازه ۰ تا ۱۰۰ برمی‌گرداند', () => {
  assert.equal(uploadPercent(0, 100), 0);
  assert.equal(uploadPercent(50, 100), 50);
  assert.equal(uploadPercent(1, 3), 33);
  assert.equal(uploadPercent(200, 100), 100);
  assert.equal(uploadPercent(10, 0), 0);
  assert.equal(uploadPercent(-5, 100), 0);
});

test('postFormWithProgress تابع ارسال با پیشرفت آپلود است', () => {
  assert.equal(typeof postFormWithProgress, 'function');
  assert.match(apiSource, /xhr\.upload\.addEventListener\('progress'/u);
  assert.match(apiSource, /uploadPercent\(event\.loaded, event\.total\)/u);
  assert.match(apiSource, /export function uploadPercent\(loaded, total\)/u);
});

// ---------- مورد ۱۵: استخراج پاسخ‌های قبلی از رشته ----------
test('parseFollowupAnswers زوج‌های پرسش/پاسخ را از خلاصهٔ «پرسش تکمیلی» می‌خواند', () => {
  const text = 'پرسش تکمیلی:\nموضوع دعوا چیست؟\nپاسخ: مطالبه وجه\n\nطرف مقابل کیست؟\nپاسخ: شرکت ب';
  assert.deepEqual(parseFollowupAnswers(text), [
    { question: 'موضوع دعوا چیست؟', answer: 'مطالبه وجه' },
    { question: 'طرف مقابل کیست؟', answer: 'شرکت ب' },
  ]);
  assert.deepEqual(parseFollowupAnswers(''), []);
});

// ---------- رفتارهای تازه در assistant.js (منبع) ----------
test('ویزارد سند و انتخاب نوع سند داخل جریان چت رندر می‌شوند، نه در پنل زیر چت', () => {
  assert.match(assistantSource, /createWizardEngine\(\{ docType: wizardDocType, initialValues: draftKnownFields \}\)/u);
  assert.match(assistantSource, /history\.push\(\{\s*role: 'ai',\s*createdAt: Date\.now\(\),\s*text: `مرحله /u);
  assert.match(assistantSource, /wizardStepNode\(m\)/u);
  assert.match(assistantSource, /wizardReviewNode\(m\)/u);
  assert.match(assistantSource, /docChoiceNode\(m\)/u);
  assert.match(assistantSource, /text: 'نظر مشورتی پذیرفته شد\. یکی از اسناد پیشنهادی را انتخاب کنید/u);
  assert.doesNotMatch(assistantSource, /partyPanel\.replaceChildren\(createDocumentWizard/u);
  assert.doesNotMatch(assistantSource, /showDraftResult\(reply, docSelect\.value\)/u);
  assert.match(assistantSource, /if \(!acceptedConclusion\) \{ status\.textContent = 'تنظیم سند فقط پس از تأیید نتیجه مشاوره امکان‌پذیر است\.';/u);
  assert.match(workflowSource, /export function createWizardEngine/u);
});

test('پاسخ پرسش تکمیلی همان لحظهٔ انتخاب به‌صورت دو حباب در چت می‌نشیند و با شناسهٔ پرسش در رشته ذخیره می‌شود', () => {
  // منشور، بخش ۷: انتخاب بلافاصله حباب کاربر می‌شود، نه فقط پس از تکمیل همهٔ پرسش‌ها.
  assert.match(assistantSource, /history\.push\(questionBubble, answerBubble\)/u);
  assert.match(assistantSource, /stepperQuestion: true, stepperIndex: index/u);
  assert.match(assistantSource, /stepperAnswer: true, stepperIndex: index/u);
  assert.match(assistantSource, /metadata: \{ followupQuestion: pair\.question, followupQuestionKey: questionKey\(pair\.question\) \}/u);
  assert.match(assistantSource, /skipUserEcho: true, persistMessages \}\)/u);
  assert.match(assistantSource, /ownerMessage\.followupAnswered = true/u);
  assert.match(assistantSource, /!m\.followupAnswered\) children\.push\(questionStepper/u);
  assert.doesNotMatch(assistantSource, /پاسخ‌ها ثبت شد؛ در حال بررسی نهایی موضوع حقوقی/u);
  assert.doesNotMatch(assistantSource, /ai-answered-list/u);
  assert.match(assistantSource, /persistTurn\(persistUserText, reply, aiMetadata, \{ messages: persistMessages, skipUser: skipUserEcho \}\)/u);
});

test('stepper بازیابی‌شده با پاسخ‌های قبلی از سر گرفته می‌شود', () => {
  assert.match(assistantSource, /target\.resumeAnswers = saved/u);
  assert.match(assistantSource, /parseFollowupAnswers\(followupUser\.text\)/u);
  assert.match(assistantSource, /followupQuestionKey/u);
  assert.match(assistantSource, /questionStepper\(activeQuestionItems, m\.resumeAnswers \|\| \{\}, m\)/u);
  assert.match(assistantSource, /answers\.findIndex\(\(value\) => value === null\)/u);
  assert.match(assistantSource, /ارسال پاسخ‌های ثبت‌شده/u);
  // دکمهٔ «نمی‌دانم» صریح (منشور، بخش ۷) و پنهان‌شدن استپر در حین ارسال؛
  // اگر ارسال شکست خورد، استپر با همان دکمهٔ ارسال دوباره نمایش داده می‌شود.
  assert.match(assistantSource, /text: 'نمی‌دانم'/u);
  assert.match(assistantSource, /root\.style\.display = 'none'/u);
  assert.doesNotMatch(assistantSource, /پاسخ شما: /u);
});

test('پیام کاربر دارای پیوست به‌جای برچسب متنی، کارت فایل در همان حباب دارد', () => {
  assert.match(assistantSource, /const userText = historyText \|\| displayText \|\| typed;/u);
  assert.match(assistantSource, /attachments: userAttachments/u);
  assert.match(assistantSource, /attachmentCardNode\(m\.attachments\)/u);
  assert.match(assistantSource, /ai-file-thumb/u);
  assert.match(assistantSource, /URL\.createObjectURL\(a\.file\)/u);
  assert.match(assistantSource, /محتوای فایل ذخیره نمی‌شود؛ دانلود فقط در همین نشست/u);
  assert.match(assistantSource, /URL\.revokeObjectURL\(att\.url\)/u);
});

test('هنگام آپلود فایل، پیشرفت با postFormWithProgress نمایش داده می‌شود', () => {
  assert.match(assistantSource, /postFormWithProgress\('\/api\/ai\/assistant', form, \{ timeoutMs: 65000, onProgress: showUploadProgress \}\)/u);
  assert.match(assistantSource, /showUploadProgress\(\{ percent: 0 \}\)/u);
  assert.match(assistantSource, /hideUploadProgress\(\)/u);
  assert.match(assistantSource, /uploadProgress,/u);
});

test('CSS ویزارد چتی، کارت فایل و نوار پیشرفت آپلود وجود دارد', () => {
  assert.match(stylesSource, /\.ai-wizard-chat \{/u);
  assert.match(stylesSource, /\.ai-file-card \{/u);
  assert.match(stylesSource, /\.ai-file-thumb \{/u);
  assert.match(stylesSource, /\.ai-upload-progress \{/u);
  assert.match(stylesSource, /\.ai-upload-fill \{/u);
});
