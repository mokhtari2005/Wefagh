import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASSISTANT_SCHEMA, assistantSystemPrompt } from '../worker/src/ai/prompts.js';

test('ساختار پاسخ مشاوره از پرسش‌های چندگزینه‌ای کنترل‌شده پشتیبانی می‌کند', () => {
  const options = ASSISTANT_SCHEMA.properties.questionOptions;
  assert.equal(options.type, 'ARRAY');
  assert.equal(options.items.type, 'OBJECT');
  assert.ok(options.items.properties.options);
  assert.ok(options.items.properties.allowOther);
  assert.ok(ASSISTANT_SCHEMA.properties.suggestedDocType);
  assert.ok(ASSISTANT_SCHEMA.properties.suggestedDocType.enum.every((value) => value.length > 0));
  assert.ok(ASSISTANT_SCHEMA.properties.knownFields);
});

test('دستور مشاوره گزینه‌های واقعی و امکان توضیح آزاد را پیش‌بینی می‌کند', () => {
  const prompt = assistantSystemPrompt({ mode: 'consult', docType: 'petition' });
  assert.match(prompt, /questionOptions/u);
  assert.match(prompt, /text را رشته خالی بگذار/u);
  assert.match(prompt, /status را ready قرار بده/u);
  assert.match(prompt, /پرسش‌های تکمیلی را در جریان اصلی مشاوره نمایش بده/u);
  assert.match(prompt, /در هر نوبت فقط مهم‌ترین پرسش واقعاً تعیین‌کننده/u);
  assert.match(prompt, /گزینه ساختگی نساز/u);
  assert.match(prompt, /knownFields/u);
  assert.match(prompt, /حدس نزن/u);
  assert.match(prompt, /مناسب‌ترین نوع سند/u);
});
test('پیشنهاد نوع سند در صورت نامشخص بودن حذف می‌شود و مقدار خالی در فهرست مجاز نیست', () => {
  const allowed = ASSISTANT_SCHEMA.properties.suggestedDocType.enum;
  assert.ok(allowed.length > 0);
  assert.ok(allowed.every((value) => typeof value === 'string' && value.trim().length > 0));
  const prompt = assistantSystemPrompt({ mode: 'consult' });
  assert.match(prompt, /فیلد suggestedDocType را در خروجی نیاور/u);
});


test('کاربر می‌تواند از پاسخ به پرسش تکمیلی بگذرد و مشاوره را ادامه دهد', () => {
  const ui = readFileSync(new URL('../site/js/assistant.js', import.meta.url), 'utf8');
  assert.match(ui, /فعلاً از پاسخ به این پرسش می‌گذرم/u);
  assert.match(ui, /فعلاً اطلاعاتی برای پاسخ به این پرسش ندارم/u);
  assert.match(ui, /m\.metadata && typeof m\.metadata === 'object'/u);
  assert.match(ui, /history\.push\(\{ role, text: m\.content, \.\.\.\(role === 'ai' \? metadata : \{\}\)/u);
  // فرادادهٔ پیام کاربر فقط شناسهٔ پرسش تعاملی را دارد تا وضعیت استپر بازیابی شود.
  assert.match(ui, /followupQuestionKey/u);
  assert.match(ui, /latest\.status === 'ready'/u);
  assert.doesNotMatch(ui, /ai-sources-panel/u, 'sources are reviewed in the admin panel, not below the answer');
  assert.doesNotMatch(ui, /مشاهده منبع/u);
  assert.match(ui, /const questionBubble = \{ role: 'ai', text: items\[index\]\.question, followupQuestion: true, stepperQuestion: true/u, 'پرسش و پاسخ تکمیلی به‌صورت حباب در تاریخچه می‌مانند');
  assert.match(ui, /history\.push\(questionBubble, answerBubble\)/u, 'پرسش و پاسخ تکمیلی به‌صورت حباب در تاریخچه می‌مانند');
  assert.match(ui, /send\(\{ displayText, historyText, skipUserEcho: true, persistMessages \}\)/u);
  assert.match(ui, /historyText \|\| displayText \|\| typed/u);
  assert.match(ui, /m\.displayText \|\| m\.text/u);
  assert.match(ui, /data\.status === 'need_info' \? ''/u, 'در وضعیت نیازمند اطلاعات متن مقدماتی نمایش داده نمی‌شود');
  assert.match(ui, /mode === 'consult' \? questionItems\.slice\(0, 1\)/u, 'در مشاوره هر بار فقط یک پرسش مطرح می‌شود');
  assert.match(ui, /m\.status === 'need_info' && activeQuestionItems\.length/u);
  assert.doesNotMatch(ui, /ارسال پاسخ‌ها و ادامهٔ مشاوره/u);
  assert.match(ui, /پیام‌های متنی برای تولید پاسخ به جمینای/u);
  assert.doesNotMatch(ui, /جی‌پی‌تی/u);
  assert.match(ui, /متن درخواست و پیش‌نویس ممکن است/u);
  assert.match(ui, /متن پیوست‌ها با هوش مصنوعی کلودفلر استخراج/u);
});
