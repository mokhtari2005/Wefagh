// دستیار هوشمند وکیل: گفت‌وگوی حرفه‌ای با تاریخچه، کادر ارسال ثابت و بارگذاری متن سند.
import { playSound } from './audio-effects.js';
// فقط برای کاربر واردشده و وقتی سرویس روی سرور فعال است. هر دکمه‌ای که نشان داده می‌شود عملکرد واقعی دارد.
import { h } from './dom.js';
import { icon } from './icons.js';
import { getJson, postJson, postFormWithProgress, sendJson } from './api.js';
import { aiStatus, errorText, assistantErrorText, blobToBase64, pickRecordingMime, baseMime } from './ai-client.js';
import { detectBrowserVoiceSupport, pickVoiceEngine, speakWithBrowserVoice, startBrowserRecognition, transcribeBlobOnDevice } from './browser-voice.js';
import { formatShamsi } from './shamsi.js';
import { VOICE_GREETING_TEXT, VOICE_GREETING_AUDIO_SRC } from './voice-greeting.js';
import { createWizardEngine, downloadWordDocument, printDocumentPdf } from './assistant-workflow.js?v=20261201-docx-export-1';
import { downloadDocx } from './docx-export.js';
import { CONTRACT_TYPES, ASSISTANT_NOTICE } from './assistant-config.js';
export { CONTRACT_TYPES, ASSISTANT_NOTICE } from './assistant-config.js';

// کنترل ارتفاع چت با VisualViewport برای اینکه در iOS با بازشدن صفحه‌کلید، ورودی زیر آن نماند.
let assistantViewportAbortController = null;

export const DOC_TYPES = [
  ['petition', 'پیش‌نویس دادخواست'], ['defense', 'پیش‌نویس لایحه دفاعیه'], ['appeal', 'لایحه تجدیدنظرخواهی'],
  ['cassation', 'لایحه فرجام‌خواهی'], ['enforcement', 'درخواست و لایحهٔ اجرایی'], ['notice', 'اظهارنامه'],
  ['criminal_complaint', 'شکواییه و دفاعیات کیفری'], ['reply', 'پاسخ به دادخواست یا لایحهٔ طرف مقابل'],
  ['retrial', 'دادخواست یا لایحه اعاده دادرسی'], ['third_party', 'دادخواست یا لایحه اعتراض ثالث'],
  ['opposition', 'دادخواست یا لایحه واخواهی'], ['counterclaim', 'دادخواست دعوای متقابل'],
  ['execution_objection', 'اعتراض به عملیات اجرایی یا اجرائیه'], ['jurisdiction', 'ایراد صلاحیت و درخواست ارسال پرونده'],
  ['evidence_request', 'درخواست تأمین دلیل یا ارائه و مطالبه دلیل'],
  ['contract', 'تنظیم یا بازنویسی قرارداد'], ['judicial_request', 'درخواست قضایی متناسب با موضوع'],
  ['letter', 'نامهٔ رسمی و مکاتبهٔ حقوقی'], ['other', 'سایر اسناد (تحلیل و بررسی)'],
];
export const MODES = [['consult', 'مشاوره حقوقی'], ['analyze', 'تحلیل حقوقی پرونده'], ['litigation', 'میز محاکمه هوشمند'], ['research', 'تحقیق و راستی‌آزمایی حقوقی'], ['review', 'بررسی و اصلاح متن']];

const MESSAGE_LIMIT = 6000;

/** پاک‌سازی نشانه‌های Markdown و تبدیل ساختار JSON بازبین به متن خوانا. */
function cleanModelOutput(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n')
    .replace(/^\x60{3}(?:[a-z0-9_-]+)?\s*/gim, '').replace(/^\x60{3}\s*$/gm, '')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*[─━═_*—]{3,}\s*$/gm, '')
    .replace(/\*\*(.*?)\*\*/gs, '$1').replace(/__(.*?)__/gs, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/(?<!_)_([^_\n]+)_(?!_)/g, '$1')
    .replace(/\x60([^\x60]+)\x60/g, '$1')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}
export function reviewUnavailableMessage(status, notes = []) {
  const note = Array.isArray(notes) ? notes.find((item) => typeof item === 'string' && /بازبینی مستقل/u.test(item)) : '';
  if (note) return note;
  const messages = {
    skipped_attachments: 'به‌دلیل وجود پیوست، برای رعایت محرمانگی محتوای پرونده به بازبین مستقل دیگری ارسال نشد.',
    skipped_fallback: 'در این نوبت، پاسخ از مسیر جایگزین تولید شد و بازبینی مستقل جداگانه اجرا نشد.',
    not_configured: 'سرویس بازبینی مستقل در دسترس نیست.',
    timeout: 'بازبین مستقل در زمان مقرر پاسخ نداد؛ گزارشی تولید نشد.',
    quota_exceeded: 'سهمیه سرویس بازبینی مستقل در دسترس نبود؛ گزارشی تولید نشد.',
    provider_error: 'سرویس بازبینی مستقل موقتاً پاسخ‌گو نبود.',
    invalid_response: 'پاسخ بازبین مستقل قابل پردازش نبود.',
    network_error: 'ارتباط با بازبین مستقل برقرار نشد.',
    not_run: 'بازبینی مستقل برای این پاسخ اجرا نشد.',
  };
  return messages[status] || 'گزارش بازبینی مستقل برای این پاسخ دریافت نشد؛ این وضعیت به‌معنای تأیید صحت پاسخ نیست.';
}

export function formatReviewerOutput(value) {
  let data;
  try { data = JSON.parse(value); } catch { return cleanModelOutput(value); }
  if (!data || typeof data !== 'object' || !('risk' in data)) return cleanModelOutput(value);
  const risk = data.risk === 'high' ? 'زیاد' : data.risk === 'medium' ? 'متوسط' : 'کم';
  const lines = [`ارزیابی کلی: ریسک ${risk}`];
  if (data.summary) lines.push(`خلاصه: ${cleanModelOutput(data.summary)}`);
  if (Array.isArray(data.issues) && data.issues.length) {
    lines.push('', 'موارد قابل توجه:');
    data.issues.forEach((item, index) => {
      const severity = item.severity === 'high' ? 'زیاد' : item.severity === 'low' ? 'کم' : 'متوسط';
      lines.push(`${index + 1}) [اهمیت ${severity}] ${cleanModelOutput(item.category || 'نکته')}`);
      if (item.observation) lines.push(`مشاهده: ${cleanModelOutput(item.observation)}`);
      if (item.recommendation) lines.push(`پیشنهاد: ${cleanModelOutput(item.recommendation)}`);
    });
  }
  if (Array.isArray(data.citations) && data.citations.length) {
    lines.push('', 'استنادهای نیازمند توجه:');
    data.citations.forEach((item, index) => {
      lines.push(`${index + 1}) ${cleanModelOutput(item.citation || '')}`);
      if (item.concern) lines.push(`توضیح: ${cleanModelOutput(item.concern)}`);
    });
  }
  return lines.join('\n').trim();
}
export const ATTACH_LIMITS = Object.freeze({ files: 3, fileBytes: 8 * 1024 * 1024, textFileBytes: 512 * 1024, totalBytes: 12 * 1024 * 1024 });
export const ATTACH_TYPES = Object.freeze({
  pdf: 'PDF', docx: 'Word', jpg: 'تصویر', jpeg: 'تصویر', png: 'تصویر', webp: 'تصویر', txt: 'متن', md: 'Markdown', csv: 'CSV',
});
export const ATTACH_ACCEPT = Object.keys(ATTACH_TYPES).map((e) => `.${e}`).join(',');
const TEXT_EXTS = new Set(['txt', 'md', 'csv']);
export const ATTACH_PRIVACY_NOTE = 'متن پیوست‌ها با هوش مصنوعی کلودفلر استخراج و همراه پیام متنی برای تحلیل به جمینای فرستاده می‌شود؛ در صورت اختلال جمینای، پاسخ ممکن است از گروک یا هوش مصنوعی کلودفلر بیاید. پیام‌های متنی برای تولید پاسخ به جمینای ارسال می‌شوند. در صورت فعال بودن بازبینی مستقل، متن درخواست و پیش‌نویس ممکن است به بازبین داخلی کلودفلر ارسال شود؛ فایل‌های پیوست به بازبین فرستاده نمی‌شوند. پیش از ارسال، نام و مشخصات هویتی موکل و اطلاعات محرمانه غیرضروری را حذف یا ناشناس کنید.';

export function fileExt(name) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(String(name ?? '').trim());
  return m ? m[1].toLowerCase() : '';
}

export function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} مگابایت`;
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('fa-IR')} کیلوبایت`;
}

/** توصیف پیوست برای کارت فایل در حباب کاربر (بدون Blob URL؛ آن را send می‌سازد). */
export function describeAttachment(file) {
  const name = String(file?.name || 'فایل');
  const ext = fileExt(name);
  const label = Object.hasOwn(ATTACH_TYPES, ext) ? ATTACH_TYPES[ext] : 'فایل';
  const kind = ['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? 'image' : ext === 'pdf' ? 'pdf' : ext === 'docx' ? 'word' : 'file';
  return { name, size: Number(file?.size || 0), label, kind, ext };
}

/** استخراج زوج‌های پرسش/پاسخ از متن خلاصهٔ «پرسش تکمیلی:…» ذخیره‌شده در رشته. */
export function parseFollowupAnswers(text) {
  const pairs = [];
  for (const block of String(text || '').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
    const answerIndex = lines.findIndex((line) => line.startsWith('پاسخ:'));
    if (answerIndex > 0) {
      const answer = lines[answerIndex].slice('پاسخ:'.length).trim();
      if (answer) pairs.push({ question: lines[answerIndex - 1], answer });
    }
  }
  return pairs;
}

/**
 * بررسی سریع پیش از افزودن فایل (برای بازخورد فوری). خطاها همان کدهای سرور هستند و با errorText نمایش داده می‌شوند.
 * @returns {{ok:true, label:string} | {ok:false, code:string}}
 */
export function checkNewFile(file, current = []) {
  const ext = fileExt(file?.name);
  if (!Object.hasOwn(ATTACH_TYPES, ext)) return { ok: false, code: 'UNSUPPORTED_FILE_TYPE' };
  if (!file.size) return { ok: false, code: 'FILE_EMPTY' };
  if (current.length >= ATTACH_LIMITS.files) return { ok: false, code: 'TOO_MANY_FILES' };
  const limit = TEXT_EXTS.has(ext) ? ATTACH_LIMITS.textFileBytes : ATTACH_LIMITS.fileBytes;
  const total = current.reduce((sum, a) => sum + a.file.size, 0) + file.size;
  if (file.size > limit || total > ATTACH_LIMITS.totalBytes) return { ok: false, code: 'FILE_TOO_LARGE' };
  return { ok: true, label: ATTACH_TYPES[ext] };
}
/** پیام‌های کاربر و پاسخ دستیار برای ارسال دوباره به سرور؛ سقف ۴۰ پیام مطابق محدودیت سرور. */
export function trimHistory(history) {
  // سقف با محدودیت سمت سرور هماهنگ است تا گفت‌وگوی طولانی مشاوره در زمان تنظیم سند حذف نشود.
  return history.slice(-40).map((m) => ({ role: m.role, text: String(m.text || '').slice(0, 4000) }));
}

/** ساعت و دقیقه پیام به وقت تهران، با ارقام فارسی (مثل «۰۷:۳۰»)؛ برای مقدار نامعتبر رشته خالی. */
export function formatMessageTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' }).format(date);
}

/** کلید روز تقویمی پیام به وقت تهران (YYYY-MM-DD میلادی)؛ برای گروه‌بندی و جداکننده تاریخ. */
export function tehranDayKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Tehran' }).format(date);
}

/** کلید روز تهران برای «اکنون» با جابه‌جایی چند روز (برای «دیروز» بدون وابستگی به ساعت تابستانی). */
function tehranDayKeyOffset(now, offsetDays) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  const day = new Date(Date.UTC(get('year'), get('month') - 1, get('day') + offsetDays));
  const pad = (n) => String(n).padStart(2, '0');
  return `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`;
}

/** برچسب جداکننده تاریخ: «امروز» / «دیروز» / تاریخ شمسی؛ برای مقدار نامعتبر رشته خالی. */
export function formatMessageDateLabel(value, now = Date.now()) {
  const key = tehranDayKey(value);
  if (!key) return '';
  if (key === tehranDayKey(now)) return 'امروز';
  if (key === tehranDayKeyOffset(now, -1)) return 'دیروز';
  return formatShamsi(value);
}

/** مدت پیام صوتی به شکل «دقیقه:ثانیه» با ارقام فارسی (مثل «۱:۰۵»). */
export function formatVoiceDuration(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  const ss = String(seconds).padStart(2, '0').replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
  return `${minutes.toLocaleString('fa-IR')}:${ss}`;
}

/** تکه‌تکه کردن متن برای TTS سروری با سقف نویسه؛ برش روی مرز جمله و در صورت لزوم برش سخت. */
export function chunkTextForSpeech(text, maxChars = 2000) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return [];
  const limit = Math.max(200, Math.floor(maxChars) || 2000);
  if (cleaned.length <= limit) return [cleaned];
  const parts = cleaned.split(/(?<=[.!؟?\n])\s+/u).filter(Boolean);
  const chunks = [];
  let current = '';
  const pushPart = (part) => {
    if (!part) return;
    if (current.length + part.length + (current ? 1 : 0) <= limit) {
      current = current ? `${current} ${part}` : part;
      return;
    }
    if (current) chunks.push(current);
    let rest = part;
    while (rest.length > limit) {
      chunks.push(rest.slice(0, limit));
      rest = rest.slice(limit);
    }
    current = rest;
  };
  for (const part of parts) pushPart(part);
  if (current) chunks.push(current);
  return chunks;
}

/** متن پاسخ دستیار برای تاریخچه: پرسش‌های تکمیلی یا متن پیش‌نویس. */
export function summarizeReply(data, mode = '') {
  if (mode === 'consult') return data.status === 'need_info' ? '' : (data.text || '');
  if (data.status === 'need_info') {
    const optionQuestions = new Set((Array.isArray(data.questionOptions) ? data.questionOptions : []).map((item) => item?.question).filter(Boolean));
    const freeQuestions = (data.questions || []).filter((question) => !optionQuestions.has(question));
    return [freeQuestions.length ? 'برای ادامه این اطلاعات لازم است:' : '', ...freeQuestions.map((question) => `- ${question}`)].filter(Boolean).join('\n') || data.text || '';
  }
  return data.text || '';
}

// ---------- کپی و ذخیره پاسخ (منشور §۶؛ فاز ۱٫۵) ----------
// ذخیره مستقل پاسخ در سرور به جدول/API تازه نیاز دارد و در این فاز نیست (§۱۳ منشور)؛
// نشان‌گذاری «ذخیره پاسخ» تا آن زمان فقط در همین مرورگر و دستگاه نگه داشته می‌شود و
// متن کامل پاسخ همچنان از تاریخچهٔ رشته (autosave) قابل بازیابی است.
export const SAVED_REPLIES_STORAGE_KEY = 'mla-assistant-saved-replies-v1';
export const MAX_SAVED_REPLIES = 100;
export const MAX_SAVED_REPLY_CHARS = 12000;

/** هش قطعی کوتاه (FNV-1a) برای شناسهٔ پایدار پاسخ ذخیره‌شده. */
export function hashSavedReplyText(value) {
  let hash = 0x811c9dc5;
  for (const ch of String(value || '')) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/**
 * شناسهٔ پایدار یک پاسخ دستیار در یک رشته: ترتیب پاسخ میان پاسخ‌های ماندگار همان رشته
 * (پس از رفرش هم حفظ می‌شود، چون پیام‌ها به ترتیب id برمی‌گردند و خوش‌آمد/ویزارد شمرده
 * نمی‌شوند) + هش متن. createdAt سرور با createdAt نشست زنده یکی نیست، پس در شناسه نیست.
 */
export function savedReplyId(threadId, aiIndex, text) {
  return `t${threadId ?? 'guest'}-a${Number(aiIndex) || 0}-${hashSavedReplyText(text)}`;
}

/** دسترسی امن به localStorage (در Node یا محیط محدود null برمی‌گردد). */
export function availableLocalStorage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** مجموعهٔ «پاسخ‌های ذخیره‌شده» روی localStorage؛ بدون سرور و بدون Migration. */
export function createSavedReplyStore(storage) {
  function read() {
    if (!storage || typeof storage.getItem !== 'function') return [];
    let parsed = null;
    try {
      parsed = JSON.parse(storage.getItem(SAVED_REPLIES_STORAGE_KEY) || '[]');
    } catch {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string');
  }
  function write(list) {
    if (!storage || typeof storage.setItem !== 'function') return false;
    try {
      storage.setItem(SAVED_REPLIES_STORAGE_KEY, JSON.stringify(list.slice(0, MAX_SAVED_REPLIES)));
      return true;
    } catch {
      return false;
    }
  }
  return {
    list() { return read(); },
    isSaved(id) { return read().some((item) => item.id === id); },
    toggle(entry) {
      const list = read();
      const at = list.findIndex((item) => item.id === entry.id);
      if (at >= 0) {
        list.splice(at, 1);
        return { saved: false, ok: write(list) };
      }
      const clean = {
        id: entry.id,
        threadId: entry.threadId ?? null,
        threadTitle: String(entry.threadTitle || '').slice(0, 120),
        createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : null,
        savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : Date.now(),
        text: String(entry.text || '').slice(0, MAX_SAVED_REPLY_CHARS),
        mode: String(entry.mode || ''),
      };
      list.unshift(clean);
      return { saved: true, ok: write(list) };
    },
    remove(id) {
      return write(read().filter((item) => item.id !== id));
    },
  };
}

/** کپی متن با Clipboard API و fallback قدیمی (execCommand)؛ true یعنی واقعاً کپی شد. */
export async function copyTextToClipboard(text, deps = {}) {
  const value = String(text || '');
  if (!value) return false;
  const clipboard = deps.clipboard ?? globalThis.navigator?.clipboard;
  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(value);
      return true;
    } catch {
      // به fallback پایین می‌رویم.
    }
  }
  const doc = deps.document ?? globalThis.document;
  try {
    if (!doc || typeof doc.createElement !== 'function' || !doc.body || typeof doc.execCommand !== 'function') return false;
    const area = doc.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    doc.body.appendChild(area);
    area.select();
    const ok = doc.execCommand('copy');
    area.remove();
    return ok === true;
  } catch {
    return false;
  }
}

