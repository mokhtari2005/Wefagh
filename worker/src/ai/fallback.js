// مسیر تولید پاسخ: GPT اصلی، Gemini جایگزین و Groq مسیر پشتیبان نهایی.
import { generateOpenAIText, openaiConfigured } from './openai.js';
import { generateText, aiConfigured } from './gemini.js';
import { generateGroqText, groqConfigured } from './groq.js';
import { generateWorkersAIText, workersAiPrimaryEnabled } from './cloudflare.js';

const FAILOVER_CODES = new Set([
  'AI_NETWORK_ERROR', 'AI_PROVIDER_ERROR', 'AI_PROVIDER_BAD_RESPONSE',
  'AI_MODEL_UNAVAILABLE', 'AI_QUOTA', 'AI_NOT_CONFIGURED',
  'AI_KEY_REJECTED', 'AI_REJECTED', 'AI_EMPTY', 'AI_PROVIDER_TIMEOUT',
  'AI_ZERO_COST_PROVIDER_DISABLED', 'AI_ZERO_COST_PROVIDER_ERROR',
  'AI_ZERO_COST_EMPTY', 'AI_ZERO_COST_INVALID_JSON',
]);

/** نشانه‌های ظاهری Markdown را حذف می‌کند و متن، تیترها و شماره‌گذاری حقوقی را نگه می‌دارد. */
export function stripResponseFormatting(value) {
  if (typeof value !== 'string') return value;
  const normalized = value
    .replace(/\\r\\n/g, '\\n')
    .replace(/\\n/g, '\\n')
    .replace(/\\r/g, '\\n');
  return normalized
    .replace(/\\r/g, '')
    .replace(/^[ \\t]*(?:[-*_][ \\t]*){3,}$/gm, '')
    .replace(/^[ \\t]*#{1,6}[ \\t]*/gm, '')
    .replace(/^[ \\t]*[-*+][ \\t]+/gm, '')
    .replace(/\\*\\*(.*?)\\*\\*/gs, '$1')
    .replace(/__(.*?)__/gs, '$1')
    .replace(/(^|[\\s([{])\\*([^*\\n]+)\\*(?=$|[\\s)},.!?؛،:])/gm, '$1$2')
    .replace(/\\x60{1,3}/g, '')
    .replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)/g, '$1 ($2)')
    .replace(/[ \\t]+$/gm, '')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim();
}

/** سازگاری با پاک‌سازی پاسخ‌های Groq قبلی. */
export const stripGroqFormatting = stripResponseFormatting;

function cleanProviderResult(result) {
  if (!result || typeof result !== 'object') return result;
  const cleaned = { ...result };
  if (typeof cleaned.text === 'string') cleaned.text = stripResponseFormatting(cleaned.text);
  if (cleaned.data && typeof cleaned.data === 'object' && !Array.isArray(cleaned.data)) {
    cleaned.data = { ...cleaned.data };
    if (typeof cleaned.data.text === 'string') cleaned.data.text = stripResponseFormatting(cleaned.data.text);
  }
  return cleaned;
}

function retryable(error) {
  return FAILOVER_CODES.has(error?.code);
}

function textOnlyPrompt(prompt) {
  return (Array.isArray(prompt?.contents) ? prompt.contents : []).every((item) =>
    (Array.isArray(item?.parts) ? item.parts : []).every((part) =>
      part && typeof part.text === 'string' && Object.keys(part).every((key) => key === 'text')));
}

function withoutLiveSearch(prompt, provider) {
  const guidance = provider === 'groq'
    ? 'مسیر پشتیبان بدون جست‌وجوی زنده اینترنت است. فقط از مستندات تأییدشده‌ای که در متن زمینه ارائه شده و قواعد حقوقی قطعی و واقعاً شناخته‌شده حقوق ایران استفاده کن. شماره ماده، تبصره، رأی وحدت رویه، تاریخ، مهلت یا نقل‌قول را حدس نزن. اگر منبع قابل احراز در زمینه نیست، صریحاً عدم قطعیت را اعلام کن و از ساختن استناد خودداری کن.'
    : 'این مسیر پشتیبان داخلی نیز جست‌وجوی زنده اینترنت ندارد. فقط بر اساس مستندات تأییدشده ارائه‌شده در زمینه و قواعد حقوقی قطعی و واقعاً شناخته‌شده حقوق ایران پاسخ بده. شماره ماده، تبصره، رأی وحدت رویه، تاریخ، مهلت یا نقل‌قول را حدس نزن. در نبود منبع قابل احراز، عدم قطعیت را صریح اعلام کن.';
  return { ...prompt, system: [prompt?.system || '', guidance].filter(Boolean).join('\\n\\n') };
}

