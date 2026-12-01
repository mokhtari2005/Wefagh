// جست‌وجوی حقوقی برخط با حداقل‌سازی داده: فقط واژگان حقوقیِ ازپیش‌تعریف‌شده به موتور جست‌وجو می‌رسند.
// متن پرونده، نام اشخاص، تاریخ‌ها، شماره پرونده و شرح وقایع هرگز در پرس‌وجوی وب قرار نمی‌گیرند.
import { generateText, FREE_TIER_TEXT_MODELS, searchModelId } from './gemini.js';
import { extractExplicitLegalReferences } from '../legal-bank.js';

const LEGAL_TERMS = Object.freeze([
  'قانون', 'قانون جدید', 'آخرین اصلاحات', 'اصلاحیه قانون', 'مقررات جاری', 'آیین‌نامه', 'بخشنامه', 'مصوبه', 'ماده', 'تبصره', 'دادگاه', 'دادسرا', 'ابلاغ', 'مهلت قانونی', 'رأی دادگاه', 'رأی هیأت عمومی',
  'قانون مدنی', 'قانون اجرای احکام مدنی', 'قانون آیین دادرسی مدنی', 'قانون آیین دادرسی کیفری', 'قانون مجازات اسلامی',
  'قانون تجارت', 'قانون مسئولیت مدنی', 'قانون ثبت', 'قانون ثبت اسناد و املاک', 'قانون امور حسبی', 'قانون روابط موجر و مستأجر', 'قانون مالیات‌های مستقیم', 'قانون کار', 'قانون صدور چک',
  'قانون حمایت خانواده', 'قانون دیوان عدالت اداری', 'قانون شوراهای حل اختلاف', 'قانون بیمه اجباری خسارات واردشده به شخص ثالث',
  'قانون تملک آپارتمان‌ها', 'آیین‌نامه اجرایی قانون تملک آپارتمان‌ها', 'قانون روابط موجر و مستأجر', 'قانون حمایت خانواده', 'قانون کار', 'قانون تأمین اجتماعی', 'قانون مجازات اسلامی', 'قانون ثبت اسناد و املاک', 'شارژ ساختمان', 'هزینه‌های مشترک', 'قسمت‌های مشترک', 'پارکینگ', 'مدیر ساختمان', 'مشاعات',
  'توقیف', 'بازداشت', 'بطلان', 'عدم نفوذ', 'معامله فضولی', 'تدلیس', 'خیار عیب',
  'تخلف از شرط', 'تخلف از وصف', 'استرداد ثمن', 'خسارت تأخیر تأدیه', 'رأی وحدت رویه',
  'نظریه مشورتی', 'صلاحیت محلی', 'مرور زمان', 'مهلت تجدیدنظر', 'واخواهی',
  'اعتراض ثالث', 'اعاده دادرسی', 'ضمان درک', 'مستحق‌للغیر', 'وجه التزام',
  'فسخ قرارداد', 'الزام به تنظیم سند', 'مطالبه وجه', 'چک', 'سفته', 'تأمین خواسته',
  'دستور موقت', 'اثبات مالکیت', 'الزام به ایفای تعهد', 'اجاره', 'سرقفلی',
  'خلع ید', 'تصرف عدوانی', 'دستور تخلیه', 'نفقه', 'مهریه', 'حضانت', 'طلاق', 'اخراج کارگر', 'سرقت', 'کلاهبرداری', 'خیانت در امانت', 'اجاره‌بها', 'مزایده', 'اجرای احکام',
  'حق اختصاصی پارکینگ', 'صورت‌مجلس تفکیکی', 'ماده ۱۰ مکرر',
  'تصادف رانندگی', 'تصادف با عابر پیاده', 'عابر پیاده', 'مسئولیت راننده', 'تقصیر راننده',
  'گزارش افسر کارشناس تصادفات', 'کارشناس تصادفات', 'حادثه رانندگی', 'بیمه شخص ثالث',
  'قانون رسیدگی به تخلفات رانندگی', 'دیه صدمات بدنی', 'صندوق تأمین خسارت‌های بدنی',
  'قانون تجارت الکترونیکی', 'قانون حمایت از حقوق مصرف‌کنندگان', 'قانون جرایم رایانه‌ای',
  'قانون حمایت حقوق مؤلفان و مصنفان و هنرمندان', 'قانون ثبت اختراعات، طرح‌های صنعتی و علائم تجاری',
  'قانون مالیات بر ارزش افزوده', 'قانون امور گمرکی', 'قانون بیمه', 'قانون تأمین اجتماعی',
  'قانون هوای پاک', 'قانون مدیریت پسماندها', 'قانون حفاظت و بهره‌برداری از جنگل‌ها و مراتع',
  'قانون شهرداری', 'قانون اوقاف', 'قانون داوری تجاری بین‌المللی', 'قانون نحوه اجرای محکومیت‌های مالی',
  'قانون تشکیلات و آیین دادرسی دیوان عدالت اداری', 'قانون اجرای احکام کیفری',
  'قانون مبارزه با پولشویی', 'قانون حمایت از حقوق معلولان', 'قانون حمایت از اطفال و نوجوانان',
  'قانون انتشار و دسترسی آزاد به اطلاعات',
  'دیوان عدالت اداری', 'ابطال مصوبه', 'شکایت از اداره', 'ارث', 'حصر وراثت', 'وصیت', 'وقف',
  'داوری', 'مالیات', 'ارزش افزوده', 'گمرک', 'قاچاق کالا', 'مصرف‌کننده', 'گارانتی',
  'قصور پزشکی', 'مسئولیت پزشک', 'علامت تجاری', 'اختراع', 'حق مؤلف', 'ورشکستگی',
  'رمزارز', 'ارز دیجیتال', 'هوش مصنوعی', 'بازنشستگی', 'مستمری', 'بیمه بیکاری', 'سنوات',
  'شهرداری', 'پروانه ساخت', 'تغییر کاربری', 'محیط زیست', 'آلودگی هوا', 'اعسار',
  'تأمین دلیل', 'میانجیگری', 'کارشناس رسمی', 'دادگاه صلح', 'فرجام‌خواهی', 'اعاده دادرسی',
  'قرار تأمین', 'آزادی مشروط', 'تعلیق مجازات', 'ازدواج', 'جهیزیه', 'تمکین', 'اجرت‌المثل',
  'نحله', 'ملاقات فرزند', 'فسخ نکاح', 'عده', 'ضبط اموال', 'استارتاپ', 'فروش اینترنتی',
]);