/**
 * کدام بخش‌های یک نوبت هنوز در رشته ذخیره نشده‌اند (برای «تلاش دوباره» پس از خطای ذخیره).
 * پیام‌ها با role + متن کوتاه‌شده مقایسه می‌شوند تا تلاش دوباره، پیامِ از پیش ذخیره‌شده
 * را دوباره ننویسد؛ متن خالی دستیار چیزی برای ذخیره ندارد.
 */
export function missingTurnParts(existingMessages, turn = {}) {
  const seen = new Set((Array.isArray(existingMessages) ? existingMessages : [])
    .map((m) => `${m?.role}\n${String(m?.content ?? '').trim()}`));
  const userText = String(turn.userText ?? '').trim();
  const aiText = String(turn.aiText ?? '').trim();
  return {
    messages: (Array.isArray(turn.messages) ? turn.messages : [])
      .filter((m) => !seen.has(`${m?.role}\n${String(m?.text ?? '').trim()}`)),
    skipUser: Boolean(turn.skipUser) || !userText || seen.has(`user\n${userText}`),
    skipAi: Boolean(turn.skipAi) || !aiText || seen.has(`ai\n${aiText}`),
  };
}

export function assistantPage(params = {}) {
  const wrap = h('div', { class: 'assistant' }, [
    h('h1', { text: 'دستیار هوشمند وکیل' }),
    h('details', { class: 'ai-notice' }, [
      h('summary', { text: 'ابزار آموزشی و پیش‌نویس‌ساز است؛ پیش از استفاده باید وکیل آن را تطبیق دهد (جزئیات)' }),
      h('p', { class: 'muted', text: ASSISTANT_NOTICE }),
    ]),
  ]);
  const body = h('div', { role: 'region', 'aria-live': 'polite' }, [h('p', { class: 'muted', text: 'در حال بررسی دسترسی…' })]);
  wrap.append(body);

  let accessCheckStage = 'شروع بررسی';
  (async () => {
    accessCheckStage = 'بررسی نشست کاربر و وضعیت سرویس';
    const [me, status, settings] = await Promise.all([getJson('/api/me'), aiStatus(), getJson('/api/access-settings').catch(() => ({ ok: false }))]);
    const guestMode = !me.ok && settings.ok && settings.data?.registrationRequired === false;
    if (!me.ok && !guestMode) {
      body.replaceChildren(h('div', { class: 'notice', role: 'note' }, [
        h('p', { text: 'برای استفاده از دستیار، ابتدا وارد حساب خود شوید.' }),
        h('p', {}, [h('a', { href: '#/account', text: 'ورود یا ثبت‌نام' })]),
      ]));
      return;
    }
    if (!status.configured) {
      body.replaceChildren(h('div', { class: 'notice', role: 'note', text: 'سرویس دستیار هنوز روی سرور فعال نشده است. پس از فعال‌سازی، این بخش آماده استفاده می‌شود.' }));
      return;
    }
    const initialMode = MODES.some(([value]) => value === params.mode) ? params.mode : 'consult';
    // همهٔ حالت‌ها مستقیماً در محیط یکپارچه باز می‌شوند؛ گفت‌وگو در همان صفحه در دسترس است و
    // گفت‌وگوی صوتی وقتی نمایش داده می‌شود که صوت سروری فعال باشد (audioAvailable) یا مرورگر گفتار را پشتیبانی کند.
    accessCheckStage = 'ساخت محیط گفت‌وگو';
    body.replaceChildren(assistantWorkspace(guestMode ? null : params.thread, guestMode, 'smart', initialMode, status.audioAvailable));
  })().catch((error) => {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    const errorMessage = String(error instanceof Error ? error.message : error).replace(/\\s+/g, ' ').slice(0, 180);
    console.error('assistant.access_check_failed', { stage: accessCheckStage, name: errorName, message: errorMessage, stack: error?.stack });
    body.replaceChildren(h('div', { class: 'notice', role: 'alert' }, [
      h('p', { text: 'بررسی دسترسی به دستیار کامل نشد. اتصال یا وضعیت ورود را بررسی کنید و دوباره تلاش کنید.' }),
      h('p', { class: 'muted', text: `جزئیات فنی برای پشتیبانی: ${accessCheckStage} · ${errorName}: ${errorMessage || 'بدون توضیح'}` }),
      h('p', {}, [h('a', { href: '#/assistant', text: 'تلاش دوباره' })]),
    ]));
  });
  return wrap;
}

function safeAssistantSourceUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' || (url.port && url.port !== '443') || url.username || url.password) return '';
    return url.href;
  } catch { return ''; }
}

