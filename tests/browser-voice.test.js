import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BROWSER_VOICE_MODEL_ID,
  detectBrowserVoiceSupport,
  pickVoiceEngine,
  speakWithBrowserVoice,
  startBrowserRecognition,
  resampleAudioToMono16k,
  preloadBrowserVoiceModel,
  transcribeBlobOnDevice,
} from '../site/js/browser-voice.js';

// ---------- detectBrowserVoiceSupport ----------

test('detectBrowserVoiceSupport: مرورگر خالی هیچ امکان گفتاری ندارد', () => {
  const support = detectBrowserVoiceSupport({});
  assert.deepEqual(support, {
    sttLive: false,
    sttDevice: false,
    tts: false,
    mediaRecorder: false,
  });
});

test('detectBrowserVoiceSupport: کروم کامل (SpeechRecognition + MediaRecorder + AudioContext + TTS)', () => {
  class FakeRecognition {}
  class FakeMediaRecorder {}
  class FakeAudioContext {}
  class FakeUtterance {}
  const support = detectBrowserVoiceSupport({
    SpeechRecognition: FakeRecognition,
    MediaRecorder: FakeMediaRecorder,
    AudioContext: FakeAudioContext,
    speechSynthesis: {},
    SpeechSynthesisUtterance: FakeUtterance,
    navigator: { mediaDevices: { getUserMedia: async () => ({}) } },
  });
  assert.equal(support.sttLive, true);
  assert.equal(support.sttDevice, true);
  assert.equal(support.tts, true);
  assert.equal(support.mediaRecorder, true);
});

test('detectBrowserVoiceSupport: سافاری فقط با webkitSpeechRecognition هم زنده است', () => {
  class FakeRecognition {}
  const support = detectBrowserVoiceSupport({ webkitSpeechRecognition: FakeRecognition });
  assert.equal(support.sttLive, true);
  assert.equal(support.sttDevice, false);
  assert.equal(support.mediaRecorder, false);
});

test('detectBrowserVoiceSupport: بدون getUserMedia ضبط ممکن نیست', () => {
  class FakeMediaRecorder {}
  const support = detectBrowserVoiceSupport({ MediaRecorder: FakeMediaRecorder, navigator: {} });
  assert.equal(support.mediaRecorder, false);
  assert.equal(support.sttDevice, false);
});

// ---------- pickVoiceEngine ----------

test('pickVoiceEngine: صوت سروری با MediaRecorder اولویت دارد', () => {
  assert.equal(pickVoiceEngine({ serverAudio: true, support: { mediaRecorder: true, sttLive: true, sttDevice: true } }), 'server');
});

test('pickVoiceEngine: صوت سروری بدون MediaRecorder به تشخیص زنده مرورگر می‌رسد', () => {
  assert.equal(pickVoiceEngine({ serverAudio: true, support: { mediaRecorder: false, sttLive: true, sttDevice: false } }), 'browser-live');
  assert.equal(pickVoiceEngine({ serverAudio: true, support: { mediaRecorder: false, sttLive: false, sttDevice: true } }), 'browser-device');
  assert.equal(pickVoiceEngine({ serverAudio: true, support: { mediaRecorder: false, sttLive: false, sttDevice: false } }), 'none');
});

test('pickVoiceEngine: بدون صوت سروری، زنده بر روی‌دستگاه و هیچ‌کدام بر هیچ ارجح است', () => {
  assert.equal(pickVoiceEngine({ serverAudio: false, support: { sttLive: true, sttDevice: true } }), 'browser-live');
  assert.equal(pickVoiceEngine({ serverAudio: false, support: { sttLive: false, sttDevice: true } }), 'browser-device');
  assert.equal(pickVoiceEngine({ serverAudio: false, support: { sttLive: false, sttDevice: false } }), 'none');
  assert.equal(pickVoiceEngine({}), 'none');
});

// ---------- speakWithBrowserVoice ----------

class FakeUtterance {
  constructor(text) { this.text = text; }
}

