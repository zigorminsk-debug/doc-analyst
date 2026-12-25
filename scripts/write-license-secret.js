'use strict';

/**
 * Записывает секрет Google Authenticator (TOTP) в assets/license.json.
 *
 * Приоритет источника секрета:
 *   1. Переменная окружения LICENSE_SECRET (например, значение из repo secrets в CI)
 *   2. Файл assets/license-secret.json  { "secret": "BASE32" }
 *
 * Если секрет не найден — удаляет assets/license.json и предупреждает,
 * что приложение будет работать без проверки лицензии (режим разработки).
 */

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const LICENSE_JSON = path.join(root, 'assets', 'license.json');
const SECRET_FILE = path.join(root, 'assets', 'license-secret.json');

function readEnvSecret() {
  const fromEnv = process.env.LICENSE_SECRET || process.env.DOCA_LICENSE_SECRET;
  if (!fromEnv) return null;
  const s = fromEnv.trim();
  return s || null;
}

function readFileSecret() {
  try {
    const data = JSON.parse(fs.readFileSync(SECRET_FILE, 'utf8'));
    if (data && data.secret) return String(data.secret).trim();
  } catch (e) { /* ignore */ }
  return null;
}

function main() {
  const secret = readEnvSecret() || readFileSecret();
  if (!secret) {
    if (fs.existsSync(LICENSE_JSON)) fs.unlinkSync(LICENSE_JSON);
    console.warn('⚠️  License secret not configured (LICENSE_SECRET).');
    console.warn('⚠️  assets/license.json will NOT be written. The app will run');
    console.warn('⚠️  WITHOUT license enforcement (development mode).');
    console.warn('⚠️  To enable activation, run scripts/generate-license.js and set the');
    console.warn('⚠️  secret as repo variable/secret LICENSE_SECRET (see README).');
    return;
  }
  if (!/^[A-Z2-7]{20,}$/.test(secret)) {
    throw new Error('LICENSE_SECRET must be a base32 string (A-Z2-7), at least 20 characters. Got: ' + secret.slice(0, 10) + '…');
  }
  fs.writeFileSync(LICENSE_JSON, JSON.stringify({ secret }, null, 2) + '\n', 'utf8');
  console.log('✅ License secret written to assets/license.json');
}

main();