function assistantWorkspace(initialThread, guestMode = false, method = 'smart', initialMode = 'consult', audioAvailable = true) {
  // موتور گفت‌وگو: اول صوت سروری (وقتی در سقف رایگان فعال است)، بعد گفتار مرورگر
  // (تشخیص زنده یا رونویسی روی‌دستگاه). پنل صوتی فقط وقتی پنهان است که هیچ موتوری در دسترس نباشد.
  const browserVoiceSupport = detectBrowserVoiceSupport();
  let voiceEngine = pickVoiceEngine({ serverAudio: audioAvailable === true, support: browserVoiceSupport });
  const voiceAllowed = method === 'smart' && voiceEngine !== 'none';
  const history = [];
  let busy = false;
  let threadId = null;
  let attachments = []; // [{ file, label }]
  // نشان‌گذاری «ذخیره پاسخ» فقط در همین مرورگر و دستگاه است (منشور §۱۳: ذخیره مستقل
  // سروری نیازمند طرح جداگانه است)؛ متن پاسخ از تاریخچهٔ رشته بازیابی می‌شود.
  const savedReplies = createSavedReplyStore(availableLocalStorage());

  // ---------- بازیابی یک گفت‌وگو (فهرست سوابق در صفحهٔ جدا: #/assistant/history) ----------
  async function loadThread(id) {
    const res = await getJson(`/api/ai/threads/${encodeURIComponent(id)}/messages`);
    if (!res.ok) { status.textContent = 'بازیابی گفت‌وگو انجام نشد.'; return; }
    history.length = 0;
    for (const m of res.data?.messages || []) {
      const role = m.role === 'ai' ? 'ai' : 'user';
      const metadata = role === 'ai' && m.metadata && typeof m.metadata === 'object' ? m.metadata : {};
      const createdAtMs = m.created_at ? new Date(m.created_at).getTime() : NaN;
      history.push({ role, text: m.content, ...metadata, ...(Number.isNaN(createdAtMs) ? {} : { createdAt: createdAtMs }), ...(role === 'user' && m.content.startsWith('پرسش تکمیلی:') ? { displayText: 'پاسخ پرسش‌های تکمیلی ثبت شد.' } : {}) });
    }
    threadId = Number(id);
    // مورد ۱۵: اگر آخرین پیام دستیار نیازمند اطلاعات است، پاسخ‌های قبلاً داده‌شده
    // از پیام خلاصهٔ «پرسش تکمیلی:…» خوانده می‌شوند تا stepper از سر گرفته شود، نه از صفر.
    const followupUser = [...history].reverse().find((m) => m.role === 'user' && typeof m.text === 'string' && m.text.startsWith('پرسش تکمیلی:'));
    if (followupUser) {
      const saved = {};
      for (const pair of parseFollowupAnswers(followupUser.text)) saved[questionKey(pair.question)] = pair.answer;
      const target = [...history].reverse().find((m) => m.role === 'ai' && m.status === 'need_info' && Array.isArray(m.questionOptions) && m.questionOptions.length);
      if (target && Object.keys(saved).length) target.resumeAnswers = saved;
    }
    const latest = history.at(-1);
    if (latest?.role === 'ai') {
      if (MODES.some(([value]) => value === latest.mode) || latest.mode === 'draft') mode = latest.mode;
      if (latest.docType && DOC_TYPES.some(([value]) => value === latest.docType)) docSelect.value = latest.docType;
      syncMode();
      acceptBtn.hidden = !(mode === 'consult' && latest.status === 'ready' && !(latest.questions || []).length && latest.text.length >= 120);
    } else {
      acceptBtn.hidden = true;
    }
    renderLog({ revealLatest: true });
    status.textContent = 'گفت‌وگو و وضعیت پرسش‌های تکمیلی بازیابی شد. می‌توانید پاسخ‌های باقی‌مانده را ادامه دهید یا نتیجه مشاوره را تأیید کنید.';
  }

  // extra.messages پیام‌های دیگری است که پیش از نوبت اصلی در رشته ذخیره می‌شود
  // (مثلاً زوج‌های پرسش/پاسخ تکمیلی)؛ extra.skipUser یعنی پیام خلاصهٔ کاربر جداگانه
  // ذخیره نشود، چون همان پرسش و پاسخ‌ها خودشان در رشته آمده‌اند.
  async function persistTurn(userText, aiText, metadata = {}, extra = {}) {
    if (guestMode) return true; // تاریخچهٔ مهمان فقط در حافظهٔ همین صفحه می‌ماند.
    if (!threadId) {
      const created = await postJson('/api/ai/threads', { title: userText.slice(0, 60) });
      if (!created.ok || !created.data?.thread?.id) return false;
      threadId = created.data.thread.id;
    }
    const extras = Array.isArray(extra.messages) ? extra.messages : [];
    for (const m of extras) {
      const saved = await postJson(`/api/ai/threads/${threadId}/messages`, { role: m.role, content: m.text });
      if (!saved.ok) return false;
    }
    if (!extra.skipUser) {
      const a = await postJson(`/api/ai/threads/${threadId}/messages`, { role: 'user', content: userText });
      if (!a.ok) return false;
    }
    // پاسخ خالی دستیار (مشاورهٔ need_info) محتوایی برای ذخیره ندارد؛ سرور محتوای خالی
    // را با ۴۲۲ رد می‌کند، پس نوبت نباید به‌خاطر آن «ذخیره‌نشده» شمرده شود.
    if (!extra.skipAi) {
      const b = await postJson(`/api/ai/threads/${threadId}/messages`, { role: 'ai', content: aiText, metadata });
      return b.ok;
    }
    return true;
  }

  // ---------- حالت و نوع سند ----------
  // تکرار سوم: بنر سبز چت حذف شده است؛ فقط هدر سایت بالای صفحه
  // می‌ماند و عنوان حالت جایی در پوستهٔ چت نشان داده نمی‌شود.
  let mode = MODES.some(([value]) => value === initialMode) ? initialMode : 'consult';
  const modeIcons = { consult: 'scale', draft: 'edit', analyze: 'search', litigation: 'gavel', research: 'book-open-check', review: 'clipboard-list' };
  const modeButtons = MODES.map(([value, label]) => {
    const b = h('button', { class: 'ai-seg-btn', type: 'button', 'aria-label': label }, [
      h('span', { class: 'ai-mode-icon', 'aria-hidden': 'true' }, [icon(modeIcons[value], { size: 19 })]),
      h('span', { class: 'ai-mode-label', text: label }),
    ]);
    b.setAttribute('aria-pressed', value === mode ? 'true' : 'false');
    b.addEventListener('click', () => {
      mode = value;
      if (value === 'litigation') docSelect.value = 'other';
      if (value === 'consult') { acceptedConclusion = ''; partyPanel.hidden = true; acceptBtn.hidden = true; }
      else { acceptBtn.hidden = true; }
      syncMode();
    });
    return b;
  });
  const contractModeButton = h('button', { class: 'ai-seg-btn ai-contract-mode', type: 'button', 'aria-label': 'تنظیم قرارداد' }, [
    h('span', { class: 'ai-mode-icon', 'aria-hidden': 'true' }, [icon('file-text', { size: 19 })]),
    h('span', { class: 'ai-mode-label', text: 'تنظیم قراردادها' }),
  ]);
  contractModeButton.addEventListener('click', () => {
    mode = 'draft';
    docSelect.value = 'contract';
    syncMode();
    if (contractSelect.value && startDocumentWizard) startDocumentWizard('contract');
    else {
      status.textContent = 'ابتدا نوع قرارداد را انتخاب کنید؛ سپس فرم مرحله‌ای آن باز می‌شود.';
      contractSelect.focus();
    }
  });
  // دکمه‌های حالت در منوی «+» کنار ورودی می‌روند (پایین‌تر، هنگام اسمبل پوسته)؛
  // پس اینجا فقط ساخته می‌شوند و به هیچ ظرفی وصل نیستند. «تنظیم قراردادها»
  // هم در همان منو است — پیش از این به هیچ ظرفی وصل نبود و در رابط کاربری
  // دیده نمی‌شد (کد مرده)، پس با همین جابه‌جایی وصل می‌شود.
  const docSelect = h('select', { 'aria-label': 'نوع سند' }, DOC_TYPES.map(([v, t]) => h('option', { value: v, text: t })));
  if (initialMode === 'litigation') docSelect.value = 'other';
  else if (initialMode === 'research') docSelect.value = 'other';
  const docWrap = h('label', { class: 'ai-doc-picker' }, [h('span', { text: 'نوع سند' }), docSelect]);
  const contractSelect = h('select', { 'aria-label': 'نوع قرارداد' }, [
    h('option', { value: '', text: 'انتخاب نوع قرارداد…' }),
    ...CONTRACT_TYPES.map(([v, t]) => h('option', { value: v, text: t })),
  ]);
  const contractWrap = h('label', { class: 'ai-doc-picker ai-contract-picker', hidden: '' }, [
    h('span', { text: 'نوع قرارداد' }), contractSelect,
  ]);
  docSelect.addEventListener('change', () => {
    syncContractPicker();
    syncContractModeButton();
    syncPartyLabels();
  });
  contractSelect.addEventListener('change', () => {
    if (contractSelect.value && mode === 'draft' && docSelect.value === 'contract' && acceptedConclusion && startDocumentWizard) {
      startDocumentWizard('contract');
    }
  });
  function syncContractModeButton() {
    contractModeButton.setAttribute('aria-pressed', mode !== 'consult' && docSelect.value === 'contract' ? 'true' : 'false');
  }
  function syncContractPicker() {
    contractWrap.hidden = mode === 'consult' || docSelect.value !== 'contract';
    syncContractModeButton();
  }
  const PLACEHOLDERS = {
    consult: 'پرسش حقوقی یا قضایی خود را بنویسید؛ گفت‌وگو تا رسیدن به نتیجه روشن ادامه پیدا می‌کند…',
    other: 'در صورت نیاز، توضیح تکمیلی یا متن مورد بررسی را وارد کنید…',
  };
  function syncMode() {
    modeButtons.forEach((x, i) => x.setAttribute('aria-pressed', MODES[i][0] === mode && docSelect.value !== 'contract' ? 'true' : 'false'));
    docWrap.hidden = mode === 'consult' || mode === 'litigation';
    // در مشاوره فقط «مشاوره» دیده می‌شود؛ سایر حالت‌ها بعد از توافق بر نتیجه باز می‌شوند.
    modeButtons.forEach((x, i) => { x.hidden = MODES[i][0] !== 'consult' && mode === 'consult' && !acceptedConclusion; });
    contractModeButton.hidden = mode === 'consult' && !acceptedConclusion;
    composerText.placeholder = mode === 'consult'
      ? (voiceAllowed ? 'پیام خود را برای دستیار بنویسید…' : PLACEHOLDERS.consult)
      : mode === 'litigation'
        ? 'شرح پرونده، خواسته، موضع خود و اسناد یا دفاع طرف مقابل را وارد کنید…'
        : mode === 'research'
          ? 'پرسش حقوقی یا استناد مورد بررسی را دقیق بنویسید…'
          : PLACEHOLDERS.other;
    syncContractPicker();
    autosizeComposerText();
  }

  // ---------- گفت‌وگو ----------
  // در حالت هوشمند، چت از ابتدا مانند گفت‌وگوی پشتیبانی آغاز می‌شود؛ نه با فرم خالی.
  if (voiceAllowed) history.push({ role: 'ai', greeting: true, text: 'سلام، خوش آمدید. من دستیار هوشمند آکادمی وکالت هستم. لطفاً موضوع یا مسئله‌ای را که می‌خواهید بررسی کنیم، به زبان خودتان توضیح دهید. اگر برای فهم دقیق‌تر موضوع به اطلاعات بیشتری نیاز داشته باشم، در همین گفت‌وگو از شما می‌پرسم.', createdAt: Date.now() });
  const pendingTitle = h('strong', { class: 'ai-pending-title', text: 'در حال آماده‌سازی پاسخ حقوقی…' });
  const pendingElapsed = h('span', { class: 'ai-progress-elapsed', text: 'زمان سپری‌شده: ۰:۰۰' });
  const pendingRemaining = h('span', { class: 'ai-progress-remaining', text: 'زمان تخمینی باقی‌مانده: ۱:۳۰' });
  const pendingTrack = h('div', { class: 'ai-progress-track', role: 'progressbar', 'aria-label': 'درصد زمان سپری‌شده از برآورد پردازش', 'aria-valuemin': '0', 'aria-valuemax': '95', 'aria-valuenow': '0' });
  const pendingFill = h('div', { class: 'ai-progress-fill' });
  const pendingPercent = h('span', { class: 'ai-progress-percent', text: '۰٪' });
  pendingTrack.append(pendingFill);
  const pending = h('div', { class: 'ai-pending', role: 'status', 'aria-live': 'polite' }, [
    pendingTitle,
    pendingTrack,
    h('div', { class: 'ai-progress-meta' }, [pendingElapsed, pendingRemaining, pendingPercent]),
  ]);
  pending.hidden = true;
  // مورد ۱۳: نوار پیشرفت آپلود فایل (postFormWithProgress با XHR؛ fetch پیشرفت آپلود نمی‌دهد).
  const uploadFill = h('div', { class: 'ai-upload-fill' });
  const uploadTrack = h('div', { class: 'ai-upload-track', role: 'progressbar', 'aria-label': 'پیشرفت بارگذاری فایل', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, [uploadFill]);
  const uploadLabel = h('span', { class: 'ai-upload-label', text: 'در حال بارگذاری فایل…' });
  const uploadProgress = h('div', { class: 'ai-upload-progress', role: 'status', 'aria-live': 'polite', hidden: '' }, [uploadLabel, uploadTrack]);
  function showUploadProgress(progress) {
    uploadProgress.hidden = false;
    uploadFill.style.width = `${progress.percent}%`;
    uploadTrack.setAttribute('aria-valuenow', String(progress.percent));
    uploadLabel.textContent = `در حال بارگذاری فایل… ${progress.percent.toLocaleString('fa-IR')}٪`;
  }
  function hideUploadProgress() {
    uploadProgress.hidden = true;
    uploadFill.style.width = '0%';
    uploadTrack.setAttribute('aria-valuenow', '0');
    uploadLabel.textContent = 'در حال بارگذاری فایل…';
  }
  const ESTIMATED_TOTAL_MS = 90_000; // برآورد تقریبی تولید پاسخ به‌علاوه بازبینی مستقل
  let progressStartedAt = 0;
  let progressTimer = null;
  function formatProgressTime(ms) {
    const seconds = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    const mm = minutes.toLocaleString('fa-IR');
    const ss = String(remainder).padStart(2, '0').replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
    return `${mm}:${ss}`;
  }
  function updatePendingProgress() {
    const elapsed = Math.max(0, Date.now() - progressStartedAt);
    const remaining = Math.max(0, ESTIMATED_TOTAL_MS - elapsed);
    pendingElapsed.textContent = `زمان سپری‌شده: ${formatProgressTime(elapsed)}`;
    pendingRemaining.textContent = elapsed < ESTIMATED_TOTAL_MS
      ? `زمان تخمینی باقی‌مانده: ${formatProgressTime(remaining)}`
      : 'زمان معمول گذشته؛ هنوز منتظر پاسخ سرور هستیم.';
    pendingTitle.textContent = elapsed < 40_000
      ? 'در حال آماده‌سازی پاسخ حقوقی…'
      : elapsed < ESTIMATED_TOTAL_MS
        ? 'در حال تکمیل پاسخ…'
        : 'پردازش بیشتر از برآورد زمان برده است.';
    const percent = Math.min(95, Math.floor((elapsed / ESTIMATED_TOTAL_MS) * 95));
    pendingFill.style.width = `${percent}%`;
    pendingPercent.textContent = `پیشرفت برآوردی: ${percent.toLocaleString('fa-IR')}٪`;
    pendingTrack.setAttribute('aria-valuenow', String(percent));
  }
  function startPendingProgress() {
    if (progressTimer) clearInterval(progressTimer);
    progressStartedAt = Date.now();
    updatePendingProgress();
    progressTimer = setInterval(updatePendingProgress, 1000);
  }
  function stopPendingProgress() {
    if (progressTimer) clearInterval(progressTimer);
    progressTimer = null;
  }
  const emptyState = h('div', { class: 'ai-empty' }, [
    h('p', { text: 'موضوع یا مسئله حقوقی خود را در کادر پایین بنویسید تا گفت‌وگو را آغاز کنیم.' }),
  ]);
  const log = h('ol', { class: 'ai-log', 'aria-label': 'گفت‌وگو' });
  const stream = h('div', { class: 'ai-stream', tabindex: '-1' }, [emptyState, log]);

  // حباب موقت «در حال تایپ…» در انتهای جریان چت؛ نشانگر پیشرفت کامپوزر دست نخورده باقی می‌ماند.
  const typingBubble = h('li', { class: 'ai-msg ai-msg-ai ai-typing', 'aria-label': 'دستیار در حال نوشتن پاسخ است' }, [
    h('span', { class: 'ai-msg-avatar', 'aria-hidden': 'true', text: '⚖' }),
    h('div', { class: 'ai-msg-body' }, [
      h('span', { class: 'ai-typing-dots', 'aria-hidden': 'true' }, [h('span'), h('span'), h('span')]),
    ]),
  ]);
  function showTypingBubble() {
    if (!typingBubble.isConnected) log.append(typingBubble);
    stream.scrollTop = stream.scrollHeight;
  }
  function hideTypingBubble() { typingBubble.remove(); }

  // یکسان‌سازی متن پرسش برای حذف تکرارهایی که فقط در فاصله‌گذاری یا نشانه‌گذاری تفاوت دارند.
  function questionKey(value) {
    return String(value || '')
      .normalize('NFKC')
      .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
      .replace(/[\u200c\u200f\u202a-\u202e]/g, '')
      .replace(/[؟?.,،؛:!٬٫ـ\s]/g, '')
      .toLowerCase();
  }

  // پرسش‌های دارای گزینه فقط یک‌بار نمایش داده می‌شوند؛ پرسش آزادِ تکراری حذف می‌شود.
  function questionStepper(items, resumeAnswers = {}, ownerMessage = null) {
    // مورد ۱۵: پاسخ‌های قبلاً داده‌شده (از رشتهٔ بازیابی‌شده) از پیش پر می‌شوند؛
    // stepper از نخستین پرسش بی‌پاسخ ادامه می‌یابد، نه از صفر.
    const answers = items.map((item) => {
      const saved = resumeAnswers && typeof resumeAnswers === 'object' ? resumeAnswers[questionKey(item.question)] : null;
      return typeof saved === 'string' && saved.trim() ? saved : null;
    });
    let current = answers.findIndex((value) => value === null);
    if (current < 0) current = 0;
    let submitting = false;
    const root = h('section', { class: 'ai-question-options ai-question-stepper', 'aria-label': 'پرسش‌های تکمیلی مشاوره' });
    const nextUnanswered = (from) => {
      for (let step = 1; step <= items.length; step += 1) {
        const index = (from + step) % items.length;
        if (answers[index] === null) return index;
      }
      return -1;
    };
    const submitAnswers = async () => {
      if (busy || submitting || answers.some((value) => value === null)) return;
      submitting = true;
      // خلاصهٔ «پرسش/پاسخ» فقط محمولهٔ داخلی ارسال است؛ پس از ارسال — موفق یا
      // ناموفق — نباید در کادر ورودی بماند، وگرنه همان پرسش یک‌بار در حباب
      // گفت‌وگو و یک‌بار دیگر در کادر ورودی دیده می‌شود (باگ تکرار پرسش در
      // اسکرین‌شات: در مسیر خطا send زود برمی‌گشت و کادر پاک نمی‌شد). پاسخ‌ها
      // پیش‌تر به‌صورت حباب در تاریخچه ثبت شده‌اند و در نوبت بعدی هم همراه
      // تاریخچه برای سرور فرستاده می‌شوند؛ پس پاک‌کردن کادر، پاسخ را از دست نمی‌دهد.
      const summaryText = items.map((item, index) => `${item.question}\nپاسخ: ${answers[index]}`).join('\n\n');
      composerText.value = summaryText;
      autosizeComposerText(); // شمارنده و جابه‌جایی میکروفون/ارسال هم همان‌جا به‌روز می‌شوند.
      // مورد ۱۴: stepper با «پاسخ‌ها ثبت شد» جایگزین نمی‌شود؛ هر پرسش و پاسخ انتخاب‌شده
      // به‌صورت دو حباب (دستیار + کاربر) در تاریخچه می‌ماند و در رشته هم ذخیره می‌شود.
      const pairs = items.map((item, index) => ({ question: item.question, answer: answers[index] }));
      if (ownerMessage) ownerMessage.followupAnswered = true;
      for (const pair of pairs) {
        history.push({ role: 'ai', text: pair.question, followupQuestion: true, createdAt: Date.now() });
        history.push({ role: 'user', text: pair.answer, createdAt: Date.now() });
      }
      renderLog();
      const displayText = 'پاسخ پرسش‌های تکمیلی: ' + answers.map((value, index) => `${(index + 1).toLocaleString('fa-IR')}) ${value}`).join('؛ ');
      const historyText = `پرسش تکمیلی:\n${composerText.value}`;
      const persistMessages = pairs.flatMap((pair) => [{ role: 'ai', text: pair.question }, { role: 'user', text: pair.answer }]);
      try {
        await send({ displayText, historyText, skipUserEcho: true, persistMessages });
      } catch (error) {
        status.textContent = 'ارسال پاسخ‌ها با خطا روبه‌رو شد؛ پاسخ‌های انتخاب‌شده در گفت‌وگو ثبت شده‌اند.';
        console.error('assistant.followup_submit_failed', { name: error?.name || 'UnknownError' });
      } finally {
        // اگر کادر هنوز همان خلاصهٔ داخلی است، پاکش کن تا پرسش تکرار نشود؛ اگر
        // کاربر در این فاصله چیزی تایپ کرده باشد، به متن او دست نمی‌زنیم.
        if (composerText.value === summaryText) {
          composerText.value = '';
          autosizeComposerText();
        }
        submitting = false;
      }
    };
    const setAnswer = (value) => {
      if (submitting || busy || answers[current] !== null) return;
      answers[current] = value;
      const next = nextUnanswered(current);
      if (next < 0) {
        submitAnswers();
        return;
      }
      current = next;
      render();
    };
    function render() {
      root.replaceChildren();
      const answeredCount = answers.filter((value) => value !== null).length;
      // پاسخ‌های ثبت‌شده (از این نشست یا رشتهٔ بازیابی‌شده) به‌صورت غیرفعال نمایش داده می‌شوند.
      if (answeredCount > 0) {
        root.append(h('div', { class: 'ai-answered-list' }, items.flatMap((item, index) => (answers[index] === null ? [] : [
          h('p', { class: 'muted ai-answered-item', text: `${item.question} — پاسخ شما: ${answers[index]}` }),
        ]))));
      }
      if (answeredCount === items.length) {
        const submitAll = h('button', { class: 'btn ai-mini', type: 'button', text: 'ارسال پاسخ‌های ثبت‌شده' });
        submitAll.addEventListener('click', submitAnswers);
        const editAll = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'تغییر پاسخ‌ها' });
        editAll.addEventListener('click', () => {
          for (let i = 0; i < answers.length; i += 1) answers[i] = null;
          current = 0;
          render();
        });
        root.append(h('div', { class: 'ai-wizard-actions' }, [submitAll, editAll]));
        return;
      }
      const item = items[current];
      root.append(
        h('div', { class: 'ai-question-head' }, [
          h('span', { class: 'ai-question-progress', text: `پرسش ${(current + 1).toLocaleString('fa-IR')} از ${items.length.toLocaleString('fa-IR')}` }),
          h('strong', { class: 'ai-question-text', text: item.question }),
        ]),
      );
      const choices = h('div', { class: 'ai-question-choices', role: 'group', 'aria-label': 'گزینه‌های پاسخ' });
      for (const option of item.options) {
        const choice = h('button', { class: 'ai-question-choice', type: 'button', text: option });
        choice.addEventListener('click', () => setAnswer(option));
        choices.append(choice);
      }
      root.append(choices);
      if (!item.options.length) {
        const free = h('input', { type: 'text', class: 'ai-party-input', maxlength: '600', placeholder: 'پاسخ خود را بنویسید', 'aria-label': 'پاسخ آزاد به این پرسش' });
        const submit = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'ثبت پاسخ' });
        submit.addEventListener('click', () => { const value = free.value.trim(); if (value) setAnswer(value); else free.focus(); });
        root.append(h('div', { class: 'ai-question-free' }, [free, submit]));
      }
      const skip = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'فعلاً از پاسخ به این پرسش می‌گذرم' });
      skip.addEventListener('click', () => setAnswer('فعلاً اطلاعاتی برای پاسخ به این پرسش ندارم یا مایل به پاسخ‌گویی نیستم.'));
      root.append(skip);
      if (answeredCount > 0 && current > 0) {
        const back = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'پرسش قبلی' });
        back.addEventListener('click', () => {
          const previous = (current - 1 + items.length) % items.length;
          answers[current] = null;
          current = previous;
          answers[current] = null;
          render();
        });
        root.append(back);
      }
    }
    render();
    return root;
  }

  function aiMessageNode(m, isLatest = false, aiIndex = 0) {
    // منشور §۶: عملیات کم‌تعداد روی هر پاسخ نهایی — کپی و ذخیره (ستاره). خروجی ورد/پی‌دی‌اف
    // فقط برای پیش‌نویس سند می‌ماند؛ برگرداندن سه دکمه زیر همه پیام‌ها (وضعیت پیش از #672) نیست.
    const actions = h('div', { class: 'ai-msg-actions' });
    if (m.documentDraft) {
      const word = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'دریافت فایل ورد' });
      word.addEventListener('click', () => downloadWordDocument(m.text, DOC_TYPES.find(([value]) => value === m.docType)?.[1] || 'سند حقوقی'));
      const pdf = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'چاپ یا دریافت پی‌دی‌اف' });
      pdf.addEventListener('click', () => { if (!printDocumentPdf(m.text, DOC_TYPES.find(([value]) => value === m.docType)?.[1] || 'سند حقوقی')) status.textContent = 'پنجره چاپ باز نشد؛ اجازه بازشدن پنجره را در مرورگر فعال کنید.'; });
      actions.append(word, pdf);
    }
    if (typeof m.text === 'string' && m.text.trim() && !m.greeting && !m.wizardStep && !m.wizardReview) {
      const copyBtn = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'کپی پاسخ', 'data-testid': 'assistant-copy-reply', 'aria-label': 'کپی پاسخ دستیار' });
      let copyRevertTimer = null;
      copyBtn.addEventListener('click', async () => {
        const ok = await copyTextToClipboard(m.text);
        if (copyRevertTimer) clearTimeout(copyRevertTimer);
        copyBtn.textContent = ok ? 'کپی شد ✓' : 'کپی نشد';
        if (!ok) status.textContent = 'کپی خودکار انجام نشد؛ متن را انتخاب کنید.';
        copyRevertTimer = setTimeout(() => { copyBtn.textContent = 'کپی پاسخ'; }, 2000);
      });
      // شناسهٔ پاسخ در لحظهٔ کلیک با threadId جاری ساخته می‌شود تا پس از ساخت رشته
      // (persistTurn) هم درست بماند؛ renderLog پس از persist دوباره رندر می‌کند.
      const saveBtn = h('button', { class: 'btn secondary ai-mini', type: 'button', 'data-testid': 'assistant-save-reply', 'aria-label': 'ذخیره پاسخ' });
      const syncSaveBtn = () => {
        const savedNow = savedReplies.isSaved(savedReplyId(threadId, aiIndex, m.text));
        saveBtn.textContent = savedNow ? '★ ذخیره شد' : '☆ ذخیره پاسخ';
        saveBtn.setAttribute('aria-pressed', savedNow ? 'true' : 'false');
      };
      syncSaveBtn();
      saveBtn.addEventListener('click', () => {
        const result = savedReplies.toggle({
          id: savedReplyId(threadId, aiIndex, m.text),
          threadId: threadId ?? null,
          threadTitle: (history.find((item) => item.role === 'user')?.text || '').slice(0, 60),
          createdAt: typeof m.createdAt === 'number' ? m.createdAt : null,
          savedAt: Date.now(),
          text: m.text,
          mode,
        });
        if (!result.ok) {
          status.textContent = 'ذخیره در این مرورگر انجام نشد؛ فضای ذخیره‌سازی مرورگر را بررسی کنید.';
          syncSaveBtn();
          return;
        }
        syncSaveBtn();
      });
      actions.append(copyBtn, saveBtn);
    }

    // در چت دونفره برچسب متنی نقش نیست؛ نقش برای صفحه‌خوان با aria-label روی حباب حفظ می‌شود.
    const children = [];
    if (m.text) children.push(h('div', { class: 'ai-text pre-wrap', text: m.text }));
    const messageSources = [];
    const mappedMessageSources = (Array.isArray(m.sources) ? m.sources : [])
      .map((source) => ({ title: String(source?.title || 'منبع برخط').slice(0, 180), url: safeAssistantSourceUrl(source?.url), domain: String(source?.domain || '').slice(0, 100) }))
      .filter((source) => source.url);
    if (m.status !== 'need_info') messageSources.push(...mappedMessageSources);
    if (messageSources.length) {
      children.push(h('section', { class: 'ai-sources' }, [
        h('strong', { text: 'منابع جست‌وجوی برخط' }),
        h('ol', {}, messageSources.map((source) => h('li', {}, [
          h('a', { href: source.url, target: '_blank', rel: 'noopener noreferrer', text: source.title }),
          source.domain ? h('span', { class: 'muted', text: ' · ' + source.domain }) : null,
        ].filter(Boolean)))),
      ]));
    }
    if (m.status !== 'need_info' && typeof m.disclaimer === 'string' && m.disclaimer.trim()) {
      children.push(h('p', { class: 'ai-disclaimer muted', text: m.disclaimer }));
    }
    const rawQuestionOptions = Array.isArray(m.questionOptions) ? m.questionOptions : [];
    const seenQuestionKeys = new Set();
    const questionOptions = rawQuestionOptions.filter((item) => {
      if (!item || typeof item.question !== 'string') return false;
      const key = questionKey(item.question);
      if (!key || seenQuestionKeys.has(key)) return false;
      seenQuestionKeys.add(key);
      return true;
    });
    // اگر مدل برای مشاوره پرسش‌های انتخابی ساخته است، فهرست پرسش‌های متنیِ موازی
    // نمایش داده نمی‌شود؛ این دو خروجی غالباً یک موضوع را با عبارت‌بندی متفاوت تکرار می‌کنند.
    // پرسش‌های دستی فقط وقتی نمایش داده می‌شوند که هیچ پرسش انتخابی وجود نداشته باشد.
    const freeQuestions = questionOptions.length
      ? []
      : (Array.isArray(m.questions) ? m.questions : []).filter((question) => {
        if (typeof question !== 'string' || !question.trim()) return false;
        const key = questionKey(question);
        if (!key || seenQuestionKeys.has(key)) return false;
        seenQuestionKeys.add(key);
        return true;
      });
    const questionItems = [
      ...questionOptions.filter((item) => item && typeof item.question === 'string').map((item) => ({
        question: item.question,
        options: (Array.isArray(item.options) ? item.options : []).filter((value) => typeof value === 'string').slice(0, 8),
        allowOther: item.allowOther !== false,
      })),
      ...freeQuestions.map((question) => ({ question, options: [], allowOther: true })),
    ];
    // در مشاوره هر بار فقط مهم‌ترین ابهام پرسیده می‌شود؛ پاسخ کاربر به مدل برمی‌گردد
    // تا پرسش بعدی بر پایه همان پاسخ انتخاب شود یا پاسخ نهایی تولید شود.
    const activeQuestionItems = mode === 'consult' ? questionItems.slice(0, 1) : questionItems;
    if (m.status === 'need_info' && activeQuestionItems.length && isLatest && !m.followupAnswered) children.push(questionStepper(activeQuestionItems, m.resumeAnswers || {}, m));
    // مورد ۱۶: انتخاب نوع سند و مراحل ویزارد داخل جریان چت رندر می‌شوند، نه در پنل زیر چت.
    if (Array.isArray(m.docChoices) && m.docChoices.length && isLatest && acceptedConclusion && !wizardActive) children.push(docChoiceNode(m));
    if (m.wizardStep && isLatest && wizardActive && wizardEngine && m.wizardStep.docType === wizardDocType) children.push(wizardStepNode(m));
    if (m.wizardReview && isLatest && wizardActive && wizardEngine) children.push(wizardReviewNode(m));
    if (m.text && actions.hasChildNodes()) children.push(actions);
    const time = formatMessageTime(m.createdAt);
    if (time) children.push(h('time', { class: 'ai-msg-time', datetime: new Date(m.createdAt).toISOString(), text: time }));
    return h('li', { class: 'ai-msg ai-msg-ai', 'aria-label': 'پیام دستیار' }, [
      h('span', { class: 'ai-msg-avatar', 'aria-hidden': 'true', text: '⚖' }),
      h('div', { class: 'ai-msg-body' }, children),
    ]);
  }

  // مورد ۱۲: کارت فایل پیوست در همان حباب کاربر؛ بندانگشتی تصویر از Blob URL محلی است و
  // دانلود فقط در همین نشست ممکن است، چون محتوای فایل ذخیره نمی‌شود.
  function attachmentCardNode(atts) {
    return h('div', { class: 'ai-file-card' }, [
      ...atts.map((att) => h('div', { class: 'ai-file-item' }, [
        att.kind === 'image' && att.url
          ? h('img', { class: 'ai-file-thumb', src: att.url, alt: att.name })
          : h('span', { class: 'ai-file-icon', 'aria-hidden': 'true', text: att.label }),
        h('div', { class: 'ai-file-meta' }, [
          h('span', { class: 'ai-file-name', text: att.name }),
          h('span', { class: 'muted', text: `${att.label} · ${formatSize(att.size)}` }),
        ]),
        att.url ? h('a', { class: 'ai-file-download', href: att.url, download: att.name, text: 'دانلود' }) : null,
      ].filter(Boolean))),
      h('p', { class: 'muted ai-file-note', text: 'محتوای فایل ذخیره نمی‌شود؛ دانلود فقط در همین نشست و در همین صفحه ممکن است.' }),
    ]);
  }

  // ارتفاع موج نمایشی پیام صوتی؛ فقط تزئینی است و صدای واقعی را نشان نمی‌دهد.
  const VOICE_WAVE_HEIGHTS = [8, 14, 20, 11, 18, 24, 13, 19, 9, 15, 21, 12];

  /** حباب پیام صوتی کاربر: دکمه پخش + موج + مدت‌زمان. فایل فقط در حافظه همین صفحه است و پس از رفرش به متن فرومی‌کاهد. */
  function voiceMessageNode(voice) {
    const play = h('button', { class: 'btn secondary ai-voice-play', type: 'button', text: '▶', 'aria-label': 'پخش پیام صوتی' });
    const wave = h('span', { class: 'ai-voice-wave', 'aria-hidden': 'true' }, VOICE_WAVE_HEIGHTS.map((height) => h('span', { style: `height:${height}px` })));
    const duration = h('span', { class: 'ai-voice-duration', text: formatVoiceDuration(voice.durationMs) });
    let audio = null;
    play.addEventListener('click', () => {
      if (audio && !audio.paused) {
        audio.pause();
        play.textContent = '▶';
        play.setAttribute('aria-label', 'پخش پیام صوتی');
        return;
      }
      if (!audio) {
        audio = new Audio(voice.audioUrl);
        audio.setAttribute('playsinline', '');
        audio.addEventListener('ended', () => {
          play.textContent = '▶';
          play.setAttribute('aria-label', 'پخش پیام صوتی');
        });
        audio.addEventListener('error', () => {
          play.textContent = '▶';
          play.setAttribute('aria-label', 'پخش پیام صوتی');
          status.textContent = 'پخش پیام صوتی ممکن نشد.';
        });
      }
      audio.play().then(() => {
        play.textContent = '⏸';
        play.setAttribute('aria-label', 'توقف پخش پیام صوتی');
      }).catch(() => { status.textContent = 'پخش پیام صوتی ممکن نشد.'; });
    });
    return h('div', { class: 'ai-voice-msg', role: 'group', 'aria-label': `پیام صوتی، مدت ${formatVoiceDuration(voice.durationMs)}` }, [play, wave, duration]);
  }

  function userMessageNode(m) {
    // در چت دونفره برچسب متنی نقش نیست؛ نقش برای صفحه‌خوان با aria-label روی حباب حفظ می‌شود.
    const children = [];
    const text = m.displayText || m.text;
    if (text) children.push(h('div', { class: 'ai-text pre-wrap', text }));
    if (Array.isArray(m.attachments) && m.attachments.length) children.push(attachmentCardNode(m.attachments));
    if (m.voice?.audioUrl) children.push(voiceMessageNode(m.voice));
    const time = formatMessageTime(m.createdAt);
    if (time) children.push(h('time', { class: 'ai-msg-time', datetime: new Date(m.createdAt).toISOString(), text: time }));
    return h('li', { class: 'ai-msg ai-msg-user', 'aria-label': 'پیام شما' }, children);
  }

  function renderLog({ revealLatest = false } = {}) {
    const lastAiIndex = history.reduce((found, item, index) => (item.role === 'ai' ? index : found), -1);
    const nodes = [];
    let lastDayKey = '';
    let aiOrdinal = -1;
    history.forEach((m, index) => {
      const dayKey = tehranDayKey(m.createdAt);
      if (dayKey && dayKey !== lastDayKey) {
        lastDayKey = dayKey;
        const label = formatMessageDateLabel(m.createdAt);
        nodes.push(h('li', { class: 'ai-date-separator', role: 'separator', 'aria-label': label }, [
          h('span', { text: label }),
        ]));
      }
      // ترتیب فقط میان پاسخ‌های ماندگار (ذخیره‌شده در رشته) شمرده می‌شود تا شناسه پس از
      // رفرش هم یکی بماند: خوش‌آمد و مرحله‌های ویزارد در رشته ذخیره نمی‌شوند و شمرده نمی‌شوند؛
      // پیام دستیار با متن خالی (مثل need_info که با skipAi ذخیره نمی‌شود) هم شمرده نمی‌شود،
      // وگرنه شناسه ستاره پس از رفرش عوض می‌شود.
      if (m.role === 'ai' && typeof m.text === 'string' && m.text.trim() && !m.greeting && !m.wizardStep && !m.wizardReview) aiOrdinal += 1;
      nodes.push(m.role === 'ai' ? aiMessageNode(m, index === lastAiIndex, aiOrdinal) : userMessageNode(m));
    });
    log.replaceChildren(...nodes);
    emptyState.hidden = history.length > 0;
    stream.scrollTop = stream.scrollHeight;
    // نما باید روی انتهای گفت‌وگو بماند، نه وسط آن: وسط‌چین‌کردن کادر گفت‌وگو
    // (scrollIntoView با block:center) وقتی جریان بلندتر از نماست، صفحه را به
    // میانهٔ گفت‌وگو می‌برد و تازه‌ترین پیام، ورودی مرحلهٔ ویزارد و نوار ارسال
    // زیر نما می‌مانند — همان «بالا رفتن صفحه» پس از هر پاسخ ویزارد. پس انتهای
    // گفت‌وگو را به انتهای نما می‌بریم: اسکرول داخلی کادر (وقتی خودش اسکرول
    // می‌خورد) و اسکرول صفحه تا نوار ارسال (وقتی صفحه اسکرول می‌خورد)؛ هر کدام
    // که واقعاً اسکرول می‌خورد، همان جابه‌جا می‌شود و دیگری بی‌اثر می‌ماند.
    if (revealLatest) requestAnimationFrame(() => {
      // فقط پنجرهٔ پیام‌ها حرکت می‌کند؛ صفحه و هدر ثابت می‌مانند و ورودی پایین چت می‌ماند.
      stream.scrollTo({ top: stream.scrollHeight, behavior: 'smooth' });
    });
  }

  // ---------- کادر ارسال ----------
  const composerText = h('textarea', {
    class: voiceAllowed ? 'ai-input ai-chat-input' : 'ai-input',
    rows: voiceAllowed ? '1' : '3',
    maxlength: String(MESSAGE_LIMIT),
    'aria-label': voiceAllowed ? 'پیام به دستیار' : 'پیام یا شرح پرونده',
    placeholder: voiceAllowed ? 'پیام خود را برای دستیار بنویسید…' : 'موضوع دعوا، سمت موکل، مرجع رسیدگی، مرحله، خواسته، وقایع و دلایل موجود…',
  });
  const counter = h('span', { class: 'muted ai-counter', 'aria-live': 'polite', hidden: '', text: `0 / ${MESSAGE_LIMIT}` });
  let voiceMode = false;
  let recording = false;
  let voiceProcessing = false;
  let speaking = false;
  let recorder = null;
  let mediaStream = null;
  let audioChunks = [];
  let currentAudio = null;
  let currentAudioUrl = null;
  // ضبط تک‌پیامی با دکمه میکروفون کنار ورودی (جدا از گفت‌وگوی پیوسته): تا پایان رونویسی و ارسال true می‌ماند.
  let oneShotRecording = false;
  // زمان شروع ضبط جاری (برای مدت‌زمان حباب پیام صوتی) و نشانی‌های صوتی ساخته‌شده در همین نشست.
  let recordStartedAt = 0;
  const voiceAudioUrls = [];
  // پخش صوتی دستیِ هر پیام: شناسهٔ اجرای جاری (برای توقف پخش قبلی)، متن در حال پخش و حل‌کنندهٔ انتظار پایان تکهٔ جاری.
  let speechRun = 0;
  let speakingSource = '';
  let pendingSpeechResolve = null;
  let recordTimeout = null;
  let recognitionHandle = null;
  let liveRecognitionText = '';
  let browserSpeechHandle = null;
  let serverVoiceFallbackDone = false;
  let audioContext = null;
  let waveformAnalyser = null;
  let waveformSource = null;
  let waveformFrame = null;
  const voiceBtn = h('button', { class: 'btn ai-voice-toggle', type: 'button', text: 'شروع گفت‌وگوی صوتی' });
  const voiceEndBtn = h('button', { class: 'btn secondary ai-voice-end', type: 'button', text: 'پایان گفت‌وگو', hidden: '' });
  const playReplyBtn = h('button', { class: 'btn secondary ai-voice-play', type: 'button', text: 'پخش دوباره پاسخ', hidden: '' });
  // دکمه میکروفون چسبیده به باکس ورودی: ضبط تک‌پیامی (ضبط ← توقف ← رونویسی ← ارسال به‌عنوان پیام صوتی)،
  // جدا از حالت «گفت‌وگوی پیوسته» که پنل جداگانه دارد. هنگام گفت‌وگوی پیوسته غیرفعال است.
  // دکمه میکروفون کنار ورودی، به سبک واتس‌اپ: آیکون + برچسب؛ در موبایل فقط آیکون دیده می‌شود
  // و وضعیت ضبط با رنگ دکمه و نوار وضعیت صوتی نشان داده می‌شود.
  const micBtn = h('button', { class: 'btn secondary ai-mic', type: 'button', 'aria-label': 'ضبط پیام صوتی' }, [
    h('span', { class: 'ai-mic-icon', 'aria-hidden': 'true' }, [icon('mic', { size: 20 })]),
    h('span', { class: 'ai-mic-label', text: 'ضبط پیام صوتی' }),
  ]);
  micBtn.disabled = voiceEngine === 'none';
  const micLabel = micBtn.querySelector('.ai-mic-label');
  function syncMicButton() {
    const label = recording && oneShotRecording ? 'توقف ضبط و ارسال' : voiceProcessing && oneShotRecording ? 'در حال تبدیل گفتار…' : 'ضبط پیام صوتی';
    micLabel.textContent = label;
    micBtn.setAttribute('aria-label', label);
    micBtn.dataset.recording = (recording && oneShotRecording) ? 'true' : 'false';
    micBtn.disabled = voiceEngine === 'none' || voiceMode || busy || speaking || (voiceProcessing && oneShotRecording);
    // مورد منوی «+» هم با همان وضعیت غیرفعال می‌شود؛ syncMicButton فقط از
    // شنونده‌ها و جریان‌های ناهمگام پس از ساخته‌شدن کامل صفحه صدا می‌شود.
    micMenuItem.disabled = micBtn.disabled;
  }
  micBtn.addEventListener('click', async () => {
    if (voiceEngine === 'none' || busy || voiceProcessing || speaking || voiceMode) return;
    if (recording) { stopRecording(); return; }
    const started = await startRecording({ oneShot: true });
    if (!started) { oneShotRecording = false; syncMicButton(); }
  });
  function voiceHintForEngine(engine) {
    if (engine === 'server') return 'برای شروع گفت‌وگوی پیوسته، دکمه را بزنید و اجازه میکروفون را صادر کنید. پس از هر پاسخ، دستیار دوباره گوش می‌دهد؛ برای توقف، «پایان گفت‌وگو» را بزنید. صدای ضبط‌شده فقط برای تبدیل گفتار به متن به Gemini (سقف رایگان) فرستاده می‌شود و ممکن است برای بهبود محصولات گوگل استفاده شود؛ در تاریخچه ذخیره نمی‌شود.';
    if (engine === 'browser-live') return 'برای شروع گفت‌وگوی پیوسته، دکمه را بزنید و اجازه میکروفون را صادر کنید. پس از هر پاسخ، دستیار دوباره گوش می‌دهد؛ برای توقف، «پایان گفت‌وگو» را بزنید. گفتار در همین مرورگر به متن تبدیل می‌شود و صدا به سرور وفاغ فرستاده نمی‌شود؛ در کروم و سافاری تشخیص گفتار ممکن است از سرویس سازندهٔ مرورگر استفاده کند.';
    if (engine === 'browser-device') return 'برای شروع گفت‌وگوی پیوسته، دکمه را بزنید و اجازه میکروفون را صادر کنید. پس از هر پاسخ، دستیار دوباره گوش می‌دهد؛ برای توقف، «پایان گفت‌وگو» را بزنید. ضبط در همین دستگاه به متن تبدیل می‌شود (مدل Whisper روی دستگاه) و صدا از دستگاه شما خارج نمی‌شود؛ نخستین بار دانلود مدل چند ثانیه طول می‌کشد.';
    return 'ضبط صدا در این مرورگر پشتیبانی نمی‌شود؛ Safari یا Chrome را به‌روز کنید و مجوز میکروفون را بررسی کنید.';
  }
  const voiceWave = h('div', { class: 'ai-voice-wave', 'data-state': voiceEngine !== 'none' ? 'idle' : 'unsupported', role: 'img', 'aria-label': 'وضعیت گفت‌وگوی صوتی' },
    Array.from({ length: 9 }, () => h('span', { 'aria-hidden': 'true' }))
  );
  const waveformBars = Array.from(voiceWave.children);
  const voiceHint = h('span', { class: 'muted ai-voice-hint', role: 'status', 'aria-live': 'polite', text: voiceHintForEngine(voiceEngine) });
  // دکمه‌های صوتی (شروع/پایان گفت‌وگو، پخش دوباره) به منوی «+» منتقل شدند؛
  // این پنل فقط موج صدا و وضعیت را نشان می‌دهد و فقط هنگام فعالیت صوتی دیده می‌شود.
  const voicePanel = h('div', { class: 'ai-voice-panel', 'aria-label': 'وضعیت گفت‌وگوی صوتی' }, [
    voiceWave,
    voiceHint,
  ]);
  function setVoiceState(state, message) {
    voiceWave.dataset.state = state;
    voiceWave.setAttribute('aria-label', message);
    voiceHint.textContent = message;
    voiceBtn.textContent = recording ? 'پایان صحبت و ارسال' : voiceMode ? 'شروع صحبت' : 'شروع گفت‌وگوی صوتی';
    voiceBtn.setAttribute('aria-pressed', recording ? 'true' : 'false');
    voiceBtn.disabled = voiceEngine === 'none' || voiceProcessing || speaking || busy;
    voiceEndBtn.hidden = !voiceMode;
    voicePanel.dataset.active = (voiceMode || recording || speaking || voiceProcessing || (state !== 'idle' && state !== 'ready')) ? 'true' : 'false';
    syncMicButton();
  }
  function stopWaveform() {
    if (waveformFrame !== null) cancelAnimationFrame(waveformFrame);
    waveformFrame = null;
    waveformSource?.disconnect();
    waveformSource = null;
    waveformAnalyser = null;
    voiceWave.dataset.live = 'false';
    waveformBars.forEach((bar) => { bar.style.transform = 'scaleY(.12)'; });
  }
  function drawWaveform() {
    if (!waveformAnalyser || !waveformBars.length) return;
    const values = new Uint8Array(waveformAnalyser.frequencyBinCount);
    waveformAnalyser.getByteFrequencyData(values);
    const step = Math.max(1, Math.floor(values.length / waveformBars.length));
    waveformBars.forEach((bar, index) => {
      let total = 0;
      const start = index * step;
      for (let j = start; j < Math.min(values.length, start + step); j++) total += values[j];
      const level = total / Math.max(1, Math.min(step, values.length - start)) / 255;
      const height = Math.max(.09, Math.min(1, .10 + level * 2.25));
      bar.style.transform = `scaleY(${height.toFixed(2)})`;
    });
    waveformFrame = requestAnimationFrame(drawWaveform);
  }
  async function connectWaveform(source, monitorOutput = false) {
    stopWaveform();
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      if (!audioContext) audioContext = new AudioContextClass();
      if (audioContext.state === 'suspended') await audioContext.resume();
      waveformAnalyser = audioContext.createAnalyser();
      waveformAnalyser.fftSize = 128;
      waveformAnalyser.smoothingTimeConstant = .78;
      waveformSource = source;
      waveformSource.connect(waveformAnalyser);
      if (monitorOutput) waveformAnalyser.connect(audioContext.destination);
      voiceWave.dataset.live = 'true';
      drawWaveform();
    } catch (error) {
      console.info('assistant.waveform_unavailable', error?.name || 'Error');
      stopWaveform();
    }
  }
  async function connectMicrophoneWaveform() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!audioContext) audioContext = new AudioContextClass();
    await connectWaveform(audioContext.createMediaStreamSource(mediaStream), false);
  }
  async function connectPlaybackWaveform(audioElement) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!audioContext) audioContext = new AudioContextClass();
    await connectWaveform(audioContext.createMediaElementSource(audioElement), true);
  }
  function releaseMicrophone() {
    mediaStream?.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
  function closeAudioContext() {
    stopWaveform();
    if (audioContext && audioContext.state !== 'closed') audioContext.close().catch(() => {});
    audioContext = null;
  }
  function stopSpeaking() {
    // اجرای پخش جاری باطل می‌شود تا حلقهٔ تکه‌های speakReply در انتظار پایان صدا نماند.
    speechRun += 1;
    speakingSource = '';
    if (pendingSpeechResolve) {
      const resolve = pendingSpeechResolve;
      pendingSpeechResolve = null;
      resolve(false);
    }
    if (browserSpeechHandle) { browserSpeechHandle.cancel(); browserSpeechHandle = null; }
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.src = '';
      currentAudio = null;
    }
    if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = null;
    speaking = false;
    playReplyBtn.hidden = true;
    stopWaveform();
  }
  function stopVoiceMode() {
    voiceMode = false;
    oneShotRecording = false;
    if (recognitionHandle) { recognitionHandle.stop(); recognitionHandle = null; }
    liveRecognitionText = '';
    if (greetingAudio) { try { greetingAudio.pause(); } catch {} greetingAudio = null; }
    if (recordTimeout) clearTimeout(recordTimeout);
    recordTimeout = null;
    if (recorder && recording) {
      recording = false;
      try { recorder.stop(); } catch {}
    }
    recorder = null;
    audioChunks = [];
    releaseMicrophone();
    stopSpeaking();
    closeAudioContext();
    voiceProcessing = false;
    setVoiceState('idle', 'گفت‌وگوی صوتی متوقف شد.');
    voiceEndBtn.hidden = true;
  }
  /** متن شناسایی‌شده از گفتار را در کادر می‌گذارد و برای مشاوره می‌فرستد؛ در همهٔ موتورهای گفتار مشترک است. */
  async function submitRecognizedText(recognized, voice = null) {
    composerText.value = [composerText.value.trim(), recognized].filter(Boolean).join(' ').slice(0, MESSAGE_LIMIT);
    autosizeComposerText(); // شمارنده و جابه‌جایی میکروفون/ارسال هم همان‌جا به‌روز می‌شوند.
    setVoiceState('processing', 'متن گفتار دریافت شد؛ در حال ارسال برای مشاوره حقوقی…');
    const sent = await send({ voice });
    // در ضبط تک‌پیامی، پس از ارسال پرچم و وضعیت پردازش بازنشانی می‌شوند؛ در گفت‌وگوی
    // پیوسته send همین کار را می‌کند و این دو خط بی‌اثرند، ولی راهنما دست نمی‌خورد.
    oneShotRecording = false;
    voiceProcessing = false;
    if (!voiceMode && sent) setVoiceState('ready', 'پیام صوتی ارسال شد.');
  }

  /** نشانی صوتی درون‌صفحه‌ای برای حباب پیام صوتی؛ فقط در حافظه همین صفحه می‌ماند. */
  function voiceFromBlob(blob, durationMs) {
    if (!blob?.size || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
    const audioUrl = URL.createObjectURL(blob);
    voiceAudioUrls.push(audioUrl);
    return { audioUrl, durationMs: Math.max(0, durationMs || 0) };
  }

  /** تشخیص زندهٔ گفتار مرورگر: متن نهایی انباشته می‌شود و با «پایان صحبت و ارسال» فرستاده می‌شود. */
  function startLiveVoiceRecording() {
    if ((!voiceMode && !oneShotRecording) || recording || voiceProcessing || speaking || busy) return false;
    liveRecognitionText = '';
    const handle = startBrowserRecognition({
      onFinal: (text) => { liveRecognitionText = [liveRecognitionText, text].filter(Boolean).join(' '); },
      onInterim: (text) => {
        if (recording) setVoiceState('listening', text ? `در حال تشخیص: ${text}` : 'میکروفون فعال است؛ صحبت کنید. پس از پایان صحبت، دکمه «پایان صحبت و ارسال» را بزنید.');
      },
      onError: (code) => {
        // نشست را می‌بندیم تا تشخیص خودکار پس از خطا دوباره تلاش نکند؛ کاربر با «شروع صحبت» دوباره آغاز می‌کند.
        recognitionHandle?.stop();
        recording = false;
        oneShotRecording = false;
        recognitionHandle = null;
        const message = code === 'denied'
          ? 'اجازه تشخیص گفتار داده نشد؛ دسترسی میکروفون سایت را در تنظیمات مرورگر فعال کنید.'
          : code === 'network'
            ? 'سرویس تشخیص گفتار مرورگر در دسترس نیست؛ اتصال اینترنت را بررسی کنید یا از گفت‌وگوی متنی استفاده کنید.'
            : 'تشخیص گفتار در این مرورگر فعال نشد؛ دوباره تلاش کنید یا از گفت‌وگوی متنی استفاده کنید.';
        setVoiceState('error', message);
      },
      onEnd: () => { recognitionHandle = null; },
    });
    if (!handle) {
      setVoiceState('error', 'تشخیص گفتار در این مرورگر پشتیبانی نمی‌شود؛ از گفت‌وگوی متنی استفاده کنید.');
      oneShotRecording = false;
      return false;
    }
    recognitionHandle = handle;
    recording = true;
    setVoiceState('listening', 'میکروفون فعال است؛ صحبت کنید. پس از پایان صحبت، دکمه «پایان صحبت و ارسال» را بزنید.');
    return true;
  }

  async function stopLiveRecognitionAndSubmit() {
    recording = false;
    if (recognitionHandle) { recognitionHandle.stop(); recognitionHandle = null; }
    voiceProcessing = true;
    setVoiceState('processing', 'در حال ارسال گفتار…');
    const text = liveRecognitionText.trim();
    liveRecognitionText = '';
    if (!text) {
      voiceProcessing = false;
      oneShotRecording = false;
      setVoiceState('ready', 'گفتاری تشخیص داده نشد؛ دوباره صحبت کنید.');
      if (voiceMode) window.setTimeout(() => startRecording(), 350);
      return;
    }
    try {
      await submitRecognizedText(text);
    } catch (error) {
      console.error('assistant.voice_transcription_failed', error?.name || 'Error');
      voiceProcessing = false;
      setVoiceState('error', 'ارسال گفتار ناموفق بود؛ دوباره تلاش کنید.');
    }
  }

  async function startRecording({ oneShot = false } = {}) {
    if ((!voiceMode && !oneShot) || recording || voiceProcessing || speaking || busy || voiceEngine === 'none') return false;
    if (oneShot) oneShotRecording = true;
    if (voiceEngine === 'browser-live') return startLiveVoiceRecording();
    setVoiceState('connecting', 'در حال اتصال به میکروفون…');
    try {
      if (!mediaStream || !mediaStream.getAudioTracks().some((track) => track.readyState === 'live')) {
        mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      }
      if (!voiceMode && !oneShotRecording) { releaseMicrophone(); return false; }
      await connectMicrophoneWaveform();
      const preferredMime = pickRecordingMime();
      recorder = preferredMime
        ? new MediaRecorder(mediaStream, { mimeType: preferredMime, audioBitsPerSecond: 32000 })
        : new MediaRecorder(mediaStream);
      audioChunks = [];
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data?.size) audioChunks.push(event.data);
      });
      recorder.addEventListener('error', () => {
        recording = false;
        oneShotRecording = false;
        releaseMicrophone();
        recorder = null;
        setVoiceState('error', 'ضبط صدا با خطا متوقف شد؛ دوباره تلاش کنید.');
      }, { once: true });
      recorder.addEventListener('stop', () => {
        const mime = recorder?.mimeType || audioChunks[0]?.type || '';
        const blob = new Blob(audioChunks, { type: mime });
        audioChunks = [];
        recorder = null;
        if (!voiceMode && !oneShotRecording) return;
        if (!blob.size) {
          oneShotRecording = false;
          setVoiceState('error', 'صدایی ضبط نشد؛ دوباره صحبت کنید.');
          return;
        }
        const durationMs = recordStartedAt ? Date.now() - recordStartedAt : 0;
        transcribeVoice(blob, durationMs).catch((error) => {
          console.error('assistant.voice_transcription_failed', error?.name || 'Error');
          voiceProcessing = false;
          oneShotRecording = false;
          setVoiceState('error', 'تبدیل صدا به متن انجام نشد؛ اتصال اینترنت و دسترسی میکروفون را بررسی و دوباره تلاش کنید.');
        });
      }, { once: true });
      recordStartedAt = Date.now();
      recorder.start();
      recording = true;
      setVoiceState('listening', 'میکروفون فعال است؛ صحبت کنید. پس از پایان صحبت، دکمه «پایان صحبت و ارسال» را بزنید. موج صدا شدت واقعی صدای شما را نشان می‌دهد.');
      recordTimeout = window.setTimeout(() => {
        if (recording) stopRecording();
      }, 90000);
      return true;
    } catch (error) {
      releaseMicrophone();
      recorder = null;
      oneShotRecording = false;
      const message = error?.name === 'NotAllowedError' || error?.name === 'SecurityError'
        ? 'اجازه میکروفون صادر نشد؛ دسترسی میکروفون سایت را در تنظیمات Safari فعال کنید.'
        : error?.name === 'NotFoundError'
          ? 'میکروفونی در دستگاه پیدا نشد.'
          : 'شروع ضبط ممکن نشد؛ مجوز میکروفون و تنظیمات مرورگر را بررسی کنید.';
      setVoiceState('error', message);
      return false;
    }
  }
  function stopRecording() {
    if (!recording) return;
    if (voiceEngine === 'browser-live') { stopLiveRecognitionAndSubmit(); return; }
    if (!recorder) return;
    recording = false;
    stopWaveform();
    if (recordTimeout) clearTimeout(recordTimeout);
    recordTimeout = null;
    voiceProcessing = true;
    setVoiceState('processing', 'ضبط پایان یافت؛ در حال تبدیل گفتار به متن…');
    try { recorder.stop(); } catch {
      voiceProcessing = false;
      oneShotRecording = false;
      releaseMicrophone();
      setVoiceState('error', 'پایان ضبط با خطا روبه‌رو شد؛ دوباره تلاش کنید.');
    }
  }
  async function transcribeVoice(blob, durationMs = 0) {
    const mimeType = baseMime(blob.type || 'audio/mp4');
    if (!['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav'].includes(mimeType)) {
      voiceProcessing = false;
      oneShotRecording = false;
      setVoiceState('error', 'قالب ضبط صدا در این مرورگر پشتیبانی نمی‌شود؛ Safari را به‌روز کنید.');
      return;
    }
    if (voiceEngine === 'browser-device') {
      setVoiceState('processing', 'ضبط پایان یافت؛ در حال تبدیل گفتار به متن روی همین دستگاه…');
      try {
        const text = await transcribeBlobOnDevice(blob, {
          language: 'persian',
          onProgress: (stage) => {
            if (stage === 'loading-model') setVoiceState('processing', 'در حال آماده‌سازی مدل گفتار روی دستگاه؛ نخستین بار چند ثانیه طول می‌کشد…');
            else if (stage === 'decoding') setVoiceState('processing', 'در حال آماده‌سازی فایل صوتی روی دستگاه…');
            else if (stage === 'transcribing') setVoiceState('processing', 'مدل روی همین دستگاه در حال تبدیل گفتار به متن است…');
          },
        });
        if (!voiceMode && !oneShotRecording) { voiceProcessing = false; return; }
        const recognized = text.trim();
        if (!recognized) {
          voiceProcessing = false;
          oneShotRecording = false;
          setVoiceState('ready', 'گفتاری تشخیص داده نشد؛ دوباره صحبت کنید.');
          if (voiceMode) window.setTimeout(() => startRecording(), 350);
          return;
        }
        await submitRecognizedText(recognized, voiceFromBlob(blob, durationMs));
      } catch (error) {
        console.error('assistant.voice_transcription_failed', error?.name || 'Error');
        voiceProcessing = false;
        oneShotRecording = false;
        setVoiceState('error', 'تبدیل صدا به متن روی دستگاه انجام نشد؛ اتصال اینترنت (برای دانلود مدل) و دسترسی میکروفون را بررسی و دوباره تلاش کنید.');
      }
      return;
    }
    const data = await blobToBase64(blob);
    const result = await postJson('/api/ai/transcribe', { mimeType, data, language: 'fa' }, { timeoutMs: 120000 });
    if (!result.ok || !result.data?.ok) {
      const code = result.data?.error || (result.timeoutError ? 'AI_REQUEST_TIMEOUT' : result.networkError ? 'NETWORK' : 'AI_UNAVAILABLE');
      // اگر صوت سروری در دسترس نبود و گفتار مرورگر هست، یک بار به گفتار مرورگر برمی‌گردیم.
      if (!serverVoiceFallbackDone && ['AI_ZERO_COST_AUDIO_DISABLED', 'AI_QUOTA', 'AI_UNAVAILABLE'].includes(code)) {
        const fallbackEngine = pickVoiceEngine({ serverAudio: false, support: browserVoiceSupport });
        if (fallbackEngine !== 'none') {
          serverVoiceFallbackDone = true;
          voiceEngine = fallbackEngine;
          voiceHint.textContent = voiceHintForEngine(voiceEngine);
          voiceProcessing = false;
          oneShotRecording = false;
          setVoiceState('ready', 'صوت سروری در دسترس نیست؛ گفت‌وگوی صوتی با گفتار مرورگر ادامه پیدا می‌کند.');
          if (voiceMode) window.setTimeout(() => startRecording(), 350);
          return;
        }
      }
      voiceProcessing = false;
      oneShotRecording = false;
      setVoiceState('error', `تبدیل گفتار ناموفق بود: ${errorText(code)} (کد: ${code})`);
      return;
    }
    if (!voiceMode && !oneShotRecording) { voiceProcessing = false; return; }
    const recognized = String(result.data.text || '').trim();
    if (!recognized) {
      voiceProcessing = false;
      oneShotRecording = false;
      setVoiceState('ready', 'گفتاری تشخیص داده نشد؛ دوباره صحبت کنید.');
      if (voiceMode) window.setTimeout(() => startRecording(), 350);
      return;
    }
    await submitRecognizedText(recognized, voiceFromBlob(blob, durationMs));
  }
  const VOICE_GREETING = VOICE_GREETING_TEXT;
  // فایل خوشامدگویی یک‌بار در شروع صفحه بررسی می‌شود (HEAD)؛ اگر نبود یا نوع آن صوتی نبود، از صدای مرورگر استفاده می‌شود.
  let greetingFileOk = false;
  let greetingAudio = null;
  fetch(VOICE_GREETING_AUDIO_SRC, { method: 'HEAD', cache: 'no-store' })
    .then((r) => { greetingFileOk = r.ok && (r.headers.get('content-type') || '').startsWith('audio/'); })
    .catch(() => { greetingFileOk = false; });

  // پخش فایل ذخیره‌شده، همزمان با کلیک کاربر (بدون فراخوانی Gemini). پس از پایان، ضبط آماده می‌شود.
  function playGreetingFile() {
    speaking = true;
    const audio = new Audio(VOICE_GREETING_AUDIO_SRC);
    audio.setAttribute('playsinline', '');
    audio.preload = 'auto';
    greetingAudio = audio;
    const finish = (message, startNext) => {
      speaking = false;
      greetingAudio = null;
      setVoiceState('ready', message);
      if (startNext && voiceMode) window.setTimeout(() => startRecording(), 300);
    };
    audio.addEventListener('ended', () => finish('خوشامدگویی تمام شد؛ حالا سؤال یا شرح پرونده‌تون رو بگید.', true));
    audio.addEventListener('error', () => finish('فایل خوشامدگویی پخش نشد؛ متن آن بالا نوشته شده است. «شروع صحبت» را بزنید.', false));
    audio.play().catch(() => finish('پخش خودکار مرورگر مسدود شد؛ متن را بخوانید و «شروع صحبت» را بزنید.', false));
    setVoiceState('speaking', VOICE_GREETING);
  }

  function speakGreeting() {
    if (!voiceMode) return;
    if (greetingFileOk) { playGreetingFile(); return; }
    if (voiceEngine !== 'server') { speakGreetingWithSpeechSynthesis(); return; }
    // تا زمان نصب فایل خوشامدگویی باکیفیت، صدای فارسی نامطمئن سیستم را پخش نکن.
    speaking = false;
    setVoiceState('ready', 'خوشامدگویی صوتی باکیفیت هنوز نصب نشده است؛ متن خوشامدگویی را بخوانید. دستیار آماده شنیدن است.');
    startRecording();
  }

  function speakGreetingWithSpeechSynthesis() {
    if (!voiceMode) return;
    speaking = true;
    setVoiceState('speaking', 'در حال خوشامدگویی صوتی…');
    const handle = speakWithBrowserVoice(VOICE_GREETING, {
      onEnd: () => {
        speaking = false;
        browserSpeechHandle = null;
        setVoiceState('ready', 'خوشامدگویی تمام شد؛ حالا سؤال یا شرح پرونده‌تون رو بگید.');
        if (voiceMode) window.setTimeout(() => startRecording(), 300);
      },
      onError: () => {
        speaking = false;
        browserSpeechHandle = null;
        setVoiceState('ready', 'پخش خوشامدگویی ممکن نشد؛ می‌توانید گفت‌وگو را ادامه دهید.');
      },
    });
    browserSpeechHandle = handle;
    if (!handle && voiceMode) window.setTimeout(() => startRecording(), 300);
  }

  async function speakReply(text, { manual = false } = {}) {
    if (!text || (!voiceMode && !manual)) return;
    const spokenText = String(text).replace(/\[جای خالی:[^\]]*\]/g, 'جای خالی');
    // به‌جای بریدن پاسخ در ۲٬۰۰۰ نویسه، متن به تکه‌های حداکثر ۲٬۰۰۰ نویسه‌ای تقسیم و پی‌درپی پخش می‌شود.
    const chunks = chunkTextForSpeech(spokenText);
    if (!chunks.length) return;
    // پخش تازه، پخش قبلی را متوقف می‌کند تا دو صدا روی هم نیایند.
    stopSpeaking();
    speakingSource = text;
    if (voiceEngine !== 'server') { speakReplyWithBrowserVoice(chunks.join('\n'), { manual }); return; }
    const run = ++speechRun;
    speaking = true;
    setVoiceState('speaking', 'پاسخ دستیار در حال آماده‌سازی و پخش است…');
    try {
      for (let index = 0; index < chunks.length; index += 1) {
        if (run !== speechRun) return;
        const response = await fetch('/api/ai/speech', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', Accept: 'audio/wav' },
          body: JSON.stringify({ text: chunks[index], voice: 'Kore' }),
          // اگر سرویس گفتار کند باشد، سریع به صدای داخلی مرورگر برمی‌گردیم.
          signal: AbortSignal.timeout(12_000),
        });
        if (!response.ok) {
          let code = 'AI_UNAVAILABLE';
          try { code = (await response.json())?.error || code; } catch {}
          throw new Error(code);
        }
        const audioBlob = await response.blob();
        if (run !== speechRun) return;
        if (!audioBlob.size) throw new Error('EMPTY_AUDIO');
        if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
        currentAudioUrl = URL.createObjectURL(audioBlob);
        currentAudio = new Audio(currentAudioUrl);
        const audio = currentAudio;
        try {
          await connectPlaybackWaveform(audio);
          await audio.play();
          playReplyBtn.hidden = true;
        } catch (playError) {
          speaking = false;
          speakingSource = '';
          playReplyBtn.hidden = false;
          setVoiceState('ready', 'پاسخ صوتی آماده است؛ برای پخش روی «پخش دوباره پاسخ» بزنید.');
          console.info('assistant.voice_autoplay_blocked', playError?.name || 'Error');
          return;
        }
        const played = await new Promise((resolve) => {
          pendingSpeechResolve = resolve;
          audio.onended = () => { pendingSpeechResolve = null; resolve(true); };
          audio.onerror = () => { pendingSpeechResolve = null; resolve(false); };
        });
        if (run !== speechRun) return;
        if (!played) {
          speaking = false;
          speakingSource = '';
          playReplyBtn.hidden = false;
          setVoiceState('ready', 'پخش خودکار ممکن نشد؛ برای شنیدن پاسخ، «پخش دوباره پاسخ» را بزنید.');
          if (voiceMode) window.setTimeout(() => startRecording(), 500);
          return;
        }
      }
      speaking = false;
      speakingSource = '';
      currentAudio = null;
      if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
      currentAudioUrl = null;
      stopWaveform();
      setVoiceState('ready', voiceMode ? 'پاسخ تمام شد؛ دوباره گوش می‌دهم. برای پایان، «پایان گفت‌وگو» را بزنید.' : 'پخش پاسخ تمام شد.');
      if (voiceMode) window.setTimeout(() => startRecording(), 350);
    } catch (error) {
      speaking = false;
      speakingSource = '';
      console.warn('assistant.voice_playback_unavailable', error?.message || error?.name || 'Error');
      if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
      currentAudioUrl = null;
      currentAudio = null;
      speakReplyWithBrowserVoice(chunks.join('\n'), { manual });
    }
  }

  /** پخش پاسخ با صدای داخلی مرورگر؛ اگر پشتیبانی نشد، پاسخ فقط نوشتاری می‌ماند. */
  function speakReplyWithBrowserVoice(spokenText, { manual = false } = {}) {
    if (!voiceMode && !manual) return;
    speaking = true;
    setVoiceState('speaking', 'پخش پاسخ با صدای مرورگر…');
    const handle = speakWithBrowserVoice(spokenText, {
      onEnd: () => {
        speaking = false;
        speakingSource = '';
        browserSpeechHandle = null;
        setVoiceState('ready', voiceMode ? 'پاسخ تمام شد؛ دوباره گوش می‌دهم. برای پایان، «پایان گفت‌وگو» را بزنید.' : 'پخش پاسخ تمام شد.');
        if (voiceMode) window.setTimeout(() => startRecording(), 350);
      },
      onError: () => {
        speaking = false;
        speakingSource = '';
        browserSpeechHandle = null;
        setVoiceState('ready', 'پاسخ به‌صورت نوشتاری آماده است؛ برای ادامه گفت‌وگو «شروع صحبت» را بزنید.');
      },
    });
    browserSpeechHandle = handle;
    if (!handle) {
      speaking = false;
      speakingSource = '';
      playReplyBtn.hidden = true;
      setVoiceState('ready', 'پاسخ به‌صورت نوشتاری آماده است؛ برای ادامه گفت‌وگو «شروع صحبت» را بزنید.');
    }
  }
  voiceBtn.disabled = voiceEngine === 'none';
  voiceBtn.setAttribute('aria-pressed', 'false');
  voiceBtn.addEventListener('click', () => {
    if (voiceEngine === 'none' || voiceProcessing || speaking) return;
    if (recording) { stopRecording(); return; }
    if (!voiceMode) {
      voiceMode = true;
      voiceEndBtn.hidden = false;
      speakGreeting();
      return;
    }
    startRecording();
  });
  voiceEndBtn.addEventListener('click', stopVoiceMode);
  playReplyBtn.addEventListener('click', async () => {
    if (!currentAudio) return;
    try {
      await currentAudio.play();
      playReplyBtn.hidden = true;
      speaking = true;
      setVoiceState('speaking', 'پاسخ دستیار در حال پخش است…');
    } catch {
      setVoiceState('error', 'پخش پاسخ ممکن نشد؛ صدای دستگاه و تنظیمات مرورگر را بررسی کنید.');
    }
  });
  // ورودی به سبک واتس‌اپ با محتوا رشد می‌کند (تا سقف ۱۳۰ پیکسل CSS) تا جای‌نما و
  // متن چندخطی در جعبهٔ باریک ردیف ورودی بریده نشوند؛ پیش از اتصال به DOM هیچ کاری نمی‌کند.
  // علت دیده‌نشدن جعبهٔ متن در میز محاکمه همین‌جا بود: scrollHeight جای‌نمای
  // خالی را هم می‌سنجد؛ جای‌نمای بلند میز محاکمه در جعبهٔ باریک چند خط می‌شد و
  // ورودی خالی را تا سقف ۱۳۰ پیکسل باد می‌کرد (در برابر ۵۱ پیکسلِ یک خط)، و
  // کامپوزرِ بلندشده زیر ناوبری پایین و بیرون نما می‌رفت. اندازه را بدون
  // جای‌نما می‌سنجیم تا ورودی خالی همیشه یک خط بماند؛ خواندن و برگرداندن
  // جای‌نما در یک فریم انجام می‌شود، پس چیزی چشمک نمی‌زند.
  // شمارندهٔ نویسه فقط وقتی نزدیک سقف ۶۰۰۰ است دیده می‌شود؛ در حالت عادی
  // زیر ورودی هیچ چیز نیست.
  const COUNTER_WARN_AT = 5000;
  function updateCounter() {
    counter.textContent = `${composerText.value.length} / ${MESSAGE_LIMIT}`;
    counter.hidden = composerText.value.length < COUNTER_WARN_AT;
  }
  // جابه‌جایی میکروفون/ارسال به سبک واتس‌اپ: ورودی خالی → میکروفون؛
  // با تایپ → دکمهٔ گرد ارسال جای میکروفون را می‌گیرد.
  function syncSendMic() {
    const hasText = composerText.value.trim().length > 0;
    sendBtn.hidden = !hasText;
    micBtn.hidden = hasText;
  }
  // syncSendMic و updateCounter از اینجا صدا می‌شوند چون همهٔ جاهای تغییر متن
  // ورودی (تایپ، ارسال، گفت‌وگوی تازه، رونویسی صوتی، پرشدن از stepper) همان‌جا
  // autosize را هم صدا می‌زنند؛ پس جابه‌جایی دکمه‌ها همیشه با متن هماهنگ می‌ماند.
  function autosizeComposerText() {
    composerText.style.height = 'auto';
    const placeholder = composerText.placeholder;
    composerText.placeholder = '';
    const needed = composerText.scrollHeight;
    composerText.placeholder = placeholder;
    if (needed > 0) composerText.style.height = `${Math.min(needed, 130)}px`;
    syncSendMic();
    updateCounter();
  }
  composerText.addEventListener('input', autosizeComposerText);
  const fileInput = h('input', { type: 'file', accept: ATTACH_ACCEPT, multiple: '', hidden: '', 'aria-hidden': 'true', tabindex: '-1' });
  const attachBtn = h('button', { class: 'btn secondary', type: 'button', text: 'پیوست فایل' });
  attachBtn.setAttribute('aria-label', 'پیوست فایل: PDF، Word، تصویر یا متن');
  attachBtn.addEventListener('click', () => fileInput.click());
  const attachChip = h('div', { class: 'ai-attachment', hidden: '' });
  function renderAttachments() {
    attachChip.hidden = attachments.length === 0;
    attachChip.replaceChildren(
      ...attachments.map((a, i) => {
        const x = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'حذف' });
        x.setAttribute('aria-label', `حذف پیوست ${a.file.name}`);
        x.addEventListener('click', () => { attachments.splice(i, 1); renderAttachments(); });
        return h('div', { class: 'ai-attachment-item' }, [
          h('span', { class: 'ai-attachment-name', text: a.file.name }),
          h('span', { class: 'muted', text: `${a.label} · ${formatSize(a.file.size)}` }),
          x,
        ]);
      }),
      ...(attachments.length ? [h('p', { class: 'muted ai-privacy', text: ATTACH_PRIVACY_NOTE })] : []),
    );
  }
  fileInput.addEventListener('change', () => {
    const picked = Array.from(fileInput.files || []);
    fileInput.value = '';
    const problems = [];
    for (const file of picked) {
      const check = checkNewFile(file, attachments);
      if (check.ok) attachments.push({ file, label: check.label });
      else problems.push(`${file.name}: ${errorText(check.code)}`);
    }
    renderAttachments();
    status.textContent = problems.length ? problems.join(' ') : (picked.length ? 'پیوست شد. با ارسال، فایل برای بررسی همراه پیام فرستاده می‌شود.' : '');
  });

  // واتس‌اپ: دکمهٔ ارسال فقط آیکون است (دکمهٔ گرد سبز) و فقط وقتی متنی هست
  // دیده می‌شود؛ ورودی خالی → میکروفون. data-testid برای آزمون‌ها حفظ شده است.
  const sendBtn = h('button', { class: 'btn ai-send', type: 'button', 'data-testid': 'assistant-send', 'aria-label': 'ارسال پیام', hidden: '' }, [icon('send', { size: 20 })]);
  const newBtn = h('button', { class: 'btn secondary', type: 'button', text: 'گفت‌وگوی تازه' });
  const status = h('p', { class: 'muted ai-status', role: 'status', 'aria-live': 'polite' });
  // «تلاش دوباره» برای ذخیرهٔ خودکار (E4): فقط وقتی ذخیرهٔ نوبت ناموفق بود دیده می‌شود و
  // با خواندن پیام‌های رشته، فقط بخش‌های ذخیره‌نشده را دوباره می‌فرستد تا تکراری ساخته نشود.
  let lastPersist = null;
  const retrySaveBtn = h('button', { class: 'btn secondary ai-mini ai-retry-save', type: 'button', text: 'تلاش دوباره برای ذخیره', hidden: '' });
  retrySaveBtn.addEventListener('click', async () => {
    if (!lastPersist) return;
    retrySaveBtn.disabled = true;
    status.textContent = 'در حال تلاش دوباره برای ذخیره در تاریخچه…';
    try {
      let parts = { messages: lastPersist.messages || [], skipUser: Boolean(lastPersist.skipUser), skipAi: Boolean(lastPersist.skipAi) };
      if (threadId) {
        const res = await getJson(`/api/ai/threads/${encodeURIComponent(threadId)}/messages`);
        if (!res.ok) {
          status.textContent = 'دریافت وضعیت ذخیره انجام نشد؛ اتصال را بررسی کنید و دوباره تلاش کنید.';
          return;
        }
        parts = missingTurnParts(res.data?.messages || [], lastPersist);
        if (!parts.messages.length && parts.skipUser && parts.skipAi) {
          status.textContent = 'پاسخ از پیش در تاریخچه ذخیره شده است.';
          lastPersist = null;
          retrySaveBtn.hidden = true;
          return;
        }
      }
      const ok = await persistTurn(lastPersist.userText, lastPersist.aiText, lastPersist.metadata, { messages: parts.messages, skipUser: parts.skipUser, skipAi: parts.skipAi }).catch(() => false);
      if (ok) {
        status.textContent = 'ذخیره در تاریخچه انجام شد.';
        lastPersist = null;
        retrySaveBtn.hidden = true;
      } else {
        status.textContent = 'ذخیرهٔ پاسخ در تاریخچه هنوز انجام نشد؛ دوباره تلاش کنید.';
      }
    } catch {
      status.textContent = 'تلاش دوباره برای ذخیره انجام نشد؛ اتصال را بررسی کنید و دوباره تلاش کنید.';
    } finally {
      retrySaveBtn.disabled = false;
    }
  });
  const quotaLine = h('p', { class: 'muted ai-quota', role: 'status' });
  async function refreshQuota() {
    try {
      const res = await getJson('/api/ai/quota');
      if (!res.ok) { quotaLine.textContent = ''; return; }
      if (res.data?.unlimited === true) { quotaLine.textContent = 'سهمیهٔ شما نامحدود است.'; return; }
      if (typeof res.data?.remaining !== 'number') { quotaLine.textContent = ''; return; }
      const remaining = res.data.remaining;
      const limit = typeof res.data.limit === 'number' ? res.data.limit : 20;
      quotaLine.textContent = remaining > 0
        ? `پرسش‌های باقی‌مانده امروز: ${remaining.toLocaleString('fa-IR')} از ${limit.toLocaleString('fa-IR')}`
        : 'سهمیهٔ امروز به پایان رسیده است؛ از فردا دوباره می‌توانید پرسش بفرستید.';
    } catch { quotaLine.textContent = ''; }
  }
  refreshQuota();
  let acceptedConclusion = '';
  let draftFormData = null;
  let draftKnownFields = {};
  let wizardEngine = null;
  let wizardDocType = null;
  let wizardActive = false;
  let startDocumentWizard = null;
  const acceptBtn = h('button', { class: 'btn ai-accept-consultation', type: 'button', text: 'تأیید و ادامه', hidden: '' });
  const partyOneLabel = h('span', { text: 'خواهان ـ نام' });
  const partyTwoLabel = h('span', { text: 'خوانده ـ نام' });
  const partyOneAddressLabel = h('span', { text: 'خواهان ـ نشانی' });
  const partyTwoAddressLabel = h('span', { text: 'خوانده ـ نشانی' });
  const partyOneName = h('input', { type: 'text', class: 'ai-party-input', maxlength: '180', placeholder: 'نام و نام خانوادگی' });
  const partyOneAddress = h('textarea', { class: 'ai-party-input', rows: '2', maxlength: '1000', placeholder: 'نشانی کامل' });
  const partyTwoName = h('input', { type: 'text', class: 'ai-party-input', maxlength: '180', placeholder: 'نام و نام خانوادگی' });
  const partyTwoAddress = h('textarea', { class: 'ai-party-input', rows: '2', maxlength: '1000', placeholder: 'نشانی کامل' });
  function syncPartyLabels() {
    const labels = docSelect.value === 'contract' ? ['طرف اول', 'طرف دوم']
      : docSelect.value === 'criminal_complaint' ? ['شاکی', 'مشتکی‌عنه']
      : docSelect.value === 'appeal' ? ['تجدیدنظرخواه', 'تجدیدنظرخوانده']
      : docSelect.value === 'retrial' ? ['درخواست‌کننده اعاده دادرسی', 'طرف مقابل']
      : docSelect.value === 'third_party' ? ['معترض ثالث', 'طرف یا طرفین دعوای اصلی']
      : docSelect.value === 'opposition' ? ['واخواه', 'واخوانده']
      : docSelect.value === 'execution_objection' ? ['معترض یا محکوم‌علیه', 'طرف مقابل یا محکوم‌له']
      : ['خواهان', 'خوانده'];
    partyOneLabel.textContent = `${labels[0]} ـ نام`;
    partyOneAddressLabel.textContent = `${labels[0]} ـ نشانی`;
    partyTwoLabel.textContent = `${labels[1]} ـ نام`;
    partyTwoAddressLabel.textContent = `${labels[1]} ـ نشانی`;
  }
  const partyPanel = h('section', { class: 'ai-party-panel', hidden: '' }, [
    h('h3', { text: 'مشخصات اشخاص برای درج در سند' }),
    h('p', { class: 'muted', text: 'اطلاعات حقوقی و محتوای سند از گفت‌وگوی مشاوره استخراج می‌شود؛ اینجا فقط مشخصات و نشانی اشخاص را وارد کنید.' }),
    h('label', { class: 'ai-party-field' }, [partyOneLabel, partyOneName]),
    h('label', { class: 'ai-party-field' }, [partyOneAddressLabel, partyOneAddress]),
    h('label', { class: 'ai-party-field' }, [partyTwoLabel, partyTwoName]),
    h('label', { class: 'ai-party-field' }, [partyTwoAddressLabel, partyTwoAddress]),
  ]);
  // ---------- ویزارد سند داخل چت (مورد ۱۶) ----------
  // هر مرحلهٔ ویزارد یک پیام دستیار در log است و پاسخ کاربر یک حباب کاربر؛ داده‌ها در
  // همان نشست در wizardEngine می‌مانند. شرط «فقط پس از تأیید مشاوره» حفظ شده است.
  function pushWizardStepMessage() {
    const field = wizardEngine.current();
    if (!field) return;
    history.push({
      role: 'ai',
      createdAt: Date.now(),
      text: `مرحله ${(wizardEngine.index + 1).toLocaleString('fa-IR')} از ${wizardEngine.total.toLocaleString('fa-IR')} — ${field.label}${field.required ? ' (الزامی)' : ' (اختیاری)'}`,
      wizardStep: { docType: wizardDocType, key: field.key, label: field.label, kind: field.kind, required: field.required, index: wizardEngine.index, total: wizardEngine.total },
    });
  }

  function pushWizardReviewMessage() {
    const lines = wizardEngine.review().map((item) => `${item.label}: ${item.value || 'وارد نشده است'}`);
    history.push({ role: 'ai', text: `بازبینی اطلاعات پیش از تنظیم سند:\n${lines.join('\n')}`, wizardReview: true, createdAt: Date.now() });
  }

  function finishWizard(values) {
    wizardActive = false;
    wizardEngine = null;
    wizardDocType = null;
    draftFormData = values;
    status.textContent = 'اطلاعات تأیید شد؛ در حال تنظیم پیش‌نویس بر پایه نظر مشورتی پذیرفته‌شده هستیم.';
    composerText.value = '';
    autosizeComposerText();
    send();
  }

  function cancelWizard() {
    wizardActive = false;
    wizardEngine = null;
    wizardDocType = null;
    acceptedConclusion = '';
    draftFormData = null;
    draftKnownFields = {};
    mode = 'consult';
    syncMode();
    status.textContent = 'به گفت‌وگو بازگشتید؛ برای تنظیم سند، نتیجه مشاوره را دوباره تأیید کنید.';
    renderLog();
  }

  function answerWizardStep(input, value) {
    const field = wizardEngine.current();
    if (!field) return;
    const trimmed = String(value ?? '').trim();
    if (field.required && !trimmed) {
      status.textContent = 'تکمیل این مورد ضروری است.';
      input.focus();
      return;
    }
    const result = wizardEngine.answer(trimmed);
    if (!result.ok) {
      status.textContent = 'تکمیل این مورد ضروری است.';
      input.focus();
      return;
    }
    history.push({ role: 'user', text: trimmed || 'رد شد', wizardAnswer: field.key, createdAt: Date.now() });
    if (result.done) pushWizardReviewMessage();
    else pushWizardStepMessage();
    renderLog({ revealLatest: true });
  }

  function wizardStepNode(m) {
    const step = m.wizardStep;
    const input = step.kind === 'textarea'
      ? h('textarea', { class: 'ai-party-input', rows: '3', maxlength: '1200', placeholder: step.required ? 'این مورد را وارد کنید' : 'در صورت نیاز وارد کنید؛ در غیر این صورت رد کنید', 'aria-label': step.label })
      : h('input', { type: 'text', class: 'ai-party-input', maxlength: '1200', placeholder: step.required ? 'این مورد را وارد کنید' : 'در صورت نیاز وارد کنید؛ در غیر این صورت رد کنید', 'aria-label': step.label });
    input.value = wizardEngine.values[step.key] || '';
    const next = h('button', { class: 'btn ai-mini', type: 'button', text: step.index === step.total - 1 ? 'بازبینی اطلاعات' : 'مرحله بعد' });
    next.addEventListener('click', () => answerWizardStep(input, input.value));
    const actions = [next];
    if (!step.required) {
      const skip = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'رد کردن' });
      skip.addEventListener('click', () => answerWizardStep(input, ''));
      actions.push(skip);
    }
    if (step.index > 0) {
      const back = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'مرحله قبل' });
      back.addEventListener('click', () => {
        const current = wizardEngine.back(input.value);
        if (!current) return;
        // پیام مرحلهٔ جاری برداشته می‌شود تا مرحلهٔ قبل با مقدار قبلی دوباره نمایش داده شود.
        const at = history.lastIndexOf(m);
        if (at >= 0) history.splice(at, 1);
        pushWizardStepMessage();
        renderLog({ revealLatest: true });
      });
      actions.push(back);
    }
    const build = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'ساخت سند با اطلاعات فعلی' });
    build.addEventListener('click', () => {
      const field = wizardEngine.current();
      if (field) wizardEngine.values[field.key] = input.value.trim();
      const missing = wizardEngine.missingRequired();
      if (missing) {
        wizardEngine.jumpTo(missing.key);
        const at = history.lastIndexOf(m);
        if (at >= 0) history.splice(at, 1);
        pushWizardStepMessage();
        status.textContent = 'این مورد الزامی است؛ پیش از ساخت سند آن را تکمیل کنید.';
        renderLog({ revealLatest: true });
        return;
      }
      finishWizard(wizardEngine.buildValues());
    });
    actions.push(build);
    const cancel = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'بازگشت به گفت‌وگو' });
    cancel.addEventListener('click', cancelWizard);
    actions.push(cancel);
    const wrap = h('div', { class: 'ai-wizard-chat' }, [input, h('div', { class: 'ai-wizard-actions' }, actions)]);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && step.kind !== 'textarea') {
        event.preventDefault();
        answerWizardStep(input, input.value);
      }
    });
    return wrap;
  }

  function wizardReviewNode() {
    const confirm = h('button', { class: 'btn ai-mini', type: 'button', text: 'تأیید اطلاعات و تنظیم پیش‌نویس' });
    confirm.addEventListener('click', () => finishWizard(wizardEngine.buildValues()));
    const edit = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'اصلاح اطلاعات' });
    edit.addEventListener('click', () => {
      wizardEngine.restartFromStart();
      pushWizardStepMessage();
      renderLog({ revealLatest: true });
    });
    const cancel = h('button', { class: 'btn secondary ai-mini', type: 'button', text: 'بازگشت به گفت‌وگو' });
    cancel.addEventListener('click', cancelWizard);
    return h('div', { class: 'ai-wizard-chat' }, [h('div', { class: 'ai-wizard-actions' }, [confirm, edit, cancel])]);
  }

  function docChoiceNode(m) {
    return h('div', { class: 'assistant-document-grid', role: 'group', 'aria-label': 'اسناد پیشنهادی' }, m.docChoices.map((type) => {
      const label = DOC_TYPES.find(([value]) => value === type)?.[1] || type;
      const card = h('button', { class: 'assistant-document-card', type: 'button' }, [
        h('span', { class: 'assistant-document-copy' }, [
          h('strong', { text: label }),
          h('small', { text: type === m.suggestedDocType ? 'پیشنهاد دستیار بر اساس مشاوره' : 'سند مرتبط با موضوع' }),
        ]),
      ]);
      card.addEventListener('click', () => startDocumentWizard(type));
      return card;
    }));
  }

  acceptBtn.addEventListener('click', () => {
    const lastAssistant = [...history].reverse().find((item) => item.role === 'ai' && item.text);
    const lastAnswer = lastAssistant?.text || '';
    if (!lastAnswer) { status.textContent = 'ابتدا گفت‌وگوی مشاوره را تکمیل کنید.'; return; }
    stopVoiceMode();
    voicePanel.hidden = true;
    acceptedConclusion = lastAnswer;
    draftFormData = null;
    draftKnownFields = lastAssistant?.knownFields && typeof lastAssistant.knownFields === 'object' ? lastAssistant.knownFields : {};
    mode = 'draft';
    const recommendedType = lastAssistant?.suggestedDocType;
    docSelect.value = DOC_TYPES.some(([value]) => value === recommendedType && value !== 'other') ? recommendedType : 'petition';
    acceptBtn.hidden = true;
    syncMode();
    // مورد ۱۶: انتخاب نوع سند به‌صورت پیام در جریان چت می‌آید، نه در پنل زیر چت.
    const commonDocs = ['petition', 'notice', 'defense', 'appeal', 'letter'];
    const suggested = [recommendedType, ...commonDocs, 'contract']
      .filter((type, index, all) => type && all.indexOf(type) === index && type !== 'other' && DOC_TYPES.some(([value]) => value === type))
      .slice(0, 7);
    startDocumentWizard = (type) => {
      if (!acceptedConclusion) { status.textContent = 'تنظیم سند فقط پس از تأیید نتیجه مشاوره امکان‌پذیر است.'; return; }
      docSelect.value = type;
      syncMode();
      syncPartyLabels();
      if (docSelect.value === 'contract' && !contractSelect.value) {
        status.textContent = 'ابتدا نوع قرارداد را انتخاب کنید.';
        contractSelect.focus();
        return;
      }
      wizardDocType = docSelect.value;
      wizardEngine = createWizardEngine({ docType: wizardDocType, initialValues: draftKnownFields });
      wizardActive = true;
      if (wizardEngine.total) pushWizardStepMessage();
      else pushWizardReviewMessage();
      renderLog({ revealLatest: true });
    };
    history.push({
      role: 'ai',
      createdAt: Date.now(),
      text: 'نظر مشورتی پذیرفته شد. یکی از اسناد پیشنهادی را انتخاب کنید. سپس اطلاعات لازم، یک مورد در هر مرحله، در همین گفت‌وگو دریافت می‌شود. شرح وقایع و استدلال‌های مطرح‌شده در مشاوره دوباره پرسیده نخواهد شد.',
      docChoices: suggested,
      suggestedDocType: recommendedType || '',
    });
    renderLog({ revealLatest: true });
    status.textContent = 'نظر مشورتی پذیرفته شد. یکی از اسناد پیشنهادی را انتخاب کنید تا تکمیل مرحله‌ای آغاز شود.';
    composerText.focus();
  });

  // مورد ۱۶: ویرایشگر جداگانهٔ پیش‌نویس در partyPanel حذف شد؛ متن پیش‌نویس به‌صورت پیام
  // در تاریخچهٔ چت می‌ماند و دکمه‌های ورد/پی‌دی‌اف روی همان پیام دستیار هستند.

  // ---------- پاسخ مرحله‌ای (SSE) ----------
  // پاسخ دستیار را تدریجی نشان می‌دهد؛ اگر استریم پیش از نخستین تکه بشکند،
  // به مسیر غیراستریم برمی‌گردیم (بازگشت: { streamFailedBeforeDelta: true }).
  const STREAM_IDLE_TIMEOUT_MS = 45_000;
  const STREAM_TOTAL_TIMEOUT_MS = 180_000;
  async function sendAssistantStream(payload) {
    if (typeof ReadableStream === 'undefined') return { streamFailedBeforeDelta: true };
    const controller = new AbortController();
    const totalTimer = setTimeout(() => controller.abort(), STREAM_TOTAL_TIMEOUT_MS);
    let idleTimer = null;
    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => controller.abort(), STREAM_IDLE_TIMEOUT_MS);
    };
    let liveNode = null;
    let liveText = null;
    let gotDelta = false;
    let donePayload = null;
    let streamErrorCode = null;
    const cleanup = () => {
      clearTimeout(totalTimer);
      if (idleTimer) clearTimeout(idleTimer);
    };
    try {
      resetIdle();
      const response = await fetch('/api/ai/assistant/stream', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!response.ok) {
        let data = null;
        try { data = await response.json(); } catch { data = null; }
        if (data?.error) return { ok: false, data };
        return { streamFailedBeforeDelta: true };
      }
      if (!response.body) return { streamFailedBeforeDelta: true };
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let eventType = '';
      let dataLines = [];
      const dispatchEvent = () => {
        const data = dataLines.join('\n');
        const type = eventType || 'message';
        dataLines = [];
        eventType = '';
        if (!data) return;
        let parsed = null;
        try { parsed = JSON.parse(data); } catch { parsed = null; }
        if (type === 'progress') {
          if (parsed?.message) status.textContent = parsed.message;
          return;
        }
        if (type === 'delta') {
          const piece = typeof parsed?.text === 'string' ? parsed.text : '';
          if (!piece) return;
          if (!gotDelta) {
            gotDelta = true;
            pending.hidden = true;
            stopPendingProgress();
            hideTypingBubble();
            liveNode = h('li', { class: 'ai-msg ai-msg-ai ai-msg-streaming', 'aria-label': 'پیام دستیار' }, [
              h('span', { class: 'ai-msg-avatar', 'aria-hidden': 'true', text: '⚖' }),
              h('div', { class: 'ai-msg-body' }, [h('div', { class: 'ai-text pre-wrap' })]),
            ]);
            liveText = liveNode.querySelector('.ai-text');
            log.append(liveNode);
            emptyState.hidden = true;
            stream.scrollTop = stream.scrollHeight;
          }
          if (liveText) {
            liveText.textContent += piece;
            stream.scrollTop = stream.scrollHeight;
          }
          return;
        }
        if (type === 'done') {
          if (parsed && typeof parsed === 'object') donePayload = parsed;
          return;
        }
        if (type === 'error') {
          streamErrorCode = typeof parsed?.error === 'string' ? parsed.error : 'AI_UNAVAILABLE';
        }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        resetIdle();
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).replace(/\r$/, '');
          buffer = buffer.slice(idx + 1);
          if (line === '') { dispatchEvent(); continue; }
          if (line.startsWith('event:')) eventType = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
        }
        if (donePayload || streamErrorCode) break;
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split('\n')) {
          if (line.startsWith('event:')) eventType = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
        }
        dispatchEvent();
      }
    } catch (err) {
      if (!gotDelta) return { streamFailedBeforeDelta: true };
      streamErrorCode = err?.name === 'AbortError' ? 'AI_REQUEST_TIMEOUT' : 'AI_UNAVAILABLE';
    } finally {
      cleanup();
    }
    if (donePayload) {
      if (liveNode) liveNode.remove();
      return { ok: true, data: donePayload };
    }
    if (streamErrorCode) return { ok: false, data: { error: streamErrorCode } };
    if (gotDelta) return { ok: false, data: { error: 'AI_UNAVAILABLE' } };
    return { streamFailedBeforeDelta: true };
  }

  async function send({ displayText = '', historyText = '', skipUserEcho = false, persistMessages = null, voice = null } = {}) {
    if (busy) return;
    const rawTyped = composerText.value.trim();
    const contractLabel = CONTRACT_TYPES.find(([value]) => value === contractSelect.value)?.[1];
    let typed = rawTyped;
    if (mode === 'draft') {
      if (!acceptedConclusion) { status.textContent = 'تنظیم سند فقط پس از تأیید نتیجه مشاوره امکان‌پذیر است.'; return; }
      if (!draftFormData) { status.textContent = 'ابتدا اطلاعات مرحله‌ای سند را تکمیل و تأیید کنید.'; return; }
      const contractInfo = docSelect.value === 'contract' && contractLabel ? `\nنوع قرارداد: ${contractLabel}` : '';
      const fieldLabels = { partyOneName: 'نام شخص اول', partyOneAddress: 'نشانی شخص اول', partyTwoName: 'نام شخص دوم', partyTwoAddress: 'نشانی شخص دوم', court: 'مرجع قضایی', caseNumber: 'شماره پرونده', caseStage: 'مرحله رسیدگی', additionalDetails: 'اطلاعات تکمیلی', contractSubject: 'موضوع قرارداد', contractAmount: 'مبلغ و شیوه پرداخت', contractDuration: 'مدت قرارداد', incidentDate: 'تاریخ وقوع', incidentPlace: 'محل وقوع', evidenceSummary: 'دلایل و مدارک', issuingCourt: 'مرجع صادرکننده رأی', judgmentNumber: 'شماره دادنامه', judgmentDate: 'تاریخ دادنامه', notificationDate: 'تاریخ ابلاغ رأی', executionCaseNumber: 'شماره پرونده اجرایی', enforcementStage: 'مرحله عملیات اجرایی', enforcementCaseNumber: 'شماره پرونده اجرایی', disputedAction: 'اقدام اجرایی مورد اعتراض', noticeSubject: 'موضوع اظهارنامه', responseDeadline: 'مهلت مورد مطالبه' };
      const details = Object.entries(draftFormData).filter(([, value]) => String(value || '').trim()).map(([key, value]) => `${fieldLabels[key] || 'اطلاعات تکمیلی'}: ${String(value).trim()}`).join('\n');
      typed = [
        'نتیجه مشاوره که کاربر صریحاً تأیید کرده است:',
        'کاربر جمع‌بندی مشاوره را صریحاً پذیرفته است. تمام پیام‌های قبلی همین گفت‌وگو را برای استخراج وقایع، خواسته، ادله، مبانی قانونی و راهبرد به کار ببر.',
        `نوع سند انتخاب‌شده: ${DOC_TYPES.find(([value]) => value === docSelect.value)?.[1] || docSelect.value}`,
        contractInfo,
        'اطلاعات تکمیلی واردشده در مراحل فرم:',
        details,
        rawTyped ? `توضیح تکمیلی کاربر: ${rawTyped}` : '',
      ].filter(Boolean).join('\n\n');
    }
    if (mode !== 'consult' && docSelect.value === 'contract' && !contractLabel) {
      status.textContent = 'ابتدا نوع قرارداد را از فهرست انتخاب کنید.';
      contractSelect.focus();
      return;
    }
    if (!typed && !attachments.length && mode !== 'draft') { status.textContent = 'ابتدا شرح پرونده یا متن را بنویسید یا فایلی پیوست کنید.'; return; }
    if (typed.length > MESSAGE_LIMIT) {
      status.textContent = `متن بیش از ${MESSAGE_LIMIT.toLocaleString('fa-IR')} نویسه است. آن را کوتاه‌تر کنید یا بخش بلند را به‌صورت فایل پیوست کنید.`;
      return;
    }
    if (mode === 'consult') acceptBtn.hidden = true;
    busy = true;
    if (voiceMode) { voiceProcessing = true; setVoiceState('processing', 'در حال ارسال پیام صوتی و دریافت پاسخ…'); }
    sendBtn.disabled = true;
    attachBtn.disabled = true;
    pending.hidden = false;
    startPendingProgress();
    showTypingBubble();
    emptyState.hidden = true;
    stream.scrollTop = stream.scrollHeight;
    status.textContent = '';
    const sent = attachments.slice();
    let res;
    if (sent.length) {
      const form = new FormData();
      form.append('mode', mode);
      form.append('docType', docSelect.value);
      form.append('message', typed);
      form.append('history', JSON.stringify(trimHistory(history)));
      for (const a of sent) form.append('files', a.file, a.file.name);
      showUploadProgress({ percent: 0 });
      try {
        res = await postFormWithProgress('/api/ai/assistant', form, { timeoutMs: 65000, onProgress: showUploadProgress });
      } finally {
        hideUploadProgress();
      }
    } else {
      // اول مسیر استریم؛ اگر پیش از نخستین تکه بشکند، مسیر غیراستریم جایگزین می‌شود.
      res = await sendAssistantStream({ mode, docType: docSelect.value, message: typed, history: trimHistory(history) });
      if (res.streamFailedBeforeDelta) {
        res = await postJson('/api/ai/assistant', { mode, docType: docSelect.value, message: typed, history: trimHistory(history) }, { timeoutMs: 65000, networkRetries: 0 });
      }
    }
    stopPendingProgress();
    hideTypingBubble();
    busy = false;
    if (voiceMode) { voiceProcessing = false; setVoiceState('ready', 'پاسخ دریافت شد؛ در حال آماده‌سازی ادامه گفت‌وگو…'); }
    else voiceBtn.disabled = voiceEngine === 'none';
    sendBtn.disabled = false;
    attachBtn.disabled = false;
    pending.hidden = true;
    if (!res.ok || !res.data?.ok) {
      const code = res.data?.error || (res.timeoutError ? 'AI_REQUEST_TIMEOUT' : res.networkError ? 'NETWORK' : 'AI_UNAVAILABLE');
      status.textContent = assistantErrorText(code, { file: res.data?.file });
      if (voiceMode) setVoiceState('ready', 'ارسال گفتار ناموفق بود؛ متن حفظ شده است. برای تلاش دوباره «شروع صحبت» را بزنید.');
      refreshQuota();
      return false;
    }
    // مورد ۱۲: نام فایل دیگر به‌صورت `[پیوست: …]` در متن پیام نمی‌آید؛ کارت فایل در همان
    // حباب کاربر رندر می‌شود. محتوای فایل هرگز ذخیره نمی‌شود و Blob URL فقط در همین نشست معتبر است.
    const names = sent.map((a) => a.file.name);
    const userText = historyText || displayText || typed;
    const userAttachments = sent.map((a) => ({
      ...describeAttachment(a.file),
      url: typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(a.file) : '',
    }));
    if (!skipUserEcho) {
      history.push({ role: 'user', text: userText, createdAt: Date.now(), ...(displayText ? { displayText } : {}), ...(userAttachments.length ? { attachments: userAttachments } : {}), ...(voice ? { voice } : {}) });
    }
    const reply = summarizeReply(res.data, mode);
    const aiMetadata = {
      mode,
      status: res.data.status,
      questionOptions: Array.isArray(res.data.questionOptions) ? res.data.questionOptions : [],
      questions: Array.isArray(res.data.questions) ? res.data.questions : [],
      suggestedDocType: typeof res.data.suggestedDocType === 'string' ? res.data.suggestedDocType : '',
      knownFields: res.data.knownFields && typeof res.data.knownFields === 'object' ? res.data.knownFields : {},
      documentDraft: mode === 'draft' && res.data.status === 'ready' && !(res.data.questions || []).length,
      docType: mode === 'draft' ? docSelect.value : null,
      sources: Array.isArray(res.data.sources) ? res.data.sources.slice(0, 6).map((source) => ({
        type: 'google_search_grounding',
        title: String(source?.title || 'منبع برخط').slice(0, 180),
        url: safeAssistantSourceUrl(source?.url),
        domain: String(source?.domain || '').slice(0, 100),
        status: String(source?.status || '').slice(0, 120),
      })).filter((source) => source.url) : [],
      disclaimer: typeof res.data.disclaimer === 'string' ? res.data.disclaimer.slice(0, 500) : '',
    };
    history.push({ role: 'ai', text: reply, createdAt: Date.now(), ...aiMetadata });
    composerText.value = '';
    autosizeComposerText(); // شمارنده و جابه‌جایی میکروفون/ارسال هم همان‌جا به‌روز می‌شوند.
    attachments = [];
    renderAttachments();
    renderLog({ revealLatest: true });
    refreshQuota();
    // مورد ۱۶: پیش‌نویس به‌صورت پیام در چت می‌ماند (با دکمه‌های ورد/پی‌دی‌اف همان پیام)؛ ویرایشگر جداگانه حذف شد.
    // برای ذخیره در رشته، اگر متن کاربر خالی است (ارسال فقط‌فایل) نام فایل‌ها به‌عنوان متن ذخیره
    // می‌شود تا پیام در سوابق خالی نماند؛ در نشست جاری همان پیام با کارت فایل دیده می‌شود.
    const persistUserText = userText || (names.length ? `[پیوست: ${names.join('، ')}]` : '');
    const persistExtra = { messages: persistMessages, skipUser: skipUserEcho, skipAi: !reply.trim() };
    const saved = await persistTurn(persistUserText, reply, aiMetadata, persistExtra).catch(() => false);
    // شناسهٔ ستاره با threadId ساخته می‌شود؛ پس از ساخت رشته، دکمه‌ها را با شناسهٔ درست رندر کن.
    renderLog({ revealLatest: true });
    if (saved) {
      lastPersist = null;
      retrySaveBtn.hidden = true;
    } else {
      lastPersist = { userText: persistUserText, aiText: reply, metadata: aiMetadata, ...persistExtra };
      retrySaveBtn.hidden = false;
    }
    if (mode === 'consult' && voiceMode) speakReply(reply);
    // گزینه ورود به تنظیم سند فقط با اعلام آمادگی صریح سرور، بدون سؤال باز و با جمع‌بندی واقعی ظاهر می‌شود.
    if (mode === 'consult' && res.data.status === 'ready' && !(res.data.questions || []).length && reply.trim().length >= 120) acceptBtn.hidden = false;
    status.textContent = saved
      ? (mode === 'consult'
        ? (res.data.status === 'ready' ? 'اگر با جمع‌بندی مشاوره موافقید، نتیجه را تأیید کنید تا وارد مرحله تنظیم سند شوید.' : 'پرسش تکمیلی بعدی را پاسخ دهید؛ پس از تکمیل همه پرسش‌ها، پاسخ نهایی تهیه می‌شود.')
        : (mode === 'litigation' ? 'پاسخ آماده شد.' : mode === 'draft' && (res.data.status === 'need_info' || (res.data.questions || []).length) ? 'برای تکمیل پیش‌نویس، به پرسش‌های دستیار پاسخ دهید.' : 'خروجی آماده است.'))
      : 'پاسخ نمایش داده شد، اما ذخیرهٔ آن در تاریخچه انجام نشد.';
    return true;
  }

  function newConversation() {
    threadId = null;
    for (const m of history) {
      for (const att of (m.attachments || [])) {
        if (att.url) { try { URL.revokeObjectURL(att.url); } catch {} }
      }
    }
    for (const url of voiceAudioUrls) { try { URL.revokeObjectURL(url); } catch {} }
    voiceAudioUrls.length = 0;
    oneShotRecording = false;
    history.length = 0;
    stopVoiceMode();
    voicePanel.hidden = !voiceAllowed;
    acceptedConclusion = '';
    draftFormData = null;
    draftKnownFields = {};
    wizardActive = false;
    wizardEngine = null;
    wizardDocType = null;
    hideUploadProgress();
    acceptBtn.hidden = true;
    partyPanel.hidden = true;
    partyOneName.value = '';
    partyOneAddress.value = '';
    partyTwoName.value = '';
    partyTwoAddress.value = '';
    mode = MODES.some(([value]) => value === initialMode) ? initialMode : 'consult';
    docSelect.value = initialMode === 'litigation' || initialMode === 'research' ? 'other' : DOC_TYPES[0][0];
    composerText.value = '';
    autosizeComposerText(); // شمارنده و جابه‌جایی میکروفون/ارسال هم همان‌جا به‌روز می‌شوند.
    attachments = [];
    renderAttachments();
    syncMode();
    renderLog();
    status.textContent = '';
    lastPersist = null;
    retrySaveBtn.hidden = true;
    composerText.focus();
  }

  sendBtn.addEventListener('click', send);
  newBtn.addEventListener('click', newConversation);
  composerText.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      send();
    }
  });

  renderLog();
  if (initialThread && /^[1-9][0-9]{0,15}$/.test(initialThread)) loadThread(initialThread);

  // منوی ابزارها به سبک واتس‌اپ: دکمه «+» کنار ورودی، منو بالای ورودی باز می‌شود.
  // دکمه‌های موجود (پیوست، شروع/پایان گفت‌وگو، پخش دوباره) جابه‌جا می‌شوند، نه دوباره ساخته؛
  // پس هر ابزار دقیقاً یک‌بار در DOM است و منطق وضعیت آن‌ها دست نخورده است.
  // «ضبط پیام صوتی» هم در نوار ورودی (دکمه میکروفون) هست و هم در منو؛ مورد منو فقط
  // همان دکمه را صدا می‌زند، پس ضبط همیشه از یک مسیر اجرا می‌شود.
  // منوی «+» تمیزترین جا برای کنترل‌های حذف‌شده از پوسته است (به‌جای منوی همبرگر
  // هدر سایت که به نمونهٔ workspace دسترسی ندارد): تغییر حالت دستیار (هر ۶ حالت
  // + تنظیم قراردادها؛ گیت مشاوره در syncMode حفظ شده: حالت‌های دیگر تا پس از
  // تأیید نتیجه پنهان‌اند)، انتخاب نوع سند/قرارداد، گفت‌وگوی تازه، سوابق
  // گفت‌وگوها و سهمیهٔ باقی‌مانده — با همان عناصر موجود (جابه‌جا شده‌اند، نه
  // دوباره ساخته). انتخاب نوع سند در منو ماند (نه نوار باریک جداگانه)، چون فقط
  // در حالت‌های نیازمند سند دیده می‌شود (docWrap/contractWrap با همان hidden
  // قبلی) و افزودن ردیف دوم بالای پیام‌ها دوباره همان شلوغی ردیف حالت‌ها را
  // برمی‌گرداند.
  const plusBtn = h('button', { class: 'btn ai-plus-btn', type: 'button', text: '+', 'aria-label': 'ابزارها', 'aria-haspopup': 'true', 'aria-expanded': 'false' });
  const micMenuItem = h('button', { class: 'btn ai-plus-item', type: 'button', text: 'ضبط پیام صوتی', 'aria-label': 'ضبط پیام صوتی' });
  micMenuItem.addEventListener('click', () => { closePlusMenu(); micBtn.click(); });
  const historyMenuLink = h('a', { class: 'btn ai-plus-item', href: '#/assistant/history', text: 'سوابق گفت‌وگوها' });
  const modesMenuGroup = h('div', { class: 'ai-plus-menu-modes', role: 'group', 'aria-label': 'تغییر حالت دستیار' }, [...modeButtons, contractModeButton]);
  const docsMenuGroup = h('div', { class: 'ai-plus-menu-docs' }, [docWrap, contractWrap]);
  const plusMenu = h('div', { class: 'ai-plus-menu', hidden: '' }, [attachBtn, micMenuItem, voiceBtn, voiceEndBtn, playReplyBtn, modesMenuGroup, docsMenuGroup, newBtn, historyMenuLink, quotaLine]);
  function closePlusMenu() {
    if (plusMenu.hidden) return;
    plusMenu.hidden = true;
    plusBtn.setAttribute('aria-expanded', 'false');
  }
  plusBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    const willOpen = plusMenu.hidden;
    plusMenu.hidden = !willOpen;
    plusBtn.setAttribute('aria-expanded', String(willOpen));
  });
  // با انتخاب مورد، منو بسته می‌شود؛ استثنا «تنظیم قراردادها»ست: اگر هنوز نوع
  // قرارداد انتخاب نشده، منو باز می‌ماند تا نوع قرارداد از همان منو انتخاب شود.
  // شنونده روی خود منو است و با بستن صفحه جمع می‌شود.
  plusMenu.addEventListener('click', (event) => {
    const item = event.target.closest('button, a');
    if (!item) return;
    if (item === contractModeButton && !contractSelect.value) return;
    closePlusMenu();
  });
  const inputRow = h('div', { class: 'ai-input-row' }, [plusBtn, composerText, micBtn, sendBtn]);
  const inputWrap = h('div', { class: 'ai-input-wrap' }, [inputRow, plusMenu]);
  // زیر ورودی هیچ چیز نیست: خط سهمیه و لینک سوابق به منوی «+» رفتند؛
  // شمارنده فقط نزدیک سقف دیده می‌شود و status خالی فضا نمی‌گیرد (CSS).
  const composer = h('form', { class: voiceAllowed ? 'ai-composer ai-chat-composer' : 'ai-composer', 'aria-label': voiceAllowed ? 'چت با دستیار' : 'ارسال پیام' }, [
    acceptBtn, partyPanel, attachChip,
    inputWrap,
    fileInput,
    counter,
    pending,
    uploadProgress,
    voicePanel,
    status,
    retrySaveBtn,
  ]);
  composer.addEventListener('submit', (e) => { e.preventDefault(); send(); });

  voicePanel.hidden = !voiceAllowed;
  syncMode();
  // اندازهٔ اولیهٔ ورودی پس از اتصال به DOM (ورودی خالی یک خط است؛ با محتوا رشد می‌کند).
  requestAnimationFrame(autosizeComposerText);
  const shell = h('div', { class: 'ai-shell ai-whatsapp-shell' }, [
    h('section', { class: 'ai-main ai-whatsapp-main', 'aria-label': 'گفت‌وگو با دستیار' }, [stream, composer]),
  ]);
  if (assistantViewportAbortController) assistantViewportAbortController.abort();
  const viewportController = new AbortController();
  assistantViewportAbortController = viewportController;
  const syncAssistantViewport = () => {
    const height = window.visualViewport?.height;
    if (Number.isFinite(height) && height > 0) {
      document.body.style.setProperty('--assistant-chat-viewport-height', `${Math.round(height)}px`);
    }
  };
  syncAssistantViewport();
  window.addEventListener('resize', syncAssistantViewport, { signal: viewportController.signal });
  window.visualViewport?.addEventListener('resize', syncAssistantViewport, { signal: viewportController.signal });
  window.visualViewport?.addEventListener('scroll', syncAssistantViewport, { signal: viewportController.signal });
  window.addEventListener('hashchange', () => {
    document.body.style.removeProperty('--assistant-chat-viewport-height');
    viewportController.abort();
    if (assistantViewportAbortController === viewportController) assistantViewportAbortController = null;
  }, { once: true, signal: viewportController.signal });
  // بستن منوی «+» با کلیک بیرون از آن یا Escape؛ شنونده‌ها روی پوستهٔ چت‌اند تا با
  // تعویض مسیر، همراه DOM قدیمی جمع شوند و روی document انباشته نشوند.
  shell.addEventListener('click', (event) => {
    if (!plusMenu.hidden && !plusMenu.contains(event.target) && !plusBtn.contains(event.target)) closePlusMenu();
  });
  shell.addEventListener('keydown', (event) => { if (event.key === 'Escape') closePlusMenu(); });
  return shell;
}

