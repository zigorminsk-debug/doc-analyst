'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { pathToFileURL } = require('url');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const analyzer = require('./src/engine/analyzer');
const compare = require('./src/engine/compare');
const parser = require('./src/engine/parser');
const totp = require('./src/engine/totp');
const cache = require('./src/engine/cache');

const TEXT_EXTS = parser.TEXT_EXTS;
const PDF_EXT = parser.PDF_EXT;
const docText = require('./src/engine/doc-text');

let session = { folderPath: null, documents: [] };
let mainWindow = null;
let licenseSecretCache = undefined;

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
    node: process.versions.node,
    licenseState: getLicenseStatus().state,
    packaged: app.isPackaged === true
  };
}

async function readDocumentText(absPath) {
  return docText.readDocumentText(absPath);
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

function cacheFilePath() {
  return path.join(app.getPath('userData'), 'analysis-cache.json');
}

// ---------- LICENSE ----------

function getLicenseSecret() {
  if (licenseSecretCache !== undefined) return licenseSecretCache;
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'assets', 'license.json'), 'utf8');
    const data = JSON.parse(raw);
    licenseSecretCache = data && typeof data.secret === 'string' && data.secret.trim() ? data.secret.trim() : null;
  } catch (e) {
    licenseSecretCache = null;
  }
  return licenseSecretCache;
}

function getMachineId() {
  if (process.platform === 'win32') {
    try {
      const cp = require('child_process');
      const out = cp.execFileSync('powershell', [
        '-NoProfile', '-NonInteractive', '-Command',
        '(Get-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Cryptography" -Name "MachineGuid").MachineGuid'
      ], { timeout: 15000, encoding: 'utf8', windowsHide: true });
      const guid = String(out || '').trim();
      if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(guid)) {
        return 'win:' + guid.toUpperCase();
      }
    } catch (e) { /* fall through */ }
  }
  const os = require('os');
  return 'fb:' + crypto
    .createHash('sha256')
    .update([os.hostname(), os.userInfo().username, os.platform, os.release()].join('|'))
    .digest('hex')
    .slice(0, 40);
}

function activationFilePath() {
  return path.join(app.getPath('userData'), 'license.json');
}

function readActivationFile() {
  try {
    return JSON.parse(fs.readFileSync(activationFilePath(), 'utf8'));
  } catch (e) {
    return null;
  }
}

function saveActivationFile() {
  const hash = crypto.createHash('sha256').update(getMachineId()).digest('hex');
  const data = {
    machineIdHash: hash,
    registeredAt: new Date().toISOString(),
    appVersion: getAppInfo().version,
    appId: 'ru.docanalyst.app'
  };
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(activationFilePath(), JSON.stringify(data, null, 2), 'utf8');
  } catch (e) { /* ignore */ }
  return data;
}

function getLicenseStatus() {
  const secret = getLicenseSecret();
  if (!secret) return { state: 'disabled', message: 'Лицензия не настроена' };
  const activation = readActivationFile();
  if (!activation || !activation.machineIdHash) return { state: 'unlicensed', message: 'Лицензия не активирована' };
  const hash = crypto.createHash('sha256').update(getMachineId()).digest('hex');
  if (activation.machineIdHash !== hash) {
    return { state: 'unlicensed', message: 'Лицензия недействительна на этом компьютере' };
  }
  return { state: 'ok', activation };
}

function verifyCode(code) {
  const secret = getLicenseSecret();
  if (!secret) return { ok: false, message: 'Лицензия не настроена' };
  try {
    const r = totp.verifyTOTP(secret, String(code || '').trim());
    return { ok: r.ok };
  } catch (e) {
    return { ok: false, message: 'Неверный формат кода' };
  }
}

function sendStatus(payload) {
  if (mainWindow && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
    try { mainWindow.webContents.send('status:progress', payload); } catch (e) { /* ignore */ }
  }
}

// ---------- AUTO-UPDATE ----------
let updater = null;
let updateCheckScheduled = false;
let lastCheckSilent = false;

function getUpdater() {
  if (updater !== null) return updater;
  try {
    const mod = require('electron-updater');
    updater = mod && mod.autoUpdater ? mod.autoUpdater : null;
  } catch (e) {
    updater = null;
  }
  return updater;
}

function sendUpdate(payload) {
  if (mainWindow && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
    try { mainWindow.webContents.send('update:event', payload); } catch (e) { /* ignore */ }
  }
}

