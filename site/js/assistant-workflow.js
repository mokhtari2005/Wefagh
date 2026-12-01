// گردش کار مرحله‌ای تکمیل اطلاعات و خروجی سند حقوقی
import { downloadDocx } from './docx-export.js';
import { formatShamsi } from './shamsi.js';
const COURT_DOCS = new Set([
  'petition','defense','appeal','cassation','enforcement','criminal_complaint','reply',
  'retrial','third_party','opposition','counterclaim','execution_objection','jurisdiction',
  'evidence_request','judicial_request'
]);

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function getDocumentFields(docType) {
  const contract = docType === 'contract';
  const criminal = docType === 'criminal_complaint';
  const first = contract ? 'طرف اول' : criminal ? 'شاکی' : docType === 'appeal' ? 'تجدیدنظرخواه' : docType === 'retrial' ? 'درخواست‌کننده اعاده دادرسی' : docType === 'third_party' ? 'معترض ثالث' : 'شخص اول';
  const second = contract ? 'طرف دوم' : criminal ? 'مشتکی‌عنه' : docType === 'appeal' ? 'تجدیدنظرخوانده' : docType === 'retrial' ? 'طرف مقابل' : docType === 'third_party' ? 'طرف یا طرفین دعوای اصلی' : 'شخص دوم';
  const fields = [
    { key: 'partyOneName', label: `نام و نام خانوادگی ${first}`, required: true, kind: 'text' },
    { key: 'partyOneAddress', label: `نشانی ${first}`, required: false, kind: 'textarea' },
    { key: 'partyTwoName', label: `نام و نام خانوادگی ${second}`, required: true, kind: 'text' },
    { key: 'partyTwoAddress', label: `نشانی ${second}`, required: false, kind: 'textarea' },
  ];
  if (contract) {
    fields.push(
      { key: 'contractSubject', label: 'موضوع قرارداد، اگر در مشاوره روشن نشده است', required: false, kind: 'textarea' },
      { key: 'contractAmount', label: 'مبلغ و شیوه پرداخت، در صورت توافق', required: false, kind: 'text' },
      { key: 'contractDuration', label: 'مدت یا زمان اجرای قرارداد، در صورت توافق', required: false, kind: 'text' },
    );
  } else if (criminal) {
    fields.push(
      { key: 'incidentDate', label: 'تاریخ وقوع موضوع شکایت، در صورت اطلاع', required: false, kind: 'text' },
      { key: 'incidentPlace', label: 'محل وقوع موضوع شکایت، در صورت اطلاع', required: false, kind: 'text' },
      { key: 'evidenceSummary', label: 'دلایل و مدارک موجود، اگر در مشاوره بیان نشده است', required: false, kind: 'textarea' },
    );
  } else if (['appeal', 'cassation', 'retrial', 'opposition'].includes(docType)) {
    fields.push(
      { key: 'issuingCourt', label: 'مرجع صادرکننده رأی', required: false, kind: 'text' },
      { key: 'judgmentNumber', label: 'شماره دادنامه', required: false, kind: 'text' },
      { key: 'judgmentDate', label: 'تاریخ دادنامه', required: false, kind: 'text' },
      { key: 'notificationDate', label: 'تاریخ ابلاغ رأی، در صورت اطلاع', required: false, kind: 'text' },
    );
  } else if (docType === 'third_party') {
    fields.push(
      { key: 'executionCaseNumber', label: 'شماره پرونده اجرایی یا کلاسه اجرا', required: false, kind: 'text' },
      { key: 'enforcementStage', label: 'مرحله عملیات اجرایی و اقدام مورد اعتراض', required: false, kind: 'textarea' },
    );
  } else if (docType === 'execution_objection') {
    fields.push(
      { key: 'enforcementCaseNumber', label: 'شماره پرونده اجرایی', required: false, kind: 'text' },
      { key: 'disputedAction', label: 'اقدام اجرایی مورد اعتراض', required: false, kind: 'textarea' },
    );
  } else if (docType === 'notice') {
    fields.push(
      { key: 'noticeSubject', label: 'موضوع و خواسته اظهارنامه', required: false, kind: 'textarea' },
      { key: 'responseDeadline', label: 'مهلت مورد مطالبه، در صورت وجود مبنای توافقی یا قانونی', required: false, kind: 'text' },
    );
  }
  if (COURT_DOCS.has(docType)) {
    fields.push(
      { key: 'court', label: 'شعبه یا مرجع رسیدگی فعلی، در صورت اطلاع', required: false, kind: 'text' },
      { key: 'caseNumber', label: 'شماره پرونده یا بایگانی، در صورت وجود', required: false, kind: 'text' },
      { key: 'caseStage', label: 'مرحله فعلی رسیدگی، اگر در مشاوره روشن نشده است', required: false, kind: 'textarea' },
    );
  }
  fields.push({ key: 'additionalDetails', label: 'اطلاعات تکمیلی ضروری که در مشاوره گفته نشده است', required: false, kind: 'textarea' });
  return fields;
}

