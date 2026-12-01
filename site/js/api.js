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
