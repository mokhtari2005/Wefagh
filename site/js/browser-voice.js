// گفت‌وگوی صوتی رایگان در مرورگر — بدون هیچ درخواستی به سرور و بدون هیچ هزینه‌ای.
// سه مسیر، به ترتیب اولویت:
//   ۱) تشخیص زنده با Web Speech API مرورگر (SpeechRecognition)؛
//   ۲) ضبط با MediaRecorder و تبدیل روی همین دستگاه با مدل Whisper (transformers.js)؛
//   ۳) پخش پاسخ با صدای داخلی مرورگر (speechSynthesis).
// نکتهٔ حریم خصوصی: تشخیص زندهٔ مرورگر در Chrome/Safari ممکن است صدا را برای تشخیص به سرویس
// گفتار همان مرورگر بفرستد؛ مسیر روی دستگاه کاملاً محلی است و هیچ صدایی از دستگاه خارج نمی‌شود.
// این ماژول در Node هم import می‌شود (تست‌ها)؛ پس در سطح ماژول به window/document دست نمی‌زند.

export const BROWSER_VOICE_MODEL_ID = 'onnx-community/whisper-tiny';
export const BROWSER_VOICE_TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';

/** @returns {{sttLive: boolean, sttDevice: boolean, tts: boolean, mediaRecorder: boolean}} */
export function detectBrowserVoiceSupport(source = globalThis) {
  const nav = source?.navigator;
  const mediaRecorder = typeof source?.MediaRecorder !== 'undefined'
    && Boolean(nav?.mediaDevices?.getUserMedia);
  return {
    // تشخیص زنده: Chrome/Edge و Safari (پیشوند webkit) و Firefox ۱۶۰ دسکتاپ.
    sttLive: typeof source?.SpeechRecognition === 'function'
      || typeof source?.webkitSpeechRecognition === 'function',
    // تبدیل روی دستگاه: ضبط + رمزگشایی صوت در مرورگر.
    sttDevice: mediaRecorder
      && typeof (source?.AudioContext || source?.webkitAudioContext) === 'function',
    tts: typeof source?.speechSynthesis === 'object'
      && typeof source?.SpeechSynthesisUtterance === 'function',
    mediaRecorder,
  };
}

/**
 * انتخاب موتور گفت‌وگو؛ تابع خالص و قابل‌تست.
 * صوت سروری هم برای ضبط به MediaRecorder نیاز دارد، پس بدون آن به سراغ گفتار مرورگر می‌رود.
 * @returns {'server'|'browser-live'|'browser-device'|'none'}
 */
export function pickVoiceEngine({ serverAudio = false, support = {} } = {}) {
  if (serverAudio && support.mediaRecorder) return 'server';
  if (support.sttLive) return 'browser-live';
  if (support.sttDevice) return 'browser-device';
  return 'none';
}

/** @returns {{cancel: () => void} | null} */
export function speakWithBrowserVoice(text, { lang = 'fa-IR', rate = 1, onEnd, onError, source = globalThis } = {}) {
  const spoken = String(text || '').trim();
  if (!spoken) { onEnd?.(); return null; }
  const synth = source?.speechSynthesis;
  const Utterance = source?.SpeechSynthesisUtterance;
  if (!synth || typeof Utterance !== 'function') { onError?.('unsupported'); return null; }
  try {
    const utterance = new Utterance(spoken);
    utterance.lang = lang;
    utterance.rate = rate;
    const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
    const persianVoice = voices.find((voice) => /^fa([_-]|$)/i.test(voice?.lang || ''));
    if (persianVoice) utterance.voice = persianVoice;
    utterance.onend = () => onEnd?.();
    utterance.onerror = () => onError?.('play-failed');
    synth.cancel();
    synth.speak(utterance);
    return { cancel() { try { synth.cancel(); } catch { /* ignore */ } } };
  } catch {
    onError?.('play-failed');
    return null;
  }
}

/**
 * تشخیص زندهٔ گفتار مرورگر؛ نتیجهٔ نهایی و موقت را جدا برمی‌گرداند.
 * @returns {{stop: () => void} | null}
 */
