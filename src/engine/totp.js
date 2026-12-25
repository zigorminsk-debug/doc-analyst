'use strict';

/**
 * TOTP (RFC 6238) для проверки кода из Google Authenticator.
 * 6-значные коды, шаг 30 секунд (стандарт Google Authenticator).
 */

const crypto = require('crypto');

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(str) {
  if (!str) return Buffer.alloc(0);
  const s = String(str).replace(/=+$/, '').replace(/\s|-|_/g, '').toUpperCase();
  let bits = '';
  for (const ch of s) {
    const i = B32.indexOf(ch);
    if (i === -1) throw new Error('Invalid base32 character: ' + ch);
    bits += i.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function base32Encode(buf) {
  let bits = '';
  for (const byte of buf) bits += byte.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) {
    const chunk = bits.slice(i, i + 5).padEnd(5, '0');
    out += B32[parseInt(chunk, 2)];
  }
  return out;
}

function generateSecret() {
  return base32Encode(crypto.randomBytes(32));
}

function hotp6(secret, counter) {
  const buf = Buffer.alloc(8);
  let n = counter;
  for (let i = 7; i >= 0; i--) {
    buf[i] = n & 0xff;
    n = Math.floor(n / 256);
  }
  const hmac = crypto.createHmac('sha1', secret).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = (hmac[offset] & 0x7f) * 2 ** 24
    + (hmac[offset + 1] << 16)
    + (hmac[offset + 2] << 8)
    + hmac[offset + 3];
  return String(binary % 1000000).padStart(6, '0');
}

function totp(secret, time) {
  const now = time == null ? Date.now() : time;
  const counter = Math.floor(now / 30000);
  return hotp6(secret, counter);
}

/**
 * Проверка кода. window — количество соседних интервалов (в секундах по Току. 30).
 * Возвращает { ok, window } — window: 0 — в точку, ±1 — допустимое опоздание/опережение.
 */
function verifyTOTP(secretBase32, code, opts) {
  const secret = base32Decode(secretBase32);
  const window = opts && typeof opts.window === 'number' ? opts.window : 1;
  const now = opts && opts.time ? opts.time : Date.now();
  const counter = Math.floor(now / 30000);
  const expected = String(code || '').replace(/[\s-]/g, '');
  if (!/^\d{6}$/.test(expected)) return { ok: false };
  for (let i = -window; i <= window; i++) {
    if (hotp6(secret, counter + i) === expected) return { ok: true, window: i };
  }
  return { ok: false };
}

module.exports = { base32Decode, base32Encode, hotp6, totp, verifyTOTP, generateSecret };
