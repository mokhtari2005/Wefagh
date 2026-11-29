// تقویم شمسی عمومی: بدون ورود و بدون ذخیرهٔ داده. فقط محاسبهٔ تاریخ در مرورگر.
import { h } from './dom.js';
import { todayIso } from './deadlines-core.js';
import { playSound } from './audio-effects.js';

const TZ = 'Asia/Tehran';
const DAY_MS = 86400000;
const WEEKDAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];
const SHORT_WEEKDAYS = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];
const SHAMSI_PARTS = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric' });
const SHAMSI_TITLE = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: TZ, year: 'numeric', month: 'long' });
const SHAMSI_DAY = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: TZ, day: 'numeric' });

/** @param {string} iso تاریخ میلادی YYYY-MM-DD */
function utcNoon(iso) {
  return new Date(`${iso}T12:00:00Z`);
}

function isoOf(date) {
  return date.toISOString().slice(0, 10);
}

function shamsiPartsOf(date) {
  const parts = {};
  for (const p of SHAMSI_PARTS.formatToParts(date)) parts[p.type] = p.value;
  return { y: Number(parts.year), m: Number(parts.month), d: Number(parts.day) };
}

/**
 * ماه شمسی‌ای که تاریخ داده‌شده در آن است.
 * @returns {{ title: string, prevIso: string, nextIso: string, cells: Array<{iso: string|null, label: string}> }}
 */
export function shamsiMonth(baseIso) {
  const base = utcNoon(baseIso);
  const { m, d } = shamsiPartsOf(base);
  const start = new Date(base.getTime() - (d - 1) * DAY_MS);
  const cells = [];
  // خانه‌های خالی تا شنبه (هفته از شنبه شروع می‌شود)
  const lead = (start.getUTCDay() + 1) % 7;
  for (let i = 0; i < lead; i++) cells.push({ iso: null, label: '' });
  for (let i = 0; ; i++) {
    const day = new Date(start.getTime() + i * DAY_MS);
    if (shamsiPartsOf(day).m !== m) break;
    cells.push({ iso: isoOf(day), label: SHAMSI_DAY.format(day) });
  }
  // پر کردن خانه‌های انتهای آخرین هفته تا جدول همیشه کامل بماند
  while (cells.length % 7 !== 0) cells.push({ iso: null, label: '' });
  const last = new Date(start.getTime() + (cells.filter((c) => c.iso).length - 1) * DAY_MS);
  return {
    title: SHAMSI_TITLE.format(start),
    prevIso: isoOf(new Date(start.getTime() - DAY_MS)),
    nextIso: isoOf(new Date(last.getTime() + DAY_MS)),
    cells,
  };
}

/**
 * تقویم شمسی. با onSelect کلیک روی روز فعال می‌شود؛ با onMonthChange(اولین، آخرین) بعد از هر تغییر ماه خبر داده می‌شود.
 * setMarks(Map<iso, n>) تعداد مواعد هر روز را نشان می‌دهد؛ setSelected(iso) روز انتخابی را علامت می‌زند.
 */
export function shamsiCalendar({ todayOverride, onSelect, onMonthChange } = {}) {
  const today = todayOverride || todayIso();
  let base = today;
  let marks = new Map();
  let selected = null;
  const title = h('h2', { class: 'calendar-title', id: 'shamsi-cal-title' });
  const grid = h('div', { class: 'calendar-grid-wrap' });
  const status = h('p', { class: 'visually-hidden', role: 'status', 'aria-live': 'polite' });

  function render() {
    const month = shamsiMonth(base);
    title.textContent = month.title;
    const head = h('tr', {}, WEEKDAYS.map((name, i) => h('th', { scope: 'col', 'aria-label': name, text: SHORT_WEEKDAYS[i] })));
    const rows = [];
    for (let i = 0; i < month.cells.length; i += 7) {
      const tr = h('tr', {});
      for (const cell of month.cells.slice(i, i + 7)) {
        if (!cell.iso) {
          tr.append(h('td', { class: 'cal-empty' }));
          continue;
        }
        const classes = ['cal-day'];
        if (cell.iso === today) classes.push('cal-today');
        if (cell.iso === selected) classes.push('cal-selected');
        const count = marks.get(cell.iso) || 0;
        const content = [h('span', { class: 'cal-num', text: cell.label })];
        if (count) content.push(h('span', { class: 'cal-mark', 'aria-label': `${count} موعد`, text: String(count) }));
        if (onSelect) {
          const btn = h('button', { class: classes.join(' '), type: 'button', 'data-iso': cell.iso, 'aria-label': `${cell.label} ${month.title}${count ? `، ${count} موعد` : ''}` }, content);
          if (cell.iso === today) btn.setAttribute('aria-current', 'date');
          if (cell.iso === selected) btn.setAttribute('aria-pressed', 'true');
          btn.addEventListener('click', () => {
            playSound('calendar');
            selected = cell.iso;
            render();
            onSelect(cell.iso);
          });
          tr.append(h('td', {}, [btn]));
        } else {
          const attrs = { class: classes.join(' ') };
          if (cell.iso === today) attrs['aria-current'] = 'date';
          tr.append(h('td', attrs, content));
        }
      }
      rows.push(tr);
    }
    const table = h('table', { class: 'calendar-table' }, [
      h('caption', { class: 'visually-hidden', text: `تقویم ${month.title}` }),
      h('thead', {}, [head]),
      h('tbody', {}, rows),
    ]);
    grid.replaceChildren(table);
    status.textContent = `نمایش ${month.title}`;
    prev.dataset.target = month.prevIso;
    next.dataset.target = month.nextIso;
  }

  /** فقط هنگام تغییر ماه صدا زده می‌شود تا رندر مجدد حلقه‌ای ایجاد نکند. */
  function notifyMonth() {
    if (!onMonthChange) return;
    const month = shamsiMonth(base);
    const isos = month.cells.filter((c) => c.iso).map((c) => c.iso);
    onMonthChange(isos[0], isos[isos.length - 1]);
  }

  const prev = h('button', { class: 'btn-pill cal-nav', type: 'button', 'aria-label': 'ماه قبل', text: '‹ ماه قبل' });
  const next = h('button', { class: 'btn-pill cal-nav', type: 'button', 'aria-label': 'ماه بعد', text: 'ماه بعد ›' });
  const todayBtn = h('button', { class: 'btn-pill cal-nav cal-today-btn', type: 'button', text: 'امروز' });
  prev.addEventListener('click', () => { playSound('calendar'); base = prev.dataset.target; render(); notifyMonth(); });
  next.addEventListener('click', () => { playSound('calendar'); base = next.dataset.target; render(); notifyMonth(); });
  todayBtn.addEventListener('click', () => { base = today; render(); notifyMonth(); });

  const box = h('section', { class: 'calendar-card', 'aria-labelledby': 'shamsi-cal-title' }, [
    h('div', { class: 'calendar-head' }, [prev, title, next]),
    todayBtn,
    grid,
    h('p', { class: 'muted calendar-note', text: onSelect ? 'برای ثبت موعد، روز مورد نظر را انتخاب کنید.' : 'تقویم عمومی و بدون ورود است. مواعد شخصی پرونده‌ها فقط پس از ورود به حساب دیده می‌شود.' }),
    status,
  ]);
  box.setMarks = (map) => { marks = map instanceof Map ? map : new Map(); render(); };
  box.setSelected = (iso) => { selected = iso || null; render(); };
  render();
  notifyMonth();
  return box;
}
