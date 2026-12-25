'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx');
const JSZip = require('jszip');
const docText = require('../src/engine/doc-text');
const parser = require('../src/engine/parser');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-text-test-'));

test('TEXT_EXTS includes docx and xlsx', () => {
  assert.ok(parser.TEXT_EXTS.has('.docx'));
  assert.ok(parser.TEXT_EXTS.has('.xlsx'));
  assert.equal(parser.DOCX_EXT, '.docx');
  assert.equal(parser.XLSX_EXT, '.xlsx');
});

test('readDocumentText reads .docx and keeps supplier/buyer/validity text', async () => {
  const buf = await buildDocx([
    'ДОГОВОР Поставки № 10/2026',
    'Поставщик: ООО «Альфа»',
    'Покупатель: ООО «Бета»',
    'Срок: с 01.03.2026 по 01.03.2027',
    'Цена: 1 500 000 рублей'
  ]);
  const file = path.join(tmpDir, 'docx-fixture.docx');
  fs.writeFileSync(file, buf);
  const r = await docText.readDocumentText(file);
  assert.equal(r.error, null);
  assert.match(r.text, /Поставщик: ООО «Альфа»/);
  assert.match(r.text, /Покупатель: ООО «Бета»/);
  assert.match(r.text, /Срок: с 01\.03\.2026 по 01\.03\.2027/);
  assert.match(r.text, /1 500 000/);
});

test('readDocumentText reads .xlsx and keeps tabular text', async () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Поставщик', 'ООО «Альфа»'],
    ['Покупатель', 'ООО «Бета»'],
    ['Срок', 'С 01.03.2026 по 01.03.2027'],
    ['Цена', '1 500 000 рублей']
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Договор');
  const file = path.join(tmpDir, 'xlsx-fixture.xlsx');
  fs.writeFileSync(file, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  const r = await docText.readDocumentText(file);
  assert.equal(r.error, null);
  assert.match(r.text, /ООО «Альфа»/);
  assert.match(r.text, /ООО «Бета»/);
  assert.match(r.text, /С 01\.03\.2026/);
});

test('readDocumentText returns readable text for unknown-but-allowed extension', async () => {
  const file = path.join(tmpDir, 'unknown-fixture.log');
  fs.writeFileSync(file, 'обычная строка');
  const r = await docText.readDocumentText(file);
  assert.equal(r.error, null);
  assert.match(r.text, /обычная строка/);
});

test('readDocumentText — missing file returns error', async () => {
  const r = await docText.readDocumentText(path.join(tmpDir, 'does-not-exist.docx'));
  assert.match(r.error, /Не удалось прочитать/);
  assert.equal(r.text, '');
});

test('readDocumentText — inaccessible docx returns error, not crash', async () => {
  const file = path.join(tmpDir, 'broken.docx');
  fs.writeFileSync(file, 'not a real docx');
  const r = await docText.readDocumentText(file);
  assert.match(r.error, /DOCX|Не удалось прочитать/);
  assert.equal(r.text, '');
});

test('readDocumentText — inaccessible xlsx returns error, not crash', async () => {
  const file = path.join(tmpDir, 'broken.xlsx');
  fs.writeFileSync(file, 'not a real xlsx');
  const r = await docText.readDocumentText(file);
  assert.match(r.error, /XLSX|Не удалось прочитать/);
  assert.equal(r.text, '');
});

test('extractAll works on docx-derived text (supplier/buyer/validity)', async () => {
  const buf = await buildDocx([
    'ДОГОВОР Поставки № 10/2026',
    'Поставщик: ООО «Альфа»',
    'Покупатель: ООО «Бета»',
    'Срок: с 01.03.2026 по 01.03.2027',
    'Цена: 1 500 000 рублей'
  ]);
  const file = path.join(tmpDir, 'docx-extract.docx');
  fs.writeFileSync(file, buf);
  const r = await docText.readDocumentText(file);
  const fields = parser.extractAll(r.text);
  assert.match(fields.supplier, /Альфа/);
  assert.match(fields.buyer, /Бета/);
  assert.equal(fields.number, '10/2026');
  assert.match(fields.validity, /Срок/);
  assert.equal(fields.start_date, '01.03.2026');
  assert.equal(fields.end_date, '01.03.2027');
});

async function buildDocx(lines) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n  <Default Extension="xml" ContentType="application/xml"/>\n  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>\n</Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>\n</Relationships>');
  const body = lines.map(line => `<w:p><w:r><w:t>${escapeXml(line)}</w:t></w:r></w:p>`).join('');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">\n  <w:body>\n${body}\n  </w:body>\n</w:document>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
