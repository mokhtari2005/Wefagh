// افکت‌های صوتی سبک آکادمی؛ تولید صدا در مرورگر و بدون دریافت فایل خارجی.
const STORAGE_KEY = 'mla-audio-preferences-v1';
const EVENTS = ['calendar', 'complete', 'recording'];
const DEFAULTS = Object.freeze({ enabled: true, volume: 0.28, events: { calendar: true, complete: true, recording: true } });
let context = null;
function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return { enabled: saved?.enabled !== false, volume: Math.max(0, Math.min(1, Number(saved?.volume ?? DEFAULTS.volume))), events: Object.fromEntries(EVENTS.map((key) => [key, saved?.events?.[key] !== false])) };
  } catch { return { ...DEFAULTS, events: { ...DEFAULTS.events } }; }
}
export function getAudioPreferences() { return readPreferences(); }
export function saveAudioPreferences(next) {
  const value = { enabled: next.enabled !== false, volume: Math.max(0, Math.min(1, Number(next.volume ?? DEFAULTS.volume))), events: Object.fromEntries(EVENTS.map((key) => [key, next.events?.[key] !== false])) };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { /* storage may be unavailable */ }
  return value;
}
function audioContext() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return null;
  if (!context) context = new Audio();
  if (context.state === 'suspended') context.resume().catch(() => {});
  return context;
}
if (typeof document !== 'undefined') {
  const unlockAudio = () => { const ctx = audioContext(); if (ctx?.state === 'suspended') ctx.resume().catch(() => {}); };
  document.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
  document.addEventListener('keydown', unlockAudio, { once: true, capture: true });
}

export function playSound(kind = 'complete') {
  const prefs = readPreferences();
  if (!prefs.enabled || !prefs.events[kind] || prefs.volume <= 0) return false;
  const ctx = audioContext();
  if (!ctx) return false;
  const now = ctx.currentTime;
  const patterns = {
    calendar: [{ f: 660, t: 0, d: 0.09 }, { f: 880, t: 0.11, d: 0.1 }],
    complete: [{ f: 660, t: 0, d: 0.1 }, { f: 880, t: 0.12, d: 0.13 }],
    recording: [{ f: 520, t: 0, d: 0.08 }, { f: 390, t: 0.1, d: 0.12 }],
  };
  for (const tone of patterns[kind] || patterns.complete) {
    const oscillator = ctx.createOscillator(), gain = ctx.createGain();
    oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(tone.f, now + tone.t);
    gain.gain.setValueAtTime(0.0001, now + tone.t);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, prefs.volume * 0.12), now + tone.t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.t + tone.d);
    oscillator.connect(gain); gain.connect(ctx.destination);
    oscillator.start(now + tone.t); oscillator.stop(now + tone.t + tone.d + 0.015);
  }
  return true;
}
export function audioSettingsPanel() {
  const prefs = readPreferences(), section = document.createElement('section');
  section.className = 'account-edit audio-settings';
  const heading = document.createElement('h2'); heading.textContent = 'تنظیمات صدا و اعلان‌ها';
  const intro = document.createElement('p'); intro.className = 'muted'; intro.textContent = 'صداهای کوتاه برای انتخاب تاریخ، پایان عملیات و پایان ضبط. تنظیمات روی همین دستگاه و مرورگر ذخیره می‌شود.';
  const enabledLabel = document.createElement('label'); enabledLabel.className = 'check-row';
  const enabled = document.createElement('input'); enabled.type = 'checkbox'; enabled.checked = prefs.enabled;
  enabledLabel.append(enabled, document.createTextNode('فعال بودن افکت‌های صوتی'));
  const volumeLabel = document.createElement('label'); volumeLabel.className = 'field'; volumeLabel.textContent = 'بلندی صدا';
  const volume = document.createElement('input'); volume.type = 'range'; volume.min = '0'; volume.max = '1'; volume.step = '0.05'; volume.value = String(prefs.volume); volumeLabel.append(volume);
  const labels = { calendar: 'صدای انتخاب روز در تقویم', complete: 'صدای پایان عملیات ابزارها', recording: 'صدای پایان ضبط صوتی' }, controls = {}, eventsBox = document.createElement('div');
  eventsBox.className = 'audio-event-options';
  for (const [key, label] of Object.entries(labels)) {
    const row = document.createElement('label'); row.className = 'check-row';
    const input = document.createElement('input'); input.type = 'checkbox'; input.checked = prefs.events[key];
    row.append(input, document.createTextNode(label)); eventsBox.append(row); controls[key] = input;
  }
  const actions = document.createElement('div'); actions.className = 'audio-settings-actions';
  const sample = document.createElement('button'); sample.type = 'button'; sample.className = 'btn small secondary'; sample.textContent = 'شنیدن نمونه صدا';
  const status = document.createElement('p'); status.className = 'form-status'; status.setAttribute('role', 'status');
  const persist = () => saveAudioPreferences({ enabled: enabled.checked, volume: Number(volume.value), events: Object.fromEntries(Object.entries(controls).map(([key, input]) => [key, input.checked])) });
  for (const control of [enabled, volume, ...Object.values(controls)]) control.addEventListener('change', persist);
  sample.addEventListener('click', () => { persist(); if (!enabled.checked) { status.textContent = 'ابتدا افکت‌های صوتی را فعال کنید.'; return; } playSound('complete'); status.textContent = 'نمونه صدا پخش شد.'; });
  actions.append(sample); section.append(heading, intro, enabledLabel, volumeLabel, eventsBox, actions, status);
  return section;
}
