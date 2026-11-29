// تنظیم قابل‌کنترل ثبت‌نام؛ داده‌های شخصی همچنان فقط با حساب کاربری قابل دسترسی‌اند.
import { json, readJsonBody } from './http.js';
import { requireAdmin } from './admin.js';
import { currentUser } from './auth/routes.js';

export const TOOL_ACCESS = Object.freeze({
  assistant: 'دستیار هوشمند وکیل',
  voiceTyping: 'تایپ صوتی',
  mootCourt: 'تمرین دادرسی و موت‌کورت',
  calculators: 'محاسبه‌گرهای حقوقی',
  legalBank: 'بانک قوانین و مقررات',
  caseBank: 'بانک پرونده‌ها',
  ekhtebar: 'بانک سؤالات اختبار',
});

const TOOL_ACCESS_KEYS = Object.keys(TOOL_ACCESS);


const CLASSROOM_PROVIDERS = new Set(['jitsi', 'google_meet']);

async function selectedClassroomProvider(env) {
  if (!env.DB) return 'jitsi';
  try {
    const row = await env.DB.prepare("SELECT setting_value FROM app_settings WHERE setting_key = 'classroom_provider'").first();
    return CLASSROOM_PROVIDERS.has(row?.setting_value) ? row.setting_value : 'jitsi';
  } catch {
    return 'jitsi';
  }
}


export async function toolAccessSettings(env) {
  const settings = Object.fromEntries(TOOL_ACCESS_KEYS.map((key) => [key, false]));
  if (!env.DB) return settings;
  try {
    const rows = await env.DB.prepare("SELECT setting_key, setting_value FROM app_settings WHERE setting_key LIKE 'tool_access_%'").all();
    for (const row of rows?.results || []) {
      const key = row.setting_key.slice('tool_access_'.length);
      if (Object.hasOwn(settings, key)) settings[key] = row.setting_value === 'true';
    }
  } catch {}
  return settings;
}

export async function toolAccessRequired(env, key) {
  if (!TOOL_ACCESS_KEYS.includes(key)) return false;
  if (!env.DB) return true;
  try {
    const row = await env.DB.prepare('SELECT setting_value FROM app_settings WHERE setting_key = ?1').bind(`tool_access_${key}`).first();
    return row?.setting_value === 'true';
  } catch (error) {
    if (String(error?.message || '').includes('no such table: app_settings')) return false;
    return true;
  }
}

export function toolKeyForApiPath(path) {
  if (path === '/api/ai/assistant') return 'assistant';
  if (path === '/api/ai/speech' || path === '/api/ai/transcribe') return 'voiceTyping';
  if (path.startsWith('/api/ai/moot/') || path.startsWith('/api/moot/cases') || path.startsWith('/api/moot/sessions')) return 'mootCourt';
  if (path === '/api/ai/ekhtebar/answer') return 'ekhtebar';
  if (path === '/api/cases' || path.startsWith('/api/cases/')) return 'caseBank';
  if (path === '/api/legal-bank/search' || path.startsWith('/api/legal-bank/public-')) return 'legalBank';
  return null;
}

export async function enforceToolAccess(request, env, path) {
  const key = toolKeyForApiPath(path);
  if (!key || !(await toolAccessRequired(env, key))) return null;
  const user = await currentUser(request, env);
  return user ? null : json({ ok: false, error: 'UNAUTHENTICATED', requiresMembership: true, tool: key }, 401);
}

export async function registrationRequired(env) {
  if (!env.DB) return true;
  try {
    const row = await env.DB.prepare("SELECT setting_value FROM app_settings WHERE setting_key = 'registration_required'").first();
    return row ? row.setting_value !== 'false' : true;
  } catch {
    return true;
  }
}

export async function handleAccess(request, env, path) {
  if (path === '/api/access-settings') {
    if (request.method !== 'GET') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
    return json({ ok: true, registrationRequired: await registrationRequired(env), tools: await toolAccessSettings(env) });
  }
  if (path === '/api/admin/settings/tools') {
    if (!env.DB) return json({ ok: false, error: 'DB_NOT_CONFIGURED' }, 503);
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    if (request.method === 'GET') return json({ ok: true, tools: await toolAccessSettings(env), labels: TOOL_ACCESS });
    if (request.method !== 'PUT') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET, PUT' });
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    const values = parsed.body?.tools;
    if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).some((key) => !TOOL_ACCESS_KEYS.includes(key)) || TOOL_ACCESS_KEYS.some((key) => typeof values[key] !== 'boolean')) {
      return json({ ok: false, error: 'VALIDATION_FAILED', field: 'tools' }, 422);
    }
    const statements = TOOL_ACCESS_KEYS.map((key) => env.DB.prepare("INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at").bind(`tool_access_${key}`, String(values[key])));
    await env.DB.batch(statements);
    return json({ ok: true, tools: await toolAccessSettings(env) });
  }
  if (path === '/api/admin/settings/classroom-provider') {
    if (!env.DB) return json({ ok: false, error: 'DB_NOT_CONFIGURED' }, 503);
    const access = await requireAdmin(request, env);
    if (access.response) return access.response;
    if (request.method === 'GET') return json({ ok: true, provider: await selectedClassroomProvider(env) });
    if (request.method !== 'PUT') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET, PUT' });
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    const provider = parsed.body?.provider;
    if (!CLASSROOM_PROVIDERS.has(provider)) return json({ ok: false, error: 'VALIDATION_FAILED', field: 'provider' }, 422);
    await env.DB.prepare("INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES ('classroom_provider', ?1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at").bind(provider).run();
    return json({ ok: true, provider });
  }
  if (path !== '/api/admin/settings/access') return null;
  if (!env.DB) return json({ ok: false, error: 'DB_NOT_CONFIGURED' }, 503);
  const access = await requireAdmin(request, env);
  if (access.response) return access.response;
  if (request.method === 'GET') {
    return json({ ok: true, registrationRequired: await registrationRequired(env) });
  }
  if (request.method !== 'PUT') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET, PUT' });
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  if (typeof parsed.body?.registrationRequired !== 'boolean') {
    return json({ ok: false, error: 'VALIDATION_FAILED', field: 'registrationRequired' }, 422);
  }
  const value = String(parsed.body.registrationRequired);
  await env.DB.prepare("INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES ('registration_required', ?1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at").bind(value).run();
  return json({ ok: true, registrationRequired: parsed.body.registrationRequired });
}
