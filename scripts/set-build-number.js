'use strict';

/**
 * Присваивает номер сборке номеру запуска GitHub Actions.
 * Версия приложения становится 1.0.<n>. Файл build-info.json записывается
 * в корень проекта и упаковывается вместе с приложением.
 */

const fs = require('fs');
const path = require('path');

const runNumber = process.argv[2] || process.env.GITHUB_RUN_NUMBER || '1';
const n = parseInt(runNumber, 10) || 1;
const root = path.join(__dirname, '..');
const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

const version = `1.0.${n}`;
pkg.version = version;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

const info = {
  buildNumber: n,
  version,
  gitSha: process.env.GITHUB_SHA || 'unknown',
  branch: process.env.GITHUB_REF_NAME || process.env.GITHUB_BRANCH || 'unknown',
  builtAt: new Date().toISOString(),
  note: 'Сборка создана CI (GitHub Actions). Номер = номер запуска workflow.'
};

fs.writeFileSync(path.join(root, 'build-info.json'), JSON.stringify(info, null, 2) + '\n');
console.log(`Build number: ${n} | version: ${version}`);