export function buildSafeLegalSearchQuery(input) {
  const normalized = String(input || '').normalize('NFKC')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک');
  const matches = LEGAL_TERMS.filter((term) => normalized.includes(term));
  const safeLawTitles = ['قانون اجرای احکام مدنی','قانون مدنی','قانون آیین دادرسی مدنی','قانون آیین دادرسی کیفری','قانون مجازات اسلامی','قانون تجارت','قانون مسئولیت مدنی','قانون ثبت','قانون ثبت اسناد و املاک','قانون امور حسبی','قانون روابط موجر و مستأجر','قانون مالیات‌های مستقیم','قانون کار','قانون صدور چک','قانون حمایت خانواده','قانون دیوان عدالت اداری','قانون شوراهای حل اختلاف','قانون تملک آپارتمان‌ها','آیین‌نامه اجرایی قانون تملک آپارتمان‌ها','قانون روابط موجر و مستأجر','قانون حمایت خانواده','قانون کار','قانون تأمین اجتماعی','قانون مجازات اسلامی','قانون ثبت اسناد و املاک'];
  const exactReferences = extractExplicitLegalReferences(normalized)
    .filter((ref) => safeLawTitles.some((title) => normalized.includes(title) && ref.lawTitle.includes(title)))
    .map((ref) => safeLawTitles.find((title) => normalized.includes(title) && ref.lawTitle.includes(title)) + ' ماده ' + ref.articleNumber);
  // شرح خصوصی پرونده به موتور جست‌وجو ارسال نمی‌شود؛ فقط موضوعات حقوقیِ شناخته‌شده به پرس‌وجوی عمومی تبدیل می‌شوند.
  const chequeTopic = /چک|گواهی\s*عدم\s*پرداخت|برگشت\s*چک|صیاد/u.test(normalized);
  const chequeResearchTerms = chequeTopic
    ? ['قانون صدور چک', 'مهلت مراجعه به بانک', 'مهلت شکایت کیفری', 'موارد عدم تعقیب کیفری', 'اجرائیه قضایی چک', 'اجرای ثبت چک', 'خسارت تأخیر تأدیه چک']
    : [];
  const apartmentTopic = /آپارتمان|ساختمان|پارکینگ|شارژ|مشاعات|مدیر ساختمان/u.test(normalized);
  const apartmentResearchTerms = apartmentTopic
    ? ['قانون تملک آپارتمان‌ها', 'آیین‌نامه اجرایی قانون تملک آپارتمان‌ها', 'هزینه‌های مشترک ساختمان', 'اختیارات مدیر ساختمان', 'پارکینگ اختصاصی و مشاعات', 'ماده ۱۰ مکرر قانون تملک آپارتمان‌ها']
    : [];
  const rentalResearchTerms = /اجاره|مستأجر|مستاجر|موجر|تخلیه|سرقفلی/u.test(normalized)
    ? ['قانون روابط موجر و مستأجر', 'تخلیه عین مستأجره', 'اجاره‌بها', 'سرقفلی و حق کسب و پیشه']
    : [];
  const familyResearchTerms = /طلاق|مهریه|نفقه|حضانت|تمکین|زوج|زوجه/u.test(normalized)
    ? ['قانون حمایت خانواده', 'قانون مدنی', 'مهریه', 'نفقه', 'حضانت فرزند']
    : [];
  const laborResearchTerms = /کارگر|کارفرما|اخراج|حقوق کار|بیمه تأمین اجتماعی|کارگاه/u.test(normalized)
    ? ['قانون کار', 'قانون تأمین اجتماعی', 'هیأت تشخیص', 'هیأت حل اختلاف کار']
    : [];
  const criminalResearchTerms = /سرقت|کلاهبرداری|خیانت در امانت|ضرب و جرح|تهدید|توهین|جرم|مجازات/u.test(normalized)
    ? ['قانون مجازات اسلامی', 'قانون آیین دادرسی کیفری', 'ارکان جرم', 'ادله اثبات کیفری']
    : [];
  const trafficTopic = /تصادف|عابر پیاده|رانندگی|راننده|برخورد خودرو|حادثه رانندگی|بیمه شخص ثالث|صدمه بدنی/u.test(normalized);
  const trafficResearchTerms = trafficTopic
    ? ['قانون بیمه اجباری خسارات واردشده به شخص ثالث', 'قانون رسیدگی به تخلفات رانندگی', 'قانون مسئولیت مدنی', 'قانون مجازات اسلامی', 'مسئولیت راننده در تصادف با عابر پیاده', 'تقصیر و رابطه سببیت در تصادف', 'گزارش افسر کارشناس تصادفات', 'دیه صدمات بدنی ناشی از تصادف', 'آرای وحدت رویه تصادفات رانندگی']
    : [];
  const propertyResearchTerms = /ملک|زمین|سند|تصرف|خلع ید|بیع|معامله|مالکیت/u.test(normalized)
    ? ['قانون مدنی', 'قانون ثبت اسناد و املاک', 'اثبات مالکیت', 'الزام به تنظیم سند رسمی']
    : [];
  const executionResearchTerms = /اجراییه|توقیف|مزایده|اجرای احکام|اعتراض ثالث اجرایی/u.test(normalized)
    ? ['قانون اجرای احکام مدنی', 'اعتراض ثالث اجرایی', 'توقیف اموال', 'مزایده اموال']
    : [];
  const administrativeResearchTerms = /دیوان عدالت اداری|شکایت از اداره|ابطال مصوبه|ابطال بخشنامه|تصمیم اداری|تخلف اداری/u.test(normalized)
    ? ['قانون دیوان عدالت اداری', 'قانون تشکیلات و آیین دادرسی دیوان عدالت اداری', 'ابطال مصوبه دولتی', 'شکایت از تصمیمات اداری', 'آرای هیأت عمومی دیوان عدالت اداری']
    : [];
  const inheritanceResearchTerms = /ارث|ورثه|حصر وراثت|وصیت|وقف|ماترک|سهم‌الارث|انحصار وراثت/u.test(normalized)
    ? ['قانون امور حسبی', 'قانون مدنی', 'حصر وراثت', 'تقسیم ترکه', 'وصیت و وقف']
    : [];
  const arbitrationResearchTerms = /داوری|داور|میانجیگری|صلح و سازش/u.test(normalized)
    ? ['قانون داوری تجاری بین‌المللی', 'قانون آیین دادرسی مدنی', 'داوری و میانجیگری', 'رأی داور']
    : [];
  const taxResearchTerms = /مالیات|ارزش افزوده|اظهارنامه مالیاتی|معافیت مالیاتی|برگ تشخیص/u.test(normalized)
    ? ['قانون مالیات‌های مستقیم', 'قانون مالیات بر ارزش افزوده', 'اعتراض به برگ تشخیص مالیات', 'هیأت حل اختلاف مالیاتی']
    : [];
  const customsResearchTerms = /گمرک|ترخیص|قاچاق|صادرات|واردات/u.test(normalized)
    ? ['قانون امور گمرکی', 'ترخیص کالا از گمرک', 'قاچاق کالا و ارز', 'تعرفه گمرکی']
    : [];
  const consumerResearchTerms = /مصرف‌کننده|گارانتی|ضمانت کالا|عیب کالا|کالای معیوب|تعزیرات حکومتی/u.test(normalized)
    ? ['قانون حمایت از حقوق مصرف‌کنندگان', 'قانون تعزیرات حکومتی', 'گارانتی و خدمات پس از فروش', 'عیب کالا و استرداد ثمن']
    : [];
  const environmentResearchTerms = /محیط زیست|آلودگی|پسماند|جنگل|مرتع|منابع طبیعی/u.test(normalized)
    ? ['قانون هوای پاک', 'قانون مدیریت پسماندها', 'قانون حفاظت و بهره‌برداری از جنگل‌ها و مراتع', 'آلودگی محیط زیست و مسئولیت مدنی']
    : [];
  const medicalResearchTerms = /قصور پزشکی|پزشک|بیمارستان|خطای پزشکی|جراحی/u.test(normalized)
    ? ['قانون مجازات اسلامی', 'قصور پزشکی و مسئولیت پزشک', 'دیه صدمات بدنی', 'شکایت از پزشک و بیمارستان']
    : [];
  const ipResearchTerms = /علامت تجاری|برند|اختراع|حق مؤلف|کپی‌رایت|مالکیت فکری|پتنت/u.test(normalized)
    ? ['قانون ثبت اختراعات، طرح‌های صنعتی و علائم تجاری', 'قانون حمایت حقوق مؤلفان و مصنفان و هنرمندان', 'نقض علامت تجاری', 'مالکیت فکری']
    : [];
  const corporateResearchTerms = /شرکت|سهام|سهامدار|هیأت مدیره|مدیرعامل|ورشکستگی|تصفیه|ثبت شرکت/u.test(normalized)
    ? ['قانون تجارت', 'ورشکستگی شرکت', 'مسئولیت مدیران شرکت', 'ثبت شرکت‌ها']
    : [];
  const digitalResearchTerms = /رمزارز|ارز دیجیتال|بیت‌کوین|هوش مصنوعی|پهپاد|استارتاپ|فروش اینترنتی|تجارت الکترونیکی/u.test(normalized)
    ? ['قانون تجارت الکترونیکی', 'قانون جرایم رایانه‌ای', 'رمزارز و دارایی دیجیتال', 'مسئولیت مدنی هوش مصنوعی']
    : [];
  const urbanResearchTerms = /شهرداری|پروانه ساخت|تغییر کاربری|عوارض|تخلف ساختمانی|کمیسیون ماده ۱۰۰/u.test(normalized)
    ? ['قانون شهرداری', 'کمیسیون ماده ۱۰۰ قانون شهرداری', 'پروانه ساختمان', 'تغییر کاربری اراضی']
    : [];
  const socialSecurityResearchTerms = /بازنشستگی|مستمری|بیمه بیکاری|سنوات|عیدی|حقوق بازنشستگی/u.test(normalized)
    ? ['قانون تأمین اجتماعی', 'قانون کار', 'بازنشستگی و مستمری', 'بیمه بیکاری']
    : [];
  const insolvencyResearchTerms = /اعسار|معسر|تقسیط|محکومیت مالی/u.test(normalized)
    ? ['قانون نحوه اجرای محکومیت‌های مالی', 'اعسار از پرداخت محکوم‌به', 'تقسیط محکوم‌به']
    : [];
  const remainingMatches = matches.filter((term) => !exactReferences.some((ref) => ref.startsWith(term + ' ماده ')));
  const unique = [...new Set([...exactReferences, ...chequeResearchTerms, ...apartmentResearchTerms, ...rentalResearchTerms, ...familyResearchTerms, ...laborResearchTerms, ...criminalResearchTerms, ...trafficResearchTerms, ...propertyResearchTerms, ...executionResearchTerms, ...administrativeResearchTerms, ...inheritanceResearchTerms, ...arbitrationResearchTerms, ...taxResearchTerms, ...customsResearchTerms, ...consumerResearchTerms, ...environmentResearchTerms, ...medicalResearchTerms, ...ipResearchTerms, ...corporateResearchTerms, ...digitalResearchTerms, ...urbanResearchTerms, ...socialSecurityResearchTerms, ...insolvencyResearchTerms, ...remainingMatches])].slice(0, 18);
  const genericLegalQuery = 'حقوق ایران متن رسمی قانون و رأی قضایی «آرای وحدت رویه دیوان عالی کشور» «نظریات مشورتی اداره کل حقوقی قوه قضاییه»';
  if (!unique.length) {
    // موضوع تازه‌ای که هیچ واژه‌ای از فهرست را ندارد هم بدون grounding نمی‌ماند؛ ولی هیچ داده‌ای از پیام کاربر
    // (نام، شرح پرونده، شماره) در پرس‌وجو نمی‌رود — فقط همین عبارت عمومی و ثابت به موتور جست‌وجو داده می‌شود.
    // پیام‌های کوتاه و غیرحقوقی (سلام و احوال‌پرسی) همچنان بدون پرس‌وجو می‌مانند.
    const hasLegalIntent = normalized.length >= 25 && LEGAL_INTENT_MARKERS.some((marker) => normalized.includes(marker));
    return hasLegalIntent ? genericLegalQuery : '';
  }
  return `${unique.join(' ')} ${genericLegalQuery}`;
}

