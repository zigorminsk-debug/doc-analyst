'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const cache = require('../src/engine/cache');

function fixtureDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cache-test-'));
}

function fixtureCachePath() {
  return path.join(os.tmpdir(), `cache-test-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
}

function mkDocuments(dir) {
  const files = fs.readdirSync(dir).filter(f => !f.endsWith('.json')).sort((a, b) => a.localeCompare(b, 'ru'));
  const docs = [];
  for (const name of files) {
    const abs = path.join(dir, name);
    const stat = fs.statSync(abs);
    docs.push({ path: abs, name, relPath: name, ext: path.extname(name).toLowerCase(), size: stat.size, mtime: stat.mtimeMs });
  }
  return docs;
}

const parser = {
  classifyDocument: (name, text) => /ДС|доп/.test(name) ? 'допсоглашение' : /договор/.test(name) ? 'договор' : 'документ',
  extractAll: (text) => ({ counterparty: text.includes('Альфа') ? 'ООО «Альфа»' : null })
};

const readerStub = async (absPath) => ({ text: fs.readFileSync(absPath, 'utf8'), error: null });

test('applyCache: first scan reads all files, second reuses cache', async () => {
  const dir = fixtureDir();
  const cachePath = fixtureCachePath();
  fs.writeFileSync(path.join(dir, 'договор.txt'), 'договор текст Альфа');
  fs.writeFileSync(path.join(dir, 'ДС-1.txt'), 'допсоглашение Альфа');

  const docs = mkDocuments(dir);
  const r1 = await cache.applyCache({ folderPath: dir, documents: docs, cachePath, readDocumentText: readerStub, parser });
  assert.strictEqual(r1.info.reused, 0);
  assert.strictEqual(r1.info.newCount, 2);
  assert.strictEqual(r1.info.changedCount, 0);
  assert.strictEqual(r1.documents.find(d => d.name === 'договор.txt').text, 'договор текст Альфа');

  // touch nothing; second scan should reuse texts without re-reading
  const r2 = await cache.applyCache({ folderPath: dir, documents: mkDocuments(dir), cachePath, readDocumentText: readerStub, parser });
  assert.strictEqual(r2.info.reused, 2);
  assert.strictEqual(r2.info.newCount, 0);
  assert.strictEqual(r2.info.changedCount, 0);
  assert.strictEqual(r2.documents[0]._status, 'cached');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('applyCache: changed file is read again', async () => {
  const dir = fixtureDir();
  const cachePath = fixtureCachePath();
  const docA = path.join(dir, 'a.txt');
  fs.writeFileSync(docA, 'original');
  await cache.applyCache({ folderPath: dir, documents: mkDocuments(dir), cachePath, readDocumentText: readerStub, parser });

  // modify file (change mtime + size)
  await new Promise(r => setTimeout(r, 30));
  const original = fs.readFileSync(docA, 'utf8');
  fs.writeFileSync(docA, original + ' изменённое содержимое');
  fs.utimesSync(docA, new Date(), new Date());

  const r = await cache.applyCache({ folderPath: dir, documents: mkDocuments(dir), cachePath, readDocumentText: readerStub, parser });
  assert.strictEqual(r.info.changedCount, 1);
  assert.strictEqual(r.info.reused, 0);
  assert.strictEqual(r.documents[0]._status, 'changed');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('applyCache: removed file is reported', async () => {
  const dir = fixtureDir();
  const cachePath = fixtureCachePath();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b');
  await cache.applyCache({ folderPath: dir, documents: mkDocuments(dir), cachePath, readDocumentText: readerStub, parser });

  fs.rmSync(path.join(dir, 'b.txt'));
  const r = await cache.applyCache({ folderPath: dir, documents: mkDocuments(dir), cachePath, readDocumentText: readerStub, parser });
  assert.deepStrictEqual(r.info.removedFiles, ['b.txt']);
  assert.strictEqual(r.info.reused, 1);
  assert.strictEqual(r.info.newCount, 0);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('clearFolderCache: removes folder entry', async () => {
  const dir = fixtureDir();
  const cachePath = fixtureCachePath();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  await cache.applyCache({ folderPath: dir, documents: mkDocuments(dir), cachePath, readDocumentText: readerStub, parser });
  cache.clearFolderCache(dir, cachePath);
  const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  const keys = Object.keys(raw.folders || {});
  assert.strictEqual(keys.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('normalizeFolderPath: stable normalization', () => {
  const a = cache.normalizeFolderPath('/tmp/../tmp/docs');
  const b = cache.normalizeFolderPath('/tmp/docs');
  assert.strictEqual(a, b);
});
