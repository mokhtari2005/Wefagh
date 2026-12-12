// دسترسی به بانک پرونده‌ها. منبع واحد: جدول admin_content با kind = 'case'.
// فقط پرونده‌های منتشرشده (status = 'published') به کاربران و هوش مصنوعی داده می‌شوند.
import { AREAS, DIFFICULTIES } from './caseSchema.js';

export const LEVEL_LABEL = Object.freeze({ basic: 'مقدماتی', medium: 'متوسط', advanced: 'پیشرفته' });
export const SLUG_RE = /^[a-z0-9-]{3,64}$/;

// پاک‌سازی نام تجاری قدیمی در تمام متن‌هایی که از بانک پرونده به رابط عمومی می‌رسند.
const ACADEMY_NAME = 'آکادمی وکالت شهرام مختاری';

function publicText(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/بانک\\s+پرونده‌های\\s+منتشرشدهٔ?\\s+وفاق/giu, 'بانک پرونده‌های آموزشی آکادمی وکالت شهرام مختاری')
    .replace(/گروه\\s+وفاق/giu, ACADEMY_NAME)
    .replace(/(?<![\\p{L}\\p{N}_])(?:وفاق|wefagh)(?![\\p{L}\\p{N}_])/giu, ACADEMY_NAME);
}

function publicContent(value) {
  if (typeof value === 'string') return publicText(value);
  if (Array.isArray(value)) return value.map(publicContent);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, publicContent(item)]));
  }
  return value;
}

/** بخش‌هایی از پرونده که کاربر پیش از شروع جلسه می‌بیند؛ پرسش‌های قاضی، نقاط قوت و ضعف و رأی آموزشی عمداً حذف می‌شوند. */
export function publicCase(c) {
  return publicContent({
    id: c.id,
    title: c.title,
    trainingOnly: c.training_only === true && c.scenario_type === 'hypothetical',
    publicationNote: c.training_only === true ? c.publication_note : null,
    area: c.area,
    difficulty: c.difficulty,
    level: LEVEL_LABEL[c.difficulty] || c.difficulty,
    subject: c.subject,
    parties: c.parties,
    request: c.request,
    facts: c.facts,
    documents: (c.documents || []).map((d) => ({ title: d.title, summary: d.summary })),
    issues: c.issues,
    claims: c.claims ? { plaintiff: c.claims.plaintiff, defendant: c.claims.defendant } : null,
    // استناد قانونی: شمارهٔ ماده فقط برای استنادهای تأییدشده یا اصلاح‌شده نمایش داده می‌شود.
    legalRefs: (c.legal_refs || []).map((r) => ({
      law: r.law,
      topic: r.topic,
      article: r.status === 'verified' || r.status === 'corrected' ? (r.article ?? null) : null,
      status: r.status,
      source: r.status === 'verified' || r.status === 'corrected' ? (r.source ?? null) : null,
    })),
  });
}

function parsePayload(json) {
  try {
    const value = JSON.parse(json);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function summaryOf(row) {
  const c = parsePayload(row.payload_json);
  if (!c) return null;
  return publicContent({
    id: row.slug,
    title: row.title,
    trainingOnly: c.training_only === true && c.scenario_type === 'hypothetical',
    summary: row.summary,
    area: c.area,
    difficulty: c.difficulty,
    level: LEVEL_LABEL[c.difficulty] || c.difficulty,
    subject: c.subject,
    issueCount: Array.isArray(c.issues) ? c.issues.length : 0,
  });
}

/**
 * فهرست پرونده‌های منتشرشده. فیلترها: area، difficulty و q (جست‌وجو در عنوان، خلاصه و موضوع دعوا).
 * @returns {Promise<Array<object>>}
 */
export async function listPublishedCases(env, { area = null, difficulty = null, q = null } = {}) {
  if (!env?.DB) return [];
  let result;
  try {
    result = await env.DB.prepare("SELECT slug, title, summary, payload_json FROM admin_content WHERE kind = 'case' AND status = 'published' ORDER BY title LIMIT 500").all();
  } catch (error) {
    console.error('case bank unavailable', String(error?.message || error).slice(0, 120));
    return [];
  }
  const needle = q ? String(q).trim().toLowerCase() : '';
  return (result?.results || [])
    .map(summaryOf)
    .filter(Boolean)
    .filter((c) => !area || c.area === area)
    .filter((c) => !difficulty || c.difficulty === difficulty)
    .filter((c) => !needle || `${c.title} ${c.summary} ${c.subject}`.toLowerCase().includes(needle));
}

/** پرونده کامل منتشرشده با شناسه؛ اگر منتشر نشده باشد null برمی‌گرداند. */
export async function getPublishedCase(env, slug) {
  if (!env?.DB || !SLUG_RE.test(String(slug || ''))) return null;
  try {
    const row = await env.DB.prepare("SELECT slug, title, summary, payload_json FROM admin_content WHERE kind = 'case' AND status = 'published' AND slug = ?1").bind(slug).first();
    if (!row) return null;
    const c = parsePayload(row.payload_json);
    return c ? publicContent({ ...c, id: row.slug, title: row.title }) : null;
  } catch (error) {
    console.error('case lookup failed', String(error?.message || error).slice(0, 120));
    return null;
  }
}

export function isKnownArea(area) { return AREAS.includes(area); }
export function isKnownDifficulty(d) { return DIFFICULTIES.includes(d); }
