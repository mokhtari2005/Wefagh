// مسیر عمومی ابزارهای سایت؛ زنجیره اختصاصی دستیار حقوقی در همین ماژول جداگانه تعریف شده است.
import { generateOpenAIText, openaiConfigured } from './openai.js';
import { AiError, generateText, aiConfigured, modelIds } from './gemini.js';
import { generateGroqText, groqConfigured } from './groq.js';
import { generateWorkersAIText, workersAiPrimaryEnabled } from './cloudflare.js';
import { markLegalSearchQuotaCooldown } from './legal-search.js';
import { recordAiProviderFailure } from '../diagnostics.js';

const FAILOVER_CODES = new Set([
  'AI_NETWORK_ERROR', 'AI_PROVIDER_ERROR', 'AI_PROVIDER_BAD_RESPONSE',
  'AI_MODEL_UNAVAILABLE', 'AI_QUOTA', 'AI_NOT_CONFIGURED',
  'AI_KEY_REJECTED', 'AI_REJECTED', 'AI_EMPTY', 'AI_PROVIDER_TIMEOUT',
]);

// دستیار حقوقی فقط هنگام اختلال موقت در تولید پاسخ به ارائه‌دهنده بعدی منتقل می‌شود.
const LEGAL_GEMINI_FAILOVER_CODES = new Set([
  'AI_NETWORK_ERROR', 'AI_PROVIDER_ERROR', 'AI_PROVIDER_BAD_RESPONSE',
  'AI_MODEL_UNAVAILABLE', 'AI_QUOTA', 'AI_PROVIDER_TIMEOUT',
]);
const LEGAL_GROQ_FAILOVER_CODES = new Set([
  'GROQ_NETWORK_ERROR', 'GROQ_TIMEOUT', 'GROQ_QUOTA', 'GROQ_PROVIDER_ERROR',
]);

