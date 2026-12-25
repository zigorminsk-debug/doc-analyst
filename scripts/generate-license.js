'use strict';

/**
 * Генерирует новый секрет Google Authenticator (TOTP) для лицензии DocAnalyst.
 *
 * Использование:
 *   node scripts/generate-license.js
 *
 * После генерации:
 *   1. Откройте Google Authenticator → «+» → «Указать ключ» и введите приведённое
 *      ниже секретное слово (название сервиса: DocAnalyst).
 *   2. Проверьте, что в поле TOTP приложения появляется 6-значный код.
 *   3. Скопируйте секрет в GitHub Actions secrets → LICENSE_SECRET, либо
 *      сохраните в assets/license-secret.json (файл gitignored).
 */

const { generateSecret } = require('../src/engine/totp');

const secret = generateSecret();
console.log('Secret: ', secret);
console.log('otpauth://totp/DocAnalyst?secret=' + secret + '&issuer=DocAnalyst');
