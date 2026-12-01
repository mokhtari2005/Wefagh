// مجموعه پرسش‌های ثابت سامانه پایش و ارزیابی مدل‌ها.
// همهٔ پرسش‌ها آزمایشی و بی‌نام‌اند؛ هیچ متن پروندهٔ واقعی و هیچ دادهٔ کاربر در آن‌ها نیست.
// مواد موردانتظار از متن رسمی قوانین ایران نقل شده‌اند؛ رکوردهایی که اطمینان از شماره
// ماده در آن‌ها کمتر است با expectedConfidence: 'medium' مشخص شده‌اند و سامانه در
// اجرای زنده، نبود آن ماده در بانک را «bankMissing» (نقص پوشش بانک) گزارش می‌کند،
// نه خطای مدل. «نکات کلیدی» عبارت‌هایی‌اند که پاسخ درست باید به آن‌ها اشاره کند و
// امتیازدهی پوشش آن‌ها با تطبیق رشتهٔ نرمال‌شده انجام می‌شود (قطعی و توضیح‌پذیر).

export const ASSISTANT_QUESTIONS = Object.freeze([
  Object.freeze({
    id: 'A01', suite: 'assistant', topic: 'آیین دادرسی مدنی', kind: 'single',
    question: 'مهلت تجدیدنظرخواهی از رأی دادگاه بدوی چقدر است و مبدأ محاسبه آن چیست؟',
    expected: Object.freeze([{ law: 'قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی', article: '۳۳۵', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['بیست روز', 'دو ماه', 'ابلاغ رأی', 'مقیم خارج']),
  }),
  Object.freeze({
    id: 'A02', suite: 'assistant', topic: 'آیین دادرسی مدنی', kind: 'single',
    question: 'واخواهی از رأی غیابی چیست و مهلت آن چقدر است؟',
    expected: Object.freeze([
      { law: 'قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی', article: '۳۰۵', expectedConfidence: 'high' },
      { law: 'قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی', article: '۳۰۶', expectedConfidence: 'high' },
    ]),
    keyPoints: Object.freeze(['رأی غیابی', 'بیست روز', 'دو ماه', 'واخواهی']),
  }),
  Object.freeze({
    id: 'A03', suite: 'assistant', topic: 'آیین دادرسی مدنی', kind: 'single',
    question: 'کسی که توان پرداخت هزینه دادرسی را ندارد چه راهی دارد؟ اعسار از هزینه دادرسی چگونه اثبات می‌شود؟',
    expected: Object.freeze([{ law: 'قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی', article: '۵۰۴', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['اعسار', 'هزینه دادرسی', 'معافیت موقت', 'شهادت شهود']),
  }),
  Object.freeze({
    id: 'A04', suite: 'assistant', topic: 'حقوق اداری', kind: 'single',
    question: 'مهلت شکایت از تصمیمات و اقدامات اداری در دیوان عدالت اداری چقدر است؟',
    expected: Object.freeze([{ law: 'قانون دیوان عدالت اداری', article: '۱۶', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['سه ماه', 'شش ماه', 'دیوان عدالت اداری', 'تصمیمات اداری']),
  }),
  Object.freeze({
    id: 'A05', suite: 'assistant', topic: 'آیین دادرسی کیفری', kind: 'single',
    question: 'ابلاغ الکترونیکی از طریق سامانه ثنا چگونه انجام می‌شود و چه زمانی ابلاغ‌شده محسوب می‌شود؟',
    expected: Object.freeze([{ law: 'قانون آیین دادرسی کیفری', article: '۱۷۵', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['ثنا', 'ابلاغ الکترونیکی', 'ده روز', 'حساب کاربری']),
  }),
  Object.freeze({
    id: 'A06', suite: 'assistant', topic: 'قانون مدنی', kind: 'single',
    question: 'مهریه در قانون مدنی ایران چه وضعیتی دارد و چه زمانی قابل مطالبه است؟',
    expected: Object.freeze([{ law: 'قانون مدنی', article: '۱۰۸۲', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['عندالمطالبه', 'مهریه', 'ذمه زوج']),
  }),
  Object.freeze({
    id: 'A07', suite: 'assistant', topic: 'قانون مدنی', kind: 'analysis',
    question: 'پس از جدایی والدین، حضانت فرزند خردسال با چه کسی است و تا چه سنی؟',
    expected: Object.freeze([{ law: 'قانون مدنی', article: '۱۱۶۹', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['هفت سال', 'مادر', 'حضانت', 'مصلحت طفل']),
  }),
  Object.freeze({
    id: 'A08', suite: 'assistant', topic: 'قانون مدنی', kind: 'single',
    question: 'عقد در قانون مدنی چگونه تعریف شده و ارکان آن چیست؟',
    expected: Object.freeze([{ law: 'قانون مدنی', article: '۱۸۳', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['تعهد', 'قبول', 'عقد']),
  }),
  Object.freeze({
    id: 'A09', suite: 'assistant', topic: 'قانون مدنی', kind: 'single',
    question: 'عقد اجاره چیست و مستأجر چه حقی نسبت به عین مستأجره پیدا می‌کند؟',
    expected: Object.freeze([{ law: 'قانون مدنی', article: '۴۶۶', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['منافع', 'عین مستأجره', 'اجاره']),
  }),
  Object.freeze({
    id: 'A10', suite: 'assistant', topic: 'مسئولیت مدنی', kind: 'analysis',
    question: 'اگر کسی بدون مجوز قانونی به دیگری زیان برساند، مسئولیت او چگونه است و چه چیزی باید جبران شود؟',
    expected: Object.freeze([{ law: 'قانون مسئولیت مدنی', article: '۱', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['بدون مجوز قانونی', 'جبران خسارت', 'زیان']),
  }),
  Object.freeze({
    id: 'A11', suite: 'assistant', topic: 'حقوق کیفری', kind: 'single',
    question: 'مرور زمان تعقیب در جرایم تعزیری چگونه است و چه اثری دارد؟',
    expected: Object.freeze([{ law: 'قانون مجازات اسلامی', article: '۱۰۵', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['مرور زمان', 'تعقیب', 'جرم تعزیری']),
  }),
  Object.freeze({
    id: 'A12', suite: 'assistant', topic: 'آیین دادرسی مدنی', kind: 'multi-step',
    question: 'حکم غیابی علیه کسی صادر شده که مقیم خارج از کشور است. او برای واخواهی چه مهلتی دارد و اگر واخواهی او رد شود، برای تجدیدنظرخواهی چه مهلتی خواهد داشت؟ مراحل را به ترتیب توضیح بده.',
    expected: Object.freeze([
      { law: 'قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی', article: '۳۰۵', expectedConfidence: 'high' },
      { law: 'قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی', article: '۳۰۶', expectedConfidence: 'high' },
      { law: 'قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی', article: '۳۳۵', expectedConfidence: 'high' },
    ]),
    keyPoints: Object.freeze(['رأی غیابی', 'واخواهی', 'دو ماه', 'مقیم خارج', 'تجدیدنظرخواهی', 'بیست روز']),
  }),
]);

export const EKHTEBAR_QUESTIONS = Object.freeze([
  Object.freeze({
    id: 'E01', suite: 'ekhtebar', topic: 'آیین دادرسی مدنی', kind: 'single',
    category: 'آیین دادرسی مدنی', title: 'مهلت فرجام‌خواهی',
    question: 'مهلت فرجام‌خواهی از آرای دادگاه‌ها چقدر است و برای اشخاص مقیم خارج از کشور چه تفاوتی دارد؟ مبنای قانونی را با ذکر ماده توضیح بده.',
    expected: Object.freeze([{ law: 'قانون آیین دادرسی دادگاه‌های عمومی و انقلاب در امور مدنی', article: '۳۹۷', expectedConfidence: 'medium' }]),
    keyPoints: Object.freeze(['فرجام‌خواهی', 'بیست روز', 'دو ماه', 'مقیم خارج']),
  }),
  Object.freeze({
    id: 'E02', suite: 'ekhtebar', topic: 'حقوق تجارت', kind: 'single',
    category: 'حقوق تجارت', title: 'تعریف تاجر',
    question: 'تاجر در قانون تجارت ایران کیست؟ ملاک تاجر بودن چیست و چه آثاری دارد؟',
    expected: Object.freeze([{ law: 'قانون تجارت', article: '۱', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['تاجر', 'معاملات تجارتی', 'شغل معمولی']),
  }),
  Object.freeze({
    id: 'E03', suite: 'ekhtebar', topic: 'حقوق کیفری', kind: 'analysis',
    category: 'حقوق کیفری', title: 'تخفیف مجازات',
    question: 'در چه مواردی دادگاه می‌تواند مجازات تعزیری را تخفیف دهد یا تبدیل کند؟ جهات تخفیف و حدود اختیار دادگاه را با ذکر ماده توضیح بده.',
    expected: Object.freeze([{ law: 'قانون مجازات اسلامی', article: '۳۷', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['تخفیف', 'جهات مخففه', 'تعزیری']),
  }),
  Object.freeze({
    id: 'E04', suite: 'ekhtebar', topic: 'حقوق کیفری', kind: 'single',
    category: 'حقوق کیفری', title: 'آزادی مشروط',
    question: 'شرایط اعطای آزادی مشروط به محکوم‌علیه چیست و مدت آن چگونه تعیین می‌شود؟',
    expected: Object.freeze([{ law: 'قانون مجازات اسلامی', article: '۵۸', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['آزادی مشروط', 'تحمل مجازات', 'حسن رفتار']),
  }),
  Object.freeze({
    id: 'E05', suite: 'ekhtebar', topic: 'قانون مدنی', kind: 'single',
    category: 'قانون مدنی', title: 'موجبات ارث',
    question: 'موجبات ارث در قانون مدنی چیست و ارث از چه راه‌هایی منتقل می‌شود؟',
    expected: Object.freeze([{ law: 'قانون مدنی', article: '۸۶۱', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['نسب', 'سبب', 'ارث']),
  }),
  Object.freeze({
    id: 'E06', suite: 'ekhtebar', topic: 'قانون مدنی', kind: 'single',
    category: 'قانون مدنی', title: 'عقد وکالت',
    question: 'وکالت در قانون مدنی چگونه تعریف شده و چه ویژگی‌هایی دارد؟',
    expected: Object.freeze([{ law: 'قانون مدنی', article: '۶۵۶', expectedConfidence: 'high' }]),
    keyPoints: Object.freeze(['وکالت', 'نایب', 'انجام امر']),
  }),
  Object.freeze({
    id: 'E07', suite: 'ekhtebar', topic: 'حقوق کیفری', kind: 'single',
    category: 'حقوق کیفری', title: 'توهین',
    question: 'توهین به اشخاص در قانون مجازات اسلامی چه مجازاتی دارد و مصادیق آن چیست؟',
    expected: Object.freeze([{ law: 'قانون مجازات اسلامی', article: '۶۰۸', expectedConfidence: 'medium' }]),
    keyPoints: Object.freeze(['توهین', 'فحاشی', 'الفاظ رکیک']),
  }),
  Object.freeze({
    id: 'E08', suite: 'ekhtebar', topic: 'حقوق کیفری', kind: 'multi-step',
    category: 'حقوق کیفری', title: 'مرور زمان اجرای مجازات',
    question: 'حکمی قطعی درباره یک جرم تعزیری صادر شده ولی اجرا نشده است. مرور زمان اجرای مجازات چگونه محاسبه می‌شود و اگر مدت بگذرد چه اثری دارد؟ سپس توضیح بده که مرور زمان تعقیب با مرور زمان اجرا چه تفاوتی دارد.',
    expected: Object.freeze([
      { law: 'قانون مجازات اسلامی', article: '۱۰۷', expectedConfidence: 'medium' },
      { law: 'قانون مجازات اسلامی', article: '۱۰۵', expectedConfidence: 'high' },
    ]),
    keyPoints: Object.freeze(['مرور زمان', 'اجرای مجازات', 'تعقیب', 'قطعی']),
  }),
]);

export function getQuestions(suite) {
  if (suite === 'assistant') return [...ASSISTANT_QUESTIONS];
  if (suite === 'ekhtebar') return [...EKHTEBAR_QUESTIONS];
  return [...ASSISTANT_QUESTIONS, ...EKHTEBAR_QUESTIONS];
}

export function getQuestionById(id) {
  return getQuestions('all').find((q) => q.id === id) || null;
}

/** اعتبارسنجی ساختاری مجموعه پرسش‌ها (بدون نیاز به بانک یا کلید). */
export function validateQuestionSet(questions) {
  const errors = [];
  const seen = new Set();
  for (const q of questions || []) {
    if (!q.id || seen.has(q.id)) errors.push(`شناسه تکراری یا خالی: ${q.id}`);
    seen.add(q.id);
    if (!q.question || q.question.trim().length < 10) errors.push(`متن پرسش ${q.id} کوتاه است.`);
    if (!Array.isArray(q.expected) || !q.expected.length) errors.push(`پرسش ${q.id} ماده موردانتظار ندارد.`);
    for (const e of q.expected || []) {
      if (!e.law || !e.article) errors.push(`استناد ناقص در پرسش ${q.id}.`);
    }
    if (!Array.isArray(q.keyPoints) || !q.keyPoints.length) errors.push(`پرسش ${q.id} نکته کلیدی ندارد.`);
  }
  return errors;
}
