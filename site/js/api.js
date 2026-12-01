// فراخوانی API. همهٔ درخواست‌ها هم‌مبدأ هستند (/api) و کوکی همراه‌شان می‌شود.

// فقط نام‌های شناخته‌شدهٔ خطا برای عیب‌یابی برگردانده می‌شوند؛ پیام خام ممکن است دادهٔ حساس داشته باشد.
function safeFetchErrorType(error) {
  const name = error && typeof error.name === 'string' ? error.name : '';
  return ['TypeError', 'AbortError', 'NetworkError', 'SecurityError'].includes(name) ? name : 'OtherError';
}

async function probeApiHealth() {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 4000);
  try {
    const response = await fetch('/api/health', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    });
    return { status: response.ok ? 'reachable' : 'http_error', httpStatus: response.status };
  } catch {
    return { status: timedOut ? 'timeout' : 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFailure(error, timedOut, path, probe = true) {
  const result = {
    status: 0,
    ok: false,
    data: null,
    networkError: true,
    timeoutError: timedOut,
    networkErrorType: safeFetchErrorType(error),
  };
  // فقط پس از شکست اتصال دستیار، یک GET بی‌هزینه و بدون دادهٔ پرونده برای سنجش دسترسی API اجرا می‌شود.
  if (probe && path === '/api/ai/assistant' && !timedOut) result.apiProbe = await probeApiHealth();
  return result;
}

// قطع منقطع اتصال (TypeError) با چند تلاش مجدد کوتاه جبران می‌شود؛ تایم‌اوت و خطای HTTP تکرار نمی‌شوند.
function isRetryableNetworkFailure(result) {
  return Boolean(result?.networkError) && !result.timeoutError && result.networkErrorType === 'TypeError';
}

async function withNetworkRetries(run, networkRetries) {
  let result = await run(networkRetries === 0);
  for (let i = 0; i < networkRetries && isRetryableNetworkFailure(result); i += 1) {
    await new Promise(resolve => setTimeout(resolve, 800 * (i + 1)));
    result = await run(i === networkRetries - 1);
  }
  return result;
}

export function postJson(path, payload, { timeoutMs = 15000, networkRetries = 0 } = {}) {
  return withNetworkRetries(lastAttempt => postJsonOnce(path, payload, timeoutMs, lastAttempt), networkRetries);
}

async function postJsonOnce(path, payload, timeoutMs, probe) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload ?? {}),
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, ok: res.ok, data, url: res.url, redirected: res.redirected, allow: res.headers.get('allow'), contentType: res.headers.get('content-type') };
  } catch (error) {
    return await fetchFailure(error, timedOut, path, probe);
  } finally {
    clearTimeout(timer);
  }
}

/** ارسال FormData (فایل‌ها). هدر Content-Type را مرورگر با مرز (boundary) خودش می‌گذارد. */
export function postForm(path, formData, { timeoutMs = 60000, networkRetries = 0 } = {}) {
  return withNetworkRetries(lastAttempt => postFormOnce(path, formData, timeoutMs, lastAttempt), networkRetries);
}

async function postFormOnce(path, formData, timeoutMs, probe) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      body: formData,
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, ok: res.ok, data };
  } catch (error) {
    return fetchFailure(error, timedOut, undefined, probe);
  } finally {
    clearTimeout(timer);
  }
}

/** درصد پیشرفت بارگذاری (۰ تا ۱۰۰)؛ ورودی نامعتبر صفر برمی‌گرداند. */
export function uploadPercent(loaded, total) {
  if (!Number.isFinite(loaded) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((loaded / total) * 100)));
}

/**
 * ارسال FormData با گزارش پیشرفت آپلود. fetch پیشرفت بارگذاری نمی‌دهد، پس از
 * XMLHttpRequest استفاده می‌شود؛ شکل پاسخ با postForm یکی است.
 */
export function postFormWithProgress(path, formData, { timeoutMs = 60000, onProgress } = {}) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; xhr.abort(); }, timeoutMs);
    const finish = (result) => { clearTimeout(timer); resolve(result); };
    xhr.open('POST', path, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.addEventListener('progress', (event) => {
      if (typeof onProgress === 'function' && event.lengthComputable) {
        onProgress({ loaded: event.loaded, total: event.total, percent: uploadPercent(event.loaded, event.total) });
      }
    });
    xhr.addEventListener('load', () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { data = null; }
      finish({ status: xhr.status, ok: xhr.status >= 200 && xhr.status < 300, data });
    });
    xhr.addEventListener('error', () => finish({ status: 0, ok: false, data: null, networkError: true, timeoutError: false, networkErrorType: 'OtherError' }));
    xhr.addEventListener('abort', () => finish({ status: 0, ok: false, data: null, networkError: true, timeoutError: timedOut, networkErrorType: 'AbortError' }));
    xhr.send(formData);
  });
}

