// تست سازندهٔ .docx واقعی (بدون وابستگی): ساختار ZIP، CRC و محتوای RTL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 as nodeCrc32 } from 'node:zlib';
import { buildDocxBytes, buildDocxBlob, buildDocumentXml, buildZip, crc32 } from '../site/js/docx-export.js';

function parseZip(bytes) {
  const entries = [];
  let offset = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (offset + 30 <= bytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const crc = view.getUint32(offset + 14, true);
    const size = view.getUint32(offset + 22, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    entries.push({ name, crc, size, data: bytes.subarray(dataStart, dataStart + size) });
    offset = dataStart + size;
  }
  return { entries, centralOffset: offset };
}

test('خروجی .docx با امضای ZIP شروع و با پایان دایرکتوری مرکزی تمام می‌شود', () => {
  const bytes = buildDocxBytes({ title: 'دادخواست', paragraphs: ['متن نمونه'] });
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(bytes[0], 0x50); // P
  assert.equal(bytes[1], 0x4B); // K
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = view.getUint32(bytes.length - 22, true);
  assert.equal(eocd, 0x06054b50);
  assert.equal(view.getUint16(bytes.length - 22 + 10, true), 4); // چهار بخش
});

test('بخش‌های استاندارد .docx هست و CRC هر بخش درست است', () => {
  const bytes = buildDocxBytes({ title: 'دادخواست', paragraphs: ['متن نمونه', 'خط دوم'] });
  const { entries } = parseZip(bytes);
  assert.deepEqual(entries.map((e) => e.name), ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml']);
  for (const entry of entries) {
    assert.equal(entry.crc, nodeCrc32(entry.data));
    assert.equal(entry.size, entry.data.length);
  }
  const doc = new TextDecoder().decode(entries.find((e) => e.name === 'word/document.xml').data);
  assert.match(doc, /دادخواست/);
  assert.match(doc, /متن نمونه/);
  assert.match(doc, /خط دوم/);
  // راست‌چین و فونت Tahoma
  assert.match(doc, /w:bidi w:val="1"/);
  assert.match(doc, /w:rtl/);
  assert.match(doc, /Tahoma/);
  const types = new TextDecoder().decode(entries.find((e) => e.name === '[Content_Types].xml').data);
  assert.match(types, /wordprocessingml\.document\.main\+xml/);
});

test('متن XML گریز داده می‌شود و پاراگراف خالی سالم می‌ماند', () => {
  const xml = buildDocumentXml({ title: 'الف & ب', paragraphs: ['x < y', '', 'پایان'] });
  assert.match(xml, /الف &amp; ب/);
  assert.match(xml, /x &lt; y/);
  assert.ok(!xml.includes('x < y'));
  assert.match(xml, /پایان/);
});

test('crc32 با پیاده‌سازی Node یکی است', () => {
  const data = new TextEncoder().encode('متن آزمایشی ۱۲۳');
  assert.equal(crc32(data), nodeCrc32(data));
  assert.equal(crc32(new Uint8Array([])), 0);
});

test('buildZip ورودی خالی هم ZIP معتبر می‌سازد', () => {
  const bytes = buildZip([]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x06054b50);
  assert.equal(view.getUint16(10, true), 0);
});

test('buildDocxBlob نوع MIME درست ورد را دارد', () => {
  const blob = buildDocxBlob({ title: 'سند', paragraphs: ['متن'] });
  assert.equal(blob.type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.ok(blob.size > 500);
});