export function startBrowserRecognition({ lang = 'fa-IR', onFinal, onInterim, onError, onEnd, source = globalThis } = {}) {
  const Recognition = source?.SpeechRecognition || source?.webkitSpeechRecognition;
  if (typeof Recognition !== 'function') { onError?.('unsupported'); return null; }
  let recognition;
  try {
    recognition = new Recognition();
  } catch {
    onError?.('unavailable');
    return null;
  }
  let active = true;
  recognition.lang = lang;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.onresult = (event) => {
    if (!active) return;
    let confirmed = '';
    let pending = '';
    const results = event?.results || [];
    for (let i = event?.resultIndex || 0; i < results.length; i += 1) {
      const value = results[i]?.[0]?.transcript || '';
      if (results[i]?.isFinal) confirmed += value;
      else pending += value;
    }
    if (confirmed.trim()) onFinal?.(confirmed.trim());
    onInterim?.(pending);
  };
  recognition.onerror = (event) => {
    const code = event?.error || '';
    if (code === 'no-speech' || code === 'aborted') return;
    if (code === 'not-allowed' || code === 'service-not-allowed') { onError?.('denied'); return; }
    if (code === 'network') { onError?.('network'); return; }
    onError?.('error');
  };
  recognition.onend = () => {
    if (!active) { onEnd?.(); return; }
    try { recognition.start(); } catch { onError?.('error'); }
  };
  try {
    recognition.start();
  } catch {
    onError?.('unavailable');
    return null;
  }
  return {
    stop() {
      active = false;
      recognition.onend = null;
      try { recognition.stop(); } catch { /* ignore */ }
    },
  };
}

/** ترکیب کانال‌ها و نمونه‌برداری مجدد به مونو ۱۶ کیلوهرتز (ورودی مدل Whisper). */
export function resampleAudioToMono16k(audioBuffer, targetRate = 16000) {
  const sourceRate = audioBuffer.sampleRate;
  const channels = Array.from({ length: audioBuffer.numberOfChannels }, (_, i) => audioBuffer.getChannelData(i));
  const mono = new Float32Array(audioBuffer.length);
  for (const channel of channels) {
    for (let i = 0; i < audioBuffer.length; i++) mono[i] += channel[i] / channels.length;
  }
  if (sourceRate === targetRate) return mono;
  const targetLength = Math.floor(audioBuffer.length * targetRate / sourceRate);
  const output = new Float32Array(targetLength);
  const ratio = sourceRate / targetRate;
  for (let i = 0; i < targetLength; i++) {
    const position = i * ratio;
    const left = Math.floor(position);
    const right = Math.min(left + 1, audioBuffer.length - 1);
    const fraction = position - left;
    output[i] = mono[left] * (1 - fraction) + mono[right] * fraction;
  }
  return output;
}

let cachedTranscriberLoader = null;
let cachedTranscriberPromise = null;

// بارگذار پیش‌فرض پایدار است تا کش مدل با همان تابع کلید بخورد و با هر فراخوانی دوباره ساخته نشود.
const defaultLoadTransformers = () => import(BROWSER_VOICE_TRANSFORMERS_URL);

/** بارگذاری (و کش) مدل Whisper روی دستگاه؛ فقط وقتی صدا شود دانلود می‌شود. */
export async function preloadBrowserVoiceModel({ onProgress, loadTransformers } = {}) {
  const load = loadTransformers || defaultLoadTransformers;
  if (!cachedTranscriberPromise || cachedTranscriberLoader !== load) {
    cachedTranscriberLoader = load;
    cachedTranscriberPromise = (async () => {
      onProgress?.('loading-model');
      const module = await load();
      module.env.allowLocalModels = false;
      module.env.allowRemoteModels = true;
      module.env.useBrowserCache = true;
      const pipe = await module.pipeline('automatic-speech-recognition', BROWSER_VOICE_MODEL_ID, {
        dtype: 'q8',
        progress_callback: (event) => {
          if (event?.status === 'progress' && Number.isFinite(event.progress)) onProgress?.('loading-model', event.progress);
        },
      });
      onProgress?.('ready');
      return pipe;
    })().catch((error) => {
      cachedTranscriberPromise = null;
      cachedTranscriberLoader = null;
      throw error;
    });
  }
  return cachedTranscriberPromise;
}

/** تبدیل یک فایل صوتی ضبط‌شده به متن، کاملاً روی دستگاه کاربر. */
export async function transcribeBlobOnDevice(blob, { language = 'persian', onProgress, loadTransformers, source = globalThis } = {}) {
  if (!blob || !blob.size) throw new Error('EMPTY_AUDIO');
  const pipe = await preloadBrowserVoiceModel({ onProgress, loadTransformers });
  onProgress?.('decoding');
  const AudioContextClass = source?.AudioContext || source?.webkitAudioContext;
  if (!AudioContextClass) throw new Error('AUDIO_CONTEXT_UNAVAILABLE');
  const audioContext = new AudioContextClass();
  let audioBuffer;
  try {
    audioBuffer = await audioContext.decodeAudioData(await blob.arrayBuffer());
  } finally {
    await audioContext.close().catch(() => {});
  }
  const samples = resampleAudioToMono16k(audioBuffer, 16000);
  if (!samples.length) throw new Error('EMPTY_AUDIO');
  onProgress?.('transcribing');
  const result = await pipe(samples, {
    task: 'transcribe',
    language,
    chunk_length_s: 30,
    stride_length_s: 5,
  });
  return String(result?.text || '').trim();
}
