'use strict';

/**
 * Кэш для инкрементального анализа папки.
 *
 * Стратегия:
 *  - Сначала сравниваем путь + размер + mtime (быстро, без чтения).
 *  - Если метаданные совпали — переиспользуем текст/тип/извлечённые поля из кэша.
 *  - Новая или изменённая файл — читаем заново, вычисляем хеш, извлекаем данные.
 *  - Удалённые файлы убираются из кэша.
 *
 * Файл кэша лежит в userData/analysis-cache.json.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CACHE_VERSION = 2;

const FIELD_LABELS = {
  supplier: 'Поставщик',
  buyer: 'Покупатель',
  number: 'Номер договора',
  date: 'Дата договора',
  subject: 'Предмет',
  validity: 'Срок действия',
  start_date: 'Начало срока',
  end_date: 'Окончание срока',
  amount: 'Сумма',
  payment: 'Условия оплаты',
  penalties: 'Штрафы'
};

function diffFields(oldFields, newFields) {
  const changes = [];
  const keys = Object.keys(newFields || {});
  for (const k of keys) {
    if (k === 'counterparty') continue;
    const o = oldFields ? oldFields[k] : null;
    const n = newFields ? newFields[k] : null;
    if ((o || '').trim() === (n || '').trim()) continue;
    changes.push({ field: k, title: FIELD_LABELS[k] || k, from: o || null, to: n || null });
  }
  if (oldFields) {
    for (const k of Object.keys(oldFields)) {
      if (k === 'counterparty') continue;
      if (newFields && Object.prototype.hasOwnProperty.call(newFields, k)) continue;
      const o = oldFields[k];
      if ((o || '').trim()) changes.push({ field: k, title: FIELD_LABELS[k] || k, from: o || null, to: null });
    }
  }
  return changes;
}
const MAX_CACHE_FILE_BYTES = 100 * 1024 * 1024;

function normalizeFolderPath(folderPath) {
  return path.resolve(String(folderPath).trim());
}

function hashFile(absPath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(absPath, 'r');
  const chunk = Buffer.alloc(64 * 1024);
  try {
    let bytes;
    while ((bytes = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      hash.update(chunk.subarray(0, bytes));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function loadCache(cachePath) {
  try {
    const raw = fs.readFileSync(cachePath, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return { version: CACHE_VERSION, folders: {} };
    if (data.version !== CACHE_VERSION) return { version: CACHE_VERSION, folders: {} };
    if (!data.folders || typeof data.folders !== 'object') data.folders = {};
    return data;
  } catch (e) {
    return { version: CACHE_VERSION, folders: {} };
  }
}

function saveCache(cachePath, cache) {
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    const tmp = cachePath + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
    fs.renameSync(tmp, cachePath);
    return true;
  } catch (e) {
    return false;
  }
}

function cache_files_for_folder(cachedFolder) {
  return (cachedFolder && cachedFolder.files && typeof cachedFolder.files === 'object') ? cachedFolder.files : {};
}

/**
 * Объединяет текущий список документов и кэш.
 * Возвращает { documents, info }.
 */