/** نشانه‌های کلیِ قصد حقوقی؛ فقط برای تصمیم به جست‌وجوی عمومی است، نه برای ساخت پرس‌وجو. */
const LEGAL_INTENT_MARKERS = Object.freeze([
  'حقوق', 'قانون', 'دادگاه', 'شکایت', 'دعوا', 'وکیل', 'قرارداد', 'جرم', 'مجازات', 'مهلت',
  'خسارت', 'حکم', 'رأی', 'سند', 'مالکیت', 'مالیات', 'بیمه', 'ارث', 'طلاق', 'اجاره',
  'کارگر', 'کارفرما', 'پزشک', 'مصرف', 'شرکت', 'سهام', 'گمرک', 'شهرداری', 'داوری',
  'وقف', 'وصیت', 'بازنشستگی', 'مستمری', 'دیوان', 'مصوبه', 'ابلاغ', 'تصادف', 'چک',
  'مهریه', 'نفقه', 'حضانت', 'توقیف', 'مزایده', 'ورشکستگی', 'کلاهبرداری', 'سرقت',
  'رمزارز', 'هوش مصنوعی', 'علامت تجاری', 'اختراع', 'گارانتی', 'محیط زیست', 'اعسار',
]);

const OFFICIAL_LEGAL_HOSTS = new Set([
  'qavanin.ir', 'www.qavanin.ir', 'dotic.ir', 'www.dotic.ir', 'rrk.ir', 'www.rrk.ir',
  'ara.jri.ac.ir', 'eadil.com', 'www.eadil.com',
  'edarehoquqy.eadl.ir', 'divan-edalat.ir', 'www.divan-edalat.ir',
]);

