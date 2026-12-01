// ساخت فایل .docx واقعی، بدون هیچ وابستگی: ZIP ذخیره‌شده (بدون فشرده‌سازی) + OOXML حداقلی.
// راست‌چین، فونت Tahoma، و خروجی خالص (Uint8Array) تا در تست‌های Node هم قابل بررسی باشد.
// به وابستگی تازه‌ای نیاز ندارد؛ Worker اصلاً درگیر این مسیر نیست (ساخت در مرورگر انجام می‌شود).

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function u16(n) {
  return [n & 0xFF, (n >> 8) & 0xFF];
}

function u32(n) {
  return [n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF, (n >> 24) & 0xFF];
}

function concat(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const utf8 = (text) => new TextEncoder().encode(String(text ?? ''));

/** ساخت یک ZIP با روش ذخیره (بدون فشرده‌سازی)؛ entries: [{ name, data: Uint8Array }]. */
export function buildZip(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = utf8(name);
    const crc = crc32(data);
    const header = concat(
      new Uint8Array([0x50, 0x4B, 0x03, 0x04]), // PK\x03\x04
      new Uint8Array(u16(20)), // نسخهٔ موردنیاز
      new Uint8Array(u16(0x0800)), // پرچم: نام فایل UTF-8
      new Uint8Array(u16(0)), // روش: ذخیره
      new Uint8Array(u16(0)), // زمان DOS
      new Uint8Array(u16(0x0021)), // تاریخ DOS: ۱۹۸۰-۰۱-۰۱
      new Uint8Array(u32(crc)),
      new Uint8Array(u32(data.length)),
      new Uint8Array(u32(data.length)),
      new Uint8Array(u16(nameBytes.length)),
      new Uint8Array(u16(0)),
    );
    localChunks.push(header, nameBytes, data);
    centralChunks.push(concat(
      new Uint8Array([0x50, 0x4B, 0x01, 0x02]), // PK\x01\x02
      new Uint8Array(u16(20)), // نسخهٔ سازنده
      new Uint8Array(u16(20)), // نسخهٔ موردنیاز
      new Uint8Array(u16(0x0800)),
      new Uint8Array(u16(0)),
      new Uint8Array(u16(0)),
      new Uint8Array(u16(0x0021)),
      new Uint8Array(u32(crc)),
      new Uint8Array(u32(data.length)),
      new Uint8Array(u32(data.length)),
      new Uint8Array(u16(nameBytes.length)),
      new Uint8Array(u16(0)),
      new Uint8Array(u16(0)),
      new Uint8Array(u16(0)),
      new Uint8Array(u16(0)),
      new Uint8Array(u32(0)),
      new Uint8Array(u32(offset)),
    ), nameBytes);
    offset += header.length + nameBytes.length + data.length;
  }
  const local = concat(...localChunks);
  const central = concat(...centralChunks);
  const end = concat(
    new Uint8Array([0x50, 0x4B, 0x05, 0x06]), // PK\x05\x06
    new Uint8Array(u16(0)),
    new Uint8Array(u16(0)),
    new Uint8Array(u16(entries.length)),
    new Uint8Array(u16(entries.length)),
    new Uint8Array(u32(central.length)),
    new Uint8Array(u32(local.length)),
    new Uint8Array(u16(0)),
  );
  return concat(local, central, end);
}

function escapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Tahoma" w:hAnsi="Tahoma" w:cs="Tahoma"/><w:sz w:val="26"/><w:rtl/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:bidi w:val="1"/><w:jc w:val="right"/><w:spacing w:after="120" w:line="480" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:bidi w:val="1"/><w:jc w:val="right"/><w:spacing w:after="120" w:line="480" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Tahoma" w:hAnsi="Tahoma" w:cs="Tahoma"/><w:sz w:val="26"/><w:rtl/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="center"/><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:rFonts w:ascii="Tahoma" w:hAnsi="Tahoma" w:cs="Tahoma"/></w:rPr></w:style></w:styles>`;

function paragraphXml(text, { title = false } = {}) {
  const escaped = escapeXml(text);
  const style = title ? '<w:pStyle w:val="Title"/>' : '';
  const runProps = title
    ? '<w:rPr><w:b/><w:sz w:val="32"/><w:rFonts w:ascii="Tahoma" w:hAnsi="Tahoma" w:cs="Tahoma"/><w:rtl/></w:rPr>'
    : '<w:rPr><w:rFonts w:ascii="Tahoma" w:hAnsi="Tahoma" w:cs="Tahoma"/><w:sz w:val="26"/><w:rtl/></w:rPr>';
  const run = escaped ? `<w:r>${runProps}<w:t xml:space="preserve">${escaped}</w:t></w:r>` : '';
  return `<w:p><w:pPr>${style}<w:bidi w:val="1"/><w:jc w:val="${title ? 'center' : 'right'}"/><w:spacing w:after="120" w:line="480" w:lineRule="auto"/></w:pPr>${run}</w:p>`;
}

/** ساخت سند Word؛ title عنوان سند و paragraphs آرایه‌ای از پاراگراف‌ها (متن چندخطی با \n جدا می‌شود). */
export function buildDocumentXml({ title = '', paragraphs = [] } = {}) {
  const lines = [];
  for (const paragraph of paragraphs) {
    for (const line of String(paragraph ?? '').split('\n')) lines.push(line);
  }
  const body = [
    title ? paragraphXml(title, { title: true }) : '',
    ...lines.map((line) => paragraphXml(line)),
  ].filter(Boolean).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

/** بایت‌های کامل فایل .docx؛ خالص و قابل تست در Node. */
export function buildDocxBytes({ title = '', paragraphs = [] } = {}) {
  return buildZip([
    { name: '[Content_Types].xml', data: utf8(CONTENT_TYPES) },
    { name: '_rels/.rels', data: utf8(RELS) },
    { name: 'word/document.xml', data: utf8(buildDocumentXml({ title, paragraphs })) },
    { name: 'word/styles.xml', data: utf8(STYLES) },
  ]);
}

/** Blob فایل .docx برای دانلود در مرورگر. */
export function buildDocxBlob({ title = '', paragraphs = [] } = {}) {
  return new Blob([buildDocxBytes({ title, paragraphs })], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

/** دانلود فایل .docx در مرورگر؛ filename نام کامل فایل است. */
export function downloadDocx({ title = '', paragraphs = [], filename = 'سند.docx' } = {}) {
  const blob = buildDocxBlob({ title, paragraphs });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
