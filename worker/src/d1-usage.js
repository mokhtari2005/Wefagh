// ثبت مصرف واقعی D1 (rows_read) به تفکیک مسیر؛ برای پایش سقف روزانهٔ رایگان.
// پاسخ هر پرس‌وجوی D1 در `meta`، rows_read/rows_written را برمی‌گرداند. این ثبت
// فقط یک خط لاگ JSON ساخت‌یافته در Workers Logs می‌نویسد و خودش هیچ خواندن یا
// نوشتن اضافه‌ای روی D1 انجام نمی‌دهد؛ جمع روزانه از روی همین لاگ‌ها به دست می‌آید.
export const D1_USAGE_DAILY_BUDGET = 4_000_000;

export function reportD1Usage(route, meta, extra = {}) {
  const rowsRead = Number(meta?.rows_read ?? 0) || 0;
  const rowsWritten = Number(meta?.rows_written ?? 0) || 0;
  if (!rowsRead && !rowsWritten && !extra.cacheHit) return;
  try {
    console.log(JSON.stringify({
      where: 'd1-usage',
      route,
      rowsRead,
      rowsWritten,
      cacheHit: Boolean(extra.cacheHit),
      ...(extra.note ? { note: extra.note } : {}),
    }));
  } catch {
    // ثبت مصرف هرگز مانع پاسخ نمی‌شود.
  }
}