test('speakWithBrowserVoice: صدای فارسی را ترجیح می‌دهد و onEnd را صدا می‌زند', () => {
  const spoken = [];
  const fakeSynth = {
    getVoices: () => [{ lang: 'en-US', name: 'English' }, { lang: 'fa-IR', name: 'Persian' }],
    cancel: () => { spoken.push('cancel'); },
    speak: (utterance) => { spoken.push(utterance); },
  };
  let ended = 0;
  const source = { speechSynthesis: fakeSynth, SpeechSynthesisUtterance: FakeUtterance };
  const handle = speakWithBrowserVoice('سلام دنیا', { source, onEnd: () => { ended += 1; } });
  assert.ok(handle);
  assert.equal(spoken[0], 'cancel');
  assert.equal(spoken[1].text, 'سلام دنیا');
  assert.equal(spoken[1].lang, 'fa-IR');
  assert.equal(spoken[1].voice.lang, 'fa-IR');
  spoken[1].onend();
  assert.equal(ended, 1);
  handle.cancel();
  assert.equal(spoken[2], 'cancel');
});

test('speakWithBrowserVoice: بدون speechSynthesis، null و onError برمی‌گرداند', () => {
  let error = null;
  const handle = speakWithBrowserVoice('سلام', { source: {}, onError: (code) => { error = code; } });
  assert.equal(handle, null);
  assert.equal(error, 'unsupported');
});

// ---------- startBrowserRecognition ----------

class FakeRecognition {
  static instances = [];
  constructor() {
    FakeRecognition.instances.push(this);
    this.started = 0;
  }
  start() { this.started += 1; }
  stop() { this.stopped = true; }
}

test('startBrowserRecognition: متن نهایی و موقت را جدا می‌دهد و پس از پایان خودکار دوباره شروع می‌کند', () => {
  FakeRecognition.instances = [];
  const finals = [];
  const interims = [];
  const errors = [];
  let ended = 0;
  const source = { SpeechRecognition: FakeRecognition };
  const handle = startBrowserRecognition({
    source,
    onFinal: (text) => finals.push(text),
    onInterim: (text) => interims.push(text),
    onError: (code) => errors.push(code),
    onEnd: () => { ended += 1; },
  });
  assert.ok(handle);
  const inst = FakeRecognition.instances[0];
  assert.equal(inst.started, 1);
  assert.equal(inst.lang, 'fa-IR');
  assert.equal(inst.continuous, true);
  assert.equal(inst.interimResults, true);
  inst.onresult({
    resultIndex: 0,
    results: [
      { isFinal: true, 0: { transcript: 'سلام ' } },
      { isFinal: false, 0: { transcript: 'دنیا' } },
    ],
  });
  assert.deepEqual(finals, ['سلام']);
  assert.deepEqual(interims, ['دنیا']);
  // خطای no-speech نادیده گرفته می‌شود و onError صدا نمی‌شود.
  inst.onerror({ error: 'no-speech' });
  assert.deepEqual(errors, []);
  // خطای دسترسی به 'denied' نگاشت می‌شود.
  inst.onerror({ error: 'not-allowed' });
  assert.deepEqual(errors, ['denied']);
  // پایان طبیعی نشست را دوباره شروع می‌کند.
  inst.onend();
  assert.equal(inst.started, 2);
  assert.equal(ended, 0);
  // پس از stop، پایان دیگر شروع مجدد ندارد (onend خالی می‌شود و onEnd صدا نمی‌شود).
  handle.stop();
  assert.equal(inst.stopped, true);
  assert.equal(inst.onend, null);
  assert.equal(inst.started, 2);
  assert.equal(ended, 0);
});

test('startBrowserRecognition: بدون کلاس تشخیص، null برمی‌گرداند', () => {
  let error = null;
  const handle = startBrowserRecognition({ source: {}, onError: (code) => { error = code; } });
  assert.equal(handle, null);
  assert.equal(error, 'unsupported');
});

// ---------- resampleAudioToMono16k ----------

function fakeAudioBuffer({ sampleRate, channels }) {
  return {
    sampleRate,
    numberOfChannels: channels.length,
    length: channels[0].length,
    getChannelData: (i) => channels[i],
  };
}

test('resampleAudioToMono16k: با نرخ برابر، کانال‌ها میانگین می‌شوند', () => {
  const out = resampleAudioToMono16k(fakeAudioBuffer({
    sampleRate: 16000,
    channels: [new Float32Array([0.2, 0.4]), new Float32Array([0.6, 0.8])],
  }));
  assert.equal(out.length, 2);
  assert.ok(Math.abs(out[0] - 0.4) < 1e-6);
  assert.ok(Math.abs(out[1] - 0.6) < 1e-6);
});