function htmlToPlainText(html) {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * فقط صفحات دامنه‌های رسمیِ ازپیش‌مجاز خوانده می‌شوند؛ تغییرمسیر دنبال نمی‌شود.
 * بازیابی متن صفحه، به‌تنهایی اثبات‌کننده جاری‌بودن قانون یا اعتبار حقوقی سند نیست.
 * بازیابی صفحات موازی است: هر منبع یک GET مستقل به میزبان رسمی خودش است و
 * سقف ۱۴٬۰۰۰ نویسه پس از بازگشت همه، به‌ترتیب اصلی منابع اعمال می‌شود؛
 * چون هر صفحه حداکثر ۵٬۰۰۰ نویسه می‌گیرد و حداکثر ۳ منبع خوانده می‌شود،
 * سقف در عمل همان ترتیب ترتیبی را می‌دهد و هیچ صفحهٔ اضافه‌ای خوانده نمی‌شود.
 */
async function fetchOfficialPageText(source, parsed) {
  try {
    const response = await fetch(parsed.href, {
      method: 'GET',
      redirect: 'manual',
      headers: { accept: 'text/html, text/plain;q=0.9' },
      signal: AbortSignal.timeout(3500),
    });
    if (response.status >= 300 && response.status < 400) {
      return { ...source, pageTextStatus: 'redirect_not_followed' };
    }
    if (!response.ok) {
      return { ...source, pageTextStatus: 'http_' + response.status };
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const length = Number(response.headers.get('content-length') || 0);
    if (length > 1_500_000 || (!contentType.includes('text/html') && !contentType.includes('text/plain'))) {
      return { ...source, pageTextStatus: contentType.includes('pdf') ? 'pdf_text_extraction_unavailable' : 'unsupported_content_type' };
    }
    let raw = '';
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let received = 0;
      try {
        while (received < 1_500_000) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
          const allowed = chunk.subarray(0, Math.max(0, 1_500_000 - received));
          raw += decoder.decode(allowed, { stream: true });
          received += allowed.length;
          if (allowed.length < chunk.length) {
            await reader.cancel();
            break;
          }
        }
        raw += decoder.decode();
      } finally {
        try { reader.releaseLock(); } catch {}
      }
    } else {
      raw = (await response.text()).slice(0, 1_500_000);
    }
    const plain = htmlToPlainText(raw);
    if (plain.length < 250) {
      return { ...source, pageTextStatus: 'page_text_too_short' };
    }
    return { ...source, pageText: plain.slice(0, 5_000), pageTextStatus: 'official_domain_page_text_retrieved' };
  } catch (error) {
    return { ...source, pageTextStatus: error?.name === 'TimeoutError' ? 'retrieval_timeout' : 'retrieval_failed' };
  }
}