function initAutoUpdater() {
  if (!app.isPackaged) return; // dev mode has no updater
  const au = getUpdater();
  if (!au) return;
  au.logger = false;
  au.autoDownload = false;
  au.autoInstallOnAppQuit = false;

  au.on('checking-for-update', () => {
    sendUpdate({ kind: 'checking', manual: !lastCheckSilent });
  });
  au.on('update-available', (info) => {
    const version = info && info.version ? info.version : null;
    sendUpdate({ kind: 'available', version });
  });
  au.on('update-not-available', () => {
    // silent: nothing to do, no update toast
    sendUpdate({ kind: 'not-available', manual: !lastCheckSilent });
  });
  au.on('download-progress', (p) => {
    const pct = p && typeof p.percent === 'number' ? Math.round(p.percent) : 0;
    sendStatus({ stage: 'reading', message: `Загрузка обновления… ${pct}%`, current: pct, total: 100 });
    sendUpdate({ kind: 'downloading', percent: pct });
  });
  au.on('update-downloaded', (info) => {
    const version = info && info.version ? info.version : null;
    sendStatus({ stage: 'done', message: 'Обновление загружено', current: 100, total: 100, percent: 100 });
    sendUpdate({ kind: 'downloaded', version });
  });
  au.on('error', (err) => {
    const message = err && err.message ? err.message : String(err);
    if (lastCheckSilent) {
      // silent background check: never show a toast for errors
      return;
    }
    sendUpdate({ kind: 'error', message, manual: true });
  });
}

function checkUpdate(silent) {
  if (!app.isPackaged) return;
  const au = getUpdater();
  if (!au) return;
  lastCheckSilent = !!silent;
  try { au.checkForUpdates().catch(() => {}); } catch (e) { /* ignore */ }
}

function downloadUpdate() {
  if (!app.isPackaged) return false;
  const au = getUpdater();
  if (!au) return false;
  try { au.downloadUpdate().catch(() => {}); } catch (e) { return false; }
  return true;
}

function quitAndInstallUpdate() {
  if (!app.isPackaged) return;
  const au = getUpdater();
  if (!au) return;
  try { au.quitAndInstall(); } catch (e) { /* ignore */ }
}

function scheduleUpdateCheck() {
  if (updateCheckScheduled) return;
  updateCheckScheduled = true;
  setTimeout(() => {
    checkUpdate(true);
    setInterval(() => checkUpdate(true), 60 * 60 * 1000); // hourly
  }, 5000);
}