/** نشانه‌های ظاهری Markdown را حذف می‌کند و متن، تیترها و شماره‌گذاری حقوقی را نگه می‌دارد. */
export function stripResponseFormatting(value) {
  if (typeof value !== 'string') return value;
  const normalized = value
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n');
  return normalized
    .replace(/\r/g, '')
    .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, '')
    .replace(/^[ \t]*#{1,6}[ \t]*/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '')
    .replace(/\*\*(.*?)\*\*/gs, '$1')
    .replace(/__(.*?)__/gs, '$1')
    .replace(/(^|[\s([{])\*([^*\n]+)\*(?=$|[\s)},.!?؛،:])/gm, '$1$2')
    .replace(/\x60{1,3}/g, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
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

/**
 * GPT در صورت وجود Secret، مسیر اصلی است. فایل‌های دارای inlineData عمداً به GPT
 * ارسال نمی‌شوند و برای حفظ سازگاری پردازش پیوست، مستقیماً به Gemini می‌روند.
 */
function textOnlyPrompt(prompt) {
  return (Array.isArray(prompt?.contents) ? prompt.contents : []).every((item) =>
    (Array.isArray(item?.parts) ? item.parts : []).every((part) =>
      part && typeof part.text === 'string' && Object.keys(part).every((key) => key === 'text')));
}

function withoutLiveSearch(prompt, provider) {
  // نتایج جست‌وجوی زنده‌ای که در مرحلهٔ تحقیق به دست آمده و در متن زمینه آمده است، در اختیار این مسیر هم هست؛
  // فقط جست‌وجوی زنده اینترنت ندارد. پس نتیجهٔ جست‌وجو را می‌تواند به کار ببرد، با همان قیدها: فقط موردی که متن صفحه رسمی آن بازیابی شده معتبر است و منبع ثانویه فقط سرنخ است.
  const guidance = provider === 'groq'
    ? 'مسیر پشتیبان جست‌وجوی زنده اینترنت ندارد؛ اما نتایج جست‌وجوی زندهٔ مرحلهٔ تحقیق، اگر در متن زمینه آمده باشد، در اختیارت است و می‌توانی از آن استفاده کنی. فقط از مستندات تأییدشده‌ای که در متن زمینه ارائه شده و قواعد حقوقی قطعی و واقعاً شناخته‌شده حقوق ایران استفاده کن. شماره ماده، تبصره، رأی وحدت رویه، تاریخ، مهلت یا نقل‌قول را حدس نزن. اگر منبع قابل احراز در زمینه نیست، صریحاً عدم قطعیت را اعلام کن و از ساختن استناد خودداری کن.'
    : 'این مسیر پشتیبان داخلی نیز جست‌وجوی زنده اینترنت ندارد؛ اما نتایج جست‌وجوی زندهٔ مرحلهٔ تحقیق، اگر در متن زمینه آمده باشد، در اختیارت است و می‌توانی از آن استفاده کنی. فقط بر اساس مستندات تأییدشده ارائه‌شده در زمینه و قواعد حقوقی قطعی و واقعاً شناخته‌شده حقوق ایران پاسخ بده. شماره ماده، تبصره، رأی وحدت رویه، تاریخ، مهلت یا نقل‌قول را حدس نزن. در نبود منبع قابل احراز، عدم قطعیت را صریح اعلام کن.';
  return { ...prompt, system: [prompt?.system || '', guidance].filter(Boolean).join('\n\n') };
}

/** زنجیره اختصاصی دستیار حقوقی: Gemini رایگان، Groq رایگان، سپس Workers AI. */
async function generateLegalAssistantTextWithFallback(env, prompt, {
  allowGroq = true,
  allowWorkersAI = true,
} = {}) {
  // برخی مسیرها (پاسخ آموزشی اختبار) مدل رایگان مشخصی می‌خواهند؛ همچنان فقط مدل‌های فهرست رایگان مجازند.
  const model = prompt?.model || env?.GEMINI_TEXT_MODEL || 'gemini-3.5-flash-lite';
  const freeGeminiModel = ['gemini-2.5-flash-lite', 'gemini-3.5-flash-lite'].includes(model);
  let geminiError = null;
  if (env?.GEMINI_FREE_TIER_CONFIRMED === 'true' && freeGeminiModel && aiConfigured(env)) {
    try {
      const result = await generateText(env, {
        ...prompt,
        allowModelFallback: false,
        useGoogleSearch: prompt?.useGoogleSearch === true,
      });
      return cleanProviderResult({ ...result, provider: 'gemini' });
    } catch (searchOrGenerationError) {
      geminiError = searchOrGenerationError;
      if (searchOrGenerationError?.code === 'AI_QUOTA' || searchOrGenerationError?.status === 429) {
        await markLegalSearchQuotaCooldown(env, searchOrGenerationError.code || 'AI_QUOTA');
      }

      // شکست Google Search نباید Gemini را از پاسخ‌گویی محروم کند.
      // همان مدل اصلی را یک بار بدون ابزار جست‌وجو اجرا می‌کنیم؛ فقط اگر خود تولید پاسخ هم
      // ناموفق باشد، زنجیره به Groq و سپس Workers AI منتقل می‌شود.
      if (prompt?.useGoogleSearch === true && LEGAL_GEMINI_FAILOVER_CODES.has(searchOrGenerationError?.code)) {
        try {
          const result = await generateText(env, {
            ...prompt,
            allowModelFallback: false,
            useGoogleSearch: false,
          });
          console.warn(JSON.stringify({
            where: 'ai.legal_search',
            provider: 'gemini',
            outcome: 'search_unavailable_answered_without_search',
            reason: searchOrGenerationError.code,
          }));
          return cleanProviderResult({
            ...result,
            provider: 'gemini',
            searchUnavailable: true,
          });
        } catch (generationError) {
          geminiError = generationError;
        }
      }

      if (!LEGAL_GEMINI_FAILOVER_CODES.has(geminiError?.code)) throw geminiError;
      console.error(JSON.stringify({ where: 'ai.failover', from: 'gemini', to: 'groq', reason: geminiError.code }));
      await recordAiProviderFailure(env, { provider: 'gemini', error: geminiError, fallbackTo: 'groq' });
    }
  } else {
    geminiError = new AiError('AI_NOT_CONFIGURED', 503);
  }

  const canUseRemoteFallback = textOnlyPrompt(prompt);
  let groqError = null;
  if (allowGroq && canUseRemoteFallback && env?.GROQ_FREE_TIER_CONFIRMED === 'true' && groqConfigured(env)) {
    try {
      const result = cleanProviderResult(await generateGroqText(env, withoutLiveSearch(prompt, 'groq')));
      console.info(JSON.stringify({ where: 'ai.failover', provider: 'groq', outcome: 'success', model: result?.model || 'unknown' }));
      return { ...result, provider: 'groq', fallbackFrom: 'gemini', fallbackReason: geminiError?.code || 'GEMINI_UNAVAILABLE' };
    } catch (error) {
      groqError = error;
      console.error(JSON.stringify({
        where: 'ai.failover', from: 'groq',
        reason: /^[A-Z][A-Z0-9_]{1,39}$/.test(String(error?.code || '')) ? error.code : 'GROQ_FAILED',
      }));
      if (!LEGAL_GROQ_FAILOVER_CODES.has(error?.code)) throw error;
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
  throw geminiError || groqError || new AiError('AI_NOT_CONFIGURED', 503);
}
/**
 * تولید متن عمومی سایت؛ زنجیره اختصاصی Gemini→Groq→Workers AI فقط برای دستیار حقوقی فعال است
 * تا رفتار موت‌کورت، گفتار و سایر ابزارهای موجود بدون تغییر بماند.
 */
export async function generateTextWithFallback(env, prompt, options = {}) {
  if (options.legalAssistantChain === true) {
    return generateLegalAssistantTextWithFallback(env, prompt, options);
  }
  const { allowOpenAI = true, allowGroq = true } = options;

  // سایر ابزارهای سایت در حالت صفرهزینه همچنان از Workers AI استفاده می‌کنند؛ زنجیره Gemini فقط برای دستیار حقوقی است.
  if (env?.AI_BILLING_MODE === 'zero') {
    if (!workersAiPrimaryEnabled(env)) {
      throw Object.assign(new Error('AI_ZERO_COST_PROVIDER_DISABLED'), { code: 'AI_ZERO_COST_PROVIDER_DISABLED', status: 503 });
    }
    try {
      return cleanProviderResult(await generateWorkersAIText(env, prompt));
    } catch (primaryError) {
      const retryableZeroCost = new Set(['AI_PROVIDER_TIMEOUT', 'AI_ZERO_COST_PROVIDER_ERROR', 'AI_ZERO_COST_EMPTY', 'AI_ZERO_COST_INVALID_JSON']);
      if (!allowGroq || !groqConfigured(env) || !retryableZeroCost.has(primaryError?.code)) throw primaryError;
      console.error(JSON.stringify({ where: 'ai.failover', from: 'cloudflare', to: 'groq', reason: primaryError.code }));
      await recordAiProviderFailure(env, { provider: 'cloudflare', error: primaryError, fallbackTo: 'groq' });
      try {
        const result = cleanProviderResult(await generateGroqText(env, prompt));
        console.info(JSON.stringify({ where: 'ai.failover', provider: 'groq', outcome: 'success', model: result?.model || 'unknown' }));
        return { ...result, fallbackFrom: 'cloudflare', fallbackReason: primaryError.code };
      } catch (fallbackError) {
        const code = typeof fallbackError?.code === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/.test(fallbackError.code) ? fallbackError.code : 'GROQ_FAILED';
        console.error(JSON.stringify({ where: 'ai.failover', provider: 'groq', outcome: 'failed', code }));
        throw primaryError;
      }
    }
  }

  let openaiFailure = null;
  if (allowOpenAI && openaiConfigured(env)) {
    try {
      return cleanProviderResult(await generateOpenAIText(env, prompt));
    } catch (error) {
      if (!retryable(error)) throw error;
      openaiFailure = error;
      console.error(JSON.stringify({ where: 'ai.failover', from: 'openai', to: 'gemini', reason: error.code || 'OPENAI_FAILED' }));
    }
  }

  try {
    const result = await generateText(env, prompt);
    return {
      ...result,
      provider: 'gemini',
      ...(openaiFailure ? { fallbackFrom: 'openai', fallbackReason: openaiFailure.code || 'OPENAI_FAILED' } : {}),
      ...(!allowOpenAI ? { fallbackFrom: 'attachments' } : {}),
    };
  } catch (geminiError) {
    if (!allowGroq || !groqConfigured(env) || !retryable(geminiError)) throw geminiError;
    console.error(JSON.stringify({ where: 'ai.failover', from: 'gemini', to: 'groq', reason: geminiError.code || 'GEMINI_FAILED' }));
    await recordAiProviderFailure(env, { provider: 'gemini', error: geminiError, fallbackTo: 'groq' });
    try {
      const result = cleanProviderResult(await generateGroqText(env, prompt));
      console.info(JSON.stringify({ where: 'ai.failover', provider: 'groq', outcome: 'success', model: result?.model || 'unknown' }));
      return {
        ...result,
        fallbackFrom: openaiFailure ? 'openai' : 'gemini',
        fallbackReason: openaiFailure ? (openaiFailure.code || 'OPENAI_FAILED') : (geminiError.code || 'GEMINI_FAILED'),
      };
    } catch (fallbackError) {
      const code = typeof fallbackError?.code === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/.test(fallbackError.code) ? fallbackError.code : 'GROQ_FAILED';
      const status = Number.isInteger(fallbackError?.status) ? fallbackError.status : undefined;
      console.error(JSON.stringify({ where: 'ai.failover', provider: 'groq', outcome: 'failed', code, ...(status ? { status } : {}) }));
      if (geminiError && typeof geminiError === 'object') {
        geminiError.details = {
          ...(geminiError.details || {}),
          fallbackProvider: 'groq',
          fallbackCode: code,
          ...(status ? { fallbackStatus: status } : {}),
          ...(openaiFailure ? { primaryProvider: 'openai', primaryCode: openaiFailure.code || 'OPENAI_FAILED' } : {}),
        };
      }
      throw geminiError;
    }
  }
}