export async function retrieveOfficialPageText(sources) {
  const list = (Array.isArray(sources) ? sources : []).slice(0, 3);
  const fetched = await Promise.all(list.map((source) => {
    let parsed;
    try { parsed = new URL(source.uri); } catch { return { ...source, pageTextStatus: 'invalid_url' }; }
    if (parsed.protocol !== 'https:' || (parsed.port && parsed.port !== '443') || parsed.username || parsed.password || !OFFICIAL_LEGAL_HOSTS.has(parsed.hostname.toLowerCase())) {
      return { ...source, pageTextStatus: 'not_primary_source_domain' };
    }
    return fetchOfficialPageText(source, parsed);
  }));
  // سقف کلی ۱۴٬۰۰۰ نویسه به‌ترتیب اصلی منابع؛ منبعی که پس از رسیدن به سقف
  // نوبت می‌گیرد، بدون متن و با وضعیت retrieval_limit_reached برمی‌گردد.
  const output = [];
  let totalChars = 0;
  for (const item of fetched) {
    if (typeof item.pageText !== 'string') {
      output.push(item);
      continue;
    }
    if (totalChars >= 14_000) {
      const { pageText, ...withoutText } = item;
      output.push({ ...withoutText, pageTextStatus: 'retrieval_limit_reached' });
      continue;
    }
    const pageText = item.pageText.slice(0, Math.min(5_000, 14_000 - totalChars));
    totalChars += pageText.length;
    output.push({ ...item, pageText });
  }
  return output;
}