// ---------- IPC ----------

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
    if (!folderPath || !fs.existsSync(folderPath)) return { folderPath: null, documents: [], scanInfo: null, error: 'Папка не найдена' };
    sendStatus({ stage: 'scanning', message: 'Сканирование папки…' });
    const documents0 = scanDirectory(folderPath);
    const total = documents0.length;
    let sent = 0;
    const result = await cache.applyCache({
      folderPath,
      documents: documents0,
      cachePath: cacheFilePath(),
      readDocumentText,
      parser,
      onProgress: (p) => {
        const shouldSend = p.needsRead || sent % 25 === 0 || p.current === total;
        if (!shouldSend) return;
        sent++;
        sendStatus({
          stage: p.needsRead ? 'reading' : 'scanning',
          message: p.needsRead ? `Чтение: ${p.name}` : `Сканирование: ${p.current} из ${total}`,
          current: p.current,
          total
        });
      }
    });
    sendStatus({ stage: 'done', message: 'Сканирование завершено', current: total, total });
    session.folderPath = folderPath;
    session.documents = result.documents;
    return { folderPath, documents: result.documents, scanInfo: result.info };
  });

  ipcMain.handle('cache:clear', async (event, payload) => {
    const folderPath = payload && payload.folderPath;
    if (!folderPath) return { ok: false };
    return { ok: cache.clearFolderCache(folderPath, cacheFilePath()) };
  });

  ipcMain.handle('analyze:run', async (event, payload) => {
    sendStatus({ stage: 'analyzing', message: 'Анализ документа…' });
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
    sendStatus({ stage: 'done', message: 'Анализ завершен' });
    return result;
  });

  ipcMain.handle('compare:run', async (event, payload) => {
    sendStatus({ stage: 'analyzing', message: 'Сравнение документов…' });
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

  ipcMain.handle('shell:openExternal', async (event, payload) => {
    const url = payload && payload.url;
    if (!url) return false;
    const u = String(url).trim();
    if (!u) return false;
    const allowed = /^(https:|http:|mailto:|tel:)/i.test(u);
    if (!allowed) return false;
    const err = await shell.openExternal(u);
    return !err;
  });

  ipcMain.handle('info:get', async () => getAppInfo());

  ipcMain.handle('license:status', async () => getLicenseStatus());

  ipcMain.handle('license:verify', async (event, payload) => {
    const status = getLicenseStatus();
    if (status.state === 'ok') return { ok: true, already: true };
    if (status.state === 'disabled') return { ok: false, message: 'Лицензия не настроена (режим разработки)' };
    const verification = verifyCode(payload && payload.code);
    if (!verification.ok) {
      return { ok: false, message: 'Неверный код. Проверьте время в Google Authenticator и повторите.' };
    }
    const activation = saveActivationFile();
    return { ok: true, activation };
  });

  // ---- PDF export: hidden window -> printToPDF -> file save ----
  ipcMain.handle('pdf:export', async (event, payload) => {
    try {
      const html = payload && payload.html;
      if (!html) return { ok: false, cancelled: true };
      const title = payload && payload.title;
      const suggestedName = (payload && payload.suggestedName) || 'export.pdf';
      const save = await dialog.showSaveDialog(mainWindow, {
        title: title || 'Экспорт в PDF',
        defaultPath: suggestedName,
        filters: [{ name: 'PDF-документ', extensions: ['pdf'] }]
      });
      if (save.canceled || !save.filePath) return { ok: false, cancelled: true };

      // inline app styles so the export looks the same as the screen
      let styles = '';
      try { styles = fs.readFileSync(path.join(__dirname, 'src', 'styles.css'), 'utf8'); } catch (e) { /* ignore */ }
      // absolute URL for asset images (temp dir has no ../assets)
      let body = String(html);
      const iconAbs = pathToFileURL(path.join(__dirname, 'assets', 'icon.png')).href;
      body = body.replace(/src="\.\.\/assets\/icon\.png"/g, `src="${iconAbs}"`);
      // sanitize: strip the whole app chrome so only the document renders
      const exportHtml = `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><title>${String(title || 'Журнал анализа').replace(/</g, '&lt;')}</title>
<style>${styles}</style>
</head><body><main class="export-doc">${body}</main></body></html>`;

      const tmpHtml = path.join(app.getPath('temp'), 'journal-export-' + process.pid + '.html');
      fs.writeFileSync(tmpHtml, exportHtml, 'utf8');
      let win = null;
      try {
        win = new BrowserWindow({
          show: false,
          width: 1000,
          height: 1400,
          webPreferences: { backgroundThrottling: false }
        });
        await win.loadFile(tmpHtml);
        const pdfBuffer = await win.webContents.printToPDF({ printBackground: false });
        if (!pdfBuffer || !pdfBuffer.length) throw new Error('empty PDF');
        fs.writeFileSync(save.filePath, pdfBuffer);
        return { ok: true, path: save.filePath };
      } finally {
        try { if (win && !win.isDestroyed()) win.destroy(); } catch (e) { /* ignore */ }
        try { fs.unlinkSync(tmpHtml); } catch (e) { /* ignore */ }
      }
    } catch (err) {
      return { ok: false, error: 'Не удалось создать PDF: ' + (err && err.message ? err.message : String(err)) };
    }
  });

  ipcMain.handle('update:check', async () => {
    checkUpdate(false);
    return { ok: true };
  });

  ipcMain.handle('update:download', async () => {
    return { ok: downloadUpdate() };
  });

  ipcMain.handle('update:install', async () => {
    quitAndInstallUpdate();
    return { ok: true };
  });

  ipcMain.handle('win:navigate', async (event, payload) => {
    const page = payload && payload.page;
    if (!mainWindow) return false;
    if (page === 'license') {
      await mainWindow.loadFile(path.join(__dirname, 'src', 'license.html'));
      return true;
    }
    if (page === 'app' || page === 'home') {
      await mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));
      return true;
    }
    return false;
  });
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
  const status = getLicenseStatus();
  const htmlPath = path.join(__dirname, 'src', status.state === 'unlicensed' ? 'license.html' : 'index.html');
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
    initAutoUpdater();
    createWindow();
    scheduleUpdateCheck();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