/**
 * Each step asks for one field. Optional fields can be skipped. Previously discussed
 * case facts are deliberately not requested again; only identity/filing metadata is collected.
 */
export function createDocumentWizard({ docType, initialValues = {}, onComplete, onCancel }) {
  const fields = getDocumentFields(docType);
  const values = { ...initialValues };
  const steps = fields.filter((field) => !String(values[field.key] || '').trim());
  let index = 0;
  const root = node('section', 'ai-document-wizard ai-party-panel');
  const heading = node('h3', '', 'تکمیل مرحله‌ای اطلاعات سند');
  const intro = node('p', 'muted', 'هر بار فقط یک مورد نمایش داده می‌شود. اطلاعات ماهوی پرونده از گفت‌وگوی مشاوره استخراج می‌شود؛ مواردی را که قبلاً گفته‌اید دوباره وارد نکنید. فیلدهای غیرضروری قابل رد کردن هستند.');
  const progress = node('p', 'muted ai-wizard-progress');
  const label = node('label', 'ai-party-field');
  const controlWrap = node('div', 'ai-wizard-control');
  const actions = node('div', 'ai-wizard-actions');
  const back = node('button', 'btn secondary', 'مرحله قبل');
  back.type = 'button';
  const next = node('button', 'btn', 'مرحله بعد');
  next.type = 'button';
  const cancel = node('button', 'btn secondary', 'بازگشت به گفت‌وگو');
  cancel.type = 'button';
  const build = node('button', 'btn', 'ساخت سند با اطلاعات فعلی');
  build.type = 'button';
  build.addEventListener('click', () => {
    // مقدار جاری پیش از ساخت یا اعتبارسنجی ذخیره می‌شود تا کلیک مستقیم داده‌ای را از بین نبرد.
    const activeField = steps[index];
    const activeInput = controlWrap.querySelector('input,textarea');
    if (activeField && activeInput) values[activeField.key] = activeInput.value.trim();
    // اگر فیلد الزامی خالی است، همان مرحله نمایش داده می‌شود؛ در غیر این صورت سند با اطلاعات فعلی ساخته می‌شود.
    const missing = fields.find((field) => field.required && !String(values[field.key] || '').trim());
    if (missing) {
      const at = steps.indexOf(missing);
      if (at >= 0) { index = at; render(); }
      label.textContent = missing.label + ' ـ الزامی';
      return;
    }
    onComplete({ ...values });
  });
  actions.append(back, next, build, cancel);
  root.append(heading, intro, progress, label, controlWrap, actions);

  function render() {
    actions.replaceChildren(back, next, build, cancel);
    back.hidden = false;
    next.hidden = false;
    const field = steps[index];
    progress.textContent = `مرحله ${(index + 1).toLocaleString('fa-IR')} از ${steps.length.toLocaleString('fa-IR')}`;
    label.textContent = field.label + (field.required ? ' ـ الزامی' : ' ـ اختیاری');
    controlWrap.replaceChildren();
    const input = node(field.kind === 'textarea' ? 'textarea' : 'input', 'ai-party-input');
    if (field.kind === 'textarea') input.rows = 3;
    else input.type = 'text';
    input.maxLength = field.key.toLowerCase().includes('address') ? 1000 : 1200;
    input.value = values[field.key] || '';
    input.placeholder = field.required ? 'این مورد را وارد کنید' : 'در صورت نیاز وارد کنید؛ در غیر این صورت رد کنید';
    input.setAttribute('aria-label', field.label);
    controlWrap.append(input);
    back.disabled = index === 0;
    next.textContent = index === steps.length - 1 ? 'بازبینی اطلاعات' : 'مرحله بعد';
    input.focus();
    next.onclick = () => {
      const value = input.value.trim();
      input.setCustomValidity('');
      if (field.required && !value) {
        input.setCustomValidity('تکمیل این مورد ضروری است.');
        input.reportValidity();
        input.focus();
        return;
      }
      values[field.key] = value;
      if (index < steps.length - 1) {
        index += 1;
        render();
        return;
      }
      renderReview();
    };
  }

  function renderReview() {
    const review = node('div', 'ai-document-review');
    review.append(node('h4', '', 'بازبینی اطلاعات پیش از تنظیم سند'));
    const list = node('dl', 'ai-document-review-list');
    for (const field of fields) {
      const value = values[field.key] || 'وارد نشده است';
      list.append(node('dt', '', field.label), node('dd', '', value));
    }
    review.append(list);
    const confirm = node('button', 'btn', 'تأیید اطلاعات و تنظیم پیش‌نویس');
    confirm.type = 'button';
    confirm.addEventListener('click', () => onComplete({ ...values }));
    const edit = node('button', 'btn secondary', 'اصلاح اطلاعات');
    edit.type = 'button';
    edit.addEventListener('click', () => { index = 0; steps.splice(0, steps.length, ...fields); render(); });
    controlWrap.replaceChildren(review);
    label.textContent = '';
    progress.textContent = 'اطلاعات واردشده را بررسی کنید.';
    actions.replaceChildren(edit, confirm, cancel);
    back.hidden = true;
    next.hidden = true;
  }

  back.addEventListener('click', () => {
    if (index > 0) {
      const activeField = steps[index];
      const activeInput = controlWrap.querySelector('input,textarea');
      if (activeField && activeInput) values[activeField.key] = activeInput.value.trim();
      index -= 1;
      render();
    }
  });
  cancel.addEventListener('click', onCancel);
  if (steps.length) render();
  else renderReview();
  return root;
}

