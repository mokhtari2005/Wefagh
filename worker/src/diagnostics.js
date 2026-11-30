// ثبت امن خطاهای عملیاتی و نمایش آن‌ها فقط برای مدیر مجاز.
import { json, readJsonBody } from './http.js';
import { requireAdmin } from './admin.js';

const CATEGORIES = new Set(['api', 'network', 'javascript', 'promise']);
const COMPONENTS = new Set(['site', 'auth', 'academy', 'assistant', 'calculator', 'regional-map', 'voice-typing', 'calendar', 'cases', 'media', 'unknown']);
const ROUTE_RE = /^\/[a-zA-Z0-9/_.-]{0,100}$/;
const CODE_RE = /^[A-Z0-9_:-]{1,48}$/;

function cleanRoute(value) {
  const route = typeof value === 'string' ? value.split('?')[0].split('#')[0] : '/';
  return ROUTE_RE.test(route) ? route : '/';
}
function cleanCode(value) {
  const code = typeof value === 'string' ? value.toUpperCase() : 'UNKNOWN';
  return CODE_RE.test(code) ? code : 'UNKNOWN';
}
async function fingerprint(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** پیام خطا را برای ثبت عیب‌یابی پاک‌سازی می‌کند: بدون ایمیل، توکن یا رشتهٔ بلند و حداکثر ۱۶۰ نویسه. */
export function sanitizeFaultMessage(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[^\s@]+@[^\s@]+/g, '[email]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[token]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

/** ثبت بهترین‌تلاش خطای ۵۰۰ سمت سرور؛ هیچ‌گاه خودش خطا برنمی‌گرداند. */
export async function recordServerFault(env, { route, error }) {
  try {
    if (!env?.DB) return;
    const safeRoute = cleanRoute(route);
    const code = cleanCode(error?.name ? `FAULT_${error.name}` : 'FAULT_ERROR');
    const detail = sanitizeFaultMessage(error?.message);
    const key = await fingerprint(['server-fault', safeRoute, code, detail].join('|'));
    await env.DB.prepare(`INSERT INTO diagnostic_events (fingerprint, category, component, route, error_code, http_status, detail)
      VALUES (?1, 'api', 'auth', ?2, ?3, 500, ?4)
      ON CONFLICT(fingerprint) DO UPDATE SET
        occurrences = MIN(diagnostic_events.occurrences + 1, 1000000),
        last_seen = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
        status = CASE WHEN diagnostic_events.status = 'resolved' THEN 'open' ELSE diagnostic_events.status END,
        resolved_at = NULL`)
      .bind(key, safeRoute, code, detail).run();
  } catch {
    // ثبت عیب‌یابی نباید پاسخ اصلی را تغییر دهد.
  }
}


/** ثبت بهترین‌تلاش شکست یک مدل هوش مصنوعی و انتقال به مدل بعدی؛ بدون متن پرسش/پاسخ و بدون کلید. */
export async function recordAiProviderFailure(env, { provider, error, fallbackTo } = {}) {
  try {
    if (!env?.DB) return;
    const rawCode = /^[A-Z][A-Z0-9_]{1,39}$/.test(String(error?.code || '')) ? error.code : 'FAILED';
    const code = cleanCode(`AI_${String(provider || 'MODEL').toUpperCase()}_${rawCode}`.slice(0, 48));
    const status = Number.isInteger(error?.status) ? error.status : 503;
    const detail = sanitizeFaultMessage(`${provider || 'model'} → ${fallbackTo || 'بدون جایگزین'}${error?.message && error.message !== rawCode ? ` · ${error.message}` : ''}`);
    const key = await fingerprint(['ai-provider', provider, code, status, fallbackTo].join('|'));
    await env.DB.prepare(`INSERT INTO diagnostic_events (fingerprint, category, component, route, error_code, http_status, detail)
      VALUES (?1, 'api', 'assistant', '/ai/provider', ?2, ?3, ?4)
      ON CONFLICT(fingerprint) DO UPDATE SET
        occurrences = MIN(diagnostic_events.occurrences + 1, 1000000),
        last_seen = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
        status = CASE WHEN diagnostic_events.status = 'resolved' THEN 'open' ELSE diagnostic_events.status END,
        resolved_at = NULL`)
      .bind(key, code, status, detail).run();
  } catch {
    // ثبت عیب‌یابی نباید پاسخ اصلی را تغییر دهد.
  }
}

/** ثبت گزارش فنی دستیار بدون متن سؤال، پاسخ، محتوای فایل یا شناسه کاربر. */
export async function recordAssistantAudit(env, audit = {}) {
  try {
    if (!env?.DB) return;
    const safeSources = (Array.isArray(audit.webResearch?.sources) ? audit.webResearch.sources : []).slice(0, 12).map((source) => ({
      title: String(source?.title || 'منبع بدون عنوان').slice(0, 240),
      url: typeof source?.uri === 'string' && /^https:\/\//i.test(source.uri) ? source.uri.slice(0, 1200) : '',
      domain: String(source?.domain || '').slice(0, 120),
      pageTextStatus: String(source?.pageTextStatus || 'not_retrieved').slice(0, 80),
    }));
    const safeArticles = (Array.isArray(audit.legalArticles) ? audit.legalArticles : []).slice(0, 20).map((item) => ({
      title: String(item?.lawTitle || '').slice(0, 240),
      article: String(item?.articleNumber || '').slice(0, 80),
      source: String(item?.sourceName || '').slice(0, 120),
    }));
    const safeAuthorities = (Array.isArray(audit.judicialAuthorities) ? audit.judicialAuthorities : []).slice(0, 12).map((item) => ({
      title: String(item?.lawTitle || '').slice(0, 240),
      number: String(item?.documentNumber || '').slice(0, 80),
      type: String(item?.lawTypeLabel || item?.lawType || '').slice(0, 80),
      source: String(item?.sourceName || '').slice(0, 120),
    }));
    const webStatus = String(audit.webResearch?.status || 'not_run').slice(0, 60);
    const routes = (Array.isArray(audit.webResearch?.routesTried) ? audit.webResearch.routesTried : []).slice(0, 12).map((v) => String(v).slice(0, 100));
    const sql = 'INSERT INTO assistant_audit_events ' +
      '(id, mode, result, provider, bank_status, web_status, web_routes_json, web_sources_json, ' +
      'law_matches_json, authority_matches_json, review_status, error_stage, error_code, duration_ms) ' +
      'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)';
    await env.DB.prepare(sql)
      .bind(crypto.randomUUID(), String(audit.mode || 'unknown').slice(0, 32),
        audit.result === 'error' ? 'error' : 'success', String(audit.provider || '').slice(0, 40),
        String(audit.bankStatus || 'unknown').slice(0, 40), webStatus,
        JSON.stringify(routes), JSON.stringify(safeSources), JSON.stringify(safeArticles), JSON.stringify(safeAuthorities),
        String(audit.reviewStatus || 'not_run').slice(0, 60), String(audit.errorStage || '').slice(0, 80),
        String(audit.errorCode || '').replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 60),
        Number.isFinite(audit.durationMs) ? Math.max(0, Math.min(180000, Math.round(audit.durationMs))) : null).run();
  } catch (error) {
    console.error(JSON.stringify({ where: 'assistant.audit.persist', error: error?.name || 'Error' }));
  }
}

/** ثبت بهترین‌تلاش مصرف هوش مصنوعی هر عضو به تفکیک بخش سایت؛ بدون متن سؤال یا پاسخ. */
export async function recordMemberAiUsage(env, userId, data) {
  try {
    if (!env?.DB || !userId) return;
    await env.DB.prepare(
      'INSERT INTO assistant_usage_events (user_id, feature, mode, provider, result, duration_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6)'
    ).bind(Number(userId), String(data.feature || 'assistant').slice(0, 32), String(data.mode || 'unknown').slice(0, 32),
      String(data.provider || '').slice(0, 40), data.result === 'error' ? 'error' : 'success',
      Number.isFinite(data.durationMs) ? Math.max(0, Math.min(180000, Math.round(data.durationMs))) : null).run();
  } catch (error) {
    console.error(JSON.stringify({ where: 'assistant.usage.persist', error: error?.name || 'Error' }));
  }
}

// پایش خودکار: رخدادهای فنی که دیگر تکرار نمی‌شوند را سیستم خودش می‌بندد؛ نیازی به ارجاع به مدیر نیست.
// ‏رخدادهای گذرا (شبکه، خطای موقت سرور) پس از ۶ ساعت بدون تکرار و بقیهٔ رخدادهای فنی پس از ۲۴ ساعت بدون تکرار بسته می‌شوند.
// گزارش‌های دستی (category = manual) را سیستم نمی‌بندد، چون متن آزاد دارند و نمی‌توان خودکار درستی رفع را سنجید.
const TRANSIENT_CODES = ['NETWORK_FAILURE', 'SERVER_ERROR', 'NETWORK', 'TIMEOUT'];

export async function autoTriageDiagnostics(env) {
  if (!env?.DB) return { resolved: 0 };
  try {
    const placeholders = TRANSIENT_CODES.map((_, i) => `?${i + 1}`).join(',');
    const result = await env.DB.prepare(`UPDATE diagnostic_events
      SET status = 'resolved', resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE status = 'open' AND category != 'manual' AND (
        (error_code IN (${placeholders}) AND julianday(last_seen) <= julianday('now', '-6 hours'))
        OR julianday(last_seen) <= julianday('now', '-24 hours'))`)
      .bind(...TRANSIENT_CODES).run();
    return { resolved: Number(result?.meta?.changes || 0) };
  } catch (error) {
    console.error(JSON.stringify({ where: 'diagnostics.auto_triage', error: error?.name || 'Error' }));
    return { resolved: 0 };
  }
}

/** توضیح فارسی علت محتمل و اقدام خودکار سیستم برای هر رخداد. */
export function describeAutoAction(item) {
  const code = String(item?.errorCode || '');
  const detail = String(item?.detail || '');
  if (item?.category === 'manual') return 'گزارش دستی ثبت شده و در فهرست پایش نگه داشته می‌شود.';
  if (/daily row read limit|D1_ERROR/i.test(detail)) return 'سقف مصرف روزانهٔ پایگاه داده پر شده بود؛ سیستم با بازنشانی روزانه و کش جست‌وجو خودش بازیابی می‌شود.';
  if (code === 'NETWORK_FAILURE' || code === 'NETWORK') return 'قطع گذرای ارتباط کاربر؛ مرورگر درخواست را خودکار تا دو بار دوباره می‌فرستد و در صورت عدم تکرار، سیستم گزارش را می‌بندد.';
  if (code.startsWith('FAULT_')) return 'خطای داخلی سرور ثبت و علت آن ذخیره شد؛ در صورت تکرار نشدن تا ۲۴ ساعت، سیستم خودش می‌بندد.';
  if (code === 'SERVER_ERROR') return 'خطای موقت پاسخ سرور؛ در صورت تکرار نشدن تا ۶ ساعت، سیستم خودش می‌بندد.';
  return 'تحت پایش خودکار؛ در صورت تکرار نشدن تا ۲۴ ساعت، سیستم خودش می‌بندد.';
}

export async function handleDiagnostics(request, env, path) {
  if (path === '/api/admin/assistant-audits') {
    if (request.method !== 'GET') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
    if (!env.DB) return json({ ok: false, error: 'DB_NOT_CONFIGURED' }, 503);
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    const result = await env.DB.prepare('SELECT id, mode, result, provider, bank_status AS bankStatus, ' +
      'web_status AS webStatus, web_routes_json AS webRoutesJson, web_sources_json AS webSourcesJson, ' +
      'law_matches_json AS lawMatchesJson, authority_matches_json AS authorityMatchesJson, ' +
      'review_status AS reviewStatus, error_stage AS errorStage, error_code AS errorCode, ' +
      'duration_ms AS durationMs, created_at AS createdAt FROM assistant_audit_events ORDER BY created_at DESC LIMIT 100').all();
    const parse = (value) => { try { return JSON.parse(value || '[]'); } catch { return []; } };
    const items = (result?.results || []).map((item) => ({
      ...item, webRoutes: parse(item.webRoutesJson), webSources: parse(item.webSourcesJson),
      lawMatches: parse(item.lawMatchesJson), authorityMatches: parse(item.authorityMatchesJson),
    }));
    return json({ ok: true, items });
  }
  if (path === '/api/admin/diagnostics/manual-report') {
    if (request.method !== 'POST') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST' });
    if (!env.DB) return json({ ok: false, error: 'DB_NOT_CONFIGURED' }, 503);
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    const body = parsed.body || {};
    const component = COMPONENTS.has(body.component) ? body.component : null;
    const description = typeof body.description === 'string'
      ? body.description.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200)
      : '';
    const route = cleanRoute(body.route);
    if (!component || description.length < 10) return json({ ok: false, error: 'VALIDATION_FAILED', hint: 'بخش مشکل را انتخاب کنید و توضیحی دست‌کم ۱۰ نویسه‌ای بنویسید.' }, 422);
    const key = await fingerprint(['manual', component, route, description].join('|'));
    try {
      await env.DB.prepare(`INSERT INTO diagnostic_events (fingerprint, category, component, route, error_code, detail)
        VALUES (?1, 'manual', ?2, ?3, 'MANUAL_REPORT', ?4)
        ON CONFLICT(fingerprint) DO UPDATE SET
          occurrences = MIN(diagnostic_events.occurrences + 1, 1000000),
          last_seen = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          status = 'open', resolved_at = NULL`)
        .bind(key, component, route, description).run();
      return json({ ok: true, accepted: true, fingerprint: key }, 202);
    } catch (error) {
      console.error(JSON.stringify({ where: 'diagnostics.manual-report', error: error?.name || 'Error' }));
      return json({ ok: false, error: 'SERVICE_UNAVAILABLE' }, 503);
    }
  }
  if (path === '/api/diagnostics/report') {
    if (request.method !== 'POST') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST' });
    if (!env.DB) return json({ ok: false, error: 'SERVICE_UNAVAILABLE' }, 503);
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    const body = parsed.body || {};
    const category = CATEGORIES.has(body.category) ? body.category : null;
    const component = COMPONENTS.has(body.component) ? body.component : 'unknown';
    const route = cleanRoute(body.route);
    const errorCode = cleanCode(body.errorCode);
    const httpStatus = Number.isInteger(body.httpStatus) && body.httpStatus >= 400 && body.httpStatus <= 599 ? body.httpStatus : null;
    if (!category) return json({ ok: false, error: 'VALIDATION_FAILED' }, 422);
    const key = await fingerprint([category, component, route, errorCode, httpStatus || 0].join('|'));
    try {
      await env.DB.prepare(`INSERT INTO diagnostic_events (fingerprint, category, component, route, error_code, http_status)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6)
        ON CONFLICT(fingerprint) DO UPDATE SET
          occurrences = CASE WHEN julianday(diagnostic_events.last_seen) <= julianday('now', '-30 seconds') THEN MIN(diagnostic_events.occurrences + 1, 1000000) ELSE diagnostic_events.occurrences END,
          last_seen = CASE WHEN julianday(diagnostic_events.last_seen) <= julianday('now', '-30 seconds') THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE diagnostic_events.last_seen END,
          status = CASE WHEN diagnostic_events.status = 'resolved' THEN 'open' ELSE diagnostic_events.status END,
          resolved_at = NULL`)
        .bind(key, category, component, route, errorCode, httpStatus).run();
      return json({ ok: true, accepted: true }, 202);
    } catch (error) {
      console.error(JSON.stringify({ where: 'diagnostics.persist', error: error?.name || 'Error' }));
      return json({ ok: false, error: 'SERVICE_UNAVAILABLE' }, 503);
    }
  }

  if (path === '/api/admin/diagnostics' || path === '/api/admin/diagnostics/resolve') {
    if (!env.DB) return json({ ok: false, error: 'DB_NOT_CONFIGURED' }, 503);
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    if (path.endsWith('/resolve')) {
      if (request.method !== 'POST') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST' });
      const parsed = await readJsonBody(request);
      if (parsed.error) return parsed.error;
      const key = typeof parsed.body?.fingerprint === 'string' ? parsed.body.fingerprint : '';
      if (!/^[a-f0-9]{64}$/.test(key)) return json({ ok: false, error: 'VALIDATION_FAILED' }, 422);
      await env.DB.prepare("UPDATE diagnostic_events SET status = 'resolved', resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE fingerprint = ?1").bind(key).run();
      return json({ ok: true });
    }
    if (request.method !== 'GET') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
    await autoTriageDiagnostics(env);
    const result = await env.DB.prepare(`SELECT fingerprint, category, component, route, error_code AS errorCode,
      http_status AS httpStatus, detail, occurrences, status, first_seen AS firstSeen, last_seen AS lastSeen, resolved_at AS resolvedAt
      FROM diagnostic_events ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, last_seen DESC LIMIT 150`).all();
    const items = (result?.results || []).map((item) => ({ ...item, autoAction: describeAutoAction(item) }));
    return json({ ok: true, items, openCount: items.filter((item) => item.status === 'open').length });
  }
  return null;
}
