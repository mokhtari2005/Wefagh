// رجیستری داده‌محور مدل‌های هوش مصنوعی برای سامانه پایش و ارزیابی.
// افزودن مدل تازه = یک رکورد تازه در MODELS؛ هیچ منطقی به نام مدل وابسته نیست.
// «رایگان بودن» یک ادعای ثبت‌شده با منبع و تاریخ بررسی است، نه یک فرض قطعی:
// وضعیت سقف رایگان هر مدل فقط از صفحه قیمت/مستندات ارائه‌دهنده نقل می‌شود و تاریخ
// بررسی آن ثبت می‌شود. موتور فعال سایت را این ماژول تغییر نمی‌دهد.

export const FREE_TIER_CHECKED_AT = '2026-12-01';
export const FREE_TIER_SOURCE = 'Google Gemini API pricing page (ai.google.dev/gemini-api/docs/pricing)';

export const MODEL_ROLES = Object.freeze(['baseline', 'candidate', 'retired']);

export const MODELS = Object.freeze([
  Object.freeze({
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    version: 'gemini-3.5-flash-lite',
    provider: 'google',
    providerLabel: 'Google Gemini API',
    role: 'baseline',
    roleLabel: 'خط مبنا — موتور فعال سایت',
    apiModelId: 'gemini-3.5-flash-lite',
    // سقف رایگان: «Free of charge» در جدول قیمت Gemini API.
    freeTier: Object.freeze({
      status: 'free',
      statusLabel: 'رایگان در سقف رایگان',
      source: FREE_TIER_SOURCE,
      checkedAt: FREE_TIER_CHECKED_AT,
      notes: 'سقف نرخ سقف رایگان منتشر نمی‌شود؛ در AI Studio دیده می‌شود.',
    }),
    pricing: Object.freeze({ inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5, currency: 'USD', paidTierOnly: false }),
    capabilities: Object.freeze({
      grounding: true,
      groundingNote: 'در FREE_TIER_TEXT_MODELS است؛ googleSearchGrounding در /api/ai/status فعال است.',
      tools: ['googleSearch'],
      audioIn: true,
      audioOut: false,
      liveApi: false,
    }),
    // وابستگی‌های فعال‌سازی (برای اینکه فعال‌کردن مدل تازه چه چیزی می‌خواهد):
    activationNotes: ['در حال حاضر موتور فعال است.'],
    limits: Object.freeze({ rateLimit: 'سقف نرخ سقف رایگان گوگل؛ عدد منتشرشده ندارد.', dailyQuota: 'نامشخص (AI Studio)' }),
  }),
  Object.freeze({
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    version: 'gemini-4-hydrogen',
    provider: 'google',
    providerLabel: 'Google Gemini API',
    role: 'candidate',
    roleLabel: 'نامزد ارزیابی',
    apiModelId: 'gemini-4-hydrogen',
    // سقف رایگان: تنها مدل خانواده Gemini 4 در سقف رایگان Gemini API.
    freeTier: Object.freeze({
      status: 'free',
      statusLabel: 'رایگان در سقف رایگان',
      source: FREE_TIER_SOURCE,
      checkedAt: FREE_TIER_CHECKED_AT,
      notes: 'تنها مدل Gemini 4 در سقف رایگان. سقف نرخ منتشر نمی‌شود؛ در AI Studio دیده می‌شود.',
    }),
    pricing: Object.freeze({ inputPerMillionUsd: 1.5, outputPerMillionUsd: 7.5, currency: 'USD', paidTierOnly: false }),
    capabilities: Object.freeze({
      // Grounding در مستندات مدل آمده ولی در سقف رایگان تأیید نشده؛ منابع ضدونقیض‌اند.
      grounding: null,
      groundingNote: 'پشتیبانی از Google Search در مستندات مدل آمده، ولی در سقف رایگان تأیید نشده است — نیازمند آزمون زنده.',
      tools: ['googleSearch'],
      audioIn: true,
      audioOut: false,
      liveApi: false,
      audioNote: 'صوت فقط ورودی است (رونویسی/خلاصه)؛ خروجی فقط متن است و Live API پشتیبانی نمی‌شود.',
    }),
    activationNotes: [
      'در FREE_TIER_TEXT_MODELS در gemini.js نیست؛ بدون آن googleSearchGrounding در /api/ai/status خاموش می‌شود.',
      'در freeGeminiModel در fallback.js نیست؛ بدون آن زنجیره به Groq می‌افتد.',
      'fallbackTextModel در gemini.js برای آن تعریف نشده است.',
      'امتیاز Artificial Analysis Intelligence Index v5.0.1: ۵۴٫۱ (بررسی ۱ دسامبر ۲۰۲۶).',
    ],
    limits: Object.freeze({ rateLimit: 'سقف نرخ سقف رایگان گوگل؛ عدد منتشرشده ندارد.', dailyQuota: 'نامشخص (AI Studio)' }),
  }),
]);

export function listModels() {
  return [...MODELS];
}

export function getModel(id) {
  return MODELS.find((m) => m.id === id) || null;
}

export function getBaselineModel() {
  return MODELS.find((m) => m.role === 'baseline') || null;
}

export function getCandidateModels() {
  return MODELS.filter((m) => m.role === 'candidate');
}

/** اعتبارسنجی رکورد مدل تازه پیش از افزودن به رجیستری (بدون تغییر رکوردهای موجود). */
export function validateModelRecord(record) {
  const errors = [];
  if (!record || typeof record !== 'object') return ['رکورد مدل باید یک شیء باشد.'];
  if (typeof record.id !== 'string' || !record.id.trim()) errors.push('id مدل الزامی است.');
  if (MODELS.some((m) => m.id === record.id)) errors.push(`مدل ${record.id} از پیش در رجیستری است.`);
  if (typeof record.name !== 'string' || !record.name.trim()) errors.push('name مدل الزامی است.');
  if (typeof record.provider !== 'string' || !record.provider.trim()) errors.push('provider مدل الزامی است.');
  if (!MODEL_ROLES.includes(record.role)) errors.push(`role باید یکی از ${MODEL_ROLES.join('، ')} باشد.`);
  if (typeof record.apiModelId !== 'string' || !record.apiModelId.trim()) errors.push('apiModelId الزامی است.');
  const ft = record.freeTier;
  if (!ft || typeof ft !== 'object') errors.push('freeTier الزامی است.');
  else {
    if (!['free', 'paid', 'unknown'].includes(ft.status)) errors.push('freeTier.status باید free یا paid یا unknown باشد.');
    if (typeof ft.source !== 'string' || !ft.source.trim()) errors.push('freeTier.source (منبع بررسی) الزامی است.');
    if (typeof ft.checkedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ft.checkedAt)) errors.push('freeTier.checkedAt باید تاریخ YYYY-MM-DD باشد.');
  }
  if (!record.capabilities || typeof record.capabilities !== 'object') errors.push('capabilities الزامی است.');
  return errors;
}

/** خلاصهٔ نمایشی یک مدل برای پنل مدیریت (بدون هیچ دادهٔ حساس). */
export function modelSummary(model) {
  return {
    id: model.id,
    name: model.name,
    version: model.version,
    provider: model.provider,
    providerLabel: model.providerLabel,
    role: model.role,
    roleLabel: model.roleLabel,
    apiModelId: model.apiModelId,
    freeTier: model.freeTier,
    pricing: model.pricing,
    capabilities: model.capabilities,
    activationNotes: [...(model.activationNotes || [])],
    limits: model.limits,
  };
}