/**
 * موتور بدون DOM برای ویزارد مرحله‌ای سند؛ نسخهٔ چتی ویزارد در assistant.js روی
 * همین موتور سوار است تا منطق مرحله‌ها (حذف فیلدهای روشن‌شده در مشاوره، الزامی/
 * اختیاری، بازبینی) در هر دو نمایش یکی بماند. داده‌ها فقط در همان نشست می‌مانند.
 */
export function createWizardEngine({ docType, initialValues = {} }) {
  const fields = getDocumentFields(docType);
  const values = { ...initialValues };
  let steps = fields.filter((field) => !String(values[field.key] || '').trim());
  let index = 0;
  const current = () => steps[index] || null;
  const missingRequired = () => fields.find((field) => field.required && !String(values[field.key] || '').trim()) || null;
  return {
    fields,
    values,
    get steps() { return steps; },
    get index() { return index; },
    get total() { return steps.length; },
    current,
    missingRequired,
    answer(value) {
      const field = current();
      if (!field) return { ok: false, error: 'NO_STEP' };
      const trimmed = String(value ?? '').trim();
      if (field.required && !trimmed) return { ok: false, error: 'REQUIRED' };
      values[field.key] = trimmed;
      if (index >= steps.length - 1) return { ok: true, done: true };
      index += 1;
      return { ok: true, done: false, field: current() };
    },
    back(value) {
      const field = current();
      if (field) values[field.key] = String(value ?? '').trim();
      if (index > 0) index -= 1;
      return current();
    },
    jumpTo(key) {
      const at = steps.findIndex((field) => field.key === key);
      if (at >= 0) index = at;
      return current();
    },
    review() {
      return fields.map((field) => ({ key: field.key, label: field.label, value: String(values[field.key] || '').trim() }));
    },
    restartFromStart() {
      steps = [...fields];
      index = 0;
      return current();
    },
    buildValues() {
      return { ...values };
    },
  };
}

