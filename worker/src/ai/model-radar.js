// رادار انتشار مدل‌ها: خواندن فهرست مدل‌ها از Data API رایگان Artificial Analysis.
// - نقطهٔ پایانی رایگان: GET https://artificialanalysis.ai/api/v2/language/models/free
//   (شاخص‌های اصلی، شش شاخص قابلیت از جمله شاخص حقوقی Legal، عملکرد میانه و قیمت
//   ورودی/خروجی؛ سقف رایگان: ۱۰۰ درخواست در ۲۴ ساعت).
// - کلید API فقط از پارامتر می‌آید؛ هیچ کلیدی در کد، تنظیمات یا Secretها ذخیره یا
//   فعال نشده است. بدون کلید، تابع {configured: false} برمی‌گرداند و رادار فقط
//   یادداشت ایستای سقف رایگان را نشان می‌دهد.
// - دادهٔ برگشتی فقط برای نمایش است و هیچ تصمیم خودکاری نمی‌گیرد.

export const AA_API_BASE = 'https://artificialanalysis.ai/api/v2';
export const AA_FREE_MODELS_PATH = '/language/models/free';
export const AA_FREE_TIER_LIMIT = '۱۰۰ درخواست در ۲۴ ساعت (رایگان)';

/** یادداشت ایستای وضعیت سقف رایگان Gemini (با منبع و تاریخ؛ بدون فراخوانی زنده). */
export const GEMINI_FREE_TIER_NOTES = Object.freeze({
  source: 'Google Gemini API pricing page (ai.google.dev/gemini-api/docs/pricing)',
  checkedAt: '2026-12-01',
  freeModels: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  paidOnlyModels: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon'],
  audioFreeModels: ['gemini-3.5-transcribe', 'gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'],
  note: 'سقف نرخ سقف رایگان منتشر نمی‌شود؛ در AI Studio دیده می‌شود. دادهٔ سقف رایگان ممکن است برای بهبود محصولات گوگل استفاده شود.',
});

/** نرمال‌سازی یک رکورد مدل از پاسخ Data API به شکل داخلی سامانه. */
export function normalizeAaModel(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const pricing = raw.pricing || {};
  return {
    id: typeof raw.slug === 'string' ? raw.slug : (typeof raw.id === 'string' ? raw.id : null),
    name: typeof raw.name === 'string' ? raw.name : null,
    provider: raw.creator || raw.provider || null,
    releaseDate: raw.release_date || null,
    intelligenceIndex: raw.artificial_analysis_intelligence_index ?? null,
    legalIndex: raw.artificial_analysis_legal_index ?? null,
    codingIndex: raw.artificial_analysis_coding_index ?? null,
    inputPricePerMillionUsd: pricing.input ?? pricing.input_price ?? null,
    outputPricePerMillionUsd: pricing.output ?? pricing.output_price ?? null,
  };
}

/**
 * فهرست مدل‌های رایگان AA را می‌خواند. fetchImpl برای آزمون تزریق می‌شود.
 * بدون کلید: {configured: false}. خطای شبکه/کلید: {ok: false, error, hint}.
 */
export async function fetchAaFreeModels(apiKey, fetchImpl = globalThis.fetch) {
  if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
    return { ok: false, configured: false, error: 'AA_API_KEY_NOT_CONFIGURED', hint: 'کلید رایگان Data API در Artificial Analysis گرفته نشده است؛ رادار غیرفعال است.' };
  }
  let res;
  try {
    res = await fetchImpl(`${AA_API_BASE}${AA_FREE_MODELS_PATH}`, {
      headers: { 'x-api-key': apiKey.trim(), Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { ok: false, configured: true, error: 'AA_NETWORK_ERROR', hint: 'ارتباط با Artificial Analysis برقرار نشد.' };
  }
  if (res.status === 401) return { ok: false, configured: true, error: 'AA_KEY_REJECTED', hint: 'کلید Data API معتبر نیست.' };
  if (res.status === 403) return { ok: false, configured: true, error: 'AA_TIER_FORBIDDEN', hint: 'سطح اشتراک کلید این نقطهٔ پایانی را پوشش نمی‌دهد.' };
  if (res.status === 429) return { ok: false, configured: true, error: 'AA_RATE_LIMITED', hint: 'سقف ۱۰۰ درخواست روزانهٔ سطح رایگان پر شده است.' };
  if (!res.ok) return { ok: false, configured: true, error: 'AA_PROVIDER_ERROR', hint: `خطا از Artificial Analysis (HTTP ${res.status}).` };
  let body;
  try { body = await res.json(); } catch { return { ok: false, configured: true, error: 'AA_BAD_RESPONSE', hint: 'پاسخ Artificial Analysis خوانا نبود.' }; }
  const models = (Array.isArray(body?.data) ? body.data : []).map(normalizeAaModel).filter(Boolean);
  return { ok: true, configured: true, tier: body?.tier || 'free', models, fetchedAt: new Date().toISOString() };
}

/** مدل‌های تازه نسبت به شناسه‌های شناخته‌شده (برای گزارش رادار هفتگی). */
export function findNewModels(aaModels, knownIds) {
  const known = new Set(knownIds || []);
  return (aaModels || []).filter((m) => m.id && !known.has(m.id));
}