/** صفحهٔ سوابق گفت‌وگوهای دستیار: فهرست، جست‌وجو، تغییر نام، خروجی ورد و حذف. */
export function assistantHistoryPage() {
  const list = h('ul', { class: 'ai-thread-list ai-history-list', 'aria-label': 'سوابق گفت‌وگوها' });
  const note = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite', text: 'در حال بارگذاری…' });
  const search = h('input', { type: 'search', class: 'ai-history-search', placeholder: 'جست‌وجو در عنوان گفت‌وگوها…', 'aria-label': 'جست‌وجو در عنوان گفت‌وگوها' });
  let allRows = [];
  // پاسخ‌های ستاره‌دار (منشور §۶): فقط در همین مرورگر و دستگاه‌اند؛ پیوند هر مورد به
  // گفت‌وگوی مبدأ می‌رود و متن کامل پاسخ در تاریخچهٔ همان رشته هم هست.
  const savedStore = createSavedReplyStore(availableLocalStorage());
  const savedList = h('ul', { class: 'ai-thread-list ai-saved-list', 'aria-label': 'پاسخ‌های ذخیره‌شده' });
  const savedNote = h('p', { class: 'muted', role: 'status', text: '' });
  function renderSaved() {
    const items = savedStore.list();
    savedNote.textContent = items.length ? '' : 'هنوز پاسخی ذخیره نشده است.';
    savedList.replaceChildren(...items.map((item) => {
      const title = String(item.text || '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'پاسخ ذخیره‌شده';
      const when = item.createdAt ? formatShamsi(item.createdAt) : '';
      const meta = [item.threadTitle, when].filter(Boolean).join(' · ');
      const openChildren = [h('span', { text: title })];
      if (meta) openChildren.push(h('small', { class: 'muted', text: meta }));
      const open = item.threadId
        // مسیر چت `#/assistant/consult` است؛ `#/assistant` فقط منوست و رشته را باز نمی‌کند.
        ? h('a', { class: 'ai-thread-open', href: `#/assistant/consult?thread=${encodeURIComponent(item.threadId)}` }, openChildren)
        : h('span', { class: 'ai-thread-open', text: title });
      const remove = h('button', { class: 'ai-thread-del', type: 'button', text: 'حذف از ذخیره‌شده‌ها', 'aria-label': `حذف پاسخ ذخیره‌شده: ${title}` });
      remove.addEventListener('click', () => { savedStore.remove(item.id); renderSaved(); });
      return h('li', { class: 'ai-thread-item' }, [open, remove]);
    }));
  }
  renderSaved();
  const savedSection = h('section', { class: 'ai-saved-section', 'aria-label': 'پاسخ‌های ذخیره‌شده' }, [
    h('h2', { text: 'پاسخ‌های ذخیره‌شده' }),
    h('p', { class: 'muted', text: 'پاسخ‌های ستاره‌دار فقط در همین مرورگر و دستگاه نگه داشته می‌شوند؛ برای ذخیرهٔ همگام‌شده در حساب، طرح جداگانه لازم است.' }),
    savedNote,
    savedList,
  ]);
  const wrap = h('div', { class: 'assistant' }, [
    h('span', { class: 'section-kicker', text: 'دستیار هوشمند وکیل' }),
    h('h1', { text: 'سوابق گفت‌وگوها' }),
    h('p', {}, [h('a', { class: 'btn', href: '#/assistant', text: 'پرسش یا گفت‌وگوی تازه' })]),
    savedSection,
    search,
    note,
    list,
  ]);

  function renderRows() {
    const query = search.value.trim();
    const rows = query ? allRows.filter((t) => (t.title || 'گفت‌وگو').includes(query)) : allRows;
    note.textContent = allRows.length
      ? (rows.length ? '' : 'گفت‌وگویی با این عنوان پیدا نشد.')
      : 'هنوز گفت‌وگویی ذخیره نشده است.';
    list.replaceChildren(...rows.map((t) => {
      const when = formatShamsi(t.updated_at || t.created_at);
      const open = h('a', { class: 'ai-thread-open', href: `#/assistant/consult?thread=${encodeURIComponent(t.id)}` }, [
        h('span', { text: t.title || 'گفت‌وگو' }),
        when ? h('small', { class: 'muted', text: when }) : null,
      ].filter(Boolean));
      const rename = h('button', { class: 'ai-thread-rename', type: 'button', text: 'تغییر نام', 'aria-label': `تغییر نام گفت‌وگوی ${t.title || ''}` });
      rename.addEventListener('click', async () => {
        const next = window.prompt('نام تازه گفت‌وگو:', t.title || 'گفت‌وگو');
        if (next === null) return;
        const title = next.trim();
        if (!title || title === t.title) return;
        const r = await sendJson('PATCH', `/api/ai/threads/${encodeURIComponent(t.id)}`, { title });
        if (!r.ok) { note.textContent = 'تغییر نام گفت‌وگو انجام نشد.'; return; }
        t.title = r.data?.thread?.title || title;
        renderRows();
      });
      const exportBtn = h('button', { class: 'ai-thread-export', type: 'button', text: 'خروجی ورد', 'aria-label': `خروجی ورد گفت‌وگوی ${t.title || ''}` });
      exportBtn.addEventListener('click', async () => {
        exportBtn.disabled = true;
        try {
          const res = await getJson(`/api/ai/threads/${encodeURIComponent(t.id)}/messages`);
          if (!res.ok) { note.textContent = 'دریافت پیام‌های گفت‌وگو انجام نشد.'; return; }
          const messages = res.data?.messages || [];
          const paragraphs = [];
          for (const m of messages) {
            paragraphs.push(m.role === 'ai' ? 'دستیار:' : 'شما:');
            paragraphs.push(String(m.content || ''));
            paragraphs.push('');
          }
          const date = formatShamsi(new Date()).replace(/\s+/g, '-');
          downloadDocx({ title: t.title || 'گفت‌وگو', paragraphs, filename: `${t.title || 'گفت‌وگو'}-${date}.docx` });
        } finally {
          exportBtn.disabled = false;
        }
      });
      const del = h('button', { class: 'ai-thread-del', type: 'button', text: 'حذف', 'aria-label': `حذف گفت‌وگوی ${t.title || ''}` });
      del.addEventListener('click', async () => {
        if (!window.confirm('این گفت‌وگو حذف شود؟')) return;
        const r = await sendJson('DELETE', `/api/ai/threads/${encodeURIComponent(t.id)}`, null);
        if (!r.ok) { note.textContent = 'حذف گفت‌وگو انجام نشد.'; return; }
        load();
      });
      return h('li', { class: 'ai-thread-item' }, [open, rename, exportBtn, del]);
    }));
  }
  search.addEventListener('input', renderRows);

  async function load() {
    const me = await getJson('/api/me');
    if (!me.ok) {
      note.replaceChildren(h('a', { href: '#/account', text: 'برای دیدن سوابق ابتدا وارد حساب خود شوید.' }));
      return;
    }
    const res = await getJson('/api/ai/threads');
    if (!res.ok) { note.textContent = 'فهرست گفت‌وگوها در دسترس نیست.'; return; }
    allRows = res.data?.threads || [];
    renderRows();
  }
  load();
  return wrap;
}