async function applyCache({ folderPath, documents, cachePath, readDocumentText, parser, onProgress }) {
  const key = normalizeFolderPath(folderPath);
  const cache = loadCache(cachePath);
  const cachedFolder = (cache.folders && cache.folders[key]) || null;
  const cachedFiles = cache_files_for_folder(cachedFolder);

  const currentMap = new Map(documents.map(d => [d.path, d]));

  const result = { documents: [], reused: 0, newCount: 0, changedCount: 0, removedFiles: [] };

  const finalFiles = {};
  let newCount = 0;
  let changedCount = 0;
  let reused = 0;
  // documents is already sorted by relPath
  let processed = 0;
  for (const doc of documents) {
    let stat;
    try { stat = fs.statSync(doc.path); } catch (e) { stat = null; }
    const rec = cachedFiles[doc.relPath];
    const matches = rec && stat && rec.size === stat.size && rec.mtimeMs === stat.mtimeMs;
    if (matches) {
      processed++;
      if (onProgress) onProgress({ current: processed, total: documents.length, relPath: String(doc.relPath || ''), name: doc.name || '', needsRead: false });
      result.documents.push({
        ...doc,
        text: rec.text || '',
        readError: rec.readError || null,
        type: rec.type || doc.type,
        fields: rec.fields || {},
        _status: 'cached'
      });
      finalFiles[doc.relPath] = rec;
      reused++;
      continue;
    }
    processed++;
    if (onProgress) onProgress({ current: processed, total: documents.length, relPath: String(doc.relPath || ''), name: doc.name || '', needsRead: true });
    // new or changed — read fresh
    let readResult;
    try {
      readResult = await readDocumentTextProxy(doc.path, readDocumentText);
    } catch (e) {
      readResult = { text: '', error: String(e && e.message || e) };
    }
    const isNew = !rec;
    const hash = await hashFileAsync(doc.path);
    const entry = {
      size: stat ? stat.size : 0,
      mtimeMs: stat ? stat.mtimeMs : 0,
      hash,
      readError: readResult.error || null,
      text: readResult.text || ''
    };
    if (readResult.text && readResult.text.trim()) {
      entry.type = parser.classifyDocument(doc.name, readResult.text);
      try {
        entry.fields = parser.extractAll(readResult.text);
      } catch (e) {
        entry.fields = {};
      }
    } else {
      entry.type = parser.classifyDocument(doc.name, '');
      entry.fields = {};
      if (!entry.readError && !readResult.text) entry.readError = 'Файл пуст';
    }
    entry.changes = (!isNew && rec && rec.fields) ? diffFields(rec.fields, entry.fields || {}) : [];
    finalFiles[doc.relPath] = entry;
    result.documents.push({
      ...doc,
      text: entry.text,
      readError: entry.readError,
      type: entry.type,
      fields: entry.fields,
      _status: isNew ? 'new' : 'changed',
      changes: entry.changes
    });
    if (isNew) newCount++;
    else changedCount++;
  }

  for (const relPath of Object.keys(cachedFiles)) {
    const absPath = path.join(folderPath, relPath);
    if (!currentMap.has(absPath)) result.removedFiles.push(relPath);
  }

  // rebuild cache folder record
  cache.folders[key] = {
    folderPath: key,
    analyzedAt: new Date().toISOString(),
    files: finalFiles
  };
  saveCache(cachePath, cache);

  result.info = {
    total: result.documents.length,
    reused,
    newCount,
    changedCount,
    removedCount: result.removedFiles.length,
    removedFiles: result.removedFiles,
    isCached: reused > 0,
    cachePath
  };
  return result;
}

async function readDocumentTextProxy(absPath, fn) {
  if (!fn) return { text: '', error: 'readDocumentText not provided' };
  const r = await fn(absPath);
  if (r && typeof r === 'object' && ('error' in r || 'text' in r)) return r;
  return { text: String(r == null ? '' : r), error: null };
}

async function hashFileAsync(absPath) {
  // hash is computed synchronously to keep this simple — under 100MB
  try {
    if (fs.statSync(absPath).size > MAX_CACHE_FILE_BYTES) return 'skip-too-big';
    return hashFile(absPath);
  } catch (e) {
    return null;
  }
}

module.exports = {
  CACHE_VERSION,
  normalizeFolderPath,
  loadCache,
  saveCache,
  applyCache,
  diffFields,
  FIELD_LABELS,
  hashFile,
  clearFolderCache(folderPath, cachePath) {
    try {
      const cache = loadCache(cachePath);
      const key = normalizeFolderPath(folderPath);
      if (cache.folders && cache.folders[key]) {
        delete cache.folders[key];
        saveCache(cachePath, cache);
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }
};