test('resampleAudioToMono16k: از ۴۸ کیلوهرتز به ۱۶ کیلوهرتز یک‌سوم می‌شود', () => {
  const out = resampleAudioToMono16k(fakeAudioBuffer({
    sampleRate: 48000,
    channels: [new Float32Array([0, 1, 2, 3, 4, 5])],
  }));
  assert.equal(out.length, 2);
  assert.equal(out[0], 0);
  assert.equal(out[1], 3);
});

// ---------- transcribeBlobOnDevice ----------

function fakeTransformersModule(pipe) {
  return {
    env: {},
    pipeline: async (task, modelId, options) => {
      assert.equal(task, 'automatic-speech-recognition');
      assert.equal(modelId, BROWSER_VOICE_MODEL_ID);
      assert.equal(options.dtype, 'q8');
      return pipe;
    },
  };
}

function fakeAudioContextClass(buffer) {
  return class {
    async decodeAudioData() { return buffer; }
    async close() {}
  };
}

test('transcribeBlobOnDevice: با مدل ساختگی متن را برمی‌گرداند و مرحله‌ها را گزارش می‌کند', async () => {
  const stages = [];
  const seen = [];
  const pipe = async (samples, options) => {
    seen.push({ length: samples.length, options });
    return { text: '  سلام دنیا  ' };
  };
  const buffer = fakeAudioBuffer({ sampleRate: 16000, channels: [new Float32Array([0.1, 0.2, 0.3, 0.4])] });
  const blob = { size: 10, arrayBuffer: async () => new ArrayBuffer(8) };
  const text = await transcribeBlobOnDevice(blob, {
    language: 'persian',
    onProgress: (stage) => stages.push(stage),
    loadTransformers: async () => fakeTransformersModule(pipe),
    source: { AudioContext: fakeAudioContextClass(buffer) },
  });
  assert.equal(text, 'سلام دنیا');
  assert.deepEqual(stages, ['loading-model', 'ready', 'decoding', 'transcribing']);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].length, 4);
  assert.deepEqual(seen[0].options, { task: 'transcribe', language: 'persian', chunk_length_s: 30, stride_length_s: 5 });
});

test('preloadBrowserVoiceModel: با یک بارگذار، مدل فقط یک بار ساخته می‌شود', async () => {
  let pipelineCalls = 0;
  const pipe = async () => ({ text: 'x' });
  const loader = async () => {
    const mod = fakeTransformersModule(pipe);
    const originalPipeline = mod.pipeline;
    mod.pipeline = async (...args) => {
      pipelineCalls += 1;
      return originalPipeline(...args);
    };
    return mod;
  };
  const first = await preloadBrowserVoiceModel({ loadTransformers: loader });
  const second = await preloadBrowserVoiceModel({ loadTransformers: loader });
  assert.equal(first, second);
  assert.equal(pipelineCalls, 1);
  // بارگذار دیگر کش جداگانه دارد: خروجی‌اش متفاوت است ولی بارگذار اول دوباره ساخته نمی‌شود.
  const otherPipe = async () => ({ text: 'y' });
  const otherLoader = async () => fakeTransformersModule(otherPipe);
  const third = await preloadBrowserVoiceModel({ loadTransformers: otherLoader });
  assert.equal(third, otherPipe);
  assert.notEqual(third, first);
  assert.equal(pipelineCalls, 1);
});

test('transcribeBlobOnDevice: فایل خالی خطای EMPTY_AUDIO می‌دهد', async () => {
  await assert.rejects(
    () => transcribeBlobOnDevice({ size: 0 }, { loadTransformers: async () => { throw new Error('نباید صدا شود'); } }),
    (error) => error?.message === 'EMPTY_AUDIO',
  );
});

test('transcribeBlobOnDevice: بدون AudioContext خطای AUDIO_CONTEXT_UNAVAILABLE می‌دهد', async () => {
  const pipe = async () => ({ text: 'x' });
  const blob = { size: 10, arrayBuffer: async () => new ArrayBuffer(8) };
  await assert.rejects(
    () => transcribeBlobOnDevice(blob, {
      loadTransformers: async () => fakeTransformersModule(pipe),
      source: {},
    }),
    (error) => error?.message === 'AUDIO_CONTEXT_UNAVAILABLE',
  );
});