// سقف‌های مسیر استریمِ دارای پیوست (واقعهٔ ۰۰:۵۳، ۲ دسامبر ۲۰۲۶): تایم‌اوت ۶۵ ثانیه‌ایِ
// مسیر غیراستریم، زمانِ آپلودِ فایلِ ۳٫۳ مگابایتی را هم می‌خورد و پیش از آنکه سرور
// اصلاً شروع کند می‌سوخت. پس بودجهٔ پاسخ از بودجهٔ آپلود جداست: تایمرِ پاسخ
// (کل و بیکاری) فقط پس از کامل‌شدن آپلود شروع می‌شود.
export const STREAM_UPLOAD_TIMEOUT_MS = 180_000;
export const STREAM_TOTAL_TIMEOUT_MS = 180_000;
export const STREAM_IDLE_TIMEOUT_MS = 45_000;

/**
 * پارسِر تدریجی SSE: تکه‌های متنِ رسیده را می‌گیرد و به‌ازای هر رویداد کامل،
 * `onEvent(type, parsed)` را صدا می‌زند؛ `parsed` همان JSON داخل `data:` است
 * (در صورت نامعتبر بودن JSON، null). رویدادِ بدون داده نادیده گرفته می‌شود.
 * با `createSseParser` در `assistant.js` هم همین پارسِر برای مسیر fetch به‌کار می‌رود.
 */
export function createSseParser(onEvent) {
  let buffer = '';
  let eventType = '';
  let dataLines = [];
  const dispatch = () => {
    const data = dataLines.join('\n');
    const type = eventType || 'message';
    dataLines = [];
    eventType = '';
    if (!data) return;
    let parsed = null;
    try { parsed = JSON.parse(data); } catch { parsed = null; }
    if (typeof onEvent === 'function') onEvent(type, parsed, data);
  };
  const feedLine = (line) => {
    if (line === '') { dispatch(); return; }
    if (line.startsWith('event:')) eventType = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
  };
  return {
    push(chunk) {
      buffer += String(chunk ?? '');
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        feedLine(buffer.slice(0, idx).replace(/\r$/, ''));
        buffer = buffer.slice(idx + 1);
      }
    },
    flush() {
      if (!buffer.trim()) return;
      for (const line of buffer.split('\n')) feedLine(line.replace(/\r$/, ''));
      buffer = '';
      dispatch();
    },
  };
}

/**
 * ارسال FormData به endpoint استریم (SSE) با XHR تا هم پیشرفت آپلود حفظ شود و
 * هم پاسخ تدریجی خوانده شود. تایمرها جدا هستند:
 * - `uploadTimeoutMs`: فقط آپلود؛ اگر بدنه کامل فرستاده نشود، قطع می‌شود.
 * - `totalTimeoutMs` / `idleTimeoutMs`: فقط پاسخ؛ از لحظهٔ کامل‌شدن آپلود
 *   شروع می‌شوند، نه از لحظهٔ `send()` — پس آپلودِ کند، بودجهٔ پاسخ را نمی‌سوزاند.
 * شکل نتیجه: `{ ok, status, data, streamFailedBeforeDelta, timeoutError,
 * networkError, stage }`؛ ‏`stage` برابر `'upload'` یا `'response'` است و
 * `data` همان payload رویداد `done` (یا `{ error }` رویداد `error`) است.
 * اگر سرور پیش از نخستین تکه با JSON خطا جواب دهد (مثلاً ۴۲۹ سهمیه)، همان
 * `data.error` برمی‌گردد و `streamFailedBeforeDelta` نمی‌شود تا فراخواننده
 * خطا را مستقیم نشان دهد، نه اینکه بی‌دلیل fallback بزند.
 */
