// بخش «پایش و ارزیابی مدل‌های هوش مصنوعی» در پنل مدیریت.
// همهٔ داده‌ها فقط با textContent در DOM درج می‌شوند. هیچ سوئیچی در این‌جا انجام
// نمی‌شود؛ سامانه فقط مقایسه و پیشنهاد می‌دهد و تغییر مدل فعال با تأیید مدیر و از راه PR است.
import { getJson, postJson } from './api.js';

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function fmtMs(v) { return Number.isFinite(v) ? `${v.toLocaleString('fa-IR')} میلی‌ثانیه` : '—'; }
function fmtScore(v) { return v === null || v === undefined ? '—' : `${v} از ۱۰۰`; }
function fmtDate(v) {
  if (!v) return '—';
  try { return new Date(v).toLocaleString('fa-IR'); } catch { return String(v); }
}

export function modelMonitorFold() {
  const notice = el('p', { class: 'form-status', role: 'status' });
  const refreshBtn = el('button', { class: 'btn secondary', type: 'button', text: 'به‌روزرسانی جدول مقایسه' });
  const probeBtn = el('button', { class: 'btn secondary', type: 'button', text: 'بررسی دسترسی مدل‌ها' });
  const results = el('div', { class: 'admin-ai-usage-results' });
  const historyBox = el('div', { class: 'admin-ai-usage-results' });
  const radarNotice = el('p', { class: 'form-status', role: 'status' });
  const radarBtn = el('button', { class: 'btn secondary', type: 'button', text: 'بررسی رادار مدل‌های تازه' });
  const radarResults = el('div', { class: 'admin-ai-usage-results' });

  const suiteSelect = el('select', { 'aria-label': 'مجموعه آزمون' }, [
    el('option', { value: 'assistant', text: 'دستیار وکیل' }),
    el('option', { value: 'ekhtebar', text: 'اختبار' }),
  ]);
  const modelSelect = el('select', { 'aria-label': 'مدل' });
  const limitSelect = el('select', { 'aria-label': 'تعداد پرسش' }, [
    el('option', { value: '1', text: '۱ پرسش' }),
    el('option', { value: '3', text: '۳ پرسش' }),
    el('option', { value: '5', text: '۵ پرسش' }),
  ]);
  limitSelect.value = '3';
  const runBtn = el('button', { class: 'btn', type: 'button', text: 'اجرای دستی آزمون' });
  const runNotice = el('p', { class: 'form-status', role: 'status' });
  const runResults = el('div', { class: 'admin-ai-usage-results' });

  let latestByModel = new Map();

  async function loadHistory() {
    historyBox.replaceChildren();
    try {
      const r = await getJson('/data/model-eval-reports/index.json', { timeoutMs: 15000 });
      if (!r.ok || !Array.isArray(r.data?.runs)) {
        historyBox.append(el('p', { class: 'muted', text: 'فهرست گزارش‌های قبلی در دسترس نیست.' }));
        return;
      }
      const runs = r.data.runs;
      latestByModel = new Map();
      for (const run of runs) {
        const key = `${run.modelId}:${run.suite}`;
        if (!latestByModel.has(key)) latestByModel.set(key, run);
      }
      if (!runs.length) {
        historyBox.append(el('p', { class: 'muted', text: 'هنوز هیچ ارزیابی زنده‌ای ثبت نشده است. نخستین ارزیابی را با «اجرای دستی آزمون» انجام بدهید.' }));
        return;
      }
      const table = el('table', { class: 'admin-table' });
      const head = el('tr');
      for (const label of ['تاریخ', 'مدل', 'مجموعه', 'نوع', 'امتیاز کیفی', 'نرخ خطا']) head.append(el('th', { text: label }));
      table.append(el('thead', {}, [head]));
      const body = el('tbody');
      for (const run of runs.slice(0, 20)) {
        const tr = el('tr');
        for (const value of [fmtDate(run.runAt), run.modelName || run.modelId, run.suite === 'ekhtebar' ? 'اختبار' : 'دستیار وکیل', run.live ? 'زنده' : 'آزمایشی (موک)', fmtScore(run.qualityScore), run.errorRate === null || run.errorRate === undefined ? '—' : `${Math.round(run.errorRate * 100)}٪`]) tr.append(el('td', { text: String(value) }));
        body.append(tr);
      }
      table.append(body);
      historyBox.append(el('section', { class: 'card' }, [
        el('h3', { text: 'روند کیفیت در طول زمان (گزارش‌های قبلی)' }),
        el('div', { class: 'admin-ai-usage-table-scroll', role: 'region', tabindex: '0' }, [table]),
      ]));
    } catch {
      historyBox.append(el('p', { class: 'muted', text: 'دریافت فهرست گزارش‌ها ناموفق بود.' }));
    }
  }

  function renderTable(data) {
    results.replaceChildren();
    const table = el('table', { class: 'admin-table' });
    const head = el('tr');
    for (const label of ['مدل', 'نقش', 'سقف رایگان', 'امتیاز کیفی', 'زمان پاسخ', 'نرخ خطا', 'Grounding', 'آخرین ارزیابی']) head.append(el('th', { text: label }));
    table.append(el('thead', {}, [head]));
    const body = el('tbody');
    for (const m of data.models || []) {
      const latestAssistant = latestByModel.get(`${m.id}:assistant`);
      const latestEkhtebar = latestByModel.get(`${m.id}:ekhtebar`);
      const latest = [latestAssistant, latestEkhtebar].filter(Boolean).sort((a, b) => String(b.runAt).localeCompare(String(a.runAt)))[0];
      const grounding = m.capabilities?.grounding === true ? 'پشتیبانی می‌شود' : (m.capabilities?.grounding === false ? 'پشتیبانی نمی‌شود' : 'تأیید نشده');
      const tr = el('tr');
      for (const value of [
        `${m.name} (${m.apiModelId})`,
        m.roleLabel || m.role,
        `${m.freeTier?.statusLabel || 'نامشخص'} — منبع: ${m.freeTier?.source || '—'}، بررسی ${m.freeTier?.checkedAt || '—'}`,
        latest ? `${fmtScore(latest.qualityScore)} (${latest.suite === 'ekhtebar' ? 'اختبار' : 'دستیار'})` : '—',
        '—',
        latest ? `${Math.round((latest.errorRate || 0) * 100)}٪` : '—',
        grounding,
        latest ? fmtDate(latest.runAt) : '—',
      ]) tr.append(el('td', { text: String(value) }));
      body.append(tr);
      if ((m.activationNotes || []).length) {
        const noteTr = el('tr');
        noteTr.append(el('td', { colspan: '8', text: `نکته فعال‌سازی ${m.name}: ${(m.activationNotes || []).join('؛ ')}` }));
        body.append(noteTr);
      }
    }
    table.append(body);
    const scroll = el('div', { class: 'admin-ai-usage-table-scroll', role: 'region', 'aria-label': 'جدول مقایسه مدل‌ها', tabindex: '0' }, [table]);
    results.append(el('section', { class: 'card' }, [el('h3', { text: 'جدول مقایسه مدل‌ها' }), scroll]));
    results.append(el('p', { class: 'muted', text: `مدل فعال سایت: ${data.activeModel} — ${data.note || ''}` }));
    if (data.probes) {
      const lines = Object.entries(data.probes).map(([id, p]) => `${id}: ${p.ok ? `سالم (${p.ms}ms)` : (p.hint || p.reason || 'ناموفق')}`);
      results.append(el('p', { text: `وضعیت دسترسی: ${lines.join(' | ')}` }));
    }
  }

  async function refresh(probe) {
    refreshBtn.disabled = true; probeBtn.disabled = true;
    notice.className = 'form-status'; notice.textContent = 'در حال دریافت فهرست مدل‌ها…';
    try {
      const r = await getJson(`/api/admin/model-monitor${probe ? '?probe=true' : ''}`, { timeoutMs: 60000 });
      if (!r.ok) { notice.className = 'form-status err'; notice.textContent = 'دریافت فهرست مدل‌ها ناموفق بود.'; return; }
      modelSelect.replaceChildren();
      for (const m of r.data.models || []) modelSelect.append(el('option', { value: m.id, text: `${m.name} (${m.roleLabel || m.role})` }));
      renderTable(r.data);
      await loadHistory();
      notice.className = 'form-status ok'; notice.textContent = 'جدول مقایسه به‌روز شد.';
    } catch {
      notice.className = 'form-status err'; notice.textContent = 'ارتباط با سامانه پایش برقرار نشد.';
    } finally { refreshBtn.disabled = false; probeBtn.disabled = false; }
  }

  refreshBtn.addEventListener('click', () => refresh(false));
  probeBtn.addEventListener('click', () => refresh(true));

  radarBtn.addEventListener('click', async () => {
    radarBtn.disabled = true;
    radarNotice.className = 'form-status'; radarNotice.textContent = 'در حال بررسی رادار…';
    radarResults.replaceChildren();
    try {
      const r = await getJson('/api/admin/model-monitor/radar', { timeoutMs: 30000 });
      if (!r.ok || !r.data?.configured) {
        radarNotice.className = 'form-status err';
        radarNotice.textContent = r.data?.hint || 'رادار فعال نیست؛ کلید رایگان Data API در Artificial Analysis گرفته نشده است.';
        radarResults.append(el('p', { class: 'muted', text: 'برای فعال‌سازی رادار، کلید رایگان Data API را از Artificial Analysis بگیرید و به‌عنوان Secret با نام AA_API_KEY در Worker ثبت کنید. بدون آن، رادار فقط یادداشت ایستای سقف رایگان را نشان می‌دهد.' }));
        return;
      }
      radarNotice.className = 'form-status ok';
      radarNotice.textContent = `رادار فعال است؛ ${r.data.models?.length || 0} مدل خوانده شد.`;
      const table = el('table', { class: 'admin-table' });
      const head = el('tr');
      for (const label of ['مدل', 'شاخص هوش', 'شاخص حقوقی', 'قیمت ورودی', 'قیمت خروجی']) head.append(el('th', { text: label }));
      table.append(el('thead', {}, [head]));
      const body = el('tbody');
      for (const m of (r.data.models || []).slice(0, 15)) {
        const tr = el('tr');
        for (const value of [m.name || m.id, m.intelligenceIndex ?? '—', m.legalIndex ?? '—', m.inputPricePerMillionUsd ?? '—', m.outputPricePerMillionUsd ?? '—']) tr.append(el('td', { text: String(value) }));
        body.append(tr);
      }
      table.append(body);
      radarResults.append(el('div', { class: 'admin-ai-usage-table-scroll', role: 'region', tabindex: '0' }, [table]));
    } catch {
      radarNotice.className = 'form-status err'; radarNotice.textContent = 'بررسی رادار ناموفق بود.';
    } finally { radarBtn.disabled = false; }
  });

  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    runNotice.className = 'form-status';
    runNotice.textContent = 'در حال اجرای آزمون زنده… ممکن است تا سه دقیقه طول بکشد. نتیجه در پایگاه داده ذخیره نمی‌شود.';
    runResults.replaceChildren();
    try {
      const r = await postJson('/api/admin/model-monitor/run', {
        suite: suiteSelect.value,
        modelId: modelSelect.value,
        limit: Number(limitSelect.value),
      }, { timeoutMs: 180000 });
      if (!r.ok) {
        runNotice.className = 'form-status err';
        runNotice.textContent = r.data?.hint || r.data?.error || 'اجرای آزمون ناموفق بود.';
        return;
      }
      const rep = r.data.report;
      const s = rep.summary;
      runResults.append(el('section', { class: 'card' }, [
        el('h3', { text: `گزارش آزمون — ${rep.modelName} (${rep.suite === 'ekhtebar' ? 'اختبار' : 'دستیار وکیل'})` }),
        el('p', { text: `امتیاز کیفی: ${fmtScore(s.qualityScore)} · پرسش‌ها: ${s.questionsDone} از ${s.questionsTotal} · استناد ساختگی: ${s.fabricatedTotal} · میانگین زمان: ${fmtMs(s.avgMs)} · حداکثر: ${fmtMs(s.maxMs)} · نرخ خطا: ${Math.round((s.errorRate || 0) * 100)}٪` }),
        el('p', { text: `دروازه FTS: ${rep.ftsGate.passed ? 'پاس شد' : 'پاس نشد'}${rep.ftsGate.missing?.length ? ` — مواد بازیابی‌نشده: ${rep.ftsGate.missing.length}` : ''}` }),
        el('p', { text: `دروازه تصمیم: ${rep.gate.recommendation}` }),
        el('p', { class: 'muted', text: rep.note }),
      ]));
      const gateTable = el('table', { class: 'admin-table' });
      const gateHead = el('tr');
      for (const label of ['شرط دروازه تصمیم', 'وضعیت', 'توضیح']) gateHead.append(el('th', { text: label }));
      gateTable.append(el('thead', {}, [gateHead]));
      const gateBody = el('tbody');
      for (const c of rep.gate.conditions || []) {
        const tr = el('tr');
        for (const value of [c.label, c.pass ? 'پاس شد' : 'پاس نشد', c.detail || '']) tr.append(el('td', { text: String(value) }));
        gateBody.append(tr);
      }
      gateTable.append(gateBody);
      runResults.append(el('div', { class: 'admin-ai-usage-table-scroll', role: 'region', tabindex: '0' }, [gateTable]));
      if ((s.failures || []).length) {
        runResults.append(el('section', { class: 'card' }, [
          el('h3', { text: 'آزمون‌های ناموفق' }),
          ...s.failures.map((f) => el('p', { text: `${f.questionId}: ${f.error}${f.stage ? ` (مرحله ${f.stage})` : ''}` })),
        ]));
      }
      const blob = new Blob([JSON.stringify(rep, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      runResults.append(el('p', {}, [el('a', { href: url, download: `${rep.id}.json`, text: 'دانلود گزارش JSON' })]));
      runNotice.className = 'form-status ok';
      runNotice.textContent = 'آزمون تمام شد. برای ثبت در سوابق، گزارش را دانلود و در site/data/model-eval-reports/ ثبت کنید.';
      await loadHistory();
    } catch {
      runNotice.className = 'form-status err'; runNotice.textContent = 'اجرای آزمون بیش از حد طول کشید یا ارتباط برقرار نشد.';
    } finally { runBtn.disabled = false; }
  });

  const body = el('div', { class: 'diagnostics-fold-body admin-mail' }, [
    el('p', { class: 'muted', text: 'مقایسه مدل فعلی و نامزدها با آزمون‌های ثابت حقوقی — جداگانه برای دستیار وکیل و اختبار. سامانه فقط پیشنهاد می‌دهد؛ تغییر مدل فعال فقط با تأیید مدیر و از راه PR انجام می‌شود.' }),
    el('div', { class: 'row' }, [refreshBtn, probeBtn]),
    notice,
    results,
    el('h3', { text: 'گزارش‌های قبلی و روند کیفیت' }),
    historyBox,
    el('h3', { text: 'اجرای دستی آزمون زنده' }),
    el('p', { class: 'muted', text: 'حداکثر ۵ پرسش؛ هر پرسش یک بازیابی بانک و یک تولید متن انجام می‌دهد. نتیجه در پایگاه داده ذخیره نمی‌شود.' }),
    el('div', { class: 'row' }, [suiteSelect, modelSelect, limitSelect, runBtn]),
    runNotice,
    runResults,
    el('h3', { text: 'رادار مدل‌های تازه' }),
    el('p', { class: 'muted', text: 'فهرست مدل‌ها از Data API رایگان Artificial Analysis خوانده می‌شود (سقف ۱۰۰ درخواست در روز). بدون کلید، رادار غیرفعال است.' }),
    el('div', { class: 'row' }, [radarBtn]),
    radarNotice,
    radarResults,
  ]);
  return el('details', { class: 'diagnostics-fold' }, [
    el('summary', {}, [
      el('strong', { text: 'پایش و ارزیابی مدل‌های هوش مصنوعی' }),
      el('span', { class: 'muted', text: 'مقایسه مدل فعلی و نامزدها در دستیار وکیل و اختبار' }),
    ]),
    body,
  ]);
}