// کش نتیجهٔ جست‌وجوی زنده در کش لبه (caches.default)، با همان الگوی کش
// جست‌وجوی بانک در legal-bank.js: کلید SHA-256، بهترین‌تلاش، و خطای کش
// هرگز پاسخ را نمی‌شکند. کلید فقط پرس‌وجوی امن است — یعنی فقط واژگان حقوقی
// فهرست سفید؛ هیچ نام، شرح پرونده یا دادهٔ شخصی در کلید نیست. فقط نتیجه‌ای
// که واقعاً جست‌وجو شده (status === 'searched') ذخیره می‌شود؛ نتیجهٔ ناموفق
// یا بدون منبع کش نمی‌شود تا خطای گذرا (مثل 429 سهمیه) تثبیت نشود.
// TTL ‏۱۸۰۰ ثانیه، برابر کش جست‌وجوی مواد بانک (LEGAL_SEARCH_CACHE_SECONDS).
const LIVE_SEARCH_CACHE_TTL_SECONDS = 1800;
export const LIVE_SEARCH_QUOTA_COOLDOWN_SECONDS = 900;
const LIVE_SEARCH_QUOTA_COOLDOWN_KEY = new Request('https://legal-search.cache.local/v1/provider-quota-cooldown');

// پس از 429، مدارشکن مشترک لبه مانع تلاش‌های تکراری برای grounding می‌شود.
export async function markLegalSearchQuotaCooldown(env, reason = 'AI_QUOTA') {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (!cache) return;
  try {
    await cache.put(LIVE_SEARCH_QUOTA_COOLDOWN_KEY, new Response(JSON.stringify({
      status: 'quota_cooldown',
      reason: /^[A-Z][A-Z0-9_]{1,39}$/.test(String(reason)) ? String(reason) : 'AI_QUOTA',
      until: Date.now() + LIVE_SEARCH_QUOTA_COOLDOWN_SECONDS * 1000,
    }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${LIVE_SEARCH_QUOTA_COOLDOWN_SECONDS}` } }));
  } catch { /* best effort */ }
}

async function readLegalSearchQuotaCooldown() {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (!cache) return 0;
  try {
    const hit = await cache.match(LIVE_SEARCH_QUOTA_COOLDOWN_KEY);
    if (!hit) return 0;
    const value = await hit.json();
    if (value?.status !== 'quota_cooldown' || !Number.isFinite(value.until)) return 0;
    return Math.max(0, Math.ceil((value.until - Date.now()) / 1000));
  } catch { return 0; }
}

async function liveSearchCacheKey(query) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`live-search:v1:${query}`));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return new Request(`https://legal-search.cache.local/v1/${hex}`);
}

async function readLiveSearchCache(query) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (!cache) return null;
  try {
    const hit = await cache.match(await liveSearchCacheKey(query));
    if (!hit) return null;
    const value = await hit.json();
    return value && typeof value === 'object' && value.status === 'searched' ? value : null;
  } catch {
    return null;
  }
}

async function writeLiveSearchCache(query, result) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (!cache || !result || result.status !== 'searched') return;
  try {
    await cache.put(await liveSearchCacheKey(query), new Response(JSON.stringify(result), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${LIVE_SEARCH_CACHE_TTL_SECONDS}` },
    }));
  } catch {
    // کش بهترین‌تلاش است.
  }
}

function safeSources(grounding) {
  const seen = new Set();
  const sources = [];
  for (const item of (Array.isArray(grounding?.sources) ? grounding.sources : [])) {
    if (!item || typeof item.uri !== 'string') continue;
    let parsed;
    try { parsed = new URL(item.uri); } catch { continue; }
    if (parsed.protocol !== 'https:' || seen.has(parsed.href)) continue;
    seen.add(parsed.href);
    sources.push({
      title: String(item.title || parsed.hostname).replace(/[\r\n\[\]()]/g, ' ').slice(0, 180),
      uri: parsed.href,
      domain: parsed.hostname,
      supportedClaim: typeof item.supportedClaim === 'string' ? item.supportedClaim.slice(0, 700) : '',
    });
    if (sources.length >= 8) break;
  }
  return sources;
}

// Google grounding فقط ارتباط یک بخش از پاسخ با نتیجه جست‌وجو را گزارش می‌کند؛ متن صفحه منبع را برنمی‌گرداند.
/**
 * جست‌وجوی برخط برای تحقیق حقوقی در پاسخ‌های حقوقی اجباری است.
 * این تابع فقط query ساخته‌شده از واژگان حقوقی whitelist را به Google Search می‌دهد.
 */
export async function searchLegalAuthorities(env, input) {
  const query = buildSafeLegalSearchQuery(input);
  if (!query) return { status: 'no_legal_terms', sources: [], attempts: 0 };

  // پرسش تکراری با همان واژگان حقوقی امن، نتیجهٔ جست‌وجوی زندهٔ ۳۰ دقیقهٔ
  // گذشته را می‌گیرد و فراخوانی grounding تازه (تا ۱۴ ثانیه + بازیابی صفحات)
  // انجام نمی‌شود.
  const cached = await readLiveSearchCache(query);
  if (cached) return cached;

  const quotaCooldown = await readLegalSearchQuotaCooldown();
  if (quotaCooldown > 0) {
    return { status: 'quota_cooldown', code: 'AI_QUOTA', sources: [], attempts: 0, routesTried: [], retryAfterSeconds: quotaCooldown };
  }

  // یک جست‌وجوی ترکیبی و محدود برای کنترل سهمیه رایگان، با اولویت دامنه‌های رسمی اجرا می‌شود.
  // همه عبارت‌ها از فهرست واژگان حقوقیِ مجاز ساخته می‌شوند و داده پرونده ارسال نمی‌شود.
  const attempts = [
    {
      label: 'google_search_official_and_general',
      query: query + ' site:qavanin.ir OR site:dotic.ir OR site:rrk.ir OR site:ara.jri.ac.ir OR site:eadil.com OR site:divan-edalat.ir',
    },
  ];
  // جست‌وجوی اینترنتی با همان مدل پاسخ‌گویی اجرا می‌شود؛ مدل جداگانه‌ای ندارد.
  const searchModel = searchModelId(env);
  if (!FREE_TIER_TEXT_MODELS.includes(searchModel)) {
    return { status: 'not_configured', sources: [], attempts: 0, routesTried: [] };
  }
  const collected = new Map();
  const summaries = [];
  const discoveredQueries = [];
  const routesTried = [];
  let lastCode = 'SEARCH_FAILED';
  let successfulAttempts = 0;

  for (const attempt of attempts) {
    routesTried.push(attempt.label);
    try {
      const result = await generateText(env, {
        system: [
          'شما ابزار جست‌وجوی منابع حقوقی ایران هستید.',
          'فقط درباره پرس‌وجوی حقوقی داده‌شده جست‌وجو کن؛ هیچ نام شخص، شرح پرونده، شماره پرونده، نشانی یا داده خصوصی در اختیار تو قرار نگرفته و نباید چیزی از خود اضافه کنی.',
          'مسیرهای جست‌وجو را به‌ترتیب اجرا کن: نخست متن قانون در سامانه ملی قوانین و مقررات جمهوری اسلامی ایران و پایگاه ملی قوانین و مقررات کشور؛ سپس روزنامه رسمی؛ سپس پایگاه‌های رسمی مراجع قضایی و آرای منتشرشده؛ پس از آن منابع حقوقی معتبر را فقط برای کشف مشخصات سند و یافتن نسخه اصلی به کار ببر.',
          'اگر منبع اول نتیجه نداد، جست‌وجو را متوقف نکن؛ از پایگاه جایگزین رسمی استفاده کن. برای هر مسئله، علاوه بر متن قانون، در صورت ارتباط رأی وحدت رویه دیوان عالی کشور، آرای هیأت عمومی دیوان عدالت اداری و نظریات مشورتی اداره کل حقوقی قوه قضاییه را نیز جداگانه جست‌وجو کن.',
          'شماره، تاریخ، مرجع، متن ماده یا رأی را فقط وقتی ذکر کن که صریحاً در نتیجه یا متن منبع مشاهده شده باشد. منبع ثانویه را متن رسمی معرفی نکن و از حدس‌زدن و نقل‌قول ساختگی خودداری کن.',
          'خروجی را خلاصه و تفکیک‌شده بنویس: متن قانون، رأی وحدت رویه، رأی هیأت عمومی، نظریه مشورتی و منبع ثانویه. برای هر سند پیوند نسخه اصلی را پیدا کن.',
          'نتایج جست‌وجو به‌تنهایی اثبات‌کننده اعتبار جاری یا اصالت سند نیستند؛ موارد نامطمئن را صریحاً علامت بزن.',
        ].join('\n'),
        contents: [{ role: 'user', parts: [{ text: `پرس‌وجوی عمومی و غیرشخصی حقوق ایران؛ مسیر ${attempt.label}: ${attempt.query}` }] }],
        maxOutputTokens: 1200,
        timeoutMs: 14_000,
        fallbackTimeoutMs: 7_000,
        useGoogleSearch: true,
        allowModelFallback: false,
      });
      successfulAttempts += 1;
      if (result.text) summaries.push(String(result.text).slice(0, 3500));
      for (const q of (Array.isArray(result.grounding?.queries) ? result.grounding.queries : [])) {
        if (typeof q === 'string' && !discoveredQueries.includes(q)) discoveredQueries.push(q);
      }
      const discovered = safeSources(result.grounding);
      const retrieved = await retrieveOfficialPageText(discovered);
      for (const source of retrieved) {
        if (!collected.has(source.uri)) collected.set(source.uri, source);
      }
      const hasDirectOfficialText = [...collected.values()].some((source) => source.pageTextStatus === 'official_domain_page_text_retrieved');
      if (hasDirectOfficialText) break;
    } catch (error) {
      lastCode = error?.status === 429
        ? 'AI_QUOTA'
        : (/^[A-Z][A-Z0-9_]{1,39}$/.test(String(error?.code || '')) ? error.code : 'SEARCH_FAILED');
      if (lastCode === 'AI_QUOTA') {
        await markLegalSearchQuotaCooldown(env, lastCode);
        break;
      }
    }
  }

  const sources = [...collected.values()].slice(0, 12);
  const summary = summaries.join('\n\n').slice(0, 7000);
  if (!sources.length) {
    const quotaLimited = lastCode === 'AI_QUOTA';
    return {
      status: quotaLimited ? 'quota_cooldown' : (successfulAttempts ? 'no_sources' : 'failed'),
      code: quotaLimited ? 'AI_QUOTA' : (successfulAttempts ? undefined : lastCode),
      sources: [], summary, attempts: successfulAttempts, routesTried,
      ...(quotaLimited ? { retryAfterSeconds: LIVE_SEARCH_QUOTA_COOLDOWN_SECONDS } : {}),
    };
  }
  const result = {
    status: 'searched',
    summary,
    sources,
    queries: discoveredQueries.slice(0, 10),
    attempts: successfulAttempts,
    routesTried,
  };
  await writeLiveSearchCache(query, result);
  return result;
}
