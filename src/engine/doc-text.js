'use strict';

/**
 * Единый модуль извлечения текста из документов.
 * Поддерживает .txt/.md/.csv/.json/.html/.htm/.log/.xml (plain text),
 * .pdf (pdf-parse), .docx (mammoth), .xlsx (SheetJS/xlsx).
 *
 * Не зависит от Electron — можно тестировать напрямую.
 */

const path = require('path');
const fs = require('fs');

const DOCX_EXT = '.docx';
const XLSX_EXT = '.xlsx';
const PDF_EXT = '.pdf';

const MAX_TEXT_FILE_BYTES = 100 * 1024 * 1024;
const MAX_XLSX_CHARS = 400000;
const MAX_DOCX_CHARS = 400000;
const MAX_SHEETS = 40;

let pdfParserLib = null;
function loadPdfParse() {
  if (pdfParserLib !== null) return pdfParserLib;
  try {
    pdfParserLib = require('pdf-parse');
  } catch (e) {
    pdfParserLib = false;
  }
  return pdfParserLib;
}

let mammothLib = null;
function loadMammoth() {
  if (mammothLib !== null) return mammothLib;
  try {
    mammothLib = require('mammoth');
  } catch (e) {
    mammothLib = false;
  }
  return mammothLib;
}

let xlsxLib = null;
function loadXlsx() {
  if (xlsxLib !== null) return xlsxLib;
  try {
    xlsxLib = require('xlsx');
  } catch (e) {
    xlsxLib = false;
  }
  return xlsxLib;
}

function stripHtml(html) {
  let s = String(html || '');
  s = s.replace(/<\/(p|div|li|br|h[1-6]|table|tr|section|article|blockquote|td|th)>/gi, '\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '\n').replace(/<style[\s\S]*?<\/style>/gi, '\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/gi, (m, code) => String.fromCharCode(parseInt(code, 10)));
  s = s.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

async function readPdfText(absPath) {
  const lib = loadPdfParse();
  if (!lib) return { text: '', error: 'Модуль pdf-parse не загружен' };
  try {
    const { PDFParse } = lib;
    const buf = fs.readFileSync(absPath);
    const instance = new PDFParse({ data: buf });
    try {
      const result = await instance.getText();
      if (typeof instance.destroy === 'function') await instance.destroy();
      return { text: ((result && result.text) || '').replace(/--\s*\d+\s*of\s*\d+\s*--/g, '').trim(), error: null };
    } catch (err) {
      return { text: '', error: 'Не удалось прочитать PDF: ' + (err && err.message ? err.message : String(err)) };
    }
  } catch (err) {
    return { text: '', error: 'Не удалось прочитать PDF: ' + (err && err.message ? err.message : String(err)) };
  }
}

/** Оба zip-формата начинаются с PK\x03\x04. */
function hasZipMagic(buf) {
  return Buffer.isBuffer(buf) && buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

async function readDocxText(absPath) {
  const lib = loadMammoth();
  if (!lib) return { text: '', error: 'Модуль mammoth не загружен' };
  try {
    const buf = fs.readFileSync(absPath);
    if (!hasZipMagic(buf)) return { text: '', error: 'Не удалось прочитать DOCX: файл повреждён' };
    const result = await lib.extractRawText({ buffer: buf });
    const text = String((result && result.value) || '').trim();
    if (text.length > MAX_DOCX_CHARS) {
      return { text: text.slice(0, MAX_DOCX_CHARS), error: 'DOCX слишком большой, текст обрезан' };
    }
    return { text, error: null };
  } catch (err) {
    return { text: '', error: 'Не удалось прочитать DOCX: ' + (err && err.message ? err.message : String(err)) };
  }
}

async function readXlsxText(absPath) {
  const lib = loadXlsx();
  if (!lib) return { text: '', error: 'Модуль xlsx не загружен' };
  try {
    const buf = fs.readFileSync(absPath);
    if (!hasZipMagic(buf)) return { text: '', error: 'Не удалось прочитать XLSX: файл повреждён' };
    const wb = lib.read(buf, { type: 'buffer', cellDates: true });
    const parts = [];
    let totalChars = 0;
    let truncated = false;
    const sheetNames = (wb.SheetNames || []).slice(0, MAX_SHEETS);
    for (const name of sheetNames) {
      const ws = wb.Sheets[name];
      if (!ws) continue;
      const rows = lib.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
      const lines = [];
      for (const row of rows) {
        if (!Array.isArray(row)) continue;
        const cells = row.map(c => String(c == null ? '' : c).trim()).filter(c => c);
        if (!cells.length) continue;
        lines.push(cells.join(' | '));
      }
      if (lines.length) {
        parts.push(`=== ${name} ===\n${lines.join('\n')}`);
      }
    }
    let text = parts.join('\n\n').trim();
    totalChars = text.length;
    if (totalChars > MAX_XLSX_CHARS) {
      text = text.slice(0, MAX_XLSX_CHARS);
      truncated = true;
    }
    return { text, error: truncated ? 'XLSX слишком большой, текст обрезан' : null };
  } catch (err) {
    return { text: '', error: 'Не удалось прочитать XLSX: ' + (err && err.message ? err.message : String(err)) };
  }
}

/**
 * Читает файл и возвращает { text, error }.
 * type читался по расширению: plain text / pdf / docx / xlsx.
 * Неизвестное расширение — plain text (как раньше без расширений).
 */
async function readDocumentText(absPath) {
  const ext = path.extname(absPath).toLowerCase();
  try {
    const stat = fs.statSync(absPath);
    if (stat.size > MAX_TEXT_FILE_BYTES) {
      return { text: '', error: 'Файл слишком большой (> 100 МБ)' };
    }
    if (ext === PDF_EXT) return await readPdfText(absPath);
    if (ext === DOCX_EXT) return await readDocxText(absPath);
    if (ext === XLSX_EXT) return await readXlsxText(absPath);
    const raw = fs.readFileSync(absPath, 'utf8');
    const text = (ext === '.html' || ext === '.htm') ? stripHtml(raw) : raw;
    return { text, error: null };
  } catch (err) {
    return { text: '', error: 'Не удалось прочитать файл: ' + (err && err.message ? err.message : String(err)) };
  }
}

module.exports = {
  DOCX_EXT,
  XLSX_EXT,
  PDF_EXT,
  readDocumentText,
  readDocxText,
  readXlsxText,
  readPdfText,
  stripHtml
};