/**
 * سند چاپی پیش‌نویس: A4 با هدر و فوتر تکرارشونده در همه صفحه‌ها.
 *
 * چرا جدول؟ در چاپ کروم، ‎position:fixed‎ با جابه‌جایی منفی برای بردن هدر/فوتر
 * به حاشیه صفحه، درست تکرار نمی‌شود (راستی‌آزمایی با print-to-PDF در همین
 * کرومیوم: هدر نزدیک انتهای صفحه ۱ و فوتر نزدیک بالای صفحه ۲ می‌افتد و روی متن
 * می‌نشیند؛ الگوی ‎body::before/::after‎ در ‏styles.css:3041‎ هم همین رفتار را
 * دارد). روش مطمئن، جدول با ‎thead/tfoot‎ است که کروم در چاپ روی هر صفحه
 * تکرارشان می‌کند، بدون هم‌پوشانی با متن. شماره صفحه با شمارنده CSS در محتوای
 * سند کروم پشتیبانی نمی‌شود (‎counter(page)‎ صفر برمی‌گرداند) و به همین دلیل
 * فوتر به‌جای شماره صفحه، تاریخ تنظیم و نام آکادمی را دارد.
 * روی صفحه‌نمایش، جدول نمایش معمولی دارد و هدر/فوتر پیش‌نمایش چاپ‌اند.
 */
function htmlDocument(text, title) {
  const escaped = String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeTitle = String(title || 'سند حقوقی').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const date = formatShamsi(new Date());
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>${safeTitle}</title><style>
  @page{size:A4;margin:20mm}
  body{margin:0;font-family:Tahoma,Arial,sans-serif;direction:rtl;text-align:justify;line-height:2;font-size:14pt;color:#111}
  table.doc{width:100%;border-collapse:collapse}
  table.doc thead{display:table-header-group}
  table.doc tfoot{display:table-footer-group}
  .doc-header,.doc-footer{display:flex;justify-content:space-between;gap:8mm;font-family:Tahoma,Arial,sans-serif;print-color-adjust:exact;-webkit-print-color-adjust:exact}
  .doc-header{padding:0 0 3mm;border-bottom:1px solid #b69a58;color:#3e2723;font-size:10pt;font-weight:700}
  .doc-footer{padding:3mm 0 0;border-top:1px solid #d6c6a6;color:#5b4037;font-size:9pt}
  h1{margin:6mm 0 2mm;font-size:18pt;font-weight:700;text-align:center}
  .doc-meta{margin:0 0 8mm;color:#5b4037;font-size:10.5pt;text-align:center}
  pre{margin:0;font-family:inherit;white-space:pre-wrap;overflow-wrap:anywhere}
  </style></head><body><table class="doc"><thead><tr><td><div class="doc-header"><span>آکادمی وکالت شهرام مختاری</span><span>${safeTitle}</span></div></td></tr></thead><tfoot><tr><td><div class="doc-footer"><span>تاریخ تنظیم: ${date}</span><span>آکادمی وکالت شهرام مختاری</span></div></td></tr></tfoot><tbody><tr><td><main><h1>${safeTitle}</h1><p class="doc-meta">پیش‌نویس سند حقوقی</p><pre>${escaped}</pre></main></td></tr></tbody></table></body></html>`;
}

/** دانلود پیش‌نویس به‌صورت فایل .docx واقعی (راست‌چین، Tahoma) با نام دارای نوع سند و تاریخ شمسی. */
export function downloadWordDocument(text, title = 'سند حقوقی') {
  const date = formatShamsi(new Date()).replace(/\s+/g, '-');
  downloadDocx({
    title,
    paragraphs: String(text || '').split('\n'),
    filename: `${title}-${date}.docx`,
  });
}

export function printDocumentPdf(text, title = 'سند حقوقی') {
  const popup = window.open('', '_blank');
  if (!popup) return false;
  popup.document.open();
  popup.document.write(htmlDocument(text, title));
  popup.document.close();
  popup.addEventListener('load', () => popup.print(), { once: true });
  return true;
}