export function postFormStreamWithProgress(path, formData, {
  uploadTimeoutMs = STREAM_UPLOAD_TIMEOUT_MS,
  totalTimeoutMs = STREAM_TOTAL_TIMEOUT_MS,
  idleTimeoutMs = STREAM_IDLE_TIMEOUT_MS,
  onUploadProgress,
  onEvent,
} = {}) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let stage = 'upload';
    let timedOut = false;
    let timeoutStage = '';
    let seenLength = 0;
    let gotDelta = false;
    let donePayload = null;
    let streamErrorCode = null;
    let settled = false;
    const parser = createSseParser((type, parsed) => {
      if (type === 'delta') gotDelta = true;
      if (type === 'done' && parsed && typeof parsed === 'object') donePayload = parsed;
      if (type === 'error') streamErrorCode = typeof parsed?.error === 'string' ? parsed.error : 'AI_UNAVAILABLE';
      if (typeof onEvent === 'function') onEvent(type, parsed);
    });
    let uploadTimer = null;
    let totalTimer = null;
    let idleTimer = null;
    const clearTimers = () => {
      if (uploadTimer) clearTimeout(uploadTimer);
      if (totalTimer) clearTimeout(totalTimer);
      if (idleTimer) clearTimeout(idleTimer);
      uploadTimer = totalTimer = idleTimer = null;
    };
    const abortWithTimeout = (which) => {
      timedOut = true;
      timeoutStage = which;
      xhr.abort();
    };
    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => abortWithTimeout('response'), idleTimeoutMs);
    };
    const startResponseTimers = () => {
      if (stage !== 'upload') return;
      stage = 'response';
      if (uploadTimer) clearTimeout(uploadTimer);
      uploadTimer = null;
      totalTimer = setTimeout(() => abortWithTimeout('response'), totalTimeoutMs);
      resetIdle();
    };
    const readNewText = () => {
      let text = '';
      try { text = xhr.responseText || ''; } catch { text = ''; }
      if (text.length > seenLength) {
        const chunk = text.slice(seenLength);
        seenLength = text.length;
        parser.push(chunk);
      }
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimers();
      resolve(result);
    };
    uploadTimer = setTimeout(() => abortWithTimeout('upload'), uploadTimeoutMs);
    xhr.open('POST', path, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'text/event-stream');
    xhr.upload.addEventListener('progress', (event) => {
      if (typeof onUploadProgress === 'function' && event.lengthComputable) {
        onUploadProgress({ loaded: event.loaded, total: event.total, percent: uploadPercent(event.loaded, event.total) });
      }
    });
    xhr.upload.addEventListener('load', () => startResponseTimers());
    xhr.addEventListener('progress', () => {
      // اگر پاسخ پیش از رویداد load آپلود رسید، همان‌جا بودجهٔ پاسخ شروع می‌شود.
      startResponseTimers();
      readNewText();
      resetIdle();
    });
    xhr.addEventListener('load', () => {
      readNewText();
      parser.flush();
      const okStatus = xhr.status >= 200 && xhr.status < 300;
      if (!okStatus) {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch { data = null; }
        if (data?.error) return finish({ status: xhr.status, ok: false, data, streamFailedBeforeDelta: false, timeoutError: false, networkError: false, stage });
        return finish({ status: xhr.status, ok: false, data: null, streamFailedBeforeDelta: true, timeoutError: false, networkError: false, stage });
      }
      if (donePayload) return finish({ status: xhr.status, ok: true, data: donePayload, streamFailedBeforeDelta: false, timeoutError: false, networkError: false, stage, gotDelta });
      if (streamErrorCode) return finish({ status: xhr.status, ok: false, data: { error: streamErrorCode }, streamFailedBeforeDelta: false, timeoutError: false, networkError: false, stage, gotDelta });
      if (gotDelta) return finish({ status: xhr.status, ok: false, data: { error: 'AI_UNAVAILABLE' }, streamFailedBeforeDelta: false, timeoutError: false, networkError: false, stage, gotDelta });
      return finish({ status: xhr.status, ok: false, data: null, streamFailedBeforeDelta: true, timeoutError: false, networkError: false, stage, gotDelta });
    });
    xhr.addEventListener('error', () => finish({ status: 0, ok: false, data: null, networkError: true, timeoutError: false, networkErrorType: 'OtherError', streamFailedBeforeDelta: !gotDelta, stage, gotDelta }));
    xhr.addEventListener('abort', () => finish({ status: 0, ok: false, data: null, networkError: true, timeoutError: timedOut, networkErrorType: 'AbortError', streamFailedBeforeDelta: !gotDelta, stage: timeoutStage || stage, gotDelta }));
    xhr.send(formData);
  });
}

export async function getJson(path, { timeoutMs = 15000 } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    const res = await fetch(path, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, ok: res.ok, data };
  } catch (error) {
    return fetchFailure(error, timedOut);
  } finally {
    clearTimeout(timer);
  }
}

export async function getHealth() {
  const res = await getJson('/api/health');
  return res.ok ? res.data : null;
}

/** PATCH/DELETE با همان قرارداد پاسخ getJson/postJson. */
export async function sendJson(method, path, payload, { timeoutMs = 15000 } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    const init = {
      method,
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    };
    if (payload !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(payload);
    }
    const res = await fetch(path, init);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, ok: res.ok, data };
  } catch (error) {
    return fetchFailure(error, timedOut);
  } finally {
    clearTimeout(timer);
  }
}
