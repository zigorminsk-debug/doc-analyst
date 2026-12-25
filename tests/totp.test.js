'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const totp = require('../src/engine/totp');

// RFC 6238 test secrets (SHA-1), computed via independent Python reference
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('base32 roundtrip', () => {
  const raw = Buffer.from('12345678901234567890', 'ascii');
  assert.strictEqual(totp.base32Encode(raw), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepStrictEqual(totp.base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'), raw);
});

test('totp: RFC 6238 vectors', () => {
  assert.strictEqual(totp.totp(totp.base32Decode(RFC_SECRET), 59000), '287082');
  assert.strictEqual(totp.totp(totp.base32Decode(RFC_SECRET), 1111111109000), '081804');
  assert.strictEqual(totp.totp(totp.base32Decode(RFC_SECRET), 1111111111000), '050471');
  assert.strictEqual(totp.totp(totp.base32Decode(RFC_SECRET), 1234567890000), '005924');
  assert.strictEqual(totp.totp(totp.base32Decode(RFC_SECRET), 2000000000000), '279037');
  assert.strictEqual(totp.totp(totp.base32Decode(RFC_SECRET), 20000000000000), '353130');
});

test('verifyTOTP: 6 цифр, window', () => {
  const now = 59000; // counter = 1
  const code = totp.totp(totp.base32Decode(RFC_SECRET), now);
  assert.strictEqual(code, '287082');
  assert.strictEqual(totp.verifyTOTP(RFC_SECRET, code, { time: now }).ok, true);
  assert.strictEqual(totp.verifyTOTP(RFC_SECRET, '000000', { time: now, window: 0 }).ok, false);
  // окно ±1: код из соседнего интервала принимается
  const nextCode = totp.hotp6(totp.base32Decode(RFC_SECRET), 2);
  assert.strictEqual(totp.verifyTOTP(RFC_SECRET, nextCode, { time: now, window: 1 }).ok, true);
  // окно ±0: тот же код отбрасывается
  assert.strictEqual(totp.verifyTOTP(RFC_SECRET, nextCode, { time: now, window: 0 }).ok, false);
});

test('verifyTOTP: некорректные коды', () => {
  assert.strictEqual(totp.verifyTOTP(RFC_SECRET, '', { time: 59000 }).ok, false);
  assert.strictEqual(totp.verifyTOTP(RFC_SECRET, '12345', { time: 59000 }).ok, false);
  assert.strictEqual(totp.verifyTOTP(RFC_SECRET, '1234567', { time: 59000 }).ok, false);
  assert.strictEqual(totp.verifyTOTP(RFC_SECRET, '12345a', { time: 59000 }).ok, false);
});

test('generateSecret: 32 байта, base32, валидный формат', () => {
  const s = totp.generateSecret();
  assert.match(s, /^[A-Z2-7]+$/);
  assert.ok(totp.base32Decode(s).length === 32);
  assert.notStrictEqual(s, totp.generateSecret());
});