/**
 * زنجیره تولید پاسخ حقوقی: Gemini (با امکان Google Search در prompt) ← Groq ← Workers AI.
 * ارائه‌دهنده‌های پشتیبان فقط درخواست متنی را دریافت می‌کنند؛ محتوای فایل/داده چندرسانه‌ای
 * هرگز به Groq یا مسیر پشتیبان ثالث ارسال نمی‌شود.
 */
export async function generateTextWithFallback(env, prompt, {
  allowOpenAI = false,
  allowGroq = true,
  allowWorkersAI = true,
} = {}) {
  // این دستیار در حالت صفرهزینه است؛ کلیدهای سرویس فقط از Secretهای محیطی خوانده می‌شوند.
  // Gemini فقط وقتی فعال است که مدیر محیط، استفاده از سهمیه رایگان را صریحاً تأیید کرده باشد.
  let geminiError = null;
  if (env?.GEMINI_FREE_TIER_CONFIRMED === 'true' && aiConfigured(env)) {
    try {
      const result = await generateText(env, {
        ...prompt,
        allowModelFallback: true,
        // ابزار جست‌وجوی گوگل فقط در صورت درخواست صریح فراخوانی می‌شود.
        useGoogleSearch: prompt?.useGoogleSearch === true,
      });
      return cleanProviderResult({ ...result, provider: 'gemini' });
    } catch (error) {
      geminiError = error;
      if (!retryable(error)) throw error;
      console.error(JSON.stringify({ where: 'ai.failover', from: 'gemini', to: 'groq', reason: error.code || 'GEMINI_FAILED' }));
    }
  } else {
    geminiError = Object.assign(new Error('AI_GEMINI_FREE_TIER_NOT_ENABLED'), {
      code: 'AI_NOT_CONFIGURED', status: 503,
    });
  }

  const canUseRemoteFallback = textOnlyPrompt(prompt);
  let groqError = null;
  if (allowGroq && canUseRemoteFallback && groqConfigured(env)) {
    try {
      const result = cleanProviderResult(await generateGroqText(env, withoutLiveSearch(prompt, 'groq')));
      console.info(JSON.stringify({ where: 'ai.failover', provider: 'groq', outcome: 'success', model: result?.model || 'unknown' }));
      return { ...result, provider: 'groq', fallbackFrom: 'gemini', fallbackReason: geminiError?.code || 'GEMINI_UNAVAILABLE' };
    } catch (error) {
      groqError = error;
      console.error(JSON.stringify({
        where: 'ai.failover', from: 'groq', to: 'cloudflare',
        reason: /^[A-Z][A-Z0-9_]{1,39}$/.test(String(error?.code || '')) ? error.code : 'GROQ_FAILED',
      }));
    }
  }

  if (allowWorkersAI && canUseRemoteFallback && workersAiPrimaryEnabled(env)) {
    try {
      const result = cleanProviderResult(await generateWorkersAIText(env, withoutLiveSearch(prompt, 'cloudflare')));
      return {
        ...result, provider: 'cloudflare',
        fallbackFrom: groqError ? 'groq' : 'gemini',
        fallbackReason: groqError?.code || geminiError?.code || 'PRIMARY_UNAVAILABLE',
      };
    } catch (cloudflareError) {
      console.error(JSON.stringify({
        where: 'ai.failover', provider: 'cloudflare', outcome: 'failed',
        code: /^[A-Z][A-Z0-9_]{1,39}$/.test(String(cloudflareError?.code || '')) ? cloudflareError.code : 'CLOUDFLARE_FAILED',
      }));
      if (geminiError && typeof geminiError === 'object') {
        geminiError.details = {
          ...(geminiError.details || {}),
          fallbackProvider: groqError ? 'groq+cloudflare' : 'cloudflare',
          fallbackCode: groqError?.code || cloudflareError?.code || 'FALLBACK_FAILED',
        };
      }
      throw geminiError || groqError || cloudflareError;
    }
  }

  if (geminiError && typeof geminiError === 'object' && groqError) {
    geminiError.details = {
      ...(geminiError.details || {}),
      fallbackProvider: 'groq',
      fallbackCode: groqError.code || 'GROQ_FAILED',
      ...(groqError.status ? { fallbackStatus: groqError.status } : {}),
    };
  }
  throw geminiError || groqError || Object.assign(new Error('AI_NOT_AVAILABLE'), { code: 'AI_NOT_CONFIGURED', status: 503 });
}
