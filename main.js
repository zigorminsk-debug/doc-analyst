'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const analyzer = require('./src/engine/analyzer');
const compare = require('./src/engine/compare');
const parser = require('./src/engine/parser');

const TEXT_EXTS = parser.TEXT_EXTS;
const PDF_EXT = parser.PDF_EXT;

const MAX_TEXT_FILE_BYTES = 100 * 1024 * 1024;

let session = { folderPath: null, documents: [] };
let mainWindow = null;
let pdfParserLib = null;

function getAppInfo() {
  let build = null;
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'build-info.json'), 'utf8');
    const info = JSON.parse(raw);
    build = info.buildNumber ?? null;
  } catch (e) {
    build = null;
  }
  let version = '1.0.0';
  try {
    version = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || version;
  } catch (e) { /* ignore */ }
  return {
    buildNumber: build,
    version,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    node: process.versions.node
  };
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

function loadPdfParse() {
  if (pdfParserLib !== null) return pdfParserLib;
  try {
    pdfParserLib = require('pdf-parse');
  } catch (e) {
    pdfParserLib = false;
  }
  return pdfParserLib;
}

async function readDocumentText(absPath) {
  const ext = path.extname(absPath).toLowerCase();
  try {
    const stat = fs.statSync(absPath);
    if (stat.size > MAX_TEXT_FILE_BYTES) {
      return { text: '', error: 'Файл слишком большой (> 100 МБ)' };
    }
    if (ext === PDF_EXT) {
      const lib = loadPdfParse();
      if (!lib) return { text: '', error: 'Модуль pdf-parse не загружен' };
      const { PDFParse } = lib;
      const buf = fs.readFileSync(absPath);
      const instance = new PDFParse({ data: buf });
      try {
        const result = await instance.getText();
        if (typeof instance.destroy === 'function') {
          await instance.destroy();
        }
        return { text: (result && result.text) || '', error: null };
      } catch (err) {
        return { text: '', error: 'Не удалось прочитать PDF: ' + (err && err.message ? err.message : String(err)) };
      }
    }
    const raw = fs.readFileSync(absPath, 'utf8');
    const text = (ext === '.html' || ext === '.htm') ? stripHtml(raw) : raw;
    return { text, error: null };
  } catch (err) {
    return { text: '', error: 'Не удалось прочитать файл: ' + (err && err.message ? err.message : String(err)) };
  }
}

function scanDirectory(folderPath) {
  const results = [];
  const stack = [folderPath];
  const seen = new Set();
  while (stack.length) {
    const dir = stack.pop();
    if (seen.has(dir)) continue;
    seen.add(dir);
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      continue;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else {
        const ext = path.extname(ent.name).toLowerCase();
        if (!TEXT_EXTS.has(ext) && ext !== PDF_EXT) continue;
        let size = 0;
        let mtime = 0;
        try {
          const stat = fs.statSync(full);
          size = stat.size;
          mtime = stat.mtimeMs;
        } catch (e) { /* ignore */ }
        results.push({
          path: full,
          name: ent.name,
          relPath: path.relative(folderPath, full).split(path.sep).join('/'),
          ext,
          size,
          mtime,
          text: '',
          readError: null
        });
      }
    }
  }
  results.sort((a, b) => String(a.relPath).localeCompare(String(b.relPath), 'ru'));
  return results;
}

async function fullScan(folderPath) {
  const documents = scanDirectory(folderPath);
  for (const doc of documents) {
    const read = await readDocumentText(doc.path);
    doc.text = read.text;
    doc.readError = read.error;
    if (!doc.text && !doc.readError) doc.readError = 'Файл пуст';
    try {
      doc.type = parser.classifyDocument(doc.name, doc.text || '');
      doc.fields = parser.extractAll(doc.text || '');
    } catch (e) {
      doc.type = parser.classifyDocument(doc.name, '');
      doc.fields = {};
    }
  }
  return documents;
}

function registerIpc() {
  ipcMain.handle('dlg:pickFolder', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Выберите папку с документами',
      properties: ['openDirectory']
    });
    if (result.canceled || !result.filePaths || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('scan:folder', async (event, payload) => {
    const folderPath = payload && payload.folderPath;
    if (!folderPath || !fs.existsSync(folderPath)) return { folderPath: null, documents: [], error: 'Папка не найдена' };
    const documents = await fullScan(folderPath);
    session.folderPath = folderPath;
    session.documents = documents;
    return { folderPath, documents };
  });

  ipcMain.handle('analyze:run', async (event, payload) => {
    const folderPath = payload && payload.folderPath;
    const primaryPath = payload && payload.primaryPath;
    const pointIds = payload && payload.pointIds;
    if (!folderPath || !session.documents || !session.documents.length) return null;
    const result = analyzer.analyzeFolder({
      folderPath,
      documents: session.documents,
      primaryPath,
      selectedPointIds: pointIds
    });
    return result;
  });

  ipcMain.handle('compare:run', async (event, payload) => {
    const aPath = payload && payload.aPath;
    const bPath = payload && payload.bPath;
    const docs = session.documents || [];
    const getDoc = (p) => docs.find(d => d.path === p) || null;
    let docA = getDoc(aPath);
    let docB = getDoc(bPath);
    if (!docA || !docB) return null;
    if (!docA.text && !docA.readError) {
      const read = await readDocumentText(docA.path);
      docA.text = read.text;
      docA.readError = read.error;
    }
    if (!docB.text && !docB.readError) {
      const read = await readDocumentText(docB.path);
      docB.text = read.text;
      docB.readError = read.error;
    }
    return compare.compareDocuments(
      { text: docA.text, name: docA.name },
      { text: docB.text, name: docB.name }
    );
  });

  ipcMain.handle('read:document', async (event, payload) => {
    const docPath = payload && payload.path;
    if (!docPath) return null;
    const found = session.documents.find(d => d.path === docPath);
    if (found) {
      return {
        name: found.name,
        relPath: found.relPath,
        ext: found.ext,
        type: parser.classifyDocument(found.name, found.text || ''),
        text: found.text || '',
        error: found.readError || null
      };
    }
    const read = await readDocumentText(docPath);
    return { name: path.basename(docPath), relPath: path.basename(docPath), ext: path.extname(docPath), type: null, text: read.text, error: read.error };
  });

  ipcMain.handle('open:folder', async (event, payload) => {
    const folderPath = payload && payload.path;
    if (!folderPath) return false;
    const err = await shell.openPath(folderPath);
    return !err;
  });

  ipcMain.handle('open:document', async (event, payload) => {
    const docPath = payload && payload.path;
    if (!docPath) return false;
    const err = await shell.openPath(docPath);
    return !err;
  });

  ipcMain.handle('info:get', async () => getAppInfo());
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1340,
    height: 880,
    minWidth: 1120,
    minHeight: 700,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    },
    backgroundColor: '#0f172a',
    title: 'DocAnalyst — Анализатор документов'
  });
  mainWindow.setMenu(null);
  const htmlPath = path.join(__dirname, 'src', 'index.html');
  mainWindow.loadFile(htmlPath);
  mainWindow.on('closed', () => { mainWindow = null; });
}

const gotLock = app.requestSingleInstanceLock && app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(() => {
    registerIpc();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
